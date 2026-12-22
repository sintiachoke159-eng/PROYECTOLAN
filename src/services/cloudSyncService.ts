import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import { isAllowedEmail } from './accessAllowlist';
import {
  buildCatalogEntryId,
  getAnalysisFingerprintKey,
  type PermanentCatalogRecord,
} from './audioStagingStore';
import {
  buildPlaybackStateSignature,
  buildProfileSignature,
  buildTrackEditSignature,
  clampCloudCrossfade,
  clampCloudStr,
  cloudRecordToTrackEdit,
  computeTrackEditSyncPlan,
  hasCloudSyncableTrackEdit,
  normalizePlaybackStateForCloud,
  normalizeTrackEditForCloud,
  safeCloudDocId,
  safeCloudHttpsUrl,
  safeCloudPlaylistId,
  type CloudTrackEditRecord,
  type PlaybackStateSnapshot,
  type RemoteTrackMetaRecord,
  type SyncManifest,
} from './cloudSyncDiff';
import type { TrackEdit } from './automixEditState';
import type {
  LocalAudioTrack,
  LocalPlayHistoryEntry,
  LocalPlaylist,
  MoodId,
} from '../types/spotify';

const SYNC_MANIFEST_PREFIX = 'drck_cloud_sync_manifest_v1:';

