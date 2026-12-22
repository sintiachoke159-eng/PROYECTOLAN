/**
 * Persistent IndexedDB staging inbox ("almacén previo") + PERMANENT analysis catalog.
 *
 * Uses a dedicated database (`drck-audio-staging-v1`, v2) so the existing
 * `sensi-spotify-local-audio` store is completely untouched:
 * - `items` & `blobs`: staging inbox awaiting user distribution to Albums & Artists.
 * - `catalog`: permanent track fingerprint catalog (unlimited, never cleared on
 *   distribute or clear-staging) so the app recognizes every analyzed track instantly
 *   at any moment — even offline or after deleting/distributing the file.
 */

import type { TrackAudioAnalysis } from './bpmDetector';

const STAGING_DB_NAME = 'drck-audio-staging-v1';
const STAGING_DB_VERSION = 2;
const STORE_META = 'items';
const STORE_BLOBS = 'blobs';
const STORE_CATALOG = 'catalog';

export type PersistedStagingStatus = 'pending' | 'ready' | 'duplicate' | 'error';

export interface PersistedWaveformSummary {
  format: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitDepth: number | null;
  peakDbfs: number;
  truePeakDbfs: number;
  rmsDbfs: number;
  crestFactorDb: number;
  clippingPercent: number;
  clippingProbable: boolean;
  /** Compact normalized preview peaks (<= 64 bars) for instant reload without re-decoding. */
  previewPeaks: number[];
}

export interface PersistedStagingRecord {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  title: string;
  artist: string;
  album: string;
  genreTag?: string;
  bpmTag?: number;
  keyTag?: string;
  status: PersistedStagingStatus;
  selected: boolean;
  error?: string;
  summary?: PersistedWaveformSummary;
  /** Full cached DSP analysis (BPM, Camelot, energy, cue/outro) reused on distribution without re-analyzing. */
  cachedAnalysis?: TrackAudioAnalysis;
  addedAt: string;
  analyzedAt?: string;
}

export interface CachedStagingAnalysisEntry {
  summary: PersistedWaveformSummary;
  cachedAnalysis?: TrackAudioAnalysis;
  bpmTag?: number;
  keyTag?: string;
  genreTag?: string;
  title?: string;
  artist?: string;
  album?: string;
  analyzedAt: string;
}

export interface PermanentCatalogRecord extends CachedStagingAnalysisEntry {
  fingerprint: string;
  fileName: string;
  sizeBytes: number;
}

interface StoredStagingBlob {
  buffer: ArrayBuffer;
  mimeType: string;
  fileName: string;
}

let dbPromise: Promise<IDBDatabase> | null = null;
let catalogHydrated = false;
let catalogHydratePromise: Promise<void> | null = null;

const ANALYSIS_FINGERPRINT_CACHE_KEY = 'drck_staging_analysis_cache_v1';
const MAX_LOCALSTORAGE_MIRROR = 250;

let fingerprintMemoryCache: Map<string, CachedStagingAnalysisEntry> | null = null;

export function getAnalysisFingerprintKey(fileName: string, sizeBytes: number): string {
  return `${fileName.trim().toLowerCase()}__${sizeBytes}`;
}

/** Deterministic safe Firestore doc ID for a track fingerprint (matches ^[a-zA-Z0-9_-]{1,128}$). */
export function buildCatalogEntryId(fileName: string, sizeBytes: number): string {
  const input = getAnalysisFingerprintKey(fileName, sizeBytes);
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < input.length; i += 1) {
    const c = input.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `fp_${part1}${part2}_${sizeBytes}`;
}

function loadFingerprintCache(): Map<string, CachedStagingAnalysisEntry> {
  if (fingerprintMemoryCache) return fingerprintMemoryCache;
  const map = new Map<string, CachedStagingAnalysisEntry>();
  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(ANALYSIS_FINGERPRINT_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<string, CachedStagingAnalysisEntry>;
        for (const [key, value] of Object.entries(parsed)) {
          if (value && value.summary && value.analyzedAt) {
            map.set(key, value);
          }
        }
      }
    } catch {
      // ignore corrupted cache
    }
  }
  fingerprintMemoryCache = map;
  return map;
}

let mirrorPersistTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMirrorCache: Map<string, CachedStagingAnalysisEntry> | null = null;

