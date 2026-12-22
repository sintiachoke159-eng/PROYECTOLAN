import {
  compareTracks,
  DEFAULT_COMPARISON_CRITERIA,
  resolveTrackFeatures,
  sortTracksHarmonically,
} from './musicAnalysis';
import type { LocalAudioTrack, LocalPlayHistoryEntry, MoodId } from '../types/spotify';

export interface RemixAnalysisLike {
  bpm?: number | null;
  musicalKey?: string | null;
  camelot?: string | null;
  energy?: number | null;
  valence?: number | null;
  rhythmScore?: number | null;
  suggestedMood?: MoodId | null;
}

export const REMIX_FOLDER_NAME = 'Remix';
export const REMIX_TARGET_COUNT = 50;
export const REMIX_MIN_PLAYS = 2;

export interface RemixTrackReason {
  trackId: string;
  source: 'history' | 'similar';
  playCount: number;
  lastPlayedAt: string | null;
  matchScore: number; // 0..100 (100 for top seed, similarity score for fill tracks)
}

export interface RemixFolderResult {
  tracks: LocalAudioTrack[];
  seedTrackIds: string[];
  reasons: Record<string, RemixTrackReason>;
  historyCount: number;
  similarAddedCount: number;
  totalHistoryPlays: number;
  uniqueHistoryTracks: number;
  playedOnceCount: number;
  minPlays: number;
  dominantMood: MoodId | null;
  avgBpm: number | null;
  dominantGenre: string | null;
  targetCount: number;
  signature: string;
}

