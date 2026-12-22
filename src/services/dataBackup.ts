import type { LocalAudioTrack, LocalPlayHistoryEntry, LocalPlaylist } from '../types/spotify';
import type { CustomArtistProfile } from './artistProfilesStore';
import {
  hasCloudSyncableTrackEdit,
  normalizeTrackEditForCloud,
  clampCloudCrossfade,
  clampCloudStr,
  safeCloudHttpsUrl,
} from './cloudSyncDiff';
import type { TrackEdit } from './automixEditState';

export interface PortableTrackMetaEntry {
  id: string;
  name: string;
  artist: string;
  album?: string;
  genre?: string;
  fileName: string;
  sizeBytes: number;
  durationMs: number;
  liked: boolean;
  tags?: string[];
  artistImageUrl?: string;
  addedAt: string;
}

export interface PortableDataBackup {
  schemaVersion: 1;
  app: 'DRCK EVENTO';
  exportedAt: string;
  prefs: {
    language: 'es' | 'en';
    compactRows: boolean;
    crossfadeSeconds: number;
  };
  localPlaylists: LocalPlaylist[];
  localTracksMeta: PortableTrackMetaEntry[];
  localHistory: LocalPlayHistoryEntry[];
  automixEdits: Record<string, TrackEdit>;
  artistProfiles: CustomArtistProfile[];
  artistPhotoMap: Record<string, string>;
}

export interface PortableBackupStats {
  playlists: number;
  tracksMeta: number;
  history: number;
  automixEdits: number;
  artistProfiles: number;
  artistPhotos: number;
}

export interface CloudSaveResult {
  ok: boolean;
  savedTracks: number;
  savedPlaylists: number;
  savedEdits: number;
  savedProfile: boolean;
  savedPlayback: boolean;
  alreadySynced: boolean;
  error?: string;
  isQuotaError?: boolean;
}

const MAX_PLAYLISTS = 200;
const MAX_PLAYLIST_TRACKS = 200;
const MAX_TRACKS = 500;
const MAX_HISTORY = 50;
const MAX_ARTIST_PROFILES = 300;
const MAX_PHOTO_MAP_ENTRIES = 300;
const MAX_BACKUP_BYTES = 2 * 1024 * 1024; // 2 MB strict safety cap

/** Keep only safe HTTPS or reasonable non-huge string URLs; reject huge base64 blobs. */
function sanitizePortablePhotoUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (trimmed.startsWith('https://')) return trimmed.slice(0, 512);
  // Allow only compact local image paths, never multi-hundred-KB data URIs in portable JSON
  if (trimmed.startsWith('/') && trimmed.length <= 512) return trimmed;
  return undefined;
}

function clampNonNegativeNumber(val: unknown, max = 86_400_000_000): number {
  if (typeof val !== 'number' || !Number.isFinite(val) || val < 0) return 0;
  return Math.min(max, Math.round(val));
}

function sanitizePlaylist(raw: unknown): LocalPlaylist | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<LocalPlaylist>;
  const id = clampCloudStr(typeof obj.id === 'string' ? obj.id : '', 128);
  const name = clampCloudStr(typeof obj.name === 'string' ? obj.name : '', 120);
  if (!id || !name) return null;
  const now = new Date().toISOString();
  const trackIds = Array.isArray(obj.trackIds)
    ? obj.trackIds
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 128))
        .slice(0, MAX_PLAYLIST_TRACKS)
    : [];
  const description =
    typeof obj.description === 'string' ? clampCloudStr(obj.description, 300) : '';
  return {
    id,
    name,
    ...(description ? { description } : {}),
    trackIds,
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.length <= 64 && obj.createdAt
        ? obj.createdAt
        : now,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.length <= 64 && obj.updatedAt
        ? obj.updatedAt
        : now,
  };
}

