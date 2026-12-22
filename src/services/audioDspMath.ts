import type { MoodId } from '../types/spotify';
import { getKeyFromPitchMode, inferTrackMood } from './musicAnalysis';

const MIN_BPM = 70;
const MAX_BPM = 175;
export const DSP_FEATURES_VERSION = 3;
export const WAVEFORM_DSP_ALGO_VERSION = 3;

export type WavBitDepthDsp = 16 | 24 | 32;

export interface RawTrackAnalysisResult {
  bpm: number | null;
  cueSec: number;
  outroEndSec: number | null;
  musicalKey: string | null;
  camelot: string | null;
  energy: number | null;
  valence: number | null;
  rhythmScore: number | null;
  suggestedMood: MoodId | null;
  analyzed: boolean;
  featuresVersion: number;
}

export interface RawWaveformResult {
  peaks: Float32Array;
  peaksL: Float32Array;
  peaksR: Float32Array;
  rmsL: Float32Array;
  rmsR: Float32Array;
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  durationSec: number;
  real: boolean;
  algoVersion: number;
}

export interface GoertzelTarget {
  pc: number;
  coeff: number;
}

function normalizeBpmOctave(bpm: number): number {
  let out = bpm;
  while (out < 78) out *= 2;
  while (out > 165) out /= 2;
  return Math.round(out);
}

export function computeRmsEnvelopeFromChannels(
  ch0: Float32Array,
  ch1: Float32Array | null,
  sampleRate: number,
  startSec: number,
  lengthSec: number,
  framesPerSec = 40
): Float32Array {
  const startIdx = Math.max(0, Math.floor(startSec * sampleRate));
  const totalSamples = Math.min(ch0.length - startIdx, Math.floor(lengthSec * sampleRate));
  const frameSize = Math.max(128, Math.round(sampleRate / framesPerSec));
  const numFrames = Math.floor(totalSamples / frameSize);
  const energy = new Float32Array(Math.max(0, numFrames));
  if (numFrames <= 0) return energy;

  for (let f = 0; f < numFrames; f += 1) {
    let sum = 0;
    let count = 0;
    const base = startIdx + f * frameSize;
    for (let i = 0; i < frameSize; i += 4) {
      const s0 = ch0[base + i] || 0;
      const s = ch1 ? 0.5 * (s0 + (ch1[base + i] || 0)) : s0;
      sum += s * s;
      count += 1;
    }
    energy[f] = Math.sqrt(sum / Math.max(1, count));
  }
  return energy;
}

function detectCueSec(ch0: Float32Array, ch1: Float32Array | null, sampleRate: number): number {
  const duration = ch0.length / sampleRate;
  if (!Number.isFinite(duration) || duration < 6) return 0;

  const framesPerSec = 40;
  const scanSec = Math.min(duration * 0.5, 40);
  const env = computeRmsEnvelopeFromChannels(ch0, ch1, sampleRate, 0, scanSec, framesPerSec);
  if (env.length < 16) return 0;

  const sorted = Array.from(env).sort((a, b) => a - b);
  const p78 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.78))] || 0;
  if (p78 <= 1e-4) return 0;

  const hitThreshold = p78 * 0.36;
  const sustainThreshold = p78 * 0.28;

  const initialFrames = Math.min(env.length, Math.round(framesPerSec * 0.3));
  let initialHits = 0;
  for (let f = 0; f < initialFrames; f += 1) {
    if (env[f] >= hitThreshold) initialHits += 1;
  }
  if (initialHits >= Math.max(2, Math.floor(initialFrames * 0.35))) {
    return 0;
  }

  const sustainWindow = Math.round(framesPerSec * 0.45);
  for (let f = 0; f < env.length - sustainWindow; f += 1) {
    if (env[f] >= hitThreshold) {
      let sum = 0;
      let activeCount = 0;
      for (let j = 0; j < sustainWindow; j += 1) {
        const val = env[f + j];
        sum += val;
        if (val >= sustainThreshold * 0.85) activeCount += 1;
      }
      const avg = sum / sustainWindow;
      if (avg >= sustainThreshold && activeCount >= Math.floor(sustainWindow * 0.4)) {
        const rawSec = f / framesPerSec;
        const cue = Math.max(0, rawSec - 0.06);
        return cue < 0.35 ? 0 : Number(cue.toFixed(2));
      }
    }
  }

  return 0;
}

