import assert from 'node:assert/strict';
import test from 'node:test';
import {
  compareNaturalOrder,
  groupAndSortFilesByArtist,
  inferArtistFromFile,
  isAudioFileLike,
} from './artistUploadOrder';

test('isAudioFileLike accepts audio MIME types and common extensions', () => {
  assert.equal(isAudioFileLike({ name: 'song.mp3', type: 'audio/mpeg' }), true);
  assert.equal(isAudioFileLike({ name: 'set.FLAC', type: '' }), true);
  assert.equal(isAudioFileLike({ name: 'cover.jpg', type: 'image/jpeg' }), false);
});

test('compareNaturalOrder sorts track numbers numerically', () => {
  const input = ['10 - Final.mp3', '2 - Intro.mp3', '1 - Start.mp3'];
  const sorted = [...input].sort((a, b) => compareNaturalOrder(a, b));
  assert.deepEqual(sorted, ['1 - Start.mp3', '2 - Intro.mp3', '10 - Final.mp3']);
});

test('inferArtistFromFile respects override, folder path, then filename', () => {
  assert.equal(
    inferArtistFromFile(
      { name: 'Daddy Yankee - Gasolina.mp3', webkitRelativePath: 'Musica/Other/x.mp3' },
      'Bad Bunny'
    ),
    'Bad Bunny'
  );
  assert.equal(
    inferArtistFromFile({
      name: '01 - Track.mp3',
      webkitRelativePath: 'Musica/Karol G/01 - Track.mp3',
    }),
    'Karol G'
  );
  assert.equal(
    inferArtistFromFile({ name: '02 - Feid - Normal.mp3' }),
    'Feid'
  );
  assert.equal(inferArtistFromFile({ name: 'pista-suelta.wav' }), 'Archivo local');
});

test('groupAndSortFilesByArtist groups by artist A-Z and orders files numerically inside each artist', () => {
  const files = [
    { name: '10 - Tema.mp3', type: 'audio/mpeg', size: 1, webkitRelativePath: 'Musica/Rauw Alejandro/10 - Tema.mp3' },
    { name: '2 - Intro.mp3', type: 'audio/mpeg', size: 1, webkitRelativePath: 'Musica/Bad Bunny/2 - Intro.mp3' },
    { name: '2 - Segundo.mp3', type: 'audio/mpeg', size: 1, webkitRelativePath: 'Musica/Rauw Alejandro/2 - Segundo.mp3' },
    { name: '1 - Primero.mp3', type: 'audio/mpeg', size: 1, webkitRelativePath: 'Musica/Bad Bunny/1 - Primero.mp3' },
    { name: '1 - Uno.mp3', type: 'audio/mpeg', size: 1, webkitRelativePath: 'Musica/Rauw Alejandro/1 - Uno.mp3' },
  ];

  const grouped = groupAndSortFilesByArtist(files);
  assert.deepEqual(
    grouped.map((g) => g.artist),
    ['Bad Bunny', 'Rauw Alejandro']
  );
  assert.deepEqual(
    grouped[0].files.map((f) => f.name),
    ['1 - Primero.mp3', '2 - Intro.mp3']
  );
  assert.deepEqual(
    grouped[1].files.map((f) => f.name),
    ['1 - Uno.mp3', '2 - Segundo.mp3', '10 - Tema.mp3']
  );
});

test('inferArtistFromFile rejects non-artist folders and mix prefixes', () => {
  assert.equal(
    inferArtistFromFile({
      name: '01 - Tema.mp3',
      webkitRelativePath: 'Musica/Varios Artistas/01 - Tema.mp3',
    }),
    'Archivo local'
  );
  assert.equal(
    inferArtistFromFile({
      name: '01 - Tema.mp3',
      webkitRelativePath: 'Musica/Bad Bunny/CD1/01 - Tema.mp3',
    }),
    'Bad Bunny'
  );
  assert.equal(
    inferArtistFromFile({ name: 'Mix Verano 2025 - Parte 1.mp3' }),
    'Archivo local'
  );
  assert.equal(
    inferArtistFromFile({ name: 'www.y2mate.com - Cancion.mp3' }),
    'Archivo local'
  );
  assert.equal(
    inferArtistFromFile({ name: 'Reggaeton - Track 01.mp3' }),
    'Archivo local'
  );
});

