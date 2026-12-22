type Listener = () => void;

let currentProgressMs = 0;
const listeners = new Set<Listener>();

export function getPlaybackProgressMs(): number {
  return currentProgressMs;
}

export function setPlaybackProgressMs(next: number | ((prev: number) => number)): void {
  const value = typeof next === 'function' ? next(currentProgressMs) : next;
  const safe = Number.isFinite(value) && value >= 0 ? Math.round(value) : 0;
  if (safe === currentProgressMs) return;
  currentProgressMs = safe;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribePlaybackProgress(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
