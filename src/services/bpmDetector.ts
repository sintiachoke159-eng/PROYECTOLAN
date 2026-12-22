import type { MoodId } from '../types/spotify';
import {
  accumulateGoertzelChroma,
  buildGoertzelTargets,
  computeTrackAnalysisFromChannels,
  DSP_FEATURES_VERSION,
  type GoertzelTarget,
} from './audioDspMath';
import { runTrackAnalysisInWorker } from './audioWorkerClient';

export { accumulateGoertzelChroma, buildGoertzelTargets, type GoertzelTarget };

const BPM_CACHE_KEY = 'sensi_bpm_cache_v1';
const ANALYSIS_CACHE_KEY = 'sensi_track_analysis_v2';

export interface TrackAudioAnalysis {
  bpm: number | null;
  /** First strong rhythmic beat/entry point in seconds (skips leading silence & dead intros). */
  cueSec: number;
  /** Last strong rhythmic point in seconds before trailing silence/fade-out. */
  outroEndSec: number | null;
  /** Canonical detected musical key, e.g. "Am", "C", "F#m". */
  musicalKey?: string | null;
  /** Camelot wheel code, e.g. "8A", "8B". */
  camelot?: string | null;
  /** Estimated energy/loudness intensity 0..100. */
  energy?: number | null;
  /** Estimated tonal brightness/positivity 0..100. */
  valence?: number | null;
  /** Estimated rhythmic pulse clarity/groove 0..100. */
  rhythmScore?: number | null;
  /** Suggested mood derived from audio features. */
  suggestedMood?: MoodId | null;
  analyzed?: boolean;
  featuresVersion?: number;
}

const FEATURES_VERSION = DSP_FEATURES_VERSION;

let memoryCache: Map<string, TrackAudioAnalysis> | null = null;
const inflight = new Map<string, Promise<TrackAudioAnalysis>>();

function clampScore(v: unknown): number | null {
  if (typeof v !== 'number' || !Number.isFinite(v)) return null;
  return Math.max(0, Math.min(100, Math.round(v)));
}

function loadCache(): Map<string, TrackAudioAnalysis> {
  if (memoryCache) return memoryCache;
  memoryCache = new Map();
  try {
    const rawV2 = localStorage.getItem(ANALYSIS_CACHE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Record<string, TrackAudioAnalysis>;
      for (const [k, v] of Object.entries(parsed)) {
        if (v && typeof v === 'object') {
          memoryCache.set(k, {
            bpm:
              typeof v.bpm === 'number' && Number.isFinite(v.bpm) && v.bpm >= 50 && v.bpm <= 220
                ? Math.round(v.bpm)
                : null,
            cueSec:
              typeof v.cueSec === 'number' && Number.isFinite(v.cueSec) && v.cueSec >= 0
                ? Math.max(0, Number(v.cueSec.toFixed(2)))
                : 0,
            outroEndSec:
              typeof v.outroEndSec === 'number' && Number.isFinite(v.outroEndSec) && v.outroEndSec > 0
                ? Number(v.outroEndSec.toFixed(2))
                : null,
            musicalKey: typeof v.musicalKey === 'string' ? v.musicalKey : null,
            camelot: typeof v.camelot === 'string' ? v.camelot : null,
            energy: clampScore(v.energy),
            valence: clampScore(v.valence),
            rhythmScore: clampScore(v.rhythmScore),
            suggestedMood:
              v.suggestedMood === 'fiesta' ||
              v.suggestedMood === 'alegre' ||
              v.suggestedMood === 'triste' ||
              v.suggestedMood === 'ritmo' ||
              v.suggestedMood === 'chill'
                ? v.suggestedMood
                : null,
            analyzed: Boolean(v.analyzed),
            featuresVersion: typeof v.featuresVersion === 'number' ? v.featuresVersion : 2,
          });
        }
      }
    } else {
      const rawV1 = localStorage.getItem(BPM_CACHE_KEY);
      if (rawV1) {
        const parsed = JSON.parse(rawV1) as Record<string, number>;
        for (const [k, v] of Object.entries(parsed)) {
          if (typeof v === 'number' && Number.isFinite(v) && v >= 50 && v <= 220) {
            memoryCache.set(k, { bpm: Math.round(v), cueSec: 0, outroEndSec: null });
          }
        }
      }
    }
  } catch {
    // ignore corrupted cache
  }
  return memoryCache;
}

let saveCacheTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSaveCache: Map<string, TrackAudioAnalysis> | null = null;

function flushSaveCache(): void {
  saveCacheTimer = null;
  const cache = pendingSaveCache;
  pendingSaveCache = null;
  if (!cache) return;
  try {
    const obj: Record<string, TrackAudioAnalysis> = {};
    let count = 0;
    for (const [k, v] of cache.entries()) {
      obj[k] = v;
      count += 1;
      if (count >= 300) break;
    }
    localStorage.setItem(ANALYSIS_CACHE_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage quota errors
  }
}

function saveCache(cache: Map<string, TrackAudioAnalysis>): void {
  pendingSaveCache = cache;
  if (saveCacheTimer !== null) {
    clearTimeout(saveCacheTimer);
  }
  saveCacheTimer = setTimeout(flushSaveCache, 500);
}

export function getCachedTrackAnalysis(trackId: string): TrackAudioAnalysis | null {
  return loadCache().get(trackId) || null;
}

export function getCachedBpm(trackId: string): number | null {
  const val = loadCache().get(trackId)?.bpm;
  return typeof val === 'number' ? val : null;
}

export function setCachedTrackAnalysis(trackId: string, analysis: TrackAudioAnalysis): void {
  const cache = loadCache();
  cache.set(trackId, {
    ...analysis,
    analyzed: true,
    featuresVersion: Math.max(FEATURES_VERSION, analysis.featuresVersion || FEATURES_VERSION),
  });
  saveCache(cache);
}

export function clearTrackAnalysisCache(trackId: string): void {
  const cache = loadCache();
  if (cache.delete(trackId)) {
    saveCache(cache);
  }
}

export function clearAllTrackAnalysisCache(): void {
  if (saveCacheTimer !== null) {
    clearTimeout(saveCacheTimer);
    saveCacheTimer = null;
  }
  pendingSaveCache = null;
  memoryCache = new Map();
  inflight.clear();
  try {
    localStorage.removeItem(ANALYSIS_CACHE_KEY);
    localStorage.removeItem(BPM_CACHE_KEY);
  } catch {
    // ignore storage errors
  }
}

/**
 * Run BPM, key/Camelot, energy, valence, mood, and cue/outro analysis directly
 * from already-decoded PCM channels synchronously (used by tests and fallback).
 */
export function analyzeDecodedChannels(
  trackId: string,
  channelData: Float32Array[],
  sampleRate: number,
  options?: { force?: boolean; persist?: boolean }
): TrackAudioAnalysis {
  const cached = getCachedTrackAnalysis(trackId);
  if (
    !options?.force &&
    cached &&
    cached.analyzed &&
    (cached.featuresVersion || 2) >= FEATURES_VERSION
  ) {
    return cached;
  }

  const ch0 = channelData[0];
  if (!ch0 || ch0.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return cached || { bpm: null, cueSec: 0, outroEndSec: null };
  }

  const result: TrackAudioAnalysis = computeTrackAnalysisFromChannels(
    channelData,
    sampleRate,
    cached?.bpm ?? null
  );

  if (options?.persist !== false) {
    const cache = loadCache();
    cache.set(trackId, result);
    saveCache(cache);
  }
  return result;
}

/**
 * Run BPM, key/Camelot, energy, valence, mood, and cue/outro analysis inside the
 * dedicated Web Worker (with automatic fallback to the main thread).
 */
export async function analyzeDecodedChannelsAsync(
  trackId: string,
  channelData: Float32Array[],
  sampleRate: number,
  options?: { force?: boolean; persist?: boolean; signal?: AbortSignal }
): Promise<TrackAudioAnalysis> {
  const cached = getCachedTrackAnalysis(trackId);
  if (
    !options?.force &&
    cached &&
    cached.analyzed &&
    (cached.featuresVersion || 2) >= FEATURES_VERSION
  ) {
    return cached;
  }

  const ch0 = channelData[0];
  if (!ch0 || ch0.length === 0 || !Number.isFinite(sampleRate) || sampleRate <= 0) {
    return cached || { bpm: null, cueSec: 0, outroEndSec: null };
  }

  const result: TrackAudioAnalysis = await runTrackAnalysisInWorker(
    channelData,
    sampleRate,
    cached?.bpm ?? null,
    { signal: options?.signal }
  );

  if (options?.persist !== false) {
    const cache = loadCache();
    cache.set(trackId, result);
    saveCache(cache);
  }
  return result;
}

/**
 * Decodes a local audio Blob once and offloads BPM, cue/outro points,
 * musical key/Camelot, energy, brightness/valence, rhythm clarity, and mood
 * analysis to the dedicated Web Worker.
 */
export async function analyzeTrackAudio(
  trackId: string,
  blob: Blob,
  options?: { force?: boolean }
): Promise<TrackAudioAnalysis> {
  const cached = getCachedTrackAnalysis(trackId);
  if (
    !options?.force &&
    cached &&
    cached.analyzed &&
    (cached.featuresVersion || 2) >= FEATURES_VERSION
  ) {
    return cached;
  }

  const existing = inflight.get(trackId);
  if (existing) return existing;

  if (blob.size > 45 * 1024 * 1024) {
    return cached || { bpm: null, cueSec: 0, outroEndSec: null };
  }

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return cached || { bpm: null, cueSec: 0, outroEndSec: null };
  }

  const task = (async (): Promise<TrackAudioAnalysis> => {
    let ctx: AudioContext | null = null;
    try {
      const arrayBuf = await blob.arrayBuffer();
      ctx = new AudioCtx();
      const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
      const channels: Float32Array[] = [];
      const count = Math.min(2, decoded.numberOfChannels);
      for (let ch = 0; ch < count; ch += 1) {
        channels.push(decoded.getChannelData(ch));
      }
      const result: TrackAudioAnalysis = await runTrackAnalysisInWorker(
        channels,
        decoded.sampleRate,
        cached?.bpm ?? null
      );

      const cache = loadCache();
      cache.set(trackId, result);
      saveCache(cache);
      return result;
    } catch {
      return cached || { bpm: null, cueSec: 0, outroEndSec: null };
    } finally {
      if (ctx) {
        ctx.close().catch(() => {});
      }
      inflight.delete(trackId);
    }
  })();

  inflight.set(trackId, task);
  return task;
}

export async function detectTrackBpm(trackId: string, blob: Blob): Promise<number | null> {
  const res = await analyzeTrackAudio(trackId, blob);
  return res.bpm;
}

export function computeBeatMatchRate(
  outgoingBpm: number | null,
  incomingBpm: number | null
): number {
  if (!outgoingBpm || !incomingBpm || outgoingBpm <= 0 || incomingBpm <= 0) {
    return 1;
  }

  let matchedTarget = outgoingBpm;
  const rawRatio = matchedTarget / incomingBpm;
  if (rawRatio < 0.68) {
    matchedTarget *= 2;
  } else if (rawRatio > 1.48) {
    matchedTarget /= 2;
  }

  const ratio = matchedTarget / incomingBpm;
  if (Math.abs(ratio - 1) < 0.008) return 1;

  return Math.max(0.85, Math.min(1.15, ratio));
}