function detectOutroEndSec(ch0: Float32Array, ch1: Float32Array | null, sampleRate: number): number | null {
  const duration = ch0.length / sampleRate;
  if (!Number.isFinite(duration) || duration < 14) return null;

  const framesPerSec = 20;
  const tailScanSec = Math.min(duration * 0.45, 35);
  const tailStartSec = Math.max(0, duration - tailScanSec);
  const env = computeRmsEnvelopeFromChannels(ch0, ch1, sampleRate, tailStartSec, tailScanSec, framesPerSec);
  if (env.length < 10) return null;

  const refEnv = computeRmsEnvelopeFromChannels(
    ch0,
    ch1,
    sampleRate,
    duration * 0.35,
    Math.min(18, duration * 0.3),
    20
  );
  const sortedRef = Array.from(refEnv).sort((a, b) => a - b);
  const p70 = sortedRef[Math.min(sortedRef.length - 1, Math.floor(sortedRef.length * 0.7))] || 0;
  if (p70 <= 1e-4) return null;

  const keepThreshold = p70 * 0.24;
  for (let f = env.length - 1; f >= 0; f -= 1) {
    if (env[f] >= keepThreshold) {
      const lastActiveSec = tailStartSec + (f + 1) / framesPerSec;
      if (duration - lastActiveSec >= 1.5 && lastActiveSec > 10) {
        return Number(lastActiveSec.toFixed(2));
      }
      return null;
    }
  }
  return null;
}

function estimateBpmAndRhythm(
  ch0: Float32Array,
  ch1: Float32Array | null,
  sampleRate: number
): { bpm: number | null; rhythmScore: number | null } {
  const duration = ch0.length / sampleRate;
  if (!Number.isFinite(duration) || duration < 4) return { bpm: null, rhythmScore: null };

  const sliceSec = Math.min(35, duration);
  const startSec = duration > 45 ? Math.max(0, (duration - sliceSec) * 0.45) : 0;
  const framesPerSec = 43;
  const energy = computeRmsEnvelopeFromChannels(ch0, ch1, sampleRate, startSec, sliceSec, framesPerSec);
  const numFrames = energy.length;
  if (numFrames < 100) return { bpm: null, rhythmScore: null };

  const onset = new Float32Array(numFrames);
  let meanOnset = 0;
  for (let f = 1; f < numFrames; f += 1) {
    const diff = energy[f] - energy[f - 1];
    const val = diff > 0 ? diff : 0;
    onset[f] = val;
    meanOnset += val;
  }
  meanOnset /= numFrames;
  if (meanOnset <= 1e-6) return { bpm: null, rhythmScore: 10 };

  let onsetEnergy = 0;
  for (let f = 0; f < numFrames; f += 1) {
    const centered = Math.max(0, onset[f] - meanOnset * 0.55);
    onset[f] = centered;
    onsetEnergy += centered * centered;
  }
  const onsetRms = onsetEnergy / numFrames;

  const effectiveFps = numFrames / sliceSec;
  const minLag = Math.max(2, Math.floor((60 / MAX_BPM) * effectiveFps));
  const maxLag = Math.min(Math.floor(numFrames / 2), Math.ceil((60 / MIN_BPM) * effectiveFps));
  if (maxLag <= minLag) return { bpm: null, rhythmScore: null };

  const scores = new Float32Array(maxLag + 2);
  let bestLag = -1;
  let bestScore = -1;
  let bestRawNorm = 0;

  for (let lag = minLag; lag <= maxLag; lag += 1) {
    let corr = 0;
    const limit = numFrames - lag;
    for (let i = 0; i < limit; i += 1) {
      corr += onset[i] * onset[i + lag];
    }
    const norm = corr / limit;
    const candBpm = (60 * effectiveFps) / lag;
    const prior = Math.exp(-Math.pow((candBpm - 118) / 55, 2));
    const weighted = norm * (0.75 + 0.25 * prior);
    scores[lag] = weighted;
    if (weighted > bestScore) {
      bestScore = weighted;
      bestLag = lag;
      bestRawNorm = norm;
    }
  }

  if (bestLag <= 0 || bestScore <= 0) return { bpm: null, rhythmScore: null };

  let refinedLag = bestLag;
  if (bestLag > minLag && bestLag < maxLag) {
    const prev = scores[bestLag - 1];
    const curr = scores[bestLag];
    const next = scores[bestLag + 1];
    const denom = prev - 2 * curr + next;
    if (Math.abs(denom) > 1e-9) {
      const delta = 0.5 * ((prev - next) / denom);
      if (Math.abs(delta) < 1) {
        refinedLag = bestLag + delta;
      }
    }
  }

  const rawBpm = (60 * effectiveFps) / refinedLag;
  const bpm = Number.isFinite(rawBpm) ? normalizeBpmOctave(rawBpm) : null;
  const clarityRatio = onsetRms > 1e-9 ? bestRawNorm / onsetRms : 0;
  const rhythmScore = Math.max(8, Math.min(100, Math.round(clarityRatio * 145)));
  return { bpm, rhythmScore };
}

