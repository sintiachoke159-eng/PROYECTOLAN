import { kvDeleteByPrefix, kvGetAllByPrefix, kvSet } from './localAudioStore';

export type CueLabel = 'IN' | 'DROP' | 'OUT' | 'C1' | 'C2' | 'C3' | 'C4';

export interface CuePoint {
  id: string;
  label: CueLabel;
  timeSec: number;
  color: string;
}

export interface MutedRegion {
  id: string;
  startSec: number;
  endSec: number;
}

export interface TrackEdit {
  trimStartSec: number;
  /** null means play until full natural track end */
  trimEndSec: number | null;
  /** Horizontal clip shift in seconds relative to default crossfade placement (< 0 overlaps more, > 0 delays/separates) */
  mixOffsetSec?: number;
  /** Optional explicit per-clip fade-in duration in seconds (undefined = auto from crossfade/overlap) */
  fadeInSec?: number;
  /** Optional explicit per-clip fade-out duration in seconds (undefined = auto from crossfade/overlap) */
  fadeOutSec?: number;
  cues: CuePoint[];
  splits: number[];
  mutedRegions: MutedRegion[];
  loopStartSec: number | null;
  loopEndSec: number | null;
  loopEnabled: boolean;
}

export interface AutomixEditSnapshot {
  orderIds: string[];
  edits: Record<string, TrackEdit>;
}

export interface AutomixHistoryState {
  past: AutomixEditSnapshot[];
  present: AutomixEditSnapshot;
  future: AutomixEditSnapshot[];
}

export type DjFilterType = 'off' | 'lowpass' | 'highpass' | 'bandpass';

export type SfxSoundId =
  | 'airhorn'
  | 'siren'
  | 'riser'
  | 'drop'
  | 'sweep'
  | 'applause'
  | 'whip'
  | 'beep';

export const SFX_SOUND_IDS: SfxSoundId[] = [
  'airhorn',
  'siren',
  'riser',
  'drop',
  'sweep',
  'applause',
  'whip',
  'beep',
];

export type DeckId = 'A' | 'B';

export interface DeckFxState {
  bypass: boolean;
  filterType: DjFilterType;
  filterFreq: number; // 80..18000 Hz
  filterQ: number; // 0.5..12
  gainDb: number; // -12..+12 dB
  noiseCleanup: boolean;
  vocalReduce: boolean;
  pan: number; // -1..+1
  echoMix: number; // 0..0.85
  echoTimeSec: number; // 0.08..0.85
  echoFeedback: number; // 0..0.78
  reverbMix: number; // 0..0.85
  speed: number; // 0.5..1.5
  keylock: boolean;
}

export interface AutomixFxState {
  bypass: boolean;
  filterType: DjFilterType;
  filterFreq: number; // 80..18000 Hz
  filterQ: number; // 0.5..12
  gainDb: number; // -12..+12 dB
  autoNormalize: boolean;
  compressorEnabled: boolean;
  noiseCleanup: boolean;
  noiseGateEnabled: boolean;
  noiseGateThresholdDb: number; // -60..-10 dB
  vocalReduce: boolean;
  pan: number; // -1..+1
  echoMix: number; // 0..0.85
  echoTimeSec: number; // 0.08..0.85
  echoFeedback: number; // 0..0.78
  reverbMix: number; // 0..0.85
  speed: number; // 0.5..1.5
  keylock: boolean;
  sfxVolume: number; // 0..1
  sfxPadVolumes: Record<SfxSoundId, number>; // 0..1 per pad
}

export const CUE_COLORS: Record<CueLabel, string> = {
  IN: '#22c55e',
  DROP: '#ff6b00',
  OUT: '#38bdf8',
  C1: '#f59e0b',
  C2: '#a855f7',
  C3: '#ec4899',
  C4: '#14b8a6',
};

export const CUE_LABELS: CueLabel[] = ['IN', 'DROP', 'OUT', 'C1', 'C2', 'C3', 'C4'];

export function createDefaultSfxPadVolumes(): Record<SfxSoundId, number> {
  return {
    airhorn: 0.85,
    siren: 0.8,
    riser: 0.85,
    drop: 0.9,
    sweep: 0.8,
    applause: 0.85,
    whip: 0.85,
    beep: 0.75,
  };
}

export const DEFAULT_DECK_FX_STATE: DeckFxState = {
  bypass: false,
  filterType: 'off',
  filterFreq: 1200,
  filterQ: 1.4,
  gainDb: 0,
  noiseCleanup: false,
  vocalReduce: false,
  pan: 0,
  echoMix: 0,
  echoTimeSec: 0.32,
  echoFeedback: 0.38,
  reverbMix: 0,
  speed: 1,
  keylock: true,
};

