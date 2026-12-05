import { indicatorQuestions } from '../../contracts/interview-question-bank.ts';
import type { EvidenceUnit } from './evidence.ts';
import type { FullInterview } from './interview-types.ts';
import type { InterviewSession, InterviewTurn, InterviewDocument, InterviewChunk, InterviewPlayableSegment, InterviewSnapshot, InterviewStore, InterviewIdentity } from './services/interview-types.ts';
import type { InterviewCaptureStrategy } from './services/interview-strategy.ts';
import { interviewCaptureDerived } from './services/interview-strategy.ts';
import { openCollectionInterviewStore as openInterviewStore, createCollectionInterviewRecorder as createInterviewRecorder } from './services/interview-runtime.ts';
import { createInterviewSession } from '../../fusion/interview-session.mjs';
import { BASE_INTERVIEW_QUESTIONS, emptyInterviewDocument, interviewOutline, manualInterviewTurn, appendInterviewTurn, prepareInterviewTextRevision, applyInterviewTextRevision, bindInterviewSpeaker, pendingInterviewSpeakers, saveInterviewEvidence } from '../../fusion/interview-document.mjs';
import { exportLocalInterview } from './services/local-interview-export.ts';
import { validateEvidenceUnits } from './evidence.ts';
import { guidanceCatalog } from '../../fusion/guidance-catalog.mjs';
import { createInterviewTranscriptionOwner, type InterviewTranscriptionOwner } from './services/interview-iflytek.ts';
import { openInterviewPcmTap } from './services/interview-pcm.ts';
import { createInterviewStreamClient } from './services/interview-stream-client.ts';
import { createInterviewStreamLocalTranscription } from './services/interview-stream-local.ts';
import { prepareInterviewPcmContext, releasePreparedInterviewPcmContext } from './services/interview-stream-capture.ts';
import { exportInterviewAudioPart, interviewAudioParts } from './services/interview-stream-audio.ts';

