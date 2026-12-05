import { processingStages } from '../../fusion/processing-progress.mjs';

export type ProgressStage = 'awaiting_text' | 'awaiting_sync' | 'queued' | 'analyzing' | 'blocked'
  | 'needs_subject' | 'needs_review' | 'reviewed' | 'no_candidates';
export type ProgressFilter = 'pending' | 'done' | 'all';
export interface ProgressRow {
  id: string;
  sequence: number | string;
  parentId: string | null;
  stage: ProgressStage;
  text: string;
  subjectNames: string[];
  reason: string;
  canOpen: boolean;
}
export interface LocalProcessingProgress {
  schema: 'kdl.fusion.processing.v1';
  sourceCount: number;
  derivedCount: number;
  total: number;
  analyzed: number;
  counts: Record<ProgressStage, number>;
  rows: ProgressRow[];
  needsAttention: number;
  syncState: 'current' | 'unavailable' | 'pending';
  lastSyncedAt: string | null;
  pipelineComplete: boolean;
  reviewComplete: boolean;
  scope: string[];
}

// These helpers format the original controller's read-only projection. They
// never calculate analysis results, synchronize records or retry model work.
export const progressStageLabels = Object.fromEntries(processingStages.map(stage => [stage.id, stage.label])) as Record<ProgressStage, string>;
const finishedStages: ReadonlySet<ProgressStage> = new Set(['reviewed', 'no_candidates']);

export function filteredProgressRows(progress: LocalProcessingProgress | undefined, filter: ProgressFilter): ProgressRow[] {
  return progress?.rows.filter(row => filter === 'all' || finishedStages.has(row.stage) === (filter === 'done')) ?? [];
}

export function progressConnection(progress: LocalProcessingProgress | undefined): string {
  if (!progress) return '';
  const stamp = progress.lastSyncedAt ? new Date(progress.lastSyncedAt).toLocaleTimeString('zh-CN', { hour12: false }) : '';
  if (progress.syncState === 'current') return `最近同步 ${stamp}`;
  if (progress.syncState === 'unavailable') return `同步暂不可用${stamp ? ' · 最近同步 ' + stamp : ''}，以下为已有状态`;
  return '正在同步课堂状态';
}

export function progressSummary(progress: LocalProcessingProgress | undefined): string {
  return progress ? `${progress.sourceCount} 条原始记录 · 当前 ${progress.total} 条处理项 · 已分析 ${progress.analyzed} 条` : '课堂状态正在加载';
}

export function progressEmptyText(progress: LocalProcessingProgress, filter: ProgressFilter): string {
  if (progress.total === 0) return '本课还没有记录。';
  return filter === 'pending' ? '当前没有待处理项。' : filter === 'done' ? '暂时没有已处理项。' : '暂无记录。';
}