function flushLocalStorageMirror(): void {
  mirrorPersistTimer = null;
  const cache = pendingMirrorCache;
  pendingMirrorCache = null;
  if (!cache || typeof window === 'undefined') return;
  try {
    const entries = Array.from(cache.entries());
    const trimmed =
      entries.length > MAX_LOCALSTORAGE_MIRROR
        ? entries.slice(entries.length - MAX_LOCALSTORAGE_MIRROR)
        : entries;
    const obj: Record<string, CachedStagingAnalysisEntry> = {};
    for (const [k, v] of trimmed) {
      obj[k] = v;
    }
    window.localStorage.setItem(ANALYSIS_FINGERPRINT_CACHE_KEY, JSON.stringify(obj));
  } catch {
    // ignore storage quota errors — IndexedDB permanent catalog holds full unlimited copy
  }
}

function persistLocalStorageMirror(cache: Map<string, CachedStagingAnalysisEntry>): void {
  if (typeof window === 'undefined') return;
  pendingMirrorCache = cache;
  if (mirrorPersistTimer !== null) {
    clearTimeout(mirrorPersistTimer);
  }
  mirrorPersistTimer = setTimeout(flushLocalStorageMirror, 500);
}

function openStagingDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(STAGING_DB_NAME, STAGING_DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_CATALOG)) {
        db.createObjectStore(STORE_CATALOG, { keyPath: 'fingerprint' });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('No se pudo abrir el almacén previo de audio.'));
    };
  });
  return dbPromise;
}

function requestDurableStorage(): void {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      void navigator.storage.persist().catch(() => {});
    }
  } catch {
    // ignore unsupported environments
  }
}

/**
 * Hydrate the in-memory O(1) lookup map from the permanent IndexedDB `catalog` store.
 * Safe to call multiple times — executes once per session.
 */
export async function hydratePermanentCatalog(): Promise<number> {
  if (catalogHydrated) return loadFingerprintCache().size;
  if (catalogHydratePromise) {
    await catalogHydratePromise;
    return loadFingerprintCache().size;
  }

  catalogHydratePromise = (async () => {
    try {
      const db = await openStagingDb();
      const rows = await new Promise<PermanentCatalogRecord[]>((resolve, reject) => {
        const tx = db.transaction(STORE_CATALOG, 'readonly');
        const req = tx.objectStore(STORE_CATALOG).getAll();
        req.onsuccess = () => resolve((req.result || []) as PermanentCatalogRecord[]);
        req.onerror = () => reject(req.error);
      });
      const cache = loadFingerprintCache();
      for (const row of rows) {
        if (row?.fingerprint && row.summary && row.analyzedAt) {
          cache.set(row.fingerprint, row);
        }
      }
      catalogHydrated = true;
      requestDurableStorage();
    } catch {
      catalogHydrated = true;
    } finally {
      catalogHydratePromise = null;
    }
  })();

  await catalogHydratePromise;
  return loadFingerprintCache().size;
}

export async function listStagingRecords(): Promise<PersistedStagingRecord[]> {
  try {
    await hydratePermanentCatalog();
    const db = await openStagingDb();
    return await new Promise<PersistedStagingRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => {
        const list = (req.result || []) as PersistedStagingRecord[];
        list.sort((a, b) => (a.addedAt < b.addedAt ? -1 : 1));
        resolve(list);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function saveStagingFile(
  record: PersistedStagingRecord,
  file: File,
  preReadBuffer?: ArrayBuffer
): Promise<void> {
  const rawBuffer = preReadBuffer ? preReadBuffer.slice(0) : (await file.arrayBuffer()).slice(0);
  const db = await openStagingDb();
  const payload: StoredStagingBlob = {
    buffer: rawBuffer,
    mimeType: file.type || record.mimeType || 'audio/mpeg',
    fileName: file.name,
  };
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).put(record);
    tx.objectStore(STORE_BLOBS).put(payload, record.id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar en la bandeja previa.'));
  });
  requestDurableStorage();
}

export async function updateStagingRecord(record: PersistedStagingRecord): Promise<void> {
  try {
    const db = await openStagingDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readwrite');
      tx.objectStore(STORE_META).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore non-fatal persistence errors
  }
}

export async function getStagingFile(id: string): Promise<File | null> {
  try {
    const db = await openStagingDb();
    const payload = await new Promise<StoredStagingBlob | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_BLOBS, 'readonly');
      const req = tx.objectStore(STORE_BLOBS).get(id);
      req.onsuccess = () => resolve(req.result as StoredStagingBlob | undefined);
      req.onerror = () => reject(req.error);
    });
    if (!payload || !(payload.buffer instanceof ArrayBuffer)) return null;
    const copy = payload.buffer.slice(0);
    return new File([copy], payload.fileName || 'audio', {
      type: payload.mimeType || 'audio/mpeg',
    });
  } catch {
    return null;
  }
}

