import type { LocalPlaylist } from '../types/spotify';

export type CatalogSearchScope = 'all' | 'artist' | 'album' | 'song';
export type CatalogQuickFilter = 'new' | 'charts' | 'moods';

export interface CatalogTrack {
  id: string;
  trackId?: number;
  collectionId?: number;
  title: string;
  artist: string;
  album: string;
  year: string;
  type: 'Single' | 'Álbum' | 'Canción' | 'Destacado';
  durationSec: number;
  durationLabel: string;
  genre: string;
  artworkUrl: string;
  previewUrl?: string;
  explicit?: boolean;
}

export interface CatalogGenreItem {
  id: string;
  name: string;
  queryTerm: string;
  color: string;
}

export interface ItunesRawItem {
  wrapperType?: string;
  kind?: string;
  collectionType?: string;
  trackId?: number;
  collectionId?: number;
  artistName?: string;
  trackName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  previewUrl?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  trackTimeMillis?: number;
  trackExplicitness?: string;
  collectionExplicitness?: string;
}

export interface ItunesSearchResponse {
  resultCount: number;
  results: ItunesRawItem[];
}

export const SESSION_DURATION_SECONDS = 30 * 60;

export const SESSION_GENRE_QUERIES: string[] = [
  'pop latino hits',
  'reggaeton 2026',
  'urbano latino reggaeton',
  'cumbia villera norteña',
  'electronic edm dance',
  'rock en espanol clasicos',
];

export const CATALOG_GENRES: CatalogGenreItem[] = [
  { id: 'gen-vallenato', name: 'Vallenato', queryTerm: 'vallenato colombia', color: '#ff9800' },
  { id: 'gen-hiphop', name: 'Hip-hop', queryTerm: 'hip hop rap hits', color: '#e91e63' },
  { id: 'gen-jpop', name: 'Pop japonés', queryTerm: 'jpop anime hits', color: '#00bcd4' },
  {
    id: 'gen-regional',
    name: 'Música regional y popular',
    queryTerm: 'musica regional mexicana',
    color: '#8bc34a',
  },
  { id: 'gen-cumbia', name: 'Cumbia', queryTerm: 'cumbia rkt', color: '#ffc107' },
  { id: 'gen-urbano', name: 'Urbano', queryTerm: 'urbano latino reggaeton', color: '#ff6b00' },
  { id: 'gen-reggaeton', name: 'Reggaetón', queryTerm: 'reggaeton 2026', color: '#9c27b0' },
  { id: 'gen-electronica', name: 'Electrónica', queryTerm: 'electronic edm dance', color: '#3f51b5' },
  { id: 'gen-rock', name: 'Rock en español', queryTerm: 'rock en espanol clasicos', color: '#03a9f4' },
  { id: 'gen-poplatino', name: 'Pop latino', queryTerm: 'pop latino hits', color: '#cddc39' },
  { id: 'gen-salsa', name: 'Salsa', queryTerm: 'salsa clasica dura', color: '#4caf50' },
  {
    id: 'gen-indie',
    name: 'Indie & Alternativo',
    queryTerm: 'indie rock alternative',
    color: '#a1887f',
  },
  { id: 'gen-transporte', name: 'Transporte', queryTerm: 'night drive synthwave', color: '#ff7043' },
  { id: 'gen-entrenar', name: 'Para entrenar', queryTerm: 'workout gym motivation', color: '#9ccc65' },
  { id: 'gen-fiesta', name: 'Fiesta', queryTerm: 'latin party fiesta', color: '#ffa726' },
  { id: 'gen-triste', name: 'Triste', queryTerm: 'baladas tristes', color: '#78909c' },
  { id: 'gen-enfoque', name: 'Enfoque', queryTerm: 'lofi focus chill', color: '#4db6ac' },
];

export const CATALOG_FAVORITES_STORAGE_KEY = 'drck_catalog_favorites_v1';
export const CATALOG_RECENTS_STORAGE_KEY = 'drck_catalog_recents_v1';

export function isSafeHttpUrl(raw?: string): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return undefined;
  } catch {
    return undefined;
  }
}