// Krumhansl-Schmuckler pitch-class key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

function pearsonCorr(a: number[], b: number[]): number {
  let sumA = 0;
  let sumB = 0;
  for (let i = 0; i < 12; i += 1) {
    sumA += a[i];
    sumB += b[i];
  }
  const meanA = sumA / 12;
  const meanB = sumB / 12;
  let num = 0;
  let denA = 0;
  let denB = 0;
  for (let i = 0; i < 12; i += 1) {
    const da = a[i] - meanA;
    const db = b[i] - meanB;
    num += da * db;
    denA += da * da;
    denB += db * db;
  }
  const denom = Math.sqrt(denA * denB);
  return denom > 1e-9 ? num / denom : 0;
}

/** Build Goertzel resonator targets for C3 (130.81 Hz) through B5 (987.77 Hz) at sample rate sr. */
export function buildGoertzelTargets(sr: number): GoertzelTarget[] {
  const targetFreqs: GoertzelTarget[] = [];
  for (let midi = 48; midi < 84; midi += 1) {
    const freq = 440 * Math.pow(2, (midi - 69) / 12);
    if (freq >= sr * 0.45) continue;
    const w = (2 * Math.PI * freq) / sr;
    targetFreqs.push({ pc: midi % 12, coeff: 2 * Math.cos(w) });
  }
  return targetFreqs;
}

