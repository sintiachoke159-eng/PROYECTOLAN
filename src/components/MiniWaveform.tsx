import React, { useEffect, useRef, useState } from 'react';
import { usePlaybackProgress } from '../context/PlaybackProgressContext';
import { usePlayer } from '../context/PlayerContext';
import {
  extractWaveformData,
  getCachedWaveform,
  type WaveformData,
} from '../services/waveformExtractor';

interface MiniWaveformProps {
  trackId: string;
  active?: boolean;
  playing?: boolean;
  trackDurationMs?: number;
  width?: number;
  height?: number;
  fluid?: boolean;
  className?: string;
}

const ActiveWaveformOverlay: React.FC<{
  trackDurationMs?: number;
  playing: boolean;
}> = ({ trackDurationMs = 0, playing }) => {
  const { durationMs, seek } = usePlayer();
  const progressMs = usePlaybackProgress();
  const effectiveDurationMs = durationMs > 0 ? durationMs : trackDurationMs;
  const ratio =
    effectiveDurationMs > 0
      ? Math.max(0, Math.min(1, progressMs / effectiveDurationMs))
      : 0;
  const pct = ratio * 100;

  const handleSeek = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (effectiveDurationMs <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const nextRatio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    void seek(Math.round(nextRatio * effectiveDurationMs));
  };

  return (
    <div
      onClick={handleSeek}
      onDoubleClick={(e) => e.stopPropagation()}
      role="presentation"
      className="absolute inset-0 cursor-pointer"
    >
      {/* Dim unplayed section to the right of the playhead */}
      <div
        aria-hidden="true"
        className="absolute top-0 bottom-0 right-0 bg-[#090a0e]/62 pointer-events-none"
        style={{ left: `${pct}%` }}
      />
      {/* Subtle glow along the played section */}
      <div
        aria-hidden="true"
        className="absolute top-0 bottom-0 left-0 bg-[#ff6b00]/12 border-b border-[#ff9142]/70 pointer-events-none"
        style={{ width: `${pct}%` }}
      />
      {/* Crisp vertical white playhead line */}
      <div
        aria-hidden="true"
        className="absolute top-0 bottom-0 w-[2px] bg-white pointer-events-none"
        style={{
          left: `clamp(0px, calc(${pct}% - 1px), calc(100% - 2px))`,
          boxShadow: playing
            ? '0 0 6px rgba(255, 255, 255, 0.95), 0 0 2px rgba(255, 107, 0, 0.85)'
            : '0 0 4px rgba(255, 255, 255, 0.7)',
        }}
      >
        <span className="absolute -top-[1px] left-1/2 -translate-x-1/2 w-[5px] h-[3px] rounded-b-[1px] bg-white" />
      </div>
    </div>
  );
};

const MAX_CONCURRENT_DECODES = 2;
let activeDecodes = 0;
const decodeQueue: Array<() => void> = [];

function scheduleDecode(task: () => Promise<void>) {
  decodeQueue.push(() => {
    activeDecodes += 1;
    task().finally(() => {
      activeDecodes -= 1;
      const next = decodeQueue.shift();
      if (next) next();
    });
  });
  drainQueue();
}

function drainQueue() {
  while (activeDecodes < MAX_CONCURRENT_DECODES && decodeQueue.length > 0) {
    const next = decodeQueue.shift();
    if (next) next();
  }
}

