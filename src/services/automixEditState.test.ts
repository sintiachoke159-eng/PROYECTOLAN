import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSplitPoint,
  clampDeckFxState,
  clampFxState,
  clearLoop,
  computeAutoNormalizeGain,
  computeBeatLoopRange,
  createEmptyTrackEdit,
  createHistoryState,
  DEFAULT_DECK_FX_STATE,
  DEFAULT_FX_STATE,
  detectPeakPositions,
  extractDeckFxFromMaster,
  hasActiveDeckFx,
  isTimeInMutedRegion,
  parseAutomixSessionJson,
  pushHistory,
  redoHistory,
  removeCuePoint,
  removeSplitPoint,
  resetFades,
  resetFadeSide,
  resetTrim,
  setCuePoint,
  setFadeIn,
  setFadeOut,
  setLoopRange,
  setMixOffset,
  setTrim,
  smoothFadeGain,
  snapToBeatGrid,
  computeClipEnvelopeGain,
  hasTrackEdits,
  clampIntervalToTrim,
  toggleMutedRegionAt,
  trackTimeToClipSec,
  undoHistory,
} from './automixEditState';
import { computeCrossfaderGains } from './audioFxEngine';

test('cue points set, replace same label, sort chronologically, and remove cleanly', () => {
  let edit = createEmptyTrackEdit();
  edit = setCuePoint(edit, 'OUT', 150, 200);
  edit = setCuePoint(edit, 'IN', 12.345, 200);
  edit = setCuePoint(edit, 'DROP', 48, 200);
  assert.deepEqual(
    edit.cues.map((c) => c.label),
    ['IN', 'DROP', 'OUT']
  );
  assert.equal(edit.cues[0].timeSec, 12.35);

  edit = setCuePoint(edit, 'IN', 20, 200);
  assert.equal(edit.cues.filter((c) => c.label === 'IN').length, 1);
  assert.equal(edit.cues[0].timeSec, 20);

  edit = removeCuePoint(edit, 'DROP');
  assert.deepEqual(
    edit.cues.map((c) => c.label),
    ['IN', 'OUT']
  );
});

test('trim enforces minimum playable window and resets back to full length', () => {
  let edit = createEmptyTrackEdit();
  edit = setTrim(edit, 15, 120, 180);
  assert.equal(edit.trimStartSec, 15);
  assert.equal(edit.trimEndSec, 120);

  // Attempting invalid end < start enforces minimum 2s window
  edit = setTrim(edit, 100, 50, 180);
  assert.equal(edit.trimStartSec, 100);
  assert.equal(edit.trimEndSec, 102);

  edit = resetTrim(edit);
  assert.equal(edit.trimStartSec, 0);
  assert.equal(edit.trimEndSec, null);
});

test('splits and muted regions toggle cleanly on the targeted slice', () => {
  let edit = createEmptyTrackEdit();
  edit = addSplitPoint(edit, 30, 120);
  edit = addSplitPoint(edit, 60, 120);
  // Deduplicates near-identical splits
  edit = addSplitPoint(edit, 30.3, 120);
  assert.deepEqual(edit.splits, [30, 60]);

  edit = toggleMutedRegionAt(edit, 45, 120);
  assert.equal(edit.mutedRegions.length, 1);
  assert.equal(isTimeInMutedRegion(edit, 45), true);
  assert.equal(isTimeInMutedRegion(edit, 10), false);

  edit = toggleMutedRegionAt(edit, 40, 120);
  assert.equal(edit.mutedRegions.length, 0);
});

test('beat loop calculation respects BPM, bar count, and track duration clamp', () => {
  const loop = computeBeatLoopRange(10, 120, 4, 180);
  // At 120 BPM, 4 bars = 16 beats = 8 seconds
  assert.equal(loop.startSec, 10);
  assert.equal(loop.endSec, 18);

  const clamped = computeBeatLoopRange(176, 120, 4, 180);
  assert.equal(clamped.endSec, 180);

  let edit = createEmptyTrackEdit();
  edit = setLoopRange(edit, loop.startSec, loop.endSec, 180);
  assert.equal(edit.loopEnabled, true);
  edit = clearLoop(edit);
  assert.equal(edit.loopEnabled, false);
  assert.equal(edit.loopStartSec, null);
});

