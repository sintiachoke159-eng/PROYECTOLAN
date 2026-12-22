import type { LocalAudioTrack, LocalPlaylist } from '../types/spotify';
import type { CueLabel, CuePoint, MutedRegion, TrackEdit } from './automixEditState';

export interface RemoteTrackMetaRecord {
  trackId: string;
  name: string;
  artist: string;
  album?: string;
  tags?: string[];
  artistImageUrl?: string;
  liked: boolean;
}

export interface ProfileSyncInput {
  language: 'es' | 'en';
  compactRows: boolean;
  crossfadeSeconds: number;
}

export interface SyncManifest {
  profileSig?: string;
  tracks: Record<string, string>;
  playlists: Record<string, string>;
  updatedAt: string;
}

const MAX_CLOUD_TAGS = 12;
const MAX_CLOUD_PLAYLIST_TRACKS = 100;

export function clampCloudStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

export function safeCloudDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_:-]/g, '_').slice(0, 128);
}

export function safeCloudPlaylistId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
}

export function safeCloudHttpsUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  const trimmed = url.trim();
  if (!trimmed.startsWith('https://')) return undefined;
  return trimmed.slice(0, 512);
}

export function clampCloudCrossfade(seconds: number | undefined): number {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return 4;
  return Math.max(0, Math.min(32, Math.round(seconds)));
}

function normalizeTags(tags: string[] | undefined): string[] {
  if (!Array.isArray(tags) || tags.length === 0) return [];
  return tags
    .map((t) => clampCloudStr(t, 40))
    .filter(Boolean)
    .slice(0, MAX_CLOUD_TAGS);
}

/** Deterministic canonical signature for cloud-synced profile preferences. */
export function buildProfileSignature(input: ProfileSyncInput): string {
  return JSON.stringify({
    language: input.language === 'en' ? 'en' : 'es',
    compactRows: Boolean(input.compactRows),
    crossfadeSeconds: clampCloudCrossfade(input.crossfadeSeconds),
  });
}

/** Deterministic canonical signature for the subset of LocalAudioTrack metadata stored in Firestore. */
export function buildTrackMetaSignature(track: {
  name?: string;
  artist?: string;
  album?: string;
  tags?: string[];
  artistImageUrl?: string;
  liked?: boolean;
}): string {
  const tags = normalizeTags(track.tags);
  const album = clampCloudStr(track.album, 200);
  const artistImageUrl = safeCloudHttpsUrl(track.artistImageUrl) || '';
  return JSON.stringify({
    name: clampCloudStr(track.name, 200) || 'Sin título',
    artist: clampCloudStr(track.artist, 200) || 'Archivo local',
    album,
    tags,
    artistImageUrl,
    liked: Boolean(track.liked),
  });
}

/** Deterministic canonical signature for a LocalPlaylist stored in Firestore. */
export function buildPlaylistSignature(playlist: {
  name?: string;
  description?: string;
  trackIds?: string[];
}): string {
  return JSON.stringify({
    name: clampCloudStr(playlist.name, 120) || 'Playlist local',
    description: clampCloudStr(playlist.description, 300),
    trackIds: (playlist.trackIds || []).slice(0, MAX_CLOUD_PLAYLIST_TRACKS),
  });
}

export interface TrackSyncPlan {
  toCreate: LocalAudioTrack[];
  toUpdate: LocalAudioTrack[];
  unchangedCount: number;
}

/**
 * Compute minimal track uploads required by comparing local tracks against
 * the freshly fetched remote `localMeta` snapshot.
 * Never schedules a write for tracks whose synced fields match Firestore.
 */
export function computeTrackSyncPlan(
  localTracks: LocalAudioTrack[],
  remoteMeta: RemoteTrackMetaRecord[]
): TrackSyncPlan {
  const remoteMap = new Map<string, RemoteTrackMetaRecord>();
  for (const r of remoteMeta) {
    remoteMap.set(r.trackId, r);
  }

  const toCreate: LocalAudioTrack[] = [];
  const toUpdate: LocalAudioTrack[] = [];
  let unchangedCount = 0;

  for (const track of localTracks) {
    const docId = safeCloudDocId(track.id);
    const remote = remoteMap.get(docId);
    if (!remote) {
      toCreate.push(track);
      continue;
    }
    const localSig = buildTrackMetaSignature(track);
    const remoteSig = buildTrackMetaSignature(remote);
    if (localSig === remoteSig) {
      unchangedCount += 1;
    } else {
      toUpdate.push(track);
    }
  }

  return { toCreate, toUpdate, unchangedCount };
}

