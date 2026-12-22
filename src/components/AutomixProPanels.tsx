import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  AudioWaveform,
  BarChart3,
  Bookmark,
  ChevronDown,
  ChevronUp,
  Download,
  Flag,
  FolderOpen,
  Maximize2,
  Power,
  Repeat,
  RotateCcw,
  Save,
  Scissors,
  Sliders,
  Sparkles,
  Square,
  Upload,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { audioFxEngine, isKeylockSupported } from '../services/audioFxEngine';
import { SpectralUnitAnalyzer } from './SpectralUnitAnalyzer';
import type { BpmSyncSuggestion, MixFlowMode } from '../services/smartMixEngine';
import {
  CUE_COLORS,
  CUE_LABELS,
  hasActiveDeckFx,
  type AutomixFxState,
  type CueLabel,
  type DeckFxState,
  type DeckId,
  type DjFilterType,
  type SfxSoundId,
  type TrackEdit,
} from '../services/automixEditState';

export type ProPanelTab = 'none' | 'fx' | 'edit' | 'fft' | 'sfx';

interface AutomixProPanelsProps {
  isEs: boolean;
  isPlaying: boolean;
  fx: AutomixFxState;
  deckFx?: { A: DeckFxState; B: DeckFxState };
  crossfaderPosition?: number;
  onChangeCrossfader?: (pos: number) => void;
  onUpdateFx: (patch: Partial<AutomixFxState>) => void;
  onUpdateDeckFx?: (deck: DeckId, patch: Partial<DeckFxState>) => void;
  onResetFx: () => void;
  onResetDeckFx?: (deck: DeckId) => void;
  activeTrackName: string;
  activeDurationSec: number;
  withinTrackSec: number;
  activeEdit: TrackEdit;
  onSetCue: (label: CueLabel) => void;
  onJumpCue: (timeSec: number) => void;
  onRemoveCue: (label: CueLabel) => void;
  onStartBeatLoop: (bars: 1 | 2 | 4 | 8) => void;
  onClearLoop: () => void;
  onTrimIn?: () => void;
  onTrimOut?: () => void;
  onResetTrim?: () => void;
  onSplitAtPlayhead?: () => void;
  onRemoveSplit?: (timeSec: number) => void;
  onToggleMuteRegion?: () => void;
  isCurrentRegionMuted?: boolean;
  onResetTrackEdits?: () => void;
  peakOverlayEnabled: boolean;
  onTogglePeakOverlay: () => void;
  peakSensitivity: number;
  onChangePeakSensitivity: (val: number) => void;
  onChangeSpeed: (speed: number) => void;
  onChangeKeylock: (enabled: boolean) => void;
  bpm?: number | null;
  bar?: number;
  beat?: number;
  lastSessionSavedAt?: string | null;
  onSaveSession?: () => void;
  onRestoreSession?: () => void;
  onExportSessionJson?: () => void;
  onImportSessionJson?: (file: File) => void;
  onAutoCues?: () => void;
  smartBpmSync?: BpmSyncSuggestion | null;
  onApplyBpmSync?: () => void;
  onSortFlow?: (mode: MixFlowMode) => void;
  canSortFlow?: boolean;
}

const SFX_PADS: Array<{ id: SfxSoundId; es: string; en: string; accent: string }> = [
  { id: 'airhorn', es: 'Bocina DJ', en: 'Airhorn', accent: 'border-[#ff6b00]/45 hover:bg-[#ff6b00] hover:text-black' },
  { id: 'siren', es: 'Sirena', en: 'Siren', accent: 'border-red-500/45 hover:bg-red-500 hover:text-white' },
  { id: 'riser', es: 'Riser', en: 'Riser', accent: 'border-[#38bdf8]/45 hover:bg-[#38bdf8] hover:text-black' },
  { id: 'drop', es: 'Drop', en: 'Bass Drop', accent: 'border-purple-500/45 hover:bg-purple-500 hover:text-white' },
  { id: 'sweep', es: 'Barrido', en: 'Sweep', accent: 'border-emerald-500/45 hover:bg-emerald-500 hover:text-black' },
  { id: 'applause', es: 'Aplausos', en: 'Applause', accent: 'border-amber-500/45 hover:bg-amber-500 hover:text-black' },
  { id: 'whip', es: 'Látigo', en: 'Whip', accent: 'border-pink-500/45 hover:bg-pink-500 hover:text-white' },
  { id: 'beep', es: 'Alerta', en: 'Beep', accent: 'border-cyan-400/45 hover:bg-cyan-400 hover:text-black' },
];

const FILTER_OPTIONS: Array<{ id: DjFilterType; label: string }> = [
  { id: 'off', label: 'OFF' },
  { id: 'lowpass', label: 'LP' },
  { id: 'highpass', label: 'HP' },
  { id: 'bandpass', label: 'BP' },
];

