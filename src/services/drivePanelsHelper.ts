import type { DriveQueueTrackRef } from './drivePanelEvents';

export const DRIVE_DRAG_MIME = 'application/x-cloud-drive-file';
export const DEFAULT_UP_NEXT_PLAYLIST_NAME = 'Up Next Queue';
export const DEFAULT_UP_NEXT_PLAYLIST_ID = 'up-next-queue';

const AUDIO_EXT_MIME_MAP: Record<string, string> = {
  mp3: 'audio/mpeg',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  oga: 'audio/ogg',
  opus: 'audio/opus',
  flac: 'audio/flac',
  m4a: 'audio/mp4',
  aac: 'audio/aac',
  webm: 'audio/webm',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
};

export function inferAudioMimeType(fileName: string, reportedMime?: string): string {
  const cleanReported = (reportedMime || '').split(';')[0].trim().toLowerCase();
  if (cleanReported && cleanReported !== 'application/octet-stream' && cleanReported.startsWith('audio/')) {
    return cleanReported;
  }
  const ext = fileName.split('.').pop()?.toLowerCase() || '';
  return AUDIO_EXT_MIME_MAP[ext] || cleanReported || 'audio/mpeg';
}

export function isAudioDriveFile(file: { name: string; mimeType: string }): boolean {
  const mime = (file.mimeType || '').toLowerCase();
  if (mime.startsWith('audio/')) return true;
  if (mime === 'application/vnd.google-apps.folder') return false;
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  return ext in AUDIO_EXT_MIME_MAP;
}

export function parseTrackArtistTitle(fileName: string): { artist: string; title: string } {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '').trim() || fileName.trim() || 'Pista sin título';
  const match = withoutExt.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (match) {
    return {
      artist: match[1].trim() || 'Google Drive',
      title: match[2].trim() || withoutExt,
    };
  }
  return {
    artist: 'Google Drive',
    title: withoutExt,
  };
}

export function buildAudioAppProperties(params: {
  fileName: string;
  artist?: string;
  bpm?: number;
  durationMs?: number;
  localId?: string;
  contentHash?: string;
  folderKey?: string;
}): Record<string, string> {
  const parsed = parseTrackArtistTitle(params.fileName);
  const props: Record<string, string> = {
    folderKey: params.folderKey || 'media_music',
    kind: 'audio',
    artist: (params.artist || parsed.artist).slice(0, 100),
  };
  if (typeof params.bpm === 'number' && Number.isFinite(params.bpm) && params.bpm > 0) {
    props.bpm = String(Math.round(params.bpm));
  }
  if (typeof params.durationMs === 'number' && Number.isFinite(params.durationMs) && params.durationMs > 0) {
    props.durationMs = String(Math.round(params.durationMs));
  }
  if (params.localId) props.localId = params.localId.slice(0, 100);
  if (params.contentHash) props.contentHash = params.contentHash.slice(0, 100);
  return props;
}

export function buildBackupAppProperties(params: {
  backupType: 'manual' | 'automatic';
  label?: string;
  trackCount: number;
  audioCount: number;
  includesMacros?: boolean;
  includesTracks: boolean;
  includesAudio: boolean;
  includesPrefs?: boolean;
  contentHash?: string;
}): Record<string, string> {
  const props: Record<string, string> = {
    folderKey: params.backupType === 'automatic' ? 'backups_auto' : 'backups_manual',
    kind: params.backupType,
    backupType: params.backupType,
    trackCount: String(Math.max(0, Math.round(params.trackCount))),
    audioCount: String(Math.max(0, Math.round(params.audioCount))),
    includesMacros: params.includesMacros ? '1' : '0',
    includesTracks: params.includesTracks ? '1' : '0',
    includesAudio: params.includesAudio ? '1' : '0',
    includesPrefs: params.includesPrefs ? '1' : '0',
  };
  if (params.label?.trim()) {
    props.label = params.label.trim().slice(0, 100);
  }
  if (params.contentHash) {
    props.contentHash = params.contentHash.slice(0, 100);
  }
  return props;
}