test('detectPeakPositions finds prominent transients without overlapping duplicates', () => {
  const peaks = new Array(100).fill(0.2);
  peaks[15] = 0.95;
  peaks[16] = 0.9; // adjacent should be suppressed
  peaks[52] = 0.88;
  peaks[84] = 0.99;

  const detected = detectPeakPositions(peaks, 8, 0.78);
  assert.equal(detected.length, 3);
  assert.ok(detected.every((p) => p >= 0 && p <= 1));
});

test('computeAutoNormalizeGain boosts quiet tracks safely and leaves loud tracks controlled', () => {
  const quiet = new Array(50).fill(0.18);
  const loud = new Array(50).fill(0.92);
  assert.ok(computeAutoNormalizeGain(quiet) > 1.2);
  assert.ok(computeAutoNormalizeGain(loud) < 1);
  assert.equal(computeAutoNormalizeGain([]), 1);
});

test('undo and redo history restores snapshots accurately and clears redo on new edit', () => {
  const s0 = { orderIds: ['a', 'b'], edits: {} };
  const s1 = { orderIds: ['b', 'a'], edits: {} };
  const s2 = { orderIds: ['b', 'a', 'c'], edits: {} };

  let h = createHistoryState(s0);
  h = pushHistory(h, s1);
  h = pushHistory(h, s2);
  assert.deepEqual(h.present.orderIds, ['b', 'a', 'c']);

  h = undoHistory(h);
  assert.deepEqual(h.present.orderIds, ['b', 'a']);
  h = undoHistory(h);
  assert.deepEqual(h.present.orderIds, ['a', 'b']);

  h = redoHistory(h);
  assert.deepEqual(h.present.orderIds, ['b', 'a']);

  // New push clears future
  h = pushHistory(h, { orderIds: ['a', 'c'], edits: {} });
  assert.equal(h.future.length, 0);
});

test('clampFxState enforces safe DSP ranges', () => {
  const clamped = clampFxState({
    filterType: 'lowpass',
    filterFreq: 99999,
    gainDb: 40,
    pan: -5,
    echoFeedback: 1.5,
    speed: 3,
  });
  assert.equal(clamped.filterFreq, 18000);
  assert.equal(clamped.gainDb, 12);
  assert.equal(clamped.pan, -1);
  assert.equal(clamped.echoFeedback, 0.78);
  assert.equal(clamped.speed, 1.5);
});

test('setMixOffset clamps range, snaps tiny offsets to zero, and preserves trim/cues', () => {
  let edit = createEmptyTrackEdit();
  edit = setTrim(edit, 10, 140, 180);
  edit = setMixOffset(edit, -12.34);
  assert.equal(edit.mixOffsetSec, -12.3);
  assert.equal(edit.trimStartSec, 10);

  // Near-zero snaps cleanly back to default 0
  edit = setMixOffset(edit, 0.1);
  assert.equal(edit.mixOffsetSec, 0);

  // Clamps extremes safely
  edit = setMixOffset(edit, -999, -80, 60);
  assert.equal(edit.mixOffsetSec, -80);
  edit = setMixOffset(edit, 500, -80, 60);
  assert.equal(edit.mixOffsetSec, 60);
});

