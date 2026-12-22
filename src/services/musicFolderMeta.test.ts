import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { LocalAudioTrack } from '../types/spotify.ts';
import { extractMusicFolderMeta, sortMusicFolderRows } from './musicFolderMeta.ts';

function makeTrack(overrides: Partial<LocalAudioTrack> = {}): LocalAudioTrack {
  return {
    id: overrides.id || 't1',
    name: overrides.name || 'Track',
    artist: overrides.artist || 'Artist',
    fileName: overrides.fileName || 'track.mp3',
    mimeType: overrides.mimeType || 'audio/mpeg',
    sizeBytes: overrides.sizeBytes ?? 5_000_000,
    durationMs: overrides.durationMs ?? 180_000,
    addedAt: overrides.addedAt || '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('musicFolderMeta', () => {
  it('splits primary artist and collaboration from artist and title', () => {
    const meta = extractMusicFolderMeta(
      makeTrack({
        name: 'Perreo Intenso (feat. Feid)',
        artist: 'Bad Bunny ft. Jhayco',
        album: 'Verano 2024',
        genre: 'Reggaetón',
        bpm: 96.4,
        camelot: '8A',
        musicalKey: 'Am',
      })
    );

    assert.equal(meta.primaryArtist, 'Bad Bunny');
    assert.equal(meta.collaboration, 'Feid, Jhayco');
    assert.equal(meta.title, 'Perreo Intenso');
    assert.equal(meta.album, 'Verano 2024');
    assert.equal(meta.genre, 'Reggaetón');
    assert.equal(meta.year, 2024);
    assert.equal(meta.bpm, 96);
    assert.equal(meta.keyLabel, '8A · Am');
  });

  it('prefers explicit numeric year over tokens in album or filename', () => {
    const meta = extractMusicFolderMeta(
      makeTrack({
        year: 2022,
        album: 'Remaster 2025',
      })
    );
    assert.equal(meta.year, 2022);
  });

  it('sorts rows by BPM and artist', () => {
    const r1 = extractMusicFolderMeta(makeTrack({ id: '1', artist: 'Zeta', bpm: 128 }));
    const r2 = extractMusicFolderMeta(makeTrack({ id: '2', artist: 'Alfa', bpm: 92 }));
    const r3 = extractMusicFolderMeta(makeTrack({ id: '3', artist: 'Medio', bpm: 110 }));

    assert.deepEqual(
      sortMusicFolderRows([r1, r2, r3], 'bpm', 'asc').map((r) => r.track.id),
      ['2', '3', '1']
    );
    assert.deepEqual(
      sortMusicFolderRows([r1, r2, r3], 'artist', 'asc').map((r) => r.track.id),
      ['2', '3', '1']
    );
  });
});
