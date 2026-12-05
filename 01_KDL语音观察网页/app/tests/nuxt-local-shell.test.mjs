import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalExportSurfaces } from '../frontend-pilot/src/services/local-export-surfaces.ts';
import { directionColor, directionPosition, mountDirectionSlider } from '../frontend-pilot/src/motion/direction-slider.ts';

const source = (ended = true) => ({ snapshot: () => ({ ended }) });
const host = () => ({ isConnected: true });
test('a local export surface retains the original controller and repeated opens do not create another owner', () => {
  const surfaces = createLocalExportSurfaces(), controller = source(), shell = host(); let returned = 0;
  surfaces.open({ controller, host: shell, onReturn() { returned++; } });
  const entry = surfaces.entries.value[0];
  surfaces.open({ controller, host: shell, onReturn() { throw Error('replacement callback'); } });
  assert.equal(surfaces.entries.value.length, 1); assert.equal(surfaces.entries.value[0], entry); assert.equal(entry.controller, controller);
  surfaces.finish(entry); surfaces.finish(entry); assert.equal(returned, 1); assert.equal(surfaces.entries.value.length, 0);
});
test('unfinished classrooms and unavailable source scopes cannot open a local export page', () => {
  const surfaces = createLocalExportSurfaces(), shell = host();
  surfaces.open({ controller: source(false), host: shell, onReturn() {} });
  surfaces.open({ controller: source(), host: shell, isCurrent: () => false, onReturn() {} });
  shell.isConnected = false; surfaces.open({ controller: source(), host: shell, onReturn() {} });
  assert.deepEqual(surfaces.entries.value, []);
});
test('identity invalidation is monotonic and cannot restore an old export callback', () => {
  const surfaces = createLocalExportSurfaces(); let current = true, returned = 0;
  surfaces.open({ controller: source(), host: host(), isCurrent: () => current, onReturn() { returned++; } });
  const entry = surfaces.entries.value[0]; assert.equal(entry.isCurrent(), true);
  current = false; assert.equal(entry.isCurrent(), false); current = true; assert.equal(entry.isCurrent(), false);
  surfaces.finish(entry); assert.equal(returned, 0);
});
test('clearing an account removes its surfaces without returning or destroying a pending controller', () => {
  const surfaces = createLocalExportSurfaces(); let destroyed = 0, returned = 0;
  const controller = { ...source(), destroy() { destroyed++; } }, handle = surfaces.open({ controller, host: host(), onReturn() { returned++; } });
  const previous = surfaces.entries.value[0]; surfaces.clear(); assert.equal(previous.isCurrent(), false);
  surfaces.open({ controller: source(), host: host(), onReturn() { returned++; } });
  handle.destroy(); surfaces.finish(previous); assert.equal(surfaces.entries.value.length, 1); assert.equal(destroyed, 0); assert.equal(returned, 0);
  surfaces.destroy(); assert.throws(() => surfaces.open({ controller, host: host(), onReturn() {} }), /LOCAL_EXPORT_SURFACES_CLOSED/);
});
test('replacing a surface invalidates the previous selection without replacing its data or causing a return', () => {
  const surfaces = createLocalExportSurfaces(); let returned = 0;
  surfaces.open({ controller: source(), host: host(), onReturn() { returned++; } }); const previous = surfaces.entries.value[0];
  surfaces.open({ controller: source(), host: host(), onReturn() {} });
  assert.equal(previous.isCurrent(), false); assert.notEqual(surfaces.entries.value[0], previous); assert.equal(returned, 0);
});