function normalizeTrackFingerprint(track: LocalAudioTrack): string {
  const title = (track.name || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const artist = (track.artist || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (!title) return `id:${track.id}`;
  return `${artist}::${title}`;
}

/**
 * Analyzes listening history and builds the Remix folder strictly from songs
 * heard at least `minPlays` times (default: 2). Does NOT auto-select or auto-fill
 * unheard songs unless `fillWithSimilar: true` is explicitly passed.
 * Never repeats songs (neither by ID nor by normalized artist+title).
 * Orders the final set harmonically for smooth mixing.
 */
export function buildHistoryRemixFolder(
  history: LocalPlayHistoryEntry[],
  localTracks: LocalAudioTrack[],
  options?: {
    limit?: number;
    minPlays?: number;
    fillWithSimilar?: boolean;
    getAnalysis?: (id: string) => RemixAnalysisLike | null;
  }
): RemixFolderResult {
  const limit = Math.max(1, Math.min(200, options?.limit ?? REMIX_TARGET_COUNT));
  const minPlays = Math.max(1, options?.minPlays ?? REMIX_MIN_PLAYS);
  const fillWithSimilar = options?.fillWithSimilar ?? false;
  const getAnalysis = options?.getAnalysis;
  const trackMap = new Map<string, LocalAudioTrack>();
  for (const tr of localTracks) {
    trackMap.set(tr.id, tr);
  }

  // 1. Aggregate play count and recency across history entries that exist locally
  const statsMap = new Map<
    string,
    { track: LocalAudioTrack; playCount: number; lastPlayedAt: string }
  >();
  let totalHistoryPlays = 0;

  for (const entry of history) {
    const track = trackMap.get(entry.trackId);
    if (!track) continue;
    totalHistoryPlays += 1;
    const prev = statsMap.get(track.id);
    if (prev) {
      prev.playCount += 1;
      if (entry.playedAt > prev.lastPlayedAt) {
        prev.lastPlayedAt = entry.playedAt;
      }
    } else {
      statsMap.set(track.id, {
        track,
        playCount: 1,
        lastPlayedAt: entry.playedAt,
      });
    }
  }

  const uniqueHistoryRanked = Array.from(statsMap.values()).sort((a, b) => {
    if (b.playCount !== a.playCount) return b.playCount - a.playCount;
    return b.lastPlayedAt.localeCompare(a.lastPlayedAt);
  });
  const playedOnceCount = uniqueHistoryRanked.filter((it) => it.playCount < minPlays).length;

  // 2. Deduplicate strictly by both ID and normalized artist+title fingerprint
  const usedIds = new Set<string>();
  const usedFingerprints = new Set<string>();
  const selected: LocalAudioTrack[] = [];
  const reasons: Record<string, RemixTrackReason> = {};

  const tryAdd = (
    track: LocalAudioTrack,
    reason: RemixTrackReason
  ): boolean => {
    if (selected.length >= limit) return false;
    if (usedIds.has(track.id)) return false;
    const fp = normalizeTrackFingerprint(track);
    if (usedFingerprints.has(fp)) return false;
    usedIds.add(track.id);
    usedFingerprints.add(fp);
    selected.push(track);
    reasons[track.id] = reason;
    return true;
  };

  let historyCount = 0;
  for (const item of uniqueHistoryRanked) {
    if (item.playCount < minPlays) continue;
    const added = tryAdd(item.track, {
      trackId: item.track.id,
      source: 'history',
      playCount: item.playCount,
      lastPlayedAt: item.lastPlayedAt,
      matchScore: 100,
    });
    if (added) historyCount += 1;
    if (selected.length >= limit) break;
  }

  // 3. Determine top history seeds (up to 10)
  const seedTracks = selected.slice(0, Math.min(10, selected.length));
  const seedTrackIds = seedTracks.map((t) => t.id);

  // 4. Only auto-fill with similar tracks when explicitly enabled (disabled by default)
  let similarAddedCount = 0;
  if (fillWithSimilar && selected.length < limit && localTracks.length > selected.length) {
    const candidates: Array<{ track: LocalAudioTrack; score: number }> = [];

    for (const candidate of localTracks) {
      if (usedIds.has(candidate.id)) continue;
      if (usedFingerprints.has(normalizeTrackFingerprint(candidate))) continue;

      if (seedTracks.length === 0) {
        candidates.push({ track: candidate, score: 50 });
        continue;
      }

      // Weighted score favoring the user's most-played seed tracks
      let weightedSum = 0;
      let weightTotal = 0;
      for (let i = 0; i < seedTracks.length; i += 1) {
        const seed = seedTracks[i];
        const seedPlays = reasons[seed.id]?.playCount ?? 1;
        const weight = Math.max(1, seedPlays) / (1 + i * 0.15);
        const cmp = compareTracks(seed, candidate, {
          criteria: DEFAULT_COMPARISON_CRITERIA,
          getAnalysis,
        });
        weightedSum += cmp.overallScore * weight;
        weightTotal += weight;
      }
      const avgScore = weightTotal > 0 ? Math.round(weightedSum / weightTotal) : 0;
      candidates.push({ track: candidate, score: avgScore });
    }

    candidates.sort((a, b) => b.score - a.score);
    for (const cand of candidates) {
      const added = tryAdd(cand.track, {
        trackId: cand.track.id,
        source: 'similar',
        playCount: 0,
        lastPlayedAt: null,
        matchScore: cand.score,
      });
      if (added) similarAddedCount += 1;
      if (selected.length >= limit) break;
    }
  }

  // 5. Compute concentrated profile summary (mood, average BPM, dominant genre)
  const moodCounts = new Map<MoodId, number>();
  const genreCounts = new Map<string, { label: string; count: number }>();
  let bpmSum = 0;
  let bpmCount = 0;

  for (const tr of selected) {
    const weight = Math.max(1, reasons[tr.id]?.playCount ?? 1);
    const feat = resolveTrackFeatures(tr, getAnalysis?.(tr.id) ?? null);
    moodCounts.set(feat.mood, (moodCounts.get(feat.mood) || 0) + weight);
    if (typeof feat.bpm === 'number' && Number.isFinite(feat.bpm) && feat.bpm > 0) {
      bpmSum += feat.bpm * weight;
      bpmCount += weight;
    }
    if (feat.genre && feat.genre.trim()) {
      const key = feat.genre.trim().toLowerCase();
      const prev = genreCounts.get(key);
      if (prev) prev.count += weight;
      else genreCounts.set(key, { label: feat.genre.trim(), count: weight });
    }
  }

  let dominantMood: MoodId | null = null;
  let maxMood = 0;
  for (const [m, c] of moodCounts.entries()) {
    if (c > maxMood) {
      maxMood = c;
      dominantMood = m;
    }
  }

  let dominantGenre: string | null = null;
  let maxGenre = 0;
  for (const entry of genreCounts.values()) {
    if (entry.count > maxGenre) {
      maxGenre = entry.count;
      dominantGenre = entry.label;
    }
  }

  const avgBpm = bpmCount > 0 ? Math.round(bpmSum / bpmCount) : null;

  // 6. Order harmonically starting from the #1 most-played track for smooth DJ flow
  const ordered =
    selected.length >= 2
      ? sortTracksHarmonically(selected, selected[0]?.id, getAnalysis)
      : selected;

  const signature = ordered.map((t) => t.id).join('|');

  return {
    tracks: ordered,
    seedTrackIds,
    reasons,
    historyCount,
    similarAddedCount,
    totalHistoryPlays,
    uniqueHistoryTracks: uniqueHistoryRanked.length,
    playedOnceCount,
    minPlays,
    dominantMood,
    avgBpm,
    dominantGenre,
    targetCount: limit,
    signature,
  };
}
