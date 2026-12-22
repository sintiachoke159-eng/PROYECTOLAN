import assert from 'node:assert/strict';
import test from 'node:test';
import {
  analyzeArtistCandidate,
  filterValidArtists,
  isValidArtistName,
} from './artistValidation.ts';

test('accepts verified and real artists including tricky names', () => {
  const validSamples = [
    'Bad Bunny',
    'Rauw Alejandro',
    '2Pac',
    'V',
    'DJ Nelson',
    'CHICHA FUSION',
    'Chicha Libre',
    'Explosión Cumbiera',
    'Super Cumbia CHICHA SUREÑOS',
    'Amigo de Artistas',
    'W Sound',
    'UN POCO DE RUIDO',
    'Juan Luis Guerra 4.40',
    'Los Tigres Del Norte',
    'Calibre 50',
    'Piso 21',
  ];

  for (const name of validSamples) {
    const res = analyzeArtistCandidate(name);
    assert.equal(res.isValid, true, `Expected "${name}" to be valid, got ${res.category}`);
  }
});

test('rejects mixes, compilations, channels, generic genres, placeholders, and watermarks', () => {
  const rejectedSamples: Array<[string, string]> = [
    ['', 'empty'],
    ['Archivo local', 'placeholder'],
    ['Unknown Artist', 'placeholder'],
    ['Varios Artistas', 'placeholder'],
    ['Nueva carpeta', 'placeholder'],
    ['Track 04', 'placeholder'],
    ['Mix Chicha Ecuatoriana', 'mix_or_compilation'],
    ['Chicha Power Ec', 'channel_or_pack'],
    ['CHICHA ONE', 'mix_or_compilation'],
    ['Megamix Verano 2025', 'mix_or_compilation'],
    ['Lo mejor de la salsa', 'mix_or_compilation'],
    ['Top 50 Global', 'mix_or_compilation'],
    ['Pack DJ 2026', 'channel_or_pack'],
    ['Reggaeton', 'generic_genre'],
    ['Cumbia Peruana', 'generic_genre'],
    ['Salsa Clasica', 'generic_genre'],
    ['Karaoke', 'generic_genre'],
    ['01', 'numeric_or_symbols'],
    ['2025', 'numeric_or_symbols'],
    ['---', 'numeric_or_symbols'],
    ['www.y2mate.com', 'url_or_watermark'],
    ['Bad Bunny - Oficial.mp3', 'url_or_watermark'],
    ['Official Video', 'url_or_watermark'],
  ];

  for (const [name, expectedCategory] of rejectedSamples) {
    const res = analyzeArtistCandidate(name);
    assert.equal(res.isValid, false, `Expected "${name}" to be rejected`);
    assert.equal(res.category, expectedCategory, `Wrong category for "${name}"`);
  }
});

test('detects primary artist hint for collaborations', () => {
  const res = analyzeArtistCandidate('Bad Bunny ft. Feid');
  assert.equal(res.isValid, true);
  assert.equal(res.suggestedPrimaryArtist, 'Bad Bunny');
});

test('filterValidArtists separates valid artists from rejected items', () => {
  const { valid, rejected } = filterValidArtists([
    'Feid',
    'Mix Chicha Ecuatoriana',
    'Karol G',
    'Chicha Power Ec',
    'CHICHA ONE',
    'Archivo local',
  ]);
  assert.deepEqual(valid, ['Feid', 'Karol G']);
  assert.equal(rejected.length, 4);
  assert.equal(isValidArtistName('Feid'), true);
  assert.equal(isValidArtistName('CHICHA ONE'), false);
});
