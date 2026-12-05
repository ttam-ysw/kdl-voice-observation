import { shallowReactive } from 'vue';
import type { CardDock, FaceSide, FanPose, StudentCard } from './types.ts';
export interface CardEntry {
  uid: string; front: StudentCard | null; back: StudentCard | null; side: FaceSide;
  dock: CardDock; target: HTMLElement | null; home: HTMLElement | null; anchor: HTMLElement | null;
  node: HTMLButtonElement | null; turn: HTMLElement | null; pose: FanPose;
  reserved: boolean; locked: boolean; hidden: boolean; disabled: boolean;
  style: Record<string, string | number>; select(entry: CardEntry, node: HTMLButtonElement): void;
  mode: 'select' | 'review';
}
const owners = new WeakMap<HTMLElement, { scene: CardScene; entry: CardEntry }>();
export function cardOwner(node: HTMLElement | undefined) { return node ? owners.get(node) : undefined; }
export interface CardScene {
  entries: CardEntry[]; create(card?: StudentCard): CardEntry; remove(entry: CardEntry): void;
  register(entry: CardEntry, node: HTMLButtonElement | null): void; dispose(): void;
}
/** One Vue owner renders each physical card. Domain IDs may change during a
 * double-sided wave, whereas uid remains stable through Teleport destinations. */
export function createCardScene(): CardScene {
  const prefix = 'card-' + crypto.randomUUID(); let sequence = 0;
  const state = shallowReactive({ entries: [] as CardEntry[] });
  const scene: CardScene = {
    get entries() { return state.entries; },
    create(card) {
      const entry: CardEntry = shallowReactive({ uid: prefix + '-' + ++sequence, front: card ?? null, back: null, side: 0,
        dock: 'fan', target: null, home: null, anchor: null, node: null, turn: null, pose: { left: 0, top: 0, angle: 0, layer: 0 },
        reserved: false, locked: false, hidden: false, disabled: false, style: {}, mode: 'select', select: () => {} });
      state.entries = [...state.entries, entry]; return entry;
    },
    remove(entry) { if (entry.node) owners.delete(entry.node); state.entries = state.entries.filter(e => e !== entry); },
    register(entry, node) { if (entry.node && entry.node !== node) owners.delete(entry.node); entry.node = node; if (node) owners.set(node, { scene, entry }); },
    dispose() { for (const entry of state.entries) if (entry.node) owners.delete(entry.node); state.entries = []; },
  };
  return scene;
}
export function visibleCard(entry: CardEntry): StudentCard | null { return entry.side ? entry.back : entry.front; }
export function faceSelection(card: StudentCard | null): boolean { return card?.selected === true; }
export function setCardDock(entry: CardEntry, target: HTMLElement | null, dock: CardDock) { entry.target = target; entry.dock = dock; }
