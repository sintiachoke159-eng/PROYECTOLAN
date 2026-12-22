import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../firebase';
import {
  DEFAULT_DRIVE_BACKUP_CONFIG,
  DRIVE_FOLDER_TREE,
  type DriveBackupConfig,
  type DriveBackupEntry,
  type DriveFolderEnsureResult,
  type DriveFolderIdMap,
  type DriveFolderKey,
  type DriveSyncRecord,
  type DriveSyncState,
  type RemoteDriveFileItem,
} from './driveSyncEngine';
import { emitDrivePanelEvent } from './drivePanelEvents';
import { isAllowedEmail } from './accessAllowlist';
import { ensureCloudUserProfile } from './cloudSyncService';

// Shared ~12s in-memory listing cache & in-flight deduplication to prevent 429/userRateLimitExceeded
const LIST_CACHE_TTL_MS = 12_000;
interface ListCacheEntry {
  expiresAt: number;
  data: { files: DriveRawFile[]; nextPageToken?: string };
}
const listFilesCache = new Map<string, ListCacheEntry>();
const inFlightListRequests = new Map<string, Promise<{ files: DriveRawFile[]; nextPageToken?: string }>>();
const inFlightEnsureFolders = new Map<string, Promise<DriveFolderEnsureResult>>();
const inFlightCreateFolder = new Map<string, Promise<{ id: string; name: string; reused: boolean }>>();

export function invalidateDriveCache(scope: 'music' | 'backups' | 'folders' | 'all' = 'all'): void {
  if (scope === 'all' || scope === 'music' || scope === 'backups') {
    listFilesCache.clear();
  }
  emitDrivePanelEvent('cache_invalidated', { scope });
}

// Persist the short-lived OAuth Drive/Workspace token in browser localStorage (scoped to Firebase uid)
// so closing/reopening the browser keeps the session active until Google's expiry or explicit disconnect.
// NEVER stored in Firestore or sent anywhere except Google's Bearer Authorization header.
const DRIVE_OAUTH_SESSION_KEY = 'drck_drive_oauth_session_v1';

interface StoredDriveOAuthSession {
  uid: string;
  email?: string;
  accessToken: string | null;
  expiresAt: number;
  hasWorkspaceScopes?: boolean;
  rememberedConnected: boolean;
}

export interface RestoredDriveSession {
  token: string | null;
  email?: string;
  expiresAt: number;
  hasWorkspaceScopes: boolean;
  rememberedConnected: boolean;
  expired: boolean;
}

let inMemoryDriveAccessToken: string | null = null;
let inMemoryDriveTokenExpiresAt = 0;
let inMemoryHasWorkspaceScopes = false;

function readStoredDriveSession(): StoredDriveOAuthSession | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(DRIVE_OAUTH_SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDriveOAuthSession>;
    if (typeof parsed.uid !== 'string' || !parsed.uid) return null;
    return {
      uid: parsed.uid,
      email: typeof parsed.email === 'string' ? parsed.email : undefined,
      accessToken: typeof parsed.accessToken === 'string' && parsed.accessToken ? parsed.accessToken : null,
      expiresAt: Number.isFinite(Number(parsed.expiresAt)) ? Number(parsed.expiresAt) : 0,
      hasWorkspaceScopes: Boolean(parsed.hasWorkspaceScopes),
      rememberedConnected: Boolean(parsed.rememberedConnected),
    };
  } catch {
    return null;
  }
}

function writeStoredDriveSession(session: StoredDriveOAuthSession | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!session) {
      window.localStorage.removeItem(DRIVE_OAUTH_SESSION_KEY);
    } else {
      window.localStorage.setItem(DRIVE_OAUTH_SESSION_KEY, JSON.stringify(session));
    }
  } catch {
    // ignore storage quota errors
  }
}

export const INDEPENDENT_DRIVE_UID = '__gis_independent__';

export function setInMemoryDriveAccessToken(
  token: string | null,
  expiresInSec = 3500,
  opts?: { uid?: string; email?: string; hasWorkspaceScopes?: boolean; independent?: boolean }
): void {
  if (!token) {
    inMemoryDriveAccessToken = null;
    inMemoryDriveTokenExpiresAt = 0;
    inMemoryHasWorkspaceScopes = false;
    writeStoredDriveSession(null);
    return;
  }
  const expiresAt = Date.now() + Math.max(60, expiresInSec) * 1000;
  inMemoryDriveAccessToken = token;
  inMemoryDriveTokenExpiresAt = expiresAt;
  if (typeof opts?.hasWorkspaceScopes === 'boolean') {
    inMemoryHasWorkspaceScopes = opts.hasWorkspaceScopes;
  }
  const uid =
    opts?.uid || auth.currentUser?.uid || (opts?.independent ? INDEPENDENT_DRIVE_UID : '');
  if (uid) {
    writeStoredDriveSession({
      uid,
      email: opts?.email || auth.currentUser?.email || undefined,
      accessToken: token,
      expiresAt,
      hasWorkspaceScopes: inMemoryHasWorkspaceScopes,
      rememberedConnected: true,
    });
  }
}

