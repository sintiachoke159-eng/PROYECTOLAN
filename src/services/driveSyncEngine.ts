export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_ROOT_FOLDER_NAME = 'DRCK EVENTO';

export type DriveFolderKey =
  | 'root'
  | 'projects'
  | 'projects_dj'
  | 'projects_video'
  | 'projects_audio'
  | 'media'
  | 'media_music'
  | 'media_videos'
  | 'media_images'
  | 'media_other'
  | 'backups'
  | 'backups_auto'
  | 'backups_manual'
  | 'playlists'
  | 'exports'
  | 'metadata';

export interface DriveFolderDefinition {
  key: DriveFolderKey;
  name: string;
  parentKey: DriveFolderKey | null;
  labelEs: string;
  labelEn: string;
}

/** Exact Google Drive folder hierarchy for DRCK EVENTO (ordered parent-before-child). */
export const DRIVE_FOLDER_TREE: readonly DriveFolderDefinition[] = [
  { key: 'root', name: DRIVE_ROOT_FOLDER_NAME, parentKey: null, labelEs: 'DRCK EVENTO', labelEn: 'DRCK EVENTO' },
  { key: 'projects', name: 'PROJECTS', parentKey: 'root', labelEs: 'Proyectos', labelEn: 'Projects' },
  { key: 'projects_dj', name: 'DJ PROJECTS', parentKey: 'projects', labelEs: 'Proyectos DJ', labelEn: 'DJ Projects' },
  { key: 'projects_video', name: 'VIDEO PROJECTS', parentKey: 'projects', labelEs: 'Proyectos Video', labelEn: 'Video Projects' },
  { key: 'projects_audio', name: 'AUDIO PROJECTS', parentKey: 'projects', labelEs: 'Proyectos Audio', labelEn: 'Audio Projects' },
  { key: 'media', name: 'MEDIA', parentKey: 'root', labelEs: 'Multimedia', labelEn: 'Media' },
  { key: 'media_music', name: 'MUSIC', parentKey: 'media', labelEs: 'Música', labelEn: 'Music' },
  { key: 'media_videos', name: 'VIDEOS', parentKey: 'media', labelEs: 'Videos', labelEn: 'Videos' },
  { key: 'media_images', name: 'IMAGES', parentKey: 'media', labelEs: 'Imágenes', labelEn: 'Images' },
  { key: 'media_other', name: 'OTHER', parentKey: 'media', labelEs: 'Otros', labelEn: 'Other' },
  { key: 'backups', name: 'BACKUPS', parentKey: 'root', labelEs: 'Respaldos', labelEn: 'Backups' },
  { key: 'backups_auto', name: 'AUTOMATIC', parentKey: 'backups', labelEs: 'Automáticos', labelEn: 'Automatic' },
  { key: 'backups_manual', name: 'MANUAL', parentKey: 'backups', labelEs: 'Manuales', labelEn: 'Manual' },
  { key: 'playlists', name: 'PLAYLISTS', parentKey: 'root', labelEs: 'Playlists', labelEn: 'Playlists' },
  { key: 'exports', name: 'EXPORTS', parentKey: 'root', labelEs: 'Exportaciones', labelEn: 'Exports' },
  { key: 'metadata', name: 'METADATA', parentKey: 'root', labelEs: 'Metadatos', labelEn: 'Metadata' },
] as const;

export type DriveFolderIdMap = Partial<Record<DriveFolderKey, string>>;

export type DriveFolderEnsureStatus = 'created' | 'reused' | 'recreated';

export interface DriveFolderEnsureDetail {
  key: DriveFolderKey;
  name: string;
  parentKey: DriveFolderKey | null;
  id: string;
  status: DriveFolderEnsureStatus;
}

export interface DriveFolderEnsureResult {
  folderIds: DriveFolderIdMap;
  createdCount: number;
  reusedCount: number;
  recreatedCount: number;
  details: DriveFolderEnsureDetail[];
}

export interface DriveFolderAdapter {
  verifyFolder(params: {
    folderId: string;
    expectedName: string;
    expectedParentId?: string;
    isRoot: boolean;
  }): Promise<boolean>;
  findFolder(params: {
    name: string;
    parentId?: string;
    folderKey: DriveFolderKey;
    isRoot: boolean;
  }): Promise<string | null>;
  createFolder(params: {
    name: string;
    parentId?: string;
    folderKey: DriveFolderKey;
  }): Promise<string>;
}

