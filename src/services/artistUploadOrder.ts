import { isValidArtistName } from './artistValidation';

export const AUDIO_FILE_REGEX = /\.(mp3|wav|m4a|ogg|flac|aac|opus|webm)$/i;

export interface UploadableAudioFile {
  name: string;
  type: string;
  size: number;
  webkitRelativePath?: string;
}

export interface OrderedArtistGroup<T extends UploadableAudioFile = File> {
  key: string;
  artist: string;
  files: T[];
}

export interface ArtistUploadProgress {
  totalArtists: number;
  completedArtists: number;
  currentArtist: string;
  totalFiles: number;
  completedFiles: number;
  currentFile: string;
}

const GENERIC_ROOT_FOLDERS = new Set([
  'music',
  'musica',
  'música',
  'downloads',
  'descargas',
  'audio',
  'audios',
  'canciones',
  'songs',
  'tracks',
  'mp3',
  'drck',
  'drck evento',
  'local',
  'audio local',
]);

export function isAudioFileLike(file: Pick<UploadableAudioFile, 'name' | 'type'>): boolean {
  return Boolean(file.type?.startsWith('audio/') || AUDIO_FILE_REGEX.test(file.name));
}

export function compareNaturalOrder(a: string, b: string, locale = 'es'): number {
  return a.localeCompare(b, locale, { numeric: true, sensitivity: 'base' });
}

export function inferArtistFromFile(
  file: Pick<UploadableAudioFile, 'name' | 'webkitRelativePath'>,
  artistOverride?: string
): string {
  const override = artistOverride?.trim();
  if (override) return override;

  const relPath = (file.webkitRelativePath || '').replace(/\\/g, '/').trim();
  if (relPath) {
    const parts = relPath.split('/').filter(Boolean);
    // Drop the filename itself
    const folders = parts.slice(0, -1);
    for (let i = folders.length - 1; i >= 0; i -= 1) {
      const candidate = folders[i].trim();
      if (
        candidate &&
        !GENERIC_ROOT_FOLDERS.has(candidate.toLowerCase()) &&
        isValidArtistName(candidate)
      ) {
        return candidate;
      }
    }
  }

  const withoutExt = file.name.replace(/\.[^/.]+$/, '').trim() || file.name;
  // Strip leading track numbers like "01 - " or "01. " before checking "Artist - Title"
  const withoutTrackNum = withoutExt.replace(/^\d{1,3}[\s._-]+/, '').trim();
  const separatorMatch = withoutTrackNum.match(/^(.+?)\s[-–—]\s(.+)$/);
  if (separatorMatch) {
    const guessedArtist = separatorMatch[1].trim();
    if (guessedArtist && isValidArtistName(guessedArtist)) return guessedArtist;
  }

  return 'Archivo local';
}

export function groupAndSortFilesByArtist<T extends UploadableAudioFile>(
  files: T[],
  options?: { artistOverride?: string; locale?: string }
): OrderedArtistGroup<T>[] {
  const locale = options?.locale || 'es';
  const groups = new Map<string, OrderedArtistGroup<T>>();

  for (const file of files) {
    const artist = inferArtistFromFile(file, options?.artistOverride);
    const key = artist.toLowerCase();
    let group = groups.get(key);
    if (!group) {
      group = { key, artist, files: [] };
      groups.set(key, group);
    }
    group.files.push(file);
  }

  const sortedGroups = Array.from(groups.values()).sort((a, b) =>
    compareNaturalOrder(a.artist, b.artist, locale)
  );

  for (const group of sortedGroups) {
    group.files.sort((a, b) => compareNaturalOrder(a.name, b.name, locale));
  }

  return sortedGroups;
}
