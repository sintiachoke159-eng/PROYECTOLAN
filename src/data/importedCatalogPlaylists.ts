import type { CatalogTrack } from '../services/catalogExplorer';

export interface ImportedCatalogPlaylist {
  id: string;
  title: string;
  creator: string;
  queryHint?: string;
  tracks: CatalogTrack[];
  isFavoritesShortcut?: boolean;
}

/**
 * Deduplicated playlists imported from the user's attached JSON exports
 * (`playlists-favoritos-2026-12-21*.json`).
 */
export const IMPORTED_CATALOG_PLAYLISTS: ImportedCatalogPlaylist[] = [
  {
    id: 'pl-liked',
    title: 'Música que me gusta',
    creator: 'Lista creada automáticamente',
    isFavoritesShortcut: true,
    tracks: [],
  },
  {
    id: 'pl-anuel',
    title: 'Todas las canciones de Anuel AA',
    creator: 'Artista destacado',
    queryHint: 'anuel aa',
    tracks: [],
  },
  {
    id: 'pl-baladas',
    title: 'Baladas del recuerdo',
    creator: 'Lista oficial',
    queryHint: 'baladas del recuerdo espanol',
    tracks: [],
  },
  {
    id: 'pl-mixclup',
    title: 'mix clup',
    creator: 'Mix destacado',
    queryHint: 'electronic club dance mix',
    tracks: [],
  },
  {
    id: 'pl-rkt',
    title: 'RKT CHILL Y TURREO 2026',
    creator: 'Mix destacado',
    queryHint: 'rkt cumbia turreo',
    tracks: [],
  },
  {
    id: 'pl-romantico',
    title: 'Romantico 2026',
    creator: 'Lista sugerida',
    queryHint: 'baladas romanticas latino',
    tracks: [],
  },
  {
    id: 'pl-user-1797888646916',
    title: 'etgaseg',
    creator: 'beivi cruz',
    tracks: [
      {
        id: 'itunes-340234622-4',
        trackId: 340234622,
        collectionId: 340234380,
        title: 'She Wolf',
        artist: 'Shakira',
        album: 'She Wolf (Deluxe Version)',
        year: '2009',
        type: 'Canción',
        durationSec: 30,
        durationLabel: '0:30',
        genre: 'Pop',
        explicit: false,
        previewUrl:
          'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview211/v4/7a/f2/e1/7af2e169-2536-5f1f-a21e-fccc8ca76f11/mzaf_2228399971126578468.plus.aac.p.m4a',
        artworkUrl:
          'https://is1-ssl.mzstatic.com/image/thumb/Music/51/e4/1a/mzi.hvpbrkmc.jpg/600x600bb.jpg',
      },
    ],
  },
];