export const DEFAULT_FX_STATE: AutomixFxState = {
  bypass: false,
  filterType: 'off',
  filterFreq: 1200,
  filterQ: 1.4,
  gainDb: 0,
  autoNormalize: true,
  compressorEnabled: true,
  noiseCleanup: false,
  noiseGateEnabled: false,
  noiseGateThresholdDb: -42,
  vocalReduce: false,
  pan: 0,
  echoMix: 0,
  echoTimeSec: 0.32,
  echoFeedback: 0.38,
  reverbMix: 0,
  speed: 1,
  keylock: true,
  sfxVolume: 0.75,
  sfxPadVolumes: createDefaultSfxPadVolumes(),
};

export const MAX_HISTORY = 30;
const EDIT_STORAGE_PREFIX = 'drck_automix_edits_v1_';

export function createEmptyTrackEdit(): TrackEdit {
  return {
    trimStartSec: 0,
    trimEndSec: null,
    mixOffsetSec: 0,
    cues: [],
    splits: [],
    mutedRegions: [],
    loopStartSec: null,
    loopEndSec: null,
    loopEnabled: false,
  };
}

export function getTrackEdit(edits: Record<string, TrackEdit>, trackId: string): TrackEdit {
  return edits[trackId] || createEmptyTrackEdit();
}

export function clampDeckFxState(raw: Partial<DeckFxState>): DeckFxState {
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  const validFilters: DjFilterType[] = ['off', 'lowpass', 'highpass', 'bandpass'];
  const filterType: DjFilterType = validFilters.includes(raw.filterType as DjFilterType)
    ? (raw.filterType as DjFilterType)
    : 'off';
  return {
    bypass: Boolean(raw.bypass),
    filterType,
    filterFreq: Math.round(clamp(raw.filterFreq, 80, 18000, DEFAULT_DECK_FX_STATE.filterFreq)),
    filterQ: Number(clamp(raw.filterQ, 0.5, 12, DEFAULT_DECK_FX_STATE.filterQ).toFixed(1)),
    gainDb: Number(clamp(raw.gainDb, -12, 12, DEFAULT_DECK_FX_STATE.gainDb).toFixed(1)),
    noiseCleanup: Boolean(raw.noiseCleanup),
    vocalReduce: Boolean(raw.vocalReduce),
    pan: Number(clamp(raw.pan, -1, 1, 0).toFixed(2)),
    echoMix: Number(clamp(raw.echoMix, 0, 0.85, 0).toFixed(2)),
    echoTimeSec: Number(clamp(raw.echoTimeSec, 0.08, 0.85, DEFAULT_DECK_FX_STATE.echoTimeSec).toFixed(2)),
    echoFeedback: Number(clamp(raw.echoFeedback, 0, 0.78, DEFAULT_DECK_FX_STATE.echoFeedback).toFixed(2)),
    reverbMix: Number(clamp(raw.reverbMix, 0, 0.85, 0).toFixed(2)),
    speed: Number(clamp(raw.speed, 0.5, 1.5, 1).toFixed(2)),
    keylock: raw.keylock !== undefined ? Boolean(raw.keylock) : true,
  };
}

export function extractDeckFxFromMaster(fx: AutomixFxState): DeckFxState {
  return {
    bypass: fx.bypass,
    filterType: fx.filterType,
    filterFreq: fx.filterFreq,
    filterQ: fx.filterQ,
    gainDb: fx.gainDb,
    noiseCleanup: fx.noiseCleanup,
    vocalReduce: fx.vocalReduce,
    pan: fx.pan,
    echoMix: fx.echoMix,
    echoTimeSec: fx.echoTimeSec,
    echoFeedback: fx.echoFeedback,
    reverbMix: fx.reverbMix,
    speed: fx.speed,
    keylock: fx.keylock,
  };
}

export function hasActiveDeckFx(fx: DeckFxState): boolean {
  return (
    !fx.bypass &&
    (fx.filterType !== 'off' ||
      Math.abs(fx.gainDb) > 0.1 ||
      fx.noiseCleanup ||
      fx.vocalReduce ||
      Math.abs(fx.pan) > 0.02 ||
      fx.echoMix > 0.01 ||
      fx.reverbMix > 0.01 ||
      Math.abs(fx.speed - 1) > 0.01)
  );
}

