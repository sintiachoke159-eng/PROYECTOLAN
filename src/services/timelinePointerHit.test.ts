import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addSplitPoint,
  createEmptyTrackEdit,
  setCuePoint,
  setLoopRange,
  toggleMutedRegionAt,
} from './automixEditState';
import {
  cursorForHoverKind,
  resolveTimelineHoverTarget,
  type TimelineHitSegment,
} from './timelinePointerHit';

const BASE_SEGMENTS: TimelineHitSegment[] = [
  {
    index: 0,
    lane: 0,
    trackId: 't1',
    trackName: 'Intro Track',
    startSec: 0,
    endSec: 60,
    trimStartSec: 10,
    trimEndSec: 70,
  },
  {
    index: 1,
    lane: 1,
    trackId: 't2',
    trackName: 'Peak Track',
    startSec: 52,
    endSec: 112,
    trimStartSec: 0,
    trimEndSec: 60,
  },
];

const COMMON = {
  pxPerSec: 10,
  currentTimeSec: 20,
  rulerHeight: 22,
  laneHeight: 112,
  laneGap: 22,
  segments: BASE_SEGMENTS,
};

test('resolveTimelineHoverTarget detects playhead, ruler, and trim edges with priority', () => {
  const playhead = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 202,
    pointerY: 60,
    editsByTrackId: {},
  });
  assert.equal(playhead.kind, 'playhead');
  assert.equal(cursorForHoverKind(playhead.kind), 'col-resize');

  const ruler = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 400,
    pointerY: 10,
    editsByTrackId: {},
  });
  assert.equal(ruler.kind, 'ruler');

  const trimStart = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 523,
    pointerY: 190,
    editsByTrackId: {},
  });
  assert.equal(trimStart.kind, 'trimStart');
  assert.equal(cursorForHoverKind(trimStart.kind), 'ew-resize');

  const trimEnd = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 598,
    pointerY: 65,
    editsByTrackId: {},
  });
  assert.equal(trimEnd.kind, 'trimEnd');
});

test('resolveTimelineHoverTarget recognizes hot cues, splits, muted regions, loop, and bridge', () => {
  let t1Edit = createEmptyTrackEdit();
  t1Edit = setCuePoint(t1Edit, 'DROP', 25, 120); // clip offset 15s => x=150
  t1Edit = addSplitPoint(t1Edit, 40, 120); // clip offset 30s => x=300
  t1Edit = toggleMutedRegionAt(t1Edit, 45, 120); // [40..120] muted
  t1Edit = setLoopRange(t1Edit, 15, 22, 120); // clip offset [5..12] => x=[50..120]

  const editsByTrackId = { t1: t1Edit };

  const cue = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 152,
    pointerY: 80,
    editsByTrackId,
  });
  assert.equal(cue.kind, 'cue');
  assert.equal(cue.cueLabel, 'DROP');
  assert.equal(cursorForHoverKind(cue.kind), 'pointer');

  const split = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 300,
    pointerY: 80,
    editsByTrackId,
  });
  assert.equal(split.kind, 'split');
  assert.equal(split.splitTimeSec, 40);

  const mute = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 350,
    pointerY: 80,
    editsByTrackId,
  });
  assert.equal(mute.kind, 'mute');

  const loop = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 85,
    pointerY: 80,
    editsByTrackId,
  });
  assert.equal(loop.kind, 'loop');

  const bridge = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 555,
    pointerY: 145,
    editsByTrackId,
  });
  assert.equal(bridge.kind, 'bridge');
  assert.equal(bridge.bridgeOverlapSec, 8);
});

test('resolveTimelineHoverTarget distinguishes header drag bar from waveform body and empty lane', () => {
  const header = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 700,
    pointerY: 165, // lane 1 top is 22+112+22=156 -> header is [159..180]
    editsByTrackId: {},
  });
  assert.equal(header.kind, 'header');

  const body = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 700,
    pointerY: 220,
    editsByTrackId: {},
  });
  assert.equal(body.kind, 'clip');
  assert.equal(body.trackTimeSec, 18); // 70 - 52
  assert.equal(cursorForHoverKind(body.kind), 'crosshair');

  const empty = resolveTimelineHoverTarget({
    ...COMMON,
    pointerX: 900,
    pointerY: 60,
    editsByTrackId: {},
  });
  assert.equal(empty.kind, 'empty');
});
