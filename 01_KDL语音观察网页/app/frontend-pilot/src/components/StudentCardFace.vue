<script setup lang="ts">
import type { StudentCard } from '../cards/types.ts';
defineProps<{ card: StudentCard | null; side: 0 | 1; visible: boolean }>();
</script>
<template><span class="card-face" :class="[side ? 'face-back' : 'face-front', card ? 'tone-'+(['green','blue','red'].includes(card.tone)?card.tone:'red') : 'empty-face', { selected: card?.selected }]" :data-face-subject="card?.id" :aria-hidden="!visible || !card"><small class="card-corner">{{ card?.name || '' }}</small><strong>{{ card?.number ?? '' }}</strong><em :data-testid="visible ? card?.actionTestId : undefined">{{ card?.caption ?? (card?.selected ? '✓ 已选择' : '点按选择') }}</em></span></template>
