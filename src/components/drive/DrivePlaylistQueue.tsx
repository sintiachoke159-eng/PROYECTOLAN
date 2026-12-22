import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Disc3,
  Download,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayerActions } from '../../context/PlayerContext';
import { emitDrivePanelEvent, onDrivePanelEvent, type DriveQueueTrackRef } from '../../services/drivePanelEvents';
import {
  addTrackToPlaylistList,
  DEFAULT_UP_NEXT_PLAYLIST_ID,
  deleteCloudPlaylistById,
  DRIVE_DRAG_MIME,
  exportCloudPlaylistJson,
  formatDurationClock,
  inferAudioMimeType,
  isAudioDriveFile,
  loadCloudPlaylists,
  ObjectUrlCache,
  parseAndValidatePlaylistImport,
  parseDriveDragPayload,
  parseTrackArtistTitle,
  removeTrackFromPlaylistList,
  reorderPlaylistTracks,
  saveCloudPlaylists,
  serializeDriveDragPayload,
  shufflePlaylistTracks,
  type CloudQueuePlaylist,
} from '../../services/drivePanelsHelper';
import { formatStorageBytes } from '../../services/driveSyncEngine';
import {
  downloadDriveFileBlob,
  getInMemoryDriveAccessToken,
  listDriveFiles,
  type DriveRawFile,
} from '../../services/googleDriveService';
import type { LocalAudioTrack } from '../../types/spotify';
import {
  DriveConfirmDialog,
  DriveReconnectBanner,
  GoogleSignInButton,
  type DriveConfirmState,
} from './DriveSharedUi';

