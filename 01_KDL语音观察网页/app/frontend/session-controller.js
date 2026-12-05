import { createOperationId } from './operation-id.js';

const copy = value => structuredClone(value);
const sameFields = (a, b) => a.observer === b.observer && a.target === b.target;
const fieldsOf = session => ({ observer: session.observer, target: session.target });
const blocked = session => session.recordCount > 0 || session.pendingCount > 0 || session.issueCount > 0;

/** Adapter-driven page state. A command response alone never announces success. */
export function createSessionController({ service, onChange = () => {}, makeId = createOperationId, canEnd = session => !blocked(session) }) {
  let active = true, serial = 0, intent = null, endOperation = null;
  let state = { screen: 'home', phase: 'recovering', fields: { observer: '', target: '' }, busy: true, locked: true, blocked: true, message: '正在读取本机课堂…', session: null, retry: null, tone: 'info' };
  const emit = patch => { if (!active) return; state = { ...state, ...patch }; onChange(copy(state)); };
  const current = ticket => active && ticket === serial;
  const stable = (session, transition = false) => {
    if (session.status === 'not_started') {
      emit({ screen: 'home', phase: 'resumed', session, fields: fieldsOf(session), busy: false, locked: true, blocked: false, message: '已恢复尚未开始的课堂，点击 Go 继续。', help: '继续使用这场课堂的观察背景', tone: 'info', retry: null, transition: false });
    } else {
      emit({ screen: 'observation', phase: session.status, session, fields: fieldsOf(session), busy: false, locked: true, blocked: false, message: '', tone: 'info', retry: null, transition });
    }
  };
  function checkRead(session, id, fields) {
    if (!session || session.id !== id || !['not_started', 'observing', 'ended'].includes(session.status) || (fields && !sameFields(fieldsOf(session), fields))) throw new Error('READBACK_UNCONFIRMED');
    for (const key of ['recordCount', 'pendingCount', 'issueCount']) if (!Number.isInteger(session[key]) || session[key] < 0) throw new Error('READBACK_UNCONFIRMED');
    return session;
  }
  async function recover() {
    if (!active || (state.busy && state.phase !== 'recovering')) return;
    const ticket = ++serial;
    emit({ phase: 'recovering', busy: true, locked: true, blocked: true, message: '正在读取本机课堂…', retry: null, transition: false });
    try {
      const result = await service.locate();
      if (!current(ticket)) return;
      if (result.kind === 'ambiguous') {
        emit({ phase: 'recovery-error', busy: false, blocked: true, locked: true, message: '发现多场尚未结束的课堂，暂时无法确定本场。已有内容已保留，请重新检查。', tone: 'error', retry: 'recover' });
      } else if (result.kind === 'empty') {
        intent = null; endOperation = null;
        emit({ screen: 'home', phase: 'empty', fields: { observer: '', target: '' }, busy: false, locked: false, blocked: false, message: '', help: '', session: null, retry: null, tone: 'info' });
      } else if (result.kind === 'intent' && service.durableIntent) {
        intent = result.intent; endOperation = null;
        emit({ screen: 'home', phase: 'unconfirmed', fields: intent.fields, session: null, busy: false, locked: true, blocked: false, message: '已恢复上次提交的观察背景，点击 Go 核对并继续。', help: '继续同一次建课操作', retry: 'start', tone: 'info' });
      } else if (result.kind === 'session') {
        const session = checkRead(result.session, result.session.id);
        intent = null; endOperation = null; stable(session);
      } else throw new Error('LOCATION_UNCONFIRMED');
    } catch (error) {
      if (current(ticket)) emit({ phase: 'recovery-error', busy: false, locked: true, blocked: true, message: error.code === 'SECURE_CONTEXT_REQUIRED' ? '请使用本机地址或 HTTPS 连接打开，然后重新检查。' : '暂时无法读取课堂。已有内容未被改动，请重新检查。', tone: 'error', retry: 'recover' });
    }
  }
  async function start(fields = state.fields) {
    if (!active || state.busy || state.blocked || state.screen !== 'home') return;
    const values = { observer: fields.observer.trim(), target: fields.target.trim() };
    if (!values.observer || !values.target) return;
    if (intent && !sameFields(intent.fields, values)) {
      if (!intent.knownAbsent) return;
      intent = null;
    }
    if (!intent) {
      const resumed = state.session?.status === 'not_started' ? state.session : null;
      if (resumed && !sameFields(fieldsOf(resumed), values)) return;
      intent = { id: resumed?.id || makeId(), fields: values, createOperation: makeId(), startOperation: makeId(), resumed: Boolean(resumed), knownAbsent: false };
    }
    let operation = intent;
    const ticket = ++serial;
    emit({ phase: 'saving', busy: true, locked: true, fields: operation.fields, message: '正在保存课堂…', help: '保存完成后进入观察', retry: null, tone: 'info', transition: false });
    const success = session => { checkRead(session, operation.id, operation.fields); if (session.status === 'not_started') throw new Error('START_UNCONFIRMED'); stable(session, session.status === 'observing'); };
    try {
      if (service.prepareStart) {
        operation = intent = await service.prepareStart(operation);
        if (!current(ticket)) return;
      }
      if (!operation.resumed) await service.create(operation.id, operation.fields, operation.createOperation);
      if (!current(ticket)) return;
      await service.start(operation.id, operation.startOperation);
      if (!current(ticket)) return;
      const session = await service.read(operation.id);
      if (current(ticket)) success(session);
    } catch (error) {
      if (!current(ticket)) return;
      if (error.code === 'LOCATION_CHANGED') {
        emit({ phase: 'recovering', busy: false, locked: true, blocked: true, message: '本机课堂状态已变化，正在重新检查…' });
        await recover(); return;
      }
      emit({ phase: 'verifying', message: '正在核对课堂状态…' });
      try {
        const session = await service.read(operation.id);
        if (!current(ticket)) return;
        if (session && session.status !== 'not_started') { success(session); return; }
        if (session) checkRead(session, operation.id, operation.fields);
        operation.knownAbsent = session === null && !service.durableIntent;
        emit({ phase: 'start-error', busy: false, locked: Boolean(session) || Boolean(service.durableIntent), blocked: false, message: session ? '课堂尚未开始。观察背景已保留，点击 Go 重试。' : '课堂保存失败。填写内容已保留，点击 Go 重试。', help: '', session, retry: 'start', tone: 'error' });
      } catch {
        if (current(ticket)) emit({ phase: 'unconfirmed', busy: false, locked: true, blocked: false, message: '暂未确认课堂是否保存。点击 Go 重新核对并继续。', help: '核对完成前保留本次观察背景', retry: 'start', tone: 'error' });
      }
    }
  }
  async function end() {
    if (!active || state.busy || state.session?.status !== 'observing' || !canEnd(state.session)) return;
    const id = state.session.id, fields = fieldsOf(state.session), ticket = ++serial;
    endOperation ||= makeId();
    emit({ phase: 'ending', busy: true, message: '正在保存结束状态…', retry: null, tone: 'info', transition: false });
    try {
      await service.end(id, endOperation);
      if (!current(ticket)) return;
      const session = checkRead(await service.read(id), id, fields);
      if (!current(ticket)) return;
      if (session.status !== 'ended') throw new Error('END_UNCONFIRMED');
      stable(session);
    } catch {
      if (!current(ticket)) return;
      emit({ message: '正在核对课堂状态…' });
      try {
        const session = checkRead(await service.read(id), id, fields);
        if (!current(ticket)) return;
        if (session.status === 'ended') { stable(session); return; }
        if (session.status !== 'observing') throw new Error('END_UNCONFIRMED');
        emit({ session, phase: 'end-error', busy: false, message: blocked(session) ? '课堂中已有记录或待处理事项，暂不能结束。' : '结束未保存，课堂仍在进行中。可以重试。', tone: 'error', retry: 'end' });
      } catch {
        if (current(ticket)) emit({ phase: 'end-unconfirmed', busy: false, message: '暂未确认结束状态，请重新检查。', tone: 'error', retry: 'recover' });
      }
    }
  }
  function newClass() {
    if (!active || state.busy || state.session?.status !== 'ended') return;
    serial++; intent = null; endOperation = null;
    emit({ screen: 'home', phase: 'empty', fields: { observer: '', target: '' }, session: null, busy: false, locked: false, blocked: false, message: '', help: '', tone: 'info', retry: null, transition: false });
  }
  return { recover, start, end, newClass, snapshot: () => copy(state),
    retry() { return state.retry === 'start' ? start() : state.retry === 'end' ? end() : recover(); },
    destroy() { active = false; serial++; },
  };
}