/**
 * Idempotently ensures the complete DRCK EVENTO Drive folder hierarchy
 * (`PROJECTS`, `MEDIA`, `BACKUPS`, `PLAYLISTS`, `EXPORTS`, `METADATA` + subfolders).
 * Validates cached IDs against name and parent so moved/trashed folders are repaired
 * without creating duplicates.
 */
export async function ensureDriveFolderTree(
  adapter: DriveFolderAdapter,
  existingFolderIds?: DriveFolderIdMap
): Promise<DriveFolderEnsureResult> {
  const folderIds: DriveFolderIdMap = {};
  const details: DriveFolderEnsureDetail[] = [];
  let createdCount = 0;
  let reusedCount = 0;
  let recreatedCount = 0;

  for (const def of DRIVE_FOLDER_TREE) {
    const isRoot = def.parentKey === null;
    const parentId = def.parentKey ? folderIds[def.parentKey] : undefined;
    const candidateId = existingFolderIds?.[def.key];

    if (candidateId) {
      const valid = await adapter.verifyFolder({
        folderId: candidateId,
        expectedName: def.name,
        expectedParentId: parentId,
        isRoot,
      });
      if (valid) {
        folderIds[def.key] = candidateId;
        reusedCount += 1;
        details.push({
          key: def.key,
          name: def.name,
          parentKey: def.parentKey,
          id: candidateId,
          status: 'reused',
        });
        continue;
      }
    }

    const foundId = await adapter.findFolder({
      name: def.name,
      parentId,
      folderKey: def.key,
      isRoot,
    });
    if (foundId) {
      folderIds[def.key] = foundId;
      reusedCount += 1;
      details.push({
        key: def.key,
        name: def.name,
        parentKey: def.parentKey,
        id: foundId,
        status: 'reused',
      });
      continue;
    }

    const newId = await adapter.createFolder({
      name: def.name,
      parentId,
      folderKey: def.key,
    });
    folderIds[def.key] = newId;
    if (candidateId) {
      recreatedCount += 1;
      details.push({
        key: def.key,
        name: def.name,
        parentKey: def.parentKey,
        id: newId,
        status: 'recreated',
      });
    } else {
      createdCount += 1;
      details.push({
        key: def.key,
        name: def.name,
        parentKey: def.parentKey,
        id: newId,
        status: 'created',
      });
    }
  }

  return { folderIds, createdCount, reusedCount, recreatedCount, details };
}

export type DriveSyncState =
  | 'synced'
  | 'pending'
  | 'uploading'
  | 'conflict'
  | 'error';

export type DriveConflictResolution = 'keep_local' | 'keep_drive' | 'keep_both';

export interface DriveBackupConfig {
  enabled: boolean;
  onSaveProject: boolean;
  intervalMinutes: number;
  includedFolders: DriveFolderKey[];
  includeAudio: boolean;
  includeVideo: boolean;
  includeImages: boolean;
  includeProjects: boolean;
  maxVersions: number;
}

export const DEFAULT_DRIVE_BACKUP_CONFIG: DriveBackupConfig = {
  enabled: false,
  onSaveProject: true,
  intervalMinutes: 30,
  includedFolders: ['projects_dj', 'playlists', 'metadata', 'media_music'],
  includeAudio: true,
  includeVideo: false,
  includeImages: true,
  includeProjects: true,
  maxVersions: 10,
};

export interface DriveSyncRecord {
  localId: string;
  driveFileId: string;
  name: string;
  mimeType: string;
  folderKey: DriveFolderKey;
  sizeBytes: number;
  modifiedAt: string;
  contentHash?: string;
  version: number;
  syncState: DriveSyncState;
  lastBackupAt?: string;
}

export interface LocalSyncItem {
  localId: string;
  name: string;
  mimeType: string;
  folderKey: DriveFolderKey;
  sizeBytes: number;
  modifiedAt: string;
  contentHash?: string;
  version?: number;
}

