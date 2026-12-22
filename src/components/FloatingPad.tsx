import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Music2, Pause, Play, Search, X } from 'lucide-react';
import { usePlayerActions, usePlayerState } from '../context/PlayerContext';
import {
  clampPadPosition,
  clampPadWidth,
  clampResizedPadRect,
  computeResizedPadWidth,
  getDefaultPadRect,
  getPadHeightForWidth,
  loadFloatingPadState,
  saveFloatingPadState,
  type FloatingPadState,
} from '../services/floatingPadState';
import { formatDuration } from '../services/spotifyClient';
import type { LocalAudioTrack } from '../types/spotify';

function readViewportSize(): { width: number; height: number } {
  if (typeof window === 'undefined') {
    return { width: 1280, height: 800 };
  }
  return { width: window.innerWidth, height: window.innerHeight };
}

function formatClock(): string {
  const now = new Date();
  const hh = String(now.getHours()).padStart(2, '0');
  const mm = String(now.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function stopInteraction(e: React.SyntheticEvent) {
  e.stopPropagation();
}

interface PadTrackRowProps {
  track: LocalAudioTrack;
  isActive: boolean;
  isPlaying: boolean;
  compact: boolean;
  onSelect: (track: LocalAudioTrack) => void;
}

const PadTrackRow = React.memo<PadTrackRowProps>(
  ({ track, isActive, isPlaying, compact, onSelect }) => {
    const coverUrl = track.artistImageUrl || track.coverDataUrl;

    return (
      <button
        type="button"
        onClick={() => onSelect(track)}
        onPointerDown={stopInteraction}
        onDoubleClick={stopInteraction}
        className={`group w-full flex items-center gap-2 rounded-lg px-1.5 py-1.5 text-left transition-colors cursor-pointer ${
          isActive
            ? 'bg-[#ff6b00]/18 hover:bg-[#ff6b00]/24'
            : 'hover:bg-white/[0.07]'
        }`}
      >
        <div className="relative shrink-0 w-7 h-7 rounded-md overflow-hidden bg-white/[0.07] flex items-center justify-center">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt=""
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <Music2 className="w-3.5 h-3.5 text-white/40" />
          )}
          <span
            className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
              isActive ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          >
            {isActive && isPlaying ? (
              <Pause className="w-3 h-3 text-[#ff9142] fill-[#ff9142]" />
            ) : (
              <Play className="w-3 h-3 text-white fill-white translate-x-[0.5px]" />
            )}
          </span>
        </div>

        <div className="flex-1 min-w-0">
          <div
            className={`truncate text-[11px] font-medium leading-tight ${
              isActive ? 'text-[#ff9142]' : 'text-white/90'
            }`}
          >
            {track.name}
          </div>
          <div className="truncate text-[9.5px] leading-tight text-white/45 mt-0.5">
            {track.artist || 'Archivo local'}
          </div>
        </div>

        {!compact && track.durationMs > 0 && (
          <span className="shrink-0 font-mono tabular-nums text-[9px] text-white/40">
            {formatDuration(track.durationMs)}
          </span>
        )}
      </button>
    );
  }
);
PadTrackRow.displayName = 'PadTrackRow';

