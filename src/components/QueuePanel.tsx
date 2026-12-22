import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeftToLine,
  ArrowRightToLine,
  ArrowUp,
  Cloud,
  CloudOff,
  FileAudio,
  Film,
  Heart,
  Image as ImageIcon,
  ListMusic,
  ListPlus,
  Loader2,
  LogOut,
  Maximize2,
  PictureInPicture2,
  Play,
  RefreshCw,
  Shuffle,
  Timer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { usePlayer } from '../context/PlayerContext';
import { getLocalVisualBlob } from '../services/localAudioStore';
import { getHarmonicLabel, getHarmonicRelation, resolveTrackFeatures } from '../services/musicAnalysis';
import { formatDuration } from '../services/spotifyClient';

const QUEUE_WIDTH_KEY = 'drck_queue_width_v1';
const MIN_QUEUE_WIDTH = 240;
const MAX_QUEUE_WIDTH = 560;
const DEFAULT_QUEUE_WIDTH = 320;
const WIDE_QUEUE_WIDTH = 460;
const CLOSE_QUEUE_THRESHOLD = 150;

const SLEEP_OPTIONS = [
  { label: 'Off', labelEs: 'Apagado', minutes: null },
  { label: '5m', labelEs: '5m', minutes: 5 },
  { label: '15m', labelEs: '15m', minutes: 15 },
  { label: '30m', labelEs: '30m', minutes: 30 },
  { label: '45m', labelEs: '45m', minutes: 45 },
  { label: '60m', labelEs: '60m', minutes: 60 },
] as const;