export interface PlaylistSyncPlan {
  toCreate: LocalPlaylist[];
  toUpdate: LocalPlaylist[];
  unchangedCount: number;
}

/**
 * Compute minimal playlist uploads required by comparing local playlists against
 * the freshly fetched remote `localPlaylists` snapshot.
 */
export function computePlaylistSyncPlan(
  localPlaylists: LocalPlaylist[],
  remotePlaylists: LocalPlaylist[]
): PlaylistSyncPlan {
  const remoteMap = new Map<string, LocalPlaylist>();
  for (const r of remotePlaylists) {
    remoteMap.set(safeCloudPlaylistId(r.id), r);
  }

  const toCreate: LocalPlaylist[] = [];
  const toUpdate: LocalPlaylist[] = [];
  let unchangedCount = 0;

  for (const pl of localPlaylists) {
    const docId = safeCloudPlaylistId(pl.id);
    const remote = remoteMap.get(docId);
    if (!remote) {
      toCreate.push(pl);
      continue;
    }
    if (buildPlaylistSignature(pl) === buildPlaylistSignature(remote)) {
      unchangedCount += 1;
    } else {
      toUpdate.push(pl);
    }
  }

  return { toCreate, toUpdate, unchangedCount };
}

/**
 * Compute non-destructive remote-to-local patch for a single track.
 * Returns `null` when nothing needs to be updated locally (avoiding IDB writes and re-renders).
 */
export function computeRemoteTrackMergePatch(
  local: LocalAudioTrack,
  remote: RemoteTrackMetaRecord
): Partial<LocalAudioTrack> | null {
  const patch: Partial<LocalAudioTrack> = {};
  if (remote.name && remote.name !== local.name) patch.name = remote.name;
  if (remote.artist && remote.artist !== local.artist) patch.artist = remote.artist;
  if (remote.album && !local.album) patch.album = remote.album;
  if (remote.tags && remote.tags.length > 0 && (!local.tags || local.tags.length === 0)) {
    patch.tags = remote.tags;
  }
  if (remote.artistImageUrl && !local.artistImageUrl) {
    patch.artistImageUrl = remote.artistImageUrl;
  }
  if (remote.liked && !local.liked) patch.liked = true;
  return Object.keys(patch).length > 0 ? patch : null;
}

/**
 * Merge remote playlists into local playlists, returning the exact same array reference
 * if no playlist was added or meaningfully changed.
 */
export function mergeRemotePlaylists(
  localPlaylists: LocalPlaylist[],
  remotePlaylists: LocalPlaylist[]
): { playlists: LocalPlaylist[]; changed: boolean } {
  if (remotePlaylists.length === 0) {
    return { playlists: localPlaylists, changed: false };
  }

  const byId = new Map<string, LocalPlaylist>(localPlaylists.map((p) => [p.id, p]));
  let changed = false;

  for (const remotePl of remotePlaylists) {
    const localPl = byId.get(remotePl.id);
    if (!localPl) {
      byId.set(remotePl.id, remotePl);
      changed = true;
    } else if (
      remotePl.updatedAt &&
      localPl.updatedAt &&
      remotePl.updatedAt > localPl.updatedAt &&
      buildPlaylistSignature(remotePl) !== buildPlaylistSignature(localPl)
    ) {
      byId.set(remotePl.id, remotePl);
      changed = true;
    }
  }

  return changed
    ? { playlists: Array.from(byId.values()), changed: true }
    : { playlists: localPlaylists, changed: false };
}

/**
 * Build a compact empty-safe manifest of what is currently confirmed synced.
 */
export function buildSyncManifest(
  profile: ProfileSyncInput,
  tracks: LocalAudioTrack[],
  playlists: LocalPlaylist[]
): SyncManifest {
  const trackMap: Record<string, string> = {};
  for (const t of tracks) {
    trackMap[safeCloudDocId(t.id)] = buildTrackMetaSignature(t);
  }
  const plMap: Record<string, string> = {};
  for (const p of playlists) {
    plMap[safeCloudPlaylistId(p.id)] = buildPlaylistSignature(p);
  }
  return {
    profileSig: buildProfileSignature(profile),
    tracks: trackMap,
    playlists: plMap,
    updatedAt: new Date().toISOString(),
  };
}

// ---------- AutoMix TrackEdit sync helpers ----------