test('per-clip fade-in and fade-out clamp cleanly, reset to auto, and compute smooth S-curve gain', () => {
  let edit = createEmptyTrackEdit();
  edit = setTrim(edit, 5, 160, 180);
  edit = setFadeIn(edit, 4.26, 20);
  edit = setFadeOut(edit, 99, 15);
  assert.equal(edit.fadeInSec, 4.3);
  assert.equal(edit.fadeOutSec, 15);
  assert.equal(edit.trimStartSec, 5);

  // Clamps negative values to 0 (hard cut)
  edit = setFadeIn(edit, -3, 20);
  assert.equal(edit.fadeInSec, 0);

  // Reset restores undefined (auto mode)
  edit = resetFades(edit);
  assert.equal(edit.fadeInSec, undefined);
  assert.equal(edit.fadeOutSec, undefined);

  // Smooth raised-cosine S-curve bounds and midpoint
  assert.equal(smoothFadeGain(0), 0);
  assert.equal(smoothFadeGain(1), 1);
  assert.ok(Math.abs(smoothFadeGain(0.5) - 0.5) < 1e-6);
  assert.ok(smoothFadeGain(0.25) < 0.25);
  assert.ok(smoothFadeGain(0.75) > 0.75);

  // Per-side reset leaves opposite fade untouched
  edit = setFadeIn(edit, 6, 20);
  edit = setFadeOut(edit, 8, 20);
  edit = resetFadeSide(edit, 'in');
  assert.equal(edit.fadeInSec, undefined);
  assert.equal(edit.fadeOutSec, 8);
  edit = resetFadeSide(edit, 'out');
  assert.equal(edit.fadeOutSec, undefined);

  // Envelope gain stays 1 in body and smoothly tapers inside fade-in/fade-out windows
  assert.equal(computeClipEnvelopeGain(0, 60, 5, 5), 0);
  assert.ok(Math.abs(computeClipEnvelopeGain(2.5, 60, 5, 5) - 0.5) < 1e-6);
  assert.equal(computeClipEnvelopeGain(30, 60, 5, 5), 1);
  assert.ok(Math.abs(computeClipEnvelopeGain(57.5, 60, 5, 5) - 0.5) < 1e-6);
  assert.equal(computeClipEnvelopeGain(60, 60, 5, 5), 0);
});

test('snapToBeatGrid quantizes timestamps to BPM beats and subdivisions', () => {
  // At 120 BPM, 1 beat = 0.5s
  assert.equal(snapToBeatGrid(1.18, 120, 1), 1);
  assert.equal(snapToBeatGrid(1.32, 120, 1), 1.5);
  assert.equal(snapToBeatGrid(1.18, 120, 2), 1.25);
  assert.equal(snapToBeatGrid(-2, 120, 1), 0);
  // Downbeat anchor at 0.20s shifts the grid to 0.20, 0.70, 1.20, 1.70
  assert.equal(snapToBeatGrid(1.12, 120, 1, 0.2), 1.2);
});

test('hasTrackEdits accurately detects pristine vs modified tracks', () => {
  const empty = createEmptyTrackEdit();
  assert.equal(hasTrackEdits(empty), false);
  assert.equal(hasTrackEdits(setTrim(empty, 5, null, 120)), true);
  assert.equal(hasTrackEdits(setMixOffset(empty, 2)), true);
  assert.equal(hasTrackEdits(setFadeIn(empty, 3)), true);
  assert.equal(hasTrackEdits(setCuePoint(empty, 'DROP', 32, 120)), true);
  assert.equal(hasTrackEdits(addSplitPoint(empty, 40, 120)), true);
});

test('clampFxState clamps noise gate threshold and per-pad SFX volumes safely', () => {
  const clamped = clampFxState({
    noiseGateEnabled: true,
    noiseGateThresholdDb: -95,
    sfxPadVolumes: { ...DEFAULT_FX_STATE.sfxPadVolumes, airhorn: 1.8, drop: -0.5 },
  });
  assert.equal(clamped.noiseGateEnabled, true);
  assert.equal(clamped.noiseGateThresholdDb, -60);
  assert.equal(clamped.sfxPadVolumes.airhorn, 1);
  assert.equal(clamped.sfxPadVolumes.drop, 0);
  assert.equal(clamped.sfxPadVolumes.siren, DEFAULT_FX_STATE.sfxPadVolumes.siren);
});