function formatSec(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const m = Math.floor(safe / 60);
  const s = Math.floor(safe % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function formatHz(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(1)} kHz` : `${Math.round(hz)} Hz`;
}

export const AutomixProPanels: React.FC<AutomixProPanelsProps> = ({
  isEs,
  isPlaying,
  fx,
  deckFx,
  crossfaderPosition = 0,
  onChangeCrossfader,
  onUpdateFx,
  onUpdateDeckFx,
  onResetFx,
  onResetDeckFx,
  activeTrackName,
  activeDurationSec,
  withinTrackSec,
  activeEdit,
  onSetCue,
  onJumpCue,
  onRemoveCue,
  onStartBeatLoop,
  onClearLoop,
  onTrimIn,
  onTrimOut,
  onResetTrim,
  onSplitAtPlayhead,
  onRemoveSplit,
  onToggleMuteRegion,
  isCurrentRegionMuted = false,
  onResetTrackEdits,
  peakOverlayEnabled,
  onTogglePeakOverlay,
  peakSensitivity,
  onChangePeakSensitivity,
  onChangeSpeed,
  onChangeKeylock,
  bpm,
  bar = 1,
  beat = 1,
  lastSessionSavedAt,
  onSaveSession,
  onRestoreSession,
  onExportSessionJson,
  onImportSessionJson,
  onAutoCues,
  smartBpmSync,
  onApplyBpmSync,
  onSortFlow,
  canSortFlow = false,
}) => {
  const [activeTab, setActiveTab] = useState<ProPanelTab>('none');
  const [fxTarget, setFxTarget] = useState<'master' | DeckId>('master');
  const [fftMode, setFftMode] = useState<'bars' | 'wave' | 'spectral'>('bars');
  const [spectralFullscreen, setSpectralFullscreen] = useState(false);
  const [activePad, setActivePad] = useState<SfxSoundId | null>(null);
  const [playingPads, setPlayingPads] = useState<SfxSoundId[]>([]);
  const [confirmResetTrack, setConfirmResetTrack] = useState(false);
  const fftCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const sessionFileInputRef = useRef<HTMLInputElement | null>(null);
  const lowBarRef = useRef<HTMLDivElement | null>(null);
  const midBarRef = useRef<HTMLDivElement | null>(null);
  const highBarRef = useRef<HTMLDivElement | null>(null);
  const peakBarRef = useRef<HTMLDivElement | null>(null);
  const peakHoldRef = useRef<HTMLDivElement | null>(null);
  const peakDbTextRef = useRef<HTMLSpanElement | null>(null);
  const clipBadgeRef = useRef<HTMLSpanElement | null>(null);
  const transientBadgeRef = useRef<HTMLSpanElement | null>(null);
  const peakHoldValRef = useRef<{ val: number; at: number }>({ val: 0, at: 0 });
  const keylockSupported = isKeylockSupported();

  const currentFx: AutomixFxState | DeckFxState =
    fxTarget === 'master' || !deckFx ? fx : deckFx[fxTarget];

  const applyFxPatch = (patch: Partial<DeckFxState>) => {
    if (fxTarget !== 'master' && onUpdateDeckFx) {
      onUpdateDeckFx(fxTarget, patch);
    } else {
      onUpdateFx(patch);
    }
  };

  const resetCurrentTarget = () => {
    if (fxTarget !== 'master' && onResetDeckFx) {
      onResetDeckFx(fxTarget);
    } else {
      onResetFx();
    }
  };

  const hasDeckAFx = Boolean(deckFx && hasActiveDeckFx(deckFx.A));
  const hasDeckBFx = Boolean(deckFx && hasActiveDeckFx(deckFx.B));

  const hasActiveFx =
    hasDeckAFx ||
    hasDeckBFx ||
    Math.abs(crossfaderPosition) >= 0.05 ||
    (!fx.bypass &&
      (fx.filterType !== 'off' ||
        Math.abs(fx.gainDb) > 0.1 ||
        fx.noiseCleanup ||
        fx.noiseGateEnabled ||
        fx.vocalReduce ||
        Math.abs(fx.pan) > 0.02 ||
        fx.echoMix > 0.01 ||
        fx.reverbMix > 0.01 ||
        Math.abs(fx.speed - 1) > 0.01));

  const hasTrim = activeEdit.trimStartSec > 0.1 || activeEdit.trimEndSec !== null;
  const hasEdits =
    hasTrim ||
    activeEdit.cues.length > 0 ||
    activeEdit.splits.length > 0 ||
    activeEdit.mutedRegions.length > 0 ||
    activeEdit.loopEnabled;

  // Live 60fps FFT Spectrum Visualizer & Band Meters inside the console
  useEffect(() => {
    if (activeTab !== 'fft') return;
    const canvas = fftCanvasRef.current;
    const ctx = fftMode !== 'spectral' && canvas ? canvas.getContext('2d') : null;

    let raf = 0;
    const h = 88;
    // Cache single bar gradient outside the 64-bar loop to avoid GC pressure at 60fps
    const cachedBarGrad = ctx ? ctx.createLinearGradient(0, h, 0, 6) : null;
    if (cachedBarGrad) {
      cachedBarGrad.addColorStop(0, '#ff6b00');
      cachedBarGrad.addColorStop(0.55, '#fbbf24');
      cachedBarGrad.addColorStop(1, '#38bdf8');
    }

    const render = () => {
      if (canvas && ctx && cachedBarGrad && fftMode !== 'spectral') {
        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const w = Math.max(240, canvas.clientWidth || 600);
        if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
          canvas.width = Math.round(w * dpr);
          canvas.height = Math.round(h * dpr);
        }

        ctx.save();
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.fillStyle = '#07080b';
        ctx.fillRect(0, 0, w, h);

        // Horizontal dB guide lines
        ctx.strokeStyle = 'rgba(255,255,255,0.06)';
        ctx.lineWidth = 1;
        for (const yPct of [0.25, 0.5, 0.75]) {
          ctx.beginPath();
          ctx.moveTo(0, h * yPct);
          ctx.lineTo(w, h * yPct);
          ctx.stroke();
        }

        if (fftMode === 'bars') {
          const freq = audioFxEngine.readFrequencyData();
          const barCount = 64;
          const gap = 2;
          const barW = Math.max(2, (w - gap * barCount) / barCount);

          ctx.fillStyle = cachedBarGrad;
          for (let i = 0; i < barCount; i += 1) {
            const binIdx = Math.min(freq ? freq.length - 1 : 0, Math.floor((i / barCount) * 140));
            const val = freq && isPlaying ? (freq[binIdx] || 0) / 255 : 0.04;
            const barH = Math.max(2, val * (h - 10));
            const x = i * (barW + gap);
            ctx.fillRect(x, h - barH, barW, barH);
          }
        } else {
          const wave = audioFxEngine.readWaveformData();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          const len = wave ? wave.length : 128;
          for (let i = 0; i < len; i += 1) {
            const v = wave && isPlaying ? (wave[i] - 128) / 128 : 0;
            const x = (i / Math.max(1, len - 1)) * w;
            const y = h / 2 + v * (h * 0.42);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }

        ctx.restore();
      }

      // Update Low/Mid/High, Peak & Transient meters directly on DOM (zero React re-renders!)
      const levels = audioFxEngine.readBandLevels();
      const nowPerf = performance.now();
      if (levels.peak >= peakHoldValRef.current.val || nowPerf - peakHoldValRef.current.at > 1200) {
        peakHoldValRef.current = { val: levels.peak, at: nowPerf };
      } else {
        peakHoldValRef.current.val = Math.max(levels.peak, peakHoldValRef.current.val * 0.985);
      }
      if (lowBarRef.current) lowBarRef.current.style.width = `${Math.round(levels.low * 100)}%`;
      if (midBarRef.current) midBarRef.current.style.width = `${Math.round(levels.mid * 100)}%`;
      if (highBarRef.current) highBarRef.current.style.width = `${Math.round(levels.high * 100)}%`;
      if (peakBarRef.current) peakBarRef.current.style.width = `${Math.round(Math.min(1, levels.peak) * 100)}%`;
      if (peakHoldRef.current) peakHoldRef.current.style.left = `${Math.round(Math.min(0.99, peakHoldValRef.current.val) * 100)}%`;
      if (peakDbTextRef.current) {
        peakDbTextRef.current.textContent = levels.peakDb <= -59 ? '-∞ dB' : `${levels.peakDb.toFixed(1)} dB`;
        peakDbTextRef.current.style.color = levels.isClipping ? '#f87171' : levels.peakDb > -3 ? '#fbbf24' : '#34d399';
      }
      if (clipBadgeRef.current) {
        clipBadgeRef.current.style.opacity = levels.isClipping ? '1' : '0.2';
      }
      if (transientBadgeRef.current) {
        transientBadgeRef.current.style.opacity = isPlaying && levels.transient ? '1' : '0.22';
        transientBadgeRef.current.style.backgroundColor = isPlaying && levels.transient ? '#ff6b00' : 'rgba(255,255,255,0.08)';
        transientBadgeRef.current.style.color = isPlaying && levels.transient ? '#050507' : '#9ea4b2';
      }

      raf = window.requestAnimationFrame(render);
    };

    raf = window.requestAnimationFrame(render);
    return () => window.cancelAnimationFrame(raf);
  }, [activeTab, fftMode, isPlaying]);

  // Sync active playing SFX pad indicators while SFX tab is open
  useEffect(() => {
    if (activeTab !== 'sfx') return;
    const id = window.setInterval(() => {
      const ids = audioFxEngine.getActiveSfxIds();
      setPlayingPads((prev) =>
        prev.length === ids.length && prev.every((v, i) => v === ids[i]) ? prev : ids
      );
    }, 150);
    return () => window.clearInterval(id);
  }, [activeTab]);

  const toggleTab = (tab: ProPanelTab) => {
    setSpectralFullscreen(false);
    setActiveTab((prev) => (prev === tab ? 'none' : tab));
  };

  const handlePadClick = (id: SfxSoundId) => {
    setActivePad(id);
    setPlayingPads((prev) => (prev.includes(id) ? prev : [...prev, id]));
    void audioFxEngine.triggerSfx(id);
    window.setTimeout(() => setActivePad((curr) => (curr === id ? null : curr)), 220);
  };

  const handleStopPad = (id: SfxSoundId) => {
    audioFxEngine.stopSfx(id);
    setPlayingPads((prev) => prev.filter((p) => p !== id));
  };

  const handleStopAllPads = () => {
    audioFxEngine.stopAllSfx();
    setPlayingPads([]);
  };

  return (
    <div className="bg-[#0e1015] border-b border-white/[0.08]">
      {/* Compact Pro Tools Tab Bar */}
      <div className="px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 flex-wrap" role="tablist" aria-label={isEs ? 'Herramientas del editor' : 'Editor tools'}>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'fx'}
            onClick={() => toggleTab('fx')}
            className={`h-7 px-2.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 border transition-colors ${
              activeTab === 'fx'
                ? 'bg-[#ff6b00] border-[#ffae66] text-black'
                : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-[#d4d8e0]'
            }`}
          >
            <Sliders className="w-3 h-3" />
            <span>FX</span>
            {hasActiveFx && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTab === 'fx' ? 'bg-black' : 'bg-[#ff6b00]'
                }`}
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'edit'}
            onClick={() => toggleTab('edit')}
            className={`h-7 px-2.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 border transition-colors ${
              activeTab === 'edit'
                ? 'bg-[#38bdf8] border-[#bae6fd] text-black'
                : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-[#d4d8e0]'
            }`}
          >
            <Bookmark className="w-3 h-3" />
            <span>{isEs ? 'Edición' : 'Edit'}</span>
            {hasEdits && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTab === 'edit' ? 'bg-black' : 'bg-[#38bdf8]'
                }`}
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'fft'}
            onClick={() => toggleTab('fft')}
            className={`h-7 px-2.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 border transition-colors ${
              activeTab === 'fft'
                ? 'bg-emerald-500 border-emerald-300 text-black'
                : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-[#d4d8e0]'
            }`}
          >
            <BarChart3 className="w-3 h-3" />
            <span>FFT</span>
            {peakOverlayEnabled && (
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  activeTab === 'fft' ? 'bg-black' : 'bg-emerald-400'
                }`}
              />
            )}
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'sfx'}
            onClick={() => toggleTab('sfx')}
            className={`h-7 px-2.5 rounded-md text-[10.5px] font-bold inline-flex items-center gap-1.5 border transition-colors ${
              activeTab === 'sfx'
                ? 'bg-purple-500 border-purple-300 text-white'
                : 'bg-white/[0.05] hover:bg-white/[0.11] border-white/[0.08] text-[#d4d8e0]'
            }`}
          >
            <Zap className="w-3 h-3" />
            <span>SFX</span>
          </button>
        </div>

        <div className="flex items-center gap-2 text-[10px] font-mono text-[#8e95a3]">
          {fx.bypass && (
            <span className="text-amber-400 font-bold uppercase">
              {isEs ? 'FX Bypass' : 'FX Bypassed'}
            </span>
          )}
          {activeTab !== 'none' ? (
            <button
              type="button"
              onClick={() => setActiveTab('none')}
              className="inline-flex items-center gap-0.5 hover:text-white transition-colors"
            >
              <span>{isEs ? 'Contraer' : 'Hide'}</span>
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
          ) : (
            <span className="hidden sm:inline inline-flex items-center gap-0.5 text-[#6f7684]">
              {isEs ? 'Abre FX, Edición, FFT o SFX' : 'Open FX, Edit, FFT, or SFX'}
              <ChevronDown className="w-3 h-3 inline ml-1" />
            </span>
          )}
        </div>
      </div>

      {/* FX Panel */}
      {activeTab === 'fx' && (
        <div className="px-4 py-3 bg-[#090a0f] border-t border-white/[0.07] space-y-3">
          {/* Deck A / Deck B / Master selector + Live Crossfader */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-white/[0.06]">
            <div className="flex items-center gap-1" role="group" aria-label={isEs ? 'Canal de efectos' : 'FX Target'}>
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2] mr-1">
                {isEs ? 'Canal' : 'Deck'}
              </span>
              {(['master', 'A', 'B'] as const).map((target) => {
                const isSelected = fxTarget === target;
                const dot =
                  (target === 'A' && hasDeckAFx) ||
                  (target === 'B' && hasDeckBFx);
                const activeCls =
                  target === 'A'
                    ? 'bg-[#ff6b00] border-[#ffae66] text-black'
                    : target === 'B'
                      ? 'bg-[#38bdf8] border-[#bae6fd] text-black'
                      : 'bg-white border-white text-black';
                return (
                  <button
                    key={target}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setFxTarget(target)}
                    className={`h-6 px-2.5 rounded text-[10px] font-mono font-extrabold border inline-flex items-center gap-1 transition-colors ${
                      isSelected
                        ? activeCls
                        : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-[#d4d4d8]'
                    }`}
                  >
                    <span>{target === 'master' ? 'MASTER' : `DECK ${target}`}</span>
                    {dot && !isSelected && (
                      <span
                        className={`w-1.5 h-1.5 rounded-full ${
                          target === 'A' ? 'bg-[#ff6b00]' : 'bg-[#38bdf8]'
                        }`}
                      />
                    )}
                  </button>
                );
              })}
            </div>

            {onChangeCrossfader && (
              <div className="flex items-center gap-2 text-[10px] font-mono">
                <span className="font-extrabold text-[#ff9d52]">A</span>
                <input
                  type="range"
                  min={-1}
                  max={1}
                  step={0.02}
                  value={crossfaderPosition}
                  aria-label={isEs ? 'Crossfader Deck A y Deck B' : 'Deck A/B Crossfader'}
                  onChange={(e) => onChangeCrossfader(Number(e.target.value))}
                  className="w-28 sm:w-36 accent-[#ff6b00] h-1.5 cursor-pointer"
                />
                <span className="font-extrabold text-[#7dd3fc]">B</span>
                <button
                  type="button"
                  onClick={() => onChangeCrossfader(0)}
                  className="text-[9.5px] px-1.5 py-0.5 rounded bg-white/[0.06] hover:bg-white/[0.14] text-[#b8bec9] tabular-nums"
                  title={isEs ? 'Centrar crossfader' : 'Center crossfader'}
                >
                  {Math.abs(crossfaderPosition) < 0.04
                    ? 'C'
                    : crossfaderPosition < 0
                      ? `A${Math.round(Math.abs(crossfaderPosition) * 100)}`
                      : `B${Math.round(crossfaderPosition * 100)}`}
                </button>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2] mr-1">
                {isEs ? 'Filtro DJ' : 'DJ Filter'}
              </span>
              {FILTER_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => applyFxPatch({ filterType: opt.id })}
                  className={`h-6 px-2.5 rounded text-[10px] font-mono font-extrabold border transition-colors ${
                    currentFx.filterType === opt.id
                      ? fxTarget === 'B'
                        ? 'bg-[#38bdf8] border-[#bae6fd] text-black'
                        : 'bg-[#ff6b00] border-[#ffae66] text-black'
                      : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-[#d4d4d8]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => applyFxPatch({ bypass: !currentFx.bypass })}
                aria-pressed={currentFx.bypass}
                className={`h-6 px-2.5 rounded text-[10px] font-bold inline-flex items-center gap-1 border transition-colors ${
                  currentFx.bypass
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-300'
                    : 'bg-emerald-500/15 border-emerald-400/40 text-emerald-300'
                }`}
              >
                <Power className="w-3 h-3" />
                <span>{currentFx.bypass ? 'BYPASS' : 'ON'}</span>
              </button>
              <button
                type="button"
                onClick={resetCurrentTarget}
                className="h-6 px-2.5 rounded text-[10px] font-semibold bg-white/[0.06] hover:bg-white/[0.14] text-[#d4d4d8] inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                <span>
                  {fxTarget === 'master'
                    ? isEs ? 'Reiniciar todo' : 'Reset all'
                    : isEs ? `Neutro ${fxTarget}` : `Reset ${fxTarget}`}
                </span>
              </button>
            </div>
          </div>

          {/* Sliders Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-2.5 text-[10px]">
            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Frecuencia' : 'Frequency'}</span>
                <span className={fxTarget === 'B' ? 'text-[#7dd3fc]' : 'text-[#ff9d52]'}>
                  {formatHz(currentFx.filterFreq)}
                </span>
              </div>
              <input
                type="range"
                min={80}
                max={18000}
                step={20}
                value={currentFx.filterFreq}
                onChange={(e) => applyFxPatch({ filterFreq: Number(e.target.value) })}
                className={`w-full h-1.5 cursor-pointer ${fxTarget === 'B' ? 'accent-[#38bdf8]' : 'accent-[#ff6b00]'}`}
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Resonancia Q' : 'Resonance Q'}</span>
                <span className={fxTarget === 'B' ? 'text-[#7dd3fc]' : 'text-[#ff9d52]'}>
                  {currentFx.filterQ.toFixed(1)}
                </span>
              </div>
              <input
                type="range"
                min={0.5}
                max={12}
                step={0.1}
                value={currentFx.filterQ}
                onChange={(e) => applyFxPatch({ filterQ: Number(e.target.value) })}
                className={`w-full h-1.5 cursor-pointer ${fxTarget === 'B' ? 'accent-[#38bdf8]' : 'accent-[#ff6b00]'}`}
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Ganancia' : 'Gain'}</span>
                <span className={currentFx.gainDb > 0 ? 'text-amber-300' : 'text-[#d4d8e0]'}>
                  {currentFx.gainDb > 0 ? `+${currentFx.gainDb.toFixed(1)}` : currentFx.gainDb.toFixed(1)} dB
                </span>
              </div>
              <input
                type="range"
                min={-12}
                max={12}
                step={0.5}
                value={currentFx.gainDb}
                onChange={(e) => applyFxPatch({ gainDb: Number(e.target.value) })}
                className="w-full accent-[#ff6b00] h-1.5 cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Panorámica L/R' : 'Stereo Pan'}</span>
                <span className="text-[#38bdf8]">
                  {Math.abs(currentFx.pan) < 0.03
                    ? 'C'
                    : currentFx.pan < 0
                      ? `L${Math.round(Math.abs(currentFx.pan) * 100)}`
                      : `R${Math.round(currentFx.pan * 100)}`}
                </span>
              </div>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.05}
                value={currentFx.pan}
                onChange={(e) => applyFxPatch({ pan: Number(e.target.value) })}
                className="w-full accent-[#38bdf8] h-1.5 cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Eco (Mezcla)' : 'Echo Mix'}</span>
                <span className="text-[#38bdf8]">{Math.round(currentFx.echoMix * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.02}
                value={currentFx.echoMix}
                onChange={(e) => applyFxPatch({ echoMix: Number(e.target.value) })}
                className="w-full accent-[#38bdf8] h-1.5 cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Eco (Tiempo)' : 'Echo Time'}</span>
                <span className="text-[#d4d8e0]">{Math.round(currentFx.echoTimeSec * 1000)} ms</span>
              </div>
              <input
                type="range"
                min={0.08}
                max={0.85}
                step={0.02}
                value={currentFx.echoTimeSec}
                onChange={(e) => applyFxPatch({ echoTimeSec: Number(e.target.value) })}
                className="w-full accent-[#38bdf8] h-1.5 cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Eco (Feedback)' : 'Echo Feedback'}</span>
                <span className="text-[#38bdf8]">{Math.round(currentFx.echoFeedback * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.78}
                step={0.02}
                value={currentFx.echoFeedback}
                onChange={(e) => applyFxPatch({ echoFeedback: Number(e.target.value) })}
                className="w-full accent-[#38bdf8] h-1.5 cursor-pointer"
              />
            </label>

            <label className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Reverberación' : 'Reverb'}</span>
                <span className="text-purple-300">{Math.round(currentFx.reverbMix * 100)}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={0.85}
                step={0.02}
                value={currentFx.reverbMix}
                onChange={(e) => applyFxPatch({ reverbMix: Number(e.target.value) })}
                className="w-full accent-purple-400 h-1.5 cursor-pointer"
              />
            </label>

            <div className="space-y-1">
              <div className="flex justify-between font-mono text-[#b8bec9]">
                <span>{isEs ? 'Velocidad / Tono' : 'Speed / Pitch'}</span>
                <button
                  type="button"
                  onClick={() => onChangeSpeed(1)}
                  className="text-emerald-300 hover:underline"
                  title={isEs ? 'Restablecer a 1.00×' : 'Reset to 1.00×'}
                >
                  {fx.speed.toFixed(2)}×
                </button>
              </div>
              <input
                type="range"
                min={0.5}
                max={1.5}
                step={0.01}
                value={fx.speed}
                onChange={(e) => onChangeSpeed(Number(e.target.value))}
                className="w-full accent-emerald-400 h-1.5 cursor-pointer"
              />
            </div>

            {fx.noiseGateEnabled && (
              <label className="space-y-1">
                <div className="flex justify-between font-mono text-[#b8bec9]">
                  <span>{isEs ? 'Umbral puerta ruido' : 'Gate Threshold'}</span>
                  <span className="text-amber-300">{fx.noiseGateThresholdDb} dB</span>
                </div>
                <input
                  type="range"
                  min={-60}
                  max={-10}
                  step={1}
                  value={fx.noiseGateThresholdDb}
                  onChange={(e) => onUpdateFx({ noiseGateThresholdDb: Number(e.target.value) })}
                  className="w-full accent-amber-400 h-1.5 cursor-pointer"
                />
              </label>
            )}
          </div>

          {/* Toggle Chips */}
          <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-white/[0.06]">
            {[
              {
                key: 'autoNormalize',
                active: fx.autoNormalize,
                label: isEs ? 'Normalizar auto' : 'Auto-Normalize',
                onClick: () => onUpdateFx({ autoNormalize: !fx.autoNormalize }),
              },
              {
                key: 'compressor',
                active: fx.compressorEnabled,
                label: isEs ? 'Compresor / Limitador' : 'Compressor / Limiter',
                onClick: () => onUpdateFx({ compressorEnabled: !fx.compressorEnabled }),
              },
              {
                key: 'noiseCleanup',
                active: currentFx.noiseCleanup,
                label: isEs ? 'Limpieza graves (95Hz)' : 'Hum Cleanup (95Hz)',
                onClick: () => applyFxPatch({ noiseCleanup: !currentFx.noiseCleanup }),
              },
              {
                key: 'noiseGate',
                active: fx.noiseGateEnabled,
                label: isEs ? 'Puerta de ruido' : 'Noise Gate',
                onClick: () => onUpdateFx({ noiseGateEnabled: !fx.noiseGateEnabled }),
              },
              {
                key: 'vocalReduce',
                active: currentFx.vocalReduce,
                label: isEs ? 'Reducir voz (estéreo)' : 'Vocal Reduce (Stereo)',
                onClick: () => applyFxPatch({ vocalReduce: !currentFx.vocalReduce }),
              },
              {
                key: 'keylock',
                active: fx.keylock && keylockSupported,
                label: keylockSupported ? 'Keylock' : isEs ? 'Keylock (N/D)' : 'Keylock (N/A)',
                onClick: () => {
                  if (keylockSupported) onChangeKeylock(!fx.keylock);
                },
              },
            ].map((item) => (
              <button
                key={item.key}
                type="button"
                aria-pressed={item.active}
                onClick={item.onClick}
                disabled={item.key === 'keylock' && !keylockSupported}
                className={`h-7 px-2.5 rounded-md text-[10.5px] font-semibold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                  item.active
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.1] text-[#b8bec9]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Editing Panel (Hot Cues, Beat Loop, Trim, Split, Silence) */}
      {activeTab === 'edit' && (
        <div className="px-4 py-3 bg-[#090a0f] border-t border-white/[0.07] space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10.5px]">
            <div className="text-[#c4c9d4] truncate">
              <span className="text-[#8e95a3] mr-1.5">{isEs ? 'Pista activa:' : 'Active:'}</span>
              <strong className="text-white">{activeTrackName || '—'}</strong>
              <span className="ml-2 font-mono text-[#ff9d52] tabular-nums">
                {formatSec(withinTrackSec)} / {formatSec(activeDurationSec)}
              </span>
            </div>
          </div>

          {/* Hot Cues */}
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2] inline-flex items-center gap-1 mr-1">
              <Bookmark className="w-3 h-3 text-[#ff6b00]" />
              {isEs ? 'Cues' : 'Cues'}
            </span>
            {CUE_LABELS.map((label) => {
              const existing = activeEdit.cues.find((c) => c.label === label);
              return (
                <div key={label} className="inline-flex items-center">
                  <button
                    type="button"
                    onClick={() => (existing ? onJumpCue(existing.timeSec) : onSetCue(label))}
                    title={
                      existing
                        ? isEs
                          ? `Saltar a ${label} (${formatSec(existing.timeSec)})`
                          : `Jump to ${label} (${formatSec(existing.timeSec)})`
                        : isEs
                          ? `Marcar ${label} aquí`
                          : `Set ${label} here`
                    }
                    style={
                      existing
                        ? {
                            backgroundColor: `${CUE_COLORS[label]}26`,
                            borderColor: `${CUE_COLORS[label]}aa`,
                            color: CUE_COLORS[label],
                          }
                        : undefined
                    }
                    className={`h-7 px-2 text-[10px] font-mono font-extrabold border transition-colors ${
                      existing
                        ? 'rounded-l-md'
                        : 'rounded-md bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-[#cfd3dc]'
                    }`}
                  >
                    <Flag className="w-2.5 h-2.5 inline mr-1" />
                    {label}
                    {existing ? ` ${formatSec(existing.timeSec)}` : ''}
                  </button>
                  {existing && (
                    <button
                      type="button"
                      onClick={() => onRemoveCue(label)}
                      aria-label={isEs ? `Quitar cue ${label}` : `Remove cue ${label}`}
                      style={{
                        backgroundColor: `${CUE_COLORS[label]}1a`,
                        borderColor: `${CUE_COLORS[label]}aa`,
                        color: CUE_COLORS[label],
                      }}
                      className="h-7 px-1.5 text-[10px] font-bold border border-l-0 rounded-r-md hover:bg-red-500/30 hover:text-white transition-colors"
                    >
                      ×
                    </button>
                  )}
                </div>
              );
            })}
          </div>

          {/* Beat Loop, Trim, Split & Mute Region Controls */}
          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-white/[0.06]">
            <div className="flex items-center gap-1">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2] inline-flex items-center gap-1 mr-1">
                <Repeat className="w-3 h-3 text-[#38bdf8]" />
                Loop
              </span>
              {([1, 2, 4, 8] as const).map((bars) => (
                <button
                  key={bars}
                  type="button"
                  onClick={() => onStartBeatLoop(bars)}
                  className="h-7 px-2 rounded bg-white/[0.06] hover:bg-[#38bdf8] hover:text-black text-[10px] font-mono font-bold text-[#d4d8e0] border border-white/[0.08] transition-colors"
                >
                  {bars}
                </button>
              ))}
              {activeEdit.loopEnabled && (
                <button
                  type="button"
                  onClick={onClearLoop}
                  className="h-7 px-2.5 rounded bg-[#38bdf8]/20 hover:bg-[#38bdf8]/35 text-[#7dd3fc] border border-[#38bdf8]/50 text-[10px] font-bold"
                >
                  {isEs ? 'Salir' : 'Exit'}
                </button>
              )}
            </div>

            {(onTrimIn || onTrimOut || onSplitAtPlayhead || onToggleMuteRegion) && (
              <div className="flex flex-wrap items-center gap-1.5 pl-2 border-l border-white/[0.08]">
                {onTrimIn && (
                  <button
                    type="button"
                    onClick={onTrimIn}
                    disabled={!activeDurationSec}
                    title={isEs ? 'Recortar inicio en el cabezal (tecla I)' : 'Trim start at playhead (key I)'}
                    className={`h-7 px-2 rounded text-[10px] font-mono font-bold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
                      activeEdit.trimStartSec > 0.1
                        ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-300'
                        : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-[#d4d8e0]'
                    }`}
                  >
                    IN {activeEdit.trimStartSec > 0.1 ? formatSec(activeEdit.trimStartSec) : '(I)'}
                  </button>
                )}
                {onTrimOut && (
                  <button
                    type="button"
                    onClick={onTrimOut}
                    disabled={!activeDurationSec}
                    title={isEs ? 'Recortar final en el cabezal (tecla O)' : 'Trim end at playhead (key O)'}
                    className={`h-7 px-2 rounded text-[10px] font-mono font-bold border transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
                      activeEdit.trimEndSec !== null
                        ? 'bg-[#38bdf8]/15 border-[#38bdf8]/50 text-[#7dd3fc]'
                        : 'bg-white/[0.05] hover:bg-white/[0.12] border-white/[0.1] text-[#d4d8e0]'
                    }`}
                  >
                    OUT {activeEdit.trimEndSec !== null ? formatSec(activeEdit.trimEndSec) : '(O)'}
                  </button>
                )}
                {hasTrim && onResetTrim && (
                  <button
                    type="button"
                    onClick={onResetTrim}
                    title={isEs ? 'Restablecer recortes IN/OUT' : 'Reset IN/OUT trim'}
                    className="h-7 px-2 rounded bg-white/[0.04] hover:bg-white/[0.12] border border-white/[0.08] text-[10px] text-[#b8bec9] whitespace-nowrap shrink-0"
                  >
                    {isEs ? 'Sin recorte' : 'Untrim'}
                  </button>
                )}
                {onSplitAtPlayhead && (
                  <button
                    type="button"
                    onClick={onSplitAtPlayhead}
                    disabled={!activeDurationSec}
                    title={isEs ? 'Dividir clip en el cabezal (tecla S)' : 'Split clip at playhead (key S)'}
                    className="h-7 px-2.5 rounded bg-amber-500/15 hover:bg-amber-500 hover:text-black border border-amber-400/45 text-[10px] font-bold text-amber-200 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 disabled:opacity-35"
                  >
                    <Scissors className="w-3 h-3" />
                    <span>{isEs ? 'Dividir (S)' : 'Split (S)'}</span>
                  </button>
                )}
                {onToggleMuteRegion && (
                  <button
                    type="button"
                    onClick={onToggleMuteRegion}
                    disabled={!activeDurationSec}
                    aria-pressed={isCurrentRegionMuted}
                    title={isEs ? 'Silenciar o activar tramo actual (tecla M)' : 'Mute or unmute current slice (key M)'}
                    className={`h-7 px-2.5 rounded border text-[10px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 disabled:opacity-35 ${
                      isCurrentRegionMuted
                        ? 'bg-red-500/25 border-red-400/60 text-red-200'
                        : 'bg-white/[0.05] hover:bg-red-500/20 hover:text-red-200 border-white/[0.1] text-[#d4d8e0]'
                    }`}
                  >
                    <VolumeX className="w-3 h-3" />
                    <span>{isCurrentRegionMuted ? (isEs ? 'Activar (M)' : 'Unmute (M)') : (isEs ? 'Silenciar (M)' : 'Mute (M)')}</span>
                  </button>
                )}
              </div>
            )}

            {hasEdits && onResetTrackEdits && (
              confirmResetTrack ? (
                <div className="inline-flex items-center gap-1 ml-1">
                  <button
                    type="button"
                    onClick={() => {
                      onResetTrackEdits();
                      setConfirmResetTrack(false);
                    }}
                    className="h-7 px-2.5 rounded bg-red-500 hover:bg-red-600 text-white text-[10px] font-bold whitespace-nowrap shrink-0"
                  >
                    {isEs ? 'Confirmar' : 'Confirm'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmResetTrack(false)}
                    className="h-7 px-2 rounded bg-white/10 hover:bg-white/20 text-[#d4d4d8] text-[10px] whitespace-nowrap shrink-0"
                  >
                    {isEs ? 'No' : 'No'}
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmResetTrack(true)}
                  className="h-7 px-2.5 rounded bg-white/[0.04] hover:bg-red-500/20 hover:text-red-200 text-[10px] font-semibold text-[#b8bec9] border border-white/[0.08] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isEs ? 'Limpiar pista' : 'Clear track'}</span>
                </button>
              )
            )}
          </div>

          {/* Active Splits & Muted Regions quick list */}
          {(activeEdit.splits.length > 0 || activeEdit.mutedRegions.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono text-[#b8bec9]">
              {activeEdit.splits.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[#8e95a3] mr-0.5">{isEs ? 'Cortes:' : 'Splits:'}</span>
                  {activeEdit.splits.map((s) => (
                    <span
                      key={s}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-500/10 border border-amber-400/30 text-amber-200 tabular-nums"
                    >
                      <button
                        type="button"
                        onClick={() => onJumpCue(s)}
                        className="hover:underline"
                        title={isEs ? `Ir a corte ${formatSec(s)}` : `Jump to split ${formatSec(s)}`}
                      >
                        {formatSec(s)}
                      </button>
                      {onRemoveSplit && (
                        <button
                          type="button"
                          onClick={() => onRemoveSplit(s)}
                          aria-label={isEs ? `Quitar corte ${formatSec(s)}` : `Remove split ${formatSec(s)}`}
                          className="text-amber-300/80 hover:text-white leading-none"
                        >
                          ×
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              )}
              {activeEdit.mutedRegions.length > 0 && (
                <span className="text-red-300 tabular-nums">
                  {activeEdit.mutedRegions.length} {isEs ? 'tramo(s) silenciado(s)' : 'muted slice(s)'}
                </span>
              )}
            </div>
          )}

          {/* Smart DJ Assistants (Auto-Cues, BPM Sync, Energy Arc) */}
          {(onAutoCues || onApplyBpmSync || onSortFlow) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#ff9d52] inline-flex items-center gap-1 mr-1">
                  <Sparkles className="w-3 h-3" />
                  {isEs ? 'Inteligente' : 'Smart'}
                </span>
                {onAutoCues && (
                  <button
                    type="button"
                    onClick={onAutoCues}
                    disabled={!activeDurationSec || activeDurationSec < 12}
                    title={
                      isEs
                        ? 'Detecta automáticamente Hot Cues IN, DROP y OUT según la onda real'
                        : 'Auto-detect IN, DROP, and OUT Hot Cues from real waveform'
                    }
                    className="h-6 px-2.5 rounded bg-[#ff6b00]/15 hover:bg-[#ff6b00] hover:text-black disabled:opacity-35 text-[10px] font-semibold text-[#ff9d52] border border-[#ff6b00]/35 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Flag className="w-3 h-3" />
                    <span>Auto-Cues</span>
                  </button>
                )}
                {onApplyBpmSync && (
                  <button
                    type="button"
                    onClick={onApplyBpmSync}
                    disabled={!smartBpmSync}
                    title={
                      smartBpmSync
                        ? isEs
                          ? `Ajustar velocidad a ${smartBpmSync.speed.toFixed(2)}× (${smartBpmSync.sourceBpm}→${smartBpmSync.matchedTargetBpm} BPM${smartBpmSync.octaveMatched ? ', ×2/÷2' : ''})`
                          : `Match speed to ${smartBpmSync.speed.toFixed(2)}× (${smartBpmSync.sourceBpm}→${smartBpmSync.matchedTargetBpm} BPM${smartBpmSync.octaveMatched ? ', ×2/÷2' : ''})`
                        : isEs
                          ? 'Se necesita BPM en la pista actual y la siguiente'
                          : 'Requires BPM on active and next track'
                    }
                    className={`h-6 px-2.5 rounded disabled:opacity-35 text-[10px] font-mono font-semibold border inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                      smartBpmSync && !smartBpmSync.inSafeRange
                        ? 'bg-amber-500/15 hover:bg-amber-500 hover:text-black text-amber-200 border-amber-400/35'
                        : 'bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black text-[#7dd3fc] border-[#38bdf8]/35'
                    }`}
                  >
                    <span>
                      {isEs ? 'Sinc. BPM' : 'Sync BPM'}
                      {smartBpmSync ? ` ${smartBpmSync.speed.toFixed(2)}×` : ''}
                    </span>
                  </button>
                )}
              </div>
              {onSortFlow && (
                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[9.5px] font-semibold text-[#8e95a3] mr-0.5">
                    {isEs ? 'Flujo:' : 'Flow:'}
                  </span>
                  {(
                    [
                      { id: 'warmup' as MixFlowMode, es: 'Subida', en: 'Warm-up' },
                      { id: 'peak' as MixFlowMode, es: 'Pico', en: 'Peak' },
                      { id: 'cooldown' as MixFlowMode, es: 'Bajada', en: 'Cool' },
                    ]
                  ).map((flow) => (
                    <button
                      key={flow.id}
                      type="button"
                      disabled={!canSortFlow}
                      onClick={() => onSortFlow(flow.id)}
                      className="h-6 px-2 rounded bg-white/[0.05] hover:bg-[#ff6b00]/25 hover:text-[#ff9d52] disabled:opacity-35 text-[10px] font-semibold text-[#cfd3dc] border border-white/[0.09] transition-colors whitespace-nowrap shrink-0"
                    >
                      {isEs ? flow.es : flow.en}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {/* Local Session Snapshot Controls */}
          {(onSaveSession || onRestoreSession || onExportSessionJson || onImportSessionJson) && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2] mr-1">
                  {isEs ? 'Sesión' : 'Session'}
                </span>
                {onSaveSession && (
                  <button
                    type="button"
                    onClick={onSaveSession}
                    className="h-6 px-2.5 rounded bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black text-[10px] font-semibold text-[#7dd3fc] border border-[#38bdf8]/35 inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Save className="w-3 h-3" />
                    <span>{isEs ? 'Guardar sesión' : 'Save session'}</span>
                  </button>
                )}
                {onRestoreSession && (
                  <button
                    type="button"
                    onClick={onRestoreSession}
                    className="h-6 px-2.5 rounded bg-white/[0.06] hover:bg-white/[0.15] text-[10px] font-semibold text-[#e4e4e7] border border-white/[0.1] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <FolderOpen className="w-3 h-3" />
                    <span>{isEs ? 'Recuperar' : 'Restore'}</span>
                  </button>
                )}
                {onExportSessionJson && (
                  <button
                    type="button"
                    onClick={onExportSessionJson}
                    className="h-6 px-2.5 rounded bg-white/[0.06] hover:bg-white/[0.15] text-[10px] font-semibold text-[#d4d8e0] border border-white/[0.1] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Download className="w-3 h-3" />
                    <span>JSON</span>
                  </button>
                )}
                {onImportSessionJson && (
                  <>
                    <input
                      ref={sessionFileInputRef}
                      type="file"
                      accept=".json,application/json"
                      className="hidden"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) onImportSessionJson(f);
                        e.target.value = '';
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => sessionFileInputRef.current?.click()}
                      className="h-6 px-2.5 rounded bg-white/[0.06] hover:bg-white/[0.15] text-[10px] font-semibold text-[#d4d8e0] border border-white/[0.1] inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0"
                    >
                      <Upload className="w-3 h-3" />
                      <span>{isEs ? 'Importar' : 'Import'}</span>
                    </button>
                  </>
                )}
              </div>
              {lastSessionSavedAt && (
                <span className="text-[9.5px] font-mono text-[#8e95a3] tabular-nums">
                  {isEs ? 'Guardada:' : 'Saved:'} {lastSessionSavedAt}
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {/* FFT Spectrum, Bands, Peak Meter & Peak Finder Panel */}
      {activeTab === 'fft' && (
        <div className="px-4 py-3 bg-[#090a0f] border-t border-white/[0.07] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              <button
                type="button"
                onClick={() => setFftMode('bars')}
                className={`h-6 px-2.5 rounded text-[10px] font-bold inline-flex items-center gap-1 border ${
                  fftMode === 'bars'
                    ? 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#c4c9d4]'
                }`}
              >
                <BarChart3 className="w-3 h-3" />
                {isEs ? 'Espectro FFT' : 'FFT Spectrum'}
              </button>
              <button
                type="button"
                onClick={() => setFftMode('wave')}
                className={`h-6 px-2.5 rounded text-[10px] font-bold inline-flex items-center gap-1 border ${
                  fftMode === 'wave'
                    ? 'bg-[#38bdf8]/20 border-[#38bdf8]/50 text-[#7dd3fc]'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#c4c9d4]'
                }`}
              >
                <AudioWaveform className="w-3 h-3" />
                {isEs ? 'Osciloscopio' : 'Scope'}
              </button>
              <button
                type="button"
                onClick={() => setFftMode('spectral')}
                className={`h-6 px-2.5 rounded text-[10px] font-bold inline-flex items-center gap-1 border transition-colors ${
                  fftMode === 'spectral'
                    ? 'bg-cyan-500/20 border-cyan-400/60 text-cyan-200'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#c4c9d4] hover:bg-white/[0.1]'
                }`}
              >
                <Activity className="w-3 h-3" />
                Spectral
              </button>
              {fftMode === 'spectral' && (
                <button
                  type="button"
                  onClick={() => setSpectralFullscreen(true)}
                  title={isEs ? 'Abrir Spectral en pantalla completa' : 'Open Spectral fullscreen'}
                  className="h-6 px-2 rounded text-[10px] font-bold inline-flex items-center gap-1 border bg-white/[0.06] hover:bg-cyan-500/20 hover:border-cyan-400/50 hover:text-cyan-200 border-white/[0.1] text-[#d4d8e0] transition-colors"
                >
                  <Maximize2 className="w-3 h-3" />
                  <span className="hidden sm:inline">{isEs ? 'Pantalla completa' : 'Fullscreen'}</span>
                </button>
              )}
              <span className="ml-1 font-mono text-[10px] text-[#d4d8e0] tabular-nums">
                <strong className="text-[#ff9d52]">{bpm ? Math.round(bpm) : '--'} BPM</strong>
                <span className="text-[#6f7684] mx-1">·</span>
                <span className="text-[#7dd3fc]">
                  {isEs ? 'Compás' : 'Bar'} {bar}.{beat}
                </span>
              </span>
              <span
                ref={transientBadgeRef}
                className="px-1.5 py-0.5 rounded font-mono font-bold text-[9px] uppercase tracking-wider transition-opacity"
                style={{ opacity: 0.22, backgroundColor: 'rgba(255,255,255,0.08)', color: '#9ea4b2' }}
              >
                {isEs ? 'HIT' : 'HIT'}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[10px] font-mono text-[#c4c9d4]">
              <button
                type="button"
                onClick={onTogglePeakOverlay}
                aria-pressed={peakOverlayEnabled}
                className={`h-6 px-2.5 rounded font-sans font-bold border transition-colors ${
                  peakOverlayEnabled
                    ? 'bg-amber-500/20 border-amber-400/60 text-amber-200'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#c4c9d4]'
                }`}
              >
                {isEs ? 'Buscador de picos' : 'Peak Finder'}: {peakOverlayEnabled ? 'ON' : 'OFF'}
              </button>
              {peakOverlayEnabled && (
                <label className="inline-flex items-center gap-1.5">
                  <span>{isEs ? 'Umbral' : 'Threshold'}</span>
                  <input
                    type="range"
                    min={0.5}
                    max={0.95}
                    step={0.02}
                    value={peakSensitivity}
                    onChange={(e) => onChangePeakSensitivity(Number(e.target.value))}
                    className="w-20 accent-amber-400 h-1.5 cursor-pointer"
                  />
                  <span className="text-amber-300">{Math.round(peakSensitivity * 100)}%</span>
                </label>
              )}
            </div>
          </div>

          {fftMode === 'spectral' ? (
            <SpectralUnitAnalyzer
              isEs={isEs}
              isPlaying={isPlaying}
              withinTrackSec={withinTrackSec}
              bpm={bpm}
              isFullscreen={spectralFullscreen}
              onToggleFullscreen={() => setSpectralFullscreen((v) => !v)}
            />
          ) : (
            <canvas
              ref={fftCanvasRef}
              className="w-full h-[88px] rounded-lg border border-white/[0.08] block"
            />
          )}

          {/* Live Low / Mid / High & Peak dBFS Meters (updated directly via refs at 60fps) */}
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-[9.5px] font-mono text-[#9ea4b2]">
            <div className="flex items-center gap-2">
              <span className="w-12 shrink-0 uppercase">{isEs ? 'Graves' : 'Low'}</span>
              <div className="flex-1 h-2 rounded bg-white/[0.06] overflow-hidden">
                <div ref={lowBarRef} className="h-full bg-[#ff6b00] transition-[width] duration-75" style={{ width: '0%' }} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-12 shrink-0 uppercase">{isEs ? 'Medios' : 'Mid'}</span>
              <div className="flex-1 h-2 rounded bg-white/[0.06] overflow-hidden">
                <div ref={midBarRef} className="h-full bg-[#fbbf24] transition-[width] duration-75" style={{ width: '0%' }} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-12 shrink-0 uppercase">{isEs ? 'Agudos' : 'High'}</span>
              <div className="flex-1 h-2 rounded bg-white/[0.06] overflow-hidden">
                <div ref={highBarRef} className="h-full bg-[#38bdf8] transition-[width] duration-75" style={{ width: '0%' }} />
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span className="w-9 shrink-0 uppercase">{isEs ? 'Pico' : 'Peak'}</span>
              <div className="relative flex-1 h-2 rounded bg-white/[0.06] overflow-hidden">
                <div ref={peakBarRef} className="h-full bg-gradient-to-r from-emerald-400 via-amber-400 to-red-500 transition-[width] duration-75" style={{ width: '0%' }} />
                <div ref={peakHoldRef} className="absolute top-0 bottom-0 w-[2px] bg-white" style={{ left: '0%' }} />
              </div>
              <span ref={peakDbTextRef} className="w-12 text-right tabular-nums text-emerald-400">-∞ dB</span>
              <span ref={clipBadgeRef} className="px-1 rounded bg-red-500/80 text-white font-bold text-[8.5px]" style={{ opacity: 0.2 }}>CLIP</span>
            </div>
          </div>
        </div>
      )}

      {/* Instant Synthesized SFX Sampler Panel with Per-Pad Volume, Stop & Limiter */}
      {activeTab === 'sfx' && (
        <div className="px-4 py-3 bg-[#090a0f] border-t border-white/[0.07] space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-[10px] font-bold uppercase tracking-wider text-[#9ea4b2]">
                {isEs ? 'Sampler DJ local (limitador anti-clip activo)' : 'Local DJ Sampler (limiter active)'}
              </span>
              <button
                type="button"
                onClick={handleStopAllPads}
                disabled={playingPads.length === 0}
                className="h-6 px-2.5 rounded bg-red-500/20 hover:bg-red-500 hover:text-white disabled:opacity-35 border border-red-400/40 text-[10px] font-bold text-red-200 inline-flex items-center gap-1 transition-colors"
              >
                <Square className="w-2.5 h-2.5 fill-current" />
                <span>{isEs ? 'Parar todo' : 'Stop all'}</span>
              </button>
            </div>
            <label className="inline-flex items-center gap-2 text-[10px] font-mono text-[#c4c9d4]">
              <Volume2 className="w-3.5 h-3.5 text-purple-300" />
              <span className="text-[9.5px] text-[#8e95a3]">MASTER</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={fx.sfxVolume}
                onChange={(e) => onUpdateFx({ sfxVolume: Number(e.target.value) })}
                aria-label={isEs ? 'Volumen maestro de efectos' : 'Master SFX volume'}
                className="w-24 accent-purple-400 h-1.5 cursor-pointer"
              />
              <span className="w-8 text-right tabular-nums">{Math.round(fx.sfxVolume * 100)}%</span>
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
            {SFX_PADS.map((pad) => {
              const padVol = fx.sfxPadVolumes?.[pad.id] ?? 0.85;
              const isSounding = playingPads.includes(pad.id);
              return (
                <div key={pad.id} className="space-y-1">
                  <div className="flex items-stretch gap-1">
                    <button
                      type="button"
                      onClick={() => handlePadClick(pad.id)}
                      className={`flex-1 h-9 px-2 rounded-lg bg-[#14161e] border text-[10.5px] font-bold text-white transition-all active:scale-95 truncate ${
                        pad.accent
                      } ${activePad === pad.id || isSounding ? 'ring-1 ring-white/60' : ''}`}
                    >
                      {isEs ? pad.es : pad.en}
                    </button>
                    {isSounding && (
                      <button
                        type="button"
                        onClick={() => handleStopPad(pad.id)}
                        aria-label={isEs ? `Parar ${pad.es}` : `Stop ${pad.en}`}
                        className="w-6 rounded-lg bg-red-500/25 hover:bg-red-500 text-red-200 hover:text-white border border-red-400/40 flex items-center justify-center shrink-0"
                      >
                        <Square className="w-2.5 h-2.5 fill-current" />
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-1 px-0.5">
                    <input
                      type="range"
                      min={0}
                      max={1}
                      step={0.05}
                      value={padVol}
                      aria-label={isEs ? `Volumen de ${pad.es}` : `${pad.en} volume`}
                      onChange={(e) => {
                        const next = audioFxEngine.updateSfxPadVolume(pad.id, Number(e.target.value));
                        onUpdateFx({ sfxPadVolumes: next.sfxPadVolumes });
                      }}
                      className="w-full accent-purple-400 h-1 cursor-pointer"
                    />
                    <span className="text-[8.5px] font-mono text-[#8e95a3] w-6 text-right tabular-nums">
                      {Math.round(padVol * 100)}
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
