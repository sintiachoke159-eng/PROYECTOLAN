import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlignLeft,
  ArrowDown,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cloud,
  CloudOff,
  Download,
  GitCompareArrows,
  HardDriveDownload,
  Heart,
  Image as ImageIcon,
  ListEnd,
  ListPlus,
  Loader2,
  Music2,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Tag,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  AudioImportStagingPanel,
  type StagedAudioItem,
} from '../components/AudioImportStagingPanel';
import { MiniWaveform } from '../components/MiniWaveform';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { usePlayer } from '../context/PlayerContext';
import { inferArtistFromFile } from '../services/artistUploadOrder';
import {
  compactPreviewPeaks,
  getAnalysisFingerprintKey,
  getCachedStagingAnalysis,
  getStagingFile,
  hydratePermanentCatalog,
  listStagingRecords,
  mergePermanentCatalogEntries,
  removeStagingRecords,
  saveCachedStagingAnalysis,
  saveStagingFile,
  updateStagingRecord,
  type PersistedStagingRecord,
  type PersistedWaveformSummary,
} from '../services/audioStagingStore';
import { readAudioTags } from '../services/audioTags';
import {
  analyzeDecodedChannelsAsync,
  getCachedTrackAnalysis,
  setCachedTrackAnalysis,
} from '../services/bpmDetector';
import {
  loadCloudAudioCatalog,
  upsertCloudAudioCatalogEntry,
} from '../services/cloudSyncService';
import { detectTrackGenreBucket } from '../services/genreMixEngine';
import {
  parseCleanTrackMetaFromFile,
  recognizeMusicTrack,
} from '../services/musicRecognizer';
import {
  formatFileSize,
  listLocalAudio,
  resizeImageToDataUrl,
} from '../services/localAudioStore';
import {
  findSimilarTracks,
  MOOD_DEFINITIONS,
  MOOD_MAP,
  parseMusicalKey,
  resolveTrackFeatures,
} from '../services/musicAnalysis';
import { formatDuration } from '../services/spotifyClient';
import {
  analyzeRawChannels,
  decodeAudioFileToChannels,
} from '../services/waveformAnalyzer';
import type { LocalAudioTrack, LocalPlaylist, MoodId } from '../types/spotify';

type LocalSortMode =
  | 'recent'
  | 'name'
  | 'artist'
  | 'remix'
  | 'album'
  | 'genre'
  | 'duration'
  | 'bpm'
  | 'camelot'
  | 'energy'
  | 'mood';

function extractRemixLabel(trackName: string, album?: string): string {
  const match = trackName.match(/[[(]([^)\]]+)[\])]/);
  if (match && match[1]) {
    const inner = match[1].trim();
    if (!/^feat\.?/i.test(inner) && !/^ft\.?/i.test(inner) && !/^con\s/i.test(inner)) {
      return inner;
    }
  }
  return album?.trim() || '';
}

const DEFAULT_SORT_DIR: Record<LocalSortMode, 'asc' | 'desc'> = {
  recent: 'desc',
  name: 'asc',
  artist: 'asc',
  remix: 'asc',
  album: 'asc',
  genre: 'asc',
  duration: 'desc',
  bpm: 'desc',
  camelot: 'asc',
  energy: 'desc',
  mood: 'asc',
};

type DjColId =
  | 'title'
  | 'artist'
  | 'remix'
  | 'duration'
  | 'bpm'
  | 'key'
  | 'waveform'
  | 'actions';

const DJ_COL_ORDER: DjColId[] = [
  'title',
  'artist',
  'remix',
  'duration',
  'bpm',
  'key',
  'waveform',
  'actions',
];

const DJ_COL_DEFAULT_PCT: Record<DjColId, number> = {
  title: 22,
  artist: 13,
  remix: 11,
  duration: 7,
  bpm: 7,
  key: 9,
  waveform: 15,
  actions: 16,
};

const DJ_COL_MIN_PCT: Record<DjColId, number> = {
  title: 10,
  artist: 7,
  remix: 6,
  duration: 5,
  bpm: 5,
  key: 6,
  waveform: 7,
  actions: 9,
};

const DJ_COL_STORAGE_KEY = 'drck_dj_col_weights_v1';

function normalizeColWeights(raw: Record<DjColId, number>): Record<DjColId, number> {
  const next = { ...DJ_COL_DEFAULT_PCT };
  let sum = 0;
  for (const id of DJ_COL_ORDER) {
    const val = Number(raw[id]);
    const clamped = Number.isFinite(val) ? Math.max(DJ_COL_MIN_PCT[id], val) : DJ_COL_DEFAULT_PCT[id];
    next[id] = clamped;
    sum += clamped;
  }
  if (sum <= 0) return { ...DJ_COL_DEFAULT_PCT };
  const scale = 100 / sum;
  for (const id of DJ_COL_ORDER) {
    next[id] = Math.round(next[id] * scale * 100) / 100;
  }
  const roundedSum = DJ_COL_ORDER.reduce((acc, id) => acc + next[id], 0);
  next.title = Math.round((next.title + (100 - roundedSum)) * 100) / 100;
  return next;
}

function loadSavedColWeights(): Record<DjColId, number> {
  if (typeof window === 'undefined') return { ...DJ_COL_DEFAULT_PCT };
  try {
    const raw = window.localStorage.getItem(DJ_COL_STORAGE_KEY);
    if (!raw) return { ...DJ_COL_DEFAULT_PCT };
    const parsed = JSON.parse(raw) as Partial<Record<DjColId, number>>;
    return normalizeColWeights({ ...DJ_COL_DEFAULT_PCT, ...parsed });
  } catch {
    return { ...DJ_COL_DEFAULT_PCT };
  }
}

/**
 * Smart bidirectional redistribution between left side (0..boundaryIdx)
 * and right side (boundaryIdx+1..N-1). When an immediate neighbor hits its
 * minimum width, remaining delta cascades smoothly to outer columns so
 * dragging feels flexible on both sides without deadlocking.
 */
function resizeColBoundary(
  weights: Record<DjColId, number>,
  boundaryIdx: number,
  deltaPct: number
): Record<DjColId, number> {
  const vals = DJ_COL_ORDER.map((id) => weights[id]);
  const mins = DJ_COL_ORDER.map((id) => DJ_COL_MIN_PCT[id]);

  if (Math.abs(deltaPct) < 0.001) return weights;

  if (deltaPct > 0) {
    // Expand left neighbor, shrink right side cascading outward
    let remaining = deltaPct;
    let maxTakeRight = 0;
    for (let r = boundaryIdx + 1; r < vals.length; r += 1) {
      maxTakeRight += Math.max(0, vals[r] - mins[r]);
    }
    remaining = Math.min(remaining, maxTakeRight);
    if (remaining <= 0) return weights;

    let toDeduct = remaining;
    for (let r = boundaryIdx + 1; r < vals.length && toDeduct > 0; r += 1) {
      const avail = Math.max(0, vals[r] - mins[r]);
      const take = Math.min(avail, toDeduct);
      vals[r] -= take;
      toDeduct -= take;
    }
    vals[boundaryIdx] += remaining - toDeduct;
  } else {
    // Shrink left side cascading outward, expand right neighbor
    let remaining = -deltaPct;
    let maxTakeLeft = 0;
    for (let l = boundaryIdx; l >= 0; l -= 1) {
      maxTakeLeft += Math.max(0, vals[l] - mins[l]);
    }
    remaining = Math.min(remaining, maxTakeLeft);
    if (remaining <= 0) return weights;

    let toDeduct = remaining;
    for (let l = boundaryIdx; l >= 0 && toDeduct > 0; l -= 1) {
      const avail = Math.max(0, vals[l] - mins[l]);
      const take = Math.min(avail, toDeduct);
      vals[l] -= take;
      toDeduct -= take;
    }
    vals[boundaryIdx + 1] += remaining - toDeduct;
  }

  const next = {} as Record<DjColId, number>;
  let sum = 0;
  DJ_COL_ORDER.forEach((id, i) => {
    const v = Math.round(vals[i] * 100) / 100;
    next[id] = v;
    sum += v;
  });
  next[DJ_COL_ORDER[boundaryIdx]] =
    Math.round((next[DJ_COL_ORDER[boundaryIdx]] + (100 - sum)) * 100) / 100;
  return next;
}

interface TagDraft {
  name: string;
  artist: string;
  album: string;
  genre: string;
  bpm: string;
  musicalKey: string;
  mood: MoodId | '';
  lyrics: string;
  tagsText: string;
  artistImageUrl?: string;
  applyPhotoToArtist: boolean;
}

const attemptedArtistLookups = new Set<string>();
const INITIAL_VISIBLE_TRACKS = 40;
const PHOTO_LOOKUP_CONCURRENCY = 3;

interface DownloadsTrackRowProps {
  track: LocalAudioTrack;
  features: ReturnType<typeof resolveTrackFeatures>;
  rowIndex: number;
  isEs: boolean;
  isCurrent: boolean;
  playingThis: boolean;
  isLiked: boolean;
  isAnalyzed: boolean;
  isEditing: boolean;
  artistLabel: string;
  coverUrl: string | null;
  showCover: boolean;
  thumbKey: string;
  remixLabel: string;
  keyLabel: string;
  hasExplicitKey: boolean;
  isEstimatedBpm: boolean;
  localPlaylists: LocalPlaylist[];
  onPlayOrToggle: (track: LocalAudioTrack, isCurrent: boolean) => void;
  onThumbError: (thumbKey: string) => void;
  onViewArtist: (artistLabel: string) => void;
  onToggleLike: (trackId: string) => void;
  onCompare: (trackId: string) => void;
  onPlayNext: (track: LocalAudioTrack) => void;
  onAddToQueue: (track: LocalAudioTrack) => void;
  onAddToPlaylist: (playlistId: string, trackId: string) => void;
  onToggleEdit: (track: LocalAudioTrack, isEditing: boolean) => void;
  onDownload: (track: LocalAudioTrack) => void;
  onRemove: (trackId: string) => void;
}

