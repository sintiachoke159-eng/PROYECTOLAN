import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Crosshair, Maximize2, Minimize2, Minus, Plus } from 'lucide-react';
import { audioFxEngine } from '../services/audioFxEngine';

export type SpectralThemeId = 0 | 1 | 2; // 0 = Night, 1 = Day, 2 = Amber

interface SpectralUnitAnalyzerProps {
  isEs: boolean;
  isPlaying: boolean;
  withinTrackSec: number;
  bpm?: number | null;
  isFullscreen: boolean;
  onToggleFullscreen: () => void;
}

interface SpectralPalette {
  name: string;
  bg: string;
  bgRgb: [number, number, number];
  topBar: string;
  topBarText: string;
  barAccent: string;
  barAccent2: string;
  grid: string;
  gridRgb: [number, number, number];
  turq: string;
  turqRgb: [number, number, number];
  turqDim: string;
  turqDimRgb: [number, number, number];
  blueShad: [number, number, number];
  lemon: string;
  lemonRgb: [number, number, number];
  clip: string;
  text: string;
  textDim: string;
}

const DEF_SCROLL_SPD = 2.0;
const MIN_SPD = 1.0;
const MAX_SPD = 8.0;
const SPD_STEP = 0.5;
const MIN_POW = 0.8;
const MAX_POW = 3.0;
const DEF_POW = 1.8;
const FFT_BAR_COUNT = 48;
const FFT_BAR_GAP = 0.24;
const RAD_BAR_COUNT = 36;
const RAD_BAR_GAP = 0.28;
const HIST_W = 512;
const SPEC_H = 224;
const BEAT_H = 48;
const WAVE_H = 128;