export function loadSyncManifest(uid: string): SyncManifest | null {
  if (typeof window === 'undefined' || !uid) return null;
  try {
    const raw = window.localStorage.getItem(`${SYNC_MANIFEST_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SyncManifest>;
    if (!parsed || typeof parsed !== 'object') return null;
    return {
      profileSig: typeof parsed.profileSig === 'string' ? parsed.profileSig : undefined,
      tracks: parsed.tracks && typeof parsed.tracks === 'object' ? parsed.tracks : {},
      playlists: parsed.playlists && typeof parsed.playlists === 'object' ? parsed.playlists : {},
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : '',
    };
  } catch {
    return null;
  }
}

export function saveSyncManifest(uid: string, manifest: SyncManifest): void {
  if (typeof window === 'undefined' || !uid) return;
  try {
    window.localStorage.setItem(`${SYNC_MANIFEST_PREFIX}${uid}`, JSON.stringify(manifest));
  } catch {
    // ignore storage quota errors
  }
}

export function clearSyncManifest(uid?: string | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (uid) {
      window.localStorage.removeItem(`${SYNC_MANIFEST_PREFIX}${uid}`);
    } else {
      const toRemove: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(SYNC_MANIFEST_PREFIX)) toRemove.push(k);
      }
      for (const k of toRemove) window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage errors
  }
}

function clampStr(val: string | undefined, max: number): string {
  return (val || '').trim().slice(0, max);
}

function safeDocId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_:-]/g, '_').slice(0, 128);
}

function safeHttpsUrl(url: string | undefined): string | undefined {
  if (!url) return undefined;
  if (!url.startsWith('https://')) return undefined;
  return url.slice(0, 512);
}

function clampNonNegativeInt(val: number | undefined): number {
  return typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.round(val) : 0;
}

let inFlightProfilePromise: { uid: string; promise: Promise<void> } | null = null;
let ensuredProfileUid: string | null = null;
let lastEnsuredProfileSig: string | null = null;

function resetProfileCacheIfChanged(uid: string): void {
  if (ensuredProfileUid && ensuredProfileUid !== uid) {
    ensuredProfileUid = null;
    lastEnsuredProfileSig = null;
  }
}

let lastSavedPlaybackSig: { uid: string; sig: string } | null = null;
const lastSyncedEditSigs = new Map<string, { uid: string; sig: string }>();

export function resetCloudProfileCache(): void {
  ensuredProfileUid = null;
  lastEnsuredProfileSig = null;
  inFlightProfilePromise = null;
  lastSavedPlaybackSig = null;
  lastSyncedEditSigs.clear();
}

async function ensureParentProfileExists(
  uid: string,
  displayName?: string | null,
  photoURL?: string | null
): Promise<void> {
  resetProfileCacheIfChanged(uid);
  if (ensuredProfileUid === uid) return;
  if (inFlightProfilePromise && inFlightProfilePromise.uid === uid) {
    return inFlightProfilePromise.promise;
  }
  await ensureCloudUserProfile({
    language: 'es',
    compactRows: false,
    crossfadeSeconds: 0,
    _fallbackDisplayName: displayName || undefined,
    _fallbackPhotoUrl: photoURL || undefined,
  });
}

export async function ensureCloudUserProfile(opts: {
  language: 'es' | 'en';
  compactRows: boolean;
  crossfadeSeconds?: number;
  _fallbackDisplayName?: string;
  _fallbackPhotoUrl?: string;
}): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isAllowedEmail(user.email)) return;

  const uid = user.uid;
  resetProfileCacheIfChanged(uid);

  const incomingSig =
    typeof opts.crossfadeSeconds === 'number' && Number.isFinite(opts.crossfadeSeconds)
      ? buildProfileSignature({
          language: opts.language,
          compactRows: opts.compactRows,
          crossfadeSeconds: opts.crossfadeSeconds,
        })
      : null;

  if (ensuredProfileUid === uid && (!incomingSig || lastEnsuredProfileSig === incomingSig)) {
    return;
  }

  if (inFlightProfilePromise && inFlightProfilePromise.uid === uid) {
    return inFlightProfilePromise.promise;
  }

  const userPath = `users/${uid}`;
  const ref = doc(db, 'users', uid);

  const task = (async () => {
    let op: OperationType = OperationType.GET;
    try {
      await user.getIdToken();
      let snap;
      try {
        snap = await getDoc(ref);
      } catch (firstErr) {
        const code =
          firstErr && typeof firstErr === 'object' && 'code' in firstErr
            ? String((firstErr as { code?: unknown }).code)
            : '';
        if (code !== 'permission-denied') throw firstErr;
        await user.getIdToken(true);
        snap = await getDoc(ref);
      }
      const displayName = clampStr(user.displayName || opts._fallbackDisplayName, 120);
      const photoUrl = safeHttpsUrl(user.photoURL || opts._fallbackPhotoUrl);

      if (!snap.exists()) {
        op = OperationType.CREATE;
        const cf = clampCloudCrossfade(opts.crossfadeSeconds);
        const payload: Record<string, unknown> = {
          ownerId: uid,
          language: opts.language === 'en' ? 'en' : 'es',
          compactRows: Boolean(opts.compactRows),
          crossfadeSeconds: cf,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (displayName) payload.displayName = displayName;
        if (photoUrl) payload.photoUrl = photoUrl;
        await setDoc(ref, payload);
        lastEnsuredProfileSig = buildProfileSignature({
          language: opts.language,
          compactRows: opts.compactRows,
          crossfadeSeconds: cf,
        });
      } else {
        const existingData = snap.data() as Record<string, unknown>;
        const targetLang = opts.language === 'en' ? 'en' : 'es';
        const targetCompact = Boolean(opts.compactRows);
        const targetCf =
          typeof opts.crossfadeSeconds === 'number' && Number.isFinite(opts.crossfadeSeconds)
            ? clampCloudCrossfade(opts.crossfadeSeconds)
            : clampCloudCrossfade(
                typeof existingData.crossfadeSeconds === 'number'
                  ? existingData.crossfadeSeconds
                  : 4
              );
        const existingSig = buildProfileSignature({
          language: existingData.language === 'en' ? 'en' : 'es',
          compactRows: Boolean(existingData.compactRows),
          crossfadeSeconds:
            typeof existingData.crossfadeSeconds === 'number' ? existingData.crossfadeSeconds : 4,
        });
        const nextSig = buildProfileSignature({
          language: targetLang,
          compactRows: targetCompact,
          crossfadeSeconds: targetCf,
        });
        const nameChanged = Boolean(displayName) && existingData.displayName !== displayName;
        const photoChanged = Boolean(photoUrl) && existingData.photoUrl !== photoUrl;

        // Skip no-op profile writes to avoid unnecessary round-trips and quota usage
        if (existingSig !== nextSig || nameChanged || photoChanged) {
          op = OperationType.UPDATE;
          const patch: Record<string, unknown> = {
            language: targetLang,
            compactRows: targetCompact,
            updatedAt: serverTimestamp(),
          };
          if (typeof opts.crossfadeSeconds === 'number' && Number.isFinite(opts.crossfadeSeconds)) {
            patch.crossfadeSeconds = targetCf;
          }
          if (displayName) patch.displayName = displayName;
          if (photoUrl) patch.photoUrl = photoUrl;
          await updateDoc(ref, patch);
        }
        lastEnsuredProfileSig = nextSig;
      }
      ensuredProfileUid = uid;
    } catch (err) {
      handleFirestoreError(err, op, userPath);
    } finally {
      if (inFlightProfilePromise?.uid === uid) {
        inFlightProfilePromise = null;
      }
    }
  })();

  inFlightProfilePromise = { uid, promise: task };
  return task;
}

function buildTrackCreatePayload(uid: string, trackId: string, track: LocalAudioTrack, liked: boolean): Record<string, unknown> {
  const tags = (track.tags || [])
    .map((t) => clampCloudStr(t, 40))
    .filter(Boolean)
    .slice(0, 12);
  const artistImageUrl = safeCloudHttpsUrl(track.artistImageUrl);
  const album = clampCloudStr(track.album, 200);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    trackId,
    name: clampCloudStr(track.name, 200) || 'Sin título',
    artist: clampCloudStr(track.artist, 200) || 'Archivo local',
    fileName: clampCloudStr(track.fileName, 240) || 'audio',
    mimeType: clampCloudStr(track.mimeType, 100) || 'audio/mpeg',
    sizeBytes: clampNonNegativeInt(track.sizeBytes),
    durationMs: clampNonNegativeInt(track.durationMs),
    liked: Boolean(liked),
    addedAt: clampCloudStr(track.addedAt, 64) || new Date().toISOString(),
    updatedAt: serverTimestamp(),
  };
  if (album) payload.album = album;
  if (tags.length > 0) payload.tags = tags;
  if (artistImageUrl) payload.artistImageUrl = artistImageUrl;
  return payload;
}

function buildTrackUpdatePatch(
  track: LocalAudioTrack,
  liked: boolean,
  prevData: { album?: string; tags?: string[]; artistImageUrl?: string }
): Record<string, unknown> {
  const tags = (track.tags || [])
    .map((t) => clampCloudStr(t, 40))
    .filter(Boolean)
    .slice(0, 12);
  const artistImageUrl = safeCloudHttpsUrl(track.artistImageUrl);
  const album = clampCloudStr(track.album, 200);
  const patch: Record<string, unknown> = {
    name: clampCloudStr(track.name, 200) || 'Sin título',
    artist: clampCloudStr(track.artist, 200) || 'Archivo local',
    liked: Boolean(liked),
    updatedAt: serverTimestamp(),
  };
  if (album) patch.album = album;
  else if (prevData.album !== undefined) patch.album = deleteField();

  if (tags.length > 0) patch.tags = tags;
  else if (prevData.tags !== undefined) patch.tags = deleteField();

  if (artistImageUrl) patch.artistImageUrl = artistImageUrl;
  else if (prevData.artistImageUrl !== undefined) patch.artistImageUrl = deleteField();
  return patch;
}

export async function upsertCloudLocalTrackMeta(
  track: LocalAudioTrack,
  liked: boolean
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const trackId = safeCloudDocId(track.id);
  const path = `users/${user.uid}/localMeta/${trackId}`;
  const ref = doc(db, 'users', user.uid, 'localMeta', trackId);

  let op: OperationType = OperationType.GET;
  try {
    await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);
    const existing = await getDoc(ref);

    if (!existing.exists()) {
      op = OperationType.CREATE;
      await setDoc(ref, buildTrackCreatePayload(user.uid, trackId, track, liked));
    } else {
      op = OperationType.UPDATE;
      const prevData = existing.data() as {
        album?: string;
        tags?: string[];
        artistImageUrl?: string;
      };
      await updateDoc(ref, buildTrackUpdatePatch(track, liked, prevData));
    }
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}

/**
 * Batch-create and batch-update ONLY changed tracks using Firestore writeBatch (zero per-item getDoc).
 */
export async function batchUpsertCloudLocalTrackMeta(
  toCreate: LocalAudioTrack[],
  toUpdate: LocalAudioTrack[],
  remoteMap: Map<string, RemoteTrackMetaRecord>
): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return 0;
  const total = toCreate.length + toUpdate.length;
  if (total === 0) return 0;

  await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);

  const ops: Array<{ kind: 'create' | 'update'; track: LocalAudioTrack }> = [
    ...toCreate.map((track) => ({ kind: 'create' as const, track })),
    ...toUpdate.map((track) => ({ kind: 'update' as const, track })),
  ];

  const CHUNK_SIZE = 400;
  let committed = 0;
  try {
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of slice) {
        const trackId = safeCloudDocId(item.track.id);
        const ref = doc(db, 'users', user.uid, 'localMeta', trackId);
        if (item.kind === 'create') {
          batch.set(
            ref,
            buildTrackCreatePayload(user.uid, trackId, item.track, Boolean(item.track.liked))
          );
        } else {
          const prev = remoteMap.get(trackId) || {};
          batch.update(ref, buildTrackUpdatePatch(item.track, Boolean(item.track.liked), prev));
        }
      }
      await batch.commit();
      committed += slice.length;
    }
    return committed;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/localMeta`);
  }
}

