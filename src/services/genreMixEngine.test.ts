import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildListeningGenreMixes,
  detectTrackGenreBucket,
} from './genreMixEngine';
import type { LocalAudioTrack, LocalPlayHistoryEntry } from '../types/spotify';

function makeTrack(id: string, overrides?: Partial<LocalAudioTrack>): LocalAudioTrack {
  return {
    id,
    name: `Track ${id}`,
    artist: 'Unknown',
    fileName: `${id}.mp3`,
    mimeType: 'audio/mpeg',
    sizeBytes: 1000,
    durationMs: 180000,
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

test('detectTrackGenreBucket strictly separates romantica, cumbia, cumbia surena, bachata, and reggaeton', () => {
  assert.equal(
    detectTrackGenreBucket(makeTrack('1', { name: 'Si No Te Hubieras Ido', artist: 'Marco Antonio Solís' })).genreId,
    'romantica_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('2', { name: 'Cómo Te Voy a Olvidar', artist: 'Los Angeles Azules' })).genreId,
    'cumbia_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('3', { name: 'Mix Chicha', artist: 'Grupo Maroyu', genre: 'Cumbia Sureña' })).genreId,
    'cumbia_surena_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('4', { name: 'Dime Si Te Vas', artist: 'Vico y su Grupo Karicia' })).genreId,
    'cumbia_surena_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('5', { name: 'Propuesta Indecente', artist: 'Romeo Santos' })).genreId,
    'bachata_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('6', { name: 'Dákiti', artist: 'Bad Bunny', genre: 'Reggaeton' })).genreId,
    'reggaeton_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('7', { name: 'Mystery Song', artist: 'Nobody Known', genre: 'Rock' })).genreId,
    null
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('8', { name: 'Besos en Guerra', artist: 'Morat ft. Juanes' })).genreId,
    'romantica_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('9', { name: 'Tema', artist: 'Cosecha Urbana' })).genreId,
    null
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('10', { name: 'Mix', artist: 'Orquesta Karibeña' })).genreId,
    'cumbia_surena_mx'
  );
  assert.equal(
    detectTrackGenreBucket(
      makeTrack('11', {
        name: 'Gasolina',
        artist: 'Archivo local',
        fileName: 'Daddy Yankee - Gasolina [Official Video].mp3',
      })
    ).genreId,
    'reggaeton_mx'
  );
  assert.equal(
    detectTrackGenreBucket(
      makeTrack('12', {
        name: '17 Años',
        artist: '',
        fileName: 'Los Angeles Azules - 17 Anos.mp3',
      })
    ).genreId,
    'cumbia_mx'
  );
  assert.equal(
    detectTrackGenreBucket(makeTrack('13', { name: 'Tema', artist: 'X', genre: 'Urbano Latino' })).genreId,
    'reggaeton_mx'
  );
});

test('buildListeningGenreMixes never adds unheard songs and never mixes genres together', () => {
  const tracks = [
    makeTrack('rom_heard', { name: 'Tu Cárcel', artist: 'Los Bukis' }),
    makeTrack('rom_unheard', { name: 'Navidad Sin Ti', artist: 'Los Bukis' }),
    makeTrack('cumbia_heard', { name: '17 Años', artist: 'Los Angeles Azules' }),
    makeTrack('surena_heard', { name: 'Tu Amor', artist: 'Cliver y su Grupo Coralí' }),
    makeTrack('bachata_heard', { name: 'Obsesión', artist: 'Aventura' }),
    makeTrack('reg_heard', { name: 'Gasolina', artist: 'Daddy Yankee' }),
  ];

  const history = [
    makeHistory('rom_heard', '2026-01-01T10:00:00Z', 1),
    makeHistory('rom_heard', '2026-01-01T11:00:00Z', 2), // 2 plays -> also Remix candidate
    makeHistory('cumbia_heard', '2026-01-01T12:00:00Z', 3),
    makeHistory('surena_heard', '2026-01-01T13:00:00Z', 4),
    makeHistory('bachata_heard', '2026-01-01T14:00:00Z', 5),
    makeHistory('reg_heard', '2026-01-01T15:00:00Z', 6),
  ];

  const summary = buildListeningGenreMixes(history, tracks);
  const byId = new Map(summary.buckets.map((b) => [b.definition.id, b.tracks.map((t) => t.id)]));

  assert.deepEqual(byId.get('romantica_mx'), ['rom_heard']);
  assert.deepEqual(byId.get('cumbia_mx'), ['cumbia_heard']);
  assert.deepEqual(byId.get('cumbia_surena_mx'), ['surena_heard']);
  assert.deepEqual(byId.get('bachata_mx'), ['bachata_heard']);
  assert.deepEqual(byId.get('reggaeton_mx'), ['reg_heard']);
  assert.equal(summary.totalListenedTracks, 5);
  assert.equal(summary.remixCandidateCount, 1);
});
