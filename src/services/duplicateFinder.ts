import type { LocalAudioTrack } from '../types/spotify';

export type DuplicateMatchReason = 'size_and_duration' | 'title_artist_duration';

export interface DuplicateGroup {
  key: string;
  reason: DuplicateMatchReason;
  recommendedKeepId: string;
  tracks: LocalAudioTrack[];
  reclaimableBytes: number;
}

export interface DuplicateScanResult {
  groups: DuplicateGroup[];
  duplicateTrackCount: number;
  reclaimableBytes: number;
}

const AUDIO_EXT_RE = /\.(mp3|wav|flac|m4a|aac|ogg|opus|webm|mp4|mkv)$/i;
const LEADING_TRACK_NUM_RE = /^\d{1,3}\s*[-._)]\s*/;
const BRACKETED_TAG_RE = /\s*[\[(](?:(?:official|audio|video|lyric|lyrics|hd|hq|remaster|remastered|copy|copia)\b[\s_-]*)+[\])]\s*|\s*\(\d{1,2}\)\s*/gi;
const COPY_SUFFIX_RE = /\s*(?:-\s*copy|\(\d+\)|copia)\s*$/i;

export function normalizeDuplicateText(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(AUDIO_EXT_RE, '')
    .replace(LEADING_TRACK_NUM_RE, '')
    .replace(BRACKETED_TAG_RE, ' ')
    .replace(COPY_SUFFIX_RE, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function metadataScore(track: LocalAudioTrack, likedIds: Set<string>): number {
  let score = 0;
  if (likedIds.has(track.id) || track.liked) score += 100;
  if (track.artist && track.artist.trim() && track.artist.trim().toLowerCase() !== 'unknown') score += 10;
  if (track.album && track.album.trim()) score += 5;
  if (track.bpm && track.bpm > 0) score += 4;
  if (track.musicalKey && track.musicalKey.trim()) score += 4;
  if (track.coverDataUrl && track.coverDataUrl.trim()) score += 3;
  if (track.sizeBytes && track.sizeBytes > 0) score += 2;
  return score;
}

function parseAddedAtMs(addedAt: string | undefined): number {
  const ms = addedAt ? Date.parse(addedAt) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

function pickRecommendedKeepId(tracks: LocalAudioTrack[], likedIds: Set<string>): string {
  const sorted = [...tracks].sort((a, b) => {
    const scoreDiff = metadataScore(b, likedIds) - metadataScore(a, likedIds);
    if (scoreDiff !== 0) return scoreDiff;
    const sizeDiff = (b.sizeBytes || 0) - (a.sizeBytes || 0);
    if (sizeDiff !== 0) return sizeDiff;
    return parseAddedAtMs(a.addedAt) - parseAddedAtMs(b.addedAt);
  });
  return sorted[0]?.id ?? tracks[0].id;
}

/**
 * Scan local tracks for likely duplicate files without modifying or deleting anything.
 * Matches either:
 *  - Identical non-zero file size + duration within 1.5s + same normalized title
 *  - Same normalized artist + title + duration within 2s
 */
export function findDuplicateTracks(
  tracks: LocalAudioTrack[],
  likedIds: Set<string> = new Set()
): DuplicateScanResult {
  if (!Array.isArray(tracks) || tracks.length < 2) {
    return { groups: [], duplicateTrackCount: 0, reclaimableBytes: 0 };
  }

  const visited = new Set<string>();
  const groups: DuplicateGroup[] = [];

  for (let i = 0; i < tracks.length; i += 1) {
    const base = tracks[i];
    if (visited.has(base.id)) continue;

    const baseTitle = normalizeDuplicateText(base.name);
    if (!baseTitle) continue;
    const baseArtist = normalizeDuplicateText(base.artist);
    const baseDurSec = Math.max(0, (base.durationMs || 0) / 1000);
    const baseSize = Math.max(0, Number(base.sizeBytes) || 0);

    const cluster: LocalAudioTrack[] = [base];
    let reason: DuplicateMatchReason = 'title_artist_duration';

    for (let j = i + 1; j < tracks.length; j += 1) {
      const candidate = tracks[j];
      if (visited.has(candidate.id)) continue;

      const candTitle = normalizeDuplicateText(candidate.name);
      if (candTitle !== baseTitle) continue;

      const candArtist = normalizeDuplicateText(candidate.artist);
      const candDurSec = Math.max(0, (candidate.durationMs || 0) / 1000);
      const candSize = Math.max(0, Number(candidate.sizeBytes) || 0);
      const durDiff = Math.abs(baseDurSec - candDurSec);

      const sizeAndDurMatch =
        baseSize > 0 && candSize > 0 && baseSize === candSize && durDiff <= 1.5;
      const metaAndDurMatch =
        baseArtist === candArtist &&
        (baseDurSec === 0 || candDurSec === 0 || durDiff <= 2.0);

      if (sizeAndDurMatch) {
        reason = 'size_and_duration';
        cluster.push(candidate);
        visited.add(candidate.id);
      } else if (metaAndDurMatch) {
        cluster.push(candidate);
        visited.add(candidate.id);
      }
    }

    if (cluster.length > 1) {
      visited.add(base.id);
      const recommendedKeepId = pickRecommendedKeepId(cluster, likedIds);
      const reclaimableBytes = cluster
        .filter((item) => item.id !== recommendedKeepId)
        .reduce((sum, item) => sum + Math.max(0, Number(item.sizeBytes) || 0), 0);

      groups.push({
        key: `${reason}:${baseArtist}:${baseTitle}:${base.id}`,
        reason,
        recommendedKeepId,
        tracks: cluster,
        reclaimableBytes,
      });
    }
  }

  const duplicateTrackCount = groups.reduce((sum, g) => sum + (g.tracks.length - 1), 0);
  const reclaimableBytes = groups.reduce((sum, g) => sum + g.reclaimableBytes, 0);

  return { groups, duplicateTrackCount, reclaimableBytes };
}
