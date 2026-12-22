import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Cloud,
  Download,
  FolderOpen,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayer } from '../../context/PlayerContext';
import {
  formatBytesShort,
  formatDateShort,
  getMountedDiskFolders,
  getRecencyBucket,
  ingestPickedDirectoryFiles,
  RECENCY_BUCKET_LABELS,
  subscribeMountedDiskFolders,
  type DiskRootFolder,
  type RecencyBucketId,
} from '../../services/explorerSessionStore';
import { getLocalAudioBlob } from '../../services/localAudioStore';
import { formatDuration } from '../../services/spotifyClient';
import type { LocalAudioTrack, LocalPlaylist } from '../../types/spotify';
import { WinAudioFileIcon, WinFolderIcon, WinMusicFolderIcon } from './ExplorerIcons';

type FilterKind = 'all' | 'audio' | 'folders';
type SortMode = 'recent' | 'name' | 'size';

type RecentEntry =
  | {
      kind: 'audio';
      key: string;
      name: string;
      subtitle: string;
      ext: string;
      sizeBytes: number;
      timestampMs: number;
      durationMs: number;
      track: LocalAudioTrack;
    }
  | {
      kind: 'playlist';
      key: string;
      name: string;
      subtitle: string;
      sizeBytes: number;
      timestampMs: number;
      playlist: LocalPlaylist;
      tracks: LocalAudioTrack[];
    }
  | {
      kind: 'disk-folder';
      key: string;
      name: string;
      subtitle: string;
      sizeBytes: number;
      timestampMs: number;
      folder: DiskRootFolder;
    };

interface DownloadsExplorerViewProps {
  initialSub?: string;
}

