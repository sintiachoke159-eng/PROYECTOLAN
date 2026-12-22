import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as d3 from 'd3';
import {
  Activity,
  BarChart3,
  Pause,
  Play,
  RotateCcw,
  Radio,
  SplitSquareHorizontal,
  TrendingUp,
  Upload,
  X,
} from 'lucide-react';
import { audioFxEngine } from '../services/audioFxEngine';
import { computeSpectralBands, formatDbShort } from '../services/deckSpectrum';
import {
  buildLogFrequencyBins,
  buildStereoLogBins,
  detectPeakFrequency,
  formatHzLabel,
  FREQUENCY_BAND_REGIONS,
  frequencyToMusicalNote,
  smoothSpectrumArray,
  updatePeakHolds,
} from '../services/d3SpectrumMath';
import { usePlayer } from '../context/PlayerContext';

export type SpectrumDisplayMode = 'bars' | 'area' | 'stereo';
type ResolutionOption = 32 | 64 | 96;
type DbFloorOption = -60 | -85;

interface D3SpectrumAnalyzerProps {
  isEs?: boolean;
  height?: number;
  className?: string;
  compact?: boolean;
  onClose?: () => void;
}

const AXIS_TICKS = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
const MIN_HZ = 20;
const MAX_HZ = 20000;
const DB_CEILING = -6;

