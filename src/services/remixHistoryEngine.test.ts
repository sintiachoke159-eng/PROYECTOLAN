import assert from 'node:assert/strict';
import test from 'node:test';
import { buildHistoryRemixFolder, REMIX_MIN_PLAYS, REMIX_TARGET_COUNT } from './remixHistoryEngine';
import type { LocalAudioTrack, LocalPlayHistoryEntry } from '../types/spotify';

function makeTrack(idx: number, overrides?: Partial<LocalAudioTrack>): LocalAudioTrack {
  return {
    id: `t_${idx}`,
    name: `Song ${idx}`,
    artist: `Artist ${idx}`,
    fileName: `song_${idx}.mp3`,
    mimeType: 'audio/mpeg',
    sizeBytes: 1000,
    durationMs: 180000,
    bpm: 120 + (idx % 6),
    camelot: '8A',
    genre: idx % 2 === 0 ? 'Reggaeton' : 'House',
    mood: idx % 2 === 0 ? 'fiesta' : 'ritmo',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

function makeHistory(trackId: string, playedAt: string, n: number): LocalPlayHistoryEntry {
  return {
    id: `h_${n}`,
    trackId,
    name: trackId,
    artist: 'Artist',
    source: 'local',
    durationMs: 180000,
    playedAt,
  };
}

test('buildHistoryRemixFolder requires 2+ plays and never auto-fills unheard tracks by default', () => {
  const tracks = [
    makeTrack(1, { name: 'Gasolina', artist: 'Daddy Yankee', bpm: 96 }),
    makeTrack(2, { name: 'Gasolina (Remix)', artist: 'Daddy Yankee', bpm: 96 }),
    makeTrack(3, { name: 'Dura', artist: 'Daddy Yankee', bpm: 95 }),
    makeTrack(4, { name: 'Otro', artist: 'Otro', bpm: 128 }),
  ];

  const history = [
    makeHistory('t_1', '2026-01-05T10:00:00Z', 1),
    makeHistory('t_1', '2026-01-05T11:00:00Z', 2),
    makeHistory('t_1', '2026-01-05T12:00:00Z', 3),
    makeHistory('t_2', '2026-01-05T12:30:00Z', 4),
    makeHistory('t_3', '2026-01-05T09:00:00Z', 5), // played only once
  ];

  const res = buildHistoryRemixFolder(history, tracks, { limit: 50 });
  const ids = res.tracks.map((t) => t.id);

  assert.equal(REMIX_MIN_PLAYS, 2);
  assert.ok(ids.includes('t_1'));
  assert.ok(!ids.includes('t_2')); // duplicate artist+title / < 2 plays
  assert.ok(!ids.includes('t_3')); // played only once -> excluded
  assert.ok(!ids.includes('t_4')); // unheard -> NOT auto-filled
  assert.equal(res.historyCount, 1);
  assert.equal(res.similarAddedCount, 0);
  assert.equal(res.playedOnceCount, 2); // t_2 and t_3 played once
  assert.equal(res.reasons['t_1'].playCount, 3);
  assert.equal(res.totalHistoryPlays, 5);
});

test('buildHistoryRemixFolder still supports optional fillWithSimilar and caps at 50', () => {
  const tracks = Array.from({ length: 75 }, (_, i) => makeTrack(i + 1));
  const history = [
    makeHistory('t_10', '2026-01-05T10:00:00Z', 1),
    makeHistory('t_10', '2026-01-05T11:00:00Z', 2),
    makeHistory('t_20', '2026-01-05T12:00:00Z', 3),
  ];

  const res = buildHistoryRemixFolder(history, tracks, {
    fillWithSimilar: true,
    minPlays: 1,
  });
  assert.equal(REMIX_TARGET_COUNT, 50);
  assert.equal(res.tracks.length, 50);
  assert.equal(new Set(res.tracks.map((t) => t.id)).size, 50);
  assert.equal(res.historyCount, 2);
  assert.equal(res.similarAddedCount, 48);
  assert.equal(res.tracks[0].id, 't_10');
});