/** Run Goertzel across every sample (stride 1) so detected pitch classes match sr exactly. */
export function accumulateGoertzelChroma(
  slice: Float32Array,
  targets: GoertzelTarget[],
  chroma: number[]
): void {
  const len = slice.length;
  for (const tf of targets) {
    let s1 = 0;
    let s2 = 0;
    const coeff = tf.coeff;
    for (let n = 0; n < len; n += 1) {
      const s0 = slice[n] + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if (power > 0) chroma[tf.pc] += Math.sqrt(power);
  }
}

function estimateTonalityAndEnergy(
  ch0: Float32Array,
  ch1: Float32Array | null,
  sampleRate: number
): {
  musicalKey: string | null;
  camelot: string | null;
  energy: number | null;
  valence: number | null;
} {
  const totalLen = ch0.length;
  const duration = totalLen / sampleRate;
  if (!Number.isFinite(duration) || duration < 4) {
    return { musicalKey: null, camelot: null, energy: null, valence: null };
  }

  const midStart = Math.floor(Math.min(totalLen - 1, totalLen * 0.2));
  const midLen = Math.min(totalLen - midStart, Math.floor(sampleRate * 24));
  let rmsSum = 0;
  let rmsCount = 0;
  let zcrCount = 0;
  let prevSample = 0;

  for (let i = 0; i < midLen; i += 4) {
    const idx = midStart + i;
    const s0 = ch0[idx] || 0;
    const s = ch1 ? 0.5 * (s0 + (ch1[idx] || 0)) : s0;
    rmsSum += s * s;
    rmsCount += 1;
    if ((s >= 0 && prevSample < 0) || (s < 0 && prevSample >= 0)) {
      zcrCount += 1;
    }
    prevSample = s;
  }

  const rms = Math.sqrt(rmsSum / Math.max(1, rmsCount));
  const energy = Math.max(5, Math.min(100, Math.round(Math.pow(Math.min(1, rms / 0.26), 0.72) * 100)));
  const zcrRate = zcrCount / Math.max(1, rmsCount);

  const chroma = new Array<number>(12).fill(0);
  const winSize = Math.min(4096, Math.max(1024, Math.floor(sampleRate * 0.09)));
  const numWindows = 8;
  const bodyStart = Math.floor(totalLen * 0.15);
  const bodySpan = Math.max(winSize, Math.floor(totalLen * 0.7) - winSize);

  const targetFreqs = buildGoertzelTargets(sampleRate);

  const hanning = new Float32Array(winSize);
  for (let n = 0; n < winSize; n += 1) {
    hanning[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / (winSize - 1));
  }

  for (let wIdx = 0; wIdx < numWindows; wIdx += 1) {
    const start = Math.min(
      totalLen - winSize,
      bodyStart + Math.floor((bodySpan * wIdx) / Math.max(1, numWindows - 1))
    );
    if (start < 0) continue;

    const slice = new Float32Array(winSize);
    for (let n = 0; n < winSize; n += 1) {
      const s0 = ch0[start + n] || 0;
      const s = ch1 ? 0.5 * (s0 + (ch1[start + n] || 0)) : s0;
      slice[n] = s * hanning[n];
    }

    accumulateGoertzelChroma(slice, targetFreqs, chroma);
  }

  const totalChroma = chroma.reduce((sum, v) => sum + v, 0);
  if (totalChroma <= 1e-6) {
    const baseValence = Math.max(10, Math.min(95, Math.round(zcrRate * 110 + energy * 0.25)));
    return { musicalKey: null, camelot: null, energy, valence: baseValence };
  }

  for (let i = 0; i < 12; i += 1) {
    chroma[i] /= totalChroma;
  }

  let bestCorr = -Infinity;
  let bestPc = 0;
  let bestMode: 'major' | 'minor' = 'minor';

  for (let root = 0; root < 12; root += 1) {
    const rotated = new Array<number>(12);
    for (let i = 0; i < 12; i += 1) {
      rotated[i] = chroma[(i + root) % 12];
    }
    const maj = pearsonCorr(rotated, MAJOR_PROFILE);
    if (maj > bestCorr) {
      bestCorr = maj;
      bestPc = root;
      bestMode = 'major';
    }
    const min = pearsonCorr(rotated, MINOR_PROFILE);
    if (min > bestCorr) {
      bestCorr = min;
      bestPc = root;
      bestMode = 'minor';
    }
  }

  const info = getKeyFromPitchMode(bestPc, bestMode);
  const modeBias = bestMode === 'major' ? 18 : -10;
  const brightPart = Math.min(60, Math.max(0, zcrRate * 130));
  const valence = Math.max(
    8,
    Math.min(98, Math.round(32 + brightPart + energy * 0.2 + modeBias))
  );

  return {
    musicalKey: info?.key || null,
    camelot: info?.camelot || null,
    energy,
    valence,
  };
}

/**
 * Pure DSP analysis running identically on either a Web Worker or main thread:
 * BPM, rhythm clarity, cue/outro detection, Goertzel chromagram / Camelot key,
 * energy, brightness/valence, and suggested mood.
 */
export function computeTrackAnalysisFromChannels(
  channelData: Float32Array[],
  sampleRate: number,
  fallbackBpm: number | null = null
): RawTrackAnalysisResult {
  const ch0 = channelData[0];
  if (!ch0 || ch0.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return {
      bpm: fallbackBpm,
      cueSec: 0,
      outroEndSec: null,
      musicalKey: null,
      camelot: null,
      energy: null,
      valence: null,
      rhythmScore: null,
      suggestedMood: null,
      analyzed: false,
      featuresVersion: DSP_FEATURES_VERSION,
    };
  }
  const ch1 = channelData.length > 1 ? channelData[1] : null;
  const { bpm: detectedBpm, rhythmScore } = estimateBpmAndRhythm(ch0, ch1, sampleRate);
  const bpm = detectedBpm ?? fallbackBpm ?? null;
  const cueSec = detectCueSec(ch0, ch1, sampleRate);
  const outroEndSec = detectOutroEndSec(ch0, ch1, sampleRate);
  const { musicalKey, camelot, energy, valence } = estimateTonalityAndEnergy(ch0, ch1, sampleRate);
  const suggestedMood = inferTrackMood({
    bpm,
    musicalKey,
    camelot,
    energy,
    valence,
    rhythmScore,
  });

  return {
    bpm,
    cueSec,
    outroEndSec,
    musicalKey,
    camelot,
    energy,
    valence,
    rhythmScore,
    suggestedMood,
    analyzed: true,
    featuresVersion: DSP_FEATURES_VERSION,
  };
}

/**
 * Pure 3-band RGB + stereo peak/RMS waveform extraction matching VirtualDJ-style
 * transient and dynamic range envelopes.
 */
export function computeWaveformFromChannels(
  channel0: Float32Array,
  channel1: Float32Array | null,
  durationSec: number,
  bins: number
): RawWaveformResult | null {
  const totalSamples = channel0.length;
  if (totalSamples === 0 || bins <= 0) return null;

  const peaks = new Float32Array(bins);
  const peaksL = new Float32Array(bins);
  const peaksR = new Float32Array(bins);
  const rmsL = new Float32Array(bins);
  const rmsR = new Float32Array(bins);
  const low = new Float32Array(bins);
  const mid = new Float32Array(bins);
  const high = new Float32Array(bins);

  const blockSize = Math.max(1, Math.floor(totalSamples / bins));
  const stride = Math.max(1, Math.floor(blockSize / 512));

  let maxPeak = 0.001;
  let maxStereoPeak = 0.001;
  let maxLow = 0.001;
  let maxMid = 0.001;
  let maxHigh = 0.001;

  let lp = 0;
  let lp2 = 0;
  let prev = 0;

  for (let b = 0; b < bins; b += 1) {
    const start = b * blockSize;
    const end = Math.min(totalSamples, start + blockSize);
    let sumPeak = 0;
    let sumPeakL = 0;
    let sumPeakR = 0;
    let sumSqL = 0;
    let sumSqR = 0;
    let sumLow = 0;
    let sumMid = 0;
    let sumHigh = 0;
    let count = 0;

    for (let i = start; i < end; i += stride) {
      const sL = channel0[i];
      const sR = channel1 ? channel1[i] : sL;
      const s = (sL + sR) * 0.5;
      const abs = Math.abs(s);
      const absL = Math.abs(sL);
      const absR = Math.abs(sR);
      if (abs > sumPeak) sumPeak = abs;
      if (absL > sumPeakL) sumPeakL = absL;
      if (absR > sumPeakR) sumPeakR = absR;
      sumSqL += sL * sL;
      sumSqR += sR * sR;

      lp += 0.08 * (s - lp);
      lp2 += 0.34 * (s - lp2);
      const lVal = Math.abs(lp);
      const mVal = Math.abs(lp2 - lp);
      const hVal = Math.abs(s - prev) * 0.7;
      prev = s;

      sumLow += lVal;
      sumMid += mVal;
      sumHigh += hVal;
      count += 1;
    }

    const n = Math.max(1, count);
    const avgLow = sumLow / n;
    const avgMid = sumMid / n;
    const avgHigh = sumHigh / n;

    peaks[b] = sumPeak;
    peaksL[b] = sumPeakL;
    peaksR[b] = sumPeakR;
    rmsL[b] = Math.sqrt(sumSqL / n);
    rmsR[b] = Math.sqrt(sumSqR / n);
    low[b] = avgLow;
    mid[b] = avgMid;
    high[b] = avgHigh;

    if (sumPeak > maxPeak) maxPeak = sumPeak;
    if (sumPeakL > maxStereoPeak) maxStereoPeak = sumPeakL;
    if (sumPeakR > maxStereoPeak) maxStereoPeak = sumPeakR;
    if (avgLow > maxLow) maxLow = avgLow;
    if (avgMid > maxMid) maxMid = avgMid;
    if (avgHigh > maxHigh) maxHigh = avgHigh;
  }

  const combinedL = new Float32Array(bins);
  const combinedR = new Float32Array(bins);
  const sortedEnv: number[] = [];

  for (let b = 0; b < bins; b += 1) {
    const pNormL = Math.max(0, peaksL[b] / maxStereoPeak);
    const pNormR = Math.max(0, peaksR[b] / maxStereoPeak);
    const rNormL = Math.max(0, rmsL[b] / maxStereoPeak);
    const rNormR = Math.max(0, rmsR[b] / maxStereoPeak);
    const eL = Math.pow(pNormL, 0.38) * Math.pow(rNormL, 0.62);
    const eR = Math.pow(pNormR, 0.38) * Math.pow(rNormR, 0.62);
    combinedL[b] = eL;
    combinedR[b] = eR;
    sortedEnv.push(Math.max(eL, eR));
  }

  sortedEnv.sort((a, b) => a - b);
  const envMax = Math.max(0.05, sortedEnv[Math.floor(sortedEnv.length * 0.99)] || 0.5);
  const silenceGate = envMax * 0.035;

  for (let b = 0; b < bins; b += 1) {
    peaks[b] = Math.max(0.04, Math.min(1, peaks[b] / maxPeak));

    const rawL = combinedL[b] <= silenceGate ? 0 : (combinedL[b] - silenceGate) / (envMax - silenceGate);
    const rawR = combinedR[b] <= silenceGate ? 0 : (combinedR[b] - silenceGate) / (envMax - silenceGate);
    peaksL[b] = Math.max(0, Math.min(1, Math.pow(rawL, 1.05)));
    peaksR[b] = Math.max(0, Math.min(1, Math.pow(rawR, 1.05)));

    const rmsNormL = Math.max(0, Math.min(1, rmsL[b] / (maxStereoPeak * 0.65)));
    const rmsNormR = Math.max(0, Math.min(1, rmsR[b] / (maxStereoPeak * 0.65)));
    rmsL[b] = rmsNormL;
    rmsR[b] = rmsNormR;

    low[b] = Math.max(0, Math.min(1, low[b] / maxLow));
    mid[b] = Math.max(0, Math.min(1, mid[b] / maxMid));
    high[b] = Math.max(0, Math.min(1, high[b] / maxHigh));
  }

  return {
    peaks,
    peaksL,
    peaksR,
    rmsL,
    rmsR,
    low,
    mid,
    high,
    durationSec,
    real: true,
    algoVersion: WAVEFORM_DSP_ALGO_VERSION,
  };
}

/** Pure RIFF/WAVE encoder for 16-bit PCM, 24-bit PCM, and 32-bit IEEE float. */
export function encodeWavBytesFromChannels(
  channels: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepthDsp = 16,
  options?: {
    onProgress?: (fraction: number) => void;
    isAborted?: () => boolean;
  }
): ArrayBuffer {
  const numChannels = Math.min(2, Math.max(1, channels.length));
  const numFrames = channels[0]?.length || 0;
  const safeDepth: WavBitDepthDsp = bitDepth === 32 ? 32 : bitDepth === 24 ? 24 : 16;
  const bytesPerSample = safeDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };

  const audioFormat = safeDepth === 32 ? 3 : 1; // 1 = PCM, 3 = IEEE Float

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, audioFormat, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, safeDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  const progressStep = Math.max(65536, Math.floor(numFrames / 12));

  for (let i = 0; i < numFrames; i += 1) {
    if (options?.onProgress && i > 0 && i % progressStep === 0) {
      if (options.isAborted?.()) {
        throw new Error('ABORTED');
      }
      options.onProgress(i / numFrames);
    }
    for (let ch = 0; ch < numChannels; ch += 1) {
      const sample = Math.max(-1, Math.min(1, channels[ch][i] || 0));
      if (safeDepth === 32) {
        view.setFloat32(offset, sample, true);
      } else if (safeDepth === 24) {
        const scaled = Math.round(sample < 0 ? sample * 0x800000 : sample * 0x7fffff);
        const clamped = Math.max(-0x800000, Math.min(0x7fffff, scaled));
        const u = clamped < 0 ? clamped + 0x1000000 : clamped;
        view.setUint8(offset, u & 0xff);
        view.setUint8(offset + 1, (u >> 8) & 0xff);
        view.setUint8(offset + 2, (u >> 16) & 0xff);
      } else {
        view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      }
      offset += bytesPerSample;
    }
  }

  options?.onProgress?.(1);
  return arrayBuffer;
}