function sanitizeTrackMeta(raw: unknown): PortableTrackMetaEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<PortableTrackMetaEntry>;
  const id = clampCloudStr(typeof obj.id === 'string' ? obj.id : '', 128);
  if (!id) return null;
  const name = clampCloudStr(typeof obj.name === 'string' ? obj.name : '', 200) || 'Sin título';
  const artist = clampCloudStr(typeof obj.artist === 'string' ? obj.artist : '', 200) || 'Archivo local';
  const album = typeof obj.album === 'string' ? clampCloudStr(obj.album, 200) : '';
  const genre = typeof obj.genre === 'string' ? clampCloudStr(obj.genre, 80) : '';
  const fileName = clampCloudStr(typeof obj.fileName === 'string' ? obj.fileName : '', 240) || 'audio';
  const tags = Array.isArray(obj.tags)
    ? obj.tags
        .filter((t): t is string => typeof t === 'string')
        .map((t) => clampCloudStr(t, 40))
        .filter(Boolean)
        .slice(0, 12)
    : [];
  const artistImageUrl = safeCloudHttpsUrl(
    typeof obj.artistImageUrl === 'string' ? obj.artistImageUrl : undefined
  );
  const addedAt =
    typeof obj.addedAt === 'string' && obj.addedAt.length <= 64 && obj.addedAt
      ? obj.addedAt
      : new Date().toISOString();

  return {
    id,
    name,
    artist,
    ...(album ? { album } : {}),
    ...(genre ? { genre } : {}),
    fileName,
    sizeBytes: clampNonNegativeNumber(obj.sizeBytes),
    durationMs: clampNonNegativeNumber(obj.durationMs, 86_400_000),
    liked: Boolean(obj.liked),
    ...(tags.length > 0 ? { tags } : {}),
    ...(artistImageUrl ? { artistImageUrl } : {}),
    addedAt,
  };
}

function sanitizeHistoryEntry(raw: unknown): LocalPlayHistoryEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<LocalPlayHistoryEntry>;
  const id = clampCloudStr(typeof obj.id === 'string' ? obj.id : '', 128);
  const trackId = clampCloudStr(typeof obj.trackId === 'string' ? obj.trackId : '', 128);
  if (!id || !trackId) return null;
  const coverUrl = safeCloudHttpsUrl(typeof obj.coverUrl === 'string' ? obj.coverUrl : undefined);
  return {
    id,
    trackId,
    name: clampCloudStr(typeof obj.name === 'string' ? obj.name : '', 200) || 'Sin título',
    artist: clampCloudStr(typeof obj.artist === 'string' ? obj.artist : '', 200) || 'Archivo local',
    source: obj.source === 'drive' ? 'drive' : 'local',
    ...(coverUrl ? { coverUrl } : {}),
    durationMs: clampNonNegativeNumber(obj.durationMs, 86_400_000),
    playedAt:
      typeof obj.playedAt === 'string' && obj.playedAt.length <= 64 && obj.playedAt
        ? obj.playedAt
        : new Date().toISOString(),
  };
}

function sanitizeArtistProfile(raw: unknown): CustomArtistProfile | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Partial<CustomArtistProfile>;
  const name = clampCloudStr(typeof obj.name === 'string' ? obj.name : '', 120);
  if (!name) return null;
  const key = name.toLowerCase();
  const photoUrl = sanitizePortablePhotoUrl(obj.photoUrl);
  const genre = typeof obj.genre === 'string' ? clampCloudStr(obj.genre, 80) : '';
  const bio = typeof obj.bio === 'string' ? clampCloudStr(obj.bio, 500) : '';
  const now = new Date().toISOString();
  return {
    key,
    name,
    ...(photoUrl ? { photoUrl } : {}),
    ...(genre ? { genre } : {}),
    ...(bio ? { bio } : {}),
    createdAt:
      typeof obj.createdAt === 'string' && obj.createdAt.length <= 64 && obj.createdAt
        ? obj.createdAt
        : now,
    updatedAt:
      typeof obj.updatedAt === 'string' && obj.updatedAt.length <= 64 && obj.updatedAt
        ? obj.updatedAt
        : now,
  };
}

