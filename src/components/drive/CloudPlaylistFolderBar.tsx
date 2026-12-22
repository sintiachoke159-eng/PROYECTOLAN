import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Download,
  Loader2,
  Pause,
  Play,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import {
  emitDrivePanelEvent,
  onDrivePanelEvent,
  type DriveQueueTrackRef,
} from '../../services/drivePanelEvents';
import {
  DEFAULT_UP_NEXT_PLAYLIST_ID,
  deleteCloudPlaylistById,
  exportCloudPlaylistJson,
  formatDurationClock,
  inferAudioMimeType,
  loadCloudPlaylists,
  ObjectUrlCache,
  parseAndValidatePlaylistImport,
  removeTrackFromPlaylistList,
  saveCloudPlaylists,
  type CloudQueuePlaylist,
} from '../../services/drivePanelsHelper';
import { formatStorageBytes } from '../../services/driveSyncEngine';
import { downloadDriveFileBlob } from '../../services/googleDriveService';
import { WinMusicFolderIcon } from '../explorer/ExplorerIcons';
import { DriveConfirmDialog, type DriveConfirmState } from './DriveSharedUi';

interface CloudPlaylistFolderBarProps {
  selectedPlaylistId?: string;
  onSelectPlaylist?: (playlist: CloudQueuePlaylist) => void;
  showFolderGrid?: boolean;
  showTracksForSelected?: boolean;
  onBackToFolders?: () => void;
}

const EVENT_SOURCE = 'explorer-bar';

