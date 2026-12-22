import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  AudioWaveform,
  Bookmark,
  Download,
  FileEdit,
  Layers,
  Loader2,
  Minus,
  Pause,
  Play,
  Plus,
  Radio,
  SplitSquareVertical,
  Trash2,
  Upload,
} from 'lucide-react';
import { D3SpectrumAnalyzer } from '../components/D3SpectrumAnalyzer';
import {
  BitDepthConverterTool,
  MetadataEditorTool,
  SpectrogramCompareTool,
} from '../components/AudioSubTools';
import {
  WaveformHelpSection,
  type WaveformToolId,
} from '../components/WaveformHelpSection';
import { encodeChannelsToWavBitDepth } from '../services/audioToolsEngine';
import {
  analyzeAudioFileWaveform,
  classifyCrestFactor,
  decodeAudioFileToChannels,
  formatFileSizeMb,
  formatTimeWithTenths,
  SUPPORTED_WAVEFORM_FORMATS,
  type WaveformAnalysisResult,
} from '../services/waveformAnalyzer';
import { triggerBlobDownload } from '../services/wavExporter';

interface WaveformAnnotation {
  id: string;
  timeSec: number;
  text: string;
}

interface WaveformViewerPageProps {
  initialTool?: WaveformToolId;
}

type WaveDisplayMode = 'peaks' | 'rms';

const ZOOM_STEPS = [1, 2, 4, 8, 16, 32];
const ANNOTATIONS_PREFIX = 'drck_waveform_notes_v1_';

function notesKey(result: WaveformAnalysisResult): string {
  return `${ANNOTATIONS_PREFIX}${result.fileName}__${result.fileSizeBytes}`;
}

function loadAnnotations(key: string): WaveformAnnotation[] {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item) =>
          item &&
          typeof item.id === 'string' &&
          typeof item.timeSec === 'number' &&
          Number.isFinite(item.timeSec)
      )
      .map((item) => ({
        id: item.id,
        timeSec: item.timeSec,
        text: typeof item.text === 'string' ? item.text : '',
      }));
  } catch {
    return [];
  }
}

function saveAnnotations(key: string, items: WaveformAnnotation[]): void {
  try {
    localStorage.setItem(key, JSON.stringify(items));
  } catch {
    // ignore storage quota errors
  }
}