function sanitizeAutomixEditsMap(raw: unknown): Record<string, TrackEdit> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, TrackEdit> = {};
  const entries = Object.entries(raw as Record<string, unknown>).slice(0, MAX_TRACKS);
  for (const [trackIdRaw, editVal] of entries) {
    const trackId = clampCloudStr(trackIdRaw, 128);
    if (!trackId || !editVal || typeof editVal !== 'object' || Array.isArray(editVal)) continue;
    const normalized = normalizeTrackEditForCloud(editVal as Partial<TrackEdit>);
    const edit: TrackEdit = {
      trimStartSec: normalized.trimStartSec,
      trimEndSec: normalized.trimEndSec ?? null,
      ...(normalized.mixOffsetSec !== undefined ? { mixOffsetSec: normalized.mixOffsetSec } : {}),
      ...(normalized.fadeInSec !== undefined ? { fadeInSec: normalized.fadeInSec } : {}),
      ...(normalized.fadeOutSec !== undefined ? { fadeOutSec: normalized.fadeOutSec } : {}),
      cues: normalized.cues,
      splits: normalized.splits,
      mutedRegions: normalized.mutedRegions,
      loopStartSec: normalized.loopStartSec ?? null,
      loopEndSec: normalized.loopEndSec ?? null,
      loopEnabled: normalized.loopEnabled,
    };
    if (hasCloudSyncableTrackEdit(edit)) {
      out[trackId] = edit;
    }
  }
  return out;
}

export function buildPortableBackup(input: {
  language: 'es' | 'en';
  compactRows: boolean;
  crossfadeSeconds: number;
  localPlaylists: LocalPlaylist[];
  localTracks: LocalAudioTrack[];
  localHistory: LocalPlayHistoryEntry[];
  automixEdits: Record<string, TrackEdit>;
  artistProfiles: CustomArtistProfile[];
  artistPhotoMap: Record<string, string>;
}): PortableDataBackup {
  const localPlaylists = input.localPlaylists
    .map((p) => sanitizePlaylist(p))
    .filter((p): p is LocalPlaylist => Boolean(p))
    .slice(0, MAX_PLAYLISTS);

  const localTracksMeta = input.localTracks
    .map((t) => sanitizeTrackMeta(t))
    .filter((t): t is PortableTrackMetaEntry => Boolean(t))
    .slice(0, MAX_TRACKS);

  const localHistory = input.localHistory
    .map((h) => sanitizeHistoryEntry(h))
    .filter((h): h is LocalPlayHistoryEntry => Boolean(h))
    .slice(0, MAX_HISTORY);

  const automixEdits = sanitizeAutomixEditsMap(input.automixEdits);

  const artistProfiles = input.artistProfiles
    .map((p) => sanitizeArtistProfile(p))
    .filter((p): p is CustomArtistProfile => Boolean(p))
    .slice(0, MAX_ARTIST_PROFILES);

  const artistPhotoMap: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.artistPhotoMap || {}).slice(0, MAX_PHOTO_MAP_ENTRIES)) {
    const cleanKey = clampCloudStr(k, 120).toLowerCase();
    const cleanUrl = sanitizePortablePhotoUrl(v);
    if (cleanKey && cleanUrl) {
      artistPhotoMap[cleanKey] = cleanUrl;
    }
  }

  return {
    schemaVersion: 1,
    app: 'DRCK EVENTO',
    exportedAt: new Date().toISOString(),
    prefs: {
      language: input.language === 'en' ? 'en' : 'es',
      compactRows: Boolean(input.compactRows),
      crossfadeSeconds: clampCloudCrossfade(input.crossfadeSeconds),
    },
    localPlaylists,
    localTracksMeta,
    localHistory,
    automixEdits,
    artistProfiles,
    artistPhotoMap,
  };
}

export function getPortableBackupStats(backup: PortableDataBackup): PortableBackupStats {
  return {
    playlists: backup.localPlaylists.length,
    tracksMeta: backup.localTracksMeta.length,
    history: backup.localHistory.length,
    automixEdits: Object.keys(backup.automixEdits).length,
    artistProfiles: backup.artistProfiles.length,
    artistPhotos: Object.keys(backup.artistPhotoMap).length,
  };
}

export type ParsePortableBackupResult =
  | { ok: true; backup: PortableDataBackup; stats: PortableBackupStats }
  | { ok: false; error: string };