function rgb(r: number, g: number, b: number): string {
  return `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
}

function rgbArr(r: number, g: number, b: number): [number, number, number] {
  return [Math.round(r * 255), Math.round(g * 255), Math.round(b * 255)];
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}

function mix3(a: [number, number, number], b: [number, number, number], t: number): [number, number, number] {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

// Palettes matching the original SPECTRAL UNIT GLSL shader
const PALETTES: Record<SpectralThemeId, SpectralPalette> = {
  0: {
    name: 'NIGHT',
    bg: rgb(0.008, 0.014, 0.022),
    bgRgb: rgbArr(0.008, 0.014, 0.022),
    topBar: rgb(0.045, 0.24, 0.31),
    topBarText: rgb(0.88, 0.98, 0.96),
    barAccent: rgb(0.96, 0.94, 0.32),
    barAccent2: rgb(0.24, 0.96, 0.88),
    grid: rgb(0.08, 0.32, 0.38),
    gridRgb: rgbArr(0.08, 0.32, 0.38),
    turq: rgb(0.14, 0.92, 0.85),
    turqRgb: rgbArr(0.14, 0.92, 0.85),
    turqDim: rgb(0.04, 0.48, 0.52),
    turqDimRgb: rgbArr(0.04, 0.48, 0.52),
    blueShad: rgbArr(0.025, 0.16, 0.34),
    lemon: rgb(0.94, 0.95, 0.34),
    lemonRgb: rgbArr(0.94, 0.95, 0.34),
    clip: rgb(0.96, 0.32, 0.24),
    text: rgb(0.76, 0.94, 0.92),
    textDim: rgb(0.38, 0.64, 0.68),
  },
  1: {
    name: 'DAY',
    bg: rgb(0.92, 0.95, 0.97),
    bgRgb: rgbArr(0.92, 0.95, 0.97),
    topBar: rgb(0.08, 0.34, 0.42),
    topBarText: rgb(0.96, 0.99, 1.0),
    barAccent: rgb(1.0, 0.86, 0.28),
    barAccent2: rgb(0.42, 0.96, 0.9),
    grid: rgb(0.74, 0.82, 0.86),
    gridRgb: rgbArr(0.74, 0.82, 0.86),
    turq: rgb(0.0, 0.48, 0.54),
    turqRgb: rgbArr(0.0, 0.48, 0.54),
    turqDim: rgb(0.24, 0.64, 0.68),
    turqDimRgb: rgbArr(0.24, 0.64, 0.68),
    blueShad: rgbArr(0.14, 0.34, 0.52),
    lemon: rgb(0.86, 0.42, 0.0),
    lemonRgb: rgbArr(0.86, 0.42, 0.0),
    clip: rgb(0.88, 0.14, 0.12),
    text: rgb(0.06, 0.2, 0.26),
    textDim: rgb(0.3, 0.46, 0.52),
  },
  2: {
    name: 'AMBER',
    bg: rgb(0.032, 0.016, 0.038),
    bgRgb: rgbArr(0.032, 0.016, 0.038),
    topBar: rgb(0.28, 0.105, 0.21),
    topBarText: rgb(0.95, 0.88, 0.84),
    barAccent: rgb(0.98, 0.8, 0.42),
    barAccent2: rgb(0.94, 0.54, 0.48),
    grid: rgb(0.19, 0.095, 0.175),
    gridRgb: rgbArr(0.19, 0.095, 0.175),
    turq: rgb(0.91, 0.52, 0.26),
    turqRgb: rgbArr(0.91, 0.52, 0.26),
    turqDim: rgb(0.52, 0.19, 0.32),
    turqDimRgb: rgbArr(0.52, 0.19, 0.32),
    blueShad: rgbArr(0.18, 0.055, 0.24),
    lemon: rgb(0.97, 0.85, 0.52),
    lemonRgb: rgbArr(0.97, 0.85, 0.52),
    clip: rgb(0.96, 0.26, 0.32),
    text: rgb(0.93, 0.81, 0.72),
    textDim: rgb(0.58, 0.39, 0.46),
  },
};

function buildSpecLut(themeId: SpectralThemeId): Uint8ClampedArray {
  const pal = PALETTES[themeId];
  const lut = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i += 1) {
    const v = i / 255;
    let c: [number, number, number];
    if (themeId === 1) {
      c = mix3(rgbArr(0.88, 0.93, 0.96), rgbArr(0.12, 0.62, 0.68), smoothstep(0.0, 0.35, v));
      c = mix3(c, rgbArr(0.05, 0.24, 0.52), smoothstep(0.3, 0.68, v));
      c = mix3(c, rgbArr(0.92, 0.42, 0.02), smoothstep(0.65, 1.0, v));
    } else if (themeId === 2) {
      c = mix3(pal.bgRgb, rgbArr(0.24, 0.07, 0.3), smoothstep(0.0, 0.26, v));
      c = mix3(c, rgbArr(0.62, 0.16, 0.32), smoothstep(0.22, 0.54, v));
      c = mix3(c, rgbArr(0.91, 0.5, 0.22), smoothstep(0.5, 0.82, v));
      c = mix3(c, rgbArr(0.98, 0.88, 0.58), smoothstep(0.78, 1.0, v));
    } else {
      c = mix3(pal.bgRgb, pal.blueShad, smoothstep(0.0, 0.28, v));
      c = mix3(c, pal.turqDimRgb, smoothstep(0.22, 0.6, v));
      c = mix3(c, pal.turqRgb, smoothstep(0.55, 0.85, v));
      c = mix3(c, pal.lemonRgb, smoothstep(0.82, 1.0, v));
    }
    lut[i * 3] = Math.round(c[0]);
    lut[i * 3 + 1] = Math.round(c[1]);
    lut[i * 3 + 2] = Math.round(c[2]);
  }
  return lut;
}

const SPEC_LUTS: Record<SpectralThemeId, Uint8ClampedArray> = {
  0: buildSpecLut(0),
  1: buildSpecLut(1),
  2: buildSpecLut(2),
};

// Fast polynomial frequency curve matching shader warpFreq()
function warpFreq(x: number): number {
  const c = clamp01(x);
  return c * (0.38 + (1 - 0.38) * Math.sqrt(c));
}

function sampleFreqLinear(arr: Uint8Array, u: number): number {
  const maxIdx = arr.length - 1;
  if (maxIdx <= 0) return 0;
  const f = clamp01(u) * maxIdx;
  const i0 = Math.floor(f);
  const i1 = Math.min(maxIdx, i0 + 1);
  const frac = f - i0;
  return (arr[i0] * (1 - frac) + arr[i1] * frac) / 255;
}

function formatTimecode(sec: number): string {
  const safe = Math.max(0, Number.isFinite(sec) ? sec : 0);
  const totalCs = Math.floor(safe * 100);
  const mins = Math.floor(totalCs / 6000) % 100;
  const s = Math.floor(totalCs / 100) % 60;
  const cs = totalCs % 100;
  return `${String(mins).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function createOffscreen(w: number, h: number): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

interface SpectralHistory {
  specCanvas: HTMLCanvasElement;
  specCtx: CanvasRenderingContext2D;
  waveCanvas: HTMLCanvasElement;
  waveCtx: CanvasRenderingContext2D;
  beatCanvas: HTMLCanvasElement;
  beatCtx: CanvasRenderingContext2D;
  echoCanvas: HTMLCanvasElement;
  echoCtx: CanvasRenderingContext2D;
  phaseCanvas: HTMLCanvasElement;
  phaseCtx: CanvasRenderingContext2D;
  colImg: ImageData;
  // Raw history ring/arrays so theme changes re-color cleanly without blacking out
  specCols: Float32Array; // HIST_W * SPEC_H (normalized 0..1)
  wavePeakHist: Float32Array; // HIST_W
  waveRmsHist: Float32Array; // HIST_W
  beatLoHist: Float32Array; // HIST_W
  beatMdHist: Float32Array; // HIST_W
  beatHiHist: Float32Array; // HIST_W
  writeCol: number;
  scrollAccum: number;
  gridTick: number;
  // FFT bar decay & peak-hold state
  barDecay: Float32Array;
  barPeak: Float32Array;
  barPeakVel: Float32Array;
  // Transient & real-time BPM detector state
  prevFluxLo: number;
  prevFluxMd: number;
  prevFluxHi: number;
  kickLevel: number;
  beatPulse: number;
  lastBeatMs: number;
  beatIntervals: number[];
  detectedBpm: number;
  // Master meter ballistics
  pkHoldNorm: number;
  pkHoldAtMs: number;
  clipTimer: number;
  smoothRmsNorm: number;
  lastThemeId: SpectralThemeId;
  lastPow: number;
}

function initHistory(): SpectralHistory {
  const specCanvas = createOffscreen(HIST_W, SPEC_H);
  const waveCanvas = createOffscreen(HIST_W, WAVE_H);
  const beatCanvas = createOffscreen(HIST_W, BEAT_H);
  const echoCanvas = createOffscreen(420, 180);
  const phaseCanvas = createOffscreen(260, 260);
  const specCtx = specCanvas.getContext('2d')!;
  const waveCtx = waveCanvas.getContext('2d')!;
  const beatCtx = beatCanvas.getContext('2d')!;
  const echoCtx = echoCanvas.getContext('2d')!;
  const phaseCtx = phaseCanvas.getContext('2d')!;
  return {
    specCanvas,
    specCtx,
    waveCanvas,
    waveCtx,
    beatCanvas,
    beatCtx,
    echoCanvas,
    echoCtx,
    phaseCanvas,
    phaseCtx,
    colImg: specCtx.createImageData(1, SPEC_H),
    specCols: new Float32Array(HIST_W * SPEC_H),
    wavePeakHist: new Float32Array(HIST_W),
    waveRmsHist: new Float32Array(HIST_W),
    beatLoHist: new Float32Array(HIST_W),
    beatMdHist: new Float32Array(HIST_W),
    beatHiHist: new Float32Array(HIST_W),
    writeCol: 0,
    scrollAccum: 0,
    gridTick: 0,
    barDecay: new Float32Array(FFT_BAR_COUNT),
    barPeak: new Float32Array(FFT_BAR_COUNT),
    barPeakVel: new Float32Array(FFT_BAR_COUNT),
    prevFluxLo: 0,
    prevFluxMd: 0,
    prevFluxHi: 0,
    kickLevel: 0,
    beatPulse: 0,
    lastBeatMs: 0,
    beatIntervals: [],
    detectedBpm: 0,
    pkHoldNorm: 0,
    pkHoldAtMs: 0,
    clipTimer: 0,
    smoothRmsNorm: 0,
    lastThemeId: 0,
    lastPow: DEF_POW,
  };
}

function redrawSpecCanvasFromRaw(h: SpectralHistory, themeId: SpectralThemeId): void {
  const lut = SPEC_LUTS[themeId];
  const img = h.specCtx.createImageData(HIST_W, SPEC_H);
  const d = img.data;
  for (let x = 0; x < HIST_W; x += 1) {
    const colIdx = (h.writeCol + x) % HIST_W;
    const base = colIdx * SPEC_H;
    for (let y = 0; y < SPEC_H; y += 1) {
      const val = h.specCols[base + y];
      const li = Math.min(255, Math.max(0, Math.round(val * 255))) * 3;
      const py = SPEC_H - 1 - y;
      const di = (py * HIST_W + x) * 4;
      d[di] = lut[li];
      d[di + 1] = lut[li + 1];
      d[di + 2] = lut[li + 2];
      d[di + 3] = 255;
    }
  }
  h.specCtx.putImageData(img, 0, 0);
}

export const SpectralUnitAnalyzer: React.FC<SpectralUnitAnalyzerProps> = ({
  isEs,
  isPlaying,
  withinTrackSec,
  bpm,
  isFullscreen,
  onToggleFullscreen,
}) => {
  const [themeId, setThemeId] = useState<SpectralThemeId>(0);
  const [scrollSpeed, setScrollSpeed] = useState<number>(DEF_SCROLL_SPD);
  const [freqPow, setFreqPow] = useState<number>(DEF_POW);
  const [syncLine, setSyncLine] = useState<boolean>(true);
  const [resolutionText, setResolutionText] = useState<string>('');

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const historyRef = useRef<SpectralHistory | null>(null);
  const themeRef = useRef<SpectralThemeId>(themeId);
  const scrollRef = useRef<number>(scrollSpeed);
  const powRef = useRef<number>(freqPow);
  const syncRef = useRef<boolean>(syncLine);
  const isPlayingRef = useRef<boolean>(isPlaying);
  const bpmRef = useRef<number | null | undefined>(bpm);
  const timeRef = useRef<number>(withinTrackSec);
  const mouseXRef = useRef<number>(-1);
  const draggingPowRef = useRef<boolean>(false);
  const specPlotRectRef = useRef<{ x: number; y: number; w: number; h: number }>({ x: 0, y: 0, w: 1, h: 1 });
  const wakeRenderRef = useRef<(() => void) | null>(null);

  // DOM refs for top/bottom bar live telemetry (zero React re-renders per frame!)
  const bpmTextRef = useRef<HTMLSpanElement | null>(null);
  const timeTextRef = useRef<HTMLSpanElement | null>(null);
  const peakTextRef = useRef<HTMLSpanElement | null>(null);
  const rmsTextRef = useRef<HTMLSpanElement | null>(null);
  const corrTextRef = useRef<HTMLSpanElement | null>(null);
  const srTextRef = useRef<HTMLSpanElement | null>(null);

  themeRef.current = themeId;
  scrollRef.current = scrollSpeed;
  powRef.current = freqPow;
  syncRef.current = syncLine;
  isPlayingRef.current = isPlaying;
  bpmRef.current = bpm;
  timeRef.current = withinTrackSec;

  useEffect(() => {
    wakeRenderRef.current?.();
  }, [isPlaying, themeId, scrollSpeed, freqPow, syncLine, bpm, withinTrackSec]);

  const cycleTheme = useCallback(() => {
    setThemeId((prev) => ((prev + 1) % 3) as SpectralThemeId);
  }, []);

  const stepScroll = useCallback((delta: number) => {
    setScrollSpeed((prev) => Math.max(MIN_SPD, Math.min(MAX_SPD, Number((prev + delta).toFixed(1)))));
  }, []);

  // Keyboard shortcuts while fullscreen (Esc exits, T cycles theme, arrows adjust scroll)
  useEffect(() => {
    if (!isFullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onToggleFullscreen();
      } else if (e.key === 't' || e.key === 'T') {
        cycleTheme();
      } else if (e.key === 'ArrowRight') {
        stepScroll(SPD_STEP);
      } else if (e.key === 'ArrowLeft') {
        stepScroll(-SPD_STEP);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
    };
  }, [cycleTheme, isFullscreen, onToggleFullscreen, stepScroll]);

  // Main 60fps real-audio rendering loop
  useEffect(() => {
    if (!historyRef.current) {
      historyRef.current = initHistory();
    }
    const h = historyRef.current;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let raf = 0;
    let lastResStr = '';
    let lastFrameTime = performance.now();

    const updatePowFromClientY = (clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      const sy = clientY - rect.top;
      const pr = specPlotRectRef.current;
      if (pr.h <= 4) return;
      const normY = clamp01((pr.y + pr.h - sy) / pr.h);
      const next = Number((MIN_POW + (MAX_POW - MIN_POW) * normY).toFixed(2));
      setFreqPow(next);
    };

    const onPointerDown = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const pr = specPlotRectRef.current;
      if (x >= pr.x && x <= pr.x + pr.w + 20 && y >= pr.y && y <= pr.y + pr.h) {
        draggingPowRef.current = true;
        canvas.setPointerCapture?.(e.pointerId);
        updatePowFromClientY(e.clientY);
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      mouseXRef.current = e.clientX - rect.left;
      if (draggingPowRef.current) {
        updatePowFromClientY(e.clientY);
      }
    };
    const onPointerUp = (e: PointerEvent) => {
      if (draggingPowRef.current) {
        draggingPowRef.current = false;
        canvas.releasePointerCapture?.(e.pointerId);
      }
    };
    const onPointerLeave = () => {
      mouseXRef.current = -1;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey) {
        e.preventDefault();
        stepScroll(e.deltaY < 0 ? SPD_STEP : -SPD_STEP);
      }
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    let isDisposed = false;
    let isInViewport = true;

    const scheduleRender = () => {
      if (isDisposed || raf !== 0 || document.hidden || !isInViewport) return;
      lastFrameTime = performance.now();
      raf = window.requestAnimationFrame(render);
    };

    const render = (nowPerf: number) => {
      raf = 0;
      if (isDisposed || document.hidden || !isInViewport) return;
      const dt = Math.min(0.08, Math.max(0.001, (nowPerf - lastFrameTime) / 1000));
      lastFrameTime = nowPerf;

      const curTheme = themeRef.current;
      const pal = PALETTES[curTheme];
      const lut = SPEC_LUTS[curTheme];
      const curPow = powRef.current;
      const curSpd = scrollRef.current;

      if (h.lastThemeId !== curTheme) {
        h.lastThemeId = curTheme;
        redrawSpecCanvasFromRaw(h, curTheme);
        h.echoCtx.clearRect(0, 0, h.echoCanvas.width, h.echoCanvas.height);
        h.phaseCtx.clearRect(0, 0, h.phaseCanvas.width, h.phaseCanvas.height);
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const W = Math.max(320, Math.round(canvas.clientWidth || 640));
      const H = Math.max(260, Math.round(canvas.clientHeight || 360));
      const targetW = Math.round(W * dpr);
      const targetH = Math.round(H * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      const resStr = `${W}×${H}`;
      if (resStr !== lastResStr) {
        lastResStr = resStr;
        setResolutionText(resStr);
      }

      // === READ REAL TRUE-STEREO AUDIO DATA ===
      const frame = audioFxEngine.readStereoSpectralData();
      const hasLiveAudio = frame.active;
      const freqL = frame.freqL;
      const freqR = frame.freqR;
      const waveL = frame.waveL;
      const waveR = frame.waveR;

      // Compute band flux for real transient beat/click detector
      let energyLo = 0;
      let energyMd = 0;
      let energyHi = 0;
      const len = freqL.length;
      const loEnd = Math.max(2, Math.floor(len * 0.055)); // ~0..1.2kHz focus
      const mdEnd = Math.max(loEnd + 2, Math.floor(len * 0.22));
      if (hasLiveAudio) {
        for (let i = 0; i < loEnd; i += 1) energyLo += (freqL[i] + freqR[i]) * 0.5;
        energyLo /= loEnd * 255;
        for (let i = loEnd; i < mdEnd; i += 1) energyMd += (freqL[i] + freqR[i]) * 0.5;
        energyMd /= (mdEnd - loEnd) * 255;
        for (let i = mdEnd; i < len; i += 1) energyHi += (freqL[i] + freqR[i]) * 0.5;
        energyHi /= Math.max(1, len - mdEnd) * 255;
      }
      const fluxLo = Math.max(0, energyLo - h.prevFluxLo);
      const fluxMd = Math.max(0, energyMd - h.prevFluxMd);
      const fluxHi = Math.max(0, energyHi - h.prevFluxHi);
      h.prevFluxLo = h.prevFluxLo * 0.65 + energyLo * 0.35;
      h.prevFluxMd = h.prevFluxMd * 0.65 + energyMd * 0.35;
      h.prevFluxHi = h.prevFluxHi * 0.65 + energyHi * 0.35;

      const hitLo = hasLiveAudio ? clamp01(fluxLo * 6.5) : 0;
      const hitMd = hasLiveAudio ? clamp01(fluxMd * 7.2) : 0;
      const hitHi = hasLiveAudio ? clamp01(fluxHi * 8.0) : 0;

      h.kickLevel = Math.max(hitLo, h.kickLevel * Math.pow(0.08, dt));
      if (hitLo > 0.45 && energyLo > 0.22 && nowPerf - h.lastBeatMs > 260) {
        const interval = nowPerf - h.lastBeatMs;
        h.lastBeatMs = nowPerf;
        h.beatPulse = 1.0;
        if (interval >= 300 && interval <= 1150) {
          h.beatIntervals.push(interval);
          if (h.beatIntervals.length > 8) h.beatIntervals.shift();
          const avg = h.beatIntervals.reduce((a, b) => a + b, 0) / h.beatIntervals.length;
          h.detectedBpm = Math.round(60000 / avg);
        }
      } else {
        h.beatPulse = Math.max(0, h.beatPulse * Math.pow(0.04, dt));
      }

      // Master dBFS meter ballistics
      const instPkNorm = hasLiveAudio ? clamp01((frame.peakDb + 60) / 60) : 0;
      const instRmsNorm = hasLiveAudio ? clamp01((frame.rmsDb + 60) / 60) : 0;
      h.smoothRmsNorm = h.smoothRmsNorm * 0.78 + instRmsNorm * 0.22;
      if (instPkNorm >= h.pkHoldNorm || nowPerf - h.pkHoldAtMs > 1250) {
        h.pkHoldNorm = instPkNorm;
        h.pkHoldAtMs = nowPerf;
      } else {
        h.pkHoldNorm = Math.max(instPkNorm, h.pkHoldNorm - dt * 0.22);
      }
      if (hasLiveAudio && frame.isClipping) {
        h.clipTimer = 1.0;
      } else {
        h.clipTimer = Math.max(0, h.clipTimer - dt * 1.4);
      }

      // Advance scrolling spectrogram / waveform / beat histories ONLY when playing or audio active
      const shouldScroll = hasLiveAudio && (isPlayingRef.current || frame.rms > 0.0015);
      if (shouldScroll) {
        h.scrollAccum += curSpd * dt * 60 * 0.55;
        const steps = Math.min(6, Math.floor(h.scrollAccum));
        if (steps > 0) {
          h.scrollAccum -= steps;
          // Shift offscreen spectrogram canvas left
          h.specCtx.drawImage(h.specCanvas, -steps, 0);
          const colData = h.colImg.data;
          for (let s = 0; s < steps; s += 1) {
            const wCol = h.writeCol;
            const rawBase = wCol * SPEC_H;
            for (let y = 0; y < SPEC_H; y += 1) {
              const yNorm = y / (SPEC_H - 1);
              const fU = Math.pow(yNorm, curPow);
              const magL = sampleFreqLinear(freqL, fU);
              const magR = sampleFreqLinear(freqR, fU);
              const mag = Math.min(1, Math.pow(Math.max(magL, magR) * 1.12, 1.08));
              h.specCols[rawBase + y] = mag;
              const li = Math.min(255, Math.max(0, Math.round(mag * 255))) * 3;
              const py = SPEC_H - 1 - y;
              const di = py * 4;
              colData[di] = lut[li];
              colData[di + 1] = lut[li + 1];
              colData[di + 2] = lut[li + 2];
              colData[di + 3] = 255;
            }
            const dstX = HIST_W - steps + s;
            h.specCtx.putImageData(h.colImg, dstX, 0);

            // Subtle vertical scrolling sync grid tick baked cleanly into history index
            h.wavePeakHist[wCol] = clamp01(frame.peak * 1.15);
            h.waveRmsHist[wCol] = clamp01(frame.rms * 1.85);
            h.beatLoHist[wCol] = hitLo;
            h.beatMdHist[wCol] = hitMd;
            h.beatHiHist[wCol] = hitHi;

            h.writeCol = (wCol + 1) % HIST_W;
            h.gridTick += 1;
          }
        }
      }

      // === LAYOUT GEOMETRY (exact 62% / 38% 6-module split from getLayout(R)) ===
      const pad = Math.max(6, Math.min(12, Math.round(W * 0.01)));
      const gap = Math.max(6, Math.min(12, Math.round(W * 0.01)));
      const headH = isFullscreen ? 18 : 15;
      const axisL = isFullscreen ? 38 : 34;
      const cbW = isFullscreen ? 44 : 38;
      const compact = H < 420;
      const fontTitle = compact ? '700 10px ui-monospace, SFMono-Regular, Menlo, monospace' : '700 11.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const fontAxis = compact ? '600 8.5px ui-monospace, SFMono-Regular, Menlo, monospace' : '600 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      const fontSmall = compact ? '700 7.5px ui-monospace, SFMono-Regular, Menlo, monospace' : '700 8.5px ui-monospace, SFMono-Regular, Menlo, monospace';

      const splitX = Math.round(W * 0.62);
      const col1L = pad;
      const col1R = splitX;
      const col2L = splitX + gap;
      const col2R = W - pad;

      const workTop = pad;
      const workBot = H - pad;
      const workH = workBot - workTop;

      // Left column: L1 (33%), L2 (16%), L3 (rest ~51%)
      const l1H = Math.round(workH * 0.32);
      const l2H = Math.round(workH * 0.16);
      const l1Y = workTop;
      const l2Y = l1Y + l1H + gap;
      const l3Y = l2Y + l2H + gap;
      const l3H = Math.max(40, workBot - l3Y);

      const leftPlotX = col1L + axisL;
      const leftPlotW = Math.max(40, col1R - cbW - leftPlotX);

      const wPlot = { x: leftPlotX, y: l1Y + headH, w: leftPlotW, h: Math.max(24, l1H - headH - 6) };
      const bPlot = { x: leftPlotX, y: l2Y + headH, w: leftPlotW, h: Math.max(18, l2H - headH - 4) };
      const sPlot = { x: leftPlotX, y: l3Y + headH, w: leftPlotW, h: Math.max(30, l3H - headH - 6) };
      specPlotRectRef.current = sPlot;

      // Right column: R1 (26%), R2 (27%), R3 (rest ~47%)
      const r1H = Math.round(workH * 0.25);
      const r2H = Math.round(workH * 0.27);
      const r1Y = workTop;
      const r2Y = r1Y + r1H + gap;
      const r3Y = r2Y + r2H + gap;
      const r3H = Math.max(40, workBot - r3Y);

      const rightAxisL = 32;
      const iwPlot = { x: col2L + rightAxisL, y: r1Y + headH, w: Math.max(40, col2R - (col2L + rightAxisL) - 6), h: Math.max(22, r1H - headH - 6) };
      const spPlot = { x: col2L + rightAxisL, y: r2Y + headH, w: Math.max(40, col2R - (col2L + rightAxisL) - 6), h: Math.max(22, r2H - headH - 14) };
      const phPlot = { x: col2L + rightAxisL, y: r3Y + headH, w: Math.max(40, col2R - (col2L + rightAxisL) - 6), h: Math.max(32, r3H - headH - 6) };

      // Begin frame draw
      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.fillStyle = pal.bg;
      ctx.fillRect(0, 0, W, H);

      const gridAlpha = curTheme === 1 ? 0.55 : 0.45;
      const strokeLine = (x1: number, y1: number, x2: number, y2: number, color: string, alpha = 1, lw = 1) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = color;
        ctx.lineWidth = lw;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
        ctx.restore();
      };

      // Subtle vertical column divider
      strokeLine(splitX + gap * 0.5, workTop, splitX + gap * 0.5, workBot, pal.grid, 0.35);

      // =========================================================
      // L1: AUDIO TIMEBASE (Waveform Envelope + RMS + dBFS Meter)
      // =========================================================
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('AUDIO TIMEBASE', col1L + 2, l1Y + 1);
      ctx.fillStyle = pal.text;
      ctx.textAlign = 'right';
      ctx.fillText(formatTimecode(timeRef.current), wPlot.x + wPlot.w, l1Y + 1);

      // Axis labels + horizontal grid
      ctx.font = fontAxis;
      ctx.textBaseline = 'middle';
      for (const v of [0.6, 0.4, 0.2, 0.0, -0.2, -0.4, -0.6]) {
        const y = wPlot.y + (0.5 - (v / 1.2) * 0.84) * wPlot.h;
        if (Math.abs(v) === 0.4) continue;
        ctx.fillStyle = pal.textDim;
        ctx.textAlign = 'right';
        ctx.fillText(v.toFixed(1), wPlot.x - 5, y);
        strokeLine(wPlot.x, y, wPlot.x + wPlot.w, y, pal.grid, v === 0 ? 0.65 : 0.24);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.fillText('AMP', col1L + 3, wPlot.y + wPlot.h + 2);

      // Waveform envelope + RMS bars from real history ring
      ctx.save();
      ctx.beginPath();
      ctx.rect(wPlot.x, wPlot.y, wPlot.w, wPlot.h);
      ctx.clip();
      const midY = wPlot.y + wPlot.h * 0.5;
      const halfH = wPlot.h * 0.46;
      const stepPx = Math.max(1, Math.floor(wPlot.w / 220));
      const numCols = Math.ceil(wPlot.w / stepPx);
      const visibleHist = Math.min(HIST_W, Math.max(140, Math.round(wPlot.w * 0.85)));

      // Peak envelope
      ctx.fillStyle = pal.turqDim;
      ctx.globalAlpha = 0.68;
      for (let i = 0; i < numCols; i += 1) {
        const age = numCols - 1 - i;
        const back = Math.floor((age / numCols) * visibleHist);
        const idx = (h.writeCol - 1 - back + HIST_W * 2) % HIST_W;
        const pk = h.wavePeakHist[idx];
        if (pk < 0.005) continue;
        const hh = Math.max(1, pk * halfH);
        ctx.fillRect(wPlot.x + i * stepPx, midY - hh, stepPx, hh * 2);
      }
      // RMS inner core
      ctx.globalAlpha = 0.96;
      for (let i = 0; i < numCols; i += 1) {
        const age = numCols - 1 - i;
        const back = Math.floor((age / numCols) * visibleHist);
        const idx = (h.writeCol - 1 - back + HIST_W * 2) % HIST_W;
        const rms = h.waveRmsHist[idx];
        if (rms < 0.004) continue;
        const hh = Math.max(1, rms * halfH);
        ctx.fillStyle = rms > 0.62 ? pal.lemon : pal.turq;
        ctx.fillRect(wPlot.x + i * stepPx, midY - hh, stepPx, hh * 2);
      }
      ctx.globalAlpha = 1;
      // Zero center line when silent
      strokeLine(wPlot.x, midY, wPlot.x + wPlot.w, midY, pal.turq, 0.25);
      ctx.restore();

      // Master dBFS vertical meter + clip square
      const dbX = wPlot.x + wPlot.w + 8;
      const dbW = 10;
      const clipH = 8;
      const dbY = wPlot.y + clipH + 4;
      const dbH = Math.max(16, wPlot.h - clipH - 4);
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText('dBFS', dbX - 2, wPlot.y - 2);
      ctx.fillStyle = h.clipTimer > 0.08 ? pal.clip : pal.grid;
      ctx.globalAlpha = h.clipTimer > 0.08 ? 1 : 0.45;
      ctx.fillRect(dbX, wPlot.y, dbW, clipH);
      ctx.globalAlpha = 1;

      ctx.fillStyle = pal.grid;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(dbX, dbY, dbW, dbH);
      ctx.globalAlpha = 1;

      const pkBarH = instPkNorm * dbH;
      ctx.fillStyle = pal.turqDim;
      ctx.globalAlpha = 0.78;
      ctx.fillRect(dbX, dbY + dbH - pkBarH, dbW, pkBarH);
      const rmsBarH = h.smoothRmsNorm * dbH;
      ctx.fillStyle = pal.turq;
      ctx.globalAlpha = 0.96;
      ctx.fillRect(dbX, dbY + dbH - rmsBarH, dbW, rmsBarH);
      ctx.globalAlpha = 1;
      if (h.pkHoldNorm > 0.02) {
        const holdY = dbY + dbH - h.pkHoldNorm * dbH;
        ctx.fillStyle = pal.lemon;
        ctx.fillRect(dbX, holdY - 1, dbW, 2);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      for (const dbTick of [0, -20, -40, -60]) {
        const ty = dbY + ((0 - dbTick) / 60) * dbH;
        ctx.fillText(String(dbTick), dbX + dbW + 3, ty);
      }

      // =========================================================
      // L2: BEAT / CLICK (Transient Matrix + BPM LED + TRG Meter)
      // =========================================================
      const displayBpm = bpmRef.current && bpmRef.current > 0 ? Math.round(bpmRef.current) : h.detectedBpm || 0;
      const effectivePulse = h.beatPulse;
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('BEAT / CLICK', col1L + 2, l2Y + 1);

      const sqSize = compact ? 9 : 11;
      const sqX = bPlot.x + bPlot.w - sqSize;
      const sqY = l2Y + 1;
      ctx.fillStyle = effectivePulse > 0.15 ? pal.lemon : pal.grid;
      ctx.globalAlpha = effectivePulse > 0.15 ? 0.35 + effectivePulse * 0.65 : 0.4;
      ctx.fillRect(sqX, sqY, sqSize, sqSize);
      ctx.globalAlpha = 1;
      ctx.textAlign = 'right';
      ctx.fillStyle = effectivePulse > 0.3 ? pal.lemon : pal.text;
      ctx.fillText(`${displayBpm > 0 ? String(displayBpm).padStart(3, '0') : '---'} BPM`, sqX - 6, l2Y + 1);

      // HI / MD / LO labels
      ctx.font = fontSmall;
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('HI', bPlot.x - 6, bPlot.y + bPlot.h * 0.18);
      ctx.fillText('MD', bPlot.x - 6, bPlot.y + bPlot.h * 0.5);
      ctx.fillText('LO', bPlot.x - 6, bPlot.y + bPlot.h * 0.82);

      // Horizontal band lines
      for (const r of [0.33, 0.66]) {
        strokeLine(bPlot.x, bPlot.y + bPlot.h * r, bPlot.x + bPlot.w, bPlot.y + bPlot.h * r, pal.grid, 0.32);
      }

      // Transient dot matrix
      const dotCols = Math.max(24, Math.floor(bPlot.w / 4));
      for (let i = 0; i < dotCols; i += 1) {
        const age = dotCols - 1 - i;
        const back = Math.floor((age / dotCols) * visibleHist);
        const idx = (h.writeCol - 1 - back + HIST_W * 2) % HIST_W;
        const x = bPlot.x + (i / dotCols) * bPlot.w;
        const bands = [
          { v: h.beatHiHist[idx], yPct: 0.18 },
          { v: h.beatMdHist[idx], yPct: 0.5 },
          { v: h.beatLoHist[idx], yPct: 0.82 },
        ];
        for (const b of bands) {
          if (b.v > 0.12) {
            const alpha = Math.min(1, b.v * 1.4);
            ctx.fillStyle = b.v > 0.55 ? pal.lemon : pal.turq;
            ctx.globalAlpha = alpha;
            const dotH = Math.max(2, Math.min(bPlot.h * 0.24, b.v * bPlot.h * 0.28));
            ctx.fillRect(x, bPlot.y + b.yPct * bPlot.h - dotH * 0.5, 2.5, dotH);
          }
        }
      }
      ctx.globalAlpha = 1;

      // TRG vertical kick meter
      const kpX = bPlot.x + bPlot.w + 8;
      const kpW = 10;
      ctx.fillStyle = pal.grid;
      ctx.globalAlpha = 0.25;
      ctx.fillRect(kpX, bPlot.y, kpW, bPlot.h);
      ctx.globalAlpha = 0.92;
      const kickH = h.kickLevel * bPlot.h;
      ctx.fillStyle = h.kickLevel > 0.45 ? pal.lemon : pal.turq;
      ctx.fillRect(kpX, bPlot.y + bPlot.h - kickH, kpW, kickH);
      ctx.globalAlpha = 1;
      const trigY = bPlot.y + bPlot.h * (1 - 0.45);
      ctx.fillStyle = pal.lemon;
      ctx.fillRect(kpX - 1, trigY - 1, kpW + 2, 2);
      ctx.font = fontSmall;
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('TRG', kpX + kpW + 3, bPlot.y + bPlot.h * 0.5);

      // =========================================================
      // L3: LOG SPECTROGRAM + SCALE SLIDER + COLORBAR
      // =========================================================
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('LOG SPECTROGRAM', col1L + 2, l3Y + 1);
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'right';
      ctx.fillText(`SCALE ${curPow.toFixed(1)}`, sPlot.x + sPlot.w, l3Y + 2);

      // Draw scrolling spectrogram image
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(h.specCanvas, 0, 0, HIST_W, SPEC_H, sPlot.x, sPlot.y, sPlot.w, sPlot.h);

      // Scrolling vertical + horizontal grid overlay
      ctx.save();
      ctx.beginPath();
      ctx.rect(sPlot.x, sPlot.y, sPlot.w, sPlot.h);
      ctx.clip();
      const vDivs = 8;
      const shiftPx = ((h.gridTick % (HIST_W / vDivs)) / (HIST_W / vDivs)) * (sPlot.w / vDivs);
      for (let i = 0; i <= vDivs; i += 1) {
        const gx = sPlot.x + (i / vDivs) * sPlot.w - shiftPx;
        strokeLine(gx, sPlot.y, gx, sPlot.y + sPlot.h, pal.grid, gridAlpha * 0.65);
      }
      for (let i = 1; i < 5; i += 1) {
        const gy = sPlot.y + (i / 5) * sPlot.h;
        strokeLine(sPlot.x, gy, sPlot.x + sPlot.w, gy, pal.grid, gridAlpha * 0.55);
      }
      ctx.restore();

      // Dynamic Hz labels computed from current scale power + real sampleRate
      const nyquist = (frame.sampleRate || 44100) * 0.5;
      ctx.font = fontAxis;
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      for (const hz of [512, 1024, 2048, 4096, 8192, 16384]) {
        const frac = hz / nyquist;
        if (frac <= 0 || frac >= 0.98) continue;
        const yNorm = Math.pow(frac, 1 / curPow);
        if (yNorm < 0.06 || yNorm > 0.95) continue;
        const py = sPlot.y + (1 - yNorm) * sPlot.h;
        ctx.fillText(hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 0 : 1)}k` : String(hz), sPlot.x - 5, py);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.fillText('Hz', col1L + 3, sPlot.y + sPlot.h - 4);

      // Vertical scale slider indicator next to spectrogram
      const slX = sPlot.x + sPlot.w + 3;
      const powNorm = (curPow - MIN_POW) / (MAX_POW - MIN_POW);
      const knobY = sPlot.y + (1 - powNorm) * sPlot.h;
      strokeLine(slX, sPlot.y, slX, sPlot.y + sPlot.h, pal.grid, 0.55);
      ctx.fillStyle = pal.lemon;
      ctx.fillRect(slX - 2.5, knobY - 2.5, 5, 5);

      // Colorbar + dB scale
      const cbX = sPlot.x + sPlot.w + 8;
      const cbBarW = 10;
      const cbGrad = ctx.createLinearGradient(0, sPlot.y + sPlot.h, 0, sPlot.y);
      for (const stop of [0, 0.25, 0.5, 0.75, 1]) {
        const li = Math.round(stop * 255) * 3;
        cbGrad.addColorStop(stop, `rgb(${lut[li]},${lut[li + 1]},${lut[li + 2]})`);
      }
      ctx.fillStyle = cbGrad;
      ctx.fillRect(cbX, sPlot.y, cbBarW, sPlot.h);
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText('dB', cbX, sPlot.y - 2);
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'middle';
      for (const dbTick of [0, -20, -40, -60, -80]) {
        const py = sPlot.y + ((0 - dbTick) / 80) * sPlot.h;
        ctx.fillText(String(dbTick), cbX + cbBarW + 3, py);
      }

      // Optional vertical alignment sync cursor across L1 / L2 / L3
      if (syncRef.current && mouseXRef.current >= leftPlotX && mouseXRef.current <= leftPlotX + leftPlotW) {
        const sx = mouseXRef.current;
        strokeLine(sx, wPlot.y, sx, wPlot.y + wPlot.h, pal.lemon, 0.45);
        strokeLine(sx, bPlot.y, sx, bPlot.y + bPlot.h, pal.lemon, 0.45);
        strokeLine(sx, sPlot.y, sx, sPlot.y + sPlot.h, pal.lemon, 0.45);
      }

      // =========================================================
      // R1: INSTANT WAVE (Real Stereo/Sum Oscilloscope + Echo)
      // =========================================================
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('INSTANT WAVE', col2L + 2, r1Y + 1);
      ctx.font = fontSmall;
      ctx.textAlign = 'right';
      ctx.fillStyle = hasLiveAudio ? pal.turq : pal.textDim;
      ctx.fillText('L / R', iwPlot.x + iwPlot.w, r1Y + 2);

      ctx.font = fontAxis;
      ctx.textBaseline = 'middle';
      for (const v of [0.5, 0, -0.5]) {
        const py = iwPlot.y + (0.5 - v * 0.76) * iwPlot.h;
        ctx.fillStyle = pal.textDim;
        ctx.textAlign = 'right';
        ctx.fillText(v.toFixed(1), iwPlot.x - 5, py);
        strokeLine(iwPlot.x, py, iwPlot.x + iwPlot.w, py, pal.grid, v === 0 ? 0.6 : 0.25);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.fillText('AMP', col2L + 3, iwPlot.y + iwPlot.h + 2);

      // Update echo trail offscreen canvas
      const ew = h.echoCanvas.width;
      const eh = h.echoCanvas.height;
      h.echoCtx.globalCompositeOperation = 'destination-out';
      h.echoCtx.fillStyle = 'rgba(0,0,0,0.16)';
      h.echoCtx.fillRect(0, 0, ew, eh);
      h.echoCtx.globalCompositeOperation = 'source-over';
      if (hasLiveAudio) {
        const samples = Math.min(256, waveL.length);
        // Subtle stereo R echo trace (turquoise)
        h.echoCtx.strokeStyle = pal.turq;
        h.echoCtx.lineWidth = 1.05;
        h.echoCtx.globalAlpha = 0.5;
        h.echoCtx.beginPath();
        for (let i = 0; i < samples; i += 1) {
          const x = (i / (samples - 1)) * ew;
          const py = eh * 0.5 - Math.max(-0.95, Math.min(0.95, waveR[i] * 1.35)) * eh * 0.45;
          if (i === 0) h.echoCtx.moveTo(x, py);
          else h.echoCtx.lineTo(x, py);
        }
        h.echoCtx.stroke();

        // Main L/R summed waveform echo
        h.echoCtx.strokeStyle = pal.lemon;
        h.echoCtx.lineWidth = 1.35;
        h.echoCtx.globalAlpha = 0.72;
        h.echoCtx.beginPath();
        for (let i = 0; i < samples; i += 1) {
          const m = (waveL[i] + waveR[i]) * 0.5;
          const x = (i / (samples - 1)) * ew;
          const py = eh * 0.5 - Math.max(-0.95, Math.min(0.95, m * 1.35)) * eh * 0.45;
          if (i === 0) h.echoCtx.moveTo(x, py);
          else h.echoCtx.lineTo(x, py);
        }
        h.echoCtx.stroke();
        h.echoCtx.globalAlpha = 1;
      }
      ctx.drawImage(h.echoCanvas, iwPlot.x, iwPlot.y, iwPlot.w, iwPlot.h);

      // Sharp current-frame stroke
      if (hasLiveAudio) {
        const samples = Math.min(256, waveL.length);
        ctx.strokeStyle = pal.lemon;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        for (let i = 0; i < samples; i += 1) {
          const m = (waveL[i] + waveR[i]) * 0.5;
          const x = iwPlot.x + (i / (samples - 1)) * iwPlot.w;
          const y = iwPlot.y + iwPlot.h * 0.5 - Math.max(-0.96, Math.min(0.96, m * 1.35)) * iwPlot.h * 0.46;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.stroke();
      } else {
        strokeLine(iwPlot.x, iwPlot.y + iwPlot.h * 0.5, iwPlot.x + iwPlot.w, iwPlot.y + iwPlot.h * 0.5, pal.turqDim, 0.55, 1.2);
      }

      // =========================================================
      // R2: SPECTRUM BANDS (48 Warped FFT Bars + Decay + Peak-Hold)
      // =========================================================
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('SPECTRUM BANDS', col2L + 2, r2Y + 1);

      ctx.font = fontAxis;
      ctx.textBaseline = 'middle';
      for (const db of [0, -20, -40]) {
        const py = spPlot.y + ((0 - db) / 40) * spPlot.h;
        ctx.fillStyle = pal.textDim;
        ctx.textAlign = 'right';
        ctx.fillText(String(db), spPlot.x - 5, py);
        strokeLine(spPlot.x, py, spPlot.x + spPlot.w, py, pal.grid, 0.28);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.fillText('dB', col2L + 4, spPlot.y + spPlot.h + 10);
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'center';
      ctx.fillText('100Hz', spPlot.x + spPlot.w * 0.1, spPlot.y + spPlot.h + 10);
      ctx.fillText('1kHz', spPlot.x + spPlot.w * 0.47, spPlot.y + spPlot.h + 10);
      ctx.fillText('10kHz', spPlot.x + spPlot.w * 0.85, spPlot.y + spPlot.h + 10);

      const barStep = spPlot.w / FFT_BAR_COUNT;
      const barW = Math.max(1.5, barStep * (1 - FFT_BAR_GAP));
      const barOffset = (barStep - barW) * 0.5;
      for (let i = 0; i < FFT_BAR_COUNT; i += 1) {
        const fU = warpFreq((i + 0.5) / FFT_BAR_COUNT);
        const raw = hasLiveAudio
          ? clamp01(Math.pow((sampleFreqLinear(freqL, fU) + sampleFreqLinear(freqR, fU)) * 0.5, 1.15))
          : 0;
        // Decay envelope
        h.barDecay[i] = Math.max(raw, h.barDecay[i] * Math.pow(0.08, dt));
        // Peak hold with smooth gravity
        if (raw >= h.barPeak[i]) {
          h.barPeak[i] = raw;
          h.barPeakVel[i] = 0;
        } else {
          h.barPeakVel[i] += dt * 0.55;
          h.barPeak[i] = Math.max(0, h.barPeak[i] - h.barPeakVel[i] * dt);
        }

        const bx = spPlot.x + i * barStep + barOffset;
        const decH = h.barDecay[i] * spPlot.h;
        if (decH > 0.5) {
          ctx.fillStyle = pal.turqDim;
          ctx.globalAlpha = 0.42;
          ctx.fillRect(bx, spPlot.y + spPlot.h - decH, barW, decH);
        }
        const liveH = raw * spPlot.h;
        if (liveH > 0.5) {
          const grad = ctx.createLinearGradient(0, spPlot.y + spPlot.h, 0, spPlot.y);
          grad.addColorStop(0, pal.turqDim);
          grad.addColorStop(0.82, pal.turq);
          grad.addColorStop(1, pal.lemon);
          ctx.fillStyle = grad;
          ctx.globalAlpha = 0.94;
          ctx.fillRect(bx, spPlot.y + spPlot.h - liveH, barW, liveH);
        }
        if (h.barPeak[i] > 0.02) {
          const py = spPlot.y + spPlot.h - h.barPeak[i] * spPlot.h;
          ctx.fillStyle = pal.lemon;
          ctx.globalAlpha = 1;
          ctx.fillRect(bx, py - 1.5, barW, 2);
        }
      }
      ctx.globalAlpha = 1;

      // =========================================================
      // R3: PHASE / RADIAL (TRUE STEREO L/R GONIOMETER + 36 BARS)
      // =========================================================
      ctx.font = fontTitle;
      ctx.fillStyle = pal.textDim;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText('PHASE / RADIAL', col2L + 2, r3Y + 1);
      ctx.font = fontSmall;
      ctx.textAlign = 'right';
      const corrColor = frame.correlation < -0.15 ? pal.clip : frame.correlation > 0.25 ? pal.turq : pal.lemon;
      ctx.fillStyle = hasLiveAudio ? corrColor : pal.textDim;
      ctx.fillText(
        hasLiveAudio ? `CORR ${frame.correlation >= 0 ? '+' : ''}${frame.correlation.toFixed(2)}` : 'CORR --',
        phPlot.x + phPlot.w,
        r3Y + 2
      );

      // Left vertical LVL ticks matching R1 & R2 gutters
      ctx.font = fontAxis;
      ctx.textBaseline = 'middle';
      for (const v of [1, 0, -1]) {
        const py = phPlot.y + (0.5 - v * 0.42) * phPlot.h;
        ctx.fillStyle = pal.textDim;
        ctx.textAlign = 'right';
        ctx.fillText(v.toFixed(0), phPlot.x - 5, py);
        strokeLine(phPlot.x - 3, py, phPlot.x + 2, py, pal.grid, 0.65);
        strokeLine(phPlot.x + phPlot.w - 3, py, phPlot.x + phPlot.w, py, pal.grid, 0.65);
      }
      ctx.font = fontSmall;
      ctx.fillStyle = pal.lemon;
      ctx.textAlign = 'left';
      ctx.fillText('LVL', col2L + 3, phPlot.y + phPlot.h - 4);

      const pCx = phPlot.x + phPlot.w * 0.5;
      const pCy = phPlot.y + phPlot.h * 0.5;
      const innerR = Math.max(18, Math.min(phPlot.w, phPlot.h) * 0.31);

      // Left/Right real FFT wing dot clouds
      const outerWingSpan = Math.max(0, phPlot.w * 0.5 - innerR * 1.48);
      if (hasLiveAudio && outerWingSpan > 12) {
        ctx.fillStyle = pal.turqDim;
        const rows = Math.max(10, Math.floor(phPlot.h / 6));
        for (let r = 0; r < rows; r += 1) {
          const yNorm = 1 - r / (rows - 1);
          const fU = warpFreq(yNorm);
          const ampL = Math.pow(sampleFreqLinear(freqL, fU), 1.15);
          const ampR = Math.pow(sampleFreqLinear(freqR, fU), 1.15);
          const py = phPlot.y + (r / (rows - 1)) * phPlot.h;
          const spanL = ampL * outerWingSpan * 0.95;
          const spanR = ampR * outerWingSpan * 0.95;
          for (let dx = 2; dx < spanL; dx += 4.5) {
            ctx.globalAlpha = (1 - dx / Math.max(1, spanL)) * 0.5;
            ctx.fillRect(phPlot.x + dx, py - 1, 2, 2);
          }
          for (let dx = 2; dx < spanR; dx += 4.5) {
            ctx.globalAlpha = (1 - dx / Math.max(1, spanR)) * 0.5;
            ctx.fillRect(phPlot.x + phPlot.w - dx - 2, py - 1, 2, 2);
          }
        }
        ctx.globalAlpha = 1;
      }

      // Concentric rings + 45° L/R stereo axes
      ctx.strokeStyle = pal.grid;
      ctx.globalAlpha = 0.55;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(pCx, pCy, innerR * 0.5, 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 0.88;
      ctx.beginPath();
      ctx.arc(pCx, pCy, innerR, 0, Math.PI * 2);
      ctx.stroke();
      const d45 = innerR * Math.SQRT1_2;
      strokeLine(pCx - d45, pCy + d45, pCx + d45, pCy - d45, pal.grid, 0.55);
      strokeLine(pCx - d45, pCy - d45, pCx + d45, pCy + d45, pal.grid, 0.55);
      ctx.globalAlpha = 1;

      // +1 / -1 / L / R markers
      ctx.font = fontSmall;
      ctx.fillStyle = pal.textDim;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText('+1', pCx, pCy - innerR - 2);
      ctx.textBaseline = 'top';
      ctx.fillText('-1', pCx, pCy + innerR + 2);
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText('L', pCx - d45 - 2, pCy - d45 + 3);
      ctx.textAlign = 'left';
      ctx.fillText('R', pCx + d45 + 2, pCy - d45 + 3);

      // 36 radial FFT bars around the goniometer ring
      const rStart = innerR + (compact ? 10 : 12);
      const rMaxLen = Math.max(8, Math.min(phPlot.w, phPlot.h) * 0.5 - rStart - 2);
      for (let i = 0; i < RAD_BAR_COUNT; i += 1) {
        const symAng = Math.abs((i + 0.5) / RAD_BAR_COUNT - 0.5) * 2;
        const fU = warpFreq(symAng);
        const amp = hasLiveAudio
          ? Math.pow((sampleFreqLinear(freqL, fU) + sampleFreqLinear(freqR, fU)) * 0.5, 1.12)
          : 0;
        const lenPx = Math.max(1.5, amp * rMaxLen);
        const a0 = (i / RAD_BAR_COUNT) * Math.PI * 2 - Math.PI * 0.5;
        const arcStep = (Math.PI * 2) / RAD_BAR_COUNT;
        const aStart = a0 + arcStep * RAD_BAR_GAP * 0.5;
        const aEnd = a0 + arcStep * (1 - RAD_BAR_GAP * 0.5);
        const aMid = (aStart + aEnd) * 0.5;
        const segW = Math.max(1.5, (aEnd - aStart) * (rStart + lenPx * 0.5));
        ctx.save();
        ctx.strokeStyle = amp > 0.7 ? pal.lemon : amp > 0.3 ? pal.turq : pal.turqDim;
        ctx.globalAlpha = 0.88;
        ctx.lineWidth = segW;
        ctx.beginPath();
        ctx.moveTo(pCx + Math.cos(aMid) * rStart, pCy + Math.sin(aMid) * rStart);
        ctx.lineTo(pCx + Math.cos(aMid) * (rStart + lenPx), pCy + Math.sin(aMid) * (rStart + lenPx));
        ctx.stroke();
        ctx.restore();
      }

      // TRUE STEREO L/R PHASE GONIOMETER TRAIL
      const pw = h.phaseCanvas.width;
      const phh = h.phaseCanvas.height;
      h.phaseCtx.globalCompositeOperation = 'destination-out';
      h.phaseCtx.fillStyle = 'rgba(0,0,0,0.14)';
      h.phaseCtx.fillRect(0, 0, pw, phh);
      h.phaseCtx.globalCompositeOperation = 'source-over';

      if (hasLiveAudio) {
        const pcx = pw * 0.5;
        const pcy = phh * 0.5;
        const pr = pw * 0.45;
        h.phaseCtx.fillStyle = curTheme === 1 ? pal.turq : pal.turq;
        const sampleCount = Math.min(360, waveL.length);
        for (let i = 0; i < sampleCount; i += 1) {
          const l = waveL[i];
          const r = waveR[i];
          // Classic 45°-rotated stereo goniometer: X = (R - L)/sqrt(2), Y = (L + R)/sqrt(2)
          const gx = (r - l) * Math.SQRT1_2 * 1.45;
          const gy = (l + r) * Math.SQRT1_2 * 1.45;
          const mag = Math.hypot(gx, gy);
          const scale = mag > 0.98 ? 0.98 / mag : 1;
          const px = pcx + gx * scale * pr;
          const py = pcy - gy * scale * pr;
          const hot = mag > 0.65;
          h.phaseCtx.fillStyle = hot ? pal.lemon : pal.turq;
          h.phaseCtx.globalAlpha = hot ? 0.9 : 0.62;
          h.phaseCtx.fillRect(px - 1.1, py - 1.1, 2.2, 2.2);
        }
        h.phaseCtx.globalAlpha = 1;
      }

      ctx.save();
      ctx.beginPath();
      ctx.arc(pCx, pCy, innerR, 0, Math.PI * 2);
      ctx.clip();
      ctx.drawImage(h.phaseCanvas, pCx - innerR, pCy - innerR, innerR * 2, innerR * 2);
      ctx.restore();

      ctx.restore();

      // Update top & bottom status bar DOM telemetry at 60fps without React re-renders
      if (bpmTextRef.current) {
        bpmTextRef.current.textContent = `${displayBpm > 0 ? String(displayBpm).padStart(3, '0') : '---'} BPM`;
        bpmTextRef.current.style.color = effectivePulse > 0.35 ? pal.barAccent : pal.topBarText;
      }
      if (timeTextRef.current) {
        timeTextRef.current.textContent = formatTimecode(timeRef.current);
      }
      if (peakTextRef.current) {
        const pkDb = (h.pkHoldNorm * 60) - 60;
        peakTextRef.current.textContent = pkDb <= -59 ? '-∞ dB' : `${pkDb.toFixed(1)} dB`;
      }
      if (rmsTextRef.current) {
        const rDb = (h.smoothRmsNorm * 60) - 60;
        rmsTextRef.current.textContent = rDb <= -59 ? '-∞ dB' : `${rDb.toFixed(1)} dB`;
      }
      if (corrTextRef.current) {
        corrTextRef.current.textContent = hasLiveAudio
          ? `${frame.correlation >= 0 ? '+' : ''}${frame.correlation.toFixed(2)}`
          : '--';
      }
      if (srTextRef.current) {
        srTextRef.current.textContent = `${(frame.sampleRate / 1000).toFixed(1)}kHz`;
      }

      if (
        !isDisposed &&
        !document.hidden &&
        isInViewport &&
        (isPlayingRef.current || hasLiveAudio)
      ) {
        raf = window.requestAnimationFrame(render);
      }
    };

    wakeRenderRef.current = scheduleRender;

    const onVisibilityChange = () => {
      if (document.hidden) {
        if (raf !== 0) {
          window.cancelAnimationFrame(raf);
          raf = 0;
        }
      } else {
        scheduleRender();
      }
    };

    const onPointerWake = () => {
      if (!isPlayingRef.current) scheduleRender();
    };

    canvas.addEventListener('pointermove', onPointerWake);
    canvas.addEventListener('pointerleave', onPointerWake);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isInViewport = entries.some((entry) => entry.isIntersecting);
              if (!isInViewport) {
                if (raf !== 0) {
                  window.cancelAnimationFrame(raf);
                  raf = 0;
                }
              } else {
                scheduleRender();
              }
            },
            { threshold: 0.01 }
          )
        : null;
    if (io) io.observe(canvas);

    const ro =
      typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => scheduleRender()) : null;
    if (ro) ro.observe(canvas);

    document.addEventListener('visibilitychange', onVisibilityChange);
    scheduleRender();

    return () => {
      isDisposed = true;
      wakeRenderRef.current = null;
      if (raf !== 0) window.cancelAnimationFrame(raf);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      io?.disconnect();
      ro?.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointermove', onPointerWake);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('pointerleave', onPointerWake);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, [isFullscreen, stepScroll]);

  const pal = PALETTES[themeId];

  const shell = (
    <div
      className={
        isFullscreen
          ? 'fixed inset-0 z-[120] flex flex-col select-none'
          : 'w-full rounded-lg overflow-hidden border border-white/[0.1] flex flex-col select-none'
      }
      style={{ backgroundColor: pal.bg }}
      role={isFullscreen ? 'dialog' : 'region'}
      aria-modal={isFullscreen ? true : undefined}
      aria-label={isEs ? 'Analizador Spectral Unit' : 'Spectral Unit Analyzer'}
    >
      {/* Top Status Bar (matches SPECTRAL UNIT top bar) */}
      <div
        className="px-2.5 sm:px-3 py-1.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[10px] font-mono shrink-0"
        style={{ backgroundColor: pal.topBar, color: pal.topBarText, borderLeft: `4px solid ${pal.barAccent}` }}
      >
        <div className="flex items-center gap-2.5 flex-wrap">
          <span className="font-extrabold tracking-[0.14em] text-[10.5px]">SPECTRAL UNIT</span>
          <span ref={bpmTextRef} className="font-bold tabular-nums">--- BPM</span>
          <span className="hidden sm:inline opacity-60">|</span>
          <span className="hidden sm:inline text-[9.5px] opacity-80">
            TC <strong ref={timeTextRef} style={{ color: pal.barAccent }} className="tabular-nums">00:00.00</strong>
          </span>
          <span className="hidden md:inline text-[9.5px] opacity-80">
            PEAK <strong ref={peakTextRef} style={{ color: pal.barAccent }} className="tabular-nums">-∞ dB</strong>
          </span>
          <span className="hidden md:inline text-[9.5px] opacity-80">
            RMS <strong ref={rmsTextRef} style={{ color: pal.barAccent2 }} className="tabular-nums">-∞ dB</strong>
          </span>
          <span className="hidden lg:inline text-[9.5px] opacity-80">
            CORR <strong ref={corrTextRef} style={{ color: pal.barAccent2 }} className="tabular-nums">--</strong>
          </span>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          {/* Scroll Speed Control */}
          <div className="inline-flex items-center gap-0.5 bg-black/20 rounded px-1 py-0.5" title={isEs ? 'Velocidad de scroll (Shift + rueda)' : 'Scroll speed (Shift + wheel)'}>
            <span className="text-[9px] opacity-75 mr-0.5 hidden sm:inline">SCROLL</span>
            <button
              type="button"
              onClick={() => stepScroll(-SPD_STEP)}
              aria-label={isEs ? 'Reducir velocidad' : 'Decrease scroll speed'}
              className="w-4 h-4 inline-flex items-center justify-center rounded hover:bg-white/15"
            >
              <Minus className="w-2.5 h-2.5" />
            </button>
            <span className="w-7 text-center font-bold tabular-nums" style={{ color: pal.barAccent }}>
              {scrollSpeed.toFixed(1)}×
            </span>
            <button
              type="button"
              onClick={() => stepScroll(SPD_STEP)}
              aria-label={isEs ? 'Aumentar velocidad' : 'Increase scroll speed'}
              className="w-4 h-4 inline-flex items-center justify-center rounded hover:bg-white/15"
            >
              <Plus className="w-2.5 h-2.5" />
            </button>
          </div>

          {/* Vertical Frequency Scale Power Control */}
          <div className="hidden sm:inline-flex items-center gap-1 bg-black/20 rounded px-1.5 py-0.5" title={isEs ? 'Escala vertical de frecuencia (arrastrar en espectrograma)' : 'Frequency log scale (drag spectrogram)'}>
            <span className="text-[9px] opacity-75">SCALE</span>
            <input
              type="range"
              min={MIN_POW}
              max={MAX_POW}
              step={0.1}
              value={freqPow}
              onChange={(e) => setFreqPow(Number(e.target.value))}
              aria-label={isEs ? 'Escala logarítmica' : 'Frequency scale'}
              className="w-14 h-1 cursor-pointer accent-amber-300"
            />
            <span className="w-5 text-right font-bold tabular-nums" style={{ color: pal.barAccent }}>
              {freqPow.toFixed(1)}
            </span>
          </div>

          {/* Sync vertical alignment guide line toggle */}
          <button
            type="button"
            onClick={() => setSyncLine((v) => !v)}
            aria-pressed={syncLine}
            title={isEs ? 'Línea guía vertical de sincronía' : 'Vertical sync cursor line'}
            className="h-5 px-1.5 rounded text-[9px] font-bold inline-flex items-center gap-1 border border-white/15 transition-colors"
            style={{
              backgroundColor: syncLine ? 'rgba(255,255,255,0.2)' : 'rgba(0,0,0,0.18)',
              color: syncLine ? pal.barAccent : pal.topBarText,
            }}
          >
            <Crosshair className="w-2.5 h-2.5" />
          </button>

          {/* Theme Switcher: NIGHT / DAY / AMBER */}
          <button
            type="button"
            onClick={cycleTheme}
            title={isEs ? 'Cambiar tema (T)' : 'Cycle theme (T)'}
            className="h-5 px-2 rounded text-[9px] font-extrabold tracking-wider border border-white/20 bg-black/25 hover:bg-black/40 transition-colors"
            style={{ color: pal.barAccent }}
          >
            {pal.name}
          </button>

          {/* Fullscreen / Exit Fullscreen */}
          <button
            type="button"
            onClick={onToggleFullscreen}
            title={isFullscreen ? (isEs ? 'Salir de pantalla completa (Esc)' : 'Exit fullscreen (Esc)') : (isEs ? 'Pantalla completa' : 'Fullscreen')}
            className="h-5 px-2 rounded text-[9px] font-bold inline-flex items-center gap-1 border border-white/25 bg-black/30 hover:bg-black/50 transition-colors"
            style={{ color: pal.topBarText }}
          >
            {isFullscreen ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
            <span className="hidden sm:inline">
              {isFullscreen ? (isEs ? 'Salir' : 'Exit') : (isEs ? 'Full' : 'Full')}
            </span>
          </button>
        </div>
      </div>

      {/* Main 6-Module Canvas Area */}
      <div className={isFullscreen ? 'flex-1 min-h-0 relative' : 'w-full h-[360px] sm:h-[420px] relative'}>
        <canvas
          ref={canvasRef}
          className="w-full h-full block cursor-crosshair"
        />
      </div>

      {/* Bottom Status Bar (matches SPECTRAL UNIT bottom bar) */}
      <div
        className="px-2.5 sm:px-3 py-1 flex flex-wrap items-center justify-between gap-2 text-[9px] font-mono shrink-0"
        style={{ backgroundColor: pal.topBar, color: pal.topBarText, borderLeft: `3px solid ${pal.barAccent2}` }}
      >
        <div className="flex items-center gap-2.5">
          <span>
            SR <strong ref={srTextRef}>44.1kHz</strong>
          </span>
          <span style={{ color: pal.barAccent }} className="font-bold">FFT 1024</span>
          <span style={{ color: pal.barAccent2 }} className="font-bold">
            {isEs ? 'ESTÉREO L/R' : 'STEREO L/R'}
          </span>
          {resolutionText && <span className="opacity-75 hidden sm:inline tabular-nums">{resolutionText}</span>}
        </div>
        <div className="opacity-85 hidden sm:block">
          {isEs
            ? 'Arrastrar espectrograma: escala · Shift+rueda: scroll · T: tema'
            : 'Drag spectrogram: scale · Shift+wheel: scroll · T: theme'}
        </div>
      </div>
    </div>
  );

  if (isFullscreen && typeof document !== 'undefined') {
    return createPortal(shell, document.body);
  }
  return shell;
};