export function getInMemoryDriveAccessToken(): string | null {
  if (!inMemoryDriveAccessToken) {
    const uid = auth.currentUser?.uid;
    const stored = readStoredDriveSession();
    const matchesCurrent =
      stored &&
      ((uid && stored.uid === uid) || (!uid && stored.uid === INDEPENDENT_DRIVE_UID));
    if (
      matchesCurrent &&
      stored.accessToken &&
      stored.expiresAt > 0 &&
      Date.now() < stored.expiresAt - 15_000
    ) {
      inMemoryDriveAccessToken = stored.accessToken;
      inMemoryDriveTokenExpiresAt = stored.expiresAt;
      inMemoryHasWorkspaceScopes = Boolean(stored.hasWorkspaceScopes);
    }
  }
  if (!inMemoryDriveAccessToken) return null;
  if (inMemoryDriveTokenExpiresAt > 0 && Date.now() >= inMemoryDriveTokenExpiresAt - 15_000) {
    return null;
  }
  return inMemoryDriveAccessToken;
}

export function getStoredWorkspaceScopesFlag(): boolean {
  if (inMemoryHasWorkspaceScopes && Boolean(getInMemoryDriveAccessToken())) {
    return true;
  }
  const uid = auth.currentUser?.uid;
  if (!uid) return false;
  const stored = readStoredDriveSession();
  return Boolean(
    stored &&
      stored.uid === uid &&
      stored.accessToken &&
      stored.hasWorkspaceScopes &&
      stored.expiresAt > 0 &&
      Date.now() < stored.expiresAt - 15_000
  );
}

export function restoreDriveAccessTokenForUser(uid: string): RestoredDriveSession | null {
  if (!uid) return null;
  const stored = readStoredDriveSession();
  if (!stored) return null;
  if (stored.uid !== uid && stored.uid !== INDEPENDENT_DRIVE_UID) {
    // Different signed-in user: drop previous user's token immediately.
    writeStoredDriveSession(null);
    return null;
  }
  const hasValidToken = Boolean(
    stored.accessToken && stored.expiresAt > 0 && Date.now() < stored.expiresAt - 15_000
  );
  if (hasValidToken && stored.accessToken) {
    inMemoryDriveAccessToken = stored.accessToken;
    inMemoryDriveTokenExpiresAt = stored.expiresAt;
    inMemoryHasWorkspaceScopes = Boolean(stored.hasWorkspaceScopes);
    return {
      token: stored.accessToken,
      email: stored.email,
      expiresAt: stored.expiresAt,
      hasWorkspaceScopes: Boolean(stored.hasWorkspaceScopes),
      rememberedConnected: true,
      expired: false,
    };
  }
  inMemoryDriveAccessToken = null;
  inMemoryDriveTokenExpiresAt = 0;
  inMemoryHasWorkspaceScopes = false;
  if (stored.rememberedConnected) {
    return {
      token: null,
      email: stored.email,
      expiresAt: stored.expiresAt,
      hasWorkspaceScopes: false,
      rememberedConnected: true,
      expired: true,
    };
  }
  writeStoredDriveSession(null);
  return null;
}

export function restoreIndependentDriveAccessToken(): RestoredDriveSession | null {
  return restoreDriveAccessTokenForUser(INDEPENDENT_DRIVE_UID);
}

export function clearInMemoryDriveAccessToken(opts?: { clearStoredSession?: boolean }): void {
  const clearStored = opts?.clearStoredSession !== false;
  inMemoryDriveAccessToken = null;
  inMemoryDriveTokenExpiresAt = 0;
  inMemoryHasWorkspaceScopes = false;
  if (clearStored) {
    writeStoredDriveSession(null);
    return;
  }
  const existing = readStoredDriveSession();
  if (existing?.rememberedConnected) {
    writeStoredDriveSession({
      ...existing,
      accessToken: null,
      expiresAt: 0,
      hasWorkspaceScopes: false,
      rememberedConnected: true,
    });
  } else {
    writeStoredDriveSession(null);
  }
}

export class DriveApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'DriveApiError';
    this.status = status;
    this.code = code;
  }
}

export interface DriveAccountStatus {
  connected: boolean;
  firebaseEmail?: string;
  user?: {
    displayName?: string;
    emailAddress?: string;
    photoLink?: string;
  };
  storageQuota?: {
    limit?: string;
    usage?: string;
    usageInDrive?: string;
    usageInDriveTrash?: string;
  };
}

export interface DriveRawFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  md5Checksum?: string;
  version?: string;
  parents?: string[];
  appProperties?: Record<string, string>;
  webViewLink?: string;
}

export interface DriveRevisionInfo {
  id: string;
  modifiedTime?: string;
  size?: string;
  originalFilename?: string;
  md5Checksum?: string;
  keepForever?: boolean;
  lastModifyingUser?: {
    displayName?: string;
    emailAddress?: string;
  };
}

