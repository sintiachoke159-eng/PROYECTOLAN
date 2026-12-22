import { detectTrackGenreBucket, type MxMixGenreId } from './genreMixEngine';

export interface MusicRecognitionInput {
  fileName: string;
  title?: string;
  artist?: string;
  album?: string;
  genre?: string;
  signal?: AbortSignal;
}

export interface MusicRecognitionResult {
  recognized: boolean;
  title?: string;
  artist?: string;
  album?: string;
  rawGenre?: string;
  genreId: MxMixGenreId | null;
  genreLabel: string | null;
  artworkUrl?: string;
  source: 'tag' | 'artist' | 'title' | 'itunes' | 'deezer' | 'none';
}

interface TrackIdentifyApiResponse {
  found: boolean;
  title: string | null;
  artist: string | null;
  album: string | null;
  genre: string | null;
  artworkUrl: string | null;
  source: 'itunes' | 'deezer' | 'none';
}

const RECOGNIZE_CACHE_KEY = 'drck_track_recognize_cache_v1';
const MAX_CACHE_ENTRIES = 250;

let memoryCache: Map<string, TrackIdentifyApiResponse> | null = null;

function isGenericArtistName(artist?: string | null): boolean {
  const clean = (artist || '').trim().toLowerCase();
  return (
    !clean ||
    clean === 'archivo local' ||
    clean === 'local file' ||
    clean === 'unknown' ||
    clean === 'unknown artist' ||
    clean === 'artista desconocido' ||
    clean === 'varios' ||
    clean === 'various artists'
  );
}

export function cleanAudioLabel(raw: string): string {
  return raw
    .replace(/\.(mp3|wav|m4a|ogg|flac|aac|opus|aiff|aif)$/i, '')
    .replace(/^\d{1,3}\s*[-._)]\s*/, '')
    .replace(
      /[\[(](?:official|oficial|video|audio|lyric|lyrics|letra|hd|hq|4k|320\s*kbps|mp3|full|en\s*vivo|live|clip|visualizer|remaster(?:ed)?|topic|music\s+video)[^\]\)]*[\])]/gi,
      ' '
    )
    .replace(/[_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function parseCleanTrackMetaFromFile(
  fileName: string,
  existingTitle?: string,
  existingArtist?: string
): { title: string; artist: string } {
  const baseName = cleanAudioLabel(fileName);
  const cleanTitle = existingTitle ? cleanAudioLabel(existingTitle) : '';
  const hasRealArtist = !isGenericArtistName(existingArtist);

  if (hasRealArtist && cleanTitle) {
    return { title: cleanTitle, artist: existingArtist!.trim() };
  }

  const parts = baseName.split(/\s[-–—]\s/).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const inferredArtist = parts[0];
    const inferredTitle = parts.slice(1).join(' - ');
    return {
      artist: hasRealArtist ? existingArtist!.trim() : inferredArtist,
      title: cleanTitle && cleanTitle !== baseName ? cleanTitle : inferredTitle,
    };
  }

  return {
    title: cleanTitle || baseName || fileName,
    artist: hasRealArtist ? existingArtist!.trim() : '',
  };
}

function getCache(): Map<string, TrackIdentifyApiResponse> {
  if (memoryCache) return memoryCache;
  memoryCache = new Map();
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(RECOGNIZE_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, TrackIdentifyApiResponse>;
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object' && 'found' in v) {
            memoryCache.set(k, v);
          }
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }
  return memoryCache;
}

function saveCacheEntry(key: string, value: TrackIdentifyApiResponse): void {
  const cache = getCache();
  if (cache.size >= MAX_CACHE_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
  cache.set(key, value);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        RECOGNIZE_CACHE_KEY,
        JSON.stringify(Object.fromEntries(cache.entries()))
      );
    } catch {
      // ignore quota errors
    }
  }
}

/**
 * Recognizes a song's real title, artist, album, and strict MX genre bucket.
 * Step 1: Instant local recognition (tags, filename/title cues, curated artist list).
 * Step 2: If genre or artist/title is still unknown, queries /api/track-identify
 *         (iTunes MX / Deezer public catalogs, cached locally so repeated loads take 0ms).
 */
export async function recognizeMusicTrack(
  input: MusicRecognitionInput,
  options?: { allowOnlineLookup?: boolean }
): Promise<MusicRecognitionResult> {
  const allowOnline = options?.allowOnlineLookup ?? true;
  const parsed = parseCleanTrackMetaFromFile(input.fileName, input.title, input.artist);

  // 1) Fast local detection first
  const localDetected = detectTrackGenreBucket({
    name: parsed.title || input.title || input.fileName,
    artist: parsed.artist || input.artist || '',
    album: input.album,
    genre: input.genre,
    fileName: input.fileName,
  });

  const needsIdentity =
    !parsed.artist ||
    isGenericArtistName(parsed.artist) ||
    !input.album?.trim() ||
    !localDetected.genreId;

  if (!allowOnline || !needsIdentity || input.signal?.aborted) {
    return {
      recognized: Boolean(localDetected.genreId),
      title: parsed.title || undefined,
      artist: parsed.artist || undefined,
      album: input.album || undefined,
      rawGenre: input.genre || undefined,
      genreId: localDetected.genreId,
      genreLabel: localDetected.label,
      source: localDetected.source,
    };
  }

  // 2) Online catalog recognition (iTunes MX / Deezer) via server proxy with localStorage cache
  const cacheKey = `${(parsed.artist || '').toLowerCase()}::${(parsed.title || input.fileName).toLowerCase()}`;
  const cache = getCache();
  let apiData = cache.get(cacheKey);

  if (!apiData) {
    try {
      const params = new URLSearchParams({
        title: parsed.title || input.fileName,
        fileName: input.fileName,
      });
      if (parsed.artist && !isGenericArtistName(parsed.artist)) {
        params.set('artist', parsed.artist);
      }

      const res = await fetch(`/api/track-identify?${params.toString()}`, {
        signal: input.signal,
      });
      if (res.ok) {
        apiData = (await res.json()) as TrackIdentifyApiResponse;
        saveCacheEntry(cacheKey, apiData);
      }
    } catch {
      // keep local result cleanly if offline or aborted
    }
  }

  if (apiData?.found) {
    const mergedTitle = parsed.title && !isGenericArtistName(parsed.artist)
      ? parsed.title
      : apiData.title || parsed.title;
    const mergedArtist = !isGenericArtistName(parsed.artist)
      ? parsed.artist
      : apiData.artist || parsed.artist;
    const mergedAlbum = input.album?.trim() || apiData.album || undefined;
    const mergedRawGenre = input.genre?.trim() || apiData.genre || undefined;

    const finalDetected = detectTrackGenreBucket({
      name: mergedTitle || input.fileName,
      artist: mergedArtist || '',
      album: mergedAlbum,
      genre: mergedRawGenre,
      fileName: input.fileName,
    });

    return {
      recognized: true,
      title: mergedTitle || undefined,
      artist: mergedArtist || undefined,
      album: mergedAlbum,
      rawGenre: mergedRawGenre,
      genreId: finalDetected.genreId,
      genreLabel: finalDetected.label,
      artworkUrl: apiData.artworkUrl || undefined,
      source: finalDetected.genreId ? finalDetected.source : apiData.source,
    };
  }

  return {
    recognized: Boolean(localDetected.genreId),
    title: parsed.title || undefined,
    artist: parsed.artist || undefined,
    album: input.album || undefined,
    rawGenre: input.genre || undefined,
    genreId: localDetected.genreId,
    genreLabel: localDetected.label,
    source: localDetected.source,
  };
}
