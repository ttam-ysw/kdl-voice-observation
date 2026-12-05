import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectVueComponent } from '../scripts/verify-ui-components.mjs';
test('ordinary pages cannot bypass common buttons, fields or modal ownership', () => {
  const result = inspectVueComponent('frontend-pilot/src/components/Example.vue', `<script setup>import {DialogRoot} from 'reka-ui';function open(){node.showModal()}</script><template><dialog><button class="online-button">Save</button><input/><textarea/><select/></dialog></template>`);
  for (const kind of ['DIRECT_REKA_IMPORT','NATIVE_MODAL_CONTROLLER','NATIVE_DIALOG','NATIVE_BUTTON','NATIVE_FIELD','LEGACY_CONTROL_SKIN']) assert.ok(result.violations.some(value => value.kind === kind), kind);
});
test('domain exception identifies exact control rather than exempting its whole page', () => {
  const result = inspectVueComponent('frontend-pilot/src/components/ObservationRecorder.vue', '<template><button data-testid="record-button" @pointerdown="start">Record</button><button>Other action</button></template>');
  assert.equal(result.nativeExceptions.length, 1); assert.equal(result.violations.filter(value => value.kind === 'NATIVE_BUTTON').length, 1);
});
test('public component usage preserves event traceability and is not a raw element bypass', () => {
  const result = inspectVueComponent('frontend-pilot/src/components/Example.vue', '<template><KdlButton tone="blue" @click="save">Save</KdlButton><KdlInput v-model="name"/><KdlDialog title="Edit"/></template>');
  assert.equal(result.violations.length, 0); assert.equal(result.components.length, 3); assert.deepEqual(result.components[0].events, [{ name: 'click', expression: 'save' }]);
});
test('primitive implementation may own native semantics but may not restart a native modal', () => {
  const result = inspectVueComponent('frontend-pilot/src/ui/components/KdlButton.vue', '<script setup>node.showModal()</script><template><button><slot/></button></template>');
  assert.deepEqual(result.violations.map(value => value.kind), ['NATIVE_MODAL_CONTROLLER']);
});
test('dynamic Vue class expressions detect legacy literal skins without matching CSS or comments', () => {
  const result = inspectVueComponent('frontend-pilot/src/components/Example.vue', `<template><KdlButton :class="active ? 'is-primary' : 'is-danger'"/><KdlButton :class="['is-blue', {standard: enabled}]"/><KdlButton :class="active /* is-primary */ ? 'safe' : 'plain'"/></template><style>.is-primary{color:red}</style>`);
  assert.equal(result.violations.length,2);
  assert.deepEqual(result.violations.map(value=>value.detail),['is-primary, is-danger','is-blue, standard']);
});
