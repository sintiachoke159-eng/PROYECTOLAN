import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowDown,
  ArrowUp,
  Download,
  Headphones,
  Loader2,
  LocateFixed,
  Magnet,
  Pause,
  Play,
  Redo2,
  RotateCcw,
  Save,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Upload,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlaybackProgress } from '../context/PlaybackProgressContext';
import { usePlayer } from '../context/PlayerContext';
import { audioFxEngine } from '../services/audioFxEngine';
import { scheduleCloudAutomixEditsSync } from '../services/cloudSyncService';
import { resolveRewindStartSec } from '../services/playbackContinuity';
import {
  addSplitPoint,
  clampIntervalToTrim,
  clearLoop,
  computeAutoNormalizeGain,
  computeBeatLoopRange,
  createEmptyTrackEdit,
  createHistoryState,
  CUE_LABELS,
  detectPeakPositions,
  getTrackEdit,
  hasTrackEdits,
  isTimeInMutedRegion,
  AUTOMIX_EDITS_UPDATED_EVENT,
  loadStoredTrackEdits,
  loadAutomixSession,
  parseAutomixSessionJson,
  pushHistory,
  redoHistory,
  removeCuePoint,
  removeSplitPoint,
  saveAutomixSession,
  saveStoredTrackEdits,
  setCuePoint,
  setLoopRange,
  setMixOffset,
  setTrim,
  resetTrim,
  smoothFadeGain,
  snapToBeatGrid,
  toggleMutedRegionAt,
  trackTimeToClipSec,
  undoHistory,
  type AutomixFxState,
  type AutomixHistoryState,
  type CueLabel,
  type DeckFxState,
  type DeckId,
  type TrackEdit,
} from '../services/automixEditState';
import {
  buildOverlappedTimeline,
  clampTransitionDuration,
  shouldTriggerAutoCrossfade,
  TRANSITION_DURATION_OPTIONS,
} from '../services/automixTransitionEngine';
import { AutomixProPanels } from './AutomixProPanels';
import { DeckSpectralVisualizer } from './DeckSpectralVisualizer';
import { resolveTrackFeatures, sortTracksHarmonically } from '../services/musicAnalysis';
import {
  analyzeAutomixTransitions,
  computeSmartCuePoints,
  sortTracksByFlowMode,
  type MixFlowMode,
} from '../services/smartMixEngine';
import {
  estimateWavExportMemory,
  exportAutomixToWavDetailed,
  triggerBlobDownload,
  type WavBitDepth,
  type WavSampleRate,
} from '../services/wavExporter';
import {
  extractWaveformData,
  generateFallbackWaveform,
  getCachedWaveform,
  type WaveformData,
} from '../services/waveformExtractor';
import {
  cursorForHoverKind,
  resolveTimelineHoverTarget,
  type TimelineHoverTarget,
} from '../services/timelinePointerHit';
import type { LocalAudioTrack } from '../types/spotify';

export type AutomixToolbarActionId =
  | 'snap'
  | 'follow'
  | 'undo_redo'
  | 'harmonic'
  | 'save'
  | 'wav';

export interface AutomixToolbarState {
  snapToBeat: boolean;
  autoFollow: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canSort: boolean;
  canSave: boolean;
  exporting: boolean;
  exportPct: number;
  // Live listening & mix telemetry synced with Home Hero
  isPlayingActive: boolean;
  activeTrackName: string | null;
  activeTrackArtist: string | null;
  activeLane: 0 | 1 | null;
  activeBpm: number | null;
  activeCamelot: string | null;
  inMixZone: boolean;
  isCrossfading: boolean;
  mixOutRemainingSec: number;
  trackTrimStartSec: number;
  trackDurationSec: number;
  nextTrackName: string | null;
  canSkip: boolean;
  canMixNow: boolean;
}

export interface AutomixToolbarBridge {
  toggleSnap: () => void;
  toggleFollow: () => void;
  undo: () => void;
  redo: () => void;
  harmonicSort: () => void;
  saveMix: () => void;
  exportWav: () => void;
  playPause: () => void;
  prevTrack: () => void;
  nextTrack: () => void;
  seekTrackFraction: (ratio: number) => void;
  mixNow: () => void;
}

interface AutomixEditorProps {
  /** Optional custom list of tracks (e.g., an artist profile). Pass [] to keep empty until an artist is selected. */
  tracks?: LocalAudioTrack[];
  title?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  onUploadTracks?: () => void;
  onClose?: () => void;
  onToggleCustomize?: () => void;
  promotedToolbarActions?: AutomixToolbarActionId[];
  toolbarBridgeRef?: React.MutableRefObject<AutomixToolbarBridge | null>;
  onToolbarStateChange?: (state: AutomixToolbarState) => void;
  className?: string;
}

interface TimelineSegment {
  track: LocalAudioTrack;
  index: number;
  lane: 0 | 1; // 0 = Deck A (top), 1 = Deck B (bottom)
  startSec: number;
  endSec: number;
  durationSec: number; // Playable (trimmed) clip length shown on timeline
  fullDurationSec: number; // Original full audio file length
  trimStartSec: number; // Effective start inside original track audio
  trimEndSec: number; // Effective end inside original track audio
  mixInSec: number;
  mixOutSec: number;
  overlapInSec: number;
  overlapOutSec: number;
  fadeInSec: number;
  fadeOutSec: number;
  isFadeInAuto: boolean;
  isFadeOutAuto: boolean;
  mixOffsetSec: number; // Horizontal slide offset relative to default crossfade placement
  baseStartSec: number;
  autoTriggerAtSec: number | null;
  bpm: number | null;
  camelot: string | null;
  musicalKey: string | null;
}

interface ClipDragPreview {
  trackId: string;
  mode: 'trimStart' | 'trimEnd' | 'offset';
  trimStartSec: number;
  trimEndSec: number | null;
  mixOffsetSec: number;
  label: string;
}

const RULER_HEIGHT = 22;
const LANE_HEIGHT = 112;
const LANE_GAP = 22;
const ORDER_STORAGE_PREFIX = 'drck_automix_order_v1_';
const HIGH_RES_BINS = 1600;
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 5, 8, 12, 20, 30, 40];
const BPM_INSPECT_ZOOM = 12;

function formatZoomLabel(zoom: number): string {
  if (zoom >= 3) return `${Number.isInteger(zoom) ? zoom : zoom.toFixed(1)}×`;
  return `${Math.round(zoom * 100)}%`;
}