export async function deleteCloudLocalTrackMeta(trackIdRaw: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const trackId = safeDocId(trackIdRaw);
  const path = `users/${user.uid}/localMeta/${trackId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'localMeta', trackId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

function buildPlaylistCreatePayload(
  uid: string,
  playlistId: string,
  playlist: LocalPlaylist
): Record<string, unknown> {
  const description = clampCloudStr(playlist.description, 300);
  const trackIds = (playlist.trackIds || []).slice(0, 100);
  const payload: Record<string, unknown> = {
    ownerId: uid,
    playlistId,
    name: clampCloudStr(playlist.name, 120) || 'Playlist local',
    trackIds,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (description) payload.description = description;
  return payload;
}

function buildPlaylistUpdatePatch(
  playlist: LocalPlaylist,
  prevData: { description?: string }
): Record<string, unknown> {
  const description = clampCloudStr(playlist.description, 300);
  const trackIds = (playlist.trackIds || []).slice(0, 100);
  const patch: Record<string, unknown> = {
    name: clampCloudStr(playlist.name, 120) || 'Playlist local',
    trackIds,
    updatedAt: serverTimestamp(),
  };
  if (description) patch.description = description;
  else if (prevData.description !== undefined) patch.description = deleteField();
  return patch;
}

export async function upsertCloudLocalPlaylist(playlist: LocalPlaylist): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const playlistId = safeCloudPlaylistId(playlist.id);
  const path = `users/${user.uid}/localPlaylists/${playlistId}`;
  const ref = doc(db, 'users', user.uid, 'localPlaylists', playlistId);

  let op: OperationType = OperationType.GET;
  try {
    await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);
    const existing = await getDoc(ref);

    if (!existing.exists()) {
      op = OperationType.CREATE;
      await setDoc(ref, buildPlaylistCreatePayload(user.uid, playlistId, playlist));
    } else {
      op = OperationType.UPDATE;
      const prevData = existing.data() as { description?: string };
      await updateDoc(ref, buildPlaylistUpdatePatch(playlist, prevData));
    }
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}

/**
 * Batch-create and batch-update ONLY changed playlists using Firestore writeBatch (zero per-item getDoc).
 */
export async function batchUpsertCloudLocalPlaylists(
  toCreate: LocalPlaylist[],
  toUpdate: LocalPlaylist[],
  remoteMap: Map<string, LocalPlaylist>
): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return 0;
  const total = toCreate.length + toUpdate.length;
  if (total === 0) return 0;

  await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);

  const ops: Array<{ kind: 'create' | 'update'; playlist: LocalPlaylist }> = [
    ...toCreate.map((playlist) => ({ kind: 'create' as const, playlist })),
    ...toUpdate.map((playlist) => ({ kind: 'update' as const, playlist })),
  ];

  const CHUNK_SIZE = 400;
  let committed = 0;
  try {
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of slice) {
        const playlistId = safeCloudPlaylistId(item.playlist.id);
        const ref = doc(db, 'users', user.uid, 'localPlaylists', playlistId);
        if (item.kind === 'create') {
          batch.set(ref, buildPlaylistCreatePayload(user.uid, playlistId, item.playlist));
        } else {
          const prev = remoteMap.get(playlistId) || {};
          batch.update(ref, buildPlaylistUpdatePatch(item.playlist, prev));
        }
      }
      await batch.commit();
      committed += slice.length;
    }
    return committed;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${user.uid}/localPlaylists`);
  }
}

