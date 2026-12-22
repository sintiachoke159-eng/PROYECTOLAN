import React, { useEffect, useRef, useState } from 'react';
import { Activity, Waves } from 'lucide-react';
import { audioFxEngine, type DeckSpectralFrame } from '../services/audioFxEngine';
import type { DeckId } from '../services/automixEditState';
import {
  formatDbShort,
  getSpectralCrossoverIndices,
  resolveFilteredAmplitude,
  smoothBandValue,
  spectralBandRgb,
  type SpectralBandId,
} from '../services/deckSpectrum';

export type DeckVizMode = 'dual' | 'wave' | 'fft';

interface DeckSpectralVisualizerProps {
  isEs: boolean;
  isPlaying: boolean;
  deckATitle?: string;
  deckBTitle?: string;
  activeDeck?: DeckId;
  className?: string;
}

interface DeckHistoryBuffer {
  len: number;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  peak: Float32Array;
  writeIdx: number;
  smoothLow: number;
  smoothMid: number;
  smoothHigh: number;
  holdLow: number;
  holdMid: number;
  holdHigh: number;
  holdLowVel: number;
  holdMidVel: number;
  holdHighVel: number;
  barDecay: Float32Array;
  barHold: Float32Array;
  barHoldVel: Float32Array;
  clipFrames: number;
}

const HISTORY_LEN = 180;
const FFT_BARS = 36;

function createDeckHistory(): DeckHistoryBuffer {
  return {
    len: HISTORY_LEN,
    low: new Float32Array(HISTORY_LEN),
    mid: new Float32Array(HISTORY_LEN),
    high: new Float32Array(HISTORY_LEN),
    peak: new Float32Array(HISTORY_LEN),
    writeIdx: 0,
    smoothLow: 0,
    smoothMid: 0,
    smoothHigh: 0,
    holdLow: 0,
    holdMid: 0,
    holdHigh: 0,
    holdLowVel: 0,
    holdMidVel: 0,
    holdHighVel: 0,
    barDecay: new Float32Array(FFT_BARS),
    barHold: new Float32Array(FFT_BARS),
    barHoldVel: new Float32Array(FFT_BARS),
    clipFrames: 0,
  };
}

function updateHistory(buf: DeckHistoryBuffer, frame: DeckSpectralFrame, dt: number, advance: boolean): void {
  const rawLow = frame.hasSignal ? frame.low : 0;
  const rawMid = frame.hasSignal ? frame.mid : 0;
  const rawHigh = frame.hasSignal ? frame.high : 0;

  buf.smoothLow = smoothBandValue(buf.smoothLow, rawLow, 0.56, 0.14);
  buf.smoothMid = smoothBandValue(buf.smoothMid, rawMid, 0.56, 0.14);
  buf.smoothHigh = smoothBandValue(buf.smoothHigh, rawHigh, 0.62, 0.16);

  const updateHold = (cur: number, hold: number, vel: number): [number, number] => {
    if (cur >= hold) return [cur, 0];
    const nextVel = vel + dt * 0.48;
    return [Math.max(cur, hold - nextVel * dt), nextVel];
  };

  [buf.holdLow, buf.holdLowVel] = updateHold(buf.smoothLow, buf.holdLow, buf.holdLowVel);
  [buf.holdMid, buf.holdMidVel] = updateHold(buf.smoothMid, buf.holdMid, buf.holdMidVel);
  [buf.holdHigh, buf.holdHighVel] = updateHold(buf.smoothHigh, buf.holdHigh, buf.holdHighVel);

  if (frame.isClipping) {
    buf.clipFrames = 24;
  } else if (buf.clipFrames > 0) {
    buf.clipFrames -= 1;
  }

  if (advance) {
    buf.low[buf.writeIdx] = rawLow;
    buf.mid[buf.writeIdx] = rawMid;
    buf.high[buf.writeIdx] = rawHigh;
    buf.peak[buf.writeIdx] = frame.hasSignal ? frame.peak : 0;
    buf.writeIdx = (buf.writeIdx + 1) % buf.len;
  }
}