test('parseAutomixSessionJson validates, sanitizes, and rejects malformed payloads', () => {
  assert.equal(parseAutomixSessionJson('not-json'), null);
  assert.equal(parseAutomixSessionJson('{"orderIds": "bad"}'), null);

  const validRaw = JSON.stringify({
    version: 1,
    savedAt: '2026-12-19T12:00:00.000Z',
    scopeKey: 'mix-test',
    title: 'Set Viernes',
    orderIds: ['t1', 't2', 999],
    bpmMap: { t1: 124, bad: -10 },
    edits: { t1: createEmptyTrackEdit() },
    fx: { gainDb: 50, noiseGateEnabled: true, noiseGateThresholdDb: -3 },
    eqGains: [30, -2, 0, 2, -20],
    crossfadeSeconds: 45,
    volume: 1.7,
  });
  const parsed = parseAutomixSessionJson(validRaw);
  assert.ok(parsed);
  assert.deepEqual(parsed.orderIds, ['t1', 't2']);
  assert.equal(parsed.bpmMap.t1, 124);
  assert.equal(parsed.bpmMap.bad, undefined);
  assert.equal(parsed.fx.gainDb, 12);
  assert.equal(parsed.fx.noiseGateThresholdDb, -10);
  assert.deepEqual(parsed.eqGains, [12, -2, 0, 2, -12]);
  assert.equal(parsed.crossfadeSeconds, 32);
  assert.equal(parsed.volume, 1);
  // Backward compatible when deckFx / crossfaderPosition are omitted
  assert.equal(parsed.deckFx, undefined);
  assert.equal(parsed.crossfaderPosition, undefined);
});

test('removeSplitPoint removes targeted split while keeping others intact', () => {
  let edit = createEmptyTrackEdit();
  edit = addSplitPoint(edit, 20, 120);
  edit = addSplitPoint(edit, 50, 120);
  edit = addSplitPoint(edit, 90, 120);
  edit = removeSplitPoint(edit, 50.02);
  assert.deepEqual(edit.splits, [20, 90]);
});

test('clampDeckFxState enforces safe per-deck ranges and sanitizes invalid filter types', () => {
  const clamped = clampDeckFxState({
    filterType: 'invalid' as unknown as 'off',
    filterFreq: 25,
    filterQ: 40,
    gainDb: -30,
    pan: 3,
    echoMix: 2,
    echoTimeSec: 0.01,
    echoFeedback: 0.99,
    reverbMix: -1,
    speed: 0.2,
  });
  assert.equal(clamped.filterType, 'off');
  assert.equal(clamped.filterFreq, 80);
  assert.equal(clamped.filterQ, 12);
  assert.equal(clamped.gainDb, -12);
  assert.equal(clamped.pan, 1);
  assert.equal(clamped.echoMix, 0.85);
  assert.equal(clamped.echoTimeSec, 0.08);
  assert.equal(clamped.echoFeedback, 0.78);
  assert.equal(clamped.reverbMix, 0);
  assert.equal(clamped.speed, 0.5);
  assert.equal(clamped.keylock, true);
});

test('hasActiveDeckFx and extractDeckFxFromMaster reflect active/bypassed states accurately', () => {
  assert.equal(hasActiveDeckFx(DEFAULT_DECK_FX_STATE), false);
  assert.equal(hasActiveDeckFx({ ...DEFAULT_DECK_FX_STATE, filterType: 'lowpass' }), true);
  assert.equal(hasActiveDeckFx({ ...DEFAULT_DECK_FX_STATE, filterType: 'lowpass', bypass: true }), false);
  assert.equal(hasActiveDeckFx({ ...DEFAULT_DECK_FX_STATE, echoMix: 0.25 }), true);
  assert.equal(hasActiveDeckFx({ ...DEFAULT_DECK_FX_STATE, pan: -0.4 }), true);
  assert.equal(hasActiveDeckFx({ ...DEFAULT_DECK_FX_STATE, speed: 1.1 }), true);

  const extracted = extractDeckFxFromMaster({
    ...DEFAULT_FX_STATE,
    filterType: 'highpass',
    filterFreq: 420,
    vocalReduce: true,
    gainDb: 3.5,
  });
  assert.equal(extracted.filterType, 'highpass');
  assert.equal(extracted.filterFreq, 420);
  assert.equal(extracted.vocalReduce, true);
  assert.equal(extracted.gainDb, 3.5);
});

