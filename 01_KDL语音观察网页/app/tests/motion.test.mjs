import test from 'node:test';
import assert from 'node:assert/strict';
import { introTokens as t, splashParticles } from '../frontend/motion-tokens.js';
test('开场时间与输入错峰在两秒内结束', () => {
  assert.equal(t.total, 2000);
  assert.ok(t.buttonDelay + t.buttonDuration <= t.textDelay);
  assert.ok(t.textDelay + t.textDuration <= t.fieldDelay);
  assert.ok(t.fieldDelay + t.fieldStagger + t.fieldDuration <= t.total);
  assert.equal(t.settleDelay + t.settleDuration, t.total);
});
test('粒子有限且可重复，沿四周短距离扩散', () => {
  const particles = splashParticles(64);
  assert.equal(particles.length, 12);
  assert.deepEqual(particles, splashParticles(64));
  for (const p of particles) {
    const distance = Math.hypot(p.dx, p.dy);
    assert.ok(distance >= t.particleMin - .001 && distance <= t.particleMax + .001);
    assert.ok(Object.values(p).every(Number.isFinite));
  }
  assert.ok(particles.some(p => p.dx < 0) && particles.some(p => p.dx > 0));
  assert.ok(particles.some(p => p.dy < 0) && particles.some(p => p.dy > 0));
});