export function clampFxState(raw: Partial<AutomixFxState>): AutomixFxState {
  const clamp = (val: unknown, min: number, max: number, fallback: number) => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  const validFilters: DjFilterType[] = ['off', 'lowpass', 'highpass', 'bandpass'];
  const filterType: DjFilterType = validFilters.includes(raw.filterType as DjFilterType)
    ? (raw.filterType as DjFilterType)
    : 'off';

  const rawPadVols =
    raw.sfxPadVolumes && typeof raw.sfxPadVolumes === 'object' ? raw.sfxPadVolumes : undefined;
  const defaultsPad = createDefaultSfxPadVolumes();
  const sfxPadVolumes = { ...defaultsPad };
  for (const id of SFX_SOUND_IDS) {
    if (rawPadVols && id in rawPadVols) {
      sfxPadVolumes[id] = Number(clamp(rawPadVols[id], 0, 1, defaultsPad[id]).toFixed(2));
    }
  }

  return {
    bypass: Boolean(raw.bypass),
    filterType,
    filterFreq: Math.round(clamp(raw.filterFreq, 80, 18000, DEFAULT_FX_STATE.filterFreq)),
    filterQ: Number(clamp(raw.filterQ, 0.5, 12, DEFAULT_FX_STATE.filterQ).toFixed(1)),
    gainDb: Number(clamp(raw.gainDb, -12, 12, DEFAULT_FX_STATE.gainDb).toFixed(1)),
    autoNormalize: raw.autoNormalize !== undefined ? Boolean(raw.autoNormalize) : true,
    compressorEnabled:
      raw.compressorEnabled !== undefined ? Boolean(raw.compressorEnabled) : true,
    noiseCleanup: Boolean(raw.noiseCleanup),
    noiseGateEnabled: Boolean(raw.noiseGateEnabled),
    noiseGateThresholdDb: Math.round(
      clamp(raw.noiseGateThresholdDb, -60, -10, DEFAULT_FX_STATE.noiseGateThresholdDb)
    ),
    vocalReduce: Boolean(raw.vocalReduce),
    pan: Number(clamp(raw.pan, -1, 1, 0).toFixed(2)),
    echoMix: Number(clamp(raw.echoMix, 0, 0.85, 0).toFixed(2)),
    echoTimeSec: Number(clamp(raw.echoTimeSec, 0.08, 0.85, DEFAULT_FX_STATE.echoTimeSec).toFixed(2)),
    echoFeedback: Number(
      clamp(raw.echoFeedback, 0, 0.78, DEFAULT_FX_STATE.echoFeedback).toFixed(2)
    ),
    reverbMix: Number(clamp(raw.reverbMix, 0, 0.85, 0).toFixed(2)),
    speed: Number(clamp(raw.speed, 0.5, 1.5, 1).toFixed(2)),
    keylock: raw.keylock !== undefined ? Boolean(raw.keylock) : true,
    sfxVolume: Number(clamp(raw.sfxVolume, 0, 1, DEFAULT_FX_STATE.sfxVolume).toFixed(2)),
    sfxPadVolumes,
  };
}

export function setCuePoint(
  edit: TrackEdit,
  label: CueLabel,
  timeSec: number,
  durationSec: number
): TrackEdit {
  const safeTime = Math.max(0, Math.min(Math.max(0, durationSec), Number(timeSec.toFixed(2))));
  const filtered = edit.cues.filter((c) => c.label !== label);
  const nextCue: CuePoint = {
    id: `${label}-${Date.now().toString(36)}`,
    label,
    timeSec: safeTime,
    color: CUE_COLORS[label],
  };
  return {
    ...edit,
    cues: [...filtered, nextCue].sort((a, b) => a.timeSec - b.timeSec),
  };
}

export function removeCuePoint(edit: TrackEdit, label: CueLabel): TrackEdit {
  return {
    ...edit,
    cues: edit.cues.filter((c) => c.label !== label),
  };
}

export function setTrim(
  edit: TrackEdit,
  trimStartSec: number,
  trimEndSec: number | null,
  durationSec: number
): TrackEdit {
  const minPlayable = 2;
  const maxDur = Math.max(minPlayable, durationSec);
  const safeStart = Math.max(0, Math.min(maxDur - minPlayable, Number(trimStartSec.toFixed(2))));
  const safeEnd =
    trimEndSec === null
      ? null
      : Math.max(safeStart + minPlayable, Math.min(maxDur, Number(trimEndSec.toFixed(2))));
  return {
    ...edit,
    trimStartSec: safeStart,
    trimEndSec: safeEnd !== null && safeEnd >= maxDur - 0.1 ? null : safeEnd,
  };
}

export function resetTrim(edit: TrackEdit): TrackEdit {
  return {
    ...edit,
    trimStartSec: 0,
    trimEndSec: null,
  };
}