export function getHighResArtwork(url?: string): string {
  const safe = isSafeHttpUrl(url);
  if (!safe) return '';
  return safe.replace(/100x100bb/i, '600x600bb').replace(/60x60bb/i, '600x600bb');
}

export function formatCatalogTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const safe = Math.floor(sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export function formatClockMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSec) ? totalSec : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

export function interleaveTracks(buckets: CatalogTrack[][]): CatalogTrack[] {
  const seen = new Set<string>();
  const cleanedBuckets = buckets.map((bucket) =>
    bucket.filter((track) => {
      if (!track || !track.id || seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    })
  );

  const mixed: CatalogTrack[] = [];
  let added = true;
  let cursor = 0;

  while (added) {
    added = false;
    for (const bucket of cleanedBuckets) {
      if (cursor < bucket.length) {
        mixed.push(bucket[cursor]);
        added = true;
      }
    }
    cursor += 1;
  }

  return mixed;
}

export function moveItemInArray<T>(items: T[], fromIndex: number, toIndex: number): T[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= items.length ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return items;
  }
  const next = items.slice();
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved);
  return next;
}

export function mapItunesItemToTrack(
  item: ItunesRawItem,
  index: number,
  fallbackType?: CatalogTrack['type']
): CatalogTrack {
  const isAlbum =
    item.wrapperType === 'collection' || (item.collectionType === 'Album' && !item.trackName);
  const title = (item.trackName || item.collectionName || 'Sin título').trim().slice(0, 200);
  const artist = (item.artistName || 'Artista desconocido').trim().slice(0, 160);
  const album = (item.collectionName || item.primaryGenreName || title).trim().slice(0, 200);
  const year = item.releaseDate ? item.releaseDate.slice(0, 4) : '2026';
  const durationSec = item.previewUrl
    ? 30
    : Math.max(30, Math.round((item.trackTimeMillis || 180000) / 1000));
  const idBase = item.trackId || item.collectionId || `${index}-${title.slice(0, 24)}`;

  return {
    id: `itunes-${idBase}`,
    trackId: item.trackId,
    collectionId: item.collectionId,
    title,
    artist,
    album,
    year,
    type: fallbackType || (isAlbum ? 'Álbum' : 'Canción'),
    durationSec,
    durationLabel: formatCatalogTime(durationSec),
    genre: (item.primaryGenreName || 'Música').trim().slice(0, 80),
    artworkUrl: getHighResArtwork(item.artworkUrl100 || item.artworkUrl60),
    previewUrl: isSafeHttpUrl(item.previewUrl),
    explicit:
      item.trackExplicitness === 'explicit' || item.collectionExplicitness === 'explicit',
  };
}

export function buildItunesSearchPath(
  term: string,
  options?: { scope?: CatalogSearchScope; entity?: 'song' | 'album' | 'musicArtist'; limit?: number }
): string {
  const cleanTerm = term.trim().slice(0, 120);
  const scope = options?.scope || 'all';
  const limit = Math.max(1, Math.min(50, Math.round(options?.limit ?? 18)));
  const params = new URLSearchParams();
  params.set('term', cleanTerm);
  params.set('limit', String(limit));

  if (options?.entity) {
    params.set('entity', options.entity);
  } else if (scope === 'album') {
    params.set('entity', 'album');
    params.set('attribute', 'albumTerm');
  } else if (scope === 'artist') {
    params.set('entity', 'song');
    params.set('attribute', 'artistTerm');
  } else if (scope === 'song') {
    params.set('entity', 'song');
    params.set('attribute', 'songTerm');
  } else {
    params.set('entity', 'song');
  }

  return `/api/itunes/search?${params.toString()}`;
}

