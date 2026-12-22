import type { LocalAudioTrack } from '../types/spotify';
import { readAudioTags } from './audioTags';
import { parseMusicalKey } from './musicAnalysis';

const DB_NAME = 'sensi-spotify-local-audio';
const DB_VERSION = 2;
const STORE_META = 'tracks';
const STORE_BLOBS = 'blobs';
const STORE_KV = 'kv';

interface StoredAudioPayload {
  buffer: ArrayBuffer;
  mimeType: string;
}

function isStoredPayload(value: unknown): value is StoredAudioPayload {
  return (
    typeof value === 'object' &&
    value !== null &&
    'buffer' in value &&
    (value as StoredAudioPayload).buffer instanceof ArrayBuffer
  );
}

let cachedDbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (cachedDbPromise) return cachedDbPromise;
  cachedDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
      if (!db.objectStoreNames.contains(STORE_KV)) {
        db.createObjectStore(STORE_KV);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        cachedDbPromise = null;
      };
      db.onclose = () => {
        cachedDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      cachedDbPromise = null;
      reject(req.error || new Error('No se pudo abrir el almacenamiento local.'));
    };
  });
  return cachedDbPromise;
}

function parseFileName(fileName: string): { name: string; artist: string } {
  const withoutExt = fileName.replace(/\.[^/.]+$/, '').trim() || fileName;
  const separatorMatch = withoutExt.match(/^(.+?)\s[-–—]\s(.+)$/);
  if (separatorMatch) {
    return {
      artist: separatorMatch[1].trim() || 'Archivo local',
      name: separatorMatch[2].trim() || withoutExt,
    };
  }
  return {
    name: withoutExt,
    artist: 'Archivo local',
  };
}

function probeAudioDurationMs(file: File): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const audio = document.createElement('audio');
    audio.preload = 'metadata';

    const finish = (durationSec: number) => {
      URL.revokeObjectURL(url);
      if (Number.isFinite(durationSec) && durationSec > 0) {
        resolve(Math.round(durationSec * 1000));
      } else {
        resolve(0);
      }
    };

    const timer = window.setTimeout(() => finish(0), 4000);

    audio.onloadedmetadata = () => {
      window.clearTimeout(timer);
      finish(audio.duration);
    };
    audio.onerror = () => {
      window.clearTimeout(timer);
      finish(0);
    };
    audio.src = url;
  });
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
      return false;
    }
    const already = await navigator.storage.persisted();
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function isStoragePersisted(): Promise<boolean> {
  try {
    if (!navigator.storage || typeof navigator.storage.persisted !== 'function') {
      return false;
    }
    return await navigator.storage.persisted();
  } catch {
    return false;
  }
}

export async function getLocalStorageEstimate(): Promise<{
  usageBytes: number;
  quotaBytes: number;
  persisted: boolean;
  supported: boolean;
}> {
  try {
    if (
      typeof navigator === 'undefined' ||
      !navigator.storage ||
      typeof navigator.storage.estimate !== 'function'
    ) {
      return { usageBytes: 0, quotaBytes: 0, persisted: false, supported: false };
    }
    const [est, persisted] = await Promise.all([
      navigator.storage.estimate(),
      isStoragePersisted(),
    ]);
    return {
      usageBytes: typeof est.usage === 'number' ? est.usage : 0,
      quotaBytes: typeof est.quota === 'number' ? est.quota : 0,
      persisted,
      supported: true,
    };
  } catch {
    return { usageBytes: 0, quotaBytes: 0, persisted: false, supported: false };
  }
}

export async function listLocalAudio(): Promise<LocalAudioTrack[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readonly');
    const req = tx.objectStore(STORE_META).getAll();
    req.onsuccess = () => {
      const items = (req.result as LocalAudioTrack[]) || [];
      items.sort((a, b) => (b.addedAt > a.addedAt ? 1 : -1));
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error('No se pudieron cargar los audios locales.'));
  });
}