const VALID_CUE_LABELS = new Set<CueLabel>(['IN', 'DROP', 'OUT', 'C1', 'C2', 'C3', 'C4']);
const MAX_CLOUD_CUES = 32;
const MAX_CLOUD_SPLITS = 64;
const MAX_CLOUD_MUTED_REGIONS = 32;
const MAX_CLOUD_QUEUE_IDS = 200;

export interface CloudTrackEditRecord {
  trackId: string;
  trimStartSec: number;
  trimEndSec?: number;
  mixOffsetSec?: number;
  fadeInSec?: number;
  fadeOutSec?: number;
  cues: CuePoint[];
  splits: number[];
  mutedRegions: MutedRegion[];
  loopStartSec?: number;
  loopEndSec?: number;
  loopEnabled: boolean;
}

export interface PlaybackStateSnapshot {
  lastTrackId?: string;
  lastPositionMs: number;
  queueTrackIds: string[];
}

function roundSec(val: number | undefined | null, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Number(Math.max(min, Math.min(max, val)).toFixed(2));
}

export function normalizeTrackEditForCloud(edit: Partial<TrackEdit>): Omit<CloudTrackEditRecord, 'trackId'> {
  const cues: CuePoint[] = Array.isArray(edit.cues)
    ? edit.cues
        .slice(0, MAX_CLOUD_CUES)
        .filter((c) => c && typeof c.timeSec === 'number' && Number.isFinite(c.timeSec))
        .map((c, idx) => ({
          id: clampCloudStr(c.id, 64) || `cue_${idx}`,
          label: (VALID_CUE_LABELS.has(c.label) ? c.label : 'C1') as CueLabel,
          timeSec: roundSec(c.timeSec, 0, 86400) ?? 0,
          color: clampCloudStr(c.color, 24) || '#ff6b00',
        }))
    : [];

  const splits: number[] = Array.isArray(edit.splits)
    ? edit.splits
        .filter((s): s is number => typeof s === 'number' && Number.isFinite(s) && s >= 0 && s <= 86400)
        .slice(0, MAX_CLOUD_SPLITS)
        .map((s) => Number(s.toFixed(2)))
    : [];

  const mutedRegions: MutedRegion[] = Array.isArray(edit.mutedRegions)
    ? edit.mutedRegions
        .slice(0, MAX_CLOUD_MUTED_REGIONS)
        .filter(
          (r) =>
            r &&
            typeof r.startSec === 'number' &&
            Number.isFinite(r.startSec) &&
            typeof r.endSec === 'number' &&
            Number.isFinite(r.endSec) &&
            r.endSec > r.startSec
        )
        .map((r, idx) => ({
          id: clampCloudStr(r.id, 64) || `mute_${idx}`,
          startSec: roundSec(r.startSec, 0, 86400) ?? 0,
          endSec: roundSec(r.endSec, 0, 86400) ?? 0,
        }))
    : [];

  const out: Omit<CloudTrackEditRecord, 'trackId'> = {
    trimStartSec: roundSec(edit.trimStartSec, 0, 86400) ?? 0,
    cues,
    splits,
    mutedRegions,
    loopEnabled: Boolean(edit.loopEnabled),
  };

  const trimEndSec = roundSec(edit.trimEndSec, 0, 86400);
  if (trimEndSec !== undefined) out.trimEndSec = trimEndSec;
  const mixOffsetSec = roundSec(edit.mixOffsetSec, -120, 120);
  if (mixOffsetSec !== undefined && Math.abs(mixOffsetSec) >= 0.05) out.mixOffsetSec = mixOffsetSec;
  const fadeInSec = roundSec(edit.fadeInSec, 0, 60);
  if (fadeInSec !== undefined) out.fadeInSec = fadeInSec;
  const fadeOutSec = roundSec(edit.fadeOutSec, 0, 60);
  if (fadeOutSec !== undefined) out.fadeOutSec = fadeOutSec;
  const loopStartSec = roundSec(edit.loopStartSec, 0, 86400);
  if (loopStartSec !== undefined) out.loopStartSec = loopStartSec;
  const loopEndSec = roundSec(edit.loopEndSec, 0, 86400);
  if (loopEndSec !== undefined) out.loopEndSec = loopEndSec;

  return out;
}

