import type { TrackEdit } from './automixEditState';

export type TimelineHoverKind =
  | 'playhead'
  | 'ruler'
  | 'trimStart'
  | 'trimEnd'
  | 'cue'
  | 'split'
  | 'header'
  | 'mute'
  | 'loop'
  | 'clip'
  | 'bridge'
  | 'empty';

export interface TimelineHitSegment {
  index: number;
  lane: 0 | 1;
  trackId: string;
  trackName: string;
  startSec: number;
  endSec: number;
  trimStartSec: number;
  trimEndSec: number;
  overlapOutSec?: number;
}

export interface TimelineHoverTarget {
  kind: TimelineHoverKind;
  timelineSec: number;
  pointerX: number;
  pointerY: number;
  lane: 0 | 1 | null;
  segment?: TimelineHitSegment;
  trackTimeSec?: number;
  cueLabel?: string;
  cueColor?: string;
  splitTimeSec?: number;
  bridgeOverlapSec?: number;
}

export interface TimelineHitParams {
  pointerX: number;
  pointerY: number;
  pxPerSec: number;
  currentTimeSec: number;
  rulerHeight: number;
  laneHeight: number;
  laneGap: number;
  segments: TimelineHitSegment[];
  editsByTrackId: Record<string, TrackEdit | undefined>;
}

export function resolveTimelineHoverTarget(params: TimelineHitParams): TimelineHoverTarget {
  const {
    pointerX,
    pointerY,
    pxPerSec,
    currentTimeSec,
    rulerHeight,
    laneHeight,
    laneGap,
    segments,
    editsByTrackId,
  } = params;

  const safePxPerSec = pxPerSec > 0 ? pxPerSec : 1;
  const timelineSec = Math.max(0, pointerX / safePxPerSec);
  const playheadAbsX = currentTimeSec * safePxPerSec;

  const lane: 0 | 1 | null =
    pointerY < rulerHeight
      ? null
      : pointerY < rulerHeight + laneHeight
        ? 0
        : pointerY >= rulerHeight + laneHeight + laneGap
          ? 1
          : null;

  // 1) Playhead handle / line takes top priority
  if (Math.abs(pointerX - playheadAbsX) <= 7) {
    return { kind: 'playhead', timelineSec, pointerX, pointerY, lane };
  }

  // 2) Top ruler bar
  if (pointerY < rulerHeight) {
    return { kind: 'ruler', timelineSec, pointerX, pointerY, lane: null };
  }

  // 3) Center overlap / transition strip between Deck A and Deck B
  if (lane === null) {
    for (let i = 0; i < segments.length - 1; i += 1) {
      const a = segments[i];
      const b = segments[i + 1];
      const x1 = b.startSec * safePxPerSec;
      const x2 = a.endSec * safePxPerSec;
      if (x2 > x1 && pointerX >= x1 - 4 && pointerX <= x2 + 4) {
        return {
          kind: 'bridge',
          timelineSec,
          pointerX,
          pointerY,
          lane: null,
          segment: a,
          bridgeOverlapSec: Math.max(0, a.endSec - b.startSec),
        };
      }
    }
    return { kind: 'empty', timelineSec, pointerX, pointerY, lane: null };
  }

  // 4) Inside Deck A (0) or Deck B (1) lane
  const laneTop = lane === 0 ? rulerHeight + 3 : rulerHeight + laneHeight + laneGap + 3;
  const laneSegments = segments.filter((s) => s.lane === lane);

  for (const seg of laneSegments) {
    const x1 = seg.startSec * safePxPerSec;
    const x2 = seg.endSec * safePxPerSec;

    // Trim edges take priority over body/header
    if (Math.abs(pointerX - x1) <= 8) {
      return {
        kind: 'trimStart',
        timelineSec,
        pointerX,
        pointerY,
        lane,
        segment: seg,
        trackTimeSec: seg.trimStartSec,
      };
    }
    if (Math.abs(pointerX - x2) <= 8) {
      return {
        kind: 'trimEnd',
        timelineSec,
        pointerX,
        pointerY,
        lane,
        segment: seg,
        trackTimeSec: seg.trimEndSec,
      };
    }

    if (pointerX < x1 || pointerX > x2) continue;

    const trackTimeSec = Math.max(
      seg.trimStartSec,
      Math.min(seg.trimEndSec, seg.trimStartSec + (timelineSec - seg.startSec))
    );
    const edit = editsByTrackId[seg.trackId];

    // Check Hot Cue flags first (inside visible trim window)
    if (edit && edit.cues.length > 0) {
      for (const cue of edit.cues) {
        if (cue.timeSec < seg.trimStartSec - 0.01 || cue.timeSec > seg.trimEndSec + 0.01) continue;
        const cx = x1 + (cue.timeSec - seg.trimStartSec) * safePxPerSec;
        if (Math.abs(pointerX - cx) <= 7) {
          return {
            kind: 'cue',
            timelineSec,
            pointerX,
            pointerY,
            lane,
            segment: seg,
            trackTimeSec: cue.timeSec,
            cueLabel: cue.label,
            cueColor: cue.color,
          };
        }
      }
    }

    // Check Split dividers inside visible trim window
    if (edit && edit.splits.length > 0) {
      for (const splitSec of edit.splits) {
        if (splitSec <= seg.trimStartSec || splitSec >= seg.trimEndSec) continue;
        const sx = x1 + (splitSec - seg.trimStartSec) * safePxPerSec;
        if (Math.abs(pointerX - sx) <= 6) {
          return {
            kind: 'split',
            timelineSec,
            pointerX,
            pointerY,
            lane,
            segment: seg,
            trackTimeSec: splitSec,
            splitTimeSec: splitSec,
          };
        }
      }
    }

    // Clip header bar (drag to slide mix overlap on index > 0)
    if (seg.index > 0 && pointerY >= laneTop && pointerY <= laneTop + 21) {
      return {
        kind: 'header',
        timelineSec,
        pointerX,
        pointerY,
        lane,
        segment: seg,
        trackTimeSec,
      };
    }

    // Muted region slice
    if (edit && edit.mutedRegions.some((r) => trackTimeSec >= r.startSec && trackTimeSec < r.endSec)) {
      return {
        kind: 'mute',
        timelineSec,
        pointerX,
        pointerY,
        lane,
        segment: seg,
        trackTimeSec,
      };
    }

    // Active loop bracket
    if (
      edit &&
      edit.loopEnabled &&
      edit.loopStartSec !== null &&
      edit.loopEndSec !== null &&
      trackTimeSec >= edit.loopStartSec &&
      trackTimeSec <= edit.loopEndSec
    ) {
      return {
        kind: 'loop',
        timelineSec,
        pointerX,
        pointerY,
        lane,
        segment: seg,
        trackTimeSec,
      };
    }

    return {
      kind: 'clip',
      timelineSec,
      pointerX,
      pointerY,
      lane,
      segment: seg,
      trackTimeSec,
    };
  }

  return { kind: 'empty', timelineSec, pointerX, pointerY, lane };
}

export function cursorForHoverKind(
  kind: TimelineHoverKind
): 'grab' | 'ew-resize' | 'col-resize' | 'pointer' | 'crosshair' {
  switch (kind) {
    case 'playhead':
    case 'ruler':
      return 'col-resize';
    case 'trimStart':
    case 'trimEnd':
      return 'ew-resize';
    case 'cue':
    case 'split':
      return 'pointer';
    case 'clip':
    case 'mute':
    case 'loop':
      return 'crosshair';
    case 'header':
    case 'bridge':
    case 'empty':
    default:
      return 'grab';
  }
}
