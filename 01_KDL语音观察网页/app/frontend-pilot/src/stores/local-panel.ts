import { shallowRef, ref } from 'vue';
import { defineStore } from 'pinia';
import type { LocalPanelSelection } from '../local-panels.ts';
export const useLocalPanelStore = defineStore('localPanel', () => {
  const selection = shallowRef<LocalPanelSelection | null>(null), sequence = ref(0);
  function close() { const previous = selection.value; selection.value = null; previous?.onClose(); }
  function open(value: LocalPanelSelection) { close(); sequence.value++; selection.value = value; }
  return {selection,sequence,open,close};
});
