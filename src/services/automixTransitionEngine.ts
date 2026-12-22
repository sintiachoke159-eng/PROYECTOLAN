import type { TrackEdit } from './automixEditState';

export type AutomixTransitionMode = 'auto' | 'manual';

export const TRANSITION_DURATION_OPTIONS = [2, 4, 8, 16, 32] as const;
export type TransitionDurationOption = (typeof TRANSITION_DURATION_OPTIONS)[number];

export const MIN_TRANSITION_SEC = 0;
export const MAX_TRANSITION_SEC = 32;
export const MIN_CLIP_PLAYABLE_SEC = 1.5;

export interface OverlappedTrackInput {
  id: string;
  fullDurationSec: number;
  bpm: number | null;
  /** Optional detected first downbeat / cue timestamp (seconds) for phase-locked beat alignment */
  firstBeatOffsetSec?: number | null;
  edit?: Partial<TrackEdit>;
}

export interface ComputedTimelinePlacement {
  id: string;
  index: number;
  lane: 0 | 1;
  /** Playable entry point inside the original audio file (trim start) */
  trimStartSec: number;
  /** Playable exit point inside the original audio file (trim end) */
  trimEndSec: number;
  /** Effective clip duration (trimEndSec - trimStartSec) */
  durationSec: number;
  fullDurationSec: number;
  /** Absolute timeline start (can overlap previous track end!) */
  startSec: number;
  /** Absolute timeline end */
  endSec: number;
  /** Baseline start before user's manual horizontal shift */
  baseStartSec: number;
  /** Horizontal shift offset in seconds (< 0 overlaps more, > 0 separates) */
  mixOffsetSec: number;
  /** Actual overlap in seconds with the previous track */
  overlapInSec: number;
  /** Actual overlap in seconds with the next track */
  overlapOutSec: number;
  /** Effective fade-in length in seconds */
  fadeInSec: number;
  /** Effective fade-out length in seconds */
  fadeOutSec: number;
  isFadeInAuto: boolean;
  isFadeOutAuto: boolean;
  /** Track-local timestamp (relative to original audio start 0) where auto transition to next track begins */
  autoTriggerAtSec: number | null;
  bpm: number | null;
}

/** Clamp any transition duration safely to [0, 32] seconds. */
export function clampTransitionDuration(seconds: number): number {
  const n = Number(seconds);
  if (!Number.isFinite(n)) return 4;
  return Math.max(MIN_TRANSITION_SEC, Math.min(MAX_TRANSITION_SEC, Number(n.toFixed(1))));
}

/** True equal-power crossfade gains so combined energy (out^2 + in^2) stays constant at 1.0. */
export function computeEqualPowerTransitionGains(progress: number): {
  outgoingGain: number;
  incomingGain: number;
} {
  const t = Math.max(0, Math.min(1, Number.isFinite(progress) ? progress : 0));
  const angle = t * (Math.PI / 2);
  return {
    outgoingGain: Math.cos(angle),
    incomingGain: Math.sin(angle),
  };
}

/** Compute safe BPM tempo-match ratio (including half/double-time octave check) clamped to ±8%. */
export function computeDeckBeatMatchRatio(
  outgoingBpm: number | null,
  incomingBpm: number | null,
  maxDelta = 0.08
): number {
  if (!outgoingBpm || !incomingBpm || outgoingBpm < 40 || incomingBpm < 40) return 1;
  const candidates = [incomingBpm, incomingBpm * 2, incomingBpm * 0.5];
  let best = incomingBpm;
  let bestDiff = Math.abs(outgoingBpm - best);
  for (const c of candidates) {
    const diff = Math.abs(outgoingBpm - c);
    if (diff < bestDiff) {
      best = c;
      bestDiff = diff;
    }
  }
  const ratio = outgoingBpm / best;
  const lo = 1 - maxDelta;
  const hi = 1 + maxDelta;
  if (ratio < lo || ratio > hi) return 1;
  return Number(ratio.toFixed(4));
}

/** Snap an overlap duration to the nearest 4-beat bar (or 4/8/16-bar phrase) when BPM is known, bounded safely. */
export function snapOverlapToNearestBar(
  targetOverlapSec: number,
  bpm: number | null,
  maxSafeOverlapSec: number
): number {
  const cap = Math.max(0, maxSafeOverlapSec);
  const base = Math.max(0, Math.min(cap, targetOverlapSec));
  if (!bpm || bpm < 40 || bpm > 220 || base <= 0.5) {
    return Number(base.toFixed(2));
  }
  const secPerBar = (60 / bpm) * 4;
  const rawBars = Math.max(1, Math.round(base / secPerBar));
  // Prefer musical DJ phrases (1, 2, 4, 8, 16 bars) when close to the user's target overlap
  const phraseCandidates = [1, 2, 4, 8, 16];
  let chosenBars = rawBars;
  if (rawBars >= 3) {
    let bestPhrase = rawBars;
    let bestDiff = Infinity;
    for (const p of phraseCandidates) {
      const diff = Math.abs(rawBars - p);
      if (diff < bestDiff && diff <= 1 && p * secPerBar <= cap) {
        bestPhrase = p;
        bestDiff = diff;
      }
    }
    chosenBars = bestPhrase;
  }
  const snapped = chosenBars * secPerBar;
  if (snapped <= cap) {
    return Number(snapped.toFixed(2));
  }
  // Fall back to largest full bar that fits or original base
  const floorBars = Math.floor(cap / secPerBar);
  return floorBars >= 1 ? Number((floorBars * secPerBar).toFixed(2)) : Number(base.toFixed(2));
}