export const FloatingPad: React.FC = () => {
  const { localTracks, activeLocalTrackId, isPlaying } = usePlayerState();
  const { playLocalTracks, togglePlay } = usePlayerActions();
  const [searchQuery, setSearchQuery] = useState('');
  const [state, setState] = useState<FloatingPadState>(() => {
    const vp = readViewportSize();
    return loadFloatingPadState(vp.width, vp.height);
  });
  const [clock, setClock] = useState<string>(() => formatClock());
  const [isDragging, setIsDragging] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const stateRef = useRef<FloatingPadState>(state);
  const activeCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    saveFloatingPadState(state);
  }, [state]);

  // Keep Android status bar clock live
  useEffect(() => {
    const id = window.setInterval(() => setClock(formatClock()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  // Keep inside visible bounds whenever the viewport changes size
  useEffect(() => {
    const onResize = () => {
      const vp = readViewportSize();
      setState((prev) => {
        const width = clampPadWidth(prev.width, vp.width, vp.height);
        const pos = clampPadPosition(prev.x, prev.y, width, vp.width, vp.height);
        if (pos.x === prev.x && pos.y === prev.y && width === prev.width) {
          return prev;
        }
        return { ...prev, x: pos.x, y: pos.y, width };
      });
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  useEffect(() => {
    return () => {
      activeCleanupRef.current?.();
      activeCleanupRef.current = null;
    };
  }, []);

  const height = getPadHeightForWidth(state.width);

  const openApp = useCallback((app: FloatingPadState['activeApp']) => {
    setSearchQuery('');
    setState((prev) => (prev.activeApp === app ? prev : { ...prev, activeApp: app }));
  }, []);

  const filteredTracks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return localTracks;
    return localTracks.filter(
      (track) =>
        track.name.toLowerCase().includes(q) ||
        (track.artist ?? '').toLowerCase().includes(q) ||
        (track.album ?? '').toLowerCase().includes(q)
    );
  }, [localTracks, searchQuery]);

  const handlePlayTrack = useCallback(
    (track: LocalAudioTrack) => {
      if (track.id === activeLocalTrackId) {
        void togglePlay();
        return;
      }
      void playLocalTracks(filteredTracks, track.id);
    },
    [activeLocalTrackId, filteredTracks, playLocalTracks, togglePlay]
  );

  const handleResetRect = useCallback(() => {
    const vp = readViewportSize();
    const defaults = getDefaultPadRect(vp.width, vp.height);
    setState((prev) => {
      const next: FloatingPadState = {
        ...prev,
        x: defaults.x,
        y: defaults.y,
        width: defaults.width,
      };
      saveFloatingPadState(next);
      return next;
    });
  }, []);

  const isInteractiveTarget = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    return Boolean(target.closest('button, input, textarea, a, iframe, form, [data-no-drag="true"]'));
  };

  const handleFramePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (isInteractiveTarget(e.target)) return;

    e.preventDefault();
    activeCleanupRef.current?.();

    const frameEl = e.currentTarget;
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const originX = stateRef.current.x;
    const originY = stateRef.current.y;

    try {
      frameEl.setPointerCapture(pointerId);
    } catch {
      // ignore synthetic events
    }

    setIsDragging(true);
    document.body.classList.add('select-none');

    const finish = () => {
      setIsDragging(false);
      document.body.classList.remove('select-none');
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onEnd);
      window.removeEventListener('pointercancel', onEnd);
      try {
        if (frameEl.hasPointerCapture(pointerId)) {
          frameEl.releasePointerCapture(pointerId);
        }
      } catch {
        // ignore
      }
      activeCleanupRef.current = null;
      saveFloatingPadState(stateRef.current);
    };

    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      const vp = readViewportSize();
      const pos = clampPadPosition(
        originX + (ev.clientX - startX),
        originY + (ev.clientY - startY),
        stateRef.current.width,
        vp.width,
        vp.height
      );
      setState((prev) =>
        prev.x === pos.x && prev.y === pos.y ? prev : { ...prev, x: pos.x, y: pos.y }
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

  const handleResizePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.stopPropagation();
    e.preventDefault();
    activeCleanupRef.current?.();

    const handleEl = e.currentTarget;
    const pointerId = e.pointerId;
    const startClientX = e.clientX;
    const startClientY = e.clientY;
    const anchorX = stateRef.current.x;
    const anchorY = stateRef.current.y;
    const startWidth = stateRef.current.width;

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
      saveFloatingPadState(stateRef.current);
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
      setState((prev) =>
        prev.x === rect.x && prev.y === rect.y && prev.width === rect.width
          ? prev
          : { ...prev, x: rect.x, y: rect.y, width: rect.width }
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
      if (isInteractiveTarget(e.target)) return;
      handleResetRect();
    },
    [handleResetRect]
  );

  const isActive = isDragging || isResizing;

  return (
    <div
      data-floating-pad="true"
      data-active={isActive ? 'true' : 'false'}
      data-dragging={isDragging ? 'true' : 'false'}
      data-resizing={isResizing ? 'true' : 'false'}
      data-android-app={state.activeApp}
      onPointerDown={handleFramePointerDown}
      onDoubleClick={handleFrameDoubleClick}
      style={{
        left: `${state.x}px`,
        top: `${state.y}px`,
        width: `${state.width}px`,
        height: `${height}px`,
      }}
      className={`fixed z-40 rounded-[28px] bg-[#060606]/90 backdrop-blur-md border transition-colors duration-150 overflow-hidden touch-none flex flex-col select-none ${
        isActive
          ? 'border-[#ff6b00] shadow-[0_28px_70px_rgba(0,0,0,0.92),0_0_0_1px_rgba(255,107,0,0.35)] cursor-grabbing'
          : 'border-white/20 shadow-[0_24px_60px_rgba(0,0,0,0.85)] cursor-grab'
      }`}
    >
      {/* Android Status Bar + Punch-hole Camera (draggable / double-click reset surface) */}
      <div className="shrink-0 h-7 px-3.5 flex items-center justify-between text-[10px] font-medium text-white/80 tracking-tight bg-gradient-to-b from-black/60 to-transparent">
        <span className="font-mono tabular-nums">{clock}</span>
        <span
          aria-hidden="true"
          className="w-2 h-2 rounded-full bg-black border border-white/15 shadow-inner"
        />
        <span className="flex items-center gap-1" aria-hidden="true">
          <svg viewBox="0 0 16 12" className="w-2.5 h-2.5 fill-white/80">
            <rect x="0" y="8" width="2.5" height="4" rx="0.6" />
            <rect x="4" y="5.5" width="2.5" height="6.5" rx="0.6" />
            <rect x="8" y="3" width="2.5" height="9" rx="0.6" />
            <rect x="12" y="0.5" width="2.5" height="11.5" rx="0.6" />
          </svg>
          <span className="w-4 h-2 rounded-[2px] border border-white/70 p-[1px] flex items-center">
            <span className="w-full h-full bg-white/85 rounded-[1px]" />
          </span>
        </span>
      </div>

      {/* Android Screen Body: All uploaded local songs */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden px-2 pt-1.5 pb-1">
        <div className="shrink-0 flex items-center justify-between px-1 pb-1.5">
          <span className="text-[11px] font-semibold tracking-tight text-white/90 truncate">
            Canciones
          </span>
          <span className="shrink-0 font-mono tabular-nums text-[9.5px] text-white/50 bg-white/[0.07] px-1.5 py-0.5 rounded-md">
            {searchQuery.trim()
              ? `${filteredTracks.length}/${localTracks.length}`
              : localTracks.length}
          </span>
        </div>

        {localTracks.length > 0 && (
          <div className="shrink-0 relative mb-1.5">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 w-3 h-3 text-white/40"
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onPointerDown={stopInteraction}
              onDoubleClick={stopInteraction}
              placeholder="Buscar canción..."
              aria-label="Buscar canción"
              className="w-full h-7 pl-6.5 pr-6 rounded-lg bg-white/[0.08] border border-white/[0.08] focus:border-[#ff6b00]/60 focus:outline-none text-[10.5px] text-white placeholder:text-white/35"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Limpiar búsqueda"
                onClick={() => setSearchQuery('')}
                onPointerDown={stopInteraction}
                onDoubleClick={stopInteraction}
                className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center text-white/45 hover:text-white cursor-pointer"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            )}
          </div>
        )}

        <div
          data-no-drag="true"
          className="flex-1 min-h-0 overflow-y-auto touch-pan-y space-y-0.5 pr-0.5 [scrollbar-width:thin] [scrollbar-color:rgba(255,255,255,0.16)_transparent]"
        >
          {localTracks.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-3 text-white/40">
              <Music2 className="w-6 h-6 mb-1.5 opacity-45" />
              <p className="text-[10.5px] leading-snug">Aún no hay canciones subidas.</p>
            </div>
          ) : filteredTracks.length === 0 ? (
            <div className="h-full flex flex-col items-center justify-center text-center px-3 text-white/40">
              <p className="text-[10.5px] leading-snug">Sin coincidencias.</p>
            </div>
          ) : (
            filteredTracks.map((track) => (
              <PadTrackRow
                key={track.id}
                track={track}
                isActive={track.id === activeLocalTrackId}
                isPlaying={isPlaying}
                compact={state.width < 190}
                onSelect={handlePlayTrack}
              />
            ))
          )}
        </div>
      </div>

      {/* Android Bottom Navigation Bar */}
      <div className="shrink-0 h-8 px-6 bg-black/70 border-t border-white/[0.06] flex items-center justify-between">
        <button
          type="button"
          aria-label="Atrás"
          onClick={() => openApp('home')}
          onPointerDown={stopInteraction}
          onDoubleClick={stopInteraction}
          className="w-6 h-6 flex items-center justify-center text-white/65 hover:text-white cursor-pointer"
        >
          <span className="w-0 h-0 border-y-[4.5px] border-y-transparent border-r-[7px] border-r-current" />
        </button>
        <button
          type="button"
          aria-label="Inicio"
          onClick={() => openApp('home')}
          onPointerDown={stopInteraction}
          onDoubleClick={stopInteraction}
          className="w-6 h-6 flex items-center justify-center text-white/75 hover:text-white cursor-pointer"
        >
          <span className="w-2.5 h-2.5 rounded-full border-[1.5px] border-current" />
        </button>
        <button
          type="button"
          aria-label="Restablecer tamaño y posición"
          onClick={handleResetRect}
          onPointerDown={stopInteraction}
          onDoubleClick={stopInteraction}
          className="w-6 h-6 flex items-center justify-center text-white/55 hover:text-[#ff6b00] cursor-pointer"
        >
          <span className="w-2 h-2 rounded-[2px] border-[1.5px] border-current" />
        </button>
      </div>

      {/* Discreet 9:16 proportional corner resize handle */}
      <div
        data-floating-pad-resize="true"
        onPointerDown={handleResizePointerDown}
        onDoubleClick={stopInteraction}
        className="absolute bottom-0 right-0 z-10 w-6 h-6 cursor-nwse-resize touch-none flex items-end justify-end p-1 group"
      >
        <span
          className={`w-3 h-3 rounded-br-[12px] border-r-2 border-b-2 transition-colors duration-150 ${
            isResizing
              ? 'border-[#ff6b00]'
              : 'border-white/25 group-hover:border-[#ff6b00]'
          }`}
        />
      </div>
    </div>
  );
};
