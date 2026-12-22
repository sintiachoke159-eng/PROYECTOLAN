import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildOverlappedTimeline,
  clampTransitionDuration,
  computeDeckBeatMatchRatio,
  computeEqualPowerTransitionGains,
  shouldTriggerAutoCrossfade,
  snapOverlapToNearestBar,
  snapTriggerToDownbeat,
  TRANSITION_DURATION_OPTIONS,
} from './automixTransitionEngine';

test('TRANSITION_DURATION_OPTIONS exposes 2, 4, 8, 16, 32s and clampTransitionDuration bounds safely', () => {
  assert.deepEqual([...TRANSITION_DURATION_OPTIONS], [2, 4, 8, 16, 32]);
  assert.equal(clampTransitionDuration(-5), 0);
  assert.equal(clampTransitionDuration(8), 8);
  assert.equal(clampTransitionDuration(64), 32);
  assert.equal(clampTransitionDuration(Number.NaN), 4);
});

test('computeEqualPowerTransitionGains keeps combined RMS energy constant at 1.0', () => {
  for (let i = 0; i <= 10; i += 1) {
    const t = i / 10;
    const { outgoingGain, incomingGain } = computeEqualPowerTransitionGains(t);
    const power = outgoingGain * outgoingGain + incomingGain * incomingGain;
    assert.ok(Math.abs(power - 1) < 1e-6, `Expected constant power 1.0 at t=${t}, got ${power}`);
  }
  const start = computeEqualPowerTransitionGains(0);
  assert.ok(Math.abs(start.outgoingGain - 1) < 1e-6);
  assert.ok(Math.abs(start.incomingGain - 0) < 1e-6);
  const end = computeEqualPowerTransitionGains(1);
  assert.ok(Math.abs(end.outgoingGain - 0) < 1e-6);
  assert.ok(Math.abs(end.incomingGain - 1) < 1e-6);
});

test('buildOverlappedTimeline overlaps tracks in auto mode and respects trims and mixOffset', () => {
  const { placements, totalMixSec } = buildOverlappedTimeline({
    tracks: [
      { id: 'a', fullDurationSec: 100, bpm: 120 },
      { id: 'b', fullDurationSec: 80, bpm: 120, edit: { trimStartSec: 5, trimEndSec: 75 } },
    ],
    transitionDurationSec: 8,
    transitionMode: 'auto',
    bpmSyncEnabled: false,
  });
  assert.equal(placements.length, 2);
  assert.equal(placements[0].startSec, 0);
  assert.equal(placements[0].endSec, 100);
  assert.equal(placements[0].overlapOutSec, 8);
  assert.equal(placements[0].autoTriggerAtSec, 92);
  assert.equal(placements[1].startSec, 92);
  assert.equal(placements[1].trimStartSec, 5);
  assert.equal(placements[1].trimEndSec, 75);
  assert.equal(placements[1].durationSec, 70);
  assert.equal(placements[1].overlapInSec, 8);
  assert.equal(totalMixSec, 162);
});

test('buildOverlappedTimeline in manual mode has no auto-overlap unless user offsets clip left', () => {
  const separated = buildOverlappedTimeline({
    tracks: [
      { id: 'a', fullDurationSec: 60, bpm: 124 },
      { id: 'b', fullDurationSec: 60, bpm: 124 },
    ],
    transitionDurationSec: 8,
    transitionMode: 'manual',
    bpmSyncEnabled: false,
  });
  assert.equal(separated.placements[1].startSec, 60);
  assert.equal(separated.placements[0].overlapOutSec, 0);

  const manualOverlap = buildOverlappedTimeline({
    tracks: [
      { id: 'a', fullDurationSec: 60, bpm: 124 },
      { id: 'b', fullDurationSec: 60, bpm: 124, edit: { mixOffsetSec: -10 } },
    ],
    transitionDurationSec: 8,
    transitionMode: 'manual',
    bpmSyncEnabled: false,
  });
  assert.equal(manualOverlap.placements[1].startSec, 50);
  assert.equal(manualOverlap.placements[0].overlapOutSec, 10);
  assert.equal(manualOverlap.placements[1].overlapInSec, 10);
});

