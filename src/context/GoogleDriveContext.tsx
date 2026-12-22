import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  GoogleAuthProvider,
  onAuthStateChanged,
  reauthenticateWithPopup,
  signInWithPopup,
} from 'firebase/auth';
import { auth } from '../firebase';
import {
  collectAllStoredTrackEdits,
  saveRemoteTrackEditsBaseline,
  type TrackEdit,
} from '../services/automixEditState';
import {
  listCustomArtistProfiles,
  mergeCustomArtistProfilesFromCloud,
  mergeSavedArtistsPhotoMap,
  readSavedArtistsPhotoMap,
  setSavedArtistsPhotoEntry,
  upsertCustomArtistProfile,
  type CustomArtistProfile,
} from '../services/artistProfilesStore';
import {
  ARTIST_PROFILES_FILE_NAME,
  ARTIST_PROFILES_META_LOCAL_ID,
  buildTrackMetaPatchFromIndexEntry,
  findMatchingLocalTrackForRemoteAudio,
  isAudioRemoteItem,
  isImageRemoteItem,
  matchRemoteImageTarget,
  remapPlaylistTrackIds,
  type TrackIndexMetaEntry,
} from '../services/driveCloudHydration';
import {
  classifyFileToFolderKey,
  computeDriveSyncPlan,
  computeSha256Hex,
  DEFAULT_DRIVE_BACKUP_CONFIG,
  DRIVE_SCOPE,
  findDuplicateDriveFile,
  isAllowedDriveUploadFile,
  resolveConflictAction,
  selectBackupsToPrune,
  shouldTriggerAutoBackup,
  type DriveBackupConfig,
  type DriveBackupEntry,
  type DriveConflictItem,
  type DriveConflictResolution,
  type DriveFolderEnsureDetail,
  type DriveFolderIdMap,
  type DriveFolderKey,
  type DriveSyncPlan,
  type DriveSyncRecord,
  type LocalSyncItem,
  type RemoteDriveFileItem,
} from '../services/driveSyncEngine';
import {
  clearDriveFirestoreWriteCaches,
  clearInMemoryDriveAccessToken,
  createDriveSubfolder,
  deleteDriveBackupEntry,
  deleteDriveFile,
  downloadDriveFileBlob,
  DriveApiError,
  ensureDriveFolders,
  getDriveFileRevisions,
  getDriveStatus,
  getInMemoryDriveAccessToken,
  listAllDriveFilesInFolderTree,
  listDriveFiles,
  listDriveFilesInSingleFolder,
  loadDriveBackups,
  loadDriveConfig,
  loadDriveSyncRecords,
  restoreDriveAccessTokenForUser,
  restoreIndependentDriveAccessToken,
  saveDriveBackupEntry,
  saveDriveConfig,
  setInMemoryDriveAccessToken,
  uploadDriveResumableFile,
  uploadDriveSmallFile,
  upsertDriveSyncRecord,
  type DriveAccountStatus,
  type DriveRawFile,
  type DriveRevisionInfo,
} from '../services/googleDriveService';
import { getLocalAudioBlob, listLocalAudio } from '../services/localAudioStore';
import { emitDrivePanelEvent, onDrivePanelEvent } from '../services/drivePanelEvents';
import { scheduleCloudAutomixEditsSync } from '../services/cloudSyncService';
import { classifyGoogleAuthError } from '../services/cloudSyncStatus';
import {
  getIndependentDriveClientId,
  requestIndependentDriveAccessToken,
} from '../services/googleIdentityClient';
import type { LocalAudioTrack, LocalPlaylist } from '../types/spotify';
import { useAuth } from './AuthContext';
import { useCloudSync } from './CloudSyncContext';
import { usePlayer } from './PlayerContext';

export type DriveConnectionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'syncing'
  | 'up_to_date'
  | 'pending'
  | 'conflict'
  | 'error';

export type DriveUploadStatus =
  | 'queued'
  | 'uploading'
  | 'paused'
  | 'completed'
  | 'error'
  | 'cancelled'
  | 'duplicate';

export interface DriveUploadTask {
  id: string;
  name: string;
  sizeBytes: number;
  uploadedBytes: number;
  mimeType: string;
  folderKey: DriveFolderKey;
  status: DriveUploadStatus;
  error?: string;
  driveFileId?: string;
  duplicateOfName?: string;
  file?: File;
}

export interface DriveHistoryEvent {
  id: string;
  timestamp: string;
  type: 'connect' | 'sync' | 'upload' | 'download' | 'backup' | 'restore' | 'delete' | 'conflict' | 'error';
  message: string;
  status: 'ok' | 'warning' | 'error';
}

export interface DriveBackupSnapshotPayload {
  schemaVersion: 1;
  app: 'DRCK EVENTO';
  kind: 'automatic' | 'manual';
  createdAt: string;
  prefs: {
    language: 'es' | 'en';
    compactRows: boolean;
  };
  localPlaylists: LocalPlaylist[];
  localTracksMeta: Array<Pick<LocalAudioTrack, 'id' | 'name' | 'artist' | 'album' | 'genre' | 'bpm' | 'musicalKey' | 'camelot' | 'liked' | 'fileName' | 'mimeType' | 'sizeBytes' | 'durationMs' | 'addedAt' | 'tags' | 'artistImageUrl'>>;
  automixEdits: Record<string, TrackEdit>;
  artistProfiles?: CustomArtistProfile[];
  artistPhotoMap?: Record<string, string>;
}

export interface DriveCloudSyncProgress {
  active: boolean;
  phase: 'idle' | 'folders' | 'metadata' | 'audio' | 'images' | 'done';
  message: string;
  completed: number;
  total: number;
  songsImported: number;
  imagesSynced: number;
  playlistsSynced: number;
  remixesSynced: number;
  lastSummary?: string;
}

export interface DriveUploadSummary {
  totalCount: number;
  uploadedCount: number;
  skippedCount: number;
  failedCount: number;
  cancelledCount: number;
}

export interface DriveBackgroundBackupStatus {
  active: boolean;
  kind: 'automatic' | 'manual' | null;
  phase: 'idle' | 'preparing' | 'uploading' | 'pruning' | 'done' | 'error';
  message: string;
  lastFinishedAt: string | null;
}

export interface DriveQueueUploadOptions {
  /** Automatically run full cloud sync strictly AFTER uploads complete. */
  syncAfterUpload?: boolean;
  /** Skip redundant folder refresh / record reload when caller runs sync right after. */
  skipRefresh?: boolean;
}

export interface GoogleDriveStateValue {
  connected: boolean;
  connectionState: DriveConnectionState;
  statusMessage: string | null;
  accountStatus: DriveAccountStatus | null;
  folderIds: DriveFolderIdMap;
  currentFolderKey: DriveFolderKey;
  currentFolderId: string | null;
  folderFiles: DriveRawFile[];
  folderLoading: boolean;
  nextPageToken?: string;
  syncRecords: DriveSyncRecord[];
  conflicts: DriveConflictItem[];
  lastSyncAt: string | null;
  lastBackupAt: string | null;
  lastSyncPlan: DriveSyncPlan | null;
  backupConfig: DriveBackupConfig;
  backups: DriveBackupEntry[];
  uploadQueue: DriveUploadTask[];
  history: DriveHistoryEvent[];
  isBusy: boolean;
  folderProvisioning: boolean;
  folderProvisionDetails: DriveFolderEnsureDetail[];
  tokenExpired: boolean;
  cloudSyncProgress: DriveCloudSyncProgress;
  backgroundBackup: DriveBackgroundBackupStatus;
}

export interface GoogleDriveActionsValue {
  connectDrive: (opts?: { forceConsent?: boolean }) => Promise<boolean>;
  reconnectDrive: () => Promise<boolean>;
  disconnectDrive: () => void;
  clearDriveError: () => void;
  refreshAccountAndFolders: () => Promise<void>;
  ensureFolderStructure: () => Promise<boolean>;
  ensureFolderIds: () => Promise<DriveFolderIdMap | null>;
  browseFolder: (key: DriveFolderKey, opts?: { folderId?: string; append?: boolean }) => Promise<void>;
  createFolderInCurrent: (name: string) => Promise<boolean>;
  queueFileUploads: (
    files: FileList | File[],
    targetFolderKey?: DriveFolderKey,
    opts?: DriveQueueUploadOptions
  ) => Promise<DriveUploadSummary>;
  pauseUploadTask: (id: string) => void;
  resumeUploadTask: (id: string) => void;
  cancelUploadTask: (id: string) => void;
  retryUploadTask: (id: string) => void;
  clearCompletedUploads: () => void;
  downloadFileToBrowser: (file: { id: string; name: string }) => Promise<void>;
  importDriveAudioToLibrary: (file: DriveRawFile) => Promise<boolean>;
  deleteRemoteFile: (fileId: string, name: string, permanent?: boolean) => Promise<boolean>;
  fetchRevisions: (fileId: string) => Promise<DriveRevisionInfo[]>;
  runBidirectionalSync: (opts?: {
    folderIdsOverride?: DriveFolderIdMap;
    silent?: boolean;
    skipEnsureFolders?: boolean;
  }) => Promise<void>;
  resolveConflict: (conflict: DriveConflictItem, strategy: DriveConflictResolution) => Promise<void>;
  updateBackupConfig: (patch: Partial<DriveBackupConfig>) => Promise<void>;
  createBackupSnapshot: (kind: 'automatic' | 'manual') => Promise<boolean>;
  restoreFromBackup: (entry: DriveBackupEntry) => Promise<boolean>;
  deleteBackupRecord: (entry: DriveBackupEntry) => Promise<boolean>;
}

interface GoogleDriveContextValue extends GoogleDriveStateValue, GoogleDriveActionsValue {}

const GoogleDriveStateContext = createContext<GoogleDriveStateValue | null>(null);
const GoogleDriveActionsContext = createContext<GoogleDriveActionsValue | null>(null);
const GoogleDriveContext = createContext<GoogleDriveContextValue | null>(null);

const BACKUP_HASH_STORAGE_KEY = 'drck_drive_last_backup_hash_v1';

function createDriveAuthProvider(email?: string, forceConsent = false): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  provider.setCustomParameters({
    prompt: forceConsent ? 'consent select_account' : 'select_account',
    include_granted_scopes: 'true',
    ...(email ? { login_hint: email } : {}),
  });
  return provider;
}

function formatGoogleAuthError(err: unknown, fallback: string): string {
  return classifyGoogleAuthError(err, fallback).messageEs;
}

const DEFAULT_SYNC_PROGRESS: DriveCloudSyncProgress = {
  active: false,
  phase: 'idle',
  message: '',
  completed: 0,
  total: 0,
  songsImported: 0,
  imagesSynced: 0,
  playlistsSynced: 0,
  remixesSynced: 0,
};

const DEFAULT_BACKUP_STATUS: DriveBackgroundBackupStatus = {
  active: false,
  kind: null,
  phase: 'idle',
  message: '',
  lastFinishedAt: null,
};

function blobToResizedDataUrl(blob: Blob, maxSide = 512): Promise<string | null> {
  if (typeof window === 'undefined' || typeof FileReader === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onerror = () => resolve(null);
    reader.onload = () => {
      const src = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve(null);
      img.onload = () => {
        try {
          const scale = Math.min(1, maxSide / Math.max(img.width || 1, img.height || 1));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round((img.width || maxSide) * scale));
          canvas.height = Math.max(1, Math.round((img.height || maxSide) * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(null);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.84));
        } catch {
          resolve(null);
        }
      };
      img.src = src;
    };
    reader.readAsDataURL(blob);
  });
}