const DownloadsTrackRow = React.memo<DownloadsTrackRowProps>(
  ({
    track,
    features,
    rowIndex,
    isEs,
    isCurrent,
    playingThis,
    isLiked,
    isAnalyzed,
    isEditing,
    artistLabel,
    coverUrl,
    showCover,
    thumbKey,
    remixLabel,
    keyLabel,
    hasExplicitKey,
    isEstimatedBpm,
    localPlaylists,
    onPlayOrToggle,
    onThumbError,
    onViewArtist,
    onToggleLike,
    onCompare,
    onPlayNext,
    onAddToQueue,
    onAddToPlaylist,
    onToggleEdit,
    onDownload,
    onRemove,
  }) => {
    const rowStripe = rowIndex % 2 === 0 ? 'bg-[#09090d]' : 'bg-[#0f1014]';
    return (
      <tr
        onDoubleClick={() => onPlayOrToggle(track, isCurrent)}
        className={`group border-b border-white/[0.04] transition-colors ${
          isCurrent
            ? 'bg-[#ff6b00]/16 hover:bg-[#ff6b00]/22'
            : `${rowStripe} hover:bg-white/[0.07]`
        }`}
      >
        {/* Artist Cover Thumbnail + Play / Pause Overlay */}
        <td className="px-1.5 py-1 text-center">
          <button
            type="button"
            onClick={() => onPlayOrToggle(track, isCurrent)}
            aria-label={
              playingThis
                ? isEs
                  ? `Pausar ${track.name}`
                  : `Pause ${track.name}`
                : isEs
                ? `Reproducir ${track.name}`
                : `Play ${track.name}`
            }
            title={artistLabel}
            className={`relative w-8 h-8 rounded-md overflow-hidden flex items-center justify-center mx-auto shrink-0 transition-all ${
              isCurrent
                ? 'ring-1 ring-[#ff6b00] bg-[#1b1410] text-[#ff6b00]'
                : 'bg-[#151821] border border-white/[0.08] text-[#38bdf8] hover:border-white/25'
            }`}
          >
            {showCover ? (
              <img
                src={coverUrl!}
                alt={artistLabel}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                onError={() => onThumbError(thumbKey)}
                className="w-full h-full object-cover"
              />
            ) : (
              <Music2 className="w-3.5 h-3.5" />
            )}
            <span
              className={`absolute inset-0 flex items-center justify-center transition-opacity ${
                isCurrent
                  ? showCover
                    ? 'bg-black/45 opacity-100 text-[#ff8b33]'
                    : 'opacity-100 text-[#ff6b00] bg-[#1b1410]/85'
                  : 'bg-black/55 opacity-0 group-hover:opacity-100 text-white'
              }`}
            >
              {playingThis ? (
                <Pause className="w-3.5 h-3.5 fill-current" />
              ) : (
                <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
              )}
            </span>
          </button>
        </td>

        {/* Título */}
        <td className="px-2.5 py-1 overflow-hidden">
          <button
            type="button"
            onClick={() => onPlayOrToggle(track, isCurrent)}
            title={`${track.name}${features.genre ? ` · ${features.genre}` : ''}${
              track.tags?.length ? ` · #${track.tags.join(' #')}` : ''
            }`}
            className={`truncate block text-left w-full font-medium transition-colors ${
              isCurrent ? 'text-[#ff9142] font-semibold' : 'text-[#e8eaef]'
            }`}
          >
            {track.name}
          </button>
        </td>

        {/* Artista */}
        <td className="px-2.5 py-1 overflow-hidden">
          <button
            type="button"
            onClick={() => onViewArtist(artistLabel)}
            title={isEs ? 'Ver en Artistas' : 'View in Artists'}
            className="truncate block text-left w-full text-[#c6cbd3] hover:text-[#ff6b00] transition-colors"
          >
            {artistLabel}
          </button>
        </td>

        {/* Remix / Álbum */}
        <td className="px-2.5 py-1 overflow-hidden text-[#9fa5b0]">
          <span className="truncate block" title={remixLabel}>
            {remixLabel}
          </span>
        </td>

        {/* Duración */}
        <td className="px-2.5 py-1 text-right font-mono-tabular text-[#d0d4dc] whitespace-nowrap overflow-hidden">
          {track.durationMs > 0 ? formatDuration(track.durationMs) : '--:--'}
        </td>

        {/* Bpm */}
        <td
          className={`px-2.5 py-1 text-right font-mono-tabular whitespace-nowrap overflow-hidden ${
            isCurrent ? 'text-[#ff9142] font-semibold' : 'text-[#e2e6ee]'
          }`}
          title={
            isEstimatedBpm
              ? isEs
                ? 'BPM estimado — pulsa Analizar para verificar'
                : 'Estimated BPM — click Analyze to verify'
              : undefined
          }
        >
          {typeof features.bpm === 'number'
            ? `${isEstimatedBpm ? '~' : ''}${features.bpm.toFixed(1)}`
            : '—'}
        </td>

        {/* Tonalidad (Key) */}
        <td
          className="px-2.5 py-1 whitespace-nowrap overflow-hidden"
          title={
            features.camelot && features.musicalKey
              ? `${features.musicalKey} · Camelot ${features.camelot}`
              : undefined
          }
        >
          <div className="flex items-center gap-1.5 text-[#d4d8df] min-w-0">
            {(isAnalyzed || hasExplicitKey) && keyLabel ? (
              <CheckCircle2
                className={`w-3.5 h-3.5 shrink-0 ${
                  isCurrent ? 'text-[#ff6b00]' : 'text-[#8c94a1]'
                }`}
              />
            ) : (
              <span className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span className="font-mono-tabular truncate">{keyLabel || '—'}</span>
          </div>
        </td>

        {/* Gráfico de Onda */}
        <td className="px-2 py-1 overflow-hidden">
          <MiniWaveform
            trackId={track.id}
            active={isCurrent}
            playing={playingThis}
            trackDurationMs={track.durationMs}
            fluid
            height={20}
          />
        </td>

        {/* Acciones */}
        <td className="px-2 py-1 overflow-hidden">
          <div className="flex items-center justify-end gap-0.5 overflow-x-auto">
            <button
              type="button"
              onClick={() => onToggleLike(track.id)}
              title={
                isLiked
                  ? isEs
                    ? 'Quitar de favoritas'
                    : 'Remove from favorites'
                  : isEs
                  ? 'Añadir a favoritas'
                  : 'Add to favorites'
              }
              aria-label={isEs ? 'Marcar favorita' : 'Toggle favorite'}
              className={`w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors ${
                isLiked
                  ? 'text-[#ff6b00]'
                  : 'text-[#9ea4af] hover:text-white hover:bg-white/10'
              }`}
            >
              <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => onCompare(track.id)}
              title={isEs ? 'Similares y comparar' : 'Similar & compare'}
              aria-label={isEs ? 'Similares y comparar' : 'Similar & compare'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9ea4af] hover:text-[#ff6b00] hover:bg-white/10 shrink-0"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onPlayNext(track)}
              title={isEs ? 'Sonar siguiente' : 'Play next'}
              aria-label={isEs ? 'Sonar siguiente' : 'Play next'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9ea4af] hover:text-white hover:bg-white/10 shrink-0"
            >
              <ListEnd className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onAddToQueue(track)}
              title={isEs ? 'Añadir a la cola' : 'Add to queue'}
              aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9ea4af] hover:text-white hover:bg-white/10 shrink-0"
            >
              <ListPlus className="w-3.5 h-3.5" />
            </button>

            {localPlaylists.length > 0 && (
              <select
                aria-label={isEs ? 'Añadir a playlist local' : 'Add to local playlist'}
                defaultValue=""
                onChange={(e) => {
                  const plId = e.target.value;
                  if (plId) onAddToPlaylist(plId, track.id);
                  e.target.value = '';
                }}
                className="h-5 w-16 rounded bg-[#14151a] border border-white/12 text-[10px] text-[#c8ccd4] px-0.5 focus:border-[#ff6b00] focus:outline-none"
              >
                <option value="">+</option>
                {localPlaylists.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => onToggleEdit(track, isEditing)}
              title={isEs ? 'Editar artista y foto' : 'Edit artist & photo'}
              aria-label={isEs ? 'Editar artista y foto' : 'Edit artist & photo'}
              className={`w-6 h-6 rounded flex items-center justify-center shrink-0 transition-colors ${
                isEditing
                  ? 'bg-[#ff6b00] text-black'
                  : 'text-[#9ea4af] hover:text-white hover:bg-white/10'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onDownload(track)}
              title={isEs ? 'Descargar copia' : 'Download copy'}
              aria-label={isEs ? 'Descargar copia' : 'Download copy'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9ea4af] hover:text-white hover:bg-white/10 shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => onRemove(track.id)}
              title={isEs ? 'Eliminar audio' : 'Delete audio'}
              aria-label={isEs ? 'Eliminar audio' : 'Delete audio'}
              className="w-6 h-6 rounded flex items-center justify-center text-[#9ea4af] hover:text-red-400 hover:bg-white/10 shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </td>
      </tr>
    );
  }
);
DownloadsTrackRow.displayName = 'DownloadsTrackRow';