export function formatDurationClock(msOrSec?: number, isSeconds = false): string {
  if (!Number.isFinite(msOrSec) || !msOrSec || msOrSec <= 0) return '--:--';
  const totalSec = Math.max(0, Math.floor(isSeconds ? msOrSec : msOrSec / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

// =========================================================================
// UID-scoped metadata cache (NEVER stores OAuth tokens or secrets!)
// =========================================================================

const FORBIDDEN_TOKEN_KEYS = /(token|secret|password|credential|authorization)/i;

function sanitizeCacheKeySegment(raw: string): string {
  return (raw || 'guest').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80) || 'guest';
}

export function buildUidCacheStorageKey(uid: string | null | undefined, namespace: string): string {
  return `drck_drive_meta_v1:${sanitizeCacheKeySegment(uid || 'guest')}:${sanitizeCacheKeySegment(namespace)}`;
}

function hasForbiddenTokenField(value: unknown, depth = 0): boolean {
  if (depth > 4 || !value || typeof value !== 'object') return false;
  if (Array.isArray(value)) return value.some((item) => hasForbiddenTokenField(item, depth + 1));
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_TOKEN_KEYS.test(k)) return true;
    if (hasForbiddenTokenField(v, depth + 1)) return true;
  }
  return false;
}

export interface StorageLike {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

function getDefaultStorage(): StorageLike | null {
  try {
    return typeof window !== 'undefined' && window.localStorage ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function writeUidScopedCache<T>(
  uid: string | null | undefined,
  namespace: string,
  data: T,
  storage: StorageLike | null = getDefaultStorage()
): boolean {
  if (!storage || !uid) return false;
  if (hasForbiddenTokenField(data)) return false;
  try {
    const payload = { savedAt: new Date().toISOString(), data };
    storage.setItem(buildUidCacheStorageKey(uid, namespace), JSON.stringify(payload));
    return true;
  } catch {
    return false;
  }
}

export function readUidScopedCache<T>(
  uid: string | null | undefined,
  namespace: string,
  storage: StorageLike | null = getDefaultStorage()
): { savedAt: string; data: T } | null {
  if (!storage || !uid) return null;
  try {
    const raw = storage.getItem(buildUidCacheStorageKey(uid, namespace));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: string; data?: T };
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed)) return null;
    return {
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : '',
      data: parsed.data as T,
    };
  } catch {
    return null;
  }
}

export function clearUidScopedCache(
  uid: string | null | undefined,
  namespace: string,
  storage: StorageLike | null = getDefaultStorage()
): void {
  if (!storage || !uid) return;
  try {
    storage.removeItem(buildUidCacheStorageKey(uid, namespace));
  } catch {
    // ignore
  }
}

// =========================================================================
// UID-scoped Cloud Playlist Queue Manager
// =========================================================================

export interface CloudQueuePlaylist {
  id: string;
  name: string;
  protected?: boolean;
  tracks: DriveQueueTrackRef[];
  updatedAt: string;
}

export function createDefaultCloudPlaylists(): CloudQueuePlaylist[] {
  return [
    {
      id: DEFAULT_UP_NEXT_PLAYLIST_ID,
      name: DEFAULT_UP_NEXT_PLAYLIST_NAME,
      protected: true,
      tracks: [],
      updatedAt: new Date().toISOString(),
    },
  ];
}

function ensureUpNextProtected(list: CloudQueuePlaylist[]): CloudQueuePlaylist[] {
  const existing = list.find((p) => p.id === DEFAULT_UP_NEXT_PLAYLIST_ID);
  if (existing) {
    return [
      { ...existing, name: DEFAULT_UP_NEXT_PLAYLIST_NAME, protected: true },
      ...list.filter((p) => p.id !== DEFAULT_UP_NEXT_PLAYLIST_ID),
    ];
  }
  return [...createDefaultCloudPlaylists(), ...list];
}

