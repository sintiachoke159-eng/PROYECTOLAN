import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlignLeft,
  Check,
  Copy,
  Disc3,
  Film,
  Image as ImageIcon,
  Laptop2,
  ListMusic,
  Maximize2,
  Music2,
  Pause,
  PictureInPicture2,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlaybackProgress } from '../context/PlaybackProgressContext';
import { usePlayer } from '../context/PlayerContext';
import {
  clampPadPosition,
  clampPadWidth,
  clampResizedPadRect,
  computeResizedPadWidth,
  getPadHeightForWidth,
} from '../services/floatingPadState';
import { getLocalVisualBlob } from '../services/localAudioStore';
import { MOOD_MAP, resolveTrackFeatures } from '../services/musicAnalysis';
import { formatDuration } from '../services/spotifyClient';

interface CanvasViewerModalProps {
  open: boolean;
  detached: boolean;
  onToggleDetached: () => void;
  onClose: () => void;
}

const DETACHED_STORAGE_KEY = 'drck:canvas-detached-v1';
const DEFAULT_DETACHED_WIDTH = 280;

interface DetachedRect {
  x: number;
  y: number;
  width: number;
}

function readViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  return { width: window.innerWidth, height: window.innerHeight };
}

function getDefaultDetachedRect(vpW: number, vpH: number): DetachedRect {
  const width = clampPadWidth(DEFAULT_DETACHED_WIDTH, vpW, vpH);
  const height = getPadHeightForWidth(width);
  const rawX = Math.max(16, vpW - width - 320);
  const rawY = Math.max(16, Math.round((vpH - height) / 2));
  const pos = clampPadPosition(rawX, rawY, width, vpW, vpH);
  return { x: pos.x, y: pos.y, width };
}

function loadDetachedRect(): DetachedRect {
  const vp = readViewportSize();
  const fallback = getDefaultDetachedRect(vp.width, vp.height);
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(DETACHED_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DetachedRect> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;
    const width = clampPadWidth(
      typeof parsed.width === 'number' ? parsed.width : fallback.width,
      vp.width,
      vp.height
    );
    const pos = clampPadPosition(
      typeof parsed.x === 'number' ? parsed.x : fallback.x,
      typeof parsed.y === 'number' ? parsed.y : fallback.y,
      width,
      vp.width,
      vp.height
    );
    return { x: pos.x, y: pos.y, width };
  } catch {
    return fallback;
  }
}

function saveDetachedRect(rect: DetachedRect): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(DETACHED_STORAGE_KEY, JSON.stringify(rect));
  } catch {
    // ignore quota errors
  }
}

function stopInteraction(e: React.SyntheticEvent) {
  e.stopPropagation();
}

function isInteractiveTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return Boolean(
    target.closest('button, input, textarea, a, iframe, form, [data-no-drag="true"]')
  );
}

interface LyricLine {
  timeMs: number;
  text: string;
}

function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  const regex = /^\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]\s*(.*)$/;
  for (const raw of lrc.split(/\r?\n/)) {
    const match = raw.trim().match(regex);
    if (!match) continue;
    const mins = Number(match[1]);
    const secs = Number(match[2]);
    const fracRaw = match[3] || '0';
    const ms =
      fracRaw.length === 1
        ? Number(fracRaw) * 100
        : fracRaw.length === 2
        ? Number(fracRaw) * 10
        : Number(fracRaw.slice(0, 3));
    const text = (match[4] || '').trim();
    if (!text) continue;
    lines.push({ timeMs: (mins * 60 + secs) * 1000 + ms, text });
  }
  return lines.sort((a, b) => a.timeMs - b.timeMs);
}

