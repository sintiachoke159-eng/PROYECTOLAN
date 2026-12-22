/**
 * Pure logarithmic FFT frequency binning, peak-hold ballistics,
 * and musical note conversion helpers for the D3.js real-time spectrum analyzer.
 */

export interface SpectrumBin {
  index: number;
  freqStartHz: number;
  freqEndHz: number;
  centerHz: number;
  /** Normalized amplitude 0..1 mapped from byte FFT or dB range. */
  magnitude: number;
  /** Estimated dBFS value clamped to [dbFloor, dbCeiling]. */
  db: number;
}

export interface StereoSpectrumBin {
  index: number;
  freqStartHz: number;
  freqEndHz: number;
  centerHz: number;
  left: number;
  right: number;
  leftDb: number;
  rightDb: number;
}

export interface MusicalNoteInfo {
  note: string;
  octave: number;
  cents: number;
  label: string;
}

export interface SpectrumPeakInfo {
  hz: number;
  magnitude: number;
  db: number;
  note: MusicalNoteInfo | null;
}

export interface FrequencyBandRegion {
  id: string;
  labelEs: string;
  labelEn: string;
  minHz: number;
  maxHz: number;
}

export const FREQUENCY_BAND_REGIONS: readonly FrequencyBandRegion[] = [
  { id: 'sub', labelEs: 'Sub', labelEn: 'Sub', minHz: 20, maxHz: 60 },
  { id: 'bass', labelEs: 'Graves', labelEn: 'Bass', minHz: 60, maxHz: 250 },
  { id: 'lowmid', labelEs: 'Med-Gr', labelEn: 'Low-Mid', minHz: 250, maxHz: 1000 },
  { id: 'mid', labelEs: 'Medios', labelEn: 'Mid', minHz: 1000, maxHz: 4000 },
  { id: 'highmid', labelEs: 'Presencia', labelEn: 'Presence', minHz: 4000, maxHz: 8000 },
  { id: 'air', labelEs: 'Agudos', labelEn: 'Air', minHz: 8000, maxHz: 20000 },
];

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function formatHzLabel(hz: number): string {
  if (!Number.isFinite(hz) || hz <= 0) return '0 Hz';
  if (hz >= 1000) {
    const khz = hz / 1000;
    return khz >= 10 ? `${Math.round(khz)} kHz` : `${khz % 1 === 0 ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
  }
  return `${Math.round(hz)} Hz`;
}

export function frequencyToMusicalNote(hz: number): MusicalNoteInfo | null {
  if (!Number.isFinite(hz) || hz < 16 || hz > 16000) return null;
  const midiFloat = 69 + 12 * Math.log2(hz / 440);
  const midi = Math.round(midiFloat);
  const cents = Math.round((midiFloat - midi) * 100);
  const noteIdx = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const note = NOTE_NAMES[noteIdx];
  return {
    note,
    octave,
    cents,
    label: `${note}${octave}`,
  };
}

/**
 * Map a linear FFT byte magnitude (0..255) to a dBFS value using the analyser's window,
 * then re-normalize to 0..1 against the requested display floor (e.g. -60 dB or -85 dB).
 */
export function byteToDb(
  byteVal: number,
  analyserMinDb = -85,
  analyserMaxDb = -6,
): number {
  const norm = Math.max(0, Math.min(1, byteVal / 255));
  if (norm <= 0) return analyserMinDb;
  return analyserMinDb + norm * (analyserMaxDb - analyserMinDb);
}

export function normalizeDbForDisplay(
  db: number,
  displayFloorDb = -85,
  displayCeilingDb = -6,
): number {
  if (!Number.isFinite(db)) return 0;
  const span = Math.max(1, displayCeilingDb - displayFloorDb);
  return Math.max(0, Math.min(1, (db - displayFloorDb) / span));
}

function sampleLinearRange(
  freqData: ArrayLike<number>,
  freqStartHz: number,
  freqEndHz: number,
  hzPerBin: number,
): number {
  const maxBin = freqData.length - 1;
  if (maxBin < 0) return 0;

  const exactStart = freqStartHz / hzPerBin;
  const exactEnd = freqEndHz / hzPerBin;

  if (exactEnd - exactStart < 1) {
    // Interpolate linearly when log band is narrower than a single FFT bin (low frequencies)
    const center = Math.max(0, Math.min(maxBin, (exactStart + exactEnd) * 0.5));
    const lowIdx = Math.floor(center);
    const highIdx = Math.min(maxBin, lowIdx + 1);
    const frac = center - lowIdx;
    const v0 = freqData[lowIdx] || 0;
    const v1 = freqData[highIdx] || 0;
    return v0 + (v1 - v0) * frac;
  }

  const startIdx = Math.max(0, Math.min(maxBin, Math.floor(exactStart)));
  const endIdx = Math.max(startIdx, Math.min(maxBin, Math.ceil(exactEnd)));
  // Peak-weighted average preserves sharp harmonics and kick spikes in wider high bands
  let sum = 0;
  let peak = 0;
  let count = 0;
  for (let i = startIdx; i <= endIdx; i += 1) {
    const v = freqData[i] || 0;
    sum += v;
    if (v > peak) peak = v;
    count += 1;
  }
  const avg = count > 0 ? sum / count : 0;
  return avg * 0.45 + peak * 0.55;
}

/**
 * Convert linear Web Audio FFT byte data into perceptually spaced logarithmic frequency bins.
 */
export function buildLogFrequencyBins(
  freqData: ArrayLike<number> | null | undefined,
  sampleRate = 48000,
  fftSize = 1024,
  barCount = 64,
  minHz = 20,
  maxHz = 20000,
  displayFloorDb = -85,
  analyserMinDb = -85,
  analyserMaxDb = -6,
): SpectrumBin[] {
  const safeCount = Math.max(8, Math.min(192, Math.floor(barCount)));
  const safeSr = Number.isFinite(sampleRate) && sampleRate > 8000 ? sampleRate : 48000;
  const nyquist = safeSr / 2;
  const safeMin = Math.max(15, Math.min(minHz, nyquist * 0.5));
  const safeMax = Math.max(safeMin * 2, Math.min(maxHz, nyquist));
  const ratio = safeMax / safeMin;
  const safeFft = Number.isFinite(fftSize) && fftSize >= 64 ? fftSize : 1024;
  const hzPerBin = safeSr / safeFft;

  const result: SpectrumBin[] = new Array(safeCount);
  const hasData = Boolean(freqData && freqData.length > 0);

  for (let i = 0; i < safeCount; i += 1) {
    const t0 = i / safeCount;
    const t1 = (i + 1) / safeCount;
    const freqStartHz = safeMin * Math.pow(ratio, t0);
    const freqEndHz = safeMin * Math.pow(ratio, t1);
    const centerHz = Math.sqrt(freqStartHz * freqEndHz);

    const rawByte = hasData
      ? sampleLinearRange(freqData!, freqStartHz, freqEndHz, hzPerBin)
      : 0;
    const db = byteToDb(rawByte, analyserMinDb, analyserMaxDb);
    const magnitude = rawByte > 0 ? normalizeDbForDisplay(db, displayFloorDb, analyserMaxDb) : 0;

    result[i] = {
      index: i,
      freqStartHz,
      freqEndHz,
      centerHz,
      magnitude,
      db: Math.max(displayFloorDb, Math.min(analyserMaxDb, db)),
    };
  }

  return result;
}

/**
 * Convert stereo L/R linear FFT buffers into matched logarithmic bins.
 */
export function buildStereoLogBins(
  freqL: ArrayLike<number> | null | undefined,
  freqR: ArrayLike<number> | null | undefined,
  sampleRate = 48000,
  fftSize = 1024,
  barCount = 64,
  minHz = 20,
  maxHz = 20000,
  displayFloorDb = -85,
): StereoSpectrumBin[] {
  const binsL = buildLogFrequencyBins(freqL, sampleRate, fftSize, barCount, minHz, maxHz, displayFloorDb);
  const binsR = buildLogFrequencyBins(freqR, sampleRate, fftSize, barCount, minHz, maxHz, displayFloorDb);

  return binsL.map((l, idx) => {
    const r = binsR[idx];
    return {
      index: l.index,
      freqStartHz: l.freqStartHz,
      freqEndHz: l.freqEndHz,
      centerHz: l.centerHz,
      left: l.magnitude,
      right: r.magnitude,
      leftDb: l.db,
      rightDb: r.db,
    };
  });
}

/**
 * Apply fast-attack / gentle-release exponential smoothing in place.
 */
export function smoothSpectrumArray(
  prev: number[],
  next: readonly number[],
  attack = 0.65,
  release = 0.18,
): number[] {
  const len = next.length;
  const out = prev.length === len ? prev : new Array<number>(len).fill(0);
  for (let i = 0; i < len; i += 1) {
    const p = Number.isFinite(out[i]) ? out[i] : 0;
    const n = Number.isFinite(next[i]) ? Math.max(0, Math.min(1, next[i])) : 0;
    const coeff = n >= p ? attack : release;
    out[i] = p + (n - p) * coeff;
  }
  return out;
}

/**
 * Classic peak-hold ballistics with hold delay followed by linear gravity decay.
 */
export function updatePeakHolds(
  peaks: number[],
  holdTimers: number[],
  current: readonly number[],
  dtSec: number,
  holdDurationSec = 0.55,
  decayPerSec = 0.38,
): { peaks: number[]; holdTimers: number[] } {
  const len = current.length;
  const nextPeaks = peaks.length === len ? peaks : new Array<number>(len).fill(0);
  const nextTimers = holdTimers.length === len ? holdTimers : new Array<number>(len).fill(0);
  const safeDt = Math.max(0, Math.min(0.25, Number.isFinite(dtSec) ? dtSec : 0.016));

  for (let i = 0; i < len; i += 1) {
    const c = Math.max(0, Math.min(1, current[i] || 0));
    if (c >= nextPeaks[i]) {
      nextPeaks[i] = c;
      nextTimers[i] = holdDurationSec;
    } else if (nextTimers[i] > 0) {
      nextTimers[i] = Math.max(0, nextTimers[i] - safeDt);
    } else {
      nextPeaks[i] = Math.max(c, nextPeaks[i] - decayPerSec * safeDt);
    }
  }

  return { peaks: nextPeaks, holdTimers: nextTimers };
}

/**
 * Find the strongest frequency bin for live peak frequency & musical note readout.
 */
export function detectPeakFrequency(
  bins: readonly SpectrumBin[],
  minMagnitude = 0.04,
): SpectrumPeakInfo | null {
  let best: SpectrumBin | null = null;
  for (let i = 0; i < bins.length; i += 1) {
    const b = bins[i];
    if (!best || b.magnitude > best.magnitude) {
      best = b;
    }
  }
  if (!best || best.magnitude < minMagnitude) return null;
  return {
    hz: best.centerHz,
    magnitude: best.magnitude,
    db: best.db,
    note: frequencyToMusicalNote(best.centerHz),
  };
}