export async function queryItunesCatalog(
  term: string,
  options?: {
    scope?: CatalogSearchScope;
    entity?: 'song' | 'album' | 'musicArtist';
    limit?: number;
    signal?: AbortSignal;
  }
): Promise<CatalogTrack[]> {
  const cleanTerm = term.trim();
  if (!cleanTerm) return [];
  const path = buildItunesSearchPath(cleanTerm, options);
  const res = await fetch(path, { signal: options?.signal });
  if (!res.ok) {
    throw new Error(`No se pudo consultar el catálogo (${res.status})`);
  }
  const data = (await res.json()) as ItunesSearchResponse;
  const fallbackType: CatalogTrack['type'] =
    options?.entity === 'album' || options?.scope === 'album' ? 'Álbum' : 'Canción';
  const seen = new Set<string>();
  const tracks: CatalogTrack[] = [];
  (data.results || []).forEach((item, idx) => {
    const mapped = mapItunesItemToTrack(item, idx, fallbackType);
    if (!seen.has(mapped.id)) {
      seen.add(mapped.id);
      tracks.push(mapped);
    }
  });
  return tracks;
}

export async function buildMixedSessionQueue(signal?: AbortSignal): Promise<CatalogTrack[]> {
  const results = await Promise.allSettled(
    SESSION_GENRE_QUERIES.map((q) =>
      queryItunesCatalog(q, { entity: 'song', limit: 8, signal })
    )
  );
  const buckets: CatalogTrack[][] = results.map((res) => {
    if (res.status !== 'fulfilled') return [];
    return res.value.filter((tr) => Boolean(tr.previewUrl));
  });
  return interleaveTracks(buckets);
}

export interface PlaylistExportBundle {
  format: 'drck-evento-playlists-v1';
  exportedAt: string;
  playlists: LocalPlaylist[];
  catalogFavorites?: CatalogTrack[];
}

export function buildPlaylistExportBundle(
  playlists: LocalPlaylist[],
  catalogFavorites?: CatalogTrack[]
): PlaylistExportBundle {
  return {
    format: 'drck-evento-playlists-v1',
    exportedAt: new Date().toISOString(),
    playlists: playlists.slice(0, 200).map((pl) => ({
      id: String(pl.id).slice(0, 120),
      name: String(pl.name).trim().slice(0, 160) || 'Playlist sin nombre',
      description: pl.description ? String(pl.description).trim().slice(0, 400) : undefined,
      trackIds: Array.isArray(pl.trackIds)
        ? Array.from(new Set(pl.trackIds.filter((id): id is string => typeof id === 'string' && id.length > 0).map((id) => id.slice(0, 160)))).slice(0, 2000)
        : [],
      createdAt: typeof pl.createdAt === 'string' ? pl.createdAt : new Date().toISOString(),
      updatedAt: typeof pl.updatedAt === 'string' ? pl.updatedAt : new Date().toISOString(),
    })),
    ...(catalogFavorites && catalogFavorites.length > 0
      ? { catalogFavorites: catalogFavorites.slice(0, 200) }
      : {}),
  };
}

export function triggerJsonDownload(bundle: unknown, fileName: string): void {
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function sanitizeImportedTrack(raw: unknown, idx: number): CatalogTrack | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = typeof obj.id === 'string' ? obj.id.trim().slice(0, 120) : '';
  const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 200) : '';
  const artist = typeof obj.artist === 'string' ? obj.artist.trim().slice(0, 160) : '';
  if (!id || !title || !artist) return null;
  const durationSec =
    typeof obj.durationSec === 'number' && Number.isFinite(obj.durationSec)
      ? Math.max(1, Math.min(36000, Math.round(obj.durationSec)))
      : 30;
  const typeRaw = obj.type;
  const type: CatalogTrack['type'] =
    typeRaw === 'Single' || typeRaw === 'Álbum' || typeRaw === 'Canción' || typeRaw === 'Destacado'
      ? typeRaw
      : 'Canción';

  return {
    id: id || `imp-${idx}`,
    trackId: typeof obj.trackId === 'number' && Number.isInteger(obj.trackId) ? obj.trackId : undefined,
    collectionId:
      typeof obj.collectionId === 'number' && Number.isInteger(obj.collectionId)
        ? obj.collectionId
        : undefined,
    title,
    artist,
    album: typeof obj.album === 'string' ? obj.album.trim().slice(0, 200) : title,
    year: typeof obj.year === 'string' ? obj.year.slice(0, 10) : '2026',
    type,
    durationSec,
    durationLabel: formatCatalogTime(durationSec),
    genre: typeof obj.genre === 'string' ? obj.genre.trim().slice(0, 80) : 'Música',
    artworkUrl: isSafeHttpUrl(typeof obj.artworkUrl === 'string' ? obj.artworkUrl : undefined) || '',
    previewUrl: isSafeHttpUrl(typeof obj.previewUrl === 'string' ? obj.previewUrl : undefined),
    explicit: Boolean(obj.explicit),
  };
}