export async function deleteCloudLocalPlaylist(playlistIdRaw: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const playlistId = playlistIdRaw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${user.uid}/localPlaylists/${playlistId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'localPlaylists', playlistId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function pushCloudHistoryEntry(entry: LocalPlayHistoryEntry): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const entryId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${user.uid}/playHistory/${entryId}`;
  try {
    await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);
    const payload: Record<string, unknown> = {
      ownerId: user.uid,
      trackId: clampStr(entry.trackId, 128) || entryId,
      name: clampStr(entry.name, 200) || 'Sin título',
      artist: clampStr(entry.artist, 200) || 'Archivo local',
      source: entry.source === 'drive' ? 'drive' : 'local',
      durationMs: clampNonNegativeInt(entry.durationMs),
      playedAt: serverTimestamp(),
    };
    const coverUrl = safeHttpsUrl(entry.coverUrl);
    if (coverUrl) payload.coverUrl = coverUrl;
    await setDoc(doc(db, 'users', user.uid, 'playHistory', entryId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function clearCloudHistory(): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const path = `users/${user.uid}/playHistory`;
  let op: OperationType = OperationType.LIST;
  try {
    const snap = await getDocs(
      query(
        collection(db, 'users', user.uid, 'playHistory'),
        where('ownerId', '==', user.uid),
        limit(200)
      )
    );
    if (snap.empty) return;
    op = OperationType.DELETE;
    const batch = writeBatch(db);
    for (const d of snap.docs) {
      batch.delete(d.ref);
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}

async function deleteOwnedSubcollection(
  uid: string,
  subcollection: 'localMeta' | 'localPlaylists' | 'playHistory' | 'automixEdits'
): Promise<void> {
  const path = `users/${uid}/${subcollection}`;
  let op: OperationType = OperationType.LIST;
  try {
    for (let round = 0; round < 20; round += 1) {
      op = OperationType.LIST;
      const snap = await getDocs(
        query(
          collection(db, 'users', uid, subcollection),
          where('ownerId', '==', uid),
          limit(200)
        )
      );
      if (snap.empty) break;
      op = OperationType.DELETE;
      const batch = writeBatch(db);
      for (const d of snap.docs) {
        batch.delete(d.ref);
      }
      await batch.commit();
      if (snap.docs.length < 200) break;
    }
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}

export async function clearCloudLibrary(): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const uid = user.uid;
  await user.getIdToken();
  await deleteOwnedSubcollection(uid, 'localMeta');
  await deleteOwnedSubcollection(uid, 'localPlaylists');
  await deleteOwnedSubcollection(uid, 'playHistory');
  await deleteOwnedSubcollection(uid, 'automixEdits');
  await deleteDoc(doc(db, 'users', uid, 'playbackState', 'current')).catch(() => {});
  lastSavedPlaybackSig = null;
  lastSyncedEditSigs.clear();
}

export interface CloudLibrarySnapshot {
  localMeta: Array<{
    trackId: string;
    name: string;
    artist: string;
    album?: string;
    tags?: string[];
    artistImageUrl?: string;
    liked: boolean;
  }>;
  playlists: LocalPlaylist[];
  history: LocalPlayHistoryEntry[];
  automixEdits: CloudTrackEditRecord[];
  playbackState: PlaybackStateSnapshot | null;
  crossfadeSeconds?: number;
}

export async function loadCloudLibrarySnapshot(): Promise<CloudLibrarySnapshot | null> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isAllowedEmail(user.email)) return null;

  const uid = user.uid;
  const runSnapshotRead = async (): Promise<CloudLibrarySnapshot> => {
    try {
      // Execute all 6 independent Firestore reads concurrently in one round-trip
      const wrapRead = <T,>(promise: Promise<T>, op: OperationType, path: string): Promise<T> =>
        promise.catch((err) => {
          throw { err, currentOp: op, currentPath: path };
        });

      const [profileSnap, metaSnap, plSnap, histSnap, editsSnap, playbackSnap] = await Promise.all([
        wrapRead(getDoc(doc(db, 'users', uid)), OperationType.GET, `users/${uid}`),
        wrapRead(
          getDocs(
            query(
              collection(db, 'users', uid, 'localMeta'),
              where('ownerId', '==', uid),
              limit(200)
            )
          ),
          OperationType.LIST,
          `users/${uid}/localMeta`
        ),
        wrapRead(
          getDocs(
            query(
              collection(db, 'users', uid, 'localPlaylists'),
              where('ownerId', '==', uid),
              limit(100)
            )
          ),
          OperationType.LIST,
          `users/${uid}/localPlaylists`
        ),
        wrapRead(
          getDocs(
            query(
              collection(db, 'users', uid, 'playHistory'),
              where('ownerId', '==', uid),
              limit(50)
            )
          ),
          OperationType.LIST,
          `users/${uid}/playHistory`
        ),
        wrapRead(
          getDocs(
            query(
              collection(db, 'users', uid, 'automixEdits'),
              where('ownerId', '==', uid),
              limit(200)
            )
          ),
          OperationType.LIST,
          `users/${uid}/automixEdits`
        ),
        wrapRead(
          getDoc(doc(db, 'users', uid, 'playbackState', 'current')),
          OperationType.GET,
          `users/${uid}/playbackState/current`
        ),
      ]);

      const profileData = profileSnap.exists() ? (profileSnap.data() as Record<string, unknown>) : null;
      if (profileSnap.exists() && profileData) {
        ensuredProfileUid = uid;
        lastEnsuredProfileSig = buildProfileSignature({
          language: profileData.language === 'en' ? 'en' : 'es',
          compactRows: Boolean(profileData.compactRows),
          crossfadeSeconds:
            typeof profileData.crossfadeSeconds === 'number' ? profileData.crossfadeSeconds : 4,
        });
      }

      const localMeta = metaSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        return {
          trackId: String(data.trackId || d.id),
          name: String(data.name || ''),
          artist: String(data.artist || 'Archivo local'),
          album: typeof data.album === 'string' ? data.album : undefined,
          tags: Array.isArray(data.tags) ? (data.tags as string[]) : undefined,
          artistImageUrl: typeof data.artistImageUrl === 'string' ? data.artistImageUrl : undefined,
          liked: Boolean(data.liked),
        };
      });

      const playlists: LocalPlaylist[] = plSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawCreated = data.createdAt as { toDate?: () => Date } | undefined;
        const rawUpdated = data.updatedAt as { toDate?: () => Date } | undefined;
        const fallbackIso = new Date().toISOString();
        return {
          id: String(data.playlistId || d.id),
          name: String(data.name || 'Playlist local'),
          description: typeof data.description === 'string' ? data.description : undefined,
          trackIds: Array.isArray(data.trackIds) ? (data.trackIds as string[]) : [],
          createdAt:
            rawCreated && typeof rawCreated.toDate === 'function'
              ? rawCreated.toDate().toISOString()
              : fallbackIso,
          updatedAt:
            rawUpdated && typeof rawUpdated.toDate === 'function'
              ? rawUpdated.toDate().toISOString()
              : fallbackIso,
        };
      });

      const history: LocalPlayHistoryEntry[] = histSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rawPlayed = data.playedAt as { toDate?: () => Date } | undefined;
        return {
          id: d.id,
          trackId: String(data.trackId || ''),
          name: String(data.name || ''),
          artist: String(data.artist || ''),
          source: data.source === 'drive' ? 'drive' : 'local',
          coverUrl: typeof data.coverUrl === 'string' ? data.coverUrl : undefined,
          durationMs: typeof data.durationMs === 'number' ? data.durationMs : 0,
          playedAt:
            rawPlayed && typeof rawPlayed.toDate === 'function'
              ? rawPlayed.toDate().toISOString()
              : new Date().toISOString(),
        };
      });
      history.sort((a, b) => (b.playedAt > a.playedAt ? 1 : -1));

      const automixEdits: CloudTrackEditRecord[] = editsSnap.docs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        const rec: CloudTrackEditRecord = {
          trackId: String(data.trackId || d.id),
          trimStartSec: typeof data.trimStartSec === 'number' ? data.trimStartSec : 0,
          ...(typeof data.trimEndSec === 'number' ? { trimEndSec: data.trimEndSec } : {}),
          ...(typeof data.mixOffsetSec === 'number' ? { mixOffsetSec: data.mixOffsetSec } : {}),
          ...(typeof data.fadeInSec === 'number' ? { fadeInSec: data.fadeInSec } : {}),
          ...(typeof data.fadeOutSec === 'number' ? { fadeOutSec: data.fadeOutSec } : {}),
          cues: Array.isArray(data.cues) ? (data.cues as CloudTrackEditRecord['cues']) : [],
          splits: Array.isArray(data.splits) ? (data.splits as number[]) : [],
          mutedRegions: Array.isArray(data.mutedRegions)
            ? (data.mutedRegions as CloudTrackEditRecord['mutedRegions'])
            : [],
          ...(typeof data.loopStartSec === 'number' ? { loopStartSec: data.loopStartSec } : {}),
          ...(typeof data.loopEndSec === 'number' ? { loopEndSec: data.loopEndSec } : {}),
          loopEnabled: Boolean(data.loopEnabled),
        };
        lastSyncedEditSigs.set(safeCloudDocId(rec.trackId), {
          uid,
          sig: buildTrackEditSignature(cloudRecordToTrackEdit(rec)),
        });
        return rec;
      });

      const playbackState: PlaybackStateSnapshot | null = playbackSnap.exists()
        ? normalizePlaybackStateForCloud(playbackSnap.data() as Record<string, unknown>)
        : null;
      if (playbackState) {
        lastSavedPlaybackSig = {
          uid,
          sig: buildPlaybackStateSignature(playbackState),
        };
      }

      return {
        localMeta,
        playlists,
        history,
        automixEdits,
        playbackState,
        crossfadeSeconds:
          profileData && typeof profileData.crossfadeSeconds === 'number'
            ? profileData.crossfadeSeconds
            : undefined,
      };
    } catch (err) {
      if (err && typeof err === 'object' && 'currentPath' in err) {
        throw err;
      }
      throw { err, currentOp: OperationType.LIST, currentPath: `users/${uid}` };
    }
  };

  try {
    await user.getIdToken();
    return await runSnapshotRead();
  } catch (wrapped) {
    const info = wrapped as { err?: unknown; currentOp?: OperationType; currentPath?: string };
    const code =
      info.err && typeof info.err === 'object' && 'code' in info.err
        ? String((info.err as { code?: unknown }).code)
        : '';
    if (code === 'permission-denied') {
      try {
        await user.getIdToken(true);
        return await runSnapshotRead();
      } catch (retryWrapped) {
        const retryInfo = retryWrapped as {
          err?: unknown;
          currentOp?: OperationType;
          currentPath?: string;
        };
        handleFirestoreError(
          retryInfo.err ?? retryWrapped,
          retryInfo.currentOp ?? OperationType.LIST,
          retryInfo.currentPath ?? `users/${uid}`
        );
      }
    }
    handleFirestoreError(
      info.err ?? wrapped,
      info.currentOp ?? OperationType.LIST,
      info.currentPath ?? `users/${uid}`
    );
  }
}

const VALID_MOODS = new Set<MoodId>(['fiesta', 'alegre', 'ritmo', 'triste', 'chill']);

function clampNum(val: number | undefined | null, min: number, max: number): number | undefined {
  if (typeof val !== 'number' || !Number.isFinite(val)) return undefined;
  return Math.max(min, Math.min(max, val));
}

export async function upsertCloudAudioCatalogEntry(
  record: PermanentCatalogRecord
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  const entryId = buildCatalogEntryId(record.fileName, record.sizeBytes);
  const path = `users/${user.uid}/audioCatalog/${entryId}`;
  const ref = doc(db, 'users', user.uid, 'audioCatalog', entryId);

  let op: OperationType = OperationType.GET;
  try {
    await ensureParentProfileExists(user.uid, user.displayName, user.photoURL);
    const existing = await getDoc(ref);

    const s = record.summary;
    const dsp = record.cachedAnalysis;
    const optional: Record<string, unknown> = {};

    const title = clampStr(record.title, 200);
    const artist = clampStr(record.artist, 200);
    const album = clampStr(record.album, 200);
    const genre = clampStr(record.genreTag, 80);
    const format = clampStr(s.format, 24);
    const musicalKey = clampStr(dsp?.musicalKey || record.keyTag || undefined, 24);
    const camelot = clampStr(dsp?.camelot || undefined, 8);

    if (title) optional.title = title;
    if (artist) optional.artist = artist;
    if (album) optional.album = album;
    if (genre) optional.genre = genre;
    if (format) optional.format = format;
    if (musicalKey) optional.musicalKey = musicalKey;
    if (camelot) optional.camelot = camelot;

    const durationSec = clampNum(s.durationSec, 0, 86400);
    const sampleRate = clampNum(s.sampleRate, 0, 384000);
    const channels = clampNum(s.channels, 1, 16);
    const bitDepth = s.bitDepth !== null ? clampNum(s.bitDepth, 0, 64) : undefined;
    const peakDbfs = clampNum(s.peakDbfs, -120, 48);
    const truePeakDbfs = clampNum(s.truePeakDbfs, -120, 48);
    const rmsDbfs = clampNum(s.rmsDbfs, -120, 48);
    const crestFactorDb = clampNum(s.crestFactorDb, 0, 120);
    const clippingPercent = clampNum(s.clippingPercent, 0, 100);
    const bpm = clampNum(dsp?.bpm ?? record.bpmTag, 20, 320);
    const energy = clampNum(dsp?.energy, 0, 1);
    const valence = clampNum(dsp?.valence, 0, 1);
    const rhythmScore = clampNum(dsp?.rhythmScore, 0, 1);
    const cueSec = clampNum(dsp?.cueSec, 0, 86400);
    const outroEndSec = clampNum(dsp?.outroEndSec, 0, 86400);

    if (durationSec !== undefined) optional.durationSec = durationSec;
    if (sampleRate !== undefined) optional.sampleRate = sampleRate;
    if (channels !== undefined) optional.channels = Math.round(channels);
    if (bitDepth !== undefined) optional.bitDepth = Math.round(bitDepth);
    if (peakDbfs !== undefined) optional.peakDbfs = Number(peakDbfs.toFixed(2));
    if (truePeakDbfs !== undefined) optional.truePeakDbfs = Number(truePeakDbfs.toFixed(2));
    if (rmsDbfs !== undefined) optional.rmsDbfs = Number(rmsDbfs.toFixed(2));
    if (crestFactorDb !== undefined) optional.crestFactorDb = Number(crestFactorDb.toFixed(2));
    if (clippingPercent !== undefined) {
      optional.clippingPercent = Number(clippingPercent.toFixed(4));
    }
    optional.clippingProbable = Boolean(s.clippingProbable);
    if (bpm !== undefined) optional.bpm = Number(bpm.toFixed(1));
    if (energy !== undefined) optional.energy = Number(energy.toFixed(3));
    if (valence !== undefined) optional.valence = Number(valence.toFixed(3));
    if (rhythmScore !== undefined) optional.rhythmScore = Number(rhythmScore.toFixed(3));
    if (dsp?.suggestedMood && VALID_MOODS.has(dsp.suggestedMood)) {
      optional.mood = dsp.suggestedMood;
    }
    if (cueSec !== undefined) optional.cueSec = Number(cueSec.toFixed(2));
    if (outroEndSec !== undefined) optional.outroEndSec = Number(outroEndSec.toFixed(2));

    const analyzedAt = clampStr(record.analyzedAt, 64) || new Date().toISOString();

    if (!existing.exists()) {
      op = OperationType.CREATE;
      await setDoc(ref, {
        ownerId: user.uid,
        entryId,
        fileName: clampStr(record.fileName, 240) || 'audio',
        sizeBytes: clampNonNegativeInt(record.sizeBytes),
        ...optional,
        analyzedAt,
        updatedAt: serverTimestamp(),
      });
    } else {
      op = OperationType.UPDATE;
      await updateDoc(ref, {
        ...optional,
        analyzedAt,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}

export async function loadCloudAudioCatalog(): Promise<PermanentCatalogRecord[]> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isAllowedEmail(user.email)) return [];

  const path = `users/${user.uid}/audioCatalog`;
  const readCatalog = () =>
    getDocs(
      query(
        collection(db, 'users', user.uid, 'audioCatalog'),
        where('ownerId', '==', user.uid),
        limit(500)
      )
    );
  try {
    await user.getIdToken();
    let snap;
    try {
      snap = await readCatalog();
    } catch (firstErr) {
      const code =
        firstErr && typeof firstErr === 'object' && 'code' in firstErr
          ? String((firstErr as { code?: unknown }).code)
          : '';
      if (code !== 'permission-denied') throw firstErr;
      await user.getIdToken(true);
      snap = await readCatalog();
    }
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      const fileName = String(data.fileName || 'audio');
      const sizeBytes = typeof data.sizeBytes === 'number' ? data.sizeBytes : 0;
      const moodVal =
        typeof data.mood === 'string' && VALID_MOODS.has(data.mood as MoodId)
          ? (data.mood as MoodId)
          : undefined;
      const bpm = typeof data.bpm === 'number' ? data.bpm : undefined;
      const musicalKey = typeof data.musicalKey === 'string' ? data.musicalKey : undefined;
      const camelot = typeof data.camelot === 'string' ? data.camelot : undefined;
      const analyzedAt = String(data.analyzedAt || new Date().toISOString());
      return {
        fingerprint: getAnalysisFingerprintKey(fileName, sizeBytes),
        fileName,
        sizeBytes,
        title: typeof data.title === 'string' ? data.title : undefined,
        artist: typeof data.artist === 'string' ? data.artist : undefined,
        album: typeof data.album === 'string' ? data.album : undefined,
        genreTag: typeof data.genre === 'string' ? data.genre : undefined,
        bpmTag: bpm ? Math.round(bpm) : undefined,
        keyTag: camelot || musicalKey || undefined,
        analyzedAt,
        summary: {
          format: typeof data.format === 'string' ? data.format : 'AUDIO',
          durationSec: typeof data.durationSec === 'number' ? data.durationSec : 0,
          sampleRate: typeof data.sampleRate === 'number' ? data.sampleRate : 44100,
          channels: typeof data.channels === 'number' ? data.channels : 2,
          bitDepth: typeof data.bitDepth === 'number' ? data.bitDepth : null,
          peakDbfs: typeof data.peakDbfs === 'number' ? data.peakDbfs : 0,
          truePeakDbfs: typeof data.truePeakDbfs === 'number' ? data.truePeakDbfs : 0,
          rmsDbfs: typeof data.rmsDbfs === 'number' ? data.rmsDbfs : -14,
          crestFactorDb: typeof data.crestFactorDb === 'number' ? data.crestFactorDb : 10,
          clippingPercent: typeof data.clippingPercent === 'number' ? data.clippingPercent : 0,
          clippingProbable: Boolean(data.clippingProbable),
          previewPeaks: [],
        },
        ...(bpm !== undefined || camelot || musicalKey || moodVal
          ? {
              cachedAnalysis: {
                bpm: bpm ?? null,
                cueSec: typeof data.cueSec === 'number' ? data.cueSec : 0,
                outroEndSec:
                  typeof data.outroEndSec === 'number' ? data.outroEndSec : null,
                musicalKey: musicalKey ?? null,
                camelot: camelot ?? null,
                energy: typeof data.energy === 'number' ? data.energy : null,
                valence: typeof data.valence === 'number' ? data.valence : null,
                rhythmScore: typeof data.rhythmScore === 'number' ? data.rhythmScore : null,
                suggestedMood: moodVal ?? null,
                analyzed: true,
              },
            }
          : {}),
      } satisfies PermanentCatalogRecord;
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
  }
}

function buildAutomixEditCreatePayload(
  uid: string,
  trackId: string,
  edit: TrackEdit
): Record<string, unknown> {
  const n = normalizeTrackEditForCloud(edit);
  return {
    ownerId: uid,
    trackId,
    ...n,
    updatedAt: serverTimestamp(),
  };
}

function buildAutomixEditUpdatePatch(
  edit: TrackEdit,
  prev: Partial<CloudTrackEditRecord>
): Record<string, unknown> {
  const n = normalizeTrackEditForCloud(edit);
  const patch: Record<string, unknown> = {
    trimStartSec: n.trimStartSec,
    cues: n.cues,
    splits: n.splits,
    mutedRegions: n.mutedRegions,
    loopEnabled: n.loopEnabled,
    updatedAt: serverTimestamp(),
  };
  const optionalKeys = [
    'trimEndSec',
    'mixOffsetSec',
    'fadeInSec',
    'fadeOutSec',
    'loopStartSec',
    'loopEndSec',
  ] as const;
  for (const key of optionalKeys) {
    if (n[key] !== undefined) patch[key] = n[key];
    else if (prev[key] !== undefined) patch[key] = deleteField();
  }
  return patch;
}

/** Batch-upsert ONLY created or modified AutoMix edits/cues (zero per-item getDoc). */
export async function batchUpsertCloudAutomixEdits(
  toCreate: Array<{ trackId: string; edit: TrackEdit }>,
  toUpdate: Array<{ trackId: string; edit: TrackEdit }>,
  remoteMap: Map<string, CloudTrackEditRecord>
): Promise<number> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return 0;
  const uid = user.uid;
  const ops: Array<{ kind: 'create' | 'update'; trackId: string; edit: TrackEdit }> = [
    ...toCreate.map((x) => ({ kind: 'create' as const, ...x })),
    ...toUpdate.map((x) => ({ kind: 'update' as const, ...x })),
  ];
  if (ops.length === 0) return 0;

  await ensureParentProfileExists(uid, user.displayName, user.photoURL);

  const CHUNK_SIZE = 400;
  let committed = 0;
  try {
    for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
      const slice = ops.slice(i, i + CHUNK_SIZE);
      const batch = writeBatch(db);
      for (const item of slice) {
        const docId = safeCloudDocId(item.trackId);
        const ref = doc(db, 'users', uid, 'automixEdits', docId);
        if (item.kind === 'create') {
          batch.set(ref, buildAutomixEditCreatePayload(uid, docId, item.edit));
        } else {
          batch.update(ref, buildAutomixEditUpdatePatch(item.edit, remoteMap.get(docId) || {}));
        }
      }
      await batch.commit();
      for (const item of slice) {
        lastSyncedEditSigs.set(safeCloudDocId(item.trackId), {
          uid,
          sig: buildTrackEditSignature(item.edit),
        });
      }
      committed += slice.length;
    }
    return committed;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}/automixEdits`);
  }
}

