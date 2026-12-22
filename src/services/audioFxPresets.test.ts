import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  EQ_MAX_GAIN,
  EQ_MIN_GAIN,
  clampEqGain,
  computeBassEnergy,
  matchEqPreset,
  normalizeEqBands,
} from './audioFxPresets.ts';

test('clampEqGain constrains values to [-12, 12] in 0.5 dB steps', () => {
  assert.equal(clampEqGain(25), EQ_MAX_GAIN);
  assert.equal(clampEqGain(-25), EQ_MIN_GAIN);
  assert.equal(clampEqGain(3.26), 3.5);
  assert.equal(clampEqGain(Number.NaN), 0);
});

test('normalizeEqBands always returns a valid 5-band tuple', () => {
  assert.deepEqual(normalizeEqBands([100, -50, 2.2, 0, '3.5']), [12, -12, 2, 0, 3.5]);
  assert.deepEqual(normalizeEqBands([1, 2]), [0, 0, 0, 0, 0]);
  assert.deepEqual(normalizeEqBands(null), [0, 0, 0, 0, 0]);
});

test('matchEqPreset detects known presets and falls back to custom', () => {
  assert.equal(matchEqPreset([0, 0, 0, 0, 0]), 'flat');
  assert.equal(matchEqPreset([6, 2, -1, 3, 5]), 'club_dj');
  assert.equal(matchEqPreset([1, 2, 3, 4, 5]), 'custom');
});

test('computeBassEnergy normalizes low-frequency FFT bins into [0, 1]', () => {
  assert.equal(computeBassEnergy([]), 0);
  assert.equal(computeBassEnergy([0, 0, 0, 0, 0, 0, 0, 0]), 0);
  assert.equal(computeBassEnergy([255, 255, 0, 0, 0, 0, 0, 0]), 1);
  const mid = computeBassEnergy([127.5, 127.5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.ok(mid > 0.49 && mid < 0.51);
});
