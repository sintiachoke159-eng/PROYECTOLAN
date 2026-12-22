import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowLeft,
  ArrowUp,
  CheckCircle2,
  ChevronRight,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  Grid2x2,
  List,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayer } from '../../context/PlayerContext';
import {
  collectDroppedFiles,
  filterFilesForDriveFolder,
} from '../../services/driveDirectoryDrop';
import { DRIVE_FOLDER_TREE, type DriveFolderKey } from '../../services/driveSyncEngine';
import { saveLocalVideo } from '../../services/localVideoStore';
import { DriveClassicToolsPanel } from '../drive/DriveClassicToolsPanel';
import { DriveCloudSyncPanel } from '../drive/DriveCloudSyncPanel';
import { DriveFilesBrowser } from '../drive/DriveFilesBrowser';
import { DriveMusicVault } from '../drive/DriveMusicVault';
import { DrivePlaylistQueue } from '../drive/DrivePlaylistQueue';
import {
  formatBytesShort,
  formatDateShort,
  getMountedDiskFolders,
  getOrCreateDiskFileUrl,
  ingestPickedDirectoryFiles,
  listDirectoryLevel,
  removeMountedDiskFolder,
  subscribeMountedDiskFolders,
  type DiskAudioFile,
  type DiskRootFolder,
} from '../../services/explorerSessionStore';
import { formatDuration } from '../../services/spotifyClient';
import type { LocalAudioTrack } from '../../types/spotify';
import {
  WinAudioFileIcon,
  WinDriveBadgeIcon,
  WinFolderIcon,
  WinMusicFolderIcon,
} from './ExplorerIcons';

type ExplorerViewMode = 'details' | 'grid';
type SortField = 'name' | 'type' | 'size' | 'date';
type SortDir = 'asc' | 'desc';

/**
 * Virtual path inside Disco local (C:):
 *  - { root: 'c-root' } => Root of Disco local (C:)
 *  - { root: 'library', sub: '' | 'by-artist' | 'by-genre' | 'all' | 'artist:<name>' | 'genre:<name>' }
 *  - { root: 'playlists', playlistId?: string }
 *  - { root: 'disk', folderId: string, relPath: string }
 */
type ExplorerLocation =
  | { root: 'c-root' }
  | { root: 'drive-vault' }
  | { root: 'drive-sync' }
  | { root: 'drive-queue' }
  | { root: 'drive-files'; folderKey: DriveFolderKey }
  | { root: 'drive-backups' }
  | { root: 'drive-conflicts' }
  | { root: 'drive-history' }
  | { root: 'library'; sub: string }
  | { root: 'playlists'; playlistId?: string }
  | { root: 'disk'; folderId: string; relPath: string };

interface PreviewState {
  id: string;
  name: string;
  url: string;
  playing: boolean;
}

const sameLocation = (a: ExplorerLocation, b: ExplorerLocation): boolean => {
  if (a.root !== b.root) return false;
  if (a.root === 'drive-files' && b.root === 'drive-files') return a.folderKey === b.folderKey;
  if (a.root === 'library' && b.root === 'library') return a.sub === b.sub;
  if (a.root === 'playlists' && b.root === 'playlists') return a.playlistId === b.playlistId;
  if (a.root === 'disk' && b.root === 'disk') {
    return a.folderId === b.folderId && a.relPath === b.relPath;
  }
  return true;
};

interface LocalDriveCViewProps {
  initialSub?: string;
}

function parseSubToLocation(sub?: string): ExplorerLocation {
  if (!sub) return { root: 'c-root' };
  if (sub === 'drive-vault') return { root: 'drive-vault' };
  if (sub === 'drive-sync') return { root: 'drive-sync' };
  if (sub === 'drive-queue') return { root: 'drive-queue' };
  if (sub === 'drive-files') return { root: 'drive-files', folderKey: 'root' };
  if (sub.startsWith('drive-files/')) {
    const key = sub.slice('drive-files/'.length) as DriveFolderKey;
    const valid = DRIVE_FOLDER_TREE.some((def) => def.key === key);
    return { root: 'drive-files', folderKey: valid ? key : 'root' };
  }
  if (sub === 'drive-backups') return { root: 'drive-backups' };
  if (sub === 'drive-conflicts') return { root: 'drive-conflicts' };
  if (sub === 'drive-history') return { root: 'drive-history' };
  if (sub === 'library') return { root: 'library', sub: '' };
  if (sub === 'library/all') return { root: 'library', sub: 'all' };
  if (sub === 'library/by-artist') return { root: 'library', sub: 'by-artist' };
  if (sub === 'library/by-genre') return { root: 'library', sub: 'by-genre' };
  if (sub.startsWith('library/artist:')) {
    return { root: 'library', sub: `artist:${sub.slice('library/artist:'.length)}` };
  }
  if (sub.startsWith('library/genre:')) {
    return { root: 'library', sub: `genre:${sub.slice('library/genre:'.length)}` };
  }
  if (sub === 'playlists') return { root: 'playlists' };
  if (sub.startsWith('playlists/')) {
    return { root: 'playlists', playlistId: sub.slice('playlists/'.length) };
  }
  if (sub.startsWith('disk/')) {
    const rest = sub.slice('disk/'.length);
    const slashIdx = rest.indexOf('/');
    if (slashIdx === -1) {
      return { root: 'disk', folderId: rest, relPath: '' };
    }
    return {
      root: 'disk',
      folderId: rest.slice(0, slashIdx),
      relPath: rest.slice(slashIdx + 1),
    };
  }
  return { root: 'c-root' };
}

function locationToSub(loc: ExplorerLocation): string | undefined {
  switch (loc.root) {
    case 'c-root':
      return undefined;
    case 'drive-vault':
      return 'drive-vault';
    case 'drive-sync':
      return 'drive-sync';
    case 'drive-queue':
      return 'drive-queue';
    case 'drive-files':
      return loc.folderKey === 'root' ? 'drive-files' : `drive-files/${loc.folderKey}`;
    case 'drive-backups':
      return 'drive-backups';
    case 'drive-conflicts':
      return 'drive-conflicts';
    case 'drive-history':
      return 'drive-history';
    case 'library':
      return loc.sub ? `library/${loc.sub}` : 'library';
    case 'playlists':
      return loc.playlistId ? `playlists/${loc.playlistId}` : 'playlists';
    case 'disk':
      return loc.relPath ? `disk/${loc.folderId}/${loc.relPath}` : `disk/${loc.folderId}`;
  }
}

function formatDriveDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const LocalDriveCView: React.FC<LocalDriveCViewProps> = ({ initialSub }) => {
  const { notify, prefs, navigate } = useAuth();
  const { cloudUser } = useCloudSync();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();
  const preparedFoldersCount = useMemo(
    () => DRIVE_FOLDER_TREE.filter((f) => Boolean(drive.folderIds[f.key])).length,
    [drive.folderIds]
  );
  const {
    localTracks,
    localPlaylists,
    activeLocalTrackId,
    isPlaying,
    playLocalTrack,
    playLocalPlaylist,
    togglePlay,
    addToQueue,
    downloadLocalTrack,
    uploadLocalAudio,
    syncWithCloud,
  } = usePlayer();

  const dirInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  const [mountedFolders, setMountedFolders] = useState<DiskRootFolder[]>(() => getMountedDiskFolders());
  const [history, setHistory] = useState<ExplorerLocation[]>(() => [parseSubToLocation(initialSub)]);
  const [historyIdx, setHistoryIdx] = useState(0);
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('details');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortField, setSortField] = useState<SortField>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [importingBusy, setImportingBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [dropHoverFolderKey, setDropHoverFolderKey] = useState<DriveFolderKey | null>(null);
  const [folderSyncState, setFolderSyncState] = useState<
    Record<string, 'uploading' | 'syncing' | 'done'>
  >({});

  const location = history[historyIdx] || { root: 'c-root' };

  const lastSelfSubRef = useRef<string | null>(null);

  useEffect(() => {
    const normalized = initialSub || '';
    if (lastSelfSubRef.current !== null && lastSelfSubRef.current === normalized) {
      lastSelfSubRef.current = null;
      return;
    }
    lastSelfSubRef.current = null;
    const target = parseSubToLocation(initialSub);
    setHistory([target]);
    setHistoryIdx(0);
    setSelectedKey(null);
    setSearchQuery('');
  }, [initialSub]);

  useEffect(() => {
    return subscribeMountedDiskFolders(() => {
      setMountedFolders([...getMountedDiskFolders()]);
    });
  }, []);

  useEffect(() => {
    if (!preview || !previewAudioRef.current) return;
    const audio = previewAudioRef.current;
    if (audio.src !== preview.url) {
      audio.src = preview.url;
    }
    if (preview.playing) {
      audio.play().catch(() => {
        setPreview((prev) => (prev ? { ...prev, playing: false } : null));
      });
    } else {
      audio.pause();
    }
  }, [preview]);

  const navigateTo = (next: ExplorerLocation) => {
    if (sameLocation(location, next)) return;
    const nextSub = locationToSub(next);
    lastSelfSubRef.current = nextSub || '';
    setHistory((prev) => [...prev.slice(0, historyIdx + 1), next]);
    setHistoryIdx((prev) => prev + 1);
    setSelectedKey(null);
    setSearchQuery('');
    navigate({ name: 'explorer', folder: 'drive-c', sub: nextSub });
  };

  const canGoBack = historyIdx > 0;
  const goBack = () => {
    if (!canGoBack) return;
    const prevLoc = history[historyIdx - 1];
    setHistoryIdx((prev) => prev - 1);
    setSelectedKey(null);
    if (prevLoc) {
      const prevSub = locationToSub(prevLoc);
      lastSelfSubRef.current = prevSub || '';
      navigate({ name: 'explorer', folder: 'drive-c', sub: prevSub });
    }
  };

  const goUp = () => {
    if (location.root === 'c-root') return;
    if (location.root === 'drive-files') {
      const def = DRIVE_FOLDER_TREE.find((d) => d.key === location.folderKey);
      if (def?.parentKey) {
        navigateTo({ root: 'drive-files', folderKey: def.parentKey });
      } else {
        navigateTo({ root: 'c-root' });
      }
      return;
    }
    if (
      location.root === 'drive-vault' ||
      location.root === 'drive-sync' ||
      location.root === 'drive-queue' ||
      location.root === 'drive-backups' ||
      location.root === 'drive-conflicts' ||
      location.root === 'drive-history'
    ) {
      navigateTo({ root: 'c-root' });
      return;
    }
    if (location.root === 'library') {
      if (location.sub.startsWith('artist:')) {
        navigateTo({ root: 'library', sub: 'by-artist' });
      } else if (location.sub.startsWith('genre:')) {
        navigateTo({ root: 'library', sub: 'by-genre' });
      } else if (location.sub) {
        navigateTo({ root: 'library', sub: '' });
      } else {
        navigateTo({ root: 'c-root' });
      }
      return;
    }
    if (location.root === 'playlists') {
      if (location.playlistId) {
        navigateTo({ root: 'playlists' });
      } else {
        navigateTo({ root: 'c-root' });
      }
      return;
    }
    if (location.root === 'disk') {
      const parts = location.relPath.split('/').filter(Boolean);
      if (parts.length > 0) {
        navigateTo({
          root: 'disk',
          folderId: location.folderId,
          relPath: parts.slice(0, -1).join('/'),
        });
      } else {
        navigateTo({ root: 'c-root' });
      }
    }
  };

  const activeMountedRoot = useMemo(() => {
    if (location.root !== 'disk') return null;
    return mountedFolders.find((f) => f.id === location.folderId) || null;
  }, [location, mountedFolders]);

  const artistGroups = useMemo(() => {
    const map = new Map<string, LocalAudioTrack[]>();
    for (const tr of localTracks) {
      const key = (tr.artist || (isEs ? 'Artista desconocido' : 'Unknown artist')).trim();
      const arr = map.get(key) || [];
      arr.push(tr);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'es'));
  }, [isEs, localTracks]);

  const genreGroups = useMemo(() => {
    const map = new Map<string, LocalAudioTrack[]>();
    for (const tr of localTracks) {
      const key = (tr.genre || (isEs ? 'Sin género' : 'Uncategorized')).trim();
      const arr = map.get(key) || [];
      arr.push(tr);
      map.set(key, arr);
    }
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0], 'es'));
  }, [isEs, localTracks]);

  const totalLibraryBytes = useMemo(
    () => localTracks.reduce((acc, tr) => acc + (tr.sizeBytes || 0), 0),
    [localTracks]
  );

  const handlePickDirectory = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const mounted = ingestPickedDirectoryFiles(files);
    e.target.value = '';
    if (!mounted) {
      notify(
        isEs
          ? 'No se encontraron archivos de audio compatibles en esa carpeta.'
          : 'No supported audio files were found in that folder.',
        'info'
      );
      return;
    }
    notify(
      isEs
        ? `Carpeta «${mounted.name}» abierta (${mounted.fileCount} audios).`
        : `Opened folder "${mounted.name}" (${mounted.fileCount} audio files).`,
      'success'
    );
    navigateTo({ root: 'disk', folderId: mounted.id, relPath: '' });
  };

  const uploadTotals = useMemo(() => {
    const active = drive.uploadQueue.filter(
      (u) => u.status === 'queued' || u.status === 'uploading' || u.status === 'paused'
    );
    const total = drive.uploadQueue.reduce((sum, u) => sum + u.sizeBytes, 0);
    const uploaded = drive.uploadQueue.reduce((sum, u) => sum + u.uploadedBytes, 0);
    const percent = total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 0;
    return { activeCount: active.length, total, uploaded, percent };
  }, [drive.uploadQueue]);

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    e.target.value = '';
    setImportingBusy(true);
    try {
      const res = await uploadLocalAudio(fileArray, { sortByArtistAndOrder: true });
      const canQueueDrive = drive.connected && !drive.tokenExpired;
      if (canQueueDrive) {
        await drive.queueFileUploads(fileArray, 'media_music', { syncAfterUpload: true });
      }
      if (res.savedCount > 0) {
        notify(
          canQueueDrive
            ? isEs
              ? `${res.savedCount} archivo(s) guardados en local y enviados a Google Drive.`
              : `${res.savedCount} file(s) saved locally and queued to Google Drive.`
            : isEs
            ? `${res.savedCount} archivo(s) guardados en Música local.`
            : `${res.savedCount} file(s) saved to Local Music.`,
          'success'
        );
      } else if (canQueueDrive) {
        notify(
          isEs
            ? `${fileArray.length} archivo(s) enviados a sincronizar con Google Drive.`
            : `${fileArray.length} file(s) queued to sync with Google Drive.`,
          'info'
        );
      }
    } finally {
      setImportingBusy(false);
    }
  };

  const handleImportDiskFiles = async (diskFiles: DiskAudioFile[], label: string) => {
    if (diskFiles.length === 0 || importingBusy) return;
    setImportingBusy(true);
    try {
      const rawFiles = diskFiles.map((df) => df.file);
      const res = await uploadLocalAudio(rawFiles, { sortByArtistAndOrder: true });
      const canQueueDrive = drive.connected && !drive.tokenExpired;
      if (canQueueDrive) {
        await drive.queueFileUploads(rawFiles, 'media_music', { syncAfterUpload: true });
      }
      if (res.savedCount > 0) {
        notify(
          canQueueDrive
            ? isEs
              ? `${res.savedCount} canción(es) de «${label}» importadas y enviadas a Google Drive.`
              : `Imported ${res.savedCount} track(s) from "${label}" and queued to Google Drive.`
            : isEs
            ? `${res.savedCount} canción(es) de «${label}» importadas a la biblioteca.`
            : `Imported ${res.savedCount} track(s) from "${label}".`,
          'success'
        );
      } else if (res.skippedDuplicates > 0) {
        notify(
          isEs
            ? `Las canciones de «${label}» ya estaban guardadas.`
            : `Tracks from "${label}" were already saved.`,
          'info'
        );
      }
    } finally {
      setImportingBusy(false);
    }
  };

  const handleDropOnDriveDirectoryCard = async (
    e: React.DragEvent<HTMLButtonElement>,
    folderKey: DriveFolderKey,
    folderName: string
  ) => {
    e.preventDefault();
    e.stopPropagation();
    setDropHoverFolderKey(null);

    const dropped = await collectDroppedFiles(e.dataTransfer);
    if (dropped.length === 0) return;

    if (!drive.connected) {
      notify(
        isEs
          ? 'Conecta Google Drive para subir y sincronizar automáticamente en esta carpeta.'
          : 'Connect Google Drive to upload and auto-sync to this folder.',
        'warning'
      );
      void drive.connectDrive();
      return;
    }
    if (drive.tokenExpired) {
      void drive.reconnectDrive();
      return;
    }

    const { accepted, rejectedCount } = filterFilesForDriveFolder(dropped, folderKey);
    if (accepted.length === 0) {
      notify(
        isEs
          ? `Ningún archivo compatible para «${folderName}».`
          : `No compatible files for "${folderName}".`,
        'warning'
      );
      return;
    }

    const targetKey = folderKey === 'root' ? undefined : folderKey;
    setFolderSyncState((prev) => ({ ...prev, [folderKey]: 'uploading' }));
    try {
      // Save locally too when dropped on audio or video folders
      if (folderKey === 'media_music' || folderKey === 'projects_audio') {
        await uploadLocalAudio(accepted, { sortByArtistAndOrder: true }).catch(() => undefined);
      } else if (folderKey === 'media_videos' || folderKey === 'projects_video') {
        const videoCat = folderKey === 'projects_video' ? 'projects-video' : 'clips';
        for (const vf of accepted) {
          await saveLocalVideo(vf, videoCat).catch(() => undefined);
        }
      }

      // Step 1: Upload directly to the target Drive directory
      const uploadRes = await drive.queueFileUploads(accepted, targetKey, {
        skipRefresh: true,
      });

      // Step 2: Automatically sync folder + cloud metadata
      setFolderSyncState((prev) => ({ ...prev, [folderKey]: 'syncing' }));
      await Promise.all([
        drive.runBidirectionalSync({ silent: true, skipEnsureFolders: true }),
        cloudUser ? syncWithCloud({ force: true }).catch(() => undefined) : Promise.resolve(),
      ]);

      // Step 3: Trigger background backup automatically when enabled
      if (drive.backupConfig.enabled && drive.backupConfig.onSaveProject) {
        void drive.createBackupSnapshot('automatic');
      }

      setFolderSyncState((prev) => ({ ...prev, [folderKey]: 'done' }));
      window.setTimeout(() => {
        setFolderSyncState((prev) => {
          if (prev[folderKey] !== 'done') return prev;
          const next = { ...prev };
          delete next[folderKey];
          return next;
        });
      }, 4000);

      const skippedNote =
        rejectedCount > 0
          ? isEs
            ? ` (${rejectedCount} omitido(s) por formato)`
            : ` (${rejectedCount} skipped)`
          : '';
      notify(
        isEs
          ? `«${folderName}»: ${uploadRes.uploadedCount || accepted.length} archivo(s) subidos y sincronizados automáticamente${skippedNote}.`
          : `"${folderName}": ${uploadRes.uploadedCount || accepted.length} file(s) uploaded and auto-synced${skippedNote}.`,
        uploadRes.failedCount > 0 ? 'warning' : 'success'
      );
    } catch {
      setFolderSyncState((prev) => {
        const next = { ...prev };
        delete next[folderKey];
        return next;
      });
    }
  };

  const togglePreviewDiskFile = (df: DiskAudioFile) => {
    const url = getOrCreateDiskFileUrl(df);
    setPreview((prev) => {
      if (prev && prev.id === df.id) {
        return { ...prev, playing: !prev.playing };
      }
      return { id: df.id, name: df.name, url, playing: true };
    });
  };

  // Build breadcrumbs for address bar
  const breadcrumbs: Array<{ label: string; loc: ExplorerLocation }> = useMemo(() => {
    const items: Array<{ label: string; loc: ExplorerLocation }> = [
      { label: 'Disco local (C:)', loc: { root: 'c-root' } },
    ];
    if (location.root === 'drive-files') {
      items.push({
        label: isEs ? 'Archivos y Carpetas' : 'Files & Folders',
        loc: { root: 'drive-files', folderKey: 'root' },
      });
      const chain: DriveFolderKey[] = [];
      let cur: DriveFolderKey | null = location.folderKey;
      while (cur && cur !== 'root') {
        chain.unshift(cur);
        cur = DRIVE_FOLDER_TREE.find((d) => d.key === cur)?.parentKey || null;
      }
      for (const key of chain) {
        const def = DRIVE_FOLDER_TREE.find((d) => d.key === key);
        if (def) {
          items.push({ label: def.name, loc: { root: 'drive-files', folderKey: key } });
        }
      }
    } else if (location.root === 'drive-vault') {
      items.push({ label: 'Music Vault', loc: { root: 'drive-vault' } });
    } else if (location.root === 'drive-sync') {
      items.push({ label: 'Cloud Sync', loc: { root: 'drive-sync' } });
    } else if (location.root === 'drive-queue') {
      items.push({ label: 'Playlist Queue Manager', loc: { root: 'drive-queue' } });
    } else if (location.root === 'drive-backups') {
      items.push({ label: isEs ? 'Respaldos' : 'Backups', loc: { root: 'drive-backups' } });
    } else if (location.root === 'drive-conflicts') {
      items.push({ label: isEs ? 'Conflictos' : 'Conflicts', loc: { root: 'drive-conflicts' } });
    } else if (location.root === 'drive-history') {
      items.push({ label: isEs ? 'Historial' : 'History', loc: { root: 'drive-history' } });
    } else if (location.root === 'library') {
      items.push({ label: isEs ? 'Música guardada' : 'Saved Music', loc: { root: 'library', sub: '' } });
      if (location.sub === 'by-artist' || location.sub.startsWith('artist:')) {
        items.push({ label: isEs ? 'Por artista' : 'By artist', loc: { root: 'library', sub: 'by-artist' } });
        if (location.sub.startsWith('artist:')) {
          items.push({
            label: location.sub.slice('artist:'.length),
            loc: { root: 'library', sub: location.sub },
          });
        }
      } else if (location.sub === 'by-genre' || location.sub.startsWith('genre:')) {
        items.push({ label: isEs ? 'Por género' : 'By genre', loc: { root: 'library', sub: 'by-genre' } });
        if (location.sub.startsWith('genre:')) {
          items.push({
            label: location.sub.slice('genre:'.length),
            loc: { root: 'library', sub: location.sub },
          });
        }
      } else if (location.sub === 'all') {
        items.push({ label: isEs ? 'Todas las pistas' : 'All tracks', loc: { root: 'library', sub: 'all' } });
      }
    } else if (location.root === 'playlists') {
      items.push({ label: isEs ? 'Playlists locales' : 'Local playlists', loc: { root: 'playlists' } });
      if (location.playlistId) {
        const pl = localPlaylists.find((p) => p.id === location.playlistId);
        if (pl) items.push({ label: pl.name, loc: { root: 'playlists', playlistId: pl.id } });
      }
    } else if (location.root === 'disk' && activeMountedRoot) {
      items.push({
        label: activeMountedRoot.name,
        loc: { root: 'disk', folderId: activeMountedRoot.id, relPath: '' },
      });
      const parts = location.relPath.split('/').filter(Boolean);
      parts.forEach((seg, i) => {
        items.push({
          label: seg,
          loc: {
            root: 'disk',
            folderId: activeMountedRoot.id,
            relPath: parts.slice(0, i + 1).join('/'),
          },
        });
      });
    }
    return items;
  }, [activeMountedRoot, isEs, localPlaylists, location]);

  // Unified row model for the Explorer table/grid
  type RowItem =
    | {
        kind: 'folder';
        key: string;
        name: string;
        meta: string;
        typeLabel: string;
        sizeBytes: number;
        dateMs: number;
        isMusicFolder?: boolean;
        group?: 'drive' | 'storage' | 'local';
        onOpen: () => void;
        onRemove?: () => void;
        onPlayFolder?: () => void;
      }
    | {
        kind: 'library-track';
        key: string;
        name: string;
        artist: string;
        typeLabel: string;
        sizeBytes: number;
        dateMs: number;
        durationMs: number;
        track: LocalAudioTrack;
      }
    | {
        kind: 'disk-file';
        key: string;
        name: string;
        typeLabel: string;
        sizeBytes: number;
        dateMs: number;
        diskFile: DiskAudioFile;
      };

  const rows: RowItem[] = useMemo(() => {
    const out: RowItem[] = [];

    if (location.root === 'c-root') {
      out.push({
        kind: 'folder',
        key: 'root-drive-vault',
        name: 'Music Vault',
        meta: isEs ? 'Biblioteca en la nube' : 'Cloud music library',
        typeLabel: isEs ? 'Panel de Google Drive' : 'Google Drive Panel',
        sizeBytes: 0,
        dateMs: drive.lastSyncAt ? new Date(drive.lastSyncAt).getTime() || 0 : 0,
        isMusicFolder: true,
        group: 'drive',
        onOpen: () => navigateTo({ root: 'drive-vault' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-sync',
        name: 'Cloud Sync',
        meta: isEs ? 'Respaldos y restauración' : 'Backups & restore',
        typeLabel: isEs ? 'Panel de Google Drive' : 'Google Drive Panel',
        sizeBytes: 0,
        dateMs: drive.lastBackupAt ? new Date(drive.lastBackupAt).getTime() || 0 : 0,
        group: 'drive',
        onOpen: () => navigateTo({ root: 'drive-sync' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-queue',
        name: 'Playlist Queue Manager',
        meta: isEs ? 'Listas y cola en la nube' : 'Cloud playlists & queue',
        typeLabel: isEs ? 'Panel de Google Drive' : 'Google Drive Panel',
        sizeBytes: 0,
        dateMs: drive.lastSyncAt ? new Date(drive.lastSyncAt).getTime() || 0 : 0,
        isMusicFolder: true,
        group: 'drive',
        onOpen: () => navigateTo({ root: 'drive-queue' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-files',
        name: isEs ? 'Archivos y Carpetas' : 'Files & Folders',
        meta: `${preparedFoldersCount}/${DRIVE_FOLDER_TREE.length} ${isEs ? 'carpetas' : 'folders'}`,
        typeLabel: isEs ? 'Google Drive (DRCK EVENTO)' : 'Google Drive (DRCK EVENTO)',
        sizeBytes: 0,
        dateMs: drive.lastSyncAt ? new Date(drive.lastSyncAt).getTime() || 0 : 0,
        group: 'storage',
        onOpen: () => navigateTo({ root: 'drive-files', folderKey: 'root' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-backups',
        name: isEs ? 'Respaldos' : 'Backups',
        meta: `${drive.backups.length} ${isEs ? 'versiones' : 'versions'}`,
        typeLabel: isEs ? 'Respaldos de Google Drive' : 'Google Drive Backups',
        sizeBytes: 0,
        dateMs: drive.lastBackupAt ? new Date(drive.lastBackupAt).getTime() || 0 : 0,
        group: 'storage',
        onOpen: () => navigateTo({ root: 'drive-backups' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-conflicts',
        name: isEs ? 'Conflictos' : 'Conflicts',
        meta: `${drive.conflicts.length} ${isEs ? 'activos' : 'active'}`,
        typeLabel: isEs ? 'Conflictos de sincronización' : 'Sync conflicts',
        sizeBytes: 0,
        dateMs: drive.lastSyncAt ? new Date(drive.lastSyncAt).getTime() || 0 : 0,
        group: 'storage',
        onOpen: () => navigateTo({ root: 'drive-conflicts' }),
      });
      out.push({
        kind: 'folder',
        key: 'root-drive-history',
        name: isEs ? 'Historial' : 'History',
        meta: `${drive.history.length} ${isEs ? 'eventos' : 'events'}`,
        typeLabel: isEs ? 'Historial de sincronización' : 'Sync history',
        sizeBytes: 0,
        dateMs: drive.history[0]?.timestamp ? new Date(drive.history[0].timestamp).getTime() || 0 : 0,
        group: 'storage',
        onOpen: () => navigateTo({ root: 'drive-history' }),
      });
      if (localTracks.length > 0) {
        out.push({
          kind: 'folder',
          key: 'root-library',
          name: isEs ? 'Música guardada' : 'Saved Music',
          meta: `${localTracks.length} ${isEs ? 'archivos' : 'files'}`,
          typeLabel: isEs ? 'Carpeta de música' : 'Music folder',
          sizeBytes: totalLibraryBytes,
          dateMs: localTracks.reduce((max, t) => Math.max(max, new Date(t.addedAt).getTime() || 0), 0),
          isMusicFolder: true,
          group: 'local',
          onOpen: () => navigateTo({ root: 'library', sub: '' }),
        });
      }

      const trackIds = new Set(localTracks.map((t) => t.id));
      const nonEmptyPlaylists = localPlaylists.filter((pl) => pl.trackIds.some((id) => trackIds.has(id)));
      if (nonEmptyPlaylists.length > 0) {
        const playlistsSize = nonEmptyPlaylists.reduce((acc, pl) => {
          const trackSet = new Set(pl.trackIds);
          return acc + localTracks.filter((t) => trackSet.has(t.id)).reduce((s, t) => s + (t.sizeBytes || 0), 0);
        }, 0);

        out.push({
          kind: 'folder',
          key: 'root-playlists',
          name: isEs ? 'Playlists locales' : 'Local playlists',
          meta: `${nonEmptyPlaylists.length} ${isEs ? 'carpetas' : 'folders'}`,
          typeLabel: isEs ? 'Carpeta de listas' : 'Playlists folder',
          sizeBytes: playlistsSize,
          dateMs: nonEmptyPlaylists.reduce(
            (max, p) => Math.max(max, new Date(p.updatedAt || p.createdAt).getTime() || 0),
            0
          ),
          isMusicFolder: true,
          group: 'local',
          onOpen: () => navigateTo({ root: 'playlists' }),
        });
      }

      for (const mf of mountedFolders) {
        if (mf.fileCount <= 0) continue;
        out.push({
          kind: 'folder',
          key: `disk-${mf.id}`,
          name: mf.name,
          meta: `${mf.fileCount} ${isEs ? 'audios' : 'audio files'}`,
          typeLabel: isEs ? 'Carpeta del equipo' : 'Local PC folder',
          sizeBytes: mf.totalBytes,
          dateMs: mf.addedAt,
          group: 'local',
          onOpen: () => navigateTo({ root: 'disk', folderId: mf.id, relPath: '' }),
          onRemove: () => removeMountedDiskFolder(mf.id),
        });
      }
    } else if (location.root === 'library') {
      if (location.sub === '') {
        if (localTracks.length > 0) {
          out.push({
            kind: 'folder',
            key: 'lib-all',
            name: isEs ? 'Todas las pistas' : 'All tracks',
            meta: `${localTracks.length} ${isEs ? 'audios' : 'tracks'}`,
            typeLabel: isEs ? 'Carpeta de música' : 'Music folder',
            sizeBytes: totalLibraryBytes,
            dateMs: localTracks.reduce((max, t) => Math.max(max, new Date(t.addedAt).getTime() || 0), 0),
            isMusicFolder: true,
            onOpen: () => navigateTo({ root: 'library', sub: 'all' }),
          });
          out.push({
            kind: 'folder',
            key: 'lib-artist',
            name: isEs ? 'Por artista' : 'By artist',
            meta: `${artistGroups.length} ${isEs ? 'artistas' : 'artists'}`,
            typeLabel: isEs ? 'Carpeta' : 'Folder',
            sizeBytes: totalLibraryBytes,
            dateMs: localTracks.reduce((max, t) => Math.max(max, new Date(t.addedAt).getTime() || 0), 0),
            onOpen: () => navigateTo({ root: 'library', sub: 'by-artist' }),
          });
          out.push({
            kind: 'folder',
            key: 'lib-genre',
            name: isEs ? 'Por género' : 'By genre',
            meta: `${genreGroups.length} ${isEs ? 'géneros' : 'genres'}`,
            typeLabel: isEs ? 'Carpeta' : 'Folder',
            sizeBytes: totalLibraryBytes,
            dateMs: localTracks.reduce((max, t) => Math.max(max, new Date(t.addedAt).getTime() || 0), 0),
            onOpen: () => navigateTo({ root: 'library', sub: 'by-genre' }),
          });
        }
      } else if (location.sub === 'by-artist') {
        for (const [artist, tracks] of artistGroups) {
          out.push({
            kind: 'folder',
            key: `artist-${artist}`,
            name: artist,
            meta: `${tracks.length} ${isEs ? 'pistas' : 'tracks'}`,
            typeLabel: isEs ? 'Artista' : 'Artist',
            sizeBytes: tracks.reduce((s, t) => s + (t.sizeBytes || 0), 0),
            dateMs: tracks.reduce((m, t) => Math.max(m, new Date(t.addedAt).getTime() || 0), 0),
            isMusicFolder: true,
            onOpen: () => navigateTo({ root: 'library', sub: `artist:${artist}` }),
          });
        }
      } else if (location.sub === 'by-genre') {
        for (const [genre, tracks] of genreGroups) {
          out.push({
            kind: 'folder',
            key: `genre-${genre}`,
            name: genre,
            meta: `${tracks.length} ${isEs ? 'pistas' : 'tracks'}`,
            typeLabel: isEs ? 'Género' : 'Genre',
            sizeBytes: tracks.reduce((s, t) => s + (t.sizeBytes || 0), 0),
            dateMs: tracks.reduce((m, t) => Math.max(m, new Date(t.addedAt).getTime() || 0), 0),
            isMusicFolder: true,
            onOpen: () => navigateTo({ root: 'library', sub: `genre:${genre}` }),
          });
        }
      } else {
        const list =
          location.sub === 'all'
            ? localTracks
            : location.sub.startsWith('artist:')
            ? artistGroups.find(([a]) => a === location.sub.slice('artist:'.length))?.[1] || []
            : genreGroups.find(([g]) => g === location.sub.slice('genre:'.length))?.[1] || [];

        for (const tr of list) {
          const extMatch = (tr.fileName || '').match(/\.([a-z0-9]+)$/i);
          const ext = extMatch ? extMatch[1].toUpperCase() : 'AUDIO';
          out.push({
            kind: 'library-track',
            key: `tr-${tr.id}`,
            name: tr.name || tr.fileName,
            artist: tr.artist || '',
            typeLabel: `${ext} Audio`,
            sizeBytes: tr.sizeBytes || 0,
            dateMs: new Date(tr.addedAt).getTime() || 0,
            durationMs: tr.durationMs || 0,
            track: tr,
          });
        }
      }
    } else if (location.root === 'playlists') {
      if (!location.playlistId) {
        for (const pl of localPlaylists) {
          const idSet = new Set(pl.trackIds);
          const plTracks = localTracks.filter((t) => idSet.has(t.id));
          if (plTracks.length === 0) continue;
          out.push({
            kind: 'folder',
            key: `pl-${pl.id}`,
            name: pl.name,
            meta: `${plTracks.length} ${isEs ? 'pistas' : 'tracks'}`,
            typeLabel: isEs ? 'Playlist local' : 'Local playlist',
            sizeBytes: plTracks.reduce((s, t) => s + (t.sizeBytes || 0), 0),
            dateMs: new Date(pl.updatedAt || pl.createdAt).getTime() || 0,
            isMusicFolder: true,
            onOpen: () => navigateTo({ root: 'playlists', playlistId: pl.id }),
            onPlayFolder: () => void playLocalPlaylist(pl),
          });
        }
      } else {
        const pl = localPlaylists.find((p) => p.id === location.playlistId);
        if (pl) {
          const map = new Map(localTracks.map((t) => [t.id, t]));
          for (const id of pl.trackIds) {
            const tr = map.get(id);
            if (!tr) continue;
            const extMatch = (tr.fileName || '').match(/\.([a-z0-9]+)$/i);
            const ext = extMatch ? extMatch[1].toUpperCase() : 'AUDIO';
            out.push({
              kind: 'library-track',
              key: `pltr-${tr.id}`,
              name: tr.name || tr.fileName,
              artist: tr.artist || '',
              typeLabel: `${ext} Audio`,
              sizeBytes: tr.sizeBytes || 0,
              dateMs: new Date(tr.addedAt).getTime() || 0,
              durationMs: tr.durationMs || 0,
              track: tr,
            });
          }
        }
      }
    } else if (location.root === 'disk' && activeMountedRoot) {
      const level = listDirectoryLevel(activeMountedRoot.files, location.relPath);
      for (const folder of level.folders) {
        out.push({
          kind: 'folder',
          key: `dfolder-${folder.path}`,
          name: folder.name,
          meta: `${folder.fileCount} ${isEs ? 'audios' : 'audio files'}`,
          typeLabel: isEs ? 'Carpeta' : 'Folder',
          sizeBytes: folder.totalBytes,
          dateMs: folder.lastModified,
          isMusicFolder: true,
          onOpen: () =>
            navigateTo({
              root: 'disk',
              folderId: activeMountedRoot.id,
              relPath: folder.path,
            }),
        });
      }
      for (const df of level.files) {
        out.push({
          kind: 'disk-file',
          key: `dfile-${df.id}`,
          name: df.name,
          typeLabel: `${df.ext} Audio`,
          sizeBytes: df.sizeBytes,
          dateMs: df.lastModified,
          diskFile: df,
        });
      }
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = q
      ? out.filter((item) => {
          if (item.name.toLowerCase().includes(q)) return true;
          if (item.typeLabel.toLowerCase().includes(q)) return true;
          if (item.kind === 'library-track' && item.artist.toLowerCase().includes(q)) return true;
          return false;
        })
      : out;

    // Folders always first like Windows Explorer, then sorted within group
    const dirFactor = sortDir === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      if (a.kind === 'folder' && b.kind !== 'folder') return -1;
      if (a.kind !== 'folder' && b.kind === 'folder') return 1;
      switch (sortField) {
        case 'size':
          return (a.sizeBytes - b.sizeBytes) * dirFactor;
        case 'date':
          return (a.dateMs - b.dateMs) * dirFactor;
        case 'type':
          return a.typeLabel.localeCompare(b.typeLabel, 'es') * dirFactor;
        case 'name':
        default:
          return a.name.localeCompare(b.name, 'es') * dirFactor;
      }
    });

    return filtered;
  }, [
    activeMountedRoot,
    artistGroups,
    genreGroups,
    isEs,
    localPlaylists,
    localTracks,
    location,
    mountedFolders,
    playLocalPlaylist,
    preparedFoldersCount,
    drive.lastSyncAt,
    drive.lastBackupAt,
    drive.backups.length,
    drive.conflicts.length,
    drive.history,
    searchQuery,
    sortDir,
    sortField,
    totalLibraryBytes,
  ]);

  const currentDiskFilesInFolder = useMemo(() => {
    if (location.root !== 'disk' || !activeMountedRoot) return [];
    const level = listDirectoryLevel(activeMountedRoot.files, location.relPath);
    return level.files;
  }, [activeMountedRoot, location]);

  const totalViewBytes = useMemo(() => rows.reduce((s, r) => s + r.sizeBytes, 0), [rows]);

  const toggleSort = (field: SortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    }
  };

  return (
    <div className="min-h-full w-full bg-[#060606] text-white font-['Segoe_UI',system-ui,-apple-system,sans-serif] flex flex-col">
      {/* Hidden inputs for real local PC folder & file browsing */}
      <input
        ref={dirInputRef}
        type="file"
        multiple
        onChange={handlePickDirectory}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac,.opus,.aiff,.aif"
        multiple
        onChange={(e) => void handleUploadFiles(e)}
        className="hidden"
      />
      <audio
        ref={previewAudioRef}
        onEnded={() => setPreview((prev) => (prev ? { ...prev, playing: false } : null))}
        className="hidden"
      />

      {/* Compact Single-Row Navigation, Address Bar & Top-Right Upload Corner */}
      <div className="px-3 sm:px-4 py-1.5 border-b border-white/[0.06] bg-[#0b0b0b] flex items-center gap-1.5 max-sm:flex-wrap">
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            disabled={!canGoBack}
            onClick={goBack}
            title={isEs ? 'Atrás' : 'Back'}
            aria-label={isEs ? 'Atrás' : 'Back'}
            className="w-7 h-7 rounded hover:bg-[#2D2D2D] disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-default"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            disabled={location.root === 'c-root'}
            onClick={goUp}
            title={isEs ? 'Subir un nivel' : 'Up one level'}
            aria-label={isEs ? 'Subir un nivel' : 'Up one level'}
            className="w-7 h-7 rounded hover:bg-[#2D2D2D] disabled:opacity-30 flex items-center justify-center transition-colors cursor-pointer disabled:cursor-default"
          >
            <ArrowUp className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setMountedFolders([...getMountedDiskFolders()])}
            title={isEs ? 'Actualizar' : 'Refresh'}
            aria-label={isEs ? 'Actualizar' : 'Refresh'}
            className="w-7 h-7 rounded hover:bg-[#2D2D2D] flex items-center justify-center transition-colors cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5 text-[#c4c4c4]" />
          </button>
        </div>

        {/* Address Bar Breadcrumbs */}
        <div className="flex-1 min-w-[110px] h-7 px-2 rounded bg-[#141414] border border-white/10 flex items-center gap-0.5 overflow-x-auto text-[11.5px]">
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={`${crumb.label}-${idx}`}>
              {idx > 0 && <ChevronRight className="w-3 h-3 text-[#7a7a7a] shrink-0" />}
              <button
                type="button"
                onClick={() => navigateTo(crumb.loc)}
                className={`px-1 py-0.5 rounded whitespace-nowrap transition-colors cursor-pointer ${
                  idx === breadcrumbs.length - 1
                    ? 'text-white font-medium'
                    : 'text-[#bdbdbd] hover:bg-[#2D2D2D] hover:text-white'
                }`}
              >
                {crumb.label}
              </button>
            </React.Fragment>
          ))}
        </div>

        {/* Compact Right Corner: Search, View Toggle, Folder/Upload/Sync */}
        <div className="ml-auto flex items-center gap-1 shrink-0 max-sm:w-full max-sm:justify-end">
          <div className="relative flex-1 sm:flex-none sm:w-32 md:w-36 lg:w-44 min-w-[90px]">
            <Search className="w-3 h-3 text-[#8c8c8c] absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isEs ? 'Buscar' : 'Search'}
              aria-label={isEs ? 'Buscar en esta carpeta' : 'Search folder'}
              className="w-full h-7 pl-6.5 pr-2 rounded bg-[#141414] border border-white/10 text-[11.5px] text-white placeholder:text-[#7f7f7f] focus:border-[#0078D7] focus:outline-none"
            />
          </div>
          <div className="flex items-center rounded bg-[#141414] border border-white/10 p-0.5 h-7 shrink-0">
            <button
              type="button"
              onClick={() => setViewMode('details')}
              title={isEs ? 'Vista de detalles' : 'Details view'}
              aria-label={isEs ? 'Vista de detalles' : 'Details view'}
              className={`w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'details' ? 'bg-[#333333] text-white' : 'text-[#9e9e9e] hover:text-white'
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setViewMode('grid')}
              title={isEs ? 'Vista de iconos' : 'Icons view'}
              aria-label={isEs ? 'Vista de iconos' : 'Icons view'}
              className={`w-6 h-6 rounded flex items-center justify-center transition-colors cursor-pointer ${
                viewMode === 'grid' ? 'bg-[#333333] text-white' : 'text-[#9e9e9e] hover:text-white'
              }`}
            >
              <Grid2x2 className="w-3.5 h-3.5" />
            </button>
          </div>
          <span className="h-4 w-px bg-white/10 mx-0.5 shrink-0 max-sm:hidden" aria-hidden="true" />
          <button
            type="button"
            onClick={() => dirInputRef.current?.click()}
            title={isEs ? 'Abrir / subir carpeta' : 'Open / upload folder'}
            aria-label={isEs ? 'Abrir carpeta' : 'Open folder'}
            className="h-7 px-2 rounded bg-[#1f1f1f] hover:bg-[#2d2d2d] border border-white/10 text-white text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#ff8224] shrink-0" />
            <span className="hidden xl:inline">{isEs ? 'Carpeta' : 'Folder'}</span>
          </button>
          <button
            type="button"
            disabled={importingBusy}
            onClick={() => fileInputRef.current?.click()}
            title={isEs ? 'Subir archivos' : 'Upload files'}
            aria-label={isEs ? 'Subir archivos' : 'Upload files'}
            className="h-7 px-2 rounded bg-[#ff6b00] hover:bg-[#ff8224] text-black text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">{isEs ? 'Subir' : 'Upload'}</span>
          </button>
        </div>
      </div>

      {/* Sync / Upload progress strip */}
      {(uploadTotals.activeCount > 0 || (drive.connectionState === 'syncing' && drive.statusMessage)) && (
        <div className="px-4 sm:px-6 py-2 border-b border-white/[0.06] bg-[#0e0e12] flex flex-col gap-1.5 text-xs">
          <div className="flex items-center justify-between gap-2 text-[#d4d4d4]">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff8224] shrink-0" />
              <span className="truncate">
                {uploadTotals.activeCount > 0
                  ? isEs
                    ? `Subiendo ${uploadTotals.activeCount} archivo(s) a Google Drive...`
                    : `Uploading ${uploadTotals.activeCount} file(s) to Google Drive...`
                  : drive.statusMessage}
              </span>
            </span>
            {uploadTotals.activeCount > 0 && (
              <span className="font-mono-tabular text-[#ff8224] shrink-0">{uploadTotals.percent}%</span>
            )}
          </div>
          {uploadTotals.activeCount > 0 && (
            <div className="h-1 w-full rounded-full bg-white/[0.08] overflow-hidden">
              <div
                className="h-full bg-[#ff6b00] transition-all duration-200"
                style={{ width: `${uploadTotals.percent}%` }}
              />
            </div>
          )}
        </div>
      )}

      {/* Contextual Import Bar when viewing a mounted PC folder with audio files */}
      {location.root === 'disk' && activeMountedRoot && currentDiskFilesInFolder.length > 0 && (
        <div className="px-4 sm:px-6 py-2 border-b border-white/[0.06] bg-[#101010] flex flex-wrap items-center justify-between gap-2 text-xs">
          <span className="text-[#d4d4d4]">
            {isEs
              ? `${currentDiskFilesInFolder.length} archivo(s) de audio en esta carpeta.`
              : `${currentDiskFilesInFolder.length} audio file(s) in this folder.`}
          </span>
          <button
            type="button"
            disabled={importingBusy}
            onClick={() =>
              void handleImportDiskFiles(
                currentDiskFilesInFolder,
                location.relPath.split('/').pop() || activeMountedRoot.name
              )
            }
            className="h-7 px-3 rounded bg-[#0078D7] hover:bg-[#1989e5] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isEs ? 'Importar carpeta a la biblioteca' : 'Import folder to library'}</span>
          </button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 overflow-y-auto px-3 sm:px-4 py-2.5 flex flex-col gap-2.5">
        {location.root === 'c-root' && (
          <div className="rounded-lg bg-[#101010] border border-white/[0.08] px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px]">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#9e9e9e]">
              <span>
                {isEs ? 'Sinc:' : 'Sync:'}{' '}
                <strong className="text-white font-mono-tabular">{formatDriveDate(drive.lastSyncAt)}</strong>
              </span>
              <span>
                {isEs ? 'Resp:' : 'Backup:'}{' '}
                <strong className="text-white font-mono-tabular">{formatDriveDate(drive.lastBackupAt)}</strong>
              </span>
              <span>
                {isEs ? 'Index:' : 'Indexed:'}{' '}
                <strong className="text-white font-mono-tabular">{drive.syncRecords.length}</strong>
              </span>
              <span>
                {isEs ? 'Conf:' : 'Conflicts:'}{' '}
                <strong
                  className={`font-mono-tabular ${
                    drive.conflicts.length > 0 ? 'text-amber-400' : 'text-emerald-400'
                  }`}
                >
                  {drive.conflicts.length}
                </strong>
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => void drive.refreshAccountAndFolders()}
                disabled={!drive.connected || drive.isBusy}
                title={isEs ? 'Actualizar estado' : 'Refresh status'}
                className="h-6.5 px-2 rounded bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-[11px] font-medium text-white flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3 shrink-0" />
                <span>{isEs ? 'Actualizar' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                disabled={!drive.connected || drive.isBusy}
                onClick={() => void drive.createBackupSnapshot('manual')}
                className="h-6.5 px-2 rounded bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-50 text-[11px] font-semibold flex items-center gap-1 cursor-pointer"
              >
                <Archive className="w-3 h-3 text-[#ff6b00]" />
                <span>{isEs ? 'Respaldo' : 'Backup'}</span>
              </button>
            </div>
          </div>
        )}

        {location.root === 'c-root' ? (
          <div className="flex flex-col gap-4">
            {(
              [
                { key: 'drive' as const, label: isEs ? 'Paneles Google Drive' : 'Google Drive Panels' },
                { key: 'storage' as const, label: isEs ? 'Almacenamiento y Respaldo' : 'Storage & Backups' },
                { key: 'local' as const, label: isEs ? 'Local y Equipo' : 'Local & PC' },
              ] as const
            ).map((section) => {
              const items = rows.filter((r) => r.kind === 'folder' && r.group === section.key);
              if (items.length === 0) return null;
              return (
                <section key={section.key} className="flex flex-col gap-2">
                  <div className="flex items-center gap-2 px-1">
                    <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#9e9e9e]">
                      {section.label}
                    </h3>
                    <span className="h-px flex-1 bg-white/[0.07]" aria-hidden="true" />
                    <span className="text-[10.5px] text-[#7a7a7a] font-mono-tabular">{items.length}</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2">
                    {items.map((item) => {
                      if (item.kind !== 'folder') return null;
                      return (
                        <div
                          key={item.key}
                          onClick={item.onOpen}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              item.onOpen();
                            }
                          }}
                          className="group p-2.5 rounded-lg bg-[#101010] hover:bg-[#1c1c1f] border border-white/[0.07] hover:border-[#ff6b00]/45 flex items-center gap-3 transition-colors cursor-pointer min-w-0"
                        >
                          {item.isMusicFolder ? (
                            <WinMusicFolderIcon className="w-8 h-8 shrink-0" />
                          ) : (
                            <WinFolderIcon className="w-8 h-8 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <div className="text-[13px] font-semibold text-white group-hover:text-[#ff9b52] truncate transition-colors">
                              {item.name}
                            </div>
                            <div className="text-[11px] text-[#9e9e9e] truncate">
                              {item.meta}
                              {item.sizeBytes > 0 ? ` · ${formatBytesShort(item.sizeBytes)}` : ''}
                            </div>
                          </div>
                          {item.onRemove && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                item.onRemove?.();
                              }}
                              title={isEs ? 'Quitar carpeta de la vista' : 'Remove folder'}
                              className="w-7 h-7 rounded hover:bg-white/10 text-[#888] hover:text-red-400 flex items-center justify-center shrink-0 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        ) : location.root === 'drive-vault' ? (
          <DriveMusicVault />
        ) : location.root === 'drive-sync' ? (
          <DriveCloudSyncPanel />
        ) : location.root === 'drive-queue' ? (
          <DrivePlaylistQueue />
        ) : location.root === 'drive-files' ? (
          <div className="flex flex-col gap-3">
            {location.folderKey === 'root' && (
              <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div>
                    <h3 className="text-xs font-semibold text-white">
                      {isEs ? 'Estructura DRCK EVENTO en Google Drive' : 'DRCK EVENTO Drive Folder Structure'}
                    </h3>
                    <p className="text-[11px] text-[#9e9e9e]">
                      {isEs
                        ? 'Arrastra archivos multimedia sobre cualquier tarjeta para subir y sincronizar automáticamente.'
                        : 'Drop media files onto any folder card to upload and auto-sync automatically.'}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[11px] text-[#9e9e9e] font-mono-tabular">
                      {preparedFoldersCount}/{DRIVE_FOLDER_TREE.length} {isEs ? 'listas' : 'ready'}
                    </span>
                    <button
                      type="button"
                      disabled={!drive.connected || drive.folderProvisioning || drive.isBusy}
                      onClick={() => void drive.ensureFolderStructure()}
                      className="h-7 px-2.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-50 text-[11px] font-semibold flex items-center gap-1.5 cursor-pointer"
                    >
                      {drive.folderProvisioning ? (
                        <Loader2 className="w-3 h-3 animate-spin text-[#ff6b00]" />
                      ) : (
                        <FolderPlus className="w-3 h-3 text-[#ff6b00]" />
                      )}
                      <span>{isEs ? 'Verificar / Crear' : 'Verify / Create'}</span>
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {DRIVE_FOLDER_TREE.map((def) => {
                    const ready = Boolean(drive.folderIds[def.key]);
                    const detail = drive.folderProvisionDetails.find((d) => d.key === def.key);
                    const isDropHover = dropHoverFolderKey === def.key;
                    const syncStage = folderSyncState[def.key];
                    const statusBadge = isDropHover
                      ? { label: isEs ? 'Soltar' : 'Drop', cls: 'bg-[#ff6b00] text-black font-semibold' }
                      : syncStage === 'uploading'
                      ? { label: isEs ? 'Subiendo...' : 'Uploading...', cls: 'bg-[#ff6b00]/20 text-[#ffb077]' }
                      : syncStage === 'syncing'
                      ? { label: isEs ? 'Auto-sync...' : 'Auto-sync...', cls: 'bg-sky-500/20 text-sky-300' }
                      : syncStage === 'done'
                      ? { label: isEs ? 'Sincronizado' : 'Synced', cls: 'bg-emerald-500/20 text-emerald-300' }
                      : detail?.status === 'created'
                      ? { label: isEs ? 'Creada' : 'Created', cls: 'bg-emerald-500/20 text-emerald-300' }
                      : detail?.status === 'recreated'
                      ? { label: isEs ? 'Reparada' : 'Repaired', cls: 'bg-amber-500/20 text-amber-300' }
                      : ready
                      ? { label: isEs ? 'Lista' : 'Ready', cls: 'bg-white/[0.07] text-[#b5b5b5]' }
                      : null;
                    return (
                      <button
                        key={def.key}
                        type="button"
                        disabled={!ready && def.key !== 'media_videos' && def.key !== 'projects_video'}
                        onDragOver={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                          if (dropHoverFolderKey !== def.key) setDropHoverFolderKey(def.key);
                        }}
                        onDragLeave={(e) => {
                          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                            setDropHoverFolderKey((prev) => (prev === def.key ? null : prev));
                          }
                        }}
                        onDrop={(e) => void handleDropOnDriveDirectoryCard(e, def.key, def.name)}
                        onClick={() => {
                          if (def.key === 'media_videos') {
                            navigate({ name: 'explorer', folder: 'videos' });
                            return;
                          }
                          if (def.key === 'projects_video') {
                            navigate({ name: 'explorer', folder: 'videos', sub: 'projects-video' });
                            return;
                          }
                          navigateTo({ root: 'drive-files', folderKey: def.key });
                        }}
                        className={`flex items-center gap-2 p-2 rounded-lg border text-left transition-all cursor-pointer disabled:opacity-40 ${
                          isDropHover
                            ? 'bg-[#ff6b00]/15 border-[#ff6b00] ring-1 ring-[#ff6b00]/60 scale-[1.01]'
                            : syncStage === 'uploading' || syncStage === 'syncing'
                            ? 'bg-[#ff6b00]/10 border-[#ff6b00]/45'
                            : syncStage === 'done'
                            ? 'bg-emerald-500/10 border-emerald-500/40'
                            : 'bg-white/[0.03] hover:bg-white/[0.08] border-white/[0.06]'
                        }`}
                      >
                        {syncStage === 'uploading' || syncStage === 'syncing' ? (
                          <Loader2 className="w-4 h-4 shrink-0 animate-spin text-[#ff6b00]" />
                        ) : syncStage === 'done' ? (
                          <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
                        ) : (
                          <Folder className={`w-4 h-4 shrink-0 ${ready || isDropHover ? 'text-[#ff6b00]' : 'text-[#666]'}`} />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xs font-semibold truncate">{def.name}</span>
                            {statusBadge && (
                              <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${statusBadge.cls}`}>
                                {statusBadge.label}
                              </span>
                            )}
                          </div>
                          <div className="text-[10.5px] text-[#9e9e9e] truncate">
                            {isDropHover
                              ? isEs
                                ? 'Subir y sincronizar aquí'
                                : 'Upload & auto-sync here'
                              : isEs
                              ? def.labelEs
                              : def.labelEn}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <DriveFilesBrowser
              initialFolderKey={location.folderKey}
              onFolderChange={(key) => navigateTo({ root: 'drive-files', folderKey: key })}
            />
          </div>
        ) : location.root === 'drive-backups' ? (
          <DriveClassicToolsPanel section="backups" />
        ) : location.root === 'drive-conflicts' ? (
          <DriveClassicToolsPanel section="conflicts" />
        ) : location.root === 'drive-history' ? (
          <div className="flex flex-col gap-3">
            {drive.lastSyncPlan && (
              <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-3.5">
                <h3 className="text-xs font-semibold mb-2">
                  {isEs ? 'Resultado del último análisis de sincronización' : 'Last sync plan summary'}
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                  <div className="rounded-lg bg-white/[0.03] p-2.5">
                    <span className="text-[#9e9e9e]">{isEs ? 'Subidos' : 'Uploaded'}</span>
                    <div className="text-sm font-bold font-mono-tabular mt-0.5">
                      {drive.lastSyncPlan.toUploadNew.length + drive.lastSyncPlan.toUploadUpdate.length}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.03] p-2.5">
                    <span className="text-[#9e9e9e]">{isEs ? 'Descargados' : 'Downloaded'}</span>
                    <div className="text-sm font-bold font-mono-tabular mt-0.5">
                      {drive.lastSyncPlan.toDownloadNew.length + drive.lastSyncPlan.toDownloadUpdate.length}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.03] p-2.5">
                    <span className="text-[#9e9e9e]">{isEs ? 'Sin cambios' : 'Unchanged'}</span>
                    <div className="text-sm font-bold font-mono-tabular mt-0.5">
                      {drive.lastSyncPlan.unchangedCount}
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.03] p-2.5">
                    <span className="text-[#9e9e9e]">{isEs ? 'Conflictos' : 'Conflicts'}</span>
                    <div className="text-sm font-bold font-mono-tabular mt-0.5 text-amber-300">
                      {drive.lastSyncPlan.conflicts.length}
                    </div>
                  </div>
                </div>
              </div>
            )}
            <DriveClassicToolsPanel section="history" />
          </div>
        ) : rows.length === 0 ? null : viewMode === 'details' ? (
          <div className="w-full overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-[#9e9e9e] font-normal select-none">
                  <th className="py-2 pr-3 pl-2 font-normal">
                    <button
                      type="button"
                      onClick={() => toggleSort('name')}
                      className="hover:text-white cursor-pointer"
                    >
                      {isEs ? 'Nombre' : 'Name'}{' '}
                      {sortField === 'name' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </button>
                  </th>
                  <th className="py-2 px-3 font-normal hidden md:table-cell w-40">
                    <button
                      type="button"
                      onClick={() => toggleSort('date')}
                      className="hover:text-white cursor-pointer"
                    >
                      {isEs ? 'Fecha' : 'Date'}{' '}
                      {sortField === 'date' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </button>
                  </th>
                  <th className="py-2 px-3 font-normal hidden sm:table-cell w-36">
                    <button
                      type="button"
                      onClick={() => toggleSort('type')}
                      className="hover:text-white cursor-pointer"
                    >
                      {isEs ? 'Tipo' : 'Type'}{' '}
                      {sortField === 'type' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </button>
                  </th>
                  <th className="py-2 px-3 font-normal text-right w-24">
                    <button
                      type="button"
                      onClick={() => toggleSort('size')}
                      className="hover:text-white cursor-pointer"
                    >
                      {isEs ? 'Tamaño' : 'Size'}{' '}
                      {sortField === 'size' ? (sortDir === 'asc' ? '▲' : '▼') : ''}
                    </button>
                  </th>
                  <th className="py-2 pl-2 pr-2 font-normal text-right w-28">
                    {isEs ? 'Acciones' : 'Actions'}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item) => {
                  const selected = selectedKey === item.key;
                  const isLibActive =
                    item.kind === 'library-track' && activeLocalTrackId === item.track.id;
                  const isLibPlaying = isLibActive && isPlaying;
                  const isDiskPlaying =
                    item.kind === 'disk-file' && preview?.id === item.diskFile.id && preview.playing;

                  return (
                    <tr
                      key={item.key}
                      onClick={() => setSelectedKey(item.key)}
                      onDoubleClick={() => {
                        if (item.kind === 'folder') item.onOpen();
                        else if (item.kind === 'library-track') {
                          void (isLibActive ? togglePlay() : playLocalTrack(item.track));
                        } else {
                          togglePreviewDiskFile(item.diskFile);
                        }
                      }}
                      className={`group border-b border-white/[0.03] transition-colors cursor-default ${
                        selected ? 'bg-[#333333]' : 'hover:bg-[#2D2D2D]'
                      }`}
                    >
                      <td className="py-2 pr-3 pl-2 max-w-[320px]">
                        <div className="flex items-center gap-2.5 min-w-0">
                          {item.kind === 'folder' ? (
                            item.isMusicFolder ? (
                              <WinMusicFolderIcon className="w-6 h-6 shrink-0" />
                            ) : (
                              <WinFolderIcon className="w-6 h-6 shrink-0" />
                            )
                          ) : item.kind === 'library-track' &&
                            (item.track.artistImageUrl || item.track.coverDataUrl) ? (
                            <img
                              src={item.track.artistImageUrl || item.track.coverDataUrl}
                              alt=""
                              className="w-6 h-6 rounded object-cover shrink-0"
                            />
                          ) : (
                            <WinAudioFileIcon className="w-6 h-6 shrink-0" />
                          )}
                          <div className="min-w-0 flex-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (item.kind === 'folder') item.onOpen();
                                else setSelectedKey(item.key);
                              }}
                              className={`text-[13px] truncate block max-w-full text-left cursor-pointer ${
                                isLibActive || isDiskPlaying
                                  ? 'text-[#ff8224] font-medium'
                                  : 'text-white'
                              }`}
                            >
                              {item.name}
                            </button>
                            {item.kind === 'folder' && (
                              <span className="text-[11px] text-[#9e9e9e] truncate block">
                                {item.meta}
                              </span>
                            )}
                            {item.kind === 'library-track' && item.artist && (
                              <span className="text-[11px] text-[#9e9e9e] truncate block">
                                {item.artist}
                                {item.durationMs > 0 ? ` · ${formatDuration(item.durationMs)}` : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="py-2 px-3 text-[#b5b5b5] hidden md:table-cell tabular-nums whitespace-nowrap">
                        {item.dateMs > 0 ? formatDateShort(item.dateMs) : '—'}
                      </td>
                      <td className="py-2 px-3 text-[#b5b5b5] hidden sm:table-cell whitespace-nowrap">
                        {item.typeLabel}
                      </td>
                      <td className="py-2 px-3 text-[#b5b5b5] text-right tabular-nums whitespace-nowrap">
                        {item.sizeBytes > 0 ? formatBytesShort(item.sizeBytes) : '—'}
                      </td>
                      <td className="py-2 pl-2 pr-2 text-right whitespace-nowrap">
                        <div className="inline-flex items-center justify-end gap-1">
                          {item.kind === 'folder' && item.onPlayFolder && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                item.onPlayFolder?.();
                              }}
                              title={isEs ? 'Reproducir carpeta' : 'Play folder'}
                              className="w-7 h-7 rounded hover:bg-white/10 text-[#d4d4d4] hover:text-[#ff8224] flex items-center justify-center cursor-pointer"
                            >
                              <Play className="w-3.5 h-3.5 fill-current" />
                            </button>
                          )}
                          {item.kind === 'folder' && item.onRemove && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                item.onRemove?.();
                              }}
                              title={isEs ? 'Quitar carpeta de la vista' : 'Remove folder'}
                              className="w-7 h-7 rounded hover:bg-white/10 text-[#a6a6a6] hover:text-red-400 flex items-center justify-center cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                          {item.kind === 'library-track' && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void (isLibActive ? togglePlay() : playLocalTrack(item.track));
                                }}
                                title={isLibPlaying ? 'Pausar' : 'Reproducir'}
                                className="w-7 h-7 rounded hover:bg-white/10 text-white hover:text-[#ff8224] flex items-center justify-center cursor-pointer"
                              >
                                {isLibPlaying ? (
                                  <Pause className="w-3.5 h-3.5 fill-current text-[#ff8224]" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 fill-current" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addToQueue(item.track);
                                }}
                                title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                                className="w-7 h-7 rounded hover:bg-white/10 text-[#bdbdbd] hover:text-white flex items-center justify-center cursor-pointer"
                              >
                                <ListPlus className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void downloadLocalTrack(item.track);
                                }}
                                title={isEs ? 'Descargar copia' : 'Download copy'}
                                className="w-7 h-7 rounded hover:bg-white/10 text-[#bdbdbd] hover:text-white flex items-center justify-center cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          {item.kind === 'disk-file' && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  togglePreviewDiskFile(item.diskFile);
                                }}
                                title={isDiskPlaying ? 'Pausar' : 'Reproducir vista previa'}
                                className="w-7 h-7 rounded hover:bg-white/10 text-white hover:text-[#ff8224] flex items-center justify-center cursor-pointer"
                              >
                                {isDiskPlaying ? (
                                  <Pause className="w-3.5 h-3.5 fill-current text-[#ff8224]" />
                                ) : (
                                  <Play className="w-3.5 h-3.5 fill-current" />
                                )}
                              </button>
                              <button
                                type="button"
                                disabled={importingBusy}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void handleImportDiskFiles([item.diskFile], item.diskFile.name);
                                }}
                                title={isEs ? 'Importar a la app' : 'Import to app'}
                                className="h-7 px-2 rounded bg-white/10 hover:bg-[#ff6b00] hover:text-black text-[11px] font-medium text-white transition-colors cursor-pointer disabled:opacity-40"
                              >
                                {isEs ? 'Importar' : 'Import'}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-2.5">
            {rows.map((item) => {
              const selected = selectedKey === item.key;
              const isLibActive =
                item.kind === 'library-track' && activeLocalTrackId === item.track.id;
              const isDiskPlaying =
                item.kind === 'disk-file' && preview?.id === item.diskFile.id && preview.playing;

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    setSelectedKey(item.key);
                    if (item.kind === 'folder') item.onOpen();
                  }}
                  onDoubleClick={() => {
                    if (item.kind === 'library-track') {
                      void (isLibActive ? togglePlay() : playLocalTrack(item.track));
                    } else if (item.kind === 'disk-file') {
                      togglePreviewDiskFile(item.diskFile);
                    }
                  }}
                  className={`p-3 rounded-lg flex flex-col items-center text-center gap-2 transition-colors cursor-pointer ${
                    selected ? 'bg-[#333333]' : 'hover:bg-[#2D2D2D]'
                  }`}
                >
                  {item.kind === 'folder' ? (
                    item.isMusicFolder ? (
                      <WinMusicFolderIcon className="w-12 h-12" />
                    ) : (
                      <WinFolderIcon className="w-12 h-12" />
                    )
                  ) : item.kind === 'library-track' &&
                    (item.track.artistImageUrl || item.track.coverDataUrl) ? (
                    <img
                      src={item.track.artistImageUrl || item.track.coverDataUrl}
                      alt=""
                      className="w-12 h-12 rounded-md object-cover"
                    />
                  ) : (
                    <WinAudioFileIcon className="w-12 h-12" />
                  )}
                  <span
                    className={`text-xs leading-snug line-clamp-2 w-full ${
                      isLibActive || isDiskPlaying ? 'text-[#ff8224] font-medium' : 'text-white'
                    }`}
                  >
                    {item.name}
                  </span>
                  <span className="text-[10.5px] text-[#9e9e9e] truncate w-full">
                    {item.kind === 'folder'
                      ? item.meta
                      : item.sizeBytes > 0
                      ? formatBytesShort(item.sizeBytes)
                      : item.typeLabel}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Inline mini-preview bar for direct PC folder files */}
      {preview && (
        <div className="px-4 sm:px-6 py-2 border-t border-white/[0.08] bg-[#101010] flex items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setPreview((prev) => (prev ? { ...prev, playing: !prev.playing } : null))}
              className="w-7 h-7 rounded-full bg-[#ff6b00] text-black flex items-center justify-center shrink-0 cursor-pointer"
            >
              {preview.playing ? (
                <Pause className="w-3.5 h-3.5 fill-black" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
              )}
            </button>
            <div className="min-w-0">
              <div className="text-white font-medium truncate">{preview.name}</div>
              <div className="text-[11px] text-[#9e9e9e]">
                {isEs ? 'Vista previa directa del equipo' : 'Direct PC file preview'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              previewAudioRef.current?.pause();
              setPreview(null);
            }}
            aria-label={isEs ? 'Cerrar vista previa' : 'Close preview'}
            className="w-7 h-7 rounded hover:bg-[#2D2D2D] flex items-center justify-center text-[#bdbdbd] hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Windows 10 Explorer Status Bar */}
      {rows.length > 0 && (
        <div className="px-4 sm:px-6 py-1.5 border-t border-white/[0.08] bg-[#0b0b0b] text-[11px] text-[#a6a6a6] flex flex-wrap items-center justify-between gap-2 tabular-nums">
          <span>
            {rows.length} {rows.length === 1 ? (isEs ? 'elemento' : 'item') : isEs ? 'elementos' : 'items'}
            {totalViewBytes > 0 ? ` · ${formatBytesShort(totalViewBytes)}` : ''}
          </span>
          <span>
            {mountedFolders.length > 0
              ? `${mountedFolders.length} ${isEs ? 'carpeta(s) del equipo abiertas' : 'PC folder(s) mounted'}`
              : `${localTracks.length} ${isEs ? 'pistas guardadas' : 'saved tracks'}`}
          </span>
        </div>
      )}
    </div>
  );
};