export interface DriveStoredConfig {
  folderIds: DriveFolderIdMap;
  accountEmail?: string;
  backup: DriveBackupConfig;
  lastBackupAt?: string;
  lastSyncAt?: string;
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) {
    throw new DriveApiError(401, 'FIREBASE_AUTH_REQUIRED', 'Inicia sesión con Google en DRCK EVENTO.');
  }
  const driveToken = getInMemoryDriveAccessToken();
  if (!driveToken) {
    throw new DriveApiError(401, 'DRIVE_TOKEN_REQUIRED', 'Conecta tu cuenta de Google Drive para continuar.');
  }
  const firebaseIdToken = await user.getIdToken();
  return {
    Authorization: `Bearer ${driveToken}`,
    'X-Firebase-Id-Token': firebaseIdToken,
  };
}

const DEFAULT_REQUEST_TIMEOUT_MS = 25_000;
const CHUNK_TIMEOUT_MS = 45_000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  externalSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(new DOMException('Tiempo de espera agotado.', 'TimeoutError')), timeoutMs);
  const onExternalAbort = () => controller.abort(externalSignal?.reason);
  if (externalSignal) {
    if (externalSignal.aborted) {
      window.clearTimeout(timer);
      throw externalSignal.reason instanceof Error
        ? externalSignal.reason
        : new DOMException('Operación cancelada.', 'AbortError');
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function isTransientNetworkError(err: unknown): boolean {
  if (err instanceof TypeError) return true;
  if (err instanceof DOMException && err.name === 'TimeoutError') return true;
  return false;
}

async function driveProxyRequest<T>(
  path: string,
  init: RequestInit = {}
): Promise<T> {
  const authHeaders = await buildAuthHeaders();
  const headers: Record<string, string> = {
    ...authHeaders,
    ...(init.headers as Record<string, string> | undefined),
  };
  if (init.body && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  const method = (init.method || 'GET').toUpperCase();
  const maxAttempts = method === 'GET' ? 3 : 2;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const res = await fetchWithTimeout(
        `/api/drive${path}`,
        { ...init, headers },
        DEFAULT_REQUEST_TIMEOUT_MS,
        init.signal ?? undefined
      );

      if (!res.ok) {
        if ((res.status === 429 || res.status >= 502) && attempt < maxAttempts) {
          await sleep(Math.min(3000, 350 * Math.pow(2, attempt - 1)));
          continue;
        }
        let status = res.status;
        let code = 'DRIVE_ERROR';
        let message = 'No se pudo completar la operación en Google Drive.';
        try {
          const parsed = (await res.json()) as {
            error?: { status?: number; code?: string; message?: string };
          };
          if (parsed.error) {
            status = parsed.error.status || status;
            code = parsed.error.code || code;
            message = parsed.error.message || message;
          }
        } catch {
          // keep default message
        }
        if (code === 'DRIVE_AUTH_EXPIRED' || code === 'DRIVE_TOKEN_REQUIRED') {
          clearInMemoryDriveAccessToken({ clearStoredSession: false });
          emitDrivePanelEvent('auth_expired', { message });
        }
        throw new DriveApiError(status, code, message);
      }

      return (await res.json()) as T;
    } catch (err) {
      if (err instanceof DriveApiError) throw err;
      if (err instanceof DOMException && err.name === 'AbortError' && init.signal?.aborted) {
        throw err;
      }
      lastErr = err;
      if (isTransientNetworkError(err) && attempt < maxAttempts) {
        await sleep(Math.min(3000, 350 * Math.pow(2, attempt - 1)));
        continue;
      }
      if (err instanceof DOMException && err.name === 'TimeoutError') {
        throw new DriveApiError(504, 'DRIVE_TIMEOUT', 'La conexión con Google Drive tardó demasiado. Verifica tu internet e inténtalo de nuevo.');
      }
      throw new DriveApiError(
        503,
        'DRIVE_NETWORK_ERROR',
        err instanceof Error && err.message ? err.message : 'Error de conexión con Google Drive.'
      );
    }
  }

  throw lastErr instanceof Error
    ? lastErr
    : new DriveApiError(503, 'DRIVE_NETWORK_ERROR', 'Error de conexión con Google Drive.');
}

export async function getDriveStatus(): Promise<DriveAccountStatus> {
  return driveProxyRequest<DriveAccountStatus>('/status');
}

export async function ensureDriveFolders(
  existingFolderIds?: DriveFolderIdMap
): Promise<DriveFolderEnsureResult> {
  const uid = auth.currentUser?.uid || 'anon';
  const lockKey = `${uid}:${Object.keys(existingFolderIds || {}).sort().join(',')}`;
  const active = inFlightEnsureFolders.get(lockKey);
  if (active) return active;

  const promise = driveProxyRequest<DriveFolderEnsureResult>('/folders/ensure', {
    method: 'POST',
    body: JSON.stringify({ existingFolderIds: existingFolderIds || {} }),
  }).finally(() => {
    inFlightEnsureFolders.delete(lockKey);
  });
  inFlightEnsureFolders.set(lockKey, promise);
  return promise;
}

export async function createDriveSubfolder(
  name: string,
  parentId: string
): Promise<{ id: string; name: string; reused: boolean }> {
  const lockKey = `${parentId}:${name.trim().toLowerCase()}`;
  const active = inFlightCreateFolder.get(lockKey);
  if (active) return active;

  const promise = driveProxyRequest<{ id: string; name: string; reused: boolean }>('/folders', {
    method: 'POST',
    body: JSON.stringify({ name, parentId }),
  }).then((res) => {
    invalidateDriveCache('folders');
    return res;
  }).finally(() => {
    inFlightCreateFolder.delete(lockKey);
  });
  inFlightCreateFolder.set(lockKey, promise);
  return promise;
}

export async function listDriveFiles(params?: {
  folderId?: string;
  mimeType?: string;
  pageToken?: string;
  pageSize?: number;
  forceRefresh?: boolean;
}): Promise<{ files: DriveRawFile[]; nextPageToken?: string }> {
  const qs = new URLSearchParams();
  if (params?.folderId) qs.set('folderId', params.folderId);
  if (params?.mimeType) qs.set('mimeType', params.mimeType);
  if (params?.pageToken) qs.set('pageToken', params.pageToken);
  if (params?.pageSize) qs.set('pageSize', String(params.pageSize));
  const queryStr = qs.toString();
  const cacheKey = `${auth.currentUser?.uid || 'anon'}:${queryStr}`;

  if (!params?.forceRefresh) {
    const cached = listFilesCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
  }

  const inFlight = inFlightListRequests.get(cacheKey);
  if (inFlight && !params?.forceRefresh) {
    return inFlight;
  }

  const promise = driveProxyRequest<{ files?: DriveRawFile[]; nextPageToken?: string }>(
    `/files${queryStr ? `?${queryStr}` : ''}`
  ).then((data) => {
    const result = { files: data.files || [], nextPageToken: data.nextPageToken };
    listFilesCache.set(cacheKey, { expiresAt: Date.now() + LIST_CACHE_TTL_MS, data: result });
    return result;
  }).finally(() => {
    inFlightListRequests.delete(cacheKey);
  });

  inFlightListRequests.set(cacheKey, promise);
  return promise;
}

export async function getDriveFileMetadata(fileId: string): Promise<DriveRawFile> {
  return driveProxyRequest<DriveRawFile>(`/files/${encodeURIComponent(fileId)}/metadata`);
}

export async function getDriveFileRevisions(fileId: string): Promise<DriveRevisionInfo[]> {
  const data = await driveProxyRequest<{ revisions?: DriveRevisionInfo[] }>(
    `/files/${encodeURIComponent(fileId)}/revisions`
  );
  return data.revisions || [];
}

export async function deleteDriveFile(fileId: string, permanent = false): Promise<void> {
  await driveProxyRequest(`/files/${encodeURIComponent(fileId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  });
  invalidateDriveCache('all');
  emitDrivePanelEvent('drive_files_changed', {});
}

export async function downloadDriveFileBlob(
  fileId: string,
  fileName: string,
  onProgress?: (loadedBytes: number, totalBytes: number) => void,
  signal?: AbortSignal
): Promise<Blob> {
  const authHeaders = await buildAuthHeaders();
  const qs = new URLSearchParams({ name: fileName });
  const url = `/api/drive/files/${encodeURIComponent(fileId)}/download?${qs.toString()}`;
  let res: Response | null = null;
  let lastErr: unknown;

  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      res = await fetchWithTimeout(
        url,
        { headers: authHeaders, signal },
        CHUNK_TIMEOUT_MS,
        signal
      );
      if (!res.ok && (res.status === 429 || res.status >= 502) && attempt < 2) {
        await sleep(500);
        continue;
      }
      break;
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError' && signal?.aborted) throw err;
      lastErr = err;
      if (isTransientNetworkError(err) && attempt < 2) {
        await sleep(500);
        continue;
      }
      throw new DriveApiError(
        504,
        'DRIVE_DOWNLOAD_ERROR',
        err instanceof Error ? err.message : 'La descarga tardó demasiado.'
      );
    }
  }

  if (!res) {
    throw lastErr instanceof Error
      ? lastErr
      : new DriveApiError(502, 'DRIVE_DOWNLOAD_ERROR', 'No se pudo descargar el archivo desde Google Drive.');
  }

  if (!res.ok) {
    let message = 'No se pudo descargar el archivo desde Google Drive.';
    try {
      const parsed = (await res.json()) as { error?: { message?: string } };
      if (parsed.error?.message) message = parsed.error.message;
    } catch {
      // ignore
    }
    throw new DriveApiError(res.status, 'DRIVE_DOWNLOAD_ERROR', message);
  }

  const totalBytes = Number(res.headers.get('content-length') || '0') || 0;
  const contentType = res.headers.get('content-type') || 'application/octet-stream';

  if (!res.body || !onProgress) {
    const blob = await res.blob();
    onProgress?.(blob.size, blob.size);
    return blob;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let loaded = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      loaded += value.byteLength;
      onProgress(loaded, totalBytes);
    }
  }
  return new Blob(chunks as BlobPart[], { type: contentType });
}

export async function uploadDriveSmallFile(params: {
  name: string;
  mimeType: string;
  parentId?: string;
  contentText?: string;
  contentBase64?: string;
  updateFileId?: string;
  appProperties?: Record<string, string>;
}): Promise<DriveRawFile> {
  const uploaded = await driveProxyRequest<DriveRawFile>('/files/upload', {
    method: 'POST',
    body: JSON.stringify(params),
  });
  invalidateDriveCache('all');
  emitDrivePanelEvent('drive_files_changed', { folderKey: params.appProperties?.folderKey });
  return uploaded;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Direct browser-to-Google-Drive resumable chunked upload (ideal for large audio/video files).
 * Supports byte-level progress, pause/resume, cancel via AbortController, and retry with backoff.
 */
export async function uploadDriveResumableFile(params: {
  blob: Blob;
  name: string;
  mimeType: string;
  parentId?: string;
  updateFileId?: string;
  appProperties?: Record<string, string>;
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
  signal?: AbortSignal;
  isPaused?: () => boolean;
  existingUploadUrl?: string;
  onSessionUrl?: (uploadUrl: string) => void;
}): Promise<DriveRawFile> {
  const { blob, name, mimeType, parentId, updateFileId, appProperties, onProgress, signal, isPaused } = params;
  const totalBytes = blob.size;
  const CHUNK_SIZE = 4 * 1024 * 1024; // 4 MB chunks (multiple of 256 KB per Google Drive spec)

  let uploadUrl = params.existingUploadUrl || '';
  if (!uploadUrl) {
    const session = await driveProxyRequest<{ uploadUrl: string }>('/files/resumable-session', {
      method: 'POST',
      body: JSON.stringify({
        name,
        mimeType,
        parentId,
        updateFileId,
        sizeBytes: totalBytes,
        appProperties,
      }),
    });
    uploadUrl = session.uploadUrl;
    params.onSessionUrl?.(uploadUrl);
  }

  let offset = 0;

  while (offset < totalBytes || totalBytes === 0) {
    if (signal?.aborted) {
      throw new DOMException('Carga cancelada.', 'AbortError');
    }
    while (isPaused?.()) {
      if (signal?.aborted) {
        throw new DOMException('Carga cancelada.', 'AbortError');
      }
      await sleep(250);
    }

    const end = Math.min(totalBytes, offset + CHUNK_SIZE);
    const chunk = totalBytes === 0 ? blob : blob.slice(offset, end);
    const contentRange =
      totalBytes === 0 ? 'bytes */0' : `bytes ${offset}-${end - 1}/${totalBytes}`;

    let sent = false;
    let lastError: unknown;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      if (signal?.aborted) throw new DOMException('Carga cancelada.', 'AbortError');
      try {
        const res = await fetchWithTimeout(
          uploadUrl,
          {
            method: 'PUT',
            headers: {
              'Content-Type': mimeType || 'application/octet-stream',
              'Content-Range': contentRange,
            },
            body: chunk,
            signal,
          },
          CHUNK_TIMEOUT_MS,
          signal
        );

        if (res.status === 200 || res.status === 201) {
          onProgress?.(totalBytes, totalBytes);
          const created = (await res.json()) as DriveRawFile;
          invalidateDriveCache('all');
          emitDrivePanelEvent('drive_files_changed', { folderKey: appProperties?.folderKey });
          return created;
        }

        if (res.status === 308) {
          const rangeHeader = res.headers.get('Range');
          if (rangeHeader) {
            const m = rangeHeader.match(/bytes=0-(\d+)/);
            if (m) {
              offset = Number(m[1]) + 1;
            } else {
              offset = end;
            }
          } else {
            offset = end;
          }
          onProgress?.(Math.min(offset, totalBytes), totalBytes);
          sent = true;
          break;
        }

        if (res.status === 429 || res.status >= 500) {
          lastError = new DriveApiError(res.status, 'DRIVE_CHUNK_RETRY', 'Error temporal al subir fragmento.');
          await sleep(Math.min(3500, 400 * Math.pow(2, attempt - 1)));
          continue;
        }

        if (res.status === 401) {
          clearInMemoryDriveAccessToken({ clearStoredSession: false });
          emitDrivePanelEvent('auth_expired', { message: 'La sesión de Google Drive caducó durante la carga.' });
        }
        throw new DriveApiError(
          res.status,
          res.status === 401 ? 'DRIVE_AUTH_EXPIRED' : 'DRIVE_UPLOAD_FAILED',
          res.status === 401
            ? 'La sesión de Google Drive caducó durante la carga.'
            : `Google Drive rechazó la carga (HTTP ${res.status}).`
        );
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') throw err;
        lastError = err;
        if (err instanceof DriveApiError && err.status < 500 && err.status !== 429) throw err;
        if (attempt < 3) await sleep(Math.min(3500, 400 * Math.pow(2, attempt - 1)));
      }
    }

    if (!sent) {
      throw lastError instanceof Error
        ? lastError
        : new DriveApiError(502, 'DRIVE_UPLOAD_FAILED', 'No se pudo completar la carga en Google Drive.');
    }

    if (totalBytes === 0) break;
  }

  throw new DriveApiError(502, 'DRIVE_UPLOAD_INCOMPLETE', 'La carga terminó sin respuesta final de Google Drive.');
}

export async function listDriveFilesInSingleFolder(
  folderKey: DriveFolderKey,
  folderId: string
): Promise<RemoteDriveFileItem[]> {
  const results: RemoteDriveFileItem[] = [];
  const seenIds = new Set<string>();
  let pageToken: string | undefined;
  do {
    const page = await listDriveFiles({ folderId, pageToken, pageSize: 100 });
    for (const f of page.files) {
      if (f.mimeType === 'application/vnd.google-apps.folder') continue;
      if (seenIds.has(f.id)) continue;
      seenIds.add(f.id);
      results.push({
        driveFileId: f.id,
        name: f.name,
        mimeType: f.mimeType,
        folderKey: (f.appProperties?.folderKey as DriveFolderKey) || folderKey,
        sizeBytes: Number(f.size || '0') || 0,
        modifiedAt: f.modifiedTime || new Date(0).toISOString(),
        md5Checksum: f.md5Checksum,
        contentHash: f.appProperties?.contentHash,
        localId: f.appProperties?.localId,
        version: Number(f.version || '1') || 1,
        parents: f.parents,
        appProperties: f.appProperties,
      });
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return results;
}

export async function listAllDriveFilesInFolderTree(
  folderIds: DriveFolderIdMap
): Promise<RemoteDriveFileItem[]> {
  const results: RemoteDriveFileItem[] = [];
  const seenIds = new Set<string>();
  const leafKeys = DRIVE_FOLDER_TREE.filter((f) => f.key !== 'root').map((f) => f.key);

  const fetchFolder = async (folderKey: DriveFolderKey, folderId: string) => {
    const items = await listDriveFilesInSingleFolder(folderKey, folderId);
    for (const item of items) {
      if (seenIds.has(item.driveFileId)) continue;
      seenIds.add(item.driveFileId);
      results.push(item);
    }
  };

  // Query folders in batches of 4 to balance speed and Drive rate limits
  for (let i = 0; i < leafKeys.length; i += 4) {
    const batch = leafKeys.slice(i, i + 4);
    await Promise.all(
      batch.map((key) => {
        const id = folderIds[key];
        return id ? fetchFolder(key, id) : Promise.resolve();
      })
    );
  }

  return results;
}

// ============================================================
// Firestore metadata helpers (NO blobs, NO OAuth tokens ever!)
// ============================================================

function requireSignedInUid(): string | null {
  const user = auth.currentUser;
  if (!user || !user.emailVerified || !isAllowedEmail(user.email)) return null;
  return user.uid;
}

export function safeSyncRecordDocId(localId: string): string {
  return localId.replace(/[^a-zA-Z0-9_:-]/g, '_').slice(0, 128);
}

async function runWithFreshIdToken<T>(fn: () => Promise<T>): Promise<T> {
  const user = auth.currentUser;
  if (user) {
    await user.getIdToken();
  }
  try {
    return await fn();
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code)
        : '';
    if (code === 'permission-denied' && user) {
      await user.getIdToken(true);
      return await fn();
    }
    throw err;
  }
}

export async function loadDriveConfig(): Promise<DriveStoredConfig | null> {
  const uid = requireSignedInUid();
  if (!uid) return null;
  const path = `users/${uid}/driveConfig/default`;
  try {
    const snap = await runWithFreshIdToken(() =>
      getDoc(doc(db, 'users', uid, 'driveConfig', 'default'))
    );
    if (!snap.exists()) return null;
    const d = snap.data() as Record<string, unknown>;
    return {
      folderIds:
        d.folderIds && typeof d.folderIds === 'object'
          ? (d.folderIds as DriveFolderIdMap)
          : {},
      accountEmail: typeof d.accountEmail === 'string' ? d.accountEmail : undefined,
      backup: {
        enabled: Boolean(d.autoBackupEnabled),
        onSaveProject: d.onSaveProject !== false,
        intervalMinutes:
          typeof d.intervalMinutes === 'number' && Number.isFinite(d.intervalMinutes)
            ? Math.max(5, Math.min(1440, Math.round(d.intervalMinutes)))
            : DEFAULT_DRIVE_BACKUP_CONFIG.intervalMinutes,
        includedFolders: Array.isArray(d.includedFolders)
          ? (d.includedFolders.filter((v): v is DriveFolderKey => typeof v === 'string') as DriveFolderKey[])
          : [...DEFAULT_DRIVE_BACKUP_CONFIG.includedFolders],
        includeAudio: d.includeAudio !== false,
        includeVideo: Boolean(d.includeVideo),
        includeImages: d.includeImages !== false,
        includeProjects: d.includeProjects !== false,
        maxVersions:
          typeof d.maxVersions === 'number' && Number.isFinite(d.maxVersions)
            ? Math.max(1, Math.min(100, Math.round(d.maxVersions)))
            : DEFAULT_DRIVE_BACKUP_CONFIG.maxVersions,
      },
      lastBackupAt: typeof d.lastBackupAt === 'string' ? d.lastBackupAt : undefined,
      lastSyncAt: typeof d.lastSyncAt === 'string' ? d.lastSyncAt : undefined,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, path);
    return null;
  }
}

let lastSavedDriveConfigSig: { uid: string; sig: string } | null = null;
const lastSavedSyncRecordSigs = new Map<string, string>();

export function clearDriveFirestoreWriteCaches(): void {
  lastSavedDriveConfigSig = null;
  lastSavedSyncRecordSigs.clear();
}

export async function saveDriveConfig(config: DriveStoredConfig): Promise<void> {
  const uid = requireSignedInUid();
  if (!uid) return;
  const path = `users/${uid}/driveConfig/default`;
  const ref = doc(db, 'users', uid, 'driveConfig', 'default');

  const cleanFolderIds: Record<string, string> = {};
  for (const [k, v] of Object.entries(config.folderIds || {})) {
    if (typeof v === 'string' && v.length >= 8 && v.length <= 128) {
      cleanFolderIds[k] = v;
    }
  }

  const sig = JSON.stringify({
    f: Object.entries(cleanFolderIds).sort(),
    e: config.accountEmail || '',
    b: config.backup,
    ls: config.lastSyncAt || '',
    lb: config.lastBackupAt || '',
  });
  if (lastSavedDriveConfigSig && lastSavedDriveConfigSig.uid === uid && lastSavedDriveConfigSig.sig === sig) {
    return;
  }

  const payload: Record<string, unknown> = {
    ownerId: uid,
    folderIds: cleanFolderIds,
    autoBackupEnabled: Boolean(config.backup.enabled),
    onSaveProject: Boolean(config.backup.onSaveProject),
    intervalMinutes: Math.max(5, Math.min(1440, Math.round(config.backup.intervalMinutes || 30))),
    includedFolders: (config.backup.includedFolders || []).slice(0, 20),
    includeAudio: Boolean(config.backup.includeAudio),
    includeVideo: Boolean(config.backup.includeVideo),
    includeImages: Boolean(config.backup.includeImages),
    includeProjects: Boolean(config.backup.includeProjects),
    maxVersions: Math.max(1, Math.min(100, Math.round(config.backup.maxVersions || 10))),
    updatedAt: serverTimestamp(),
  };

  if (config.accountEmail) payload.accountEmail = config.accountEmail.slice(0, 254);
  if (config.lastBackupAt) payload.lastBackupAt = config.lastBackupAt.slice(0, 64);
  if (config.lastSyncAt) payload.lastSyncAt = config.lastSyncAt.slice(0, 64);

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const updatePayload = { ...payload };
      delete updatePayload.ownerId;
      await updateDoc(ref, updatePayload);
    } else {
      await ensureCloudUserProfile({ language: 'es', compactRows: false });
      await setDoc(ref, payload);
    }
    lastSavedDriveConfigSig = { uid, sig };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function loadDriveSyncRecords(): Promise<DriveSyncRecord[]> {
  const uid = requireSignedInUid();
  if (!uid) return [];
  const path = `users/${uid}/driveSyncRecords`;
  try {
    const snap = await runWithFreshIdToken(() =>
      getDocs(
        query(
          collection(db, 'users', uid, 'driveSyncRecords'),
          where('ownerId', '==', uid),
          limit(500)
        )
      )
    );
    return snap.docs.map((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      return {
        localId: String(d.localId || docSnap.id),
        driveFileId: String(d.driveFileId || ''),
        name: String(d.name || ''),
        mimeType: String(d.mimeType || 'application/octet-stream'),
        folderKey: (typeof d.folderKey === 'string' ? d.folderKey : 'media_other') as DriveFolderKey,
        sizeBytes: Number(d.sizeBytes || 0) || 0,
        modifiedAt: String(d.modifiedAt || new Date(0).toISOString()),
        contentHash: typeof d.contentHash === 'string' ? d.contentHash : undefined,
        version: Math.max(1, Math.round(Number(d.version || 1) || 1)),
        syncState: (typeof d.syncState === 'string' ? d.syncState : 'synced') as DriveSyncState,
        lastBackupAt: typeof d.lastBackupAt === 'string' ? d.lastBackupAt : undefined,
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function upsertDriveSyncRecord(record: DriveSyncRecord): Promise<void> {
  const uid = requireSignedInUid();
  if (!uid) return;
  const docId = safeSyncRecordDocId(record.localId);
  const path = `users/${uid}/driveSyncRecords/${docId}`;
  const ref = doc(db, 'users', uid, 'driveSyncRecords', docId);

  const payload: Record<string, unknown> = {
    ownerId: uid,
    localId: record.localId.slice(0, 128),
    driveFileId: record.driveFileId.slice(0, 128),
    name: (record.name || 'archivo').slice(0, 240),
    mimeType: (record.mimeType || 'application/octet-stream').slice(0, 120),
    folderKey: record.folderKey.slice(0, 40),
    sizeBytes: Math.max(0, Math.round(record.sizeBytes || 0)),
    modifiedAt: (record.modifiedAt || new Date().toISOString()).slice(0, 64),
    version: Math.max(1, Math.round(record.version || 1)),
    syncState: record.syncState,
    updatedAt: serverTimestamp(),
  };
  if (record.contentHash) payload.contentHash = record.contentHash.slice(0, 128);
  if (record.lastBackupAt) payload.lastBackupAt = record.lastBackupAt.slice(0, 64);

  const recKey = `${uid}:${docId}`;
  const recSig = JSON.stringify([
    record.driveFileId,
    record.name,
    record.mimeType,
    record.folderKey,
    Math.max(0, Math.round(record.sizeBytes || 0)),
    record.modifiedAt,
    record.version,
    record.syncState,
    record.contentHash || '',
    record.lastBackupAt || '',
  ]);
  if (lastSavedSyncRecordSigs.get(recKey) === recSig) {
    return;
  }

  try {
    const existing = await getDoc(ref);
    if (existing.exists()) {
      const updatePayload = { ...payload };
      delete updatePayload.ownerId;
      delete updatePayload.localId;
      await updateDoc(ref, updatePayload);
    } else {
      await ensureCloudUserProfile({ language: 'es', compactRows: false });
      await setDoc(ref, payload);
    }
    lastSavedSyncRecordSigs.set(recKey, recSig);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function deleteDriveSyncRecord(localId: string): Promise<void> {
  const uid = requireSignedInUid();
  if (!uid) return;
  const docId = safeSyncRecordDocId(localId);
  const path = `users/${uid}/driveSyncRecords/${docId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'driveSyncRecords', docId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function loadDriveBackups(): Promise<DriveBackupEntry[]> {
  const uid = requireSignedInUid();
  if (!uid) return [];
  const path = `users/${uid}/driveBackups`;
  try {
    const snap = await runWithFreshIdToken(() =>
      getDocs(
        query(
          collection(db, 'users', uid, 'driveBackups'),
          where('ownerId', '==', uid),
          limit(100)
        )
      )
    );
    const items = snap.docs.map((docSnap) => {
      const d = docSnap.data() as Record<string, unknown>;
      return {
        id: docSnap.id,
        driveFileId: String(d.driveFileId || ''),
        name: String(d.name || ''),
        kind: (d.kind === 'automatic' ? 'automatic' : 'manual') as 'automatic' | 'manual',
        sizeBytes: Math.max(0, Math.round(Number(d.sizeBytes || 0) || 0)),
        version: Math.max(1, Math.round(Number(d.version || 1) || 1)),
        itemCount: Math.max(0, Math.round(Number(d.itemCount || 0) || 0)),
        contentHash: typeof d.contentHash === 'string' ? d.contentHash : undefined,
        createdAt: String(d.createdAt || new Date(0).toISOString()),
      };
    });
    items.sort((a, b) => (b.createdAt > a.createdAt ? 1 : -1));
    return items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, path);
    return [];
  }
}

export async function saveDriveBackupEntry(entry: DriveBackupEntry): Promise<void> {
  const uid = requireSignedInUid();
  if (!uid) return;
  const safeId = entry.id.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${uid}/driveBackups/${safeId}`;
  const payload: Record<string, unknown> = {
    ownerId: uid,
    driveFileId: entry.driveFileId.slice(0, 128),
    name: entry.name.slice(0, 240),
    kind: entry.kind,
    sizeBytes: Math.max(0, Math.round(entry.sizeBytes || 0)),
    version: Math.max(1, Math.round(entry.version || 1)),
    itemCount: Math.max(0, Math.round(entry.itemCount || 0)),
    createdAt: entry.createdAt.slice(0, 64),
    updatedAt: serverTimestamp(),
  };
  if (entry.contentHash) payload.contentHash = entry.contentHash.slice(0, 128);

  try {
    await ensureCloudUserProfile({ language: 'es', compactRows: false });
    await setDoc(doc(db, 'users', uid, 'driveBackups', safeId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export async function deleteDriveBackupEntry(backupId: string): Promise<void> {
  const uid = requireSignedInUid();
  if (!uid) return;
  const safeId = backupId.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  const path = `users/${uid}/driveBackups/${safeId}`;
  try {
    await deleteDoc(doc(db, 'users', uid, 'driveBackups', safeId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}