function drawDeckCanvas(
  canvas: HTMLCanvasElement,
  buf: DeckHistoryBuffer,
  frame: DeckSpectralFrame,
  mode: DeckVizMode,
  bandFilter: SpectralBandId,
  accentHex: string,
  dt: number
): void {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.max(120, Math.floor(rect.width));
  const h = Math.max(48, Math.floor(rect.height));
  const targetW = Math.floor(w * dpr);
  const targetH = Math.floor(h * dpr);
  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  // Clean dark background
  ctx.fillStyle = '#07090d';
  ctx.fillRect(0, 0, w, h);

  const pad = 4;
  const waveW = mode === 'dual' ? Math.floor((w - pad * 3) * 0.56) : mode === 'wave' ? w - pad * 2 : 0;
  const fftX = mode === 'dual' ? pad * 2 + waveW : pad;
  const fftW = mode === 'dual' ? Math.max(40, w - fftX - pad) : mode === 'fft' ? w - pad * 2 : 0;
  const plotH = h - pad * 2;
  const plotY = pad;

  // 1) Scrolling real-time RGB spectral waveform + live time-domain trace
  if (waveW > 20) {
    const wx = pad;
    const centerY = plotY + plotH * 0.5;
    const maxHalf = plotH * 0.45;

    ctx.fillStyle = '#0c0f15';
    ctx.fillRect(wx, plotY, waveW, plotH);

    // Subtle horizontal grid
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    ctx.fillRect(wx, centerY - 0.5, waveW, 1);
    ctx.fillRect(wx, plotY + plotH * 0.25, waveW, 0.5);
    ctx.fillRect(wx, plotY + plotH * 0.75, waveW, 0.5);

    const step = Math.max(1.5, waveW / buf.len);
    const cols = Math.floor(waveW / step);
    for (let i = 0; i < cols; i += 1) {
      const age = cols - 1 - i;
      if (age >= buf.len) continue;
      const idx = (buf.writeIdx - 1 - age + buf.len * 2) % buf.len;
      const lo = buf.low[idx];
      const mi = buf.mid[idx];
      const hi = buf.high[idx];
      const amp = resolveFilteredAmplitude({ low: lo, mid: mi, high: hi }, bandFilter);
      if (amp < 0.01) continue;

      const [r, g, b] = spectralBandRgb(lo, mi, hi, bandFilter);
      const barH = Math.max(1.2, Math.min(maxHalf, amp * maxHalf * 1.15));
      const x = wx + i * step;
      const fade = 0.28 + 0.72 * (i / Math.max(1, cols - 1));
      ctx.fillStyle = `rgba(${r},${g},${b},${(fade * 0.9).toFixed(2)})`;
      ctx.fillRect(x, centerY - barH, Math.max(1, step - 0.4), barH * 2);
    }

    // Crisp instantaneous oscilloscope trace overlaid on live active deck
    if (frame.hasSignal && frame.wave.length > 0) {
      const [tr, tg, tb] = spectralBandRgb(buf.smoothLow, buf.smoothMid, buf.smoothHigh, bandFilter);
      ctx.strokeStyle = `rgba(${Math.min(255, tr + 35)},${Math.min(255, tg + 35)},${Math.min(255, tb + 35)},0.85)`;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      const samples = Math.min(128, frame.wave.length);
      const stride = Math.max(1, Math.floor(frame.wave.length / samples));
      for (let i = 0; i < samples; i += 1) {
        const sample = (frame.wave[i * stride] - 128) / 128;
        const x = wx + (i / (samples - 1)) * waveW;
        const y = centerY + Math.max(-0.98, Math.min(0.98, sample)) * maxHalf;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

    // Right edge subtle live playhead accent
    ctx.fillStyle = frame.hasSignal ? accentHex : 'rgba(255,255,255,0.16)';
    ctx.fillRect(wx + waveW - 1.5, plotY, 1.5, plotH);
  }

  // 2) Live 3-zone FFT frequency spectrum bars (Low <250Hz | Mid 250–2.5kHz | High >2.5kHz)
  if (fftW > 20) {
    ctx.fillStyle = '#0c0f15';
    ctx.fillRect(fftX, plotY, fftW, plotH);

    const binCount = frame.freq.length || 256;
    const { lowEnd, midEnd } = getSpectralCrossoverIndices(binCount, frame.sampleRate, frame.fftSize);
    const barGap = 1.5;
    const barW = Math.max(1.5, (fftW - barGap * (FFT_BARS - 1) - 4) / FFT_BARS);

    // Subtle zone divider positions (Low | Mid | High)
    const lowBarsEnd = Math.floor(FFT_BARS * 0.25);
    const midBarsEnd = Math.floor(FFT_BARS * 0.62);
    const div1X = fftX + 2 + lowBarsEnd * (barW + barGap) - barGap * 0.5;
    const div2X = fftX + 2 + midBarsEnd * (barW + barGap) - barGap * 0.5;

    ctx.fillStyle = 'rgba(255,255,255,0.08)';
    ctx.fillRect(div1X, plotY, 1, plotH);
    ctx.fillRect(div2X, plotY, 1, plotH);

    // Tiny band labels inside bottom/top of FFT plot
    ctx.font = '700 7.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = bandFilter === 'all' || bandFilter === 'low' ? 'rgba(255,107,0,0.75)' : 'rgba(255,255,255,0.2)';
    ctx.fillText('LO', fftX + 4, plotY + 2);
    ctx.fillStyle = bandFilter === 'all' || bandFilter === 'mid' ? 'rgba(234,199,60,0.75)' : 'rgba(255,255,255,0.2)';
    ctx.fillText('MD', div1X + 3, plotY + 2);
    ctx.fillStyle = bandFilter === 'all' || bandFilter === 'high' ? 'rgba(56,189,248,0.8)' : 'rgba(255,255,255,0.2)';
    ctx.fillText('HI', div2X + 3, plotY + 2);

    const usableH = plotH - 12;
    const baseY = plotY + plotH - 1;

    for (let i = 0; i < FFT_BARS; i += 1) {
      let zone: 'low' | 'mid' | 'high';
      let b0: number;
      let b1: number;

      if (i < lowBarsEnd) {
        zone = 'low';
        const t0 = i / Math.max(1, lowBarsEnd);
        const t1 = (i + 1) / Math.max(1, lowBarsEnd);
        b0 = Math.floor(t0 * lowEnd);
        b1 = Math.max(b0 + 1, Math.ceil(t1 * lowEnd));
      } else if (i < midBarsEnd) {
        zone = 'mid';
        const span = Math.max(1, midEnd - lowEnd);
        const t0 = (i - lowBarsEnd) / Math.max(1, midBarsEnd - lowBarsEnd);
        const t1 = (i - lowBarsEnd + 1) / Math.max(1, midBarsEnd - lowBarsEnd);
        b0 = lowEnd + Math.floor(t0 * span);
        b1 = Math.max(b0 + 1, lowEnd + Math.ceil(t1 * span));
      } else {
        zone = 'high';
        const span = Math.max(1, binCount - midEnd);
        const t0 = (i - midBarsEnd) / Math.max(1, FFT_BARS - midBarsEnd);
        const t1 = (i - midBarsEnd + 1) / Math.max(1, FFT_BARS - midBarsEnd);
        // Log bias on highs so musical treble sits evenly across bars
        b0 = midEnd + Math.floor(Math.pow(t0, 1.4) * span);
        b1 = Math.max(b0 + 1, midEnd + Math.ceil(Math.pow(t1, 1.4) * span));
      }

      let raw = 0;
      if (frame.hasSignal) {
        let maxV = 0;
        for (let b = b0; b < Math.min(binCount, b1); b += 1) {
          const val = frame.freq[b] || 0;
          if (val > maxV) maxV = val;
        }
        raw = maxV / 255;
        if (zone === 'high') raw = Math.min(1, raw * 1.28);
        else if (zone === 'mid') raw = Math.min(1, raw * 1.08);
      }

      const activeZone = bandFilter === 'all' || bandFilter === zone;
      const target = activeZone ? raw : raw * 0.14;

      buf.barDecay[i] = Math.max(target, buf.barDecay[i] * Math.pow(0.06, dt));
      if (target >= buf.barHold[i]) {
        buf.barHold[i] = target;
        buf.barHoldVel[i] = 0;
      } else {
        buf.barHoldVel[i] += dt * 0.55;
        buf.barHold[i] = Math.max(0, buf.barHold[i] - buf.barHoldVel[i] * dt);
      }

      const x = fftX + 2 + i * (barW + barGap);
      const val = buf.barDecay[i];
      const barH = val * usableH;

      const color =
        zone === 'low'
          ? activeZone
            ? '#ff5a26'
            : 'rgba(255,90,38,0.22)'
          : zone === 'mid'
            ? activeZone
              ? '#e4c236'
              : 'rgba(228,194,54,0.22)'
            : activeZone
              ? '#38bdf8'
              : 'rgba(56,189,248,0.22)';

      if (barH > 0.8) {
        ctx.fillStyle = color;
        ctx.fillRect(x, baseY - barH, barW, barH);
      }

      if (buf.barHold[i] > 0.03) {
        const hy = baseY - buf.barHold[i] * usableH;
        ctx.fillStyle = activeZone ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.2)';
        ctx.fillRect(x, Math.max(plotY + 1, hy - 1), barW, 1.5);
      }
    }
  }

  ctx.restore();
}

interface DeckMeterRefs {
  lowBar: HTMLDivElement | null;
  midBar: HTMLDivElement | null;
  highBar: HTMLDivElement | null;
  lowDb: HTMLSpanElement | null;
  midDb: HTMLSpanElement | null;
  highDb: HTMLSpanElement | null;
  peakDot: HTMLSpanElement | null;
  liveTag: HTMLSpanElement | null;
}

export const DeckSpectralVisualizer: React.FC<DeckSpectralVisualizerProps> = ({
  isEs,
  isPlaying,
  deckATitle,
  deckBTitle,
  activeDeck,
  className = '',
}) => {
  const [mode, setMode] = useState<DeckVizMode>('dual');
  const [bandFilter, setBandFilter] = useState<SpectralBandId>('all');

  const modeRef = useRef<DeckVizMode>(mode);
  const filterRef = useRef<SpectralBandId>(bandFilter);
  const isPlayingRef = useRef<boolean>(isPlaying);

  modeRef.current = mode;
  filterRef.current = bandFilter;
  isPlayingRef.current = isPlaying;

  const canvasARef = useRef<HTMLCanvasElement | null>(null);
  const canvasBRef = useRef<HTMLCanvasElement | null>(null);
  const histARef = useRef<DeckHistoryBuffer>(createDeckHistory());
  const histBRef = useRef<DeckHistoryBuffer>(createDeckHistory());

  const refsA = useRef<DeckMeterRefs>({
    lowBar: null,
    midBar: null,
    highBar: null,
    lowDb: null,
    midDb: null,
    highDb: null,
    peakDot: null,
    liveTag: null,
  });
  const refsB = useRef<DeckMeterRefs>({
    lowBar: null,
    midBar: null,
    highBar: null,
    lowDb: null,
    midDb: null,
    highDb: null,
    peakDot: null,
    liveTag: null,
  });

  useEffect(() => {
    let rafId = 0;
    let lastPerf = performance.now();
    let sampleAccum = 0;

    const applyDomMeters = (
      refs: DeckMeterRefs,
      buf: DeckHistoryBuffer,
      frame: DeckSpectralFrame
    ) => {
      if (refs.lowBar) refs.lowBar.style.width = `${Math.round(buf.smoothLow * 100)}%`;
      if (refs.midBar) refs.midBar.style.width = `${Math.round(buf.smoothMid * 100)}%`;
      if (refs.highBar) refs.highBar.style.width = `${Math.round(buf.smoothHigh * 100)}%`;

      if (refs.lowDb) refs.lowDb.textContent = formatDbShort(frame.hasSignal ? frame.lowDb : -60);
      if (refs.midDb) refs.midDb.textContent = formatDbShort(frame.hasSignal ? frame.midDb : -60);
      if (refs.highDb) refs.highDb.textContent = formatDbShort(frame.hasSignal ? frame.highDb : -60);

      if (refs.peakDot) {
        refs.peakDot.className = `w-1.5 h-1.5 rounded-full shrink-0 transition-colors ${
          buf.clipFrames > 0
            ? 'bg-red-500'
            : frame.hasSignal
              ? 'bg-emerald-400'
              : 'bg-white/15'
        }`;
      }
      if (refs.liveTag) {
        refs.liveTag.textContent =
          buf.clipFrames > 0
            ? 'CLIP'
            : frame.hasSignal
              ? `${formatDbShort(frame.peakDb)} dB`
              : 'IDLE';
      }
    };

    const tick = (now: number) => {
      const dt = Math.min(0.08, Math.max(0.008, (now - lastPerf) / 1000));
      lastPerf = now;

      sampleAccum += dt;
      const shouldPushHistory = sampleAccum >= 0.032; // ~31 Hz scrolling waveform cadence
      if (shouldPushHistory) sampleAccum = 0;

      const { A, B } = audioFxEngine.readAllDecksSpectralFrames();
      const advanceA = shouldPushHistory && (A.hasSignal || isPlayingRef.current);
      const advanceB = shouldPushHistory && (B.hasSignal || isPlayingRef.current);

      updateHistory(histARef.current, A, dt, advanceA);
      updateHistory(histBRef.current, B, dt, advanceB);

      if (canvasARef.current) {
        drawDeckCanvas(
          canvasARef.current,
          histARef.current,
          A,
          modeRef.current,
          filterRef.current,
          '#ff6b00',
          dt
        );
      }
      if (canvasBRef.current) {
        drawDeckCanvas(
          canvasBRef.current,
          histBRef.current,
          B,
          modeRef.current,
          filterRef.current,
          '#38bdf8',
          dt
        );
      }

      applyDomMeters(refsA.current, histARef.current, A);
      applyDomMeters(refsB.current, histBRef.current, B);

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  const bandOptions: Array<{ id: SpectralBandId; label: string; dot: string }> = [
    { id: 'all', label: isEs ? 'Todo' : 'All', dot: 'bg-white/70' },
    { id: 'low', label: isEs ? 'Baja' : 'Low', dot: 'bg-[#ff5a26]' },
    { id: 'mid', label: isEs ? 'Media' : 'Mid', dot: 'bg-[#e4c236]' },
    { id: 'high', label: isEs ? 'Alta' : 'High', dot: 'bg-[#38bdf8]' },
  ];

  const renderDeckPanel = (
    deck: DeckId,
    title: string | undefined,
    canvasRef: React.MutableRefObject<HTMLCanvasElement | null>,
    meterRefs: React.MutableRefObject<DeckMeterRefs>,
    isActiveDeck: boolean
  ) => {
    const isA = deck === 'A';
    const accentBadge = isA
      ? 'bg-[#ff6b00] text-black'
      : 'bg-[#38bdf8] text-black';
    const borderTone = isActiveDeck
      ? isA
        ? 'border-[#ff6b00]/40'
        : 'border-[#38bdf8]/40'
      : 'border-white/[0.08]';

    return (
      <div
        className={`min-w-0 rounded-lg bg-[#090b10] border ${borderTone} p-1.5 flex flex-col gap-1.5 transition-colors`}
      >
        <div className="flex items-center justify-between gap-2 min-w-0 px-0.5">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-4 h-4 rounded-[3px] text-[9px] font-mono font-extrabold flex items-center justify-center shrink-0 ${accentBadge}`}
            >
              {deck}
            </span>
            <span className="text-[10px] font-semibold text-[#e4e4e7] truncate">
              {title || (isEs ? `Deck ${deck} en espera` : `Deck ${deck} standby`)}
            </span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0 font-mono text-[9px] text-[#9ea4b2] tabular-nums">
            <span
              ref={(el) => {
                meterRefs.current.peakDot = el;
              }}
              className="w-1.5 h-1.5 rounded-full bg-white/15 shrink-0"
            />
            <span
              ref={(el) => {
                meterRefs.current.liveTag = el;
              }}
            >
              IDLE
            </span>
          </div>
        </div>

        <div className="grid grid-cols-[1fr_92px] gap-1.5 items-stretch">
          <canvas
            ref={canvasRef}
            aria-label={
              isEs
                ? `Onda y espectro en tiempo real Deck ${deck}`
                : `Real-time waveform and spectrum Deck ${deck}`
            }
            className="w-full h-[54px] block rounded border border-white/[0.06]"
          />

          {/* Live 3-Band Spectral Meters (Baja / Media / Alta) */}
          <div className="flex flex-col justify-between py-0.5 px-1 rounded bg-[#0d1017] border border-white/[0.06] font-mono text-[8.5px] tabular-nums">
            {(
              [
                {
                  key: 'low' as const,
                  tag: 'LO',
                  barColor: 'bg-[#ff5a26]',
                  textColor: 'text-[#ff9c7a]',
                  refKey: 'lowBar' as const,
                  dbKey: 'lowDb' as const,
                  title: isEs ? 'Bajas (<250 Hz)' : 'Low (<250 Hz)',
                },
                {
                  key: 'mid' as const,
                  tag: 'MD',
                  barColor: 'bg-[#e4c236]',
                  textColor: 'text-[#f6e286]',
                  refKey: 'midBar' as const,
                  dbKey: 'midDb' as const,
                  title: isEs ? 'Medias (250–2.5 kHz)' : 'Mid (250–2.5 kHz)',
                },
                {
                  key: 'high' as const,
                  tag: 'HI',
                  barColor: 'bg-[#38bdf8]',
                  textColor: 'text-[#93d9fb]',
                  refKey: 'highBar' as const,
                  dbKey: 'highDb' as const,
                  title: isEs ? 'Altas (>2.5 kHz)' : 'High (>2.5 kHz)',
                },
              ] as const
            ).map((band) => {
              const dimmed = bandFilter !== 'all' && bandFilter !== band.key;
              return (
                <div
                  key={band.key}
                  title={band.title}
                  className={`flex items-center gap-1 transition-opacity ${
                    dimmed ? 'opacity-30' : 'opacity-100'
                  }`}
                >
                  <span className={`w-4 font-bold ${band.textColor}`}>{band.tag}</span>
                  <div className="flex-1 h-2 rounded-[2px] bg-white/[0.08] overflow-hidden">
                    <div
                      ref={(el) => {
                        meterRefs.current[band.refKey] = el;
                      }}
                      className={`h-full ${band.barColor}`}
                      style={{ width: '0%' }}
                    />
                  </div>
                  <span
                    ref={(el) => {
                      meterRefs.current[band.dbKey] = el;
                    }}
                    className="w-6 text-right text-[#cbd5e1]"
                  >
                    −∞
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className={`border-b border-white/[0.08] bg-[#0b0d12] px-3 py-2 space-y-1.5 ${className}`}
    >
      {/* Compact Header & Mode / Band Isolation Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Activity className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
          <span className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#e4e4e7] truncate">
            {isEs ? 'Espectro Decks A / B en tiempo real' : 'Live Deck A / B Spectrum'}
          </span>
          <span className="hidden md:inline text-[9.5px] font-mono text-[#7c8598] whitespace-nowrap">
            · &lt;250Hz · 250–2.5kHz · &gt;2.5kHz
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Band Filter */}
          <div
            role="group"
            aria-label={isEs ? 'Filtrar banda espectral' : 'Filter spectral band'}
            className="flex items-center rounded bg-black/45 border border-white/[0.08] p-0.5 gap-0.5"
          >
            {bandOptions.map((opt) => {
              const selected = bandFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBandFilter(opt.id)}
                  aria-pressed={selected}
                  className={`h-5 px-1.5 rounded-[3px] text-[9.5px] font-bold inline-flex items-center gap-1 transition-colors ${
                    selected
                      ? 'bg-white/[0.15] text-white'
                      : 'text-[#8e95a3] hover:text-white'
                  }`}
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${opt.dot}`} />
                  <span>{opt.label}</span>
                </button>
              );
            })}
          </div>

          {/* Display Mode */}
          <div
            role="group"
            aria-label={isEs ? 'Modo de visualización' : 'Display mode'}
            className="flex items-center rounded bg-black/45 border border-white/[0.08] p-0.5 gap-0.5"
          >
            {(
              [
                { id: 'dual' as const, label: 'Dual' },
                { id: 'wave' as const, label: isEs ? 'Onda' : 'Wave' },
                { id: 'fft' as const, label: 'FFT' },
              ] as const
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMode(m.id)}
                aria-pressed={mode === m.id}
                className={`h-5 px-1.5 rounded-[3px] text-[9.5px] font-bold inline-flex items-center gap-1 transition-colors ${
                  mode === m.id
                    ? 'bg-[#ff6b00] text-black'
                    : 'text-[#8e95a3] hover:text-white'
                }`}
              >
                {m.id === 'wave' && <Waves className="w-2.5 h-2.5" />}
                <span>{m.label}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Dual Real-Time Deck Canvases */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        {renderDeckPanel('A', deckATitle, canvasARef, refsA, activeDeck === 'A' || !activeDeck)}
        {renderDeckPanel('B', deckBTitle, canvasBRef, refsB, activeDeck === 'B')}
      </div>
    </div>
  );
};
