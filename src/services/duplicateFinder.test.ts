import assert from 'node:assert/strict';
import test from 'node:test';
import type { LocalAudioTrack } from '../types/spotify';
import { findDuplicateTracks, normalizeDuplicateText } from './duplicateFinder';

function makeTrack(overrides: Partial<LocalAudioTrack> & { id: string; name: string }): LocalAudioTrack {
  return {
    artist: 'Artist A',
    album: '',
    fileName: `${overrides.name}.mp3`,
    durationMs: 180000,
    sizeBytes: 5_000_000,
    mimeType: 'audio/mpeg',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('normalizeDuplicateText strips extensions, track numbers, accents, and copy suffixes', () => {
  assert.equal(normalizeDuplicateText('01 - Canción Nocturna (1).mp3'), 'cancion nocturna');
  assert.equal(normalizeDuplicateText('Noche [Official Audio] - copy.wav'), 'noche');
});

test('findDuplicateTracks groups matching size+duration and recommends keeping liked or richer copy', () => {
  const tracks = [
    makeTrack({ id: 't1', name: '01 - Midnight Groove.mp3', sizeBytes: 4_200_000, durationMs: 210000, addedAt: '2026-01-01T00:00:00.000Z' }),
    makeTrack({ id: 't2', name: 'Midnight Groove (1).mp3', sizeBytes: 4_200_000, durationMs: 210400, addedAt: '2026-01-02T00:00:00.000Z', liked: true }),
    makeTrack({ id: 't3', name: 'Unique Track.mp3', sizeBytes: 3_000_000, durationMs: 150000, addedAt: '2026-01-03T00:00:00.000Z' }),
  ];

  const result = findDuplicateTracks(tracks, new Set(['t2']));
  assert.equal(result.groups.length, 1);
  assert.equal(result.duplicateTrackCount, 1);
  assert.equal(result.reclaimableBytes, 4_200_000);
  assert.equal(result.groups[0].recommendedKeepId, 't2');
  assert.equal(result.groups[0].reason, 'size_and_duration');
});

test('findDuplicateTracks ignores distinct tracks with similar title but different artist or duration', () => {
  const tracks = [
    makeTrack({ id: 'a1', name: 'Intro', artist: 'DJ One', durationMs: 60000, sizeBytes: 1_000_000 }),
    makeTrack({ id: 'a2', name: 'Intro', artist: 'DJ Two', durationMs: 60000, sizeBytes: 1_500_000 }),
    makeTrack({ id: 'a3', name: 'Intro', artist: 'DJ One', durationMs: 140000, sizeBytes: 2_500_000 }),
  ];

  const result = findDuplicateTracks(tracks);
  assert.equal(result.groups.length, 0);
  assert.equal(result.duplicateTrackCount, 0);
  assert.equal(result.reclaimableBytes, 0);
});