export interface RemoteDriveFileItem {
  driveFileId: string;
  name: string;
  mimeType: string;
  folderKey?: DriveFolderKey;
  sizeBytes: number;
  modifiedAt: string;
  md5Checksum?: string;
  contentHash?: string;
  localId?: string;
  version?: number;
  parents?: string[];
  appProperties?: Record<string, string>;
}

export interface DriveConflictItem {
  localId: string;
  driveFileId: string;
  name: string;
  folderKey: DriveFolderKey;
  local: LocalSyncItem;
  remote: RemoteDriveFileItem;
  reason: string;
}

export interface DriveSyncPlan {
  toUploadNew: LocalSyncItem[];
  toUploadUpdate: Array<{ local: LocalSyncItem; driveFileId: string }>;
  toDownloadNew: RemoteDriveFileItem[];
  toDownloadUpdate: Array<{ remote: RemoteDriveFileItem; localId: string }>;
  conflicts: DriveConflictItem[];
  unchangedCount: number;
}

export interface DriveBackupEntry {
  id: string;
  driveFileId: string;
  name: string;
  kind: 'automatic' | 'manual';
  sizeBytes: number;
  version: number;
  itemCount: number;
  contentHash?: string;
  createdAt: string;
}

const AUDIO_EXT_RE = /\.(mp3|wav|flac|aac|m4a|ogg|opus|aiff|aif)$/i;
const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v)$/i;
const IMAGE_EXT_RE = /\.(jpg|jpeg|png|webp|gif)$/i;
const PROJECT_EXT_RE = /\.(json|drck|drckproj|m3u|m3u8)$/i;
const ALLOWED_OTHER_EXT_RE = /\.(txt|csv|xml|lrc|srt|pdf|zip)$/i;

/** Escape untrusted strings before inserting them into Google Drive API `q` search clauses. */
export function escapeDriveQueryValue(value: string): string {
  return String(value || '')
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .slice(0, 200);
}

/** Validate whether a file extension/MIME type is accepted by DRCK EVENTO Drive uploads. */
export function isAllowedDriveUploadFile(fileName: string, mimeType: string): boolean {
  const mime = (mimeType || '').toLowerCase();
  if (
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    mime.startsWith('image/') ||
    mime === 'application/json' ||
    mime === 'text/plain' ||
    mime === 'text/csv' ||
    mime === 'application/zip' ||
    mime === 'application/x-zip-compressed' ||
    mime === 'application/pdf' ||
    mime === 'audio/mpegurl' ||
    mime === 'application/x-mpegurl'
  ) {
    return true;
  }
  return (
    AUDIO_EXT_RE.test(fileName) ||
    VIDEO_EXT_RE.test(fileName) ||
    IMAGE_EXT_RE.test(fileName) ||
    PROJECT_EXT_RE.test(fileName) ||
    ALLOWED_OTHER_EXT_RE.test(fileName)
  );
}

/** Classify any file into its target folder key in the DRCK EVENTO Drive hierarchy. */
export function classifyFileToFolderKey(
  mimeType: string,
  fileName: string,
  hint?: DriveFolderKey
): DriveFolderKey {
  if (hint && DRIVE_FOLDER_TREE.some((f) => f.key === hint)) {
    return hint;
  }
  const mime = (mimeType || '').toLowerCase();
  const lower = (fileName || '').toLowerCase();

  if (lower.includes('playlist') && lower.endsWith('.json')) return 'playlists';
  if (lower.endsWith('.drck') || lower.endsWith('.drckproj') || lower.includes('-sesion.json')) {
    return 'projects_dj';
  }
  if (lower.includes('backup') && lower.endsWith('.json')) return 'backups_manual';
  if (mime.startsWith('audio/') || AUDIO_EXT_RE.test(fileName)) return 'media_music';
  if (mime.startsWith('video/') || VIDEO_EXT_RE.test(fileName)) return 'media_videos';
  if (mime.startsWith('image/') || IMAGE_EXT_RE.test(fileName)) return 'media_images';
  if (mime === 'application/json' || PROJECT_EXT_RE.test(fileName)) return 'metadata';
  return 'media_other';
}