export const CloudPlaylistFolderBar: React.FC<CloudPlaylistFolderBarProps> = ({
  selectedPlaylistId,
  onSelectPlaylist,
  showFolderGrid = true,
  showTracksForSelected = false,
  onBackToFolders,
}) => {
  const { notify, navigate, prefs } = useAuth();
  const isEs = prefs.language === 'es';
  const { cloudUser } = useCloudSync();
  const uid = cloudUser?.uid || 'local';

  const [playlists, setPlaylists] = useState<CloudQueuePlaylist[]>(() => loadCloudPlaylists(uid));
  const [activeId, setActiveId] = useState<string>(
    selectedPlaylistId || DEFAULT_UP_NEXT_PLAYLIST_ID
  );
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [showNewInput, setShowNewInput] = useState(false);
  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const [playingTrackId, setPlayingTrackId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loadingTrackId, setLoadingTrackId] = useState<string | null>(null);

  const importRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const urlCacheRef = useRef<ObjectUrlCache>(new ObjectUrlCache());

  useEffect(() => {
    const loaded = loadCloudPlaylists(uid);
    setPlaylists(loaded);
    setActiveId((prev) =>
      selectedPlaylistId && loaded.some((p) => p.id === selectedPlaylistId)
        ? selectedPlaylistId
        : loaded.some((p) => p.id === prev)
        ? prev
        : loaded[0]?.id || DEFAULT_UP_NEXT_PLAYLIST_ID
    );
  }, [selectedPlaylistId, uid]);

  useEffect(() => {
    const offChanged = onDrivePanelEvent('playlists_changed', (payload) => {
      if (payload.uid === uid && payload.source !== EVENT_SOURCE) {
        setPlaylists(loadCloudPlaylists(uid));
      }
    });
    const offSignedOut = onDrivePanelEvent('auth_signed_out', () => {
      audioRef.current?.pause();
      setIsPlaying(false);
      setPlayingTrackId(null);
      urlCacheRef.current.clear();
    });
    return () => {
      offChanged();
      offSignedOut();
    };
  }, [uid]);

  useEffect(() => {
    const cache = urlCacheRef.current;
    return () => {
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current.removeAttribute('src');
        audioRef.current.load();
      }
      cache.clear();
    };
  }, []);

  const persistAndBroadcast = (next: CloudQueuePlaylist[]) => {
    setPlaylists(next);
    saveCloudPlaylists(uid, next);
    emitDrivePanelEvent('playlists_changed', { uid, source: EVENT_SOURCE });
  };

  const activePlaylist = useMemo(
    () => playlists.find((p) => p.id === activeId) || playlists[0],
    [activeId, playlists]
  );

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistName.trim();
    if (!trimmed) return;
    const id = `pl-${Date.now()}`;
    const created: CloudQueuePlaylist = {
      id,
      name: trimmed.slice(0, 60),
      tracks: [],
      updatedAt: new Date().toISOString(),
    };
    const next = [...playlists, created];
    persistAndBroadcast(next);
    setActiveId(id);
    setNewPlaylistName('');
    setShowNewInput(false);
    notify(
      isEs
        ? `Subcarpeta "${created.name}" creada en Música / Playlists.`
        : `Subfolder "${created.name}" created in Music / Playlists.`,
      'success'
    );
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
    const parsed = parseAndValidatePlaylistImport(text, new Set());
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
    const next = [...playlists, created];
    persistAndBroadcast(next);
    setActiveId(id);
    notify(
      isEs
        ? `Playlist "${parsed.name}" importada (${parsed.accepted.length} pista(s)).`
        : `Playlist "${parsed.name}" imported (${parsed.accepted.length} track(s)).`,
      'success'
    );
  };

  const handleConfirmDeletePlaylist = () => {
    if (!activePlaylist || activePlaylist.protected) return;
    setConfirmState({
      title: isEs ? 'Eliminar subcarpeta de playlist' : 'Delete playlist subfolder',
      description: isEs
        ? `Se eliminará la subcarpeta "${activePlaylist.name}". Tus archivos de música en Google Drive NO se borrarán.`
        : `Subfolder "${activePlaylist.name}" will be deleted. Your Google Drive music files will NOT be deleted.`,
      confirmLabel: isEs ? 'Eliminar' : 'Delete',
      danger: true,
      onConfirm: () => {
        const next = deleteCloudPlaylistById(playlists, activePlaylist.id);
        persistAndBroadcast(next);
        setActiveId(DEFAULT_UP_NEXT_PLAYLIST_ID);
        notify(
          isEs
            ? `Playlist "${activePlaylist.name}" eliminada.`
            : `Playlist "${activePlaylist.name}" deleted.`,
          'info'
        );
        if (showTracksForSelected && onBackToFolders) {
          onBackToFolders();
        }
      },
    });
  };

  const handleRemoveTrack = (track: DriveQueueTrackRef) => {
    if (!activePlaylist) return;
    const next = removeTrackFromPlaylistList(playlists, activePlaylist.id, track.driveFileId);
    persistAndBroadcast(next);
    notify(isEs ? 'Pista quitada de la playlist.' : 'Track removed from playlist.', 'info');
  };

  const playTrack = async (track: DriveQueueTrackRef) => {
    if (playingTrackId === track.driveFileId && audioRef.current) {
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
      let url = urlCacheRef.current.get(track.driveFileId);
      if (!url) {
        const blob = await downloadDriveFileBlob(track.driveFileId, track.name);
        const mime = inferAudioMimeType(track.name, track.mimeType || blob.type);
        const typed = blob.type === mime ? blob : new Blob([blob], { type: mime });
        url = urlCacheRef.current.set(track.driveFileId, URL.createObjectURL(typed));
      }
      if (!audioRef.current) audioRef.current = new Audio();
      audioRef.current.src = url;
      await audioRef.current.play();
      setPlayingTrackId(track.driveFileId);
      setIsPlaying(true);
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isEs
          ? 'No se pudo reproducir la pista.'
          : 'Could not play track.',
        'error'
      );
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

  const openSubfolder = (pl: CloudQueuePlaylist) => {
    setActiveId(pl.id);
    if (onSelectPlaylist) {
      onSelectPlaylist(pl);
    } else {
      navigate({ name: 'explorer', folder: 'music', sub: `cloud-playlist:${pl.id}` });
    }
  };

  return (
    <div className="space-y-3">
      {/* Playlist selector bar (mirrored from Cloud Playlist Queue Manager) */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-white/[0.08] bg-[#111115] p-3">
        {showTracksForSelected && onBackToFolders && (
          <button
            type="button"
            onClick={onBackToFolders}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-xs text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{isEs ? 'Playlists' : 'Playlists'}</span>
          </button>
        )}

        <label htmlFor="explorer-cloud-playlist-select" className="text-[11px] font-medium text-zinc-400">
          Playlist:
        </label>
        <select
          id="explorer-cloud-playlist-select"
          value={activePlaylist?.id || DEFAULT_UP_NEXT_PLAYLIST_ID}
          onChange={(e) => {
            const nextId = e.target.value;
            setActiveId(nextId);
            if (showTracksForSelected) {
              const target = playlists.find((p) => p.id === nextId);
              if (target) openSubfolder(target);
            }
          }}
          className="rounded-md border border-white/[0.12] bg-[#09090d] px-2.5 py-1.5 text-xs text-white focus:border-purple-400 focus:outline-none"
        >
          {playlists.map((pl) => (
            <option key={pl.id} value={pl.id}>
              {pl.name} ({pl.tracks.length}){pl.protected ? (isEs ? ' · Protegida' : ' · Protected') : ''}
            </option>
          ))}
        </select>

        {showNewInput ? (
          <form onSubmit={handleCreatePlaylist} className="flex items-center gap-1.5">
            <input
              type="text"
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder={isEs ? 'Nombre de la playlist' : 'Playlist name'}
              aria-label={isEs ? 'Nombre de la nueva playlist' : 'New playlist name'}
              autoFocus
              className="rounded-md border border-purple-400/50 bg-[#09090d] px-2.5 py-1.5 text-xs text-white focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-purple-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-purple-500 cursor-pointer"
            >
              {isEs ? 'Crear' : 'Create'}
            </button>
            <button
              type="button"
              onClick={() => setShowNewInput(false)}
              className="rounded-md p-1.5 text-zinc-400 hover:text-white cursor-pointer"
              aria-label={isEs ? 'Cancelar nueva playlist' : 'Cancel new playlist'}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setShowNewInput(true)}
            className="inline-flex items-center gap-1 rounded-md border border-purple-500/35 bg-purple-500/10 px-2.5 py-1.5 text-xs font-medium text-purple-200 hover:bg-purple-500/20 cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>{isEs ? 'Nueva Playlist' : 'New Playlist'}</span>
          </button>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleExportPlaylist}
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <Download className="h-3 w-3" />
            <span>{isEs ? 'Exportar' : 'Export'}</span>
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
            className="inline-flex items-center gap-1 rounded-md border border-white/[0.12] bg-white/[0.04] px-2.5 py-1.5 text-[11px] text-zinc-200 hover:bg-white/[0.08] cursor-pointer"
          >
            <Upload className="h-3 w-3" />
            <span>{isEs ? 'Importar' : 'Import'}</span>
          </button>
          {activePlaylist && !activePlaylist.protected && (
            <button
              type="button"
              onClick={handleConfirmDeletePlaylist}
              aria-label={`${isEs ? 'Eliminar playlist' : 'Delete playlist'} ${activePlaylist.name}`}
              className="rounded-md border border-white/[0.12] p-1.5 text-zinc-400 hover:border-red-500/40 hover:text-red-300 cursor-pointer"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Subfolder cards grid */}
      {showFolderGrid && !showTracksForSelected && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {playlists.map((pl) => {
            const isSelected = activePlaylist?.id === pl.id;
            const totalSize = pl.tracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0);
            return (
              <button
                key={pl.id}
                type="button"
                onClick={() => openSubfolder(pl)}
                className={`p-3 rounded-xl border text-left flex items-center gap-3 transition-colors cursor-pointer ${
                  isSelected
                    ? 'bg-purple-500/10 border-purple-500/35 text-white'
                    : 'bg-[#0d0d0d] border-white/[0.08] hover:bg-white/[0.05] text-white'
                }`}
              >
                <WinMusicFolderIcon className="w-8 h-8 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold truncate">{pl.name}</div>
                  <div className="text-[11px] text-[#a6a6a6] font-mono-tabular truncate">
                    {pl.tracks.length} {isEs ? 'pistas' : 'tracks'}
                    {totalSize > 0 ? ` · ${formatStorageBytes(totalSize)}` : ''}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* Tracks view when inside a specific cloud playlist subfolder */}
      {showTracksForSelected && activePlaylist && (
        <div className="rounded-xl bg-[#0b0b0d] border border-white/[0.08] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/[0.06] flex items-center gap-3">
            <WinMusicFolderIcon className="w-7 h-7 shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-white truncate">{activePlaylist.name}</div>
              <div className="text-[11px] text-[#9e9e9e] font-mono-tabular">
                {activePlaylist.tracks.length} {isEs ? 'pistas' : 'tracks'}
              </div>
            </div>
          </div>

          {activePlaylist.tracks.length === 0 ? (
            <div className="p-8 text-center text-xs text-[#9e9e9e]">
              {isEs
                ? 'Esta subcarpeta está vacía. Añade pistas desde Google Drive → Cola.'
                : 'This subfolder is empty. Add tracks from Google Drive → Queue.'}
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {activePlaylist.tracks.map((track) => {
                const isCurrent = playingTrackId === track.driveFileId;
                const isLoading = loadingTrackId === track.driveFileId;
                return (
                  <div
                    key={track.driveFileId}
                    className="px-4 py-2.5 flex items-center gap-3 hover:bg-white/[0.04] transition-colors"
                  >
                    <button
                      type="button"
                      disabled={isLoading}
                      onClick={() => void playTrack(track)}
                      aria-label={isCurrent && isPlaying ? `Pausar ${track.name}` : `Reproducir ${track.name}`}
                      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-purple-500 text-white'
                          : 'bg-white/[0.08] text-white hover:bg-purple-500'
                      }`}
                    >
                      {isLoading ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isCurrent && isPlaying ? (
                        <Pause className="w-3.5 h-3.5 fill-current" />
                      ) : (
                        <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white truncate">{track.name}</div>
                      <div className="text-xs text-[#9e9e9e] truncate">
                        {track.artist || 'Google Drive'}
                        {track.bpm ? ` · ${track.bpm} BPM` : ''}
                      </div>
                    </div>
                    <span className="text-xs text-[#8f8f8f] font-mono-tabular shrink-0 max-sm:hidden">
                      {track.durationMs ? formatDurationClock(track.durationMs) : '—'}
                    </span>
                    <span className="text-xs text-[#8f8f8f] font-mono-tabular shrink-0 max-md:hidden">
                      {track.sizeBytes > 0 ? formatStorageBytes(track.sizeBytes) : '—'}
                    </span>
                    <button
                      type="button"
                      onClick={() => handleRemoveTrack(track)}
                      title={isEs ? 'Quitar de la playlist' : 'Remove from playlist'}
                      className="w-8 h-8 rounded-lg hover:bg-red-500/20 text-[#9e9e9e] hover:text-red-300 flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <DriveConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => void handleRunConfirm()}
      />
    </div>
  );
};
