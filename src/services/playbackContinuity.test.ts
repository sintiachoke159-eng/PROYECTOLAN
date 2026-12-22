import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildContinuousUpcomingQueue,
  canContinueSkipAttempt,
  isIgnorablePlayError,
  resolveNextTrackIndex,
  resolvePrevTrackIndex,
  resolveRewindStartSec,
  shouldAllowAutoAdvance,
  shouldHandleDeckEvent,
  shouldRearmAutoAdvance,
} from './playbackContinuity';

test('resolveNextTrackIndex wraps continuously from last track back to first', () => {
  assert.equal(resolveNextTrackIndex(0, 0, false), -1);
  assert.equal(resolveNextTrackIndex(1, 0, false), 0);
  assert.equal(resolveNextTrackIndex(4, 0, false), 1);
  assert.equal(resolveNextTrackIndex(4, 3, false), 0);
  assert.equal(resolveNextTrackIndex(4, -1, false), 0);
});

test('resolveNextTrackIndex shuffle never repeats current track when multiple exist', () => {
  for (const r of [0, 0.25, 0.5, 0.75, 0.99]) {
    const next = resolveNextTrackIndex(5, 2, true, r);
    assert.notEqual(next, 2);
    assert.ok(next >= 0 && next < 5);
  }
});

test('resolvePrevTrackIndex wraps from first track to last', () => {
  assert.equal(resolvePrevTrackIndex(0, 0), -1);
  assert.equal(resolvePrevTrackIndex(1, 0), 0);
  assert.equal(resolvePrevTrackIndex(4, 0), 3);
  assert.equal(resolvePrevTrackIndex(4, 2), 1);
});

test('buildContinuousUpcomingQueue wraps ordered Automix list after last track', () => {
  const tracks = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  assert.deepEqual(
    buildContinuousUpcomingQueue(tracks, 'a').map((t) => t.id),
    ['b', 'c']
  );
  assert.deepEqual(
    buildContinuousUpcomingQueue(tracks, 'b').map((t) => t.id),
    ['c', 'a']
  );
  assert.deepEqual(
    buildContinuousUpcomingQueue(tracks, 'c').map((t) => t.id),
    ['a', 'b']
  );
  assert.deepEqual(buildContinuousUpcomingQueue([{ id: 'only' }], 'only'), []);
});

test('shouldRearmAutoAdvance re-arms after rewind or seek away from the very end', () => {
  assert.equal(shouldRearmAutoAdvance(0, 180, 6), true);
  assert.equal(shouldRearmAutoAdvance(120, 180, 6), true);
  assert.equal(shouldRearmAutoAdvance(172, 180, 6), true);
  assert.equal(shouldRearmAutoAdvance(179.8, 180, 6), false);
  assert.equal(shouldRearmAutoAdvance(179.5, 180, 0), false);
  assert.equal(shouldRearmAutoAdvance(178.5, 180, 0), true);
});

test('canContinueSkipAttempt bounds retries cleanly', () => {
  assert.equal(canContinueSkipAttempt(0, 0), false);
  assert.equal(canContinueSkipAttempt(0, 3), true);
  assert.equal(canContinueSkipAttempt(2, 3), true);
  assert.equal(canContinueSkipAttempt(3, 3), false);
  assert.equal(canContinueSkipAttempt(25, 100), false);
});

test('resolveRewindStartSec respects trim start safely', () => {
  assert.equal(resolveRewindStartSec(0, 180), 0);
  assert.equal(resolveRewindStartSec(12.5, 180), 12.5);
  assert.equal(resolveRewindStartSec(200, 180), 179.75);
});

test('shouldAllowAutoAdvance blocks double-skip when next track is already advancing or loading', () => {
  assert.equal(
    shouldAllowAutoAdvance({ currentId: 'a', autoAdvancingForId: null, inFlightTrackId: null }),
    true
  );
  // onTimeUpdate started advancing 'a' -> 'b'; onEnded arrives with force=true and MUST be blocked
  assert.equal(
    shouldAllowAutoAdvance({
      currentId: 'a',
      autoAdvancingForId: 'a',
      inFlightTrackId: 'b',
      force: true,
    }),
    false
  );
  assert.equal(
    shouldAllowAutoAdvance({
      currentId: 'a',
      autoAdvancingForId: 'a',
      inFlightTrackId: null,
      force: true,
    }),
    false
  );
  // Different track 'b' is currently loading asynchronously
  assert.equal(
    shouldAllowAutoAdvance({
      currentId: 'a',
      autoAdvancingForId: null,
      inFlightTrackId: 'b',
      force: true,
    }),
    false
  );
  // After 'b' finishes loading and becomes active, advancing 'b' is allowed
  assert.equal(
    shouldAllowAutoAdvance({
      currentId: 'b',
      autoAdvancingForId: null,
      inFlightTrackId: null,
    }),
    true
  );
});

test('isIgnorablePlayError ignores AbortError and NotAllowedError only', () => {
  assert.equal(isIgnorablePlayError('AbortError'), true);
  assert.equal(isIgnorablePlayError('NotAllowedError'), true);
  assert.equal(isIgnorablePlayError('NotSupportedError'), false);
  assert.equal(isIgnorablePlayError(''), false);
});

test('shouldHandleDeckEvent rejects stale deck, empty src, and mismatched track IDs', () => {
  assert.equal(
    shouldHandleDeckEvent({
      eventDeck: 'A',
      activeDeck: 'A',
      deckTrackId: 't1',
      activeTrackId: 't1',
      hasSrc: true,
    }),
    true
  );
  assert.equal(
    shouldHandleDeckEvent({
      eventDeck: 'A',
      activeDeck: 'B',
      deckTrackId: 't1',
      activeTrackId: 't2',
      hasSrc: true,
    }),
    false
  );
  assert.equal(
    shouldHandleDeckEvent({
      eventDeck: 'B',
      activeDeck: 'B',
      deckTrackId: 't1',
      activeTrackId: 't2',
      hasSrc: true,
    }),
    false
  );
  assert.equal(
    shouldHandleDeckEvent({
      eventDeck: 'A',
      activeDeck: 'A',
      deckTrackId: 't1',
      activeTrackId: 't1',
      hasSrc: false,
    }),
    false
  );
});

