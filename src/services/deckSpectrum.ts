export type SpectralBandId = 'all' | 'low' | 'mid' | 'high';
export type DominantBand = 'low' | 'mid' | 'high' | 'none';

export interface SpectralBands {
  low: number; // 0..1 normalized RMS energy (< 250 Hz)
  mid: number; // 0..1 normalized RMS energy (250 Hz .. 2500 Hz)
  high: number; // 0..1 normalized RMS energy (> 2500 Hz)
  lowDb: number; // -60..0 dBFS
  midDb: number; // -60..0 dBFS
  highDb: number; // -60..0 dBFS
  peak: number; // 0..1
  dominant: DominantBand;
}

export interface SpectralCrossoverIndices {
  lowEnd: number;
  midEnd: number;
  highEnd: number;
}

/** Standard DJ 3-band crossover frequencies in Hz (ISO/club mixer inspired). */
export const SPECTRAL_LOW_CUT_HZ = 250;
export const SPECTRAL_HIGH_CUT_HZ = 2500;

/**
 * Resolve FFT bin index boundaries for Low (<250 Hz), Mid (250–2500 Hz),
 * and High (>2500 Hz) given sample rate, FFT size, and bin array length.
 */
export function getSpectralCrossoverIndices(
  binCount: number,
  sampleRate = 48000,
  fftSize = 512
): SpectralCrossoverIndices {
  if (binCount <= 0) return { lowEnd: 0, midEnd: 0, highEnd: 0 };
  const safeSr = Number.isFinite(sampleRate) && sampleRate > 8000 ? sampleRate : 48000;
  const safeFft = Number.isFinite(fftSize) && fftSize >= 64 ? fftSize : binCount * 2;
  const hzPerBin = safeSr / safeFft;

  const rawLowEnd = Math.round(SPECTRAL_LOW_CUT_HZ / Math.max(1, hzPerBin));
  const rawMidEnd = Math.round(SPECTRAL_HIGH_CUT_HZ / Math.max(1, hzPerBin));

  const lowEnd = Math.max(1, Math.min(binCount - 2, rawLowEnd));
  const midEnd = Math.max(lowEnd + 1, Math.min(binCount - 1, rawMidEnd));
  return { lowEnd, midEnd, highEnd: binCount };
}

function normToDb(norm: number): number {
  if (!Number.isFinite(norm) || norm <= 1e-4) return -60;
  return Math.max(-60, Math.min(0, 20 * Math.log10(norm)));
}

function sliceRms(freqData: ArrayLike<number>, start: number, end: number): number {
  if (end <= start) return 0;
  let sumSq = 0;
  const count = end - start;
  for (let i = start; i < end; i += 1) {
    const v = (freqData[i] || 0) / 255;
    sumSq += v * v;
  }
  return Math.max(0, Math.min(1, Math.sqrt(sumSq / count)));
}

/**
 * Compute live Low / Mid / High band energy (RMS, 0..1), dBFS values, and dominant band
 * from an FFT byte frequency buffer (`AnalyserNode.getByteFrequencyData`).
 */
export function computeSpectralBands(
  freqData: ArrayLike<number>,
  sampleRate = 48000,
  fftSize = 512
): SpectralBands {
  const len = freqData.length;
  if (len <= 0) {
    return {
      low: 0,
      mid: 0,
      high: 0,
      lowDb: -60,
      midDb: -60,
      highDb: -60,
      peak: 0,
      dominant: 'none',
    };
  }

  const { lowEnd, midEnd, highEnd } = getSpectralCrossoverIndices(len, sampleRate, fftSize);
  // Subtle perceptual weighting so highs read crisply alongside heavy kicks
  const low = Math.min(1, sliceRms(freqData, 0, lowEnd));
  const mid = Math.min(1, sliceRms(freqData, lowEnd, midEnd) * 1.12);
  const high = Math.min(1, sliceRms(freqData, midEnd, highEnd) * 1.38);

  const peak = Math.max(low, mid, high);
  let dominant: DominantBand = 'none';
  if (peak >= 0.04) {
    if (low >= mid && low >= high) dominant = 'low';
    else if (mid >= high) dominant = 'mid';
    else dominant = 'high';
  }

  return {
    low,
    mid,
    high,
    lowDb: normToDb(low),
    midDb: normToDb(mid),
    highDb: normToDb(high),
    peak,
    dominant,
  };
}

/**
 * Smooth fast-attack / gentle-release ballistics for real-time spectral meters.
 */
export function smoothBandValue(
  prev: number,
  next: number,
  attack = 0.58,
  release = 0.14
): number {
  const p = Number.isFinite(prev) ? prev : 0;
  const n = Number.isFinite(next) ? Math.max(0, Math.min(1, next)) : 0;
  const coeff = n >= p ? attack : release;
  return p + (n - p) * coeff;
}

/**
 * Map Low / Mid / High spectral energies (0..1) to crisp DJ waveform RGB color:
 * - Low (<250 Hz): warm orange / red-amber
 * - Mid (250–2500 Hz): bright amber / lime-yellow
 * - High (>2500 Hz): crisp cyan / ice-blue
 */
export function spectralBandRgb(
  low: number,
  mid: number,
  high: number,
  filter: SpectralBandId = 'all'
): [number, number, number] {
  const l = filter === 'all' || filter === 'low' ? Math.max(0, Math.min(1, low)) : 0;
  const m = filter === 'all' || filter === 'mid' ? Math.max(0, Math.min(1, mid)) : 0;
  const h = filter === 'all' || filter === 'high' ? Math.max(0, Math.min(1, high)) : 0;

  if (filter === 'low') {
    return [
      Math.round(180 + l * 75),
      Math.round(52 + l * 62),
      Math.round(28 + l * 22),
    ];
  }
  if (filter === 'mid') {
    return [
      Math.round(135 + m * 105),
      Math.round(165 + m * 70),
      Math.round(35 + m * 42),
    ];
  }
  if (filter === 'high') {
    return [
      Math.round(46 + h * 115),
      Math.round(160 + h * 85),
      Math.round(220 + h * 35),
    ];
  }

  const total = l + m + h;
  if (total < 1e-4) return [72, 92, 110];

  const wl = l / total;
  const wm = m / total;
  const wh = h / total;

  const r = Math.min(255, Math.round(wl * 255 + wm * 238 + wh * 62));
  const g = Math.min(255, Math.round(wl * 94 + wm * 204 + wh * 208));
  const b = Math.min(255, Math.round(wl * 38 + wm * 56 + wh * 252));
  return [r, g, b];
}

export function formatDbShort(db: number): string {
  if (!Number.isFinite(db) || db <= -59.5) return '−∞';
  const rounded = Math.round(db);
  return `${rounded <= 0 ? (rounded < 0 ? '−' : '') : '+'}${Math.abs(rounded)}`;
}

/**
 * Filter band amplitude for isolated visual inspection (Todos / Graves / Medios / Agudos).
 */
export function resolveFilteredAmplitude(
  bands: Pick<SpectralBands, 'low' | 'mid' | 'high'>,
  filter: SpectralBandId
): number {
  if (filter === 'low') return bands.low;
  if (filter === 'mid') return bands.mid;
  if (filter === 'high') return bands.high;
  return Math.max(bands.low, bands.mid, bands.high);
}