export const WaveformViewerPage: React.FC<WaveformViewerPageProps> = ({
  initialTool = 'viewer',
}) => {
  const [activeTool, setActiveTool] = useState<WaveformToolId>(initialTool);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const objectUrlRef = useRef<string | null>(null);
  const playheadTextRef = useRef<HTMLSpanElement | null>(null);
  const currentTimeRef = useRef<number>(0);

  const [isDragging, setIsDragging] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<WaveformAnalysisResult | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  const [splitLR, setSplitLR] = useState(false);
  const [displayMode, setDisplayMode] = useState<WaveDisplayMode>('peaks');
  const [zoomIdx, setZoomIdx] = useState(0);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [showClipMarkers, setShowClipMarkers] = useState(true);
  const [annotations, setAnnotations] = useState<WaveformAnnotation[]>([]);
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);

  const zoom = ZOOM_STEPS[zoomIdx] || 1;

  useEffect(() => {
    setActiveTool(initialTool);
  }, [initialTool]);

  // Cleanup audio object URL and pending analysis on unmount
  useEffect(() => {
    return () => {
      abortRef.current?.abort();
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }
    };
  }, []);

  const storageKey = useMemo(() => (result ? notesKey(result) : null), [result]);

  useEffect(() => {
    if (!storageKey) return;
    saveAnnotations(storageKey, annotations);
  }, [annotations, storageKey]);

  const handleAnalyzeFile = useCallback(async (file: File) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    setError(null);
    setLoading(true);
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setZoomIdx(0);
    setScrollRatio(0);
    setEditingNoteId(null);

    try {
      const analysis = await analyzeAudioFileWaveform(file, {
        bins: 720,
        signal: controller.signal,
      });

      if (controller.signal.aborted) return;

      // Replace previous ObjectURL cleanly
      if (objectUrlRef.current) {
        URL.revokeObjectURL(objectUrlRef.current);
        objectUrlRef.current = null;
      }

      // If AIFF was decoded by our JS PCM fallback (Chrome/Firefox), generate an in-memory
      // WAV playback URL so the user can actually play and seek the track cleanly!
      let nextUrl: string;
      if (analysis.aiffDecodedViaFallback) {
        const decoded = await decodeAudioFileToChannels(file, controller.signal);
        const wavBlob = encodeChannelsToWavBitDepth(decoded.channelData, decoded.sampleRate, 16, false);
        nextUrl = URL.createObjectURL(wavBlob);
      } else {
        nextUrl = URL.createObjectURL(file);
      }
      objectUrlRef.current = nextUrl;

      setResult(analysis);
      setAudioUrl(nextUrl);
      setAnnotations(loadAnnotations(notesKey(analysis)));
      if (playheadTextRef.current) {
        playheadTextRef.current.textContent = `0:00.0 / ${formatTimeWithTenths(analysis.durationSec)}`;
      }
    } catch (err) {
      if ((err as DOMException)?.name === 'AbortError') return;
      setResult(null);
      setAudioUrl(null);
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo analizar el archivo de audio.'
      );
    } finally {
      if (abortRef.current === controller) {
        setLoading(false);
      }
    }
  }, []);

  const togglePlay = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.paused) {
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setError('El navegador bloqueó la reproducción automática de este archivo.');
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  }, [audioUrl]);

  const seekTo = useCallback(
    (timeSec: number) => {
      if (!result) return;
      const clamped = Math.max(0, Math.min(result.durationSec, timeSec));
      currentTimeRef.current = clamped;
      if (audioRef.current) {
        audioRef.current.currentTime = clamped;
      }
      if (playheadTextRef.current) {
        playheadTextRef.current.textContent = `${formatTimeWithTenths(clamped)} / ${formatTimeWithTenths(result.durationSec)}`;
      }
    },
    [result]
  );

  const addAnnotationAt = useCallback(
    (timeSec: number, defaultText = '') => {
      if (!result) return;
      const clamped = Math.max(0, Math.min(result.durationSec, Math.round(timeSec * 100) / 100));
      const newNote: WaveformAnnotation = {
        id: `note_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        timeSec: clamped,
        text: defaultText,
      };
      setAnnotations((prev) =>
        [...prev, newNote].sort((a, b) => a.timeSec - b.timeSec)
      );
      setEditingNoteId(newNote.id);
    },
    [result]
  );

  // Global keyboard shortcuts inside viewer: M to add annotation, Space to toggle play
  useEffect(() => {
    if (activeTool !== 'viewer' || !result) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);
      if (isTyping) return;

      if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        addAnnotationAt(currentTimeRef.current, '');
      } else if (e.code === 'Space') {
        e.preventDefault();
        void togglePlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTool, addAnnotationAt, result, togglePlay]);

  // Draw waveform (live 60fps playhead via rAF, no React setState churn!)
  const drawWaveformToContext = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      width: number,
      height: number,
      data: WaveformAnalysisResult,
      opts: {
        mode: WaveDisplayMode;
        split: boolean;
        viewStartRatio: number;
        viewSpanRatio: number;
        playheadSec: number;
        clipMarkers: boolean;
        notes: WaveformAnnotation[];
      }
    ) => {
      ctx.fillStyle = '#07080c';
      ctx.fillRect(0, 0, width, height);

      const drawLane = (
        arr: Float32Array,
        yTop: number,
        laneH: number,
        color: string,
        label?: string
      ) => {
        const centerY = yTop + laneH * 0.5;
        const halfH = laneH * 0.44;

        // Subtle grid lines
        ctx.fillStyle = 'rgba(255,255,255,0.06)';
        ctx.fillRect(0, centerY - 0.5, width, 1);
        ctx.fillStyle = 'rgba(255,255,255,0.03)';
        ctx.fillRect(0, yTop + laneH * 0.25, width, 1);
        ctx.fillRect(0, yTop + laneH * 0.75, width, 1);

        const len = arr.length;
        const startIdx = opts.viewStartRatio * len;
        const visibleCount = Math.max(1, opts.viewSpanRatio * len);
        const barW = Math.max(1.2, width / Math.min(width, 420));
        const cols = Math.floor(width / barW);

        const playRatio =
          data.durationSec > 0
            ? (opts.playheadSec / data.durationSec - opts.viewStartRatio) / opts.viewSpanRatio
            : 0;
        const playX = playRatio * width;

        for (let c = 0; c < cols; c += 1) {
          const t0 = startIdx + (c / cols) * visibleCount;
          const t1 = startIdx + ((c + 1) / cols) * visibleCount;
          const i0 = Math.max(0, Math.min(len - 1, Math.floor(t0)));
          const i1 = Math.max(i0, Math.min(len - 1, Math.floor(t1)));

          let amp = 0;
          if (opts.mode === 'peaks') {
            for (let i = i0; i <= i1; i += 1) {
              if (arr[i] > amp) amp = arr[i];
            }
          } else {
            let sum = 0;
            for (let i = i0; i <= i1; i += 1) sum += arr[i];
            amp = sum / (i1 - i0 + 1);
          }

          const x = c * barW;
          const bh = Math.max(1, amp * halfH);
          const isPlayed = x <= playX;
          ctx.fillStyle = isPlayed ? color : 'rgba(255,255,255,0.28)';
          ctx.fillRect(x, centerY - bh, Math.max(1, barW - 0.35), bh * 2);
        }

        if (label) {
          ctx.font = '700 11px "JetBrains Mono", monospace';
          ctx.fillStyle = 'rgba(255,255,255,0.75)';
          ctx.fillText(label, 10, yTop + 16);
        }
      };

      if (opts.split && data.channels > 1) {
        const laneH = Math.floor((height - 6) / 2);
        drawLane(
          opts.mode === 'peaks' ? data.peaksL : data.rmsL,
          0,
          laneH,
          '#ff6b00',
          'L'
        );
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(0, laneH + 2, width, 1);
        drawLane(
          opts.mode === 'peaks' ? data.peaksR : data.rmsR,
          laneH + 6,
          laneH,
          '#38bdf8',
          'R'
        );
      } else {
        drawLane(
          opts.mode === 'peaks' ? data.peaks : data.rms,
          0,
          height,
          '#ff6b00'
        );
      }

      // Red clipping markers
      if (opts.clipMarkers && data.durationSec > 0) {
        ctx.fillStyle = 'rgba(248, 113, 113, 0.85)';
        for (const t of data.clippingTimestamps) {
          const norm = (t / data.durationSec - opts.viewStartRatio) / opts.viewSpanRatio;
          if (norm < 0 || norm > 1) continue;
          const x = norm * width;
          ctx.fillRect(x - 0.5, 0, 1.5, height);
        }
      }

      // Annotation pins
      if (data.durationSec > 0) {
        for (const note of opts.notes) {
          const norm = (note.timeSec / data.durationSec - opts.viewStartRatio) / opts.viewSpanRatio;
          if (norm < 0 || norm > 1) continue;
          const x = norm * width;
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(x - 1, 0, 2, height);
          ctx.beginPath();
          ctx.arc(x, 8, 5, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // Live playhead line
      if (data.durationSec > 0) {
        const playNorm = (opts.playheadSec / data.durationSec - opts.viewStartRatio) / opts.viewSpanRatio;
        if (playNorm >= 0 && playNorm <= 1) {
          const px = playNorm * width;
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(px - 1, 0, 2, height);
        }
      }
    },
    []
  );

  useEffect(() => {
    if (!result || activeTool !== 'viewer') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const span = 1 / zoom;
    const maxStart = Math.max(0, 1 - span);
    const startRatio = maxStart * scrollRatio;

    let rafId = 0;
    const render = () => {
      const audio = audioRef.current;
      if (audio && !audio.paused) {
        currentTimeRef.current = audio.currentTime;
      }

      if (playheadTextRef.current) {
        playheadTextRef.current.textContent = `${formatTimeWithTenths(currentTimeRef.current)} / ${formatTimeWithTenths(result.durationSec)}`;
      }

      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const cssW = Math.max(260, canvas.clientWidth || 720);
      const cssH = splitLR && result.channels > 1 ? 260 : 210;
      const targetW = Math.round(cssW * dpr);
      const targetH = Math.round(cssH * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }

      ctx.save();
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawWaveformToContext(ctx, cssW, cssH, result, {
        mode: displayMode,
        split: splitLR,
        viewStartRatio: startRatio,
        viewSpanRatio: span,
        playheadSec: currentTimeRef.current,
        clipMarkers: showClipMarkers,
        notes: annotations,
      });
      ctx.restore();

      if (isPlaying) {
        rafId = window.requestAnimationFrame(render);
      }
    };

    render();
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [
    activeTool,
    annotations,
    displayMode,
    drawWaveformToContext,
    isPlaying,
    result,
    scrollRatio,
    showClipMarkers,
    splitLR,
    zoom,
  ]);

  const handleCanvasClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!result || !canvasRef.current) return;
    const rect = canvasRef.current.getBoundingClientRect();
    const clickRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const span = 1 / zoom;
    const startRatio = Math.max(0, 1 - span) * scrollRatio;
    const targetSec = (startRatio + clickRatio * span) * result.durationSec;

    seekTo(targetSec);
    addAnnotationAt(targetSec, '');
  };

  const handleDownloadPng = () => {
    if (!result) return;
    const W = 1600;
    const H = 640;
    const off = document.createElement('canvas');
    off.width = W;
    off.height = H;
    const ctx = off.getContext('2d');
    if (!ctx) return;

    ctx.fillStyle = '#050507';
    ctx.fillRect(0, 0, W, H);

    // Header text
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 28px "Outfit", system-ui, sans-serif';
    ctx.fillText(result.fileName.slice(0, 72), 48, 56);

    ctx.fillStyle = '#a3a3a3';
    ctx.font = '500 18px "JetBrains Mono", monospace';
    const specs = [
      result.format,
      formatTimeWithTenths(result.durationSec),
      `${(result.sampleRate / 1000).toFixed(1)} kHz`,
      result.channels === 1 ? 'Mono (1ch)' : `Stereo (${result.channels}ch)`,
      result.bitDepth ? `${result.bitDepth}-bit` : '',
      formatFileSizeMb(result.fileSizeBytes),
    ]
      .filter(Boolean)
      .join('  ·  ');
    ctx.fillText(specs, 48, 90);

    // Waveform plot box
    ctx.save();
    ctx.translate(48, 124);
    drawWaveformToContext(ctx, W - 96, 360, result, {
      mode: displayMode,
      split: splitLR,
      viewStartRatio: 0,
      viewSpanRatio: 1,
      playheadSec: currentTimeRef.current,
      clipMarkers: showClipMarkers,
      notes: annotations,
    });
    ctx.strokeStyle = 'rgba(255,255,255,0.12)';
    ctx.lineWidth = 2;
    ctx.strokeRect(0, 0, W - 96, 360);
    ctx.restore();

    // Footer metric cards
    const cards = [
      { label: 'NIVEL DE PICO', value: `${result.peakDbfs > 0 ? '+' : ''}${result.peakDbfs.toFixed(1)} dBFS` },
      { label: 'NIVEL RMS', value: `${result.rmsDbfs.toFixed(1)} dBFS` },
      { label: 'FACTOR DE CRESTA', value: `${result.crestFactorDb.toFixed(1)} dB` },
      { label: 'CLIPPING', value: `${result.clippingPercent.toFixed(3)}%` },
    ];
    const cardW = (W - 96 - 48) / 4;
    cards.forEach((c, i) => {
      const cx = 48 + i * (cardW + 16);
      ctx.fillStyle = '#0f1014';
      ctx.fillRect(cx, 512, cardW, 88);
      ctx.strokeStyle = 'rgba(255,255,255,0.1)';
      ctx.strokeRect(cx, 512, cardW, 88);
      ctx.fillStyle = '#9ca3af';
      ctx.font = '600 13px "JetBrains Mono", monospace';
      ctx.fillText(c.label, cx + 18, 542);
      ctx.fillStyle = i === 0 && result.clippingProbable ? '#f87171' : '#ffffff';
      ctx.font = '700 28px "JetBrains Mono", monospace';
      ctx.fillText(c.value, cx + 18, 578);
    });

    off.toBlob((blob) => {
      if (!blob) return;
      const safeName = result.fileName.replace(/\.[^.]+$/, '') || 'forma-de-onda';
      triggerBlobDownload(blob, `${safeName}-waveform.png`);
    }, 'image/png');
  };

  const crestInfo = result ? classifyCrestFactor(result.crestFactorDb) : null;

  const tabs: Array<{ id: WaveformToolId; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'viewer', label: 'Visor de Forma de Onda', icon: AudioWaveform },
    { id: 'spectrum', label: 'Espectro en Vivo (D3)', icon: Radio },
    { id: 'metadata', label: 'Editor de Metadatos', icon: FileEdit },
    { id: 'spectrogram', label: 'Espectrogramas A/B', icon: Layers },
    { id: 'bitdepth', label: 'Profundidad de Bits', icon: Activity },
  ];

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 pb-16 space-y-6">
      {/* Header */}
      <header className="space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
          <span className="px-2 py-0.5 rounded bg-[#ff6b00]/20 text-[#ff9d52]">Gratis</span>
          <span className="px-2 py-0.5 rounded bg-white/[0.08] text-[#e5e5e5]">Sin subidas</span>
          <span className="px-2 py-0.5 rounded bg-white/[0.08] text-[#e5e5e5]">Sin cuenta</span>
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
          Visor de Forma de Onda de Audio: Ve la Forma de Onda de Cualquier Canción
        </h1>
        <p className="text-sm text-[#c4c4c4] max-w-3xl">
          Arrastra un MP3 o WAV para ver y reproducir su forma de onda, analizar sus picos y volumen, añadir notas y guardarla como imagen — gratis, directo en tu navegador.
        </p>
      </header>

      {/* Module Switcher Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-white/[0.1] pb-3" role="tablist">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const selected = activeTool === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setActiveTool(tab.id)}
              className={`h-9 px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors ${
                selected
                  ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                  : 'bg-[#0d0d0d] hover:bg-[#171717] border-white/[0.1] text-[#d4d4d4]'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Main Tool Area */}
      {activeTool === 'spectrum' && <D3SpectrumAnalyzer height={320} />}
      {activeTool === 'metadata' && <MetadataEditorTool />}
      {activeTool === 'spectrogram' && <SpectrogramCompareTool />}
      {activeTool === 'bitdepth' && <BitDepthConverterTool />}

      {activeTool === 'viewer' && (
        <div className="space-y-5">
          {/* Hidden audio element for real playback */}
          <audio
            ref={audioRef}
            src={audioUrl || undefined}
            preload="auto"
            onEnded={() => setIsPlaying(false)}
            onPause={() => setIsPlaying(false)}
            onPlay={() => setIsPlaying(true)}
            onTimeUpdate={(e) => {
              currentTimeRef.current = e.currentTarget.currentTime;
            }}
          />

          {/* Drag & Drop Zone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const f = e.dataTransfer.files?.[0];
              if (f) void handleAnalyzeFile(f);
            }}
            className={`rounded-2xl border-2 border-dashed p-6 sm:p-8 text-center transition-colors ${
              isDragging
                ? 'bg-[#ff6b00]/10 border-[#ff6b00]'
                : 'bg-[#0d0d0d] border-white/[0.16] hover:border-white/[0.28]'
            }`}
          >
            <AudioWaveform className="w-9 h-9 text-[#ff6b00] mx-auto mb-2.5" />
            <h2 className="font-display text-lg font-bold text-white">
              Suelta tu archivo de audio aquí
            </h2>
            <p className="text-xs text-[#a3a3a3] mt-1">
              Compatible con MP3, FLAC, WAV, OGG, M4A, AIFF
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={loading}
                className="h-10 px-5 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-50 text-black text-sm font-bold inline-flex items-center gap-2 transition-colors"
              >
                {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                <span>{loading ? 'Analizando...' : 'Elegir archivo'}</span>
              </button>
            </div>
            <div className="mt-4 flex flex-wrap justify-center gap-1.5 font-mono text-[11px] text-[#c4c4c4]">
              {SUPPORTED_WAVEFORM_FORMATS.map((fmt) => (
                <span
                  key={fmt}
                  className="px-2.5 py-0.5 rounded bg-white/[0.06] border border-white/[0.08]"
                >
                  {fmt}
                </span>
              ))}
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".mp3,.flac,.wav,.ogg,.m4a,.aiff,.aif,.aac,.opus,.webm,audio/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleAnalyzeFile(f);
                e.target.value = '';
              }}
            />
          </div>

          {error && (
            <div className="rounded-xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {result && (
            <>
              {result.warnings.length > 0 && (
                <div className="space-y-1.5">
                  {result.warnings.map((w) => (
                    <div
                      key={w}
                      className="rounded-xl bg-amber-500/10 border border-amber-500/30 px-4 py-2.5 text-xs text-amber-200 flex items-start gap-2"
                    >
                      <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                      <span>{w}</span>
                    </div>
                  ))}
                </div>
              )}

              {/* Technical File Specs Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
                {[
                  { label: 'Archivo', value: result.fileName, mono: false },
                  { label: 'Formato', value: result.format, mono: true },
                  { label: 'Duración', value: formatTimeWithTenths(result.durationSec), mono: true },
                  { label: 'Frec. de Muestreo', value: `${(result.sampleRate / 1000).toFixed(1)} kHz`, mono: true },
                  {
                    label: 'Canales',
                    value: result.channels === 1 ? 'Mono (1ch)' : `Stereo (${result.channels}ch)`,
                    mono: true,
                  },
                  {
                    label: 'Tamaño',
                    value: `${formatFileSizeMb(result.fileSizeBytes)}${result.bitDepth ? ` · ${result.bitDepth}b` : ''}`,
                    mono: true,
                  },
                ].map((spec) => (
                  <div
                    key={spec.label}
                    className="rounded-xl bg-[#0d0d0d] border border-white/[0.08] p-3 min-w-0"
                  >
                    <div className="text-[10.5px] uppercase tracking-wider text-[#8e8e8e] font-semibold">
                      {spec.label}
                    </div>
                    <div
                      title={spec.value}
                      className={`text-xs sm:text-sm font-bold text-white truncate mt-1 ${
                        spec.mono ? 'font-mono-tabular' : ''
                      }`}
                    >
                      {spec.value}
                    </div>
                  </div>
                ))}
              </div>

              {/* Waveform Canvas + Toolbar */}
              <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void togglePlay()}
                      className="h-9 px-3.5 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                      <span>{isPlaying ? 'Pausar' : 'Reproducir'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setSplitLR((v) => !v)}
                      disabled={result.channels < 2}
                      aria-pressed={splitLR}
                      className={`h-9 px-3 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 disabled:opacity-40 ${
                        splitLR
                          ? 'bg-[#38bdf8] border-[#38bdf8] text-black'
                          : 'bg-white/[0.05] hover:bg-white/[0.1] border-white/[0.1] text-white'
                      }`}
                    >
                      <SplitSquareVertical className="w-3.5 h-3.5" />
                      <span>División L/R</span>
                    </button>

                    <div className="inline-flex rounded-lg bg-black/50 border border-white/[0.1] p-0.5">
                      {(
                        [
                          { id: 'rms' as WaveDisplayMode, label: 'RMS' },
                          { id: 'peaks' as WaveDisplayMode, label: 'Picos' },
                        ]
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setDisplayMode(m.id)}
                          aria-pressed={displayMode === m.id}
                          className={`h-8 px-3 rounded-md text-xs font-semibold transition-colors ${
                            displayMode === m.id
                              ? 'bg-white text-black'
                              : 'text-[#a3a3a3] hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      onClick={() => setShowClipMarkers((v) => !v)}
                      aria-pressed={showClipMarkers}
                      className={`h-9 px-3 rounded-lg text-xs font-semibold border ${
                        showClipMarkers
                          ? 'bg-red-500/20 border-red-400/50 text-red-200'
                          : 'bg-white/[0.05] border-white/[0.1] text-[#a3a3a3]'
                      }`}
                    >
                      Marcas Clip
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {/* Zoom controls */}
                    <div className="inline-flex items-center rounded-lg bg-black/50 border border-white/[0.1] h-9 px-1 gap-1 font-mono text-xs">
                      <span className="px-1.5 text-[#8e8e8e] hidden sm:inline">Zoom</span>
                      <button
                        type="button"
                        onClick={() => setZoomIdx((i) => Math.max(0, i - 1))}
                        disabled={zoomIdx === 0}
                        aria-label="Alejar zoom"
                        className="w-7 h-7 rounded hover:bg-white/[0.1] disabled:opacity-35 inline-flex items-center justify-center text-white"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-9 text-center font-bold text-white">{zoom}x</span>
                      <button
                        type="button"
                        onClick={() => setZoomIdx((i) => Math.min(ZOOM_STEPS.length - 1, i + 1))}
                        disabled={zoomIdx === ZOOM_STEPS.length - 1}
                        aria-label="Acercar zoom"
                        className="w-7 h-7 rounded hover:bg-white/[0.1] disabled:opacity-35 inline-flex items-center justify-center text-white"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={handleDownloadPng}
                      className="h-9 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1.5"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Descargar</span>
                    </button>
                  </div>
                </div>

                {/* High-DPI Canvas */}
                <canvas
                  ref={canvasRef}
                  onClick={handleCanvasClick}
                  title="Haz clic para saltar y añadir una anotación (o pulsa M)"
                  className="w-full block rounded-xl border border-white/[0.08] cursor-crosshair bg-[#07080c]"
                />

                {/* Time readout + horizontal zoom pan */}
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span
                    ref={playheadTextRef}
                    className="font-mono-tabular text-xs font-bold text-[#ff9d52]"
                  >
                    0:00.0 / {formatTimeWithTenths(result.durationSec)}
                  </span>

                  {zoom > 1 && (
                    <label className="flex items-center gap-2 text-[11px] font-mono text-[#a3a3a3] flex-1 max-w-sm">
                      <span>Desplazar</span>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.005}
                        value={scrollRatio}
                        onChange={(e) => setScrollRatio(Number(e.target.value))}
                        className="flex-1 accent-[#ff6b00] cursor-pointer"
                      />
                    </label>
                  )}

                  <span className="text-[11px] text-[#8e8e8e]">
                    Clic en la onda o pulsa <kbd className="px-1.5 py-0.5 rounded bg-white/[0.08] text-white font-mono">M</kbd> para anotar
                  </span>
                </div>
              </div>

              {/* 4 Diagnostic Metric Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div
                  className={`rounded-2xl p-4 border ${
                    result.clippingProbable
                      ? 'bg-red-500/10 border-red-500/35'
                      : 'bg-[#0d0d0d] border-white/[0.08]'
                  }`}
                >
                  <div className="text-xs text-[#a3a3a3] font-medium">Nivel de Pico</div>
                  <div
                    className={`font-mono-tabular text-2xl font-bold mt-1 ${
                      result.clippingProbable ? 'text-red-400' : 'text-white'
                    }`}
                  >
                    {result.peakDbfs > 0 ? `+${result.peakDbfs.toFixed(1)}` : result.peakDbfs.toFixed(1)} dBFS
                  </div>
                  <div className="text-[11px] mt-1 font-medium flex items-center justify-between gap-2">
                    <span className={result.clippingProbable ? 'text-red-300' : 'text-emerald-400'}>
                      {result.clippingProbable ? 'Clipping probable' : 'Sin picos críticos'}
                    </span>
                    <span className="font-mono text-[#9ca3af]">
                      TP {result.truePeakDbfs > 0 ? '+' : ''}
                      {result.truePeakDbfs.toFixed(1)}
                    </span>
                  </div>
                </div>

                <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4">
                  <div className="text-xs text-[#a3a3a3] font-medium">Nivel RMS</div>
                  <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                    {result.rmsDbfs.toFixed(1)} dBFS
                  </div>
                  <div className="text-[11px] text-[#8e8e8e] mt-1">
                    Energía media real (todos los canales)
                  </div>
                </div>

                <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4">
                  <div className="text-xs text-[#a3a3a3] font-medium">Factor de Cresta</div>
                  <div className="font-mono-tabular text-2xl font-bold text-white mt-1">
                    {result.crestFactorDb.toFixed(1)} dB
                  </div>
                  {crestInfo && (
                    <div
                      className={`text-[11px] mt-1 font-medium ${
                        crestInfo.tone === 'danger'
                          ? 'text-red-400'
                          : crestInfo.tone === 'warn'
                            ? 'text-amber-400'
                            : 'text-emerald-400'
                      }`}
                    >
                      {crestInfo.label}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4">
                  <div className="text-xs text-[#a3a3a3] font-medium">Clipping</div>
                  <div
                    className={`font-mono-tabular text-2xl font-bold mt-1 ${
                      result.clippingPercent > 0 ? 'text-red-400' : 'text-emerald-400'
                    }`}
                  >
                    {result.clippingPercent.toFixed(3)}%
                  </div>
                  <div className="text-[11px] text-[#8e8e8e] mt-1 font-mono">
                    {result.clippingTimestamps.length} eventos
                    {result.clippingTruncated ? '+' : ''}
                  </div>
                </div>
              </div>

              {/* Quick clipping timestamps strip */}
              {result.clippingTimestamps.length > 0 && (
                <div className="rounded-2xl bg-[#0d0d0d] border border-red-500/20 p-4 space-y-2">
                  <div className="text-xs font-semibold text-red-300">
                    Saltar a marcas de clipping ({result.clippingTimestamps.length}
                    {result.clippingTruncated ? '+' : ''})
                  </div>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto">
                    {result.clippingTimestamps.slice(0, 48).map((ts, idx) => (
                      <button
                        key={`${ts}_${idx}`}
                        type="button"
                        onClick={() => seekTo(ts)}
                        className="px-2 py-1 rounded bg-red-500/15 hover:bg-red-500 hover:text-white border border-red-500/30 font-mono text-[11px] text-red-200 transition-colors"
                      >
                        {formatTimeWithTenths(ts)}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Annotations panel */}
              <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Bookmark className="w-4 h-4 text-[#38bdf8]" />
                    <h3 className="text-sm font-bold text-white">
                      Anotaciones <span className="font-mono text-[#38bdf8] ml-1">{annotations.length}</span>
                    </h3>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => addAnnotationAt(currentTimeRef.current, '')}
                      className="h-8 px-3 rounded-lg bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black border border-[#38bdf8]/40 text-xs font-semibold text-[#7dd3fc] transition-colors"
                    >
                      + Añadir aquí (M)
                    </button>
                    {annotations.length > 0 && (
                      <button
                        type="button"
                        onClick={() => setAnnotations([])}
                        className="h-8 px-2.5 rounded-lg bg-white/[0.05] hover:bg-red-500/20 text-xs text-[#a3a3a3] hover:text-red-300"
                      >
                        Limpiar
                      </button>
                    )}
                  </div>
                </div>

                {annotations.length === 0 ? (
                  <p className="text-xs text-[#8e8e8e] py-2">
                    Haz clic en la forma de onda o pulsa <strong className="text-white">M</strong> para agregar anotaciones.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {annotations.map((note) => (
                      <div
                        key={note.id}
                        className="flex flex-wrap sm:flex-nowrap items-center gap-2 rounded-xl bg-black/50 border border-white/[0.08] p-2.5"
                      >
                        <button
                          type="button"
                          onClick={() => seekTo(note.timeSec)}
                          className="h-7 px-2.5 rounded-md bg-[#38bdf8]/20 hover:bg-[#38bdf8] hover:text-black font-mono text-xs font-bold text-[#7dd3fc] shrink-0 transition-colors"
                        >
                          {formatTimeWithTenths(note.timeSec)}
                        </button>
                        <input
                          type="text"
                          value={note.text}
                          autoFocus={editingNoteId === note.id}
                          placeholder="Escribe una nota (ej. Drop, clipping audible, entrada voz)..."
                          onChange={(e) => {
                            const val = e.target.value;
                            setAnnotations((prev) =>
                              prev.map((n) => (n.id === note.id ? { ...n, text: val } : n))
                            );
                          }}
                          onBlur={() => {
                            if (editingNoteId === note.id) setEditingNoteId(null);
                          }}
                          className="flex-1 min-w-[160px] h-8 px-2.5 rounded-md bg-transparent border border-transparent focus:border-white/[0.15] focus:bg-black/60 text-xs text-white placeholder:text-[#666] focus:outline-none"
                        />
                        <button
                          type="button"
                          aria-label="Eliminar anotación"
                          onClick={() =>
                            setAnnotations((prev) => prev.filter((n) => n.id !== note.id))
                          }
                          className="w-7 h-7 rounded-md hover:bg-red-500/20 text-[#8e8e8e] hover:text-red-300 inline-flex items-center justify-center shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Feedback, Related Tools, Loudness War Guide & 17 FAQs */}
      <WaveformHelpSection
        activeTool={activeTool}
        onSelectTool={(tool) => {
          setActiveTool(tool);
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />
    </div>
  );
};
