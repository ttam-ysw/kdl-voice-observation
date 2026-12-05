import { ref } from 'vue';
import { defineStore } from 'pinia';
import type { SharingState } from '../contracts.ts';
// Metadata only. Audio, first text and recoverable jobs stay in existing durable stores.
export const useObservationStore = defineStore('observation', () => {
  const activeClassId = ref(''), recording = ref(false), sharing = ref<SharingState>({ known: false });
  function update(value: { classId: string; recording: boolean; sharing: SharingState } | null) {
    activeClassId.value = value?.classId ?? ''; recording.value = value?.recording ?? false; sharing.value = value?.sharing ?? { known: false };
  }
  return { activeClassId, recording, sharing, update };
});
