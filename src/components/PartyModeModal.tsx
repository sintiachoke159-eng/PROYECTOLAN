import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  BarChart3,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlaybackProgress } from '../context/PlaybackProgressContext';
import { usePlayer } from '../context/PlayerContext';
import { audioFxEngine } from '../services/audioFxEngine';
import { formatDuration } from '../services/spotifyClient';
import { LiveVisualizer } from './LiveVisualizer';

export const PartyModeModal: React.FC = () => {
  const { prefs } = useAuth();
  const {
    partyModeOpen,
    setPartyModeOpen,
    setEqPanelOpen,
    currentTrack,
    isPlaying,
    durationMs,
    shuffle,
    repeat,
    currentBpm,
    togglePlay,
    next,
    previous,
    seek,
    toggleShuffle,
    cycleRepeat,
  } = usePlayer();
  const progressMs = usePlaybackProgress();

  const [vizMode, setVizMode] = useState<'bars' | 'wave'>('bars');
  const [isFullscreen, setIsFullscreen] = useState(false);
  const haloRef = useRef<HTMLDivElement | null>(null);
  const artRef = useRef<HTMLDivElement | null>(null);

  const isEs = prefs.language === 'es';
  const progressPercent = durationMs > 0 ? Math.min(100, (progressMs / durationMs) * 100) : 0;
  const coverUrl = currentTrack?.album?.images?.[0]?.url;

  useEffect(() => {
    if (!partyModeOpen) return;
    let rafId = 0;
    const tick = () => {
      let pulse = 0;
      if (isPlaying && audioFxEngine.hasActiveSignal()) {
        pulse = audioFxEngine.readBassEnergy();
      } else if (isPlaying) {
        pulse = 0.18 + Math.abs(Math.sin(Date.now() * 0.004)) * 0.14;
      }
      if (haloRef.current) {
        haloRef.current.style.transform = `scale(${1 + pulse * 0.18})`;
        haloRef.current.style.opacity = String(0.22 + pulse * 0.42);
      }
      if (artRef.current) {
        artRef.current.style.transform = `scale(${1 + pulse * 0.06})`;
      }
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, partyModeOpen]);

  useEffect(() => {
    if (!partyModeOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Escape') {
        setPartyModeOpen(false);
      } else if (e.code === 'Space') {
        e.preventDefault();
        void togglePlay();
      } else if (e.code === 'ArrowRight') {
        void next();
      } else if (e.code === 'ArrowLeft') {
        void previous();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [next, partyModeOpen, previous, setPartyModeOpen, togglePlay]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  if (!partyModeOpen) return null;

  const toggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement) {
        await document.documentElement.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Gracefully ignore when sandboxed iframe blocks Fullscreen API
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black text-white flex flex-col justify-between p-5 sm:p-8 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? 'Modo fiesta DRCK EVENTO' : 'DRCK EVENTO Party Mode'}
    >
      {/* Dynamic pure orange radial pulse behind emblem */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 flex items-center justify-center overflow-hidden"
      >
        <div
          ref={haloRef}
          className="w-[72vw] max-w-[680px] aspect-square rounded-full bg-[#ff6b00] blur-[120px] opacity-[0.22]"
        />
      </div>

      {/* Top Stage Header */}
      <div className="relative z-10 flex items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full overflow-hidden ring-2 ring-[#ff6b00] bg-black shrink-0">
            <img
              src="/assets/aistudio/image_6135b69d_896c0bab.jpg"
              alt="DRCK EVENTO"
              className="w-full h-full object-cover scale-[1.08]"
            />
          </div>
          <div className="min-w-0">
            <div className="font-display text-sm sm:text-base font-extrabold tracking-wide text-white truncate">
              DRCK EVENTO
            </div>
            <div className="text-[11px] font-semibold text-[#ff6b00] uppercase tracking-widest">
              {isEs ? 'Modo Fiesta' : 'Party Mode'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setVizMode((m) => (m === 'bars' ? 'wave' : 'bars'))}
            aria-label={isEs ? 'Cambiar visualizador' : 'Switch visualizer'}
            className="w-11 h-11 rounded-full bg-[#111111] border border-white/15 hover:border-[#ff6b00] text-white flex items-center justify-center transition-colors"
          >
            {vizMode === 'bars' ? (
              <AudioWaveform className="w-5 h-5 text-[#ff6b00]" />
            ) : (
              <BarChart3 className="w-5 h-5 text-[#ff6b00]" />
            )}
          </button>
          <button
            type="button"
            onClick={() => setEqPanelOpen(true)}
            aria-label={isEs ? 'Abrir ecualizador' : 'Open equalizer'}
            className="w-11 h-11 rounded-full bg-[#111111] border border-white/15 hover:border-[#ff6b00] text-white flex items-center justify-center transition-colors"
          >
            <SlidersHorizontal className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => void toggleFullscreen()}
            aria-label={isFullscreen ? 'Salir de pantalla completa' : 'Pantalla completa'}
            className="w-11 h-11 rounded-full bg-[#111111] border border-white/15 hover:border-[#ff6b00] text-white flex items-center justify-center transition-colors max-sm:hidden"
          >
            {isFullscreen ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
          </button>
          <button
            type="button"
            onClick={() => setPartyModeOpen(false)}
            aria-label={isEs ? 'Cerrar modo fiesta' : 'Close party mode'}
            className="w-11 h-11 rounded-full bg-white text-black hover:bg-[#ff6b00] flex items-center justify-center transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Center Stage Artwork / Emblem + Track Info */}
      <div className="relative z-10 flex-1 flex flex-col items-center justify-center gap-6 py-6 text-center max-w-3xl w-full mx-auto">
        <div
          ref={artRef}
          className="w-48 h-48 sm:w-64 sm:h-64 rounded-full overflow-hidden ring-4 ring-[#ff6b00]/80 shadow-2xl bg-black"
        >
          <img
            src={coverUrl || '/assets/aistudio/image_6135b69d_896c0bab.jpg'}
            alt={currentTrack?.name || 'DRCK EVENTO'}
            className={`w-full h-full object-cover ${coverUrl ? '' : 'scale-[1.08]'}`}
          />
        </div>

        <div className="space-y-2 max-w-full px-2">
          <h2 className="font-display text-3xl sm:text-5xl font-extrabold tracking-tight text-white truncate">
            {currentTrack?.name || (isEs ? 'Listo para mezclar' : 'Ready to mix')}
          </h2>
          <p className="text-base sm:text-xl font-medium text-[#d4d4d4] truncate">
            {currentTrack
              ? currentTrack.artists.map((a) => a.name).join(', ')
              : 'DRCK EVENTO'}
          </p>
          {currentBpm && (
            <div className="inline-flex items-center gap-1.5 px-3.5 py-1 rounded-full bg-black/70 border border-[#ff6b00]/50 text-[#ff6b00] text-xs font-mono-tabular font-bold">
              <Activity className="w-3.5 h-3.5" />
              <span>{currentBpm} BPM</span>
            </div>
          )}
        </div>

        {/* Stage Live Visualizer */}
        <div className="w-full rounded-2xl bg-black/60 border border-white/10 p-3 sm:p-4">
          <LiveVisualizer active={isPlaying} mode={vizMode} height={110} />
        </div>
      </div>

      {/* Bottom Huge Touch Controls */}
      <div className="relative z-10 w-full max-w-2xl mx-auto space-y-4">
        <div className="flex items-center gap-3 text-xs sm:text-sm font-mono-tabular text-[#d4d4d4]">
          <span className="w-11 text-right">{formatDuration(progressMs)}</span>
          <input
            type="range"
            min={0}
            max={Math.max(1, durationMs)}
            value={Math.min(progressMs, Math.max(1, durationMs))}
            onChange={(e) => void seek(Number(e.target.value))}
            disabled={durationMs <= 0}
            aria-label={isEs ? 'Progreso de reproducción' : 'Playback progress'}
            style={{
              background: `linear-gradient(to right, #ff6b00 ${progressPercent}%, #262626 ${progressPercent}%)`,
            }}
            className="flex-1 h-2 rounded-full appearance-none cursor-pointer accent-white disabled:cursor-default"
          />
          <span className="w-11">{formatDuration(durationMs)}</span>
        </div>

        <div className="flex items-center justify-center gap-4 sm:gap-6">
          <button
            type="button"
            onClick={() => void toggleShuffle()}
            aria-label={isEs ? 'Aleatorio' : 'Shuffle'}
            className={`w-12 h-12 rounded-full flex items-center justify-center border transition-colors ${
              shuffle
                ? 'border-[#ff6b00] bg-[#ff6b00]/15 text-[#ff6b00]'
                : 'border-white/15 bg-black/60 text-[#d4d4d4] hover:text-white'
            }`}
          >
            <Shuffle className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={() => void previous()}
            aria-label={isEs ? 'Anterior' : 'Previous'}
            className="w-14 h-14 rounded-full bg-[#121212] border border-white/15 hover:border-white text-white flex items-center justify-center transition-colors"
          >
            <SkipBack className="w-6 h-6 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => void togglePlay()}
            aria-label={isPlaying ? (isEs ? 'Pausar' : 'Pause') : (isEs ? 'Reproducir' : 'Play')}
            className="w-20 h-20 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center shadow-2xl transition-transform hover:scale-105 active:scale-95"
          >
            {isPlaying ? (
              <Pause className="w-8 h-8 fill-black" />
            ) : (
              <Play className="w-8 h-8 fill-black ml-1" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void next()}
            aria-label={isEs ? 'Siguiente' : 'Next'}
            className="w-14 h-14 rounded-full bg-[#121212] border border-white/15 hover:border-white text-white flex items-center justify-center transition-colors"
          >
            <SkipForward className="w-6 h-6 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => void cycleRepeat()}
            aria-label={isEs ? 'Repetir' : 'Repeat'}
            className={`w-12 h-12 rounded-full flex items-center justify-center border transition-colors ${
              repeat !== 'off'
                ? 'border-[#ff6b00] bg-[#ff6b00]/15 text-[#ff6b00]'
                : 'border-white/15 bg-black/60 text-[#d4d4d4] hover:text-white'
            }`}
          >
            {repeat === 'track' ? <Repeat1 className="w-5 h-5" /> : <Repeat className="w-5 h-5" />}
          </button>
        </div>
      </div>
    </div>
  );
};