function readSavedQueueWidth(): number {
  try {
    const raw = Number(localStorage.getItem(QUEUE_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_QUEUE_WIDTH && raw <= MAX_QUEUE_WIDTH) {
      return Math.round(raw);
    }
  } catch {
    // ignore storage errors
  }
  return DEFAULT_QUEUE_WIDTH;
}

function getMaxQueueWidth(): number {
  if (typeof window === 'undefined') return MAX_QUEUE_WIDTH;
  return Math.max(MIN_QUEUE_WIDTH, Math.min(MAX_QUEUE_WIDTH, Math.floor(window.innerWidth * 0.46)));
}

function clampQueueWidth(value: number): number {
  return Math.max(MIN_QUEUE_WIDTH, Math.min(getMaxQueueWidth(), Math.round(value)));
}

function formatRemaining(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

interface QueuePanelProps {
  onOpenCanvas?: (detached?: boolean) => void;
}

export const QueuePanel: React.FC<QueuePanelProps> = ({ onOpenCanvas }) => {
  const { prefs, navigate } = useAuth();
  const { cloudUser, cloudSyncing, lastSyncedAt, signOutCloud } = useCloudSync();
  const {
    currentTrack,
    localTracks,
    isPlaying,
    activeLocalTrackId,
    likedLocalIds,
    queue,
    queuePanelOpen,
    setQueuePanelOpen,
    playLocalTrack,
    removeFromQueue,
    moveQueueItem,
    queueSimilarTracks,
    sortQueueHarmonically,
    getTrackAnalysis,
    analysisVersion,
    clearQueue,
    toggleLikeLocalTrack,
    saveLocalTrackVisual,
    removeLocalTrackVisual,
    sleepTimerEndsAt,
    sleepTimerMinutes,
    setSleepTimer,
    syncWithCloud,
  } = usePlayer();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const visualInputRef = useRef<HTMLInputElement | null>(null);
  const liveQueueWidthRef = useRef<number>(DEFAULT_QUEUE_WIDTH);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [localVisualUrl, setLocalVisualUrl] = useState<string | null>(null);
  const [localVisualType, setLocalVisualType] = useState<'video' | 'image' | null>(null);
  const [remoteVideoUrl, setRemoteVideoUrl] = useState<string | null>(null);
  const [remoteArtworkUrl, setRemoteArtworkUrl] = useState<string | null>(null);
  const [loadingVisual, setLoadingVisual] = useState(false);
  const [visualNonce, setVisualNonce] = useState(0);
  const [panelWidth, setPanelWidth] = useState<number>(() => readSavedQueueWidth());
  const [isResizing, setIsResizing] = useState(false);

  const isEs = prefs.language === 'es';
  const isWidePanel = panelWidth >= WIDE_QUEUE_WIDTH - 40;

  useEffect(() => {
    const syncWidth = () => {
      const clamped = clampQueueWidth(liveQueueWidthRef.current);
      liveQueueWidthRef.current = clamped;
      setPanelWidth((prev) => (prev === clamped ? prev : clamped));
      document.documentElement.style.setProperty('--queue-panel-width', `${clamped}px`);
    };
    liveQueueWidthRef.current = clampQueueWidth(panelWidth);
    syncWidth();
    window.addEventListener('resize', syncWidth);
    return () => window.removeEventListener('resize', syncWidth);
  }, [panelWidth]);

  const persistQueueWidth = (next: number) => {
    const clamped = clampQueueWidth(next);
    liveQueueWidthRef.current = clamped;
    setPanelWidth(clamped);
    document.documentElement.style.setProperty('--queue-panel-width', `${clamped}px`);
    try {
      localStorage.setItem(QUEUE_WIDTH_KEY, String(clamped));
    } catch {
      // ignore storage errors
    }
  };

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    setIsResizing(true);
    let closedByDrag = false;
    document.body.classList.add('select-none', 'cursor-col-resize');

    const onPointerMove = (ev: PointerEvent) => {
      const rawWidth = window.innerWidth - ev.clientX - 8;
      if (rawWidth < CLOSE_QUEUE_THRESHOLD) {
        closedByDrag = true;
        return;
      }
      closedByDrag = false;
      const clamped = clampQueueWidth(rawWidth);
      liveQueueWidthRef.current = clamped;
      document.documentElement.style.setProperty('--queue-panel-width', `${clamped}px`);
    };

    const onPointerUp = () => {
      setIsResizing(false);
      document.body.classList.remove('select-none', 'cursor-col-resize');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (closedByDrag) {
        setQueuePanelOpen(false);
      } else {
        persistQueueWidth(liveQueueWidthRef.current);
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      persistQueueWidth(panelWidth + 24);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = panelWidth - 24;
      if (next < MIN_QUEUE_WIDTH) {
        setQueuePanelOpen(false);
      } else {
        persistQueueWidth(next);
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      persistQueueWidth(DEFAULT_QUEUE_WIDTH);
    } else if (e.key === 'End') {
      e.preventDefault();
      persistQueueWidth(getMaxQueueWidth());
    }
  };

  const handleToggleWide = () => {
    if (isWidePanel) {
      persistQueueWidth(DEFAULT_QUEUE_WIDTH);
    } else {
      persistQueueWidth(WIDE_QUEUE_WIDTH);
    }
  };
  const isLocalTrack = Boolean(activeLocalTrackId && currentTrack?.id === activeLocalTrackId);
  const activeLocalTrack = activeLocalTrackId
    ? localTracks.find((item) => item.id === activeLocalTrackId) || null
    : null;
  const isLocalLiked = isLocalTrack && activeLocalTrackId ? likedLocalIds.has(activeLocalTrackId) : false;
  const primaryArtist = currentTrack?.artists?.[0]?.name || '';
  const fallbackCover = currentTrack?.album?.images?.[0]?.url || null;

  useEffect(() => {
    if (!sleepTimerEndsAt || !queuePanelOpen) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [queuePanelOpen, sleepTimerEndsAt]);

  // Load local custom video or image from IndexedDB
  useEffect(() => {
    if (!queuePanelOpen || !activeLocalTrack?.id || !activeLocalTrack.visualType) {
      setLocalVisualUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setLocalVisualType(null);
      return;
    }

    let cancelled = false;
    let createdUrl: string | null = null;

    getLocalVisualBlob(activeLocalTrack.id)
      .then((blob) => {
        if (cancelled) return;
        if (!blob) {
          setLocalVisualUrl(null);
          setLocalVisualType(null);
          return;
        }
        createdUrl = URL.createObjectURL(blob);
        setLocalVisualUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return createdUrl;
        });
        setLocalVisualType(activeLocalTrack.visualType || null);
      })
      .catch(() => {
        if (!cancelled) {
          setLocalVisualUrl(null);
          setLocalVisualType(null);
        }
      });

    return () => {
      cancelled = true;
      if (createdUrl) URL.revokeObjectURL(createdUrl);
    };
  }, [activeLocalTrack?.id, activeLocalTrack?.visualType, queuePanelOpen, visualNonce]);

  // Fetch remote music video preview or high-res artwork when no custom visual is attached
  useEffect(() => {
    if (!queuePanelOpen || !currentTrack) {
      setRemoteVideoUrl(null);
      setRemoteArtworkUrl(null);
      return;
    }
    if (activeLocalTrack?.visualType) {
      setRemoteVideoUrl(null);
      return;
    }

    let cancelled = false;
    setLoadingVisual(true);
    setRemoteVideoUrl(null);
    setRemoteArtworkUrl(null);

    fetch(
      `/api/song-visual?title=${encodeURIComponent(currentTrack.name)}&artist=${encodeURIComponent(
        primaryArtist
      )}`
    )
      .then((r) => r.json())
      .then((data: { foundVideo?: boolean; videoUrl?: string | null; artworkUrl?: string | null }) => {
        if (cancelled) return;
        if (data.foundVideo && data.videoUrl) {
          setRemoteVideoUrl(data.videoUrl);
        }
        if (data.artworkUrl) {
          setRemoteArtworkUrl(data.artworkUrl);
        }
      })
      .catch(() => {
        // fallback cleanly to track artwork
      })
      .finally(() => {
        if (!cancelled) setLoadingVisual(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLocalTrack?.visualType, currentTrack, primaryArtist, queuePanelOpen]);

  const activeVideoUrl =
    localVisualType === 'video' && localVisualUrl ? localVisualUrl : remoteVideoUrl;
  const activeImageUrl =
    localVisualType === 'image' && localVisualUrl
      ? localVisualUrl
      : remoteArtworkUrl || fallbackCover;

  // Keep muted looping video synced with audio playback state
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !queuePanelOpen || !activeVideoUrl) return;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [activeVideoUrl, isPlaying, queuePanelOpen]);

  const handleUploadVisual = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeLocalTrack?.id) return;
    const saved = await saveLocalTrackVisual(activeLocalTrack.id, file);
    if (saved) setVisualNonce((n) => n + 1);
  };

  const handleRemoveVisual = async () => {
    if (!activeLocalTrack?.id) return;
    await removeLocalTrackVisual(activeLocalTrack.id);
    setVisualNonce((n) => n + 1);
  };

  if (!queuePanelOpen) return null;

  const remainingMs = sleepTimerEndsAt ? Math.max(0, sleepTimerEndsAt - nowMs) : 0;

  return (
    <>
      <div
        className="lg:hidden fixed inset-0 bg-black/60 z-30"
        onClick={() => setQueuePanelOpen(false)}
        aria-hidden="true"
      />
      {/* Flexible draggable split handle for QueuePanel */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={isEs ? 'Redimensionar panel derecho' : 'Resize right panel'}
        aria-valuemin={MIN_QUEUE_WIDTH}
        aria-valuemax={MAX_QUEUE_WIDTH}
        aria-valuenow={panelWidth}
        tabIndex={0}
        onPointerDown={handleResizePointerDown}
        onDoubleClick={() => persistQueueWidth(DEFAULT_QUEUE_WIDTH)}
        onKeyDown={handleResizeKeyDown}
        title={
          isEs
            ? 'Arrastra para redimensionar (doble clic para restablecer)'
            : 'Drag to resize (double-click to reset)'
        }
        className="max-lg:hidden w-2 shrink-0 flex items-center justify-center cursor-col-resize group focus-visible:outline-none touch-none"
      >
        <span
          className={`w-[2px] h-full rounded-full transition-colors duration-150 ${
            isResizing
              ? 'bg-[#ff6b00]'
              : 'bg-transparent group-hover:bg-[#ff6b00]/60 group-focus-visible:bg-[#ff6b00]'
          }`}
        />
      </div>

      <aside
        aria-label={isEs ? 'Cola y sonando ahora' : 'Queue and now playing'}
        className={`shrink-0 bg-[#060606] rounded-xl border border-white/[0.08] flex flex-col overflow-hidden lg:w-[var(--queue-panel-width,320px)] max-lg:fixed max-lg:top-2 max-lg:bottom-[96px] max-lg:right-2 max-lg:z-40 max-lg:shadow-2xl max-lg:w-[min(92vw,380px)] ${
          isResizing ? 'transition-none border-[#ff6b00]/45' : 'transition-[width] duration-150 ease-out'
        }`}
      >
        {/* Header */}
        <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ListMusic className="w-4 h-4 text-[#ff6b00] shrink-0" />
            <h2 className="font-display text-sm font-bold text-white truncate">
              {isEs ? 'Cola y Sonando ahora' : 'Queue & Now Playing'}
            </h2>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={handleToggleWide}
              title={
                isWidePanel
                  ? isEs
                    ? 'Reducir ancho del panel'
                    : 'Compact panel width'
                  : isEs
                  ? 'Ampliar ancho del panel'
                  : 'Expand panel width'
              }
              aria-label={
                isWidePanel
                  ? isEs
                    ? 'Reducir ancho del panel'
                    : 'Compact panel width'
                  : isEs
                  ? 'Ampliar ancho del panel'
                  : 'Expand panel width'
              }
              className="max-lg:hidden w-7 h-7 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-[#ff6b00] hover:bg-white/10 transition-colors shrink-0"
            >
              {isWidePanel ? (
                <ArrowRightToLine className="w-3.5 h-3.5" />
              ) : (
                <ArrowLeftToLine className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => setQueuePanelOpen(false)}
              aria-label={isEs ? 'Cerrar panel' : 'Close panel'}
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-5">
          {/* Now Playing — Video / Image 1080x1920 */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <div className="text-[11px] font-bold tracking-wider uppercase text-[#c4c4c4] flex items-center gap-1.5 min-w-0">
                {activeVideoUrl ? (
                  <Film className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
                ) : (
                  <ImageIcon className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
                )}
                <span className="truncate">{isEs ? 'Sonando ahora' : 'Now playing'}</span>
              </div>
              {currentTrack && (
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenCanvas?.(true)}
                    title={
                      isEs
                        ? 'Independizar video por encima de todo el reproductor'
                        : 'Detach video above the whole player'
                    }
                    aria-label={isEs ? 'Independizar video' : 'Detach video'}
                    className="text-[10.5px] font-semibold text-[#c4c4c4] hover:text-[#ff6b00] inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <PictureInPicture2 className="w-3 h-3" />
                    <span>{isEs ? 'Independizar' : 'Detach'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenCanvas?.(false)}
                    title={isEs ? 'Abrir vista completa y letras' : 'Open full view & lyrics'}
                    aria-label={isEs ? 'Expandir video o imagen' : 'Expand video or image'}
                    className="text-[10.5px] font-semibold text-[#c4c4c4] hover:text-white inline-flex items-center gap-1 whitespace-nowrap transition-colors cursor-pointer"
                  >
                    <Maximize2 className="w-3 h-3" />
                    <span>{isEs ? 'Ampliar' : 'Expand'}</span>
                  </button>
                </div>
              )}
            </div>

            {currentTrack ? (
              <div className="group relative w-full aspect-[9/16] max-h-[460px] rounded-2xl overflow-hidden bg-[#030303] border border-white/10 shadow-xl">
                {/* Media Layer */}
                {activeVideoUrl ? (
                  <video
                    ref={videoRef}
                    src={activeVideoUrl}
                    muted
                    loop
                    playsInline
                    autoPlay={isPlaying}
                    className="w-full h-full object-cover"
                  />
                ) : activeImageUrl ? (
                  <>
                    <img
                      src={activeImageUrl}
                      alt=""
                      aria-hidden="true"
                      className="absolute inset-0 w-full h-full object-cover scale-110 blur-2xl opacity-45"
                    />
                    <img
                      src={activeImageUrl}
                      alt={currentTrack.name}
                      className={`relative z-10 w-full h-full ${
                        localVisualType === 'image' ? 'object-cover' : 'object-contain'
                      }`}
                    />
                  </>
                ) : (
                  <div className="w-full h-full flex flex-col items-center justify-center gap-2 text-[#969696] bg-gradient-to-b from-[#131313] to-[#050505]">
                    <FileAudio className="w-10 h-10" />
                    <span className="text-[11px]">
                      {isEs ? 'Sin imagen o video aún' : 'No image or video yet'}
                    </span>
                  </div>
                )}

                {/* Top Controls */}
                <div className="absolute top-2.5 left-2.5 right-2.5 z-20 flex items-center justify-between gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-black/65 backdrop-blur-sm text-[10px] font-semibold text-white/90 inline-flex items-center gap-1">
                    {loadingVisual ? (
                      <Loader2 className="w-3 h-3 animate-spin text-[#ff6b00]" />
                    ) : activeVideoUrl ? (
                      <Film className="w-3 h-3 text-[#ff6b00]" />
                    ) : (
                      <ImageIcon className="w-3 h-3 text-[#ff6b00]" />
                    )}
                    <span>
                      {loadingVisual
                        ? isEs
                          ? 'Buscando...'
                          : 'Loading...'
                        : activeVideoUrl
                        ? 'Video'
                        : isEs
                        ? 'Imagen'
                        : 'Image'}
                    </span>
                  </span>

                  <div className="flex items-center gap-1">
                    {isLocalTrack && activeLocalTrack && (
                      <>
                        <input
                          ref={visualInputRef}
                          type="file"
                          accept="video/*,image/*"
                          onChange={handleUploadVisual}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => visualInputRef.current?.click()}
                          title={isEs ? 'Subir video o imagen' : 'Upload video or image'}
                          aria-label={isEs ? 'Subir video o imagen' : 'Upload video or image'}
                          className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-sm hover:bg-black/85 text-white flex items-center justify-center transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                        </button>
                        {activeLocalTrack.visualType && (
                          <button
                            type="button"
                            onClick={handleRemoveVisual}
                            title={isEs ? 'Quitar visual personalizado' : 'Remove custom visual'}
                            aria-label={isEs ? 'Quitar visual personalizado' : 'Remove custom visual'}
                            className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-sm hover:bg-red-600/85 text-white flex items-center justify-center transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenCanvas?.(true)}
                      title={
                        isEs
                          ? 'Independizar video sobre todo el reproductor'
                          : 'Detach video above the whole player'
                      }
                      aria-label={isEs ? 'Independizar video' : 'Detach video'}
                      className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-sm hover:bg-[#ff6b00] hover:text-black text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <PictureInPicture2 className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCanvas?.(false)}
                      title={isEs ? 'Ver en 1080×1920' : 'View in 1080×1920'}
                      aria-label={isEs ? 'Ver en 1080×1920' : 'View in 1080×1920'}
                      className="w-7 h-7 rounded-full bg-black/65 backdrop-blur-sm hover:bg-black/85 text-white flex items-center justify-center transition-colors cursor-pointer"
                    >
                      <Maximize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Bottom Gradient Info Overlay */}
                <div className="absolute inset-x-0 bottom-0 z-20 bg-gradient-to-t from-black/90 via-black/55 to-transparent p-3.5 pt-10 flex items-end justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-bold text-white truncate">{currentTrack.name}</div>
                    <div className="text-xs text-[#d4d4d4] truncate mt-0.5">
                      {currentTrack.artists.map((a) => a.name).join(', ')}
                    </div>
                  </div>
                  {isLocalTrack && activeLocalTrackId && (
                    <button
                      type="button"
                      onClick={() => toggleLikeLocalTrack(activeLocalTrackId)}
                      aria-label={isLocalLiked ? 'Quitar de favoritas' : 'Añadir a favoritas'}
                      className={`w-8 h-8 rounded-full bg-black/45 backdrop-blur-sm flex items-center justify-center shrink-0 transition-colors ${
                        isLocalLiked ? 'text-[#ff6b00]' : 'text-white/80 hover:text-white'
                      }`}
                    >
                      <Heart className={`w-4 h-4 ${isLocalLiked ? 'fill-[#ff6b00]' : ''}`} />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-xl border border-dashed border-white/10 p-6 text-center text-xs text-[#c4c4c4] space-y-2">
                <ImageIcon className="w-6 h-6 mx-auto text-[#969696]" />
                <p>
                  {isEs
                    ? 'Reproduce una canción para ver su video o imagen aquí.'
                    : 'Play a song to preview its video or image here.'}
                </p>
              </div>
            )}
          </section>

          {/* Queue */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="text-[11px] font-bold tracking-wider uppercase text-[#c4c4c4]">
                {isEs ? 'Siguiente en cola' : 'Up next'} ({queue.length})
              </div>
              <div className="flex items-center gap-2">
                {activeLocalTrack && (
                  <button
                    type="button"
                    onClick={() => queueSimilarTracks(activeLocalTrack.id, { limit: 5 })}
                    title={isEs ? 'Añadir 5 canciones similares' : 'Add 5 similar songs'}
                    className="text-[11px] font-semibold text-[#ff6b00] hover:text-[#ff8533] inline-flex items-center gap-1 transition-colors"
                  >
                    <ListPlus className="w-3 h-3" />
                    <span>{isEs ? 'Similares' : 'Similar'}</span>
                  </button>
                )}
                {queue.length >= 2 && (
                  <button
                    type="button"
                    onClick={sortQueueHarmonically}
                    title={isEs ? 'Ordenar por armonía Camelot y BPM' : 'Sort by Camelot harmony & BPM'}
                    className="text-[11px] font-semibold text-[#c4c4c4] hover:text-white inline-flex items-center gap-1 transition-colors"
                  >
                    <Shuffle className="w-3 h-3" />
                    <span>{isEs ? 'Armonizar' : 'Harmonize'}</span>
                  </button>
                )}
                {queue.length > 0 && (
                  <button
                    type="button"
                    onClick={clearQueue}
                    className="text-[11px] font-semibold text-[#c4c4c4] hover:text-white transition-colors"
                  >
                    {isEs ? 'Limpiar' : 'Clear'}
                  </button>
                )}
              </div>
            </div>

            {queue.length === 0 ? (
              <div className="rounded-xl bg-[#0d0d0d] border border-white/[0.05] p-4 space-y-2">
                <p className="text-xs text-[#c4c4c4] leading-relaxed">
                  {isEs
                    ? 'Añade canciones desde tus audios locales o playlists para organizarlas aquí.'
                    : 'Add tracks from your local audio or playlists to queue them here.'}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => navigate({ name: 'downloads' })}
                    className="h-7 px-3 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white transition-colors"
                  >
                    {isEs ? 'Ir a audios locales' : 'Open local audio'}
                  </button>
                  {activeLocalTrack && (
                    <button
                      type="button"
                      onClick={() => queueSimilarTracks(activeLocalTrack.id, { limit: 6 })}
                      className="h-7 px-3 rounded-full bg-[#ff6b00] hover:bg-[#ff8533] text-[11px] font-semibold text-black transition-colors"
                    >
                      {isEs ? 'Llenar con similares' : 'Fill with similar'}
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                {(() => {
                  void analysisVersion;
                  const activeFeatures = activeLocalTrack
                    ? resolveTrackFeatures(activeLocalTrack, getTrackAnalysis(activeLocalTrack.id))
                    : null;
                  return queue.map((track, index) => {
                    const thumb = track.artistImageUrl || track.coverDataUrl;
                    const tf = resolveTrackFeatures(track, getTrackAnalysis(track.id));
                    const rel = activeFeatures
                      ? getHarmonicRelation(activeFeatures.camelot, tf.camelot)
                      : 'unknown';
                    const metaBits: string[] = [track.artist];
                    if (tf.bpm) metaBits.push(`${tf.bpm}`);
                    if (tf.camelot) metaBits.push(tf.camelot);
                    if (rel !== 'unknown' && rel !== 'clash') {
                      metaBits.push(getHarmonicLabel(rel, prefs.language));
                    }
                    return (
                      <div
                        key={`${track.id}-${index}`}
                        className="group flex items-center gap-2 p-2 rounded-lg hover:bg-white/[0.06] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            removeFromQueue(index);
                            playLocalTrack(track);
                          }}
                          aria-label={`Reproducir ${track.name}`}
                          className="w-9 h-9 rounded-md bg-[#161616] overflow-hidden flex items-center justify-center shrink-0 relative text-[#d4d4d4] hover:text-black hover:bg-[#ff6b00] transition-colors"
                        >
                          {thumb ? (
                            <img src={thumb} alt={track.artist} className="w-full h-full object-cover" />
                          ) : (
                            <FileAudio className="w-3.5 h-3.5" />
                          )}
                          <span className="absolute inset-0 bg-black/45 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition-opacity">
                            <Play className="w-3.5 h-3.5 fill-white ml-0.5" />
                          </span>
                        </button>

                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-semibold text-white truncate">{track.name}</div>
                          <div className="text-[10px] text-[#c4c4c4] truncate tabular-nums">
                            {metaBits.join(' · ')}
                          </div>
                        </div>

                        <div className="flex items-center gap-0.5 shrink-0">
                          {index > 0 && (
                            <button
                              type="button"
                              onClick={() => moveQueueItem(index, index - 1)}
                              aria-label={isEs ? 'Subir en la cola' : 'Move up'}
                              className="w-5 h-5 rounded-full flex items-center justify-center text-[#969696] hover:text-white hover:bg-white/10"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                          )}
                          {index < queue.length - 1 && (
                            <button
                              type="button"
                              onClick={() => moveQueueItem(index, index + 1)}
                              aria-label={isEs ? 'Bajar en la cola' : 'Move down'}
                              className="w-5 h-5 rounded-full flex items-center justify-center text-[#969696] hover:text-white hover:bg-white/10"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => removeFromQueue(index)}
                            aria-label={isEs ? 'Quitar de la cola' : 'Remove from queue'}
                            className="w-5 h-5 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-red-400 hover:bg-white/10"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      </div>
                    );
                  });
                })()}
              </div>
            )}
          </section>

          {/* Playback Extras: Sleep Timer */}
          <section className="rounded-xl bg-[#0d0d0d] border border-white/[0.05] p-3.5 space-y-4">
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-white flex items-center gap-1.5">
                  <Timer className="w-3.5 h-3.5 text-[#ff6b00]" />
                  <span>{isEs ? 'Temporizador' : 'Sleep timer'}</span>
                </span>
                {sleepTimerEndsAt && (
                  <span className="font-mono-tabular text-[#ff6b00] font-semibold">
                    {formatRemaining(remainingMs)}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {SLEEP_OPTIONS.map((opt) => {
                  const active =
                    opt.minutes === null ? sleepTimerMinutes === null : sleepTimerMinutes === opt.minutes;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setSleepTimer(opt.minutes)}
                      className={`h-7 rounded-lg text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-[#ff6b00] text-black'
                          : 'bg-[#161616] text-[#d4d4d4] hover:bg-[#222222] hover:text-white'
                      }`}
                    >
                      {isEs ? opt.labelEs : opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Compact Cloud Backup Status */}
          <section className="rounded-xl bg-[#0d0d0d] border border-white/[0.05] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white min-w-0">
                {cloudUser ? (
                  <Cloud className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
                ) : (
                  <CloudOff className="w-3.5 h-3.5 text-[#a6a6a6] shrink-0" />
                )}
                <span className="truncate">
                  {cloudUser
                    ? cloudUser.displayName || cloudUser.email || 'Google'
                    : isEs
                    ? 'Respaldo en la nube'
                    : 'Cloud backup'}
                </span>
              </div>
              {cloudUser && (
                <button
                  type="button"
                  onClick={signOutCloud}
                  title={isEs ? 'Cerrar sesión' : 'Sign out'}
                  aria-label={isEs ? 'Cerrar sesión' : 'Sign out'}
                  className="text-[#c4c4c4] hover:text-white shrink-0"
                >
                  <LogOut className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {cloudUser ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-[#c4c4c4] truncate">
                  {lastSyncedAt
                    ? `${isEs ? 'Sync:' : 'Synced:'} ${new Date(lastSyncedAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}`
                    : isEs
                    ? 'Metadatos y playlists'
                    : 'Metadata & playlists'}
                </span>
                <button
                  type="button"
                  onClick={() => syncWithCloud()}
                  disabled={cloudSyncing}
                  className="h-7 px-2.5 rounded-full bg-white/10 hover:bg-white/15 text-[11px] font-semibold text-white flex items-center gap-1 disabled:opacity-50 shrink-0"
                >
                  <RefreshCw className={`w-3 h-3 ${cloudSyncing ? 'animate-spin' : ''}`} />
                  <span>{isEs ? 'Sincronizar' : 'Sync'}</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => navigate({ name: 'profile' })}
                className="w-full h-8 rounded-full bg-white text-black hover:bg-[#ff6b00] text-[11px] font-bold transition-colors cursor-pointer"
              >
                {isEs ? 'Ir a Perfil' : 'Go to Profile'}
              </button>
            )}
          </section>
        </div>
      </aside>
    </>
  );
};
