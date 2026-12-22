import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Disc3,
  GripVertical,
  Library,
  ListPlus,
  Loader2,
  LogOut,
  Music,
  Pause,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayer } from '../../context/PlayerContext';
import {
  emitDrivePanelEvent,
  onDrivePanelEvent,
  type DriveQueueTrackRef,
} from '../../services/drivePanelEvents';
import {
  buildAudioAppProperties,
  DRIVE_DRAG_MIME,
  formatDurationClock,
  inferAudioMimeType,
  isAudioDriveFile,
  ObjectUrlCache,
  parseTrackArtistTitle,
  readUidScopedCache,
  serializeDriveDragPayload,
  writeUidScopedCache,
} from '../../services/drivePanelsHelper';
import { computeSha256Hex, formatStorageBytes } from '../../services/driveSyncEngine';
import {
  deleteDriveFile,
  downloadDriveFileBlob,
  getInMemoryDriveAccessToken,
  listDriveFiles,
  uploadDriveResumableFile,
  type DriveRawFile,
} from '../../services/googleDriveService';
import { getLocalAudioBlob } from '../../services/localAudioStore';
import type { LocalAudioTrack } from '../../types/spotify';
import {
  DriveConfirmDialog,
  DriveReconnectBanner,
  GoogleSignInButton,
  type DriveConfirmState,
} from './DriveSharedUi';

interface CachedMusicTrack {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
  modifiedTime?: string;
  appProperties?: Record<string, string>;
}

const AUDIO_ACCEPT = '.mp3,.wav,.ogg,.oga,.opus,.flac,.m4a,.aac,.webm,.aif,.aiff,audio/*';

