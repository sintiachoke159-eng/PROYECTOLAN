import React, { useEffect, useRef } from 'react';
import { audioFxEngine } from '../services/audioFxEngine';
import {
  computeSpectralBands,
  getSpectralCrossoverIndices,
  smoothBandValue,
  spectralBandRgb,
} from '../services/deckSpectrum';

interface LiveVisualizerProps {
  active: boolean;
  mode?: 'bars' | 'wave';
  height?: number;
  className?: string;
}

export const LiveVisualizer: React.FC<LiveVisualizerProps> = ({
  active,
  mode = 'bars',
  height = 120,
  className = '',
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let rafId = 0;
    let phase = 0;
    let sLow = 0;
    let sMid = 0;
    let sHigh = 0;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const w = Math.max(100, Math.floor(rect.width * dpr));
      const h = Math.max(60, Math.floor(height * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
    };

    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(canvas);

    const draw = () => {
      phase += active ? 0.06 : 0.015;
      const w = canvas.width;
      const h = canvas.height;
      const dpr = Math.min(2, window.devicePixelRatio || 1);

      ctx.clearRect(0, 0, w, h);

      const hasSignal = active && audioFxEngine.hasActiveSignal();
      const freq = hasSignal ? audioFxEngine.readFrequencyData() : null;
      const bands = freq ? computeSpectralBands(freq, 48000, freq.length * 2) : null;

      sLow = smoothBandValue(sLow, bands ? bands.low : 0, 0.56, 0.14);
      sMid = smoothBandValue(sMid, bands ? bands.mid : 0, 0.56, 0.14);
      sHigh = smoothBandValue(sHigh, bands ? bands.high : 0, 0.62, 0.16);

      const meterReserve = 16 * dpr;
      const vizH = Math.max(30 * dpr, h - meterReserve);

      if (mode === 'wave') {
        const wave = hasSignal ? audioFxEngine.readWaveformData() : null;
        const samples = wave ? wave.length : 96;

        // Ambient 3-band spectral glow bars behind the live waveform
        if (hasSignal && freq) {
          const [r, g, b] = spectralBandRgb(sLow, sMid, sHigh);
          ctx.lineWidth = 2.6 * dpr;
          ctx.strokeStyle = `rgb(${r},${g},${b})`;
          ctx.beginPath();
          for (let i = 0; i < samples; i++) {
            const x = (i / (samples - 1)) * w;
            const norm = (wave![i] - 128) / 128;
            const y = vizH / 2 + norm * (vizH * 0.44);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.stroke();

          // Separate subtle low (orange) & high (cyan) energy contours
          const drawContour = (amp: number, color: string, freqMul: number, speedMul: number) => {
            ctx.lineWidth = 1.15 * dpr;
            ctx.strokeStyle = color;
            ctx.beginPath();
            for (let i = 0; i < samples; i++) {
              const x = (i / (samples - 1)) * w;
              const env = Math.sin((i / (samples - 1)) * Math.PI);
              const norm = Math.sin(i * freqMul + phase * speedMul) * amp * 0.36 * env;
              const y = vizH / 2 + norm * vizH;
              if (i === 0) ctx.moveTo(x, y);
              else ctx.lineTo(x, y);
            }
            ctx.stroke();
          };
          drawContour(sLow, 'rgba(255,90,38,0.5)', 0.14, 1.0);
          drawContour(sHigh, 'rgba(56,189,248,0.55)', 0.38, -1.5);
        } else {
          ctx.lineWidth = 1.5 * dpr;
          ctx.strokeStyle = 'rgba(255,255,255,0.22)';
          ctx.beginPath();
          ctx.moveTo(0, vizH / 2);
          ctx.lineTo(w, vizH / 2);
          ctx.stroke();
        }
      } else {
        const barCount = Math.max(24, Math.min(54, Math.floor(w / (10 * dpr))));
        const gap = 2.5 * dpr;
        const barW = Math.max(2 * dpr, (w - gap * (barCount - 1)) / barCount);
        const len = freq ? freq.length : 128;
        const { lowEnd, midEnd } = getSpectralCrossoverIndices(len, 48000, len * 2);

        for (let i = 0; i < barCount; i++) {
          const zoneRatio = i / Math.max(1, barCount - 1);
          const isLow = zoneRatio < 0.28;
          const isMid = !isLow && zoneRatio < 0.65;
          let level = 0;
          if (freq) {
            let bIdx: number;
            if (isLow) {
              bIdx = Math.min(lowEnd - 1, Math.floor((zoneRatio / 0.28) * lowEnd));
            } else if (isMid) {
              bIdx = Math.min(
                midEnd - 1,
                lowEnd + Math.floor(((zoneRatio - 0.28) / 0.37) * Math.max(1, midEnd - lowEnd))
              );
            } else {
              bIdx = Math.min(
                len - 1,
                midEnd + Math.floor(((zoneRatio - 0.65) / 0.35) * Math.max(1, len - midEnd) * 0.72)
              );
            }
            level = (freq[Math.max(0, bIdx)] || 0) / 255;
            if (!isLow && !isMid) level = Math.min(1, level * 1.25);
          } else {
            level = 0.04;
          }

          const barH = Math.max(3 * dpr, Math.min(vizH - 4 * dpr, level * (vizH - 6 * dpr)));
          const x = i * (barW + gap);
          const y = vizH - barH;

          const grad = ctx.createLinearGradient(0, y, 0, vizH);
          if (isLow) {
            grad.addColorStop(0, '#ffae7a');
            grad.addColorStop(0.5, '#ff6b00');
            grad.addColorStop(1, '#dc3c1e');
          } else if (isMid) {
            grad.addColorStop(0, '#fef08a');
            grad.addColorStop(0.5, '#e4c236');
            grad.addColorStop(1, '#9a8414');
          } else {
            grad.addColorStop(0, '#e0f2fe');
            grad.addColorStop(0.45, '#38bdf8');
            grad.addColorStop(1, '#0284c7');
          }
          ctx.fillStyle = hasSignal ? grad : 'rgba(255,255,255,0.12)';
          ctx.fillRect(x, y, barW, barH);
        }
      }

      // Compact bottom LO / MD / HI live band strip
      const stripY = vizH + 5 * dpr;
      const stripH = 6 * dpr;
      const segGap = 6 * dpr;
      const segW = (w - segGap * 2) / 3;
      const items = [
        { val: sLow, color: '#ff5a26', label: 'LO' },
        { val: sMid, color: '#e4c236', label: 'MD' },
        { val: sHigh, color: '#38bdf8', label: 'HI' },
      ];
      ctx.font = `700 ${Math.round(8.5 * dpr)}px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textBaseline = 'middle';
      items.forEach((it, idx) => {
        const sx = idx * (segW + segGap);
        ctx.fillStyle = 'rgba(255,255,255,0.5)';
        ctx.textAlign = 'left';
        ctx.fillText(it.label, sx, stripY + stripH * 0.5);
        const barX = sx + 17 * dpr;
        const barMaxW = Math.max(12 * dpr, segW - 19 * dpr);
        ctx.fillStyle = 'rgba(255,255,255,0.08)';
        ctx.fillRect(barX, stripY, barMaxW, stripH);
        ctx.fillStyle = it.color;
        ctx.fillRect(barX, stripY, barMaxW * it.val, stripH);
      });

      rafId = window.requestAnimationFrame(draw);
    };

    rafId = window.requestAnimationFrame(draw);
    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
    };
  }, [active, height, mode]);

  return (
    <canvas
      ref={canvasRef}
      style={{ height }}
      aria-label="Visualizador espectral de audio en vivo"
      className={`w-full block ${className}`}
    />
  );
};