export const GoogleDriveProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { notify, prefs, updatePrefs } = useAuth();
  const { cloudUser, pullCloudSnapshot } = useCloudSync();
  const {
    localTracks,
    localPlaylists,
    uploadLocalAudio,
    updateLocalTrackMeta,
    setLocalArtistPhoto,
    saveLocalTrackVisual,
    saveNamedLocalPlaylist,
  } = usePlayer();

  const [connected, setConnected] = useState(false);
  const [connectionState, setConnectionState] = useState<DriveConnectionState>('disconnected');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [accountStatus, setAccountStatus] = useState<DriveAccountStatus | null>(null);
  const [folderIds, setFolderIds] = useState<DriveFolderIdMap>({});
  const [currentFolderKey, setCurrentFolderKey] = useState<DriveFolderKey>('root');
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [folderFiles, setFolderFiles] = useState<DriveRawFile[]>([]);
  const [folderLoading, setFolderLoading] = useState(false);
  const [nextPageToken, setNextPageToken] = useState<string | undefined>(undefined);
  const [syncRecords, setSyncRecords] = useState<DriveSyncRecord[]>([]);
  const [conflicts, setConflicts] = useState<DriveConflictItem[]>([]);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  const [lastBackupAt, setLastBackupAt] = useState<string | null>(null);
  const [lastSyncPlan, setLastSyncPlan] = useState<DriveSyncPlan | null>(null);
  const [backupConfig, setBackupConfig] = useState<DriveBackupConfig>(DEFAULT_DRIVE_BACKUP_CONFIG);
  const [backups, setBackups] = useState<DriveBackupEntry[]>([]);
  const [uploadQueue, setUploadQueue] = useState<DriveUploadTask[]>([]);
  const [history, setHistory] = useState<DriveHistoryEvent[]>([]);
  const [isBusy, setIsBusy] = useState(false);
  const [folderProvisioning, setFolderProvisioning] = useState(false);
  const [folderProvisionDetails, setFolderProvisionDetails] = useState<DriveFolderEnsureDetail[]>([]);
  const [tokenExpired, setTokenExpired] = useState(false);
  const [cloudSyncProgress, setCloudSyncProgress] = useState<DriveCloudSyncProgress>(DEFAULT_SYNC_PROGRESS);
  const [backgroundBackup, setBackgroundBackup] = useState<DriveBackgroundBackupStatus>(DEFAULT_BACKUP_STATUS);

  const uploadControllersRef = useRef<Map<string, AbortController>>(new Map());
  const pausedIdsRef = useRef<Set<string>>(new Set());
  const uploadSessionUrlsRef = useRef<Map<string, string>>(new Map());
  const nextPageTokenRef = useRef<string | undefined>(undefined);
  const syncInFlightRef = useRef(false);
  const runBidirectionalSyncRef = useRef<
    ((opts?: {
      folderIdsOverride?: DriveFolderIdMap;
      silent?: boolean;
      skipEnsureFolders?: boolean;
    }) => Promise<void>) | null
  >(null);
  const lastBackupHashRef = useRef<string>(
    typeof window !== 'undefined' ? window.localStorage.getItem(BACKUP_HASH_STORAGE_KEY) || '' : ''
  );

  useEffect(() => {
    nextPageTokenRef.current = nextPageToken;
  }, [nextPageToken]);

  const pushHistory = useCallback(
    (type: DriveHistoryEvent['type'], message: string, status: DriveHistoryEvent['status'] = 'ok') => {
      setHistory((prev) => [
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          timestamp: new Date().toISOString(),
          type,
          message,
          status,
        },
        ...prev.slice(0, 49),
      ]);
    },
    []
  );

  const handleDriveError = useCallback(
    (err: unknown, fallbackMessage: string) => {
      const message =
        err instanceof DriveApiError
          ? err.message
          : err instanceof Error
          ? err.message
          : fallbackMessage;

      if (err instanceof DriveApiError && (err.code === 'DRIVE_AUTH_EXPIRED' || err.code === 'DRIVE_TOKEN_REQUIRED')) {
        // Keep the Firebase session alive; prompt inline "Reconectar Drive" instead of signing out.
        setTokenExpired(true);
        setConnectionState('pending');
        setStatusMessage('El permiso temporal de Google Drive caducó. Pulsa "Reconectar Drive" para continuar.');
        pushHistory('error', message, 'warning');
        notify(message, 'warning');
        return;
      }
      setConnectionState('error');
      setStatusMessage(message);
      pushHistory('error', message, 'error');
      notify(message, 'error');
    },
    [notify, pushHistory]
  );

  // Sync auth_expired across all Drive panels via shared event bus
  useEffect(() => {
    const offExpired = onDrivePanelEvent('auth_expired', ({ message }) => {
      if (!auth.currentUser && !getIndependentDriveClientId()) return;
      setTokenExpired(true);
      setConnectionState('pending');
      if (message) setStatusMessage(message);
    });
    return offExpired;
  }, []);

  // Restore remembered Drive session when Firebase persists login across browser restarts,
  // and clear token whenever Firebase explicitly signs out (unless running independent GIS Drive).
  useEffect(() => {
    let active = true;
    const unsub = onAuthStateChanged(auth, (user) => {
      if (!user) {
        if (getIndependentDriveClientId()) {
          const restoredInd = restoreIndependentDriveAccessToken();
          if (restoredInd?.token) {
            setConnected(true);
            setTokenExpired(false);
            setConnectionState('connected');
            emitDrivePanelEvent('auth_reconnected', { email: restoredInd.email || undefined });
            return;
          }
          if (restoredInd?.rememberedConnected) {
            setConnected(true);
            setTokenExpired(true);
            setConnectionState('pending');
            setStatusMessage(
              'El permiso temporal de Google Drive caducó; pulsa "Reconectar Drive" para continuar.'
            );
            return;
          }
        }
        clearInMemoryDriveAccessToken({ clearStoredSession: true });
        clearDriveFirestoreWriteCaches();
        setConnected(false);
        setTokenExpired(false);
        setConnectionState('disconnected');
        setAccountStatus(null);
        setFolderFiles([]);
        setFolderProvisionDetails([]);
        setConflicts([]);
        setLastSyncPlan(null);
        return;
      }

      const restored = restoreDriveAccessTokenForUser(user.uid);
      if (restored?.token) {
        setConnected(true);
        setTokenExpired(false);
        setConnectionState('connected');
        emitDrivePanelEvent('auth_reconnected', { email: restored.email || user.email || undefined });
      } else if (restored?.rememberedConnected) {
        setConnected(true);
        setTokenExpired(true);
        setConnectionState('pending');
        setStatusMessage(
          'Tu sesión sigue abierta. El permiso temporal de Google Drive caducó; pulsa "Reconectar Drive" para continuar.'
        );
      }

      // Load persisted metadata config/records/backups from Firestore (never tokens!)
      void Promise.all([
        loadDriveConfig().catch(() => null),
        loadDriveSyncRecords().catch(() => []),
        loadDriveBackups().catch(() => []),
      ]).then(([cfg, recs, bks]) => {
        if (!active) return;
        if (cfg) {
          setFolderIds(cfg.folderIds || {});
          setBackupConfig(cfg.backup || DEFAULT_DRIVE_BACKUP_CONFIG);
          setLastBackupAt(cfg.lastBackupAt || null);
          setLastSyncAt(cfg.lastSyncAt || null);
          if (restored?.rememberedConnected && !restored.token && (cfg.accountEmail || user.email)) {
            setAccountStatus({
              connected: false,
              firebaseEmail: user.email || undefined,
              user: {
                displayName: user.displayName || undefined,
                emailAddress: cfg.accountEmail || user.email || undefined,
                photoLink: user.photoURL || undefined,
              },
            });
          }
        }
        setSyncRecords(recs);
        setBackups(bks);

        // If a still-valid Drive token was restored, hydrate live account info & active folder listing.
        if (restored?.token && getInMemoryDriveAccessToken()) {
          void getDriveStatus()
            .then((status) => {
              if (!active) return;
              setAccountStatus(status);
              setConnected(true);
              setTokenExpired(false);
              setConnectionState((prev) => (prev === 'conflict' ? 'conflict' : 'connected'));
              const rootId = cfg?.folderIds?.root;
              if (rootId && getInMemoryDriveAccessToken()) {
                setCurrentFolderKey('root');
                setCurrentFolderId(rootId);
                void listDriveFiles({ folderId: rootId, pageSize: 60 })
                  .then((listRes) => {
                    if (!active) return;
                    setFolderFiles(listRes.files);
                    setNextPageToken(listRes.nextPageToken);
                  })
                  .catch(() => undefined);
                if (runBidirectionalSyncRef.current) {
                  void runBidirectionalSyncRef.current({
                    folderIdsOverride: cfg?.folderIds,
                    silent: true,
                    skipEnsureFolders: true,
                  });
                }
              }
            })
            .catch((err) => {
              if (!active) return;
              if (
                err instanceof DriveApiError &&
                (err.code === 'DRIVE_AUTH_EXPIRED' || err.code === 'DRIVE_TOKEN_REQUIRED')
              ) {
                setConnected(true);
                setTokenExpired(true);
                setConnectionState('pending');
                setStatusMessage(
                  'Tu sesión sigue abierta. El permiso temporal de Google Drive caducó; pulsa "Reconectar Drive" para continuar.'
                );
              }
            });
        }
      });
    });
    return () => {
      active = false;
      unsub();
    };
  }, []);

  const browseFolder = useCallback(
    async (key: DriveFolderKey, opts?: { folderId?: string; append?: boolean }) => {
      const targetId = opts?.folderId || folderIds[key] || null;
      setCurrentFolderKey(key);
      setCurrentFolderId(targetId);

      if (!targetId || !getInMemoryDriveAccessToken()) {
        if (!opts?.append) setFolderFiles([]);
        return;
      }

      setFolderLoading(true);
      try {
        const res = await listDriveFiles({
          folderId: targetId,
          pageToken: opts?.append ? nextPageTokenRef.current : undefined,
          pageSize: 60,
        });
        setFolderFiles((prev) => (opts?.append ? [...prev, ...res.files] : res.files));
        setNextPageToken(res.nextPageToken);
      } catch (err) {
        handleDriveError(err, 'No se pudo cargar el contenido de la carpeta.');
      } finally {
        setFolderLoading(false);
      }
    },
    [folderIds, handleDriveError]
  );

  const refreshAccountAndFoldersInternal = useCallback(async (): Promise<DriveFolderIdMap | null> => {
    if (!getInMemoryDriveAccessToken()) return null;
    setIsBusy(true);
    try {
      const [status, ensured, storedCfg, recs, bks] = await Promise.all([
        getDriveStatus(),
        ensureDriveFolders(folderIds),
        loadDriveConfig().catch(() => null),
        loadDriveSyncRecords().catch(() => []),
        loadDriveBackups().catch(() => []),
      ]);
      setAccountStatus(status);
      setFolderIds(ensured.folderIds);
      setSyncRecords(recs);
      setBackups(bks);
      setConnected(true);
      setConnectionState((prev) => (prev === 'conflict' ? 'conflict' : 'connected'));

      const mergedBackup = storedCfg?.backup || backupConfig;
      setBackupConfig(mergedBackup);
      const nextSyncAt = storedCfg?.lastSyncAt || lastSyncAt || undefined;
      const nextBackupAt = storedCfg?.lastBackupAt || lastBackupAt || undefined;
      if (nextSyncAt) setLastSyncAt(nextSyncAt);
      if (nextBackupAt) setLastBackupAt(nextBackupAt);

      await saveDriveConfig({
        folderIds: ensured.folderIds,
        accountEmail: status.user?.emailAddress || cloudUser?.email || undefined,
        backup: mergedBackup,
        lastSyncAt: nextSyncAt,
        lastBackupAt: nextBackupAt,
      });

      const rootId = ensured.folderIds.root || null;
      if (rootId) {
        setCurrentFolderKey('root');
        setCurrentFolderId(rootId);
        const listRes = await listDriveFiles({ folderId: rootId, pageSize: 60 });
        setFolderFiles(listRes.files);
        setNextPageToken(listRes.nextPageToken);
      }
      return ensured.folderIds;
    } catch (err) {
      handleDriveError(err, 'No se pudo actualizar la información de Google Drive.');
      return null;
    } finally {
      setIsBusy(false);
    }
  }, [backupConfig, cloudUser?.email, folderIds, handleDriveError, lastBackupAt, lastSyncAt]);

  const refreshAccountAndFolders = useCallback(async (): Promise<void> => {
    await refreshAccountAndFoldersInternal();
  }, [refreshAccountAndFoldersInternal]);

  // Auto-connect Drive AND hydrate all cloud content (songs, remixes, playlists, images)
  // when CloudSyncContext acquires a Google OAuth access token via signInWithPopup.
  useEffect(() => {
    const offAcquired = onDrivePanelEvent('token_acquired', () => {
      if (!getInMemoryDriveAccessToken()) return;
      setTokenExpired(false);
      setConnected(true);
      setConnectionState('syncing');
      setStatusMessage('Sesión Google iniciada. Actualizando canciones, remixes, playlists e imágenes desde la nube...');
      void (async () => {
        const freshFolderIds = await refreshAccountAndFoldersInternal();
        if (freshFolderIds && runBidirectionalSyncRef.current) {
          await runBidirectionalSyncRef.current({
            folderIdsOverride: freshFolderIds,
            skipEnsureFolders: true,
          });
        }
      })();
    });
    return offAcquired;
  }, [refreshAccountAndFoldersInternal]);

  const formatFolderSummary = (res: {
    createdCount: number;
    reusedCount: number;
    recreatedCount?: number;
  }): string => {
    const parts: string[] = [];
    if (res.createdCount > 0) parts.push(`${res.createdCount} creada(s)`);
    if ((res.recreatedCount || 0) > 0) parts.push(`${res.recreatedCount} reparada(s)`);
    if (res.reusedCount > 0) parts.push(`${res.reusedCount} verificada(s)`);
    return parts.length > 0 ? parts.join(', ') : 'Estructura verificada';
  };

  const ensureFolderIds = useCallback(async (): Promise<DriveFolderIdMap | null> => {
    if (!getInMemoryDriveAccessToken()) {
      notify('Conecta Google Drive para verificar las carpetas.', 'warning');
      return null;
    }
    setFolderProvisioning(true);
    setStatusMessage('Verificando y preparando la estructura DRCK EVENTO...');
    try {
      const storedCfg = await loadDriveConfig().catch(() => null);
      const activeEmail = accountStatus?.user?.emailAddress || cloudUser?.email || '';
      const sameAccount =
        !storedCfg?.accountEmail ||
        !activeEmail ||
        storedCfg.accountEmail.toLowerCase() === activeEmail.toLowerCase();
      const candidateIds = sameAccount ? storedCfg?.folderIds || folderIds : undefined;

      const ensured = await ensureDriveFolders(candidateIds);
      setFolderIds(ensured.folderIds);
      setFolderProvisionDetails(ensured.details || []);

      await saveDriveConfig({
        folderIds: ensured.folderIds,
        accountEmail: activeEmail || undefined,
        backup: storedCfg?.backup || backupConfig,
        lastSyncAt: storedCfg?.lastSyncAt || lastSyncAt || undefined,
        lastBackupAt: storedCfg?.lastBackupAt || lastBackupAt || undefined,
      });

      const summary = formatFolderSummary(ensured);
      setStatusMessage(`Estructura DRCK EVENTO lista · ${summary}.`);
      pushHistory('sync', `Carpetas verificadas: ${summary}.`, 'ok');
      notify(`Estructura lista: ${summary}.`, 'success');

      const rootId = ensured.folderIds.root;
      if (rootId) {
        const listTargetId = ensured.folderIds[currentFolderKey] || rootId;
        setCurrentFolderId(listTargetId);
        const listRes = await listDriveFiles({ folderId: listTargetId, pageSize: 60 });
        setFolderFiles(listRes.files);
        setNextPageToken(listRes.nextPageToken);
      }
      return ensured.folderIds;
    } catch (err) {
      handleDriveError(err, 'No se pudo verificar o crear la estructura de carpetas en Drive.');
      return null;
    } finally {
      setFolderProvisioning(false);
    }
  }, [
    accountStatus?.user?.emailAddress,
    backupConfig,
    cloudUser?.email,
    currentFolderKey,
    folderIds,
    handleDriveError,
    lastBackupAt,
    lastSyncAt,
    notify,
    pushHistory,
  ]);

  const ensureFolderStructure = useCallback(async (): Promise<boolean> => {
    return Boolean(await ensureFolderIds());
  }, [ensureFolderIds]);

  const connectDrive = useCallback(async (opts?: { forceConsent?: boolean }): Promise<boolean> => {
    setConnectionState('connecting');
    setFolderProvisioning(false);
    setStatusMessage('Abriendo autorización segura de Google Drive...');
    try {
      const currentEmail = auth.currentUser?.email || accountStatus?.user?.emailAddress || cloudUser?.email || '';
      const independentClientId = getIndependentDriveClientId();
      let accessToken: string | null = null;
      let expiresInSec = 3500;
      let tokenUid = auth.currentUser?.uid || '';
      let tokenEmail = currentEmail || '';

      if (independentClientId) {
        const gisToken = await requestIndependentDriveAccessToken({
          clientId: independentClientId,
          loginHint: currentEmail || undefined,
          forceConsent: Boolean(opts?.forceConsent),
        });
        accessToken = gisToken.accessToken;
        expiresInSec = gisToken.expiresInSec;
      } else {
        const provider = createDriveAuthProvider(currentEmail, Boolean(opts?.forceConsent));
        const result = await signInWithPopup(auth, provider);
        const credential = GoogleAuthProvider.credentialFromResult(result);
        accessToken = credential?.accessToken || null;
        tokenUid = result.user.uid;
        tokenEmail = result.user.email || currentEmail || '';
      }

      if (!accessToken) {
        throw new Error(
          'Google no devolvió el permiso de Drive en este intento. Pulsa "Reintentar" para volver a autorizarlo.'
        );
      }

      setInMemoryDriveAccessToken(accessToken, expiresInSec, {
        uid: tokenUid || undefined,
        email: tokenEmail || undefined,
        independent: Boolean(independentClientId && !tokenUid),
      });
      setTokenExpired(false);
      setConnected(true);
      setConnectionState('connected');
      emitDrivePanelEvent('auth_reconnected', { email: tokenEmail || undefined });
      if (!auth.currentUser && independentClientId) {
        const msg =
          'Permiso de Google Drive listo con tu cliente OAuth. Inicia sesión con Google ("Entrar sin Google Drive") para activar el proxy seguro y la sincronización con Firestore.';
        setStatusMessage(msg);
        notify(msg, 'info');
        return true;
      }
      if (auth.currentUser) {
        void pullCloudSnapshot();
      }
      setFolderProvisioning(true);
      setStatusMessage('Conectado. Creando y verificando carpetas (PROJECTS, MEDIA, BACKUPS, PLAYLISTS)...');

      // Fetch Drive account identity & existing Firestore config first so we only reuse folder IDs
      // belonging to the exact same Google Drive account.
      const [status, existingCfg, recs, bks] = await Promise.all([
        getDriveStatus(),
        loadDriveConfig().catch(() => null),
        loadDriveSyncRecords().catch(() => []),
        loadDriveBackups().catch(() => []),
      ]);

      const driveEmail = status.user?.emailAddress || tokenEmail || '';
      const sameAccount =
        !existingCfg?.accountEmail ||
        !driveEmail ||
        existingCfg.accountEmail.toLowerCase() === driveEmail.toLowerCase();

      const ensured = await ensureDriveFolders(sameAccount ? existingCfg?.folderIds : undefined);

      setAccountStatus(status);
      setFolderIds(ensured.folderIds);
      setFolderProvisionDetails(ensured.details || []);
      setSyncRecords(recs);
      setBackups(bks);
      if (existingCfg?.backup) setBackupConfig(existingCfg.backup);
      if (existingCfg?.lastSyncAt) setLastSyncAt(existingCfg.lastSyncAt);
      if (existingCfg?.lastBackupAt) setLastBackupAt(existingCfg.lastBackupAt);

      await saveDriveConfig({
        folderIds: ensured.folderIds,
        accountEmail: driveEmail || undefined,
        backup: existingCfg?.backup || DEFAULT_DRIVE_BACKUP_CONFIG,
        lastSyncAt: existingCfg?.lastSyncAt,
        lastBackupAt: existingCfg?.lastBackupAt,
      });

      const rootId = ensured.folderIds.root;
      if (rootId) {
        setCurrentFolderKey('root');
        setCurrentFolderId(rootId);
        const listRes = await listDriveFiles({ folderId: rootId, pageSize: 60 });
        setFolderFiles(listRes.files);
        setNextPageToken(listRes.nextPageToken);
      }

      const folderNote = formatFolderSummary(ensured);
      setStatusMessage(`Google Drive conectado · ${folderNote}. Actualizando contenido desde la nube...`);
      pushHistory('connect', `Conectado como ${driveEmail || 'Google'}. Carpetas: ${folderNote}.`);
      notify(
        ensured.createdCount > 0 || ensured.recreatedCount > 0
          ? `Google Drive conectado. Estructura creada: ${folderNote}. Sincronizando nube...`
          : 'Google Drive conectado. Sincronizando canciones, remixes e imágenes...',
        'success'
      );
      if (runBidirectionalSyncRef.current) {
        void runBidirectionalSyncRef.current({
          folderIdsOverride: ensured.folderIds,
          skipEnsureFolders: true,
        });
      }
      return true;
    } catch (err) {
      const msg = formatGoogleAuthError(err, 'No se pudo conectar con Google Drive.');
      setConnected(false);
      setConnectionState('error');
      setStatusMessage(msg);
      pushHistory('error', msg, 'error');
      notify(msg, 'error');
      return false;
    } finally {
      setFolderProvisioning(false);
    }
  }, [accountStatus?.user?.emailAddress, cloudUser?.email, notify, pullCloudSnapshot, pushHistory]);

  const reconnectDrive = useCallback(async (): Promise<boolean> => {
    const currentEmail = auth.currentUser?.email || accountStatus?.user?.emailAddress || cloudUser?.email || '';
    setConnectionState('connecting');
    setStatusMessage('Renovando permiso temporal de Google Drive...');
    try {
      const independentClientId = getIndependentDriveClientId();
      let accessToken: string | null = null;
      let expiresInSec = 3500;
      let tokenUid = auth.currentUser?.uid || '';
      let tokenEmail = currentEmail || '';

      if (independentClientId) {
        const gisToken = await requestIndependentDriveAccessToken({
          clientId: independentClientId,
          loginHint: currentEmail || undefined,
          forceConsent: false,
        });
        accessToken = gisToken.accessToken;
        expiresInSec = gisToken.expiresInSec;
      } else {
        const provider = createDriveAuthProvider(currentEmail, false);
        let result;
        if (auth.currentUser) {
          try {
            result = await reauthenticateWithPopup(auth.currentUser, provider);
          } catch (reauthErr) {
            const code = (reauthErr as { code?: string })?.code;
            if (code === 'auth/user-mismatch') {
              result = await signInWithPopup(auth, provider);
            } else {
              throw reauthErr;
            }
          }
        } else {
          result = await signInWithPopup(auth, provider);
        }
        const credential = GoogleAuthProvider.credentialFromResult(result);
        accessToken = credential?.accessToken || null;
        tokenUid = result.user.uid;
        tokenEmail = result.user.email || currentEmail || '';
      }
      if (!accessToken) {
        throw new Error('Google no devolvió un nuevo token de acceso para Drive.');
      }
      setInMemoryDriveAccessToken(accessToken, expiresInSec, {
        uid: tokenUid || undefined,
        email: tokenEmail || undefined,
        independent: Boolean(independentClientId && !tokenUid),
      });
      setTokenExpired(false);
      setConnected(true);
      setConnectionState('connected');
      setStatusMessage('Google Drive reconectado. Actualizando contenido desde la nube...');
      emitDrivePanelEvent('auth_reconnected', {
        email: tokenEmail || undefined,
      });
      if (!auth.currentUser && independentClientId) {
        notify('Token de Google Drive renovado. Inicia sesión en la app para sincronizar.', 'info');
        return true;
      }
      notify('Google Drive reconectado. Sincronizando nube...', 'success');
      if (runBidirectionalSyncRef.current) {
        void runBidirectionalSyncRef.current();
      }
      return true;
    } catch (err) {
      const msg = formatGoogleAuthError(err, 'No se pudo reconectar Google Drive.');
      setTokenExpired(true);
      setConnectionState('pending');
      setStatusMessage(msg);
      notify(msg, 'warning');
      return false;
    }
  }, [accountStatus?.user?.emailAddress, cloudUser?.email, notify]);

  const disconnectDrive = useCallback(() => {
    for (const ctrl of uploadControllersRef.current.values()) {
      ctrl.abort();
    }
    uploadControllersRef.current.clear();
    pausedIdsRef.current.clear();
    uploadSessionUrlsRef.current.clear();

    clearInMemoryDriveAccessToken();
    clearDriveFirestoreWriteCaches();
    setTokenExpired(false);
    setConnected(false);
    setConnectionState('disconnected');
    setAccountStatus(null);
    setFolderFiles([]);
    setFolderProvisionDetails([]);
    setNextPageToken(undefined);
    setCloudSyncProgress(DEFAULT_SYNC_PROGRESS);
    emitDrivePanelEvent('auth_signed_out', {});
    setStatusMessage('Google Drive desconectado. Tu biblioteca local sigue intacta.');
    pushHistory('connect', 'Google Drive desconectado manualmente.', 'ok');
    notify('Google Drive desconectado.', 'info');
  }, [notify, pushHistory]);

  const clearDriveError = useCallback(() => {
    setConnectionState((prev) => (prev === 'error' ? 'disconnected' : prev));
    setStatusMessage((prev) => (prev && !connected ? null : prev));
  }, [connected]);

  const createFolderInCurrent = useCallback(
    async (name: string): Promise<boolean> => {
      const trimmed = name.trim();
      const parentId = currentFolderId || folderIds.root;
      if (!trimmed || !parentId) return false;
      try {
        const res = await createDriveSubfolder(trimmed, parentId);
        pushHistory(
          'upload',
          res.reused ? `Carpeta existente reutilizada: ${res.name}` : `Carpeta creada: ${res.name}`
        );
        notify(res.reused ? 'La carpeta ya existía y fue reutilizada.' : 'Carpeta creada en Drive.', 'success');
        await browseFolder(currentFolderKey, { folderId: parentId });
        return true;
      } catch (err) {
        handleDriveError(err, 'No se pudo crear la carpeta en Google Drive.');
        return false;
      }
    },
    [browseFolder, currentFolderId, currentFolderKey, folderIds.root, handleDriveError, notify, pushHistory]
  );

  const runSingleUpload = useCallback(
    async (task: DriveUploadTask): Promise<'completed' | 'error' | 'cancelled'> => {
      const file = task.file;
      if (!file) return 'error';
      const parentId = folderIds[task.folderKey] || folderIds.root;
      if (!parentId) {
        setUploadQueue((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, status: 'error', error: 'Carpeta destino no preparada.' } : t))
        );
        return 'error';
      }

      const controller = new AbortController();
      uploadControllersRef.current.set(task.id, controller);
      pausedIdsRef.current.delete(task.id);

      setUploadQueue((prev) =>
        prev.map((t) => (t.id === task.id ? { ...t, status: 'uploading', error: undefined } : t))
      );

      try {
        // Skip client-side SHA-256 buffering for files > 8 MB to avoid memory stalls;
        // Google Drive returns md5Checksum directly in the upload response.
        const contentHash =
          file.size <= 8 * 1024 * 1024
            ? await computeSha256Hex(await file.arrayBuffer()).catch(() => '')
            : '';

        const uploaded = await uploadDriveResumableFile({
          blob: file,
          name: file.name,
          mimeType: file.type || 'application/octet-stream',
          parentId,
          appProperties: {
            folderKey: task.folderKey,
            ...(contentHash ? { contentHash } : {}),
            source: 'drck-upload',
          },
          existingUploadUrl: uploadSessionUrlsRef.current.get(task.id),
          onSessionUrl: (url) => uploadSessionUrlsRef.current.set(task.id, url),
          signal: controller.signal,
          isPaused: () => pausedIdsRef.current.has(task.id),
          onProgress: (uploadedBytes) => {
            setUploadQueue((prev) =>
              prev.map((t) => (t.id === task.id ? { ...t, uploadedBytes } : t))
            );
          },
        });

        uploadSessionUrlsRef.current.delete(task.id);
        uploadControllersRef.current.delete(task.id);

        setUploadQueue((prev) =>
          prev.map((t) =>
            t.id === task.id
              ? { ...t, status: 'completed', uploadedBytes: t.sizeBytes, driveFileId: uploaded.id }
              : t
          )
        );
        pushHistory('upload', `Archivo subido: ${file.name}`);

        await upsertDriveSyncRecord({
          localId: `upload:${uploaded.id}`,
          driveFileId: uploaded.id,
          name: uploaded.name || file.name,
          mimeType: uploaded.mimeType || file.type || 'application/octet-stream',
          folderKey: task.folderKey,
          sizeBytes: file.size,
          modifiedAt: uploaded.modifiedTime || new Date().toISOString(),
          contentHash: contentHash || uploaded.md5Checksum,
          version: Number(uploaded.version || '1') || 1,
          syncState: 'synced',
        }).catch(() => undefined);
        return 'completed';
      } catch (err) {
        uploadControllersRef.current.delete(task.id);
        if (err instanceof DOMException && err.name === 'AbortError') {
          setUploadQueue((prev) =>
            prev.map((t) => (t.id === task.id ? { ...t, status: 'cancelled' } : t))
          );
          return 'cancelled';
        }
        const message = err instanceof Error ? err.message : 'Error al subir archivo.';
        setUploadQueue((prev) =>
          prev.map((t) => (t.id === task.id ? { ...t, status: 'error', error: message } : t))
        );
        pushHistory('error', `Error subiendo ${file.name}: ${message}`, 'error');
        return 'error';
      }
    },
    [folderIds, pushHistory]
  );

  const queueFileUploads = useCallback(
    async (
      files: FileList | File[],
      targetFolderKey?: DriveFolderKey,
      opts?: DriveQueueUploadOptions
    ): Promise<DriveUploadSummary> => {
      const emptySummary: DriveUploadSummary = {
        totalCount: 0,
        uploadedCount: 0,
        skippedCount: 0,
        failedCount: 0,
        cancelledCount: 0,
      };
      if (!getInMemoryDriveAccessToken()) {
        notify('Conecta Google Drive antes de subir archivos.', 'warning');
        return emptySummary;
      }
      const list = Array.from(files);
      if (list.length === 0) return emptySummary;

      // Only scan the target folder when specified so uploads start quickly
      const targetFolderId = targetFolderKey ? folderIds[targetFolderKey] : undefined;
      const existingRemote =
        targetFolderKey && targetFolderId
          ? await listDriveFilesInSingleFolder(targetFolderKey, targetFolderId).catch(() => [])
          : await listAllDriveFilesInFolderTree(folderIds).catch(() => []);

      const tasks: DriveUploadTask[] = [];
      let failedCount = 0;

      for (const file of list) {
        const mimeType = file.type || 'application/octet-stream';
        if (!isAllowedDriveUploadFile(file.name, mimeType)) {
          failedCount += 1;
          tasks.push({
            id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: file.name,
            sizeBytes: file.size,
            uploadedBytes: 0,
            mimeType,
            folderKey: targetFolderKey || 'media_other',
            status: 'error',
            error: 'Tipo de archivo no permitido.',
          });
          continue;
        }

        const folderKey = targetFolderKey || classifyFileToFolderKey(mimeType, file.name);
        const dupByNameSize = existingRemote.find(
          (r) => r.name === file.name && r.sizeBytes === file.size && r.folderKey === folderKey
        );

        tasks.push({
          id: `up-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          name: file.name,
          sizeBytes: file.size,
          uploadedBytes: 0,
          mimeType,
          folderKey,
          status: dupByNameSize ? 'duplicate' : 'queued',
          duplicateOfName: dupByNameSize?.name,
          file,
        });
      }

      setUploadQueue((prev) => [...tasks, ...prev]);

      // Run up to 2 uploads concurrently to double folder upload speed safely
      const queuedTasks = tasks.filter((t) => t.status === 'queued');
      let uploadedCount = 0;
      let cancelledCount = 0;
      const CONCURRENCY = Math.min(2, queuedTasks.length);
      if (CONCURRENCY > 0) {
        let nextIdx = 0;
        const worker = async () => {
          while (nextIdx < queuedTasks.length) {
            const current = queuedTasks[nextIdx];
            nextIdx += 1;
            const outcome = await runSingleUpload(current);
            if (outcome === 'completed') uploadedCount += 1;
            else if (outcome === 'cancelled') cancelledCount += 1;
            else failedCount += 1;
          }
        };
        await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
      }

      const skippedCount = tasks.filter((t) => t.status === 'duplicate').length;
      if (skippedCount > 0 && !opts?.skipRefresh) {
        notify(
          `${skippedCount} archivo(s) omitido(s) por ya existir en Google Drive.`,
          'info'
        );
      }

      if (opts?.syncAfterUpload && (uploadedCount > 0 || skippedCount > 0) && runBidirectionalSyncRef.current) {
        await runBidirectionalSyncRef.current({ silent: true, skipEnsureFolders: true });
      } else if (!opts?.skipRefresh) {
        await browseFolder(currentFolderKey, { folderId: currentFolderId || undefined });
        if (uploadedCount > 0) {
          const recs = await loadDriveSyncRecords().catch(() => syncRecords);
          setSyncRecords(recs);
        }
      }

      return {
        totalCount: list.length,
        uploadedCount,
        skippedCount,
        failedCount,
        cancelledCount,
      };
    },
    [browseFolder, currentFolderId, currentFolderKey, folderIds, notify, runSingleUpload, syncRecords]
  );

  const pauseUploadTask = useCallback((id: string) => {
    pausedIdsRef.current.add(id);
    setUploadQueue((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'paused' } : t)));
  }, []);

  const resumeUploadTask = useCallback((id: string) => {
    pausedIdsRef.current.delete(id);
    setUploadQueue((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'uploading' } : t)));
  }, []);

  const cancelUploadTask = useCallback((id: string) => {
    pausedIdsRef.current.delete(id);
    const ctrl = uploadControllersRef.current.get(id);
    if (ctrl) ctrl.abort();
    uploadSessionUrlsRef.current.delete(id);
    setUploadQueue((prev) => prev.map((t) => (t.id === id ? { ...t, status: 'cancelled' } : t)));
  }, []);

  const retryUploadTask = useCallback(
    (id: string) => {
      const target = uploadQueue.find((t) => t.id === id);
      if (!target?.file) return;
      void runSingleUpload({ ...target, status: 'queued', error: undefined });
    },
    [runSingleUpload, uploadQueue]
  );

  const clearCompletedUploads = useCallback(() => {
    setUploadQueue((prev) => prev.filter((t) => t.status === 'uploading' || t.status === 'paused' || t.status === 'queued'));
  }, []);

  const downloadFileToBrowser = useCallback(
    async (file: { id: string; name: string }) => {
      try {
        const blob = await downloadDriveFileBlob(file.id, file.name);
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        pushHistory('download', `Descargado: ${file.name}`);
        notify(`Descargado ${file.name}.`, 'success');
      } catch (err) {
        handleDriveError(err, 'No se pudo descargar el archivo desde Google Drive.');
      }
    },
    [handleDriveError, notify, pushHistory]
  );

  const importDriveAudioToLibrary = useCallback(
    async (file: DriveRawFile): Promise<boolean> => {
      try {
        const blob = await downloadDriveFileBlob(file.id, file.name);
        const audioFile = new File([blob], file.name, {
          type: file.mimeType || 'audio/mpeg',
          lastModified: file.modifiedTime ? new Date(file.modifiedTime).getTime() : Date.now(),
        });
        const res = await uploadLocalAudio([audioFile]);
        pushHistory('download', `Importado a biblioteca local: ${file.name}`);
        notify(
          res.savedCount > 0
            ? `"${file.name}" importado a tu biblioteca local.`
            : `"${file.name}" ya existía en tu biblioteca local.`,
          'success'
        );
        return true;
      } catch (err) {
        handleDriveError(err, 'No se pudo importar el audio desde Google Drive.');
        return false;
      }
    },
    [handleDriveError, notify, pushHistory, uploadLocalAudio]
  );

  const deleteRemoteFile = useCallback(
    async (fileId: string, name: string, permanent = false): Promise<boolean> => {
      try {
        await deleteDriveFile(fileId, permanent);
        setFolderFiles((prev) => prev.filter((f) => f.id !== fileId));
        pushHistory(
          'delete',
          permanent ? `Eliminado permanentemente: ${name}` : `Movido a papelera: ${name}`,
          'warning'
        );
        notify(permanent ? 'Archivo eliminado permanentemente.' : 'Archivo movido a la papelera de Drive.', 'info');
        return true;
      } catch (err) {
        handleDriveError(err, 'No se pudo eliminar el archivo de Google Drive.');
        return false;
      }
    },
    [handleDriveError, notify, pushHistory]
  );

  const fetchRevisions = useCallback(async (fileId: string): Promise<DriveRevisionInfo[]> => {
    try {
      return await getDriveFileRevisions(fileId);
    } catch (err) {
      handleDriveError(err, 'No se pudieron consultar las versiones del archivo.');
      return [];
    }
  }, [handleDriveError]);

  const buildLocalSyncItems = useCallback(async (): Promise<{
    items: LocalSyncItem[];
    playlistsJson: string;
    automixJson: string;
    catalogMetaJson: string;
    artistProfilesJson: string;
  }> => {
    const storedTracks = await listLocalAudio().catch(() => localTracks);
    const automixEdits = collectAllStoredTrackEdits();
    const artistProfiles = listCustomArtistProfiles();
    const artistPhotoMap = readSavedArtistsPhotoMap();

    const playlistsJson = JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      playlists: localPlaylists,
    });
    const automixJson = JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      edits: automixEdits,
    });
    const artistProfilesJson = JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      profiles: artistProfiles,
      photoMap: artistPhotoMap,
    });
    const catalogMetaJson = JSON.stringify({
      schemaVersion: 1,
      updatedAt: new Date().toISOString(),
      tracks: storedTracks.map((t) => ({
        id: t.id,
        name: t.name,
        artist: t.artist,
        album: t.album,
        genre: t.genre,
        bpm: t.bpm,
        musicalKey: t.musicalKey,
        camelot: t.camelot,
        fileName: t.fileName,
        sizeBytes: t.sizeBytes,
        durationMs: t.durationMs,
        liked: Boolean(t.liked),
        addedAt: t.addedAt,
        tags: t.tags,
        ...(t.artistImageUrl ? { artistImageUrl: t.artistImageUrl } : {}),
      })),
    });

    const [plHash, amHash, catHash, apHash] = await Promise.all([
      computeSha256Hex(playlistsJson),
      computeSha256Hex(automixJson),
      computeSha256Hex(catalogMetaJson),
      computeSha256Hex(artistProfilesJson),
    ]);

    const items: LocalSyncItem[] = [
      {
        localId: 'meta:playlists',
        name: 'drck-playlists.json',
        mimeType: 'application/json',
        folderKey: 'playlists',
        sizeBytes: new Blob([playlistsJson]).size,
        modifiedAt: new Date().toISOString(),
        contentHash: plHash,
      },
      {
        localId: 'meta:automix-edits',
        name: 'drck-automix-edits.json',
        mimeType: 'application/json',
        folderKey: 'metadata',
        sizeBytes: new Blob([automixJson]).size,
        modifiedAt: new Date().toISOString(),
        contentHash: amHash,
      },
      {
        localId: 'meta:tracks-index',
        name: 'drck-tracks-index.json',
        mimeType: 'application/json',
        folderKey: 'metadata',
        sizeBytes: new Blob([catalogMetaJson]).size,
        modifiedAt: new Date().toISOString(),
        contentHash: catHash,
      },
      {
        localId: ARTIST_PROFILES_META_LOCAL_ID,
        name: ARTIST_PROFILES_FILE_NAME,
        mimeType: 'application/json',
        folderKey: 'metadata',
        sizeBytes: new Blob([artistProfilesJson]).size,
        modifiedAt: new Date().toISOString(),
        contentHash: apHash,
      },
    ];

    // Include local audio tracks if enabled in backupConfig
    if (backupConfig.includeAudio) {
      for (const track of storedTracks) {
        items.push({
          localId: track.id,
          name: track.fileName || `${track.artist} - ${track.name}.mp3`,
          mimeType: track.mimeType || 'audio/mpeg',
          folderKey: 'media_music',
          sizeBytes: track.sizeBytes,
          modifiedAt: track.addedAt,
        });
      }
    }

    return { items, playlistsJson, automixJson, catalogMetaJson, artistProfilesJson };
  }, [backupConfig.includeAudio, localPlaylists, localTracks]);

  const runBidirectionalSync = useCallback(
    async (opts?: {
      folderIdsOverride?: DriveFolderIdMap;
      silent?: boolean;
      skipEnsureFolders?: boolean;
    }) => {
      if (!getInMemoryDriveAccessToken()) {
        if (!opts?.silent) notify('Conecta Google Drive para sincronizar.', 'warning');
        return;
      }
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;

      setIsBusy(true);
      setConnectionState('syncing');
      setStatusMessage('Preparando sincronización completa con Google Drive...');
      setCloudSyncProgress({
        active: true,
        phase: 'folders',
        message: 'Verificando carpetas de Google Drive...',
        completed: 0,
        total: 0,
        songsImported: 0,
        imagesSynced: 0,
        playlistsSynced: 0,
        remixesSynced: 0,
      });

      try {
        const candidateFolders = opts?.folderIdsOverride || folderIds;
        let resolvedFolderIds = candidateFolders;
        if (!opts?.skipEnsureFolders || !candidateFolders.root || !candidateFolders.media_music) {
          const ensured = await ensureDriveFolders(candidateFolders);
          resolvedFolderIds = ensured.folderIds;
          setFolderIds(resolvedFolderIds);
        }
        const ensured = { folderIds: resolvedFolderIds };

        setCloudSyncProgress((prev) => ({
          ...prev,
          phase: 'metadata',
          message: 'Leyendo canciones, remixes, playlists e imágenes en la nube...',
        }));

        const [
          { items: localItems, playlistsJson, automixJson, catalogMetaJson, artistProfilesJson },
          remoteItems,
          existingRecs,
        ] = await Promise.all([
          buildLocalSyncItems(),
          listAllDriveFilesInFolderTree(ensured.folderIds),
          loadDriveSyncRecords().catch(() => syncRecords),
        ]);

        const plan = computeDriveSyncPlan(localItems, remoteItems, existingRecs);
        setLastSyncPlan(plan);
        setConflicts(plan.conflicts);

        const textPayloads: Record<string, string> = {
          'meta:playlists': playlistsJson,
          'meta:automix-edits': automixJson,
          'meta:tracks-index': catalogMetaJson,
          [ARTIST_PROFILES_META_LOCAL_ID]: artistProfilesJson,
        };

        let uploadedCount = 0;
        let downloadedMetaCount = 0;
        let songsImported = 0;
        let imagesSynced = 0;
        let playlistsSynced = 0;
        let remixesSynced = 0;

        // 1) Upload new/changed local items (metadata JSONs + audio if enabled)
        const uploadOne = async (local: LocalSyncItem, updateFileId?: string) => {
          const parentId = ensured.folderIds[local.folderKey] || ensured.folderIds.root;
          if (!parentId) return;

          if (local.localId in textPayloads) {
            const uploaded = await uploadDriveSmallFile({
              name: local.name,
              mimeType: local.mimeType,
              parentId,
              updateFileId,
              contentText: textPayloads[local.localId],
              appProperties: {
                localId: local.localId,
                folderKey: local.folderKey,
                ...(local.contentHash ? { contentHash: local.contentHash } : {}),
              },
            });
            await upsertDriveSyncRecord({
              localId: local.localId,
              driveFileId: uploaded.id,
              name: local.name,
              mimeType: local.mimeType,
              folderKey: local.folderKey,
              sizeBytes: local.sizeBytes,
              modifiedAt: uploaded.modifiedTime || new Date().toISOString(),
              contentHash: local.contentHash,
              version: Number(uploaded.version || '1') || 1,
              syncState: 'synced',
            });
            uploadedCount += 1;
            return;
          }

          // Audio blob upload
          const blob = await getLocalAudioBlob(local.localId);
          if (!blob) return;
          const dup = !updateFileId ? findDuplicateDriveFile(local, remoteItems) : null;
          if (dup) {
            await upsertDriveSyncRecord({
              localId: local.localId,
              driveFileId: dup.driveFileId,
              name: local.name,
              mimeType: local.mimeType,
              folderKey: local.folderKey,
              sizeBytes: local.sizeBytes,
              modifiedAt: dup.modifiedAt,
              contentHash: dup.contentHash || dup.md5Checksum,
              version: dup.version || 1,
              syncState: 'synced',
            });
            return;
          }

          const uploaded = await uploadDriveResumableFile({
            blob,
            name: local.name,
            mimeType: local.mimeType,
            parentId,
            updateFileId,
            appProperties: {
              localId: local.localId,
              folderKey: local.folderKey,
            },
          });
          await upsertDriveSyncRecord({
            localId: local.localId,
            driveFileId: uploaded.id,
            name: local.name,
            mimeType: local.mimeType,
            folderKey: local.folderKey,
            sizeBytes: blob.size,
            modifiedAt: uploaded.modifiedTime || new Date().toISOString(),
            contentHash: uploaded.md5Checksum,
            version: Number(uploaded.version || '1') || 1,
            syncState: 'synced',
          });
          uploadedCount += 1;
        };

        for (const local of plan.toUploadNew) {
          await uploadOne(local);
        }
        for (const upd of plan.toUploadUpdate) {
          await uploadOne(upd.local, upd.driveFileId);
        }

        // 2) Pull metadata JSON files from Drive (non-destructive merge)
        // Always read playlists, automix/remix edits, tracks index, and artist profiles if present on Drive
        const findRemoteMeta = (localId: string, fallbackFileName: string) =>
          remoteItems.find(
            (r) => r.localId === localId || (r.name || '').toLowerCase() === fallbackFileName.toLowerCase()
          );

        let remotePlaylistsList: LocalPlaylist[] = [];
        let remoteTracksIndex: TrackIndexMetaEntry[] = [];

        const remoteAutomix = findRemoteMeta('meta:automix-edits', 'drck-automix-edits.json');
        if (remoteAutomix) {
          try {
            const blob = await downloadDriveFileBlob(remoteAutomix.driveFileId, remoteAutomix.name);
            const parsed = JSON.parse(await blob.text()) as { edits?: Record<string, TrackEdit> };
            if (parsed.edits && typeof parsed.edits === 'object') {
              const mergedEdits = { ...parsed.edits, ...collectAllStoredTrackEdits() };
              saveRemoteTrackEditsBaseline(mergedEdits);
              remixesSynced = Object.keys(parsed.edits).length;
              downloadedMetaCount += 1;
            }
          } catch {
            // ignore corrupt metadata file
          }
        }

        const remoteArtistProfiles = findRemoteMeta(ARTIST_PROFILES_META_LOCAL_ID, ARTIST_PROFILES_FILE_NAME);
        if (remoteArtistProfiles) {
          try {
            const blob = await downloadDriveFileBlob(remoteArtistProfiles.driveFileId, remoteArtistProfiles.name);
            const parsed = JSON.parse(await blob.text()) as {
              profiles?: CustomArtistProfile[];
              photoMap?: Record<string, string>;
            };
            if (Array.isArray(parsed.profiles) && parsed.profiles.length > 0) {
              const merged = mergeCustomArtistProfilesFromCloud(parsed.profiles);
              imagesSynced += merged.added + merged.updated;
            }
            if (parsed.photoMap && typeof parsed.photoMap === 'object') {
              const photoChanged = mergeSavedArtistsPhotoMap(parsed.photoMap);
              if (photoChanged) imagesSynced += 1;
            }
            downloadedMetaCount += 1;
          } catch {
            // ignore corrupt profiles file
          }
        }

        const remoteIndex = findRemoteMeta('meta:tracks-index', 'drck-tracks-index.json');
        if (remoteIndex) {
          try {
            const blob = await downloadDriveFileBlob(remoteIndex.driveFileId, remoteIndex.name);
            const parsed = JSON.parse(await blob.text()) as { tracks?: TrackIndexMetaEntry[] };
            if (Array.isArray(parsed.tracks)) {
              remoteTracksIndex = parsed.tracks;
              downloadedMetaCount += 1;
            }
          } catch {
            // ignore corrupt index file
          }
        }

        const remotePlaylistsFile = findRemoteMeta('meta:playlists', 'drck-playlists.json');
        if (remotePlaylistsFile) {
          try {
            const blob = await downloadDriveFileBlob(remotePlaylistsFile.driveFileId, remotePlaylistsFile.name);
            const parsed = JSON.parse(await blob.text()) as { playlists?: LocalPlaylist[] };
            if (Array.isArray(parsed.playlists)) {
              remotePlaylistsList = parsed.playlists;
              downloadedMetaCount += 1;
            }
          } catch {
            // ignore corrupt playlists file
          }
        }

        // 3) Auto-import missing audio/remix tracks from Google Drive (MEDIA/MUSIC, EXPORTS, PROJECTS/DJ PROJECTS)
        let currentLocalTracks = await listLocalAudio().catch(() => localTracks);
        const audioRemoteItems = remoteItems.filter(isAudioRemoteItem);
        const missingAudioItems = audioRemoteItems.filter(
          (remote) => !findMatchingLocalTrackForRemoteAudio(remote, currentLocalTracks, existingRecs)
        );

        if (missingAudioItems.length > 0) {
          setCloudSyncProgress((prev) => ({
            ...prev,
            phase: 'audio',
            completed: 0,
            total: missingAudioItems.length,
            songsImported: 0,
            remixesSynced,
            message: `Descargando ${missingAudioItems.length} canción(es) y remix(es) desde Google Drive...`,
          }));

          const downloadedRemotes: Array<{ remote: RemoteDriveFileItem; sizeBytes: number }> = [];
          for (let i = 0; i < missingAudioItems.length; i += 1) {
            const remote = missingAudioItems[i];
            setCloudSyncProgress((prev) => ({
              ...prev,
              completed: i,
              message: `Sincronizando audio (${i + 1}/${missingAudioItems.length}): ${remote.name}`,
            }));
            try {
              const blob = await downloadDriveFileBlob(remote.driveFileId, remote.name);
              const audioFile = new File([blob], remote.name, {
                type: remote.mimeType || 'audio/mpeg',
                lastModified: remote.modifiedAt ? new Date(remote.modifiedAt).getTime() : Date.now(),
              });
              const res = await uploadLocalAudio([audioFile]);
              if (res.savedCount > 0) {
                songsImported += res.savedCount;
              }
              downloadedRemotes.push({ remote, sizeBytes: blob.size });
            } catch {
              // continue hydrating remaining songs cleanly
            }
            setCloudSyncProgress((prev) => ({
              ...prev,
              completed: i + 1,
              songsImported,
            }));
          }
          // Re-read IndexedDB once after the entire download batch finishes, then record sync entries
          currentLocalTracks = await listLocalAudio().catch(() => currentLocalTracks);
          for (const { remote, sizeBytes } of downloadedRemotes) {
            const matched = findMatchingLocalTrackForRemoteAudio(remote, currentLocalTracks, existingRecs);
            if (!matched) continue;
            await upsertDriveSyncRecord({
              localId: matched.id,
              driveFileId: remote.driveFileId,
              name: remote.name,
              mimeType: remote.mimeType || 'audio/mpeg',
              folderKey: remote.folderKey || 'media_music',
              sizeBytes: remote.sizeBytes || sizeBytes,
              modifiedAt: remote.modifiedAt || new Date().toISOString(),
              contentHash: remote.contentHash || remote.md5Checksum,
              version: remote.version || 1,
              syncState: 'synced',
            }).catch(() => undefined);
          }
        }

        // 4) Apply saved metadata from drck-tracks-index.json (favorites, BPM, key, tags, artist photos)
        currentLocalTracks = await listLocalAudio().catch(() => currentLocalTracks);
        if (remoteTracksIndex.length > 0 && currentLocalTracks.length > 0) {
          for (const entry of remoteTracksIndex) {
            const entryFile = (entry.fileName || '').trim().toLowerCase();
            const match = currentLocalTracks.find((t) => {
              if (t.id === entry.id) return true;
              const tFile = (t.fileName || '').trim().toLowerCase();
              return Boolean(entryFile && tFile === entryFile && (!entry.sizeBytes || t.sizeBytes === entry.sizeBytes));
            });
            if (!match) continue;
            const patch = buildTrackMetaPatchFromIndexEntry(match, entry);
            if (patch) {
              await updateLocalTrackMeta(match.id, patch).catch(() => undefined);
            }
          }
          currentLocalTracks = await listLocalAudio().catch(() => currentLocalTracks);
        }

        // 5) Merge remote playlists with remapped trackIds so songs play straight away
        if (remotePlaylistsList.length > 0) {
          for (const pl of remotePlaylistsList) {
            if (!pl?.name) continue;
            const remappedIds = remapPlaylistTrackIds(pl.trackIds || [], remoteTracksIndex, currentLocalTracks);
            const existingPl = localPlaylists.find(
              (lp) => lp.id === pl.id || lp.name.trim().toLowerCase() === pl.name.trim().toLowerCase()
            );
            if (!existingPl) {
              await saveNamedLocalPlaylist(pl.name, pl.description, remappedIds);
              playlistsSynced += 1;
            } else {
              const unionIds = Array.from(new Set([...existingPl.trackIds, ...remappedIds]));
              if (unionIds.length > existingPl.trackIds.length) {
                await saveNamedLocalPlaylist(existingPl.name, existingPl.description || pl.description, unionIds);
                playlistsSynced += 1;
              }
            }
          }
        }

        // 6) Hydrate images from Google Drive MEDIA/IMAGES (artist photos & track covers/visuals)
        const imageRemoteItems = remoteItems.filter(isImageRemoteItem);
        const unsyncedImages = imageRemoteItems.filter((img) => {
          const prevRec = existingRecs.find((r) => r.driveFileId === img.driveFileId);
          return !prevRec || (img.modifiedAt && prevRec.modifiedAt !== img.modifiedAt);
        });

        if (unsyncedImages.length > 0) {
          setCloudSyncProgress((prev) => ({
            ...prev,
            phase: 'images',
            completed: 0,
            total: unsyncedImages.length,
            imagesSynced,
            message: `Actualizando ${unsyncedImages.length} imagen(es) desde Google Drive...`,
          }));

          const knownArtists = Array.from(
            new Set([
              ...currentLocalTracks.map((t) => t.artist).filter((a) => Boolean(a && a !== 'Archivo local')),
              ...listCustomArtistProfiles().map((p) => p.name),
            ])
          );

          for (let i = 0; i < unsyncedImages.length; i += 1) {
            const img = unsyncedImages[i];
            const match = matchRemoteImageTarget(img, currentLocalTracks, knownArtists);
            if (match.target !== 'unmatched') {
              try {
                const blob = await downloadDriveFileBlob(img.driveFileId, img.name);
                if (match.target === 'artist_photo') {
                  const dataUrl = await blobToResizedDataUrl(blob, 512);
                  if (dataUrl) {
                    setSavedArtistsPhotoEntry(match.artistName, dataUrl);
                    upsertCustomArtistProfile({ name: match.artistName, photoUrl: dataUrl });
                    await setLocalArtistPhoto(match.artistName, dataUrl).catch(() => undefined);
                    imagesSynced += 1;
                  }
                } else if (match.target === 'track_visual') {
                  const file = new File([blob], img.name, { type: img.mimeType || 'image/jpeg' });
                  await saveLocalTrackVisual(match.trackId, file);
                  imagesSynced += 1;
                }
                await upsertDriveSyncRecord({
                  localId: `img:${img.driveFileId}`,
                  driveFileId: img.driveFileId,
                  name: img.name,
                  mimeType: img.mimeType || 'image/jpeg',
                  folderKey: img.folderKey || 'media_images',
                  sizeBytes: img.sizeBytes || blob.size,
                  modifiedAt: img.modifiedAt || new Date().toISOString(),
                  contentHash: img.contentHash || img.md5Checksum,
                  version: img.version || 1,
                  syncState: 'synced',
                }).catch(() => undefined);
              } catch {
                // ignore single image failure
              }
            }
            setCloudSyncProgress((prev) => ({
              ...prev,
              completed: i + 1,
              imagesSynced,
            }));
          }
        }

        const nowIso = new Date().toISOString();
        setLastSyncAt(nowIso);
        const updatedRecords = await loadDriveSyncRecords().catch(() => existingRecs);
        setSyncRecords(updatedRecords);

        await saveDriveConfig({
          folderIds: ensured.folderIds,
          accountEmail: accountStatus?.user?.emailAddress || cloudUser?.email || undefined,
          backup: backupConfig,
          lastSyncAt: nowIso,
          lastBackupAt: lastBackupAt || undefined,
        });

        emitDrivePanelEvent('drive_files_changed', {});

        const summaryParts: string[] = [];
        if (songsImported > 0) summaryParts.push(`${songsImported} canción(es)`);
        if (remixesSynced > 0) summaryParts.push(`${remixesSynced} edición(es) remix`);
        if (playlistsSynced > 0) summaryParts.push(`${playlistsSynced} playlist(s)`);
        if (imagesSynced > 0) summaryParts.push(`${imagesSynced} imagen(es)`);
        if (uploadedCount > 0) summaryParts.push(`${uploadedCount} subido(s)`);
        const summaryText =
          summaryParts.length > 0
            ? `Nube actualizada: ${summaryParts.join(' · ')}.`
            : `Todo actualizado desde Google Drive (${audioRemoteItems.length} audios, ${imageRemoteItems.length} imágenes).`;

        setCloudSyncProgress({
          active: false,
          phase: 'done',
          message: summaryText,
          completed: 1,
          total: 1,
          songsImported,
          imagesSynced,
          playlistsSynced,
          remixesSynced,
          lastSummary: summaryText,
        });

        if (plan.conflicts.length > 0) {
          setConnectionState('conflict');
          setStatusMessage(
            `${summaryText} ${plan.conflicts.length} conflicto(s) pendiente(s).`
          );
          pushHistory(
            'conflict',
            `Sincronización completada con ${plan.conflicts.length} conflicto(s) pendiente(s).`,
            'warning'
          );
          if (!opts?.silent) {
            notify(`Se detectaron ${plan.conflicts.length} conflicto(s) por resolver.`, 'warning');
          }
        } else {
          setConnectionState('up_to_date');
          setStatusMessage(summaryText);
          pushHistory('sync', `${summaryText} (${downloadedMetaCount} metadatos).`, 'ok');
          if (!opts?.silent) {
            notify(summaryText, 'success');
          }
        }

        await browseFolder(currentFolderKey, {
          folderId: ensured.folderIds[currentFolderKey] || ensured.folderIds.root,
        });
      } catch (err) {
        setCloudSyncProgress((prev) => ({
          ...prev,
          active: false,
          phase: 'idle',
          message: '',
        }));
        handleDriveError(err, 'No se pudo completar la sincronización con Google Drive.');
      } finally {
        syncInFlightRef.current = false;
        setIsBusy(false);
      }
    },
    [
      accountStatus?.user?.emailAddress,
      backupConfig,
      browseFolder,
      buildLocalSyncItems,
      cloudUser?.email,
      currentFolderKey,
      folderIds,
      handleDriveError,
      lastBackupAt,
      localPlaylists,
      localTracks,
      notify,
      pushHistory,
      saveLocalTrackVisual,
      saveNamedLocalPlaylist,
      setLocalArtistPhoto,
      syncRecords,
      updateLocalTrackMeta,
      uploadLocalAudio,
    ]
  );

  useEffect(() => {
    runBidirectionalSyncRef.current = runBidirectionalSync;
  }, [runBidirectionalSync]);

  const resolveConflict = useCallback(
    async (conflict: DriveConflictItem, strategy: DriveConflictResolution) => {
      const decision = resolveConflictAction(conflict, strategy);
      setIsBusy(true);
      try {
        if (decision.action === 'upload_overwrite') {
          if (
            conflict.localId === 'meta:playlists' ||
            conflict.localId === 'meta:automix-edits' ||
            conflict.localId === 'meta:tracks-index' ||
            conflict.localId === ARTIST_PROFILES_META_LOCAL_ID
          ) {
            const { playlistsJson, automixJson, catalogMetaJson, artistProfilesJson } = await buildLocalSyncItems();
            const text =
              conflict.localId === 'meta:playlists'
                ? playlistsJson
                : conflict.localId === 'meta:automix-edits'
                ? automixJson
                : conflict.localId === ARTIST_PROFILES_META_LOCAL_ID
                ? artistProfilesJson
                : catalogMetaJson;
            const hash = await computeSha256Hex(text);
            const updated = await uploadDriveSmallFile({
              name: conflict.name,
              mimeType: 'application/json',
              updateFileId: conflict.driveFileId,
              contentText: text,
              appProperties: { localId: conflict.localId, folderKey: conflict.folderKey, contentHash: hash },
            });
            await upsertDriveSyncRecord({
              localId: conflict.localId,
              driveFileId: updated.id,
              name: conflict.name,
              mimeType: 'application/json',
              folderKey: conflict.folderKey,
              sizeBytes: new Blob([text]).size,
              modifiedAt: updated.modifiedTime || new Date().toISOString(),
              contentHash: hash,
              version: Number(updated.version || '1') || 1,
              syncState: 'synced',
            });
          } else {
            const blob = await getLocalAudioBlob(conflict.localId);
            if (blob) {
              const updated = await uploadDriveResumableFile({
                blob,
                name: conflict.name,
                mimeType: conflict.local.mimeType,
                updateFileId: conflict.driveFileId,
                appProperties: { localId: conflict.localId, folderKey: conflict.folderKey },
              });
              await upsertDriveSyncRecord({
                localId: conflict.localId,
                driveFileId: updated.id,
                name: conflict.name,
                mimeType: conflict.local.mimeType,
                folderKey: conflict.folderKey,
                sizeBytes: blob.size,
                modifiedAt: updated.modifiedTime || new Date().toISOString(),
                contentHash: updated.md5Checksum,
                version: Number(updated.version || '1') || 1,
                syncState: 'synced',
              });
            }
          }
          pushHistory('conflict', `Conflicto resuelto (mantener local): ${conflict.name}`);
        } else if (decision.action === 'download_overwrite') {
          const blob = await downloadDriveFileBlob(conflict.driveFileId, conflict.name);
          if (conflict.localId === 'meta:playlists') {
            const parsed = JSON.parse(await blob.text()) as { playlists?: LocalPlaylist[] };
            if (Array.isArray(parsed.playlists)) {
              for (const pl of parsed.playlists) {
                await saveNamedLocalPlaylist(pl.name, pl.description, pl.trackIds || []);
              }
            }
          } else if (conflict.localId === 'meta:automix-edits') {
            const parsed = JSON.parse(await blob.text()) as { edits?: Record<string, TrackEdit> };
            if (parsed.edits) {
              saveRemoteTrackEditsBaseline(parsed.edits);
              scheduleCloudAutomixEditsSync(parsed.edits);
            }
          } else if (conflict.localId === ARTIST_PROFILES_META_LOCAL_ID) {
            const parsed = JSON.parse(await blob.text()) as {
              profiles?: CustomArtistProfile[];
              photoMap?: Record<string, string>;
            };
            if (Array.isArray(parsed.profiles)) {
              mergeCustomArtistProfilesFromCloud(parsed.profiles);
            }
            if (parsed.photoMap && typeof parsed.photoMap === 'object') {
              mergeSavedArtistsPhotoMap(parsed.photoMap);
            }
          } else {
            const file = new File([blob], conflict.name, { type: conflict.remote.mimeType });
            await uploadLocalAudio([file]);
          }
          await upsertDriveSyncRecord({
            localId: conflict.localId,
            driveFileId: conflict.driveFileId,
            name: conflict.name,
            mimeType: conflict.remote.mimeType,
            folderKey: conflict.folderKey,
            sizeBytes: conflict.remote.sizeBytes,
            modifiedAt: conflict.remote.modifiedAt,
            contentHash: conflict.remote.contentHash || conflict.remote.md5Checksum,
            version: conflict.remote.version || 1,
            syncState: 'synced',
          });
          pushHistory('conflict', `Conflicto resuelto (mantener Drive): ${conflict.name}`);
        } else {
          // keep_both: upload local copy under non-destructive name
          const parentId = folderIds[conflict.folderKey] || folderIds.root;
          const copyName = decision.copyName || `${conflict.name} (copia local)`;
          if (conflict.localId.startsWith('meta:')) {
            const { playlistsJson, automixJson, catalogMetaJson, artistProfilesJson } = await buildLocalSyncItems();
            const text =
              conflict.localId === 'meta:playlists'
                ? playlistsJson
                : conflict.localId === 'meta:automix-edits'
                ? automixJson
                : conflict.localId === ARTIST_PROFILES_META_LOCAL_ID
                ? artistProfilesJson
                : catalogMetaJson;
            await uploadDriveSmallFile({
              name: copyName,
              mimeType: 'application/json',
              parentId,
              contentText: text,
              appProperties: { folderKey: conflict.folderKey, source: 'conflict-copy' },
            });
          } else {
            const blob = await getLocalAudioBlob(conflict.localId);
            if (blob) {
              await uploadDriveResumableFile({
                blob,
                name: copyName,
                mimeType: conflict.local.mimeType,
                parentId,
                appProperties: { folderKey: conflict.folderKey, source: 'conflict-copy' },
              });
            }
          }
          pushHistory('conflict', `Conflicto resuelto (conservar ambos): ${copyName}`);
        }

        setConflicts((prev) => {
          const next = prev.filter((c) => c.localId !== conflict.localId || c.driveFileId !== conflict.driveFileId);
          setConnectionState(next.length > 0 ? 'conflict' : 'up_to_date');
          return next;
        });
        notify('Conflicto resuelto correctamente.', 'success');
      } catch (err) {
        handleDriveError(err, 'No se pudo resolver el conflicto.');
      } finally {
        setIsBusy(false);
      }
    },
    [buildLocalSyncItems, folderIds, handleDriveError, notify, pushHistory, saveNamedLocalPlaylist, uploadLocalAudio]
  );

  const updateBackupConfig = useCallback(
    async (patch: Partial<DriveBackupConfig>) => {
      const next = { ...backupConfig, ...patch };
      setBackupConfig(next);
      try {
        await saveDriveConfig({
          folderIds,
          accountEmail: accountStatus?.user?.emailAddress || cloudUser?.email || undefined,
          backup: next,
          lastSyncAt: lastSyncAt || undefined,
          lastBackupAt: lastBackupAt || undefined,
        });
      } catch {
        // non-blocking
      }
    },
    [accountStatus?.user?.emailAddress, backupConfig, cloudUser?.email, folderIds, lastBackupAt, lastSyncAt]
  );

  const createBackupSnapshot = useCallback(
    async (kind: 'automatic' | 'manual'): Promise<boolean> => {
      if (!getInMemoryDriveAccessToken()) {
        if (kind === 'manual') notify('Conecta Google Drive para crear un respaldo.', 'warning');
        return false;
      }

      setIsBusy(true);
      setBackgroundBackup({
        active: true,
        kind,
        phase: 'preparing',
        message: kind === 'automatic' ? 'Preparando respaldo automático...' : 'Preparando respaldo manual...',
        lastFinishedAt: lastBackupAt,
      });
      try {
        const ensured = await ensureDriveFolders(folderIds);
        setFolderIds(ensured.folderIds);
        const targetFolderId =
          kind === 'automatic' ? ensured.folderIds.backups_auto : ensured.folderIds.backups_manual;
        if (!targetFolderId) throw new Error('Carpeta de respaldos no disponible.');

        const storedTracks = await listLocalAudio().catch(() => localTracks);
        const automixEdits = collectAllStoredTrackEdits();

        const payload: DriveBackupSnapshotPayload = {
          schemaVersion: 1,
          app: 'DRCK EVENTO',
          kind,
          createdAt: new Date().toISOString(),
          prefs: {
            language: prefs.language,
            compactRows: prefs.compactRows,
          },
          localPlaylists: backupConfig.includeProjects ? localPlaylists : [],
          localTracksMeta: storedTracks.map((t) => ({
            id: t.id,
            name: t.name,
            artist: t.artist,
            album: t.album,
            genre: t.genre,
            bpm: t.bpm,
            musicalKey: t.musicalKey,
            camelot: t.camelot,
            liked: t.liked,
            fileName: t.fileName,
            mimeType: t.mimeType,
            sizeBytes: t.sizeBytes,
            durationMs: t.durationMs,
            addedAt: t.addedAt,
            tags: t.tags,
            ...(t.artistImageUrl ? { artistImageUrl: t.artistImageUrl } : {}),
          })),
          automixEdits: backupConfig.includeProjects ? automixEdits : {},
          artistProfiles: listCustomArtistProfiles(),
          artistPhotoMap: readSavedArtistsPhotoMap(),
        };

        const contentHash = await computeSha256Hex(
          JSON.stringify({
            prefs: payload.prefs,
            playlists: payload.localPlaylists,
            tracks: payload.localTracksMeta,
            edits: payload.automixEdits,
            artistProfiles: payload.artistProfiles,
          })
        );

        if (kind === 'automatic' && contentHash && contentHash === lastBackupHashRef.current) {
          setBackgroundBackup({
            active: false,
            kind,
            phase: 'done',
            message: 'Sin cambios pendientes desde el último respaldo.',
            lastFinishedAt: lastBackupAt,
          });
          return false; // Skip no-op automatic backup
        }

        const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
        const nextVersion = backups.reduce((max, b) => Math.max(max, b.version), 0) + 1;
        const fileName = `drck-backup-${kind}-v${nextVersion}-${stamp}.json`;
        const jsonText = JSON.stringify(payload, null, 2);

        setBackgroundBackup({
          active: true,
          kind,
          phase: 'uploading',
          message: `Subiendo respaldo v${nextVersion} a Google Drive...`,
          lastFinishedAt: lastBackupAt,
        });

        const uploaded = await uploadDriveSmallFile({
          name: fileName,
          mimeType: 'application/json',
          parentId: targetFolderId,
          contentText: jsonText,
          appProperties: {
            kind,
            version: String(nextVersion),
            contentHash,
            folderKey: kind === 'automatic' ? 'backups_auto' : 'backups_manual',
          },
        });

        const entry: DriveBackupEntry = {
          id: `bk_${Date.now()}`,
          driveFileId: uploaded.id,
          name: fileName,
          kind,
          sizeBytes: new Blob([jsonText]).size,
          version: nextVersion,
          itemCount:
            payload.localPlaylists.length +
            payload.localTracksMeta.length +
            Object.keys(payload.automixEdits).length,
          contentHash,
          createdAt: payload.createdAt,
        };

        await saveDriveBackupEntry(entry);

        setBackgroundBackup({
          active: true,
          kind,
          phase: 'pruning',
          message: 'Actualizando historial de respaldos...',
          lastFinishedAt: payload.createdAt,
        });

        const nextBackups = [entry, ...backups];
        const toPrune = selectBackupsToPrune(nextBackups, backupConfig.maxVersions);
        for (const old of toPrune) {
          await deleteDriveFile(old.driveFileId, false).catch(() => undefined);
          await deleteDriveBackupEntry(old.id).catch(() => undefined);
        }
        setBackups(nextBackups.filter((b) => !toPrune.some((p) => p.id === b.id)));

        lastBackupHashRef.current = contentHash;
        if (typeof window !== 'undefined') {
          window.localStorage.setItem(BACKUP_HASH_STORAGE_KEY, contentHash);
        }
        setLastBackupAt(payload.createdAt);

        await saveDriveConfig({
          folderIds: ensured.folderIds,
          accountEmail: accountStatus?.user?.emailAddress || cloudUser?.email || undefined,
          backup: backupConfig,
          lastSyncAt: lastSyncAt || undefined,
          lastBackupAt: payload.createdAt,
        });

        setBackgroundBackup({
          active: false,
          kind,
          phase: 'done',
          message: `Respaldo v${nextVersion} guardado en Drive.`,
          lastFinishedAt: payload.createdAt,
        });

        pushHistory('backup', `Respaldo ${kind === 'automatic' ? 'automático' : 'manual'} creado (${fileName}).`);
        if (kind === 'manual') {
          notify('Respaldo manual guardado en Google Drive.', 'success');
        }
        return true;
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error al crear respaldo.';
        setBackgroundBackup({
          active: false,
          kind,
          phase: 'error',
          message: msg,
          lastFinishedAt: lastBackupAt,
        });
        if (kind === 'manual') {
          handleDriveError(err, 'No se pudo crear el respaldo en Google Drive.');
        }
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [
      accountStatus?.user?.emailAddress,
      backupConfig,
      backups,
      cloudUser?.email,
      folderIds,
      handleDriveError,
      lastSyncAt,
      localPlaylists,
      localTracks,
      notify,
      prefs.compactRows,
      prefs.language,
      pushHistory,
    ]
  );

  const restoreFromBackup = useCallback(
    async (entry: DriveBackupEntry): Promise<boolean> => {
      setIsBusy(true);
      try {
        const blob = await downloadDriveFileBlob(entry.driveFileId, entry.name);
        const parsed = JSON.parse(await blob.text()) as Partial<DriveBackupSnapshotPayload>;

        if (parsed.prefs) {
          updatePrefs({
            language: parsed.prefs.language === 'en' ? 'en' : 'es',
            compactRows: Boolean(parsed.prefs.compactRows),
          });
        }

        let restoredPlaylists = 0;
        if (Array.isArray(parsed.localPlaylists)) {
          for (const pl of parsed.localPlaylists) {
            if (!pl?.name) continue;
            await saveNamedLocalPlaylist(pl.name, pl.description, pl.trackIds || []);
            restoredPlaylists += 1;
          }
        }

        let restoredEdits = 0;
        if (parsed.automixEdits && typeof parsed.automixEdits === 'object') {
          const merged = { ...collectAllStoredTrackEdits(), ...parsed.automixEdits };
          saveRemoteTrackEditsBaseline(merged);
          scheduleCloudAutomixEditsSync(merged);
          restoredEdits = Object.keys(parsed.automixEdits).length;
        }
        if (Array.isArray(parsed.artistProfiles)) {
          mergeCustomArtistProfilesFromCloud(parsed.artistProfiles);
        }
        if (parsed.artistPhotoMap && typeof parsed.artistPhotoMap === 'object') {
          mergeSavedArtistsPhotoMap(parsed.artistPhotoMap);
        }

        pushHistory(
          'restore',
          `Respaldo restaurado: ${entry.name} (${restoredPlaylists} playlist(s), ${restoredEdits} edición(es) AutoMix).`
        );
        notify(`Respaldo restaurado (${restoredPlaylists} playlists, ${restoredEdits} ediciones AutoMix).`, 'success');
        return true;
      } catch (err) {
        handleDriveError(err, 'No se pudo restaurar el respaldo desde Google Drive.');
        return false;
      } finally {
        setIsBusy(false);
      }
    },
    [handleDriveError, notify, pushHistory, saveNamedLocalPlaylist, updatePrefs]
  );

  const deleteBackupRecord = useCallback(
    async (entry: DriveBackupEntry): Promise<boolean> => {
      try {
        await deleteDriveFile(entry.driveFileId, false).catch(() => undefined);
        await deleteDriveBackupEntry(entry.id);
        setBackups((prev) => prev.filter((b) => b.id !== entry.id));
        pushHistory('delete', `Respaldo movido a papelera: ${entry.name}`, 'warning');
        notify('Respaldo eliminado.', 'info');
        return true;
      } catch (err) {
        handleDriveError(err, 'No se pudo eliminar el respaldo.');
        return false;
      }
    },
    [handleDriveError, notify, pushHistory]
  );

  // Automatic periodic backup timer (skips when disconnected, disabled, or unchanged)
  useEffect(() => {
    if (!connected || !backupConfig.enabled) return;
    const timer = window.setInterval(() => {
      if (!getInMemoryDriveAccessToken()) return;
      const shouldRun = shouldTriggerAutoBackup({
        config: backupConfig,
        lastBackupAt,
        hasChanges: true,
      });
      if (shouldRun) {
        void createBackupSnapshot('automatic');
      }
    }, 60_000);
    return () => window.clearInterval(timer);
  }, [backupConfig, connected, createBackupSnapshot, lastBackupAt]);

  const latestActionsRef = useRef<GoogleDriveActionsValue>(null as unknown as GoogleDriveActionsValue);
  latestActionsRef.current = {
    connectDrive,
    reconnectDrive,
    disconnectDrive,
    clearDriveError,
    refreshAccountAndFolders,
    ensureFolderStructure,
    ensureFolderIds,
    browseFolder,
    createFolderInCurrent,
    queueFileUploads,
    pauseUploadTask,
    resumeUploadTask,
    cancelUploadTask,
    retryUploadTask,
    clearCompletedUploads,
    downloadFileToBrowser,
    importDriveAudioToLibrary,
    deleteRemoteFile,
    fetchRevisions,
    runBidirectionalSync,
    resolveConflict,
    updateBackupConfig,
    createBackupSnapshot,
    restoreFromBackup,
    deleteBackupRecord,
  };

  // Stable action proxies: consumers of useGoogleDriveActions() never re-render on upload/sync progress ticks
  const stableActions = useMemo<GoogleDriveActionsValue>(
    () => ({
      connectDrive: (opts) => latestActionsRef.current.connectDrive(opts),
      reconnectDrive: () => latestActionsRef.current.reconnectDrive(),
      disconnectDrive: () => latestActionsRef.current.disconnectDrive(),
      clearDriveError: () => latestActionsRef.current.clearDriveError(),
      refreshAccountAndFolders: () => latestActionsRef.current.refreshAccountAndFolders(),
      ensureFolderStructure: () => latestActionsRef.current.ensureFolderStructure(),
      ensureFolderIds: () => latestActionsRef.current.ensureFolderIds(),
      browseFolder: (key, opts) => latestActionsRef.current.browseFolder(key, opts),
      createFolderInCurrent: (name) => latestActionsRef.current.createFolderInCurrent(name),
      queueFileUploads: (files, targetFolderKey, opts) =>
        latestActionsRef.current.queueFileUploads(files, targetFolderKey, opts),
      pauseUploadTask: (id) => latestActionsRef.current.pauseUploadTask(id),
      resumeUploadTask: (id) => latestActionsRef.current.resumeUploadTask(id),
      cancelUploadTask: (id) => latestActionsRef.current.cancelUploadTask(id),
      retryUploadTask: (id) => latestActionsRef.current.retryUploadTask(id),
      clearCompletedUploads: () => latestActionsRef.current.clearCompletedUploads(),
      downloadFileToBrowser: (file) => latestActionsRef.current.downloadFileToBrowser(file),
      importDriveAudioToLibrary: (file) => latestActionsRef.current.importDriveAudioToLibrary(file),
      deleteRemoteFile: (fileId, name, permanent) =>
        latestActionsRef.current.deleteRemoteFile(fileId, name, permanent),
      fetchRevisions: (fileId) => latestActionsRef.current.fetchRevisions(fileId),
      runBidirectionalSync: (opts) => latestActionsRef.current.runBidirectionalSync(opts),
      resolveConflict: (conflict, strategy) =>
        latestActionsRef.current.resolveConflict(conflict, strategy),
      updateBackupConfig: (patch) => latestActionsRef.current.updateBackupConfig(patch),
      createBackupSnapshot: (kind) => latestActionsRef.current.createBackupSnapshot(kind),
      restoreFromBackup: (entry) => latestActionsRef.current.restoreFromBackup(entry),
      deleteBackupRecord: (entry) => latestActionsRef.current.deleteBackupRecord(entry),
    }),
    []
  );

  const stateValue = useMemo<GoogleDriveStateValue>(
    () => ({
      connected,
      connectionState,
      statusMessage,
      accountStatus,
      folderIds,
      currentFolderKey,
      currentFolderId,
      folderFiles,
      folderLoading,
      nextPageToken,
      syncRecords,
      conflicts,
      lastSyncAt,
      lastBackupAt,
      lastSyncPlan,
      backupConfig,
      backups,
      uploadQueue,
      history,
      isBusy,
      folderProvisioning,
      folderProvisionDetails,
      tokenExpired,
      cloudSyncProgress,
      backgroundBackup,
    }),
    [
      accountStatus,
      backgroundBackup,
      backupConfig,
      backups,
      cloudSyncProgress,
      conflicts,
      connected,
      connectionState,
      currentFolderId,
      currentFolderKey,
      folderFiles,
      folderIds,
      folderLoading,
      folderProvisionDetails,
      folderProvisioning,
      history,
      isBusy,
      lastBackupAt,
      lastSyncAt,
      lastSyncPlan,
      nextPageToken,
      statusMessage,
      syncRecords,
      tokenExpired,
      uploadQueue,
    ]
  );

  const value = useMemo<GoogleDriveContextValue>(
    () => ({
      ...stateValue,
      ...stableActions,
    }),
    [stateValue, stableActions]
  );

  return (
    <GoogleDriveActionsContext.Provider value={stableActions}>
      <GoogleDriveStateContext.Provider value={stateValue}>
        <GoogleDriveContext.Provider value={value}>{children}</GoogleDriveContext.Provider>
      </GoogleDriveStateContext.Provider>
    </GoogleDriveActionsContext.Provider>
  );
};

export function useGoogleDriveState(): GoogleDriveStateValue {
  const ctx = useContext(GoogleDriveStateContext);
  if (!ctx) {
    throw new Error('useGoogleDriveState debe usarse dentro de GoogleDriveProvider.');
  }
  return ctx;
}

export function useGoogleDriveActions(): GoogleDriveActionsValue {
  const ctx = useContext(GoogleDriveActionsContext);
  if (!ctx) {
    throw new Error('useGoogleDriveActions debe usarse dentro de GoogleDriveProvider.');
  }
  return ctx;
}

export function useGoogleDrive(): GoogleDriveContextValue {
  const ctx = useContext(GoogleDriveContext);
  if (!ctx) {
    throw new Error('useGoogleDrive debe usarse dentro de GoogleDriveProvider.');
  }
  return ctx;
}