export const DriveMusicVault: React.FC = () => {
  const { notify } = useAuth();
  const { cloudUser } = useCloudSync();
  const drive = useGoogleDrive();
  const { localTracks, uploadLocalAudio, loadTrackIntoDeck, getTrackAnalysis } = usePlayer();

  const uid = cloudUser?.uid || null;
  const email = drive.accountStatus?.user?.emailAddress || cloudUser?.email || null;
  const musicFolderId = drive.folderIds.media_music || null;

  const [tracks, setTracks] = useState<DriveRawFile[]>(() => {
    const cached = readUidScopedCache<CachedMusicTrack[]>(uid, 'music_vault');
    return cached?.data || [];
  });
  const [loading, setLoading] = useState(false);
  const [uploadingName, setUploadingName] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [batchUploading, setBatchUploading] = useState(false);
  const [search, setSearch] = useState('');
  const [dragActive, setDragActive] = useState(false);
  const [previewTrackId, setPreviewTrackId] = useState<string | null>(null);
  const [previewPlaying, setPreviewPlaying] = useState(false);
  const [previewLoadingId, setPreviewLoadingId] = useState<string | null>(null);
  const [busyFileId, setBusyFileId] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const objectUrlCacheRef = useRef<ObjectUrlCache>(new ObjectUrlCache());

  // Re-load UID-scoped metadata cache when account changes
  useEffect(() => {
    if (!uid) {
      setTracks([]);
      objectUrlCacheRef.current.clear();
      return;
    }
    const cached = readUidScopedCache<CachedMusicTrack[]>(uid, 'music_vault');
    if (cached?.data) setTracks(cached.data);
  }, [uid]);

  const fetchMusicTracks = useCallback(
    async (forceRefresh = false) => {
      if (!getInMemoryDriveAccessToken() || !musicFolderId) return;
      setLoading(true);
      try {
        const res = await listDriveFiles({
          folderId: musicFolderId,
          pageSize: 100,
          forceRefresh,
        });
        const audioOnly = res.files.filter(isAudioDriveFile);
        setTracks(audioOnly);
        if (uid) {
          writeUidScopedCache(
            uid,
            'music_vault',
            audioOnly.map((f) => ({
              id: f.id,
              name: f.name,
              mimeType: f.mimeType,
              size: f.size,
              modifiedTime: f.modifiedTime,
              appProperties: f.appProperties,
            }))
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'No se pudo cargar la bóveda musical.';
        notify(msg, 'warning');
      } finally {
        setLoading(false);
      }
    },
    [musicFolderId, notify, uid]
  );

  useEffect(() => {
    if (drive.connected && !drive.tokenExpired && musicFolderId) {
      void fetchMusicTracks(false);
    }
  }, [drive.connected, drive.tokenExpired, fetchMusicTracks, musicFolderId]);

  useEffect(() => {
    const offChanged = onDrivePanelEvent('drive_files_changed', ({ folderKey }) => {
      if (!folderKey || folderKey === 'media_music') {
        void fetchMusicTracks(true);
      }
    });
    const offReconnected = onDrivePanelEvent('auth_reconnected', () => {
      void fetchMusicTracks(true);
    });
    const offSignedOut = onDrivePanelEvent('auth_signed_out', () => {
      audioRef.current?.pause();
      setPreviewPlaying(false);
      setPreviewTrackId(null);
      objectUrlCacheRef.current.clear();
    });
    return () => {
      offChanged();
      offReconnected();
      offSignedOut();
    };
  }, [fetchMusicTracks]);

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

  const totalBytes = useMemo(
    () => tracks.reduce((sum, t) => sum + (Number(t.size || 0) || 0), 0),
    [tracks]
  );

  const filteredTracks = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return tracks;
    return tracks.filter((t) => {
      const artist = (t.appProperties?.artist || '').toLowerCase();
      return t.name.toLowerCase().includes(q) || artist.includes(q);
    });
  }, [search, tracks]);

  // Detect local IndexedDB tracks not yet uploaded to Drive
  const missingLocalTracks = useMemo(() => {
    const driveLocalIds = new Set(
      tracks.map((t) => t.appProperties?.localId).filter((v): v is string => Boolean(v))
    );
    const driveNames = new Set(tracks.map((t) => t.name.toLowerCase()));
    return localTracks.filter(
      (lt) => !driveLocalIds.has(lt.id) && !driveNames.has((lt.fileName || `${lt.name}.mp3`).toLowerCase())
    );
  }, [localTracks, tracks]);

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

  const uploadSingleBlobToVault = async (
    blob: Blob,
    fileName: string,
    meta?: { artist?: string; bpm?: number; durationMs?: number; localId?: string }
  ): Promise<boolean> => {
    if (!getInMemoryDriveAccessToken()) {
      notify('Conecta o reconecta Google Drive para subir música.', 'warning');
      return false;
    }
    let resolvedParent = musicFolderId || drive.folderIds.root || null;
    if (!resolvedParent) {
      const freshIds = await drive.ensureFolderIds();
      resolvedParent = freshIds?.media_music || freshIds?.root || null;
    }
    if (!resolvedParent) {
      notify('No se encontró la carpeta MEDIA/MUSIC en Drive.', 'error');
      return false;
    }

    const mimeType = inferAudioMimeType(fileName, blob.type);
    setUploadingName(fileName);
    setUploadProgress(0);
    try {
      const contentHash =
        blob.size <= 35 * 1024 * 1024
          ? await computeSha256Hex(await blob.arrayBuffer()).catch(() => '')
          : '';
      const appProperties = buildAudioAppProperties({
        fileName,
        artist: meta?.artist,
        bpm: meta?.bpm,
        durationMs: meta?.durationMs,
        localId: meta?.localId,
        contentHash: contentHash || undefined,
      });

      await uploadDriveResumableFile({
        blob,
        name: fileName,
        mimeType,
        parentId: resolvedParent,
        appProperties,
        onProgress: (loaded, total) => {
          setUploadProgress(total > 0 ? Math.round((loaded / total) * 100) : 0);
        },
      });
      notify(`Subido a la Bóveda: ${fileName}`, 'success');
      return true;
    } catch (err) {
      notify(err instanceof Error ? err.message : `No se pudo subir ${fileName}.`, 'error');
      return false;
    } finally {
      setUploadingName(null);
      setUploadProgress(0);
    }
  };

  const handlePcFilesSelected = async (files: FileList | File[]) => {
    const list = Array.from(files).filter((f) => isAudioDriveFile({ name: f.name, mimeType: f.type }));
    if (list.length === 0) {
      notify('Selecciona archivos de audio compatibles (MP3, WAV, OGG, FLAC, M4A, WebM).', 'warning');
      return;
    }
    setBatchUploading(true);
    try {
      for (const file of list) {
        const parsed = parseTrackArtistTitle(file.name);
        await uploadSingleBlobToVault(file, file.name, { artist: parsed.artist });
      }
      await fetchMusicTracks(true);
    } finally {
      setBatchUploading(false);
    }
  };

  const handleUploadLocalTrack = async (lt: LocalAudioTrack) => {
    const blob = await getLocalAudioBlob(lt.id);
    if (!blob) {
      notify(`No se encontró el audio local de "${lt.name}".`, 'warning');
      return;
    }
    const analysis = getTrackAnalysis(lt.id);
    const fileName = lt.fileName || `${lt.artist ? `${lt.artist} - ` : ''}${lt.name}.mp3`;
    const ok = await uploadSingleBlobToVault(blob, fileName, {
      artist: lt.artist,
      bpm: lt.bpm || analysis?.bpm || undefined,
      durationMs: lt.durationMs || undefined,
      localId: lt.id,
    });
    if (ok) await fetchMusicTracks(true);
  };

  const handleUploadAllMissing = async () => {
    if (missingLocalTracks.length === 0) return;
    setBatchUploading(true);
    try {
      for (const lt of missingLocalTracks) {
        await handleUploadLocalTrack(lt);
      }
    } finally {
      setBatchUploading(false);
    }
  };

  const getCachedAudioBlobUrl = async (file: DriveRawFile): Promise<{ url: string; blob?: Blob }> => {
    const cached = objectUrlCacheRef.current.get(file.id);
    if (cached) return { url: cached };
    const blob = await downloadDriveFileBlob(file.id, file.name);
    const mime = inferAudioMimeType(file.name, file.mimeType || blob.type);
    const typedBlob = blob.type === mime ? blob : new Blob([blob], { type: mime });
    const url = objectUrlCacheRef.current.set(file.id, URL.createObjectURL(typedBlob));
    return { url, blob: typedBlob };
  };

  const handleTogglePreview = async (file: DriveRawFile) => {
    if (previewTrackId === file.id && audioRef.current) {
      if (previewPlaying) {
        audioRef.current.pause();
        setPreviewPlaying(false);
      } else {
        await audioRef.current.play().catch(() => undefined);
        setPreviewPlaying(true);
      }
      return;
    }

    setPreviewLoadingId(file.id);
    try {
      const { url } = await getCachedAudioBlobUrl(file);
      if (!audioRef.current) audioRef.current = new Audio();
      audioRef.current.src = url;
      await audioRef.current.play();
      setPreviewTrackId(file.id);
      setPreviewPlaying(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo reproducir la vista previa.', 'error');
    } finally {
      setPreviewLoadingId(null);
    }
  };

  const handleLoadDeck = async (file: DriveRawFile, deck: 'A' | 'B') => {
    setBusyFileId(file.id);
    try {
      const blob = await downloadDriveFileBlob(file.id, file.name);
      const parsed = parseTrackArtistTitle(file.name);
      const track: LocalAudioTrack = {
        id: `drive:${file.id}`,
        name: parsed.title,
        artist: file.appProperties?.artist || parsed.artist,
        fileName: file.name,
        mimeType: inferAudioMimeType(file.name, file.mimeType),
        sizeBytes: blob.size,
        durationMs: Number(file.appProperties?.durationMs || 0) || 0,
        bpm: Number(file.appProperties?.bpm || 0) || undefined,
        addedAt: new Date().toISOString(),
      };
      await loadTrackIntoDeck(deck, track, { blob, autoPlay: false });
    } catch (err) {
      notify(err instanceof Error ? err.message : `No se pudo cargar en Deck ${deck}.`, 'error');
    } finally {
      setBusyFileId(null);
    }
  };

  const handleImportToLibrary = async (file: DriveRawFile) => {
    setBusyFileId(file.id);
    try {
      const blob = await downloadDriveFileBlob(file.id, file.name);
      const mime = inferAudioMimeType(file.name, file.mimeType);
      const f = new File([blob], file.name, { type: mime });
      await uploadLocalAudio([f], { sortByArtistAndOrder: false });
      notify(`"${file.name}" añadido a tu biblioteca local.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo importar a la biblioteca.', 'error');
    } finally {
      setBusyFileId(null);
    }
  };

  const handleAddToQueue = (file: DriveRawFile) => {
    emitDrivePanelEvent('add_to_queue', { track: toQueueRef(file), autoNotify: true });
    notify(`"${parseTrackArtistTitle(file.name).title}" enviado a la cola cloud.`, 'success');
  };

  const handleConfirmDelete = (file: DriveRawFile) => {
    setConfirmState({
      title: 'Eliminar pista de Google Drive',
      description: `Se moverá "${file.name}" a la papelera de Google Drive. Tu copia local (si existe) no se eliminará.`,
      confirmLabel: 'Mover a papelera',
      danger: true,
      onConfirm: async () => {
        try {
          await deleteDriveFile(file.id, false);
          objectUrlCacheRef.current.revoke(file.id);
          if (previewTrackId === file.id) {
            audioRef.current?.pause();
            setPreviewTrackId(null);
            setPreviewPlaying(false);
          }
          setTracks((prev) => prev.filter((t) => t.id !== file.id));
          notify(`"${file.name}" movido a la papelera.`, 'info');
        } catch (err) {
          notify(err instanceof Error ? err.message : 'No se pudo eliminar el archivo.', 'error');
        }
      },
    });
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

  const statusLabel = drive.connected && !drive.tokenExpired
    ? `CONECTADO · ${tracks.length} PISTAS`
    : cloudUser
    ? `SESIÓN ACTIVA · ${tracks.length} PISTAS`
    : 'SIN CONEXIÓN';

  return (
    <section className="rounded-xl border border-blue-500/25 bg-[#0b0b10] p-4 shadow-xl sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
              <Music className="h-4 w-4" />
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              Google Drive Music Vault
            </h2>
            <span className="rounded-md border border-blue-500/35 bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-blue-300">
              {statusLabel}
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Carpeta <span className="text-zinc-200">DRCK EVENTO / MEDIA / MUSIC</span>
            {email ? ` · ${email}` : ''} · {formatStorageBytes(totalBytes)}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept={AUDIO_ACCEPT}
            className="hidden"
            onChange={(e) => {
              if (e.target.files) void handlePcFilesSelected(e.target.files);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            disabled={!drive.connected || drive.tokenExpired || batchUploading}
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
          >
            <Upload className="h-3.5 w-3.5" />
            Subir Música (PC)
          </button>
          <button
            type="button"
            disabled={loading || !drive.connected || drive.tokenExpired}
            onClick={() => void fetchMusicTracks(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-white/[0.08] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          {drive.connected && (
            <button
              type="button"
              onClick={drive.disconnectDrive}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-300 transition hover:border-red-500/40 hover:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          )}
        </div>
      </div>

      {/* Inline reconnect banner */}
      <div className="mt-4">
        <DriveReconnectBanner
          visible={drive.tokenExpired}
          busy={drive.connectionState === 'connecting'}
          email={email}
          onReconnect={() => void drive.reconnectDrive()}
          onDisconnect={drive.disconnectDrive}
        />
      </div>

      {/* Upload progress */}
      {uploadingName && (
        <div className="mt-3 rounded-lg border border-blue-500/30 bg-blue-500/10 px-3.5 py-2.5 text-xs text-blue-100">
          <div className="flex items-center justify-between gap-2">
            <span className="truncate font-medium">Subiendo: {uploadingName}</span>
            <span className="font-mono">{uploadProgress}%</span>
          </div>
          <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-black/40">
            <div
              className="h-full bg-blue-500 transition-all"
              style={{ width: `${uploadProgress}%` }}
            />
          </div>
        </div>
      )}

      {/* Drag & drop upload zone */}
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
        onDrop={(e) => {
          e.preventDefault();
          setDragActive(false);
          if (e.dataTransfer.files?.length) {
            void handlePcFilesSelected(e.dataTransfer.files);
          }
        }}
        className={`mt-4 flex flex-col items-center justify-center rounded-lg border border-dashed px-4 py-5 text-center transition ${
          dragActive
            ? 'border-blue-400 bg-blue-500/15 text-blue-100'
            : 'border-white/[0.14] bg-[#09090d] text-zinc-400'
        }`}
      >
        <Upload className="mb-1.5 h-5 w-5 text-blue-400" />
        <p className="text-xs font-medium text-zinc-200">
          Arrastra archivos de audio aquí (MP3, WAV, OGG, FLAC, M4A, WebM)
        </p>
        <p className="mt-0.5 text-[11px] text-zinc-500">
          Detectamos artista ("Artista - Título") y BPM/duración en appProperties automáticamente.
        </p>
      </div>

      {/* Quick sync strip for local IndexedDB tracks missing from Drive */}
      {drive.connected && !drive.tokenExpired && missingLocalTracks.length > 0 && (
        <div className="mt-4 rounded-lg border border-blue-500/20 bg-[#111115] p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold text-blue-200">
              {missingLocalTracks.length} pista(s) en este dispositivo aún no están en Drive
            </p>
            <button
              type="button"
              disabled={batchUploading}
              onClick={() => void handleUploadAllMissing()}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-600/90 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {batchUploading && <Loader2 className="h-3 w-3 animate-spin" />}
              Subir todas
            </button>
          </div>
          <div className="mt-2 flex flex-wrap gap-2">
            {missingLocalTracks.slice(0, 6).map((lt) => (
              <button
                key={lt.id}
                type="button"
                disabled={batchUploading || Boolean(uploadingName)}
                onClick={() => void handleUploadLocalTrack(lt)}
                className="inline-flex max-w-[220px] items-center gap-1.5 truncate rounded-md border border-white/[0.1] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 hover:border-blue-400/50 hover:text-blue-200 disabled:opacity-40"
              >
                <Upload className="h-3 w-3 shrink-0 text-blue-400" />
                <span className="truncate">{lt.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Search + Preview player */}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar por nombre o artista..."
            aria-label="Buscar en Bóveda Musical de Drive"
            className="w-full rounded-md border border-white/[0.12] bg-[#09090d] py-2 pl-9 pr-3 text-xs text-white placeholder:text-zinc-500 focus:border-blue-400 focus:outline-none"
          />
        </div>
        <audio
          ref={audioRef}
          controls
          onPlay={() => setPreviewPlaying(true)}
          onPause={() => setPreviewPlaying(false)}
          onEnded={() => setPreviewPlaying(false)}
          className="h-8 max-w-full sm:w-64"
          aria-label="Reproductor de vista previa de Drive"
        />
      </div>

      {/* Tracks table */}
      <div className="mt-4 overflow-hidden rounded-lg border border-white/[0.08] bg-[#09090d]">
        {!drive.connected && tracks.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-10 text-center">
            <Music className="h-7 w-7 text-zinc-600" />
            <div>
              <p className="text-sm font-medium text-zinc-200">
                Conecta Google Drive para abrir tu Music Vault
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Nunca mostramos archivos falsos ni guardamos tu token fuera de memoria.
              </p>
            </div>
            <GoogleSignInButton
              label="Conectar con Google"
              busy={drive.connectionState === 'connecting'}
              onClick={() => void drive.connectDrive()}
            />
          </div>
        ) : filteredTracks.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-zinc-500">
            {loading ? 'Cargando pistas desde Google Drive...' : 'No hay pistas de audio que coincidan.'}
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {filteredTracks.map((file) => {
              const parsed = parseTrackArtistTitle(file.name);
              const artist = file.appProperties?.artist || parsed.artist;
              const bpm = file.appProperties?.bpm;
              const dur = Number(file.appProperties?.durationMs || 0);
              const isPreview = previewTrackId === file.id && previewPlaying;
              const isBusy = busyFileId === file.id;

              return (
                <li
                  key={file.id}
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData(DRIVE_DRAG_MIME, serializeDriveDragPayload(toQueueRef(file)));
                    e.dataTransfer.effectAllowed = 'copy';
                  }}
                  className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5 transition hover:bg-white/[0.03]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-zinc-600" />
                    <button
                      type="button"
                      aria-label={isPreview ? `Pausar vista previa de ${file.name}` : `Reproducir vista previa de ${file.name}`}
                      disabled={previewLoadingId === file.id}
                      onClick={() => void handleTogglePreview(file)}
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-blue-500/15 text-blue-300 transition hover:bg-blue-500/25 disabled:opacity-50"
                    >
                      {previewLoadingId === file.id ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : isPreview ? (
                        <Pause className="h-3.5 w-3.5" />
                      ) : (
                        <Play className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-semibold text-white">{parsed.title}</p>
                      <p className="truncate text-[11px] text-zinc-400">
                        {artist}
                        {bpm ? ` · ${bpm} BPM` : ''}
                        {dur > 0 ? ` · ${formatDurationClock(dur)}` : ''}
                        {' · '}
                        {formatStorageBytes(Number(file.size || 0))}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy || drive.tokenExpired}
                      onClick={() => void handleLoadDeck(file, 'A')}
                      className="inline-flex items-center gap-1 rounded border border-blue-500/30 bg-blue-500/10 px-2 py-1 text-[11px] font-semibold text-blue-200 hover:bg-blue-500/20 disabled:opacity-40"
                    >
                      <Disc3 className="h-3 w-3" />
                      Deck A
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || drive.tokenExpired}
                      onClick={() => void handleLoadDeck(file, 'B')}
                      className="inline-flex items-center gap-1 rounded border border-sky-500/30 bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-200 hover:bg-sky-500/20 disabled:opacity-40"
                    >
                      <Disc3 className="h-3 w-3" />
                      Deck B
                    </button>
                    <button
                      type="button"
                      disabled={isBusy || drive.tokenExpired}
                      onClick={() => void handleImportToLibrary(file)}
                      className="inline-flex items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
                    >
                      <Library className="h-3 w-3" />
                      + Librería
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAddToQueue(file)}
                      className="inline-flex items-center gap-1 rounded border border-purple-500/30 bg-purple-500/10 px-2 py-1 text-[11px] font-medium text-purple-200 hover:bg-purple-500/20"
                    >
                      <ListPlus className="h-3 w-3" />
                      + Cola
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar ${file.name} de Google Drive`}
                      disabled={drive.tokenExpired}
                      onClick={() => handleConfirmDelete(file)}
                      className="rounded border border-white/[0.1] p-1.5 text-zinc-400 hover:border-red-500/40 hover:bg-red-500/10 hover:text-red-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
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
