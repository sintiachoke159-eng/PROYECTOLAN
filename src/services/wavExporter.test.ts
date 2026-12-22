import assert from 'node:assert/strict';
import test from 'node:test';
import { encodeAudioBufferToWav, estimateWavExportMemory } from './wavExporter';

function makeMockAudioBuffer(channels: number, sampleRate: number, frames: number) {
  const data = Array.from({ length: channels }, (_, ch) => {
    const arr = new Float32Array(frames);
    for (let i = 0; i < frames; i += 1) {
      arr[i] = Math.sin((2 * Math.PI * (ch === 0 ? 440 : 660) * i) / sampleRate) * 0.5;
    }
    return arr;
  });
  return {
    numberOfChannels: channels,
    sampleRate,
    length: frames,
    getChannelData: (ch: number) => data[ch],
  };
}

function readWavHeader(blob: Blob): Promise<{
  riff: string;
  wave: string;
  audioFormat: number;
  channels: number;
  sampleRate: number;
  bitsPerSample: number;
  dataBytes: number;
}> {
  return blob.arrayBuffer().then((buf) => {
    const view = new DataView(buf);
    const str = (offset: number, len: number) =>
      String.fromCharCode(...new Uint8Array(buf, offset, len));
    return {
      riff: str(0, 4),
      wave: str(8, 4),
      audioFormat: view.getUint16(20, true),
      channels: view.getUint16(22, true),
      sampleRate: view.getUint32(24, true),
      bitsPerSample: view.getUint16(34, true),
      dataBytes: view.getUint32(40, true),
    };
  });
}

test('encodeAudioBufferToWav produces valid 16-bit PCM RIFF/WAVE payload', async () => {
  const buffer = makeMockAudioBuffer(2, 44100, 1024);
  const blob = encodeAudioBufferToWav(buffer, 16);
  const header = await readWavHeader(blob);
  assert.equal(header.riff, 'RIFF');
  assert.equal(header.wave, 'WAVE');
  assert.equal(header.audioFormat, 1);
  assert.equal(header.channels, 2);
  assert.equal(header.sampleRate, 44100);
  assert.equal(header.bitsPerSample, 16);
  assert.equal(header.dataBytes, 1024 * 2 * 2);
  assert.equal(blob.size, 44 + header.dataBytes);
});

test('encodeAudioBufferToWav produces valid 24-bit PCM RIFF/WAVE payload', async () => {
  const buffer = makeMockAudioBuffer(2, 48000, 512);
  const blob = encodeAudioBufferToWav(buffer, 24);
  const header = await readWavHeader(blob);
  assert.equal(header.audioFormat, 1);
  assert.equal(header.sampleRate, 48000);
  assert.equal(header.bitsPerSample, 24);
  assert.equal(header.dataBytes, 512 * 2 * 3);
  assert.equal(blob.size, 44 + header.dataBytes);
});

test('encodeAudioBufferToWav produces valid 32-bit IEEE Float RIFF/WAVE payload', async () => {
  const buffer = makeMockAudioBuffer(2, 48000, 256);
  const blob = encodeAudioBufferToWav(buffer, 32);
  const header = await readWavHeader(blob);
  assert.equal(header.audioFormat, 3);
  assert.equal(header.sampleRate, 48000);
  assert.equal(header.bitsPerSample, 32);
  assert.equal(header.dataBytes, 256 * 2 * 4);
  assert.equal(blob.size, 44 + header.dataBytes);
});

test('estimateWavExportMemory scales proportionally with bit depth and sample rate', () => {
  const est16 = estimateWavExportMemory(180, 12, 44100, 16);
  const est24 = estimateWavExportMemory(180, 12, 44100, 24);
  const est32 = estimateWavExportMemory(180, 12, 48000, 32);
  assert.ok(est24.wavMb > est16.wavMb);
  assert.ok(est32.wavMb > est24.wavMb);
  assert.ok(est32.totalEstimatedMb > est16.totalEstimatedMb);
});
