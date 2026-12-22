import type { CustomArtistProfile } from './artistProfilesStore';
import type { DriveSyncRecord, RemoteDriveFileItem } from './driveSyncEngine';
import type { LocalAudioTrack } from '../types/spotify';

export const ARTIST_PROFILES_META_LOCAL_ID = 'meta:artist-profiles';
export const ARTIST_PROFILES_FILE_NAME = 'drck-artist-profiles.json';

export interface TrackIndexMetaEntry {
  id: string;
  name: string;
  artist?: string;
  album?: string;
  genre?: string;
  bpm?: number;
  musicalKey?: string;
  camelot?: string;
  fileName?: string;
  sizeBytes?: number;
  durationMs?: number;
  liked?: boolean;
  addedAt?: string;
  tags?: string[];
  artistImageUrl?: string;
}

const AUDIO_FILE_EXT_RE = /\.(mp3|wav|flac|aac|m4a|ogg|opus|aiff|aif)$/i;
const IMAGE_FILE_EXT_RE = /\.(jpg|jpeg|png|webp|gif)$/i;

export function normalizeMatchKey(value: string | undefined | null): string {
  return String(value || '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ');
}

export function normalizeFileStem(fileName: string | undefined | null): string {
  const base = String(fileName || '').replace(/\.[^.]+$/, '');
  return normalizeMatchKey(base.replace(/[_-]+/g, ' '));
}

export function isAudioRemoteItem(item: RemoteDriveFileItem): boolean {
  const allowedFolder =
    !item.folderKey ||
    item.folderKey === 'media_music' ||
    item.folderKey === 'exports' ||
    item.folderKey === 'projects_dj' ||
    item.folderKey === 'projects_audio';
  if (!allowedFolder) return false;
  const mime = (item.mimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  return AUDIO_FILE_EXT_RE.test(item.name || '');
}

export function isImageRemoteItem(item: RemoteDriveFileItem): boolean {
  const allowedFolder =
    !item.folderKey ||
    item.folderKey === 'media_images' ||
    item.folderKey === 'media_other';
  if (!allowedFolder) return false;
  const mime = (item.mimeType || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return IMAGE_FILE_EXT_RE.test(item.name || '');
}

export function findMatchingLocalTrackForRemoteAudio(
  remote: RemoteDriveFileItem,
  localTracks: LocalAudioTrack[],
  syncRecords: DriveSyncRecord[]
): LocalAudioTrack | undefined {
  const rec = syncRecords.find((r) => r.driveFileId === remote.driveFileId);
  if (rec) {
    const byRecId = localTracks.find((t) => t.id === rec.localId);
    if (byRecId) return byRecId;
  }

  if (remote.localId) {
    const byLocalId = localTracks.find((t) => t.id === remote.localId);
    if (byLocalId) return byLocalId;
  }

  const remoteNameLower = (remote.name || '').trim().toLowerCase();
  const byNameSize = localTracks.find((t) => {
    const tName = (t.fileName || '').trim().toLowerCase();
    return Boolean(remoteNameLower && tName === remoteNameLower && t.sizeBytes === remote.sizeBytes);
  });
  if (byNameSize) return byNameSize;

  return undefined;
}

export function mergeRemoteArtistProfiles(
  localProfiles: CustomArtistProfile[],
  remoteProfiles: CustomArtistProfile[]
): { merged: CustomArtistProfile[]; added: number; updated: number } {
  const byKey = new Map<string, CustomArtistProfile>();
  for (const p of localProfiles) {
    const key = normalizeMatchKey(p.key || p.name);
    if (!key) continue;
    byKey.set(key, { ...p, key });
  }

  let added = 0;
  let updated = 0;

  for (const raw of remoteProfiles) {
    if (!raw || typeof raw !== 'object') continue;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const key = normalizeMatchKey(raw.key || name);
    if (!name || !key) continue;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        key,
        name,
        ...(raw.photoUrl ? { photoUrl: raw.photoUrl } : {}),
        ...(raw.genre ? { genre: raw.genre } : {}),
        ...(raw.bio ? { bio: raw.bio } : {}),
        createdAt: raw.createdAt || new Date().toISOString(),
        updatedAt: raw.updatedAt || new Date().toISOString(),
      });
      added += 1;
      continue;
    }

    const localMs = new Date(existing.updatedAt || 0).getTime() || 0;
    const remoteMs = new Date(raw.updatedAt || 0).getTime() || 0;
    const remoteNewer = remoteMs > localMs;

    const nextPhoto = remoteNewer
      ? raw.photoUrl || existing.photoUrl
      : existing.photoUrl || raw.photoUrl;
    const nextGenre = remoteNewer
      ? raw.genre || existing.genre
      : existing.genre || raw.genre;
    const nextBio = remoteNewer
      ? raw.bio || existing.bio
      : existing.bio || raw.bio;
    const nextUpdatedAt = remoteNewer ? raw.updatedAt : existing.updatedAt;

    if (
      nextPhoto !== existing.photoUrl ||
      nextGenre !== existing.genre ||
      nextBio !== existing.bio ||
      nextUpdatedAt !== existing.updatedAt
    ) {
      byKey.set(key, {
        ...existing,
        name: existing.name || name,
        ...(nextPhoto ? { photoUrl: nextPhoto } : {}),
        ...(nextGenre ? { genre: nextGenre } : {}),
        ...(nextBio ? { bio: nextBio } : {}),
        updatedAt: nextUpdatedAt,
      });
      updated += 1;
    }
  }

  return { merged: Array.from(byKey.values()), added, updated };
}

