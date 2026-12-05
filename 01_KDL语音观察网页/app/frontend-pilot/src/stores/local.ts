import { ref, shallowRef } from 'vue';
import { defineStore } from 'pinia';
import { openPortalRepository as openFusionPortalStore } from '../services/portal-repository.ts';
import { localMetadata, assertLocalOwner } from '../local-contracts.ts';
import type { LocalMetadata, PortalMetadataStore } from '../local-contracts.ts';
import { stale } from '../contracts.ts';
export const useLocalStore = defineStore('localClassrooms', () => {
  const owner = ref(''), metadata = shallowRef<LocalMetadata>({ candidates: [], classes: [] });
  const statuses = ref<Record<string, 'draft' | 'ongoing' | 'ended' | 'unknown'>>({});
  const loading = ref(false), writing = ref(false), error = ref(''), selectedId = ref('');
  let repository: PortalMetadataStore | null = null, generation = 0;
  function clear() { generation++; repository?.close(); repository = null; owner.value = ''; selectedId.value = ''; metadata.value = { candidates: [], classes: [] }; statuses.value = {}; error.value = ''; loading.value = writing.value = false; }
  async function load(memberId: string) {
    if (writing.value) return;
    if (memberId !== owner.value) { clear(); owner.value = memberId; }
    const ticket = ++generation; loading.value = true; error.value = '';
    try {
      if (!repository) { const next = await openFusionPortalStore(memberId); if (ticket !== generation) { next.close(); throw stale(); } repository = next; }
      const value = localMetadata(await repository.read(), memberId);
      const { openCollectionRuntime } = await import('../services/collection-runtime.ts');
      const runtime = await openCollectionRuntime(), states: typeof statuses.value = {};
      try { for (const c of value.classes) {
        try { const s = await runtime.data.readMetadata(c.id); states[c.id] = s.session.sessionStatus === 'ended' ? 'ended' : s.session.sessionStatus === 'observing' ? 'ongoing' : 'draft'; }
        catch (e) { states[c.id] = e instanceof Error && 'code' in e && e.code === 'SESSION_NOT_FOUND' ? 'draft' : 'unknown'; }
      }
      } finally { await runtime.close(); }
      if (ticket !== generation) throw stale(); metadata.value = value; statuses.value = states;
    } catch (e) { if (ticket !== generation) throw stale(); error.value = e instanceof Error ? e.message : '本地课堂未读完，请刷新。'; throw e; }
    finally { if (ticket === generation) loading.value = false; }
  }
  async function create(title: string) {
    if (!title.trim() || title.trim().length > 80) throw Error('请输入80字以内的课堂名称。');
    if (!repository || writing.value || loading.value) throw Error('本地课堂尚未就绪，请刷新后继续。');
    const ticket = generation, memberId = owner.value; writing.value = true;
    const c = { id: crypto.randomUUID(), title: title.trim(), selected: [], observer: memberId, createdAt: new Date().toISOString() };
    try { const value = { ...metadata.value, classes: [...metadata.value.classes, c] }; await repository.save(value); assertLocalOwner(memberId, owner.value); if (ticket !== generation) throw stale(); metadata.value = value; statuses.value[c.id] = 'draft'; return c.id; }
    catch (e) { if (ticket === generation) error.value = e instanceof Error ? e.message : '创建未完成，请刷新核对。'; throw e; }
    finally { if (ticket === generation) writing.value = false; }
  }
  async function saveCandidates(names: string[]) {
    const next = [...new Set(names.map(n => n.trim()).filter(Boolean))];
    if (next.length > 10 || next.some(n => n.length > 20)) throw Error('最多10个候选对象，每个名称不超过20字。');
    if (!repository || loading.value || writing.value) throw Error('本地对象尚未就绪，请刷新后继续。');
    const ticket = generation, memberId = owner.value; writing.value = true;
    try { const value = { ...metadata.value, candidates: next, classes: metadata.value.classes.map(c => statuses.value[c.id] === 'draft' ? { ...c, selected: c.selected.filter(name => next.includes(name)) } : c) };
      await repository.save(value); assertLocalOwner(memberId, owner.value); if (ticket !== generation) throw stale(); metadata.value = value;
    } catch (e) { if (ticket === generation) error.value = e instanceof Error ? e.message : '对象保存未完成。'; throw e; }
    finally { if (ticket === generation) writing.value = false; }
  }
  return { owner, metadata, statuses, loading, writing, error, selectedId, load, create, saveCandidates, clear };
});