export async function saveLocalAudio(
  file: File,
  options?: { artistOverride?: string; addedAt?: string }
): Promise<LocalAudioTrack> {
  const fallback = parseFileName(file.name);
  const durationMs = await probeAudioDurationMs(file);
  const mimeType = file.type || 'audio/mpeg';
  const id = `local:${crypto.randomUUID()}`;

  // Convert to ArrayBuffer for more reliable cross-browser/iframe IndexedDB persistence
  let blobRecord: StoredAudioPayload | Blob = file;
  let parsed: ReturnType<typeof readAudioTags> = {};
  try {
    const buffer = await file.arrayBuffer();
    parsed = readAudioTags(buffer);
    blobRecord = { buffer, mimeType };
  } catch {
    blobRecord = file;
  }

  const overrideArtist = options?.artistOverride?.trim();
  const resolvedArtist =
    overrideArtist || parsed.artist || (fallback.artist !== 'Archivo local' ? fallback.artist : fallback.artist);
  const parsedKeyInfo = parseMusicalKey(parsed.musicalKey);

  const track: LocalAudioTrack = {
    id,
    name: parsed.title || fallback.name,
    artist: resolvedArtist,
    ...(parsed.album ? { album: parsed.album } : {}),
    ...(parsed.genre ? { genre: parsed.genre } : {}),
    ...(parsed.bpm ? { bpm: parsed.bpm } : {}),
    ...(parsedKeyInfo
      ? { musicalKey: parsedKeyInfo.key, camelot: parsedKeyInfo.camelot }
      : parsed.musicalKey
      ? { musicalKey: parsed.musicalKey }
      : {}),
    ...(parsed.lyrics ? { lyrics: parsed.lyrics } : {}),
    ...(parsed.coverDataUrl ? { coverDataUrl: parsed.coverDataUrl } : {}),
    fileName: file.name,
    mimeType,
    sizeBytes: file.size,
    durationMs,
    addedAt: options?.addedAt || new Date().toISOString(),
  };

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).put(track);
    tx.objectStore(STORE_BLOBS).put(blobRecord, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el archivo de audio.'));
  });

  await requestPersistentStorage();
  return track;
}

export async function updateLocalAudioMeta(
  id: string,
  patch: Partial<
    Pick<
      LocalAudioTrack,
      | 'name'
      | 'artist'
      | 'album'
      | 'genre'
      | 'bpm'
      | 'musicalKey'
      | 'camelot'
      | 'energy'
      | 'valence'
      | 'rhythmScore'
      | 'mood'
      | 'lyrics'
      | 'tags'
      | 'coverDataUrl'
      | 'artistImageUrl'
      | 'visualType'
      | 'liked'
    >
  >
): Promise<LocalAudioTrack | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    const req = store.get(id);
    let updated: LocalAudioTrack | null = null;
    req.onsuccess = () => {
      const existing = req.result as LocalAudioTrack | undefined;
      if (!existing) return;
      updated = {
        ...existing,
        ...patch,
      };
      // Remove explicitly undefined keys so IndexedDB stays tidy
      for (const [k, v] of Object.entries(updated)) {
        if (v === undefined) {
          delete (updated as unknown as Record<string, unknown>)[k];
        }
      }
      store.put(updated);
    };
    tx.oncomplete = () => resolve(updated);
    tx.onerror = () => reject(tx.error || new Error('No se pudieron actualizar las etiquetas.'));
  });
}

export async function updateArtistPhotoForMatchingTracks(
  ids: string[],
  artistImageUrl: string | undefined
): Promise<void> {
  if (ids.length === 0) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_META, 'readwrite');
    const store = tx.objectStore(STORE_META);
    for (const id of ids) {
      const req = store.get(id);
      req.onsuccess = () => {
        const existing = req.result as LocalAudioTrack | undefined;
        if (!existing) return;
        const next: LocalAudioTrack = { ...existing };
        if (artistImageUrl) {
          next.artistImageUrl = artistImageUrl;
        } else {
          delete next.artistImageUrl;
        }
        store.put(next);
      };
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar la foto del artista.'));
  });
}