/**
 * Align an outgoing auto-crossfade trigger timestamp to the nearest musical beat/bar
 * relative to the track's detected downbeat (`firstBeatOffsetSec`).
 */
export function snapTriggerToDownbeat(params: {
  rawTriggerSec: number;
  bpm: number | null;
  firstBeatOffsetSec?: number | null;
  trimStartSec: number;
  trimEndSec: number;
  granularity?: 'beat' | 'bar';
}): number {
  const { rawTriggerSec, bpm, firstBeatOffsetSec, trimStartSec, trimEndSec, granularity = 'bar' } = params;
  const minT = trimStartSec + 0.25;
  const maxT = Math.max(minT, trimEndSec - 0.5);
  const clamped = Math.max(minT, Math.min(maxT, rawTriggerSec));
  if (!bpm || !Number.isFinite(bpm) || bpm < 40 || bpm > 220) {
    return Number(clamped.toFixed(2));
  }
  const stepSec = granularity === 'bar' ? (60 / bpm) * 4 : 60 / bpm;
  const anchor = firstBeatOffsetSec && Number.isFinite(firstBeatOffsetSec) && firstBeatOffsetSec > 0
    ? firstBeatOffsetSec
    : trimStartSec;
  const snapped = anchor + Math.round((clamped - anchor) / stepSec) * stepSec;
  if (snapped >= minT && snapped <= maxT) {
    return Number(snapped.toFixed(2));
  }
  return Number(clamped.toFixed(2));
}

/**
 * Compute full dual-lane timeline placements supporting:
 * - Auto crossfade overlap (2/4/8/16/32s, safely capped to track lengths)
 * - Manual mode (no default auto-overlap, but still honors user's manual clip offset overlap)
 * - Individual entry/exit trims (`trimStartSec`, `trimEndSec`)
 * - Optional BPM bar-aligned overlap snapping
 */
