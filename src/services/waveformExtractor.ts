import { WAVEFORM_DSP_ALGO_VERSION } from './audioDspMath';
import { runWaveformExtractionInWorker } from './audioWorkerClient';
import { getLocalAudioBlob } from './localAudioStore';

export interface WaveformData {
  peaks: Float32Array;
  /** Separate stereo channel envelopes (0..1 each) combining sharp transients + clear loudness rises/falls */
  peaksL?: Float32Array;
  peaksR?: Float32Array;
  /** Perceived loudness (RMS) curves per stereo channel (0..1 each) */
  rmsL?: Float32Array;
  rmsR?: Float32Array;
  /** RGB-mapped energy per bin (0..1 each) */
  low: Float32Array;
  mid: Float32Array;
  high: Float32Array;
  durationSec: number;
  real: boolean;
  algoVersion?: number;
}

const MAX_CACHE = 160;
const DEFAULT_BINS = 180;
const WAVEFORM_ALGO_VERSION = WAVEFORM_DSP_ALGO_VERSION;
const WAVEFORM_DB_NAME = 'drck-waveform-cache-v1';
const WAVEFORM_STORE_NAME = 'waveforms';
const WAVEFORM_DB_VERSION = 1;
const waveformCache = new Map<string, WaveformData>();
const inflight = new Map<string, Promise<WaveformData | null>>();

interface StoredWaveformRecord extends WaveformData {
  trackId: string;
  bins: number;
  savedAt: number;
}

let waveformDbPromise: Promise<IDBDatabase | null> | null = null;

function openWaveformDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  if (waveformDbPromise) return waveformDbPromise;
  waveformDbPromise = new Promise<IDBDatabase | null>((resolve) => {
    try {
      const req = indexedDB.open(WAVEFORM_DB_NAME, WAVEFORM_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(WAVEFORM_STORE_NAME)) {
          db.createObjectStore(WAVEFORM_STORE_NAME, { keyPath: 'trackId' });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return waveformDbPromise;
}

function isValidWaveform(data: WaveformData | null | undefined, minBins: number): data is WaveformData {
  return Boolean(
    data &&
      data.real &&
      data.algoVersion === WAVEFORM_ALGO_VERSION &&
      data.peaks instanceof Float32Array &&
      data.peaks.length >= minBins &&
      data.peaksL instanceof Float32Array &&
      data.peaksR instanceof Float32Array &&
      data.rmsL instanceof Float32Array &&
      data.rmsR instanceof Float32Array &&
      data.low instanceof Float32Array &&
      data.mid instanceof Float32Array &&
      data.high instanceof Float32Array
  );
}

async function readWaveformFromIdb(trackId: string, minBins: number): Promise<WaveformData | null> {
  const db = await openWaveformDb();
  if (!db) return null;
  return new Promise<WaveformData | null>((resolve) => {
    try {
      const tx = db.transaction(WAVEFORM_STORE_NAME, 'readonly');
      const store = tx.objectStore(WAVEFORM_STORE_NAME);
      const req = store.get(trackId);
      req.onsuccess = () => {
        const rec = req.result as StoredWaveformRecord | undefined;
        if (rec && isValidWaveform(rec, minBins)) {
          resolve({
            peaks: rec.peaks,
            peaksL: rec.peaksL,
            peaksR: rec.peaksR,
            rmsL: rec.rmsL,
            rmsR: rec.rmsR,
            low: rec.low,
            mid: rec.mid,
            high: rec.high,
            durationSec: rec.durationSec,
            real: true,
            algoVersion: rec.algoVersion,
          });
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function writeWaveformToIdb(trackId: string, data: WaveformData): Promise<void> {
  const db = await openWaveformDb();
  if (!db) return;
  return new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(WAVEFORM_STORE_NAME, 'readwrite');
      const store = tx.objectStore(WAVEFORM_STORE_NAME);
      const getReq = store.get(trackId);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredWaveformRecord | undefined;
        if (
          existing &&
          existing.algoVersion === WAVEFORM_ALGO_VERSION &&
          existing.bins > data.peaks.length
        ) {
          resolve();
          return;
        }
        const record: StoredWaveformRecord = {
          trackId,
          bins: data.peaks.length,
          savedAt: Date.now(),
          ...data,
        };
        store.put(record);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function deleteCachedWaveform(trackId: string): void {
  waveformCache.delete(trackId);
  void openWaveformDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(WAVEFORM_STORE_NAME, 'readwrite');
      tx.objectStore(WAVEFORM_STORE_NAME).delete(trackId);
    } catch {
      // ignore IndexedDB errors
    }
  });
}

function setMemoryCache(trackId: string, data: WaveformData): void {
  const existing = waveformCache.get(trackId);
  if (
    existing &&
    existing.real &&
    existing.algoVersion === WAVEFORM_ALGO_VERSION &&
    existing.peaks.length > data.peaks.length
  ) {
    return;
  }
  if (waveformCache.size >= MAX_CACHE && !waveformCache.has(trackId)) {
    const oldestKey = waveformCache.keys().next().value;
    if (oldestKey) waveformCache.delete(oldestKey);
  }
  waveformCache.set(trackId, data);
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  if (sharedAudioCtx && sharedAudioCtx.state !== 'closed') {
    return sharedAudioCtx;
  }
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioCtx = new Ctor();
    return sharedAudioCtx;
  } catch {
    return null;
  }
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic musical-looking preview waveform shown while real audio decodes. */
export function generateFallbackWaveform(trackId: string, bins = DEFAULT_BINS): WaveformData {
  let seed = hashSeed(trackId || 'track');
  const nextRand = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const peaks = new Float32Array(bins);
  const peaksL = new Float32Array(bins);
  const peaksR = new Float32Array(bins);
  const rmsL = new Float32Array(bins);
  const rmsR = new Float32Array(bins);
  const low = new Float32Array(bins);
  const mid = new Float32Array(bins);
  const high = new Float32Array(bins);

  const beatStep = Math.max(8, Math.round(bins / 44));
  for (let i = 0; i < bins; i += 1) {
    const pos = i / bins;
    // Matches the dramatic dynamic arc of the reference: flat hairline intro -> hit bursts -> drop -> breakdown dip -> climax -> flat outro
    let macro = 0.6;
    if (pos < 0.045) {
      macro = 0.0;
    } else if (pos < 0.085) {
      macro = 0.28 + ((pos - 0.045) / 0.04) * 0.24;
    } else if (pos < 0.22) {
      macro = 0.42 + ((pos - 0.085) / 0.135) * 0.16;
    } else if (pos < 0.41) {
      macro = 0.78 + 0.16 * Math.sin((pos - 0.22) * Math.PI * 5);
    } else if (pos < 0.56) {
      // Clear calm breakdown valley dropping low
      const dip = Math.sin(((pos - 0.41) / 0.15) * Math.PI);
      macro = 0.54 - dip * 0.45;
    } else if (pos < 0.66) {
      macro = 0.36 + ((pos - 0.56) / 0.1) * 0.24;
    } else if (pos < 0.91) {
      macro = 0.84 + 0.14 * Math.sin((pos - 0.66) * Math.PI * 6);
    } else if (pos < 0.965) {
      macro = 0.78 * (1 - (pos - 0.91) / 0.055);
    } else {
      macro = 0.0;
    }

    const inBeat = (i % beatStep) / beatStep;
    // Sawtooth-style punchy transient attack followed by natural exponential decay back down
    const hitAttack = inBeat < 0.1 ? 0.7 + (inBeat / 0.1) * 0.3 : Math.exp(-(inBeat - 0.1) * 3.1);
    const fineTooth = 0.58 + nextRand() * 0.52;
    const isBreak = pos >= 0.41 && pos < 0.56;
    const pulseMix = isBreak ? 0.6 : 0.22 + 0.78 * hitAttack;
    const env = macro <= 0.01 ? 0 : Math.max(0.01, Math.min(1, macro * pulseMix * fineTooth));
    const bodyVal = macro <= 0.01 ? 0 : Math.max(0.01, Math.min(1, macro * (0.45 + 0.55 * hitAttack)));

    const panSkew = (nextRand() - 0.5) * 0.08 + Math.sin(pos * Math.PI * 7 + (seed % 5)) * 0.025;
    peaks[i] = Math.max(0.01, env);
    peaksL[i] = env === 0 ? 0 : Math.max(0.005, Math.min(1, env * (1 + panSkew)));
    peaksR[i] = env === 0 ? 0 : Math.max(0.005, Math.min(1, env * (1 - panSkew)));
    rmsL[i] = bodyVal === 0 ? 0 : Math.max(0.005, Math.min(1, bodyVal * (1 + panSkew * 0.6)));
    rmsR[i] = bodyVal === 0 ? 0 : Math.max(0.005, Math.min(1, bodyVal * (1 - panSkew * 0.6)));

    // Color-shift along phrases to mirror VirtualDJ RGB frequency display
    const zone = Math.sin(pos * Math.PI * 4.5 + (seed % 11) * 0.4);
    low[i] = Math.max(0.05, Math.min(1, 0.55 + zone * 0.4 + nextRand() * 0.12));
    mid[i] = Math.max(0.05, Math.min(1, 0.55 - zone * 0.22 + nextRand() * 0.18));
    high[i] = Math.max(0.05, Math.min(1, 0.28 + Math.abs(zone) * 0.28 + nextRand() * 0.18));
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
    durationSec: 0,
    real: false,
    algoVersion: WAVEFORM_ALGO_VERSION,
  };
}

export function getCachedWaveform(trackId: string): WaveformData | null {
  return waveformCache.get(trackId) || null;
}

export function clearWaveformCache(): void {
  waveformCache.clear();
  inflight.clear();
  void openWaveformDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction(WAVEFORM_STORE_NAME, 'readwrite');
      tx.objectStore(WAVEFORM_STORE_NAME).clear();
    } catch {
      // ignore IndexedDB errors
    }
  });
}

export async function extractWaveformData(
  trackId: string,
  bins = DEFAULT_BINS
): Promise<WaveformData | null> {
  const cached = waveformCache.get(trackId);
  if (
    cached &&
    cached.real &&
    cached.algoVersion === WAVEFORM_ALGO_VERSION &&
    cached.peaks.length >= bins &&
    cached.peaksL &&
    cached.peaksR &&
    cached.rmsL &&
    cached.rmsR
  ) {
    return cached;
  }

  const inflightKey = `${trackId}:${bins}`;
  const existing = inflight.get(inflightKey);
  if (existing) return existing;

  const promise = (async (): Promise<WaveformData | null> => {
    try {
      const idbCached = await readWaveformFromIdb(trackId, bins);
      if (idbCached) {
        setMemoryCache(trackId, idbCached);
        return idbCached;
      }

      const blob = await getLocalAudioBlob(trackId);
      if (!blob) return null;

      const ctx = getAudioContext();
      if (!ctx) return null;

      const arrayBuffer = await blob.arrayBuffer();
      const audioBuffer = await ctx.decodeAudioData(arrayBuffer.slice(0));

      const channel0 = audioBuffer.getChannelData(0);
      const channel1 = audioBuffer.numberOfChannels > 1 ? audioBuffer.getChannelData(1) : null;
      const totalSamples = channel0.length;
      if (totalSamples === 0) return null;

      const data = await runWaveformExtractionInWorker(
        channel0,
        channel1,
        audioBuffer.duration,
        bins
      );
      if (!data) return null;

      setMemoryCache(trackId, data);
      void writeWaveformToIdb(trackId, data);
      return data;
    } catch {
      return null;
    } finally {
      inflight.delete(inflightKey);
    }
  })();

  inflight.set(inflightKey, promise);
  return promise;
}