/** Deterministic content fingerprint signature (never relies on file name alone). */
export function buildSyncItemSignature(item: {
  sizeBytes: number;
  contentHash?: string;
  md5Checksum?: string;
  modifiedAt?: string;
  mimeType?: string;
}): string {
  const hash = (item.contentHash || item.md5Checksum || '').trim().toLowerCase();
  const size = Math.max(0, Math.round(Number(item.sizeBytes) || 0));
  if (hash) {
    return `h:${hash}|s:${size}`;
  }
  const ts = item.modifiedAt ? new Date(item.modifiedAt).getTime() : 0;
  const bucket = Number.isFinite(ts) ? Math.floor(ts / 1000) : 0;
  return `s:${size}|m:${bucket}|t:${(item.mimeType || '').toLowerCase()}`;
}

/** Detect if a local candidate duplicates an existing Drive file by ID, hash, or exact checksum+size. */
export function findDuplicateDriveFile(
  candidate: LocalSyncItem,
  remoteFiles: RemoteDriveFileItem[]
): RemoteDriveFileItem | null {
  for (const rf of remoteFiles) {
    if (rf.localId && rf.localId === candidate.localId) {
      return rf;
    }
    if (candidate.contentHash && rf.contentHash && candidate.contentHash === rf.contentHash) {
      return rf;
    }
    if (
      candidate.contentHash &&
      rf.md5Checksum &&
      candidate.contentHash.toLowerCase() === rf.md5Checksum.toLowerCase() &&
      rf.sizeBytes === candidate.sizeBytes
    ) {
      return rf;
    }
  }
  return null;
}

/** Parse ISO timestamp safely to ms (0 if invalid). */
function toMs(iso: string | undefined): number {
  if (!iso) return 0;
  const n = new Date(iso).getTime();
  return Number.isFinite(n) ? n : 0;
}

/**
 * Compute a safe bidirectional Local <-> Drive sync plan.
 * Never overwrites a file modified on both sides — reports it in `conflicts`.
 */
export function computeDriveSyncPlan(
  localItems: LocalSyncItem[],
  remoteItems: RemoteDriveFileItem[],
  lastSyncedRecords: DriveSyncRecord[]
): DriveSyncPlan {
  const syncByLocalId = new Map<string, DriveSyncRecord>();
  const syncByDriveId = new Map<string, DriveSyncRecord>();
  for (const rec of lastSyncedRecords) {
    syncByLocalId.set(rec.localId, rec);
    if (rec.driveFileId) syncByDriveId.set(rec.driveFileId, rec);
  }

  const remoteByLocalId = new Map<string, RemoteDriveFileItem>();
  const remoteByDriveId = new Map<string, RemoteDriveFileItem>();
  for (const r of remoteItems) {
    remoteByDriveId.set(r.driveFileId, r);
    if (r.localId) remoteByLocalId.set(r.localId, r);
  }

  const matchedDriveIds = new Set<string>();
  const toUploadNew: LocalSyncItem[] = [];
  const toUploadUpdate: Array<{ local: LocalSyncItem; driveFileId: string }> = [];
  const toDownloadNew: RemoteDriveFileItem[] = [];
  const toDownloadUpdate: Array<{ remote: RemoteDriveFileItem; localId: string }> = [];
  const conflicts: DriveConflictItem[] = [];
  let unchangedCount = 0;

  for (const local of localItems) {
    const prevRec = syncByLocalId.get(local.localId);
    let remote =
      (prevRec?.driveFileId ? remoteByDriveId.get(prevRec.driveFileId) : undefined) ||
      remoteByLocalId.get(local.localId);

    if (!remote) {
      const dup = findDuplicateDriveFile(local, remoteItems);
      if (dup && !matchedDriveIds.has(dup.driveFileId)) {
        remote = dup;
      }
    }

    if (!remote) {
      toUploadNew.push(local);
      continue;
    }

    matchedDriveIds.add(remote.driveFileId);

    const localSig = buildSyncItemSignature(local);
    const remoteSig = buildSyncItemSignature(remote);
    const hashEqual =
      Boolean(local.contentHash) &&
      (local.contentHash === remote.contentHash || local.contentHash === remote.md5Checksum);

    if (hashEqual || localSig === remoteSig) {
      unchangedCount += 1;
      continue;
    }

    const baseHash = prevRec?.contentHash;
    const baseMs = toMs(prevRec?.modifiedAt);
    const localMs = toMs(local.modifiedAt);
    const remoteMs = toMs(remote.modifiedAt);

    const localChanged = prevRec
      ? baseHash && local.contentHash
        ? local.contentHash !== baseHash
        : localMs > baseMs + 1500 || local.sizeBytes !== prevRec.sizeBytes
      : true;

    const remoteChanged = prevRec
      ? baseHash && remote.contentHash
        ? remote.contentHash !== baseHash
        : remoteMs > baseMs + 1500 || remote.sizeBytes !== prevRec.sizeBytes
      : true;

    if (localChanged && remoteChanged) {
      conflicts.push({
        localId: local.localId,
        driveFileId: remote.driveFileId,
        name: local.name,
        folderKey: local.folderKey,
        local,
        remote,
        reason: 'Modificado tanto localmente como en Google Drive desde la última sincronización.',
      });
    } else if (localChanged) {
      toUploadUpdate.push({ local, driveFileId: remote.driveFileId });
    } else if (remoteChanged) {
      toDownloadUpdate.push({ remote, localId: local.localId });
    } else {
      unchangedCount += 1;
    }
  }

  for (const remote of remoteItems) {
    if (matchedDriveIds.has(remote.driveFileId)) continue;
    const prevRec = syncByDriveId.get(remote.driveFileId);
    if (prevRec && localItems.some((l) => l.localId === prevRec.localId)) continue;
    toDownloadNew.push(remote);
  }

  return {
    toUploadNew,
    toUploadUpdate,
    toDownloadNew,
    toDownloadUpdate,
    conflicts,
    unchangedCount,
  };
}