export function cloudRecordToTrackEdit(rec: CloudTrackEditRecord): TrackEdit {
  return {
    trimStartSec: rec.trimStartSec ?? 0,
    trimEndSec: rec.trimEndSec ?? null,
    ...(rec.mixOffsetSec !== undefined ? { mixOffsetSec: rec.mixOffsetSec } : {}),
    ...(rec.fadeInSec !== undefined ? { fadeInSec: rec.fadeInSec } : {}),
    ...(rec.fadeOutSec !== undefined ? { fadeOutSec: rec.fadeOutSec } : {}),
    cues: Array.isArray(rec.cues) ? rec.cues : [],
    splits: Array.isArray(rec.splits) ? rec.splits : [],
    mutedRegions: Array.isArray(rec.mutedRegions) ? rec.mutedRegions : [],
    loopStartSec: rec.loopStartSec ?? null,
    loopEndSec: rec.loopEndSec ?? null,
    loopEnabled: Boolean(rec.loopEnabled),
  };
}

export function hasCloudSyncableTrackEdit(edit: Partial<TrackEdit>): boolean {
  const n = normalizeTrackEditForCloud(edit);
  return (
    n.trimStartSec > 0.1 ||
    n.trimEndSec !== undefined ||
    (n.mixOffsetSec !== undefined && Math.abs(n.mixOffsetSec) >= 0.15) ||
    n.fadeInSec !== undefined ||
    n.fadeOutSec !== undefined ||
    n.cues.length > 0 ||
    n.splits.length > 0 ||
    n.mutedRegions.length > 0 ||
    n.loopEnabled
  );
}

/** Deterministic canonical signature for a synced AutoMix TrackEdit. */
export function buildTrackEditSignature(edit: Partial<TrackEdit>): string {
  return JSON.stringify(normalizeTrackEditForCloud(edit));
}

export interface TrackEditSyncPlan {
  toCreate: Array<{ trackId: string; edit: TrackEdit }>;
  toUpdate: Array<{ trackId: string; edit: TrackEdit }>;
  unchangedCount: number;
}

export function computeTrackEditSyncPlan(
  localEdits: Record<string, TrackEdit>,
  remoteEdits: CloudTrackEditRecord[]
): TrackEditSyncPlan {
  const remoteMap = new Map<string, CloudTrackEditRecord>();
  for (const r of remoteEdits) {
    remoteMap.set(safeCloudDocId(r.trackId), r);
  }

  const toCreate: Array<{ trackId: string; edit: TrackEdit }> = [];
  const toUpdate: Array<{ trackId: string; edit: TrackEdit }> = [];
  let unchangedCount = 0;

  for (const [trackId, edit] of Object.entries(localEdits)) {
    if (!edit || !hasCloudSyncableTrackEdit(edit)) continue;
    const docId = safeCloudDocId(trackId);
    const remote = remoteMap.get(docId);
    if (!remote) {
      toCreate.push({ trackId: docId, edit });
      continue;
    }
    if (buildTrackEditSignature(edit) === buildTrackEditSignature(cloudRecordToTrackEdit(remote))) {
      unchangedCount += 1;
    } else {
      toUpdate.push({ trackId: docId, edit });
    }
  }

  return { toCreate, toUpdate, unchangedCount };
}

export function normalizePlaybackStateForCloud(input: {
  lastTrackId?: string | null;
  lastPositionMs?: number;
  queueTrackIds?: string[];
}): PlaybackStateSnapshot {
  const queueTrackIds = Array.isArray(input.queueTrackIds)
    ? input.queueTrackIds
        .map((id) => clampCloudStr(id, 128))
        .filter(Boolean)
        .slice(0, MAX_CLOUD_QUEUE_IDS)
    : [];
  const pos =
    typeof input.lastPositionMs === 'number' && Number.isFinite(input.lastPositionMs)
      ? Math.max(0, Math.min(86_400_000, Math.round(input.lastPositionMs)))
      : 0;
  const lastTrackId = clampCloudStr(input.lastTrackId || undefined, 128);
  const out: PlaybackStateSnapshot = {
    lastPositionMs: pos,
    queueTrackIds,
  };
  if (lastTrackId) out.lastTrackId = lastTrackId;
  return out;
}

/** Deterministic canonical signature for playback state (buckets position to 5s to minimize writes). */
export function buildPlaybackStateSignature(input: {
  lastTrackId?: string | null;
  lastPositionMs?: number;
  queueTrackIds?: string[];
}): string {
  const n = normalizePlaybackStateForCloud(input);
  return JSON.stringify({
    lastTrackId: n.lastTrackId || '',
    positionBucket: Math.floor(n.lastPositionMs / 5000),
    queueTrackIds: n.queueTrackIds,
  });
}
