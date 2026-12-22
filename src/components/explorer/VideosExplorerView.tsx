import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Cloud,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayer } from '../../context/PlayerContext';
import { formatStorageBytes } from '../../services/driveSyncEngine';
import {
  downloadDriveFileBlob,
  getInMemoryDriveAccessToken,
  listDriveFiles,
  type DriveRawFile,
} from '../../services/googleDriveService';
import { getLocalVisualBlob } from '../../services/localAudioStore';
import {
  deleteLocalVideo,
  getLocalVideoBlob,
  isVideoFileNameOrMime,
  listLocalVideos,
  normalizeVideoCategory,
  saveLocalVideo,
  type LocalVideoItem,
  type VideoCategory,
} from '../../services/localVideoStore';

interface VideosExplorerViewProps {
  initialSub?: string;
}

type VideoTabId = 'all' | VideoCategory;

type UnifiedVideoEntry =
  | {
      key: string;
      source: 'local-video';
      name: string;
      category: VideoCategory;
      sizeBytes: number;
      durationSec?: number;
      dateIso?: string;
      videoItem: LocalVideoItem;
    }
  | {
      key: string;
      source: 'track-visual';
      name: string;
      subtitle: string;
      category: VideoCategory;
      sizeBytes: number;
      dateIso?: string;
      trackId: string;
    }
  | {
      key: string;
      source: 'drive';
      name: string;
      folderLabel: string;
      category: VideoCategory;
      sizeBytes: number;
      dateIso?: string;
      driveFile: DriveRawFile;
    };