export type LocalInterviewIdentity = InterviewIdentity;
export type LocalInterviewTurn = InterviewTurn;
export type LocalInterviewDocument = InterviewDocument;
export type LocalInterviewSession = InterviewSession;
export type LocalInterviewChunk = InterviewChunk;
export type LocalInterviewSegment = InterviewPlayableSegment;
export type LocalInterviewCapture = InterviewSnapshot;
export type LocalInterviewStorage = InterviewStore;
export type LocalInterviewRecorder = ReturnType<typeof createInterviewRecorder>;
export const localInterviewClock = (ms = 0) => `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
export const localInterviewExtension = (mime: string) => /wav/.test(mime) ? 'wav' : /mp4|m4a/.test(mime) ? 'm4a' : /ogg/.test(mime) ? 'ogg' : 'webm';
export const interviewCaptureBusy = (value: LocalInterviewCapture | null) => !!value && (['starting', 'recording', 'saving', 'pausing', 'stopping'].includes(value.phase) || value.canRetrySave || value.pendingCount > 0);
export interface LocalInterviewServiceOptions {
  classId: string; scope: string; observerId: string; indicators: string[]; canRecord(): boolean;
  strategy?: InterviewCaptureStrategy;
  changed(session: LocalInterviewSession | null, capture: LocalInterviewCapture | null, derived?: FullInterview | null, notice?: string): void;
}
const fallbackIndicators = guidanceCatalog.indicators.map(item => item.id);
const safeSaved = (value: LocalInterviewCapture | null) => !!value && !value.canRetrySave && !value.pendingCount
  && !value.readOnly && value.error !== 'INTERVIEW_LOCKS_UNAVAILABLE' && !['starting', 'recording', 'pausing', 'stopping', 'save_failed'].includes(value.phase);
const unavailableSpeechNotice = '旧访谈的转写音频无法读取；已保存原音已核验，可回听或导出原音，也可新建访谈。原记录保留，本次不能继续录音。';

/** One source, recorder and editing pipeline for both local and online pages.
 * The online strategy retains the existing admission/sync/journal owners. */
export async function createLocalInterviewService(options: LocalInterviewServiceOptions) {
  const identity = Object.freeze({ scope: options.scope, classId: options.classId, observerId: options.observerId });
  const assertOptions = (next: LocalInterviewServiceOptions) => {
    if (next.scope !== identity.scope || next.classId !== identity.classId || next.observerId !== identity.observerId
      || next.strategy && (next.strategy.scope !== identity.scope || next.strategy.classId !== identity.classId || next.strategy.observerId !== identity.observerId))
      throw Error('访谈恢复来源与当前课堂不一致。');
  };
  assertOptions(options);
  const store = await openInterviewStore({ scope: identity.scope });
  let current: LocalInterviewSession | null = null, recorder: LocalInterviewRecorder | null = null, off: (() => void) | undefined;
  let derived: FullInterview | null = null, notice = '', disposed = false, invalidated = false, generation = 0;
  let action: Promise<unknown> | null = null, reading: Promise<void> | null = null;
  let transcription: InterviewTranscriptionOwner | null = null;
  let startingSession: string | null = null;
  const valid = (ticket = generation) => {
    assertOptions(options);
    if (options.strategy?.isCurrent?.() === false) invalidated = true;
    if (disposed || invalidated || ticket !== generation) throw Error('访谈账号或页面已变化，请回到原课堂核对。');
  };
  const visible = () => { try { valid(); return true; } catch { return false; } };
  const captureSnapshot = () => {
    const capture = recorder?.snapshot(); if (!capture) return null;
    const liveTranscription = transcription?.snapshot();
    const preparing = startingSession === capture.sessionId && ['idle', 'ready', 'paused', 'interrupted'].includes(capture.phase);
    return { ...capture, phase: preparing ? 'starting' : capture.phase, liveTranscription,
      canRetrySave: capture.canRetrySave || current?.captureFormat!=='pcm16-stream-v1' && !!liveTranscription?.canRetrySave };
  };
  const emit = () => { if (visible()) options.changed(current, captureSnapshot(), derived, notice); };
  const requireSession = () => { if (!current) throw Error('请选择访谈。'); return current; };
  async function run<T>(task: (ticket: number) => Promise<T>): Promise<T> {
    valid(); if (action) return Promise.reject(Error('访谈操作仍在进行，请等待原操作完成。'));
    const ticket = generation, work = Promise.resolve().then(() => { valid(ticket); return task(ticket); });
    action = work; void work.finally(() => { if (action === work) action = null; }).catch(() => {});
    return work;
  }
  async function refresh(ticket = generation) {
    valid(ticket); const id = current?.id;
    if (id) {
      const next = await (recorder?.snapshot().readOnly && store.getMetadata ? store.getMetadata(id) : store.get(id)); valid(ticket);
      if (!next || next.classId !== identity.classId || next.observerId !== identity.observerId) throw Error('访谈来源无法核对。');
      if (current?.id !== id) throw Error('访谈选择已变化。');
      if (next.revision >= current.revision) current = next;
    }
    emit(); return current;
  }
  async function list() { const ticket = generation; valid(ticket); const rows = await (store.listMetadata?.() ?? store.list()); valid(ticket); return rows.filter(row => row.classId === identity.classId && row.observerId === identity.observerId); }
  async function hook(name: 'afterRecovery' | 'afterRecord' | 'afterEdit', ticket: number) {
    valid(ticket); const source = requireSession(), strategy = options.strategy;
    const result = await strategy?.[name]?.(structuredClone(source), store); valid(ticket);
    await refresh(ticket); valid(ticket);
    const next = interviewCaptureDerived(result, requireSession()); if (next) derived = next;
    if (notice.startsWith('本机原音已恢复；共享状态待联网核对。') || notice.startsWith('本机修改已保留；共享状态仍待核对。')) notice = '';
    emit();
  }
  function bindRecorder() {
    off?.(); let savedChunks = -1, interrupted=false;
    off = recorder?.subscribe(value => {
      if(value.phase==='recording')interrupted=false;
      // Clock ticks update the timer, but only a new durable native chunk can
      // unblock PCM submission. Do not restart sync on every 250ms UI tick.
      if (value.savedChunkCount !== savedChunks) { savedChunks = value.savedChunkCount; transcription?.notifyDurable(); }
      emit();
      if(current?.captureFormat==='pcm16-stream-v1' && value.phase==='interrupted' && !value.canRetrySave && !value.pendingCount && !interrupted && !action){
        interrupted=true;void run(async ticket=>{await refresh(ticket);await transcription?.finishSegment();await hook('afterRecord',ticket);}).catch(()=>{notice='录音已中断，已保存原音保留；共享占用待联网核对。';emit();});
      }
    });
  }
  function makeRecorder(sessionId: string) {
    return createInterviewRecorder({ store, sessionId, captureFormat: current?.captureFormat, onStream: async ({ stream, segmentId, startMs, captureOffset }) => {
      const owner = transcription; if (!owner) return undefined;
      try {
        let pcmStart = startMs;
        const tap = await openInterviewPcmTap(stream, piece => { void owner.piece(segmentId, pcmStart, piece).catch(error => owner.captureFailure(error)); }, owner.framesPerPiece, () => { if (owner.framesPerPiece === 32000) pcmStart = Math.ceil(captureOffset()); });
        return { async finish() { try { await tap.finish(); } catch (error) { owner.captureFailure(error); } } };
      } catch (error) { owner.captureFailure(error); return undefined; }
    } });
  }
  function makeTranscription(sessionId: string) {
    const modern=current?.captureFormat==='pcm16-stream-v1';
    const factory=modern ? options.strategy?.streamRequest ? createInterviewStreamClient : createInterviewStreamLocalTranscription : createInterviewTranscriptionOwner;
    return factory({ store, sessionId, strategy: options.strategy, isCurrent: () => visible() && current?.id === sessionId,
      changed: () => { if(modern)emit();else void refresh().catch(() => {}); },
      onFirstText: async (saved?:LocalInterviewSession) => {
        if(!visible() || current?.id!==sessionId)return;
        const ticket=generation;
        if(saved && saved.id===sessionId && saved.classId===identity.classId && saved.observerId===identity.observerId && saved.revision>=current.revision){
          current=saved;emit();
        }else await refresh(ticket);
        if(current?.id!==sessionId)return;
        await hook('afterEdit',ticket);await readDerived();
      } });
  }
  async function replaceDisposedRecorder(ticket: number) {
    if (!current || !recorder?.snapshot().disposed || interviewCaptureBusy(recorder.snapshot())) return;
    off?.(); recorder = makeRecorder(current.id);
    await recorder.recover(); valid(ticket); bindRecorder();
  }
  async function choose(id: string, ticket: number) {
    valid(ticket); if (interviewCaptureBusy(captureSnapshot())) throw Error('请先保存当前访谈原音和首次文字，再切换。');
    off?.(); await recorder?.dispose(); await transcription?.destroy(); transcription = null; valid(ticket);
    const next = await (store.getMetadata?.(id) ?? store.get(id)); valid(ticket);
    if (!next || next.classId !== identity.classId || next.observerId !== identity.observerId) throw Error('访谈不属于当前课堂。');
    current = next; derived = null; notice = ''; recorder = makeRecorder(id);
    await recorder.recover(); valid(ticket); bindRecorder();
    if (recorder.snapshot().readOnly && recorder.snapshot().error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE') notice = unavailableSpeechNotice;
    else { transcription = makeTranscription(id); const selectedTranscription = transcription; void selectedTranscription.recover().then(() => refresh(ticket)).catch(() => {}); }
    await refresh(ticket);
    // A retained failed recorder owns its original unsaved tail. Read-only
    // recovery must not release a server lease or transmit incomplete audio.
    if (safeSaved(recorder.snapshot()) || recorder.snapshot().readOnly && recorder.snapshot().error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE') {
      try { await hook('afterRecovery', ticket); }
      catch (error) { valid(ticket); notice = recorder.snapshot().readOnly ? unavailableSpeechNotice : '本机原音已恢复；共享状态待联网核对。' + (error instanceof Error ? error.message : ''); emit(); }
    }
    await readDerived(ticket);
  }
  async function create(ticket: number) {
    valid(ticket); if (interviewCaptureBusy(captureSnapshot())) throw Error('请先保存当前访谈原音和首次文字，再新建。');
    if (!options.canRecord() || options.strategy?.canRecord() === false) throw Error('当前课堂已经结束，可查看已有访谈。');
    let questions = [...interviewOutline(), ...interviewOutline(options.indicators, indicatorQuestions)];
    let outlineVersion: number | null = null;
    let baseSnapshot = [...BASE_INTERVIEW_QUESTIONS,...indicatorQuestions.filter(q=>q.indicatorIds.some(id=>options.indicators.includes(id)))].map(q=>({...q,indicatorIds:[...q.indicatorIds]}));
    if (options.strategy?.getOutline) {
      try {
        const result = await options.strategy.getOutline(); valid(ticket);
        const packet = result as { questions?: unknown; version?: number } | null;
        const base = Array.isArray(result) ? result : packet?.questions;
        if (!Array.isArray(base) || base.some(row => !row || typeof row !== 'object' || typeof row.question !== 'string'
          || !Array.isArray(row.indicatorIds) || row.indicatorIds.some((id: unknown) => typeof id !== 'string'))) throw Error('提纲来源无法核对。');
        questions = interviewOutline(options.indicators, base.filter(row => row.enabled !== false));
        baseSnapshot=base.filter(row=>typeof row.id==='string' && row.enabled!==false && (!row.indicatorIds.length || row.indicatorIds.some((id:string)=>options.indicators.includes(id))))
          .map(row=>({id:row.id,question:row.question,indicatorIds:[...row.indicatorIds]}));
        outlineVersion = typeof packet?.version === 'number' ? packet.version : null;
      } catch (error) { valid(ticket); notice = '暂未取得公共提纲，本次使用内置基础问题，可自行调整。'; }
    }
    const fallbackNotice = notice;
    const session:InterviewSession = { ...createInterviewSession({ id: 'interview-' + crypto.randomUUID(), classId: identity.classId, observerId: identity.observerId, document: emptyInterviewDocument(questions) }), outlineVersion, baseOutlineSnapshot:baseSnapshot, captureFormat:'pcm16-stream-v1' };
    await store.saveSession(session, { expectedRevision: 0 }); valid(ticket); await choose(session.id, ticket);
    if (fallbackNotice) { notice = fallbackNotice; emit(); }
  }
  async function change(transform: (document: LocalInterviewDocument) => LocalInterviewDocument, ticket: number) {
    if (recorder?.snapshot().readOnly && recorder.snapshot().error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE') throw Error('旧访谈转写音频无法读取，当前仅可查看或导出，请新建访谈后记录。');
    valid(ticket); const id = requireSession().id;
    current = await store.updateSession(id, saved => { valid(ticket); return { ...saved, document: transform(saved.document ?? emptyInterviewDocument()) }; });
    valid(ticket); emit();
    try { await hook('afterEdit', ticket); }
    catch (error) {
      valid(ticket); notice = '本机修改已保留；共享状态仍待核对。' + (error instanceof Error ? error.message : ''); emit();
    }
  }
  async function capture(name: 'start' | 'resume' | 'pause' | 'stop' | 'retrySave', ticket: number) {
    valid(ticket); if (!recorder) throw Error('请选择访谈。');
    if (recorder.snapshot().readOnly && recorder.snapshot().error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE') {
      if (name === 'start' || name === 'resume') throw Error('旧访谈当前仅可查看或导出，请新建访谈后录音。');
      await refresh(ticket); return;
    }
    if (name === 'start' || name === 'resume') {
      if (recorder.snapshot().error === 'INTERVIEW_LOCKS_UNAVAILABLE') throw Error('当前浏览器不能安全协调录音设备，可查看或导出已有原音。');
      if (!options.canRecord() || options.strategy?.canRecord() === false) throw Error('课堂已结束，不能开始新的录音。');
      const segmentId = 'segment-' + crypto.randomUUID(), source = requireSession(), strategy = options.strategy;
      await strategy?.beforeRecord?.(structuredClone(source), segmentId, store); valid(ticket);
      const segment = { segmentId, startMs: source.durationMs };
      // Legacy recording uses a live tap. The continuous PCM consumer reads
      // durable, numbered blocks from zero, so it can attach after native start.
      if (source.captureFormat !== 'pcm16-stream-v1') { await transcription?.start(segment); valid(ticket); }
      try { await recorder[name]({ segmentId }); valid(ticket); }
      catch (error) {
        if (visible()) {
          await refresh(ticket);
          if (safeSaved(recorder.snapshot())) { await transcription?.finishSegment().catch(() => {}); await hook('afterRecord', ticket).catch(() => {}); }
        }
        throw error;
      }
      if (source.captureFormat === 'pcm16-stream-v1') {
        try { await transcription?.start(segment); } catch (error) { transcription?.captureFailure(error); }
        valid(ticket);
      }
    } else {
      await recorder[name](); if (name === 'retrySave') await transcription?.retrySave(); valid(ticket); await refresh(ticket);
      transcription?.notifyDurable();
      if (!safeSaved(recorder.snapshot())) throw Error('有原音尚未保存，请重试保存或先导出尚未保存的原音。');
      await transcription?.finishSegment(); valid(ticket);
      await hook('afterRecord', ticket); await replaceDisposedRecorder(ticket);
    }
    await refresh(ticket);
  }
  async function add(text: string, label: string, ticket: number) {
    valid(ticket); const source = requireSession(), chunks = source.captureFormat==='pcm16-stream-v1'?[]:await store.getChunks(source.id); valid(ticket);
    const turn = await manualInterviewTurn({ id: 'turn-' + crypto.randomUUID(), text, speakerLabel: label.trim() || '待确认声音', chunkIds: chunks.map(chunk => chunk.id) }); valid(ticket);
    await change(doc => appendInterviewTurn(doc, turn), ticket);
  }
  async function revise(turnId: string, text: string, expectedVersion: number, ticket: number) {
    const turn = requireSession().document.turns.find(row => row.id === turnId);
    if (!turn || turn.version !== expectedVersion) throw Error('原话已更新，请重新核对后修改。');
    const revision = await prepareInterviewTextRevision(turn, text); valid(ticket);
    await change(doc => applyInterviewTextRevision(doc, revision, identity.observerId), ticket);
  }
  async function evidence(turnId: string, units: EvidenceUnit[], students: { id: string; name: string }[], ticket: number) {
    const turn = requireSession().document.turns.find(row => row.id === turnId); if (!turn) throw Error('原话已变化。');
    const unit = units[0], ref = unit?.source_refs[0]; if (!unit || !ref) throw Error('请保留至少一条有原句引用的证据。');
    const indicators = options.strategy ? [...options.strategy.indicatorIds] : fallbackIndicators;
    const allowedStudents = options.strategy ? options.strategy.students.map(row => ({ id: row.id, name: row.name })) : students;
    const sourceTypes = ['observer_description', 'unknown', 'student_self_report', 'peer_report', 'interviewer_question'];
    validateEvidenceUnits(units, turn.source, allowedStudents.map((student, index) => ({ ...student, number: index + 1 })), indicators, requireSession().durationMs, sourceTypes);
    const submitted = JSON.parse(JSON.stringify(units)) as EvidenceUnit[];
    await change(doc => {
      const latest = doc.turns.find(item => item.id === turnId);
      if (!latest || latest.version !== turn.version || latest.identityVersion !== turn.identityVersion || (latest.evidence?.revision ?? 0) !== (turn.evidence?.revision ?? 0)) throw Error('原话、身份或关联已更新，请重新核对后保存。');
      validateEvidenceUnits(submitted, latest.source, allowedStudents.map((student, index) => ({ ...student, number: index + 1 })), indicators, requireSession().durationMs, sourceTypes);
      const next = saveInterviewEvidence(doc, { turnId, start: ref.start, end: ref.end, subjectIds: unit.subjectIds, indicatorIds: unit.indicatorIds, sourceType: unit.sourceType, audio: unit.audio, students: allowedStudents, durationMs: requireSession().durationMs, actor: identity.observerId });
      const row = next.turns.find(item => item.id === turnId)!; if (row.evidence) row.evidence.units = submitted; return next;
    }, ticket);
  }
  async function readDerived(ticket = generation) {
    if (!options.strategy?.getDerived || !current || disposed) return;
    valid(ticket);
    if (reading) return reading;
    const source = current, strategy = options.strategy;
    const work = (async () => {
      const result = await strategy.getDerived!(structuredClone(source), store); valid(ticket);
      if (current?.id !== source.id) return;
      const next = interviewCaptureDerived(result, current); if (next) derived = next; emit();
    })(); reading = work;
    try { await work; } catch (error) { if (!visible() || ticket !== generation) throw error; /* read-only refresh stays silent */ }
    finally { if (reading === work) reading = null; }
  }
  async function retry(actionName: 'classify' | 'followup', turnId: string | undefined, ticket: number) {
    valid(ticket); const source = requireSession(), strategy = options.strategy;
    if (!strategy) throw Error('本地访谈未启用派生服务。');
    if (actionName === 'classify' && (!turnId || !source.document.turns.some(turn => turn.id === turnId) || !strategy.retryClassification)
      || actionName === 'followup' && !strategy.retryFollowup) throw Error('请选择允许重试的原任务。');
    const result = actionName === 'classify' ? await strategy.retryClassification!(structuredClone(source), turnId!, store) : await strategy.retryFollowup!(structuredClone(source), store);
    valid(ticket); await refresh(ticket); const next = interviewCaptureDerived(result, requireSession()); if (next) derived = next; emit();
  }
  async function reattach(next: LocalInterviewServiceOptions) {
    if (disposed) throw Error('访谈页面已结束，请重新进入。'); assertOptions(next);
    options = next; generation++; invalidated = false; derived = null; notice = ''; valid();
    await replaceDisposedRecorder(generation); await refresh();
  }
  async function exportFiles(includeAudio: boolean, pending = false, part=0) {
    const ticket = generation; valid(ticket); await refresh(ticket);
    const frozen = structuredClone(requireSession());
    if(frozen.captureFormat==='pcm16-stream-v1'&&!pending)return exportInterviewAudioPart(store,frozen,includeAudio,part,()=>visible()&&ticket===generation&&current?.id===frozen.id);
    const chunks = pending ? recorder?.exportPending() ?? [] : await store.getChunks(frozen.id); valid(ticket);
    return exportLocalInterview({ session: frozen, chunks, includeAudio, pending, nativeAudioOnly: recorder?.snapshot().readOnly && recorder.snapshot().error === 'INTERVIEW_SPEECH_AUDIO_UNREADABLE', isCurrent: () => visible() && ticket === generation && current?.id === frozen.id });
  }
  return {
    list, refresh, choose: (id: string) => run(ticket => choose(id, ticket)), create: () => run(create),
    capture: (name: 'start' | 'resume' | 'pause' | 'stop' | 'retrySave') => {
      if (name !== 'start' && name !== 'resume' || !current || action) return run(ticket => capture(name, ticket));
      valid();
      const id = current.id;
      if (current.captureFormat === 'pcm16-stream-v1') {
        try { prepareInterviewPcmContext(id); }
        catch { return Promise.reject(Error('无法准备音频设备，请关闭其他录音后重试。')); }
      }
      startingSession = id;
      const work = run(ticket => capture(name, ticket));
      emit();
      return work.finally(async () => {
        startingSession = null;
        await releasePreparedInterviewPcmContext(id);
        emit();
      });
    },
    add: (text: string, label: string) => run(ticket => add(text, label, ticket)),
    revise: (id: string, text: string, version: number) => run(ticket => revise(id, text, version, ticket)),
    organize: (id:string,text:string,person:LocalInterviewIdentity|null,expectedVersion:number,expectedIdentityVersion:number) => run(async ticket => {
      const turn=requireSession().document.turns.find(row=>row.id===id),strategy=options.strategy;
      if(!turn||turn.version!==expectedVersion||turn.identityVersion!==expectedIdentityVersion)throw Error('原话或发言人已更新，当前草稿保留，请核对当前记录。');
      if(strategy&&person&&person.kind!=='unrelated'&&!(person.kind==='member'?strategy.members:strategy.students).some(row=>row.id===person.id))throw Error('所选发言人不属于当前课堂。');
      const revision=text===turn.effectiveText?null:await prepareInterviewTextRevision(turn,text);valid(ticket);
      await change(doc=>{
        const latest=doc.turns.find(row=>row.id===id);
        if(!latest||latest.version!==expectedVersion||latest.identityVersion!==expectedIdentityVersion)throw Error('原话或发言人已更新，当前草稿保留，请核对当前记录。');
        const next=revision?applyInterviewTextRevision(doc,revision,identity.observerId):doc;
        const same=latest.identity?.kind===person?.kind&&latest.identity?.id===person?.id;
        return same?next:bindInterviewSpeaker(next,{turnIds:[id],identity:person,actor:identity.observerId,futureLabel:null});
      },ticket);
    }),
    bind: (turnIds: string[], person: LocalInterviewIdentity | null, futureLabel: string | null,
      expected?: { sessionId: string; turns: { id: string; version: number; identityVersion: number }[] }) => run(ticket => {
      const strategy = options.strategy;
      if (strategy && person && person.kind !== 'unrelated' && !(person.kind === 'member' ? strategy.members : strategy.students).some(row => row.id === person.id)) throw Error('所选发言人不属于当前课堂。');
      if (expected && requireSession().id !== expected.sessionId) throw Error('访谈已切换，请重新选择发言。');
      return change(doc => {
        if (expected && !expected.turns.every(item => doc.turns.some(turn => turn.id === item.id &&
          turn.identityVersion === item.identityVersion && turn.version === item.version))) throw Error('原话或发言人已更新，请重新打开核对。');
        return bindInterviewSpeaker(doc, { turnIds, identity: person, actor: identity.observerId, futureLabel });
      }, ticket);
    }),
    defer: (label: string) => run(ticket => change(doc => ({ ...doc, deferredSpeakerKeys: [...new Set([...doc.deferredSpeakerKeys, label])] }), ticket)),
    outline: (lines: string[]) => run(ticket => { if (lines.length > 100 || lines.some(line => !line.trim() || line.length > 1000)) throw Error('提纲最多100个非空问题，每个问题最多1000字。'); return change(doc => ({ ...doc, outline: lines }), ticket); }),
    evidence: (id: string, units: EvidenceUnit[], students: { id: string; name: string }[]) => run(ticket => evidence(id, units, students, ticket)),
    retryDerived: (actionName: 'classify' | 'followup', turnId?: string) => run(ticket => retry(actionName, turnId, ticket)),
    readDerived, exportFiles, reattach,
    pending: () => pendingInterviewSpeakers(current?.document ?? emptyInterviewDocument(), { ended: current?.status === 'stopped' }),
    audioParts:()=>current?.captureFormat==='pcm16-stream-v1'?interviewAudioParts(current):[],
    segments: async (options?:{part?:number;range?:{startMs:number;endMs:number}}) => recorder ? recorder.getSegments(options) : [],
    snapshot: () => ({ session: current, capture: captureSnapshot(), derived, notice }),
    reconcileTranscription: async () => { await transcription?.recover(); if (current && ['paused','stopped','interrupted'].includes(current.status)) await transcription?.finishSegment(); await refresh(); },
    retryUnknownTranscription: (epochId:string) => run(async ticket=>{if(!current||!['paused','stopped','interrupted'].includes(current.status)||!transcription?.retryUnknown)throw Error('请先暂停录音，再确认重转范围。');await transcription.retryUnknown(epochId);await refresh(ticket);}),
    async suspend() { generation++; if (startingSession) await releasePreparedInterviewPcmContext(startingSession); await recorder?.dispose(); await transcription?.suspend(); if (!disposed && visible()) await refresh(); },
    async dispose() { generation++; off?.(); if (startingSession) await releasePreparedInterviewPcmContext(startingSession); await recorder?.dispose(); await transcription?.destroy(); disposed = true; store.close(); },
  };
}
export type LocalInterviewService = Awaited<ReturnType<typeof createLocalInterviewService>>;