export interface ParsedPlaylistImportResult {
  playlists: LocalPlaylist[];
  catalogFavorites: CatalogTrack[];
  skipped: number;
}

export function parseImportedPlaylistsJson(rawText: string): ParsedPlaylistImportResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('El archivo JSON no tiene un formato válido.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('El respaldo JSON debe ser un objeto válido.');
  }

  const root = parsed as Record<string, unknown>;
  const rawPlaylists = Array.isArray(root.playlists) ? root.playlists : [];
  const rawFavorites = Array.isArray(root.catalogFavorites) ? root.catalogFavorites : [];
  const now = new Date().toISOString();

  const seenNames = new Set<string>();
  const playlists: LocalPlaylist[] = [];
  let skipped = 0;

  for (const item of rawPlaylists.slice(0, 200)) {
    if (!item || typeof item !== 'object') {
      skipped += 1;
      continue;
    }
    const obj = item as Record<string, unknown>;
    const rawName =
      typeof obj.name === 'string'
        ? obj.name
        : typeof obj.title === 'string'
        ? obj.title
        : '';
    const name = rawName.trim().slice(0, 160);
    if (!name) {
      skipped += 1;
      continue;
    }
    const dedupeKey = name.toLowerCase();
    if (seenNames.has(dedupeKey)) {
      skipped += 1;
      continue;
    }
    seenNames.add(dedupeKey);

    const trackIds = Array.isArray(obj.trackIds)
      ? Array.from(
          new Set(
            obj.trackIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim().slice(0, 160))
          )
        ).slice(0, 2000)
      : [];

    playlists.push({
      id:
        typeof obj.id === 'string' && obj.id.trim()
          ? obj.id.trim().slice(0, 120)
          : `imp-pl-${playlists.length + 1}`,
      name,
      description:
        typeof obj.description === 'string' && obj.description.trim()
          ? obj.description.trim().slice(0, 400)
          : typeof obj.creator === 'string' && obj.creator.trim()
          ? obj.creator.trim().slice(0, 120)
          : undefined,
      trackIds,
      createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : now,
      updatedAt: now,
    });
  }

  const favSeen = new Set<string>();
  const catalogFavorites: CatalogTrack[] = [];
  rawFavorites.slice(0, 200).forEach((item, idx) => {
    const tr = sanitizeImportedTrack(item, idx);
    if (tr && !favSeen.has(tr.id)) {
      favSeen.add(tr.id);
      catalogFavorites.push(tr);
    }
  });

  // Also support importing RemixDrive-style favorites inside `playlists[].tracks`
  for (const item of rawPlaylists.slice(0, 200)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (!Array.isArray(obj.tracks)) continue;
    obj.tracks.slice(0, 100).forEach((rawTrack, idx) => {
      const tr = sanitizeImportedTrack(rawTrack, idx);
      if (tr && !favSeen.has(tr.id) && catalogFavorites.length < 200) {
        favSeen.add(tr.id);
        catalogFavorites.push(tr);
      }
    });
  }

  return { playlists, catalogFavorites, skipped };
}

export function loadCatalogTracksStorage(key: string): CatalogTrack[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .slice(0, 200)
      .map((item, idx) => sanitizeImportedTrack(item, idx))
      .filter((t): t is CatalogTrack => Boolean(t));
  } catch {
    return [];
  }
}

export function saveCatalogTracksStorage(key: string, tracks: CatalogTrack[], max = 100): void {
  try {
    localStorage.setItem(key, JSON.stringify(tracks.slice(0, max)));
  } catch {
    // ignore storage quota issues
  }
}