export const CanvasViewerModal: React.FC<CanvasViewerModalProps> = ({
  open,
  detached,
  onToggleDetached,
  onClose,
}) => {
  const { authenticated, prefs, t, notify } = useAuth();
  const {
    currentTrack,
    localTracks,
    activeLocalTrackId,
    isPlaying,
    durationMs,
    volume,
    shuffle,
    repeat,
    devices,
    sdkReady,
    togglePlay,
    next,
    previous,
    seek,
    changeVolume,
    toggleShuffle,
    cycleRepeat,
    playLocalTrack,
    refreshDevices,
    transferToDevice,
    getTrackAnalysis,
    fetchAndSaveLyricsForTrack,
    saveLocalTrackVisual,
    removeLocalTrackVisual,
  } = usePlayer();
  const progressMs = usePlaybackProgress();

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const visualInputRef = useRef<HTMLInputElement | null>(null);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);

  const [localVisualUrl, setLocalVisualUrl] = useState<string | null>(null);
  const [localVisualType, setLocalVisualType] = useState<'video' | 'image' | null>(null);
  const [remoteVideoUrl, setRemoteVideoUrl] = useState<string | null>(null);
  const [remoteArtworkUrl, setRemoteArtworkUrl] = useState<string | null>(null);
  const [loadingRemote, setLoadingRemote] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [showLyrics, setShowLyrics] = useState(false);
  const [loadingLyrics, setLoadingLyrics] = useState(false);
  const [syncedLyrics, setSyncedLyrics] = useState<LyricLine[]>([]);
  const [plainLyrics, setPlainLyrics] = useState<string | null>(null);
  const [instrumental, setInstrumental] = useState(false);
  const [lyricsTrackKey, setLyricsTrackKey] = useState<string>('');
  const [copiedLyrics, setCopiedLyrics] = useState(false);
  const [visualNonce, setVisualNonce] = useState(0);
  const copyTimerRef = useRef<number | null>(null);

  const [detachedRect, setDetachedRect] = useState<DetachedRect>(() => loadDetachedRect());
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [touchPlayerMode, setTouchPlayerMode] = useState(false);
  const [showPlayerTracks, setShowPlayerTracks] = useState(false);
  const [playerTrackQuery, setPlayerTrackQuery] = useState('');
  const [playerControlsVisible, setPlayerControlsVisible] = useState(true);
  const lastVolumeRef = useRef<number>(volume > 0 ? volume : 80);
  const detachedRectRef = useRef<DetachedRect>(detachedRect);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  const isEs = prefs.language === 'es';
  const activeLocalTrack = activeLocalTrackId
    ? localTracks.find((item) => item.id === activeLocalTrackId) || null
    : null;

  const trackTitle = currentTrack?.name || '';
  const trackArtist = currentTrack?.artists?.map((a) => a.name).join(', ') || '';
  const primaryArtist = currentTrack?.artists?.[0]?.name || '';
  const fallbackCover = currentTrack?.album?.images?.[0]?.url || null;
  const currentLyricsKey = currentTrack ? `${currentTrack.id}|${trackTitle}|${primaryArtist}` : '';

  useEffect(() => {
    detachedRectRef.current = detachedRect;
  }, [detachedRect]);

  useEffect(() => {
    if (!detached) return;
    const onResize = () => {
      const vp = readViewportSize();
      setDetachedRect((prev) => {
        const width = clampPadWidth(prev.width, vp.width, vp.height);
        const pos = clampPadPosition(prev.x, prev.y, width, vp.width, vp.height);
        if (pos.x === prev.x && pos.y === prev.y && width === prev.width) {
          return prev;
        }
        const next = { x: pos.x, y: pos.y, width };
        saveDetachedRect(next);
        return next;
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [detached]);

  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  const handleResetDetachedRect = useCallback(() => {
    const vp = readViewportSize();
    const next = getDefaultDetachedRect(vp.width, vp.height);
    setDetachedRect(next);
    saveDetachedRect(next);
  }, []);

  const handleFramePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!detached) return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      if (isInteractiveTarget(e.target)) return;

      e.preventDefault();
      activeCleanupRef.current?.();

      const frameEl = e.currentTarget;
      const pointerId = e.pointerId;
      const startX = e.clientX;
      const startY = e.clientY;
      const originX = detachedRectRef.current.x;
      const originY = detachedRectRef.current.y;
      let didMove = false;

      try {
        frameEl.setPointerCapture(pointerId);
      } catch {
        // ignore synthetic events
      }

      setIsDragging(true);
      document.body.classList.add('select-none');

      const finish = (cancelled = false) => {
        setIsDragging(false);
        document.body.classList.remove('select-none');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onCancel);
        try {
          if (frameEl.hasPointerCapture(pointerId)) {
            frameEl.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
        activeCleanupRef.current = null;
        if (didMove) {
          saveDetachedRect(detachedRectRef.current);
        } else if (!cancelled && touchPlayerMode && !showLyrics && !showPlayerTracks) {
          setPlayerControlsVisible((v) => !v);
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!didMove && Math.hypot(dx, dy) >= 6) {
          didMove = true;
        }
        if (!didMove) return;
        const vp = readViewportSize();
        const pos = clampPadPosition(
          originX + dx,
          originY + dy,
          detachedRectRef.current.width,
          vp.width,
          vp.height
        );
        setDetachedRect((prev) =>
          prev.x === pos.x && prev.y === pos.y ? prev : { ...prev, x: pos.x, y: pos.y }
        );
      };

      const onEnd = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish(false);
      };

      const onCancel = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        finish(true);
      };

      activeCleanupRef.current = () => finish(true);
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onCancel);
    },
    [detached, showLyrics, showPlayerTracks, touchPlayerMode]
  );

  const handleResizePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    activeCleanupRef.current?.();

    const handleEl = e.currentTarget;
    const pointerId = e.pointerId;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const anchorX = detachedRectRef.current.x;
    const anchorY = detachedRectRef.current.y;
    const startWidth = detachedRectRef.current.width;

    try {
      handleEl.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }

    setIsResizing(true);
    document.body.classList.add('select-none', 'cursor-nwse-resize');

    const finish = () => {
      setIsResizing(false);
      document.body.classList.remove('select-none', 'cursor-nwse-resize');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      try {
        if (handleEl.hasPointerCapture(pointerId)) {
          handleEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      activeCleanupRef.current = null;
      saveDetachedRect(detachedRectRef.current);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const vp = readViewportSize();
      const desiredW = computeResizedPadWidth(
        startWidth,
        ev.clientX - startClientX,
        ev.clientY - startClientY,
        vp.width,
        vp.height
      );
      const rect = clampResizedPadRect(anchorX, anchorY, desiredW, vp.width, vp.height);
      setDetachedRect((prev) =>
        prev.x === rect.x && prev.y === rect.y && prev.width === rect.width
          ? prev
          : { x: rect.x, y: rect.y, width: rect.width }
      );
    };

    const onEnd = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      finish();
    };

    activeCleanupRef.current = finish;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onEnd);
    window.addEventListener('pointercancel', onEnd);
  }, []);

  const handleFrameDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      if (!detached) return;
      if (isInteractiveTarget(e.target)) return;
      handleResetDetachedRect();
    },
    [detached, handleResetDetachedRect]
  );

  // Close on Escape only when docked as modal (stay independent when floating)
  useEffect(() => {
    if (!open || detached) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showDevices) setShowDevices(false);
        else onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [detached, onClose, open, showDevices]);

  // Load local custom video or 1080x1920 image from IndexedDB
  useEffect(() => {
    if (!open || !activeLocalTrack?.id || !activeLocalTrack.visualType) {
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
  }, [activeLocalTrack?.id, activeLocalTrack?.visualType, open, visualNonce]);

  // Look up real music video preview or high-res artist image when no custom visual is attached
  useEffect(() => {
    if (!open || !currentTrack) {
      setRemoteVideoUrl(null);
      setRemoteArtworkUrl(null);
      return;
    }
    if (activeLocalTrack?.visualType) {
      setRemoteVideoUrl(null);
      return;
    }

    let cancelled = false;
    setLoadingRemote(true);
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
        if (!cancelled) setLoadingRemote(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLocalTrack?.visualType, currentTrack, open, primaryArtist]);

  // Fetch synced lyrics from /api/lyrics when lyrics view is open
  useEffect(() => {
    if (!open || !showLyrics || !currentTrack) return;
    if (lyricsTrackKey === currentLyricsKey) return;

    let cancelled = false;
    setLoadingLyrics(true);
    setSyncedLyrics([]);
    setPlainLyrics(null);
    setInstrumental(false);

    fetch(
      `/api/lyrics?title=${encodeURIComponent(currentTrack.name)}&artist=${encodeURIComponent(
        primaryArtist
      )}`
    )
      .then((r) => r.json())
      .then(
        (data: {
          found?: boolean;
          syncedLyrics?: string | null;
          plainLyrics?: string | null;
          instrumental?: boolean;
        }) => {
          if (cancelled) return;
          setLyricsTrackKey(currentLyricsKey);
          setInstrumental(Boolean(data.instrumental));
          if (data.syncedLyrics) {
            setSyncedLyrics(parseLrc(data.syncedLyrics));
          } else {
            setSyncedLyrics([]);
          }
          setPlainLyrics(data.plainLyrics || activeLocalTrack?.lyrics || null);
        }
      )
      .catch(() => {
        if (!cancelled) {
          setLyricsTrackKey(currentLyricsKey);
          setSyncedLyrics([]);
          setPlainLyrics(activeLocalTrack?.lyrics || null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingLyrics(false);
      });

    return () => {
      cancelled = true;
    };
  }, [activeLocalTrack?.lyrics, currentLyricsKey, currentTrack, lyricsTrackKey, open, primaryArtist, showLyrics]);

  // Sync muted looping video play/pause with active audio state
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !open) return;
    if (isPlaying) {
      el.play().catch(() => {});
    } else {
      el.pause();
    }
  }, [isPlaying, localVisualUrl, open, remoteVideoUrl]);

  const activeLyricIndex = useMemo(() => {
    if (syncedLyrics.length === 0) return -1;
    let active = -1;
    for (let i = 0; i < syncedLyrics.length; i += 1) {
      if (progressMs >= syncedLyrics[i].timeMs) {
        active = i;
      } else {
        break;
      }
    }
    return active;
  }, [progressMs, syncedLyrics]);

  useEffect(() => {
    if (!showLyrics || activeLyricIndex < 0) return;
    activeLyricRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLyricIndex, showLyrics]);

  useEffect(() => {
    if (volume > 0) {
      lastVolumeRef.current = volume;
    }
  }, [volume]);

  useEffect(() => {
    if (!detached) {
      setTouchPlayerMode(false);
      setShowPlayerTracks(false);
      setPlayerControlsVisible(true);
    }
  }, [detached]);

  const filteredLocalTracks = useMemo(() => {
    const q = playerTrackQuery.trim().toLowerCase();
    if (!q) return localTracks;
    return localTracks.filter(
      (track) =>
        track.name.toLowerCase().includes(q) ||
        (track.artist || '').toLowerCase().includes(q)
    );
  }, [localTracks, playerTrackQuery]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  if (!open) return null;

  const activeVideoSrc =
    localVisualType === 'video' && localVisualUrl ? localVisualUrl : remoteVideoUrl;
  const activeImageSrc =
    localVisualType === 'image' && localVisualUrl
      ? localVisualUrl
      : remoteArtworkUrl || fallbackCover;

  const badgeLabel = activeVideoSrc ? 'VIDEO' : '1080×1920';

  const handleUploadVisual = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeLocalTrack) return;
    const saved = await saveLocalTrackVisual(activeLocalTrack.id, file);
    if (saved) {
      setVisualNonce((n) => n + 1);
    }
  };

  const handleRemoveVisual = async () => {
    if (!activeLocalTrack) return;
    await removeLocalTrackVisual(activeLocalTrack.id);
    setLocalVisualUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setLocalVisualType(null);
  };

  const fullLyricsText =
    syncedLyrics.length > 0
      ? syncedLyrics.map((line) => line.text).join('\n')
      : plainLyrics?.trim() || '';

  const handleCopyLyrics = async () => {
    if (!fullLyricsText) return;
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(fullLyricsText);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      try {
        const textarea = document.createElement('textarea');
        textarea.value = fullLyricsText;
        textarea.setAttribute('readonly', '');
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        textarea.style.left = '-9999px';
        document.body.appendChild(textarea);
        textarea.select();
        copied = document.execCommand('copy');
        document.body.removeChild(textarea);
      } catch {
        copied = false;
      }
    }

    if (copied) {
      setCopiedLyrics(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedLyrics(false), 2000);
      notify(
        isEs ? 'Letra copiada al portapapeles.' : 'Lyrics copied to clipboard.',
        'success'
      );
    } else {
      notify(
        isEs
          ? 'No se pudo copiar automáticamente. Puedes seleccionar el texto manualmente.'
          : 'Could not copy automatically. You can select the text manually.',
        'warning'
      );
    }
  };

  const detachedHeight = getPadHeightForWidth(detachedRect.width);
  const compact = detached && detachedRect.width < 290;
  const ultraCompact = detached && detachedRect.width < 220;
  const isInteracting = isDragging || isResizing;
  const isTouchPlayer = detached && touchPlayerMode;

  const handleToggleTouchPlayer = () => {
    setTouchPlayerMode((prev) => {
      const nextMode = !prev;
      if (nextMode) {
        setPlayerControlsVisible(true);
        setShowLyrics(false);
        setShowDevices(false);
      } else {
        setShowPlayerTracks(false);
      }
      return nextMode;
    });
  };

  const handleToggleMute = () => {
    if (volume > 0) {
      lastVolumeRef.current = volume;
      void changeVolume(0);
    } else {
      void changeVolume(Math.max(10, lastVolumeRef.current || 80));
    }
  };

  const stageElement = (
    <div
      data-canvas-viewer="true"
      data-detached={detached ? 'true' : 'false'}
      data-touch-player={isTouchPlayer ? 'true' : 'false'}
      onPointerDown={handleFramePointerDown}
      onDoubleClick={handleFrameDoubleClick}
      onClick={detached ? undefined : (e) => e.stopPropagation()}
      style={
        detached
          ? {
              left: `${detachedRect.x}px`,
              top: `${detachedRect.y}px`,
              width: `${detachedRect.width}px`,
              height: `${detachedHeight}px`,
            }
          : undefined
      }
      className={
        detached
          ? `fixed z-[90] rounded-2xl overflow-hidden bg-[#060606] border flex flex-col justify-between select-none touch-none transition-colors duration-150 ${
              isInteracting
                ? 'border-[#ff6b00] shadow-[0_28px_70px_rgba(0,0,0,0.92),0_0_0_1px_rgba(255,107,0,0.45)] cursor-grabbing'
                : 'border-white/20 shadow-[0_24px_60px_rgba(0,0,0,0.88)] cursor-grab'
            }`
          : 'relative h-[min(88vh,860px)] aspect-[9/16] max-w-[94vw] rounded-3xl overflow-hidden bg-[#060606] border border-white/15 shadow-2xl flex flex-col justify-between select-none'
      }
      role={detached ? 'region' : undefined}
      aria-label={
        detached
          ? isEs
            ? 'Video independiente flotante'
            : 'Independent floating video'
          : undefined
      }
    >
      <input
        ref={visualInputRef}
        type="file"
        accept="video/*,image/*,.mp4,.webm,.mov,.jpg,.jpeg,.png,.webp"
        className="hidden"
        onChange={handleUploadVisual}
      />
        {/* Background / Main Visual Layer */}
        <div className="absolute inset-0 bg-[#040404]">
          {activeVideoSrc ? (
            <>
              <video
                ref={videoRef}
                key={activeVideoSrc}
                src={activeVideoSrc}
                autoPlay={isPlaying}
                loop
                muted
                playsInline
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-black/55 via-transparent to-black/85 pointer-events-none" />
            </>
          ) : activeImageSrc ? (
            <>
              <img
                src={activeImageSrc}
                alt=""
                aria-hidden="true"
                className="w-full h-full object-cover scale-110 blur-2xl opacity-55"
              />
              <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-black/15 to-black/90" />
              {localVisualType === 'image' && localVisualUrl ? (
                <img
                  src={localVisualUrl}
                  alt={trackTitle}
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center p-8 pb-28">
                  <div className="w-full aspect-square max-w-[290px] rounded-2xl overflow-hidden shadow-2xl border border-white/15 bg-[#0d0d0d]">
                    <img
                      src={activeImageSrc}
                      alt={trackTitle}
                      className="w-full h-full object-cover"
                    />
                  </div>
                </div>
              )}
              <div className="absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/85 pointer-events-none" />
            </>
          ) : (
            <div className="w-full h-full flex flex-col items-center justify-center gap-3 p-8 text-center bg-gradient-to-b from-[#121212] to-[#030303]">
              <div className="w-20 h-20 rounded-full bg-white/[0.06] flex items-center justify-center text-[#a6a6a6]">
                <Music2 className="w-9 h-9" />
              </div>
              <p className="text-sm font-semibold text-white">
                {currentTrack
                  ? trackTitle
                  : isEs
                  ? 'Reproduce una canción'
                  : 'Play a song'}
              </p>
              <p className="text-xs text-[#c4c4c4] max-w-[240px]">
                {activeLocalTrack
                  ? isEs
                    ? 'Pulsa "Subir" arriba para añadir un video o imagen 1080×1920 a esta canción.'
                    : 'Tap "Upload" above to attach a video or 1080×1920 image to this song.'
                  : isEs
                  ? 'Selecciona una canción para ver su video o portada vertical.'
                  : 'Select a song to view its vertical video or artwork.'}
              </p>
            </div>
          )}
        </div>

        {/* Top Bar Overlay */}
        <div
          className={`relative z-20 flex items-center justify-between gap-1.5 ${
            ultraCompact ? 'p-2' : compact ? 'p-2.5' : 'p-3'
          }`}
        >
          <div className="flex items-center gap-1 min-w-0">
            {!ultraCompact && !isTouchPlayer && (
              <span className="px-2 py-1 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-[10px] font-bold tracking-wider text-white flex items-center gap-1 shrink-0 whitespace-nowrap">
                {activeVideoSrc ? (
                  <Film className="w-3 h-3 text-[#ff6b00]" />
                ) : (
                  <ImageIcon className="w-3 h-3 text-[#ff6b00]" />
                )}
                <span>{loadingRemote && !activeVideoSrc ? '...' : activeVideoSrc ? 'VID' : '9:16'}</span>
              </span>
            )}

            {isTouchPlayer && (
              <button
                type="button"
                onClick={() => {
                  setShowPlayerTracks((prev) => !prev);
                  setShowLyrics(false);
                }}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                title={isEs ? 'Canciones subidas' : 'Uploaded songs'}
                aria-label={isEs ? 'Canciones subidas' : 'Uploaded songs'}
                aria-pressed={showPlayerTracks}
                className={`${
                  compact ? 'w-7 h-7 justify-center px-0' : 'h-7 px-2 gap-1'
                } rounded-full backdrop-blur-md border text-[10.5px] font-semibold flex items-center shrink-0 whitespace-nowrap transition-colors cursor-pointer touch-manipulation ${
                  showPlayerTracks
                    ? 'bg-[#ff6b00] text-black border-[#ff6b00]'
                    : 'bg-black/60 hover:bg-black/85 text-white border-white/20'
                }`}
              >
                <ListMusic className="w-3.5 h-3.5" />
                {!compact && <span>{isEs ? 'Pistas' : 'Tracks'}</span>}
              </button>
            )}

            {activeLocalTrack && !isTouchPlayer && (
              <button
                type="button"
                onClick={() => visualInputRef.current?.click()}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                title={isEs ? 'Subir video o imagen 1080×1920' : 'Upload video or 1080×1920 image'}
                aria-label={isEs ? 'Subir video o imagen' : 'Upload video or image'}
                className={`${
                  compact ? 'w-7 h-7 justify-center px-0' : 'h-7 px-2 gap-1'
                } rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 text-[10.5px] font-semibold text-white flex items-center shrink-0 whitespace-nowrap transition-colors cursor-pointer`}
              >
                <Upload className="w-3 h-3" />
                {!compact && <span className="max-sm:hidden">{isEs ? 'Subir' : 'Upload'}</span>}
              </button>
            )}

            {activeLocalTrack?.visualType && !ultraCompact && !isTouchPlayer && (
              <button
                type="button"
                onClick={handleRemoveVisual}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                title={isEs ? 'Quitar visual personalizado' : 'Remove custom visual'}
                aria-label={isEs ? 'Quitar visual personalizado' : 'Remove custom visual'}
                className="w-7 h-7 rounded-full bg-black/55 hover:bg-red-500/70 backdrop-blur-md border border-white/15 text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 relative">
            {detached && (
              <button
                type="button"
                onClick={handleToggleTouchPlayer}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                title={
                  isTouchPlayer
                    ? isEs
                      ? 'Salir de modo reproductor táctil'
                      : 'Exit touch player mode'
                    : isEs
                    ? 'Convertir esta ventana táctil en reproductor'
                    : 'Turn this touch window into a player'
                }
                aria-label={
                  isTouchPlayer
                    ? isEs
                      ? 'Salir de modo reproductor'
                      : 'Exit player mode'
                    : isEs
                    ? 'Modo reproductor táctil'
                    : 'Touch player mode'
                }
                aria-pressed={isTouchPlayer}
                className={`${
                  compact ? 'w-7 h-7 justify-center px-0' : 'h-7 px-2 gap-1'
                } rounded-full backdrop-blur-md border text-[10.5px] font-semibold flex items-center whitespace-nowrap transition-colors cursor-pointer touch-manipulation ${
                  isTouchPlayer
                    ? 'bg-[#ff6b00] text-black border-[#ff6b00] hover:bg-[#ff8533]'
                    : 'bg-black/55 hover:bg-[#ff6b00] hover:text-black hover:border-[#ff6b00] text-white border-white/20'
                }`}
              >
                <Disc3 className={`w-3.5 h-3.5 ${isTouchPlayer && isPlaying ? 'animate-spin' : ''}`} />
                {!compact && <span>{isEs ? 'Reproductor' : 'Player'}</span>}
              </button>
            )}
            <button
              type="button"
              onClick={onToggleDetached}
              onPointerDown={stopInteraction}
              onDoubleClick={stopInteraction}
              title={
                detached
                  ? isEs
                    ? 'Acoplar a vista completa'
                    : 'Dock to full view'
                  : isEs
                  ? 'Independizar sobre todo el reproductor'
                  : 'Detach above the player'
              }
              aria-label={
                detached
                  ? isEs
                    ? 'Acoplar video'
                    : 'Dock video'
                  : isEs
                  ? 'Independizar video'
                  : 'Detach video'
              }
              aria-pressed={detached}
              className={`${
                compact ? 'w-7 h-7 justify-center px-0' : 'h-7 px-2 gap-1'
              } rounded-full backdrop-blur-md border text-[10.5px] font-semibold flex items-center whitespace-nowrap transition-colors cursor-pointer ${
                detached
                  ? 'bg-[#ff6b00] text-black border-[#ff6b00] hover:bg-[#ff8533]'
                  : 'bg-black/55 hover:bg-[#ff6b00] hover:text-black hover:border-[#ff6b00] text-white border-white/15'
              }`}
            >
              {detached ? (
                <Maximize2 className="w-3.5 h-3.5" />
              ) : (
                <PictureInPicture2 className="w-3.5 h-3.5" />
              )}
              {!compact && (
                <span>
                  {detached
                    ? isEs
                      ? 'Acoplar'
                      : 'Dock'
                    : isEs
                    ? 'Independizar'
                    : 'Detach'}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setShowLyrics((prev) => !prev)}
              onPointerDown={stopInteraction}
              onDoubleClick={stopInteraction}
              title={isEs ? 'Letras sincronizadas' : 'Synced lyrics'}
              aria-label={isEs ? 'Mostrar letras sincronizadas' : 'Toggle synced lyrics'}
              aria-pressed={showLyrics}
              className={`${
                compact ? 'w-7 h-7 justify-center px-0' : 'h-7 px-2 gap-1'
              } rounded-full backdrop-blur-md border text-[10.5px] font-semibold flex items-center whitespace-nowrap transition-colors cursor-pointer ${
                showLyrics
                  ? 'bg-[#ff6b00] text-black border-[#ff6b00]'
                  : 'bg-black/55 hover:bg-black/80 text-white border-white/15'
              }`}
            >
              <AlignLeft className="w-3.5 h-3.5" />
              {!compact && <span className="max-sm:hidden">{isEs ? 'Letras' : 'Lyrics'}</span>}
            </button>

            {!compact && (
              <button
                type="button"
                onClick={() => {
                  const nextOpen = !showDevices;
                  setShowDevices(nextOpen);
                  if (nextOpen && authenticated) refreshDevices();
                }}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                title={t.player.devices}
                aria-label={t.player.devices}
                className={`w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 flex items-center justify-center transition-colors cursor-pointer ${
                  sdkReady ? 'text-[#ff6b00]' : 'text-white'
                }`}
              >
                <Laptop2 className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              onPointerDown={stopInteraction}
              onDoubleClick={stopInteraction}
              aria-label={isEs ? 'Cerrar' : 'Close'}
              className="w-7 h-7 rounded-full bg-black/55 hover:bg-black/80 backdrop-blur-md border border-white/15 text-white flex items-center justify-center transition-colors cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>

            {showDevices && !compact && (
              <div
                data-no-drag="true"
                className="absolute right-0 top-10 w-64 rounded-xl bg-[#141414] border border-white/15 shadow-2xl p-3 z-30"
              >
                <div className="flex items-center justify-between pb-2 mb-2 border-b border-white/[0.08]">
                  <span className="text-xs font-bold text-white">{t.player.devices}</span>
                  {authenticated && (
                    <button
                      type="button"
                      onClick={refreshDevices}
                      aria-label="Actualizar dispositivos"
                      className="text-[#c4c4c4] hover:text-white"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                {!authenticated ? (
                  <p className="text-xs text-[#c4c4c4] leading-relaxed">{t.home.connectToLoad}</p>
                ) : devices.length === 0 ? (
                  <p className="text-xs text-[#c4c4c4] leading-relaxed">{t.player.noDevices}</p>
                ) : (
                  <div className="flex flex-col gap-1 max-h-40 overflow-y-auto">
                    {devices.map((device) => (
                      <button
                        key={device.id || device.name}
                        type="button"
                        disabled={!device.id}
                        onClick={() => {
                          if (device.id) transferToDevice(device.id);
                          setShowDevices(false);
                        }}
                        className={`w-full text-left px-2.5 py-2 rounded-lg text-xs transition-colors flex items-center justify-between ${
                          device.is_active
                            ? 'bg-[#ff6b00]/15 text-[#ff6b00] font-semibold'
                            : 'text-white hover:bg-white/10'
                        }`}
                      >
                        <span className="truncate">{device.name}</span>
                        <span className="text-[10px] text-[#c4c4c4] ml-2 shrink-0">
                          {device.type}
                        </span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Synced Lyrics Overlay */}
        {showLyrics && (
          <div
            data-no-drag="true"
            className="relative z-10 flex-1 min-h-0 mx-3 my-1 rounded-2xl bg-black/75 backdrop-blur-md border border-white/15 flex flex-col overflow-hidden select-text"
          >
            {fullLyricsText && !loadingLyrics && !instrumental && currentTrack && (
              <div className="px-4 py-2.5 border-b border-white/10 bg-black/60 flex items-center justify-between gap-2 shrink-0 select-none">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#ff6b00] truncate">
                  {syncedLyrics.length > 0
                    ? isEs
                      ? 'Letra sincronizada'
                      : 'Synced lyrics'
                    : isEs
                    ? 'Letra'
                    : 'Lyrics'}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  {activeLocalTrack && !activeLocalTrack.lyrics && (
                    <button
                      type="button"
                      onClick={async () => {
                        const saved = await fetchAndSaveLyricsForTrack(activeLocalTrack.id);
                        if (saved && !plainLyrics) setPlainLyrics(saved);
                      }}
                      className="h-8 px-2.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white shrink-0"
                    >
                      {isEs ? 'Guardar' : 'Save'}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleCopyLyrics()}
                    aria-label={isEs ? 'Copiar letra' : 'Copy lyrics'}
                    className={`h-8 px-3 rounded-lg text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 ${
                      copiedLyrics
                        ? 'bg-[#ff6b00] text-black'
                        : 'bg-white text-black hover:bg-[#ff6b00]'
                    }`}
                  >
                    {copiedLyrics ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Copiada' : 'Copied'}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Copiar letra' : 'Copy lyrics'}</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto px-5 py-5">
              {!currentTrack ? (
                <div className="h-full flex items-center justify-center text-center text-xs text-white/70">
                  {isEs ? 'Reproduce una canción para ver su letra.' : 'Play a song to view its lyrics.'}
                </div>
              ) : loadingLyrics ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-xs text-white/75">
                  <RefreshCw className="w-5 h-5 animate-spin text-[#ff6b00]" />
                  <span>{isEs ? 'Buscando letra sincronizada...' : 'Finding synced lyrics...'}</span>
                </div>
              ) : instrumental ? (
                <div className="h-full flex items-center justify-center text-center text-sm font-semibold text-white/85">
                  {isEs ? 'Pista instrumental.' : 'Instrumental track.'}
                </div>
              ) : syncedLyrics.length > 0 ? (
                <div className="space-y-4 py-4">
                  {syncedLyrics.map((line, idx) => {
                    const isActive = idx === activeLyricIndex;
                    const isPast = activeLyricIndex >= 0 && idx < activeLyricIndex;
                    return (
                      <button
                        key={`${line.timeMs}-${idx}`}
                        ref={isActive ? activeLyricRef : null}
                        type="button"
                        onClick={() => seek(line.timeMs)}
                        className={`block w-full text-left select-text transition-all duration-200 leading-snug ${
                          isActive
                            ? 'text-[#ff6b00] font-display text-lg font-extrabold scale-[1.01]'
                            : isPast
                            ? 'text-white/55 text-base font-semibold hover:text-white/85'
                            : 'text-white/75 text-base font-semibold hover:text-white'
                        }`}
                      >
                        {line.text}
                      </button>
                    );
                  })}
                </div>
              ) : plainLyrics ? (
                <div className="text-sm text-white/95 whitespace-pre-line leading-relaxed font-medium select-text">
                  {plainLyrics}
                </div>
              ) : (
                <div className="h-full flex flex-col items-center justify-center gap-2 text-center px-3">
                  <p className="text-sm font-semibold text-white">
                    {isEs ? 'No se encontró letra para esta canción.' : 'No lyrics found for this song.'}
                  </p>
                  <p className="text-xs text-white/65">
                    {isEs
                      ? 'Asegúrate de que el título y el artista coincidan con la canción original.'
                      : 'Make sure the song title and artist tag match the original release.'}
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Uploaded Songs Overlay (Touch Player Mode) */}
        {isTouchPlayer && showPlayerTracks && !showLyrics && (
          <div
            data-no-drag="true"
            onPointerDown={stopInteraction}
            onDoubleClick={stopInteraction}
            className="relative z-10 flex-1 min-h-0 mx-2.5 my-1 rounded-2xl bg-black/80 backdrop-blur-md border border-white/15 flex flex-col overflow-hidden"
          >
            <div className="p-2.5 border-b border-white/10 flex items-center gap-2 shrink-0">
              <Search className="w-3.5 h-3.5 text-white/50 shrink-0" />
              <input
                type="text"
                value={playerTrackQuery}
                onChange={(e) => setPlayerTrackQuery(e.target.value)}
                onPointerDown={stopInteraction}
                placeholder={isEs ? 'Buscar canción...' : 'Search track...'}
                aria-label={isEs ? 'Buscar canción' : 'Search track'}
                className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder:text-white/45 focus:outline-none"
              />
              <span className="text-[10px] font-mono-tabular text-[#ff6b00] font-bold shrink-0">
                {filteredLocalTracks.length}
              </span>
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto divide-y divide-white/[0.06]">
              {filteredLocalTracks.length === 0 ? (
                <div className="h-full flex items-center justify-center p-4 text-center text-xs text-white/60">
                  {localTracks.length === 0
                    ? isEs
                      ? 'No hay canciones subidas todavía.'
                      : 'No uploaded songs yet.'
                    : isEs
                    ? 'Sin resultados para tu búsqueda.'
                    : 'No matching tracks.'}
                </div>
              ) : (
                filteredLocalTracks.map((track) => {
                  const isActive = track.id === activeLocalTrackId;
                  return (
                    <button
                      key={track.id}
                      type="button"
                      onClick={() => {
                        if (isActive) {
                          void togglePlay();
                        } else {
                          void playLocalTrack(track);
                        }
                      }}
                      className={`w-full px-3 py-2.5 flex items-center gap-2.5 text-left transition-colors cursor-pointer touch-manipulation ${
                        isActive
                          ? 'bg-[#ff6b00]/20 text-white'
                          : 'hover:bg-white/[0.08] text-white/90'
                      }`}
                    >
                      <span
                        className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                          isActive ? 'bg-[#ff6b00] text-black' : 'bg-white/10 text-white'
                        }`}
                      >
                        {isActive && isPlaying ? (
                          <Pause className="w-3.5 h-3.5 fill-current" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                        )}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span
                          className={`block text-xs font-semibold truncate ${
                            isActive ? 'text-[#ff9b52]' : 'text-white'
                          }`}
                        >
                          {track.name}
                        </span>
                        <span className="block text-[10.5px] text-white/60 truncate">
                          {track.artist}
                        </span>
                      </span>
                      {track.durationMs > 0 && !ultraCompact && (
                        <span className="text-[10px] font-mono-tabular text-white/50 shrink-0">
                          {formatDuration(track.durationMs)}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* Bottom Info & Playback Controls */}
        {(!isTouchPlayer || playerControlsVisible || showPlayerTracks || showLyrics) && (
          <div
            className={`relative z-10 ${
              isTouchPlayer
                ? `${ultraCompact ? 'p-2.5 space-y-2' : compact ? 'p-3 space-y-2.5' : 'p-4 space-y-3'} bg-gradient-to-t from-black/95 via-black/75 to-transparent`
                : ultraCompact
                ? 'p-2.5 space-y-1.5'
                : compact
                ? 'p-3.5 space-y-2'
                : 'p-5 space-y-3'
            }`}
          >
            <div className="min-w-0">
              <h2
                className={`font-display font-extrabold text-white truncate ${
                  ultraCompact ? 'text-xs' : compact ? 'text-sm' : 'text-lg'
                }`}
              >
                {currentTrack ? trackTitle : t.player.chooseTrack}
              </h2>
              {!ultraCompact && (
                <p className="text-xs text-white/80 truncate mt-0.5 tabular-nums">
                  {currentTrack ? trackArtist : t.player.idleSubtitle}
                  {activeLocalTrack
                    ? (() => {
                        const feat = resolveTrackFeatures(
                          activeLocalTrack,
                          getTrackAnalysis(activeLocalTrack.id)
                        );
                        const bits: string[] = [];
                        if (feat.bpm) bits.push(`${Math.round(feat.bpm)} BPM`);
                        if (feat.camelot) bits.push(feat.camelot);
                        bits.push(isEs ? MOOD_MAP[feat.mood].shortEs : MOOD_MAP[feat.mood].shortEn);
                        return bits.length > 0 ? ` · ${bits.join(' · ')}` : '';
                      })()
                    : ''}
                </p>
              )}
            </div>

            <div
              data-no-drag="true"
              className={`flex items-center gap-2 font-mono-tabular text-white/80 ${
                isTouchPlayer ? 'text-[11px] py-0.5' : 'text-[10.5px]'
              }`}
            >
              {!ultraCompact && <span className="w-8 text-right">{formatDuration(progressMs)}</span>}
              <input
                type="range"
                min={0}
                max={Math.max(1, durationMs)}
                value={Math.min(progressMs, Math.max(1, durationMs))}
                onChange={(e) => seek(Number(e.target.value))}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                disabled={durationMs <= 0 || (!isPlaying && !activeLocalTrackId)}
                aria-label="Progreso de reproducción"
                className={`flex-1 rounded-full bg-white/25 accent-[#ff6b00] cursor-pointer disabled:cursor-default touch-manipulation ${
                  isTouchPlayer ? 'h-2' : 'h-1'
                }`}
              />
              {!ultraCompact && <span className="w-8">{formatDuration(durationMs)}</span>}
            </div>

            <div
              className={`flex items-center justify-center ${
                isTouchPlayer
                  ? ultraCompact
                    ? 'gap-1.5 pt-0.5'
                    : compact
                    ? 'gap-2 pt-0.5'
                    : 'gap-3 pt-1'
                  : compact
                  ? 'gap-3 pt-0.5'
                  : 'gap-6 pt-1'
              }`}
            >
              {isTouchPlayer && !ultraCompact && (
                <button
                  type="button"
                  onClick={() => void toggleShuffle()}
                  onPointerDown={stopInteraction}
                  onDoubleClick={stopInteraction}
                  aria-label={isEs ? 'Aleatorio' : 'Shuffle'}
                  aria-pressed={shuffle}
                  className={`${
                    compact ? 'w-9 h-9' : 'w-10 h-10'
                  } rounded-full flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${
                    shuffle
                      ? 'bg-[#ff6b00]/25 text-[#ff9b52]'
                      : 'text-white/75 hover:text-white hover:bg-white/10'
                  }`}
                >
                  <Shuffle className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={previous}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                aria-label={t.player.previous}
                className={`${
                  isTouchPlayer
                    ? compact
                      ? 'w-10 h-10 bg-white/10'
                      : 'w-11 h-11 bg-white/10'
                    : compact
                    ? 'w-8 h-8'
                    : 'w-10 h-10'
                } rounded-full flex items-center justify-center text-white/95 hover:text-white hover:bg-white/20 active:scale-95 transition-all cursor-pointer touch-manipulation`}
              >
                <SkipBack className={`${compact && !isTouchPlayer ? 'w-4 h-4' : 'w-5 h-5'} fill-current`} />
              </button>

              <button
                type="button"
                onClick={togglePlay}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                aria-label={isPlaying ? t.player.pause : t.player.play}
                className={`${
                  isTouchPlayer
                    ? compact
                      ? 'w-12 h-12 bg-[#ff6b00] hover:bg-[#ff8533]'
                      : 'w-14 h-14 bg-[#ff6b00] hover:bg-[#ff8533]'
                    : compact
                    ? 'w-9 h-9 bg-white hover:bg-[#ff6b00]'
                    : 'w-12 h-12 bg-white hover:bg-[#ff6b00]'
                } rounded-full text-black flex items-center justify-center transition-transform duration-150 hover:scale-105 active:scale-95 shadow-lg cursor-pointer touch-manipulation`}
              >
                {isPlaying ? (
                  <Pause className={`${isTouchPlayer ? 'w-6 h-6' : compact ? 'w-4 h-4' : 'w-5 h-5'} fill-black`} />
                ) : (
                  <Play className={`${isTouchPlayer ? 'w-6 h-6' : compact ? 'w-4 h-4' : 'w-5 h-5'} fill-black ml-0.5`} />
                )}
              </button>

              <button
                type="button"
                onClick={next}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                aria-label={t.player.next}
                className={`${
                  isTouchPlayer
                    ? compact
                      ? 'w-10 h-10 bg-white/10'
                      : 'w-11 h-11 bg-white/10'
                    : compact
                    ? 'w-8 h-8'
                    : 'w-10 h-10'
                } rounded-full flex items-center justify-center text-white/95 hover:text-white hover:bg-white/20 active:scale-95 transition-all cursor-pointer touch-manipulation`}
              >
                <SkipForward className={`${compact && !isTouchPlayer ? 'w-4 h-4' : 'w-5 h-5'} fill-current`} />
              </button>

              {isTouchPlayer && !ultraCompact && (
                <button
                  type="button"
                  onClick={() => void cycleRepeat()}
                  onPointerDown={stopInteraction}
                  onDoubleClick={stopInteraction}
                  aria-label={isEs ? 'Repetir' : 'Repeat'}
                  aria-pressed={repeat !== 'off'}
                  className={`${
                    compact ? 'w-9 h-9' : 'w-10 h-10'
                  } rounded-full flex items-center justify-center transition-colors cursor-pointer touch-manipulation ${
                    repeat !== 'off'
                      ? 'bg-[#ff6b00]/25 text-[#ff9b52]'
                      : 'text-white/75 hover:text-white hover:bg-white/10'
                  }`}
                >
                  {repeat === 'track' ? (
                    <Repeat1 className="w-4 h-4" />
                  ) : (
                    <Repeat className="w-4 h-4" />
                  )}
                </button>
              )}
            </div>

            {isTouchPlayer && !ultraCompact && (
              <div
                data-no-drag="true"
                className="flex items-center gap-2 pt-0.5 text-white/80"
              >
                <button
                  type="button"
                  onClick={handleToggleMute}
                  onPointerDown={stopInteraction}
                  onDoubleClick={stopInteraction}
                  aria-label={volume === 0 ? (isEs ? 'Activar sonido' : 'Unmute') : isEs ? 'Silenciar' : 'Mute'}
                  className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center shrink-0 cursor-pointer touch-manipulation"
                >
                  {volume === 0 ? (
                    <VolumeX className="w-4 h-4 text-[#ff9b52]" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(volume)}
                  onChange={(e) => void changeVolume(Number(e.target.value))}
                  onPointerDown={stopInteraction}
                  onDoubleClick={stopInteraction}
                  aria-label={isEs ? 'Volumen' : 'Volume'}
                  className="flex-1 h-1.5 rounded-full bg-white/25 accent-[#ff6b00] cursor-pointer touch-manipulation"
                />
                <span className="w-7 text-right text-[10px] font-mono-tabular text-white/65 shrink-0">
                  {Math.round(volume)}%
                </span>
              </div>
            )}
          </div>
        )}

        {/* Discreet 9:16 proportional corner resize handle (detached mode) */}
        {detached && (
          <div
            data-canvas-viewer-resize="true"
            onPointerDown={handleResizePointerDown}
            onDoubleClick={stopInteraction}
            title={isEs ? 'Arrastra para cambiar tamaño' : 'Drag to resize'}
            className="absolute bottom-0 right-0 z-30 w-6 h-6 cursor-nwse-resize touch-none flex items-end justify-end p-1 group"
          >
            <span
              className={`w-3 h-3 rounded-br-[10px] border-r-2 border-b-2 transition-colors duration-150 ${
                isResizing
                  ? 'border-[#ff6b00]'
                  : 'border-white/30 group-hover:border-[#ff6b00]'
              }`}
            />
          </div>
        )}
    </div>
  );

  if (typeof document === 'undefined') return null;

  if (detached) {
    return createPortal(stageElement, document.body);
  }

  return createPortal(
    <div
      className="fixed inset-0 z-[90] bg-black/85 backdrop-blur-md flex items-center justify-center p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? 'Vista vertical de video o imagen' : 'Vertical video or image view'}
    >
      {stageElement}
    </div>,
    document.body
  );
};