export const DownloadsPage: React.FC = () => {
  const { prefs, navigate, notify } = useAuth();
  const { cloudUser, cloudSyncing, lastSyncedAt, signInCloud } = useCloudSync();
  const {
    localTracks,
    activeLocalTrackId,
    isPlaying,
    storagePersisted,
    verifiedLocalIds,
    likedLocalIds,
    localPlaylists,
    analysisVersion,
    getTrackAnalysis,
    analyzeSingleLocalTrack,
    analyzeAllLocalTracks,
    fetchAndSaveLyricsForTrack,
    uploadLocalAudio,
    playLocalTrack,
    togglePlay,
    removeLocalTrack,
    toggleLikeLocalTrack,
    addToQueue,
    playNextInQueue,
    addTrackToLocalPlaylist,
    saveLocalLibraryToDevice,
    downloadLocalTrack,
    updateLocalTrackMeta,
    scanLocalAudioTags,
    setLocalArtistPhoto,
    fetchArtistPhoto,
    fetchAllArtistPhotos,
    syncWithCloud,
  } = usePlayer();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);

  const [colWeights, setColWeights] = useState<Record<DjColId, number>>(loadSavedColWeights);
  const [draggingBoundary, setDraggingBoundary] = useState<number | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [scanningTags, setScanningTags] = useState(false);
  const [fetchingPhotos, setFetchingPhotos] = useState(false);
  const [searchingSinglePhoto, setSearchingSinglePhoto] = useState(false);
  const [analyzingBatch, setAnalyzingBatch] = useState(false);
  const [failedThumbIds, setFailedThumbIds] = useState<Set<string>>(() => new Set());
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [analyzingTrackId, setAnalyzingTrackId] = useState<string | null>(null);
  const [fetchingLyricsId, setFetchingLyricsId] = useState<string | null>(null);
  const [searchText, setSearchText] = useState('');
  const [moodFilter, setMoodFilter] = useState<MoodId | 'all'>('all');
  const [sortMode, setSortMode] = useState<LocalSortMode>('bpm');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [recOffset, setRecOffset] = useState(0);
  const [visibleCount, setVisibleCount] = useState(INITIAL_VISIBLE_TRACKS);
  const [stagedItems, setStagedItems] = useState<StagedAudioItem[]>([]);
  const [stagingAnalyzing, setStagingAnalyzing] = useState(false);
  const [distributingId, setDistributingId] = useState<string | null>(null);
  const [distributingBulk, setDistributingBulk] = useState(false);
  const [stagingProgressText, setStagingProgressText] = useState('');
  const stagingAbortRef = useRef<AbortController | null>(null);
  const stagedItemsRef = useRef<StagedAudioItem[]>([]);
  const localTracksRef = useRef<LocalAudioTrack[]>(localTracks);

  useEffect(() => {
    stagedItemsRef.current = stagedItems;
  }, [stagedItems]);

  useEffect(() => {
    localTracksRef.current = localTracks;
  }, [localTracks]);

  // Restore persistently stored staging inbox on mount so pending/analyzed tracks survive reloads
  useEffect(() => {
    let active = true;
    void (async () => {
      const saved = await listStagingRecords();
      if (!active || saved.length === 0) return;
      const existingTracks = localTracksRef.current;
      const restored: StagedAudioItem[] = saved.map((rec) => {
        const isDup = existingTracks.some(
          (tr) => tr.fileName === rec.fileName && tr.sizeBytes === rec.sizeBytes
        );
        if (rec.summary && rec.analyzedAt) {
          saveCachedStagingAnalysis(rec.fileName, rec.sizeBytes, {
            summary: rec.summary,
            ...(rec.cachedAnalysis ? { cachedAnalysis: rec.cachedAnalysis } : {}),
            ...(rec.bpmTag ? { bpmTag: rec.bpmTag } : {}),
            ...(rec.keyTag ? { keyTag: rec.keyTag } : {}),
            ...(rec.genreTag ? { genreTag: rec.genreTag } : {}),
            analyzedAt: rec.analyzedAt,
          });
          return {
            ...rec,
            status: isDup ? 'duplicate' : 'ready',
            selected: isDup ? false : rec.selected,
          };
        }
        const hit = getCachedStagingAnalysis(rec.fileName, rec.sizeBytes);
        if (hit) {
          return {
            ...rec,
            summary: hit.summary,
            ...(hit.cachedAnalysis ? { cachedAnalysis: hit.cachedAnalysis } : {}),
            ...(rec.bpmTag ? {} : hit.bpmTag ? { bpmTag: hit.bpmTag } : {}),
            ...(rec.keyTag ? {} : hit.keyTag ? { keyTag: hit.keyTag } : {}),
            ...(rec.genreTag ? {} : hit.genreTag ? { genreTag: hit.genreTag } : {}),
            analyzedAt: hit.analyzedAt,
            status: isDup ? 'duplicate' : 'ready',
            selected: false,
          };
        }
        return {
          ...rec,
          status: isDup ? 'duplicate' : rec.status,
          selected: isDup ? false : rec.selected,
        };
      });
      stagedItemsRef.current = restored;
      setStagedItems(restored);
    })();
    return () => {
      active = false;
      stagingAbortRef.current?.abort();
    };
  }, []);

  // Pull permanent cloud audio catalog with a 5-min session TTL so revisiting Downloads never re-fetches 500 docs
  const pulledCatalogUidRef = useRef<string | null>(null);
  useEffect(() => {
    const uid = cloudUser?.emailVerified ? cloudUser.uid : null;
    if (!uid || pulledCatalogUidRef.current === uid) return;
    pulledCatalogUidRef.current = uid;
    let active = true;
    const ttlKey = `drck_audio_catalog_pulled_at:${uid}`;
    const CATALOG_TTL_MS = 5 * 60 * 1000;
    let recentlyPulled = false;
    try {
      const ts = Number(window.sessionStorage.getItem(ttlKey) || 0);
      recentlyPulled = Number.isFinite(ts) && ts > 0 && Date.now() - ts < CATALOG_TTL_MS;
    } catch {
      recentlyPulled = false;
    }
    void (async () => {
      try {
        await hydratePermanentCatalog();
        if (!recentlyPulled) {
          const remote = await loadCloudAudioCatalog();
          if (!active) return;
          try {
            window.sessionStorage.setItem(ttlKey, String(Date.now()));
          } catch {
            // ignore sessionStorage quota errors
          }
          if (remote.length > 0) {
            await mergePermanentCatalogEntries(remote);
          }
        }
        // Immediately enrich any pending staging items with recognized analysis
        const currentItems = stagedItemsRef.current;
        if (currentItems.length === 0) return;
        let changed = false;
        const nextItems = currentItems.map((item) => {
          if (item.summary && item.analyzedAt) return item;
          const hit = getCachedStagingAnalysis(item.fileName, item.sizeBytes);
          if (!hit) return item;
          changed = true;
          const isDup = localTracksRef.current.some(
            (tr) => tr.fileName === item.fileName && tr.sizeBytes === item.sizeBytes
          );
          return {
            ...item,
            summary: hit.summary,
            ...(hit.cachedAnalysis ? { cachedAnalysis: hit.cachedAnalysis } : {}),
            ...(item.bpmTag ? {} : hit.bpmTag ? { bpmTag: hit.bpmTag } : {}),
            ...(item.keyTag ? {} : hit.keyTag ? { keyTag: hit.keyTag } : {}),
            ...(item.genreTag ? {} : hit.genreTag ? { genreTag: hit.genreTag } : {}),
            analyzedAt: hit.analyzedAt,
            status: isDup ? ('duplicate' as const) : ('ready' as const),
            selected: isDup ? false : item.selected,
          };
        });
        if (changed && active) {
          stagedItemsRef.current = nextItems;
          setStagedItems(nextItems);
        }
      } catch {
        // non-fatal offline fallback: local permanent IndexedDB catalog still works
      }
    })();
    return () => {
      active = false;
    };
  }, [cloudUser?.emailVerified, cloudUser?.uid]);

  // Keep duplicate flag in sync as localTracks hydrates from IndexedDB
  useEffect(() => {
    if (localTracks.length === 0) return;
    setStagedItems((prev) => {
      if (prev.length === 0) return prev;
      let changed = false;
      const next = prev.map((item) => {
        const isDup = localTracks.some(
          (tr) => tr.fileName === item.fileName && tr.sizeBytes === item.sizeBytes
        );
        if (isDup && item.status !== 'duplicate') {
          changed = true;
          return { ...item, status: 'duplicate' as const, selected: false };
        }
        return item;
      });
      return changed ? next : prev;
    });
  }, [localTracks]);

  useEffect(() => {
    try {
      window.localStorage.setItem(DJ_COL_STORAGE_KEY, JSON.stringify(colWeights));
    } catch {
      // ignore storage quota errors
    }
  }, [colWeights]);

  const isCustomColLayout = useMemo(
    () =>
      DJ_COL_ORDER.some(
        (id) => Math.abs(colWeights[id] - DJ_COL_DEFAULT_PCT[id]) > 0.25
      ),
    [colWeights]
  );

  const resetColWeights = () => {
    setColWeights({ ...DJ_COL_DEFAULT_PCT });
  };

  const startColResize = (
    e: React.PointerEvent<HTMLDivElement>,
    boundaryIdx: number
  ) => {
    e.preventDefault();
    e.stopPropagation();
    const tableWidth = Math.max(
      640,
      (tableRef.current?.getBoundingClientRect().width || 960) - 46
    );
    const startX = e.clientX;
    const startWeights = { ...colWeights };
    setDraggingBoundary(boundaryIdx);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const deltaPct = (dx / tableWidth) * 100;
      setColWeights(resizeColBoundary(startWeights, boundaryIdx, deltaPct));
    };

    const onUp = () => {
      setDraggingBoundary(null);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeKeyDown = (
    e: React.KeyboardEvent<HTMLDivElement>,
    boundaryIdx: number
  ) => {
    const step = e.shiftKey ? 5 : 2;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setColWeights((prev) => resizeColBoundary(prev, boundaryIdx, step));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setColWeights((prev) => resizeColBoundary(prev, boundaryIdx, -step));
    }
  };

  const autoFitColumn = (boundaryIdx: number) => {
    const colId = DJ_COL_ORDER[boundaryIdx];
    const tableWidth = Math.max(
      640,
      (tableRef.current?.getBoundingClientRect().width || 960) - 46
    );
    let maxChars = 8;
    const sample = visibleTracks.slice(0, 60);
    if (colId === 'title') {
      maxChars = Math.max(10, ...sample.map(({ track }) => track.name.length));
    } else if (colId === 'artist') {
      maxChars = Math.max(
        8,
        ...sample.map(({ track }) => (track.artist || 'Archivo local').length)
      );
    } else if (colId === 'remix') {
      maxChars = Math.max(
        6,
        ...sample.map(({ track, features }) => extractRemixLabel(track.name, features.album).length)
      );
    } else if (colId === 'duration' || colId === 'bpm') {
      maxChars = 7;
    } else if (colId === 'key') {
      maxChars = 11;
    } else if (colId === 'waveform') {
      setColWeights((prev) => resizeColBoundary(prev, boundaryIdx, 18 - prev.waveform));
      return;
    } else if (colId === 'actions') {
      setColWeights((prev) => resizeColBoundary(prev, boundaryIdx, 16 - prev.actions));
      return;
    }
    const idealPx = Math.min(340, Math.max(66, maxChars * 7.2 + 28));
    const idealPct = (idealPx / tableWidth) * 100;
    const clampedPct = Math.max(DJ_COL_MIN_PCT[colId], Math.min(40, idealPct));
    setColWeights((prev) => resizeColBoundary(prev, boundaryIdx, clampedPct - prev[colId]));
  };

  const renderResizeHandle = (boundaryIdx: number) => {
    const isActive = draggingBoundary === boundaryIdx;
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        aria-label={isEs ? 'Ajustar ancho de columna' : 'Resize column'}
        title={
          isEs
            ? 'Arrastra hacia ambos lados · Doble clic para autoajustar'
            : 'Drag either side · Double-click to auto-fit'
        }
        onPointerDown={(e) => startColResize(e, boundaryIdx)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          autoFitColumn(boundaryIdx);
        }}
        onKeyDown={(e) => handleResizeKeyDown(e, boundaryIdx)}
        className="absolute top-0 bottom-0 -right-[6px] z-20 w-3 cursor-col-resize touch-none group/handle flex items-center justify-center focus:outline-none"
      >
        <span
          className={`w-[2px] h-full transition-colors ${
            isActive
              ? 'bg-[#ff6b00]'
              : 'bg-transparent group-hover/handle:bg-[#ff6b00]/80 group-focus/handle:bg-[#ff6b00]'
          }`}
        />
      </div>
    );
  };
  const [draft, setDraft] = useState<TagDraft>({
    name: '',
    artist: '',
    album: '',
    genre: '',
    bpm: '',
    musicalKey: '',
    mood: '',
    lyrics: '',
    tagsText: '',
    artistImageUrl: undefined,
    applyPhotoToArtist: true,
  });

  const isEs = prefs.language === 'es';

  const totalSizeBytes = useMemo(
    () => localTracks.reduce((sum, item) => sum + (item.sizeBytes || 0), 0),
    [localTracks]
  );

  // Automatically look up artist photos once per session with limited concurrency
  useEffect(() => {
    const toLookup: string[] = [];
    for (const track of localTracks) {
      const name = (track.artist || '').trim();
      const lower = name.toLowerCase();
      if (
        !track.artistImageUrl &&
        name &&
        lower !== 'archivo local' &&
        lower !== 'local file' &&
        !attemptedArtistLookups.has(lower)
      ) {
        attemptedArtistLookups.add(lower);
        toLookup.push(name);
      }
    }
    if (toLookup.length === 0) return;

    let cancelled = false;
    (async () => {
      for (let i = 0; i < toLookup.length; i += PHOTO_LOOKUP_CONCURRENCY) {
        if (cancelled) return;
        const batch = toLookup.slice(i, i + PHOTO_LOOKUP_CONCURRENCY);
        await Promise.all(batch.map((artist) => fetchArtistPhoto(artist, { silent: true })));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [fetchArtistPhoto, localTracks]);

  const artistPhotoMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const track of localTracks) {
      const key = (track.artist || '').trim().toLowerCase();
      if (!key || key === 'archivo local' || key === 'local file') continue;
      if (!map.has(key) && track.artistImageUrl) {
        map.set(key, track.artistImageUrl);
      }
    }
    return map;
  }, [localTracks]);

  const enrichedTracks = useMemo(() => {
    void analysisVersion;
    return localTracks.map((track) => ({
      track,
      features: resolveTrackFeatures(track, getTrackAnalysis(track.id)),
    }));
  }, [analysisVersion, getTrackAnalysis, localTracks]);

  const moodCounts = useMemo(() => {
    const counts: Record<MoodId, number> = {
      fiesta: 0,
      alegre: 0,
      ritmo: 0,
      triste: 0,
      chill: 0,
    };
    for (const item of enrichedTracks) {
      counts[item.features.mood] += 1;
    }
    return counts;
  }, [enrichedTracks]);

  const filteredAndSortedTracks = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    const filtered = enrichedTracks.filter(({ track, features }) => {
      if (moodFilter !== 'all' && features.mood !== moodFilter) return false;
      if (!q) return true;
      const moodInfo = MOOD_MAP[features.mood];
      return (
        track.name.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        (track.album || '').toLowerCase().includes(q) ||
        features.genre.toLowerCase().includes(q) ||
        (features.camelot || '').toLowerCase().includes(q) ||
        (features.musicalKey || '').toLowerCase().includes(q) ||
        (features.bpm ? String(Math.round(features.bpm)).includes(q) : false) ||
        moodInfo.labelEs.toLowerCase().includes(q) ||
        moodInfo.labelEn.toLowerCase().includes(q) ||
        features.lyrics.toLowerCase().includes(q) ||
        (track.tags || []).some((tag) => tag.toLowerCase().includes(q))
      );
    });

    const sorted = [...filtered];
    const dir = sortDir === 'asc' ? 1 : -1;
    sorted.sort((a, b) => {
      switch (sortMode) {
        case 'name':
          return dir * a.track.name.localeCompare(b.track.name, isEs ? 'es' : 'en');
        case 'artist':
          return dir * a.track.artist.localeCompare(b.track.artist, isEs ? 'es' : 'en');
        case 'remix': {
          const ra = extractRemixLabel(a.track.name, a.features.album);
          const rb = extractRemixLabel(b.track.name, b.features.album);
          if (!ra && rb) return 1;
          if (ra && !rb) return -1;
          return dir * ra.localeCompare(rb, isEs ? 'es' : 'en');
        }
        case 'album': {
          const aa = (a.features.album || '').trim();
          const ab = (b.features.album || '').trim();
          if (!aa && ab) return 1;
          if (aa && !ab) return -1;
          return dir * aa.localeCompare(ab, isEs ? 'es' : 'en');
        }
        case 'genre': {
          const ga = (a.features.genre || '').trim();
          const gb = (b.features.genre || '').trim();
          if (!ga && gb) return 1;
          if (ga && !gb) return -1;
          return dir * ga.localeCompare(gb, isEs ? 'es' : 'en');
        }
        case 'duration':
          return dir * ((a.track.durationMs || 0) - (b.track.durationMs || 0));
        case 'bpm': {
          const ba = a.features.bpm ?? null;
          const bb = b.features.bpm ?? null;
          if (ba === null && bb === null) return 0;
          if (ba === null) return 1;
          if (bb === null) return -1;
          return dir * (ba - bb);
        }
        case 'camelot': {
          const ca = (a.features.camelot || '').trim();
          const cb = (b.features.camelot || '').trim();
          if (!ca && cb) return 1;
          if (ca && !cb) return -1;
          return dir * ca.localeCompare(cb, undefined, { numeric: true });
        }
        case 'energy':
          return dir * ((a.features.energy ?? -1) - (b.features.energy ?? -1));
        case 'mood':
          return dir * a.features.mood.localeCompare(b.features.mood);
        case 'recent':
        default: {
          const tsA =
            typeof a.track.addedAt === 'number'
              ? a.track.addedAt
              : Date.parse(String(a.track.addedAt || '')) || 0;
          const tsB =
            typeof b.track.addedAt === 'number'
              ? b.track.addedAt
              : Date.parse(String(b.track.addedAt || '')) || 0;
          return dir * (tsA - tsB);
        }
      }
    });
    return sorted;
  }, [enrichedTracks, isEs, moodFilter, searchText, sortDir, sortMode]);

  const handleSortColumn = (col: LocalSortMode) => {
    if (sortMode === col) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortMode(col);
      setSortDir(DEFAULT_SORT_DIR[col]);
    }
  };

  const renderSortIcon = (col: LocalSortMode) => {
    if (sortMode !== col) return null;
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#ff6b00] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#ff6b00] shrink-0" />
    );
  };

  const getAriaSort = (col: LocalSortMode): 'ascending' | 'descending' | 'none' => {
    if (sortMode !== col) return 'none';
    return sortDir === 'asc' ? 'ascending' : 'descending';
  };

  const visibleTracks = useMemo(
    () => filteredAndSortedTracks.slice(0, visibleCount),
    [filteredAndSortedTracks, visibleCount]
  );
  const remainingTrackCount = Math.max(0, filteredAndSortedTracks.length - visibleTracks.length);

  // Compute harmonic LiveFeedback recommendations anchored on active or top visible track
  const liveRecommendations = useMemo(() => {
    void analysisVersion;
    if (localTracks.length < 2) return [];
    const anchor =
      (activeLocalTrackId && localTracks.find((t) => t.id === activeLocalTrackId)) ||
      visibleTracks[0]?.track ||
      localTracks[0];
    if (!anchor) return [];
    return findSimilarTracks(anchor, localTracks, {
      getAnalysis: (id) => getTrackAnalysis(id),
      limit: 6,
    });
  }, [activeLocalTrackId, analysisVersion, getTrackAnalysis, localTracks, visibleTracks]);

  const activeRecommendation =
    liveRecommendations.length > 0
      ? liveRecommendations[((recOffset % liveRecommendations.length) + liveRecommendations.length) % liveRecommendations.length]
      : null;

  const sortSummaryLabel = useMemo(() => {
    const labelsEs: Record<LocalSortMode, string> = {
      recent: 'Recientes',
      name: 'Título',
      artist: 'Artista',
      remix: 'Remix / Álbum',
      album: 'Álbum',
      genre: 'Género',
      duration: 'Duración',
      bpm: 'BPM',
      camelot: 'Tonalidad',
      energy: 'Energía',
      mood: 'Ánimo',
    };
    const labelsEn: Record<LocalSortMode, string> = {
      recent: 'Recent',
      name: 'Title',
      artist: 'Artist',
      remix: 'Remix / Album',
      album: 'Album',
      genre: 'Genre',
      duration: 'Duration',
      bpm: 'BPM',
      camelot: 'Key',
      energy: 'Energy',
      mood: 'Mood',
    };
    return (isEs ? labelsEs : labelsEn)[sortMode];
  }, [isEs, sortMode]);

  const toPersistedRecord = (item: StagedAudioItem): PersistedStagingRecord => ({
    ...item,
    status: item.status === 'analyzing' ? 'pending' : item.status,
  });

  const commitStagedItemUpdate = async (
    id: string,
    updater: (current: StagedAudioItem) => StagedAudioItem,
    persist = true
  ) => {
    const existing = stagedItemsRef.current.find((it) => it.id === id);
    if (!existing) return;
    const updated = updater(existing);
    const nextList = stagedItemsRef.current.map((it) => (it.id === id ? updated : it));
    stagedItemsRef.current = nextList;
    setStagedItems(nextList);
    if (persist) {
      await updateStagingRecord(toPersistedRecord(updated));
    }
  };

  const runAnalysisForIds = async (
    targetIds: string[],
    memoryFiles?: Map<string, File>,
    opts?: { force?: boolean }
  ) => {
    // Auto-skip items that already have saved analysis unless explicitly forced
    const filteredIds = targetIds.filter((id) => {
      const current = stagedItemsRef.current.find((it) => it.id === id);
      if (!current) return false;
      if (!opts?.force && current.summary && current.analyzedAt && current.status === 'ready') {
        return false;
      }
      return true;
    });
    if (filteredIds.length === 0) return;

    stagingAbortRef.current?.abort();
    const controller = new AbortController();
    stagingAbortRef.current = controller;

    setStagingAnalyzing(true);
    setStagingProgressText(
      isEs ? `0 / ${filteredIds.length} analizadas` : `0 / ${filteredIds.length} analyzed`
    );

    // Mark queued items as analyzing in UI
    const targetSet = new Set(filteredIds);
    const marked = stagedItemsRef.current.map((item) =>
      targetSet.has(item.id) && item.status !== 'duplicate'
        ? { ...item, status: 'analyzing' as const, error: undefined }
        : item
    );
    stagedItemsRef.current = marked;
    setStagedItems(marked);

    try {
      for (let i = 0; i < filteredIds.length; i += 1) {
        if (controller.signal.aborted) break;
        const id = filteredIds[i];
        const current = stagedItemsRef.current.find((it) => it.id === id);
        if (!current) continue;

        setStagingProgressText(
          isEs
            ? `Analizando ${i + 1} / ${filteredIds.length}: ${current.fileName}`
            : `Analyzing ${i + 1} / ${filteredIds.length}: ${current.fileName}`
        );

        try {
          // Fast path: if already analyzed before, read instantly without decoding audio
          if (!opts?.force) {
            const cachedHit = getCachedStagingAnalysis(current.fileName, current.sizeBytes);
            if (cachedHit) {
              const isDup = localTracksRef.current.some(
                (tr) => tr.fileName === current.fileName && tr.sizeBytes === current.sizeBytes
              );
              const detectedKey =
                cachedHit.keyTag ||
                cachedHit.cachedAnalysis?.camelot ||
                cachedHit.cachedAnalysis?.musicalKey ||
                undefined;
              let recGenre = current.genreTag || cachedHit.genreTag || undefined;
              let recArtist = current.artist || cachedHit.artist || undefined;
              let recAlbum = current.album || cachedHit.album || undefined;
              let recTitle = current.title || cachedHit.title || undefined;

              const localCheck = detectTrackGenreBucket({
                name: recTitle || current.fileName,
                artist: recArtist || '',
                album: recAlbum,
                genre: recGenre,
                fileName: current.fileName,
              });
              if (!localCheck.genreId || !recArtist || !recAlbum) {
                const recognized = await recognizeMusicTrack({
                  fileName: current.fileName,
                  title: recTitle,
                  artist: recArtist,
                  album: recAlbum,
                  genre: recGenre,
                  signal: controller.signal,
                });
                if (recognized.genreLabel) recGenre = recognized.genreLabel;
                else if (!recGenre && recognized.rawGenre) recGenre = recognized.rawGenre;
                if (recognized.artist && (!recArtist || recArtist.toLowerCase() === 'archivo local' || recArtist.toLowerCase() === 'local file')) {
                  recArtist = recognized.artist;
                }
                if (recognized.album && !recAlbum) recAlbum = recognized.album;
                if (recognized.title && (!recTitle || recTitle === current.fileName.replace(/\.[^.]+$/, ''))) {
                  recTitle = recognized.title;
                }
              } else if (!recGenre && localCheck.label) {
                recGenre = localCheck.label;
              }

              if (recGenre !== cachedHit.genreTag || recArtist !== cachedHit.artist || recAlbum !== cachedHit.album) {
                saveCachedStagingAnalysis(current.fileName, current.sizeBytes, {
                  ...cachedHit,
                  ...(recTitle ? { title: recTitle } : {}),
                  ...(recArtist ? { artist: recArtist } : {}),
                  ...(recAlbum ? { album: recAlbum } : {}),
                  ...(recGenre ? { genreTag: recGenre } : {}),
                });
              }

              await commitStagedItemUpdate(id, (item) => ({
                ...item,
                summary: cachedHit.summary,
                ...(cachedHit.cachedAnalysis ? { cachedAnalysis: cachedHit.cachedAnalysis } : {}),
                ...(item.bpmTag ? {} : cachedHit.bpmTag ? { bpmTag: cachedHit.bpmTag } : {}),
                ...(item.keyTag ? {} : detectedKey ? { keyTag: detectedKey } : {}),
                ...(recGenre ? { genreTag: recGenre } : {}),
                ...(recArtist && (!item.artist || item.artist.toLowerCase() === 'archivo local' || item.artist.toLowerCase() === 'local file') ? { artist: recArtist } : {}),
                ...(recAlbum && !item.album ? { album: recAlbum } : {}),
                ...(recTitle && (!item.title || item.title === item.fileName.replace(/\.[^.]+$/, '')) ? { title: recTitle } : {}),
                analyzedAt: cachedHit.analyzedAt,
                error: undefined,
                status: isDup ? 'duplicate' : 'ready',
                selected: false,
              }));
              continue;
            }
          }

          const file = memoryFiles?.get(id) ?? (await getStagingFile(id));
          if (!file) {
            throw new Error(
              isEs
                ? 'No se encontró el archivo guardado en la bandeja.'
                : 'Stored staging audio file not found.'
            );
          }

          // Decode ONCE and reuse the same PCM channels for both waveform and BPM/Key/Energy DSP
          const decoded = await decodeAudioFileToChannels(file, controller.signal);
          if (controller.signal.aborted) break;

          const analysis = analyzeRawChannels(
            decoded.channelData,
            {
              fileName: file.name,
              format: decoded.format,
              mimeType: file.type || '',
              sampleRate: decoded.sampleRate,
              fileSizeBytes: file.size,
              bitDepth: decoded.bitDepth,
              warnings: decoded.warnings,
              aiffDecodedViaFallback: decoded.aiffDecodedViaFallback,
            },
            { bins: 180, signal: controller.signal }
          );
          if (controller.signal.aborted) break;

          let dsp = current.cachedAnalysis;
          if (!dsp?.analyzed || opts?.force) {
            try {
              const detected = await analyzeDecodedChannelsAsync(
                `staging:${id}`,
                decoded.channelData,
                decoded.sampleRate,
                { force: Boolean(opts?.force), persist: true, signal: controller.signal }
              );
              if (detected.analyzed) {
                dsp = detected;
              }
            } catch {
              // keep waveform summary even if optional DSP analysis fails
            }
          }

          const summary: PersistedWaveformSummary = {
            format: analysis.format,
            durationSec: analysis.durationSec,
            sampleRate: analysis.sampleRate,
            channels: analysis.channels,
            bitDepth: analysis.bitDepth ?? null,
            peakDbfs: analysis.peakDbfs,
            truePeakDbfs: analysis.truePeakDbfs,
            rmsDbfs: analysis.rmsDbfs,
            crestFactorDb: analysis.crestFactorDb,
            clippingPercent: analysis.clippingPercent,
            clippingProbable: analysis.clippingProbable,
            previewPeaks: compactPreviewPeaks(analysis.peaks, 32),
          };

          const isDup = localTracksRef.current.some(
            (tr) => tr.fileName === current.fileName && tr.sizeBytes === current.sizeBytes
          );
          const nextStatus: PersistedStagingRecord['status'] = isDup ? 'duplicate' : 'ready';
          const analyzedAt = new Date().toISOString();
          const detectedKey = dsp?.camelot || dsp?.musicalKey || undefined;
          const resolvedBpm = current.bpmTag ?? (dsp?.bpm ? Math.round(dsp.bpm) : undefined);

          // Recognize song title, artist, album, and strict MX genre (local rules + iTunes MX / Deezer lookup)
          const recognized = await recognizeMusicTrack({
            fileName: current.fileName,
            title: current.title || current.fileName,
            artist: current.artist || '',
            album: current.album,
            genre: current.genreTag,
            signal: controller.signal,
          });
          const resolvedTitle =
            current.title && current.title !== current.fileName.replace(/\.[^.]+$/, '')
              ? current.title
              : recognized.title || current.title;
          const resolvedArtist =
            current.artist &&
            current.artist.toLowerCase() !== 'archivo local' &&
            current.artist.toLowerCase() !== 'local file'
              ? current.artist
              : recognized.artist || current.artist;
          const resolvedAlbum = current.album || recognized.album || undefined;
          const resolvedGenre =
            recognized.genreLabel || current.genreTag || recognized.rawGenre || undefined;

          // Save permanently in local IndexedDB catalog + memory map so future re-loads are instant (0ms)
          const catalogEntry = {
            summary,
            ...(dsp ? { cachedAnalysis: dsp } : {}),
            ...(resolvedBpm ? { bpmTag: resolvedBpm } : {}),
            ...(current.keyTag || detectedKey ? { keyTag: current.keyTag || detectedKey } : {}),
            ...(resolvedGenre ? { genreTag: resolvedGenre } : {}),
            ...(resolvedTitle ? { title: resolvedTitle } : {}),
            ...(resolvedArtist ? { artist: resolvedArtist } : {}),
            ...(resolvedAlbum ? { album: resolvedAlbum } : {}),
            analyzedAt,
          };
          saveCachedStagingAnalysis(current.fileName, current.sizeBytes, catalogEntry);

          // Also persist compact analysis metrics permanently in Firestore when signed in
          if (cloudUser?.emailVerified) {
            void upsertCloudAudioCatalogEntry({
              fingerprint: getAnalysisFingerprintKey(current.fileName, current.sizeBytes),
              fileName: current.fileName,
              sizeBytes: current.sizeBytes,
              ...catalogEntry,
            }).catch(() => {});
          }

          await commitStagedItemUpdate(id, (item) => ({
            ...item,
            summary,
            ...(dsp ? { cachedAnalysis: dsp } : {}),
            ...(item.bpmTag ? {} : dsp?.bpm ? { bpmTag: Math.round(dsp.bpm) } : {}),
            ...(item.keyTag ? {} : detectedKey ? { keyTag: detectedKey } : {}),
            ...(resolvedGenre ? { genreTag: resolvedGenre } : {}),
            ...(resolvedTitle && (!item.title || item.title === item.fileName.replace(/\.[^.]+$/, '')) ? { title: resolvedTitle } : {}),
            ...(resolvedArtist && (!item.artist || item.artist.toLowerCase() === 'archivo local' || item.artist.toLowerCase() === 'local file') ? { artist: resolvedArtist } : {}),
            ...(resolvedAlbum && !item.album ? { album: resolvedAlbum } : {}),
            analyzedAt,
            error: undefined,
            status: nextStatus,
            selected: false,
          }));

          // Yield one tick so UI stays responsive while processing multiple large files
          await new Promise((resolve) => setTimeout(resolve, 0));
        } catch (err) {
          if ((err as DOMException)?.name === 'AbortError') break;
          const message =
            err instanceof Error
              ? err.message
              : isEs
                ? 'No se pudo analizar este archivo.'
                : 'Could not analyze this file.';
          await commitStagedItemUpdate(id, (item) => ({
            ...item,
            status: 'error',
            selected: false,
            error: message,
          }));
        }
      }
    } finally {
      if (stagingAbortRef.current === controller) {
        setStagingAnalyzing(false);
        setStagingProgressText('');
      }
    }
  };

  const handleFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    const picked = Array.from(files).filter((f) =>
      /^audio\//i.test(f.type) || /\.(mp3|wav|m4a|ogg|flac|aac|opus|aiff|aif)$/i.test(f.name)
    );
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (picked.length === 0) {
      notify(
        isEs
          ? 'Selecciona archivos de audio válidos (MP3, WAV, FLAC, M4A, OGG, AAC, AIFF).'
          : 'Select valid audio files (MP3, WAV, FLAC, M4A, OGG, AAC, AIFF).',
        'warning'
      );
      return;
    }

    // Store ALL uploaded files persistently in staging BEFORE distributing to Albums & Artists
    const newlyStored: StagedAudioItem[] = [];
    const memoryFiles = new Map<string, File>();
    const idsToAnalyze: string[] = [];
    let skippedInInbox = 0;

    for (let idx = 0; idx < picked.length; idx += 1) {
      const file = picked[idx];
      const alreadyStaged =
        stagedItemsRef.current.some(
          (it) => it.fileName === file.name && it.sizeBytes === file.size
        ) ||
        newlyStored.some((it) => it.fileName === file.name && it.sizeBytes === file.size);
      if (alreadyStaged) {
        skippedInInbox += 1;
        continue;
      }

      const matchedTrack = localTracksRef.current.find(
        (tr) => tr.fileName === file.name && tr.sizeBytes === file.size
      );
      const isDuplicate = Boolean(matchedTrack);

      // Read file bytes ONCE and reuse for both ID3 tags and IndexedDB staging storage
      let rawBuf: ArrayBuffer | undefined;
      let tags: ReturnType<typeof readAudioTags> = {};
      try {
        rawBuf = await file.arrayBuffer();
        tags = readAudioTags(rawBuf.slice(0));
      } catch {
        rawBuf = undefined;
        tags = {};
      }

      // Check instant fingerprint cache + existing library analysis cache (0ms read)
      const cachedHit = getCachedStagingAnalysis(file.name, file.size);
      const libraryCached = matchedTrack ? getCachedTrackAnalysis(matchedTrack.id) : null;
      const instantDsp =
        cachedHit?.cachedAnalysis?.analyzed
          ? cachedHit.cachedAnalysis
          : libraryCached?.analyzed
            ? libraryCached
            : undefined;
      const instantKey =
        tags.musicalKey ||
        cachedHit?.keyTag ||
        instantDsp?.camelot ||
        instantDsp?.musicalKey ||
        undefined;
      const instantBpm =
        tags.bpm ||
        cachedHit?.bpmTag ||
        (instantDsp?.bpm ? Math.round(instantDsp.bpm) : undefined);

      const id = `stage_${Date.now()}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
      const hasInstantSummary = Boolean(cachedHit?.summary && cachedHit?.analyzedAt);
      const parsedMeta = parseCleanTrackMetaFromFile(
        file.name,
        tags.title?.trim() || cachedHit?.title,
        tags.artist?.trim() || cachedHit?.artist || inferArtistFromFile(file)
      );
      const initialGenreRaw = tags.genre || cachedHit?.genreTag || undefined;
      const instantGenreDetected = detectTrackGenreBucket({
        name: parsedMeta.title || file.name,
        artist: parsedMeta.artist || '',
        album: tags.album?.trim() || cachedHit?.album,
        genre: initialGenreRaw,
        fileName: file.name,
      });
      const instantGenre = instantGenreDetected.label || initialGenreRaw;
      const record: PersistedStagingRecord = {
        id,
        fileName: file.name,
        mimeType: file.type || 'audio/mpeg',
        sizeBytes: file.size,
        title: parsedMeta.title || file.name.replace(/\.[^.]+$/, ''),
        artist: parsedMeta.artist || inferArtistFromFile(file),
        album: tags.album?.trim() || cachedHit?.album || '',
        ...(instantGenre ? { genreTag: instantGenre } : {}),
        ...(instantBpm ? { bpmTag: instantBpm } : {}),
        ...(instantKey ? { keyTag: instantKey } : {}),
        ...(cachedHit?.summary ? { summary: cachedHit.summary } : {}),
        ...(instantDsp ? { cachedAnalysis: instantDsp } : {}),
        ...(cachedHit?.analyzedAt ? { analyzedAt: cachedHit.analyzedAt } : {}),
        status: isDuplicate ? 'duplicate' : hasInstantSummary ? 'ready' : 'pending',
        selected: false,
        addedAt: new Date().toISOString(),
      };

      try {
        await saveStagingFile(record, file, rawBuf);
        newlyStored.push(record);
        if (!isDuplicate && !hasInstantSummary) {
          memoryFiles.set(id, file);
          idsToAnalyze.push(id);
        }
      } catch (err) {
        notify(
          err instanceof Error
            ? err.message
            : isEs
              ? `No se pudo almacenar "${file.name}" en el almacén previo.`
              : `Could not store "${file.name}" in staging.`,
          'error'
        );
      }
    }

    if (skippedInInbox > 0 && newlyStored.length === 0) {
      notify(
        isEs
          ? 'Estos archivos ya están almacenados en tu bandeja previa.'
          : 'These files are already stored in your staging inbox.',
        'info'
      );
      return;
    }

    if (newlyStored.length === 0) return;

    const merged = [...stagedItemsRef.current, ...newlyStored];
    stagedItemsRef.current = merged;
    setStagedItems(merged);

    // Recognize any newly selected items that already skipped full decode (cached/duplicate)
    const analyzeSet = new Set(idsToAnalyze);
    const itemsToRecognize = newlyStored.filter((it) => !analyzeSet.has(it.id));
    if (itemsToRecognize.length > 0) {
      void (async () => {
        for (const it of itemsToRecognize) {
          const detected = detectTrackGenreBucket({
            name: it.title || it.fileName,
            artist: it.artist || '',
            album: it.album,
            genre: it.genreTag,
            fileName: it.fileName,
          });
          if (detected.genreId && it.artist && it.album) continue;
          const rec = await recognizeMusicTrack({
            fileName: it.fileName,
            title: it.title,
            artist: it.artist,
            album: it.album,
            genre: it.genreTag,
          });
          if (!rec.recognized && !rec.genreLabel && !rec.artist) continue;
          await commitStagedItemUpdate(it.id, (prev) => ({
            ...prev,
            ...(rec.genreLabel ? { genreTag: rec.genreLabel } : !prev.genreTag && rec.rawGenre ? { genreTag: rec.rawGenre } : {}),
            ...(rec.artist && (!prev.artist || prev.artist.toLowerCase() === 'archivo local' || prev.artist.toLowerCase() === 'local file') ? { artist: rec.artist } : {}),
            ...(rec.album && !prev.album ? { album: rec.album } : {}),
            ...(rec.title && (!prev.title || prev.title === prev.fileName.replace(/\.[^.]+$/, '')) ? { title: rec.title } : {}),
          }));
        }
      })();
    }

    if (idsToAnalyze.length > 0) {
      await runAnalysisForIds(idsToAnalyze, memoryFiles);
    }
  };

  const handleAnalyzePending = async () => {
    const pendingIds = stagedItemsRef.current
      .filter((item) => item.status === 'pending' || item.status === 'error')
      .map((item) => item.id);
    if (pendingIds.length === 0) return;
    await runAnalysisForIds(pendingIds);
  };

  const handleUpdateStagedMeta = (
    id: string,
    patch: { title?: string; artist?: string; album?: string }
  ) => {
    void commitStagedItemUpdate(id, (item) => ({ ...item, ...patch }));
  };

  const distributeRecords = async (itemsToSend: StagedAudioItem[], isBulk: boolean) => {
    const valid = itemsToSend.filter((item) => item.status === 'ready');
    if (valid.length === 0) return;

    if (isBulk) {
      setDistributingBulk(true);
    } else {
      setDistributingId(valid[0].id);
    }

    const distributedIds: string[] = [];
    let totalSaved = 0;
    let totalSkipped = 0;
    let needsLibraryAnalysis = false;

    try {
      for (const item of valid) {
        const file = await getStagingFile(item.id);
        if (!file) {
          const msg = isEs
            ? 'No se encontró el archivo almacenado para distribuir.'
            : 'Stored audio file not found.';
          await commitStagedItemUpdate(item.id, (it) => ({
            ...it,
            status: 'error',
            selected: false,
            error: msg,
          }));
          continue;
        }

        const desiredArtist = item.artist.trim() || 'Archivo local';
        const desiredTitle = item.title.trim() || item.fileName.replace(/\.[^.]+$/, '');
        const desiredAlbum = item.album.trim();

        const result = await uploadLocalAudio([file], {
          artistOverride: desiredArtist.toLowerCase() !== 'archivo local' ? desiredArtist : undefined,
          sortByArtistAndOrder: true,
        });

        if (result.savedCount > 0) {
          let transferredAnalysis = false;
          try {
            const allStored = await listLocalAudio();
            const matched = allStored.find(
              (tr) => tr.fileName === item.fileName && tr.sizeBytes === item.sizeBytes
            );
            if (matched) {
              // Reuse full cached DSP analysis automatically so the track is NOT re-analyzed
              if (item.cachedAnalysis?.analyzed) {
                setCachedTrackAnalysis(matched.id, item.cachedAnalysis);
                transferredAnalysis = true;
              }

              const metaNeedsUpdate =
                matched.name !== desiredTitle ||
                matched.artist !== desiredArtist ||
                (matched.album || '') !== desiredAlbum ||
                (!matched.bpm && Boolean(item.cachedAnalysis?.bpm)) ||
                (!matched.camelot && Boolean(item.cachedAnalysis?.camelot));

              if (metaNeedsUpdate) {
                await updateLocalTrackMeta(matched.id, {
                  name: desiredTitle,
                  artist: desiredArtist,
                  album: desiredAlbum || undefined,
                  ...(item.cachedAnalysis?.bpm && !matched.bpm
                    ? { bpm: item.cachedAnalysis.bpm }
                    : {}),
                  ...(item.cachedAnalysis?.musicalKey && !matched.musicalKey
                    ? { musicalKey: item.cachedAnalysis.musicalKey }
                    : {}),
                  ...(item.cachedAnalysis?.camelot && !matched.camelot
                    ? { camelot: item.cachedAnalysis.camelot }
                    : {}),
                  ...(typeof item.cachedAnalysis?.energy === 'number' &&
                  typeof matched.energy !== 'number'
                    ? { energy: item.cachedAnalysis.energy }
                    : {}),
                  ...(typeof item.cachedAnalysis?.valence === 'number' &&
                  typeof matched.valence !== 'number'
                    ? { valence: item.cachedAnalysis.valence }
                    : {}),
                  ...(typeof item.cachedAnalysis?.rhythmScore === 'number' &&
                  typeof matched.rhythmScore !== 'number'
                    ? { rhythmScore: item.cachedAnalysis.rhythmScore }
                    : {}),
                  ...(item.cachedAnalysis?.suggestedMood && !matched.mood
                    ? { mood: item.cachedAnalysis.suggestedMood }
                    : {}),
                });
              }
            }
          } catch {
            // metadata override is best-effort after audio is safely stored
          }
          if (!transferredAnalysis) {
            needsLibraryAnalysis = true;
          }
          totalSaved += result.savedCount;
          distributedIds.push(item.id);
        } else if (result.skippedDuplicates > 0) {
          totalSkipped += result.skippedDuplicates;
          distributedIds.push(item.id);
        }
      }

      if (distributedIds.length > 0) {
        await removeStagingRecords(distributedIds);
        const removedSet = new Set(distributedIds);
        const remaining = stagedItemsRef.current.filter((item) => !removedSet.has(item.id));
        stagedItemsRef.current = remaining;
        setStagedItems(remaining);
      }

      if (totalSaved > 0) {
        notify(
          isEs
            ? totalSaved === 1
              ? '1 canción distribuida a Álbumes y Artistas.'
              : `${totalSaved} canciones distribuidas a Álbumes y Artistas.`
            : totalSaved === 1
              ? '1 track distributed to Albums & Artists.'
              : `${totalSaved} tracks distributed to Albums & Artists.`,
          'success'
        );
        // Only run background library analysis for tracks that did not already have cached analysis
        if (needsLibraryAnalysis) {
          void analyzeAllLocalTracks({ force: false });
        }
      } else if (totalSkipped > 0) {
        notify(
          isEs
            ? 'Esas canciones ya existían en tu biblioteca y se limpiaron de la bandeja.'
            : 'Those tracks were already in your library and removed from staging.',
          'info'
        );
      }
    } finally {
      if (isBulk) {
        setDistributingBulk(false);
      } else {
        setDistributingId(null);
      }
    }
  };

  const handleDistributeOne = async (id: string) => {
    const target = stagedItemsRef.current.find((item) => item.id === id);
    if (!target) return;
    await distributeRecords([target], false);
  };

  const handleDistributeSelected = async () => {
    const selected = stagedItemsRef.current.filter(
      (item) => item.selected && item.status === 'ready'
    );
    if (selected.length === 0) return;
    await distributeRecords(selected, true);
  };

  const handleRemoveOne = async (id: string) => {
    await removeStagingRecords([id]);
    setStagedItems((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearAllStaging = async () => {
    stagingAbortRef.current?.abort();
    const ids = stagedItemsRef.current.map((item) => item.id);
    if (ids.length > 0) {
      await removeStagingRecords(ids);
    }
    setStagingAnalyzing(false);
    setStagingProgressText('');
    setStagedItems([]);
  };

  const startEdit = useCallback(
    (track: LocalAudioTrack) => {
      const feat = resolveTrackFeatures(track, getTrackAnalysis(track.id));
      setEditingId(track.id);
      setDraft({
        name: track.name,
        artist: track.artist,
        album: track.album || '',
        genre: track.genre || feat.genre || '',
        bpm: feat.bpm ? String(Math.round(feat.bpm)) : '',
        musicalKey: track.camelot || track.musicalKey || feat.camelot || feat.musicalKey || '',
        mood: track.mood || '',
        lyrics: track.lyrics || '',
        tagsText: (track.tags || []).join(', '),
        artistImageUrl: track.artistImageUrl,
        applyPhotoToArtist: true,
      });
    },
    [getTrackAnalysis]
  );

  const cancelEdit = useCallback(() => {
    setEditingId(null);
  }, []);

  const handleRowPlayOrToggle = useCallback(
    (track: LocalAudioTrack, isCurrent: boolean) => {
      if (isCurrent) {
        void togglePlay();
      } else {
        void playLocalTrack(track);
      }
    },
    [playLocalTrack, togglePlay]
  );

  const handleThumbError = useCallback((thumbKey: string) => {
    setFailedThumbIds((prev) => {
      if (prev.has(thumbKey)) return prev;
      const next = new Set(prev);
      next.add(thumbKey);
      return next;
    });
  }, []);

  const handleViewArtist = useCallback(
    (artistLabel: string) => {
      navigate({ name: 'library', tab: 'artists', artistName: artistLabel });
    },
    [navigate]
  );

  const handleCompareTrack = useCallback(
    (trackId: string) => {
      navigate({ name: 'analyze', trackId });
    },
    [navigate]
  );

  const handleToggleRowEdit = useCallback(
    (track: LocalAudioTrack, isEditing: boolean) => {
      if (isEditing) cancelEdit();
      else startEdit(track);
    },
    [cancelEdit, startEdit]
  );

  const handlePickPhotoFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify(
        isEs ? 'Selecciona una imagen válida (JPG, PNG o WebP).' : 'Select a valid image file.',
        'warning'
      );
      return;
    }
    try {
      const dataUrl = await resizeImageToDataUrl(file, 256);
      setDraft((d) => ({ ...d, artistImageUrl: dataUrl }));
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isEs
          ? 'No se pudo procesar la foto.'
          : 'Could not process the photo.',
        'error'
      );
    }
  };

  const handleSearchSinglePhoto = async () => {
    const query = draft.artist.trim();
    if (!query || query.toLowerCase() === 'archivo local') {
      notify(
        isEs
          ? 'Escribe el nombre del artista primero.'
          : 'Enter the artist name first.',
        'warning'
      );
      return;
    }
    setSearchingSinglePhoto(true);
    try {
      const res = await fetch(`/api/artist-photo?q=${encodeURIComponent(query)}`);
      const data = (await res.json()) as { found?: boolean; imageUrl?: string | null };
      if (data.found && data.imageUrl) {
        setDraft((d) => ({ ...d, artistImageUrl: data.imageUrl || undefined }));
        notify(
          isEs ? `Foto encontrada para "${query}".` : `Photo found for "${query}".`,
          'success'
        );
      } else {
        notify(
          isEs
            ? `No se encontró foto automática para "${query}". Puedes subirla desde tu dispositivo.`
            : `No photo found for "${query}". You can upload one from your device.`,
          'info'
        );
      }
    } catch {
      notify(
        isEs ? 'No se pudo buscar la foto del artista.' : 'Could not search for artist photo.',
        'error'
      );
    } finally {
      setSearchingSinglePhoto(false);
    }
  };

  const saveEdit = async (e: React.FormEvent, id: string) => {
    e.preventDefault();
    const nextArtist = draft.artist.trim() || 'Archivo local';
    const cleanedTags = draft.tagsText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    const uniqueTags = Array.from(new Set(cleanedTags));

    const parsedBpm = Number(draft.bpm.replace(',', '.'));
    const validBpm =
      draft.bpm.trim() && Number.isFinite(parsedBpm) && parsedBpm >= 40 && parsedBpm <= 260
        ? Math.round(parsedBpm)
        : undefined;
    const rawKey = draft.musicalKey.trim();
    const parsedKey = rawKey ? parseMusicalKey(rawKey) : null;

    await updateLocalTrackMeta(id, {
      name: draft.name.trim() || 'Sin título',
      artist: nextArtist,
      album: draft.album.trim() || undefined,
      genre: draft.genre.trim() || undefined,
      bpm: validBpm,
      musicalKey: parsedKey ? parsedKey.key : rawKey || undefined,
      camelot: parsedKey ? parsedKey.camelot : undefined,
      mood: draft.mood || undefined,
      lyrics: draft.lyrics.trim() || undefined,
      tags: uniqueTags,
      artistImageUrl: draft.artistImageUrl,
    });

    if (
      draft.applyPhotoToArtist &&
      nextArtist.toLowerCase() !== 'archivo local' &&
      nextArtist.toLowerCase() !== 'local file' &&
      draft.artistImageUrl
    ) {
      await setLocalArtistPhoto(nextArtist, draft.artistImageUrl);
    } else if (
      !draft.artistImageUrl &&
      nextArtist.toLowerCase() !== 'archivo local' &&
      nextArtist.toLowerCase() !== 'local file'
    ) {
      attemptedArtistLookups.add(nextArtist.toLowerCase());
      fetchArtistPhoto(nextArtist, { silent: true, trackId: id });
    }

    setEditingId(null);
  };

  const handleAnalyzeAll = async () => {
    setAnalyzingBatch(true);
    setBatchProgress({ done: 0, total: localTracks.length, name: '' });
    try {
      await analyzeAllLocalTracks({
        force: false,
        onProgress: (done, total, trackName) =>
          setBatchProgress({ done, total, name: trackName }),
      });
    } finally {
      setAnalyzingBatch(false);
      setBatchProgress(null);
    }
  };

  const handleAnalyzeSingle = async (trackId: string) => {
    setAnalyzingTrackId(trackId);
    try {
      const result = await analyzeSingleLocalTrack(trackId, { force: true });
      if (result && editingId === trackId) {
        setDraft((d) => ({
          ...d,
          bpm: result.bpm ? String(Math.round(result.bpm)) : d.bpm,
          musicalKey: result.camelot || result.musicalKey || d.musicalKey,
          mood: result.suggestedMood || d.mood,
        }));
      }
    } finally {
      setAnalyzingTrackId(null);
    }
  };

  const handleFetchLyrics = async (trackId: string) => {
    setFetchingLyricsId(trackId);
    try {
      const text = await fetchAndSaveLyricsForTrack(trackId);
      if (text && editingId === trackId) {
        setDraft((d) => ({ ...d, lyrics: text }));
      }
    } finally {
      setFetchingLyricsId(null);
    }
  };

  const handleScanTags = async () => {
    setScanningTags(true);
    try {
      await scanLocalAudioTags();
    } finally {
      setScanningTags(false);
    }
  };

  const handleFetchAllPhotos = async () => {
    setFetchingPhotos(true);
    try {
      await fetchAllArtistPhotos({ silent: false });
    } finally {
      setFetchingPhotos(false);
    }
  };

  return (
    <div className="space-y-6 pb-10">
      <input
        ref={photoInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={handlePickPhotoFile}
      />
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.aiff,.aif"
        multiple
        className="hidden"
        onChange={(e) => handleFiles(e.target.files)}
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <HardDriveDownload className="w-7 h-7 text-[#ff6b00] shrink-0" />
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white truncate">
            {isEs ? 'Audio local y sin conexión' : 'Local Audio & Offline'}
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {localTracks.length > 0 && (
            <button
              type="button"
              onClick={() => navigate({ name: 'analyze' })}
              className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
            >
              <GitCompareArrows className="w-4 h-4 text-[#ff6b00]" />
              <span>{isEs ? 'Análisis y similares' : 'Analyze & similar'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-10 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-4 h-4" />
            <span>{isEs ? 'Subir audio' : 'Upload audio'}</span>
          </button>
        </div>
      </div>

      {/* Local Audio Upload & Player Section */}
      <section className="space-y-4">
        <AudioImportStagingPanel
          items={stagedItems}
          analyzing={stagingAnalyzing}
          distributingId={distributingId}
          distributingBulk={distributingBulk}
          progressText={stagingProgressText}
          isEs={isEs}
          onToggleItem={(id) => {
            const target = stagedItemsRef.current.find((it) => it.id === id);
            const willSelect = Boolean(target && target.status === 'ready' && !target.selected);
            void commitStagedItemUpdate(id, (item) =>
              item.status === 'ready' ? { ...item, selected: !item.selected } : item
            );
            if (willSelect && target) {
              const localCheck = detectTrackGenreBucket({
                name: target.title || target.fileName,
                artist: target.artist || '',
                album: target.album,
                genre: target.genreTag,
                fileName: target.fileName,
              });
              if (!localCheck.genreId || !target.artist || !target.album) {
                void recognizeMusicTrack({
                  fileName: target.fileName,
                  title: target.title,
                  artist: target.artist,
                  album: target.album,
                  genre: target.genreTag,
                }).then((rec) => {
                  if (!rec.recognized && !rec.genreLabel && !rec.artist) return;
                  void commitStagedItemUpdate(id, (prev) => ({
                    ...prev,
                    ...(rec.genreLabel ? { genreTag: rec.genreLabel } : !prev.genreTag && rec.rawGenre ? { genreTag: rec.rawGenre } : {}),
                    ...(rec.artist && (!prev.artist || prev.artist.toLowerCase() === 'archivo local' || prev.artist.toLowerCase() === 'local file') ? { artist: rec.artist } : {}),
                    ...(rec.album && !prev.album ? { album: rec.album } : {}),
                    ...(rec.title && (!prev.title || prev.title === prev.fileName.replace(/\.[^.]+$/, '')) ? { title: rec.title } : {}),
                  }));
                });
              }
            }
          }}
          onUpdateMeta={handleUpdateStagedMeta}
          onSelectAllValid={() => {
            const changed: PersistedStagingRecord[] = [];
            const nextList = stagedItemsRef.current.map((item) => {
              if (item.status !== 'ready' || item.selected) return item;
              const next: StagedAudioItem = { ...item, selected: true };
              changed.push(toPersistedRecord(next));
              return next;
            });
            stagedItemsRef.current = nextList;
            setStagedItems(nextList);
            changed.forEach((rec) => void updateStagingRecord(rec));
          }}
          onClearSelection={() => {
            const changed: PersistedStagingRecord[] = [];
            const nextList = stagedItemsRef.current.map((item) => {
              if (!item.selected) return item;
              const next: StagedAudioItem = { ...item, selected: false };
              changed.push(toPersistedRecord(next));
              return next;
            });
            stagedItemsRef.current = nextList;
            setStagedItems(nextList);
            changed.forEach((rec) => void updateStagingRecord(rec));
          }}
          onAnalyzePending={() => void handleAnalyzePending()}
          onDistributeOne={(id) => void handleDistributeOne(id)}
          onDistributeSelected={() => void handleDistributeSelected()}
          onRemoveOne={(id) => void handleRemoveOne(id)}
          onClearAll={() => void handleClearAllStaging()}
        />

        {localTracks.length > 0 && (
          <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] overflow-hidden">
            <div className="px-4 py-3 border-b border-white/[0.06] flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
                  <span>
                    {isEs ? 'Guardadas en este dispositivo' : 'Saved on this device'} (
                    {localTracks.length})
                  </span>
                </div>
                <p className="text-[11px] text-[#c4c4c4] mt-0.5">
                  {formatFileSize(totalSizeBytes)} ·{' '}
                  {storagePersisted
                    ? isEs
                      ? 'Almacenamiento fijo activado'
                      : 'Persistent storage enabled'
                    : isEs
                    ? 'Pulsa Guardar para fijar las canciones en este navegador'
                    : 'Click Save to lock songs in this browser'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void handleAnalyzeAll()}
                  disabled={analyzingBatch}
                  className="h-8 px-3.5 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff6b00] hover:text-black text-xs font-semibold flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  {analyzingBatch ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Activity className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {analyzingBatch
                      ? isEs
                        ? 'Analizando...'
                        : 'Analyzing...'
                      : isEs
                      ? 'Analizar biblioteca'
                      : 'Analyze library'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleScanTags}
                  disabled={scanningTags}
                  className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <Tag className="w-3.5 h-3.5" />
                  <span>
                    {scanningTags
                      ? isEs
                        ? 'Leyendo...'
                        : 'Scanning...'
                      : isEs
                      ? 'Leer etiquetas'
                      : 'Read tags'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleFetchAllPhotos}
                  disabled={fetchingPhotos}
                  className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors disabled:opacity-50"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                  <span>
                    {fetchingPhotos
                      ? isEs
                        ? 'Buscando...'
                        : 'Searching...'
                      : isEs
                      ? 'Fotos de artistas'
                      : 'Artist photos'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={saveLocalLibraryToDevice}
                  className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-[#ff6b00] hover:text-black text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {storagePersisted
                      ? isEs
                        ? 'Verificar guardado'
                        : 'Verify saved'
                      : isEs
                      ? 'Guardar en este dispositivo'
                      : 'Save on this device'}
                  </span>
                </button>
              </div>
            </div>

            {analyzingBatch && batchProgress && (() => {
              const pct =
                batchProgress.total > 0
                  ? Math.min(100, Math.round((batchProgress.done / batchProgress.total) * 100))
                  : 0;
              return (
                <div className="px-4 py-3 border-b border-white/[0.06] bg-[#080808] space-y-2">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-[#d4d4d4]">
                    <span className="truncate pr-2">
                      {batchProgress.name || (isEs ? 'Analizando audio...' : 'Analyzing audio...')}
                    </span>
                    <span className="tabular-nums text-[#ff6b00] font-semibold shrink-0">
                      {pct}% · {batchProgress.done}/{batchProgress.total}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={pct}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label={isEs ? 'Progreso del análisis' : 'Analysis progress'}
                    className="h-2 w-full rounded-full bg-[#1a1a1f] border border-white/[0.08] overflow-hidden"
                  >
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#ff6b00] to-[#ff9a3c] transition-all duration-200"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })()}

            {/* Compact DJ Track Browser Toolbar */}
            <div className="px-3 py-2 border-b border-white/[0.08] bg-[#111114] space-y-2">
              <div className="flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[200px] max-w-md">
                  <Search className="w-3.5 h-3.5 text-[#8f959f] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="search"
                    value={searchText}
                    onChange={(e) => {
                      setSearchText(e.target.value);
                      setVisibleCount(INITIAL_VISIBLE_TRACKS);
                    }}
                    placeholder={
                      isEs
                        ? 'Buscar título, artista, remix, BPM, tono...'
                        : 'Search title, artist, remix, BPM, key...'
                    }
                    className="w-full h-7 pl-8 pr-2.5 rounded bg-[#070709] border border-white/15 text-xs text-white placeholder:text-[#7f858f] focus:border-[#ff6b00] focus:outline-none"
                  />
                </div>

                <div className="flex items-center gap-1.5 text-[11px] font-mono-tabular text-[#b8bcc4] shrink-0">
                  <span className="w-2 h-2 rounded-full bg-[#38bdf8]/80 inline-block" aria-hidden="true" />
                  <span>
                    {filteredAndSortedTracks.length}{' '}
                    {isEs ? 'archivos' : 'files'}
                  </span>
                </div>

                <div className="ml-auto flex items-center gap-2 text-[11px] text-[#9fa5af] truncate max-w-full">
                  <span className="truncate">
                    {analyzingBatch && batchProgress
                      ? `${isEs ? 'Preparando pistas...' : 'Analyzing tracks...'} (${batchProgress.done}/${batchProgress.total})`
                      : `${isEs ? 'Ordenado por' : 'Sorted by'} ${sortSummaryLabel} ${
                          sortDir === 'asc' ? '▲' : '▼'
                        }`}
                  </span>
                  <select
                    aria-label={isEs ? 'Ordenar canciones locales' : 'Sort local tracks'}
                    value={sortMode}
                    onChange={(e) => {
                      const next = e.target.value as LocalSortMode;
                      setSortMode(next);
                      setSortDir(DEFAULT_SORT_DIR[next]);
                    }}
                    className="h-6 px-2 rounded bg-[#09090c] border border-white/12 text-[11px] text-[#d4d4d8] focus:border-[#ff6b00] focus:outline-none"
                  >
                    <option value="bpm">BPM</option>
                    <option value="name">{isEs ? 'Título' : 'Title'}</option>
                    <option value="artist">{isEs ? 'Artista' : 'Artist'}</option>
                    <option value="remix">{isEs ? 'Remix' : 'Remix'}</option>
                    <option value="duration">{isEs ? 'Duración' : 'Duration'}</option>
                    <option value="camelot">{isEs ? 'Tonalidad' : 'Key'}</option>
                    <option value="recent">{isEs ? 'Recientes' : 'Recent'}</option>
                    <option value="genre">{isEs ? 'Género' : 'Genre'}</option>
                    <option value="energy">{isEs ? 'Energía' : 'Energy'}</option>
                    <option value="mood">{isEs ? 'Ánimo' : 'Mood'}</option>
                  </select>
                  {isCustomColLayout && (
                    <button
                      type="button"
                      onClick={resetColWeights}
                      title={isEs ? 'Restablecer ancho de columnas' : 'Reset column widths'}
                      aria-label={isEs ? 'Restablecer ancho de columnas' : 'Reset column widths'}
                      className="h-6 px-1.5 rounded bg-white/[0.06] hover:bg-[#ff6b00] hover:text-black text-[#c8ccd4] flex items-center gap-1 text-[10px] font-semibold transition-colors shrink-0"
                    >
                      <RotateCcw className="w-3 h-3" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setMoodFilter('all');
                    setVisibleCount(INITIAL_VISIBLE_TRACKS);
                  }}
                  className={`h-6 px-2.5 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                    moodFilter === 'all'
                      ? 'bg-white text-black'
                      : 'bg-white/[0.06] text-[#c8ccd4] hover:bg-white/[0.12] hover:text-white'
                  }`}
                >
                  {isEs ? 'Todos' : 'All'} ({localTracks.length})
                </button>
                {MOOD_DEFINITIONS.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setMoodFilter(m.id);
                      setVisibleCount(INITIAL_VISIBLE_TRACKS);
                    }}
                    className={`h-6 px-2.5 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap tabular-nums ${
                      moodFilter === m.id
                        ? 'bg-[#ff6b00] text-black'
                        : 'bg-white/[0.06] text-[#c8ccd4] hover:bg-white/[0.12] hover:text-white'
                    }`}
                  >
                    {isEs ? m.shortEs : m.shortEn} ({moodCounts[m.id]})
                  </button>
                ))}
              </div>
            </div>

            {/* VirtualDJ-Style Flexible Bidirectional Sortable Track Table */}
            <div className="overflow-x-auto bg-[#08080b]">
              <table
                ref={tableRef}
                className="w-full min-w-[820px] table-fixed border-collapse text-left"
              >
                <colgroup>
                  <col style={{ width: '46px' }} />
                  {DJ_COL_ORDER.map((colId) => (
                    <col key={colId} style={{ width: `${colWeights[colId]}%` }} />
                  ))}
                </colgroup>
                <thead className="sticky top-0 z-10 bg-[#1c1d22] text-[11px] font-semibold text-[#c9cdd4] border-b border-white/[0.12] select-none">
                  <tr className="divide-x divide-white/[0.08]">
                    <th scope="col" className="w-[46px] px-1.5 py-1.5 text-center relative">
                      <span className="sr-only">{isEs ? 'Portada' : 'Cover'}</span>
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('name')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('name')}
                        className="w-full flex items-center justify-between gap-1 text-left hover:text-white transition-colors min-w-0"
                      >
                        <span className="truncate">{isEs ? 'Título' : 'Title'}</span>
                        {renderSortIcon('name')}
                      </button>
                      {renderResizeHandle(0)}
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('artist')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('artist')}
                        className="w-full flex items-center justify-between gap-1 text-left hover:text-white transition-colors min-w-0"
                      >
                        <span className="truncate">{isEs ? 'Artista' : 'Artist'}</span>
                        {renderSortIcon('artist')}
                      </button>
                      {renderResizeHandle(1)}
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('remix')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('remix')}
                        className="w-full flex items-center justify-between gap-1 text-left hover:text-white transition-colors min-w-0"
                      >
                        <span className="truncate">{isEs ? 'Remix' : 'Remix'}</span>
                        {renderSortIcon('remix')}
                      </button>
                      {renderResizeHandle(2)}
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('duration')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('duration')}
                        className="w-full flex items-center justify-end gap-1 hover:text-white transition-colors min-w-0"
                      >
                        {renderSortIcon('duration')}
                        <span className="truncate">{isEs ? 'Duración' : 'Length'}</span>
                      </button>
                      {renderResizeHandle(3)}
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('bpm')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('bpm')}
                        className="w-full flex items-center justify-end gap-1 hover:text-white transition-colors min-w-0"
                      >
                        {renderSortIcon('bpm')}
                        <span className="truncate">Bpm</span>
                      </button>
                      {renderResizeHandle(4)}
                    </th>
                    <th
                      scope="col"
                      aria-sort={getAriaSort('camelot')}
                      className="relative px-2.5 py-1.5 overflow-visible"
                    >
                      <button
                        type="button"
                        onClick={() => handleSortColumn('camelot')}
                        className="w-full flex items-center justify-between gap-1 text-left hover:text-white transition-colors min-w-0"
                      >
                        <span className="truncate">{isEs ? 'Tonalidad (Key)' : 'Key'}</span>
                        {renderSortIcon('camelot')}
                      </button>
                      {renderResizeHandle(5)}
                    </th>
                    <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                      <span className="block truncate">
                        {isEs ? 'Gráfico de Onda' : 'Waveform'}
                      </span>
                      {renderResizeHandle(6)}
                    </th>
                    <th scope="col" className="relative px-2.5 py-1.5 text-right overflow-visible">
                      <span className="block truncate">{isEs ? 'Acciones' : 'Actions'}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="text-[12px] leading-tight">
                  {visibleTracks.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="p-6 text-center text-xs text-[#c4c4c4]">
                        {isEs
                          ? 'Ninguna canción coincide con el filtro actual.'
                          : 'No songs match the current filter.'}
                      </td>
                    </tr>
                  ) : (
                    visibleTracks.map(({ track, features }, rowIndex) => {
                      const isCurrent = activeLocalTrackId === track.id;
                      const playingThis = isCurrent && isPlaying;
                      const isAnalyzed = Boolean(getTrackAnalysis(track.id)?.analyzed);
                      const hasExplicitKey = Boolean(track.camelot || track.musicalKey);
                      const isEditing = editingId === track.id;
                      const artistLabel =
                        (track.artist || '').trim() || (isEs ? 'Archivo local' : 'Local file');
                      const artistKey = (track.artist || '').trim().toLowerCase();
                      const coverUrl =
                        track.artistImageUrl ||
                        artistPhotoMap.get(artistKey) ||
                        track.coverDataUrl ||
                        null;
                      const thumbKey = `${track.id}:${coverUrl || ''}`;
                      const showCover = Boolean(coverUrl && !failedThumbIds.has(thumbKey));
                      const remixLabel = extractRemixLabel(track.name, features.album);
                      const keyLabel =
                        features.camelot &&
                        features.musicalKey &&
                        features.camelot !== features.musicalKey
                          ? `${features.camelot} · ${features.musicalKey}`
                          : features.camelot || features.musicalKey || '';
                      const isEstimatedBpm =
                        typeof features.bpm === 'number' && !track.bpm && !isAnalyzed;

                      return (
                        <React.Fragment key={track.id}>
                          <DownloadsTrackRow
                            track={track}
                            features={features}
                            rowIndex={rowIndex}
                            isEs={isEs}
                            isCurrent={isCurrent}
                            playingThis={playingThis}
                            isLiked={likedLocalIds.has(track.id)}
                            isAnalyzed={isAnalyzed}
                            isEditing={isEditing}
                            artistLabel={artistLabel}
                            coverUrl={coverUrl}
                            showCover={showCover}
                            thumbKey={thumbKey}
                            remixLabel={remixLabel}
                            keyLabel={keyLabel}
                            hasExplicitKey={hasExplicitKey}
                            isEstimatedBpm={isEstimatedBpm}
                            localPlaylists={localPlaylists}
                            onPlayOrToggle={handleRowPlayOrToggle}
                            onThumbError={handleThumbError}
                            onViewArtist={handleViewArtist}
                            onToggleLike={toggleLikeLocalTrack}
                            onCompare={handleCompareTrack}
                            onPlayNext={playNextInQueue}
                            onAddToQueue={addToQueue}
                            onAddToPlaylist={addTrackToLocalPlaylist}
                            onToggleEdit={handleToggleRowEdit}
                            onDownload={downloadLocalTrack}
                            onRemove={removeLocalTrack}
                          />

                          {isEditing && (
                            <tr className="bg-[#0e0f14] border-b border-white/[0.08]">
                              <td colSpan={9} className="px-4 py-3">
                                <form
                                  onSubmit={(e) => saveEdit(e, track.id)}
                                  className="space-y-3"
                                >
                                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Artista' : 'Artist'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.artist}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, artist: e.target.value }))
                                        }
                                        placeholder={
                                          isEs ? 'Nombre del artista' : 'Artist name'
                                        }
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Título' : 'Title'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.name}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, name: e.target.value }))
                                        }
                                        placeholder={
                                          isEs ? 'Nombre de la canción' : 'Song title'
                                        }
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Álbum' : 'Album'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.album}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, album: e.target.value }))
                                        }
                                        placeholder={isEs ? 'Opcional' : 'Optional'}
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Etiquetas (coma)' : 'Tags (comma)'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.tagsText}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, tagsText: e.target.value }))
                                        }
                                        placeholder={
                                          isEs
                                            ? 'Pop, Favorita, Fiesta'
                                            : 'Pop, Favorite, Party'
                                        }
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                  </div>

                                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Género' : 'Genre'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.genre}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, genre: e.target.value }))
                                        }
                                        placeholder={
                                          isEs
                                            ? 'Reguetón, House, Pop...'
                                            : 'Reggaeton, House, Pop...'
                                        }
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        BPM
                                      </span>
                                      <input
                                        type="number"
                                        min={40}
                                        max={260}
                                        value={draft.bpm}
                                        onChange={(e) =>
                                          setDraft((d) => ({ ...d, bpm: e.target.value }))
                                        }
                                        placeholder="124"
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs font-mono-tabular text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Tonalidad / Camelot' : 'Key / Camelot'}
                                      </span>
                                      <input
                                        type="text"
                                        value={draft.musicalKey}
                                        onChange={(e) =>
                                          setDraft((d) => ({
                                            ...d,
                                            musicalKey: e.target.value,
                                          }))
                                        }
                                        placeholder="8A / Am / La menor"
                                        className="w-full h-8 px-2.5 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      />
                                    </label>
                                    <label className="space-y-1">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                                        {isEs ? 'Ánimo / Vibra' : 'Mood / Vibe'}
                                      </span>
                                      <select
                                        value={draft.mood}
                                        onChange={(e) =>
                                          setDraft((d) => ({
                                            ...d,
                                            mood: e.target.value as MoodId | '',
                                          }))
                                        }
                                        className="w-full h-8 px-2 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                                      >
                                        <option value="">
                                          {isEs ? 'Automático' : 'Auto'}
                                        </option>
                                        {MOOD_DEFINITIONS.map((m) => (
                                          <option key={m.id} value={m.id}>
                                            {isEs ? m.labelEs : m.labelEn}
                                          </option>
                                        ))}
                                      </select>
                                    </label>
                                  </div>

                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                      <span className="text-[11px] font-semibold text-[#c4c4c4]">
                                        {isEs
                                          ? 'Letra (para comparación y uso offline)'
                                          : 'Lyrics (for comparison & offline use)'}
                                      </span>
                                      <div className="flex items-center gap-2">
                                        <button
                                          type="button"
                                          onClick={() => void handleAnalyzeSingle(track.id)}
                                          disabled={analyzingTrackId === track.id}
                                          className="h-7 px-2.5 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff6b00] hover:text-black text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                          {analyzingTrackId === track.id ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <Activity className="w-3 h-3" />
                                          )}
                                          <span>
                                            {isEs ? 'Analizar pista' : 'Analyze track'}
                                          </span>
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleFetchLyrics(track.id)}
                                          disabled={fetchingLyricsId === track.id}
                                          className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                                        >
                                          {fetchingLyricsId === track.id ? (
                                            <Loader2 className="w-3 h-3 animate-spin" />
                                          ) : (
                                            <AlignLeft className="w-3 h-3" />
                                          )}
                                          <span>
                                            {isEs ? 'Buscar letra' : 'Fetch lyrics'}
                                          </span>
                                        </button>
                                      </div>
                                    </div>
                                    <textarea
                                      rows={3}
                                      value={draft.lyrics}
                                      onChange={(e) =>
                                        setDraft((d) => ({ ...d, lyrics: e.target.value }))
                                      }
                                      placeholder={
                                        isEs
                                          ? 'Pega la letra aquí o pulsa "Buscar letra"...'
                                          : 'Paste lyrics here or click "Fetch lyrics"...'
                                      }
                                      className="w-full px-2.5 py-2 rounded-md bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none resize-y"
                                    />
                                  </div>

                                  <div className="flex flex-wrap items-center justify-between gap-3 p-2.5 rounded-lg bg-white/[0.03] border border-white/[0.06]">
                                    <div className="flex items-center gap-3 min-w-0">
                                      <div className="w-11 h-11 rounded-full bg-[#161616] overflow-hidden flex items-center justify-center shrink-0 border border-white/10">
                                        {draft.artistImageUrl || track.coverDataUrl ? (
                                          <img
                                            src={draft.artistImageUrl || track.coverDataUrl}
                                            alt={draft.artist || artistLabel}
                                            loading="lazy"
                                            decoding="async"
                                            className="w-full h-full object-cover"
                                          />
                                        ) : (
                                          <ImageIcon className="w-4 h-4 text-[#a6a6a6]" />
                                        )}
                                      </div>
                                      <div className="min-w-0">
                                        <div className="text-xs font-semibold text-white">
                                          {isEs ? 'Foto del artista' : 'Artist photo'}
                                        </div>
                                        <label className="inline-flex items-center gap-1.5 text-[11px] text-[#c4c4c4] mt-0.5 cursor-pointer select-none">
                                          <input
                                            type="checkbox"
                                            checked={draft.applyPhotoToArtist}
                                            onChange={(e) =>
                                              setDraft((d) => ({
                                                ...d,
                                                applyPhotoToArtist: e.target.checked,
                                              }))
                                            }
                                            className="accent-[#ff6b00]"
                                          />
                                          <span>
                                            {isEs
                                              ? 'Aplicar a todas las canciones de este artista'
                                              : 'Apply to all songs by this artist'}
                                          </span>
                                        </label>
                                      </div>
                                    </div>

                                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() => photoInputRef.current?.click()}
                                        className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5"
                                      >
                                        <Upload className="w-3.5 h-3.5" />
                                        <span>{isEs ? 'Subir foto' : 'Upload photo'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={handleSearchSinglePhoto}
                                        disabled={searchingSinglePhoto}
                                        className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 disabled:opacity-50"
                                      >
                                        <Search className="w-3.5 h-3.5" />
                                        <span>
                                          {searchingSinglePhoto
                                            ? isEs
                                              ? 'Buscando...'
                                              : 'Searching...'
                                            : isEs
                                            ? 'Buscar foto'
                                            : 'Find photo'}
                                        </span>
                                      </button>
                                      {draft.artistImageUrl && (
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setDraft((d) => ({
                                              ...d,
                                              artistImageUrl: undefined,
                                            }))
                                          }
                                          className="h-8 px-3 rounded-full bg-white/[0.05] hover:bg-red-500/20 text-xs font-semibold text-[#d4d4d4] hover:text-red-300"
                                        >
                                          {isEs ? 'Quitar' : 'Remove'}
                                        </button>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex items-center justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={cancelEdit}
                                      className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                      <span>{isEs ? 'Cancelar' : 'Cancel'}</span>
                                    </button>
                                    <button
                                      type="submit"
                                      className="h-8 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-1"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>{isEs ? 'Guardar etiqueta' : 'Save tag'}</span>
                                    </button>
                                  </div>
                                </form>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {remainingTrackCount > 0 && (
              <div className="px-4 py-2.5 border-t border-white/[0.06] flex flex-wrap items-center justify-center gap-2 bg-[#080808]">
                <button
                  type="button"
                  onClick={() => setVisibleCount((prev) => prev + INITIAL_VISIBLE_TRACKS)}
                  className="h-8 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold transition-colors"
                >
                  {isEs
                    ? `Mostrar ${Math.min(INITIAL_VISIBLE_TRACKS, remainingTrackCount)} más`
                    : `Show ${Math.min(INITIAL_VISIBLE_TRACKS, remainingTrackCount)} more`}
                </button>
                <button
                  type="button"
                  onClick={() => setVisibleCount(filteredAndSortedTracks.length)}
                  className="h-8 px-4 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-semibold transition-colors"
                >
                  {isEs
                    ? `Ver todas (${filteredAndSortedTracks.length})`
                    : `Show all (${filteredAndSortedTracks.length})`}
                </button>
              </div>
            )}

            {/* LiveFeedback Harmonic Recommendation Strip */}
            {activeRecommendation && (
              <div className="px-2 py-1.5 bg-[#0a1610] border-t border-emerald-500/25 flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={() => setRecOffset((prev) => prev - 1)}
                  disabled={liveRecommendations.length <= 1}
                  aria-label={isEs ? 'Recomendación anterior' : 'Previous recommendation'}
                  className="w-6 h-6 rounded flex items-center justify-center text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-40 shrink-0"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>

                <button
                  type="button"
                  onClick={() => playLocalTrack(activeRecommendation.trackB)}
                  className="flex-1 min-w-0 text-left flex items-center gap-2 truncate hover:underline"
                >
                  <span className="text-emerald-400 font-semibold shrink-0">
                    {isEs ? 'LiveFeedback recomienda:' : 'LiveFeedback recommends:'}
                  </span>
                  <span className="text-emerald-300 truncate">
                    • {activeRecommendation.trackB.artist || 'Archivo local'} -{' '}
                    {activeRecommendation.trackB.name}
                  </span>
                  {activeRecommendation.overallScore > 0 && (
                    <span className="text-[11px] font-mono-tabular text-emerald-400/80 shrink-0 max-sm:hidden">
                      ({activeRecommendation.overallScore}%)
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => addToQueue(activeRecommendation.trackB)}
                  title={isEs ? 'Añadir recomendación a la cola' : 'Queue recommendation'}
                  aria-label={isEs ? 'Añadir recomendación a la cola' : 'Queue recommendation'}
                  className="w-6 h-6 rounded flex items-center justify-center text-emerald-300 hover:bg-emerald-500/15 shrink-0"
                >
                  <ListPlus className="w-3.5 h-3.5" />
                </button>

                <button
                  type="button"
                  onClick={() => setRecOffset((prev) => prev + 1)}
                  disabled={liveRecommendations.length <= 1}
                  aria-label={isEs ? 'Siguiente recomendación' : 'Next recommendation'}
                  className="w-6 h-6 rounded flex items-center justify-center text-emerald-400 hover:bg-emerald-500/15 disabled:opacity-40 shrink-0"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