export function loadCloudPlaylists(
  uid: string | null | undefined,
  storage: StorageLike | null = getDefaultStorage()
): CloudQueuePlaylist[] {
  const key = uid || 'local';
  const cached = readUidScopedCache<CloudQueuePlaylist[]>(key, 'cloud_playlists', storage);
  if (!cached || !Array.isArray(cached.data)) return createDefaultCloudPlaylists();
  const valid = cached.data.filter(
    (p): p is CloudQueuePlaylist =>
      Boolean(p) && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.tracks)
  );
  return ensureUpNextProtected(valid);
}

export function saveCloudPlaylists(
  uid: string | null | undefined,
  playlists: CloudQueuePlaylist[],
  storage: StorageLike | null = getDefaultStorage()
): void {
  const key = uid || 'local';
  writeUidScopedCache(key, 'cloud_playlists', ensureUpNextProtected(playlists), storage);
}

export function addTrackToPlaylistList(
  playlists: CloudQueuePlaylist[],
  playlistId: string,
  track: DriveQueueTrackRef
): { playlists: CloudQueuePlaylist[]; added: boolean } {
  let added = false;
  const next = playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    if (pl.tracks.some((t) => t.driveFileId === track.driveFileId)) {
      return pl;
    }
    added = true;
    return {
      ...pl,
      tracks: [...pl.tracks, track],
      updatedAt: new Date().toISOString(),
    };
  });
  return { playlists: next, added };
}

export function removeTrackFromPlaylistList(
  playlists: CloudQueuePlaylist[],
  playlistId: string,
  driveFileId: string
): CloudQueuePlaylist[] {
  return playlists.map((pl) => {
    if (pl.id !== playlistId) return pl;
    return {
      ...pl,
      tracks: pl.tracks.filter((t) => t.driveFileId !== driveFileId),
      updatedAt: new Date().toISOString(),
    };
  });
}

export function reorderPlaylistTracks(
  tracks: DriveQueueTrackRef[],
  fromIndex: number,
  toIndex: number
): DriveQueueTrackRef[] {
  if (
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= tracks.length ||
    toIndex >= tracks.length ||
    fromIndex === toIndex
  ) {
    return tracks;
  }
  const copy = [...tracks];
  const [item] = copy.splice(fromIndex, 1);
  copy.splice(toIndex, 0, item);
  return copy;
}