export async function resizeImageToDataUrl(file: File, maxSize = 256): Promise<string> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('No se pudo cargar la imagen seleccionada.'));
      el.src = objectUrl;
    });

    const side = Math.min(img.naturalWidth || maxSize, img.naturalHeight || maxSize);
    const sx = Math.max(0, Math.floor(((img.naturalWidth || side) - side) / 2));
    const sy = Math.max(0, Math.floor(((img.naturalHeight || side) - side) / 2));

    const canvas = document.createElement('canvas');
    canvas.width = maxSize;
    canvas.height = maxSize;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('No se pudo procesar la imagen.');
    ctx.drawImage(img, sx, sy, side, side, 0, 0, maxSize, maxSize);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function extractTagsFromStoredTrack(
  track: LocalAudioTrack
): Promise<LocalAudioTrack | null> {
  const blob = await getLocalAudioBlob(track.id);
  if (!blob) return null;
  const buffer = await blob.arrayBuffer();
  const parsed = readAudioTags(buffer);
  const parsedKeyInfo = parseMusicalKey(parsed.musicalKey);

  const nextName = parsed.title || track.name;
  const nextArtist =
    parsed.artist || (track.artist !== 'Archivo local' ? track.artist : track.artist);
  const nextAlbum = parsed.album || track.album;
  const nextGenre = parsed.genre || track.genre;
  const nextBpm = parsed.bpm || track.bpm;
  const nextKey = parsedKeyInfo?.key || parsed.musicalKey || track.musicalKey;
  const nextCamelot = parsedKeyInfo?.camelot || track.camelot;
  const nextLyrics = parsed.lyrics || track.lyrics;
  const nextCover = parsed.coverDataUrl || track.coverDataUrl;

  const changed =
    nextName !== track.name ||
    nextArtist !== track.artist ||
    nextAlbum !== track.album ||
    nextGenre !== track.genre ||
    nextBpm !== track.bpm ||
    nextKey !== track.musicalKey ||
    nextCamelot !== track.camelot ||
    nextLyrics !== track.lyrics ||
    nextCover !== track.coverDataUrl;

  if (!changed) return null;

  return updateLocalAudioMeta(track.id, {
    name: nextName,
    artist: nextArtist,
    ...(nextAlbum ? { album: nextAlbum } : {}),
    ...(nextGenre ? { genre: nextGenre } : {}),
    ...(nextBpm ? { bpm: nextBpm } : {}),
    ...(nextKey ? { musicalKey: nextKey } : {}),
    ...(nextCamelot ? { camelot: nextCamelot } : {}),
    ...(nextLyrics ? { lyrics: nextLyrics } : {}),
    ...(nextCover ? { coverDataUrl: nextCover } : {}),
  });
}

export async function getLocalAudioBlob(id: string): Promise<Blob | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(id);
    req.onsuccess = () => {
      const value = req.result as unknown;
      if (!value) {
        resolve(null);
        return;
      }
      if (value instanceof Blob) {
        resolve(value);
        return;
      }
      if (isStoredPayload(value)) {
        resolve(new Blob([value.buffer], { type: value.mimeType || 'audio/mpeg' }));
        return;
      }
      resolve(null);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo leer el archivo de audio.'));
  });
}

export async function verifyLocalAudioBlobs(tracks: LocalAudioTrack[]): Promise<{
  verifiedIds: string[];
  missingIds: string[];
}> {
  const db = await openDb();
  const verifiedIds: string[] = [];
  const missingIds: string[] = [];

  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const store = tx.objectStore(STORE_BLOBS);

    if (tracks.length === 0) {
      resolve();
      return;
    }

    for (const track of tracks) {
      const req = store.getKey(track.id);
      req.onsuccess = () => {
        if (req.result !== undefined) {
          verifiedIds.push(track.id);
        } else {
          missingIds.push(track.id);
        }
      };
      req.onerror = () => {
        missingIds.push(track.id);
      };
    }

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo verificar el almacenamiento local.'));
  });

  return { verifiedIds, missingIds };
}

