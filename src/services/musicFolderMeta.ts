import type { LocalAudioTrack } from '../types/spotify';

export type MusicFolderSortField =
  | 'title'
  | 'artist'
  | 'collaboration'
  | 'album'
  | 'genre'
  | 'year'
  | 'bpm'
  | 'key'
  | 'duration'
  | 'size';

export type SortDirection = 'asc' | 'desc';

export interface MusicFolderRowMeta {
  track: LocalAudioTrack;
  title: string;
  primaryArtist: string;
  collaboration: string;
  album: string;
  genre: string;
  year: number | null;
  bpm: number | null;
  keyLabel: string;
  durationMs: number;
  sizeBytes: number;
}

const FEAT_PAREN_RE = /[\[(]\s*(?:feat\.?|ft\.?|featuring|con|with)\s+([^)\]]+)\s*[\])]/i;
const ARTIST_COLLAB_SPLIT_RE = /\s+(?:feat\.?|ft\.?|featuring|con|with|vs\.?|x)\s+/i;
const YEAR_TOKEN_RE = /(?:^|[\s([\-_])((?:19|20)\d{2})(?:$|[\s)\]\-_])/;

function cleanText(value?: string | null): string {
  return (value || '').trim().replace(/\s+/g, ' ');
}

function splitArtistAndCollaboration(rawArtist: string, rawTitle: string): {
  primaryArtist: string;
  collaboration: string;
  cleanTitle: string;
} {
  let cleanTitle = cleanText(rawTitle);
  const collabParts: string[] = [];

  // Extract featured artist from title like "Song Name (feat. Artist B)"
  const titleFeatMatch = cleanTitle.match(FEAT_PAREN_RE);
  if (titleFeatMatch && titleFeatMatch[1]) {
    const featured = cleanText(titleFeatMatch[1]);
    if (featured) collabParts.push(featured);
    cleanTitle = cleanText(cleanTitle.replace(FEAT_PAREN_RE, ' '));
  }

  let primaryArtist = cleanText(rawArtist);
  if (ARTIST_COLLAB_SPLIT_RE.test(primaryArtist)) {
    const parts = primaryArtist
      .split(ARTIST_COLLAB_SPLIT_RE)
      .map(cleanText)
      .filter(Boolean);
    if (parts.length > 0) {
      primaryArtist = parts[0];
      for (const extra of parts.slice(1)) {
        if (!collabParts.some((c) => c.toLowerCase() === extra.toLowerCase())) {
          collabParts.push(extra);
        }
      }
    }
  }

  return {
    primaryArtist: primaryArtist || '—',
    collaboration: collabParts.join(', '),
    cleanTitle: cleanTitle || rawTitle,
  };
}

function extractYear(track: LocalAudioTrack): number | null {
  if (typeof track.year === 'number' && Number.isFinite(track.year) && track.year >= 1900 && track.year <= 2100) {
    return Math.round(track.year);
  }
  const sources = [track.album, track.fileName, track.name, ...(track.tags || [])];
  for (const src of sources) {
    if (!src) continue;
    const match = src.match(YEAR_TOKEN_RE);
    if (match && match[1]) {
      const parsed = Number.parseInt(match[1], 10);
      if (parsed >= 1950 && parsed <= 2035) {
        return parsed;
      }
    }
  }
  return null;
}

export function extractMusicFolderMeta(
  track: LocalAudioTrack,
  overrides?: { bpm?: number | null; camelot?: string | null; musicalKey?: string | null }
): MusicFolderRowMeta {
  const { primaryArtist, collaboration, cleanTitle } = splitArtistAndCollaboration(
    track.artist || '',
    track.name || track.fileName || ''
  );

  const rawBpm = overrides?.bpm ?? track.bpm ?? null;
  const bpm = typeof rawBpm === 'number' && Number.isFinite(rawBpm) && rawBpm > 0
    ? Math.round(rawBpm)
    : null;

  const camelot = cleanText(overrides?.camelot ?? track.camelot);
  const musicalKey = cleanText(overrides?.musicalKey ?? track.musicalKey);
  const keyLabel = camelot && musicalKey && camelot !== musicalKey
    ? `${camelot} · ${musicalKey}`
    : camelot || musicalKey || '';

  return {
    track,
    title: cleanTitle,
    primaryArtist,
    collaboration,
    album: cleanText(track.album),
    genre: cleanText(track.genre),
    year: extractYear(track),
    bpm,
    keyLabel,
    durationMs: Math.max(0, track.durationMs || 0),
    sizeBytes: Math.max(0, track.sizeBytes || 0),
  };
}

export function sortMusicFolderRows(
  rows: MusicFolderRowMeta[],
  field: MusicFolderSortField,
  direction: SortDirection
): MusicFolderRowMeta[] {
  const factor = direction === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    switch (field) {
      case 'title':
        return a.title.localeCompare(b.title, 'es', { sensitivity: 'base' }) * factor;
      case 'artist':
        return a.primaryArtist.localeCompare(b.primaryArtist, 'es', { sensitivity: 'base' }) * factor;
      case 'collaboration':
        return a.collaboration.localeCompare(b.collaboration, 'es', { sensitivity: 'base' }) * factor;
      case 'album':
        return a.album.localeCompare(b.album, 'es', { sensitivity: 'base' }) * factor;
      case 'genre':
        return a.genre.localeCompare(b.genre, 'es', { sensitivity: 'base' }) * factor;
      case 'year':
        return ((a.year ?? 0) - (b.year ?? 0)) * factor;
      case 'bpm':
        return ((a.bpm ?? 0) - (b.bpm ?? 0)) * factor;
      case 'key':
        return a.keyLabel.localeCompare(b.keyLabel, 'es', { sensitivity: 'base' }) * factor;
      case 'duration':
        return (a.durationMs - b.durationMs) * factor;
      case 'size':
        return (a.sizeBytes - b.sizeBytes) * factor;
    }
  });
}