export function setMixOffset(
  edit: TrackEdit,
  offsetSec: number,
  minOffsetSec = -300,
  maxOffsetSec = 120
): TrackEdit {
  const safe = Number.isFinite(offsetSec) ? offsetSec : 0;
  const clamped = Math.max(minOffsetSec, Math.min(maxOffsetSec, safe));
  const rounded = Math.round(clamped * 10) / 10;
  return {
    ...edit,
    mixOffsetSec: Math.abs(rounded) < 0.15 ? 0 : rounded,
  };
}

/** Smooth raised-cosine S-curve gain (0..1) used by fade-in / fade-out envelopes. */
export function smoothFadeGain(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 0.5 - 0.5 * Math.cos(clamped * Math.PI);
}

export function setFadeIn(
  edit: TrackEdit,
  seconds: number,
  maxSec = 30
): TrackEdit {
  const safe = Number.isFinite(seconds) ? seconds : 0;
  const cap = Math.max(0, maxSec);
  const clamped = Math.max(0, Math.min(cap, safe));
  return {
    ...edit,
    fadeInSec: Math.round(clamped * 10) / 10,
  };
}

export function setFadeOut(
  edit: TrackEdit,
  seconds: number,
  maxSec = 30
): TrackEdit {
  const safe = Number.isFinite(seconds) ? seconds : 0;
  const cap = Math.max(0, maxSec);
  const clamped = Math.max(0, Math.min(cap, safe));
  return {
    ...edit,
    fadeOutSec: Math.round(clamped * 10) / 10,
  };
}

export function resetFades(edit: TrackEdit): TrackEdit {
  const next: TrackEdit = { ...edit };
  delete next.fadeInSec;
  delete next.fadeOutSec;
  return next;
}

export function resetFadeSide(edit: TrackEdit, side: 'in' | 'out'): TrackEdit {
  const next: TrackEdit = { ...edit };
  if (side === 'in') delete next.fadeInSec;
  else delete next.fadeOutSec;
  return next;
}

/** Compute effective raised-cosine amplitude gain (0..1) at a clip-local timestamp. */
export function computeClipEnvelopeGain(
  posInClipSec: number,
  durationSec: number,
  fadeInSec: number,
  fadeOutSec: number
): number {
  if (durationSec <= 0) return 1;
  const pos = Math.max(0, Math.min(durationSec, posInClipSec));
  let gain = 1;
  if (fadeInSec > 0.05 && pos < fadeInSec) {
    gain = Math.min(gain, smoothFadeGain(pos / fadeInSec));
  }
  if (fadeOutSec > 0.05 && pos > durationSec - fadeOutSec) {
    gain = Math.min(gain, smoothFadeGain((durationSec - pos) / fadeOutSec));
  }
  return gain;
}

export function addSplitPoint(edit: TrackEdit, timeSec: number, durationSec: number): TrackEdit {
  const safeTime = Number(Math.max(0.5, Math.min(durationSec - 0.5, timeSec)).toFixed(2));
  if (edit.splits.some((s) => Math.abs(s - safeTime) < 0.75)) {
    return edit;
  }
  return {
    ...edit,
    splits: [...edit.splits, safeTime].sort((a, b) => a - b),
  };
}

export function removeSplitPoint(edit: TrackEdit, timeSec: number): TrackEdit {
  return {
    ...edit,
    splits: edit.splits.filter((s) => Math.abs(s - timeSec) >= 0.05),
  };
}

/** Toggle silence on the split region that contains `timeSec`. */
export function toggleMutedRegionAt(
  edit: TrackEdit,
  timeSec: number,
  durationSec: number
): TrackEdit {
  const boundaries = [0, ...edit.splits.filter((s) => s > 0 && s < durationSec), durationSec].sort(
    (a, b) => a - b
  );
  let regionStart = 0;
  let regionEnd = durationSec;
  for (let i = 0; i < boundaries.length - 1; i += 1) {
    if (timeSec >= boundaries[i] && timeSec <= boundaries[i + 1]) {
      regionStart = boundaries[i];
      regionEnd = boundaries[i + 1];
      break;
    }
  }
  if (regionEnd - regionStart < 0.2) return edit;

  const existingIdx = edit.mutedRegions.findIndex(
    (r) => Math.abs(r.startSec - regionStart) < 0.25 && Math.abs(r.endSec - regionEnd) < 0.25
  );
  if (existingIdx >= 0) {
    return {
      ...edit,
      mutedRegions: edit.mutedRegions.filter((_, idx) => idx !== existingIdx),
    };
  }
  return {
    ...edit,
    mutedRegions: [
      ...edit.mutedRegions,
      {
        id: `mute-${Date.now().toString(36)}`,
        startSec: Number(regionStart.toFixed(2)),
        endSec: Number(regionEnd.toFixed(2)),
      },
    ].sort((a, b) => a.startSec - b.startSec),
  };
}

