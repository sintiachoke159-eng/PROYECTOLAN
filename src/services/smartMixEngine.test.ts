import assert from 'node:assert/strict';
import test from 'node:test';
import type { LocalAudioTrack } from '../types/spotify';
import {
  analyzeAutomixTransitions,
  computeBpmSyncRatio,
  computeSmartCuePoints,
  sortTracksByFlowMode,
  suggestSmartCrossfadeSec,
} from './smartMixEngine';

function makeTrack(
  id: string,
  name: string,
  extra: Partial<LocalAudioTrack> = {}
): LocalAudioTrack {
  return {
    id,
    name,
    artist: extra.artist || 'DJ',
    album: extra.album || 'Set',
    fileName: `${name}.mp3`,
    mimeType: 'audio/mpeg',
    sizeBytes: 1000,
    durationMs: extra.durationMs || 180000,
    addedAt: '2026-12-19T00:00:00.000Z',
    ...extra,
  };
}

test('computeSmartCuePoints detects quiet intro, main drop jump, and outro decay', () => {
  const n = 200;
  const peaks = new Array<number>(n).fill(0.08);
  // Soft groove intro (10..55)
  for (let i = 10; i < 55; i += 1) peaks[i] = 0.35;
  // Strong drop section (60..165)
  for (let i = 60; i < 165; i += 1) peaks[i] = 0.9;
  // Quiet outro (165..199)
  for (let i = 165; i < n; i += 1) peaks[i] = 0.08;

  const cues = computeSmartCuePoints(peaks, 200, 120);
  assert.ok(cues);
  assert.ok(cues.inSec >= 4 && cues.inSec < 30, `unexpected inSec: ${cues.inSec}`);
  assert.ok(cues.dropSec >= 50 && cues.dropSec <= 80, `unexpected dropSec: ${cues.dropSec}`);
  assert.ok(cues.outSec >= 150 && cues.outSec <= 185, `unexpected outSec: ${cues.outSec}`);
  assert.ok(cues.inSec < cues.dropSec && cues.dropSec < cues.outSec);
});

test('computeBpmSyncRatio matches direct and octave BPMs accurately', () => {
  const direct = computeBpmSyncRatio(120, 126);
  assert.ok(direct);
  assert.equal(direct.speed, 1.05);
  assert.equal(direct.octaveMatched, false);
  assert.equal(direct.inSafeRange, true);

  const octave = computeBpmSyncRatio(128, 64);
  assert.ok(octave);
  assert.equal(octave.speed, 1);
  assert.equal(octave.octaveMatched, true);
  assert.equal(octave.inSafeRange, true);

  const bigJump = computeBpmSyncRatio(90, 128);
  assert.ok(bigJump);
  assert.equal(bigJump.inSafeRange, false);

  assert.equal(computeBpmSyncRatio(null, 120), null);
});

test('suggestSmartCrossfadeSec adapts bar length to harmonic relation', () => {
  const exactFade = suggestSmartCrossfadeSec(128, 128, 'exact');
  const clashFade = suggestSmartCrossfadeSec(128, 128, 'clash');
  assert.ok(exactFade >= 8, `expected long blend for exact key, got ${exactFade}`);
  assert.ok(clashFade <= 4.5, `expected short blend for clash, got ${clashFade}`);
  assert.ok(exactFade > clashFade);
});

test('analyzeAutomixTransitions scores ideal vs clash pairs and reports averages', () => {
  const t1 = makeTrack('t1', 'Intro', { bpm: 124, camelot: '8A', energy: 65 });
  const t2 = makeTrack('t2', 'Flow', { bpm: 126, camelot: '9A', energy: 70 });
  const t3 = makeTrack('t3', 'Clash', { bpm: 92, camelot: '2A', energy: 30 });

  const flow = analyzeAutomixTransitions([t1, t2, t3]);
  assert.equal(flow.pairs.length, 2);
  assert.equal(flow.analyzedPairCount, 2);
  assert.equal(flow.pairs[0].quality, 'ideal');
  assert.equal(flow.pairs[1].quality, 'clash');
  assert.equal(flow.clashCount, 1);
  assert.equal(flow.idealCount, 1);
  assert.ok(flow.averageScore !== null);
});

test('sortTracksByFlowMode orders tracks for warmup, cooldown, and peak arcs', () => {
  const low = makeTrack('low', 'Chill', { energy: 25, bpm: 88 });
  const mid = makeTrack('mid', 'Groove', { energy: 55, bpm: 112 });
  const high = makeTrack('high', 'Drop', { energy: 92, bpm: 132 });
  const mid2 = makeTrack('mid2', 'Drive', { energy: 70, bpm: 124 });

  const warmup = sortTracksByFlowMode([high, mid, low, mid2], 'warmup');
  assert.deepEqual(
    warmup.map((t) => t.id),
    ['low', 'mid', 'mid2', 'high']
  );

  const cooldown = sortTracksByFlowMode([low, mid, high, mid2], 'cooldown');
  assert.deepEqual(
    cooldown.map((t) => t.id),
    ['high', 'mid2', 'mid', 'low']
  );

  const peak = sortTracksByFlowMode([high, low, mid2, mid], 'peak');
  assert.equal(peak[0].id, 'low');
  assert.ok(peak.includes(high));
  assert.equal(peak.length, 4);
});