export function parsePortableBackup(
  rawText: string,
  language: 'es' | 'en' = 'es'
): ParsePortableBackupResult {
  const isEs = language === 'es';
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return {
      ok: false,
      error: isEs ? 'El archivo está vacío.' : 'The backup file is empty.',
    };
  }
  if (rawText.length > MAX_BACKUP_BYTES) {
    return {
      ok: false,
      error: isEs
        ? 'El archivo supera el tamaño máximo permitido (2 MB).'
        : 'Backup file exceeds the 2 MB limit.',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return {
      ok: false,
      error: isEs
        ? 'El archivo no tiene un formato JSON válido.'
        : 'The selected file is not valid JSON.',
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      ok: false,
      error: isEs
        ? 'Estructura de respaldo no válida.'
        : 'Invalid backup structure.',
    };
  }

  const obj = parsed as Record<string, unknown>;
  if (obj.app !== 'DRCK EVENTO') {
    return {
      ok: false,
      error: isEs
        ? 'Este archivo no pertenece a DRCK EVENTO.'
        : 'This backup file does not belong to DRCK EVENTO.',
    };
  }

  const schemaVersion = Number(obj.schemaVersion);
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    return {
      ok: false,
      error: isEs
        ? 'Versión de respaldo no compatible.'
        : 'Unsupported backup schema version.',
    };
  }

  // Support both our v1 PortableDataBackup and DriveCloudSyncPanel v2 snapshots cleanly
  const prefsObj = (obj.prefs && typeof obj.prefs === 'object' ? obj.prefs : {}) as Record<
    string,
    unknown
  >;

  const rawPlaylists = Array.isArray(obj.localPlaylists)
    ? obj.localPlaylists
    : Array.isArray(obj.playlists)
    ? obj.playlists.map((pl, idx) => {
        if (!pl || typeof pl !== 'object') return null;
        const p = pl as Record<string, unknown>;
        return {
          ...p,
          id: typeof p.id === 'string' && p.id ? p.id : `pl_imp_${idx + 1}`,
        };
      })
    : [];

  const rawTracksMeta = Array.isArray(obj.localTracksMeta)
    ? obj.localTracksMeta
    : Array.isArray(obj.tracksMeta)
    ? obj.tracksMeta
    : [];

  const rawHistory = Array.isArray(obj.localHistory) ? obj.localHistory : [];
  const rawProfiles = Array.isArray(obj.artistProfiles) ? obj.artistProfiles : [];
  const rawPhotoMap =
    obj.artistPhotoMap && typeof obj.artistPhotoMap === 'object' && !Array.isArray(obj.artistPhotoMap)
      ? (obj.artistPhotoMap as Record<string, string>)
      : {};

  const backup: PortableDataBackup = {
    schemaVersion: 1,
    app: 'DRCK EVENTO',
    exportedAt:
      typeof obj.exportedAt === 'string' && obj.exportedAt
        ? obj.exportedAt
        : typeof obj.createdAt === 'string' && obj.createdAt
        ? obj.createdAt
        : new Date().toISOString(),
    prefs: {
      language: prefsObj.language === 'en' ? 'en' : 'es',
      compactRows: Boolean(prefsObj.compactRows),
      crossfadeSeconds: clampCloudCrossfade(
        typeof prefsObj.crossfadeSeconds === 'number' ? prefsObj.crossfadeSeconds : undefined
      ),
    },
    localPlaylists: rawPlaylists
      .map((p) => sanitizePlaylist(p))
      .filter((p): p is LocalPlaylist => Boolean(p))
      .slice(0, MAX_PLAYLISTS),
    localTracksMeta: rawTracksMeta
      .map((t) => sanitizeTrackMeta(t))
      .filter((t): t is PortableTrackMetaEntry => Boolean(t))
      .slice(0, MAX_TRACKS),
    localHistory: rawHistory
      .map((h) => sanitizeHistoryEntry(h))
      .filter((h): h is LocalPlayHistoryEntry => Boolean(h))
      .slice(0, MAX_HISTORY),
    automixEdits: sanitizeAutomixEditsMap(obj.automixEdits),
    artistProfiles: rawProfiles
      .map((p) => sanitizeArtistProfile(p))
      .filter((p): p is CustomArtistProfile => Boolean(p))
      .slice(0, MAX_ARTIST_PROFILES),
    artistPhotoMap: Object.entries(rawPhotoMap)
      .slice(0, MAX_PHOTO_MAP_ENTRIES)
      .reduce<Record<string, string>>((acc, [k, v]) => {
        const cleanKey = clampCloudStr(k, 120).toLowerCase();
        const cleanUrl = sanitizePortablePhotoUrl(v);
        if (cleanKey && cleanUrl) acc[cleanKey] = cleanUrl;
        return acc;
      }, {}),
  };

  return {
    ok: true,
    backup,
    stats: getPortableBackupStats(backup),
  };
}

