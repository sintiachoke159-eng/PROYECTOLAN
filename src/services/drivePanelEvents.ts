export type DrivePanelEventType =
  | 'auth_expired'
  | 'auth_reconnected'
  | 'auth_signed_out'
  | 'token_acquired'
  | 'cache_invalidated'
  | 'drive_files_changed'
  | 'add_to_queue'
  | 'playlists_changed';

export interface DriveQueueTrackRef {
  driveFileId: string;
  name: string;
  artist?: string;
  mimeType: string;
  sizeBytes: number;
  durationMs?: number;
  bpm?: number;
}

export interface DrivePanelEventPayloadMap {
  auth_expired: { message?: string };
  auth_reconnected: { email?: string };
  auth_signed_out: Record<string, never>;
  token_acquired: { email?: string };
  cache_invalidated: { scope: 'music' | 'backups' | 'folders' | 'all' };
  drive_files_changed: { folderKey?: string };
  add_to_queue: { track: DriveQueueTrackRef; autoNotify?: boolean };
  playlists_changed: { uid: string; source?: string };
}

type Listener<K extends DrivePanelEventType> = (payload: DrivePanelEventPayloadMap[K]) => void;

const listeners = new Map<DrivePanelEventType, Set<Listener<DrivePanelEventType>>>();

export function emitDrivePanelEvent<K extends DrivePanelEventType>(
  type: K,
  payload: DrivePanelEventPayloadMap[K]
): void {
  const set = listeners.get(type);
  if (!set || set.size === 0) return;
  for (const fn of Array.from(set)) {
    try {
      (fn as Listener<K>)(payload);
    } catch {
      // Never allow one panel listener to break event broadcast to others
    }
  }
}

export function onDrivePanelEvent<K extends DrivePanelEventType>(
  type: K,
  listener: Listener<K>
): () => void {
  let set = listeners.get(type);
  if (!set) {
    set = new Set();
    listeners.set(type, set);
  }
  const typed = listener as Listener<DrivePanelEventType>;
  set.add(typed);
  return () => {
    set?.delete(typed);
  };
}

export function resetDrivePanelEventsForTests(): void {
  listeners.clear();
}