class Node extends EventTarget {
  dataset = {}; attrs = new Map(); captured = new Set(); clientWidth = 300; offsetWidth = 88; checked = false; disabled = false; inert = false;
  style = { setProperty: (name, value) => { this.style[name] = value; } };
  classes = new Set(); classList = { add: name => this.classes.add(name), remove: name => this.classes.delete(name), toggle: (name, enabled) => enabled ? this.classes.add(name) : this.classes.delete(name) };
  setAttribute(name, value) { this.attrs.set(name, value); }
  getBoundingClientRect() { return { left: 0, top: 0, width: 300, height: 56 }; }
  closest(name) { return name === '.thumb' && this.classes.has('thumb') ? this : null; }
  focus() {}
  setPointerCapture(id) { this.captured.add(id); }
  hasPointerCapture(id) { return this.captured.has(id); }
  releasePointerCapture(id) { this.captured.delete(id); this.dispatchEvent(event('lostpointercapture', { pointerId: id })); }
}
function event(type, fields = {}) { return Object.assign(new Event(type, { cancelable: true }), fields); }
function slider(t, initial = 'neutral', reduced = true) {
  const original = Object.fromEntries(['Element', 'matchMedia', 'ResizeObserver', 'requestAnimationFrame', 'cancelAnimationFrame'].map(key => [key, globalThis[key]]));
  const media = Object.assign(new EventTarget(), { matches: reduced }), frames = new Map(); let serial = 0, disconnected = false;
  Object.assign(globalThis, { Element: Node, matchMedia: () => media, ResizeObserver: class { observe() {} disconnect() { disconnected = true; } }, requestAnimationFrame: fn => { frames.set(++serial, fn); return serial; }, cancelAnimationFrame: id => frames.delete(id) });
  const nodes = Object.fromEntries(['container', 'root', 'rail', 'thumb', 'label', 'checkbox'].map(key => [key, new Node()])); nodes.thumb.classes.add('thumb');
  const changes = [], motion = mountDirectionSlider(nodes, initial, value => changes.push(value));
  t.after(() => { motion.destroy(); Object.assign(globalThis, original); });
  return { ...nodes, changes, motion, media, frames, disconnected: () => disconnected,
    key(key) { nodes.thumb.dispatchEvent(event('keydown', { key })); },
    down(x) { nodes.rail.dispatchEvent(event('pointerdown', { pointerId: 7, clientX: x, isPrimary: true, button: 0 })); },
    move(x) { nodes.rail.dispatchEvent(event('pointermove', { pointerId: 7, clientX: x })); },
    up(cancel = false) { nodes.rail.dispatchEvent(event(cancel ? 'pointercancel' : 'pointerup', { pointerId: 7 })); },
    flush() { for (let i = 1; frames.size && i < 500; i++) { const next = [...frames.entries()]; frames.clear(); for (const [, fn] of next) fn(performance.now() + i * 1000 / 60); } },
  };
}
test('direction slider preserves the three business values and continuous red blue green colors', () => {
  assert.deepEqual(['reverse', 'neutral', 'support', 'not_evaluable'].map(directionPosition), [0, .5, 1, .5]);
  assert.deepEqual([0, .25, .5, .75, 1].map(directionColor), [[201,52,48], [111,73,144], [21,94,239], [29,114,152], [36,134,65]]);
});
test('keyboard direction changes clamp at the ends and keep accessible value labels', t => {
  const s = slider(t); s.key('End'); s.key('ArrowRight'); assert.equal(s.root.dataset.value, '1'); assert.equal(s.thumb.attrs.get('aria-valuetext'), '正向');
  s.key('Home'); s.key('ArrowLeft'); assert.equal(s.root.dataset.position, '0.0000'); assert.equal(s.thumb.attrs.get('aria-valuenow'), '-1'); assert.equal(s.changes.at(-1), 'reverse');
});
test('unavailable toggling preserves the prior direction and locks only the direction control', t => {
  const s = slider(t, 'support'); s.checkbox.checked = true; s.checkbox.dispatchEvent(event('change')); s.motion.setValue('not_evaluable');
  assert.equal(s.changes.at(-1), 'not_evaluable'); assert.equal(s.thumb.disabled, true); assert.equal(s.checkbox.disabled, false);
  s.key('Home'); assert.equal(s.changes.length, 1); s.checkbox.checked = false; s.checkbox.dispatchEvent(event('change'));
  assert.equal(s.changes.at(-1), 'support'); assert.equal(s.thumb.disabled, false); assert.equal(s.root.dataset.value, '1');
});
test('cancelled dragging returns to the initial direction while a completed drag snaps to its value', t => {
  const s = slider(t); s.down(299); assert.equal(s.rail.hasPointerCapture(7), true); s.up(true); assert.equal(s.changes.at(-1), 'neutral');
  s.down(48); s.up(); assert.equal(s.changes.at(-1), 'reverse'); assert.equal(s.root.dataset.position, '0.0000'); assert.equal(s.rail.hasPointerCapture(7), false);
});
test('read-only updates cancel an in-progress pointer without issuing a user change', t => {
  const s = slider(t); s.down(299); s.motion.setReadonly(true); s.key('Home'); s.up(); s.checkbox.checked = true; s.checkbox.dispatchEvent(event('change'));
  assert.deepEqual(s.changes, []); assert.equal(s.container.inert, true); assert.equal(s.checkbox.disabled, true); assert.equal(s.thumb.disabled, true);
});
test('spring and reduced motion settle without leaving frames or late callbacks after disposal', t => {
  const s = slider(t, 'neutral', false); s.down(299); s.flush(); assert.ok(Number(s.root.dataset.scale) > 1.1); s.up(); s.flush(); assert.equal(s.root.dataset.position, '1.0000'); assert.equal(s.root.dataset.scale, '1.0000');
  s.down(48); const before = s.changes.length; s.motion.destroy(); s.key('Home'); s.up(); assert.equal(s.changes.length, before); assert.equal(s.frames.size, 0); assert.equal(s.disconnected(), true);
});
