export interface DiskAudioFile {
  id: string;
  file: File;
  name: string;
  relativePath: string;
  folderPath: string;
  ext: string;
  sizeBytes: number;
  lastModified: number;
  addedAt: number;
  objectUrl?: string;
}

export interface DiskRootFolder {
  id: string;
  name: string;
  addedAt: number;
  fileCount: number;
  totalBytes: number;
  files: DiskAudioFile[];
}

export type RecencyBucketId = 'today' | 'yesterday' | 'this-week' | 'this-month' | 'older';

const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|ogg|aac|opus|aiff|aif|wma|webm)$/i;

export function isExplorerAudioFile(file: File): boolean {
  if (file.type && file.type.startsWith('audio/')) return true;
  return AUDIO_EXT_RE.test(file.name);
}

export function getFileExtension(fileName: string): string {
  const m = fileName.match(/\.([a-z0-9]+)$/i);
  return m ? m[1].toUpperCase() : 'AUDIO';
}

export function formatBytesShort(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatDateShort(value: string | number | Date): string {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function getRecencyBucket(value: string | number | Date, now = new Date()): RecencyBucketId {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return 'older';

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const ts = d.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  if (ts >= startOfToday) return 'today';
  if (ts >= startOfToday - dayMs) return 'yesterday';
  if (ts >= startOfToday - dayMs * 7) return 'this-week';
  if (ts >= startOfToday - dayMs * 30) return 'this-month';
  return 'older';
}

export const RECENCY_BUCKET_LABELS: ReadonlyArray<{ id: RecencyBucketId; labelEs: string; labelEn: string }> = [
  { id: 'today', labelEs: 'Hoy', labelEn: 'Today' },
  { id: 'yesterday', labelEs: 'Ayer', labelEn: 'Yesterday' },
  { id: 'this-week', labelEs: 'Esta semana', labelEn: 'This week' },
  { id: 'this-month', labelEs: 'Este mes', labelEn: 'This month' },
  { id: 'older', labelEs: 'Anteriores', labelEn: 'Older' },
];

export interface FolderEntryNode {
  name: string;
  path: string;
  fileCount: number;
  subfolderCount: number;
  totalBytes: number;
  lastModified: number;
}

/**
 * Given a list of DiskAudioFile items under a root folder and a current relative directory path,
 * returns direct child subfolders (with recursive counts/sizes) and direct child audio files.
 */
export function listDirectoryLevel(
  files: DiskAudioFile[],
  currentRelPath: string
): { folders: FolderEntryNode[]; files: DiskAudioFile[] } {
  const norm = currentRelPath.replace(/^\/+|\/+$/g, '');
  const prefix = norm ? `${norm}/` : '';

  const folderMap = new Map<
    string,
    { fileCount: number; totalBytes: number; lastModified: number; subNames: Set<string> }
  >();
  const directFiles: DiskAudioFile[] = [];

  for (const f of files) {
    const fDir = f.folderPath.replace(/^\/+|\/+$/g, '');
    if (fDir === norm) {
      directFiles.push(f);
      continue;
    }
    if (prefix && !fDir.startsWith(prefix)) continue;
    const remainder = prefix ? fDir.slice(prefix.length) : fDir;
    if (!remainder) continue;

    const parts = remainder.split('/');
    const topFolder = parts[0];
    if (!topFolder) continue;

    let entry = folderMap.get(topFolder);
    if (!entry) {
      entry = { fileCount: 0, totalBytes: 0, lastModified: 0, subNames: new Set() };
      folderMap.set(topFolder, entry);
    }
    entry.fileCount += 1;
    entry.totalBytes += f.sizeBytes;
    if (f.lastModified > entry.lastModified) entry.lastModified = f.lastModified;
    if (parts.length > 1 && parts[1]) entry.subNames.add(parts[1]);
  }

  const folders: FolderEntryNode[] = Array.from(folderMap.entries())
    .map(([name, meta]) => ({
      name,
      path: norm ? `${norm}/${name}` : name,
      fileCount: meta.fileCount,
      subfolderCount: meta.subNames.size,
      totalBytes: meta.totalBytes,
      lastModified: meta.lastModified,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));

  directFiles.sort((a, b) => a.name.localeCompare(b.name, 'es'));

  return { folders, files: directFiles };
}

// Lightweight in-memory session store so mounted folders persist across Explorer tab switches.
const MOUNTED_EVENT = 'drck:explorer-mounted-changed';
let mountedFolders: DiskRootFolder[] = [];

function emitMountedChange() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MOUNTED_EVENT));
  }
}

export function getMountedDiskFolders(): DiskRootFolder[] {
  return mountedFolders;
}

export function subscribeMountedDiskFolders(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => cb();
  window.addEventListener(MOUNTED_EVENT, handler);
  return () => window.removeEventListener(MOUNTED_EVENT, handler);
}

export function ingestPickedDirectoryFiles(fileList: FileList | File[]): DiskRootFolder | null {
  const arr = Array.from(fileList).filter(isExplorerAudioFile);
  if (arr.length === 0) return null;

  const firstRel = (arr[0] as File & { webkitRelativePath?: string }).webkitRelativePath || '';
  const rootName = firstRel.includes('/') ? firstRel.split('/')[0] : 'Carpeta importada';
  const now = Date.now();
  const rootId = `disk_${rootName.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${now}`;

  const parsed: DiskAudioFile[] = arr.map((file, idx) => {
    const rawRel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
    const segments = rawRel.split('/').filter(Boolean);
    // Strip the leading root folder name so paths are relative inside the mounted root.
    const innerSegments = segments.length > 1 && segments[0] === rootName ? segments.slice(1) : segments;
    const relativePath = innerSegments.join('/') || file.name;
    const folderPath = innerSegments.length > 1 ? innerSegments.slice(0, -1).join('/') : '';

    return {
      id: `${rootId}_${idx}`,
      file,
      name: file.name,
      relativePath,
      folderPath,
      ext: getFileExtension(file.name),
      sizeBytes: file.size || 0,
      lastModified: file.lastModified || now,
      addedAt: now,
    };
  });

  const totalBytes = parsed.reduce((acc, item) => acc + item.sizeBytes, 0);
  const rootFolder: DiskRootFolder = {
    id: rootId,
    name: rootName,
    addedAt: now,
    fileCount: parsed.length,
    totalBytes,
    files: parsed,
  };

  // Replace if a folder with the same name was already mounted, otherwise prepend newest-first.
  const existing = mountedFolders.filter((f) => f.name.toLowerCase() !== rootName.toLowerCase());
  for (const prev of mountedFolders) {
    if (prev.name.toLowerCase() === rootName.toLowerCase()) {
      prev.files.forEach((pf) => {
        if (pf.objectUrl) URL.revokeObjectURL(pf.objectUrl);
      });
    }
  }
  mountedFolders = [rootFolder, ...existing];
  emitMountedChange();
  return rootFolder;
}

export function removeMountedDiskFolder(folderId: string): void {
  const target = mountedFolders.find((f) => f.id === folderId);
  if (target) {
    target.files.forEach((pf) => {
      if (pf.objectUrl) URL.revokeObjectURL(pf.objectUrl);
    });
  }
  mountedFolders = mountedFolders.filter((f) => f.id !== folderId);
  emitMountedChange();
}

export function getOrCreateDiskFileUrl(file: DiskAudioFile): string {
  if (!file.objectUrl) {
    file.objectUrl = URL.createObjectURL(file.file);
  }
  return file.objectUrl;
}
