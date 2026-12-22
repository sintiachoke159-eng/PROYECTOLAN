import type { LocalAudioTrack, MoodId } from '../types/spotify';
import { snapToBeatGrid } from './automixEditState';
import {
  compareTracks,
  effectiveBpmDistance,
  resolveTrackFeatures,
  sortTracksHarmonically,
  type HarmonicRelation,
} from './musicAnalysis';

export type MixFlowMode = 'harmonic' | 'warmup' | 'peak' | 'cooldown';

export type TrackAnalysisReader = (id: string) => {
  bpm?: number | null;
  musicalKey?: string | null;
  camelot?: string | null;
  energy?: number | null;
  valence?: number | null;
  rhythmScore?: number | null;
  suggestedMood?: MoodId | null;
} | null;

export interface SmartCueResult {
  inSec: number;
  dropSec: number;
  outSec: number;
  confidence: 'high' | 'medium' | 'low';
}

export interface BpmSyncSuggestion {
  speed: number;
  sourceBpm: number;
  targetBpm: number;
  matchedTargetBpm: number;
  octaveMatched: boolean;
  deltaPct: number;
  inSafeRange: boolean;
}

export type TransitionQuality = 'ideal' | 'good' | 'caution' | 'clash' | 'unknown';

export interface TransitionInsight {
  fromTrackId: string;
  toTrackId: string;
  score: number;
  quality: TransitionQuality;
  harmonicRelation: HarmonicRelation;
  camelotFrom: string | null;
  camelotTo: string | null;
  bpmFrom: number | null;
  bpmTo: number | null;
  bpmDiff: number | null;
  octaveMatched: boolean;
  suggestedFadeSec: number;
  bpmSync: BpmSyncSuggestion | null;
  summaryEs: string;
  summaryEn: string;
}