test('snapOverlapToNearestBar aligns transition overlap to 4-beat bars safely', () => {
  // At 120 BPM, 1 bar = 2.0s
  assert.equal(snapOverlapToNearestBar(7.6, 120, 30), 8);
  assert.equal(snapOverlapToNearestBar(8.4, 120, 30), 8);
  // Bounded by maxSafeOverlapSec
  assert.equal(snapOverlapToNearestBar(16, 120, 7), 6);
});

test('computeDeckBeatMatchRatio matches direct and octave BPMs within ±8%', () => {
  assert.equal(computeDeckBeatMatchRatio(124, 120), 1.0333);
  // Half-time / double-time match: 140 BPM vs 70 BPM -> 1.0
  assert.equal(computeDeckBeatMatchRatio(140, 70), 1);
  // Out of safe range returns 1 (no chipmunk distortion)
  assert.equal(computeDeckBeatMatchRatio(150, 100), 1);
});

test('shouldTriggerAutoCrossfade fires at overlap boundary and respects alreadyAdvancing guard', () => {
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 91.5,
      effectiveExitSec: 100,
      overlapOutSec: 8,
      transitionMode: 'auto',
      trimStartSec: 0,
      alreadyAdvancing: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 92.0,
      effectiveExitSec: 100,
      overlapOutSec: 8,
      transitionMode: 'auto',
      trimStartSec: 0,
      alreadyAdvancing: false,
    }),
    true
  );
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 95.0,
      effectiveExitSec: 100,
      overlapOutSec: 8,
      transitionMode: 'auto',
      trimStartSec: 0,
      alreadyAdvancing: true,
    }),
    false
  );
  // Manual mode with zero overlap waits until near track exit
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 92.0,
      effectiveExitSec: 100,
      overlapOutSec: 0,
      transitionMode: 'manual',
      trimStartSec: 0,
      alreadyAdvancing: false,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 99.9,
      effectiveExitSec: 100,
      overlapOutSec: 0,
      transitionMode: 'manual',
      trimStartSec: 0,
      alreadyAdvancing: false,
    }),
    true
  );
});

test('snapTriggerToDownbeat aligns auto transition triggers to the track downbeat phase', () => {
  // At 120 BPM, beat = 0.5s, bar = 2.0s; anchor at 0.35s => beats at 0.35, 0.85, ... 92.35
  const barSnapped = snapTriggerToDownbeat({
    rawTriggerSec: 92.1,
    bpm: 120,
    firstBeatOffsetSec: 0.35,
    trimStartSec: 0,
    trimEndSec: 100,
    granularity: 'bar',
  });
  assert.equal(barSnapped, 92.35);

  const built = buildOverlappedTimeline({
    tracks: [
      { id: 'a', fullDurationSec: 100, bpm: 120, firstBeatOffsetSec: 0.25 },
      { id: 'b', fullDurationSec: 100, bpm: 120 },
    ],
    transitionDurationSec: 8,
    transitionMode: 'auto',
    bpmSyncEnabled: true,
  });
  assert.equal(built.placements[0].autoTriggerAtSec, 92.25);

  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 92.1,
      effectiveExitSec: 100,
      overlapOutSec: 8,
      transitionMode: 'auto',
      trimStartSec: 0,
      alreadyAdvancing: false,
      autoTriggerAtSec: 92.25,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoCrossfade({
      currentTrackSec: 92.25,
      effectiveExitSec: 100,
      overlapOutSec: 8,
      transitionMode: 'auto',
      trimStartSec: 0,
      alreadyAdvancing: false,
      autoTriggerAtSec: 92.25,
    }),
    true
  );
});
