import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeRawChannels,
  decodeUncompressedAiff,
  detectAudioFormat,
  formatFileSizeMb,
  formatTimeWithTenths,
  inspectAudioBitDepth,
} from './waveformAnalyzer.ts';

function buildMinimalWavHeader(bitDepth: number): ArrayBuffer {
  const buf = new ArrayBuffer(44);
  const v = new DataView(buf);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) v.setUint8(off + i, s.charCodeAt(i));
  };
  write(0, 'RIFF');
  v.setUint32(4, 36, true);
  write(8, 'WAVE');
  write(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 2, true);
  v.setUint32(24, 44100, true);
  v.setUint32(28, 44100 * 2 * (bitDepth / 8), true);
  v.setUint16(32, 2 * (bitDepth / 8), true);
  v.setUint16(34, bitDepth, true);
  write(36, 'data');
  v.setUint32(40, 0, true);
  return buf;
}

function buildMinimalAiff16Bit(samples: number[], sampleRate = 44100): ArrayBuffer {
  const numFrames = samples.length;
  const ssndDataBytes = numFrames * 2;
  const commChunkSize = 18;
  const ssndChunkSize = 8 + ssndDataBytes;
  const formSize = 4 + (8 + commChunkSize) + (8 + ssndChunkSize);
  const buf = new ArrayBuffer(8 + formSize);
  const v = new DataView(buf);
  const write = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) v.setUint8(off + i, s.charCodeAt(i));
  };

  write(0, 'FORM');
  v.setUint32(4, formSize, false);
  write(8, 'AIFF');
  write(12, 'COMM');
  v.setUint32(16, commChunkSize, false);
  v.setInt16(20, 1, false); // mono
  v.setUint32(22, numFrames, false);
  v.setInt16(26, 16, false); // 16-bit
  // Encode 44100 as 80-bit IEEE extended float
  if (sampleRate === 44100) {
    v.setUint16(28, 0x400e, false);
    v.setUint32(30, 0xac440000, false);
    v.setUint32(34, 0, false);
  }
  write(38, 'SSND');
  v.setUint32(42, ssndChunkSize, false);
  v.setUint32(46, 0, false);
  v.setUint32(50, 0, false);
  let ptr = 54;
  for (const s of samples) {
    const i16 = Math.max(-32768, Math.min(32767, Math.round(s * 32767)));
    v.setInt16(ptr, i16, false);
    ptr += 2;
  }
  return buf;
}

test('analyzeRawChannels measures unclamped peak > 0 dBFS, RMS, crest factor, and clipping accurately', () => {
  const sr = 1000;
  const len = 1000; // 1 second
  const left = new Float32Array(len);
  const right = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    left[i] = 0.25;
    right[i] = -0.25;
  }
  // Inject raw unclamped MP3-style overshoot (+1.58 dBFS -> ~1.2 linear) at t = 0.5s
  left[500] = 1.2;
  right[500] = -1.1;

  const result = analyzeRawChannels([left, right], {
    fileName: 'test-overs.mp3',
    format: 'MP3',
    sampleRate: sr,
    fileSizeBytes: 1024 * 1024,
  });

  assert.ok(result.peakDbfs > 1.5 && result.peakDbfs < 1.7, `Expected ~1.58 dBFS, got ${result.peakDbfs}`);
  assert.ok(result.truePeakDbfs >= result.peakDbfs);
  assert.equal(result.clippingProbable, true);
  assert.equal(result.clippedSamples, 2);
  assert.equal(result.totalSamples, 2000);
  assert.equal(result.clippingPercent, 0.1);
  assert.ok(result.clippingTimestamps.includes(0.5));
  assert.ok(Math.abs(result.crestFactorDb - (result.peakDbfs - result.rmsDbfs)) < 0.05);
  // Original array must stay unmodified
  assert.equal(left[500], Math.fround(1.2));
});

test('inspectAudioBitDepth reads real bit depth from WAV and AIFF headers', () => {
  assert.equal(inspectAudioBitDepth(buildMinimalWavHeader(16), 'WAV'), 16);
  assert.equal(inspectAudioBitDepth(buildMinimalWavHeader(24), 'WAV'), 24);
  assert.equal(inspectAudioBitDepth(buildMinimalAiff16Bit([0, 0.5, -0.5]), 'AIFF'), 16);
});

test('decodeUncompressedAiff decodes big-endian 16-bit PCM cleanly without Safari', () => {
  const buf = buildMinimalAiff16Bit([0, 0.5, -0.5, 0.25]);
  const decoded = decodeUncompressedAiff(buf);
  assert.equal(decoded.channels, 1);
  assert.equal(decoded.bitDepth, 16);
  assert.equal(decoded.sampleRate, 44100);
  assert.equal(decoded.channelData[0].length, 4);
  assert.ok(Math.abs(decoded.channelData[0][1] - 0.5) < 0.001);
  assert.ok(Math.abs(decoded.channelData[0][2] + 0.5) < 0.001);
});

test('detectAudioFormat and display formatters handle common formats and times', () => {
  assert.equal(detectAudioFormat({ name: 'song.aiff', type: '' }), 'AIFF');
  assert.equal(detectAudioFormat({ name: 'song.aif', type: '' }), 'AIFF');
  assert.equal(detectAudioFormat({ name: 'track.flac', type: '' }), 'FLAC');
  assert.equal(formatTimeWithTenths(205.34), '3:25.3');
  assert.equal(formatFileSizeMb(4.4 * 1024 * 1024), '4.4 MB');
});