export const D3SpectrumAnalyzer: React.FC<D3SpectrumAnalyzerProps> = ({
  isEs = true,
  height = 360,
  className = '',
  compact = false,
  onClose,
}) => {
  const { currentTrack, isPlaying, localTracks, activeLocalTrackId } = usePlayer();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const tooltipRef = useRef<HTMLDivElement | null>(null);

  // Throttled live readout DOM refs (zero React re-renders during 60fps audio frames)
  const statusBadgeRef = useRef<HTMLSpanElement | null>(null);
  const peakHzRef = useRef<HTMLSpanElement | null>(null);
  const lowDbRef = useRef<HTMLSpanElement | null>(null);
  const midDbRef = useRef<HTMLSpanElement | null>(null);
  const highDbRef = useRef<HTMLSpanElement | null>(null);
  const rmsDbRef = useRef<HTMLSpanElement | null>(null);
  const corrRef = useRef<HTMLSpanElement | null>(null);
  const clipBadgeRef = useRef<HTMLSpanElement | null>(null);

  const [mode, setMode] = useState<SpectrumDisplayMode>('bars');
  const [resolution, setResolution] = useState<ResolutionOption>(64);
  const [dbFloor, setDbFloor] = useState<DbFloorOption>(-85);
  const [peakHoldEnabled, setPeakHoldEnabled] = useState(true);
  const [frozen, setFrozen] = useState(false);
  const [hasSignal, setHasSignal] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  // Optional standalone local file audio source so users can preview any file right here
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const localAudioRef = useRef<HTMLAudioElement | null>(null);
  const localUrlRef = useRef<string | null>(null);
  const localCtxRef = useRef<AudioContext | null>(null);
  const localAnalyserRef = useRef<AnalyserNode | null>(null);
  const localFreqBufRef = useRef<Uint8Array<ArrayBuffer> | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [localPlaying, setLocalPlaying] = useState(false);

  // Mutable animation refs read inside requestAnimationFrame
  const smoothedRef = useRef<number[]>([]);
  const smoothedRRef = useRef<number[]>([]);
  const peaksRef = useRef<number[]>([]);
  const holdTimersRef = useRef<number[]>([]);
  const resetRequestedRef = useRef(false);
  const frozenRef = useRef(frozen);
  const peakHoldRef = useRef(peakHoldEnabled);
  const isPlayingRef = useRef(isPlaying);
  const localPlayingRef = useRef(localPlaying);
  const hoverFreqRef = useRef<number | null>(null);
  const wakeLoopRef = useRef<(() => void) | null>(null);

  frozenRef.current = frozen;
  peakHoldRef.current = peakHoldEnabled;
  isPlayingRef.current = isPlaying;
  localPlayingRef.current = localPlaying;

  useEffect(() => {
    wakeLoopRef.current?.();
  }, [frozen, isPlaying, localPlaying, peakHoldEnabled]);

  const activeLocalTrack = activeLocalTrackId
    ? localTracks.find((t) => t.id === activeLocalTrackId) ?? null
    : null;

  const currentTrackTitle = localFileName
    ? localFileName
    : activeLocalTrack?.name || currentTrack?.name || null;
  const currentTrackArtist = localFileName
    ? isEs
      ? 'Archivo local cargado'
      : 'Loaded local file'
    : activeLocalTrack?.artist ||
      currentTrack?.artists?.map((a) => a.name).join(', ') ||
      null;

  const cleanupLocalAudio = useCallback(() => {
    if (localAudioRef.current) {
      localAudioRef.current.pause();
      localAudioRef.current.removeAttribute('src');
      localAudioRef.current.load();
    }
    if (localUrlRef.current) {
      URL.revokeObjectURL(localUrlRef.current);
      localUrlRef.current = null;
    }
    setLocalFileName(null);
    setLocalPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      cleanupLocalAudio();
      if (localCtxRef.current && localCtxRef.current.state !== 'closed') {
        void localCtxRef.current.close().catch(() => undefined);
      }
    };
  }, [cleanupLocalAudio]);

  const ensureLocalGraph = () => {
    const audio = localAudioRef.current;
    if (!audio) return null;
    if (!localCtxRef.current) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        throw new Error(
          isEs
            ? 'Este navegador no soporta Web Audio API.'
            : 'Web Audio API is not supported in this browser.',
        );
      }
      const ctx = new AudioCtx();
      const source = ctx.createMediaElementSource(audio);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0.45;
      analyser.minDecibels = -85;
      analyser.maxDecibels = -6;
      source.connect(analyser);
      analyser.connect(ctx.destination);

      localCtxRef.current = ctx;
      localAnalyserRef.current = analyser;
      localFreqBufRef.current = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
    }
    return localCtxRef.current;
  };

  const handleLoadLocalFile = async (file: File) => {
    setLocalError(null);
    try {
      cleanupLocalAudio();
      const url = URL.createObjectURL(file);
      localUrlRef.current = url;
      const audio = localAudioRef.current;
      if (!audio) return;
      audio.src = url;
      setLocalFileName(file.name);
      const ctx = ensureLocalGraph();
      if (ctx && ctx.state === 'suspended') {
        await ctx.resume();
      }
      await audio.play();
      setLocalPlaying(true);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : isEs
            ? 'No se pudo reproducir el archivo.'
            : 'Could not play the selected file.',
      );
      setLocalPlaying(false);
    }
  };

  const toggleLocalPlayback = async () => {
    const audio = localAudioRef.current;
    if (!audio || !localFileName) return;
    if (audio.paused) {
      try {
        const ctx = ensureLocalGraph();
        if (ctx && ctx.state === 'suspended') await ctx.resume();
        await audio.play();
        setLocalPlaying(true);
      } catch {
        setLocalError(
          isEs
            ? 'El navegador bloqueó la reproducción.'
            : 'Browser blocked audio playback.',
        );
      }
    } else {
      audio.pause();
      setLocalPlaying(false);
    }
  };

  const handleResetPeaks = () => {
    resetRequestedRef.current = true;
    peaksRef.current = new Array(resolution).fill(0);
    holdTimersRef.current = new Array(resolution).fill(0);
    wakeLoopRef.current?.();
  };

  // Main D3.js rendering & 60fps requestAnimationFrame loop
  useEffect(() => {
    const svgEl = svgRef.current;
    const containerEl = containerRef.current;
    if (!svgEl || !containerEl) return;

    const svg = d3.select(svgEl);
    const margin = { top: 24, right: 20, bottom: 34, left: 46 };

    let innerWidth = 600;
    let innerHeight = Math.max(180, height - margin.top - margin.bottom);
    let rafId = 0;
    let isDisposed = false;
    let isInViewport = true;
    let lastTs = performance.now();
    let lastHudUpdate = 0;
    let lastSignalFlag = false;

    let xScale = d3.scaleLog().domain([MIN_HZ, MAX_HZ]).range([0, innerWidth]);
    let yScale = d3.scaleLinear().domain([dbFloor, DB_CEILING]).range([innerHeight, 0]);

    // Elements updated each frame without recreating the SVG tree
    let barsSel: d3.Selection<SVGRectElement, number, SVGGElement, unknown> | null = null;
    let peaksSel: d3.Selection<SVGLineElement, number, SVGGElement, unknown> | null = null;
    let areaPath: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let strokePath: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let peakPath: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let stereoAreaL: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let stereoLineL: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let stereoAreaR: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let stereoLineR: d3.Selection<SVGPathElement, unknown, null, undefined> | null = null;
    let crosshairLine: d3.Selection<SVGLineElement, unknown, null, undefined> | null = null;
    let crosshairDot: d3.Selection<SVGCircleElement, unknown, null, undefined> | null = null;

    const barIndexData = d3.range(resolution);
    smoothedRef.current = new Array(resolution).fill(0);
    smoothedRRef.current = new Array(resolution).fill(0);
    peaksRef.current = new Array(resolution).fill(0);
    holdTimersRef.current = new Array(resolution).fill(0);

    const buildScene = () => {
      const rect = containerEl.getBoundingClientRect();
      const totalWidth = Math.max(300, Math.floor(rect.width));
      const totalHeight = Math.max(240, height);

      innerWidth = Math.max(180, totalWidth - margin.left - margin.right);
      innerHeight = Math.max(150, totalHeight - margin.top - margin.bottom);

      svg
        .attr('viewBox', `0 0 ${totalWidth} ${totalHeight}`)
        .attr('width', totalWidth)
        .attr('height', totalHeight);
      svg.selectAll('*').remove();

      xScale = d3.scaleLog().domain([MIN_HZ, MAX_HZ]).range([0, innerWidth]);
      yScale = d3.scaleLinear().domain([dbFloor, DB_CEILING]).range([innerHeight, 0]);

      const defs = svg.append('defs');

      // Horizontal perceptual gradient (Bass orange -> Mid amber -> High cyan)
      const specGrad = defs
        .append('linearGradient')
        .attr('id', 'd3-spec-bar-grad')
        .attr('gradientUnits', 'userSpaceOnUse')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', innerWidth)
        .attr('y2', 0);
      specGrad.append('stop').attr('offset', '0%').attr('stop-color', '#ff3d00');
      specGrad.append('stop').attr('offset', '32%').attr('stop-color', '#ff6b00');
      specGrad.append('stop').attr('offset', '60%').attr('stop-color', '#facc15');
      specGrad.append('stop').attr('offset', '85%').attr('stop-color', '#22d3ee');
      specGrad.append('stop').attr('offset', '100%').attr('stop-color', '#38bdf8');

      // Vertical fade fill for area curve mode
      const areaGrad = defs
        .append('linearGradient')
        .attr('id', 'd3-spec-area-grad')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', 1);
      areaGrad.append('stop').attr('offset', '0%').attr('stop-color', '#ff6b00').attr('stop-opacity', 0.52);
      areaGrad.append('stop').attr('offset', '65%').attr('stop-color', '#ff6b00').attr('stop-opacity', 0.14);
      areaGrad.append('stop').attr('offset', '100%').attr('stop-color', '#ff6b00').attr('stop-opacity', 0.01);

      const leftGrad = defs
        .append('linearGradient')
        .attr('id', 'd3-spec-left-grad')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', 1);
      leftGrad.append('stop').attr('offset', '0%').attr('stop-color', '#ff6b00').attr('stop-opacity', 0.36);
      leftGrad.append('stop').attr('offset', '100%').attr('stop-color', '#ff6b00').attr('stop-opacity', 0.02);

      const rightGrad = defs
        .append('linearGradient')
        .attr('id', 'd3-spec-right-grad')
        .attr('x1', 0)
        .attr('y1', 0)
        .attr('x2', 0)
        .attr('y2', 1);
      rightGrad.append('stop').attr('offset', '0%').attr('stop-color', '#38bdf8').attr('stop-opacity', 0.36);
      rightGrad.append('stop').attr('offset', '100%').attr('stop-color', '#38bdf8').attr('stop-opacity', 0.02);

      const clipId = 'd3-spec-plot-clip';
      defs
        .append('clipPath')
        .attr('id', clipId)
        .append('rect')
        .attr('width', innerWidth)
        .attr('height', innerHeight);

      const g = svg.append('g').attr('transform', `translate(${margin.left},${margin.top})`);

      // Subtle band region labels along top edge
      const bandGroup = g.append('g').attr('class', 'band-labels');
      FREQUENCY_BAND_REGIONS.forEach((reg, idx) => {
        const x0 = xScale(reg.minHz);
        const x1 = xScale(reg.maxHz);
        if (idx % 2 === 0) {
          bandGroup
            .append('rect')
            .attr('x', x0)
            .attr('y', 0)
            .attr('width', Math.max(0, x1 - x0))
            .attr('height', innerHeight)
            .attr('fill', 'rgba(255,255,255,0.018)');
        }
        if (x1 - x0 > 38) {
          bandGroup
            .append('text')
            .attr('x', (x0 + x1) / 2)
            .attr('y', -7)
            .attr('text-anchor', 'middle')
            .attr('fill', 'rgba(255,255,255,0.42)')
            .attr('font-size', '10px')
            .attr('font-weight', '600')
            .text(isEs ? reg.labelEs : reg.labelEn);
        }
      });

      // Grid lines
      const dbTicks = dbFloor === -60 ? [-60, -48, -36, -24, -12, -6] : [-80, -65, -50, -35, -20, -6];
      g.append('g')
        .attr('class', 'grid-y')
        .call(
          d3
            .axisLeft(yScale)
            .tickValues(dbTicks)
            .tickSize(-innerWidth)
            .tickFormat(() => ''),
        )
        .call((axisG) => {
          axisG.select('.domain').remove();
          axisG
            .selectAll('line')
            .attr('stroke', 'rgba(255,255,255,0.07)')
            .attr('stroke-dasharray', '2,4');
        });

      g.append('g')
        .attr('class', 'grid-x')
        .attr('transform', `translate(0,${innerHeight})`)
        .call(
          d3
            .axisBottom(xScale)
            .tickValues(AXIS_TICKS)
            .tickSize(-innerHeight)
            .tickFormat(() => ''),
        )
        .call((axisG) => {
          axisG.select('.domain').remove();
          axisG.selectAll('line').attr('stroke', 'rgba(255,255,255,0.05)');
        });

      // Plot data layer clipped cleanly inside axes
      const plotLayer = g.append('g').attr('clip-path', `url(#${clipId})`);

      barsSel = null;
      peaksSel = null;
      areaPath = null;
      strokePath = null;
      peakPath = null;
      stereoAreaL = null;
      stereoLineL = null;
      stereoAreaR = null;
      stereoLineR = null;

      if (mode === 'bars') {
        const logRatio = MAX_HZ / MIN_HZ;
        barsSel = plotLayer
          .selectAll<SVGRectElement, number>('rect.spec-bar')
          .data(barIndexData)
          .enter()
          .append('rect')
          .attr('class', 'spec-bar')
          .attr('x', (i) => xScale(MIN_HZ * Math.pow(logRatio, i / resolution)) + 1)
          .attr('width', (i) => {
            const x0 = xScale(MIN_HZ * Math.pow(logRatio, i / resolution));
            const x1 = xScale(MIN_HZ * Math.pow(logRatio, (i + 1) / resolution));
            return Math.max(1.5, x1 - x0 - 2);
          })
          .attr('y', innerHeight)
          .attr('height', 0)
          .attr('rx', 1.8)
          .attr('fill', 'url(#d3-spec-bar-grad)')
          .attr('opacity', 0.92);

        peaksSel = plotLayer
          .selectAll<SVGLineElement, number>('line.spec-peak')
          .data(barIndexData)
          .enter()
          .append('line')
          .attr('class', 'spec-peak')
          .attr('x1', (i) => xScale(MIN_HZ * Math.pow(logRatio, i / resolution)) + 1)
          .attr('x2', (i) => {
            const x1 = xScale(MIN_HZ * Math.pow(logRatio, (i + 1) / resolution));
            return x1 - 1;
          })
          .attr('y1', innerHeight)
          .attr('y2', innerHeight)
          .attr('stroke', '#ffffff')
          .attr('stroke-width', 1.5)
          .attr('opacity', 0);
      } else if (mode === 'area') {
        areaPath = plotLayer
          .append('path')
          .attr('fill', 'url(#d3-spec-area-grad)');
        peakPath = plotLayer
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', 'rgba(255,255,255,0.48)')
          .attr('stroke-width', 1.2)
          .attr('stroke-dasharray', '3,3');
        strokePath = plotLayer
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', 'url(#d3-spec-bar-grad)')
          .attr('stroke-width', 2.2);
      } else {
        stereoAreaL = plotLayer.append('path').attr('fill', 'url(#d3-spec-left-grad)');
        stereoAreaR = plotLayer.append('path').attr('fill', 'url(#d3-spec-right-grad)');
        stereoLineL = plotLayer
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', '#ff6b00')
          .attr('stroke-width', 2);
        stereoLineR = plotLayer
          .append('path')
          .attr('fill', 'none')
          .attr('stroke', '#38bdf8')
          .attr('stroke-width', 2);
      }

      // Styled axes
      g.append('g')
        .attr('transform', `translate(0,${innerHeight})`)
        .call(
          d3
            .axisBottom(xScale)
            .tickValues(AXIS_TICKS.filter((t) => innerWidth > 460 || t !== 200))
            .tickFormat((d) => formatHzLabel(Number(d)).replace(' Hz', '').replace(' kHz', 'k')),
        )
        .call((axisG) => {
          axisG.select('.domain').attr('stroke', 'rgba(255,255,255,0.16)');
          axisG.selectAll('line').attr('stroke', 'rgba(255,255,255,0.16)');
          axisG
            .selectAll('text')
            .attr('fill', 'rgba(255,255,255,0.62)')
            .attr('font-size', '10px')
            .attr('font-family', 'ui-monospace, SFMono-Regular, monospace');
        });

      g.append('g')
        .call(
          d3
            .axisLeft(yScale)
            .tickValues(dbTicks)
            .tickFormat((d) => `${Number(d)}`),
        )
        .call((axisG) => {
          axisG.select('.domain').remove();
          axisG.selectAll('line').remove();
          axisG
            .selectAll('text')
            .attr('fill', 'rgba(255,255,255,0.52)')
            .attr('font-size', '10px')
            .attr('font-family', 'ui-monospace, SFMono-Regular, monospace');
        });

      // Interactive hover crosshair
      crosshairLine = g
        .append('line')
        .attr('y1', 0)
        .attr('y2', innerHeight)
        .attr('stroke', 'rgba(255,107,0,0.65)')
        .attr('stroke-width', 1)
        .attr('stroke-dasharray', '3,3')
        .style('opacity', 0)
        .style('pointer-events', 'none');

      crosshairDot = g
        .append('circle')
        .attr('r', 4)
        .attr('fill', '#ff6b00')
        .attr('stroke', '#000')
        .attr('stroke-width', 1.5)
        .style('opacity', 0)
        .style('pointer-events', 'none');

      // Transparent interaction overlay
      g.append('rect')
        .attr('width', innerWidth)
        .attr('height', innerHeight)
        .attr('fill', 'transparent')
        .style('cursor', 'crosshair')
        .on('mousemove', (event: MouseEvent) => {
          const [mx] = d3.pointer(event);
          const clampedX = Math.max(0, Math.min(innerWidth, mx));
          const hz = xScale.invert(clampedX);
          hoverFreqRef.current = hz;
          crosshairLine?.attr('x1', clampedX).attr('x2', clampedX).style('opacity', 1);

          const tip = tooltipRef.current;
          if (tip) {
            const note = frequencyToMusicalNote(hz);
            const approxBinIdx = Math.max(
              0,
              Math.min(
                resolution - 1,
                Math.floor((Math.log(hz / MIN_HZ) / Math.log(MAX_HZ / MIN_HZ)) * resolution),
              ),
            );
            const normMag = smoothedRef.current[approxBinIdx] || 0;
            const dbVal = dbFloor + normMag * (DB_CEILING - dbFloor);
            const cy = yScale(dbVal);
            crosshairDot?.attr('cx', clampedX).attr('cy', cy).style('opacity', 1);

            tip.style.opacity = '1';
            const leftPct = ((clampedX + margin.left) / totalWidth) * 100;
            tip.style.left = `${Math.min(82, Math.max(6, leftPct))}%`;
            tip.textContent = `${formatHzLabel(hz)}${note ? ` · ${note.label}` : ''} · ${formatDbShort(dbVal)} dB`;
          }
        })
        .on('mouseleave', () => {
          hoverFreqRef.current = null;
          crosshairLine?.style('opacity', 0);
          crosshairDot?.style('opacity', 0);
          if (tooltipRef.current) {
            tooltipRef.current.style.opacity = '0';
          }
        });
    };

    buildScene();
    const ro = new ResizeObserver(() => buildScene());
    ro.observe(containerEl);

    const areaGen = d3
      .area<{ hz: number; mag: number }>()
      .x((d) => xScale(d.hz))
      .y0(() => innerHeight)
      .y1((d) => yScale(dbFloor + d.mag * (DB_CEILING - dbFloor)))
      .curve(d3.curveMonotoneX);

    const lineGen = d3
      .line<{ hz: number; mag: number }>()
      .x((d) => xScale(d.hz))
      .y((d) => yScale(dbFloor + d.mag * (DB_CEILING - dbFloor)))
      .curve(d3.curveMonotoneX);

    const hasRemainingEnergy = () =>
      smoothedRef.current.some((v) => v > 0.004) ||
      smoothedRRef.current.some((v) => v > 0.004) ||
      peaksRef.current.some((v) => v > 0.01);

    const isAudioActiveNow = () => {
      const localAudio = localAudioRef.current;
      const localLive = Boolean(localPlayingRef.current || (localAudio && !localAudio.paused));
      return Boolean(isPlayingRef.current || localLive || audioFxEngine.hasActiveSignal());
    };

    const scheduleFrame = () => {
      if (isDisposed || rafId !== 0) return;
      if (document.hidden || !isInViewport || frozenRef.current) return;
      lastTs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };

    const tick = (now: number) => {
      rafId = 0;
      if (isDisposed || document.hidden || !isInViewport) return;

      const dtSec = Math.min(0.1, Math.max(0.001, (now - lastTs) / 1000));
      lastTs = now;

      if (!frozenRef.current) {
        // Choose real audio source: standalone file preview if active, otherwise master audioFxEngine
        let activeSignal = false;
        let sampleRate = 48000;
        let fftSize = 1024;
        let freqL: Uint8Array | null = null;
        let freqR: Uint8Array | null = null;
        let monoFreq: Uint8Array | null = null;
        let rmsDb = -60;
        let corr = 0;
        let isClipping = false;

        const localAnalyser = localAnalyserRef.current;
        const localCtx = localCtxRef.current;
        const localAudio = localAudioRef.current;
        const localBuf = localFreqBufRef.current;

        if (
          localAnalyser &&
          localCtx &&
          localCtx.state === 'running' &&
          localAudio &&
          !localAudio.paused &&
          localBuf
        ) {
          localAnalyser.getByteFrequencyData(localBuf);
          activeSignal = true;
          sampleRate = localCtx.sampleRate;
          fftSize = localAnalyser.fftSize;
          monoFreq = localBuf;
          freqL = localBuf;
          freqR = localBuf;
        } else {
          const stereo = audioFxEngine.readStereoSpectralData();
          if (stereo.active) {
            activeSignal = true;
            sampleRate = stereo.sampleRate;
            fftSize = stereo.fftSize;
            freqL = stereo.freqL;
            freqR = stereo.freqR;
            rmsDb = stereo.rmsDb;
            corr = stereo.correlation;
            isClipping = stereo.isClipping;
          } else if (audioFxEngine.hasActiveSignal()) {
            const mono = audioFxEngine.readFrequencyData();
            if (mono) {
              activeSignal = true;
              fftSize = mono.length * 2;
              monoFreq = mono;
              freqL = mono;
              freqR = mono;
            }
          }
        }

        const rawBins =
          mode === 'stereo'
            ? buildStereoLogBins(freqL, freqR, sampleRate, fftSize, resolution, MIN_HZ, MAX_HZ, dbFloor)
            : null;

        const monoSource =
          monoFreq ??
          (freqL && freqR
            ? (() => {
                const avg = new Uint8Array(freqL.length);
                for (let i = 0; i < freqL.length; i += 1) {
                  avg[i] = Math.round(((freqL[i] || 0) + (freqR[i] || 0)) * 0.5);
                }
                return avg;
              })()
            : null);

        const monoBins = buildLogFrequencyBins(
          monoSource,
          sampleRate,
          fftSize,
          resolution,
          MIN_HZ,
          MAX_HZ,
          dbFloor,
        );

        const nextMonoVals = monoBins.map((b) => b.magnitude);
        smoothedRef.current = smoothSpectrumArray(smoothedRef.current, nextMonoVals, 0.72, 0.16);

        if (resetRequestedRef.current) {
          peaksRef.current = new Array(resolution).fill(0);
          holdTimersRef.current = new Array(resolution).fill(0);
          resetRequestedRef.current = false;
        } else {
          const nextPeaks = updatePeakHolds(
            peaksRef.current,
            holdTimersRef.current,
            smoothedRef.current,
            dtSec,
            0.65,
            0.38,
          );
          peaksRef.current = nextPeaks.peaks;
          holdTimersRef.current = nextPeaks.holdTimers;
        }

        // Real signal check: require non-trivial audio energy OR active context
        const energyPresent =
          activeSignal && smoothedRef.current.some((v) => v > 0.012);
        if (energyPresent !== lastSignalFlag) {
          lastSignalFlag = energyPresent;
          setHasSignal(energyPresent);
        }

        // Update D3 SVG nodes directly (zero React reconciliation)
        if (mode === 'bars' && barsSel && peaksSel) {
          barsSel
            .attr('y', (i) => {
              const m = smoothedRef.current[i] || 0;
              return yScale(dbFloor + m * (DB_CEILING - dbFloor));
            })
            .attr('height', (i) => {
              const m = smoothedRef.current[i] || 0;
              const y = yScale(dbFloor + m * (DB_CEILING - dbFloor));
              return Math.max(0, innerHeight - y);
            });

          peaksSel
            .attr('y1', (i) => yScale(dbFloor + (peaksRef.current[i] || 0) * (DB_CEILING - dbFloor)))
            .attr('y2', (i) => yScale(dbFloor + (peaksRef.current[i] || 0) * (DB_CEILING - dbFloor)))
            .attr('opacity', (i) => (peakHoldRef.current && (peaksRef.current[i] || 0) > 0.025 ? 0.85 : 0));
        } else if (mode === 'area' && areaPath && strokePath && peakPath) {
          const points = monoBins.map((b, i) => ({
            hz: b.centerHz,
            mag: smoothedRef.current[i] || 0,
          }));
          const peakPoints = monoBins.map((b, i) => ({
            hz: b.centerHz,
            mag: peaksRef.current[i] || 0,
          }));
          areaPath.datum(points).attr('d', areaGen);
          strokePath.datum(points).attr('d', lineGen);
          peakPath
            .datum(peakPoints)
            .attr('d', peakHoldRef.current ? lineGen : '')
            .attr('opacity', peakHoldRef.current && energyPresent ? 1 : 0);
        } else if (mode === 'stereo' && rawBins && stereoAreaL && stereoLineL && stereoAreaR && stereoLineR) {
          const nextL = rawBins.map((b) => b.left);
          const nextR = rawBins.map((b) => b.right);
          smoothedRef.current = smoothSpectrumArray(smoothedRef.current, nextL, 0.72, 0.16);
          smoothedRRef.current = smoothSpectrumArray(smoothedRRef.current, nextR, 0.72, 0.16);

          const ptsL = rawBins.map((b, i) => ({
            hz: b.centerHz,
            mag: smoothedRef.current[i] || 0,
          }));
          const ptsR = rawBins.map((b, i) => ({
            hz: b.centerHz,
            mag: smoothedRRef.current[i] || 0,
          }));
          stereoAreaL.datum(ptsL).attr('d', areaGen);
          stereoLineL.datum(ptsL).attr('d', lineGen);
          stereoAreaR.datum(ptsR).attr('d', areaGen);
          stereoLineR.datum(ptsR).attr('d', lineGen);
        }

        // Throttled numeric HUD update (~10 Hz)
        if (now - lastHudUpdate > 95) {
          lastHudUpdate = now;
          const peakInfo = detectPeakFrequency(
            monoBins.map((b, i) => ({
              ...b,
              magnitude: smoothedRef.current[i] || 0,
              db: dbFloor + (smoothedRef.current[i] || 0) * (DB_CEILING - dbFloor),
            })),
            0.06,
          );
          if (peakHzRef.current) {
            peakHzRef.current.textContent = peakInfo
              ? `${formatHzLabel(peakInfo.hz)}${peakInfo.note ? ` (${peakInfo.note.label})` : ''}`
              : '—';
          }
          if (monoSource) {
            const bands = computeSpectralBands(monoSource, sampleRate, fftSize);
            if (lowDbRef.current) lowDbRef.current.textContent = `${formatDbShort(bands.lowDb)} dB`;
            if (midDbRef.current) midDbRef.current.textContent = `${formatDbShort(bands.midDb)} dB`;
            if (highDbRef.current) highDbRef.current.textContent = `${formatDbShort(bands.highDb)} dB`;
          } else {
            if (lowDbRef.current) lowDbRef.current.textContent = '−∞ dB';
            if (midDbRef.current) midDbRef.current.textContent = '−∞ dB';
            if (highDbRef.current) highDbRef.current.textContent = '−∞ dB';
          }
          if (rmsDbRef.current) {
            rmsDbRef.current.textContent = activeSignal && rmsDb > -59.5 ? `${formatDbShort(rmsDb)} dB` : '−∞ dB';
          }
          if (corrRef.current) {
            corrRef.current.textContent = activeSignal && !localFileName ? `${corr >= 0 ? '+' : ''}${corr.toFixed(2)}` : '—';
          }
          if (statusBadgeRef.current) {
            statusBadgeRef.current.textContent = energyPresent
              ? isEs
                ? 'EN VIVO'
                : 'LIVE'
              : isEs
                ? 'EN ESPERA'
                : 'IDLE';
          }
          if (clipBadgeRef.current) {
            clipBadgeRef.current.style.opacity = isClipping ? '1' : '0';
          }
        }
      }

      if (
        !isDisposed &&
        !document.hidden &&
        isInViewport &&
        !frozenRef.current &&
        (isAudioActiveNow() || hasRemainingEnergy() || resetRequestedRef.current)
      ) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const wakeLoop = () => {
      if (isDisposed || document.hidden || !isInViewport) return;
      if (frozenRef.current && !resetRequestedRef.current) return;
      scheduleFrame();
    };
    wakeLoopRef.current = wakeLoop;

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId !== 0) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else {
        wakeLoop();
      }
    };

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              isInViewport = entries.some((entry) => entry.isIntersecting);
              if (!isInViewport) {
                if (rafId !== 0) {
                  window.cancelAnimationFrame(rafId);
                  rafId = 0;
                }
              } else {
                wakeLoop();
              }
            },
            { threshold: 0.01 }
          )
        : null;
    if (io) io.observe(containerEl);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    // Draw initial frame, then loop only while visible & audio is active (or decaying)
    scheduleFrame();

    return () => {
      isDisposed = true;
      wakeLoopRef.current = null;
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      io?.disconnect();
      ro.disconnect();
    };
  }, [dbFloor, height, isEs, localFileName, mode, resolution]);

  const modeButtons: Array<{
    id: SpectrumDisplayMode;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'bars', label: isEs ? 'Barras' : 'Bars', icon: BarChart3 },
    { id: 'area', label: isEs ? 'Curva' : 'Curve', icon: TrendingUp },
    { id: 'stereo', label: isEs ? 'Estéreo L/R' : 'Stereo L/R', icon: SplitSquareHorizontal },
  ];

  return (
    <div className={`space-y-4 ${className}`}>
      {/* Hidden standalone audio preview element */}
      <audio
        ref={localAudioRef}
        onPlay={() => setLocalPlaying(true)}
        onPause={() => setLocalPlaying(false)}
        onEnded={() => setLocalPlaying(false)}
        className="hidden"
      />

      {/* Main Card */}
      <div
        className={`rounded-2xl border border-white/10 bg-[#0a0a0a] ${
          compact ? 'p-3.5 sm:p-4 space-y-3' : 'p-4 sm:p-5 space-y-4'
        }`}
      >
        {/* Top Track & Controls Row */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`flex shrink-0 items-center justify-center rounded-xl border border-[#ff6b00]/35 bg-[#ff6b00]/15 text-[#ff852e] ${
                compact ? 'h-8 w-8' : 'h-10 w-10'
              }`}
            >
              <Radio className={compact ? 'h-4 w-4' : 'h-5 w-5'} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="truncate text-sm font-bold text-white sm:text-base">
                  {currentTrackTitle ||
                    (isEs
                      ? 'Analizador de Espectro D3.js'
                      : 'D3.js Spectrum Analyzer')}
                </h2>
                <span
                  ref={statusBadgeRef}
                  className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[10px] font-bold tracking-wider ${
                    hasSignal
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'bg-white/10 text-white/55'
                  }`}
                >
                  {hasSignal ? (isEs ? 'EN VIVO' : 'LIVE') : isEs ? 'EN ESPERA' : 'IDLE'}
                </span>
                <span
                  ref={clipBadgeRef}
                  className="shrink-0 rounded bg-red-500/25 px-1.5 py-0.5 font-mono text-[10px] font-bold text-red-300 transition-opacity"
                  style={{ opacity: 0 }}
                >
                  CLIP
                </span>
              </div>
              <p className="truncate text-xs text-white/55">
                {currentTrackArtist ||
                  (isPlaying
                    ? isEs
                      ? 'Leyendo señal maestra Web Audio FFT'
                      : 'Reading master Web Audio FFT signal'
                    : isEs
                      ? 'Escala logarítmica 20 Hz – 20 kHz en tiempo real'
                      : 'Real-time 20 Hz – 20 kHz logarithmic scale')}
              </p>
            </div>
          </div>

          {/* Standalone local file loader */}
          <div className="flex flex-wrap items-center gap-2">
            {localFileName && (
              <>
                <button
                  type="button"
                  onClick={() => void toggleLocalPlayback()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[#ff6b00] px-3 text-xs font-bold text-black hover:bg-[#ff852e]"
                >
                  {localPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {localPlaying ? (isEs ? 'Pausar' : 'Pause') : isEs ? 'Reproducir' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={cleanupLocalAudio}
                  aria-label={isEs ? 'Quitar archivo local' : 'Clear local file'}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/5 text-white/70 hover:bg-white/10 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-white/15 bg-white/[0.05] px-3 text-xs font-semibold text-white/85 hover:bg-white/10"
            >
              <Upload className="h-3.5 w-3.5 text-[#ff852e]" />
              {isEs ? 'Probar archivo' : 'Test file'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (file) void handleLoadLocalFile(file);
              }}
            />
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={isEs ? 'Ocultar espectro' : 'Hide spectrum'}
                title={isEs ? 'Ocultar espectro' : 'Hide spectrum'}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/15 bg-white/[0.04] text-white/70 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {localError && (
          <p className="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-200">
            {localError}
          </p>
        )}

        {/* Controls Bar */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 border-y border-white/[0.07] ${
            compact ? 'py-2' : 'py-2.5'
          }`}
        >
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Modo de visualización">
            {modeButtons.map((btn) => {
              const Icon = btn.icon;
              const active = mode === btn.id;
              return (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => setMode(btn.id)}
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#ff6b00] text-black'
                      : 'border border-white/10 bg-white/[0.03] text-white/75 hover:bg-white/[0.08] hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{btn.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <select
              aria-label={isEs ? 'Resolución de bandas' : 'Band resolution'}
              value={resolution}
              onChange={(e) => setResolution(Number(e.target.value) as ResolutionOption)}
              className="h-8 rounded-lg border border-white/10 bg-[#141414] px-2.5 font-mono text-xs text-white outline-none focus:border-[#ff6b00]"
            >
              <option value={32}>32 bandas</option>
              <option value={64}>64 bandas</option>
              <option value={96}>96 bandas</option>
            </select>

            <select
              aria-label={isEs ? 'Piso en decibelios' : 'dB floor'}
              value={dbFloor}
              onChange={(e) => setDbFloor(Number(e.target.value) as DbFloorOption)}
              className="h-8 rounded-lg border border-white/10 bg-[#141414] px-2.5 font-mono text-xs text-white outline-none focus:border-[#ff6b00]"
            >
              <option value={-60}>-60 dB</option>
              <option value={-85}>-85 dB</option>
            </select>

            <button
              type="button"
              onClick={() => setPeakHoldEnabled((v) => !v)}
              aria-pressed={peakHoldEnabled}
              className={`h-8 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                peakHoldEnabled
                  ? 'border-[#ff6b00]/50 bg-[#ff6b00]/15 text-[#ff9b52]'
                  : 'border-white/10 bg-white/[0.03] text-white/60 hover:text-white'
              }`}
            >
              Peak Hold
            </button>

            <button
              type="button"
              onClick={() => setFrozen((v) => !v)}
              aria-pressed={frozen}
              className={`inline-flex h-8 items-center gap-1 rounded-lg border px-2.5 text-xs font-semibold transition-colors ${
                frozen
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                  : 'border-white/10 bg-white/[0.03] text-white/75 hover:text-white'
              }`}
            >
              {frozen ? <Play className="h-3 w-3" /> : <Pause className="h-3 w-3" />}
              {frozen ? (isEs ? 'Reanudar' : 'Resume') : isEs ? 'Congelar' : 'Freeze'}
            </button>

            <button
              type="button"
              onClick={handleResetPeaks}
              title={isEs ? 'Reiniciar picos' : 'Reset peaks'}
              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-white/[0.03] text-white/70 hover:bg-white/[0.08] hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* D3 SVG Canvas */}
        <div
          ref={containerRef}
          className="relative w-full overflow-hidden rounded-xl border border-white/[0.07] bg-black/70"
        >
          <svg ref={svgRef} className="block w-full select-none" />

          {/* Interactive frequency readout tooltip */}
          <div
            ref={tooltipRef}
            className="pointer-events-none absolute top-2 rounded-lg border border-[#ff6b00]/45 bg-black/90 px-2.5 py-1 font-mono text-[11px] font-semibold text-white shadow-lg transition-opacity duration-75"
            style={{ opacity: 0 }}
          />

          {/* Honest empty-state overlay when no audio signal is playing */}
          {!hasSignal && !frozen && (
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center gap-1.5 px-4 text-center">
              <Activity className="h-6 w-6 text-white/25" />
              <p className="text-xs font-semibold text-white/60">
                {isEs
                  ? 'Sin señal de audio activa'
                  : 'No active audio signal'}
              </p>
              <p className="text-[11px] text-white/40">
                {isEs
                  ? 'Reproduce una pista en tu biblioteca o pulsa «Probar archivo» arriba.'
                  : 'Play a track from your library or click “Test file” above.'}
              </p>
            </div>
          )}

          {/* Legend for Stereo mode */}
          {mode === 'stereo' && (
            <div className="pointer-events-none absolute right-3 top-2 flex items-center gap-3 rounded-lg border border-white/10 bg-black/70 px-2.5 py-1 font-mono text-[10px] font-semibold">
              <span className="flex items-center gap-1 text-[#ff9b52]">
                <span className="h-2 w-2 rounded-full bg-[#ff6b00]" />L
              </span>
              <span className="flex items-center gap-1 text-sky-300">
                <span className="h-2 w-2 rounded-full bg-[#38bdf8]" />R
              </span>
            </div>
          )}
        </div>

        {/* Live Numeric Readout Strip */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              {isEs ? 'Pico dominante' : 'Peak Freq'}
            </span>
            <span ref={peakHzRef} className="font-mono text-sm font-bold text-[#ff9b52]">
              —
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              {isEs ? 'Graves (<250 Hz)' : 'Low (<250 Hz)'}
            </span>
            <span ref={lowDbRef} className="font-mono text-sm font-bold text-orange-300">
              −∞ dB
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              {isEs ? 'Medios' : 'Mid'}
            </span>
            <span ref={midDbRef} className="font-mono text-sm font-bold text-yellow-200">
              −∞ dB
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              {isEs ? 'Agudos (>2.5 kHz)' : 'High (>2.5 kHz)'}
            </span>
            <span ref={highDbRef} className="font-mono text-sm font-bold text-cyan-300">
              −∞ dB
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              RMS
            </span>
            <span ref={rmsDbRef} className="font-mono text-sm font-bold text-white">
              −∞ dB
            </span>
          </div>
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] px-3 py-2">
            <span className="block text-[10px] font-semibold uppercase tracking-wider text-white/45">
              {isEs ? 'Correlación' : 'Phase Corr.'}
            </span>
            <span ref={corrRef} className="font-mono text-sm font-bold text-white/85">
              —
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
