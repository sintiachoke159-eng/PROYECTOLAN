import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSpectralBands,
  formatDbShort,
  getSpectralCrossoverIndices,
  resolveFilteredAmplitude,
  smoothBandValue,
  spectralBandRgb,
} from './deckSpectrum';

test('getSpectralCrossoverIndices splits bins accurately around 250 Hz and 2500 Hz', () => {
  // 48000 Hz / 512 FFT = 93.75 Hz/bin -> 250 Hz ≈ bin 3, 2500 Hz ≈ bin 27
  const split = getSpectralCrossoverIndices(256, 48000, 512);
  assert.equal(split.lowEnd, 3);
  assert.equal(split.midEnd, 27);
  assert.equal(split.highEnd, 256);

  const tiny = getSpectralCrossoverIndices(4, 48000, 8);
  assert.ok(tiny.lowEnd >= 1 && tiny.lowEnd < tiny.midEnd && tiny.midEnd < tiny.highEnd);
  assert.deepEqual(getSpectralCrossoverIndices(0), { lowEnd: 0, midEnd: 0, highEnd: 0 });
});

test('computeSpectralBands separates pure low, mid, and high energy signals', () => {
  const lowBuf = new Uint8Array(256);
  lowBuf[0] = 255;
  lowBuf[1] = 240;
  lowBuf[2] = 220;
  const lowRes = computeSpectralBands(lowBuf, 48000, 512);
  assert.equal(lowRes.dominant, 'low');
  assert.ok(lowRes.low > 0.8);
  assert.equal(lowRes.mid, 0);
  assert.equal(lowRes.high, 0);
  assert.ok(lowRes.lowDb > -3);

  const midBuf = new Uint8Array(256);
  for (let i = 6; i < 20; i += 1) midBuf[i] = 210;
  const midRes = computeSpectralBands(midBuf, 48000, 512);
  assert.equal(midRes.dominant, 'mid');
  assert.ok(midRes.mid > midRes.low && midRes.mid > midRes.high);

  const highBuf = new Uint8Array(256);
  for (let i = 35; i < 160; i += 1) highBuf[i] = 220;
  const highRes = computeSpectralBands(highBuf, 48000, 512);
  assert.equal(highRes.dominant, 'high');
  assert.ok(highRes.high > highRes.mid && highRes.high > highRes.low);

  const silent = computeSpectralBands(new Uint8Array(256), 48000, 512);
  assert.equal(silent.dominant, 'none');
  assert.equal(silent.peak, 0);
  assert.equal(silent.lowDb, -60);
});

test('smoothBandValue uses faster attack than release and clamps output', () => {
  const attacked = smoothBandValue(0.1, 0.9, 0.6, 0.15);
  const released = smoothBandValue(0.9, 0.1, 0.6, 0.15);
  assert.ok(attacked - 0.1 > 0.9 - released);
  assert.equal(smoothBandValue(0.5, 1.5, 1, 1), 1);
  assert.equal(smoothBandValue(0.5, -0.5, 1, 1), 0);
});

test('spectralBandRgb maps low to warm orange-red, mid to amber-lime, high to cyan-blue', () => {
  const lowColor = spectralBandRgb(1, 0, 0);
  const midColor = spectralBandRgb(0, 1, 0);
  const highColor = spectralBandRgb(0, 0, 1);

  assert.ok(lowColor[0] > lowColor[1] && lowColor[0] > lowColor[2]);
  assert.ok(midColor[0] > 180 && midColor[1] > 170 && midColor[2] < 100);
  assert.ok(highColor[2] > highColor[0] && highColor[1] > highColor[0]);

  const isoLow = spectralBandRgb(0.2, 0.9, 0.9, 'low');
  assert.ok(isoLow[0] > isoLow[2]);
  const isoHigh = spectralBandRgb(0.9, 0.9, 0.2, 'high');
  assert.ok(isoHigh[2] > isoHigh[0]);
});

test('formatDbShort and resolveFilteredAmplitude format and isolate cleanly', () => {
  assert.equal(formatDbShort(-60), '−∞');
  assert.equal(formatDbShort(-12.4), '−12');
  assert.equal(formatDbShort(0), '0');

  const bands = { low: 0.9, mid: 0.4, high: 0.2 };
  assert.equal(resolveFilteredAmplitude(bands, 'all'), 0.9);
  assert.equal(resolveFilteredAmplitude(bands, 'low'), 0.9);
  assert.equal(resolveFilteredAmplitude(bands, 'mid'), 0.4);
  assert.equal(resolveFilteredAmplitude(bands, 'high'), 0.2);
});
