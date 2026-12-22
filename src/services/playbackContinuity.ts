export interface OrderableTrack {
  id: string;
}

/**
 * Resolve the next track in a continuous loop (never stops at the end).
 * Falls back to wrapping to index 0 when the current track is last or missing.
 */
export function resolveNextTrackIndex(
  listLength: number,
  currentIndex: number,
  shuffle: boolean,
  randomValue = Math.random()
): number {
  if (listLength <= 0) return -1;
  if (listLength === 1) return 0;
  if (shuffle) {
    const safeRand = Math.max(0, Math.min(0.999999, Number.isFinite(randomValue) ? randomValue : 0));
    const offset = 1 + Math.floor(safeRand * (listLength - 1));
    const base = currentIndex >= 0 && currentIndex < listLength ? currentIndex : 0;
    return (base + offset) % listLength;
  }
  if (currentIndex < 0) return 0;
  return (currentIndex + 1) % listLength;
}

/**
 * Resolve the previous track in a continuous loop (wraps from first to last).
 */
export function resolvePrevTrackIndex(listLength: number, currentIndex: number): number {
  if (listLength <= 0) return -1;
  if (listLength === 1) return 0;
  if (currentIndex <= 0 || currentIndex >= listLength) return listLength - 1;
  return currentIndex - 1;
}

/**
 * Build the upcoming queue slice after `currentTrackId` inside `orderedTracks`
 * so continuous playback follows the exact order shown in the timeline editor
 * and wraps back to the beginning after the last track.
 */
export function buildContinuousUpcomingQueue<T extends OrderableTrack>(
  orderedTracks: T[],
  currentTrackId: string
): T[] {
  if (orderedTracks.length <= 1) return [];
  const idx = orderedTracks.findIndex((t) => t.id === currentTrackId);
  if (idx < 0) return orderedTracks.slice(0);
  return [...orderedTracks.slice(idx + 1), ...orderedTracks.slice(0, idx)];
}

/**
 * Decide whether the auto-advance guard should be re-armed after a seek or rewind.
 * Any manual rewind before the end window (or explicit reset to start) re-arms auto-advance
 * so the track will keep continuing when it finishes again.
 */
export function shouldRearmAutoAdvance(
  targetSec: number,
  durationSec: number,
  crossfadeSec: number
): boolean {
  if (!Number.isFinite(targetSec) || targetSec <= 0.1) return true;
  if (!Number.isFinite(durationSec) || durationSec <= 0) return true;
  const endWindow = Math.max(0.5, Math.min(durationSec * 0.25, Math.max(0.8, crossfadeSec + 0.35)));
  return targetSec < durationSec - endWindow;
}

/**
 * Guard against infinite skip loops when multiple local tracks have missing blobs.
 */
export function canContinueSkipAttempt(attempts: number, maxTracks: number): boolean {
  if (maxTracks <= 0) return false;
  return attempts < Math.min(Math.max(1, maxTracks), 25);
}

/**
 * Resolve the safe trim-start rewind position for a track (never lands behind trimStart).
 */
export function resolveRewindStartSec(trimStartSec: number, fullDurationSec: number): number {
  const safeTrim = Number.isFinite(trimStartSec) && trimStartSec > 0 ? trimStartSec : 0;
  const safeDur = Number.isFinite(fullDurationSec) && fullDurationSec > 0 ? fullDurationSec : safeTrim + 1;
  return Math.max(0, Math.min(Math.max(0, safeDur - 0.25), safeTrim));
}

/**
 * Prevent double-advancing (skipping track B straight to C) when onTimeUpdate,
 * trimEnd, and onEnded overlap while the next track is loading asynchronously.
 */
export function shouldAllowAutoAdvance(params: {
  currentId: string;
  autoAdvancingForId: string | null;
  inFlightTrackId: string | null;
  force?: boolean;
}): boolean {
  const { currentId, autoAdvancingForId, inFlightTrackId } = params;
  if (!currentId) return false;
  // If we are already loading a DIFFERENT track (the next one), never trigger another advance.
  if (inFlightTrackId && inFlightTrackId !== currentId) return false;
  // If an advance for this exact track is already in progress, block duplicate triggers
  // (including when onEnded fires during an active crossfade or trimEnd handoff).
  if (autoAdvancingForId === currentId) return false;
  return true;
}

/**
 * Errors thrown when `play()` is interrupted by a user pause, seek, src swap,
 * or autoplay restriction must never skip to the next track.
 */
export function isIgnorablePlayError(errName: string): boolean {
  return errName === 'AbortError' || errName === 'NotAllowedError';
}

/**
 * Verify a DOM audio deck event belongs to the currently active deck and track
 * (and has a loaded source). Prevents stale deck events during crossfade or src swaps.
 */
export function shouldHandleDeckEvent(params: {
  eventDeck: 'A' | 'B';
  activeDeck: 'A' | 'B';
  deckTrackId: string | null;
  activeTrackId: string | null;
  hasSrc: boolean;
}): boolean {
  const { eventDeck, activeDeck, deckTrackId, activeTrackId, hasSrc } = params;
  if (!hasSrc) return false;
  if (eventDeck !== activeDeck) return false;
  if (!activeTrackId) return false;
  if (!deckTrackId || deckTrackId !== activeTrackId) return false;
  return true;
}