export interface SetFlowSummary {
  pairs: TransitionInsight[];
  averageScore: number | null;
  clashCount: number;
  idealCount: number;
  analyzedPairCount: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function averageRange(arr: ArrayLike<number>, start: number, end: number): number {
  const s = Math.max(0, start);
  const e = Math.min(arr.length, end);
  if (e <= s) return 0;
  let sum = 0;
  for (let i = s; i < e; i += 1) {
    sum += Math.abs(arr[i] || 0);
  }
  return sum / (e - s);
}

/**
 * Computes musically useful IN, DROP, and OUT hot cues from waveform peak amplitude data.
 */
export function computeSmartCuePoints(
  peaks: ArrayLike<number> | null | undefined,
  durationSec: number,
  bpm?: number | null
): SmartCueResult | null {
  if (!Number.isFinite(durationSec) || durationSec < 12) return null;
  const n = peaks?.length || 0;
  if (!peaks || n < 24) {
    const snap = (t: number) =>
      bpm && bpm >= 40 && bpm <= 240 ? snapToBeatGrid(t, bpm, 1) : Number(t.toFixed(2));
    const inSec = clamp(snap(durationSec * 0.04), 0, durationSec * 0.2);
    const dropSec = clamp(snap(durationSec * 0.28), inSec + 4, durationSec * 0.72);
    const outSec = clamp(snap(durationSec * 0.86), dropSec + 4, durationSec - 2);
    return { inSec, dropSec, outSec, confidence: 'low' };
  }

  let globalMax = 0;
  let globalSum = 0;
  for (let i = 0; i < n; i += 1) {
    const v = Math.abs(peaks[i] || 0);
    globalSum += v;
    if (v > globalMax) globalMax = v;
  }
  const globalMean = globalSum / n;
  if (globalMax <= 0.04 || globalMean <= 0.01) return null;

  const winSize = Math.max(2, Math.floor(n / 64));

  // 1. IN cue: first sustained window crossing 38% of mean energy (within first 30% of track)
  const inThreshold = Math.max(globalMean * 0.42, globalMax * 0.14);
  const inLimit = Math.floor(n * 0.3);
  let inIdx = 0;
  for (let i = 0; i < inLimit; i += 1) {
    if (averageRange(peaks, i, i + winSize) >= inThreshold) {
      inIdx = i;
      break;
    }
  }

  // 2. DROP cue: strongest energy jump from prior window inside 12%..78% of track
  const dropStart = Math.max(inIdx + winSize, Math.floor(n * 0.12));
  const dropEnd = Math.floor(n * 0.78);
  let bestDropIdx = Math.floor(n * 0.28);
  let bestDropScore = -Infinity;
  const lookback = Math.max(winSize * 2, Math.floor(n * 0.05));
  for (let i = dropStart; i < dropEnd; i += Math.max(1, Math.floor(winSize * 0.5))) {
    const after = averageRange(peaks, i, i + winSize * 2);
    const before = averageRange(peaks, i - lookback, i);
    const jump = after - before * 0.85;
    const score = jump * 0.75 + after * 0.25;
    if (score > bestDropScore) {
      bestDropScore = score;
      bestDropIdx = i;
    }
  }

  // 3. OUT cue: last sustained window above outro energy threshold (after 58% of track)
  const outThreshold = Math.max(globalMean * 0.46, globalMax * 0.16);
  const outFloor = Math.max(bestDropIdx + winSize * 2, Math.floor(n * 0.58));
  let outIdx = Math.floor(n * 0.9);
  for (let i = n - winSize; i >= outFloor; i -= 1) {
    if (averageRange(peaks, i, i + winSize) >= outThreshold) {
      outIdx = Math.min(n - 1, i + winSize);
      break;
    }
  }

  const rawIn = (inIdx / n) * durationSec;
  const rawDrop = (bestDropIdx / n) * durationSec;
  const rawOut = (outIdx / n) * durationSec;

  const snap = (t: number) =>
    bpm && bpm >= 40 && bpm <= 240 ? snapToBeatGrid(t, bpm, 1) : Number(t.toFixed(2));

  const inSec = clamp(snap(rawIn), 0, Math.max(0, durationSec - 10));
  const dropSec = clamp(snap(rawDrop), Math.min(durationSec - 6, inSec + 4), durationSec - 4);
  const outSec = clamp(snap(rawOut), Math.min(durationSec - 1, dropSec + 4), durationSec - 1.5);

  const contrastRatio = globalMax / Math.max(0.01, globalMean);
  const confidence: SmartCueResult['confidence'] =
    contrastRatio >= 1.8 && n >= 120 ? 'high' : 'medium';

  return {
    inSec: Number(inSec.toFixed(2)),
    dropSec: Number(dropSec.toFixed(2)),
    outSec: Number(outSec.toFixed(2)),
    confidence,
  };
}

/**
 * Computes the playback speed multiplier needed to match `sourceBpm` to `targetBpm`
 * (supporting half/double-time octave locking).
 */
export function computeBpmSyncRatio(
  sourceBpm?: number | null,
  targetBpm?: number | null
): BpmSyncSuggestion | null {
  if (
    !sourceBpm ||
    !targetBpm ||
    !Number.isFinite(sourceBpm) ||
    !Number.isFinite(targetBpm) ||
    sourceBpm < 40 ||
    targetBpm < 40
  ) {
    return null;
  }

  const meta = effectiveBpmDistance(targetBpm, sourceBpm);
  let matchedTarget = targetBpm;
  if (meta.octaveMatched) {
    if (targetBpm / sourceBpm > 1.48) matchedTarget = targetBpm / 2;
    else if (targetBpm / sourceBpm < 0.68) matchedTarget = targetBpm * 2;
  }

  const rawSpeed = matchedTarget / sourceBpm;
  const speed = Number(clamp(rawSpeed, 0.5, 1.5).toFixed(2));
  const deltaPct = Number((((matchedTarget - sourceBpm) / sourceBpm) * 100).toFixed(1));

  return {
    speed,
    sourceBpm: Math.round(sourceBpm),
    targetBpm: Math.round(targetBpm),
    matchedTargetBpm: Math.round(matchedTarget),
    octaveMatched: meta.octaveMatched,
    deltaPct,
    inSafeRange: Math.abs(deltaPct) <= 8,
  };
}

/**
 * Suggests a musical crossfade length in seconds aligned to 2, 4, or 8 bars based on BPM & harmony.
 */
export function suggestSmartCrossfadeSec(
  bpmA?: number | null,
  bpmB?: number | null,
  harmonicRelation: HarmonicRelation = 'unknown'
): number {
  const validBpms = [bpmA, bpmB].filter((b): b is number => typeof b === 'number' && b >= 40 && b <= 240);
  const refBpm =
    validBpms.length > 0 ? validBpms.reduce((s, b) => s + b, 0) / validBpms.length : 120;
  const secPerBar = (60 / refBpm) * 4;

  let bars = 4;
  if (
    harmonicRelation === 'exact' ||
    harmonicRelation === 'adjacent' ||
    harmonicRelation === 'relative'
  ) {
    bars = 8;
  } else if (harmonicRelation === 'clash') {
    bars = 2;
  } else {
    bars = 4;
  }

  const raw = secPerBar * bars;
  const minSec = harmonicRelation === 'clash' ? 1.5 : 3;
  const maxSec = harmonicRelation === 'clash' ? 4.5 : 12;
  return Number(clamp(raw, minSec, maxSec).toFixed(1));
}

/**
 * Evaluates consecutive track transitions across an Automix track order.
 */
export function analyzeAutomixTransitions(
  tracks: LocalAudioTrack[],
  getAnalysis?: TrackAnalysisReader,
  bpmOverrides?: Record<string, number>
): SetFlowSummary {
  if (tracks.length < 2) {
    return {
      pairs: [],
      averageScore: null,
      clashCount: 0,
      idealCount: 0,
      analyzedPairCount: 0,
    };
  }

  const readWithOverride: TrackAnalysisReader = (id) => {
    const base = getAnalysis?.(id) || null;
    const ov = bpmOverrides?.[id];
    if (ov && Number.isFinite(ov) && ov >= 40 && ov <= 240) {
      return { ...(base || {}), bpm: ov };
    }
    return base;
  };

  const pairs: TransitionInsight[] = [];
  let scoreSum = 0;
  let analyzedPairCount = 0;
  let clashCount = 0;
  let idealCount = 0;

  for (let i = 0; i < tracks.length - 1; i += 1) {
    const a = tracks[i];
    const b = tracks[i + 1];
    const featA = resolveTrackFeatures(a, readWithOverride(a.id));
    const featB = resolveTrackFeatures(b, readWithOverride(b.id));
    const cmp = compareTracks(a, b, {
      criteria: {
        harmony: true,
        bpm: true,
        genre: true,
        mood: true,
        rhythm: true,
        album: false,
        lyrics: false,
      },
      getAnalysis: readWithOverride,
    });

    const hasSignal = Boolean(featA.camelot || featB.camelot || featA.bpm || featB.bpm);
    let quality: TransitionQuality = 'unknown';
    if (hasSignal) {
      analyzedPairCount += 1;
      scoreSum += cmp.overallScore;
      if (cmp.harmonicRelation === 'clash' || (cmp.bpmDiff !== null && cmp.bpmDiff > 16)) {
        quality = 'clash';
        clashCount += 1;
      } else if (cmp.overallScore >= 82) {
        quality = 'ideal';
        idealCount += 1;
      } else if (cmp.overallScore >= 64) {
        quality = 'good';
      } else {
        quality = 'caution';
      }
    }

    const suggestedFadeSec = suggestSmartCrossfadeSec(
      featA.bpm,
      featB.bpm,
      cmp.harmonicRelation
    );
    const bpmSync = computeBpmSyncRatio(featA.bpm, featB.bpm);

    const summaryPartsEs: string[] = [];
    const summaryPartsEn: string[] = [];
    if (featA.camelot && featB.camelot) {
      summaryPartsEs.push(`${featA.camelot}→${featB.camelot}`);
      summaryPartsEn.push(`${featA.camelot}→${featB.camelot}`);
    }
    if (cmp.bpmDiff !== null) {
      summaryPartsEs.push(`Δ${cmp.bpmDiff} BPM${cmp.octaveMatched ? ' (×2/÷2)' : ''}`);
      summaryPartsEn.push(`Δ${cmp.bpmDiff} BPM${cmp.octaveMatched ? ' (×2/÷2)' : ''}`);
    }
    summaryPartsEs.push(`fade sugerido ${suggestedFadeSec}s`);
    summaryPartsEn.push(`suggested fade ${suggestedFadeSec}s`);

    pairs.push({
      fromTrackId: a.id,
      toTrackId: b.id,
      score: cmp.overallScore,
      quality,
      harmonicRelation: cmp.harmonicRelation,
      camelotFrom: featA.camelot,
      camelotTo: featB.camelot,
      bpmFrom: featA.bpm,
      bpmTo: featB.bpm,
      bpmDiff: cmp.bpmDiff,
      octaveMatched: cmp.octaveMatched,
      suggestedFadeSec,
      bpmSync,
      summaryEs: summaryPartsEs.join(' · '),
      summaryEn: summaryPartsEn.join(' · '),
    });
  }

  return {
    pairs,
    averageScore: analyzedPairCount > 0 ? Math.round(scoreSum / analyzedPairCount) : null,
    clashCount,
    idealCount,
    analyzedPairCount,
  };
}

function getEnergyRank(
  track: LocalAudioTrack,
  getAnalysis?: TrackAnalysisReader
): number {
  const f = resolveTrackFeatures(track, getAnalysis?.(track.id));
  if (typeof f.energy === 'number' && Number.isFinite(f.energy)) return f.energy;
  if (typeof f.bpm === 'number' && Number.isFinite(f.bpm)) {
    return clamp(Math.round(((f.bpm - 70) / 80) * 100), 5, 95);
  }
  const moodFallback: Record<MoodId, number> = {
    chill: 24,
    triste: 28,
    alegre: 58,
    ritmo: 64,
    fiesta: 84,
  };
  return moodFallback[f.mood] ?? 50;
}

/**
 * Sorts a track list using classic DJ set-flow arcs.
 */
export function sortTracksByFlowMode(
  tracks: LocalAudioTrack[],
  mode: MixFlowMode,
  startTrackId?: string,
  getAnalysis?: TrackAnalysisReader
): LocalAudioTrack[] {
  if (tracks.length <= 2) return [...tracks];
  if (mode === 'harmonic') {
    return sortTracksHarmonically(tracks, startTrackId, getAnalysis);
  }

  const scored = tracks.map((track) => ({
    track,
    energy: getEnergyRank(track, getAnalysis),
  }));

  if (mode === 'warmup') {
    return [...scored].sort((a, b) => a.energy - b.energy).map((x) => x.track);
  }

  if (mode === 'cooldown') {
    return [...scored].sort((a, b) => b.energy - a.energy).map((x) => x.track);
  }

  // 'peak' arc: build energy up to peak (~65% through set), then ease down slightly
  const asc = [...scored].sort((a, b) => a.energy - b.energy);
  const build: LocalAudioTrack[] = [];
  const resolve: LocalAudioTrack[] = [];
  for (let i = 0; i < asc.length; i += 1) {
    if (i % 3 === 1 && i < asc.length - 1) {
      resolve.unshift(asc[i].track);
    } else {
      build.push(asc[i].track);
    }
  }
  return [...build, ...resolve];
}