/** Generate a non-destructive copy name when keeping both conflicting versions. */
export function buildConflictCopyName(fileName: string, source: 'local' | 'drive'): string {
  const suffix = source === 'local' ? ' (copia local)' : ' (copia Drive)';
  const dot = fileName.lastIndexOf('.');
  if (dot > 0) {
    return `${fileName.slice(0, dot)}${suffix}${fileName.slice(dot)}`;
  }
  return `${fileName}${suffix}`;
}

export function resolveConflictAction(
  conflict: DriveConflictItem,
  strategy: DriveConflictResolution
): {
  action: 'upload_overwrite' | 'download_overwrite' | 'keep_both';
  copyName?: string;
} {
  if (strategy === 'keep_local') {
    return { action: 'upload_overwrite' };
  }
  if (strategy === 'keep_drive') {
    return { action: 'download_overwrite' };
  }
  return {
    action: 'keep_both',
    copyName: buildConflictCopyName(conflict.name, 'local'),
  };
}

/** Select oldest backups exceeding `maxVersions` for cleanup (always keeps newest). */
export function selectBackupsToPrune(
  backups: DriveBackupEntry[],
  maxVersions: number
): DriveBackupEntry[] {
  const keep = Math.max(1, Math.min(100, Math.round(maxVersions || 10)));
  const sorted = [...backups].sort((a, b) => toMs(b.createdAt) - toMs(a.createdAt));
  return sorted.slice(keep);
}

/** Check whether an automatic backup should trigger now (skips when disabled or nothing changed). */
export function shouldTriggerAutoBackup(params: {
  config: DriveBackupConfig;
  lastBackupAt?: string | null;
  nowMs?: number;
  hasChanges: boolean;
}): boolean {
  const { config, lastBackupAt, hasChanges } = params;
  if (!config.enabled || !hasChanges) return false;
  const intervalMs = Math.max(5, Math.min(1440, config.intervalMinutes || 30)) * 60_000;
  const lastMs = toMs(lastBackupAt || undefined);
  const now = params.nowMs ?? Date.now();
  return lastMs === 0 || now - lastMs >= intervalMs;
}

/** Compute SHA-256 hex digest using Web Crypto (works in modern browsers & Node 20+). */
export async function computeSha256Hex(data: ArrayBuffer | Uint8Array | string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) return '';
  let buffer: BufferSource;
  if (typeof data === 'string') {
    buffer = new TextEncoder().encode(data);
  } else if (data instanceof Uint8Array) {
    buffer = new Uint8Array(data);
  } else {
    buffer = data;
  }
  const digest = await subtle.digest('SHA-256', buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function formatStorageBytes(bytes: number | undefined | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