/**
 * Removes items from the staging inbox ONLY.
 * The permanent `catalog` store is intentionally preserved so analyzed tracks
 * remain recognized forever.
 */
export async function removeStagingRecords(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  try {
    const db = await openStagingDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
      const metaStore = tx.objectStore(STORE_META);
      const blobStore = tx.objectStore(STORE_BLOBS);
      for (const id of ids) {
        metaStore.delete(id);
        blobStore.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore cleanup error
  }
}

export function compactPreviewPeaks(peaks: Float32Array, bars = 32): number[] {
  if (!peaks || peaks.length === 0) return [];
  const out: number[] = [];
  const step = peaks.length / bars;
  for (let i = 0; i < bars; i += 1) {
    const start = Math.floor(i * step);
    const end = Math.min(peaks.length, Math.max(start + 1, Math.floor((i + 1) * step)));
    let maxV = 0;
    for (let j = start; j < end; j += 1) {
      if (peaks[j] > maxV) maxV = peaks[j];
    }
    out.push(Number(Math.max(0.1, Math.min(1, maxV)).toFixed(3)));
  }
  return out;
}

/** Instantly read previously saved waveform + DSP analysis in O(1) without decoding. */
export function getCachedStagingAnalysis(
  fileName: string,
  sizeBytes: number
): CachedStagingAnalysisEntry | null {
  return loadFingerprintCache().get(getAnalysisFingerprintKey(fileName, sizeBytes)) || null;
}

/** Save analyzed data permanently to memory map, localStorage mirror, and unlimited IndexedDB catalog. */
export function saveCachedStagingAnalysis(
  fileName: string,
  sizeBytes: number,
  entry: CachedStagingAnalysisEntry
): void {
  const fingerprint = getAnalysisFingerprintKey(fileName, sizeBytes);
  const cache = loadFingerprintCache();
  cache.set(fingerprint, entry);
  persistLocalStorageMirror(cache);

  const permanentRecord: PermanentCatalogRecord = {
    fingerprint,
    fileName,
    sizeBytes,
    ...entry,
  };
  void openStagingDb()
    .then(
      (db) =>
        new Promise<void>((resolve, reject) => {
          const tx = db.transaction(STORE_CATALOG, 'readwrite');
          tx.objectStore(STORE_CATALOG).put(permanentRecord);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        })
    )
    .then(() => requestDurableStorage())
    .catch(() => {});
}

/** Merge permanent catalog entries pulled from Firestore into memory + local IndexedDB catalog. */
export async function mergePermanentCatalogEntries(
  records: PermanentCatalogRecord[]
): Promise<number> {
  if (!records || records.length === 0) return 0;
  const cache = loadFingerprintCache();
  const toPersist: PermanentCatalogRecord[] = [];

  for (const incoming of records) {
    const fingerprint = getAnalysisFingerprintKey(incoming.fileName, incoming.sizeBytes);
    const existing = cache.get(fingerprint);
    // Keep existing local previewPeaks when cloud record only stores compact numeric metrics
    const merged: PermanentCatalogRecord = {
      ...incoming,
      fingerprint,
      summary: {
        ...incoming.summary,
        previewPeaks:
          incoming.summary.previewPeaks && incoming.summary.previewPeaks.length > 0
            ? incoming.summary.previewPeaks
            : existing?.summary?.previewPeaks || [],
      },
      cachedAnalysis: incoming.cachedAnalysis?.analyzed
        ? incoming.cachedAnalysis
        : existing?.cachedAnalysis,
      title: incoming.title || existing?.title,
      artist: incoming.artist || existing?.artist,
      album: incoming.album || existing?.album,
      genreTag: incoming.genreTag || existing?.genreTag,
      bpmTag: incoming.bpmTag ?? existing?.bpmTag,
      keyTag: incoming.keyTag || existing?.keyTag,
    };
    cache.set(fingerprint, merged);
    toPersist.push(merged);
  }

  persistLocalStorageMirror(cache);
  try {
    const db = await openStagingDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_CATALOG, 'readwrite');
      const store = tx.objectStore(STORE_CATALOG);
      for (const rec of toPersist) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IDB write error
  }
  return toPersist.length;
}