export const DrivePlaylistQueue: React.FC = () => {
  const { notify } = useAuth();
  const { cloudUser } = useCloudSync();
  const drive = useGoogleDrive();
  const { loadTrackIntoDeck, autoMixNextTrack } = usePlayerActions();

  const uid = cloudUser?.uid || 'local';
  const email = drive.accountStatus?.user?.emailAddress || cloudUser?.email || null;
  const musicFolderId = drive.folderIds.media_music || null;

  const [playlists, setPlaylists] = useState<CloudQueuePlaylist[]>(() => loadCloudPlaylists(uid));
  const [activePlaylistId, setActivePlaylistId] = useState<string>(DEFAULT_UP_NEXT_PLAYLIST_ID);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [showNewPlaylistInput, setShowNewPlaylistInput] = useState(false);

  const [poolFiles, setPoolFiles] = useState<DriveRawFile[]>([]);
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolSearch, setPoolSearch] = useState('');

  const [currentTrackId, setCurrentTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);
  const [autoNext, setAutoNext] = useState(true);

  const [draggedQueueIndex, setDraggedQueueIndex] = useState<number | null>(null);
  const [queueDropActive, setQueueDropActive] = useState(false);
  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const importRef = useRef<HTMLInputElement | null>(null);
  const objectUrlCacheRef = useRef<ObjectUrlCache>(new ObjectUrlCache());

  const skipBroadcastRef = useRef(true);

  // Reload playlists when UID switches
  useEffect(() => {
    skipBroadcastRef.current = true;
    const loaded = loadCloudPlaylists(uid);
    setPlaylists(loaded);
    setActivePlaylistId(loaded[0]?.id || DEFAULT_UP_NEXT_PLAYLIST_ID);
  }, [uid]);

  // Persist playlists safely by UID whenever they change and notify Explorer tree
  useEffect(() => {
    saveCloudPlaylists(uid, playlists);
    if (skipBroadcastRef.current) {
      skipBroadcastRef.current = false;
      return;
    }
    emitDrivePanelEvent('playlists_changed', { uid, source: 'drive-queue' });
  }, [playlists, uid]);

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activePlaylistId) || playlists[0],
    [activePlaylistId, playlists]
  );

  const queueIds = useMemo(
    () => new Set((activePlaylist?.tracks || []).map((t) => t.driveFileId)),
    [activePlaylist?.tracks]
  );

  const fetchPool = useCallback(
    async (forceRefresh = false) => {
      if (!getInMemoryDriveAccessToken() || !musicFolderId) return;
      setPoolLoading(true);
      try {
        const res = await listDriveFiles({ folderId: musicFolderId, pageSize: 100, forceRefresh });
        setPoolFiles(res.files.filter(isAudioDriveFile));
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo cargar el catálogo de Drive.', 'warning');
      } finally {
        setPoolLoading(false);
      }
    },
    [musicFolderId, notify]
  );

  useEffect(() => {
    if (drive.connected && !drive.tokenExpired && musicFolderId) {
      void fetchPool(false);
    }
  }, [drive.connected, drive.tokenExpired, fetchPool, musicFolderId]);

  // Listen to shared + Cola events from Music Vault and reconnect/sign-out events
  useEffect(() => {
    const offAdd = onDrivePanelEvent('add_to_queue', ({ track }) => {
      setPlaylists((prev) => {
        const targetId = prev.some((p) => p.id === activePlaylistId)
          ? activePlaylistId
          : DEFAULT_UP_NEXT_PLAYLIST_ID;
        return addTrackToPlaylistList(prev, targetId, track).playlists;
      });
    });
    const offChanged = onDrivePanelEvent('drive_files_changed', ({ folderKey }) => {
      if (!folderKey || folderKey === 'media_music') void fetchPool(true);
    });
    const offReconnected = onDrivePanelEvent('auth_reconnected', () => {
      void fetchPool(true);
    });
    const offSignedOut = onDrivePanelEvent('auth_signed_out', () => {
      audioRef.current?.pause();
      setIsPlaying(false);
      setCurrentTrackId(null);
      objectUrlCacheRef.current.clear();
    });
    const offPlaylistsChanged = onDrivePanelEvent('playlists_changed', (payload) => {
      if (payload.uid === uid && payload.source !== 'drive-queue') {
        skipBroadcastRef.current = true;
        const loaded = loadCloudPlaylists(uid);
        setPlaylists(loaded);
        setActivePlaylistId((prev) =>
          loaded.some((p) => p.id === prev) ? prev : loaded[0]?.id || DEFAULT_UP_NEXT_PLAYLIST_ID
        );
      }
    });
    return () => {
      offAdd();
      offChanged();
      offReconnected();
      offSignedOut();
      offPlaylistsChanged();
    };
  }, [activePlaylistId, fetchPool, uid]);

  useEffect(() => {
    const cache = objectUrlCacheRef.current;
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
      cache.clear();
    };
  }, []);

  const toQueueRef = (f: DriveRawFile): DriveQueueTrackRef => {
    const parsed = parseTrackArtistTitle(f.name);
    const bpmNum = Number(f.appProperties?.bpm);
    const durNum = Number(f.appProperties?.durationMs);
    return {
      driveFileId: f.id,
      name: f.name,
      artist: f.appProperties?.artist || parsed.artist,
      mimeType: inferAudioMimeType(f.name, f.mimeType),
      sizeBytes: Number(f.size || 0) || 0,
      bpm: Number.isFinite(bpmNum) && bpmNum > 0 ? bpmNum : undefined,
      durationMs: Number.isFinite(durNum) && durNum > 0 ? durNum : undefined,
    };
  };

  const filteredPool = useMemo(() => {
    const q = poolSearch.trim().toLowerCase();
    if (!q) return poolFiles;
    return poolFiles.filter((f) => {
      const artist = (f.appProperties?.artist || '').toLowerCase();
      return f.name.toLowerCase().includes(q) || artist.includes(q);
    });
  }, [poolFiles, poolSearch]);

  const queueTotals = useMemo(() => {
    const list = activePlaylist?.tracks || [];
    return {
      count: list.length,
      sizeBytes: list.reduce((sum, t) => sum + (t.sizeBytes || 0), 0),
      durationMs: list.reduce((sum, t) => sum + (t.durationMs || 0), 0),
    };
  }, [activePlaylist?.tracks]);

  const addTrack = (track: DriveQueueTrackRef) => {
    if (!activePlaylist) return;
    const { playlists: next, added } = addTrackToPlaylistList(playlists, activePlaylist.id, track);
    setPlaylists(next);
    if (!added) notify('Esa pista ya está en esta playlist.', 'info');
  };

  const handleAddAllPool = () => {
    if (!activePlaylist || filteredPool.length === 0) return;
    let next = playlists;
    let count = 0;
    for (const f of filteredPool) {
      const res = addTrackToPlaylistList(next, activePlaylist.id, toQueueRef(f));
      next = res.playlists;
      if (res.added) count += 1;
    }
    setPlaylists(next);
    notify(count > 0 ? `${count} pista(s) añadidas a "${activePlaylist.name}".` : 'Todas ya estaban en cola.', 'success');
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    const id = `pl-${Date.now()}`;
    const next: CloudQueuePlaylist = {
      id,
      name: trimmed.slice(0, 60),
      tracks: [],
      updatedAt: new Date().toISOString(),
    };
    setPlaylists((prev) => [...prev, next]);
    setActivePlaylistId(id);
    setNewPlaylistName('');
    setShowNewPlaylistInput(false);
    notify(`Playlist "${next.name}" creada.`, 'success');
  };

  const handleConfirmDeletePlaylist = () => {
    if (!activePlaylist || activePlaylist.protected) return;
    setConfirmState({
      title: 'Eliminar playlist cloud',
      description: `Se eliminará la lista "${activePlaylist.name}" de este dispositivo. Tus archivos de música en Google Drive NO se borrarán.`,
      confirmLabel: 'Eliminar playlist',
      danger: true,
      onConfirm: () => {
        setPlaylists((prev) => deleteCloudPlaylistById(prev, activePlaylist.id));
        setActivePlaylistId(DEFAULT_UP_NEXT_PLAYLIST_ID);
        notify(`Playlist "${activePlaylist.name}" eliminada.`, 'info');
      },
    });
  };

  const handleConfirmClearQueue = () => {
    if (!activePlaylist || activePlaylist.tracks.length === 0) return;
    setConfirmState({
      title: 'Vaciar cola actual',
      description: `Se quitarán las ${activePlaylist.tracks.length} pista(s) de "${activePlaylist.name}". Los archivos en Drive permanecerán intactos.`,
      confirmLabel: 'Vaciar cola',
      danger: true,
      onConfirm: () => {
        setPlaylists((prev) =>
          prev.map((p) => (p.id === activePlaylist.id ? { ...p, tracks: [], updatedAt: new Date().toISOString() } : p))
        );
        notify('Cola vaciada.', 'info');
      },
    });
  };

  const handleExportPlaylist = () => {
    if (!activePlaylist) return;
    const json = exportCloudPlaylistJson(activePlaylist);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activePlaylist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportPlaylistFile = async (file: File) => {
    const text = await file.text();
    const validIds = new Set(poolFiles.map((f) => f.id));
    const parsed = parseAndValidatePlaylistImport(text, validIds);
    if (parsed.error) {
      notify(parsed.error, 'error');
      return;
    }
    const id = `pl-${Date.now()}`;
    const created: CloudQueuePlaylist = {
      id,
      name: parsed.name,
      tracks: parsed.accepted,
      updatedAt: new Date().toISOString(),
    };
    setPlaylists((prev) => [...prev, created]);
    setActivePlaylistId(id);
    notify(
      `Playlist "${parsed.name}" importada (${parsed.accepted.length} pista(s)${parsed.skippedIds.length > 0 ? `, ${parsed.skippedIds.length} no encontradas en Drive` : ''}).`,
      parsed.skippedIds.length > 0 ? 'warning' : 'success'
    );
  };

  const playQueueTrack = async (track: DriveQueueTrackRef) => {
    if (currentTrackId === track.driveFileId && audioRef.current) {
      if (isPlaying) {
        audioRef.current.pause();
        setIsPlaying(false);
      } else {
        await audioRef.current.play().catch(() => undefined);
        setIsPlaying(true);
      }
      return;
    }

    setLoadingTrackId(track.driveFileId);
    try {
      let url = objectUrlCacheRef.current.get(track.driveFileId);
      if (!url) {
        const blob = await downloadDriveFileBlob(track.driveFileId, track.name);
        const mime = inferAudioMimeType(track.name, track.mimeType || blob.type);
        const typed = blob.type === mime ? blob : new Blob([blob], { type: mime });
        url = objectUrlCacheRef.current.set(track.driveFileId, URL.createObjectURL(typed));
      }
      if (!audioRef.current) audioRef.current = new Audio();
      audioRef.current.src = url;
      await audioRef.current.play();
      setCurrentTrackId(track.driveFileId);
      setIsPlaying(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo reproducir la pista de la cola.', 'error');
    } finally {
      setLoadingTrackId(null);
    }
  };

  const stepQueue = (delta: number) => {
    const list = activePlaylist?.tracks || [];
    if (list.length === 0) return;
    const idx = list.findIndex((t) => t.driveFileId === currentTrackId);
    const nextIdx = idx === -1 ? 0 : (idx + delta + list.length) % list.length;
    void playQueueTrack(list[nextIdx]);
  };

  const handleLoadDeck = async (track: DriveQueueTrackRef, deck: 'A' | 'B') => {
    setLoadingTrackId(track.driveFileId);
    try {
      const blob = await downloadDriveFileBlob(track.driveFileId, track.name);
      const parsed = parseTrackArtistTitle(track.name);
      const localObj: LocalAudioTrack = {
        id: `drive:${track.driveFileId}`,
        name: parsed.title,
        artist: track.artist || parsed.artist,
        fileName: track.name,
        mimeType: inferAudioMimeType(track.name, track.mimeType),
        sizeBytes: blob.size,
        durationMs: track.durationMs || 0,
        bpm: track.bpm,
        addedAt: new Date().toISOString(),
      };
      await loadTrackIntoDeck(deck, localObj, { blob, autoPlay: false });
    } catch (err) {
      notify(err instanceof Error ? err.message : `No se pudo cargar en Deck ${deck}.`, 'error');
    } finally {
      setLoadingTrackId(null);
    }
  };

  const handleAutoMixNext = async () => {
    const head = activePlaylist?.tracks[0];
    if (!head || !activePlaylist) {
      notify('Añade al menos una pista a la cola para usar Auto-Mix Next.', 'info');
      return;
    }
    setLoadingTrackId(head.driveFileId);
    try {
      const blob = await downloadDriveFileBlob(head.driveFileId, head.name);
      const parsed = parseTrackArtistTitle(head.name);
      const ok = await autoMixNextTrack({
        track: {
          id: `drive:${head.driveFileId}`,
          name: parsed.title,
          artist: head.artist || parsed.artist,
          fileName: head.name,
          mimeType: inferAudioMimeType(head.name, head.mimeType),
          sizeBytes: blob.size,
          durationMs: head.durationMs || 0,
          bpm: head.bpm,
          addedAt: new Date().toISOString(),
        },
        blob,
      });
      if (ok) {
        setPlaylists((prev) => removeTrackFromPlaylistList(prev, activePlaylist.id, head.driveFileId));
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo mezclar la siguiente pista.', 'error');
    } finally {
      setLoadingTrackId(null);
    }
  };

  const handleRunConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
    } finally {
      setConfirmBusy(false);
      setConfirmState(null);
    }
  };

  return (
    <section className="rounded-xl border border-purple-500/25 bg-[#0b0b10] p-4 shadow-xl sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-purple-500/15 text-purple-400">
              <ListMusic className="h-4 w-4" />
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              Cloud Playlist Queue Manager
            </h2>
            <span className="rounded-md border border-purple-500/35 bg-purple-500/15 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-purple-300">
              {queueTotals.count} EN COLA
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            {queueTotals.count} pistas · {formatStorageBytes(queueTotals.sizeBytes)}
            {queueTotals.durationMs > 0 ? ` · ${formatDurationClock(queueTotals.durationMs)}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={!activePlaylist?.tracks.length || drive.tokenExpired || Boolean(loadingTrackId)}
            onClick={() => void handleAutoMixNext()}
            className="inline-flex items-center gap-1.5 rounded-md bg-purple-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-purple-500 disabled:opacity-45"
          >
            <Disc3 className="h-3.5 w-3.5" />
            Auto-Mix Next
          </button>
          <button
            type="button"
            disabled={poolLoading || !drive.connected || drive.tokenExpired}
            onClick={() => void fetchPool(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${poolLoading ? 'animate-spin' : ''}`} />
            Sincronizar
          </button>
        </div>
      </div>

      <div className="mt-4">
        <DriveReconnectBanner
          visible={drive.tokenExpired}
          busy={drive.connectionState === 'connecting'}
          email={email}
          onReconnect={() => void drive.reconnectDrive()}
          onDisconnect={drive.disconnectDrive}
        />
      </div>

      {/* Playlist selector bar */}
      <div className="mt-4 flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-[#111115] p-3">
        <label htmlFor="cloud-playlist-select" className="text-[11px] font-medium text-zinc-400">
          Playlist:
        </label>
        <select
          id="cloud-playlist-select"
          value={activePlaylist?.id || DEFAULT_UP_NEXT_PLAYLIST_ID}
          onChange={(e) => setActivePlaylistId(e.target.value)}
          className="rounded-md border border-white/[0.12] bg-[#09090d] px-2.5 py-1.5 text-xs text-white focus:border-purple-400 focus:outline-none"
        >
          {playlists.map((pl) => (
            <option key={pl.id} value={pl.id}>
              {pl.name} ({pl.tracks.length}){pl.protected ? ' · Protegida' : ''}
            </option>
          ))}
        </select>

        {showNewPlaylistInput ? (
          <form onSubmit={handleCreatePlaylist} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder="Nombre de la playlist"
              aria-label="Nombre de la nueva playlist"
              autoFocus
              className="rounded-md border border-purple-400/50 bg-[#09090d] px-2.5 py-1.5 text-xs text-white focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-purple-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500"
            >
              Crear
            </button>
            <button
              type="button"
              onClick={() => setShowNewPlaylistInput(false)}
              className="rounded-md p-1.5 text-zinc-400 hover:text-white"
              aria-label="Cancelar nueva playlist"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setShowNewPlaylistInput(true)}
            className="inline-flex items-center gap-1 rounded-md border border-purple-500/35 bg-purple-500/10 px-2.5 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-500/20"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva Playlist
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportPlaylist}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.08]"
          >
            <Download className="h-3 w-3" />
            Exportar
          </button>
          <input
            ref={importRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void handleImportPlaylistFile(f);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => importRef.current?.click()}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.08]"
          >
            <Upload className="h-3 w-3" />
            Importar
          </button>
          {activePlaylist && !activePlaylist.protected && (
            <button
              type="button"
              onClick={handleConfirmDeletePlaylist}
              aria-label={`Eliminar playlist ${activePlaylist.name}`}
              className="rounded-md border border-white/[0.12] p-1.5 text-zinc-400 hover:border-red-500/40 hover:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Queue playback bar */}
      <div className="mt-3 flex flex-wrap items-center gap-3 rounded-lg border border-white/[0.08] bg-[#09090d] px-3 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            aria-label="Pista anterior en cola"
            onClick={() => stepQueue(-1)}
            className="rounded-md border border-white/[0.1] p-1.5 text-zinc-300 hover:bg-white/[0.08]"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label={isPlaying ? 'Pausar cola' : 'Reproducir cola'}
            onClick={() => {
              const list = activePlaylist?.tracks || [];
              const target = list.find((t) => t.driveFileId === currentTrackId) || list[0];
              if (target) void playQueueTrack(target);
            }}
            className="flex h-8 w-8 items-center justify-center rounded-md bg-purple-600 text-white hover:bg-purple-500"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          </button>
          <button
            type="button"
            aria-label="Siguiente pista en cola"
            onClick={() => stepQueue(1)}
            className="rounded-md border border-white/[0.1] p-1.5 text-zinc-300 hover:bg-white/[0.08]"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </button>
        </div>

        <audio
          ref={audioRef}
          controls
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => {
            setIsPlaying(false);
            if (autoNext) stepQueue(1);
          }}
          className="h-8 min-w-[200px] flex-1"
          aria-label="Reproductor de cola cloud"
        />

        <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs text-zinc-300">
          <input
            type="checkbox"
            checked={autoNext}
            onChange={(e) => setAutoNext(e.target.checked)}
            className="accent-purple-500"
          />
          Auto-Next
        </label>
      </div>

      {/* 2-column workspace: Cloud Audio Pool | Active Queue */}
      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        {/* Left: Cloud Audio Pool */}
        <div className="flex flex-col rounded-lg border border-white/[0.08] bg-[#09090d]">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-purple-300">
              Cloud Audio Pool ({filteredPool.length})
            </h3>
            <button
              type="button"
              disabled={filteredPool.length === 0}
              onClick={handleAddAllPool}
              className="rounded-md border border-purple-500/35 bg-purple-500/10 px-2 py-1 text-[11px] font-semibold text-purple-200 hover:bg-purple-500/20 disabled:opacity-40"
            >
              + Añadir todas
            </button>
          </div>
          <div className="p-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
              <input
                type="search"
                value={poolSearch}
                onChange={(e) => setPoolSearch(e.target.value)}
                placeholder="Filtrar canciones en Drive..."
                aria-label="Filtrar catálogo de audio cloud"
                className="w-full rounded-md border border-white/[0.1] bg-[#111115] py-1.5 pl-8 pr-2.5 text-xs text-white placeholder:text-zinc-500 focus:border-purple-400 focus:outline-none"
              />
            </div>
          </div>
          <ul className="max-h-80 divide-y divide-white/[0.05] overflow-y-auto">
            {filteredPool.length === 0 ? (
              <li className="flex flex-col items-center gap-3 px-3 py-8 text-center text-xs text-zinc-500">
                {drive.connected ? (
                  <span>Sin pistas disponibles en MEDIA/MUSIC.</span>
                ) : (
                  <>
                    <span>Conecta Google Drive para cargar tu catálogo.</span>
                    <GoogleSignInButton
                      size="sm"
                      label="Conectar con Google"
                      busy={drive.connectionState === 'connecting'}
                      onClick={() => void drive.connectDrive()}
                    />
                  </>
                )}
              </li>
            ) : (
              filteredPool.map((file) => {
                const queued = queueIds.has(file.id);
                const parsed = parseTrackArtistTitle(file.name);
                return (
                  <li
                    key={file.id}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DRIVE_DRAG_MIME, serializeDriveDragPayload(toQueueRef(file)));
                      e.dataTransfer.effectAllowed = 'copy';
                    }}
                    className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-white/[0.03]"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-zinc-100">{parsed.title}</p>
                      <p className="truncate text-[11px] text-zinc-500">
                        {file.appProperties?.artist || parsed.artist} · {formatStorageBytes(Number(file.size || 0))}
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={queued}
                      onClick={() => addTrack(toQueueRef(file))}
                      className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold transition ${
                        queued
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-purple-600/25 text-purple-200 hover:bg-purple-600/40'
                      }`}
                    >
                      {queued ? (
                        <>
                          <Check className="h-3 w-3" /> En cola
                        </>
                      ) : (
                        '+ Cola'
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
        </div>

        {/* Right: Active Queue */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!queueDropActive) setQueueDropActive(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setQueueDropActive(false);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            setQueueDropActive(false);
            const raw = e.dataTransfer.getData(DRIVE_DRAG_MIME);
            if (raw) {
              const parsed = parseDriveDragPayload(raw);
              if (parsed) addTrack(parsed);
            } else if (draggedQueueIndex !== null && activePlaylist) {
              const endIdx = activePlaylist.tracks.length - 1;
              setPlaylists((prev) =>
                prev.map((p) =>
                  p.id === activePlaylist.id
                    ? { ...p, tracks: reorderPlaylistTracks(p.tracks, draggedQueueIndex, endIdx) }
                    : p
                )
              );
            }
            setDraggedQueueIndex(null);
          }}
          className={`flex flex-col rounded-lg border transition ${
            queueDropActive ? 'border-purple-400 bg-purple-500/10' : 'border-white/[0.08] bg-[#09090d]'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] p-3">
            <h3 className="text-xs font-bold uppercase tracking-wider text-purple-300">
              {activePlaylist?.name || 'Up Next Queue'} ({activePlaylist?.tracks.length || 0})
            </h3>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!activePlaylist || activePlaylist.tracks.length < 2}
                onClick={() => {
                  if (!activePlaylist) return;
                  setPlaylists((prev) =>
                    prev.map((p) =>
                      p.id === activePlaylist.id ? { ...p, tracks: shufflePlaylistTracks(p.tracks) } : p
                    )
                  );
                }}
                className="inline-flex items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
              >
                <Shuffle className="h-3 w-3" />
                Mezclar
              </button>
              <button
                type="button"
                disabled={!activePlaylist?.tracks.length}
                onClick={handleConfirmClearQueue}
                className="inline-flex items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-300 hover:border-red-500/40 hover:text-red-300 disabled:opacity-40"
              >
                Vaciar
              </button>
            </div>
          </div>

          <ul className="max-h-80 flex-1 divide-y divide-white/[0.05] overflow-y-auto">
            {!activePlaylist?.tracks.length ? (
              <li className="px-4 py-12 text-center text-xs text-zinc-500">
                Arrastra canciones desde el Pool o la Bóveda Musical, o pulsa <span className="text-purple-300">+ Cola</span>.
              </li>
            ) : (
              activePlaylist.tracks.map((track, idx) => {
                const isCurrent = currentTrackId === track.driveFileId && isPlaying;
                return (
                  <li
                    key={track.driveFileId}
                    draggable
                    onDragStart={() => setDraggedQueueIndex(idx)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setQueueDropActive(false);
                      if (draggedQueueIndex !== null && draggedQueueIndex !== idx) {
                        setPlaylists((prev) =>
                          prev.map((p) =>
                            p.id === activePlaylist.id
                              ? { ...p, tracks: reorderPlaylistTracks(p.tracks, draggedQueueIndex, idx) }
                              : p
                          )
                        );
                      }
                      setDraggedQueueIndex(null);
                    }}
                    className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 hover:bg-white/[0.03]"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2">
                      <button
                        type="button"
                        aria-label={isCurrent ? `Pausar ${track.name}` : `Reproducir ${track.name}`}
                        disabled={loadingTrackId === track.driveFileId}
                        onClick={() => void playQueueTrack(track)}
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-purple-500/15 text-purple-300 hover:bg-purple-500/25 disabled:opacity-50"
                      >
                        {loadingTrackId === track.driveFileId ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : isCurrent ? (
                          <Pause className="h-3 w-3" />
                        ) : (
                          <Play className="h-3 w-3" />
                        )}
                      </button>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-white">
                          {parseTrackArtistTitle(track.name).title}
                        </p>
                        <p className="truncate text-[11px] text-zinc-500">
                          {track.artist || parseTrackArtistTitle(track.name).artist}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        aria-label={`Subir ${track.name}`}
                        disabled={idx === 0}
                        onClick={() =>
                          setPlaylists((prev) =>
                            prev.map((p) =>
                              p.id === activePlaylist.id
                                ? { ...p, tracks: reorderPlaylistTracks(p.tracks, idx, idx - 1) }
                                : p
                            )
                          )
                        }
                        className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-30"
                      >
                        <ArrowUp className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        aria-label={`Bajar ${track.name}`}
                        disabled={idx === activePlaylist.tracks.length - 1}
                        onClick={() =>
                          setPlaylists((prev) =>
                            prev.map((p) =>
                              p.id === activePlaylist.id
                                ? { ...p, tracks: reorderPlaylistTracks(p.tracks, idx, idx + 1) }
                                : p
                            )
                          )
                        }
                        className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-white disabled:opacity-30"
                      >
                        <ArrowDown className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        disabled={drive.tokenExpired}
                        onClick={() => void handleLoadDeck(track, 'A')}
                        className="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 text-[10px] font-bold text-blue-200 hover:bg-blue-500/20 disabled:opacity-40"
                      >
                        A
                      </button>
                      <button
                        type="button"
                        disabled={drive.tokenExpired}
                        onClick={() => void handleLoadDeck(track, 'B')}
                        className="rounded border border-sky-500/30 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-bold text-sky-200 hover:bg-sky-500/20 disabled:opacity-40"
                      >
                        B
                      </button>
                      <button
                        type="button"
                        aria-label={`Quitar ${track.name} de la cola`}
                        onClick={() =>
                          setPlaylists((prev) =>
                            removeTrackFromPlaylistList(prev, activePlaylist.id, track.driveFileId)
                          )
                        }
                        className="rounded p-1 text-zinc-400 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </div>

      <DriveConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => void handleRunConfirm()}
      />
    </section>
  );
};