export function buildOverlappedTimeline(params: {
  tracks: OverlappedTrackInput[];
  transitionDurationSec: number;
  transitionMode: AutomixTransitionMode;
  bpmSyncEnabled: boolean;
}): { placements: ComputedTimelinePlacement[]; totalMixSec: number } {
  const { tracks, transitionMode, bpmSyncEnabled } = params;
  const safeTransitionSec = clampTransitionDuration(params.transitionDurationSec);

  const placements: ComputedTimelinePlacement[] = [];
  let maxEndSec = 0;

  for (let idx = 0; idx < tracks.length; idx += 1) {
    const tr = tracks[idx];
    const fullDur = Math.max(MIN_CLIP_PLAYABLE_SEC, Number.isFinite(tr.fullDurationSec) ? tr.fullDurationSec : 180);
    const edit = tr.edit;

    const rawStart = Number(edit?.trimStartSec ?? 0);
    const trimStartSec = Math.max(
      0,
      Math.min(fullDur - MIN_CLIP_PLAYABLE_SEC, Number.isFinite(rawStart) ? rawStart : 0)
    );
    const rawEnd = edit?.trimEndSec;
    const trimEndSec =
      rawEnd !== null && rawEnd !== undefined && Number.isFinite(rawEnd)
        ? Math.max(trimStartSec + MIN_CLIP_PLAYABLE_SEC, Math.min(fullDur, rawEnd))
        : fullDur;
    const durationSec = Math.max(MIN_CLIP_PLAYABLE_SEC, trimEndSec - trimStartSec);

    const rawOffset = Number(edit?.mixOffsetSec ?? 0);
    const mixOffsetSec = Number.isFinite(rawOffset) ? rawOffset : 0;

    let baseStartSec = 0;
    let startSec = 0;
    let overlapInSec = 0;

    if (idx > 0) {
      const prev = placements[idx - 1];
      const maxSafeOverlap = Math.min(prev.durationSec * 0.45, durationSec * 0.45);
      let defaultOverlap =
        transitionMode === 'auto' ? Math.min(safeTransitionSec, maxSafeOverlap) : 0;
      if (transitionMode === 'auto' && bpmSyncEnabled && defaultOverlap > 0.5) {
        defaultOverlap = snapOverlapToNearestBar(defaultOverlap, prev.bpm ?? tr.bpm, maxSafeOverlap);
      }

      baseStartSec = prev.endSec - defaultOverlap;
      // Clamp manual drag so a track never slides completely before the previous track's start
      // and never jumps impossibly far past the previous track
      const minStart = prev.startSec + Math.min(0.5, prev.durationSec * 0.1);
      const maxStart = prev.endSec + 60;
      startSec = Math.max(minStart, Math.min(maxStart, baseStartSec + mixOffsetSec));
      overlapInSec = Math.max(0, prev.endSec - startSec);
      prev.overlapOutSec = overlapInSec;
      const rawTrigger =
        overlapInSec > 0.05
          ? Math.max(prev.trimStartSec + 0.25, prev.trimEndSec - overlapInSec)
          : transitionMode === 'auto' && safeTransitionSec > 0
            ? Math.max(prev.trimStartSec + 0.25, prev.trimEndSec - Math.min(safeTransitionSec, prev.durationSec * 0.45))
            : null;
      const prevAnchor = tracks[idx - 1]?.firstBeatOffsetSec ?? null;
      prev.autoTriggerAtSec =
        rawTrigger !== null && bpmSyncEnabled && prev.bpm
          ? snapTriggerToDownbeat({
              rawTriggerSec: rawTrigger,
              bpm: prev.bpm,
              firstBeatOffsetSec: prevAnchor,
              trimStartSec: prev.trimStartSec,
              trimEndSec: prev.trimEndSec,
              granularity: 'beat',
            })
          : rawTrigger;
      // Update previous track's auto fade-out to mirror the live overlap
      if (prev.isFadeOutAuto) {
        prev.fadeOutSec = overlapInSec;
      }
    }

    const endSec = startSec + durationSec;
    const isFadeInAuto = edit?.fadeInSec === undefined || edit?.fadeInSec === null;
    const isFadeOutAuto = edit?.fadeOutSec === undefined || edit?.fadeOutSec === null;
    const fadeInSec = isFadeInAuto
      ? overlapInSec
      : Math.max(0, Math.min(durationSec * 0.5, Number(edit?.fadeInSec) || 0));
    const fadeOutSec = isFadeOutAuto
      ? 0
      : Math.max(0, Math.min(durationSec * 0.5, Number(edit?.fadeOutSec) || 0));

    placements.push({
      id: tr.id,
      index: idx,
      lane: (idx % 2) as 0 | 1,
      trimStartSec: Number(trimStartSec.toFixed(2)),
      trimEndSec: Number(trimEndSec.toFixed(2)),
      durationSec: Number(durationSec.toFixed(2)),
      fullDurationSec: Number(fullDur.toFixed(2)),
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      baseStartSec: Number(baseStartSec.toFixed(2)),
      mixOffsetSec: Number(mixOffsetSec.toFixed(2)),
      overlapInSec: Number(overlapInSec.toFixed(2)),
      overlapOutSec: 0,
      fadeInSec: Number(fadeInSec.toFixed(2)),
      fadeOutSec: Number(fadeOutSec.toFixed(2)),
      isFadeInAuto,
      isFadeOutAuto,
      autoTriggerAtSec: null,
      bpm: tr.bpm && Number.isFinite(tr.bpm) && tr.bpm >= 40 ? tr.bpm : null,
    });

    if (endSec > maxEndSec) maxEndSec = endSec;
  }

  return {
    placements,
    totalMixSec: Number(maxEndSec.toFixed(2)),
  };
}

/**
 * Determine whether the outgoing deck should initiate the smooth crossfade onto the
 * preloaded incoming deck at the given track-local playback time.
 */
export function shouldTriggerAutoCrossfade(params: {
  currentTrackSec: number;
  effectiveExitSec: number;
  overlapOutSec: number;
  transitionMode: AutomixTransitionMode;
  trimStartSec: number;
  alreadyAdvancing: boolean;
  autoTriggerAtSec?: number | null;
}): boolean {
  const {
    currentTrackSec,
    effectiveExitSec,
    overlapOutSec,
    transitionMode,
    trimStartSec,
    alreadyAdvancing,
    autoTriggerAtSec,
  } = params;
  if (alreadyAdvancing) return false;
  const hasExplicitTrigger =
    typeof autoTriggerAtSec === 'number' &&
    Number.isFinite(autoTriggerAtSec) &&
    autoTriggerAtSec > trimStartSec &&
    autoTriggerAtSec < effectiveExitSec;
  if (transitionMode === 'auto') {
    const triggerSec = hasExplicitTrigger
      ? autoTriggerAtSec!
      : overlapOutSec > 0.05
        ? Math.max(trimStartSec + 0.25, effectiveExitSec - overlapOutSec)
        : effectiveExitSec - 0.15;
    return currentTrackSec >= triggerSec && effectiveExitSec > trimStartSec + 0.4;
  }
  // Manual mode: only trigger automatically if user explicitly created an overlap OR
  // right before natural exit so there is never dead silence.
  if (overlapOutSec > 0.05) {
    const triggerSec = hasExplicitTrigger
      ? autoTriggerAtSec!
      : Math.max(trimStartSec + 0.25, effectiveExitSec - overlapOutSec);
    return currentTrackSec >= triggerSec && effectiveExitSec > trimStartSec + 0.4;
  }
  return currentTrackSec >= effectiveExitSec - 0.15 && effectiveExitSec > trimStartSec + 0.4;
}
