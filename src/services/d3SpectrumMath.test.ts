import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildLogFrequencyBins,
  buildStereoLogBins,
  detectPeakFrequency,
  formatHzLabel,
  frequencyToMusicalNote,
  smoothSpectrumArray,
  updatePeakHolds,
} from './d3SpectrumMath.ts';

test('buildLogFrequencyBins maps FFT buffers onto monotonically increasing log frequency bands', () => {
  const sampleRate = 48000;
  const fftSize = 1024;
  const freqData = new Uint8Array(fftSize / 2);
  // Strong sine tone near 1 kHz: bin = 1000 / (48000 / 1024) ≈ 21
  freqData[21] = 255;

  const bins = buildLogFrequencyBins(freqData, sampleRate, fftSize, 64, 20, 20000, -85);
  assert.equal(bins.length, 64);

  for (let i = 1; i < bins.length; i += 1) {
    assert.ok(bins[i].centerHz > bins[i - 1].centerHz);
  }

  const peak = detectPeakFrequency(bins);
  assert.ok(peak !== null);
  assert.ok(peak!.hz > 850 && peak!.hz < 1200, `Expected peak near 1 kHz, got ${peak!.hz}`);
  assert.ok(peak!.magnitude > 0.6 && peak!.magnitude <= 1, `Expected strong peak magnitude, got ${peak!.magnitude}`);
  assert.ok(peak!.note !== null);
});

test('buildLogFrequencyBins returns zero magnitudes when no signal buffer is provided', () => {
  const bins = buildLogFrequencyBins(null, 48000, 1024, 32);
  assert.equal(bins.length, 32);
  assert.ok(bins.every((b) => b.magnitude === 0));
  assert.equal(detectPeakFrequency(bins), null);
});

test('buildStereoLogBins keeps independent L/R energies', () => {
  const left = new Uint8Array(512);
  const right = new Uint8Array(512);
  left[2] = 240; // low bass only on left
  right[180] = 220; // highs only on right

  const stereo = buildStereoLogBins(left, right, 48000, 1024, 48);
  assert.equal(stereo.length, 48);
  const maxLeftBin = stereo.reduce((a, b) => (b.left > a.left ? b : a));
  const maxRightBin = stereo.reduce((a, b) => (b.right > a.right ? b : a));
  assert.ok(maxLeftBin.centerHz < 300);
  assert.ok(maxRightBin.centerHz > 5000);
});

test('smoothSpectrumArray uses faster attack than release and updatePeakHolds delays decay', () => {
  const risen = smoothSpectrumArray([0, 0], [1, 0.5], 0.7, 0.15);
  assert.ok(Math.abs(risen[0] - 0.7) < 1e-6);

  const fallen = smoothSpectrumArray([1], [0], 0.7, 0.15);
  assert.ok(Math.abs(fallen[0] - 0.85) < 1e-6);

  let state = updatePeakHolds([0], [0], [0.9], 0.016, 0.5, 0.4);
  assert.equal(state.peaks[0], 0.9);
  assert.equal(state.holdTimers[0], 0.5);

  // During hold window peak stays latched
  state = updatePeakHolds(state.peaks, state.holdTimers, [0.1], 0.25, 0.5, 0.4);
  assert.equal(state.peaks[0], 0.9);

  // After hold window expires peak decays smoothly
  state = updatePeakHolds(state.peaks, state.holdTimers, [0.1], 0.25, 0.5, 0.4);
  state = updatePeakHolds(state.peaks, state.holdTimers, [0.1], 0.25, 0.5, 0.4);
  assert.ok(state.peaks[0] < 0.9 && state.peaks[0] >= 0.1);
});

test('frequencyToMusicalNote and formatHzLabel format accurately', () => {
  assert.equal(frequencyToMusicalNote(440)?.label, 'A4');
  assert.equal(frequencyToMusicalNote(261.63)?.label, 'C4');
  assert.equal(frequencyToMusicalNote(5), null);
  assert.equal(formatHzLabel(60), '60 Hz');
  assert.equal(formatHzLabel(1000), '1 kHz');
  assert.equal(formatHzLabel(2500), '2.5 kHz');
  assert.equal(formatHzLabel(16000), '16 kHz');
});