export function computeBeatLoopRange(
  currentSec: number,
  bpm: number,
  bars: 1 | 2 | 4 | 8,
  durationSec: number
): { startSec: number; endSec: number } {
  const safeBpm = Number.isFinite(bpm) && bpm >= 40 ? bpm : 120;
  const loopLen = (60 / safeBpm) * 4 * bars;
  const startSec = Math.max(0, Math.min(Math.max(0, durationSec - 0.5), currentSec));
  const endSec = Math.min(durationSec, startSec + loopLen);
  return {
    startSec: Number(startSec.toFixed(2)),
    endSec: Number(Math.max(startSec + 0.4, endSec).toFixed(2)),
  };
}

export function setLoopRange(
  edit: TrackEdit,
  startSec: number,
  endSec: number,
  durationSec: number
): TrackEdit {
  const safeStart = Math.max(0, Math.min(Math.max(0, durationSec - 0.4), Number(startSec.toFixed(2))));
  const safeEnd = Math.max(safeStart + 0.4, Math.min(durationSec, Number(endSec.toFixed(2))));
  return {
    ...edit,
    loopStartSec: safeStart,
    loopEndSec: safeEnd,
    loopEnabled: true,
  };
}

export function clearLoop(edit: TrackEdit): TrackEdit {
  return {
    ...edit,
    loopStartSec: null,
    loopEndSec: null,
    loopEnabled: false,
  };
}

export function isTimeInMutedRegion(edit: TrackEdit, timeSec: number): boolean {
  return edit.mutedRegions.some((r) => timeSec >= r.startSec && timeSec < r.endSec);
}

/** Convert an absolute track timestamp (seconds) into a trimmed-clip relative offset. */
export function trackTimeToClipSec(trackTimeSec: number, trimStartSec: number): number {
  const safeTrack = Number.isFinite(trackTimeSec) ? trackTimeSec : 0;
  const safeTrim = Number.isFinite(trimStartSec) && trimStartSec > 0 ? trimStartSec : 0;
  return safeTrack - safeTrim;
}

/** Clamp a track-space interval [startSec, endSec] to the visible trimmed clip range, or null if outside. */
export function clampIntervalToTrim(
  startSec: number,
  endSec: number,
  trimStartSec: number,
  trimEndSec: number
): { clipStartSec: number; clipEndSec: number } | null {
  const safeStart = Math.max(trimStartSec, startSec);
  const safeEnd = Math.min(trimEndSec, endSec);
  if (safeEnd <= safeStart + 0.01) return null;
  return {
    clipStartSec: safeStart - trimStartSec,
    clipEndSec: safeEnd - trimStartSec,
  };
}

/**
 * Snap a timestamp (seconds) to the nearest BPM beat or subdivision grid.
 * When `anchorSec` is provided (e.g. detected first downbeat / cueSec), the grid is
 * phase-aligned to that musical downbeat rather than blindly snapping to t = 0.
 */
export function snapToBeatGrid(
  timeSec: number,
  bpm: number | null | undefined,
  subdivision: 1 | 2 | 4 = 1,
  anchorSec = 0
): number {
  if (!Number.isFinite(timeSec)) return 0;
  const safeBpm = bpm && Number.isFinite(bpm) && bpm >= 40 && bpm <= 240 ? bpm : 120;
  const stepSec = 60 / safeBpm / Math.max(1, subdivision);
  const safeAnchor = Number.isFinite(anchorSec) && anchorSec > 0 ? anchorSec : 0;
  const relative = timeSec - safeAnchor;
  const snapped = safeAnchor + Math.round(relative / stepSec) * stepSec;
  return Number(Math.max(0, snapped).toFixed(2));
}

/** Returns true if a track has any non-destructive edits applied. */
export function hasTrackEdits(edit: TrackEdit): boolean {
  return (
    edit.trimStartSec > 0.1 ||
    edit.trimEndSec !== null ||
    Math.abs(edit.mixOffsetSec || 0) >= 0.15 ||
    edit.fadeInSec !== undefined ||
    edit.fadeOutSec !== undefined ||
    edit.cues.length > 0 ||
    edit.splits.length > 0 ||
    edit.mutedRegions.length > 0 ||
    edit.loopEnabled
  );
}

