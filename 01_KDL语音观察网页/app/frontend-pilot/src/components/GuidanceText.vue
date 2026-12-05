<script setup lang="ts">
import { KdlButton, KdlNativeSelect } from '../ui/index.ts';

import { computed, ref, watch } from 'vue';
const props = defineProps<{ text: string; testId: string; chars?: number }>();
const index = ref(0);
const pages = computed(() => {
  const result: string[] = []; let text = '', units = 0;
  for (const point of [...props.text]) {
    const cost = point === '\n' ? 20 : 1;
    if (text && units + cost > (props.chars ?? 100)) { result.push(text); text = ''; units = 0; }
    text += point; units += cost;
  }
  result.push(text); return result;
});
watch(() => props.text, () => { index.value = 0; });
</script>
<template><div class="online-reading-pages" :data-testid="testId" :data-page="index" :data-page-count="pages.length">
  <p class="online-material-text">{{ pages[index] }}</p>
  <nav v-if="pages.length > 1" class="online-page-controls" :data-testid="testId + '-pages'" aria-label="页切换">
    <KdlButton type="button"  :data-testid="testId + '-pages-previous'" :disabled="index === 0" aria-label="上一页" @click="index--">←</KdlButton>
    <KdlNativeSelect v-model="index" aria-label="选择页" :data-testid="testId + '-pages-select'"><option v-for="(_, i) in pages" :key="i" :value="i">{{ i + 1 }} / {{ pages.length }} 页</option></KdlNativeSelect>
    <KdlButton type="button"  :data-testid="testId + '-pages-next'" :disabled="index === pages.length - 1" aria-label="下一页" @click="index++">→</KdlButton>
  </nav>
</div></template>