/** Merge playlists by id (idempotent: newer updatedAt wins, never duplicates existing ids). */
export function mergeLocalPlaylistsForRestore(
  current: LocalPlaylist[],
  incoming: LocalPlaylist[]
): { playlists: LocalPlaylist[]; added: number; updated: number } {
  const byId = new Map<string, LocalPlaylist>(current.map((p) => [p.id, p]));
  let added = 0;
  let updated = 0;

  for (const pl of incoming) {
    const existing = byId.get(pl.id);
    if (!existing) {
      byId.set(pl.id, pl);
      added += 1;
    } else if (pl.updatedAt > existing.updatedAt) {
      byId.set(pl.id, pl);
      updated += 1;
    }
  }

  return {
    playlists: Array.from(byId.values()).slice(0, MAX_PLAYLISTS),
    added,
    updated,
  };
}

/** Merge play history entries by id, sorted newest-first and capped cleanly. */
export function mergeLocalHistoryEntries(
  current: LocalPlayHistoryEntry[],
  incoming: LocalPlayHistoryEntry[],
  maxItems = MAX_HISTORY
): { history: LocalPlayHistoryEntry[]; added: number } {
  const byId = new Map<string, LocalPlayHistoryEntry>(current.map((h) => [h.id, h]));
  let added = 0;
  for (const item of incoming) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
      added += 1;
    }
  }
  const history = Array.from(byId.values())
    .sort((a, b) => (b.playedAt > a.playedAt ? 1 : -1))
    .slice(0, maxItems);
  return { history, added };
}

export function isFirestoreQuotaError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return /quota exceeded|free daily .* free tier/i.test(msg);
}

export function formatCloudSaveSummary(result: CloudSaveResult, language: 'es' | 'en'): string {
  const isEs = language === 'es';
  if (!result.ok) {
    if (result.isQuotaError) {
      return isEs
        ? 'Se alcanzó el límite diario gratuito de Firestore. Se reinicia a medianoche (hora del Pacífico).'
        : 'Firestore free-tier daily quota exceeded. It resets at midnight Pacific time.';
    }
    return (
      result.error ||
      (isEs ? 'No se pudieron guardar los datos en la nube.' : 'Could not save data to the cloud.')
    );
  }

  if (result.alreadySynced) {
    return isEs
      ? 'Todos tus datos ya están guardados y sincronizados.'
      : 'All your data is already saved and up to date.';
  }

  const parts: string[] = [];
  if (result.savedTracks > 0) {
    parts.push(
      isEs
        ? `${result.savedTracks} ${result.savedTracks === 1 ? 'canción' : 'canciones'}`
        : `${result.savedTracks} ${result.savedTracks === 1 ? 'track' : 'tracks'}`
    );
  }
  if (result.savedPlaylists > 0) {
    parts.push(
      isEs
        ? `${result.savedPlaylists} ${result.savedPlaylists === 1 ? 'playlist' : 'playlists'}`
        : `${result.savedPlaylists} ${result.savedPlaylists === 1 ? 'playlist' : 'playlists'}`
    );
  }
  if (result.savedEdits > 0) {
    parts.push(
      isEs
        ? `${result.savedEdits} ${result.savedEdits === 1 ? 'edición AutoMix' : 'ediciones AutoMix'}`
        : `${result.savedEdits} ${result.savedEdits === 1 ? 'AutoMix edit' : 'AutoMix edits'}`
    );
  }
  if (result.savedProfile) {
    parts.push(isEs ? 'preferencias' : 'preferences');
  }
  if (result.savedPlayback) {
    parts.push(isEs ? 'cola y estado' : 'queue & playback');
  }

  return isEs
    ? `Datos guardados en la nube: ${parts.join(', ')}.`
    : `Saved to cloud: ${parts.join(', ')}.`;
}