test('parseAutomixSessionJson validates and clamps deckFx and crossfaderPosition', () => {
  const raw = JSON.stringify({
    version: 1,
    savedAt: '2026-12-19T12:00:00.000Z',
    scopeKey: 'mix-ab',
    title: 'Set AB',
    orderIds: ['t1', 't2'],
    bpmMap: { t1: 128 },
    edits: {},
    fx: {},
    deckFx: {
      A: { filterType: 'lowpass', filterFreq: 800, gainDb: 25 },
      B: { filterType: 'bandpass', echoMix: 0.4, speed: 2.5, vocalReduce: true },
    },
    crossfaderPosition: -2.4,
    eqGains: [0, 0, 0, 0, 0],
    crossfadeSeconds: 4,
    volume: 0.9,
  });
  const parsed = parseAutomixSessionJson(raw);
  assert.ok(parsed);
  assert.ok(parsed.deckFx);
  assert.equal(parsed.deckFx.A.filterType, 'lowpass');
  assert.equal(parsed.deckFx.A.filterFreq, 800);
  assert.equal(parsed.deckFx.A.gainDb, 12);
  assert.equal(parsed.deckFx.B.filterType, 'bandpass');
  assert.equal(parsed.deckFx.B.echoMix, 0.4);
  assert.equal(parsed.deckFx.B.speed, 1.5);
  assert.equal(parsed.deckFx.B.vocalReduce, true);
  assert.equal(parsed.crossfaderPosition, -1);
});

test('computeCrossfaderGains follows equal-power curve and clamps extremes', () => {
  const left = computeCrossfaderGains(-1);
  assert.ok(Math.abs(left.gainA - 1) < 1e-6);
  assert.ok(Math.abs(left.gainB - 0) < 1e-6);

  const right = computeCrossfaderGains(1);
  assert.ok(Math.abs(right.gainA - 0) < 1e-6);
  assert.ok(Math.abs(right.gainB - 1) < 1e-6);

  const center = computeCrossfaderGains(0);
  assert.equal(center.gainA, 1);
  assert.equal(center.gainB, 1);

  const favorA = computeCrossfaderGains(-0.6);
  assert.ok(favorA.gainA > favorA.gainB);
  assert.ok(favorA.gainB > 0 && favorA.gainB < 1);

  const favorB = computeCrossfaderGains(0.6);
  assert.ok(favorB.gainB > favorB.gainA);
  assert.ok(favorB.gainA > 0 && favorB.gainA < 1);

  const clampedNeg = computeCrossfaderGains(-5);
  assert.ok(Math.abs(clampedNeg.gainA - 1) < 1e-6);
  assert.ok(Math.abs(clampedNeg.gainB - 0) < 1e-6);

  const clampedPos = computeCrossfaderGains(5);
  assert.ok(Math.abs(clampedPos.gainA - 0) < 1e-6);
  assert.ok(Math.abs(clampedPos.gainB - 1) < 1e-6);
});

test('trackTimeToClipSec and clampIntervalToTrim project cues, loops, and mutes relative to trimStartSec', () => {
  assert.equal(trackTimeToClipSec(25, 10), 15);
  assert.equal(trackTimeToClipSec(5, 10), -5);

  assert.deepEqual(clampIntervalToTrim(5, 40, 10, 35), { clipStartSec: 0, clipEndSec: 25 });
  assert.deepEqual(clampIntervalToTrim(15, 25, 10, 35), { clipStartSec: 5, clipEndSec: 15 });
  assert.equal(clampIntervalToTrim(0, 8, 10, 35), null);
  assert.equal(clampIntervalToTrim(40, 50, 10, 35), null);
});