function hashScopeKey(ids: string[]): string {
  const joined = ids.slice(0, 60).join('|');
  let h = 2166136261;
  for (let i = 0; i < joined.length; i += 1) {
    h ^= joined.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${ids.length}_${(h >>> 0).toString(36)}`;
}

function formatTimecode(totalSec: number, includeHours = false): string {
  const safe = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0);
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const centi = Math.floor((safe - Math.floor(safe)) * 100);
  const cc = String(centi).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (includeHours || hours > 0) {
    const mm = String(mins).padStart(2, '0');
    return `${String(hours).padStart(2, '0')}:${mm}:${ss}.${cc}`;
  }
  return `${String(mins).padStart(2, '0')}:${ss}.${cc}`;
}

function formatCountdown(totalSec: number): string {
  const safe = Math.max(0, Math.round(Number.isFinite(totalSec) ? totalSec : 0));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `−${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function formatTrimTime(totalSec: number): string {
  const safe = Math.max(0, Number.isFinite(totalSec) ? totalSec : 0);
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  const tenths = Math.floor((safe - Math.floor(safe)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

/** Draw top beatgrid bar ruler showing bars, individual beats (1.2/1.3/1.4), and half-beats when zoomed in. */
function drawBarRuler(
  ctx: CanvasRenderingContext2D,
  viewWidth: number,
  viewStartPx: number,
  segments: TimelineSegment[],
  pxPerSec: number,
  activeSegIndex: number
) {
  ctx.fillStyle = '#0c0f15';
  ctx.fillRect(0, 0, viewWidth, RULER_HEIGHT);
  ctx.fillStyle = 'rgba(255,255,255,0.08)';
  ctx.fillRect(0, RULER_HEIGHT - 1, viewWidth, 1);

  ctx.font = '600 9px "JetBrains Mono", ui-monospace, monospace';
  ctx.textBaseline = 'middle';

  const viewEndPx = viewStartPx + viewWidth;
  const drawnTimeTicks = new Set<number>();

  for (const seg of segments) {
    const absStart = seg.startSec * pxPerSec;
    const absEnd = seg.endSec * pxPerSec;
    if (absEnd < viewStartPx - 20) continue;
    if (absStart > viewEndPx + 20) break;

    const visStart = Math.max(0, absStart - viewStartPx);
    const visEnd = Math.min(viewWidth, absEnd - viewStartPx);
    const visW = visEnd - visStart;
    if (visW < 10) continue;

    const barBpm = seg.bpm && seg.bpm >= 40 && seg.bpm <= 220 ? seg.bpm : 120;
    const secPerBeat = 60 / barBpm;
    const beatPx = secPerBeat * pxPerSec;
    const isActive = seg.index === activeSegIndex;

    // Colored top accent marking Deck A (amber-orange) vs Deck B (neon cyan) span
    ctx.fillStyle =
      seg.lane === 0
        ? isActive
          ? '#ff7b1a'
          : 'rgba(255,123,26,0.42)'
        : isActive
          ? '#22d3ee'
          : 'rgba(34,211,238,0.42)';
    ctx.fillRect(visStart, 0, visW, 2);

    const firstVisibleTrackSec = seg.trimStartSec + Math.max(0, (viewStartPx - absStart) / pxPerSec);
    const lastVisibleTrackSec = seg.trimStartSec + Math.min(seg.durationSec, (viewEndPx - absStart) / pxPerSec);

    if (beatPx >= 12) {
      // Beat-level ruler mode when zoomed in: show exact BPM beat ticks aligned to original audio
      const startBeat = Math.max(0, Math.floor(firstVisibleTrackSec / secPerBeat));
      const endBeat = Math.ceil(lastVisibleTrackSec / secPerBeat);

      for (let bt = startBeat; bt <= endBeat; bt += 1) {
        const bx = absStart + (bt * secPerBeat - seg.trimStartSec) * pxPerSec - viewStartPx;
        if (bx < visStart - 10 || bx > visEnd + 10) continue;

        const beatInBar = (bt % 4) + 1;
        const barNum = Math.floor(bt / 4) + 1;
        const isDownbeat = beatInBar === 1;

        ctx.fillStyle = isDownbeat
          ? isActive
            ? seg.lane === 0
              ? '#ff9d52'
              : '#67e8f9'
            : 'rgba(203,213,225,0.52)'
          : 'rgba(148,163,184,0.32)';
        ctx.fillRect(bx, RULER_HEIGHT - (isDownbeat ? 11 : 5), isDownbeat ? 1.25 : 1, isDownbeat ? 11 : 5);

        if (isDownbeat) {
          ctx.fillStyle = isActive
            ? seg.lane === 0
              ? '#fdba74'
              : '#67e8f9'
            : '#cbd5e1';
          ctx.fillText(String(barNum), bx + 3, RULER_HEIGHT * 0.54);
        } else if (beatPx >= 26) {
          ctx.fillStyle = '#7e8796';
          ctx.fillText(`${barNum}.${beatInBar}`, bx + 2, RULER_HEIGHT * 0.54);
        }

        if (beatPx >= 30) {
          const hx = bx + beatPx * 0.5;
          if (hx <= visEnd) {
            ctx.fillStyle = 'rgba(255,255,255,0.14)';
            ctx.fillRect(hx, RULER_HEIGHT - 3, 1, 3);
          }
        }
      }
    } else {
      // Clean MM:SS time ruler matching reference image when zoomed out (deduplicated across overlaps & scrolls)
      const candidateSteps = [5, 10, 15, 30, 60, 120, 300];
      const stepSec = candidateSteps.find((s) => s * pxPerSec >= 56) ?? 300;
      const startSecTick = Math.max(0, Math.floor((viewStartPx / pxPerSec) / stepSec) * stepSec);
      const endSecTick = Math.ceil((viewEndPx / pxPerSec) / stepSec) * stepSec;

      for (let ts = startSecTick; ts <= endSecTick; ts += stepSec) {
        if (drawnTimeTicks.has(ts)) continue;
        const tx = ts * pxPerSec - viewStartPx;
        if (tx < 0 || tx > viewWidth - 28) continue;
        drawnTimeTicks.add(ts);
        ctx.fillStyle = 'rgba(148,163,184,0.42)';
        ctx.fillRect(tx, 0, 1, 6);
        const mins = Math.floor(ts / 60);
        const secs = Math.floor(ts % 60);
        const label = `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
        ctx.fillStyle = '#94a3b8';
        ctx.font = '600 9px "JetBrains Mono", ui-monospace, monospace';
        ctx.fillText(label, tx + 3, RULER_HEIGHT * 0.58);
      }
    }
  }
}

function drawWaveformClip(
  ctx: CanvasRenderingContext2D,
  wf: WaveformData,
  absX: number,
  y: number,
  fullW: number,
  h: number,
  viewStartPx: number,
  viewWidth: number,
  seg: TimelineSegment,
  isActive: boolean,
  isNext: boolean,
  currentTimeSec: number,
  edit?: TrackEdit,
  peakOverlay = false,
  peakSensitivity = 0.78
) {
  const clipLeft = Math.max(0, absX - viewStartPx);
  const clipRight = Math.min(viewWidth, absX + fullW - viewStartPx);
  const visW = clipRight - clipLeft;
  if (visW <= 1 || h <= 4) return;

  const isDeckA = seg.lane === 0;
  const boxY = y + 3;
  const boxH = Math.max(24, h - 6);
  const headerH = 21;
  const waveY = boxY + headerH;
  const waveH = Math.max(20, boxH - headerH);
  const subGap = 4;
  const subLaneH = Math.max(9, (waveH - subGap) * 0.5);
  const lLaneY = waveY;
  const rLaneY = waveY + subLaneH + subGap;
  const lCenterY = lLaneY + subLaneH * 0.5;
  const rCenterY = rLaneY + subLaneH * 0.5;
  const maxSubHalfH = subLaneH * 0.46;
  const boxX = absX - viewStartPx;
  const cornerR = Math.min(6, fullW * 0.25, boxH * 0.25);

  const defineClipBoxPath = (inset = 0) => {
    const px = boxX + inset;
    const py = boxY + inset;
    const pw = Math.max(1, fullW - inset * 2);
    const ph = Math.max(1, boxH - inset * 2);
    const r = Math.max(0, Math.min(cornerR, pw * 0.5, ph * 0.5));
    ctx.beginPath();
    if (typeof ctx.roundRect === 'function') {
      ctx.roundRect(px, py, pw, ph, r);
    } else {
      ctx.rect(px, py, pw, ph);
    }
  };

  ctx.save();
  // Clip first to the visible viewport slice, then to the song's rounded box
  ctx.beginPath();
  ctx.rect(clipLeft, boxY, visW, boxH);
  ctx.clip();
  defineClipBoxPath(0);
  ctx.clip();

  // Clean dark slate analyzer card background (no distracting zebra stripes)
  ctx.fillStyle = '#161d28';
  ctx.fillRect(clipLeft, boxY, visW, boxH);

  const barBpm = seg.bpm && seg.bpm >= 40 && seg.bpm <= 220 ? seg.bpm : 120;
  const secPerBeat = 60 / barBpm;
  const secPerMeasure = secPerBeat * 4;
  const pxPerSec = fullW / Math.max(1, seg.durationSec);
  const beatPx = secPerBeat * pxPerSec;
  const playheadAbsPx = currentTimeSec * pxPerSec;

  const firstVisibleSec = Math.max(0, (viewStartPx + clipLeft - absX) / pxPerSec);
  const lastVisibleSec = Math.min(seg.durationSec, (viewStartPx + clipRight - absX) / pxPerSec);
  const firstVisibleTrackSec = seg.trimStartSec + firstVisibleSec;
  const lastVisibleTrackSec = seg.trimStartSec + lastVisibleSec;

  // Faint bar markers only when zoomed close enough to edit beats cleanly
  if (beatPx >= 8) {
    const startMeasure = Math.max(0, Math.floor(firstVisibleTrackSec / secPerMeasure));
    const endMeasure = Math.ceil(lastVisibleTrackSec / secPerMeasure);
    ctx.fillStyle = 'rgba(148,163,184,0.1)';
    for (let m = startMeasure; m <= endMeasure; m += 1) {
      const mx = absX + (m * secPerMeasure - seg.trimStartSec) * pxPerSec - viewStartPx;
      ctx.fillRect(mx, waveY, 1, waveH);
    }
  }

  // Distinct Deck A (amber-orange) / Deck B (neon cyan) clip header bar
  ctx.fillStyle = isDeckA
    ? isActive
      ? 'rgba(255,123,26,0.26)'
      : 'rgba(255,123,26,0.15)'
    : isActive || isNext
      ? 'rgba(0,229,255,0.2)'
      : 'rgba(0,229,255,0.11)';
  ctx.fillRect(clipLeft, boxY, visW, headerH);
  ctx.fillStyle = isDeckA
    ? 'rgba(255,123,26,0.34)'
    : 'rgba(0,229,255,0.3)';
  ctx.fillRect(clipLeft, waveY - 1, visW, 1);

  // Translucent played-progress wash inside waveform body (matches reference cyan/amber sweep)
  const splitX = Math.max(clipLeft, Math.min(clipRight, playheadAbsPx - viewStartPx));
  const hasPlayedSlice = splitX > clipLeft + 0.5;
  if (hasPlayedSlice) {
    ctx.fillStyle = isDeckA ? 'rgba(255,123,26,0.15)' : 'rgba(0,210,245,0.16)';
    ctx.fillRect(clipLeft, waveY, splitX - clipLeft, waveH);
  }

  // Ultra-crisp single-pass stereo L/R waveform silhouettes matching the reference image:
  // quiet sections collapse to a razor-thin 1px line, hits spike cleanly, rises & falls pop clearly.
  const peaksL = wf.peaksL && wf.peaksL.length === wf.peaks.length ? wf.peaksL : wf.peaks;
  const peaksR = wf.peaksR && wf.peaksR.length === wf.peaks.length ? wf.peaksR : wf.peaks;
  const bins = wf.peaks.length;
  const safeFullDur = Math.max(1, seg.fullDurationSec);
  const startPx = Math.floor(clipLeft);
  const endPx = Math.ceil(clipRight);
  const sampleCount = Math.max(0, endPx - startPx + 1);

  const sampleExactMax = (arr: Float32Array, px: number): number => {
    const p0 = (viewStartPx + px - absX) / fullW;
    const p1 = (viewStartPx + px + 1 - absX) / fullW;
    if (p1 < 0 || p0 > 1) return 0;
    const t0 = Math.max(0, Math.min(1, (seg.trimStartSec + Math.max(0, p0) * seg.durationSec) / safeFullDur));
    const t1 = Math.max(0, Math.min(1, (seg.trimStartSec + Math.min(1, p1) * seg.durationSec) / safeFullDur));
    const idx0 = Math.floor(t0 * (bins - 1));
    const idx1 = Math.ceil(t1 * (bins - 1));
    if (idx1 <= idx0) {
      const exact = t0 * (bins - 1);
      const i0 = Math.floor(exact);
      const i1 = Math.min(bins - 1, i0 + 1);
      return arr[i0] + (arr[i1] - arr[i0]) * (exact - i0);
    }
    let best = 0;
    for (let k = idx0; k <= idx1; k += 1) {
      if (arr[k] > best) best = arr[k];
    }
    return best;
  };

  if (sampleCount >= 2) {
    const xs = new Float32Array(sampleCount);
    const ampL = new Float32Array(sampleCount);
    const ampR = new Float32Array(sampleCount);

    for (let i = 0; i < sampleCount; i += 1) {
      const sx = startPx + i;
      xs[i] = sx;
      const vL = sampleExactMax(peaksL, sx);
      const vR = sampleExactMax(peaksR, sx);
      ampL[i] = vL <= 0.01 ? 0.5 : Math.max(0.7, vL * maxSubHalfH);
      ampR[i] = vR <= 0.01 ? 0.5 : Math.max(0.7, vR * maxSubHalfH);
    }

    const traceStereoPolygon = (centerY: number, amps: Float32Array) => {
      ctx.beginPath();
      ctx.moveTo(xs[0], centerY - amps[0]);
      for (let i = 1; i < sampleCount; i += 1) {
        ctx.lineTo(xs[i], centerY - amps[i]);
      }
      for (let i = sampleCount - 1; i >= 0; i -= 1) {
        ctx.lineTo(xs[i], centerY + amps[i]);
      }
      ctx.closePath();
    };

    ctx.globalAlpha = wf.real ? 1 : 0.94;

    // 1. Unplayed crisp steel-slate waveform (right of white playhead)
    if (splitX < clipRight) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, waveY, clipRight - splitX, waveH);
      ctx.clip();

      ctx.fillStyle = '#68798e';
      ctx.fillRect(splitX, lCenterY - 0.5, clipRight - splitX, 1);
      ctx.fillRect(splitX, rCenterY - 0.5, clipRight - splitX, 1);

      ctx.fillStyle = '#8496ab';
      traceStereoPolygon(lCenterY, ampL);
      ctx.fill();
      traceStereoPolygon(rCenterY, ampR);
      ctx.fill();
      ctx.restore();
    }

    // 2. Played electric cyan (Deck B) / vivid amber-orange (Deck A) waveform (left of playhead)
    if (hasPlayedSlice) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(clipLeft, waveY, splitX - clipLeft, waveH);
      ctx.clip();

      const playedColor = isDeckA ? '#ff841a' : '#00e5ff';
      ctx.fillStyle = playedColor;
      ctx.fillRect(clipLeft, lCenterY - 0.55, splitX - clipLeft, 1.1);
      ctx.fillRect(clipLeft, rCenterY - 0.55, splitX - clipLeft, 1.1);

      traceStereoPolygon(lCenterY, ampL);
      ctx.fill();
      traceStereoPolygon(rCenterY, ampR);
      ctx.fill();
      ctx.restore();
    }

    ctx.globalAlpha = 1;
  }

  // Subtle BPM Beatgrid vertical markers locked to original track beats when zoomed in
  if (beatPx >= 12) {
    const startBeat = Math.max(0, Math.floor(firstVisibleTrackSec / secPerBeat));
    const endBeat = Math.ceil(lastVisibleTrackSec / secPerBeat);

    for (let bt = startBeat; bt <= endBeat; bt += 1) {
      const bx = absX + (bt * secPerBeat - seg.trimStartSec) * pxPerSec - viewStartPx;
      const isDownbeat = bt % 4 === 0;

      if (isDownbeat) {
        ctx.fillStyle = isActive
          ? isDeckA
            ? 'rgba(255,157,82,0.45)'
            : 'rgba(0,229,255,0.42)'
          : 'rgba(203,213,225,0.24)';
        ctx.fillRect(bx - 0.5, waveY, 1, waveH);
      } else {
        ctx.fillStyle = 'rgba(255,255,255,0.09)';
        ctx.fillRect(bx, waveY, 1, waveH);
      }

      if (beatPx >= 28) {
        const hx = bx + beatPx * 0.5;
        ctx.fillStyle = 'rgba(255,255,255,0.05)';
        ctx.fillRect(hx, waveY, 1, waveH);
      }
    }
  }

  // Subtle translucent left L / R gutter rail (played cyan/orange tint breathes through it cleanly)
  if (visW >= 36) {
    const gutterW = 20;
    const gutterX = Math.max(boxX, clipLeft);
    ctx.fillStyle = 'rgba(15,23,36,0.46)';
    ctx.fillRect(gutterX, waveY, gutterW, waveH);
    ctx.fillStyle = 'rgba(148,163,184,0.2)';
    ctx.fillRect(gutterX + gutterW - 1, waveY, 1, waveH);

    ctx.fillStyle = 'rgba(203,213,225,0.82)';
    ctx.font = '700 8.5px "JetBrains Mono", ui-monospace, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('L', gutterX + gutterW * 0.5, lCenterY + 0.5);
    ctx.fillText('R', gutterX + gutterW * 0.5, rCenterY + 0.5);
    ctx.textAlign = 'left';
  }

  // Sticky Track # + Title + BPM badge nestled cleanly inside the clip header bar
  const numTag = String(seg.index + 1);
  if (visW > 44) {
    const badgeX = Math.max(boxX + 5, clipLeft + 5);
    const maxTextW = Math.max(0, clipRight - badgeX - 24);
    if (maxTextW > 20) {
      const labelMeta = `${seg.track.name}${seg.bpm ? ` · ${seg.bpm.toFixed(1)}` : ''}`;
      ctx.font = '700 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
      const clipped = labelMeta.length > 38 ? `${labelMeta.slice(0, 37)}…` : labelMeta;

      ctx.fillStyle = isDeckA ? '#ff7b1a' : '#22d3ee';
      const badgeW = Math.max(14, numTag.length > 1 ? 18 : 14);
      ctx.fillRect(badgeX, boxY + 3.5, badgeW, 14);
      ctx.fillStyle = '#070a10';
      ctx.font = '800 8.5px "JetBrains Mono", ui-monospace, monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(numTag, badgeX + badgeW * 0.5, boxY + 10.8);
      ctx.textAlign = 'left';

      ctx.fillStyle = isActive
        ? isDeckA
          ? '#ffd7b3'
          : '#cffafe'
        : '#e2e8f0';
      ctx.font = '700 9.5px "Plus Jakarta Sans", system-ui, sans-serif';
      ctx.fillText(clipped, badgeX + badgeW + 6, boxY + 10.8, maxTextW);
    }
  }

  // Peak Finder transient markers (filtered & shifted into trimmed clip space)
  if (peakOverlay) {
    const peakRatios = detectPeakPositions(wf.peaks, 20, peakSensitivity);
    ctx.fillStyle = '#fbbf24';
    for (const ratio of peakRatios) {
      const peakTrackSec = ratio * safeFullDur;
      if (peakTrackSec < seg.trimStartSec || peakTrackSec > seg.trimEndSec) continue;
      const px = absX + (peakTrackSec - seg.trimStartSec) * pxPerSec - viewStartPx;
      if (px < clipLeft - 4 || px > clipRight + 4) continue;
      ctx.fillRect(px - 0.5, waveY + 1, 1.5, 6);
      ctx.beginPath();
      ctx.moveTo(px - 3, waveY);
      ctx.lineTo(px + 3, waveY);
      ctx.lineTo(px, waveY + 5);
      ctx.closePath();
      ctx.fill();
    }
  }

  if (edit) {
    const toX = (sec: number) =>
      absX + trackTimeToClipSec(sec, seg.trimStartSec) * pxPerSec - viewStartPx;
    const clipToX = (clipSec: number) => absX + clipSec * pxPerSec - viewStartPx;

    // Muted Regions (silenced slices between splits)
    if (edit.mutedRegions.length > 0) {
      for (const region of edit.mutedRegions) {
        const clamped = clampIntervalToTrim(
          region.startSec,
          region.endSec,
          seg.trimStartSec,
          seg.trimEndSec
        );
        if (!clamped) continue;
        const mx1 = clipToX(clamped.clipStartSec);
        const mx2 = clipToX(clamped.clipEndSec);
        if (mx2 < clipLeft || mx1 > clipRight) continue;
        const mw = Math.max(2, mx2 - mx1);
        ctx.fillStyle = 'rgba(239,68,68,0.22)';
        ctx.fillRect(mx1, waveY, mw, waveH);
        ctx.fillStyle = 'rgba(248,113,113,0.75)';
        ctx.fillRect(mx1, waveY, mw, 2);
        ctx.fillRect(mx1, waveY + waveH - 2, mw, 2);
        if (mw >= 34) {
          ctx.font = '800 8px "JetBrains Mono", ui-monospace, monospace';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = '#fca5a5';
          ctx.fillText('MUTE', mx1 + 5, waveY + 10);
        }
      }
    }

    // Active Loop bracket (projected relative to trimStartSec)
    if (edit.loopEnabled && edit.loopStartSec !== null && edit.loopEndSec !== null) {
      const clampedLoop = clampIntervalToTrim(
        edit.loopStartSec,
        edit.loopEndSec,
        seg.trimStartSec,
        seg.trimEndSec
      );
      if (clampedLoop) {
        const lx1 = clipToX(clampedLoop.clipStartSec);
        const lx2 = clipToX(clampedLoop.clipEndSec);
        if (lx2 >= clipLeft && lx1 <= clipRight) {
          ctx.fillStyle = 'rgba(34,211,238,0.16)';
          ctx.fillRect(lx1, waveY, Math.max(2, lx2 - lx1), waveH);
          ctx.fillStyle = '#22d3ee';
          ctx.fillRect(lx1 - 1, waveY, 2, waveH);
          ctx.fillRect(lx2 - 1, waveY, 2, waveH);
          ctx.fillRect(lx1, waveY, Math.max(2, lx2 - lx1), 2.5);
          ctx.fillRect(lx1, waveY + waveH - 2.5, Math.max(2, lx2 - lx1), 2.5);
        }
      }
    }

    // Split markers (dashed amber vertical dividers inside trim window)
    if (edit.splits.length > 0) {
      ctx.save();
      ctx.strokeStyle = '#fbbf24';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([4, 3]);
      for (const splitSec of edit.splits) {
        if (splitSec <= seg.trimStartSec || splitSec >= seg.trimEndSec) continue;
        const sx = toX(splitSec);
        if (sx < clipLeft - 6 || sx > clipRight + 6) continue;
        ctx.beginPath();
        ctx.moveTo(sx, waveY);
        ctx.lineTo(sx, waveY + waveH);
        ctx.stroke();
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.moveTo(sx - 3.5, waveY);
        ctx.lineTo(sx + 3.5, waveY);
        ctx.lineTo(sx, waveY + 5);
        ctx.closePath();
        ctx.fill();
      }
      ctx.restore();
    }

    // Hot Cues vertical flags & mini badges (projected relative to trimStartSec)
    ctx.font = '800 8px "JetBrains Mono", ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    for (const cue of edit.cues) {
      if (cue.timeSec < seg.trimStartSec - 0.01 || cue.timeSec > seg.trimEndSec + 0.01) continue;
      const cx = toX(cue.timeSec);
      if (cx < clipLeft - 20 || cx > clipRight + 20) continue;
      ctx.fillStyle = cue.color;
      ctx.fillRect(cx - 1, waveY, 2, waveH);
      const tagW = ctx.measureText(cue.label).width + 6;
      ctx.fillRect(cx, waveY + waveH - 14, tagW, 13);
      ctx.fillStyle = '#070a10';
      ctx.fillText(cue.label, cx + 3, waveY + waveH - 7.5);
    }
  }

  // Subtle raised-cosine fade-in / fade-out S-curve envelopes across overlap zones
  const drawFadeCurve = (kind: 'in' | 'out', fadeSec: number) => {
    if (fadeSec <= 0.1) return;
    const fadeW = Math.min(fullW * 0.9, fadeSec * pxPerSec);
    if (fadeW < 6) return;
    const steps = Math.max(8, Math.min(32, Math.ceil(fadeW / 4)));
    ctx.save();
    ctx.beginPath();
    if (kind === 'in') {
      ctx.moveTo(boxX, waveY);
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const g = smoothFadeGain(t);
        const px = boxX + t * fadeW;
        const py = waveY + waveH * (1 - g);
        ctx.lineTo(px, py);
      }
      ctx.lineTo(boxX, waveY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(10,13,20,0.44)';
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const g = smoothFadeGain(t);
        const px = boxX + t * fadeW;
        const py = waveY + waveH * (1 - g);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = isDeckA ? '#ff9d52' : '#22d3ee';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    } else {
      const startX = boxX + fullW - fadeW;
      ctx.moveTo(boxX + fullW, waveY);
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const g = smoothFadeGain(1 - t);
        const px = startX + t * fadeW;
        const py = waveY + waveH * (1 - g);
        ctx.lineTo(px, py);
      }
      ctx.lineTo(boxX + fullW, waveY);
      ctx.closePath();
      ctx.fillStyle = 'rgba(10,13,20,0.44)';
      ctx.fill();
      ctx.beginPath();
      for (let i = 0; i <= steps; i += 1) {
        const t = i / steps;
        const g = smoothFadeGain(1 - t);
        const px = startX + t * fadeW;
        const py = waveY + waveH * (1 - g);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.strokeStyle = isDeckA ? '#ff9d52' : '#22d3ee';
      ctx.lineWidth = 1.4;
      ctx.stroke();
    }
    ctx.restore();
  };

  if (seg.overlapInSec > 0.05) drawFadeCurve('in', seg.overlapInSec);
  if (seg.overlapOutSec > 0.05) drawFadeCurve('out', seg.overlapOutSec);

  ctx.restore();

  // Split outer rounded border: subtle slate on unplayed side, vivid glowing orange/cyan on played side
  ctx.save();
  ctx.beginPath();
  ctx.rect(clipLeft - 2, boxY - 2, visW + 4, boxH + 4);
  ctx.clip();

  // Base unplayed border
  ctx.strokeStyle = isDeckA
    ? isActive
      ? 'rgba(255,132,26,0.52)'
      : 'rgba(148,163,184,0.3)'
    : isActive || isNext
      ? 'rgba(0,229,255,0.48)'
      : 'rgba(148,163,184,0.3)';
  ctx.lineWidth = isActive ? 1.35 : 1.15;
  defineClipBoxPath(0.75);
  ctx.stroke();

  // Illuminated played border slice matching the reference image
  const playedBorderEnd = Math.max(clipLeft, Math.min(clipRight, playheadAbsPx - viewStartPx));
  if (playedBorderEnd > clipLeft + 0.5) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(clipLeft - 2, boxY - 2, playedBorderEnd - clipLeft + 2, boxH + 4);
    ctx.clip();
    ctx.shadowColor = isDeckA ? 'rgba(255,132,26,0.5)' : 'rgba(0,229,255,0.5)';
    ctx.shadowBlur = 6;
    ctx.strokeStyle = isDeckA ? '#ff841a' : '#00e5ff';
    ctx.lineWidth = 1.65;
    defineClipBoxPath(0.75);
    ctx.stroke();
    ctx.restore();
  }
  ctx.shadowBlur = 0;

  // Direct IN / OUT trim edge handles
  const hasStartTrim = seg.trimStartSec > 0.1;
  const hasEndTrim = seg.trimEndSec < seg.fullDurationSec - 0.1;
  const leftEdgeX = boxX + 1.5;
  const rightEdgeX = boxX + fullW - 3.5;
  if (leftEdgeX >= clipLeft - 4 && leftEdgeX <= clipRight + 4) {
    ctx.fillStyle = hasStartTrim ? '#22c55e' : 'rgba(255,255,255,0.28)';
    ctx.fillRect(leftEdgeX, waveY + 12, 2.5, Math.max(12, waveH - 24));
  }
  if (rightEdgeX >= clipLeft - 4 && rightEdgeX <= clipRight + 4) {
    ctx.fillStyle = hasEndTrim ? '#22d3ee' : 'rgba(255,255,255,0.28)';
    ctx.fillRect(rightEdgeX, waveY + 12, 2.5, Math.max(12, waveH - 24));
  }
  ctx.restore();
}

function drawOverlapBridge(
  ctx: CanvasRenderingContext2D,
  prevSeg: TimelineSegment,
  nextSeg: TimelineSegment,
  pxPerSec: number,
  viewStartPx: number,
  viewWidth: number,
  laneAY: number,
  laneBY: number,
  isCrossfading: boolean
) {
  const overlapStartSec = Math.max(prevSeg.startSec, nextSeg.startSec);
  const overlapEndSec = Math.min(prevSeg.endSec, nextSeg.endSec);
  const overlapSec = overlapEndSec - overlapStartSec;
  if (overlapSec <= 0.08) return;

  const x1 = overlapStartSec * pxPerSec - viewStartPx;
  const x2 = overlapEndSec * pxPerSec - viewStartPx;
  if (x2 < -10 || x1 > viewWidth + 10) return;

  const visX1 = Math.max(0, x1);
  const visX2 = Math.min(viewWidth, x2);
  const visW = Math.max(2, visX2 - visX1);
  const gapY = laneAY + LANE_HEIGHT;

  // Translucent bridge connecting Deck A (amber-orange) <-> Deck B (neon cyan)
  const grad = ctx.createLinearGradient(x1, 0, x2, 0);
  grad.addColorStop(0, isCrossfading ? 'rgba(255,123,26,0.22)' : 'rgba(255,123,26,0.09)');
  grad.addColorStop(1, isCrossfading ? 'rgba(34,211,238,0.24)' : 'rgba(34,211,238,0.11)');
  ctx.fillStyle = grad;
  ctx.fillRect(visX1, laneAY + 3, visW, laneBY + LANE_HEIGHT - laneAY - 6);

  // Diagonal X crossfade guide lines inside the gap strip
  ctx.save();
  ctx.strokeStyle = isCrossfading ? 'rgba(255,157,82,0.92)' : 'rgba(255,123,26,0.52)';
  ctx.lineWidth = isCrossfading ? 1.6 : 1.15;
  ctx.beginPath();
  ctx.moveTo(x1, gapY + 3);
  ctx.lineTo(x2, gapY + LANE_GAP - 3);
  ctx.stroke();

  ctx.strokeStyle = isCrossfading ? 'rgba(34,211,238,0.95)' : 'rgba(34,211,238,0.56)';
  ctx.beginPath();
  ctx.moveTo(x1, gapY + LANE_GAP - 3);
  ctx.lineTo(x2, gapY + 3);
  ctx.stroke();

  // Compact center MIX label inside the gap strip
  const midX = (x1 + x2) * 0.5;
  const label = `MIX ${overlapSec.toFixed(overlapSec >= 10 ? 0 : 1)}s`;
  ctx.font = '800 8.5px "JetBrains Mono", ui-monospace, monospace';
  const tw = ctx.measureText(label).width + 10;
  if (midX + tw * 0.5 >= 0 && midX - tw * 0.5 <= viewWidth) {
    ctx.fillStyle = isCrossfading ? '#ff7b1a' : '#10131a';
    ctx.fillRect(midX - tw * 0.5, gapY + 3, tw, LANE_GAP - 6);
    ctx.strokeStyle = isCrossfading ? '#ffd7b3' : 'rgba(148,163,184,0.34)';
    ctx.lineWidth = 1;
    ctx.strokeRect(midX - tw * 0.5 + 0.5, gapY + 3.5, tw - 1, LANE_GAP - 7);
    ctx.fillStyle = isCrossfading ? '#070a10' : '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, midX, gapY + LANE_GAP * 0.5 + 0.5);
    ctx.textAlign = 'left';
  }
  ctx.restore();
}

export const AutomixEditor: React.FC<AutomixEditorProps> = ({
  tracks: propTracks,
  title,
  emptyTitle,
  emptyDescription,
  onUploadTracks,
  onClose,
  onToggleCustomize,
  promotedToolbarActions,
  toolbarBridgeRef,
  onToolbarStateChange,
  className = '',
}) => {
  const { prefs, notify } = useAuth();
  const {
    localTracks,
    queue,
    activeLocalTrackId,
    isPlaying,
    crossfadeSeconds,
    setCrossfadeSeconds,
    transitionMode,
    setTransitionMode,
    preloadedTrackId,
    isCrossfading,
    triggerManualTransition,
    preloadNextTrack,
    bpmSyncEnabled,
    setBpmSyncEnabled,
    getTrackAnalysis,
    analysisVersion,
    playLocalTracks,
    syncPlaybackOrder,
    requestAutoAdvance,
    togglePlay,
    next,
    previous,
    seek,
    setPlaybackSpeed,
    setKeylockEnabled,
    volume,
    changeVolume,
    uploadLocalAudio,
  } = usePlayer();
  const progressMs = usePlaybackProgress();
  const emptyUploadInputRef = useRef<HTMLInputElement | null>(null);
  const [lastSessionSavedAt, setLastSessionSavedAt] = useState<string | null>(null);
  const [pendingWavWarning, setPendingWavWarning] = useState<{
    estimatedMb: number;
    durationMin: number;
    cappedMin: number;
  } | null>(null);

  const isEs = prefs.language === 'es';

  // Honor propTracks strictly whenever provided; otherwise prefer localTracks so queue reordering never loops scopeKey
  const sourceTracks = useMemo(() => {
    if (propTracks !== undefined) return propTracks;
    if (localTracks.length > 0) return localTracks;
    return queue;
  }, [localTracks, propTracks, queue]);

  const scopeKey = useMemo(
    () => `${ORDER_STORAGE_PREFIX}${hashScopeKey(sourceTracks.map((t) => t.id))}`,
    [sourceTracks]
  );

  const loadOrder = useCallback((tracks: LocalAudioTrack[], key: string): string[] => {
    const defaultIds = tracks.map((t) => t.id);
    if (typeof window === 'undefined' || tracks.length === 0) return defaultIds;
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return defaultIds;
      const saved = JSON.parse(raw) as string[];
      if (!Array.isArray(saved)) return defaultIds;
      const valid = new Set(defaultIds);
      const kept = saved.filter((id) => valid.has(id));
      const keptSet = new Set(kept);
      const added = defaultIds.filter((id) => !keptSet.has(id));
      return kept.length > 0 ? [...kept, ...added] : defaultIds;
    } catch {
      return defaultIds;
    }
  }, []);

  const [history, setHistory] = useState<AutomixHistoryState>(() =>
    createHistoryState({
      orderIds: loadOrder(sourceTracks, scopeKey),
      edits: loadStoredTrackEdits(scopeKey),
    })
  );
  const [historyScope, setHistoryScope] = useState<string>(scopeKey);
  const mixOrderIds = history.present.orderIds;
  const trackEdits = history.present.edits;

  const [fx, setFx] = useState<AutomixFxState>(() => audioFxEngine.getFxState());
  const [deckFx, setDeckFx] = useState<{ A: DeckFxState; B: DeckFxState }>(() =>
    audioFxEngine.getAllDeckFxStates()
  );
  const [crossfaderPosition, setCrossfaderPosition] = useState<number>(() =>
    audioFxEngine.getCrossfader()
  );
  const [bpmOverrides, setBpmOverrides] = useState<Record<string, number>>({});
  const [peakOverlayEnabled, setPeakOverlayEnabled] = useState(false);
  const [peakSensitivity, setPeakSensitivity] = useState(0.78);
  const [showDeckSpectrum, setShowDeckSpectrum] = useState(false);
  const [showFxPanel, setShowFxPanel] = useState(false);
  const [liveDragPreview, setLiveDragPreview] = useState<ClipDragPreview | null>(null);
  const [exporting, setExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [wavBitDepth, setWavBitDepth] = useState<WavBitDepth>(16);
  const [wavSampleRate, setWavSampleRate] = useState<WavSampleRate>(44100);
  const [wavOptionsOpen, setWavOptionsOpen] = useState(false);
  const exportAbortRef = useRef<AbortController | null>(null);

  const commitOrderChange = useCallback(
    (updater: (prev: string[]) => string[]) => {
      setHistory((prev) =>
        pushHistory(prev, {
          ...prev.present,
          orderIds: updater(prev.present.orderIds),
        })
      );
    },
    []
  );

  const commitTrackEdit = useCallback(
    (trackId: string, updater: (prev: TrackEdit) => TrackEdit) => {
      setHistory((prev) => {
        const currentEdit = getTrackEdit(prev.present.edits, trackId);
        const nextEdit = updater(currentEdit);
        return pushHistory(prev, {
          ...prev.present,
          edits: { ...prev.present.edits, [trackId]: nextEdit },
        });
      });
    },
    []
  );

  const handleUndo = useCallback(() => setHistory((h) => undoHistory(h)), []);
  const handleRedo = useCallback(() => setHistory((h) => redoHistory(h)), []);

  const handleUpdateFx = useCallback((patch: Partial<AutomixFxState>) => {
    setFx(audioFxEngine.updateFx(patch));
    setDeckFx(audioFxEngine.getAllDeckFxStates());
  }, []);

  const handleUpdateDeckFx = useCallback((deck: DeckId, patch: Partial<DeckFxState>) => {
    const nextDeck = audioFxEngine.updateDeckFx(deck, patch);
    setDeckFx((prev) => ({ ...prev, [deck]: nextDeck }));
  }, []);

  const handleResetDeckFx = useCallback((deck: DeckId) => {
    const nextDeck = audioFxEngine.resetDeckFx(deck);
    setDeckFx((prev) => ({ ...prev, [deck]: nextDeck }));
  }, []);

  const handleChangeCrossfader = useCallback((pos: number) => {
    setCrossfaderPosition(audioFxEngine.setCrossfader(pos));
  }, []);

  const handleResetFx = useCallback(() => {
    const nextFx = audioFxEngine.resetFx();
    setFx(nextFx);
    setDeckFx(audioFxEngine.getAllDeckFxStates());
    setCrossfaderPosition(0);
    setPlaybackSpeed(1);
    setKeylockEnabled(true);
  }, [setKeylockEnabled, setPlaybackSpeed]);

  const handleChangeSpeed = useCallback(
    (speed: number) => {
      setPlaybackSpeed(speed);
      setFx((prev) => ({ ...prev, speed }));
      setDeckFx(audioFxEngine.getAllDeckFxStates());
    },
    [setPlaybackSpeed]
  );

  const handleChangeKeylock = useCallback(
    (enabled: boolean) => {
      setKeylockEnabled(enabled);
      setFx((prev) => ({ ...prev, keylock: enabled }));
      setDeckFx(audioFxEngine.getAllDeckFxStates());
    },
    [setKeylockEnabled]
  );

  const [selectedIndex, setSelectedIndex] = useState<number>(0);
  const [pflLane, setPflLane] = useState<'A' | 'B' | 'M'>('B');
  const [zoom, setZoom] = useState<number>(1);
  const [snapToBeat, setSnapToBeat] = useState<boolean>(true);
  const [autoFollow, setAutoFollow] = useState<boolean>(true);
  const [waveformTick, setWaveformTick] = useState<number>(0);
  const draggingPlayheadRef = useRef(false);
  const draggingClipRef = useRef(false);
  const [hoverCursor, setHoverCursor] = useState<
    'grab' | 'ew-resize' | 'col-resize' | 'pointer' | 'crosshair'
  >('grab');
  const [hoverKind, setHoverKind] = useState<TimelineHoverTarget['kind'] | 'none'>('none');
  const hoverTargetRef = useRef<TimelineHoverTarget | null>(null);
  const hoverRafRef = useRef<number>(0);
  const drawCanvasFrameRef = useRef<() => void>(() => {});
  const scheduleHoverRedraw = useCallback(() => {
    if (hoverRafRef.current) return;
    hoverRafRef.current = window.requestAnimationFrame(() => {
      hoverRafRef.current = 0;
      drawCanvasFrameRef.current();
    });
  }, []);
  const [scrollLeftPx, setScrollLeftPx] = useState<number>(0);
  const [viewportWidthPx, setViewportWidthPx] = useState<number>(800);

  // Smooth high-precision live beat clock scoped to the active track so track switches never leak old timestamps
  const [smoothClock, setSmoothClock] = useState<{ trackId: string | null; ms: number }>({
    trackId: activeLocalTrackId,
    ms: progressMs,
  });
  const clockAnchorRef = useRef<{ trackId: string | null; ms: number; perf: number }>({
    trackId: activeLocalTrackId,
    ms: progressMs,
    perf: typeof performance !== 'undefined' ? performance.now() : 0,
  });

  useEffect(() => {
    const nextMs = progressMs;
    clockAnchorRef.current = {
      trackId: activeLocalTrackId,
      ms: nextMs,
      perf: performance.now(),
    };
    setSmoothClock((prev) =>
      prev.trackId === activeLocalTrackId && prev.ms === nextMs
        ? prev
        : { trackId: activeLocalTrackId, ms: nextMs }
    );
  }, [progressMs, activeLocalTrackId, fx.speed, isPlaying]);

  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    const speed = Number.isFinite(fx.speed) && fx.speed > 0 ? fx.speed : 1;
    const tick = (now: number) => {
      const anchor = clockAnchorRef.current;
      const elapsed = Math.max(0, now - anchor.perf) * speed;
      const nextMs = anchor.ms + Math.min(elapsed, 600);
      setSmoothClock((prev) =>
        prev.trackId === anchor.trackId && Math.abs(prev.ms - nextMs) < 1
          ? prev
          : { trackId: anchor.trackId, ms: nextMs }
      );
      audioFxEngine.sampleNoiseGate();
      rafId = window.requestAnimationFrame(tick);
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [fx.speed, isPlaying]);

  const smoothProgressMs = smoothClock.trackId === activeLocalTrackId ? smoothClock.ms : 0;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const timelineScrollRef = useRef<HTMLDivElement | null>(null);
  const lastScopeKeyRef = useRef<string>(scopeKey);
  // Start as null so opening the editor while a track is already playing/paused immediately syncs selectedIndex
  const lastActiveIdRef = useRef<string | null>(null);
  const lastSyncedPlaybackSigRef = useRef<string>('');
  const initialCenteredRef = useRef(false);
  const lastTrimAdvanceIdRef = useRef<string | null>(null);
  const lastTrimAdvanceAtRef = useRef<number>(0);
  const lastTrimSeekAtRef = useRef<number>(0);
  const lastLoopSeekAtRef = useRef<number>(0);

  // Sync mix order, edits & saved session timestamp when switching artist / scopeKey
  useEffect(() => {
    if (lastScopeKeyRef.current === scopeKey) return;
    lastScopeKeyRef.current = scopeKey;
    const existing = loadAutomixSession(scopeKey);
    if (existing?.savedAt) {
      setLastSessionSavedAt(new Date(existing.savedAt).toLocaleTimeString());
    }
    setHistory(
      createHistoryState({
        orderIds: loadOrder(sourceTracks, scopeKey),
        edits: loadStoredTrackEdits(scopeKey),
      })
    );
    setBpmOverrides(existing?.bpmMap || {});
    setHistoryScope(scopeKey);
    setSelectedIndex(0);
  }, [loadOrder, scopeKey, sourceTracks]);

  // Live-merge incoming AutoMix/remix edits pulled from Google Drive or cloud sync
  useEffect(() => {
    const onRemoteEdits = () => {
      const merged = loadStoredTrackEdits(scopeKey);
      setHistory((prev) => {
        const nextEdits = { ...merged, ...prev.present.edits };
        if (JSON.stringify(nextEdits) === JSON.stringify(prev.present.edits)) {
          return prev;
        }
        return {
          ...prev,
          present: {
            ...prev.present,
            edits: nextEdits,
          },
        };
      });
    };
    window.addEventListener(AUTOMIX_EDITS_UPDATED_EVENT, onRemoteEdits);
    return () => window.removeEventListener(AUTOMIX_EDITS_UPDATED_EVENT, onRemoteEdits);
  }, [scopeKey]);

  // Persist manual mix order and non-destructive track edits automatically (race-free!)
  const syncedScopeOnMountRef = useRef<string | null>(null);
  useEffect(() => {
    if (sourceTracks.length === 0) return;
    if (historyScope !== scopeKey) return;
    try {
      window.localStorage.setItem(scopeKey, JSON.stringify(mixOrderIds));
    } catch {
      // ignore quota errors
    }
    saveStoredTrackEdits(scopeKey, trackEdits);
    if (syncedScopeOnMountRef.current !== scopeKey) {
      syncedScopeOnMountRef.current = scopeKey;
      return;
    }
    scheduleCloudAutomixEditsSync(trackEdits);
  }, [historyScope, mixOrderIds, scopeKey, sourceTracks.length, trackEdits]);

  const buildCurrentSessionSnapshot = useCallback(() => {
    const bpmMap: Record<string, number> = { ...bpmOverrides };
    for (const tr of sourceTracks) {
      const analysis = getTrackAnalysis(tr.id);
      const b = analysis?.bpm || tr.bpm;
      if (b && Number.isFinite(b) && b >= 40) bpmMap[tr.id] = Math.round(b);
    }
    return {
      version: 1 as const,
      savedAt: new Date().toISOString(),
      scopeKey,
      title: title || 'Automix',
      orderIds: [...mixOrderIds],
      bpmMap,
      edits: trackEdits,
      fx,
      deckFx,
      crossfaderPosition,
      eqGains: audioFxEngine.getGains(),
      crossfadeSeconds,
      volume: Math.max(0, Math.min(1, volume / 100)),
    };
  }, [bpmOverrides, crossfadeSeconds, crossfaderPosition, deckFx, fx, getTrackAnalysis, mixOrderIds, scopeKey, sourceTracks, title, trackEdits, volume]);

  const applyLoadedSession = useCallback(
    (snap: NonNullable<ReturnType<typeof loadAutomixSession>>) => {
      const validIds = snap.orderIds.filter((id) => sourceTracks.some((t) => t.id === id));
      for (const t of sourceTracks) {
        if (!validIds.includes(t.id)) validIds.push(t.id);
      }
      setHistory((prev) => pushHistory(prev, { orderIds: validIds, edits: snap.edits }));
      setBpmOverrides(snap.bpmMap || {});
      const nextFx = audioFxEngine.updateFx(snap.fx);
      setFx(nextFx);
      if (snap.deckFx) {
        const nextA = audioFxEngine.updateDeckFx('A', snap.deckFx.A);
        const nextB = audioFxEngine.updateDeckFx('B', snap.deckFx.B);
        setDeckFx({ A: nextA, B: nextB });
      } else {
        setDeckFx(audioFxEngine.getAllDeckFxStates());
      }
      if (typeof snap.crossfaderPosition === 'number') {
        setCrossfaderPosition(audioFxEngine.setCrossfader(snap.crossfaderPosition));
      }
      void setPlaybackSpeed(nextFx.speed);
      setKeylockEnabled(nextFx.keylock);
      snap.eqGains.forEach((g, idx) => audioFxEngine.setBand(idx, g));
      setCrossfadeSeconds(snap.crossfadeSeconds);
      void changeVolume(Math.round(snap.volume * 100));
      setLastSessionSavedAt(new Date(snap.savedAt).toLocaleTimeString());
      notify(
        isEs ? 'Sesión completa restaurada.' : 'Full session restored.',
        'success'
      );
    },
    [changeVolume, isEs, notify, setCrossfadeSeconds, setKeylockEnabled, setPlaybackSpeed, sourceTracks]
  );

  const handleSaveSession = useCallback(() => {
    if (sourceTracks.length === 0) return;
    const snap = buildCurrentSessionSnapshot();
    const ok = saveAutomixSession(snap);
    try {
      window.localStorage.setItem(scopeKey, JSON.stringify(mixOrderIds));
    } catch {
      // ignore quota errors
    }
    saveStoredTrackEdits(scopeKey, trackEdits);
    scheduleCloudAutomixEditsSync(trackEdits);
    if (ok) {
      setLastSessionSavedAt(new Date(snap.savedAt).toLocaleTimeString());
      notify(
        isEs ? 'Sesión completa guardada localmente.' : 'Full session saved locally.',
        'success'
      );
    } else {
      notify(
        isEs ? 'No se pudo guardar la sesión (espacio insuficiente).' : 'Could not save session (storage full).',
        'error'
      );
    }
  }, [buildCurrentSessionSnapshot, isEs, mixOrderIds, notify, scopeKey, sourceTracks.length, trackEdits]);

  const handleRestoreSession = useCallback(() => {
    const snap = loadAutomixSession(scopeKey);
    if (!snap) {
      notify(
        isEs ? 'No hay una sesión guardada para esta mezcla.' : 'No saved session found for this mix.',
        'info'
      );
      return;
    }
    applyLoadedSession(snap);
  }, [applyLoadedSession, isEs, notify, scopeKey]);

  const handleExportSessionJson = useCallback(() => {
    if (sourceTracks.length === 0) return;
    const snap = buildCurrentSessionSnapshot();
    const blob = new Blob([JSON.stringify(snap, null, 2)], { type: 'application/json' });
    const safeName =
      (title || 'automix')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'automix';
    triggerBlobDownload(blob, `${safeName}-sesion.json`);
    notify(isEs ? 'Archivo de sesión JSON descargado.' : 'Session JSON exported.', 'success');
  }, [buildCurrentSessionSnapshot, isEs, notify, sourceTracks.length, title]);

  const handleImportSessionJson = useCallback(
    async (file: File) => {
      try {
        const text = await file.text();
        const snap = parseAutomixSessionJson(text);
        if (!snap) {
          notify(
            isEs ? 'El archivo JSON no es una sesión válida.' : 'Invalid session JSON file.',
            'error'
          );
          return;
        }
        applyLoadedSession(snap);
      } catch {
        notify(
          isEs ? 'No se pudo leer el archivo de sesión.' : 'Could not read session file.',
          'error'
        );
      }
    },
    [applyLoadedSession, isEs, notify]
  );

  const handleSaveMix = useCallback(() => {
    if (sourceTracks.length === 0) return;
    const snap = buildCurrentSessionSnapshot();
    try {
      window.localStorage.setItem(scopeKey, JSON.stringify(mixOrderIds));
    } catch {
      // ignore quota errors
    }
    saveStoredTrackEdits(scopeKey, trackEdits);
    scheduleCloudAutomixEditsSync(trackEdits);
    saveAutomixSession(snap);
    setLastSessionSavedAt(new Date(snap.savedAt).toLocaleTimeString());
    notify(
      isEs ? 'Cambios y sesión del editor guardados.' : 'Editor changes and session saved.',
      'success'
    );
  }, [buildCurrentSessionSnapshot, isEs, mixOrderIds, notify, scopeKey, sourceTracks.length, trackEdits]);

  const isCustomOrder = useMemo(() => {
    const def = sourceTracks.map((t) => t.id);
    if (def.length !== mixOrderIds.length) return true;
    return def.some((id, idx) => mixOrderIds[idx] !== id);
  }, [mixOrderIds, sourceTracks]);

  const trackMap = useMemo(() => {
    const m = new Map<string, LocalAudioTrack>();
    for (const t of sourceTracks) m.set(t.id, t);
    for (const t of localTracks) {
      if (!m.has(t.id)) m.set(t.id, t);
    }
    return m;
  }, [localTracks, sourceTracks]);

  const orderedTracks = useMemo(() => {
    const list: LocalAudioTrack[] = [];
    for (const id of mixOrderIds) {
      const tr = trackMap.get(id);
      if (tr) list.push(tr);
    }
    return list;
  }, [mixOrderIds, trackMap]);

  // Sync selected index ONLY when activeLocalTrackId genuinely switches to a new track
  useEffect(() => {
    if (lastActiveIdRef.current === activeLocalTrackId) return;
    lastActiveIdRef.current = activeLocalTrackId;
    lastTrimAdvanceIdRef.current = null;
    if (!activeLocalTrackId) return;
    const idx = orderedTracks.findIndex((t) => t.id === activeLocalTrackId);
    if (idx >= 0) {
      setSelectedIndex(idx);
    }
  }, [activeLocalTrackId, orderedTracks]);

  // Keep PlayerContext's continuous playback order & wrapped queue aligned with the editor's list/reorders
  useEffect(() => {
    if (orderedTracks.length === 0) return;
    if (!activeLocalTrackId || !orderedTracks.some((t) => t.id === activeLocalTrackId)) return;
    const sig = `${activeLocalTrackId}|${orderedTracks.map((t) => t.id).join(',')}`;
    if (lastSyncedPlaybackSigRef.current === sig) return;
    lastSyncedPlaybackSigRef.current = sig;
    syncPlaybackOrder(orderedTracks);
  }, [activeLocalTrackId, orderedTracks, syncPlaybackOrder]);

  // Progressive real RGB waveform extraction for ALL tracks (prioritizing active + nearby)
  useEffect(() => {
    let cancelled = false;
    if (orderedTracks.length === 0) return;

    const prioritized: LocalAudioTrack[] = [];
    const seen = new Set<string>();
    const start = Math.max(0, selectedIndex - 1);
    const windowEnd = Math.min(orderedTracks.length, start + 10);

    for (let i = start; i < windowEnd; i += 1) {
      const tr = orderedTracks[i];
      if (!seen.has(tr.id)) {
        seen.add(tr.id);
        prioritized.push(tr);
      }
    }
    for (const tr of orderedTracks) {
      if (!seen.has(tr.id)) {
        seen.add(tr.id);
        prioritized.push(tr);
      }
    }

    const run = async () => {
      for (const tr of prioritized) {
        if (cancelled) break;
        const cached = getCachedWaveform(tr.id);
        if (cached?.real && cached.peaks.length >= HIGH_RES_BINS && cached.peaksL && cached.peaksR) {
          continue;
        }
        const wf = await extractWaveformData(tr.id, HIGH_RES_BINS);
        if (!cancelled && wf?.real && wf !== cached) {
          setWaveformTick((n) => n + 1);
        }
      }
    };
    void run();

    return () => {
      cancelled = true;
    };
  }, [orderedTracks, selectedIndex]);

  // Transition duration clamped to [0, 32]s (supports 2/4/8/16/32s presets and custom values)
  const effectiveFadeSec = clampTransitionDuration(crossfadeSeconds);

  const effectiveEdits = useMemo(() => {
    if (!liveDragPreview) return trackEdits;
    const base = getTrackEdit(trackEdits, liveDragPreview.trackId);
    return {
      ...trackEdits,
      [liveDragPreview.trackId]: {
        ...base,
        trimStartSec: liveDragPreview.trimStartSec,
        trimEndSec: liveDragPreview.trimEndSec,
        mixOffsetSec: liveDragPreview.mixOffsetSec,
      },
    };
  }, [liveDragPreview, trackEdits]);

  const { segments, totalMixSec } = useMemo(() => {
    const inputs = orderedTracks.map((track) => {
      const analysis = getTrackAnalysis(track.id);
      const features = resolveTrackFeatures(track, analysis);
      const cachedWf = getCachedWaveform(track.id);
      const rawDuration =
        (track.durationMs && track.durationMs > 0 ? track.durationMs / 1000 : 0) ||
        (cachedWf?.durationSec && cachedWf.durationSec > 0 ? cachedWf.durationSec : 180);
      const fullDurationSec = Math.max(2, rawDuration);
      const bpm = features.bpm ?? bpmOverrides[track.id] ?? null;
      return {
        track,
        features,
        id: track.id,
        fullDurationSec,
        bpm,
        firstBeatOffsetSec: analysis?.cueSec ?? null,
        edit: getTrackEdit(effectiveEdits, track.id),
      };
    });

    const built = buildOverlappedTimeline({
      tracks: inputs,
      transitionDurationSec: effectiveFadeSec,
      transitionMode,
      bpmSyncEnabled,
    });

    const segs: TimelineSegment[] = built.placements.map((p, idx) => {
      const item = inputs[idx];
      return {
        track: item.track,
        index: idx,
        lane: p.lane,
        startSec: p.startSec,
        endSec: p.endSec,
        durationSec: p.durationSec,
        fullDurationSec: p.fullDurationSec,
        trimStartSec: p.trimStartSec,
        trimEndSec: p.trimEndSec,
        mixInSec: p.overlapInSec,
        mixOutSec: Math.max(0, p.durationSec - p.overlapOutSec),
        overlapInSec: p.overlapInSec,
        overlapOutSec: p.overlapOutSec,
        fadeInSec: p.fadeInSec,
        fadeOutSec: p.fadeOutSec,
        isFadeInAuto: p.isFadeInAuto,
        isFadeOutAuto: p.isFadeOutAuto,
        mixOffsetSec: p.mixOffsetSec,
        baseStartSec: p.baseStartSec,
        autoTriggerAtSec: p.autoTriggerAtSec,
        bpm: p.bpm,
        camelot: item.features.camelot,
        musicalKey: item.features.musicalKey,
      };
    });

    return { segments: segs, totalMixSec: built.totalMixSec };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    analysisVersion,
    bpmOverrides,
    bpmSyncEnabled,
    effectiveEdits,
    effectiveFadeSec,
    getTrackAnalysis,
    orderedTracks,
    transitionMode,
    waveformTick,
  ]);

  const activeSegIndex = useMemo(() => {
    if (isPlaying && activeLocalTrackId) {
      const found = segments.findIndex((s) => s.track.id === activeLocalTrackId);
      if (found >= 0) return found;
    }
    return Math.min(selectedIndex, Math.max(0, segments.length - 1));
  }, [activeLocalTrackId, isPlaying, segments, selectedIndex]);

  const activeSegment = segments[activeSegIndex] || null;
  const nextSegment = segments[activeSegIndex + 1] || null;
  const setFlow = useMemo(
    () => analyzeAutomixTransitions(orderedTracks, (id) => getTrackAnalysis(id), bpmOverrides),
    [analysisVersion, bpmOverrides, getTrackAnalysis, orderedTracks]
  );
  const activeTransition = setFlow.pairs[activeSegIndex] || null;
  const isPlayingActiveSeg = Boolean(
    isPlaying && activeSegment && activeLocalTrackId === activeSegment.track.id
  );

  const withinTrackSec = useMemo(() => {
    if (!activeSegment) return 0;
    if (activeLocalTrackId !== activeSegment.track.id) return 0;
    return Math.min(activeSegment.fullDurationSec, Math.max(0, smoothProgressMs / 1000));
  }, [activeLocalTrackId, activeSegment, smoothProgressMs]);

  const playablePosSec = activeSegment
    ? Math.max(0, Math.min(activeSegment.durationSec, withinTrackSec - activeSegment.trimStartSec))
    : 0;
  const currentTimeSec = activeSegment ? activeSegment.startSec + playablePosSec : 0;

  // Live Rhythm Counter telemetry (Beat 1-4, Bar, Phrase 1-8, BPM Delta, Mix-Out Countdown)
  const rhythm = useMemo(() => {
    const bpm = activeSegment?.bpm && activeSegment.bpm >= 40 ? activeSegment.bpm : 120;
    const hasRealBpm = Boolean(activeSegment?.bpm && activeSegment.bpm >= 40);
    const secPerBeat = 60 / bpm;
    const totalBeats = withinTrackSec / secPerBeat;
    const beatIndex = Math.floor(totalBeats);
    const beatInBar = (beatIndex % 4) + 1; // 1..4
    const beatFraction = totalBeats - beatIndex; // 0..1 within current beat
    const barNumber = Math.floor(beatIndex / 4) + 1; // 1-indexed
    const barInPhrase = ((barNumber - 1) % 8) + 1; // 1..8
    const phrasePct = (((barNumber - 1) % 8) + (beatInBar - 1 + beatFraction) / 4) / 8;
    const mixOutRemaining = activeSegment
      ? Math.max(0, activeSegment.mixOutSec - playablePosSec)
      : 0;
    const bpmDelta =
      activeSegment?.bpm && nextSegment?.bpm
        ? Number((nextSegment.bpm - activeSegment.bpm).toFixed(1))
        : null;
    const inMixZone = activeSegment
      ? effectiveFadeSec > 0 && playablePosSec >= activeSegment.mixOutSec
      : false;

    return {
      bpm,
      hasRealBpm,
      beatInBar,
      barNumber,
      barInPhrase,
      phrasePct: Math.max(0, Math.min(1, phrasePct)),
      mixOutRemaining,
      bpmDelta,
      inMixZone,
    };
  }, [activeSegment, effectiveFadeSec, nextSegment, playablePosSec, withinTrackSec]);

  // Track live scroll viewport dimensions for virtualized high-zoom canvas rendering
  useEffect(() => {
    const scroller = timelineScrollRef.current;
    if (!scroller) return;
    let rafId = 0;
    const syncSize = () => {
      if (scroller.clientWidth > 0) {
        const nextW = scroller.clientWidth;
        setViewportWidthPx((prev) => (Math.abs(prev - nextW) >= 1 ? nextW : prev));
      }
      const nextScroll = scroller.scrollLeft;
      setScrollLeftPx((prev) => (Math.abs(prev - nextScroll) >= 1 ? nextScroll : prev));
    };
    const scheduleSync = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        syncSize();
      });
    };
    syncSize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(scheduleSync) : null;
    ro?.observe(scroller);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      ro?.disconnect();
    };
  }, [orderedTracks.length]);

  // Deep virtualized timeline scaling: works smoothly up to 40x zoom with zero clipping!
  const pxPerSec = useMemo(() => 1.65 * zoom, [zoom]);
  const timelineWidthPx = useMemo(() => {
    if (segments.length === 0) return 680;
    return Math.max(viewportWidthPx, Math.ceil(totalMixSec * pxPerSec) + 60);
  }, [pxPerSec, segments.length, totalMixSec, viewportWidthPx]);

  // Continuously keep playhead scrolling smoothly across track boundaries, and also center on mount/follow re-enable
  useEffect(() => {
    if (!autoFollow) return;
    if (panRef.current || draggingPlayheadRef.current) return;
    const scroller = timelineScrollRef.current;
    if (!scroller || scroller.clientWidth <= 0) return;
    const shouldCenterPaused = !initialCenteredRef.current && currentTimeSec > 0.05;
    if (!isPlayingActiveSeg && !shouldCenterPaused) return;
    const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
    if (maxScroll <= 0) {
      initialCenteredRef.current = true;
      return;
    }
    const playheadX = currentTimeSec * pxPerSec;
    const targetAnchorX = scroller.clientWidth * 0.38;
    const desiredScroll = Math.round(
      Math.max(0, Math.min(maxScroll, playheadX - targetAnchorX))
    );
    if (Math.abs(scroller.scrollLeft - desiredScroll) >= 1) {
      scroller.scrollLeft = desiredScroll;
      setScrollLeftPx((prev) => (Math.abs(prev - desiredScroll) >= 1 ? desiredScroll : prev));
    }
    initialCenteredRef.current = true;
  }, [autoFollow, currentTimeSec, isPlayingActiveSeg, pxPerSec, viewportWidthPx]);

  const applyZoom = useCallback(
    (nextZoomRaw: number, anchorClientRatio = 0.35) => {
      const clamped = Math.max(0.5, Math.min(40, Number(nextZoomRaw.toFixed(2))));
      const scroller = timelineScrollRef.current;
      const oldPxPerSec = 1.65 * zoom;
      const newPxPerSec = 1.65 * clamped;

      // Anchor on playhead when visible or on user cursor ratio during wheel zoom
      const anchorSec = scroller
        ? anchorClientRatio !== null && Math.abs(currentTimeSec * oldPxPerSec - (scroller.scrollLeft + scroller.clientWidth * 0.5)) > scroller.clientWidth * 0.65
          ? (scroller.scrollLeft + scroller.clientWidth * anchorClientRatio) / oldPxPerSec
          : currentTimeSec
        : currentTimeSec;

      setZoom(clamped);

      if (scroller) {
        window.requestAnimationFrame(() => {
          const targetScroll = Math.max(
            0,
            anchorSec * newPxPerSec - scroller.clientWidth * anchorClientRatio
          );
          scroller.scrollLeft = targetScroll;
          setScrollLeftPx(targetScroll);
        });
      }
    },
    [currentTimeSec, zoom]
  );

  const handleZoomStep = useCallback(
    (direction: -1 | 1) => {
      if (direction === 1) {
        const next = ZOOM_STEPS.find((s) => s > zoom + 0.01) ?? 40;
        applyZoom(next, 0.35);
      } else {
        const prev = [...ZOOM_STEPS].reverse().find((s) => s < zoom - 0.01) ?? 0.5;
        applyZoom(prev, 0.35);
      }
    },
    [applyZoom, zoom]
  );

  const handleTimelineWheel = useCallback(
    (e: React.WheelEvent<HTMLDivElement>) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const scroller = timelineScrollRef.current;
      const ratio = scroller
        ? Math.max(0.05, Math.min(0.95, (e.clientX - scroller.getBoundingClientRect().left) / scroller.clientWidth))
        : 0.5;
      const factor = e.deltaY < 0 ? 1.35 : 0.74;
      applyZoom(zoom * factor, ratio);
    },
    [applyZoom, zoom]
  );

  const viewWidth = Math.max(120, viewportWidthPx);
  const canvasLogicalH = RULER_HEIGHT + LANE_HEIGHT * 2 + LANE_GAP;

  // Render ONLY the visible viewport slice at full 2x Retina sharpness!
  // Reading hoverTarget from hoverTargetRef avoids re-rendering the entire editor on every pointermove.
  const drawCanvasFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const hoverTarget = hoverTargetRef.current;

    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const targetW = Math.round(viewWidth * dpr);
    const targetH = Math.round(canvasLogicalH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Dark graphite background beds (#10131a)
    ctx.fillStyle = '#10131a';
    ctx.fillRect(0, 0, viewWidth, canvasLogicalH);

    // Top Beatgrid Bar / Beat Ruler
    drawBarRuler(ctx, viewWidth, scrollLeftPx, segments, pxPerSec, activeSegIndex);

    // Deck lane beds + dedicated MIX/TRANSICIÓN gap strip
    const laneAY = RULER_HEIGHT;
    const laneBY = RULER_HEIGHT + LANE_HEIGHT + LANE_GAP;
    ctx.fillStyle = '#10131a';
    ctx.fillRect(0, laneAY, viewWidth, LANE_HEIGHT);
    ctx.fillStyle = '#0c0f15';
    ctx.fillRect(0, laneAY + LANE_HEIGHT, viewWidth, LANE_GAP);
    ctx.fillStyle = '#0e1118';
    ctx.fillRect(0, laneBY, viewWidth, LANE_HEIGHT);

    // Subtle centerline dividing Deck A & Deck B lanes
    ctx.fillStyle = 'rgba(148,163,184,0.12)';
    ctx.fillRect(0, laneAY + LANE_HEIGHT + LANE_GAP * 0.5 - 0.5, viewWidth, 1);

    // Draw only visible full-length stereo waveform clips with BPM grid lines
    const viewEndPx = scrollLeftPx + viewWidth;
    for (const seg of segments) {
      const absX = seg.startSec * pxPerSec;
      const fullW = Math.max(10, seg.durationSec * pxPerSec);
      if (absX + fullW < scrollLeftPx - 20) continue;
      if (absX > viewEndPx + 20) break;

      const y = seg.lane === 0 ? laneAY : laneBY;
      const wf = getCachedWaveform(seg.track.id) || generateFallbackWaveform(seg.track.id, 1200);

      drawWaveformClip(
        ctx,
        wf,
        absX,
        y,
        fullW,
        LANE_HEIGHT,
        scrollLeftPx,
        viewWidth,
        seg,
        seg.index === activeSegIndex,
        seg.index === activeSegIndex + 1,
        currentTimeSec,
        getTrackEdit(effectiveEdits, seg.track.id),
        peakOverlayEnabled,
        peakSensitivity
      );
    }

    // Draw overlapping crossfade bridges and MIX duration pills between consecutive clips
    for (let i = 0; i < segments.length - 1; i += 1) {
      drawOverlapBridge(
        ctx,
        segments[i],
        segments[i + 1],
        pxPerSec,
        scrollLeftPx,
        viewWidth,
        laneAY,
        laneBY,
        isCrossfading && i === activeSegIndex
      );
    }

    // Crisp live drag tooltip badge (IN / OUT / MIX offset feedback)
    if (liveDragPreview) {
      const targetSeg = segments.find((s) => s.track.id === liveDragPreview.trackId);
      if (targetSeg) {
        const anchorSec =
          liveDragPreview.mode === 'trimEnd' ? targetSeg.endSec : targetSeg.startSec;
        const tx = Math.max(8, Math.min(viewWidth - 96, anchorSec * pxPerSec - scrollLeftPx));
        const ty = targetSeg.lane === 0 ? laneAY + 6 : laneBY + 6;
        ctx.font = '800 9.5px "JetBrains Mono", ui-monospace, monospace';
        const tw = ctx.measureText(liveDragPreview.label).width + 12;
        ctx.fillStyle = targetSeg.lane === 0 ? '#ff7b1a' : '#22d3ee';
        ctx.fillRect(tx, ty, tw, 17);
        ctx.fillStyle = '#070a10';
        ctx.textBaseline = 'middle';
        ctx.fillText(liveDragPreview.label, tx + 6, ty + 8.5);
      }
    }

    // Live pointer recognition overlay (hover guide, element highlight & contextual pill)
    if (hoverTarget && !liveDragPreview) {
      const hoverX = Math.round(hoverTarget.pointerX - scrollLeftPx) + 0.5;
      if (hoverX >= -2 && hoverX <= viewWidth + 2) {
        const seg = hoverTarget.segment;
        const laneTopY =
          hoverTarget.lane === 0 ? laneAY : hoverTarget.lane === 1 ? laneBY : RULER_HEIGHT;
        const laneH = hoverTarget.lane !== null ? LANE_HEIGHT : canvasLogicalH - RULER_HEIGHT;
        const segAccent =
          seg?.lane === 1 ? '#22d3ee' : seg?.lane === 0 ? '#ff7b1a' : '#e2e8f0';

        // 1) Element-specific highlight
        if ((hoverTarget.kind === 'trimStart' || hoverTarget.kind === 'trimEnd') && seg) {
          const edgeX =
            (hoverTarget.kind === 'trimStart' ? seg.startSec : seg.endSec) * pxPerSec -
            scrollLeftPx;
          ctx.save();
          ctx.fillStyle = segAccent;
          ctx.shadowColor = segAccent;
          ctx.shadowBlur = 8;
          ctx.fillRect(edgeX - 2, laneTopY + 2, 4, LANE_HEIGHT - 4);
          ctx.restore();
        } else if (hoverTarget.kind === 'header' && seg) {
          const hx1 = Math.max(0, seg.startSec * pxPerSec - scrollLeftPx);
          const hx2 = Math.min(viewWidth, seg.endSec * pxPerSec - scrollLeftPx);
          if (hx2 > hx1) {
            ctx.save();
            ctx.fillStyle =
              seg.lane === 1 ? 'rgba(34,211,238,0.18)' : 'rgba(255,123,26,0.18)';
            ctx.fillRect(hx1, laneTopY + 3, hx2 - hx1, 21);
            ctx.strokeStyle = segAccent;
            ctx.lineWidth = 1.25;
            ctx.strokeRect(hx1 + 0.5, laneTopY + 3.5, Math.max(1, hx2 - hx1 - 1), 20);
            ctx.restore();
          }
        } else if (hoverTarget.kind === 'cue' && seg && hoverTarget.trackTimeSec !== undefined) {
          const cx =
            (seg.startSec + (hoverTarget.trackTimeSec - seg.trimStartSec)) * pxPerSec -
            scrollLeftPx;
          const color = hoverTarget.cueColor || '#22d3ee';
          ctx.save();
          ctx.fillStyle = color;
          ctx.shadowColor = color;
          ctx.shadowBlur = 9;
          ctx.fillRect(cx - 1.5, laneTopY + 2, 3, LANE_HEIGHT - 4);
          ctx.restore();
        } else if (hoverTarget.kind === 'split' && seg && hoverTarget.splitTimeSec !== undefined) {
          const sx =
            (seg.startSec + (hoverTarget.splitTimeSec - seg.trimStartSec)) * pxPerSec -
            scrollLeftPx;
          ctx.save();
          ctx.fillStyle = '#fbbf24';
          ctx.shadowColor = '#fbbf24';
          ctx.shadowBlur = 8;
          ctx.fillRect(sx - 1.5, laneTopY + 2, 3, LANE_HEIGHT - 4);
          ctx.restore();
        } else if (hoverTarget.kind === 'bridge' && hoverTarget.segment) {
          const a = hoverTarget.segment;
          const b = segments[a.index + 1];
          if (b) {
            const bx1 = Math.max(0, b.startSec * pxPerSec - scrollLeftPx);
            const bx2 = Math.min(viewWidth, a.endSec * pxPerSec - scrollLeftPx);
            if (bx2 > bx1) {
              ctx.save();
              ctx.fillStyle = 'rgba(255,255,255,0.10)';
              ctx.fillRect(bx1, laneAY + LANE_HEIGHT, bx2 - bx1, LANE_GAP);
              ctx.strokeStyle = 'rgba(255,255,255,0.45)';
              ctx.lineWidth = 1;
              ctx.strokeRect(bx1 + 0.5, laneAY + LANE_HEIGHT + 0.5, Math.max(1, bx2 - bx1 - 1), LANE_GAP - 1);
              ctx.restore();
            }
          }
        } else if (hoverTarget.kind === 'mute' && seg) {
          const mx1 = Math.max(0, seg.startSec * pxPerSec - scrollLeftPx);
          const mx2 = Math.min(viewWidth, seg.endSec * pxPerSec - scrollLeftPx);
          if (mx2 > mx1) {
            ctx.save();
            ctx.strokeStyle = 'rgba(248,113,113,0.45)';
            ctx.lineWidth = 1;
            ctx.strokeRect(mx1 + 0.5, laneTopY + 2.5, Math.max(1, mx2 - mx1 - 1), LANE_HEIGHT - 5);
            ctx.restore();
          }
        } else if (hoverTarget.kind === 'clip' && seg) {
          ctx.save();
          ctx.fillStyle = segAccent;
          ctx.beginPath();
          ctx.arc(hoverX, Math.max(laneTopY + 6, Math.min(laneTopY + LANE_HEIGHT - 6, hoverTarget.pointerY)), 3, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // 2) Subtle dashed vertical hover guide line
        if (hoverTarget.kind !== 'playhead') {
          ctx.save();
          ctx.strokeStyle =
            hoverTarget.kind === 'cue'
              ? hoverTarget.cueColor || 'rgba(34,211,238,0.65)'
              : hoverTarget.kind === 'split'
                ? 'rgba(251,191,36,0.7)'
                : hoverTarget.kind === 'mute'
                  ? 'rgba(248,113,113,0.65)'
                  : 'rgba(255,255,255,0.28)';
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(hoverX, RULER_HEIGHT);
          ctx.lineTo(hoverX, canvasLogicalH);
          ctx.stroke();
          ctx.restore();
        }

        // 3) Compact ruler hover time chip (only when clear of playhead badge)
        const playheadScreenX = currentTimeSec * pxPerSec - scrollLeftPx;
        if (Math.abs(hoverX - playheadScreenX) > 48) {
          const rLabel = formatTrimTime(hoverTarget.timelineSec).slice(0, 5);
          ctx.font = '700 8.5px "JetBrains Mono", ui-monospace, monospace';
          const rw = ctx.measureText(rLabel).width + 8;
          const rx = Math.max(2, Math.min(viewWidth - rw - 2, hoverX - rw * 0.5));
          ctx.save();
          ctx.fillStyle = 'rgba(13,19,29,0.92)';
          ctx.strokeStyle = 'rgba(255,255,255,0.28)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') ctx.roundRect(rx, 3, rw, 14, 3);
          else ctx.rect(rx, 3, rw, 14);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#e2e8f0';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(rLabel, rx + rw * 0.5, 10.5);
          ctx.restore();
        }

        // 4) Contextual floating recognition pill
        const fmtSec = (s: number) => formatTrimTime(s);
        let pillText = '';
        let pillBorder = segAccent;
        switch (hoverTarget.kind) {
          case 'playhead':
            pillText = isEs ? 'Cabezal · Arrastrar' : 'Playhead · Drag';
            pillBorder = '#ffffff';
            break;
          case 'ruler':
            pillText = `${fmtSec(hoverTarget.timelineSec)} · ${isEs ? 'Saltar' : 'Scrub'}`;
            pillBorder = '#94a3b8';
            break;
          case 'trimStart':
            pillText = `IN ${fmtSec(hoverTarget.trackTimeSec ?? 0)} · ${isEs ? 'Arrastrar' : 'Drag'}`;
            break;
          case 'trimEnd':
            pillText = `OUT ${fmtSec(hoverTarget.trackTimeSec ?? 0)} · ${isEs ? 'Arrastrar' : 'Drag'}`;
            break;
          case 'cue':
            pillText = `CUE ${hoverTarget.cueLabel ?? ''} · ${fmtSec(hoverTarget.trackTimeSec ?? 0)}`;
            pillBorder = hoverTarget.cueColor || '#22d3ee';
            break;
          case 'split':
            pillText = `${isEs ? 'División' : 'Split'} · ${fmtSec(hoverTarget.splitTimeSec ?? 0)}`;
            pillBorder = '#fbbf24';
            break;
          case 'header':
            pillText = isEs ? 'Mover mezcla · 2× clic reset' : 'Slide mix · 2× click reset';
            break;
          case 'mute':
            pillText = `${isEs ? 'Tramo silenciado' : 'Muted slice'} · ${fmtSec(hoverTarget.trackTimeSec ?? 0)}`;
            pillBorder = '#f87171';
            break;
          case 'loop':
            pillText = `${isEs ? 'Bucle activo' : 'Active loop'} · ${fmtSec(hoverTarget.trackTimeSec ?? 0)}`;
            pillBorder = '#22d3ee';
            break;
          case 'bridge':
            pillText = `MIX ${(hoverTarget.bridgeOverlapSec ?? 0).toFixed(1)}s`;
            pillBorder = '#cbd5e1';
            break;
          case 'clip':
            if (seg) {
              const rawName = seg.trackName || '';
              const shortName = rawName.length > 20 ? `${rawName.slice(0, 19)}…` : rawName;
              pillText = `${shortName} · ${fmtSec(hoverTarget.trackTimeSec ?? 0)}`;
            }
            break;
          case 'empty':
          default:
            pillText = '';
            break;
        }

        if (pillText) {
          ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, monospace';
          const pw = ctx.measureText(pillText).width + 14;
          const ph = 18;
          const px =
            hoverX + 12 + pw <= viewWidth - 4
              ? hoverX + 12
              : Math.max(4, hoverX - 12 - pw);
          const pyAnchor =
            hoverTarget.kind === 'ruler'
              ? RULER_HEIGHT + 4
              : Math.max(RULER_HEIGHT + 4, Math.min(laneTopY + laneH - ph - 4, hoverTarget.pointerY - ph - 10));

          ctx.save();
          ctx.fillStyle = 'rgba(10,14,22,0.94)';
          ctx.strokeStyle = pillBorder;
          ctx.lineWidth = 1.1;
          ctx.beginPath();
          if (typeof ctx.roundRect === 'function') ctx.roundRect(px, pyAnchor, pw, ph, 5);
          else ctx.rect(px, pyAnchor, pw, ph);
          ctx.fill();
          ctx.stroke();

          ctx.fillStyle = '#f8fafc';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText(pillText, px + 7, pyAnchor + ph * 0.5 + 0.5);
          ctx.restore();
        }
      }
    }

    // Ultra-sharp white vertical playhead + crisp rounded MM:SS time badge on the ruler
    const playheadX = Math.round(currentTimeSec * pxPerSec - scrollLeftPx) + 0.5;
    if (playheadX >= -40 && playheadX <= viewWidth + 40) {
      ctx.fillStyle = 'rgba(0,0,0,0.52)';
      ctx.fillRect(playheadX - 2, RULER_HEIGHT, 4, canvasLogicalH - RULER_HEIGHT);

      ctx.save();
      ctx.shadowColor = hoverTarget?.kind === 'playhead' ? '#ff9d52' : 'rgba(255,255,255,0.7)';
      ctx.shadowBlur = hoverTarget?.kind === 'playhead' ? 9 : 4;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(playheadX - 0.75, RULER_HEIGHT, 1.5, canvasLogicalH - RULER_HEIGHT);
      ctx.restore();

      // Compact glowing MM:SS badge on the top ruler centered above the white playhead
      const activeLane = activeSegment?.lane ?? 0;
      const accentBorder = activeLane === 0 ? '#ff7b1a' : '#00e5ff';
      const badgeLabel = formatTrimTime(currentTimeSec).slice(0, 5);
      ctx.font = '700 9.5px "JetBrains Mono", ui-monospace, monospace';
      const bw = ctx.measureText(badgeLabel).width + 12;
      const bh = 16;
      const bx = Math.max(2, Math.min(viewWidth - bw - 2, playheadX - bw * 0.5));
      const by = 2;

      ctx.save();
      ctx.fillStyle = '#0d131d';
      ctx.beginPath();
      if (typeof ctx.roundRect === 'function') {
        ctx.roundRect(bx, by, bw, bh, 4);
      } else {
        ctx.rect(bx, by, bw, bh);
      }
      ctx.fill();
      ctx.strokeStyle = accentBorder;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      ctx.fillStyle = '#f8fafc';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(badgeLabel, bx + bw * 0.5, by + bh * 0.5 + 0.5);
      ctx.textAlign = 'left';

      // Tiny downward caret anchoring the badge to the white line
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.moveTo(playheadX - 3.5, RULER_HEIGHT - 3.5);
      ctx.lineTo(playheadX + 3.5, RULER_HEIGHT - 3.5);
      ctx.lineTo(playheadX, RULER_HEIGHT + 1);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }, [
    activeSegIndex,
    activeSegment,
    canvasLogicalH,
    currentTimeSec,
    isEs,
    pxPerSec,
    scrollLeftPx,
    segments,
    viewWidth,
    waveformTick,
    effectiveEdits,
    isCrossfading,
    liveDragPreview,
    peakOverlayEnabled,
    peakSensitivity,
  ]);

  useEffect(() => {
    drawCanvasFrameRef.current = drawCanvasFrame;
    drawCanvasFrame();
  }, [drawCanvasFrame]);

  useEffect(() => {
    return () => {
      if (hoverRafRef.current) {
        window.cancelAnimationFrame(hoverRafRef.current);
        hoverRafRef.current = 0;
      }
    };
  }, []);

  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{
    startX: number;
    startScrollLeft: number;
    moved: boolean;
  } | null>(null);
  const suppressNextClickRef = useRef(false);

  const seekToTimelineSec = useCallback(
    (targetSec: number, allowSwitch = false) => {
      const clampedSec = Math.max(0, Math.min(totalMixSec, targetSec));
      const matched =
        segments.find((s) => clampedSec >= s.startSec && clampedSec <= s.endSec) ||
        (activeSegment && clampedSec >= activeSegment.startSec - 1 && clampedSec <= activeSegment.endSec + 1
          ? activeSegment
          : undefined);
      if (!matched) return;

      if (isPlayingActiveSeg && activeLocalTrackId && matched.track.id !== activeLocalTrackId) {
        if (allowSwitch) {
          // User deliberately released playhead scrub on another track (e.g. rewinding to previous clip):
          // jump seamlessly to that track at the chosen position and keep playing continuously.
          lastTrimAdvanceIdRef.current = null;
          setSelectedIndex(matched.index);
          const switchOffsetMs = Math.max(
            0,
            Math.round(
              Math.min(
                matched.trimEndSec - 0.1,
                matched.trimStartSec + (clampedSec - matched.startSec)
              ) * 1000
            )
          );
          void playLocalTracks(orderedTracks, matched.track.id, switchOffsetMs / 1000);
          return;
        }
        // During live continuous drag across a boundary, keep audio anchored safely inside
        // the active track so dragging past the clip edge never triggers premature skip/crossfade
        if (!activeSegment) return;
        const safeMargin = Math.max(0.6, Math.min(activeSegment.durationSec * 0.2, effectiveFadeSec + 0.6));
        const clampedInActive = Math.max(
          activeSegment.trimStartSec,
          Math.min(
            Math.max(activeSegment.trimStartSec, activeSegment.trimEndSec - safeMargin),
            activeSegment.trimStartSec + (clampedSec - activeSegment.startSec)
          )
        );
        lastTrimAdvanceIdRef.current = null;
        void seek(Math.round(clampedInActive * 1000));
        return;
      }

      setSelectedIndex(matched.index);
      const offsetMs = Math.max(
        0,
        Math.round(
          Math.min(
            matched.trimEndSec - 0.05,
            matched.trimStartSec + (clampedSec - matched.startSec)
          ) * 1000
        )
      );
      if (activeLocalTrackId === matched.track.id) {
        lastTrimAdvanceIdRef.current = null;
        void seek(offsetMs);
      } else if (allowSwitch && !isPlayingActiveSeg) {
        lastTrimAdvanceIdRef.current = null;
        void playLocalTracks(orderedTracks, matched.track.id, offsetMs / 1000);
      }
    },
    [
      activeLocalTrackId,
      activeSegment,
      effectiveFadeSec,
      isPlayingActiveSeg,
      orderedTracks,
      playLocalTracks,
      seek,
      segments,
      totalMixSec,
    ]
  );

  const hitSegments = useMemo(
    () =>
      segments.map((s) => ({
        index: s.index,
        lane: s.lane,
        trackId: s.track.id,
        trackName: s.track.name,
        startSec: s.startSec,
        endSec: s.endSec,
        trimStartSec: s.trimStartSec,
        trimEndSec: s.trimEndSec,
        overlapOutSec: s.overlapOutSec,
      })),
    [segments]
  );

  // Real-time pointer recognition over ruler, playhead, trim edges, hot cues, splits, mutes, loops, bridge & clip body
  const handleCanvasPointerMove = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (draggingPlayheadRef.current || draggingClipRef.current || panRef.current) {
        return;
      }
      const scroller = timelineScrollRef.current;
      if (!scroller) return;
      const rect = e.currentTarget.getBoundingClientRect();
      const pointerX = e.clientX - rect.left + scroller.scrollLeft;
      const pointerY = e.clientY - rect.top;

      const hit = resolveTimelineHoverTarget({
        pointerX,
        pointerY,
        pxPerSec,
        currentTimeSec,
        rulerHeight: RULER_HEIGHT,
        laneHeight: LANE_HEIGHT,
        laneGap: LANE_GAP,
        segments: hitSegments,
        editsByTrackId: effectiveEdits,
      });

      hoverTargetRef.current = hit;
      const nextCursor = cursorForHoverKind(hit.kind);
      setHoverCursor((prev) => (prev === nextCursor ? prev : nextCursor));
      setHoverKind((prev) => (prev === hit.kind ? prev : hit.kind));
      scheduleHoverRedraw();
    },
    [currentTimeSec, effectiveEdits, hitSegments, pxPerSec, scheduleHoverRedraw]
  );

  // Drag on RULER or PLAYHEAD LINE -> scrub red playhead line smoothly
  // Drag on lane space -> pan timeline viewport forward/backward
  const handleCanvasPointerDown = useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      if (draggingPlayheadRef.current) {
        return;
      }
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const scroller = timelineScrollRef.current;
      if (!scroller) return;

      const canvasEl = e.currentTarget;
      const pointerId = e.pointerId;
      const capture = () => {
        try {
          canvasEl.setPointerCapture(pointerId);
        } catch {
          // ignore synthetic pointer events
        }
      };
      const release = () => {
        try {
          if (canvasEl.hasPointerCapture(pointerId)) {
            canvasEl.releasePointerCapture(pointerId);
          }
        } catch {
          // ignore
        }
      };

      const rect = canvasEl.getBoundingClientRect();
      const clickX = e.clientX - rect.left + scroller.scrollLeft;
      const clickY = e.clientY - rect.top;
      const clickSec = clickX / pxPerSec;
      const playheadAbsX = currentTimeSec * pxPerSec;

      e.preventDefault();
      suppressNextClickRef.current = false;
      hoverTargetRef.current = null;
      setHoverKind((prev) => (prev === 'none' ? prev : 'none'));
      scheduleHoverRedraw();

      // 1) Ruler or Playhead handle grab -> smooth red playhead line scrub
      if (clickY < RULER_HEIGHT || Math.abs(clickX - playheadAbsX) <= 7) {
        draggingPlayheadRef.current = true;
        capture();
        document.body.classList.add('select-none', 'cursor-col-resize');
        let lastSeekAt = 0;

        const scrubAt = (clientX: number, force = false) => {
          const liveRect = scroller.getBoundingClientRect();
          const absX = clientX - liveRect.left + scroller.scrollLeft;
          const targetSec = Math.max(0, Math.min(totalMixSec, absX / pxPerSec));
          const now = performance.now();
          if (force || now - lastSeekAt >= 45) {
            lastSeekAt = now;
            seekToTimelineSec(targetSec, force);
          }
        };

        scrubAt(e.clientX, true);

        const onMoveHead = (ev: PointerEvent) => {
          suppressNextClickRef.current = true;
          scrubAt(ev.clientX, false);
        };
        const onEndHead = (ev: PointerEvent) => {
          draggingPlayheadRef.current = false;
          scrubAt(ev.clientX, true);
          release();
          document.body.classList.remove('select-none', 'cursor-col-resize');
          window.removeEventListener('pointermove', onMoveHead);
          window.removeEventListener('pointerup', onEndHead);
          window.removeEventListener('pointercancel', onEndHead);
        };

        window.addEventListener('pointermove', onMoveHead);
        window.addEventListener('pointerup', onEndHead);
        window.addEventListener('pointercancel', onEndHead);
        return;
      }

      const clickedLane: 0 | 1 | null =
        clickY < RULER_HEIGHT + LANE_HEIGHT
          ? 0
          : clickY >= RULER_HEIGHT + LANE_HEIGHT + LANE_GAP
            ? 1
            : null;

      // 2) Direct clip editing: drag left/right edge for IN/OUT trims, or drag header bar to overlap/slide!
      if (clickedLane !== null) {
        const laneTop =
          clickedLane === 0 ? RULER_HEIGHT + 3 : RULER_HEIGHT + LANE_HEIGHT + LANE_GAP + 3;
        const laneSegments = segments.filter((s) => s.lane === clickedLane);

        const edgeHit = laneSegments
          .map((seg) => {
            const x1 = seg.startSec * pxPerSec;
            const x2 = seg.endSec * pxPerSec;
            if (Math.abs(clickX - x1) <= 8) return { seg, side: 'trimStart' as const };
            if (Math.abs(clickX - x2) <= 8) return { seg, side: 'trimEnd' as const };
            return null;
          })
          .find(Boolean);

        const headerHit =
          !edgeHit && clickY >= laneTop && clickY <= laneTop + 21
            ? laneSegments.find(
                (seg) => seg.index > 0 && clickX >= seg.startSec * pxPerSec + 9 && clickX <= seg.endSec * pxPerSec - 9
              )
            : undefined;

        if (edgeHit || headerHit) {
          const targetSeg = edgeHit ? edgeHit.seg : headerHit!;
          const mode: ClipDragPreview['mode'] = edgeHit ? edgeHit.side : 'offset';
          const initialEdit = getTrackEdit(trackEdits, targetSeg.track.id);
          const originClientX = e.clientX;
          const initialStartSec = targetSeg.trimStartSec;
          const initialEndSec = targetSeg.trimEndSec;
          const initialOffsetSec = targetSeg.mixOffsetSec;
          const prevSeg = targetSeg.index > 0 ? segments[targetSeg.index - 1] : null;
          let latestPreview: ClipDragPreview | null = null;
          let moved = false;

          draggingClipRef.current = true;
          setSelectedIndex(targetSeg.index);
          capture();
          document.body.classList.add('select-none', mode === 'offset' ? 'cursor-grabbing' : 'cursor-ew-resize');

          const onMoveClip = (ev: PointerEvent) => {
            const dx = ev.clientX - originClientX;
            if (Math.abs(dx) > 3) moved = true;
            if (!moved) return;
            suppressNextClickRef.current = true;
            const deltaSec = dx / pxPerSec;

            if (mode === 'trimStart') {
              let nextStart = initialStartSec + deltaSec;
              if (snapToBeat && targetSeg.bpm) {
                const anchor = getTrackAnalysis(targetSeg.track.id)?.cueSec ?? 0;
                nextStart = snapToBeatGrid(nextStart, targetSeg.bpm, 1, anchor);
              }
              nextStart = Math.max(0, Math.min(initialEndSec - 2, nextStart));
              latestPreview = {
                trackId: targetSeg.track.id,
                mode,
                trimStartSec: Number(nextStart.toFixed(2)),
                trimEndSec: initialEdit.trimEndSec,
                mixOffsetSec: initialOffsetSec,
                label: `IN ${formatTrimTime(nextStart)}`,
              };
            } else if (mode === 'trimEnd') {
              let nextEnd = initialEndSec + deltaSec;
              if (snapToBeat && targetSeg.bpm) {
                const anchor = getTrackAnalysis(targetSeg.track.id)?.cueSec ?? 0;
                nextEnd = snapToBeatGrid(nextEnd, targetSeg.bpm, 1, anchor);
              }
              nextEnd = Math.max(initialStartSec + 2, Math.min(targetSeg.fullDurationSec, nextEnd));
              const resolvedEnd = nextEnd >= targetSeg.fullDurationSec - 0.15 ? null : Number(nextEnd.toFixed(2));
              latestPreview = {
                trackId: targetSeg.track.id,
                mode,
                trimStartSec: initialStartSec,
                trimEndSec: resolvedEnd,
                mixOffsetSec: initialOffsetSec,
                label: `OUT ${formatTrimTime(nextEnd)}`,
              };
            } else {
              let nextOffset = initialOffsetSec + deltaSec;
              if (snapToBeat && targetSeg.bpm) {
                const prevAnchor = prevSeg ? getTrackAnalysis(prevSeg.track.id)?.cueSec ?? 0 : 0;
                const targetStart = targetSeg.baseStartSec + nextOffset;
                const snappedStart = snapToBeatGrid(
                  targetStart,
                  prevSeg?.bpm ?? targetSeg.bpm,
                  1,
                  (prevSeg?.startSec ?? 0) + prevAnchor
                );
                nextOffset = snappedStart - targetSeg.baseStartSec;
              }
              const minStart = prevSeg ? prevSeg.startSec + Math.min(0.5, prevSeg.durationSec * 0.1) : 0;
              const maxStart = prevSeg ? prevSeg.endSec + 32 : 0;
              const clampedStart = Math.max(minStart, Math.min(maxStart, targetSeg.baseStartSec + nextOffset));
              nextOffset = Number((clampedStart - targetSeg.baseStartSec).toFixed(1));
              const overlapNow = prevSeg ? prevSeg.endSec - clampedStart : 0;
              latestPreview = {
                trackId: targetSeg.track.id,
                mode,
                trimStartSec: initialStartSec,
                trimEndSec: initialEdit.trimEndSec,
                mixOffsetSec: nextOffset,
                label:
                  overlapNow >= 0.05
                    ? `MIX ${overlapNow.toFixed(1)}s`
                    : overlapNow <= -0.05
                      ? `GAP +${Math.abs(overlapNow).toFixed(1)}s`
                      : 'PEGADO 0.0s',
              };
            }
            setLiveDragPreview(latestPreview);
          };

          const onEndClip = () => {
            draggingClipRef.current = false;
            release();
            document.body.classList.remove('select-none', 'cursor-grabbing', 'cursor-ew-resize');
            window.removeEventListener('pointermove', onMoveClip);
            window.removeEventListener('pointerup', onEndClip);
            window.removeEventListener('pointercancel', onEndClip);
            setLiveDragPreview(null);

            if (moved && latestPreview) {
              if (latestPreview.mode === 'offset') {
                commitTrackEdit(targetSeg.track.id, (prev) =>
                  setMixOffset(prev, latestPreview!.mixOffsetSec)
                );
              } else {
                commitTrackEdit(targetSeg.track.id, (prev) =>
                  setTrim(
                    prev,
                    latestPreview!.trimStartSec,
                    latestPreview!.trimEndSec,
                    targetSeg.fullDurationSec
                  )
                );
              }
            }
          };

          window.addEventListener('pointermove', onMoveClip);
          window.addEventListener('pointerup', onEndClip);
          window.addEventListener('pointercancel', onEndClip);
          return;
        }
      }

      // 3) Lane space -> pan timeline viewport horizontally (forward & backward)
      panRef.current = {
        startX: e.clientX,
        startScrollLeft: scroller.scrollLeft,
        moved: false,
      };
      setIsPanning(true);
      capture();
      document.body.classList.add('select-none', 'cursor-grabbing');

      const onMove = (ev: PointerEvent) => {
        if (!panRef.current) return;
        const dx = ev.clientX - panRef.current.startX;
        if (Math.abs(dx) > 4) {
          panRef.current.moved = true;
          if (autoFollow) setAutoFollow(false);
        }
        if (panRef.current.moved) {
          const maxScroll = Math.max(0, scroller.scrollWidth - scroller.clientWidth);
          const nextScroll = Math.max(
            0,
            Math.min(maxScroll, panRef.current.startScrollLeft - dx)
          );
          scroller.scrollLeft = nextScroll;
          setScrollLeftPx(nextScroll);
        }
      };

      const onEnd = () => {
        if (panRef.current?.moved) {
          suppressNextClickRef.current = true;
        }
        panRef.current = null;
        setIsPanning(false);
        release();
        document.body.classList.remove('select-none', 'cursor-grabbing');
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onEnd);
        window.removeEventListener('pointercancel', onEnd);
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onEnd);
      window.addEventListener('pointercancel', onEnd);
    },
    [
      autoFollow,
      commitTrackEdit,
      currentTimeSec,
      pxPerSec,
      seekToTimelineSec,
      segments,
      snapToBeat,
      totalMixSec,
      trackEdits,
    ]
  );

  // Double-click clip edge to reset IN/OUT trim, or clip header to reset overlap offset
  const handleCanvasDoubleClick = useCallback(
    (e: React.MouseEvent<HTMLCanvasElement>) => {
      const scroller = timelineScrollRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      const clickX = e.clientX - rect.left + (scroller ? scroller.scrollLeft : scrollLeftPx);
      const clickY = e.clientY - rect.top;
      const clickedLane: 0 | 1 | null =
        clickY < RULER_HEIGHT
          ? null
          : clickY < RULER_HEIGHT + LANE_HEIGHT
            ? 0
            : clickY >= RULER_HEIGHT + LANE_HEIGHT + LANE_GAP
              ? 1
              : null;
      if (clickedLane === null) return;
      const laneTop =
        clickedLane === 0 ? RULER_HEIGHT + 3 : RULER_HEIGHT + LANE_HEIGHT + LANE_GAP + 3;
      const laneSegments = segments.filter((s) => s.lane === clickedLane);

      for (const seg of laneSegments) {
        const x1 = seg.startSec * pxPerSec;
        const x2 = seg.endSec * pxPerSec;
        if (Math.abs(clickX - x1) <= 10 || Math.abs(clickX - x2) <= 10) {
          commitTrackEdit(seg.track.id, (prev) => resetTrim(prev));
          return;
        }
        if (seg.index > 0 && clickX >= x1 + 10 && clickX <= x2 - 10 && clickY >= laneTop && clickY <= laneTop + 21) {
          commitTrackEdit(seg.track.id, (prev) => setMixOffset(prev, 0));
          return;
        }
      }
    },
    [commitTrackEdit, pxPerSec, scrollLeftPx, segments]
  );

  // Exact click-to-seek on the timeline using live scroller.scrollLeft (never stale!)
  const handleCanvasClick = useCallback(
    async (e: React.MouseEvent<HTMLCanvasElement>) => {
      if (draggingPlayheadRef.current) {
        return;
      }
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      const scroller = timelineScrollRef.current;
      const rect = e.currentTarget.getBoundingClientRect();
      const liveScrollLeft = scroller ? scroller.scrollLeft : scrollLeftPx;
      const clickX = e.clientX - rect.left + liveScrollLeft;
      const clickY = e.clientY - rect.top;
      const clickSec = clickX / pxPerSec;
      const clickedLane: 0 | 1 | null =
        clickY < RULER_HEIGHT
          ? null
          : clickY < RULER_HEIGHT + LANE_HEIGHT
            ? 0
            : clickY >= RULER_HEIGHT + LANE_HEIGHT + LANE_GAP
              ? 1
              : null;

      // Blank lane area or gap NEVER triggers seek, play, or track switch
      if (clickedLane === null) return;
      const target = segments.find(
        (s) => s.lane === clickedLane && clickSec >= s.startSec && clickSec <= s.endSec
      );
      if (!target) return;

      // Recognize Hot Cue or Split marker clicks directly for exact jump precision
      const hit = resolveTimelineHoverTarget({
        pointerX: clickX,
        pointerY: clickY,
        pxPerSec,
        currentTimeSec,
        rulerHeight: RULER_HEIGHT,
        laneHeight: LANE_HEIGHT,
        laneGap: LANE_GAP,
        segments: hitSegments,
        editsByTrackId: effectiveEdits,
      });

      // While playing, block accidental jumps from Deck A to Deck B on stray clicks
      if (isPlayingActiveSeg && activeLocalTrackId && target.track.id !== activeLocalTrackId) {
        return;
      }

      setSelectedIndex(target.index);

      const exactTrackSec =
        (hit.kind === 'cue' || hit.kind === 'split') &&
        hit.segment?.trackId === target.track.id &&
        hit.trackTimeSec !== undefined
          ? hit.trackTimeSec
          : Math.min(target.trimEndSec - 0.05, target.trimStartSec + (clickSec - target.startSec));

      const offsetMs = Math.max(0, Math.round(exactTrackSec * 1000));
      if (activeLocalTrackId === target.track.id) {
        lastTrimAdvanceIdRef.current = null;
        void seek(offsetMs);
      } else if (!isPlayingActiveSeg) {
        lastTrimAdvanceIdRef.current = null;
        await playLocalTracks(orderedTracks, target.track.id, offsetMs / 1000);
      }
    },
    [
      activeLocalTrackId,
      currentTimeSec,
      effectiveEdits,
      hitSegments,
      isPlayingActiveSeg,
      orderedTracks,
      playLocalTracks,
      pxPerSec,
      scrollLeftPx,
      seek,
      segments,
    ]
  );

  // Enforce active track Beat Loop and Auto-Normalize gain live (no trim/mute/fade cuts)
  const activeEdit = useMemo(
    () => (activeSegment ? getTrackEdit(trackEdits, activeSegment.track.id) : getTrackEdit({}, '')),
    [activeSegment, trackEdits]
  );

  const activeSegTrackId = activeSegment?.track.id ?? null;
  const nextSegTrackId = nextSegment?.track.id ?? null;
  const nextSegTrimStartSec = nextSegment?.trimStartSec ?? 0;

  useEffect(() => {
    if (!activeSegTrackId) {
      audioFxEngine.setAutoNormalizeFactor(1);
      audioFxEngine.setRegionMuted(false);
      return;
    }
    const wf = getCachedWaveform(activeSegTrackId);
    audioFxEngine.setAutoNormalizeFactor(computeAutoNormalizeGain(wf?.peaks));
  }, [activeSegTrackId, waveformTick]);

  // Preload next track on standby Deck A/B ahead of time for zero-gap crossfades
  useEffect(() => {
    if (!nextSegTrackId || orderedTracks.length < 2) return;
    if (activeLocalTrackId && nextSegTrackId === activeLocalTrackId) return;
    preloadNextTrack(nextSegTrackId, nextSegTrimStartSec);
  }, [activeLocalTrackId, nextSegTrackId, nextSegTrimStartSec, orderedTracks.length, preloadNextTrack]);

  // Trigger smooth equal-power crossfade automatically at overlap point or trim exit, and enforce mute regions live
  useEffect(() => {
    audioFxEngine.setEnvelopeGain(1);
    if (!isPlayingActiveSeg || !activeSegment) {
      audioFxEngine.setRegionMuted(false);
      return;
    }

    const realWithinTrackSec = Math.min(
      activeSegment.fullDurationSec,
      Math.max(0, progressMs / 1000)
    );
    audioFxEngine.setRegionMuted(isTimeInMutedRegion(activeEdit, realWithinTrackSec));
    const now = performance.now();

    // 1) Overlap-aware auto crossfade & trim-exit transition into the preloaded standby deck
    if (nextSegment && nextSegment.track.id !== activeSegment.track.id) {
      const shouldAdvance = shouldTriggerAutoCrossfade({
        currentTrackSec: realWithinTrackSec,
        effectiveExitSec: activeSegment.trimEndSec,
        overlapOutSec: activeSegment.overlapOutSec,
        transitionMode,
        trimStartSec: activeSegment.trimStartSec,
        autoTriggerAtSec: activeSegment.autoTriggerAtSec,
        alreadyAdvancing:
          isCrossfading ||
          (lastTrimAdvanceIdRef.current === activeSegment.track.id &&
            now - lastTrimAdvanceAtRef.current < 1500),
      });
      if (shouldAdvance) {
        lastTrimAdvanceIdRef.current = activeSegment.track.id;
        lastTrimAdvanceAtRef.current = now;
        const fadeOverride =
          activeSegment.overlapOutSec > 0.05
            ? activeSegment.overlapOutSec
            : transitionMode === 'auto'
              ? effectiveFadeSec
              : 0;
        requestAutoAdvance(activeSegment.track.id, {
          startOffsetSec: nextSegment.trimStartSec,
          crossfadeOverrideSec: fadeOverride,
          forceMix: activeSegment.overlapOutSec > 0.05 || (transitionMode === 'auto' && effectiveFadeSec > 0.05),
        });
        return;
      }
    }

    // 2) Real-time Beat Loop wrap-around (guarded against invalid ranges & synchronous seek loops)
    if (
      activeEdit.loopEnabled &&
      activeEdit.loopStartSec !== null &&
      activeEdit.loopEndSec !== null &&
      activeEdit.loopEndSec > activeEdit.loopStartSec + 0.25 &&
      realWithinTrackSec >= activeEdit.loopEndSec &&
      now - lastLoopSeekAtRef.current > 250
    ) {
      lastLoopSeekAtRef.current = now;
      void seek(Math.round(activeEdit.loopStartSec * 1000));
    }
  }, [
    activeEdit,
    activeSegment,
    effectiveFadeSec,
    isCrossfading,
    isPlayingActiveSeg,
    nextSegment,
    progressMs,
    requestAutoAdvance,
    seek,
    transitionMode,
  ]);

  useEffect(() => {
    return () => {
      audioFxEngine.setRegionMuted(false);
      audioFxEngine.setEnvelopeGain(1);
    };
  }, []);

  // Reorder tracks inside the Automix list (Undo/Redo tracked)
  const moveTrack = (fromIdx: number, toIdx: number) => {
    if (toIdx < 0 || toIdx >= orderedTracks.length) return;
    commitOrderChange((prev) => {
      const nextArr = [...prev];
      const [moved] = nextArr.splice(fromIdx, 1);
      nextArr.splice(toIdx, 0, moved);
      return nextArr;
    });
    if (selectedIndex === fromIdx) setSelectedIndex(toIdx);
  };

  const removeTrack = (idx: number) => {
    if (orderedTracks.length <= 1) return;
    commitOrderChange((prev) => prev.filter((_, i) => i !== idx));
    setSelectedIndex((s) => Math.max(0, Math.min(s, orderedTracks.length - 2)));
  };

  const handleRestoreOrder = () => {
    commitOrderChange(() => sourceTracks.map((t) => t.id));
    setSelectedIndex(0);
    notify(
      isEs ? 'Orden original de pistas restaurado.' : 'Original track order restored.',
      'success'
    );
  };

  const handleHarmonicSort = () => {
    if (orderedTracks.length < 2) return;
    const sorted = sortTracksHarmonically(
      orderedTracks,
      orderedTracks[selectedIndex]?.id || orderedTracks[0]?.id,
      (id) => getTrackAnalysis(id)
    );
    commitOrderChange(() => sorted.map((t) => t.id));
    setSelectedIndex(0);
    notify(
      isEs
        ? 'Automix ordenado armónicamente por tonalidad Camelot y BPM.'
        : 'Automix sorted harmonically by Camelot key and BPM.',
      'success'
    );
  };

  const handleFlowSort = (mode: MixFlowMode) => {
    if (orderedTracks.length < 2) return;
    const sorted = sortTracksByFlowMode(
      orderedTracks,
      mode,
      orderedTracks[selectedIndex]?.id || orderedTracks[0]?.id,
      (id) => getTrackAnalysis(id)
    );
    commitOrderChange(() => sorted.map((t) => t.id));
    setSelectedIndex(0);
    const labelEs: Record<MixFlowMode, string> = {
      harmonic: 'orden armónico',
      warmup: 'subida progresiva de energía',
      peak: 'arco de fiesta (pico)',
      cooldown: 'bajada suave de energía',
    };
    const labelEn: Record<MixFlowMode, string> = {
      harmonic: 'harmonic order',
      warmup: 'warm-up energy build',
      peak: 'peak energy arc',
      cooldown: 'cool-down flow',
    };
    notify(
      isEs ? `Automix organizado por ${labelEs[mode]}.` : `Automix sorted for ${labelEn[mode]}.`,
      'success'
    );
  };

  const handleAutoCues = () => {
    if (!activeSegment) return;
    const wf = getCachedWaveform(activeSegment.track.id);
    const smart = computeSmartCuePoints(
      wf?.peaks,
      activeSegment.fullDurationSec,
      activeSegment.bpm
    );
    if (!smart) {
      notify(
        isEs
          ? 'No se pudo analizar la forma de onda de esta pista.'
          : 'Could not analyze waveform for this track.',
        'info'
      );
      return;
    }
    commitTrackEdit(activeSegment.track.id, (prev) => {
      let next = setCuePoint(prev, 'IN', smart.inSec, activeSegment.fullDurationSec);
      next = setCuePoint(next, 'DROP', smart.dropSec, activeSegment.fullDurationSec);
      next = setCuePoint(next, 'OUT', smart.outSec, activeSegment.fullDurationSec);
      return next;
    });
    notify(
      isEs
        ? `Auto-Cues colocados: IN ${formatTrimTime(smart.inSec)} · DROP ${formatTrimTime(smart.dropSec)} · OUT ${formatTrimTime(smart.outSec)}.`
        : `Auto-Cues set: IN ${formatTrimTime(smart.inSec)} · DROP ${formatTrimTime(smart.dropSec)} · OUT ${formatTrimTime(smart.outSec)}.`,
      'success'
    );
  };

  const handleApplyBpmSync = () => {
    const sync = activeTransition?.bpmSync;
    if (!sync) return;
    handleChangeSpeed(sync.speed);
    notify(
      isEs
        ? `BPM sincronizado: ${sync.speed.toFixed(2)}× (${sync.sourceBpm}→${sync.matchedTargetBpm} BPM${sync.octaveMatched ? ', ×2/÷2' : ''}).`
        : `BPM synced: ${sync.speed.toFixed(2)}× (${sync.sourceBpm}→${sync.matchedTargetBpm} BPM${sync.octaveMatched ? ', ×2/÷2' : ''}).`,
      sync.inSafeRange ? 'success' : 'info'
    );
  };

  const handleTrimIn = useCallback(() => {
    if (!activeSegment) return;
    const anchor = getTrackAnalysis(activeSegment.track.id)?.cueSec ?? 0;
    const t =
      snapToBeat && activeSegment.bpm
        ? snapToBeatGrid(withinTrackSec, activeSegment.bpm, 1, anchor)
        : withinTrackSec;
    commitTrackEdit(activeSegment.track.id, (prev) =>
      setTrim(prev, t, prev.trimEndSec, activeSegment.fullDurationSec)
    );
  }, [activeSegment, commitTrackEdit, getTrackAnalysis, snapToBeat, withinTrackSec]);

  const handleTrimOut = useCallback(() => {
    if (!activeSegment) return;
    const anchor = getTrackAnalysis(activeSegment.track.id)?.cueSec ?? 0;
    const t =
      snapToBeat && activeSegment.bpm
        ? snapToBeatGrid(withinTrackSec, activeSegment.bpm, 1, anchor)
        : withinTrackSec;
    commitTrackEdit(activeSegment.track.id, (prev) =>
      setTrim(prev, prev.trimStartSec, t, activeSegment.fullDurationSec)
    );
  }, [activeSegment, commitTrackEdit, getTrackAnalysis, snapToBeat, withinTrackSec]);

  const handleResetTrim = useCallback(() => {
    if (!activeSegment) return;
    commitTrackEdit(activeSegment.track.id, (prev) => resetTrim(prev));
  }, [activeSegment, commitTrackEdit]);

  const handleSplitAtPlayhead = useCallback(() => {
    if (!activeSegment) return;
    const anchor = getTrackAnalysis(activeSegment.track.id)?.cueSec ?? 0;
    const t =
      snapToBeat && activeSegment.bpm
        ? snapToBeatGrid(withinTrackSec, activeSegment.bpm, 1, anchor)
        : withinTrackSec;
    commitTrackEdit(activeSegment.track.id, (prev) =>
      addSplitPoint(prev, t, activeSegment.fullDurationSec)
    );
    notify(
      isEs
        ? `División agregada en ${formatTimecode(t)}.`
        : `Split marker added at ${formatTimecode(t)}.`,
      'info'
    );
  }, [activeSegment, commitTrackEdit, getTrackAnalysis, isEs, notify, snapToBeat, withinTrackSec]);

  const handleRemoveSplit = useCallback(
    (timeSec: number) => {
      if (!activeSegment) return;
      commitTrackEdit(activeSegment.track.id, (prev) => removeSplitPoint(prev, timeSec));
    },
    [activeSegment, commitTrackEdit]
  );

  const handleToggleMuteRegion = useCallback(() => {
    if (!activeSegment) return;
    const currentlyMuted = isTimeInMutedRegion(activeEdit, withinTrackSec);
    commitTrackEdit(activeSegment.track.id, (prev) =>
      toggleMutedRegionAt(prev, withinTrackSec, activeSegment.fullDurationSec)
    );
    notify(
      currentlyMuted
        ? isEs
          ? 'Tramo reactivado.'
          : 'Slice unmuted.'
        : isEs
          ? 'Tramo silenciado.'
          : 'Slice muted.',
      'info'
    );
  }, [activeEdit, activeSegment, commitTrackEdit, isEs, notify, withinTrackSec]);

  // Offline WAV Mix Export with memory estimate warning & header verification
  const runWavExport = async () => {
    setPendingWavWarning(null);
    setWavOptionsOpen(false);
    const controller = new AbortController();
    exportAbortRef.current = controller;
    setExporting(true);
    setExportPct(0);

    try {
      const result = await exportAutomixToWavDetailed({
        tracks: orderedTracks,
        edits: trackEdits,
        crossfadeSeconds: effectiveFadeSec,
        fx,
        deckFx,
        crossfaderPosition,
        bitDepth: wavBitDepth,
        sampleRate: wavSampleRate,
        onProgress: (pct) => setExportPct(pct),
        signal: controller.signal,
      });
      const safeName = (title || 'automix')
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 40) || 'automix';
      triggerBlobDownload(result.blob, `${safeName}.wav`);
      const sizeMb = (result.blob.size / (1024 * 1024)).toFixed(1);
      const durLabel = formatTimecode(result.durationSec, result.durationSec >= 3600);
      const bitLabel = result.bitDepth === 32 ? '32-bit float' : `${result.bitDepth}-bit`;
      const srLabel = `${(result.sampleRate / 1000).toFixed(result.sampleRate === 44100 ? 1 : 0)} kHz`;
      const clipText =
        result.clippedSamples === 0
          ? isEs ? 'sin clipping' : 'no clipping'
          : isEs ? `${result.clippedSamples} picos` : `${result.clippedSamples} clips`;
      notify(
        isEs
          ? `WAV verificado (${bitLabel} / ${srLabel}): ${durLabel} · ${sizeMb} MB · pico ${result.peakDb} dB (${clipText}).`
          : `Verified WAV (${bitLabel} / ${srLabel}): ${durLabel} · ${sizeMb} MB · peak ${result.peakDb} dB (${clipText}).`,
        'success'
      );
    } catch (err) {
      if ((err as DOMException)?.name !== 'AbortError') {
        const detail = err instanceof Error ? err.message : '';
        notify(
          isEs
            ? `No se pudo exportar la mezcla en WAV${detail ? `: ${detail}` : '.'}`
            : `Could not export the WAV mix${detail ? `: ${detail}` : '.'}`,
          'error'
        );
      }
    } finally {
      exportAbortRef.current = null;
      setExporting(false);
      setExportPct(0);
    }
  };

  const handleExportWav = async (skipWarning = false) => {
    if (exporting) {
      exportAbortRef.current?.abort();
      return;
    }
    if (orderedTracks.length === 0) return;
    if (!skipWarning) {
      const speed = !fx.bypass && fx.speed > 0 ? fx.speed : 1;
      const rawTimelineSec = segments.reduce((m, s) => Math.max(m, s.endSec), 0);
      const rawEstSec = rawTimelineSec / speed;
      const mem = estimateWavExportMemory(rawEstSec, 12, wavSampleRate, wavBitDepth);
      if (mem.exceedsSafeMemory || mem.isLongMix) {
        setPendingWavWarning({
          estimatedMb: mem.totalEstimatedMb,
          durationMin: Number((rawEstSec / 60).toFixed(1)),
          cappedMin: Number((mem.cappedDurationSec / 60).toFixed(1)),
        });
        return;
      }
    }
    await runWavExport();
  };

  const focusDeckLane = useCallback(
    (target: 'A' | 'B' | 'M') => {
      setPflLane(target);
      const scroller = timelineScrollRef.current;
      if (!scroller || segments.length === 0) return;
      let targetX = scroller.scrollLeft;
      if (target === 'A' && activeSegment) {
        targetX = Math.max(0, activeSegment.startSec * pxPerSec - 28);
      } else if (target === 'B' && nextSegment) {
        targetX = Math.max(0, nextSegment.startSec * pxPerSec - 28);
      } else if (target === 'M' && activeSegment && nextSegment) {
        const bridgeCenterSec = (activeSegment.endSec + nextSegment.startSec) * 0.5;
        targetX = Math.max(0, bridgeCenterSec * pxPerSec - scroller.clientWidth * 0.5);
      } else if (activeSegment) {
        targetX = Math.max(0, activeSegment.startSec * pxPerSec - 28);
      }
      scroller.scrollTo({ left: targetX, behavior: 'smooth' });
    },
    [activeSegment, nextSegment, pxPerSec, segments.length]
  );

  const handleEmptyUploadFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (files.length === 0) return;
    await uploadLocalAudio(files, { sortByArtistAndOrder: true });
  };

  // Editor Keyboard Shortcuts:
  // Ctrl/Cmd+S Save, Ctrl/Cmd+Z Undo, Ctrl/Cmd+Y/Shift+Z Redo, Space Play/Pause
  // ArrowLeft/Right ±2s seek, I/O Trim IN/OUT, S Split, M Mute region, B Snap, F Follow, [ ] Zoom, 1-7 Hot Cues
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      const lowerKey = e.key.toLowerCase();

      if ((e.ctrlKey || e.metaKey) && lowerKey === 's') {
        e.preventDefault();
        handleSaveMix();
      } else if ((e.ctrlKey || e.metaKey) && lowerKey === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && lowerKey === 'y') {
        e.preventDefault();
        handleRedo();
      } else if (e.code === 'Space') {
        e.preventDefault();
        void togglePlay();
      } else if (e.key === 'ArrowLeft' && activeSegment) {
        e.preventDefault();
        lastTrimAdvanceIdRef.current = null;
        const safeFloorSec = resolveRewindStartSec(
          activeSegment.trimStartSec,
          activeSegment.fullDurationSec
        );
        void seek(Math.max(Math.round(safeFloorSec * 1000), Math.round((withinTrackSec - 2) * 1000)));
      } else if (e.key === 'ArrowRight' && activeSegment) {
        e.preventDefault();
        void seek(Math.min(Math.round(activeSegment.fullDurationSec * 1000), Math.round((withinTrackSec + 2) * 1000)));
      } else if (lowerKey === 'i' && activeSegment && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleTrimIn();
      } else if (lowerKey === 'o' && activeSegment && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleTrimOut();
      } else if (lowerKey === 's' && activeSegment && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleSplitAtPlayhead();
      } else if (lowerKey === 'm' && activeSegment && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        handleToggleMuteRegion();
      } else if (lowerKey === 'b' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setSnapToBeat((prev) => !prev);
      } else if (lowerKey === 'f' && !e.ctrlKey && !e.metaKey) {
        e.preventDefault();
        setAutoFollow((prev) => !prev);
      } else if (e.key === '[') {
        e.preventDefault();
        handleZoomStep(-1);
      } else if (e.key === ']') {
        e.preventDefault();
        handleZoomStep(1);
      } else if (/^[1-7]$/.test(e.key) && activeSegment && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const label = CUE_LABELS[Number(e.key) - 1];
        if (!label) return;
        const existing = getTrackEdit(trackEdits, activeSegment.track.id).cues.find((c) => c.label === label);
        e.preventDefault();
        if (existing) {
          if (activeLocalTrackId === activeSegment.track.id) {
            void seek(Math.round(existing.timeSec * 1000));
          } else {
            void playLocalTracks(orderedTracks, activeSegment.track.id).then(() =>
              seek(Math.round(existing.timeSec * 1000))
            );
          }
        } else {
          const anchor = getTrackAnalysis(activeSegment.track.id)?.cueSec ?? 0;
          const t = snapToBeat && activeSegment.bpm ? snapToBeatGrid(withinTrackSec, activeSegment.bpm, 1, anchor) : withinTrackSec;
          commitTrackEdit(activeSegment.track.id, (prev) => setCuePoint(prev, label, t, activeSegment.fullDurationSec));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [
    activeLocalTrackId,
    activeSegment,
    commitTrackEdit,
    getTrackAnalysis,
    handleRedo,
    handleSaveMix,
    handleSplitAtPlayhead,
    handleToggleMuteRegion,
    handleTrimIn,
    handleTrimOut,
    handleUndo,
    handleZoomStep,
    orderedTracks,
    playLocalTracks,
    seek,
    snapToBeat,
    togglePlay,
    trackEdits,
    withinTrackSec,
  ]);

  const handlePlayMix = () => {
    if (orderedTracks.length === 0) return;
    const currentInList = orderedTracks.find((t) => t.id === activeLocalTrackId);
    if (currentInList) {
      void togglePlay();
    } else {
      const targetSeg = segments[selectedIndex] || segments[0];
      if (!targetSeg) return;
      void playLocalTracks(orderedTracks, targetSeg.track.id, targetSeg.trimStartSec);
    }
  };

  const handleManualMixNow = () => {
    if (!nextSegment || orderedTracks.length < 2) return;
    lastTrimAdvanceIdRef.current = activeSegment?.track.id || null;
    lastTrimAdvanceAtRef.current = performance.now();
    const fadeSec =
      nextSegment.overlapInSec > 0.05
        ? nextSegment.overlapInSec
        : Math.max(2, effectiveFadeSec || 4);
    if (activeLocalTrackId && orderedTracks.some((t) => t.id === activeLocalTrackId)) {
      syncPlaybackOrder(orderedTracks);
      triggerManualTransition({
        startOffsetSec: nextSegment.trimStartSec,
        crossfadeOverrideSec: fadeSec,
      });
    } else {
      void playLocalTracks(orderedTracks, nextSegment.track.id, nextSegment.trimStartSec);
    }
  };

  const handlePrevTrack = () => {
    if (orderedTracks.length === 0) return;
    lastTrimAdvanceIdRef.current = null;
    if (activeLocalTrackId && orderedTracks.some((t) => t.id === activeLocalTrackId)) {
      syncPlaybackOrder(orderedTracks);
      void previous();
    } else {
      const prevIdx = (selectedIndex - 1 + orderedTracks.length) % orderedTracks.length;
      setSelectedIndex(prevIdx);
      void playLocalTracks(orderedTracks, orderedTracks[prevIdx].id);
    }
  };

  const handleSkipTransition = () => {
    if (orderedTracks.length === 0) return;
    lastTrimAdvanceIdRef.current = null;
    if (activeLocalTrackId && orderedTracks.some((t) => t.id === activeLocalTrackId)) {
      syncPlaybackOrder(orderedTracks);
      void next();
    } else {
      const nextIdx = (selectedIndex + 1) % orderedTracks.length;
      setSelectedIndex(nextIdx);
      void playLocalTracks(orderedTracks, orderedTracks[nextIdx].id);
    }
  };

  const overviewPct =
    totalMixSec > 0 ? Math.max(0, Math.min(100, (currentTimeSec / totalMixSec) * 100)) : 0;

  const promotedSet = useMemo(
    () => new Set<AutomixToolbarActionId>(promotedToolbarActions || []),
    [promotedToolbarActions]
  );

  if (toolbarBridgeRef) {
    toolbarBridgeRef.current = {
      toggleSnap: () => setSnapToBeat((prev) => !prev),
      toggleFollow: () => {
        initialCenteredRef.current = false;
        setAutoFollow((prev) => !prev);
      },
      undo: handleUndo,
      redo: handleRedo,
      harmonicSort: handleHarmonicSort,
      saveMix: handleSaveMix,
      exportWav: () => void handleExportWav(),
      playPause: handlePlayMix,
      prevTrack: handlePrevTrack,
      nextTrack: handleSkipTransition,
      seekTrackFraction: (ratio: number) => {
        const clamped = Math.max(0, Math.min(1, Number.isFinite(ratio) ? ratio : 0));
        if (!activeSegment) return;
        const targetTrackSec =
          activeSegment.trimStartSec + clamped * activeSegment.durationSec;
        if (activeLocalTrackId === activeSegment.track.id) {
          lastTrimAdvanceIdRef.current = null;
          void seek(Math.round(targetTrackSec * 1000));
        } else {
          lastTrimAdvanceIdRef.current = null;
          void playLocalTracks(orderedTracks, activeSegment.track.id, targetTrackSec);
        }
      },
      mixNow: handleManualMixNow,
    };
  }

  const toolbarActiveTrackName = activeSegment?.track.name ?? null;
  const toolbarActiveTrackArtist = activeSegment?.track.artist ?? null;
  const toolbarActiveLane = activeSegment?.lane ?? null;
  const toolbarActiveBpm = activeSegment?.bpm ? Number(activeSegment.bpm.toFixed(1)) : null;
  const toolbarActiveCamelot = activeSegment?.camelot ?? null;
  const toolbarMixOutRemainingSec = Math.round(rhythm.mixOutRemaining);
  const toolbarTrackTrimStartSec = activeSegment?.trimStartSec ?? 0;
  const toolbarTrackDurationSec = activeSegment?.durationSec ?? 0;
  const toolbarNextTrackName = nextSegment?.track.name ?? null;
  const toolbarCanSkip = orderedTracks.length >= 2;
  const toolbarCanMixNow = Boolean(nextSegment && orderedTracks.length >= 2);

  useEffect(() => {
    if (!onToolbarStateChange) return;
    onToolbarStateChange({
      snapToBeat,
      autoFollow,
      canUndo: history.past.length > 0,
      canRedo: history.future.length > 0,
      canSort: orderedTracks.length >= 2,
      canSave: orderedTracks.length > 0,
      exporting,
      exportPct,
      isPlayingActive: isPlayingActiveSeg,
      activeTrackName: toolbarActiveTrackName,
      activeTrackArtist: toolbarActiveTrackArtist,
      activeLane: toolbarActiveLane,
      activeBpm: toolbarActiveBpm,
      activeCamelot: toolbarActiveCamelot,
      inMixZone: rhythm.inMixZone,
      isCrossfading,
      mixOutRemainingSec: toolbarMixOutRemainingSec,
      trackTrimStartSec: toolbarTrackTrimStartSec,
      trackDurationSec: toolbarTrackDurationSec,
      nextTrackName: toolbarNextTrackName,
      canSkip: toolbarCanSkip,
      canMixNow: toolbarCanMixNow,
    });
  }, [
    autoFollow,
    exportPct,
    exporting,
    history.future.length,
    history.past.length,
    isCrossfading,
    isPlayingActiveSeg,
    onToolbarStateChange,
    orderedTracks.length,
    rhythm.inMixZone,
    snapToBeat,
    toolbarActiveBpm,
    toolbarActiveCamelot,
    toolbarActiveLane,
    toolbarActiveTrackArtist,
    toolbarActiveTrackName,
    toolbarCanMixNow,
    toolbarCanSkip,
    toolbarMixOutRemainingSec,
    toolbarNextTrackName,
    toolbarTrackDurationSec,
    toolbarTrackTrimStartSec,
  ]);

  return (
    <div
      className={`bg-[#10131a] border-y border-white/[0.08] overflow-hidden ${className}`}
    >
      {/* 1. Top Title Bar */}
      <div className="min-h-11 py-1.5 px-3 sm:px-4 bg-[#0d1016] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-white truncate">
            {title || (isEs ? 'Editor para el Automix' : 'Automix Editor')}
          </span>
          <span className="hidden sm:inline text-[10px] font-mono text-[#a3a8b3] tabular-nums shrink-0 whitespace-nowrap">
            · {segments.length} {isEs ? 'pistas' : 'tracks'}
          </span>
          {rhythm.inMixZone && (
            <span className="hidden md:inline text-[10px] font-bold text-[#93c5fd] uppercase tracking-wider shrink-0 whitespace-nowrap">
              · {isEs ? 'En mezcla' : 'Mixing'}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 min-w-0">
          <button
            type="button"
            onClick={() => setShowDeckSpectrum((v) => !v)}
            aria-pressed={showDeckSpectrum}
            title={isEs ? 'Mostrar u ocultar visualizador espectral A/B' : 'Toggle Deck A/B spectral visualizer'}
            className={`h-7 px-2.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
              showDeckSpectrum
                ? 'bg-[#38bdf8]/20 text-[#7dd3fc]'
                : 'bg-white/[0.06] hover:bg-white/[0.14] text-[#9ea4b2]'
            }`}
          >
            <Activity className="w-3 h-3" />
            <span className="hidden md:inline">{isEs ? 'Espectro' : 'Spectral'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowFxPanel((v) => !v)}
            aria-pressed={showFxPanel}
            title={isEs ? 'Mostrar u ocultar panel FX, Cues y SFX' : 'Toggle FX, Cues & SFX rack'}
            className={`h-7 px-2.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
              showFxPanel
                ? 'bg-[#ff6b00]/20 text-[#ff9d52]'
                : 'bg-white/[0.06] hover:bg-white/[0.14] text-[#9ea4b2]'
            }`}
          >
            <SlidersHorizontal className="w-3 h-3" />
            <span className="hidden md:inline">FX</span>
          </button>

          {!promotedSet.has('snap') && (
            <button
              type="button"
              onClick={() => setSnapToBeat((prev) => !prev)}
              aria-pressed={snapToBeat}
              title={isEs ? 'Ajuste magnético al beat BPM (B)' : 'Snap edits to BPM beat grid (B)'}
              className={`h-7 px-2.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                snapToBeat
                  ? 'bg-[#ff6b00]/20 text-[#ff9d52]'
                  : 'bg-white/[0.06] hover:bg-white/[0.14] text-[#9ea4b2]'
              }`}
            >
              <Magnet className="w-3 h-3" />
              <span className="hidden md:inline">SNAP</span>
            </button>
          )}

          {!promotedSet.has('follow') && (
            <button
              type="button"
              onClick={() => setAutoFollow((prev) => !prev)}
              aria-pressed={autoFollow}
              title={isEs ? 'Seguir cursor al reproducir (F)' : 'Auto-follow playhead (F)'}
              className={`h-7 px-2.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
                autoFollow
                  ? 'bg-[#38bdf8]/20 text-[#7dd3fc]'
                  : 'bg-white/[0.06] hover:bg-white/[0.14] text-[#9ea4b2]'
              }`}
            >
              <LocateFixed className="w-3 h-3" />
              <span className="hidden md:inline">{isEs ? 'Seguir' : 'Follow'}</span>
            </button>
          )}
          {!promotedSet.has('undo_redo') && (
            <>
              <button
                type="button"
                onClick={handleUndo}
                disabled={history.past.length === 0}
                title={isEs ? 'Deshacer (Ctrl+Z)' : 'Undo (Ctrl+Z)'}
                aria-label={isEs ? 'Deshacer' : 'Undo'}
                className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.15] disabled:opacity-30 text-[#e4e4e7] flex items-center justify-center transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={history.future.length === 0}
                title={isEs ? 'Rehacer (Ctrl+Y)' : 'Redo (Ctrl+Y)'}
                aria-label={isEs ? 'Rehacer' : 'Redo'}
                className="w-7 h-7 rounded-full bg-white/[0.06] hover:bg-white/[0.15] disabled:opacity-30 text-[#e4e4e7] flex items-center justify-center transition-colors"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </>
          )}

          {isCustomOrder && (
            <button
              type="button"
              onClick={handleRestoreOrder}
              title={isEs ? 'Restaurar orden original' : 'Restore original order'}
              className="h-7 px-2.5 rounded-full bg-white/[0.06] hover:bg-white/[0.14] text-[10px] font-semibold text-[#d4d4d8] inline-flex items-center gap-1 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span className="hidden sm:inline">{isEs ? 'Restaurar' : 'Reset'}</span>
            </button>
          )}

          {!promotedSet.has('harmonic') && (
            <button
              type="button"
              onClick={handleHarmonicSort}
              disabled={orderedTracks.length < 2}
              title={isEs ? 'Ordenar armónicamente (Camelot + BPM)' : 'Sort harmonically'}
              className="h-7 px-2.5 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] hover:text-black disabled:opacity-40 text-[10px] font-bold text-[#ff9d52] inline-flex items-center gap-1 transition-colors"
            >
              <Sparkles className="w-3 h-3" />
              <span className="hidden sm:inline">{isEs ? 'Armónico' : 'Harmonic'}</span>
            </button>
          )}

          {!promotedSet.has('save') && (
            <button
              type="button"
              onClick={handleSaveMix}
              disabled={orderedTracks.length === 0}
              title={isEs ? 'Guardar cambios (Ctrl+S)' : 'Save changes (Ctrl+S)'}
              className="h-7 px-2.5 rounded-full bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black disabled:opacity-40 text-[10px] font-bold text-[#7dd3fc] inline-flex items-center gap-1 transition-colors"
            >
              <Save className="w-3 h-3" />
              <span className="hidden sm:inline">{isEs ? 'Guardar' : 'Save'}</span>
            </button>
          )}

          {!promotedSet.has('wav') && (
            <div className="relative inline-flex items-center">
              <button
                type="button"
                onClick={() => {
                  if (exporting) {
                    void handleExportWav();
                  } else {
                    setWavOptionsOpen((prev) => !prev);
                  }
                }}
                disabled={orderedTracks.length === 0}
                title={
                  exporting
                    ? isEs
                      ? 'Cancelar exportación WAV'
                      : 'Cancel WAV export'
                    : isEs
                      ? 'Configurar y exportar mezcla WAV'
                      : 'Configure and export WAV mix'
                }
                className={`h-7 px-2.5 rounded-full text-[10px] font-bold inline-flex items-center gap-1 transition-colors ${
                  exporting
                    ? 'bg-emerald-500/25 border border-emerald-400/50 text-emerald-200'
                    : 'bg-emerald-500/15 hover:bg-emerald-500 hover:text-black text-emerald-300'
                }`}
              >
                {exporting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                <span className="hidden sm:inline tabular-nums">
                  {exporting ? `${exportPct}%` : `WAV ${wavBitDepth}b`}
                </span>
              </button>

              {wavOptionsOpen && !exporting && (
                <div className="absolute right-0 top-9 z-40 w-60 rounded-xl border border-white/12 bg-[#121318] p-3 shadow-2xl space-y-2.5 text-[11px]">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">
                      {isEs ? 'Exportar WAV' : 'Export WAV'}
                    </span>
                    <button
                      type="button"
                      onClick={() => setWavOptionsOpen(false)}
                      aria-label={isEs ? 'Cerrar' : 'Close'}
                      className="text-neutral-400 hover:text-white"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] text-neutral-400 uppercase tracking-wider font-semibold">
                      {isEs ? 'Profundidad de bits' : 'Bit depth'}
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {([16, 24, 32] as const).map((bd) => (
                        <button
                          key={bd}
                          type="button"
                          onClick={() => setWavBitDepth(bd)}
                          className={`h-6 rounded-md font-mono-tabular font-bold transition-colors ${
                            wavBitDepth === bd
                              ? 'bg-emerald-500 text-black'
                              : 'bg-white/[0.06] text-neutral-300 hover:bg-white/[0.12]'
                          }`}
                        >
                          {bd === 32 ? '32f' : `${bd}b`}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1">
                    <div className="text-[10px] text-neutral-400 uppercase tracking-wider font-semibold">
                      {isEs ? 'Frecuencia de muestreo' : 'Sample rate'}
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      {([44100, 48000] as const).map((sr) => (
                        <button
                          key={sr}
                          type="button"
                          onClick={() => setWavSampleRate(sr)}
                          className={`h-6 rounded-md font-mono-tabular font-bold transition-colors ${
                            wavSampleRate === sr
                              ? 'bg-emerald-500 text-black'
                              : 'bg-white/[0.06] text-neutral-300 hover:bg-white/[0.12]'
                          }`}
                        >
                          {sr === 44100 ? '44.1 kHz' : '48 kHz'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[10px] text-neutral-400 font-mono-tabular pt-0.5 border-t border-white/[0.07]">
                    <span>{isEs ? 'Tamaño est.' : 'Est. size'}</span>
                    <span className="text-neutral-200 font-semibold">
                      {estimateWavExportMemory(
                        segments.reduce((m, s) => Math.max(m, s.endSec), 0) /
                          (!fx.bypass && fx.speed > 0 ? fx.speed : 1),
                        12,
                        wavSampleRate,
                        wavBitDepth
                      ).wavMb.toFixed(1)}{' '}
                      MB
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => void handleExportWav()}
                    className="w-full h-7 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-black font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {isEs
                        ? `Descargar ${wavBitDepth === 32 ? '32-bit float' : `${wavBitDepth}-bit`}`
                        : `Download ${wavBitDepth === 32 ? '32-bit float' : `${wavBitDepth}-bit`}`}
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}

          {onToggleCustomize && (
            <button
              type="button"
              onClick={onToggleCustomize}
              title={isEs ? 'Personalizar y subir opciones' : 'Customize & move options'}
              aria-label={isEs ? 'Personalizar' : 'Customize'}
              className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-[#ff6b00] hover:text-black text-[#e4e4e7] text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
            >
              <SlidersHorizontal className="w-3 h-3" />
              <span className="hidden sm:inline">{isEs ? 'Personalizar' : 'Customize'}</span>
            </button>
          )}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={isEs ? 'Cerrar editor' : 'Close editor'}
              className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/20 text-[#e4e4e7] text-[10px] font-bold inline-flex items-center gap-1 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isEs ? 'Salir' : 'Close'}</span>
            </button>
          )}
        </div>
      </div>

      {/* 2. Minimal Transport Strip (Prev / Play / Next + Timecode + Track + Zoom) */}
      <div className="px-3.5 py-2 bg-[#0e1118] border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0">
          {orderedTracks.length > 0 && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handlePrevTrack}
                title={isEs ? 'Pista anterior' : 'Previous track'}
                aria-label={isEs ? 'Pista anterior' : 'Previous track'}
                className="w-8 h-8 rounded-md bg-[#1f2027] hover:bg-white/15 text-white border border-white/[0.1] flex items-center justify-center transition-colors"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handlePlayMix}
                aria-label={
                  isPlayingActiveSeg
                    ? isEs
                      ? 'Pausar'
                      : 'Pause'
                    : isEs
                      ? 'Reproducir'
                      : 'Play'
                }
                className={`w-10 h-8 rounded-md border flex items-center justify-center transition-colors ${
                  isPlayingActiveSeg
                    ? 'bg-[#ff6b00] hover:bg-[#ff8224] border-[#ffae66] text-black'
                    : 'bg-[#25262e] hover:bg-[#ff6b00] hover:text-black border-white/[0.12] text-white'
                }`}
              >
                {isPlayingActiveSeg ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={handleSkipTransition}
                title={isEs ? 'Siguiente pista' : 'Next track'}
                aria-label={isEs ? 'Siguiente pista' : 'Next track'}
                className="w-8 h-8 rounded-md bg-[#1f2027] hover:bg-white/15 text-white border border-white/[0.1] flex items-center justify-center transition-colors"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          <div className="font-mono text-base font-extrabold tracking-tight text-white tabular-nums leading-none">
            {formatTimecode(currentTimeSec)}
          </div>
          {activeSegment && (
            <div className="hidden sm:block min-w-0 max-w-[260px]">
              <div className="text-[11px] font-semibold text-[#ff9d52] truncate">
                {activeSegment.track.name}
              </div>
              <div className="text-[9.5px] font-mono text-[#8e95a2] truncate">
                {activeSegment.lane === 0 ? 'DECK A' : 'DECK B'}
                {activeSegment.bpm ? ` · ${activeSegment.bpm.toFixed(0)} BPM` : ''}
              </div>
            </div>
          )}
        </div>

        {orderedTracks.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 shrink-0 ml-auto">
            {/* Auto / Manual Transition Mode */}
            <div className="inline-flex items-center rounded-md bg-white/[0.05] border border-white/[0.09] p-0.5">
              <button
                type="button"
                onClick={() => setTransitionMode('auto')}
                aria-pressed={transitionMode === 'auto'}
                title={isEs ? 'Transición automática con solape y crossfade' : 'Automatic overlapping crossfade transition'}
                className={`h-6 px-2 rounded text-[9.5px] font-bold transition-colors ${
                  transitionMode === 'auto'
                    ? 'bg-[#ff6b00] text-black'
                    : 'text-[#a3a8b3] hover:text-white'
                }`}
              >
                Auto
              </button>
              <button
                type="button"
                onClick={() => setTransitionMode('manual')}
                aria-pressed={transitionMode === 'manual'}
                title={isEs ? 'Transición manual (o según solape dibujado)' : 'Manual transition trigger'}
                className={`h-6 px-2 rounded text-[9.5px] font-bold transition-colors ${
                  transitionMode === 'manual'
                    ? 'bg-[#38bdf8] text-black'
                    : 'text-[#a3a8b3] hover:text-white'
                }`}
              >
                Manual
              </button>
            </div>

            {/* Transition Duration Presets: 2 / 4 / 8 / 16 / 32 s */}
            <div
              className="inline-flex items-center rounded-md bg-white/[0.05] border border-white/[0.09] p-0.5"
              role="group"
              aria-label={isEs ? 'Duración de transición' : 'Transition duration'}
            >
              {TRANSITION_DURATION_OPTIONS.map((sec) => {
                const active = Math.abs(effectiveFadeSec - sec) < 0.2;
                return (
                  <button
                    key={sec}
                    type="button"
                    onClick={() => setCrossfadeSeconds(sec)}
                    aria-pressed={active}
                    title={isEs ? `Crossfade de ${sec} segundos` : `${sec}s crossfade`}
                    className={`h-6 px-1.5 rounded text-[9.5px] font-mono font-bold tabular-nums transition-colors ${
                      active
                        ? 'bg-white text-black'
                        : 'text-[#a3a8b3] hover:text-white'
                    }`}
                  >
                    {sec}s
                  </button>
                );
              })}
            </div>

            {/* BPM Sync toggle */}
            <button
              type="button"
              onClick={() => setBpmSyncEnabled(!bpmSyncEnabled)}
              aria-pressed={bpmSyncEnabled}
              title={isEs ? 'Sincronizar BPM y compases durante la transición' : 'Sync BPM & bars during transition'}
              className={`h-7 px-2 rounded text-[9.5px] font-mono font-extrabold border transition-colors ${
                bpmSyncEnabled
                  ? 'bg-emerald-500/20 border-emerald-400/45 text-emerald-300'
                  : 'bg-white/[0.05] border-white/[0.09] text-[#9ea4b2] hover:text-white'
              }`}
            >
              SYNC
            </button>

            {/* Manual Trigger Mix Button + Preloaded Standby Indicator */}
            {nextSegment && (
              <button
                type="button"
                onClick={handleManualMixNow}
                title={
                  isEs
                    ? `Mezclar ahora con ${nextSegment.track.name}`
                    : `Mix now into ${nextSegment.track.name}`
                }
                className={`h-7 px-2.5 rounded text-[10px] font-bold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
                  isCrossfading
                    ? 'bg-[#ff6b00] border-[#ffae66] text-black animate-pulse'
                    : 'bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black border-[#38bdf8]/40 text-[#7dd3fc]'
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                    isCrossfading
                      ? 'bg-black'
                      : preloadedTrackId === nextSegment.track.id
                        ? 'bg-emerald-400'
                        : 'bg-white/30'
                  }`}
                />
                <span>{isCrossfading ? (isEs ? 'Mezclando' : 'Mixing') : (isEs ? 'Mezclar' : 'Mix')}</span>
              </button>
            )}

            <div className="h-4 w-px bg-white/[0.1] mx-0.5 hidden sm:block" />

            <button
              type="button"
              onClick={() => handleZoomStep(-1)}
              disabled={zoom <= 0.5}
              title={isEs ? 'Alejar vista' : 'Zoom out'}
              aria-label={isEs ? 'Alejar zoom' : 'Zoom out'}
              className="w-7 h-7 rounded bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-35 text-[#d4d4d8] flex items-center justify-center transition-colors"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => applyZoom(zoom >= 6 ? 1 : BPM_INSPECT_ZOOM, 0.35)}
              title={
                isEs
                  ? 'Alternar zoom rápido para ver golpes de BPM (12×)'
                  : 'Toggle close BPM beat zoom (12×)'
              }
              className={`h-7 px-2 rounded text-[10px] font-mono font-extrabold tracking-wide border transition-colors ${
                zoom >= 3
                  ? 'bg-[#ff6b00]/20 border-[#ff6b00]/55 text-[#ff9d52]'
                  : 'bg-white/[0.06] hover:bg-white/[0.14] border-white/[0.1] text-[#d4d4d8]'
              }`}
            >
              BPM
            </button>
            <span className="text-[10px] font-mono text-[#c4c9d4] w-10 text-center tabular-nums">
              {formatZoomLabel(zoom)}
            </span>
            <button
              type="button"
              onClick={() => handleZoomStep(1)}
              disabled={zoom >= 40}
              title={isEs ? 'Acercar para ver golpes de BPM (Ctrl + rueda)' : 'Zoom in for BPM beats (Ctrl + wheel)'}
              aria-label={isEs ? 'Acercar zoom' : 'Zoom in'}
              className="w-7 h-7 rounded bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-35 text-[#d4d4d8] flex items-center justify-center transition-colors"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {orderedTracks.length === 0 ? (
        <div className="p-10 text-center space-y-4">
          <input
            ref={emptyUploadInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm"
            multiple
            onChange={(e) => void handleEmptyUploadFiles(e)}
            className="hidden"
          />
          <div className="space-y-1.5">
            <p className="text-sm font-semibold text-white">
              {emptyTitle ||
                (isEs
                  ? 'Sube canciones locales para editar tu automix'
                  : 'Upload local tracks to edit your automix')}
            </p>
            <p className="text-xs text-[#a3a3a3] max-w-md mx-auto">
              {emptyDescription ||
                (isEs
                  ? 'Aquí aparecerán las ondas RGB de doble carril, puntos de transición, contador de ritmo y emparejado BPM.'
                  : 'Dual-lane RGB waveforms, transition cue points, beat counter, and BPM matching will appear here.')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => (onUploadTracks ? onUploadTracks() : emptyUploadInputRef.current?.click())}
            className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isEs ? 'Subir canciones' : 'Upload songs'}</span>
          </button>
        </div>
      ) : (
        <>
          {/* Inline WAV Memory Warning (no window.confirm) */}
          {pendingWavWarning && (
            <div className="px-4 py-2 bg-amber-500/15 border-b border-amber-400/35 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-100">
              <span>
                {isEs
                  ? `Aviso de memoria: la mezcla dura ${pendingWavWarning.durationMin} min (se exportarán hasta ${pendingWavWarning.cappedMin} min, ~${pendingWavWarning.estimatedMb} MB RAM).`
                  : `Memory notice: mix is ${pendingWavWarning.durationMin} min (exports up to ${pendingWavWarning.cappedMin} min, ~${pendingWavWarning.estimatedMb} MB RAM).`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void handleExportWav(true)}
                  className="h-6 px-3 rounded bg-amber-400 hover:bg-amber-300 text-black font-bold text-[10px]"
                >
                  {isEs ? 'Exportar WAV' : 'Export WAV'}
                </button>
                <button
                  type="button"
                  onClick={() => setPendingWavWarning(null)}
                  className="h-6 px-2.5 rounded bg-white/10 hover:bg-white/20 text-white text-[10px]"
                >
                  {isEs ? 'Cancelar' : 'Cancel'}
                </button>
              </div>
            </div>
          )}

          {/* 3. Main Split Workspace: Queue List + Dual-Lane Waveform Timeline */}
          <div className="grid grid-cols-1 lg:grid-cols-[264px_1fr] min-h-[300px]">
            {/* 3A. Left Tracklist Queue */}
            <div className="border-b lg:border-b-0 lg:border-r border-white/[0.08] bg-[#0c0f15] flex flex-col max-h-[220px] lg:max-h-[324px]">
              <div className="px-3 py-1.5 bg-[#10131a] border-b border-white/[0.06] flex items-center justify-between gap-2 text-[10px] font-bold uppercase tracking-wider text-[#94a3b8] shrink-0">
                <span>{isEs ? 'Cola de mezcla' : 'Mix queue'}</span>
                <div className="flex items-center gap-1.5">
                  {setFlow.averageScore !== null && (
                    <span
                      title={
                        isEs
                          ? `Compatibilidad media del set: ${setFlow.averageScore}% (${setFlow.idealCount} ideales · ${setFlow.clashCount} choques)`
                          : `Average set flow: ${setFlow.averageScore}% (${setFlow.idealCount} ideal · ${setFlow.clashCount} clashes)`
                      }
                      className={`font-mono tabular-nums px-1.5 py-0.5 rounded text-[9px] border ${
                        setFlow.clashCount > 0
                          ? 'bg-amber-500/15 border-amber-400/35 text-amber-300'
                          : setFlow.averageScore >= 78
                            ? 'bg-emerald-500/15 border-emerald-400/35 text-emerald-300'
                            : 'bg-white/[0.06] border-white/[0.1] text-[#cfd3dc]'
                      }`}
                    >
                      {setFlow.averageScore}%
                    </span>
                  )}
                  <span className="font-mono tabular-nums text-[#b8bec9]">{segments.length}</span>
                </div>
              </div>
              <div className="overflow-y-auto divide-y divide-white/[0.04] flex-1">
                {segments.map((seg) => {
                  const isDeckA = seg.index === activeSegIndex;
                  const isDeckB = seg.index === activeSegIndex + 1;
                  const isSelected = seg.index === selectedIndex;
                  const edited = hasTrackEdits(getTrackEdit(trackEdits, seg.track.id));
                  const incomingTransition = seg.index > 0 ? setFlow.pairs[seg.index - 1] : null;
                  return (
                    <div
                      key={`${seg.track.id}-${seg.index}`}
                      onClick={() => {
                        setSelectedIndex(seg.index);
                        if (timelineScrollRef.current) {
                          const targetX = Math.max(0, seg.startSec * pxPerSec - 28);
                          timelineScrollRef.current.scrollTo({ left: targetX, behavior: 'smooth' });
                        }
                      }}
                      onDoubleClick={() => void playLocalTracks(orderedTracks, seg.track.id)}
                      className={`group px-2.5 py-1.5 flex items-center gap-2 cursor-pointer transition-colors text-[11px] leading-tight ${
                        isDeckA
                          ? 'bg-[#ff7b1a]/16 text-white'
                          : isDeckB
                            ? 'bg-[#22d3ee]/14 text-white'
                            : 'text-[#cbd5e1] hover:bg-white/[0.05]'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded-[3px] text-[9px] font-mono font-extrabold flex items-center justify-center shrink-0 ${
                          isDeckA
                            ? 'bg-[#ff7b1a] text-[#070a10]'
                            : isDeckB
                              ? 'bg-[#22d3ee] text-[#070a10]'
                              : 'bg-white/[0.07] text-[#94a3b8]'
                        }`}
                      >
                        {isDeckA ? 'A' : isDeckB ? 'B' : seg.index + 1}
                      </span>

                      <div className="min-w-0 flex-1">
                        <div className="truncate font-semibold flex items-center gap-1">
                          <span className="truncate">{seg.track.name}</span>
                          {edited && (
                            <span
                              title={isEs ? 'Pista editada' : 'Edited track'}
                              className="text-[9px] font-mono text-[#ff9d52] shrink-0"
                            >
                              *
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-1.5 text-[9.5px] font-mono text-[#8f96a4] tabular-nums truncate mt-0.5">
                          <span className="truncate font-sans">{seg.track.artist}</span>
                          <span>· {formatTrimTime(seg.durationSec).slice(0, 5)}</span>
                          {seg.bpm && (
                            <span className={isDeckA ? 'text-[#ff9d52]' : 'text-[#b5bcc8]'}>
                              · {seg.bpm.toFixed(0)}
                            </span>
                          )}
                          {seg.camelot && <span>· {seg.camelot}</span>}
                          {incomingTransition && incomingTransition.quality !== 'unknown' && (
                            <span
                              title={isEs ? incomingTransition.summaryEs : incomingTransition.summaryEn}
                              className={`ml-auto px-1 rounded text-[8.5px] font-mono font-bold shrink-0 ${
                                incomingTransition.quality === 'ideal'
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : incomingTransition.quality === 'good'
                                    ? 'bg-sky-500/15 text-sky-300'
                                    : incomingTransition.quality === 'clash'
                                      ? 'bg-red-500/20 text-red-300'
                                      : 'bg-amber-500/15 text-amber-300'
                              }`}
                            >
                              {incomingTransition.quality === 'clash' ? '!' : ''}
                              {incomingTransition.score}%
                            </span>
                          )}
                        </div>
                      </div>

                      <div
                        className={`items-center gap-0.5 shrink-0 ${
                          isSelected || isDeckA ? 'flex' : 'hidden group-hover:flex'
                        }`}
                      >
                        <button
                          type="button"
                          disabled={seg.index === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveTrack(seg.index, seg.index - 1);
                          }}
                          aria-label={isEs ? 'Subir' : 'Move up'}
                          className="p-0.5 text-[#a3a3a3] hover:text-white disabled:opacity-25"
                        >
                          <ArrowUp className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          disabled={seg.index === segments.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveTrack(seg.index, seg.index + 1);
                          }}
                          aria-label={isEs ? 'Bajar' : 'Move down'}
                          className="p-0.5 text-[#a3a3a3] hover:text-white disabled:opacity-25"
                        >
                          <ArrowDown className="w-3 h-3" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeTrack(seg.index);
                          }}
                          aria-label={isEs ? 'Quitar' : 'Remove'}
                          className="p-0.5 text-[#a3a3a3] hover:text-red-400"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 3B. Right Dual-Lane Waveform Area */}
            <div className="flex flex-col min-w-0 bg-[#10131a]">
              {/* PFL Headphone Rail + Dual-Lane Canvas */}
              <div className="flex items-stretch gap-2 px-2.5 py-2.5 flex-1 min-w-0">
                <div className="w-8 shrink-0 flex flex-col justify-between pt-[22px] pb-1">
                  <button
                    type="button"
                    onClick={() => focusDeckLane('A')}
                    title={isEs ? 'Enfocar Deck A en la línea de tiempo' : 'Focus Deck A on timeline'}
                    aria-pressed={pflLane === 'A'}
                    className={`w-8 h-8 rounded-md flex flex-col items-center justify-center transition-colors border ${
                      pflLane === 'A'
                        ? 'bg-[#ff7b1a] border-[#ffae52] text-[#070a10]'
                        : 'bg-[#141923] border-[#ff7b1a]/30 text-[#ff9d52] hover:border-[#ff7b1a]/65'
                    }`}
                  >
                    <Headphones className="w-3 h-3" />
                    <span className="text-[8px] font-extrabold leading-none mt-0.5">A</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => focusDeckLane('M')}
                    title={isEs ? 'Centrar vista en la transición Mix A↔B' : 'Center view on Mix A↔B transition'}
                    aria-pressed={pflLane === 'M'}
                    className={`w-8 h-7 rounded-md flex items-center justify-center text-[9px] font-extrabold transition-colors border focus:outline-none ${
                      pflLane === 'M'
                        ? 'bg-[#1e2636] border-white/28 text-white'
                        : 'bg-[#141923] border-white/[0.09] text-[#94a3b8] hover:text-white'
                    }`}
                  >
                    M
                  </button>
                  <button
                    type="button"
                    onClick={() => focusDeckLane('B')}
                    title={isEs ? 'Enfocar Deck B en la línea de tiempo' : 'Focus Deck B on timeline'}
                    aria-pressed={pflLane === 'B'}
                    className={`w-8 h-8 rounded-md flex flex-col items-center justify-center transition-colors border focus:outline-none ${
                      pflLane === 'B'
                        ? 'bg-[#22d3ee] border-[#67e8f9] text-[#070a10]'
                        : 'bg-[#141923] border-[#22d3ee]/30 text-[#67e8f9] hover:border-[#22d3ee]/65'
                    }`}
                  >
                    <Headphones className="w-3 h-3" />
                    <span className="text-[8px] font-extrabold leading-none mt-0.5">B</span>
                  </button>
                </div>

                {/* Virtualized Scrollable Waveform Timeline (sharp at ANY zoom up to 40x + click-and-hold pan!) */}
                <div
                  ref={timelineScrollRef}
                  onScroll={(e) => {
                    const nextScroll = e.currentTarget.scrollLeft;
                    setScrollLeftPx((prev) => (Math.abs(prev - nextScroll) >= 1 ? nextScroll : prev));
                  }}
                  onWheel={handleTimelineWheel}
                  title={
                    isEs
                      ? 'Arrastra el espacio vacío para moverte atrás/adelante · Haz clic para ubicar el cabezal'
                      : 'Drag empty space to pan forward/backward · Click to move playhead'
                  }
                  className="relative flex-1 min-w-0 overflow-x-auto rounded-lg border border-white/[0.09] bg-[#10131a] select-none outline-none focus:outline-none focus-visible:outline-none [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar-track]:bg-transparent [&::-webkit-scrollbar-thumb]:bg-white/15 [&::-webkit-scrollbar-thumb]:rounded-full hover:[&::-webkit-scrollbar-thumb]:bg-white/30"
                >
                  <div
                    className="relative select-none"
                    style={{ width: `${timelineWidthPx}px`, height: `${canvasLogicalH}px` }}
                  >
                    <canvas
                      ref={canvasRef}
                      draggable={false}
                      data-hover-kind={hoverKind}
                      onDragStart={(e) => e.preventDefault()}
                      onPointerDown={handleCanvasPointerDown}
                      onPointerMove={handleCanvasPointerMove}
                      onPointerLeave={() => {
                        hoverTargetRef.current = null;
                        setHoverKind((prev) => (prev === 'none' ? prev : 'none'));
                        if (!isPanning && !draggingPlayheadRef.current) {
                          setHoverCursor((prev) => (prev === 'grab' ? prev : 'grab'));
                        }
                        scheduleHoverRedraw();
                      }}
                      onClick={(e) => void handleCanvasClick(e)}
                      onDoubleClick={handleCanvasDoubleClick}
                      style={{
                        width: `${viewWidth}px`,
                        height: `${canvasLogicalH}px`,
                      }}
                      className={`sticky left-0 block select-none outline-none focus:outline-none focus-visible:outline-none touch-none ${
                        isPanning
                          ? 'cursor-grabbing'
                          : hoverCursor === 'col-resize'
                            ? 'cursor-col-resize'
                            : hoverCursor === 'ew-resize'
                              ? 'cursor-ew-resize'
                              : hoverCursor === 'pointer'
                                ? 'cursor-pointer'
                                : hoverCursor === 'crosshair'
                                  ? 'cursor-crosshair'
                                  : 'cursor-grab'
                      }`}
                    />
                  </div>
                </div>
              </div>
              <div className="px-3 pb-1.5 flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono text-[#7e8796]">
                <span>
                  {isEs
                    ? 'Arrastra bordes izq/der para ajustar entrada/salida · Arrastra cabecera para solapar · Doble clic restablece'
                    : 'Drag left/right edges for IN/OUT trim · Drag clip header to overlap · Double-click resets'}
                </span>
                {nextSegment && preloadedTrackId === nextSegment.track.id && (
                  <span className="text-emerald-400 font-bold">
                    {isEs ? '● Siguiente precargada' : '● Next track preloaded'}
                  </span>
                )}
              </div>
            </div>
          </div>

          {/* 4. Optional Toggleable Deck Spectral Visualizer (closed by default to keep UI clean) */}
          {showDeckSpectrum && (
            <div className="border-t border-white/[0.08] bg-[#0c0f15] p-2.5">
              <DeckSpectralVisualizer
                isEs={isEs}
                isPlaying={isPlaying}
                deckATitle={activeSegment?.track.name}
                deckBTitle={nextSegment?.track.name}
                activeDeck={activeSegment?.lane === 1 ? 'B' : 'A'}
              />
            </div>
          )}

          {/* 5. Optional Toggleable Pro FX / Edit / FFT / SFX Rack (closed by default) */}
          {showFxPanel && (
            <div className="border-t border-white/[0.08] bg-[#0c0f15]">
              <AutomixProPanels
                isEs={isEs}
                isPlaying={isPlaying}
                fx={fx}
                deckFx={deckFx}
                crossfaderPosition={crossfaderPosition}
                onChangeCrossfader={handleChangeCrossfader}
                onUpdateFx={handleUpdateFx}
                onUpdateDeckFx={handleUpdateDeckFx}
                onResetFx={handleResetFx}
                onResetDeckFx={handleResetDeckFx}
                activeTrackName={activeSegment?.track.name || ''}
                activeDurationSec={activeSegment?.fullDurationSec || 0}
                withinTrackSec={withinTrackSec}
                activeEdit={activeEdit}
                onSetCue={(label) => {
                  if (!activeSegment) return;
                  const anchor = getTrackAnalysis(activeSegment.track.id)?.cueSec ?? 0;
                  const t =
                    snapToBeat && activeSegment.bpm
                      ? snapToBeatGrid(withinTrackSec, activeSegment.bpm, 1, anchor)
                      : withinTrackSec;
                  commitTrackEdit(activeSegment.track.id, (prev) =>
                    setCuePoint(prev, label, t, activeSegment.fullDurationSec)
                  );
                }}
                onJumpCue={(timeSec) => {
                  void seek(Math.round(timeSec * 1000));
                }}
                onRemoveCue={(label) => {
                  if (!activeSegment) return;
                  commitTrackEdit(activeSegment.track.id, (prev) => removeCuePoint(prev, label));
                }}
                onStartBeatLoop={(bars) => {
                  if (!activeSegment) return;
                  const range = computeBeatLoopRange(
                    withinTrackSec,
                    activeSegment.bpm || 120,
                    bars,
                    activeSegment.fullDurationSec
                  );
                  commitTrackEdit(activeSegment.track.id, (prev) =>
                    setLoopRange(prev, range.startSec, range.endSec, activeSegment.fullDurationSec)
                  );
                }}
                onClearLoop={() => {
                  if (!activeSegment) return;
                  commitTrackEdit(activeSegment.track.id, (prev) => clearLoop(prev));
                }}
                onTrimIn={handleTrimIn}
                onTrimOut={handleTrimOut}
                onResetTrim={handleResetTrim}
                onSplitAtPlayhead={handleSplitAtPlayhead}
                onRemoveSplit={handleRemoveSplit}
                onToggleMuteRegion={handleToggleMuteRegion}
                isCurrentRegionMuted={Boolean(
                  activeSegment && isTimeInMutedRegion(activeEdit, withinTrackSec)
                )}
                onResetTrackEdits={() => {
                  if (!activeSegment) return;
                  commitTrackEdit(activeSegment.track.id, () => createEmptyTrackEdit());
                }}
                peakOverlayEnabled={peakOverlayEnabled}
                onTogglePeakOverlay={() => setPeakOverlayEnabled((v) => !v)}
                peakSensitivity={peakSensitivity}
                onChangePeakSensitivity={setPeakSensitivity}
                onChangeSpeed={handleChangeSpeed}
                onChangeKeylock={handleChangeKeylock}
                bpm={activeSegment?.bpm ?? null}
                bar={rhythm.barNumber}
                beat={rhythm.beatInBar}
                lastSessionSavedAt={lastSessionSavedAt}
                onSaveSession={handleSaveSession}
                onRestoreSession={handleRestoreSession}
                onExportSessionJson={handleExportSessionJson}
                onImportSessionJson={(file) => void handleImportSessionJson(file)}
                onAutoCues={handleAutoCues}
                smartBpmSync={activeTransition?.bpmSync ?? null}
                onApplyBpmSync={handleApplyBpmSync}
                onSortFlow={handleFlowSort}
                canSortFlow={orderedTracks.length >= 2}
              />
            </div>
          )}
        </>
      )}
    </div>
  );
};
