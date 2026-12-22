export type VideoCategory = 'clips' | 'recordings' | 'loops' | 'projects-video';

export interface LocalVideoItem {
  id: string;
  name: string;
  category: VideoCategory;
  mimeType: string;
  sizeBytes: number;
  durationSec?: number;
  addedAt: string;
  driveFileId?: string;
}

const DB_NAME = 'drck_evento_videos_v1';
const DB_VERSION = 1;
const STORE_META = 'video_meta';
const STORE_BLOBS = 'video_blobs';

interface StoredVideoPayload {
  buffer: ArrayBuffer;
  mimeType: string;
}

function isStoredPayload(value: unknown): value is StoredVideoPayload {
  return (
    Boolean(value) &&
    typeof value === 'object' &&
    'buffer' in (value as Record<string, unknown>) &&
    (value as StoredVideoPayload).buffer instanceof ArrayBuffer
  );
}

function openVideoDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB no está disponible en este navegador.'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_META)) {
        db.createObjectStore(STORE_META, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_BLOBS)) {
        db.createObjectStore(STORE_BLOBS);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('No se pudo abrir la base de videos.'));
  });
}

function probeVideoDuration(file: Blob): Promise<number | undefined> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return Promise.resolve(undefined);
  }
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const el = document.createElement('video');
    let settled = false;
    const finish = (value?: number) => {
      if (settled) return;
      settled = true;
      el.removeAttribute('src');
      el.load();
      URL.revokeObjectURL(url);
      resolve(value);
    };
    const timer = window.setTimeout(() => finish(undefined), 4000);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => {
      window.clearTimeout(timer);
      const d = el.duration;
      finish(Number.isFinite(d) && d > 0 ? Math.round(d) : undefined);
    };
    el.onerror = () => {
      window.clearTimeout(timer);
      finish(undefined);
    };
    el.src = url;
  });
}

export function normalizeVideoCategory(sub?: string | null): VideoCategory | 'all' {
  switch (sub) {
    case 'clips':
    case 'recordings':
    case 'loops':
    case 'projects-video':
      return sub;
    default:
      return 'all';
  }
}

export function isVideoFileNameOrMime(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').toLowerCase();
  return mime.startsWith('video/') || /\.(mp4|webm|mov|mkv|m4v|ogv)$/i.test(file.name);
}

export async function listLocalVideos(): Promise<LocalVideoItem[]> {
  try {
    const db = await openVideoDb();
    return await new Promise<LocalVideoItem[]>((resolve, reject) => {
      const tx = db.transaction(STORE_META, 'readonly');
      const req = tx.objectStore(STORE_META).getAll();
      req.onsuccess = () => {
        const items = (Array.isArray(req.result) ? req.result : []) as LocalVideoItem[];
        items.sort((a, b) => (b.addedAt || '').localeCompare(a.addedAt || ''));
        resolve(items);
      };
      req.onerror = () => reject(req.error || new Error('No se pudieron listar los videos.'));
    });
  } catch {
    return [];
  }
}

export async function saveLocalVideo(
  file: File,
  category: VideoCategory = 'clips'
): Promise<LocalVideoItem> {
  const id = `vid_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
  const mimeType = file.type || 'video/mp4';
  const durationSec = await probeVideoDuration(file);
  const meta: LocalVideoItem = {
    id,
    name: file.name,
    category,
    mimeType,
    sizeBytes: file.size,
    durationSec,
    addedAt: new Date().toISOString(),
  };

  let payload: StoredVideoPayload | Blob = file;
  try {
    const buffer = await file.arrayBuffer();
    payload = { buffer, mimeType };
  } catch {
    payload = file;
  }

  const db = await openVideoDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).put(meta);
    tx.objectStore(STORE_BLOBS).put(payload, id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo guardar el video.'));
  });

  return meta;
}

export async function getLocalVideoBlob(id: string): Promise<Blob | null> {
  const db = await openVideoDb();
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
        resolve(new Blob([value.buffer], { type: value.mimeType || 'video/mp4' }));
        return;
      }
      resolve(null);
    };
    req.onerror = () => reject(req.error || new Error('No se pudo leer el video.'));
  });
}

export async function deleteLocalVideo(id: string): Promise<void> {
  const db = await openVideoDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([STORE_META, STORE_BLOBS], 'readwrite');
    tx.objectStore(STORE_META).delete(id);
    tx.objectStore(STORE_BLOBS).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('No se pudo eliminar el video.'));
  });
}
