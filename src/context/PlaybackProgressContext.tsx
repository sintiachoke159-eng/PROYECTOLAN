import { useSyncExternalStore } from 'react';
import {
  getPlaybackProgressMs,
  subscribePlaybackProgress,
} from '../services/playbackProgressStore';

/**
 * Subscribe strictly to the current playback position (ms).
 * Only components calling this hook re-render during `timeupdate`, keeping
 * heavy views (Sidebar, Library, Downloads, Settings, QueuePanel, etc.) idle.
 */
export function usePlaybackProgress(): number {
  return useSyncExternalStore(
    subscribePlaybackProgress,
    getPlaybackProgressMs,
    () => 0
  );
}