/** Detect prominent transient peak ratios (0..1) from waveform peaks array. */
export function detectPeakPositions(
  peaks: ArrayLike<number>,
  maxPeaks = 16,
  thresholdRatio = 0.78
): number[] {
  const n = peaks.length;
  if (n < 6) return [];

  let maxVal = 0;
  for (let i = 0; i < n; i += 1) {
    if (peaks[i] > maxVal) maxVal = peaks[i];
  }
  if (maxVal <= 0.05) return [];

  const threshold = maxVal * Math.max(0.35, Math.min(0.98, thresholdRatio));
  const minGap = Math.max(3, Math.floor(n / (maxPeaks * 1.4)));
  const candidates: Array<{ idx: number; val: number }> = [];

  for (let i = 2; i < n - 2; i += 1) {
    const v = peaks[i];
    if (v < threshold) continue;
    const prevAvg = (peaks[i - 1] + peaks[i - 2]) * 0.5;
    if (v >= peaks[i - 1] && v >= peaks[i + 1] && v - prevAvg > maxVal * 0.06) {
      candidates.push({ idx: i, val: v });
    }
  }

  // Pick strongest non-overlapping peaks first
  candidates.sort((a, b) => b.val - a.val);
  const picked: number[] = [];
  for (const c of candidates) {
    if (picked.length >= maxPeaks) break;
    if (picked.every((p) => Math.abs(p - c.idx) >= minGap)) {
      picked.push(c.idx);
    }
  }

  return picked.sort((a, b) => a - b).map((idx) => idx / n);
}

/** Compute per-track normalization multiplier targeting -1.5 dBFS peak ceiling. */
export function computeAutoNormalizeGain(peaks: ArrayLike<number> | null | undefined): number {
  if (!peaks || peaks.length === 0) return 1;
  let sumSq = 0;
  let maxVal = 0;
  for (let i = 0; i < peaks.length; i += 1) {
    const v = Math.abs(peaks[i]);
    sumSq += v * v;
    if (v > maxVal) maxVal = v;
  }
  const rms = Math.sqrt(sumSq / peaks.length);
  if (rms < 0.03 || maxVal < 0.05) return 1;
  const targetRms = 0.42;
  const rawGain = targetRms / rms;
  const peakSafeMax = 0.96 / maxVal;
  return Number(Math.max(0.55, Math.min(1.65, Math.min(rawGain, peakSafeMax))).toFixed(2));
}

export function createHistoryState(initial: AutomixEditSnapshot): AutomixHistoryState {
  return { past: [], present: initial, future: [] };
}

export function pushHistory(
  history: AutomixHistoryState,
  nextPresent: AutomixEditSnapshot
): AutomixHistoryState {
  const past = [...history.past, history.present].slice(-MAX_HISTORY);
  return {
    past,
    present: nextPresent,
    future: [],
  };
}

export function undoHistory(history: AutomixHistoryState): AutomixHistoryState {
  if (history.past.length === 0) return history;
  const prev = history.past[history.past.length - 1];
  return {
    past: history.past.slice(0, -1),
    present: prev,
    future: [history.present, ...history.future].slice(0, MAX_HISTORY),
  };
}

export function redoHistory(history: AutomixHistoryState): AutomixHistoryState {
  if (history.future.length === 0) return history;
  const next = history.future[0];
  return {
    past: [...history.past, history.present].slice(-MAX_HISTORY),
    present: next,
    future: history.future.slice(1),
  };
}

const REMOTE_EDITS_KEY = 'drck_automix_remote_edits_v1';
export const AUTOMIX_EDITS_UPDATED_EVENT = 'drck:automix-edits-updated';

export function loadRemoteTrackEditsBaseline(): Record<string, TrackEdit> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(REMOTE_EDITS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, TrackEdit>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function saveRemoteTrackEditsBaseline(edits: Record<string, TrackEdit>): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(REMOTE_EDITS_KEY, JSON.stringify(edits));
    window.dispatchEvent(new CustomEvent(AUTOMIX_EDITS_UPDATED_EVENT));
  } catch {
    // ignore quota errors
  }
}

const idbEditsCache = new Map<string, Record<string, TrackEdit>>();
let idbEditsHydratePromise: Promise<void> | null = null;
let idbEditsHydrated = false;

function hasBrowserIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function readLegacyLocalStorageEdits(scopeId: string): Record<string, TrackEdit> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${EDIT_STORAGE_PREFIX}${scopeId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, TrackEdit>;
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function emitAutomixEditsUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(AUTOMIX_EDITS_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

/**
 * Hydrate all AutoMix track edits from IndexedDB and perform a safe one-time
 * migration of legacy `drck_automix_edits_v1_*` keys from localStorage.
 */
export function hydrateAutomixEditsFromIdb(): Promise<void> {
  if (!hasBrowserIndexedDb()) return Promise.resolve();
  if (idbEditsHydrated) return Promise.resolve();
  if (idbEditsHydratePromise) return idbEditsHydratePromise;

  idbEditsHydratePromise = (async () => {
    let changed = false;
    try {
      const existingRows = await kvGetAllByPrefix<Record<string, TrackEdit>>(EDIT_STORAGE_PREFIX);
      for (const row of existingRows) {
        if (row.value && typeof row.value === 'object') {
          const scopeId = row.key.slice(EDIT_STORAGE_PREFIX.length);
          if (scopeId && !idbEditsCache.has(scopeId)) {
            idbEditsCache.set(scopeId, row.value);
            changed = true;
          }
        }
      }

      const legacyKeys: string[] = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.startsWith(EDIT_STORAGE_PREFIX)) {
          legacyKeys.push(k);
        }
      }

      for (const k of legacyKeys) {
        const scopeId = k.slice(EDIT_STORAGE_PREFIX.length);
        if (!scopeId) continue;
        const legacyData = readLegacyLocalStorageEdits(scopeId);
        if (!legacyData) {
          try {
            window.localStorage.removeItem(k);
          } catch {
            // ignore
          }
          continue;
        }
        const current = idbEditsCache.get(scopeId);
        const merged = current ? { ...legacyData, ...current } : legacyData;
        idbEditsCache.set(scopeId, merged);
        await kvSet(k, merged);
        try {
          window.localStorage.removeItem(k);
        } catch {
          // ignore
        }
        changed = true;
      }

      idbEditsHydrated = true;
      if (changed) {
        emitAutomixEditsUpdated();
      }
    } catch {
      // keep legacy localStorage intact on unexpected IDB error
    } finally {
      idbEditsHydratePromise = null;
    }
  })();

  return idbEditsHydratePromise;
}

export function clearStoredTrackEditsFromIdb(): void {
  idbEditsCache.clear();
  if (hasBrowserIndexedDb()) {
    void kvDeleteByPrefix(EDIT_STORAGE_PREFIX).catch(() => {});
  }
}

export function loadStoredTrackEdits(scopeId: string): Record<string, TrackEdit> {
  if (typeof window === 'undefined') return {};
  try {
    const baseline = loadRemoteTrackEditsBaseline();
    const cached = idbEditsCache.get(scopeId);
    if (cached) {
      return { ...baseline, ...cached };
    }
    const legacy = readLegacyLocalStorageEdits(scopeId);
    if (!legacy) {
      if (hasBrowserIndexedDb() && !idbEditsHydrated) {
        void hydrateAutomixEditsFromIdb();
      }
      return baseline;
    }
    idbEditsCache.set(scopeId, legacy);
    if (hasBrowserIndexedDb()) {
      const key = `${EDIT_STORAGE_PREFIX}${scopeId}`;
      void kvSet(key, legacy)
        .then(() => {
          try {
            window.localStorage.removeItem(key);
          } catch {
            // ignore
          }
        })
        .catch(() => {});
    }
    return { ...baseline, ...legacy };
  } catch {
    return {};
  }
}

export function saveStoredTrackEdits(scopeId: string, edits: Record<string, TrackEdit>): void {
  if (typeof window === 'undefined') return;
  idbEditsCache.set(scopeId, edits);
  const key = `${EDIT_STORAGE_PREFIX}${scopeId}`;
  if (hasBrowserIndexedDb()) {
    void kvSet(key, edits)
      .then(() => {
        try {
          window.localStorage.removeItem(key);
        } catch {
          // ignore
        }
      })
      .catch(() => {
        // Fallback only if IndexedDB write fails
        try {
          window.localStorage.setItem(key, JSON.stringify(edits));
        } catch {
          // ignore quota errors
        }
      });
    return;
  }
  try {
    window.localStorage.setItem(key, JSON.stringify(edits));
  } catch {
    // ignore quota errors
  }
}