export async function deleteCloudAutomixEdit(trackIdRaw: string): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  const docId = safeCloudDocId(trackIdRaw);
  const path = `users/${user.uid}/automixEdits/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', user.uid, 'automixEdits', docId));
    lastSyncedEditSigs.delete(docId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

let editSyncTimer: number | null = null;
let pendingEditMap: Record<string, TrackEdit> = {};

/** Debounced background cloud sync when the user adjusts trims, cues, or splits in AutoMix. */
export function scheduleCloudAutomixEditsSync(edits: Record<string, TrackEdit>): void {
  if (typeof window === 'undefined') return;
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;

  pendingEditMap = { ...pendingEditMap, ...edits };
  if (editSyncTimer !== null) window.clearTimeout(editSyncTimer);

  editSyncTimer = window.setTimeout(async () => {
    editSyncTimer = null;
    const activeUser = auth.currentUser;
    if (!activeUser || !activeUser.emailVerified) return;
    const uid = activeUser.uid;
    const batchSnapshot = pendingEditMap;
    pendingEditMap = {};

    const changedEntries: Array<{ trackId: string; edit: TrackEdit }> = [];
    const toDeleteIds: string[] = [];
    for (const [trackId, edit] of Object.entries(batchSnapshot)) {
      const docId = safeCloudDocId(trackId);
      const sig = buildTrackEditSignature(edit);
      const prev = lastSyncedEditSigs.get(docId);
      if (prev && prev.uid === uid && prev.sig === sig) continue;
      if (!hasCloudSyncableTrackEdit(edit)) {
        if (prev && prev.uid === uid) {
          toDeleteIds.push(docId);
        }
        continue;
      }
      changedEntries.push({ trackId: docId, edit });
    }
    if (changedEntries.length === 0 && toDeleteIds.length === 0) return;

    try {
      await ensureParentProfileExists(uid, activeUser.displayName, activeUser.photoURL);

      // Delete tracks whose edits were reset back to default
      for (const delId of toDeleteIds) {
        await deleteDoc(doc(db, 'users', uid, 'automixEdits', delId)).catch(() => {});
        lastSyncedEditSigs.delete(delId);
      }

      if (changedEntries.length === 0) return;

      // Targeted per-doc reads instead of scanning the whole automixEdits collection
      const remoteRecords: CloudTrackEditRecord[] = [];
      const docSnaps = await Promise.all(
        changedEntries.map((entry) => getDoc(doc(db, 'users', uid, 'automixEdits', entry.trackId)))
      );
      for (const d of docSnaps) {
        if (!d.exists()) continue;
        const data = d.data() as Record<string, unknown>;
        remoteRecords.push({
          trackId: String(data.trackId || d.id),
          trimStartSec: typeof data.trimStartSec === 'number' ? data.trimStartSec : 0,
          ...(typeof data.trimEndSec === 'number' ? { trimEndSec: data.trimEndSec } : {}),
          ...(typeof data.mixOffsetSec === 'number' ? { mixOffsetSec: data.mixOffsetSec } : {}),
          ...(typeof data.fadeInSec === 'number' ? { fadeInSec: data.fadeInSec } : {}),
          ...(typeof data.fadeOutSec === 'number' ? { fadeOutSec: data.fadeOutSec } : {}),
          cues: Array.isArray(data.cues) ? (data.cues as CloudTrackEditRecord['cues']) : [],
          splits: Array.isArray(data.splits) ? (data.splits as number[]) : [],
          mutedRegions: Array.isArray(data.mutedRegions)
            ? (data.mutedRegions as CloudTrackEditRecord['mutedRegions'])
            : [],
          ...(typeof data.loopStartSec === 'number' ? { loopStartSec: data.loopStartSec } : {}),
          ...(typeof data.loopEndSec === 'number' ? { loopEndSec: data.loopEndSec } : {}),
          loopEnabled: Boolean(data.loopEnabled),
        });
      }
      const remoteMap = new Map(remoteRecords.map((r) => [safeCloudDocId(r.trackId), r]));
      const changedMap: Record<string, TrackEdit> = {};
      for (const item of changedEntries) changedMap[item.trackId] = item.edit;
      const plan = computeTrackEditSyncPlan(changedMap, remoteRecords);
      if (plan.toCreate.length > 0 || plan.toUpdate.length > 0) {
        await batchUpsertCloudAutomixEdits(plan.toCreate, plan.toUpdate, remoteMap);
      }
    } catch {
      // non-fatal background sync failure; localStorage remains source of truth
    }
  }, 2000);
}

/** Save last played track, position, and queue to Firestore only when changed. */
export async function saveCloudPlaybackState(input: {
  lastTrackId?: string | null;
  lastPositionMs?: number;
  queueTrackIds?: string[];
}): Promise<boolean> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return false;
  const uid = user.uid;

  const normalized = normalizePlaybackStateForCloud(input);
  const sig = buildPlaybackStateSignature(normalized);
  if (lastSavedPlaybackSig && lastSavedPlaybackSig.uid === uid && lastSavedPlaybackSig.sig === sig) {
    return false;
  }

  const ref = doc(db, 'users', uid, 'playbackState', 'current');
  const path = `users/${uid}/playbackState/current`;
  let op: OperationType = OperationType.GET;
  try {
    await ensureParentProfileExists(uid, user.displayName, user.photoURL);
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      op = OperationType.CREATE;
      const payload: Record<string, unknown> = {
        ownerId: uid,
        lastPositionMs: normalized.lastPositionMs,
        queueTrackIds: normalized.queueTrackIds,
        updatedAt: serverTimestamp(),
      };
      if (normalized.lastTrackId) payload.lastTrackId = normalized.lastTrackId;
      await setDoc(ref, payload);
    } else {
      op = OperationType.UPDATE;
      const prev = snap.data() as Record<string, unknown>;
      const patch: Record<string, unknown> = {
        lastPositionMs: normalized.lastPositionMs,
        queueTrackIds: normalized.queueTrackIds,
        updatedAt: serverTimestamp(),
      };
      if (normalized.lastTrackId) patch.lastTrackId = normalized.lastTrackId;
      else if (prev.lastTrackId !== undefined) patch.lastTrackId = deleteField();
      await updateDoc(ref, patch);
    }
    lastSavedPlaybackSig = { uid, sig };
    return true;
  } catch (err) {
    handleFirestoreError(err, op, path);
  }
}