export const MiniWaveform: React.FC<MiniWaveformProps> = ({
  trackId,
  active = false,
  playing = false,
  trackDurationMs = 0,
  width = 168,
  height = 22,
  fluid = false,
  className = '',
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState(width);
  const [waveform, setWaveform] = useState<WaveformData | null>(() =>
    getCachedWaveform(trackId)
  );
  const [inView, setInView] = useState(false);

  const renderWidth = fluid ? Math.max(48, Math.round(measuredWidth)) : width;

  // Measure parent width dynamically when fluid mode is enabled
  useEffect(() => {
    if (!fluid) return;
    const node = wrapperRef.current;
    if (!node) return;
    let rafId = 0;
    const update = () => {
      const nextW = Math.round(node.clientWidth);
      if (nextW > 0) {
        setMeasuredWidth((prev) => (Math.abs(prev - nextW) >= 1 ? nextW : prev));
      }
    };
    const scheduleUpdate = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        update();
      });
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(scheduleUpdate);
    observer.observe(node);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [fluid]);

  // Sync if another view (e.g. AutomixEditor) already cached the waveform
  useEffect(() => {
    setWaveform(getCachedWaveform(trackId));
  }, [trackId]);

  // Lazy-observe row visibility so large libraries only decode visible tracks
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin: '120px 0px' }
    );
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [trackId]);

  // Queue real Web Audio waveform extraction once visible
  useEffect(() => {
    if (!inView) return;
    const cached = getCachedWaveform(trackId);
    if (cached && cached.real) {
      setWaveform(cached);
      return;
    }

    let cancelled = false;
    scheduleDecode(async () => {
      if (cancelled) return;
      const data = await extractWaveformData(trackId, 96);
      if (!cancelled && data) {
        setWaveform(data);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [inView, trackId]);

  // Draw VirtualDJ-inspired compact horizontal waveform onto DPR-scaled canvas
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(renderWidth * dpr);
    canvas.height = Math.round(height * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, renderWidth, height);

    const midY = height / 2;

    if (!waveform || !waveform.real) {
      ctx.fillStyle = active ? 'rgba(255, 107, 0, 0.25)' : 'rgba(29, 134, 178, 0.35)';
      ctx.fillRect(0, midY - 1, renderWidth, 2);
      ctx.fillStyle = active ? 'rgba(255, 107, 0, 0.14)' : 'rgba(42, 168, 204, 0.18)';
      ctx.fillRect(0, midY - 2.5, renderWidth, 5);
      return;
    }

    const { peaks } = waveform;
    const bins = peaks.length;
    const barStep = renderWidth / bins;
    const maxAmp = height / 2 - 1.5;

    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 1, renderWidth, height - 2);

    ctx.fillStyle = active ? 'rgba(255, 148, 70, 0.4)' : 'rgba(56, 189, 248, 0.25)';
    ctx.fillRect(0, midY - 0.5, renderWidth, 1);

    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (active) {
      grad.addColorStop(0, playing ? '#ff9d4d' : '#ff7e1f');
      grad.addColorStop(0.5, '#ff6b00');
      grad.addColorStop(1, '#c85000');
    } else {
      grad.addColorStop(0, '#4cc3ea');
      grad.addColorStop(0.5, '#2689b8');
      grad.addColorStop(1, '#1a5f82');
    }
    ctx.fillStyle = grad;

    for (let i = 0; i < bins; i += 1) {
      const amp = Math.max(1.2, peaks[i] * maxAmp);
      const x = i * barStep;
      const w = Math.max(1, barStep - 0.25);
      ctx.fillRect(x, midY - amp, w, amp * 2);
    }

    ctx.fillStyle = active
      ? 'rgba(255, 224, 190, 0.32)'
      : 'rgba(155, 228, 255, 0.24)';
    for (let i = 0; i < bins; i += 2) {
      const amp = Math.max(0.8, peaks[i] * maxAmp * 0.42);
      const x = i * barStep;
      const w = Math.max(1, barStep * 1.4);
      ctx.fillRect(x, midY - amp, w, amp * 2);
    }
  }, [active, height, playing, renderWidth, waveform]);

  if (fluid) {
    return (
      <div ref={wrapperRef} className={`relative w-full overflow-hidden rounded-[2px] ${className}`}>
        <canvas
          ref={canvasRef}
          style={{ width: '100%', height: `${height}px` }}
          aria-hidden="true"
          className="block rounded-[2px]"
        />
        {active && (
          <ActiveWaveformOverlay trackDurationMs={trackDurationMs} playing={playing} />
        )}
      </div>
    );
  }

  return (
    <div
      className={`relative inline-block overflow-hidden rounded-[2px] ${className}`}
      style={{ width: `${width}px`, height: `${height}px` }}
    >
      <canvas
        ref={canvasRef}
        style={{ width: `${width}px`, height: `${height}px` }}
        aria-hidden="true"
        className="block rounded-[2px]"
      />
      {active && (
        <ActiveWaveformOverlay trackDurationMs={trackDurationMs} playing={playing} />
      )}
    </div>
  );
};