/** Collect all locally edited tracks across AutoMix scopes for incremental cloud sync. */
export function collectAllStoredTrackEdits(): Record<string, TrackEdit> {
  if (typeof window === 'undefined') return {};
  const merged: Record<string, TrackEdit> = { ...loadRemoteTrackEditsBaseline() };
  try {
    // 1. Include any unmigrated legacy localStorage keys first
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (!k || !k.startsWith(EDIT_STORAGE_PREFIX)) continue;
      const raw = window.localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, TrackEdit>;
      if (!parsed || typeof parsed !== 'object') continue;
      for (const [trackId, edit] of Object.entries(parsed)) {
        if (edit && typeof edit === 'object' && hasTrackEdits(edit)) {
          merged[trackId] = edit;
        }
      }
    }
    // 2. Overlay latest in-memory/IndexedDB edits
    for (const scopeEdits of idbEditsCache.values()) {
      for (const [trackId, edit] of Object.entries(scopeEdits)) {
        if (edit && typeof edit === 'object' && hasTrackEdits(edit)) {
          merged[trackId] = edit;
        }
      }
    }
  } catch {
    // ignore storage errors
  }
  return merged;
}

const SESSION_STORAGE_PREFIX = 'drck_automix_session_v1_';

export interface AutomixSessionSnapshot {
  version: 1;
  savedAt: string;
  scopeKey: string;
  title: string;
  orderIds: string[];
  bpmMap: Record<string, number>;
  edits: Record<string, TrackEdit>;
  fx: AutomixFxState;
  deckFx?: { A: DeckFxState; B: DeckFxState };
  crossfaderPosition?: number;
  eqGains: [number, number, number, number, number];
  crossfadeSeconds: number;
  volume: number;
}

export function saveAutomixSession(snapshot: AutomixSessionSnapshot): boolean {
  if (typeof window === 'undefined') return false;
  try {
    window.localStorage.setItem(
      `${SESSION_STORAGE_PREFIX}${snapshot.scopeKey}`,
      JSON.stringify(snapshot)
    );
    return true;
  } catch {
    return false;
  }
}

export function parseAutomixSessionJson(raw: string): AutomixSessionSnapshot | null {
  try {
    const parsed = JSON.parse(raw) as Partial<AutomixSessionSnapshot>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!Array.isArray(parsed.orderIds) || typeof parsed.edits !== 'object' || !parsed.edits) {
      return null;
    }
    const orderIds = parsed.orderIds.filter((id): id is string => typeof id === 'string');
    const bpmMap: Record<string, number> = {};
    if (parsed.bpmMap && typeof parsed.bpmMap === 'object') {
      for (const [k, v] of Object.entries(parsed.bpmMap)) {
        const n = Number(v);
        if (Number.isFinite(n) && n >= 40 && n <= 240) {
          bpmMap[k] = Math.round(n);
        }
      }
    }
    const eqRaw = Array.isArray(parsed.eqGains) && parsed.eqGains.length === 5 ? parsed.eqGains : [0, 0, 0, 0, 0];
    const eqGains: [number, number, number, number, number] = [
      Math.max(-12, Math.min(12, Number(eqRaw[0]) || 0)),
      Math.max(-12, Math.min(12, Number(eqRaw[1]) || 0)),
      Math.max(-12, Math.min(12, Number(eqRaw[2]) || 0)),
      Math.max(-12, Math.min(12, Number(eqRaw[3]) || 0)),
      Math.max(-12, Math.min(12, Number(eqRaw[4]) || 0)),
    ];
    const crossfadeSeconds = Number.isFinite(Number(parsed.crossfadeSeconds))
      ? Math.max(0, Math.min(32, Number(parsed.crossfadeSeconds)))
      : 4;
    const volume = Number.isFinite(Number(parsed.volume))
      ? Math.max(0, Math.min(1, Number(parsed.volume)))
      : 1;
    const fx = clampFxState(parsed.fx || {});
    const deckFx =
      parsed.deckFx && typeof parsed.deckFx === 'object'
        ? {
            A: clampDeckFxState(parsed.deckFx.A || {}),
            B: clampDeckFxState(parsed.deckFx.B || {}),
          }
        : undefined;
    const rawXf = Number(parsed.crossfaderPosition);
    const crossfaderPosition = Number.isFinite(rawXf)
      ? Number(Math.max(-1, Math.min(1, rawXf)).toFixed(2))
      : undefined;
    return {
      version: 1,
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
      scopeKey: typeof parsed.scopeKey === 'string' ? parsed.scopeKey : 'default',
      title: typeof parsed.title === 'string' ? parsed.title : 'Automix',
      orderIds,
      bpmMap,
      edits: parsed.edits as Record<string, TrackEdit>,
      fx,
      deckFx,
      crossfaderPosition,
      eqGains,
      crossfadeSeconds,
      volume,
    };
  } catch {
    return null;
  }
}

export function loadAutomixSession(scopeKey: string): AutomixSessionSnapshot | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(`${SESSION_STORAGE_PREFIX}${scopeKey}`);
    if (!raw) return null;
    return parseAutomixSessionJson(raw);
  } catch {
    return null;
  }
}