function formatDurationClock(sec?: number): string {
  if (!sec || !Number.isFinite(sec) || sec <= 0) return '—';
  const total = Math.round(sec);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function formatDateShort(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-ES', { day: '2-digit', month: 'short', year: 'numeric' });
}

export const VideosExplorerView: React.FC<VideosExplorerViewProps> = ({ initialSub }) => {
  const { prefs, navigate, notify } = useAuth();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();
  const { localTracks, removeLocalTrackVisual } = usePlayer();

  const [activeTab, setActiveTab] = useState<VideoTabId>(() => normalizeVideoCategory(initialSub));
  const [search, setSearch] = useState('');
  const [localVideos, setLocalVideos] = useState<LocalVideoItem[]>([]);
  const [localLoading, setLocalLoading] = useState(true);
  const [driveVideos, setDriveVideos] = useState<Array<{ file: DriveRawFile; category: VideoCategory; folderLabel: string }>>([]);
  const [driveLoading, setDriveLoading] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);

  const [previewState, setPreviewState] = useState<{
    key: string;
    name: string;
    sourceLabel: string;
    url: string | null;
    loading: boolean;
    error?: string;
  } | null>(null);
  const previewUrlRef = useRef<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActiveTab(normalizeVideoCategory(initialSub));
  }, [initialSub]);

  const cleanupPreviewUrl = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      cleanupPreviewUrl();
    };
  }, [cleanupPreviewUrl]);

  const refreshLocalVideos = useCallback(async () => {
    setLocalLoading(true);
    try {
      const items = await listLocalVideos();
      setLocalVideos(items);
    } finally {
      setLocalLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshLocalVideos();
  }, [refreshLocalVideos]);

  const refreshDriveVideos = useCallback(async () => {
    if (!drive.connected || drive.tokenExpired || !getInMemoryDriveAccessToken()) {
      setDriveVideos([]);
      return;
    }
    const mediaVideosId = drive.folderIds.media_videos;
    const projectVideosId = drive.folderIds.projects_video;
    if (!mediaVideosId && !projectVideosId) {
      setDriveVideos([]);
      return;
    }
    setDriveLoading(true);
    try {
      const collected: Array<{ file: DriveRawFile; category: VideoCategory; folderLabel: string }> = [];
      const jobs: Array<Promise<void>> = [];

      if (mediaVideosId) {
        jobs.push(
          listDriveFiles({ folderId: mediaVideosId, pageSize: 100 })
            .then((res) => {
              for (const f of res.files) {
                if (f.mimeType === 'application/vnd.google-apps.folder') continue;
                collected.push({
                  file: f,
                  category: 'clips',
                  folderLabel: 'MEDIA / VIDEOS',
                });
              }
            })
            .catch(() => undefined)
        );
      }

      if (projectVideosId) {
        jobs.push(
          listDriveFiles({ folderId: projectVideosId, pageSize: 100 })
            .then((res) => {
              for (const f of res.files) {
                if (f.mimeType === 'application/vnd.google-apps.folder') continue;
                collected.push({
                  file: f,
                  category: 'projects-video',
                  folderLabel: 'PROJECTS / VIDEO PROJECTS',
                });
              }
            })
            .catch(() => undefined)
        );
      }

      await Promise.all(jobs);
      setDriveVideos(collected);
    } finally {
      setDriveLoading(false);
    }
  }, [drive.connected, drive.folderIds.media_videos, drive.folderIds.projects_video, drive.tokenExpired]);

  useEffect(() => {
    void refreshDriveVideos();
  }, [refreshDriveVideos]);

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter((f) => isVideoFileNameOrMime(f));
      if (files.length === 0) {
        notify(
          isEs
            ? 'Selecciona archivos de video válidos (MP4, WebM, MOV, MKV, M4V).'
            : 'Select valid video files (MP4, WebM, MOV, MKV, M4V).',
          'warning'
        );
        return;
      }
      const targetCategory: VideoCategory = activeTab === 'all' ? 'clips' : activeTab;
      setUploading(true);
      try {
        for (const file of files) {
          await saveLocalVideo(file, targetCategory);
        }
        await refreshLocalVideos();

        if (drive.connected && !drive.tokenExpired) {
          const driveFolderKey =
            targetCategory === 'projects-video' ? 'projects_video' : 'media_videos';
          await drive.queueFileUploads(files, driveFolderKey, { syncAfterUpload: true });
          notify(
            isEs
              ? `${files.length} video(s) subido(s) y sincronizado(s) en Google Drive (${driveFolderKey === 'projects_video' ? 'VIDEO PROJECTS' : 'VIDEOS'}).`
              : `${files.length} video(s) uploaded and synced to Google Drive.`,
            'success'
          );
          window.setTimeout(() => void refreshDriveVideos(), 1500);
        } else {
          notify(
            isEs
              ? `${files.length} video(s) guardado(s) en la sección Vídeos.`
              : `${files.length} video(s) saved to Videos.`,
            'success'
          );
        }
      } catch (err) {
        notify(
          err instanceof Error
            ? err.message
            : isEs
            ? 'No se pudieron guardar los videos.'
            : 'Could not save videos.',
          'error'
        );
      } finally {
        setUploading(false);
      }
    },
    [activeTab, drive, isEs, notify, refreshDriveVideos, refreshLocalVideos]
  );

  const trackVideoEntries = useMemo<UnifiedVideoEntry[]>(() => {
    return localTracks
      .filter((t) => t.visualType === 'video')
      .map((t) => ({
        key: `track-visual:${t.id}`,
        source: 'track-visual',
        name: t.name,
        subtitle: t.artist || (isEs ? 'Video de pista' : 'Track video'),
        category: 'loops' as VideoCategory,
        sizeBytes: 0,
        dateIso: t.addedAt,
        trackId: t.id,
      }));
  }, [isEs, localTracks]);

  const localVideoEntries = useMemo<UnifiedVideoEntry[]>(() => {
    return localVideos.map((v) => ({
      key: `local-video:${v.id}`,
      source: 'local-video',
      name: v.name,
      category: v.category,
      sizeBytes: v.sizeBytes,
      durationSec: v.durationSec,
      dateIso: v.addedAt,
      videoItem: v,
    }));
  }, [localVideos]);

  const driveVideoEntries = useMemo<UnifiedVideoEntry[]>(() => {
    return driveVideos.map(({ file, category, folderLabel }) => ({
      key: `drive:${file.id}`,
      source: 'drive',
      name: file.name,
      folderLabel,
      category,
      sizeBytes: Number(file.size || 0),
      dateIso: file.modifiedTime,
      driveFile: file,
    }));
  }, [driveVideos]);

  const allEntries = useMemo<UnifiedVideoEntry[]>(() => {
    return [...localVideoEntries, ...trackVideoEntries, ...driveVideoEntries];
  }, [driveVideoEntries, localVideoEntries, trackVideoEntries]);

  const tabCounts = useMemo(() => {
    const counts: Record<VideoTabId, number> = {
      all: allEntries.length,
      clips: 0,
      recordings: 0,
      loops: 0,
      'projects-video': 0,
    };
    for (const entry of allEntries) {
      counts[entry.category] = (counts[entry.category] || 0) + 1;
    }
    return counts;
  }, [allEntries]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allEntries.filter((entry) => {
      if (activeTab !== 'all' && entry.category !== activeTab) return false;
      if (!q) return true;
      return entry.name.toLowerCase().includes(q);
    });
  }, [activeTab, allEntries, search]);

  const openPreview = async (entry: UnifiedVideoEntry) => {
    cleanupPreviewUrl();
    const sourceLabel =
      entry.source === 'drive'
        ? `Google Drive · ${entry.folderLabel}`
        : entry.source === 'track-visual'
        ? isEs
          ? 'Video de canción local'
          : 'Local track video'
        : isEs
        ? 'Video local'
        : 'Local video';

    setPreviewState({
      key: entry.key,
      name: entry.name,
      sourceLabel,
      url: null,
      loading: true,
    });

    try {
      let blob: Blob | null = null;
      if (entry.source === 'local-video') {
        blob = await getLocalVideoBlob(entry.videoItem.id);
      } else if (entry.source === 'track-visual') {
        blob = await getLocalVisualBlob(entry.trackId);
      } else {
        blob = await downloadDriveFileBlob(entry.driveFile.id, entry.driveFile.name);
      }

      if (!blob) {
        throw new Error(isEs ? 'No se encontró el archivo de video.' : 'Video file not found.');
      }
      const objectUrl = URL.createObjectURL(blob);
      previewUrlRef.current = objectUrl;
      setPreviewState({
        key: entry.key,
        name: entry.name,
        sourceLabel,
        url: objectUrl,
        loading: false,
      });
    } catch (err) {
      setPreviewState({
        key: entry.key,
        name: entry.name,
        sourceLabel,
        url: null,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : isEs
            ? 'No se pudo reproducir el video.'
            : 'Could not play video.',
      });
    }
  };

  const closePreview = () => {
    cleanupPreviewUrl();
    setPreviewState(null);
  };

  const handleDownloadEntry = async (entry: UnifiedVideoEntry) => {
    try {
      if (entry.source === 'drive') {
        await drive.downloadFileToBrowser({ id: entry.driveFile.id, name: entry.driveFile.name });
        return;
      }
      const blob =
        entry.source === 'local-video'
          ? await getLocalVideoBlob(entry.videoItem.id)
          : await getLocalVisualBlob(entry.trackId);
      if (!blob) {
        notify(isEs ? 'No se pudo descargar este video.' : 'Could not download this video.', 'error');
        return;
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = entry.name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al descargar video.', 'error');
    }
  };

  const handleDeleteEntry = async (entry: UnifiedVideoEntry) => {
    if (previewState?.key === entry.key) {
      closePreview();
    }
    if (entry.source === 'local-video') {
      await deleteLocalVideo(entry.videoItem.id);
      await refreshLocalVideos();
      notify(isEs ? 'Video eliminado.' : 'Video deleted.', 'info');
      return;
    }
    if (entry.source === 'track-visual') {
      await removeLocalTrackVisual(entry.trackId);
      notify(isEs ? 'Video quitado de la canción.' : 'Track video removed.', 'info');
      return;
    }
    await drive.deleteRemoteFile(entry.driveFile.id, entry.driveFile.name, false);
    await refreshDriveVideos();
  };

  const tabs: Array<{ id: VideoTabId; label: string }> = [
    { id: 'all', label: isEs ? 'Todos' : 'All' },
    { id: 'clips', label: isEs ? 'Clips DJ' : 'DJ Clips' },
    { id: 'recordings', label: isEs ? 'Grabaciones' : 'Recordings' },
    { id: 'loops', label: isEs ? 'Fondos animados' : 'Animated Loops' },
    { id: 'projects-video', label: isEs ? 'Proyectos Video' : 'Video Projects' },
  ];

  const categoryLabel = (category: VideoCategory) => {
    switch (category) {
      case 'clips':
        return isEs ? 'Clips DJ' : 'DJ Clips';
      case 'recordings':
        return isEs ? 'Grabaciones' : 'Recordings';
      case 'loops':
        return isEs ? 'Fondos animados' : 'Loops';
      case 'projects-video':
        return isEs ? 'Proyectos Video' : 'Video Projects';
    }
  };

  return (
    <div
      className="min-h-full w-full bg-[#060606] text-white flex flex-col gap-4"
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
          void handleUploadFiles(e.dataTransfer.files);
        }
      }}
    >
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept="video/*,.mp4,.webm,.mov,.mkv,.m4v,.ogv"
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void handleUploadFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.08]">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center shrink-0">
            <Film className="w-5 h-5 text-sky-400" />
          </div>
          <div className="min-w-0">
            <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight">
              {isEs ? 'Vídeos' : 'Videos'}
            </h1>
            <p className="text-xs text-[#a6a6a6] truncate">
              {isEs
                ? 'Todo tu contenido de video en un solo lugar: clips locales, visuales de pistas y Google Drive (VIDEOS / VIDEO PROJECTS).'
                : 'All your video content in one place: local clips, track visuals, and Google Drive (VIDEOS / VIDEO PROJECTS).'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-3.5 rounded-lg bg-[#ff6b00] hover:bg-[#ff7f24] disabled:opacity-60 text-black text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap"
          >
            {uploading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Upload className="w-4 h-4" />
            )}
            <span>{isEs ? 'Subir video' : 'Upload video'}</span>
          </button>

          {drive.connected && (
            <>
              <button
                type="button"
                disabled={driveLoading}
                onClick={() => void refreshDriveVideos()}
                className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">{isEs ? 'Actualizar' : 'Refresh'}</span>
              </button>
              <button
                type="button"
                onClick={() => navigate({ name: 'drive' })}
                className="h-9 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.1] text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
              >
                <FolderOpen className="w-3.5 h-3.5 text-sky-400" />
                <span className="hidden sm:inline">Drive</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Category tabs + search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {tabs.map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  active
                    ? 'bg-sky-500 text-black'
                    : 'bg-white/[0.05] text-[#c4c4c4] hover:text-white hover:bg-white/[0.1] border border-white/[0.08]'
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono-tabular text-[11px] ${
                    active ? 'text-black/75' : 'text-[#8e8e8e]'
                  }`}
                >
                  {tabCounts[tab.id]}
                </span>
              </button>
            );
          })}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="w-3.5 h-3.5 text-[#8f8f8f] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={isEs ? 'Buscar videos...' : 'Search videos...'}
            aria-label={isEs ? 'Buscar videos' : 'Search videos'}
            className="w-full h-8 pl-9 pr-3 rounded-lg bg-[#111115] border border-white/[0.1] text-xs text-white placeholder:text-[#7f7f7f] focus:border-sky-400 focus:outline-none"
          />
        </div>
      </div>

      {/* Drag & drop overlay cue */}
      {dragActive && (
        <div className="rounded-xl border-2 border-dashed border-sky-400 bg-sky-500/10 py-6 text-center text-sm font-semibold text-sky-200">
          {isEs
            ? 'Suelta tus archivos de video aquí para guardarlos en Vídeos'
            : 'Drop your video files here to save them in Videos'}
        </div>
      )}

      {/* Video grid / Empty state */}
      {localLoading && visibleEntries.length === 0 ? (
        <div className="py-12 flex items-center justify-center gap-2 text-sm text-[#a6a6a6]">
          <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
          <span>{isEs ? 'Cargando videos...' : 'Loading videos...'}</span>
        </div>
      ) : visibleEntries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/[0.12] bg-[#0b0b0e] p-10 flex flex-col items-center text-center gap-3">
          <div className="w-14 h-14 rounded-2xl bg-sky-500/10 border border-sky-500/25 flex items-center justify-center">
            <Film className="w-7 h-7 text-sky-400" />
          </div>
          <h2 className="text-base font-semibold text-white">
            {isEs ? 'Aún no hay videos en esta categoría' : 'No videos in this category yet'}
          </h2>
          <p className="text-xs text-[#9e9e9e] max-w-md leading-relaxed">
            {drive.connected
              ? isEs
                ? 'Sube o arrastra archivos MP4, WebM, MOV o MKV aquí. Se guardarán en Vídeos y también se subirán automáticamente a Google Drive.'
                : 'Upload or drag MP4, WebM, MOV, or MKV files here. They are saved in Videos and queued to Google Drive automatically.'
              : isEs
              ? 'Sube o arrastra archivos MP4, WebM, MOV o MKV aquí para reproducirlos y organizarlos dentro de Vídeos.'
              : 'Upload or drag MP4, WebM, MOV, or MKV files here to play and organize them inside Videos.'}
          </p>
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="mt-1 h-9 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff7f24] text-black text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isEs ? 'Subir primer video' : 'Upload first video'}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
          {visibleEntries.map((entry) => (
            <div
              key={entry.key}
              className="rounded-xl bg-[#0e0e12] border border-white/[0.08] overflow-hidden flex flex-col hover:border-sky-400/40 transition-colors"
            >
              <button
                type="button"
                onClick={() => void openPreview(entry)}
                className="relative aspect-video bg-[#070709] flex items-center justify-center group cursor-pointer"
                aria-label={`${isEs ? 'Reproducir' : 'Play'} ${entry.name}`}
              >
                <div className="w-12 h-12 rounded-full bg-white/10 group-hover:bg-sky-500 text-white group-hover:text-black flex items-center justify-center transition-colors">
                  <Play className="w-5 h-5 fill-current ml-0.5" />
                </div>
                <span className="absolute top-2 left-2 px-2 py-0.5 rounded bg-black/75 border border-white/10 text-[10px] font-semibold inline-flex items-center gap-1 text-zinc-200">
                  {entry.source === 'drive' ? (
                    <>
                      <Cloud className="w-3 h-3 text-sky-400" />
                      <span>Drive</span>
                    </>
                  ) : (
                    <>
                      <HardDrive className="w-3 h-3 text-[#ff6b00]" />
                      <span>{entry.source === 'track-visual' ? (isEs ? 'Pista' : 'Track') : 'Local'}</span>
                    </>
                  )}
                </span>
                {entry.source === 'local-video' && entry.durationSec && (
                  <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[10px] font-mono-tabular text-white">
                    {formatDurationClock(entry.durationSec)}
                  </span>
                )}
              </button>

              <div className="p-3 flex flex-col gap-2 flex-1">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate" title={entry.name}>
                    {entry.name}
                  </div>
                  <div className="text-[11px] text-[#9e9e9e] flex flex-wrap items-center gap-x-2 gap-y-0.5 mt-0.5">
                    <span>{categoryLabel(entry.category)}</span>
                    {entry.sizeBytes > 0 && (
                      <span className="font-mono-tabular">{formatStorageBytes(entry.sizeBytes)}</span>
                    )}
                    {entry.dateIso && <span>{formatDateShort(entry.dateIso)}</span>}
                  </div>
                </div>

                <div className="mt-auto pt-2 border-t border-white/[0.06] flex items-center justify-end gap-1">
                  {entry.source === 'drive' && entry.driveFile.webViewLink && (
                    <a
                      href={entry.driveFile.webViewLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={isEs ? 'Abrir en Google Drive' : 'Open in Google Drive'}
                      className="w-8 h-8 rounded-lg hover:bg-white/[0.1] text-[#b5b5b5] hover:text-white flex items-center justify-center"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleDownloadEntry(entry)}
                    title={isEs ? 'Descargar' : 'Download'}
                    className="w-8 h-8 rounded-lg hover:bg-white/[0.1] text-[#b5b5b5] hover:text-white flex items-center justify-center cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDeleteEntry(entry)}
                    title={isEs ? 'Eliminar' : 'Delete'}
                    className="w-8 h-8 rounded-lg hover:bg-red-500/20 text-[#b5b5b5] hover:text-red-300 flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Video Player Modal */}
      {previewState && (
        <div
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={closePreview}
        >
          <div
            className="w-full max-w-4xl rounded-2xl bg-[#0c0c10] border border-white/[0.12] overflow-hidden shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-white/[0.08] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-semibold text-white truncate">{previewState.name}</div>
                <div className="text-[11px] text-[#9e9e9e] truncate">{previewState.sourceLabel}</div>
              </div>
              <button
                type="button"
                onClick={closePreview}
                aria-label={isEs ? 'Cerrar reproductor' : 'Close player'}
                className="w-8 h-8 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="aspect-video bg-black flex items-center justify-center">
              {previewState.loading ? (
                <div className="flex items-center gap-2 text-sm text-[#c4c4c4]">
                  <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                  <span>{isEs ? 'Preparando video...' : 'Preparing video...'}</span>
                </div>
              ) : previewState.error ? (
                <div className="text-sm text-red-300 px-6 text-center">{previewState.error}</div>
              ) : previewState.url ? (
                <video
                  src={previewState.url}
                  controls
                  autoPlay
                  playsInline
                  className="w-full h-full object-contain bg-black"
                />
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