export function mergeRemoteArtistPhotoMap(
  localMap: Record<string, string>,
  remoteMap: Record<string, string>
): { merged: Record<string, string>; changed: boolean } {
  const merged: Record<string, string> = { ...localMap };
  let changed = false;
  for (const [rawKey, rawUrl] of Object.entries(remoteMap || {})) {
    const key = normalizeMatchKey(rawKey);
    const url = typeof rawUrl === 'string' ? rawUrl.trim() : '';
    if (!key || !url) continue;
    if (!merged[key]) {
      merged[key] = url;
      changed = true;
    }
  }
  return { merged, changed };
}

export function buildTrackMetaPatchFromIndexEntry(
  localTrack: LocalAudioTrack,
  entry: TrackIndexMetaEntry
): Partial<LocalAudioTrack> | null {
  const patch: Partial<LocalAudioTrack> = {};

  if (entry.liked && !localTrack.liked) patch.liked = true;
  if (entry.artist && entry.artist !== 'Archivo local' && (!localTrack.artist || localTrack.artist === 'Archivo local')) {
    patch.artist = entry.artist;
  }
  if (entry.album && !localTrack.album) patch.album = entry.album;
  if (entry.genre && !localTrack.genre) patch.genre = entry.genre;
  if (typeof entry.bpm === 'number' && entry.bpm > 0 && !localTrack.bpm) patch.bpm = entry.bpm;
  if (entry.musicalKey && !localTrack.musicalKey) patch.musicalKey = entry.musicalKey;
  if (entry.camelot && !localTrack.camelot) patch.camelot = entry.camelot;
  if (entry.artistImageUrl && !localTrack.artistImageUrl) patch.artistImageUrl = entry.artistImageUrl;
  if (Array.isArray(entry.tags) && entry.tags.length > 0 && (!localTrack.tags || localTrack.tags.length === 0)) {
    patch.tags = entry.tags;
  }

  return Object.keys(patch).length > 0 ? patch : null;
}

export type RemoteImageMatchResult =
  | { target: 'artist_photo'; artistName: string }
  | { target: 'track_visual'; trackId: string }
  | { target: 'unmatched' };

export function matchRemoteImageTarget(
  remote: RemoteDriveFileItem,
  localTracks: LocalAudioTrack[],
  artistNames: string[]
): RemoteImageMatchResult {
  const appProps = remote.appProperties || {};
  if (appProps.kind === 'artist_photo' && appProps.artist?.trim()) {
    return { target: 'artist_photo', artistName: appProps.artist.trim() };
  }
  if (appProps.localId) {
    const byId = localTracks.find((t) => t.id === appProps.localId);
    if (byId) return { target: 'track_visual', trackId: byId.id };
  }

  const stem = normalizeFileStem(remote.name);
  if (!stem) return { target: 'unmatched' };

  // Strip optional "artist - " or "cover " prefixes
  const cleanedArtistStem = stem.replace(/^(artist|artista|foto|photo|perfil)\s+/, '').trim();

  for (const artist of artistNames) {
    const key = normalizeMatchKey(artist);
    if (key && (key === stem || key === cleanedArtistStem)) {
      return { target: 'artist_photo', artistName: artist };
    }
  }

  for (const track of localTracks) {
    const trackStem = normalizeFileStem(track.fileName);
    const trackNameKey = normalizeMatchKey(track.name);
    if (stem === trackStem || stem === trackNameKey) {
      return { target: 'track_visual', trackId: track.id };
    }
  }

  return { target: 'unmatched' };
}

export function remapPlaylistTrackIds(
  remoteTrackIds: string[],
  remoteIndex: TrackIndexMetaEntry[],
  localTracks: LocalAudioTrack[]
): string[] {
  const localById = new Map(localTracks.map((t) => [t.id, t]));
  const indexById = new Map(remoteIndex.map((e) => [e.id, e]));
  const out: string[] = [];
  const seen = new Set<string>();

  for (const rawId of remoteTrackIds) {
    if (!rawId) continue;
    let resolvedId: string | undefined;
    if (localById.has(rawId)) {
      resolvedId = rawId;
    } else {
      const entry = indexById.get(rawId);
      if (entry) {
        const entryFile = (entry.fileName || '').trim().toLowerCase();
        const match = localTracks.find((t) => {
          const tFile = (t.fileName || '').trim().toLowerCase();
          if (entryFile && tFile === entryFile && (!entry.sizeBytes || t.sizeBytes === entry.sizeBytes)) {
            return true;
          }
          return (
            normalizeMatchKey(t.name) === normalizeMatchKey(entry.name) &&
            normalizeMatchKey(t.artist) === normalizeMatchKey(entry.artist)
          );
        });
        if (match) resolvedId = match.id;
      }
    }
    if (resolvedId && !seen.has(resolvedId)) {
      seen.add(resolvedId);
      out.push(resolvedId);
    }
  }

  return out;
}