export function shufflePlaylistTracks(
  tracks: DriveQueueTrackRef[],
  rng: () => number = Math.random
): DriveQueueTrackRef[] {
  const copy = [...tracks];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export function deleteCloudPlaylistById(
  playlists: CloudQueuePlaylist[],
  playlistId: string
): CloudQueuePlaylist[] {
  if (playlistId === DEFAULT_UP_NEXT_PLAYLIST_ID) return ensureUpNextProtected(playlists);
  return ensureUpNextProtected(playlists.filter((p) => p.id !== playlistId));
}

export interface ExportedCloudPlaylistPayload {
  schemaVersion: 1;
  app: 'DRCK EVENTO';
  name: string;
  exportedAt: string;
  tracks: DriveQueueTrackRef[];
}

export function exportCloudPlaylistJson(playlist: CloudQueuePlaylist): string {
  const payload: ExportedCloudPlaylistPayload = {
    schemaVersion: 1,
    app: 'DRCK EVENTO',
    name: playlist.name,
    exportedAt: new Date().toISOString(),
    tracks: playlist.tracks,
  };
  return JSON.stringify(payload, null, 2);
}

export function parseAndValidatePlaylistImport(
  jsonText: string,
  validDriveIds: Set<string>
): {
  name: string;
  accepted: DriveQueueTrackRef[];
  skippedIds: string[];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return { name: '', accepted: [], skippedIds: [], error: 'El archivo JSON no es válido.' };
  }
  if (!parsed || typeof parsed !== 'object' || !Array.isArray((parsed as { tracks?: unknown }).tracks)) {
    return { name: '', accepted: [], skippedIds: [], error: 'El archivo no contiene una lista de pistas válida.' };
  }
  const obj = parsed as { name?: unknown; tracks: unknown[] };
  const name =
    typeof obj.name === 'string' && obj.name.trim()
      ? obj.name.trim().slice(0, 80)
      : `Playlist importada ${new Date().toLocaleDateString('es-ES')}`;
  const accepted: DriveQueueTrackRef[] = [];
  const skippedIds: string[] = [];
  const seen = new Set<string>();

  for (const raw of obj.tracks) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.driveFileId === 'string' ? item.driveFileId.trim() : '';
    const trackName = typeof item.name === 'string' ? item.name.trim() : '';
    if (!id || !trackName || seen.has(id)) continue;
    seen.add(id);

    if (validDriveIds.size > 0 && !validDriveIds.has(id)) {
      skippedIds.push(id);
      continue;
    }

    accepted.push({
      driveFileId: id,
      name: trackName,
      artist: typeof item.artist === 'string' ? item.artist : undefined,
      mimeType: typeof item.mimeType === 'string' ? item.mimeType : inferAudioMimeType(trackName),
      sizeBytes: typeof item.sizeBytes === 'number' && Number.isFinite(item.sizeBytes) ? item.sizeBytes : 0,
      durationMs: typeof item.durationMs === 'number' && Number.isFinite(item.durationMs) ? item.durationMs : undefined,
      bpm: typeof item.bpm === 'number' && Number.isFinite(item.bpm) ? item.bpm : undefined,
    });
  }

  return { name, accepted, skippedIds };
}

export function serializeDriveDragPayload(track: DriveQueueTrackRef): string {
  return JSON.stringify(track);
}

export function parseDriveDragPayload(raw: string): DriveQueueTrackRef | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DriveQueueTrackRef>;
    if (
      !parsed ||
      typeof parsed.driveFileId !== 'string' ||
      !parsed.driveFileId.trim() ||
      typeof parsed.name !== 'string' ||
      !parsed.name.trim()
    ) {
      return null;
    }
    const out: DriveQueueTrackRef = {
      driveFileId: parsed.driveFileId,
      name: parsed.name,
      mimeType: typeof parsed.mimeType === 'string' ? parsed.mimeType : inferAudioMimeType(parsed.name),
      sizeBytes: typeof parsed.sizeBytes === 'number' ? parsed.sizeBytes : 0,
    };
    if (typeof parsed.artist === 'string') out.artist = parsed.artist;
    if (typeof parsed.durationMs === 'number') out.durationMs = parsed.durationMs;
    if (typeof parsed.bpm === 'number') out.bpm = parsed.bpm;
    return out;
  } catch {
    return null;
  }
}

// =========================================================================
// Object URL Cache Manager (safe revoke on delete / logout)
// =========================================================================

export class ObjectUrlCache {
  private map = new Map<string, string>();
  private revokeFn: (url: string) => void;

  constructor(revokeFn: (url: string) => void = (url) => URL.revokeObjectURL(url)) {
    this.revokeFn = revokeFn;
  }

  get(key: string): string | undefined {
    return this.map.get(key);
  }

  set(key: string, url: string): string {
    const prev = this.map.get(key);
    if (prev && prev !== url) {
      this.revokeFn(prev);
    }
    this.map.set(key, url);
    return url;
  }

  revoke(key: string): void {
    const prev = this.map.get(key);
    if (prev) {
      this.revokeFn(prev);
      this.map.delete(key);
    }
  }

  clear(): void {
    for (const url of this.map.values()) {
      this.revokeFn(url);
    }
    this.map.clear();
  }

  get size(): number {
    return this.map.size;
  }
}