export async function saveLocalVisual(
  trackId: string,
  file: File
): Promise<'video' | 'image'> {
  const isVideo =
    file.type.startsWith('video/') || /\.(mp4|webm|mov|m4v|ogv)$/i.test(file.name);
  const visualType: 'video' | 'image' = isVideo ? 'video' : 'image';
  const mimeType = file.type || (isVideo ? 'video/mp4' : 'image/jpeg');
  const key = `${trackId}:visual`;

  let record: StoredAudioPayload | Blob = file;
  try {
    const buffer = await file.arrayBuffer();
    record = { buffer, mimeType };
  } catch {
    record = file;
  }

  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_BLOBS).put(record, key);
    const metaStore = tx.objectStore(STORE_META);
    const req = metaStore.get(trackId);
    req.onsuccess = () => {
      const existing = req.result as LocalAudioTrack | undefined;
      if (!existing) return;
      metaStore.put({ ...existing, visualType });
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el video o imagen.'));
  });

  await requestPersistentStorage();
  return visualType;
}

export async function getLocalVisualBlob(trackId: string): Promise<Blob | null> {
  const db = await openDb();
  const key = `${trackId}:visual`;
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_BLOBS, 'readonly');
    const req = tx.objectStore(STORE_BLOBS).get(key);
    req.onsuccess = () => {
      const value = req.result as unknown;
      if (!value) {
        resolve(null);
        return;
      }
      if (value instanceof Blob) {
        resolve(value);
        return;
      }
      if (isStoredPayload(value)) {
        resolve(new Blob([value.buffer], { type: value.mimeType || 'application/octet-stream' }));
        return;
      }
      resolve(null);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo leer el video o imagen.'));
  });
}

export async function deleteLocalVisual(trackId: string): Promise<void> {
  const db = await openDb();
  const key = `${trackId}:visual`;
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_BLOBS).delete(key);
    const metaStore = tx.objectStore(STORE_META);
    const req = metaStore.get(trackId);
    req.onsuccess = () => {
      const existing = req.result as LocalAudioTrack | undefined;
      if (!existing) return;
      const next: LocalAudioTrack = { ...existing };
      delete next.visualType;
      metaStore.put(next);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo quitar el video o imagen.'));
  });
}

export async function deleteLocalAudio(id: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).delete(id);
    tx.objectStore(STORE_BLOBS).delete(id);
    tx.objectStore(STORE_BLOBS).delete(`${id}:visual`);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo eliminar el archivo de audio.'));
  });
}

export async function clearAllLocalAudio(): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).clear();
    tx.objectStore(STORE_BLOBS).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo vaciar el almacenamiento local.'));
  });
}

function isIndexedDbAvailable(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export async function kvGet<T = unknown>(key: string): Promise<T | undefined> {
  if (!isIndexedDbAvailable()) return undefined;
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error || new Error('No se pudo leer datos locales.'));
  });
}

export async function kvSet<T = unknown>(key: string, value: T): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar datos locales.'));
  });
}

export async function kvDelete(key: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    tx.objectStore(STORE_KV).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo eliminar datos locales.'));
  });
}

export async function kvGetAllByPrefix<T = unknown>(
  prefix: string
): Promise<Array<{ key: string; value: T }>> {
  if (!isIndexedDbAvailable()) return [];
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const results: Array<{ key: string; value: T }> = [];
    const tx = db.transaction(STORE_KV, 'readonly');
    const req = tx.objectStore(STORE_KV).openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) {
        resolve(results);
        return;
      }
      if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
        results.push({ key: cursor.key, value: cursor.value as T });
      }
      cursor.continue();
    };
    req.onerror = () => reject(req.error || new Error('No se pudo leer el índice local.'));
  });
}

export async function kvDeleteByPrefix(prefix: string): Promise<void> {
  if (!isIndexedDbAvailable()) return;
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_KV, 'readwrite');
    const store = tx.objectStore(STORE_KV);
    const req = store.openCursor();
    req.onsuccess = () => {
      const cursor = req.result;
      if (!cursor) return;
      if (typeof cursor.key === 'string' && cursor.key.startsWith(prefix)) {
        cursor.delete();
      }
      cursor.continue();
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo limpiar datos locales.'));
  });
}

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
