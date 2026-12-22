import type { DriveFolderKey } from './driveSyncEngine';
import { isExplorerAudioFile } from './explorerSessionStore';

const VIDEO_EXT_RE = /\.(mp4|webm|mov|mkv|m4v|avi)$/i;
const IMAGE_EXT_RE = /\.(png|jpe?g|webp|gif|svg|bmp|avif)$/i;

export function isVideoMediaFile(file: File): boolean {
  if (file.type && file.type.startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(file.name);
}

export function isImageMediaFile(file: File): boolean {
  if (file.type && file.type.startsWith('image/')) return true;
  return IMAGE_EXT_RE.test(file.name);
}

/**
 * Recursively collects all dropped files (loose files and dragged folders) from a DragEvent DataTransfer.
 */
export async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const droppedFiles = Array.from(dataTransfer.files || []);
  const dtItems = Array.from(dataTransfer.items || []);

  type FsEntryLike = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    file?: (cb: (f: File) => void) => void;
    createReader?: () => { readEntries: (cb: (entries: FsEntryLike[]) => void) => void };
  };

  const collected: File[] = [];

  const readEntry = async (entry: FsEntryLike): Promise<void> => {
    if (entry.isFile && entry.file) {
      await new Promise<void>((resolve) => {
        entry.file?.((file) => {
          collected.push(file);
          resolve();
        });
      });
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      const readBatch = async (): Promise<void> => {
        const children = await new Promise<FsEntryLike[]>((resolve) => {
          reader.readEntries((res) => resolve(res || []));
        });
        if (children.length === 0) return;
        for (const child of children) {
          await readEntry(child);
        }
        await readBatch();
      };
      await readBatch();
    }
  };

  const entries = dtItems
    .map((item) => {
      const fn = (item as DataTransferItem & { webkitGetAsEntry?: () => unknown }).webkitGetAsEntry;
      return typeof fn === 'function' ? (fn.call(item) as FsEntryLike | null) : null;
    })
    .filter((ent): ent is FsEntryLike => ent !== null);

  if (entries.length > 0) {
    for (const ent of entries) {
      await readEntry(ent);
    }
  }

  return collected.length > 0 ? collected : droppedFiles;
}

/**
 * Filters dropped files to match media expectations when targeted at a specific Drive directory card.
 * Returns { accepted, rejectedCount }.
 */
export function filterFilesForDriveFolder(
  files: File[],
  folderKey: DriveFolderKey
): { accepted: File[]; rejectedCount: number } {
  if (folderKey === 'media_music' || folderKey === 'projects_audio') {
    const accepted = files.filter(isExplorerAudioFile);
    return { accepted, rejectedCount: files.length - accepted.length };
  }
  if (folderKey === 'media_videos' || folderKey === 'projects_video') {
    const accepted = files.filter(isVideoMediaFile);
    return { accepted, rejectedCount: files.length - accepted.length };
  }
  if (folderKey === 'media_images') {
    const accepted = files.filter(isImageMediaFile);
    return { accepted, rejectedCount: files.length - accepted.length };
  }
  return { accepted: files, rejectedCount: 0 };
}
