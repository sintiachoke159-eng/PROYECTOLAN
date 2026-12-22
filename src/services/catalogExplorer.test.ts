import test from 'node:test';
import assert from 'node:assert/strict';
import {
  CATALOG_GENRES,
  buildItunesSearchPath,
  buildPlaylistExportBundle,
  formatCatalogTime,
  formatClockMMSS,
  getHighResArtwork,
  interleaveTracks,
  isSafeHttpUrl,
  mapItunesItemToTrack,
  moveItemInArray,
  parseImportedPlaylistsJson,
  type CatalogTrack,
} from './catalogExplorer';

function makeTrack(id: string, genre: string): CatalogTrack {
  return {
    id,
    title: `Song ${id}`,
    artist: `Artist ${id}`,
    album: `Album ${id}`,
    year: '2026',
    type: 'Canción',
    durationSec: 30,
    durationLabel: '0:30',
    genre,
    artworkUrl: '',
  };
}

test('CATALOG_GENRES includes all 17 curated moods and genres', () => {
  assert.equal(CATALOG_GENRES.length, 17);
  assert.ok(CATALOG_GENRES.some((g) => g.name === 'Vallenato'));
  assert.ok(CATALOG_GENRES.some((g) => g.name === 'Reggaetón'));
  assert.ok(CATALOG_GENRES.some((g) => g.name === 'Enfoque'));
});

test('isSafeHttpUrl rejects javascript and data schemes', () => {
  assert.equal(isSafeHttpUrl('javascript:alert(1)'), undefined);
  assert.equal(isSafeHttpUrl('data:text/html,hi'), undefined);
  assert.equal(isSafeHttpUrl('https://is1-ssl.mzstatic.com/art/100x100bb.jpg'), 'https://is1-ssl.mzstatic.com/art/100x100bb.jpg');
});

test('getHighResArtwork upgrades iTunes artwork sizes cleanly', () => {
  assert.equal(
    getHighResArtwork('https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg'),
    'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg'
  );
  assert.equal(
    getHighResArtwork('https://is1-ssl.mzstatic.com/image/thumb/60x60bb.jpg'),
    'https://is1-ssl.mzstatic.com/image/thumb/600x600bb.jpg'
  );
  assert.equal(getHighResArtwork('javascript:bad()'), '');
});

test('time formatters handle edge values safely', () => {
  assert.equal(formatCatalogTime(0), '0:00');
  assert.equal(formatCatalogTime(65), '1:05');
  assert.equal(formatCatalogTime(-5), '0:00');
  assert.equal(formatClockMMSS(1800), '30:00');
  assert.equal(formatClockMMSS(61), '01:01');
  assert.equal(formatClockMMSS(-10), '00:00');
});

test('interleaveTracks mixes genres round-robin and deduplicates IDs', () => {
  const bucketA = [makeTrack('a1', 'Pop'), makeTrack('a2', 'Pop')];
  const bucketB = [makeTrack('b1', 'Cumbia'), makeTrack('a1', 'Pop'), makeTrack('b2', 'Cumbia')];
  const bucketC = [makeTrack('c1', 'Rock')];

  const mixed = interleaveTracks([bucketA, bucketB, bucketC]);
  assert.deepEqual(
    mixed.map((t) => t.id),
    ['a1', 'b1', 'c1', 'a2', 'b2']
  );
});

test('moveItemInArray reorders cleanly without mutating input', () => {
  const items = ['a', 'b', 'c', 'd'];
  const moved = moveItemInArray(items, 0, 2);
  assert.deepEqual(moved, ['b', 'c', 'a', 'd']);
  assert.deepEqual(items, ['a', 'b', 'c', 'd']);
  assert.equal(moveItemInArray(items, 2, 2), items);
});

test('mapItunesItemToTrack maps track and album payloads safely', () => {
  const mapped = mapItunesItemToTrack(
    {
      trackId: 12345,
      trackName: 'La Bicicleta',
      artistName: 'Carlos Vives',
      collectionName: 'Vives',
      releaseDate: '2016-05-27T07:00:00Z',
      primaryGenreName: 'Pop Latino',
      artworkUrl100: 'https://is1-ssl.mzstatic.com/art/100x100bb.jpg',
      previewUrl: 'https://audio-ssl.itunes.apple.com/preview.m4a',
      trackExplicitness: 'explicit',
    },
    0
  );

  assert.equal(mapped.id, 'itunes-12345');
  assert.equal(mapped.year, '2016');
  assert.equal(mapped.durationSec, 30);
  assert.equal(mapped.explicit, true);
  assert.equal(mapped.artworkUrl, 'https://is1-ssl.mzstatic.com/art/600x600bb.jpg');
});

test('buildItunesSearchPath encodes scopes and clamps limits', () => {
  const url = buildItunesSearchPath('  bad bunny  ', { scope: 'artist', limit: 99 });
  assert.equal(url, '/api/itunes/search?term=bad+bunny&limit=50&entity=song&attribute=artistTerm');

  const albumUrl = buildItunesSearchPath('verano', { scope: 'album', limit: 0 });
  assert.equal(albumUrl, '/api/itunes/search?term=verano&limit=1&entity=album&attribute=albumTerm');
});

test('playlist export/import round-trips and parses RemixDrive tracks safely', () => {
  const bundle = buildPlaylistExportBundle(
    [
      {
        id: 'pl-1',
        name: 'Fiesta 2026',
        description: 'Mix del sábado',
        trackIds: ['tr-1', 'tr-1', 'tr-2'],
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    [makeTrack('itunes-99', 'Cumbia')]
  );

  const parsed = parseImportedPlaylistsJson(JSON.stringify(bundle));
  assert.equal(parsed.playlists.length, 1);
  assert.deepEqual(parsed.playlists[0].trackIds, ['tr-1', 'tr-2']);
  assert.equal(parsed.catalogFavorites.length, 1);
  assert.equal(parsed.catalogFavorites[0].id, 'itunes-99');

  // RemixDrive-compatible import with `title`, `creator`, and embedded `tracks`
  const remixPayload = JSON.stringify({
    playlists: [
      {
        id: 'pl-rkt',
        title: 'RKT Mix',
        creator: 'DJ',
        tracks: [
          {
            id: 'itunes-500',
            title: 'Turreo',
            artist: 'Artista X',
            previewUrl: 'javascript:alert(1)',
            artworkUrl: 'https://is1-ssl.mzstatic.com/art/600x600bb.jpg',
          },
        ],
      },
    ],
  });
  const remixParsed = parseImportedPlaylistsJson(remixPayload);
  assert.equal(remixParsed.playlists.length, 1);
  assert.equal(remixParsed.playlists[0].name, 'RKT Mix');
  assert.equal(remixParsed.catalogFavorites.length, 1);
  assert.equal(remixParsed.catalogFavorites[0].previewUrl, undefined);
});