export const DownloadsExplorerView: React.FC<DownloadsExplorerViewProps> = ({ initialSub }) => {
  const { notify, prefs, navigate } = useAuth();
  const { cloudUser } = useCloudSync();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();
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

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const dirInputRef = useRef<HTMLInputElement | null>(null);

  const [mountedFolders, setMountedFolders] = useState<DiskRootFolder[]>(() => getMountedDiskFolders());
  const [filterKind, setFilterKind] = useState<FilterKind>(() =>
    initialSub === 'audio' ? 'audio' : initialSub === 'folders' ? 'folders' : 'all'
  );
  const [recencyFilter, setRecencyFilter] = useState<RecencyBucketId | null>(() =>
    initialSub === 'today' ? 'today' : initialSub === 'this-week' ? 'this-week' : null
  );
  const [sortMode, setSortMode] = useState<SortMode>('recent');
  const [searchQuery, setSearchQuery] = useState('');
  const [expandedFolderKey, setExpandedFolderKey] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [syncingFolderKey, setSyncingFolderKey] = useState<string | null>(null);
  const [syncPhase, setSyncPhase] = useState<null | 'uploading' | 'syncing'>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (initialSub === 'audio') {
      setFilterKind('audio');
      setRecencyFilter(null);
    } else if (initialSub === 'folders') {
      setFilterKind('folders');
      setRecencyFilter(null);
    } else if (initialSub === 'today') {
      setFilterKind('all');
      setRecencyFilter('today');
    } else if (initialSub === 'this-week') {
      setFilterKind('all');
      setRecencyFilter('this-week');
    } else {
      setFilterKind('all');
      setRecencyFilter(null);
    }
  }, [initialSub]);

  useEffect(() => {
    return subscribeMountedDiskFolders(() => {
      setMountedFolders([...getMountedDiskFolders()]);
    });
  }, []);

  const entries: RecentEntry[] = useMemo(() => {
    const trackById = new Map(localTracks.map((t) => [t.id, t]));
    const list: RecentEntry[] = [];

    for (const tr of localTracks) {
      const extMatch = (tr.fileName || '').match(/\.([a-z0-9]+)$/i);
      const ext = extMatch ? extMatch[1].toUpperCase() : 'AUDIO';
      list.push({
        kind: 'audio',
        key: `audio-${tr.id}`,
        name: tr.name || tr.fileName,
        subtitle: [tr.artist, tr.genre || tr.album].filter(Boolean).join(' · '),
        ext,
        sizeBytes: tr.sizeBytes || 0,
        timestampMs: new Date(tr.addedAt).getTime() || 0,
        durationMs: tr.durationMs || 0,
        track: tr,
      });
    }

    for (const pl of localPlaylists) {
      const plTracks = pl.trackIds.map((id) => trackById.get(id)).filter((t): t is LocalAudioTrack => Boolean(t));
      if (plTracks.length === 0) continue;
      const sizeBytes = plTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
      list.push({
        kind: 'playlist',
        key: `pl-${pl.id}`,
        name: pl.name,
        subtitle: `${plTracks.length} ${isEs ? 'canciones' : 'tracks'}`,
        sizeBytes,
        timestampMs: new Date(pl.updatedAt || pl.createdAt).getTime() || 0,
        playlist: pl,
        tracks: plTracks,
      });
    }

    for (const df of mountedFolders) {
      if (df.fileCount <= 0) continue;
      list.push({
        kind: 'disk-folder',
        key: `disk-${df.id}`,
        name: df.name,
        subtitle: `${df.fileCount} ${isEs ? 'archivos de audio' : 'audio files'}`,
        sizeBytes: df.totalBytes,
        timestampMs: df.addedAt,
        folder: df,
      });
    }

    const q = searchQuery.trim().toLowerCase();
    const filtered = list.filter((entry) => {
      if (filterKind === 'audio' && entry.kind !== 'audio') return false;
      if (filterKind === 'folders' && entry.kind === 'audio') return false;
      if (recencyFilter) {
        const b = getRecencyBucket(entry.timestampMs);
        if (recencyFilter === 'today' && b !== 'today') return false;
        if (recencyFilter === 'this-week' && b !== 'today' && b !== 'yesterday' && b !== 'this-week') {
          return false;
        }
      }
      if (q) {
        return (
          entry.name.toLowerCase().includes(q) ||
          entry.subtitle.toLowerCase().includes(q)
        );
      }
      return true;
    });

    filtered.sort((a, b) => {
      if (sortMode === 'name') return a.name.localeCompare(b.name, 'es');
      if (sortMode === 'size') return b.sizeBytes - a.sizeBytes;
      return b.timestampMs - a.timestampMs;
    });

    return filtered;
  }, [filterKind, isEs, localPlaylists, localTracks, mountedFolders, recencyFilter, searchQuery, sortMode]);

  const groupedEntries = useMemo(() => {
    if (sortMode !== 'recent') {
      return [{ id: 'all' as const, label: isEs ? 'Todos los elementos' : 'All items', items: entries }];
    }
    const buckets = new Map<RecencyBucketId, RecentEntry[]>();
    for (const entry of entries) {
      const bucket = getRecencyBucket(entry.timestampMs);
      const arr = buckets.get(bucket) || [];
      arr.push(entry);
      buckets.set(bucket, arr);
    }
    return RECENCY_BUCKET_LABELS.filter((b) => (buckets.get(b.id)?.length || 0) > 0).map((b) => ({
      id: b.id,
      label: isEs ? b.labelEs : b.labelEn,
      items: buckets.get(b.id) || [],
    }));
  }, [entries, isEs, sortMode]);

  const totalAudioCount = localTracks.length;
  const totalFoldersCount = localPlaylists.length + mountedFolders.length;
  const totalBytes = useMemo(
    () =>
      localTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0) +
      mountedFolders.reduce((sum, f) => sum + f.totalBytes, 0),
    [localTracks, mountedFolders]
  );

  const uploadTotals = useMemo(() => {
    const active = drive.uploadQueue.filter(
      (u) => u.status === 'queued' || u.status === 'uploading' || u.status === 'paused'
    );
    const total = drive.uploadQueue.reduce((sum, u) => sum + u.sizeBytes, 0);
    const uploaded = drive.uploadQueue.reduce((sum, u) => sum + u.uploadedBytes, 0);
    const percent = total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 0;
    return { activeCount: active.length, total, uploaded, percent };
  }, [drive.uploadQueue]);

  const handleSyncClick = () => {
    if (!drive.connected) {
      void drive.connectDrive();
      return;
    }
    if (drive.tokenExpired) {
      void drive.reconnectDrive();
      return;
    }
    void drive.runBidirectionalSync();
  };

  const runUploadThenSync = async (
    fileArray: File[],
    opts?: { saveLocal?: boolean; label?: string }
  ): Promise<void> => {
    const saveLocal = opts?.saveLocal !== false;
    const canQueueDrive = drive.connected && !drive.tokenExpired;
    setSyncPhase('uploading');
    let savedLocalCount = 0;
    try {
      if (saveLocal) {
        const res = await uploadLocalAudio(fileArray, { sortByArtistAndOrder: true });
        savedLocalCount = res.savedCount;
      }

      if (canQueueDrive) {
        const uploadRes = await drive.queueFileUploads(fileArray, 'media_music', {
          skipRefresh: true,
        });
        // Step 2: strictly AFTER uploads finish, sync metadata/playlists/indexes to the cloud
        setSyncPhase('syncing');
        await Promise.all([
          drive.runBidirectionalSync({ silent: true, skipEnsureFolders: true }),
          cloudUser ? syncWithCloud({ force: true }).catch(() => undefined) : Promise.resolve(),
        ]);

        const baseLabel = opts?.label ? `«${opts.label}» ` : '';
        if (uploadRes.failedCount > 0) {
          notify(
            isEs
              ? `${baseLabel}subido (${uploadRes.uploadedCount} ok, ${uploadRes.failedCount} con error) y sincronizado en la nube.`
              : `${baseLabel}uploaded (${uploadRes.uploadedCount} ok, ${uploadRes.failedCount} failed) and synced to cloud.`,
            'warning'
          );
        } else {
          const count = uploadRes.uploadedCount || savedLocalCount || fileArray.length;
          notify(
            isEs
              ? `${baseLabel}${count} archivo(s) subidos y guardados en la nube.`
              : `${baseLabel}${count} file(s) uploaded and saved to the cloud.`,
            'success'
          );
        }
      } else if (savedLocalCount > 0) {
        if (cloudUser) {
          setSyncPhase('syncing');
          await syncWithCloud({ force: true }).catch(() => undefined);
        }
        notify(
          isEs
            ? `${savedLocalCount} archivo(s) subidos a Descargas. Conecta Google Drive para sincronizarlos en la nube.`
            : `${savedLocalCount} file(s) added to Downloads. Connect Google Drive to sync them to the cloud.`,
          'success'
        );
      }
    } finally {
      setSyncPhase(null);
    }
  };

  const handleUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const fileArray = Array.from(files);
    e.target.value = '';
    setUploading(true);
    try {
      await runUploadThenSync(fileArray, { saveLocal: true });
    } finally {
      setUploading(false);
    }
  };

  const handlePickFolder = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const mounted = ingestPickedDirectoryFiles(files);
    e.target.value = '';
    if (!mounted) {
      notify(
        isEs
          ? 'No se encontraron audios compatibles en esa carpeta.'
          : 'No supported audio files found in that folder.',
        'info'
      );
      return;
    }
    notify(
      isEs
        ? `Carpeta «${mounted.name}» listada en Descargas (${mounted.fileCount} audios).`
        : `Folder "${mounted.name}" added to Downloads (${mounted.fileCount} audio files).`,
      'success'
    );
  };

  const ensureDriveReadyForSync = (): boolean => {
    if (!drive.connected) {
      void drive.connectDrive();
      return false;
    }
    if (drive.tokenExpired) {
      void drive.reconnectDrive();
      return false;
    }
    return true;
  };

  const handleSyncDiskFolder = async (folderKey: string, folder: DiskRootFolder) => {
    if (!ensureDriveReadyForSync()) return;
    const rawFiles = folder.files.map((df) => df.file).filter(Boolean);
    if (rawFiles.length === 0) {
      notify(isEs ? 'Esta carpeta no contiene archivos para sincronizar.' : 'This folder has no files to sync.', 'info');
      return;
    }
    setSyncingFolderKey(folderKey);
    try {
      // 1) Save locally + upload files to Drive, 2) sync metadata & indexes to cloud
      await runUploadThenSync(rawFiles, { saveLocal: true, label: folder.name });
    } finally {
      setSyncingFolderKey((prev) => (prev === folderKey ? null : prev));
    }
  };

  const handleSyncPlaylistFolder = async (folderKey: string, playlist: LocalPlaylist, tracks: LocalAudioTrack[]) => {
    if (!ensureDriveReadyForSync()) return;
    if (tracks.length === 0) {
      notify(isEs ? 'Esta carpeta no tiene canciones para sincronizar.' : 'This folder has no tracks to sync.', 'info');
      return;
    }
    setSyncingFolderKey(folderKey);
    try {
      const filesToQueue: File[] = [];
      for (const tr of tracks) {
        const blob = await getLocalAudioBlob(tr.id);
        if (!blob) continue;
        const safeName = tr.fileName || `${tr.name || 'audio'}.mp3`;
        filesToQueue.push(new File([blob], safeName, { type: blob.type || 'audio/mpeg' }));
      }
      if (filesToQueue.length === 0) {
        notify(
          isEs ? 'No se encontraron archivos locales guardados en esta carpeta.' : 'No local audio blobs found in this folder.',
          'info'
        );
        return;
      }
      // 1) Upload blobs to Drive first, 2) sync playlists/metadata/index to cloud
      await runUploadThenSync(filesToQueue, { saveLocal: false, label: playlist.name });
    } finally {
      setSyncingFolderKey((prev) => (prev === folderKey ? null : prev));
    }
  };

  const handleDropOnBase = async (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.stopPropagation();
    setDragActive(false);

    const droppedFiles = Array.from(e.dataTransfer.files || []);
    const dtItems = Array.from(e.dataTransfer.items || []);

    type FsEntryLike = {
      isFile: boolean;
      isDirectory: boolean;
      name: string;
      file?: (cb: (f: File) => void) => void;
      createReader?: () => { readEntries: (cb: (entries: FsEntryLike[]) => void) => void };
    };

    const collectedFiles: File[] = [];
    let hasDirectory = false;

    const readEntryRecursive = async (entry: FsEntryLike, prefix: string): Promise<void> => {
      if (entry.isFile && entry.file) {
        await new Promise<void>((resolve) => {
          entry.file?.((file) => {
            const relPath = prefix ? `${prefix}/${file.name}` : file.name;
            if (prefix) {
              try {
                Object.defineProperty(file, 'webkitRelativePath', { value: relPath, configurable: true });
              } catch {
                // ignore if read-only
              }
            }
            collectedFiles.push(file);
            resolve();
          });
        });
      } else if (entry.isDirectory && entry.createReader) {
        hasDirectory = true;
        const reader = entry.createReader();
        const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
        const batchRead = async (): Promise<void> => {
          const children = await new Promise<FsEntryLike[]>((resolve) => {
            reader.readEntries((res) => resolve(res || []));
          });
          if (children.length === 0) return;
          for (const child of children) {
            await readEntryRecursive(child, nextPrefix);
          }
          await batchRead();
        };
        await batchRead();
      }
    };

    const entriesWithFs = dtItems
      .map((item) => {
        const fn = (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry;
        return typeof fn === 'function' ? (fn.call(item) as FsEntryLike | null) : null;
      })
      .filter((ent): ent is FsEntryLike => ent !== null);

    if (entriesWithFs.length > 0) {
      for (const ent of entriesWithFs) {
        await readEntryRecursive(ent, '');
      }
    }

    const finalFiles = collectedFiles.length > 0 ? collectedFiles : droppedFiles;
    if (finalFiles.length === 0) return;

    if (hasDirectory) {
      const mounted = ingestPickedDirectoryFiles(finalFiles);
      if (mounted) {
        notify(
          isEs
            ? `Carpeta «${mounted.name}» añadida a Descargas (${mounted.fileCount} audios). Pulsa Sincronizar en la carpeta.`
            : `Folder "${mounted.name}" added to Downloads (${mounted.fileCount} audio files). Press Sync on the folder.`,
          'success'
        );
        return;
      }
    }

    setUploading(true);
    try {
      await runUploadThenSync(finalFiles, { saveLocal: true });
    } finally {
      setUploading(false);
    }
  };

  const renderEntryRow = (entry: RecentEntry) => {
    if (entry.kind === 'audio') {
      const active = activeLocalTrackId === entry.track.id;
      const playingThis = active && isPlaying;
      const thumb = entry.track.artistImageUrl || entry.track.coverDataUrl;
      return (
        <div
          key={entry.key}
          onDoubleClick={() => void (active ? togglePlay() : playLocalTrack(entry.track))}
          className="px-3 py-2.5 rounded-md hover:bg-[#2D2D2D] flex items-center justify-between gap-3 transition-colors group"
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {thumb ? (
              <img src={thumb} alt="" className="w-8 h-8 rounded object-cover shrink-0" />
            ) : (
              <WinAudioFileIcon className="w-8 h-8 shrink-0" />
            )}
            <div className="min-w-0 flex-1">
              <div
                className={`text-[13px] truncate ${
                  active ? 'text-[#ff8224] font-medium' : 'text-white'
                }`}
              >
                {entry.name}
              </div>
              <div className="text-[11px] text-[#9e9e9e] truncate tabular-nums">
                {entry.subtitle || entry.ext}
                {entry.durationMs > 0 ? ` · ${formatDuration(entry.durationMs)}` : ''}
              </div>
            </div>
          </div>

          <div className="hidden md:flex items-center gap-4 text-[11px] text-[#a6a6a6] tabular-nums shrink-0">
            <span className="w-12 text-center font-medium text-[#d4d4d4]">{entry.ext}</span>
            <span className="w-16 text-right">{formatBytesShort(entry.sizeBytes)}</span>
            <span className="w-32 text-right">{formatDateShort(entry.timestampMs)}</span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void (active ? togglePlay() : playLocalTrack(entry.track))}
              aria-label={playingThis ? 'Pausar' : `Reproducir ${entry.name}`}
              className="w-8 h-8 rounded hover:bg-white/10 text-white hover:text-[#ff8224] flex items-center justify-center cursor-pointer"
            >
              {playingThis ? (
                <Pause className="w-4 h-4 fill-current text-[#ff8224]" />
              ) : (
                <Play className="w-4 h-4 fill-current ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => addToQueue(entry.track)}
              title={isEs ? 'Añadir a la cola' : 'Add to queue'}
              className="w-8 h-8 rounded hover:bg-white/10 text-[#bdbdbd] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <ListPlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void downloadLocalTrack(entry.track)}
              title={isEs ? 'Descargar copia' : 'Download copy'}
              className="w-8 h-8 rounded hover:bg-white/10 text-[#bdbdbd] hover:text-white flex items-center justify-center cursor-pointer"
            >
              <Download className="w-4 h-4" />
            </button>
          </div>
        </div>
      );
    }

    if (entry.kind === 'playlist') {
      const expanded = expandedFolderKey === entry.key;
      return (
        <div key={entry.key} className="rounded-md overflow-hidden">
          <div className="px-3 py-2.5 rounded-md hover:bg-[#2D2D2D] flex items-center justify-between gap-3 transition-colors">
            <button
              type="button"
              onClick={() => setExpandedFolderKey(expanded ? null : entry.key)}
              className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
            >
              {expanded ? (
                <ChevronDown className="w-4 h-4 text-[#a6a6a6] shrink-0" />
              ) : (
                <ChevronRight className="w-4 h-4 text-[#a6a6a6] shrink-0" />
              )}
              <WinMusicFolderIcon className="w-8 h-8 shrink-0" />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-white truncate">{entry.name}</div>
                <div className="text-[11px] text-[#9e9e9e] truncate">{entry.subtitle}</div>
              </div>
            </button>

            <div className="hidden md:flex items-center gap-4 text-[11px] text-[#a6a6a6] tabular-nums shrink-0">
              <span className="w-12 text-center text-[#d4d4d4]">{isEs ? 'Carpeta' : 'Folder'}</span>
              <span className="w-16 text-right">
                {entry.sizeBytes > 0 ? formatBytesShort(entry.sizeBytes) : '—'}
              </span>
              <span className="w-32 text-right">{formatDateShort(entry.timestampMs)}</span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                disabled={syncingFolderKey === entry.key || entry.tracks.length === 0}
                onClick={() => void handleSyncPlaylistFolder(entry.key, entry.playlist, entry.tracks)}
                title={
                  !drive.connected
                    ? isEs
                      ? 'Conectar y sincronizar carpeta con Google Drive'
                      : 'Connect and sync folder with Google Drive'
                    : isEs
                    ? `Sincronizar carpeta «${entry.name}»`
                    : `Sync folder "${entry.name}"`
                }
                className="h-7 px-2 rounded bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff9b52] hover:text-black border border-[#ff6b00]/35 text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 shrink-0"
              >
                {syncingFolderKey === entry.key ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Cloud className="w-3 h-3" />
                )}
                <span>{isEs ? 'Sincronizar' : 'Sync'}</span>
              </button>
              <button
                type="button"
                disabled={entry.tracks.length === 0}
                onClick={() => void playLocalPlaylist(entry.playlist)}
                title={isEs ? 'Reproducir carpeta' : 'Play folder'}
                className="w-8 h-8 rounded hover:bg-white/10 text-white hover:text-[#ff8224] flex items-center justify-center disabled:opacity-35 cursor-pointer"
              >
                <Play className="w-4 h-4 fill-current ml-0.5" />
              </button>
            </div>
          </div>

          {expanded && entry.tracks.length > 0 && (
            <div className="ml-11 mr-3 mb-2 pl-3 border-l border-white/[0.08] space-y-0.5">
              {entry.tracks.map((tr) => {
                const isAct = activeLocalTrackId === tr.id;
                return (
                  <button
                    key={tr.id}
                    type="button"
                    onClick={() => void (isAct ? togglePlay() : playLocalTrack(tr))}
                    className="w-full px-2.5 py-1.5 rounded hover:bg-[#2D2D2D] flex items-center justify-between gap-2 text-left text-xs cursor-pointer"
                  >
                    <span className={`truncate ${isAct ? 'text-[#ff8224] font-medium' : 'text-[#e0e0e0]'}`}>
                      {tr.name} <span className="text-[#8f8f8f]">· {tr.artist}</span>
                    </span>
                    <span className="text-[11px] text-[#8f8f8f] tabular-nums shrink-0">
                      {tr.durationMs > 0 ? formatDuration(tr.durationMs) : formatBytesShort(tr.sizeBytes || 0)}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      );
    }

    // disk-folder
    return (
      <div
        key={entry.key}
        className="px-3 py-2.5 rounded-md hover:bg-[#2D2D2D] flex items-center justify-between gap-3 transition-colors"
      >
        <button
          type="button"
          onClick={() =>
            navigate({ name: 'explorer', folder: 'drive-c', sub: `disk/${entry.folder.id}` })
          }
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
        >
          <WinFolderIcon className="w-8 h-8 shrink-0" />
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-white truncate">{entry.name}</div>
            <div className="text-[11px] text-[#9e9e9e] truncate">{entry.subtitle}</div>
          </div>
        </button>

        <div className="hidden md:flex items-center gap-4 text-[11px] text-[#a6a6a6] tabular-nums shrink-0">
          <span className="w-12 text-center text-[#d4d4d4]">{isEs ? 'Equipo' : 'PC'}</span>
          <span className="w-16 text-right">{formatBytesShort(entry.sizeBytes)}</span>
          <span className="w-32 text-right">{formatDateShort(entry.timestampMs)}</span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            disabled={syncingFolderKey === entry.key || entry.folder.fileCount === 0}
            onClick={() => void handleSyncDiskFolder(entry.key, entry.folder)}
            title={
              !drive.connected
                ? isEs
                  ? 'Conectar y sincronizar carpeta con Google Drive'
                  : 'Connect and sync folder with Google Drive'
                : isEs
                ? `Sincronizar carpeta «${entry.name}»`
                : `Sync folder "${entry.name}"`
            }
            className="h-7 px-2.5 rounded bg-[#ff6b00] hover:bg-[#ff8224] text-black text-[11px] font-semibold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-45 shrink-0"
          >
            {syncingFolderKey === entry.key ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Cloud className="w-3 h-3" />
            )}
            <span>{isEs ? 'Sincronizar' : 'Sync'}</span>
          </button>
          <button
            type="button"
            onClick={() =>
              navigate({ name: 'explorer', folder: 'drive-c', sub: `disk/${entry.folder.id}` })
            }
            className="h-7 px-2.5 rounded bg-white/[0.08] hover:bg-white/[0.16] text-[11px] font-medium text-white cursor-pointer shrink-0"
          >
            {isEs ? 'Abrir en C:' : 'Open in C:'}
          </button>
        </div>
      </div>
    );
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        if (!dragActive) setDragActive(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDragActive(false);
        }
      }}
      onDrop={(e) => void handleDropOnBase(e)}
      className={`min-h-full w-full bg-[#060606] text-white font-['Segoe_UI',system-ui,-apple-system,sans-serif] flex flex-col transition-colors ${
        dragActive ? 'ring-2 ring-inset ring-[#ff6b00] bg-[#120c06]' : ''
      }`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.flac,.m4a,.ogg,.aac,.opus,.aiff,.aif"
        multiple
        onChange={(e) => void handleUploadFiles(e)}
        className="hidden"
      />
      <input
        ref={dirInputRef}
        type="file"
        multiple
        onChange={handlePickFolder}
        className="hidden"
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
      />

      {/* Filter & Sort Toolbar */}
      <div className="px-4 sm:px-6 py-2.5 border-b border-white/[0.06] bg-[#0b0b0b] flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1">
          {(
            [
              { id: 'all', label: isEs ? 'Todo' : 'All' },
              { id: 'audio', label: isEs ? 'Archivos de audio' : 'Audio files' },
              { id: 'folders', label: isEs ? 'Carpetas y playlists' : 'Folders & playlists' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setFilterKind(tab.id);
                setRecencyFilter(null);
              }}
              className={`h-8 px-3 rounded text-xs transition-colors cursor-pointer whitespace-nowrap ${
                filterKind === tab.id
                  ? 'bg-[#333333] text-white font-medium'
                  : 'text-[#bdbdbd] hover:bg-[#2D2D2D] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-52">
            <Search className="w-3.5 h-3.5 text-[#8c8c8c] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={isEs ? 'Buscar en Descargas' : 'Search Downloads'}
              className="w-full h-8 pl-8 pr-2.5 rounded bg-[#141414] border border-white/10 text-xs text-white placeholder:text-[#7f7f7f] focus:border-[#0078D7] focus:outline-none"
            />
          </div>
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            aria-label={isEs ? 'Ordenar descargas' : 'Sort downloads'}
            className="h-8 px-2.5 rounded bg-[#141414] border border-white/10 text-xs text-white focus:border-[#0078D7] focus:outline-none cursor-pointer"
          >
            <option value="recent">{isEs ? 'Más recientes' : 'Most recent'}</option>
            <option value="name">{isEs ? 'Nombre' : 'Name'}</option>
            <option value="size">{isEs ? 'Tamaño' : 'Size'}</option>
          </select>
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-8 px-2.5 rounded bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" />
            <span className="max-md:hidden">{isEs ? 'Audios' : 'Audio'}</span>
          </button>
          <button
            type="button"
            onClick={() => dirInputRef.current?.click()}
            className="h-8 px-2.5 rounded bg-[#1f1f1f] hover:bg-[#2d2d2d] border border-white/10 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <FolderOpen className="w-3.5 h-3.5 text-[#FCCB4A]" />
            <span className="max-md:hidden">{isEs ? 'Carpeta' : 'Folder'}</span>
          </button>
          <button
            type="button"
            disabled={drive.isBusy || drive.connectionState === 'syncing' || drive.connectionState === 'connecting'}
            onClick={handleSyncClick}
            title={
              !drive.connected
                ? isEs
                  ? 'Conectar y sincronizar con Google Drive'
                  : 'Connect and sync with Google Drive'
                : drive.tokenExpired
                ? isEs
                  ? 'Reconectar Google Drive para sincronizar'
                  : 'Reconnect Google Drive to sync'
                : isEs
                ? 'Sincronizar todo con Google Drive'
                : 'Sync all with Google Drive'
            }
            className={`h-8 px-2.5 rounded border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50 ${
              drive.connected && drive.tokenExpired
                ? 'bg-amber-500/15 hover:bg-amber-500/25 border-amber-400/40 text-amber-200'
                : drive.connected
                ? 'bg-[#1f1f1f] hover:bg-[#2d2d2d] border-emerald-500/35 text-emerald-200'
                : 'bg-[#1f1f1f] hover:bg-[#2d2d2d] border-white/10 text-white'
            }`}
          >
            {drive.isBusy || drive.connectionState === 'syncing' || drive.connectionState === 'connecting' ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff8224]" />
            ) : drive.connected ? (
              <RefreshCw className={`w-3.5 h-3.5 ${drive.tokenExpired ? 'text-amber-300' : 'text-emerald-400'}`} />
            ) : (
              <Cloud className="w-3.5 h-3.5 text-[#ff8224]" />
            )}
            <span className="max-md:hidden">
              {drive.connectionState === 'syncing' || drive.isBusy
                ? isEs
                  ? 'Sincronizando...'
                  : 'Syncing...'
                : drive.connectionState === 'connecting'
                ? isEs
                  ? 'Conectando...'
                  : 'Connecting...'
                : drive.connected && drive.tokenExpired
                ? isEs
                  ? 'Reconectar'
                  : 'Reconnect'
                : isEs
                ? 'Sincronizar'
                : 'Sync'}
            </span>
          </button>
        </div>
      </div>

      {/* Sync / Upload progress strip */}
      {(syncPhase !== null || uploadTotals.activeCount > 0 || (drive.connectionState === 'syncing' && drive.statusMessage)) && (
        <div className="px-4 sm:px-6 py-2 border-b border-white/[0.06] bg-[#0e0e12] flex flex-col gap-1.5 text-xs">
          <div className="flex items-center justify-between gap-2 text-[#d4d4d4]">
            <span className="inline-flex items-center gap-1.5 truncate">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff8224] shrink-0" />
              <span className="truncate">
                {syncPhase === 'uploading' || uploadTotals.activeCount > 0
                  ? isEs
                    ? uploadTotals.activeCount > 0
                      ? `1/2 Subiendo ${uploadTotals.activeCount} archivo(s) a Google Drive...`
                      : '1/2 Subiendo archivos...'
                    : uploadTotals.activeCount > 0
                    ? `1/2 Uploading ${uploadTotals.activeCount} file(s) to Google Drive...`
                    : '1/2 Uploading files...'
                  : syncPhase === 'syncing'
                  ? isEs
                    ? '2/2 Sincronizando y guardando en la nube...'
                    : '2/2 Syncing and saving to the cloud...'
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

      {/* Grouped Recent List */}
      <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-4 space-y-6">
        {entries.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/15 bg-[#0d0d10] p-8 flex flex-col items-center justify-center text-center gap-3">
            <div className="w-11 h-11 rounded-full bg-[#ff6b00]/15 border border-[#ff6b00]/30 flex items-center justify-center">
              <Upload className="w-5 h-5 text-[#ff6b00]" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                {isEs ? 'Base de subida — Descargas' : 'Upload Base — Downloads'}
              </h2>
              <p className="text-xs text-[#9e9e9e] mt-1 max-w-md">
                {isEs
                  ? 'Arrastra aquí tus carpetas o archivos, o usa los botones de arriba. Cada carpeta que entre aquí tendrá su botón de Sincronizar.'
                  : 'Drag your folders or files here, or use the buttons above. Every folder added here gets its own Sync button.'}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => dirInputRef.current?.click()}
                className="h-8 px-3.5 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                <span>{isEs ? 'Subir carpeta' : 'Upload folder'}</span>
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-[#ff8224]" />
                <span>{isEs ? 'Subir archivos' : 'Upload files'}</span>
              </button>
            </div>
          </div>
        ) : (
          groupedEntries.map((group) => (
            <section key={group.id} className="space-y-1">
              <div className="flex items-center gap-3 px-2 pb-1">
                <h2 className="text-xs font-semibold text-[#5eb8ff] tracking-wide whitespace-nowrap">
                  {group.label} ({group.items.length})
                </h2>
                <div className="flex-1 h-px bg-white/[0.08]" />
              </div>
              <div className="space-y-0.5">{group.items.map((item) => renderEntryRow(item))}</div>
            </section>
          ))
        )}
      </div>

      {/* Status Bar */}
      {entries.length > 0 && (
        <div className="px-4 sm:px-6 py-1.5 border-t border-white/[0.08] bg-[#0b0b0b] text-[11px] text-[#a6a6a6] flex items-center justify-between tabular-nums">
          <span>
            {entries.length}{' '}
            {entries.length === 1 ? (isEs ? 'elemento listado' : 'item listed') : isEs ? 'elementos listados' : 'items listed'}
          </span>
          <span>
            {isEs ? 'Actualización automática' : 'Auto-updated'}
          </span>
        </div>
      )}
    </div>
  );
};
