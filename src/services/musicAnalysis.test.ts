import assert from 'node:assert/strict';
import test from 'node:test';
import type { LocalAudioTrack } from '../types/spotify';
import {
  compareTracks,
  computeLyricsOverlap,
  findSimilarTracks,
  getHarmonicRelation,
  inferTrackMood,
  parseMusicalKey,
  sortTracksHarmonically,
} from './musicAnalysis';

function makeTrack(overrides: Partial<LocalAudioTrack> & { id: string; name: string }): LocalAudioTrack {
  return {
    artist: 'DJ Test',
    fileName: `${overrides.name}.mp3`,
    mimeType: 'audio/mpeg',
    sizeBytes: 1024,
    durationMs: 180000,
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

test('parseMusicalKey handles Camelot, English, and Spanish notations', () => {
  assert.equal(parseMusicalKey('Am')?.camelot, '8A');
  assert.equal(parseMusicalKey('La menor')?.camelot, '8A');
  assert.equal(parseMusicalKey('8A')?.key, 'Am');
  assert.equal(parseMusicalKey('C')?.camelot, '8B');
  assert.equal(parseMusicalKey('Do mayor')?.camelot, '8B');
  assert.equal(parseMusicalKey('F#m')?.camelot, '11A');
  assert.equal(parseMusicalKey('invalid-key'), null);
});

test('getHarmonicRelation computes exact, adjacent, relative, energy boost, and clash', () => {
  assert.equal(getHarmonicRelation('8A', 'Am'), 'exact');
  assert.equal(getHarmonicRelation('8A', '9A'), 'adjacent');
  assert.equal(getHarmonicRelation('12A', '1A'), 'adjacent');
  assert.equal(getHarmonicRelation('8A', '8B'), 'relative');
  assert.equal(getHarmonicRelation('8A', '10A'), 'energy_boost');
  assert.equal(getHarmonicRelation('8A', '2A'), 'clash');
  assert.equal(getHarmonicRelation(null, '8A'), 'unknown');
});

test('inferTrackMood distinguishes fiesta, triste, alegre, and ritmo', () => {
  assert.equal(
    inferTrackMood({ bpm: 128, energy: 86, rhythmScore: 80, genre: 'Reggaeton' }),
    'fiesta'
  );
  assert.equal(
    inferTrackMood({
      bpm: 74,
      energy: 25,
      valence: 22,
      musicalKey: 'Dm',
      lyrics: 'estoy solo y lloro tu adios con dolor',
    }),
    'triste'
  );
  assert.equal(
    inferTrackMood({
      bpm: 112,
      energy: 60,
      valence: 82,
      musicalKey: 'C',
      genre: 'Pop',
      lyrics: 'sol sonrisa feliz verano amor',
    }),
    'alegre'
  );
});

test('computeLyricsOverlap finds meaningful shared words ignoring stopwords', () => {
  const res = computeLyricsOverlap(
    'en la noche quiero bailar contigo fuego en la pista',
    'bailar en la pista toda la noche con mucho fuego'
  );
  assert.ok(res.score !== null && res.score > 50);
  assert.ok(res.sharedKeywords.includes('noche'));
  assert.ok(res.sharedKeywords.includes('bailar'));
  assert.ok(res.sharedKeywords.includes('pista'));
  assert.ok(!res.sharedKeywords.includes('la'));
});

test('compareTracks and findSimilarTracks rank compatible tracks highest', () => {
  const base = makeTrack({
    id: 'local:1',
    name: 'Noche Urbana',
    genre: 'Reggaeton',
    album: 'Verano 26',
    bpm: 96,
    camelot: '8A',
    musicalKey: 'Am',
    energy: 82,
    rhythmScore: 84,
    mood: 'fiesta',
    lyrics: 'bailar fuego noche pista',
  });
  const good = makeTrack({
    id: 'local:2',
    name: 'Fuego Latino',
    genre: 'Reggaeton',
    album: 'Verano 26',
    bpm: 98,
    camelot: '9A',
    musicalKey: 'Em',
    energy: 80,
    rhythmScore: 82,
    mood: 'fiesta',
    lyrics: 'fuego pista bailar siempre',
  });
  const bad = makeTrack({
    id: 'local:3',
    name: 'Balada Lenta',
    genre: 'Ballad',
    album: 'Invierno',
    bpm: 68,
    camelot: '2A',
    musicalKey: 'D#m',
    energy: 20,
    rhythmScore: 22,
    mood: 'triste',
    lyrics: 'lluvia silencio tristeza',
  });

  const cmpGood = compareTracks(base, good);
  const cmpBad = compareTracks(base, bad);
  assert.ok(cmpGood.overallScore > cmpBad.overallScore + 35);
  assert.equal(cmpGood.harmonicRelation, 'adjacent');
  assert.equal(cmpBad.harmonicRelation, 'clash');

  const similar = findSimilarTracks(base, [base, bad, good]);
  assert.equal(similar[0].trackB.id, 'local:2');
});

test('sortTracksHarmonically chains harmonically close songs', () => {
  const a = makeTrack({ id: 'a', name: 'A', bpm: 120, camelot: '8A', mood: 'fiesta' });
  const b = makeTrack({ id: 'b', name: 'B', bpm: 121, camelot: '9A', mood: 'fiesta' });
  const c = makeTrack({ id: 'c', name: 'C', bpm: 75, camelot: '2A', mood: 'triste' });
  const ordered = sortTracksHarmonically([a, c, b], 'a');
  assert.equal(ordered[0].id, 'a');
  assert.equal(ordered[1].id, 'b');
  assert.equal(ordered[2].id, 'c');
});
