import assert from 'node:assert/strict';
import test from 'node:test';
import { cleanAudioLabel, parseCleanTrackMetaFromFile } from './musicRecognizer';

test('cleanAudioLabel strips track numbers, extension, and noisy video tags', () => {
  assert.equal(
    cleanAudioLabel('01 - Daddy Yankee - Gasolina [Official Video] (HD).mp3'),
    'Daddy Yankee - Gasolina'
  );
  assert.equal(
    cleanAudioLabel('Los_Angeles_Azules_-_17_Anos_(Letra).m4a'),
    'Los Angeles Azules - 17 Anos'
  );
});

test('parseCleanTrackMetaFromFile splits Artist - Title cleanly when artist tag is missing or generic', () => {
  assert.deepEqual(
    parseCleanTrackMetaFromFile('Romeo Santos - Obsesion [Audio Oficial].mp3', undefined, 'Archivo local'),
    { artist: 'Romeo Santos', title: 'Obsesion' }
  );
  assert.deepEqual(
    parseCleanTrackMetaFromFile('05. Grupo Maroyu - Mix Sureño.mp3', 'Mix Sureño', ''),
    { artist: 'Grupo Maroyu', title: 'Mix Sureño' }
  );
});

test('parseCleanTrackMetaFromFile preserves valid existing artist and cleaned title', () => {
  assert.deepEqual(
    parseCleanTrackMetaFromFile('track_01.mp3', 'Si No Te Hubieras Ido (Live)', 'Marco Antonio Solís'),
    { artist: 'Marco Antonio Solís', title: 'Si No Te Hubieras Ido' }
  );
});
