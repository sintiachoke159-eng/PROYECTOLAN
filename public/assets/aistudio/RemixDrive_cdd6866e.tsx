import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Menu,
  Search,
  Cast,
  Home,
  Compass,
  Library,
  Disc3,
  Plus,
  Sparkles,
  TrendingUp,
  Smile,
  ChevronLeft,
  ChevronRight,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ThumbsUp,
  ThumbsDown,
  MoreVertical,
  Volume1,
  Volume2,
  VolumeX,
  Repeat,
  Shuffle,
  ChevronDown,
  ChevronUp,
  X,
  Check,
  ListMusic,
  Radio,
  Music2,
  Minimize2,
  Loader2,
  ListPlus,
  AlertCircle,
  RefreshCw,
  Trash2,
  Pin,
  Clock,
  Tv,
  Speaker,
  ListEnd,
  Award,
  User,
  RotateCcw,
  Film,
  ExternalLink,
  Pencil,
  Copy,
  ArrowUp,
  ArrowDown,
  CornerDownRight,
  Timer,
  PlayCircle,
  LogOut,
  ShieldCheck,
  Share2,
  Accessibility,
  Sliders,
  AudioWaveform,
  Download,
  Upload,
  GripVertical,
  Moon,
} from 'lucide-react';
import {
  PLAYLIST_STORAGE_KEYS,
  exportPlaylistsBundle,
  loadPlaylistsWithFavorites,
  moveTrackInArray,
  parseAndMergeImportedBundle,
  savePlaylistsAndFavoritesToStorage,
} from '../utils/playlistStorage';
import {
  getLocalAudioUrl,
  isLocalTrackId,
  registerLocalAudioFile,
  revokeAllLocalAudioUrls,
} from '../utils/localAudioStore';
import {
  AccessibilityChromeStoreRow,
  AccessibilitySyncModal,
  DEFAULT_ACCESSIBILITY_SETTINGS,
  applyAccessibilityToDocument,
  areAccessibilitySettingsEqual,
  loadAccessibilityFromStorage,
  sanitizeAccessibilitySettings,
  saveAccessibilityToStorage,
  type AccessibilitySettings,
} from './AccessibilitySyncPanel';
import { WebAudioSynthPlayer } from './WebAudioSynthPlayer';
import {
  DEFAULT_EQ_GAINS,
  EQ_PRESETS,
  EqualizerPanel,
  MiniPlayerBars,
  applyEqGainsToChain,
  createEqFilterChain,
  loadEqFromStorage,
  loadVisualizerSettings,
  saveEqToStorage,
  saveVisualizerSettings,
  type VisualizerSettings,
} from './RealTimeEqualizer';
import { SonicPulseStudio } from './SonicPulseStudio';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, googleProvider, OperationType, handleFirestoreError } from '../firebase';

export interface MusicTrack {
  id: string;
  trackId?: number;
  collectionId?: number;
  title: string;
  artist: string;
  album: string;
  year: string;
  type: 'Single' | 'Álbum' | 'Canción' | 'Destacado';
  durationSec: number;
  durationLabel: string;
  genre: string;
  artworkUrl: string;
  previewUrl?: string;
  explicit?: boolean;
}

export interface PlaylistItem {
  id: string;
  title: string;
  creator: string;
  queryHint?: string;
  tracks: MusicTrack[];
}

export interface GenreItem {
  id: string;
  name: string;
  queryTerm: string;
  color: string;
}

interface ItunesRawItem {
  wrapperType?: string;
  kind?: string;
  collectionType?: string;
  trackId?: number;
  collectionId?: number;
  artistName?: string;
  trackName?: string;
  collectionName?: string;
  artworkUrl100?: string;
  artworkUrl60?: string;
  previewUrl?: string;
  releaseDate?: string;
  primaryGenreName?: string;
  trackTimeMillis?: number;
  trackExplicitness?: string;
  collectionExplicitness?: string;
}

interface ItunesSearchResponse {
  resultCount: number;
  results: ItunesRawItem[];
}

function getHighResArtwork(url?: string): string {
  if (!url) return '';
  return url.replace(/100x100bb/i, '600x600bb').replace(/60x60bb/i, '600x600bb');
}

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00';
  const safe = Math.floor(sec);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

const SESSION_DURATION_SECONDS = 30 * 60;

function formatClockMMSS(totalSec: number): string {
  const safe = Math.max(0, Math.floor(totalSec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`;
}

function interleaveTracks(buckets: MusicTrack[][]): MusicTrack[] {
  const seen = new Set<string>();
  const cleanedBuckets = buckets.map((bucket) =>
    bucket.filter((track) => {
      if (!track || !track.id || seen.has(track.id)) return false;
      seen.add(track.id);
      return true;
    })
  );

  const mixed: MusicTrack[] = [];
  let added = true;
  let cursor = 0;

  while (added) {
    added = false;
    for (const bucket of cleanedBuckets) {
      if (cursor < bucket.length) {
        mixed.push(bucket[cursor]);
        added = true;
      }
    }
    cursor += 1;
  }

  return mixed;
}

function sanitizeDocId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 120);
  return cleaned || 'item_0';
}

function sanitizeTrackForFirestore(trk: MusicTrack): Record<string, unknown> {
  const payload: Record<string, unknown> = {
    id: sanitizeDocId(trk.id),
    title: (trk.title || 'Sin título').trim().slice(0, 200) || 'Sin título',
    artist: (trk.artist || 'Artista desconocido').trim().slice(0, 160) || 'Artista desconocido',
  };

  if (typeof trk.trackId === 'number' && Number.isInteger(trk.trackId)) {
    payload.trackId = trk.trackId;
  }
  if (typeof trk.collectionId === 'number' && Number.isInteger(trk.collectionId)) {
    payload.collectionId = trk.collectionId;
  }
  if (trk.album) payload.album = trk.album.slice(0, 200);
  if (trk.year) payload.year = trk.year.slice(0, 10);
  if (['Single', 'Álbum', 'Canción', 'Destacado'].includes(trk.type)) {
    payload.type = trk.type;
  }
  if (typeof trk.durationSec === 'number' && Number.isFinite(trk.durationSec)) {
    payload.durationSec = Math.max(0, Math.min(36000, Math.round(trk.durationSec)));
  }
  if (trk.durationLabel) payload.durationLabel = trk.durationLabel.slice(0, 16);
  if (trk.genre) payload.genre = trk.genre.slice(0, 80);
  if (trk.artworkUrl && !trk.artworkUrl.startsWith('blob:')) {
    payload.artworkUrl = trk.artworkUrl.slice(0, 500);
  }
  if (trk.previewUrl && !trk.previewUrl.startsWith('blob:')) {
    payload.previewUrl = trk.previewUrl.slice(0, 500);
  }
  if (typeof trk.explicit === 'boolean') payload.explicit = trk.explicit;

  return payload;
}

function GoogleLogoIcon({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" className="shrink-0">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function parseYouTubeWatchUrl(raw: string): { videoId: string; listId?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (!/(youtube\.com|youtu\.be|music\.youtube\.com)/i.test(trimmed)) return null;
  try {
    const normalized = trimmed.startsWith('http') ? trimmed : `https://${trimmed}`;
    const url = new URL(normalized);
    let videoId = url.searchParams.get('v') || '';
    if (!videoId && url.hostname.includes('youtu.be')) {
      videoId = url.pathname.replace(/^\//, '').split('/')[0] || '';
    }
    if (!videoId && url.pathname.includes('/embed/')) {
      videoId = url.pathname.split('/embed/')[1]?.split('/')[0] || '';
    }
    const listId = url.searchParams.get('list') || undefined;
    if (!videoId && !listId) return null;
    return { videoId: videoId || 'mlaxs1Ur-NU', listId };
  } catch {
    return null;
  }
}

function mapItunesItemToTrack(
  item: ItunesRawItem,
  index: number,
  fallbackType?: MusicTrack['type']
): MusicTrack {
  const isAlbum =
    item.wrapperType === 'collection' || (item.collectionType === 'Album' && !item.trackName);
  const title = item.trackName || item.collectionName || 'Sin título';
  const artist = item.artistName || 'Artista desconocido';
  const album = item.collectionName || item.primaryGenreName || title;
  const year = item.releaseDate ? item.releaseDate.slice(0, 4) : '2026';
  const durationSec = item.previewUrl
    ? 30
    : Math.max(30, Math.round((item.trackTimeMillis || 180000) / 1000));
  const idBase = item.trackId || item.collectionId || `${index}-${title}`;

  return {
    id: `itunes-${idBase}-${index}`,
    trackId: item.trackId,
    collectionId: item.collectionId,
    title,
    artist,
    album,
    year,
    type: fallbackType || (isAlbum ? 'Álbum' : 'Canción'),
    durationSec,
    durationLabel: formatTime(durationSec),
    genre: item.primaryGenreName || 'Música',
    artworkUrl: getHighResArtwork(item.artworkUrl100 || item.artworkUrl60),
    previewUrl: item.previewUrl,
    explicit:
      item.trackExplicitness === 'explicit' || item.collectionExplicitness === 'explicit',
  };
}

let jsonpCounter = 0;

function fetchItunesJsonp(url: string): Promise<ItunesSearchResponse> {
  return new Promise((resolve, reject) => {
    const callbackName = `__ytm_itunes_cb_${Date.now()}_${++jsonpCounter}`;
    const script = document.createElement('script');
    const separator = url.includes('?') ? '&' : '?';
    let settled = false;

    const cleanup = () => {
      if (script.parentNode) {
        script.parentNode.removeChild(script);
      }
      try {
        delete (window as unknown as Record<string, unknown>)[callbackName];
      } catch {
        (window as unknown as Record<string, unknown>)[callbackName] = undefined;
      }
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Tiempo de espera agotado en iTunes JSONP'));
    }, 8000);

    (window as unknown as Record<string, unknown>)[callbackName] = (data: ItunesSearchResponse) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      resolve(data);
    };

    script.src = `${url}${separator}callback=${callbackName}`;
    script.async = true;
    script.onerror = () => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      cleanup();
      reject(new Error('Error de red al cargar iTunes JSONP'));
    };

    document.head.appendChild(script);
  });
}

async function queryItunesApi(
  endpointUrl: string,
  signal?: AbortSignal
): Promise<ItunesSearchResponse> {
  // 1) Intentar proxy local /api/itunes/* primero (evita errores de script/CORS entre orígenes)
  try {
    const parsed = new URL(endpointUrl);
    const proxyPath = parsed.pathname.includes('lookup')
      ? `/api/itunes/lookup${parsed.search}`
      : `/api/itunes/search${parsed.search}`;
    const proxyRes = await fetch(proxyPath, { signal });
    if (proxyRes.ok) {
      return (await proxyRes.json()) as ItunesSearchResponse;
    }
  } catch (err) {
    if (signal?.aborted) {
      throw err;
    }
  }

  // 2) Fallback fetch directo a itunes.apple.com
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 5500);
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);

  try {
    const response = await fetch(endpointUrl, { signal: controller.signal });
    if (!response.ok) {
      throw new Error(`No se pudo consultar iTunes (${response.status})`);
    }
    return (await response.json()) as ItunesSearchResponse;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

const GENRES: GenreItem[] = [
  { id: 'gen-vallenato', name: 'Vallenato', queryTerm: 'vallenato colombia', color: '#FF9800' },
  { id: 'gen-hiphop', name: 'Hip-hop', queryTerm: 'hip hop rap hits', color: '#E91E63' },
  { id: 'gen-jpop', name: 'Pop japonés', queryTerm: 'jpop anime hits', color: '#00BCD4' },
  {
    id: 'gen-regional',
    name: 'Música regional y popular',
    queryTerm: 'musica regional mexicana',
    color: '#8BC34A',
  },
  { id: 'gen-cumbia', name: 'Cumbia', queryTerm: 'cumbia rkt', color: '#FFC107' },
  { id: 'gen-urbano', name: 'Urbano', queryTerm: 'urbano latino reggaeton', color: '#FF5722' },
  { id: 'gen-reggaeton', name: 'Reggaetón', queryTerm: 'reggaeton 2026', color: '#9C27B0' },
  { id: 'gen-electronica', name: 'Electrónica', queryTerm: 'electronic edm dance', color: '#3F51B5' },
  { id: 'gen-rock', name: 'Rock en español', queryTerm: 'rock en espanol clasicos', color: '#03A9F4' },
  { id: 'gen-poplatino', name: 'Pop latino', queryTerm: 'pop latino hits', color: '#CDDC39' },
  { id: 'gen-salsa', name: 'Salsa', queryTerm: 'salsa clasica dura', color: '#4CAF50' },
  {
    id: 'gen-indie',
    name: 'Indie & Alternativo',
    queryTerm: 'indie rock alternative',
    color: '#795548',
  },
  { id: 'gen-transporte', name: 'Transporte', queryTerm: 'night drive synthwave', color: '#FF7043' },
  { id: 'gen-entrenar', name: 'Para entrenar', queryTerm: 'workout gym motivation', color: '#9CCC65' },
  { id: 'gen-fiesta', name: 'Fiesta', queryTerm: 'latin party fiesta', color: '#FFA726' },
  { id: 'gen-triste', name: 'Triste', queryTerm: 'baladas tristes', color: '#78909C' },
  { id: 'gen-enfoque', name: 'Enfoque', queryTerm: 'lofi focus chill', color: '#4DB6AC' },
];

const DEFAULT_PLAYLISTS: PlaylistItem[] = [
  {
    id: 'pl-liked',
    title: 'Música que me gusta',
    creator: 'Lista creada automáticamente',
    tracks: [],
  },
  {
    id: 'pl-rkt',
    title: 'RKT CHILL Y TURREO 2026',
    creator: 'Mix destacado',
    queryHint: 'rkt cumbia turreo',
    tracks: [],
  },
  {
    id: 'pl-mixclup',
    title: 'mix clup',
    creator: 'Mix destacado',
    queryHint: 'electronic club dance mix',
    tracks: [],
  },
  {
    id: 'pl-romantico',
    title: 'Romantico 2026',
    creator: 'Lista sugerida',
    queryHint: 'baladas romanticas latino',
    tracks: [],
  },
  {
    id: 'pl-baladas',
    title: 'Baladas del recuerdo',
    creator: 'Lista oficial',
    queryHint: 'baladas del recuerdo espanol',
    tracks: [],
  },
  {
    id: 'pl-anuel',
    title: 'Todas las canciones de Anuel AA',
    creator: 'Artista destacado',
    queryHint: 'anuel aa',
    tracks: [],
  },
];

const STORAGE_KEYS = {
  RECENT: 'ytm_clone_recent_tracks_v1',
  PLAYLISTS: PLAYLIST_STORAGE_KEYS.PLAYLISTS,
  FAVORITES: PLAYLIST_STORAGE_KEYS.FAVORITES,
  VOLUME: 'ytm_clone_volume_v1',
};

function loadRecentFromStorage(): MusicTrack[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.RECENT);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveRecentToStorage(tracks: MusicTrack[]): void {
  try {
    localStorage.setItem(STORAGE_KEYS.RECENT, JSON.stringify(tracks.slice(0, 25)));
  } catch {
    // ignore storage quota errors
  }
}

function loadPlaylistsFromStorage(): PlaylistItem[] {
  return loadPlaylistsWithFavorites(DEFAULT_PLAYLISTS);
}

function savePlaylistsToStorage(playlists: PlaylistItem[]): void {
  savePlaylistsAndFavoritesToStorage(playlists);
}

function loadVolumeFromStorage(): number {
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.VOLUME);
    if (raw === null) return 80;
    const val = Number(raw);
    if (!Number.isFinite(val)) return 80;
    return val <= 1 && val > 0 ? Math.round(val * 100) : Math.max(0, Math.min(100, Math.round(val)));
  } catch {
    return 80;
  }
}

function saveVolumeToStorage(volumePercent: number): void {
  try {
    localStorage.setItem(STORAGE_KEYS.VOLUME, String(volumePercent));
  } catch {
    // ignore storage quota errors
  }
}

const GENERATED_MAIN_ALBUM_COVER = '/src/assets/images/album_cover_main_1797880741244.jpg';

const INITIAL_FALLBACK_TRACK: MusicTrack = {
  id: 'fb-initial',
  title: 'Selecciona una canción',
  artist: 'YouTube Music',
  album: 'Conectado a iTunes Search API',
  year: '2026',
  type: 'Canción',
  durationSec: 30,
  durationLabel: '0:30',
  genre: 'Música',
  artworkUrl: GENERATED_MAIN_ALBUM_COVER,
};

function ArtworkImg({
  src,
  alt,
  className = '',
}: {
  src?: string;
  alt: string;
  className?: string;
}) {
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
  }, [src]);

  if (!src || errored) {
    return (
      <img
        src={GENERATED_MAIN_ALBUM_COVER}
        alt={alt}
        referrerPolicy="no-referrer"
        className={`object-cover bg-[#181818] ${className}`}
      />
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setErrored(true)}
      className={`object-cover bg-[#181818] ${className}`}
    />
  );
}

function ExplicitBadge() {
  return (
    <span
      className="inline-flex items-center justify-center px-1 h-[14px] rounded-[2px] bg-white/[0.16] text-[#CCCCCC] text-[9px] font-bold leading-none shrink-0"
      title="Contenido explícito"
    >
      E
    </span>
  );
}

function AudioWaveBadge({ small = false }: { small?: boolean }) {
  return (
    <span className={`inline-flex items-end gap-[2px] ${small ? 'h-2.5' : 'h-3'}`} aria-hidden="true">
      <span className="w-[2px] h-full bg-[#FF0000] animate-pulse rounded-full" />
      <span className="w-[2px] h-2/3 bg-[#FF0000] animate-pulse rounded-full" />
      <span className="w-[2px] h-4/5 bg-[#FF0000] animate-pulse rounded-full" />
    </span>
  );
}

export function YouTubeMusicExplore() {
  // Layout & Nav
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true
  );
  const [activeNav, setActiveNav] = useState<
    'inicio' | 'explorar' | 'sonicpulse' | 'biblioteca' | 'actualizar'
  >('explorar');
  const [exploreTab, setExploreTab] = useState<'synth' | 'studio' | 'catalog'>('catalog');
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string | null>(null);
  const [isLoadingPlaylist, setIsLoadingPlaylist] = useState<boolean>(false);
  const [playlists, setPlaylists] = useState<PlaylistItem[]>(() => loadPlaylistsFromStorage());
  const [drawerOpen, setDrawerOpen] = useState<boolean>(false);
  const [activeDrawerTab, setActiveDrawerTab] = useState<'queue' | 'recent'>('queue');
  const [recentTracks, setRecentTracks] = useState<MusicTrack[]>(() => loadRecentFromStorage());
  const [draggedPlaylistIdx, setDraggedPlaylistIdx] = useState<number | null>(null);
  const [dragOverPlaylistIdx, setDragOverPlaylistIdx] = useState<number | null>(null);
  const [draggedQueueIdx, setDraggedQueueIdx] = useState<number | null>(null);
  const [dragOverQueueIdx, setDragOverQueueIdx] = useState<number | null>(null);

  // Search State (incluye filtro avanzado Todo / Artista / Álbum / Canción)
  const [searchInput, setSearchInput] = useState<string>('');
  const [searchScope, setSearchScope] = useState<'all' | 'artist' | 'album' | 'song'>('all');
  const [activeFilterLabel, setActiveFilterLabel] = useState<string | null>(null);
  const [filteredResults, setFilteredResults] = useState<MusicTrack[]>([]);
  const [isFiltering, setIsFiltering] = useState<boolean>(false);
  const [filterError, setFilterError] = useState<string | null>(null);

  // iTunes Feed Data
  const [newAlbums, setNewAlbums] = useState<MusicTrack[]>([]);
  const [trendingTracks, setTrendingTracks] = useState<MusicTrack[]>([]);
  const [featuredTracks, setFeaturedTracks] = useState<MusicTrack[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState<boolean>(true);
  const [isRefreshingTrends, setIsRefreshingTrends] = useState<boolean>(false);
  const [initialError, setInitialError] = useState<string | null>(null);

  // Genre Filtering via iTunes API
  const [selectedGenre, setSelectedGenre] = useState<GenreItem | null>(null);
  const [genreTracks, setGenreTracks] = useState<MusicTrack[]>([]);
  const [isLoadingGenre, setIsLoadingGenre] = useState<boolean>(false);

  // Expand "Más" toggles
  const [expandAlbums, setExpandAlbums] = useState<boolean>(false);
  const [expandGenres, setExpandGenres] = useState<boolean>(false);
  const [expandTrending, setExpandTrending] = useState<boolean>(false);

  // Google Authentication & Cloud Sync State
  const [user, setUser] = useState<FirebaseUser | null>(null);
  const [authReady, setAuthReady] = useState<boolean>(false);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [accountProfileName, setAccountProfileName] = useState<string>('');
  const [accountRemoteTrack, setAccountRemoteTrack] = useState<MusicTrack | null>(null);
  const [isEditingProfileName, setIsEditingProfileName] = useState<boolean>(false);
  const [profileNameDraft, setProfileNameDraft] = useState<string>('');
  const [isSavingProfileName, setIsSavingProfileName] = useState<boolean>(false);
  const lastSyncedVolumeRef = useRef<number | null>(null);
  const lastSyncedNowPlayingIdRef = useRef<string | null>(null);
  const profileReadyUidRef = useRef<string | null>(null);
  const [accessibilitySettings, setAccessibilitySettings] = useState<AccessibilitySettings>(() =>
    loadAccessibilityFromStorage()
  );
  const [accessibilityModalOpen, setAccessibilityModalOpen] = useState<boolean>(false);
  const [isSyncingAccessibility, setIsSyncingAccessibility] = useState<boolean>(false);
  const [accessibilityLastSyncedLabel, setAccessibilityLastSyncedLabel] = useState<string | null>(
    null
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState<string>('');
  const lastSyncedAccessibilityRef = useRef<AccessibilitySettings | null>(null);
  const a11ySyncReadyRef = useRef<boolean>(false);
  const [synthStopSignal, setSynthStopSignal] = useState<number>(0);
  const [sonicPulseStopSignal, setSonicPulseStopSignal] = useState<number>(0);

  // Ecualizador visual y de 8 bandas con Web Audio API (SonicPulse EQ)
  const [eqGains, setEqGains] = useState<number[]>(() => loadEqFromStorage().gains);
  const [eqEnabled, setEqEnabled] = useState<boolean>(() => loadEqFromStorage().enabled);
  const [eqPanelOpen, setEqPanelOpen] = useState<boolean>(false);
  const [vizSettings, setVizSettings] = useState<VisualizerSettings>(() =>
    loadVisualizerSettings()
  );
  const audioSyncReadyRef = useRef<boolean>(false);
  const lastSyncedAudioJsonRef = useRef<string | null>(null);
  const localFilesInputRef = useRef<HTMLInputElement | null>(null);
  const [isSynthPlaying, setIsSynthPlaying] = useState<boolean>(false);
  const [synthTrackTitle, setSynthTrackTitle] = useState<string>('');
  const [isSonicPulseActive, setIsSonicPulseActive] = useState<boolean>(false);
  const [sonicPulseLabel, setSonicPulseLabel] = useState<string>('');
  const mediaAudioCtxRef = useRef<AudioContext | null>(null);
  const mediaSourceRef = useRef<MediaElementAudioSourceNode | null>(null);
  const mediaEqFiltersRef = useRef<BiquadFilterNode[]>([]);
  const mediaAnalyserRef = useRef<AnalyserNode | null>(null);
  const synthAnalyserRef = useRef<AnalyserNode | null>(null);
  const sonicPulseAnalyserRef = useRef<AnalyserNode | null>(null);

  // Modals & Popovers
  const [isPlaylistModalOpen, setIsPlaylistModalOpen] = useState<boolean>(false);
  const [newPlaylistTitle, setNewPlaylistTitle] = useState<string>('');
  const [newPlaylistCreator, setNewPlaylistCreator] = useState<string>('Usuario');
  const [trackToSaveToPlaylist, setTrackToSaveToPlaylist] = useState<MusicTrack | null>(null);
  const [includeCurrentOnCreate, setIncludeCurrentOnCreate] = useState<boolean>(true);
  const [showMoreMenu, setShowMoreMenu] = useState<boolean>(false);
  const [castPopoverOpen, setCastPopoverOpen] = useState<boolean>(false);
  const [activeCastDevice, setActiveCastDevice] = useState<'browser' | 'speaker' | 'tv'>('browser');
  const [accountPopoverOpen, setAccountPopoverOpen] = useState<boolean>(false);
  const [libraryFilter, setLibraryFilter] = useState<'all' | 'playlists' | 'liked' | 'recent'>('all');
  const [watchOpen, setWatchOpen] = useState<boolean>(false);
  const [watchStageTab, setWatchStageTab] = useState<'song' | 'video' | 'rights'>('video');
  const [watchPanelTab, setWatchPanelTab] = useState<'upnext' | 'liked' | 'recent' | 'similar'>('upnext');
  const [watchVideoId, setWatchVideoId] = useState<string>('mlaxs1Ur-NU');
  const [watchListId, setWatchListId] = useState<string>('LM');
  const [watchMeta, setWatchMeta] = useState<{
    title: string;
    authorName: string;
    authorUrl: string;
    providerName: string;
    thumbnailUrl: string;
  } | null>(null);
  const [watchMatchedTrack, setWatchMatchedTrack] = useState<MusicTrack | null>(null);
  const [isLoadingWatchMeta, setIsLoadingWatchMeta] = useState<boolean>(false);
  const [similarTracks, setSimilarTracks] = useState<MusicTrack[]>([]);
  const [isLoadingSimilar, setIsLoadingSimilar] = useState<boolean>(false);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editingPlaylistTitle, setEditingPlaylistTitle] = useState<string>('');
  const [playlistFilterQuery, setPlaylistFilterQuery] = useState<string>('');
  const importPlaylistsInputRef = useRef<HTMLInputElement | null>(null);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Sesión Continua de 30 Minutos (Multigénero)
  const [sessionRemainingSec, setSessionRemainingSec] = useState<number>(SESSION_DURATION_SECONDS);
  const [sessionActive, setSessionActive] = useState<boolean>(false);
  const [isSessionQueue, setIsSessionQueue] = useState<boolean>(false);
  const [isBuildingSession, setIsBuildingSession] = useState<boolean>(false);

  // Temporizador de apagado (Sleep Timer) y transición suave (fade)
  const [sleepTimerOpen, setSleepTimerOpen] = useState<boolean>(false);
  const [sleepMode, setSleepMode] = useState<'off' | 'end-of-track' | 'countdown'>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState<number>(0);
  const [smoothFadeEnabled, setSmoothFadeEnabled] = useState<boolean>(true);
  const fadeIntervalRef = useRef<number | null>(null);

  // Real HTML5 Audio Playback State
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [currentTrack, setCurrentTrack] = useState<MusicTrack>(INITIAL_FALLBACK_TRACK);
  const [playQueue, setPlayQueue] = useState<MusicTrack[]>([]);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [isResolvingTrack, setIsResolvingTrack] = useState<boolean>(false);
  const [audioCurrentTime, setAudioCurrentTime] = useState<number>(0);
  const [audioDuration, setAudioDuration] = useState<number>(30);
  const [volume, setVolume] = useState<number>(() => loadVolumeFromStorage());
  const [isMuted, setIsMuted] = useState<boolean>(false);
  const [isRepeat, setIsRepeat] = useState<boolean>(false);
  const [isShuffle, setIsShuffle] = useState<boolean>(false);
  const [dislikedIds, setDislikedIds] = useState<Record<string, boolean>>({});
  const [showPip, setShowPip] = useState<boolean>(true);
  const [useGeneratedCover, setUseGeneratedCover] = useState<boolean>(true);
  const [isSeeking, setIsSeeking] = useState<boolean>(false);
  const [hoverSeekPercent, setHoverSeekPercent] = useState<number | null>(null);
  const [hoverSeekTime, setHoverSeekTime] = useState<number | null>(null);

  // Scroll & Input Refs
  const searchInputRef = useRef<HTMLInputElement>(null);
  const albumsRowRef = useRef<HTMLDivElement>(null);
  const genresRowRef = useRef<HTMLDivElement>(null);
  const trendingRowRef = useRef<HTMLDivElement>(null);
  const featuredRowRef = useRef<HTMLDivElement>(null);
  const albumsSectionRef = useRef<HTMLElement>(null);
  const genresSectionRef = useRef<HTMLElement>(null);
  const trendingSectionRef = useRef<HTMLElement>(null);
  const filterResultsSectionRef = useRef<HTMLElement>(null);
  const progressBarRef = useRef<HTMLDivElement>(null);

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
  }, []);

  useEffect(() => {
    if (!toastMessage) return;
    const t = window.setTimeout(() => setToastMessage(null), 2800);
    return () => window.clearTimeout(t);
  }, [toastMessage]);

  useEffect(() => {
    savePlaylistsToStorage(playlists);
  }, [playlists]);

  useEffect(() => {
    setPlaylistFilterQuery('');
  }, [selectedPlaylistId]);

  useEffect(() => {
    const handleCrossTabStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.PLAYLISTS || e.key === STORAGE_KEYS.FAVORITES) {
        setPlaylists(loadPlaylistsFromStorage());
      } else if (e.key === STORAGE_KEYS.RECENT) {
        setRecentTracks(loadRecentFromStorage());
      }
    };
    window.addEventListener('storage', handleCrossTabStorage);
    return () => window.removeEventListener('storage', handleCrossTabStorage);
  }, []);

  useEffect(() => {
    saveVolumeToStorage(volume);
  }, [volume]);

  useEffect(() => {
    return () => {
      revokeAllLocalAudioUrls();
    };
  }, []);

  useEffect(() => {
    applyAccessibilityToDocument(accessibilitySettings);
    saveAccessibilityToStorage(accessibilitySettings);
  }, [accessibilitySettings]);

  useEffect(() => {
    saveEqToStorage(eqGains, eqEnabled);
    applyEqGainsToChain(mediaAudioCtxRef.current, mediaEqFiltersRef.current, eqGains, eqEnabled);
  }, [eqEnabled, eqGains]);

  useEffect(() => {
    saveVisualizerSettings(vizSettings);
    if (mediaAnalyserRef.current) {
      mediaAnalyserRef.current.fftSize = vizSettings.fftSize;
      mediaAnalyserRef.current.smoothingTimeConstant = vizSettings.smoothing;
    }
  }, [vizSettings]);

  const handleChangeVisualizerSettings = useCallback((next: Partial<VisualizerSettings>) => {
    setVizSettings((prev) => ({ ...prev, ...next }));
  }, []);

  const ensureMediaAudioGraph = useCallback(() => {
    const audioEl = audioRef.current;
    if (!audioEl || typeof window === 'undefined') return;
    const AudioCtxCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtxCtor) return;

    if (!mediaAudioCtxRef.current || mediaAudioCtxRef.current.state === 'closed') {
      try {
        const ctx = new AudioCtxCtor();
        const source = ctx.createMediaElementSource(audioEl);
        const eqFilters = createEqFilterChain(ctx, eqGains, eqEnabled);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = vizSettings.fftSize;
        analyser.smoothingTimeConstant = vizSettings.smoothing;

        source.connect(eqFilters[0]);
        eqFilters[eqFilters.length - 1].connect(analyser);
        analyser.connect(ctx.destination);

        mediaAudioCtxRef.current = ctx;
        mediaSourceRef.current = source;
        mediaEqFiltersRef.current = eqFilters;
        mediaAnalyserRef.current = analyser;
      } catch (err) {
        console.warn('No se pudo conectar el ecualizador Web Audio al reproductor:', err);
      }
    }

    if (mediaAudioCtxRef.current && mediaAudioCtxRef.current.state === 'suspended') {
      void mediaAudioCtxRef.current.resume().catch(() => {});
    }
  }, [eqEnabled, eqGains, vizSettings.fftSize, vizSettings.smoothing]);

  const getExternalAnalyser = useCallback(() => {
    if (isSynthPlaying && synthAnalyserRef.current) {
      return synthAnalyserRef.current;
    }
    return mediaAnalyserRef.current;
  }, [isSynthPlaying]);

  const getActiveAnalyser = useCallback(() => {
    if (isSonicPulseActive && sonicPulseAnalyserRef.current) {
      return sonicPulseAnalyserRef.current;
    }
    return getExternalAnalyser();
  }, [getExternalAnalyser, isSonicPulseActive]);

  const handleSynthAnalyserReady = useCallback((analyser: AnalyserNode | null) => {
    synthAnalyserRef.current = analyser;
  }, []);

  const handleSynthPlayingChange = useCallback((playing: boolean, title: string) => {
    setIsSynthPlaying(playing);
    setSynthTrackTitle(title);
  }, []);

  const handleSonicPulseStateChange = useCallback(
    (state: { active: boolean; sourceLabel: string; analyser: AnalyserNode | null }) => {
      setIsSonicPulseActive(state.active);
      setSonicPulseLabel(state.sourceLabel);
      sonicPulseAnalyserRef.current = state.analyser;
    },
    []
  );

  const handleSonicPulseSourceStart = useCallback(
    (_source: 'file' | 'mic' | 'demo', label: string) => {
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsPlaying(false);
      setSynthStopSignal((prev) => prev + 1);
      setLiveAnnouncement(`SonicPulse EQ: ${label}`);
      showToast(`SonicPulse EQ: ${label}`);
    },
    [showToast]
  );

  const handleChangeEqBand = useCallback((index: number, valueDb: number) => {
    const clamped = Math.max(-12, Math.min(12, valueDb));
    setEqGains((prev) => prev.map((v, i) => (i === index ? clamped : v)));
  }, []);

  const handleResetEq = useCallback(() => {
    setEqGains([...DEFAULT_EQ_GAINS]);
    showToast('Ecualizador restablecido a plano (0 dB)');
  }, [showToast]);

  useEffect(() => {
    return () => {
      if (mediaAudioCtxRef.current && mediaAudioCtxRef.current.state !== 'closed') {
        void mediaAudioCtxRef.current.close();
      }
    };
  }, []);

  // Suscripción a Google Auth e inicialización única de perfil/listas en Firestore
  useEffect(() => {
    let cancelled = false;
    const unsubscribe = onAuthStateChanged(auth, async (firebaseUser) => {
      if (cancelled) return;
      setUser(firebaseUser);

      if (!firebaseUser || !firebaseUser.emailVerified) {
        setAuthReady(true);
        setAccountProfileName('');
        setAccountRemoteTrack(null);
        setIsEditingProfileName(false);
        setNewPlaylistCreator('Usuario');
        lastSyncedVolumeRef.current = null;
        lastSyncedNowPlayingIdRef.current = null;
        profileReadyUidRef.current = null;
        lastSyncedAccessibilityRef.current = null;
        a11ySyncReadyRef.current = false;
        audioSyncReadyRef.current = false;
        lastSyncedAudioJsonRef.current = null;
        setAccessibilityLastSyncedLabel(null);
        setPlaylists(loadPlaylistsFromStorage());
        setRecentTracks(loadRecentFromStorage());
        return;
      }

      const uid = sanitizeDocId(firebaseUser.uid);
      const fallbackDisplayName = (firebaseUser.displayName || 'Usuario').slice(0, 100);

      // 1) Asegurar existencia del perfil privado y actualizar datos de Google si cambiaron
      const profilePath = `users/${uid}/private/profile`;
      const profileRef = doc(db, 'users', uid, 'private', 'profile');
      try {
        const profileSnap = await getDoc(profileRef);
        if (cancelled) return;
        if (profileSnap.exists()) {
          const pData = profileSnap.data();
          const activeName =
            typeof pData.displayName === 'string' && pData.displayName.trim()
              ? pData.displayName.trim().slice(0, 100)
              : fallbackDisplayName;
          setAccountProfileName(activeName);
          setNewPlaylistCreator(activeName);

          if (typeof pData.volume === 'number' && Number.isFinite(pData.volume)) {
            const loadedVol = Math.max(0, Math.min(100, Math.round(pData.volume)));
            lastSyncedVolumeRef.current = loadedVol;
            setVolume(loadedVol);
          } else {
            lastSyncedVolumeRef.current = volume;
          }

          const profileEmail =
            typeof pData.email === 'string' ? pData.email : '';
          const profilePhoto =
            typeof pData.photoURL === 'string' ? pData.photoURL : '';
          const needsDisplayName = !pData.displayName;
          const needsEmail = Boolean(
            firebaseUser.email && profileEmail !== firebaseUser.email.slice(0, 200)
          );
          const needsPhoto = Boolean(
            firebaseUser.photoURL && profilePhoto !== firebaseUser.photoURL.slice(0, 500)
          );
          const hasValidCoreProfile =
            pData.uid === uid &&
            typeof pData.displayName === 'string' &&
            pData.displayName.length >= 1 &&
            Boolean(pData.createdAt);

          if (hasValidCoreProfile && (needsDisplayName || needsEmail || needsPhoto)) {
            try {
              await updateDoc(profileRef, {
                ...(needsDisplayName ? { displayName: activeName } : {}),
                ...(needsEmail && firebaseUser.email
                  ? { email: firebaseUser.email.slice(0, 200) }
                  : {}),
                ...(needsPhoto && firebaseUser.photoURL
                  ? { photoURL: firebaseUser.photoURL.slice(0, 500) }
                  : {}),
                updatedAt: serverTimestamp(),
              });
            } catch (updateErr) {
              console.warn('No se pudo actualizar metadatos del perfil:', updateErr);
            }
          }
          profileReadyUidRef.current = uid;
        } else {
          lastSyncedVolumeRef.current = volume;
          setAccountProfileName(fallbackDisplayName);
          setNewPlaylistCreator(fallbackDisplayName);
          await setDoc(profileRef, {
            uid,
            displayName: fallbackDisplayName,
            ...(firebaseUser.email ? { email: firebaseUser.email.slice(0, 200) } : {}),
            ...(firebaseUser.photoURL ? { photoURL: firebaseUser.photoURL.slice(0, 500) } : {}),
            volume,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          profileReadyUidRef.current = uid;
        }
      } catch (err) {
        console.error('Error inicializando perfil:', err);
      }

      // 1b) Leer/inicializar preferencias de accesibilidad en documento privado dedicado
      try {
        const a11yRef = doc(db, 'users', uid, 'private', 'accessibility');
        const a11ySnap = await getDoc(a11yRef);
        if (cancelled) return;
        if (a11ySnap.exists()) {
          const loadedA11y = sanitizeAccessibilitySettings(a11ySnap.data());
          lastSyncedAccessibilityRef.current = loadedA11y;
          setAccessibilitySettings(loadedA11y);
          setAccessibilityLastSyncedLabel('Ahora mismo');
        } else {
          const initialA11y = sanitizeAccessibilitySettings(loadAccessibilityFromStorage());
          await setDoc(a11yRef, {
            uid,
            ...initialA11y,
            updatedAt: serverTimestamp(),
          });
          lastSyncedAccessibilityRef.current = initialA11y;
          setAccessibilityLastSyncedLabel('Ahora mismo');
        }
      } catch (err) {
        console.warn('No se pudo sincronizar accesibilidad inicial:', err);
      } finally {
        if (!cancelled) {
          a11ySyncReadyRef.current = true;
        }
      }

      // 1c) Leer/inicializar ajustes de EQ y SonicPulse en /users/{uid}/private/audio
      try {
        const audioSettingsRef = doc(db, 'users', uid, 'private', 'audio');
        const audioSnap = await getDoc(audioSettingsRef);
        if (cancelled) return;
        const validModes = ['bars', 'mirror', 'waveform', 'circular'] as const;
        const validThemes = ['neon', 'fire', 'ocean', 'emerald', 'rainbow'] as const;
        const validFfts = [64, 128, 256, 512, 1024, 2048] as const;

        if (audioSnap.exists()) {
          const d = audioSnap.data();
          const gains =
            Array.isArray(d.eqGains) && d.eqGains.length === 8
              ? d.eqGains.map((v: unknown) => {
                  const n = Number(v);
                  return Number.isFinite(n) ? Math.max(-12, Math.min(12, n)) : 0;
                })
              : loadEqFromStorage().gains;
          const enabled = typeof d.eqEnabled === 'boolean' ? d.eqEnabled : true;
          const vizMode = validModes.includes(d.vizMode) ? d.vizMode : 'bars';
          const vizTheme = validThemes.includes(d.vizTheme) ? d.vizTheme : 'neon';
          const fftSize = validFfts.includes(d.fftSize) ? d.fftSize : 256;
          const smoothing =
            typeof d.smoothing === 'number' && Number.isFinite(d.smoothing)
              ? Math.max(0, Math.min(0.96, d.smoothing))
              : 0.8;
          const sensitivity =
            typeof d.sensitivity === 'number' && Number.isFinite(d.sensitivity)
              ? Math.max(0.5, Math.min(2.5, d.sensitivity))
              : 1.0;
          const showPeaks = typeof d.showPeaks === 'boolean' ? d.showPeaks : true;

          const payload = {
            eqEnabled: enabled,
            eqGains: gains,
            vizMode,
            vizTheme,
            fftSize,
            smoothing,
            sensitivity,
            showPeaks,
          };
          lastSyncedAudioJsonRef.current = JSON.stringify(payload);
          setEqEnabled(enabled);
          setEqGains(gains);
          setVizSettings({
            mode: vizMode,
            theme: vizTheme,
            fftSize,
            smoothing,
            sensitivity,
            showPeaks,
          });
        } else {
          const localEq = loadEqFromStorage();
          const localViz = loadVisualizerSettings();
          const payload = {
            eqEnabled: localEq.enabled,
            eqGains: localEq.gains,
            vizMode: localViz.mode,
            vizTheme: localViz.theme,
            fftSize: localViz.fftSize,
            smoothing: localViz.smoothing,
            sensitivity: localViz.sensitivity,
            showPeaks: localViz.showPeaks,
          };
          await setDoc(audioSettingsRef, {
            uid,
            ...payload,
            updatedAt: serverTimestamp(),
          });
          lastSyncedAudioJsonRef.current = JSON.stringify(payload);
        }
      } catch (err) {
        console.warn('No se pudo sincronizar EQ y visualizador inicial:', err);
      } finally {
        if (!cancelled) {
          audioSyncReadyRef.current = true;
        }
      }

      // 2) Sembrar las listas iniciales una sola vez si la cuenta es nueva y el perfil ya existe
      if (profileReadyUidRef.current !== uid) {
        if (!cancelled) {
          setAuthReady(true);
        }
        return;
      }
      const playlistsPath = `users/${uid}/playlists`;
      try {
        const q = query(
          collection(db, 'users', uid, 'playlists'),
          where('ownerId', '==', uid),
          limit(1)
        );
        const snap = await getDocs(q);
        if (cancelled) return;

        if (snap.empty) {
          const batch = writeBatch(db);
          DEFAULT_PLAYLISTS.forEach((pl) => {
            const plId = sanitizeDocId(pl.id);
            const plRef = doc(db, 'users', uid, 'playlists', plId);
            batch.set(plRef, {
              id: plId,
              ownerId: uid,
              title: pl.title.slice(0, 120),
              creator: pl.creator.slice(0, 100),
              ...(pl.queryHint ? { queryHint: pl.queryHint.slice(0, 160) } : {}),
              tracks: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          });
          await batch.commit();
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.LIST, playlistsPath);
      } finally {
        if (!cancelled) {
          setAuthReady(true);
        }
      }
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Listeners onSnapshot en tiempo real para perfil, listas, Me gusta, recientes y pista activa
  const authenticatedUid =
    authReady && user && user.emailVerified ? sanitizeDocId(user.uid) : null;

  useEffect(() => {
    if (!authenticatedUid) return;

    const profilePath = `users/${authenticatedUid}/private/profile`;
    const unsubscribeProfile = onSnapshot(
      doc(db, 'users', authenticatedUid, 'private', 'profile'),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const pData = snapshot.data();
        if (typeof pData.displayName === 'string' && pData.displayName.trim()) {
          const nextName = pData.displayName.trim().slice(0, 100);
          setAccountProfileName(nextName);
          setNewPlaylistCreator(nextName);
        }
        if (typeof pData.volume === 'number' && Number.isFinite(pData.volume)) {
          const loadedVol = Math.max(0, Math.min(100, Math.round(pData.volume)));
          if (lastSyncedVolumeRef.current !== loadedVol) {
            lastSyncedVolumeRef.current = loadedVol;
            setVolume(loadedVol);
          }
        }
        if (pData.nowPlaying && typeof pData.nowPlaying === 'object') {
          const np = pData.nowPlaying as Record<string, unknown>;
          if (typeof np.id === 'string' && typeof np.title === 'string' && typeof np.artist === 'string') {
            lastSyncedNowPlayingIdRef.current = np.id;
            setAccountRemoteTrack({
              id: np.id,
              trackId: typeof np.trackId === 'number' ? np.trackId : undefined,
              collectionId: typeof np.collectionId === 'number' ? np.collectionId : undefined,
              title: np.title,
              artist: np.artist,
              album: typeof np.album === 'string' ? np.album : 'Single',
              year: typeof np.year === 'string' ? np.year : '2026',
              type: (np.type as MusicTrack['type']) || 'Canción',
              durationSec: typeof np.durationSec === 'number' ? np.durationSec : 30,
              durationLabel: typeof np.durationLabel === 'string' ? np.durationLabel : '0:30',
              genre: typeof np.genre === 'string' ? np.genre : 'Música',
              artworkUrl: typeof np.artworkUrl === 'string' ? np.artworkUrl : '',
              previewUrl: typeof np.previewUrl === 'string' ? np.previewUrl : undefined,
              explicit: Boolean(np.explicit),
            });
          }
        }
      },
      (err) => {
        console.warn('Error en suscripción de perfil:', err);
      }
    );

    const unsubscribeA11y = onSnapshot(
      doc(db, 'users', authenticatedUid, 'private', 'accessibility'),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const loadedA11y = sanitizeAccessibilitySettings(snapshot.data());
        if (
          !lastSyncedAccessibilityRef.current ||
          !areAccessibilitySettingsEqual(lastSyncedAccessibilityRef.current, loadedA11y)
        ) {
          lastSyncedAccessibilityRef.current = loadedA11y;
          setAccessibilitySettings(loadedA11y);
          setAccessibilityLastSyncedLabel(
            new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
          );
        }
      },
      (err) => {
        console.warn('Error en suscripción de accesibilidad:', err);
      }
    );

    const unsubscribeAudio = onSnapshot(
      doc(db, 'users', authenticatedUid, 'private', 'audio'),
      (snapshot) => {
        if (!snapshot.exists()) return;
        const d = snapshot.data();
        const validModes = ['bars', 'mirror', 'waveform', 'circular'] as const;
        const validThemes = ['neon', 'fire', 'ocean', 'emerald', 'rainbow'] as const;
        const validFfts = [64, 128, 256, 512, 1024, 2048] as const;
        if (!Array.isArray(d.eqGains) || d.eqGains.length !== 8) return;
        const payload = {
          eqEnabled: Boolean(d.eqEnabled),
          eqGains: d.eqGains.map((v: unknown) => Math.max(-12, Math.min(12, Number(v) || 0))),
          vizMode: validModes.includes(d.vizMode) ? d.vizMode : 'bars',
          vizTheme: validThemes.includes(d.vizTheme) ? d.vizTheme : 'neon',
          fftSize: validFfts.includes(d.fftSize) ? d.fftSize : 256,
          smoothing: Math.max(0, Math.min(0.96, Number(d.smoothing ?? 0.8))),
          sensitivity: Math.max(0.5, Math.min(2.5, Number(d.sensitivity ?? 1.0))),
          showPeaks: typeof d.showPeaks === 'boolean' ? d.showPeaks : true,
        };
        const serialized = JSON.stringify(payload);
        if (lastSyncedAudioJsonRef.current === serialized) return;
        lastSyncedAudioJsonRef.current = serialized;
        setEqEnabled(payload.eqEnabled);
        setEqGains(payload.eqGains);
        setVizSettings({
          mode: payload.vizMode,
          theme: payload.vizTheme,
          fftSize: payload.fftSize,
          smoothing: payload.smoothing,
          sensitivity: payload.sensitivity,
          showPeaks: payload.showPeaks,
        });
      },
      (err) => {
        console.warn('Error en suscripción de ajustes de audio:', err);
      }
    );

    const playlistsPath = `users/${authenticatedUid}/playlists`;
    const playlistsQuery = query(
      collection(db, 'users', authenticatedUid, 'playlists'),
      where('ownerId', '==', authenticatedUid),
      limit(50)
    );
    const unsubscribePlaylists = onSnapshot(
      playlistsQuery,
      (snap) => {
        const loadedPlaylists: PlaylistItem[] = snap.docs.map((d) => {
          const data = d.data();
          return {
            id: String(data.id || d.id),
            title: String(data.title || 'Lista sin título'),
            creator: String(data.creator || 'Usuario'),
            ...(typeof data.queryHint === 'string' ? { queryHint: data.queryHint } : {}),
            tracks: Array.isArray(data.tracks) ? (data.tracks as MusicTrack[]) : [],
          };
        });
        loadedPlaylists.sort((a, b) => {
          if (a.id === 'pl-liked') return -1;
          if (b.id === 'pl-liked') return 1;
          return 0;
        });
        if (loadedPlaylists.length > 0) {
          setPlaylists(loadedPlaylists);
        }
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, playlistsPath);
      }
    );

    const recentsPath = `users/${authenticatedUid}/recents`;
    const recentsQuery = query(
      collection(db, 'users', authenticatedUid, 'recents'),
      where('ownerId', '==', authenticatedUid),
      limit(25)
    );
    const unsubscribeRecents = onSnapshot(
      recentsQuery,
      (rSnap) => {
        const loadedRecents = rSnap.docs
          .map((d) => {
            const data = d.data();
            const playedAtMs =
              typeof data.playedAt?.toMillis === 'function' ? data.playedAt.toMillis() : 0;
            const track: MusicTrack = {
              id: String(data.id || d.id),
              trackId: typeof data.trackId === 'number' ? data.trackId : undefined,
              collectionId: typeof data.collectionId === 'number' ? data.collectionId : undefined,
              title: String(data.title || 'Sin título'),
              artist: String(data.artist || 'Artista desconocido'),
              album: String(data.album || 'Single'),
              year: String(data.year || '2026'),
              type: (data.type as MusicTrack['type']) || 'Canción',
              durationSec: typeof data.durationSec === 'number' ? data.durationSec : 30,
              durationLabel: String(data.durationLabel || '0:30'),
              genre: String(data.genre || 'Música'),
              artworkUrl: String(data.artworkUrl || ''),
              previewUrl: typeof data.previewUrl === 'string' ? data.previewUrl : undefined,
              explicit: Boolean(data.explicit),
            };
            return { track, playedAtMs };
          })
          .sort((a, b) => b.playedAtMs - a.playedAtMs)
          .map((item) => item.track);
        setRecentTracks(loadedRecents);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, recentsPath);
      }
    );

    return () => {
      unsubscribeProfile();
      unsubscribeA11y();
      unsubscribeAudio();
      unsubscribePlaylists();
      unsubscribeRecents();
    };
  }, [authenticatedUid]);

  // Sincronización con debounce (>=1.2s) de volumen en Firestore para usuarios autenticados
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified) return;
    if (lastSyncedVolumeRef.current === null || lastSyncedVolumeRef.current === volume) return;

    const uid = sanitizeDocId(user.uid);
    const timer = window.setTimeout(async () => {
      const profileRef = doc(db, 'users', uid, 'private', 'profile');
      try {
        await updateDoc(profileRef, {
          volume,
          updatedAt: serverTimestamp(),
        });
        lastSyncedVolumeRef.current = volume;
      } catch (err) {
        console.warn('No se pudo sincronizar el volumen en la nube:', err);
      }
    }, 1200);

    return () => window.clearTimeout(timer);
  }, [authReady, user, volume]);

  // Sincronización con debounce (>=1s) de funciones de accesibilidad en Firestore
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !a11ySyncReadyRef.current) return;
    if (
      lastSyncedAccessibilityRef.current &&
      areAccessibilitySettingsEqual(lastSyncedAccessibilityRef.current, accessibilitySettings)
    ) {
      return;
    }

    const uid = sanitizeDocId(user.uid);
    const sanitized = sanitizeAccessibilitySettings(accessibilitySettings);
    const timer = window.setTimeout(async () => {
      const a11yRef = doc(db, 'users', uid, 'private', 'accessibility');
      setIsSyncingAccessibility(true);
      try {
        await setDoc(a11yRef, {
          uid,
          ...sanitized,
          updatedAt: serverTimestamp(),
        });
        lastSyncedAccessibilityRef.current = sanitized;
        setAccessibilityLastSyncedLabel(
          new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })
        );
      } catch (err) {
        console.warn('No se pudo sincronizar accesibilidad en la nube:', err);
      } finally {
        setIsSyncingAccessibility(false);
      }
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [accessibilitySettings, authReady, user]);

  // Sincronización con debounce (>=1s) del EQ de 8 bandas y ajustes SonicPulse en Firestore
  useEffect(() => {
    if (!authReady || !user || !user.emailVerified || !audioSyncReadyRef.current) return;
    const payload = {
      eqEnabled,
      eqGains: eqGains.map((v) => Math.max(-12, Math.min(12, Math.round(v * 2) / 2))),
      vizMode: vizSettings.mode,
      vizTheme: vizSettings.theme,
      fftSize: vizSettings.fftSize,
      smoothing: Math.max(0, Math.min(0.96, Number(vizSettings.smoothing.toFixed(2)))),
      sensitivity: Math.max(0.5, Math.min(2.5, Number(vizSettings.sensitivity.toFixed(1)))),
      showPeaks: vizSettings.showPeaks,
    };
    const serialized = JSON.stringify(payload);
    if (lastSyncedAudioJsonRef.current === serialized) return;

    const uid = sanitizeDocId(user.uid);
    const timer = window.setTimeout(async () => {
      try {
        await setDoc(doc(db, 'users', uid, 'private', 'audio'), {
          uid,
          ...payload,
          updatedAt: serverTimestamp(),
        });
        lastSyncedAudioJsonRef.current = serialized;
      } catch (err) {
        console.warn('No se pudo sincronizar EQ y visualizador en la nube:', err);
      }
    }, 1000);

    return () => window.clearTimeout(timer);
  }, [authReady, eqEnabled, eqGains, user, vizSettings]);

  const handleChangeAccessibilitySetting = useCallback(
    (key: keyof AccessibilitySettings, value: boolean) => {
      setAccessibilitySettings((prev) => {
        const next = { ...prev, [key]: value };
        const labels: Record<keyof AccessibilitySettings, string> = {
          highContrast: 'Alto contraste',
          largeText: 'Texto grande',
          reduceMotion: 'Reducir animaciones',
          enhancedFocus: 'Foco visible mejorado',
          screenReaderHints: 'Avisos para lector de pantalla',
        };
        const msg = `${labels[key]} ${value ? 'activado' : 'desactivado'}`;
        if (next.screenReaderHints) {
          setLiveAnnouncement(msg);
        }
        showToast(msg);
        return next;
      });
    },
    [showToast]
  );

  const handleResetAccessibilityDefaults = useCallback(() => {
    setAccessibilitySettings({ ...DEFAULT_ACCESSIBILITY_SETTINGS });
    setLiveAnnouncement('Funciones de accesibilidad restauradas');
    showToast('Funciones de accesibilidad restauradas');
  }, [showToast]);

  const handleSyncAccessibilityNow = useCallback(async () => {
    if (!authReady || !user || !user.emailVerified) {
      showToast('Inicia sesión con Google para sincronizar en la nube');
      return;
    }
    const uid = sanitizeDocId(user.uid);
    const sanitized = sanitizeAccessibilitySettings(accessibilitySettings);
    setIsSyncingAccessibility(true);
    try {
      await setDoc(doc(db, 'users', uid, 'private', 'accessibility'), {
        uid,
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
      lastSyncedAccessibilityRef.current = sanitized;
      const nowLabel = new Date().toLocaleTimeString('es-ES', {
        hour: '2-digit',
        minute: '2-digit',
      });
      setAccessibilityLastSyncedLabel(nowLabel);
      setLiveAnnouncement('Funciones de accesibilidad sincronizadas con Google');
      showToast('Accesibilidad sincronizada con tu cuenta de Google');
    } catch (err) {
      console.warn('Error al sincronizar accesibilidad:', err);
      showToast('No se pudo sincronizar en este momento');
    } finally {
      setIsSyncingAccessibility(false);
    }
  }, [accessibilitySettings, authReady, showToast, user]);

  const handleGoogleSignIn = useCallback(async () => {
    setIsSigningIn(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      setAccountPopoverOpen(false);
      showToast(`Sesión iniciada como ${cred.user.displayName || cred.user.email || 'Google'}`);
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        showToast('Inicio de sesión cancelado');
      } else if (code === 'auth/popup-blocked') {
        showToast('Permite las ventanas emergentes para iniciar sesión con Google');
      } else {
        showToast('No se pudo iniciar sesión con Google');
      }
    } finally {
      setIsSigningIn(false);
    }
  }, [showToast]);

  const handleGoogleSignOut = useCallback(async () => {
    try {
      await signOut(auth);
      setAccountPopoverOpen(false);
      setIsEditingProfileName(false);
      setSelectedPlaylistId(null);
      showToast('Sesión de Google cerrada');
    } catch {
      showToast('No se pudo cerrar la sesión');
    }
  }, [showToast]);

  const handleSaveProfileName = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!authReady || !user || !user.emailVerified) return;
      const trimmed = profileNameDraft.trim().slice(0, 100);
      if (!trimmed) return;
      if (trimmed === accountProfileName) {
        setIsEditingProfileName(false);
        return;
      }
      const uid = sanitizeDocId(user.uid);
      const profilePath = `users/${uid}/private/profile`;
      setIsSavingProfileName(true);
      try {
        await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
          displayName: trimmed,
          updatedAt: serverTimestamp(),
        });
        setAccountProfileName(trimmed);
        setNewPlaylistCreator(trimmed);
        setIsEditingProfileName(false);
        showToast('Nombre de perfil actualizado');
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, profilePath);
      } finally {
        setIsSavingProfileName(false);
      }
    },
    [accountProfileName, authReady, profileNameDraft, showToast, user]
  );

  const syncPlaylistTracksToCloud = useCallback(
    async (playlistId: string, nextTracks: MusicTrack[]) => {
      if (!authReady || !user || !user.emailVerified) return;
      const uid = sanitizeDocId(user.uid);
      const plId = sanitizeDocId(playlistId);
      const path = `users/${uid}/playlists/${plId}`;
      try {
        await updateDoc(doc(db, 'users', uid, 'playlists', plId), {
          tracks: nextTracks.slice(0, 100).map(sanitizeTrackForFirestore),
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, path);
      }
    },
    [authReady, user]
  );

  const recordRecentTrack = useCallback(
    (track: MusicTrack) => {
      if (!track?.id || track.id === INITIAL_FALLBACK_TRACK.id) return;
      setRecentTracks((prev) => {
        const next = [track, ...prev.filter((item) => item.id !== track.id)].slice(0, 25);
        if (!user) {
          saveRecentToStorage(next);
        }
        return next;
      });

      if (authReady && user && user.emailVerified) {
        const uid = sanitizeDocId(user.uid);
        const trackDocId = sanitizeDocId(track.id);
        const sanitizedTrack = sanitizeTrackForFirestore(track);
        const recentPath = `users/${uid}/recents/${trackDocId}`;

        void (async () => {
          try {
            if (profileReadyUidRef.current !== uid) {
              const profileRef = doc(db, 'users', uid, 'private', 'profile');
              const profileSnap = await getDoc(profileRef);
              if (!profileSnap.exists()) {
                const fallbackDisplayName = (user.displayName || 'Usuario').slice(0, 100);
                await setDoc(profileRef, {
                  uid,
                  displayName: fallbackDisplayName,
                  ...(user.email ? { email: user.email.slice(0, 200) } : {}),
                  ...(user.photoURL ? { photoURL: user.photoURL.slice(0, 500) } : {}),
                  volume,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
              profileReadyUidRef.current = uid;
            }

            await setDoc(doc(db, 'users', uid, 'recents', trackDocId), {
              ...sanitizedTrack,
              id: trackDocId,
              ownerId: uid,
              playedAt: serverTimestamp(),
            });

            if (lastSyncedNowPlayingIdRef.current !== trackDocId) {
              lastSyncedNowPlayingIdRef.current = trackDocId;
              await updateDoc(doc(db, 'users', uid, 'private', 'profile'), {
                nowPlaying: sanitizedTrack,
                updatedAt: serverTimestamp(),
              }).catch((err) => {
                console.warn('No se pudo actualizar la pista actual en el perfil:', err);
              });
            }
          } catch (err) {
            console.warn(`No se pudo guardar en recientes (${recentPath}):`, err);
          }
        })();
      }
    },
    [authReady, user, volume]
  );

  // 1. Cargar secciones iniciales desde iTunes Search API
  const loadInitialExplore = useCallback(async (signal?: AbortSignal) => {
    setIsInitialLoading(true);
    setInitialError(null);

    try {
      const [albumsRes, singlesRes, trendingRes, featuredRes] = await Promise.allSettled([
        queryItunesApi(
          'https://itunes.apple.com/search?term=new+hits+latino+pop&entity=album&limit=10',
          signal
        ),
        queryItunesApi(
          'https://itunes.apple.com/search?term=new+hits+2026&entity=song&limit=10',
          signal
        ),
        queryItunesApi(
          'https://itunes.apple.com/search?term=top+hits+2026&entity=song&limit=12',
          signal
        ),
        queryItunesApi(
          'https://itunes.apple.com/search?term=pop+hits&entity=song&limit=10',
          signal
        ),
      ]);

      if (signal?.aborted) return;

      const mappedAlbums: MusicTrack[] = [];
      if (albumsRes.status === 'fulfilled') {
        albumsRes.value.results.slice(0, 7).forEach((item, idx) => {
          mappedAlbums.push(mapItunesItemToTrack(item, idx, 'Álbum'));
        });
      }
      if (singlesRes.status === 'fulfilled') {
        singlesRes.value.results.slice(0, 7).forEach((item, idx) => {
          mappedAlbums.push(mapItunesItemToTrack(item, idx + 100, 'Single'));
        });
      }

      const mappedTrending: MusicTrack[] =
        trendingRes.status === 'fulfilled'
          ? trendingRes.value.results
              .filter((r) => Boolean(r.previewUrl))
              .slice(0, 12)
              .map((item, idx) => mapItunesItemToTrack(item, idx, 'Canción'))
          : [];

      const mappedFeatured: MusicTrack[] =
        featuredRes.status === 'fulfilled'
          ? featuredRes.value.results
              .filter((r) => Boolean(r.previewUrl))
              .slice(0, 10)
              .map((item, idx) => mapItunesItemToTrack(item, idx, 'Destacado'))
          : [];

      if (
        mappedAlbums.length === 0 &&
        mappedTrending.length === 0 &&
        mappedFeatured.length === 0
      ) {
        setInitialError('No se pudo conectar con iTunes Search API en este momento.');
      } else {
        setNewAlbums(mappedAlbums);
        setTrendingTracks(mappedTrending);
        setFeaturedTracks(mappedFeatured);

        const initialList = [...mappedTrending, ...mappedFeatured, ...mappedAlbums];
        if (initialList.length > 0) {
          setPlayQueue(initialList);
          setCurrentTrack((prev) => {
            if (prev.id !== INITIAL_FALLBACK_TRACK.id) return prev;
            const firstPlayable = initialList.find((t) => Boolean(t.previewUrl)) || initialList[0];
            setAudioDuration(firstPlayable.durationSec || 30);
            return firstPlayable;
          });
        }
      }
    } catch (err) {
      if (!signal?.aborted) {
        setInitialError(err instanceof Error ? err.message : 'Error consultando iTunes API');
      }
    } finally {
      if (!signal?.aborted) {
        setIsInitialLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadInitialExplore(controller.signal);
    return () => controller.abort();
  }, [loadInitialExplore]);

  // 2. Búsqueda o filtro avanzado (Todo / Artista / Álbum / Canción) en iTunes Search API
  const executeItunesFilter = useCallback(
    async (
      label: string,
      queryText: string,
      signal?: AbortSignal,
      scopeOverride?: 'all' | 'artist' | 'album' | 'song'
    ) => {
      const clean = queryText.trim();
      if (!clean) {
        setActiveFilterLabel(null);
        setFilteredResults([]);
        setFilterError(null);
        setIsFiltering(false);
        return;
      }

      const activeScope = scopeOverride ?? searchScope;
      setActiveFilterLabel(label);
      setIsFiltering(true);
      setFilterError(null);

      try {
        const encoded = encodeURIComponent(clean);
        let searchUrl = `https://itunes.apple.com/search?term=${encoded}&media=music&limit=24`;
        if (activeScope === 'artist') {
          searchUrl = `https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&attribute=artistTerm&limit=24`;
        } else if (activeScope === 'album') {
          searchUrl = `https://itunes.apple.com/search?term=${encoded}&media=music&entity=album&attribute=albumTerm&limit=20`;
        } else if (activeScope === 'song') {
          searchUrl = `https://itunes.apple.com/search?term=${encoded}&media=music&entity=song&attribute=songTerm&limit=24`;
        }

        const data = await queryItunesApi(searchUrl, signal);
        if (signal?.aborted) return;
        const mapped = (data.results || [])
          .filter((item) => item.trackName || item.collectionName)
          .map((item, idx) => mapItunesItemToTrack(item, idx));
        setFilteredResults(mapped);
      } catch (err) {
        if (!signal?.aborted) {
          setFilterError(err instanceof Error ? err.message : 'Error en la búsqueda de iTunes');
        }
      } finally {
        if (!signal?.aborted) {
          setIsFiltering(false);
        }
      }
    },
    [searchScope]
  );

  const openWatchWithUrl = useCallback(
    (parsed: { videoId: string; listId?: string }) => {
      setWatchVideoId(parsed.videoId);
      setWatchListId(parsed.listId || '');
      setWatchStageTab('video');
      if (parsed.listId?.toUpperCase() === 'LM') {
        setWatchPanelTab('liked');
      }
      setWatchOpen(true);
      if (audioRef.current) {
        audioRef.current.pause();
      }
      setIsPlaying(false);
      showToast('Reproductor Watch de YouTube Music abierto');
    },
    [showToast]
  );

  // Debounce 400ms para el buscador superior
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      if (activeFilterLabel?.startsWith('Búsqueda:')) {
        setActiveFilterLabel(null);
        setFilteredResults([]);
        setFilterError(null);
      }
      return;
    }

    const parsedYt = parseYouTubeWatchUrl(trimmed);
    if (parsedYt) {
      setSearchInput('');
      setActiveFilterLabel(null);
      setFilteredResults([]);
      openWatchWithUrl(parsedYt);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const scopeSuffix =
        searchScope === 'artist'
          ? ' (Artista)'
          : searchScope === 'album'
          ? ' (Álbum)'
          : searchScope === 'song'
          ? ' (Canción)'
          : '';
      executeItunesFilter(`Búsqueda${scopeSuffix}: "${trimmed}"`, trimmed, controller.signal, searchScope);
    }, 380);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [searchInput, searchScope, activeFilterLabel, executeItunesFilter, openWatchWithUrl]);

  // 3. Consultar canciones reales en iTunes al seleccionar un género
  const handleSelectGenre = async (genre: GenreItem) => {
    if (selectedGenre?.id === genre.id) {
      setSelectedGenre(null);
      setGenreTracks([]);
      return;
    }

    setSelectedGenre(genre);
    setIsLoadingGenre(true);
    setGenreTracks([]);

    try {
      const encoded = encodeURIComponent(genre.queryTerm);
      const data = await queryItunesApi(
        `https://itunes.apple.com/search?term=${encoded}&entity=song&limit=12`
      );
      const mapped = (data.results || [])
        .filter((r) => Boolean(r.previewUrl))
        .map((item, idx) => mapItunesItemToTrack(item, idx, 'Canción'));
      setGenreTracks(mapped);
    } catch {
      showToast(`No se pudieron cargar canciones para ${genre.name}`);
    } finally {
      setIsLoadingGenre(false);
    }
  };

  // Actualizar lista de Tendencias con consulta rotativa a iTunes
  const handleShuffleTrends = async () => {
    const terms = ['top hits 2026', 'latin hits', 'pop global', 'urbano hits', 'reggaeton hits'];
    const pick = terms[Math.floor(Math.random() * terms.length)];
    setIsRefreshingTrends(true);
    try {
      const data = await queryItunesApi(
        `https://itunes.apple.com/search?term=${encodeURIComponent(pick)}&entity=song&limit=12`
      );
      const mapped = (data.results || [])
        .filter((r) => Boolean(r.previewUrl))
        .slice(0, 12)
        .map((item, idx) => mapItunesItemToTrack(item, idx, 'Canción'));
      if (mapped.length > 0) {
        setTrendingTracks(mapped);
        showToast('Tendencias actualizadas desde iTunes');
      }
    } catch {
      showToast('No se pudo actualizar Tendencias');
    } finally {
      setIsRefreshingTrends(false);
    }
  };

  // Cargar canciones de una playlist del sidebar desde iTunes si aún está vacía
  const handleOpenPlaylist = async (pl: PlaylistItem) => {
    setSelectedPlaylistId(pl.id);
    if (pl.tracks.length > 0 || pl.id === 'pl-liked') return;

    setIsLoadingPlaylist(true);
    try {
      const term = encodeURIComponent(pl.queryHint || pl.title);
      const data = await queryItunesApi(
        `https://itunes.apple.com/search?term=${term}&entity=song&limit=12`
      );
      const mapped = (data.results || [])
        .filter((r) => Boolean(r.previewUrl))
        .map((item, idx) => mapItunesItemToTrack(item, idx, 'Canción'));
      if (mapped.length > 0) {
        setPlaylists((prev) =>
          prev.map((item) => (item.id === pl.id ? { ...item, tracks: mapped } : item))
        );
        void syncPlaylistTracksToCloud(pl.id, mapped);
      }
    } catch {
      showToast(`No se pudieron cargar pistas para "${pl.title}"`);
    } finally {
      setIsLoadingPlaylist(false);
    }
  };

  // 4. Reproducción real HTML5 <audio> con resolución automática de álbumes sin previewUrl
  const loadAndPlayTrack = useCallback(
    async (track: MusicTrack, queueContext?: MusicTrack[]) => {
      if (queueContext && queueContext.length > 0) {
        setPlayQueue(queueContext);
      }

      const audio = audioRef.current;
      if (audio) {
        audio.pause();
      }
      setSynthStopSignal((prev) => prev + 1);

      setShowPip(true);
      setAudioCurrentTime(0);

      let playableTrack = track;

      if (isLocalTrackId(playableTrack.id)) {
        const localUrl = getLocalAudioUrl(playableTrack.id);
        if (!localUrl) {
          showToast(
            `"${playableTrack.title}" es un archivo local. Vuelve a subirlo para reproducirlo.`
          );
          setIsPlaying(false);
          return;
        }
        playableTrack = { ...playableTrack, previewUrl: localUrl };
      } else if (!playableTrack.previewUrl) {
        setIsResolvingTrack(true);
        setCurrentTrack(playableTrack);

        try {
          let foundSong: ItunesRawItem | undefined;

          // Intento 1: Lookup oficial por collectionId
          if (playableTrack.collectionId) {
            const lookupData = await queryItunesApi(
              `https://itunes.apple.com/lookup?id=${playableTrack.collectionId}&entity=song&limit=8`
            );
            foundSong = lookupData.results.find(
              (r) => r.wrapperType === 'track' && Boolean(r.previewUrl)
            );
          }

          // Intento 2: Search por artista + título (como fallback)
          if (!foundSong) {
            const searchData = await queryItunesApi(
              `https://itunes.apple.com/search?term=${encodeURIComponent(
                `${playableTrack.artist} ${playableTrack.title}`
              )}&entity=song&limit=5`
            );
            foundSong = searchData.results.find((r) => Boolean(r.previewUrl));
          }

          if (foundSong?.previewUrl) {
            playableTrack = {
              ...playableTrack,
              trackId: foundSong.trackId,
              title: foundSong.trackName || playableTrack.title,
              previewUrl: foundSong.previewUrl,
              artworkUrl:
                getHighResArtwork(foundSong.artworkUrl100) || playableTrack.artworkUrl,
              durationSec: 30,
              durationLabel: '0:30',
            };
          } else {
            showToast(`"${track.title}" no tiene preview de audio disponible en iTunes`);
            setIsPlaying(false);
            setIsResolvingTrack(false);
            return;
          }
        } catch {
          showToast(`No se pudo obtener el audio de "${track.title}"`);
          setIsPlaying(false);
          setIsResolvingTrack(false);
          return;
        } finally {
          setIsResolvingTrack(false);
        }
      }

      if (!playableTrack.previewUrl) {
        setCurrentTrack(playableTrack);
        setIsPlaying(false);
        showToast('Esta pista no dispone de previewUrl en iTunes');
        return;
      }

      setCurrentTrack(playableTrack);
      setAudioDuration(playableTrack.durationSec || 30);
      recordRecentTrack(playableTrack);

      if (audio) {
        setSonicPulseStopSignal((prev) => prev + 1);
        setSynthStopSignal((prev) => prev + 1);
        if (fadeIntervalRef.current !== null) {
          window.clearInterval(fadeIntervalRef.current);
          fadeIntervalRef.current = null;
        }
        const targetVolume = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
        audio.src = playableTrack.previewUrl;
        audio.volume = smoothFadeEnabled && targetVolume > 0 ? targetVolume * 0.12 : targetVolume;
        audio.loop = isRepeat;
        audio.load();
        ensureMediaAudioGraph();
        try {
          await audio.play();
          setIsPlaying(true);
          if (smoothFadeEnabled && targetVolume > 0) {
            const steps = 10;
            let currentStep = 0;
            fadeIntervalRef.current = window.setInterval(() => {
              currentStep += 1;
              if (!audioRef.current) {
                if (fadeIntervalRef.current !== null) {
                  window.clearInterval(fadeIntervalRef.current);
                  fadeIntervalRef.current = null;
                }
                return;
              }
              const progress = Math.min(1, currentStep / steps);
              audioRef.current.volume = targetVolume * (0.12 + 0.88 * progress);
              if (currentStep >= steps && fadeIntervalRef.current !== null) {
                window.clearInterval(fadeIntervalRef.current);
                fadeIntervalRef.current = null;
              }
            }, 45);
          }
        } catch {
          setIsPlaying(false);
        }
      }
    },
    [ensureMediaAudioGraph, isMuted, isRepeat, recordRecentTrack, showToast, smoothFadeEnabled, volume]
  );

  const togglePlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio) return;

    const resolvedUrl = isLocalTrackId(currentTrack.id)
      ? getLocalAudioUrl(currentTrack.id)
      : currentTrack.previewUrl;

    if (!resolvedUrl) {
      await loadAndPlayTrack(currentTrack);
      return;
    }

    if (!audio.src || audio.src !== resolvedUrl) {
      audio.src = resolvedUrl;
      audio.load();
    }

    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
    } else {
      setSynthStopSignal((prev) => prev + 1);
      setSonicPulseStopSignal((prev) => prev + 1);
      ensureMediaAudioGraph();
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  }, [currentTrack, ensureMediaAudioGraph, isPlaying, loadAndPlayTrack]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
    audio.muted = isMuted;
  }, [volume, isMuted]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.loop = isRepeat;
  }, [isRepeat]);

  useEffect(() => {
    return () => {
      if (fadeIntervalRef.current !== null) {
        window.clearInterval(fadeIntervalRef.current);
      }
    };
  }, []);

  // Temporizador de apagado automático con desvanecimiento suave
  useEffect(() => {
    if (sleepMode !== 'countdown' || sleepRemainingSec <= 0) return;
    const timer = window.setInterval(() => {
      setSleepRemainingSec((prev) => {
        if (prev <= 1) {
          const audio = audioRef.current;
          if (audio && !audio.paused) {
            if (smoothFadeEnabled && audio.volume > 0.05) {
              const startVol = audio.volume;
              let step = 0;
              const fadeTimer = window.setInterval(() => {
                step += 1;
                if (!audioRef.current) {
                  window.clearInterval(fadeTimer);
                  return;
                }
                const ratio = Math.max(0, 1 - step / 8);
                audioRef.current.volume = startVol * ratio;
                if (step >= 8) {
                  window.clearInterval(fadeTimer);
                  audioRef.current.pause();
                  audioRef.current.volume = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
                }
              }, 80);
            } else {
              audio.pause();
            }
          }
          setIsPlaying(false);
          setSynthStopSignal((s) => s + 1);
          setSonicPulseStopSignal((s) => s + 1);
          setSleepMode('off');
          showToast('Temporizador finalizado: reproducción pausada');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [isMuted, showToast, sleepMode, sleepRemainingSec, smoothFadeEnabled, volume]);

  const startSleepCountdown = useCallback(
    (minutes: number) => {
      setSleepMode('countdown');
      setSleepRemainingSec(minutes * 60);
      setSleepTimerOpen(false);
      showToast(`Temporizador configurado: ${minutes} min`);
    },
    [showToast]
  );

  const setSleepEndOfTrack = useCallback(() => {
    setSleepMode('end-of-track');
    setSleepRemainingSec(0);
    setSleepTimerOpen(false);
    showToast('La reproducción se pausará al terminar esta pista');
  }, [showToast]);

  const cancelSleepTimer = useCallback(() => {
    setSleepMode('off');
    setSleepRemainingSec(0);
    setSleepTimerOpen(false);
    showToast('Temporizador desactivado');
  }, [showToast]);

  const buildMixedSessionQueue = useCallback(async (): Promise<MusicTrack[]> => {
    const sessionQueries = [
      'pop latino hits',
      'reggaeton 2026',
      'urbano latino reggaeton',
      'cumbia villera norteña',
      'electronic edm dance',
      'rock en espanol clasicos',
    ];

    const results = await Promise.allSettled(
      sessionQueries.map((q) =>
        queryItunesApi(
          `https://itunes.apple.com/search?term=${encodeURIComponent(q)}&entity=song&limit=8`
        )
      )
    );

    const buckets: MusicTrack[][] = results.map((res, bucketIdx) => {
      if (res.status !== 'fulfilled') return [];
      return (res.value.results || [])
        .filter((r) => Boolean(r.previewUrl))
        .map((item, idx) => mapItunesItemToTrack(item, bucketIdx * 100 + idx, 'Canción'));
    });

    return interleaveTracks(buckets);
  }, []);

  useEffect(() => {
    if (!sessionActive) return;
    const intervalId = window.setInterval(() => {
      setSessionRemainingSec((prev) => {
        if (prev <= 1) {
          setSessionActive(false);
          setIsSessionQueue(false);
          if (audioRef.current) {
            audioRef.current.pause();
          }
          setIsPlaying(false);
          showToast('Sesión continua de 30 minutos completada');
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(intervalId);
  }, [sessionActive, showToast]);

  const start30MinSession = useCallback(async () => {
    const shouldRebuild = !isSessionQueue || playQueue.length === 0 || sessionRemainingSec <= 0;
    if (sessionRemainingSec <= 0) {
      setSessionRemainingSec(SESSION_DURATION_SECONDS);
    }

    setSessionActive(true);

    if (shouldRebuild) {
      setIsBuildingSession(true);
      try {
        const mixedQueue = await buildMixedSessionQueue();
        if (mixedQueue.length > 0) {
          setIsSessionQueue(true);
          setPlayQueue(mixedQueue);
          await loadAndPlayTrack(mixedQueue[0], mixedQueue);
          showToast(`Sesión multigénero iniciada (${mixedQueue.length} temas en cola)`);
        } else {
          showToast('No se pudieron cargar temas para la sesión');
        }
      } finally {
        setIsBuildingSession(false);
      }
      return;
    }

    const audio = audioRef.current;
    if (audio && (!audio.src || audio.paused)) {
      if (!audio.src && playQueue.length > 0) {
        await loadAndPlayTrack(playQueue[0], playQueue);
      } else {
        try {
          await audio.play();
          setIsPlaying(true);
        } catch {
          setIsPlaying(false);
        }
      }
    }
  }, [buildMixedSessionQueue, isSessionQueue, loadAndPlayTrack, playQueue, sessionRemainingSec, showToast]);

  const pauseSession = useCallback(() => {
    setSessionActive(false);
    if (audioRef.current) {
      audioRef.current.pause();
    }
    setIsPlaying(false);
    showToast('Sesión de 30 minutos en pausa');
  }, [showToast]);

  const resetSessionTimer = useCallback(() => {
    setSessionActive(false);
    setIsSessionQueue(false);
    setSessionRemainingSec(SESSION_DURATION_SECONDS);
    showToast('Temporizador reiniciado a 30:00');
  }, [showToast]);

  const handleNextTrack = useCallback(async () => {
    if (!sessionActive && sessionRemainingSec === 0) {
      setIsPlaying(false);
      return;
    }

    const pool =
      playQueue.length > 0 ? playQueue : [...trendingTracks, ...featuredTracks, ...newAlbums];
    if (pool.length === 0) return;

    const currentIdx = pool.findIndex((t) => t.id === currentTrack.id);
    if (
      sessionActive &&
      isSessionQueue &&
      !isShuffle &&
      currentIdx >= 0 &&
      currentIdx + 1 >= pool.length
    ) {
      const freshMix = await buildMixedSessionQueue();
      if (freshMix.length > 0) {
        setPlayQueue(freshMix);
        loadAndPlayTrack(freshMix[0], freshMix);
        return;
      }
    }

    let nextIdx = (currentIdx + 1) % pool.length;
    if (isShuffle && pool.length > 1) {
      nextIdx = Math.floor(Math.random() * pool.length);
      if (nextIdx === currentIdx) {
        nextIdx = (currentIdx + 1) % pool.length;
      }
    }
    loadAndPlayTrack(pool[nextIdx], pool);
  }, [
    buildMixedSessionQueue,
    currentTrack.id,
    featuredTracks,
    isSessionQueue,
    isShuffle,
    loadAndPlayTrack,
    newAlbums,
    playQueue,
    sessionActive,
    sessionRemainingSec,
    trendingTracks,
  ]);

  const handlePrevTrack = useCallback(() => {
    const audio = audioRef.current;
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      setAudioCurrentTime(0);
      return;
    }
    const pool =
      playQueue.length > 0 ? playQueue : [...trendingTracks, ...featuredTracks, ...newAlbums];
    if (pool.length === 0) return;

    const currentIdx = pool.findIndex((t) => t.id === currentTrack.id);
    const prevIdx = (currentIdx - 1 + pool.length) % pool.length;
    loadAndPlayTrack(pool[prevIdx], pool);
  }, [
    currentTrack.id,
    featuredTracks,
    loadAndPlayTrack,
    newAlbums,
    playQueue,
    trendingTracks,
  ]);

  // Seek clickable & draggable en barra #FF0000
  const seekAtClientX = useCallback(
    (clientX: number) => {
      const bar = progressBarRef.current;
      const audio = audioRef.current;
      if (!bar || !audio) return;
      const rect = bar.getBoundingClientRect();
      const ratio = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width));
      const targetDuration =
        Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : audioDuration;
      const nextTime = ratio * targetDuration;
      if (Number.isFinite(nextTime)) {
        audio.currentTime = nextTime;
        setAudioCurrentTime(nextTime);
      }
    },
    [audioDuration]
  );

  useEffect(() => {
    if (!isSeeking) return;
    const onMove = (e: MouseEvent) => seekAtClientX(e.clientX);
    const onUp = () => setIsSeeking(false);
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, [isSeeking, seekAtClientX]);

  // Guardar / quitar en "Música que me gusta"
  const likedPlaylist = playlists.find((p) => p.id === 'pl-liked');
  const isCurrentLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === currentTrack.id));
  const isCurrentDisliked = Boolean(dislikedIds[currentTrack.id]);

  const toggleLikeTrack = (track: MusicTrack) => {
    if (track.id === INITIAL_FALLBACK_TRACK.id) return;
    setDislikedIds((prev) => ({ ...prev, [track.id]: false }));
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== 'pl-liked') return pl;
        const exists = pl.tracks.some((t) => t.id === track.id);
        const nextTracks = exists
          ? pl.tracks.filter((t) => t.id !== track.id)
          : [track, ...pl.tracks].slice(0, 100);
        showToast(exists ? 'Eliminada de Música que me gusta' : 'Guardada en Música que me gusta');
        void syncPlaylistTracksToCloud('pl-liked', nextTracks);
        return { ...pl, tracks: nextTracks };
      })
    );
  };

  const toggleDislikeTrack = useCallback(
    (track: MusicTrack) => {
      if (!track?.id || track.id === INITIAL_FALLBACK_TRACK.id) return;
      const nextDisliked = !dislikedIds[track.id];
      setDislikedIds((prev) => ({ ...prev, [track.id]: nextDisliked }));
      if (nextDisliked) {
        setPlaylists((prev) =>
          prev.map((pl) => {
            if (pl.id !== 'pl-liked') return pl;
            const nextTracks = pl.tracks.filter((t) => t.id !== track.id);
            void syncPlaylistTracksToCloud('pl-liked', nextTracks);
            return { ...pl, tracks: nextTracks };
          })
        );
        showToast('Marcada como "No me gusta"');
      } else {
        showToast('Valoración "No me gusta" retirada');
      }
    },
    [dislikedIds, showToast, syncPlaylistTracksToCloud]
  );

  const toggleTrackInPlaylist = (playlistId: string, track: MusicTrack) => {
    const targetPl = playlists.find((p) => p.id === playlistId);
    const exists = Boolean(targetPl?.tracks.some((t) => t.id === track.id));
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const nextTracks = exists
          ? pl.tracks.filter((t) => t.id !== track.id)
          : [track, ...pl.tracks].slice(0, 100);
        void syncPlaylistTracksToCloud(pl.id, nextTracks);
        return { ...pl, tracks: nextTracks };
      })
    );
    const targetName = targetPl?.title || 'lista';
    showToast(exists ? `Quitada de "${targetName}"` : `Guardada en "${targetName}"`);
  };

  const handleCreatePlaylist = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newPlaylistTitle.trim().slice(0, 120);
    if (!trimmed) return;
    const candidateTrack =
      trackToSaveToPlaylist ||
      (includeCurrentOnCreate && currentTrack.id !== INITIAL_FALLBACK_TRACK.id ? currentTrack : null);
    const plId = `pl-user-${Date.now()}`;
    const creatorName = (
      newPlaylistCreator.trim() ||
      accountProfileName ||
      user?.displayName ||
      'Usuario'
    ).slice(0, 100);
    const nextPlaylist: PlaylistItem = {
      id: plId,
      title: trimmed,
      creator: creatorName,
      tracks: candidateTrack ? [candidateTrack] : [],
    };
    setPlaylists((prev) => [nextPlaylist, ...prev]);
    setNewPlaylistTitle('');
    setIsPlaylistModalOpen(false);
    setTrackToSaveToPlaylist(null);
    setIncludeCurrentOnCreate(true);
    setSelectedPlaylistId(nextPlaylist.id);
    setWatchOpen(false);
    showToast(
      candidateTrack
        ? `Lista "${nextPlaylist.title}" creada con "${candidateTrack.title}"`
        : `Lista "${nextPlaylist.title}" creada`
    );

    if (authReady && user && user.emailVerified) {
      const uid = sanitizeDocId(user.uid);
      const path = `users/${uid}/playlists/${plId}`;
      void setDoc(doc(db, 'users', uid, 'playlists', plId), {
        id: plId,
        ownerId: uid,
        title: nextPlaylist.title,
        creator: nextPlaylist.creator,
        tracks: nextPlaylist.tracks.map(sanitizeTrackForFirestore),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        handleFirestoreError(err, OperationType.CREATE, path);
      });
    }
  };

  const handleRenamePlaylist = (playlistId: string) => {
    const trimmed = editingPlaylistTitle.trim().slice(0, 120);
    if (!trimmed || playlistId === 'pl-liked') {
      setEditingPlaylistId(null);
      return;
    }
    setPlaylists((prev) =>
      prev.map((pl) => (pl.id === playlistId ? { ...pl, title: trimmed } : pl))
    );
    setEditingPlaylistId(null);
    showToast(`Lista renombrada a "${trimmed}"`);

    if (authReady && user && user.emailVerified) {
      const uid = sanitizeDocId(user.uid);
      const plId = sanitizeDocId(playlistId);
      const path = `users/${uid}/playlists/${plId}`;
      void updateDoc(doc(db, 'users', uid, 'playlists', plId), {
        title: trimmed,
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        handleFirestoreError(err, OperationType.UPDATE, path);
      });
    }
  };

  const handleClearPlaylistTracks = (playlistId: string) => {
    const target = playlists.find((p) => p.id === playlistId);
    setPlaylists((prev) =>
      prev.map((pl) => (pl.id === playlistId ? { ...pl, tracks: [] } : pl))
    );
    void syncPlaylistTracksToCloud(playlistId, []);
    if (target) {
      showToast(`Se vaciaron las pistas de "${target.title}"`);
    }
  };

  const handleDeletePlaylist = (playlistId: string) => {
    if (playlistId === 'pl-liked') return;
    const target = playlists.find((p) => p.id === playlistId);
    setPlaylists((prev) => prev.filter((p) => p.id !== playlistId));
    if (selectedPlaylistId === playlistId) {
      setSelectedPlaylistId(null);
    }
    if (target) {
      showToast(`Lista "${target.title}" eliminada`);
    }

    if (authReady && user && user.emailVerified) {
      const uid = sanitizeDocId(user.uid);
      const plId = sanitizeDocId(playlistId);
      const path = `users/${uid}/playlists/${plId}`;
      void deleteDoc(doc(db, 'users', uid, 'playlists', plId)).catch((err) => {
        handleFirestoreError(err, OperationType.DELETE, path);
      });
    }
  };

  const removeTrackFromPlaylist = (playlistId: string, trackId: string) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const nextTracks = pl.tracks.filter((t) => t.id !== trackId);
        void syncPlaylistTracksToCloud(playlistId, nextTracks);
        return { ...pl, tracks: nextTracks };
      })
    );
    showToast('Canción quitada de la lista');
  };

  const handleMoveTrackInPlaylist = (
    playlistId: string,
    fromIndex: number,
    toIndex: number
  ) => {
    setPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        const nextTracks = moveTrackInArray(pl.tracks, fromIndex, toIndex);
        if (nextTracks === pl.tracks) return pl;
        void syncPlaylistTracksToCloud(playlistId, nextTracks);
        return { ...pl, tracks: nextTracks };
      })
    );
  };

  const handleExportPlaylists = () => {
    try {
      exportPlaylistsBundle(playlists);
      showToast('Respaldo JSON de playlists y favoritos descargado');
    } catch {
      showToast('No se pudo exportar el respaldo JSON');
    }
  };

  const handleImportPlaylistsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const result = parseAndMergeImportedBundle(text, playlists, DEFAULT_PLAYLISTS[0]);
      setPlaylists(result.playlists);
      savePlaylistsToStorage(result.playlists);

      if (authReady && user && user.emailVerified) {
        const uid = sanitizeDocId(user.uid);
        try {
          const existingSnap = await getDocs(
            query(
              collection(db, 'users', uid, 'playlists'),
              where('ownerId', '==', uid),
              limit(50)
            )
          );
          const existingIds = new Set(existingSnap.docs.map((d) => d.id));
          await Promise.all(
            result.playlists.map(async (pl) => {
              const plId = sanitizeDocId(pl.id);
              const cleanTracks = pl.tracks.slice(0, 100).map(sanitizeTrackForFirestore);
              const ref = doc(db, 'users', uid, 'playlists', plId);
              if (existingIds.has(plId)) {
                await updateDoc(ref, {
                  tracks: cleanTracks,
                  ...(plId !== 'pl-liked'
                    ? {
                        title: pl.title.slice(0, 120),
                        creator: pl.creator.slice(0, 100),
                      }
                    : {}),
                  updatedAt: serverTimestamp(),
                });
              } else {
                await setDoc(ref, {
                  id: plId,
                  ownerId: uid,
                  title: pl.title.slice(0, 120),
                  creator: pl.creator.slice(0, 100),
                  ...(pl.queryHint ? { queryHint: pl.queryHint.slice(0, 160) } : {}),
                  tracks: cleanTracks,
                  createdAt: serverTimestamp(),
                  updatedAt: serverTimestamp(),
                });
              }
            })
          );
        } catch (cloudErr) {
          console.warn('No se pudieron subir todas las listas importadas:', cloudErr);
        }
      }

      showToast(
        `Importado y sincronizado: +${result.addedPlaylists} listas y +${result.addedFavorites} favoritos`
      );
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Archivo JSON inválido');
    }
  };

  const handleAddLocalFilesToQueue = useCallback(
    (files: FileList | File[], autoPlay = true) => {
      const list = Array.from(files).filter(
        (f) => f.type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|flac|aac|opus|webm)$/i.test(f.name)
      );
      if (list.length === 0) {
        showToast('Selecciona archivos de audio válidos (.mp3, .wav, .m4a, .ogg, .flac)');
        return;
      }

      const addedTracks: MusicTrack[] = list.map(
        (file) => registerLocalAudioFile(file, GENERATED_MAIN_ALBUM_COVER).track
      );

      setPlayQueue((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const uniqueNew = addedTracks.filter((t) => !existingIds.has(t.id));
        return [...uniqueNew, ...prev];
      });
      setActiveDrawerTab('queue');
      setDrawerOpen(true);

      if (autoPlay && addedTracks[0]) {
        void loadAndPlayTrack(addedTracks[0], addedTracks);
      }

      showToast(
        addedTracks.length === 1
          ? `Archivo local añadido a la cola: "${addedTracks[0].title}"`
          : `${addedTracks.length} archivos locales añadidos a la cola`
      );
    },
    [loadAndPlayTrack, showToast]
  );

  const playNext = useCallback(
    (track: MusicTrack) => {
      if (!track?.id || track.id === INITIAL_FALLBACK_TRACK.id) return;
      setPlayQueue((prev) => {
        const filtered = prev.filter((t) => t.id !== track.id);
        const currentIdx = filtered.findIndex((t) => t.id === currentTrack.id);
        if (currentIdx >= 0) {
          return [
            ...filtered.slice(0, currentIdx + 1),
            track,
            ...filtered.slice(currentIdx + 1),
          ];
        }
        return [track, ...filtered];
      });
      showToast(`"${track.title}" se reproducirá a continuación`);
    },
    [currentTrack.id, showToast]
  );

  const addToQueue = useCallback(
    (track: MusicTrack) => {
      if (!track?.id || track.id === INITIAL_FALLBACK_TRACK.id) return;
      setPlayQueue((prev) => {
        if (prev.some((t) => t.id === track.id)) {
          return [...prev.filter((t) => t.id !== track.id), track];
        }
        return [...prev, track];
      });
      showToast(`"${track.title}" añadida al final de la cola`);
    },
    [showToast]
  );

  const addListToQueue = useCallback(
    (tracks: MusicTrack[], label?: string) => {
      const valid = tracks.filter((t) => t?.id && t.id !== INITIAL_FALLBACK_TRACK.id);
      if (valid.length === 0) return;
      setPlayQueue((prev) => {
        const existingIds = new Set(prev.map((t) => t.id));
        const additions = valid.filter((t) => !existingIds.has(t.id));
        return [...prev, ...additions];
      });
      showToast(
        label
          ? `${valid.length} canciones de "${label}" añadidas a la cola`
          : `${valid.length} canciones añadidas a la cola`
      );
    },
    [showToast]
  );

  const moveQueueItem = useCallback((index: number, direction: -1 | 1) => {
    setPlayQueue((prev) => {
      const targetIndex = index + direction;
      if (index < 0 || index >= prev.length || targetIndex < 0 || targetIndex >= prev.length) {
        return prev;
      }
      const next = [...prev];
      const temp = next[index];
      next[index] = next[targetIndex];
      next[targetIndex] = temp;
      return next;
    });
  }, []);

  const reorderQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    setPlayQueue((prev) => moveTrackInArray(prev, fromIndex, toIndex));
  }, []);

  const copyTrackInfo = useCallback(
    async (text: string, label = 'Copiado al portapapeles') => {
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(text);
          showToast(label);
        } else {
          showToast(text);
        }
      } catch {
        showToast(label);
      }
    },
    [showToast]
  );

  const playAllTracks = useCallback(
    (tracks: MusicTrack[], shuffleMode = false) => {
      if (!tracks || tracks.length === 0) return;
      const ordered = shuffleMode
        ? [...tracks].sort(() => Math.random() - 0.5)
        : [...tracks];
      if (shuffleMode) {
        setIsShuffle(true);
      }
      loadAndPlayTrack(ordered[0], ordered);
    },
    [loadAndPlayTrack]
  );

  const resetAllStoredDefaults = useCallback(async () => {
    try {
      localStorage.removeItem(STORAGE_KEYS.RECENT);
      localStorage.removeItem(STORAGE_KEYS.PLAYLISTS);
      localStorage.removeItem(STORAGE_KEYS.FAVORITES);
      localStorage.removeItem(STORAGE_KEYS.VOLUME);
    } catch {
      // ignore storage errors
    }
    const freshDefaults = DEFAULT_PLAYLISTS.map((p) => ({ ...p, tracks: [] }));
    setRecentTracks([]);
    setPlaylists(freshDefaults);
    setSelectedPlaylistId(null);
    setEditingPlaylistId(null);
    setVolume(80);
    setIsMuted(false);
    setSessionActive(false);
    setIsSessionQueue(false);
    setSessionRemainingSec(SESSION_DURATION_SECONDS);

    if (authReady && user && user.emailVerified) {
      const uid = sanitizeDocId(user.uid);
      try {
        const existingSnap = await getDocs(
          query(
            collection(db, 'users', uid, 'playlists'),
            where('ownerId', '==', uid),
            limit(50)
          )
        );
        const existingIds = new Set(existingSnap.docs.map((d) => d.id));
        const defaultIds = new Set(freshDefaults.map((pl) => sanitizeDocId(pl.id)));

        const batch = writeBatch(db);
        existingSnap.docs.forEach((docSnap) => {
          if (docSnap.id !== 'pl-liked' && !defaultIds.has(docSnap.id)) {
            batch.delete(docSnap.ref);
          }
        });
        freshDefaults.forEach((pl) => {
          const plId = sanitizeDocId(pl.id);
          const plRef = doc(db, 'users', uid, 'playlists', plId);
          if (existingIds.has(plId)) {
            if (plId === 'pl-liked') {
              batch.update(plRef, {
                tracks: [],
                updatedAt: serverTimestamp(),
              });
            } else {
              batch.update(plRef, {
                title: pl.title.slice(0, 120),
                creator: pl.creator.slice(0, 100),
                ...(pl.queryHint ? { queryHint: pl.queryHint.slice(0, 160) } : {}),
                tracks: [],
                updatedAt: serverTimestamp(),
              });
            }
          } else {
            batch.set(plRef, {
              id: plId,
              ownerId: uid,
              title: pl.title.slice(0, 120),
              creator: pl.creator.slice(0, 100),
              ...(pl.queryHint ? { queryHint: pl.queryHint.slice(0, 160) } : {}),
              tracks: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        });
        await batch.commit();
      } catch (err) {
        console.warn('No se pudieron restaurar las listas en la nube:', err);
        showToast('Valores restaurados localmente (no se pudo sincronizar)');
        return;
      }
    }

    showToast('Valores predeterminados restaurados');
  }, [authReady, showToast, user]);

  useEffect(() => {
    if (!watchVideoId) return;
    let cancelled = false;
    const controller = new AbortController();
    setIsLoadingWatchMeta(true);

    (async () => {
      try {
        const res = await fetch(
          `/api/youtube/oembed?v=${encodeURIComponent(watchVideoId)}`,
          { signal: controller.signal }
        );
        if (!res.ok) throw new Error('oEmbed unavailable');
        const data = (await res.json()) as {
          title?: string;
          author_name?: string;
          author_url?: string;
          provider_name?: string;
          thumbnail_url?: string;
        };
        if (cancelled) return;
        const meta = {
          title: data.title || `Video ${watchVideoId}`,
          authorName: data.author_name || 'Canal oficial de YouTube Music',
          authorUrl: data.author_url || `https://music.youtube.com/watch?v=${watchVideoId}`,
          providerName: data.provider_name || 'YouTube',
          thumbnailUrl:
            data.thumbnail_url || `https://i.ytimg.com/vi/${watchVideoId}/hqdefault.jpg`,
        };
        setWatchMeta(meta);

        // Buscar pista correspondiente en iTunes para audio, carátula HD y ficha de álbum
        const searchTerm = meta.title.replace(/\([^)]*\)|\[[^\]]*\]/g, '').trim();
        if (searchTerm) {
          const itunesRes = await queryItunesApi(
            `https://itunes.apple.com/search?term=${encodeURIComponent(searchTerm)}&entity=song&limit=3`,
            controller.signal
          );
          if (cancelled) return;
          const hit = (itunesRes.results || []).find((r) => Boolean(r.previewUrl));
          if (hit) {
            setWatchMatchedTrack(mapItunesItemToTrack(hit, 0, 'Canción'));
          } else {
            setWatchMatchedTrack({
              id: `yt-${watchVideoId}`,
              title: meta.title,
              artist: meta.authorName,
              album: 'YouTube Music',
              year: '2026',
              type: 'Canción',
              durationSec: 30,
              durationLabel: '0:30',
              genre: 'Música',
              artworkUrl: meta.thumbnailUrl,
            });
          }
        }
      } catch {
        if (!cancelled) {
          setWatchMeta({
            title: `Video ${watchVideoId}`,
            authorName: 'YouTube Music',
            authorUrl: `https://music.youtube.com/watch?v=${watchVideoId}`,
            providerName: 'YouTube',
            thumbnailUrl: `https://i.ytimg.com/vi/${watchVideoId}/hqdefault.jpg`,
          });
          setWatchMatchedTrack(null);
        }
      } finally {
        if (!cancelled) setIsLoadingWatchMeta(false);
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [watchVideoId]);

  useEffect(() => {
    if (!watchOpen || watchPanelTab !== 'similar') return;
    const queryTerm =
      watchMeta?.authorName && watchMeta.authorName !== 'YouTube Music'
        ? watchMeta.authorName
        : currentTrack.id !== INITIAL_FALLBACK_TRACK.id
        ? currentTrack.artist
        : 'top latin pop hits';
    const controller = new AbortController();
    setIsLoadingSimilar(true);
    queryItunesApi(
      `https://itunes.apple.com/search?term=${encodeURIComponent(queryTerm)}&entity=song&limit=12`,
      controller.signal
    )
      .then((data) => {
        if (controller.signal.aborted) return;
        const mapped = (data.results || [])
          .filter((r) => Boolean(r.previewUrl))
          .map((item, idx) => mapItunesItemToTrack(item, idx, 'Canción'));
        setSimilarTracks(mapped);
      })
      .catch(() => {
        if (!controller.signal.aborted) setSimilarTracks([]);
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoadingSimilar(false);
      });
    return () => controller.abort();
  }, [watchOpen, watchPanelTab, watchMeta?.authorName, currentTrack.artist, currentTrack.id]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

      if (e.key === 'Escape') {
        setShowMoreMenu(false);
        setCastPopoverOpen(false);
        setAccountPopoverOpen(false);
        setAccessibilityModalOpen(false);
        setEqPanelOpen(false);
        return;
      }

      if (isTyping) return;

      if (e.key === '/') {
        e.preventDefault();
        searchInputRef.current?.focus();
        return;
      }

      if (e.code === 'Space' && tag !== 'BUTTON' && tag !== 'A') {
        e.preventDefault();
        togglePlayPause();
        return;
      }

      if (e.key.toLowerCase() === 'm') {
        setIsMuted((prev) => !prev);
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
        const audio = audioRef.current;
        if (!audio || !currentTrack.previewUrl) return;
        const delta = e.key === 'ArrowRight' ? 5 : -5;
        const maxDur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : audioDuration;
        const nextTime = Math.min(maxDur, Math.max(0, audio.currentTime + delta));
        audio.currentTime = nextTime;
        setAudioCurrentTime(nextTime);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [audioDuration, currentTrack.previewUrl, togglePlayPause]);

  const scrollCarousel = (
    ref: React.RefObject<HTMLDivElement | null>,
    direction: 'left' | 'right'
  ) => {
    if (!ref.current) return;
    ref.current.scrollBy({ left: direction === 'left' ? -400 : 400, behavior: 'smooth' });
  };

  const removeTrackFromQueue = (index: number) => {
    const target = playQueue[index];
    if (!target) return;
    const nextQueue = playQueue.filter((_, idx) => idx !== index);
    setPlayQueue(nextQueue);

    if (target.id === currentTrack.id) {
      if (nextQueue.length > 0) {
        const nextIdx = Math.min(index, nextQueue.length - 1);
        loadAndPlayTrack(nextQueue[nextIdx], nextQueue);
      } else {
        const audio = audioRef.current;
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
        }
        setIsPlaying(false);
        setCurrentTrack({ ...INITIAL_FALLBACK_TRACK, album: 'Cola vacía' });
        setAudioCurrentTime(0);
      }
    }
  };

  const handleClearDrawer = () => {
    if (activeDrawerTab === 'queue') {
      const keep = currentTrack.id !== INITIAL_FALLBACK_TRACK.id ? [currentTrack] : [];
      setPlayQueue(keep);
      showToast('Cola limpiada');
    } else {
      setRecentTracks([]);
      saveRecentToStorage([]);
      showToast('Historial de recientes limpiado');
    }
  };

  const playFromRecent = (track: MusicTrack) => {
    const currentIdx = playQueue.findIndex((t) => t.id === currentTrack.id);
    const filtered = playQueue.filter((t) => t.id !== track.id);
    const insertAt = currentIdx >= 0 ? Math.min(filtered.length, currentIdx + 1) : 0;
    const nextQueue = [
      ...filtered.slice(0, insertAt),
      track,
      ...filtered.slice(insertAt),
    ];
    loadAndPlayTrack(track, nextQueue);
  };

  const selectedPlaylist = useMemo(
    () => playlists.find((p) => p.id === selectedPlaylistId) || null,
    [playlists, selectedPlaylistId]
  );

  const progressPercent =
    audioDuration > 0 ? Math.min(100, (audioCurrentTime / audioDuration) * 100) : 0;

  return (
    <div className="h-full w-full flex flex-col bg-[#030303] text-white font-sans overflow-hidden relative select-none">
      {/* Elemento HTML5 <audio> real */}
      <audio
        ref={audioRef}
        crossOrigin="anonymous"
        preload="metadata"
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) {
            setAudioDuration(d);
          }
        }}
        onTimeUpdate={(e) => {
          if (!isSeeking) {
            setAudioCurrentTime(e.currentTarget.currentTime);
          }
        }}
        onEnded={() => {
          if (sleepMode === 'end-of-track') {
            setIsPlaying(false);
            setSleepMode('off');
            showToast('Fin de pista: reproducción pausada');
            return;
          }
          if (!isRepeat) {
            handleNextTrack();
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onError={() => {
          setIsPlaying(false);
        }}
      />

      {/* ==================== A. BARRA SUPERIOR (HEADER FIJO) ==================== */}
      <header className="h-14 sm:h-16 shrink-0 bg-[#030303] border-b border-white/[0.06] px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-4 z-30">
        {/* Izquierda: Menú hamburguesa + Logo Music */}
        <div className="flex items-center gap-3 shrink-0">
          <button
            onClick={() => setSidebarOpen((p) => !p)}
            className="w-10 h-10 rounded-full hover:bg-[#383838] flex items-center justify-center text-white transition-colors cursor-pointer"
            title="Menú"
            aria-label="Menú"
          >
            <Menu size={21} />
          </button>

          <button
            onClick={() => {
              setWatchOpen(false);
              setActiveNav('explorar');
              setSelectedPlaylistId(null);
              setSearchInput('');
              setActiveFilterLabel(null);
              setFilteredResults([]);
              setSelectedGenre(null);
            }}
            className="flex items-center gap-2 cursor-pointer"
          >
            <span className="w-7 h-7 rounded-full bg-[#FF0000] flex items-center justify-center shadow-sm shrink-0">
              <Play size={13} className="fill-white text-white ml-0.5" />
            </span>
            <span className="text-[18px] sm:text-[20px] font-bold tracking-tight text-white hidden sm:inline">Music</span>
          </button>
        </div>

        {/* Centro-Izquierda: Buscador conectado a iTunes Search API y URLs de YouTube Music */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const q = searchInput.trim();
            if (!q) return;
            const parsedYt = parseYouTubeWatchUrl(q);
            if (parsedYt) {
              setSearchInput('');
              setActiveFilterLabel(null);
              setFilteredResults([]);
              openWatchWithUrl(parsedYt);
              return;
            }
            setWatchOpen(false);
            const scopeSuffix =
              searchScope === 'artist'
                ? ' (Artista)'
                : searchScope === 'album'
                ? ' (Álbum)'
                : searchScope === 'song'
                ? ' (Canción)'
                : '';
            executeItunesFilter(`Búsqueda${scopeSuffix}: "${q}"`, q, undefined, searchScope);
          }}
          className="flex-1 max-w-[660px] mr-auto ml-2 sm:ml-6"
        >
          <div className="flex items-center gap-2">
            <div className="flex-1 flex items-center h-10 bg-[#1a1a1a] hover:bg-[#242424] focus-within:bg-[#242424] focus-within:border-white/30 rounded-lg px-3.5 transition-colors border border-white/[0.12]">
              {isFiltering && activeFilterLabel?.startsWith('Búsqueda') ? (
                <Loader2 size={17} className="text-[#AAAAAA] animate-spin shrink-0 mr-2.5" />
              ) : (
                <Search size={18} className="text-[#AAAAAA] shrink-0 mr-2.5" />
              )}
              <input
                ref={searchInputRef}
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder={
                  searchScope === 'artist'
                    ? 'Buscar por artista o grupo...'
                    : searchScope === 'album'
                    ? 'Buscar por álbum o disco...'
                    : searchScope === 'song'
                    ? 'Buscar por título de canción...'
                    : 'Buscar canciones, artistas, álbumes o enlace de YouTube'
                }
                className="w-full bg-transparent text-sm text-white placeholder-[#AAAAAA] focus:outline-none"
              />
              {!searchInput && (
                <kbd className="hidden md:inline-flex items-center justify-center px-1.5 py-0.5 text-[10px] font-mono text-[#777777] border border-white/10 rounded bg-white/[0.03] ml-2 shrink-0">
                  /
                </kbd>
              )}
              {searchInput && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchInput('');
                    setActiveFilterLabel(null);
                    setFilteredResults([]);
                  }}
                  className="text-[#AAAAAA] hover:text-white ml-2 cursor-pointer"
                  aria-label="Limpiar búsqueda"
                >
                  <X size={16} />
                </button>
              )}
            </div>
            <select
              value={searchScope}
              onChange={(e) =>
                setSearchScope(e.target.value as 'all' | 'artist' | 'album' | 'song')
              }
              aria-label="Filtrar búsqueda por tipo"
              className="hidden sm:block h-10 px-2.5 rounded-lg bg-[#1a1a1a] hover:bg-[#242424] border border-white/[0.12] text-xs font-semibold text-white outline-none focus:border-white/35 cursor-pointer shrink-0"
            >
              <option value="all">Todo</option>
              <option value="artist">Artista</option>
              <option value="album">Álbum</option>
              <option value="song">Canción</option>
            </select>
          </div>
        </form>

        {/* Derecha: Sesión 30 min + Mix/Watch + Cola/Recientes + Transmitir + Avatar */}
        <div className="flex items-center gap-2 shrink-0 relative">
          <button
            onClick={() => {
              if (sessionActive) {
                pauseSession();
              } else {
                start30MinSession();
              }
            }}
            className={`h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-semibold tabular-nums transition-colors cursor-pointer border ${
              sessionActive
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-[#1a1a1a] hover:bg-[#292929] border-white/[0.12] text-white'
            }`}
            title={
              sessionActive
                ? 'Pausar sesión de 30 minutos'
                : 'Iniciar sesión continua de 30 minutos'
            }
          >
            <Timer size={14} />
            <span>{formatClockMMSS(sessionRemainingSec)}</span>
          </button>

          <button
            onClick={() => setWatchOpen((w) => !w)}
            className={`h-9 px-3 rounded-full flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer border ${
              watchOpen
                ? 'bg-[#FF0000] border-[#FF0000] text-white'
                : 'bg-[#1a1a1a] hover:bg-[#292929] border-white/[0.12] text-white'
            }`}
            title="Abrir reproductor Mix / Watch de YouTube Music"
          >
            <Film size={14} />
            <span className="hidden sm:inline">{watchOpen ? 'Explorar' : 'Watch / Mix'}</span>
          </button>

          <button
            onClick={() => {
              setCastPopoverOpen(false);
              setAccountPopoverOpen(false);
              setDrawerOpen((o) => !o);
            }}
            className={`relative w-10 h-10 rounded-full flex items-center justify-center text-white transition-colors cursor-pointer ${
              drawerOpen ? 'bg-[#383838]' : 'hover:bg-[#383838]'
            }`}
            title="Cola y recientes"
            aria-label="Cola y recientes"
          >
            <ListMusic size={20} />
            {playQueue.length > 0 && (
              <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-[#FF0000] ring-2 ring-[#030303]" />
            )}
          </button>

          <div className="relative">
            <button
              onClick={() => {
                setAccountPopoverOpen(false);
                setCastPopoverOpen((p) => !p);
              }}
              className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                castPopoverOpen || activeCastDevice !== 'browser'
                  ? 'bg-[#383838] text-white'
                  : 'hover:bg-[#383838] text-white'
              }`}
              title="Transmitir a dispositivo"
              aria-label="Transmitir"
            >
              <Cast size={20} />
            </button>

            {castPopoverOpen && (
              <div className="absolute right-0 top-12 w-64 bg-[#212121] border border-white/[0.12] rounded-xl shadow-2xl p-2 z-50">
                <div className="px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#AAAAAA]">
                  Conectar a un dispositivo
                </div>
                {[
                  { id: 'browser' as const, label: 'Este navegador (Audio Web)', sub: 'Salida activa', icon: Speaker },
                  { id: 'speaker' as const, label: 'Altavoz de estudio', sub: 'Disponible en red local', icon: Speaker },
                  { id: 'tv' as const, label: 'Smart TV Sala', sub: 'Chromecast integrado', icon: Tv },
                ].map((dev) => {
                  const Icon = dev.icon;
                  const selected = activeCastDevice === dev.id;
                  return (
                    <button
                      key={dev.id}
                      onClick={() => {
                        setActiveCastDevice(dev.id);
                        setCastPopoverOpen(false);
                        showToast(`Salida de audio: ${dev.label}`);
                      }}
                      className={`w-full flex items-center gap-3 px-2.5 py-2 rounded-lg text-left transition-colors cursor-pointer ${
                        selected ? 'bg-[#383838]' : 'hover:bg-[#292929]'
                      }`}
                    >
                      <Icon size={16} className={selected ? 'text-[#FF0000]' : 'text-[#AAAAAA]'} />
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-semibold text-white truncate">{dev.label}</div>
                        <div className="text-[11px] text-[#AAAAAA] truncate">{dev.sub}</div>
                      </div>
                      {selected && <Check size={14} className="text-emerald-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="relative">
            {!authReady ? (
              <div className="h-9 w-28 rounded-full bg-[#1a1a1a] border border-white/[0.08] animate-pulse ml-1" />
            ) : !user ? (
              <button
                type="button"
                onClick={handleGoogleSignIn}
                disabled={isSigningIn}
                className="h-9 px-3.5 rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-[#030303] text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer ml-1 shadow-sm"
                title="Iniciar sesión con Google"
              >
                {isSigningIn ? (
                  <Loader2 size={14} className="animate-spin text-[#030303]" />
                ) : (
                  <GoogleLogoIcon size={15} />
                )}
                <span className="hidden sm:inline">Iniciar sesión con Google</span>
                <span className="sm:hidden">Acceder</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCastPopoverOpen(false);
                    setIsEditingProfileName(false);
                    setAccountPopoverOpen((p) => !p);
                  }}
                  className="w-[34px] h-[34px] rounded-full bg-[#242424] flex items-center justify-center text-sm font-bold text-white ring-1 ring-white/25 hover:ring-white/70 transition-all cursor-pointer ml-1 overflow-hidden"
                  title={accountProfileName || user.displayName || user.email || 'Cuenta de Google'}
                  aria-label="Perfil de Google"
                >
                  {user.photoURL ? (
                    <img
                      src={user.photoURL}
                      alt={accountProfileName || user.displayName || 'Google'}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <span>
                      {(accountProfileName || user.displayName || user.email || 'G')[0].toUpperCase()}
                    </span>
                  )}
                </button>

                {accountPopoverOpen && (
                  <div className="absolute right-0 top-12 w-80 bg-[#212121] border border-white/[0.12] rounded-xl shadow-2xl overflow-hidden z-50">
                    <div className="p-3.5 border-b border-white/[0.08] bg-[#181818]">
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-[#292929] flex items-center justify-center text-sm font-bold text-white shrink-0 overflow-hidden">
                          {user.photoURL ? (
                            <img
                              src={user.photoURL}
                              alt={accountProfileName || user.displayName || 'Google'}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <span>
                              {(
                                accountProfileName ||
                                user.displayName ||
                                user.email ||
                                'G'
                              )[0].toUpperCase()}
                            </span>
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          {isEditingProfileName ? (
                            <form onSubmit={handleSaveProfileName} className="flex items-center gap-1.5">
                              <input
                                type="text"
                                autoFocus
                                maxLength={100}
                                value={profileNameDraft}
                                onChange={(e) => setProfileNameDraft(e.target.value)}
                                className="h-7 px-2 rounded bg-[#121212] border border-white/25 text-xs font-semibold text-white w-full focus:outline-none"
                                placeholder="Tu nombre"
                              />
                              <button
                                type="submit"
                                disabled={isSavingProfileName}
                                className="w-7 h-7 rounded bg-white text-black flex items-center justify-center shrink-0 cursor-pointer"
                                title="Guardar"
                              >
                                {isSavingProfileName ? (
                                  <Loader2 size={12} className="animate-spin" />
                                ) : (
                                  <Check size={13} />
                                )}
                              </button>
                            </form>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <div className="text-sm font-bold text-white truncate">
                                {accountProfileName || user.displayName || 'Usuario de Google'}
                              </div>
                              <button
                                type="button"
                                onClick={() => {
                                  setProfileNameDraft(
                                    accountProfileName || user.displayName || 'Usuario'
                                  );
                                  setIsEditingProfileName(true);
                                }}
                                className="w-5 h-5 rounded-full hover:bg-white/10 text-[#AAAAAA] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
                                title="Editar nombre del perfil"
                              >
                                <Pencil size={11} />
                              </button>
                            </div>
                          )}
                          <div className="text-xs text-[#AAAAAA] truncate">
                            {user.email || 'Cuenta de Google'}
                          </div>
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-3 divide-x divide-white/[0.08] border-b border-white/[0.08] text-center py-2.5 bg-[#1a1a1a]">
                      <div>
                        <div className="text-sm font-bold text-white tabular-nums">
                          {likedPlaylist?.tracks.length || 0}
                        </div>
                        <div className="text-[10px] text-[#AAAAAA]">Me gusta</div>
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white tabular-nums">{playlists.length}</div>
                        <div className="text-[10px] text-[#AAAAAA]">Listas</div>
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white tabular-nums">{recentTracks.length}</div>
                        <div className="text-[10px] text-[#AAAAAA]">Recientes</div>
                      </div>
                    </div>

                    {accountRemoteTrack && accountRemoteTrack.id !== currentTrack.id && (
                      <div className="px-3 py-2.5 border-b border-white/[0.08] bg-[#161616] flex items-center gap-2.5">
                        <ArtworkImg
                          src={accountRemoteTrack.artworkUrl}
                          alt={accountRemoteTrack.title}
                          className="w-9 h-9 rounded shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[10px] uppercase tracking-wider text-[#AAAAAA] font-semibold">
                            Última pista en tu cuenta
                          </div>
                          <div className="text-xs font-semibold text-white truncate">
                            {accountRemoteTrack.title}
                          </div>
                          <div className="text-[11px] text-[#AAAAAA] truncate">
                            {accountRemoteTrack.artist}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setAccountPopoverOpen(false);
                            void loadAndPlayTrack(accountRemoteTrack);
                          }}
                          className="w-8 h-8 rounded-full bg-white text-black flex items-center justify-center shrink-0 cursor-pointer hover:bg-white/90"
                          title="Reproducir aquí"
                        >
                          <Play size={13} className="fill-black ml-0.5" />
                        </button>
                      </div>
                    )}

                    <div className="p-1.5 text-xs">
                      <button
                        onClick={() => {
                          setAccountPopoverOpen(false);
                          setActiveNav('biblioteca');
                          setSelectedPlaylistId(null);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center gap-2.5 cursor-pointer"
                      >
                        <Library size={15} className="text-[#AAAAAA]" />
                        <span>Ir a Mi biblioteca</span>
                      </button>
                      <button
                        onClick={() => {
                          setAccountPopoverOpen(false);
                          if (likedPlaylist) handleOpenPlaylist(likedPlaylist);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center gap-2.5 cursor-pointer"
                      >
                        <ThumbsUp size={15} className="text-[#AAAAAA]" />
                        <span>Ver Música que me gusta</span>
                      </button>
                      <button
                        onClick={() => {
                          setAccountPopoverOpen(false);
                          setActiveNav('actualizar');
                          setSelectedPlaylistId(null);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center gap-2.5 cursor-pointer"
                      >
                        <Award size={15} className="text-amber-400" />
                        <span>Ventajas de Music Premium</span>
                      </button>
                      <div className="my-1 border-t border-white/[0.08]" />
                      <AccessibilityChromeStoreRow
                        compact
                        onAfterClick={() => setAccountPopoverOpen(false)}
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setAccountPopoverOpen(false);
                          setAccessibilityModalOpen(true);
                        }}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center justify-between gap-2.5 cursor-pointer"
                      >
                        <span className="flex items-center gap-2.5">
                          <RefreshCw size={15} className="text-sky-400" />
                          <span>Sincronizar accesibilidad</span>
                        </span>
                        <span className="text-[10px] font-semibold text-emerald-400">
                          {isSyncingAccessibility ? 'Sync...' : 'Activa'}
                        </span>
                      </button>
                      <div className="my-1 border-t border-white/[0.08]" />
                      <button
                        onClick={handleGoogleSignIn}
                        disabled={isSigningIn}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center gap-2.5 cursor-pointer"
                      >
                        <RefreshCw size={15} className="text-[#AAAAAA]" />
                        <span>Cambiar cuenta de Google</span>
                      </button>
                      <div className="my-1 border-t border-white/[0.08]" />
                      <button
                        onClick={handleGoogleSignOut}
                        className="w-full text-left px-3 py-2 rounded-lg hover:bg-rose-500/15 text-rose-300 flex items-center gap-2.5 cursor-pointer"
                      >
                        <LogOut size={15} />
                        <span>Cerrar sesión</span>
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </header>

      {/* ==================== CUERPO PRINCIPAL (SIDEBAR + CONTENIDO) ==================== */}
      <div className="flex-1 min-h-0 flex overflow-hidden relative">
        {/* Fondo oscuro táctil cuando el sidebar se despliega en móvil */}
        {sidebarOpen && (
          <div
            aria-hidden="true"
            onClick={() => setSidebarOpen(false)}
            className="fixed inset-0 bg-black/65 z-40 md:hidden"
          />
        )}

        {/* ==================== B. BARRA LATERAL IZQUIERDA (#121212, ~240px / mini 72px) ==================== */}
        <aside
          className={`${
            sidebarOpen
              ? 'fixed inset-y-0 left-0 z-50 w-[250px] md:static md:w-[240px] md:z-auto shadow-2xl md:shadow-none'
              : 'hidden md:flex md:w-[72px]'
          } shrink-0 bg-[#121212] border-r border-white/[0.08] flex flex-col h-full transition-all duration-200 overflow-hidden`}
        >
          <nav className="px-2.5 pt-3 space-y-1 shrink-0">
            {[
              { id: 'inicio' as const, label: 'Inicio', shortLabel: 'Inicio', icon: Home },
              { id: 'explorar' as const, label: 'Explorar', shortLabel: 'Explorar', icon: Compass },
              { id: 'sonicpulse' as const, label: 'SonicPulse EQ', shortLabel: 'Estudio', icon: AudioWaveform },
              { id: 'biblioteca' as const, label: 'Mi biblioteca', shortLabel: 'Biblioteca', icon: Library },
              { id: 'actualizar' as const, label: 'Actualizar', shortLabel: 'Actualizar', icon: Disc3 },
            ].map((item) => {
              const Icon = item.icon;
              const isActive = activeNav === item.id && !selectedPlaylistId;
              return (
                <button
                  key={item.id}
                  onClick={() => {
                    setActiveNav(item.id);
                    setSelectedPlaylistId(null);
                    if (typeof window !== 'undefined' && window.innerWidth < 768) {
                      setSidebarOpen(false);
                    }
                  }}
                  className={`w-full flex ${
                    sidebarOpen
                      ? 'items-center gap-4 px-3.5 py-2.5 text-[15px]'
                      : 'flex-col items-center justify-center py-2.5 px-1 text-[10px] gap-1'
                  } rounded-[10px] font-medium transition-colors cursor-pointer ${
                    isActive
                      ? 'bg-[#292929] text-white font-bold'
                      : 'text-white/90 hover:bg-[#292929]/70'
                  }`}
                  title={item.label}
                >
                  <Icon
                    size={20}
                    strokeWidth={isActive ? 2.25 : 1.75}
                    className={isActive ? 'text-white shrink-0' : 'text-[#AAAAAA] shrink-0'}
                  />
                  {sidebarOpen ? (
                    <span className="truncate">{item.label}</span>
                  ) : (
                    <span className="truncate leading-none text-[#CCCCCC]">{item.shortLabel}</span>
                  )}
                </button>
              );
            })}
          </nav>

          <div className="border-t border-white/[0.12] my-3 mx-3 shrink-0" />

          {sidebarOpen ? (
            <div className="px-3 mb-3 shrink-0">
              <button
                onClick={() => {
                  setTrackToSaveToPlaylist(null);
                  setIncludeCurrentOnCreate(false);
                  setIsPlaylistModalOpen(true);
                }}
                className="w-full h-9 rounded-full bg-[#292929] hover:bg-[#383838] text-white text-sm font-medium flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <Plus size={18} />
                <span>Nueva lista</span>
              </button>
            </div>
          ) : (
            <div className="px-2 mb-3 flex justify-center shrink-0">
              <button
                onClick={() => {
                  setTrackToSaveToPlaylist(null);
                  setIncludeCurrentOnCreate(false);
                  setIsPlaylistModalOpen(true);
                }}
                className="w-10 h-10 rounded-full bg-[#292929] hover:bg-[#383838] text-white flex items-center justify-center transition-colors cursor-pointer"
                title="Nueva lista"
              >
                <Plus size={18} />
              </button>
            </div>
          )}

          {/* Lista vertical desplazable de playlists + pie con Restaurar predeterminados */}
          {sidebarOpen && (
            <>
              <div className="flex-1 min-h-0 overflow-y-auto px-2.5 pb-3 space-y-1">
                {playlists.map((pl) => {
                  const isSelected = selectedPlaylistId === pl.id;
                  const isLikedList = pl.id === 'pl-liked';
                  const isCustomUserList = pl.id.startsWith('pl-user-');
                  const coverThumb = pl.tracks[0]?.artworkUrl;

                  return (
                    <div
                      key={pl.id}
                      onClick={() => {
                        setWatchOpen(false);
                        handleOpenPlaylist(pl);
                        if (typeof window !== 'undefined' && window.innerWidth < 768) {
                          setSidebarOpen(false);
                        }
                      }}
                      role="button"
                      tabIndex={0}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          setWatchOpen(false);
                          handleOpenPlaylist(pl);
                          if (typeof window !== 'undefined' && window.innerWidth < 768) {
                            setSidebarOpen(false);
                          }
                        }
                      }}
                      className={`w-full text-left px-2.5 py-2 rounded-lg transition-colors flex items-center gap-2.5 group cursor-pointer ${
                        isSelected ? 'bg-[#292929]' : 'hover:bg-[#292929]/70'
                      }`}
                    >
                      {/* Mini portada de playlist */}
                      {isLikedList ? (
                        <div className="w-8 h-8 rounded bg-gradient-to-br from-[#5b21b6] via-[#4f46e5] to-[#2563eb] flex items-center justify-center shrink-0 shadow-xs">
                          <ThumbsUp size={14} className="text-white fill-white" />
                        </div>
                      ) : coverThumb ? (
                        <ArtworkImg
                          src={coverThumb}
                          alt={pl.title}
                          className="w-8 h-8 rounded shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded bg-[#242424] border border-white/[0.08] flex items-center justify-center shrink-0 text-[#AAAAAA]">
                          <ListMusic size={14} />
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-white truncate leading-snug">
                          {pl.title}
                        </div>
                        <div className="text-[11px] text-[#AAAAAA] truncate mt-0.5 flex items-center gap-1">
                          {isLikedList && <Pin size={10} className="text-[#AAAAAA] shrink-0" />}
                          <span className="truncate">
                            {pl.creator}
                            {pl.tracks.length > 0 ? ` • ${pl.tracks.length}` : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {!isLikedList && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleDeletePlaylist(pl.id);
                            }}
                            className="opacity-0 group-hover:opacity-100 w-6 h-6 rounded-full hover:bg-[#383838] text-[#AAAAAA] hover:text-rose-400 flex items-center justify-center transition-opacity cursor-pointer"
                            title="Eliminar lista"
                            aria-label={`Eliminar ${pl.title}`}
                          >
                            <Trash2 size={12} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            if (pl.tracks.length > 0) {
                              playAllTracks(pl.tracks);
                            } else {
                              handleOpenPlaylist(pl);
                            }
                          }}
                          className="opacity-0 group-hover:opacity-100 w-7 h-7 rounded-full bg-white text-black flex items-center justify-center shrink-0 transition-opacity cursor-pointer"
                          title={`Reproducir ${pl.title}`}
                        >
                          <Play size={12} className="fill-black ml-0.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
          {!sidebarOpen && (
            <div className="mt-auto p-2 border-t border-white/[0.1] flex justify-center shrink-0">
              <button
                type="button"
                onClick={() => setAccessibilityModalOpen(true)}
                className="w-10 h-10 rounded-full hover:bg-[#292929] text-sky-400 flex items-center justify-center transition-colors cursor-pointer"
                title="Añadir funciones de accesibilidad y sincronizar"
                aria-label="Añadir funciones de accesibilidad y sincronizar"
              >
                <Accessibility size={18} />
              </button>
            </div>
          )}
        </aside>

        {/* ==================== C. ÁREA DE CONTENIDO PRINCIPAL ("EXPLORAR") ==================== */}
        <main
          className={`flex-1 min-w-0 h-full overflow-y-auto bg-[#030303] relative px-3.5 sm:px-6 md:px-9 pt-4 sm:pt-6 pb-36 md:pb-28 scroll-smooth transition-[padding] duration-200 ${
            drawerOpen ? 'md:pr-[368px]' : ''
          }`}
        >
          {/* Iluminación ambiental sutil superior estilo YouTube Music */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute top-0 left-0 right-0 h-64 bg-[radial-gradient(ellipse_at_top_left,_rgba(255,0,0,0.09),_rgba(37,99,235,0.05)_45%,_transparent_75%)]"
          />

          <div className="relative z-10">
          {/* Selector limpio de pestañas priorizando el catálogo musical */}
          {!selectedPlaylist && activeNav === 'explorar' && (
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3">
              <div className="inline-flex items-center gap-1 p-1 rounded-xl bg-[#121216] border border-white/[0.1] max-w-full overflow-x-auto">
                {(
                  [
                    { id: 'catalog', label: 'Explorar Música', icon: Compass },
                    { id: 'studio', label: 'SonicPulse EQ', icon: AudioWaveform },
                    { id: 'synth', label: 'Estudio Sintetizador', icon: Sparkles },
                  ] as const
                ).map((tab) => {
                  const Icon = tab.icon;
                  const active = exploreTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setExploreTab(tab.id)}
                      aria-pressed={active}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                        active
                          ? 'bg-white text-[#09090b]'
                          : 'text-[#AAAAAA] hover:text-white hover:bg-white/[0.06]'
                      }`}
                    >
                      <Icon size={14} />
                      <span>{tab.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => localFilesInputRef.current?.click()}
                  className="h-8 px-3 rounded-lg bg-[#1c1c22] hover:bg-[#2a2a33] border border-white/[0.12] text-xs font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload size={13} className="text-sky-400" />
                  <span>Subir archivos locales</span>
                </button>
                <input
                  ref={localFilesInputRef}
                  type="file"
                  accept="audio/*"
                  multiple
                  onChange={(e) => {
                    if (e.target.files && e.target.files.length > 0) {
                      handleAddLocalFilesToQueue(e.target.files, true);
                    }
                    e.target.value = '';
                  }}
                  className="hidden"
                />
              </div>
            </div>
          )}

          {/* Resultados de búsqueda (siempre visibles arriba en cualquier pestaña) */}
          {activeFilterLabel && (
            <section
              ref={filterResultsSectionRef}
              className="mb-7 bg-[#121212] border border-white/[0.12] rounded-xl p-5 scroll-mt-4"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div className="flex flex-col gap-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h2 className="text-lg font-bold text-white">{activeFilterLabel}</h2>
                    <div className="inline-flex items-center gap-1 bg-[#1e1e24] p-0.5 rounded-lg border border-white/[0.08]">
                      {(
                        [
                          { id: 'all', label: 'Todo' },
                          { id: 'artist', label: 'Artista' },
                          { id: 'album', label: 'Álbum' },
                          { id: 'song', label: 'Canción' },
                        ] as const
                      ).map((sc) => (
                        <button
                          key={sc.id}
                          type="button"
                          onClick={() => setSearchScope(sc.id)}
                          className={`px-2 py-0.5 rounded text-[10px] font-semibold cursor-pointer ${
                            searchScope === sc.id
                              ? 'bg-white text-black'
                              : 'text-[#AAAAAA] hover:text-white'
                          }`}
                        >
                          {sc.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <p className="text-xs text-[#AAAAAA]">
                    {isFiltering
                      ? 'Buscando en iTunes Search API...'
                      : `${filteredResults.length} resultados encontrados`}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {!isFiltering && filteredResults.length > 0 && (
                    <>
                      <button
                        onClick={() => playAllTracks(filteredResults, false)}
                        className="px-3.5 py-1.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Play size={12} className="fill-black" />
                        <span>Reproducir todo</span>
                      </button>
                      <button
                        onClick={() => playAllTracks(filteredResults, true)}
                        className="px-3 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <Shuffle size={12} />
                        <span>Aleatorio</span>
                      </button>
                      <button
                        onClick={() => addListToQueue(filteredResults, activeFilterLabel)}
                        className="px-3 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <ListEnd size={12} />
                        <span>Añadir a cola</span>
                      </button>
                    </>
                  )}
                  <button
                    onClick={() => {
                      setSearchInput('');
                      setActiveFilterLabel(null);
                      setFilteredResults([]);
                      setFilterError(null);
                    }}
                    className="px-3.5 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white cursor-pointer"
                  >
                    Cerrar búsqueda
                  </button>
                </div>
              </div>

              {isFiltering ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <div key={idx} className="h-14 rounded-lg bg-[#212121] animate-pulse" />
                  ))}
                </div>
              ) : filterError ? (
                <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/25 rounded-lg p-3">
                  {filterError}
                </div>
              ) : filteredResults.length === 0 ? (
                <div className="text-xs text-[#AAAAAA] py-3">
                  No encontramos coincidencias para este filtro. Prueba cambiando entre Todo, Artista, Álbum o Canción.
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 max-h-[420px] overflow-y-auto pr-1">
                  {filteredResults.map((trk) => {
                    const isCurrent = currentTrack.id === trk.id;
                    const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                    return (
                      <div
                        key={`search-top-${trk.id}`}
                        onClick={() => loadAndPlayTrack(trk, filteredResults)}
                        className={`flex items-center gap-3 p-2 rounded-lg cursor-pointer transition-colors group ${
                          isCurrent ? 'bg-[#292929]' : 'hover:bg-[#1e1e1e]'
                        }`}
                      >
                        <ArtworkImg
                          src={trk.artworkUrl}
                          alt={trk.title}
                          className="w-11 h-11 rounded shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-sm font-semibold text-white truncate">
                              {trk.title}
                            </span>
                            {trk.type === 'Álbum' && (
                              <span className="px-1.5 py-0.5 rounded bg-indigo-500/20 text-indigo-300 text-[10px] font-semibold shrink-0">
                                Álbum
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#AAAAAA] truncate">
                            {trk.artist} • {trk.album}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleLikeTrack(trk);
                            }}
                            className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                              isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                            }`}
                            title="Guardar en favoritos"
                          >
                            <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addToQueue(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                            title="Añadir a cola"
                          >
                            <ListEnd size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                            title="Guardar en lista"
                          >
                            <ListPlus size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* TAB 1 (Default): Estudio Sintetizador protagonista */}
          {!selectedPlaylist && activeNav === 'explorar' && exploreTab === 'synth' && (
            <WebAudioSynthPlayer
              externalStopSignal={synthStopSignal}
              defaultVolumePercent={volume}
              eqGains={eqGains}
              eqEnabled={eqEnabled}
              visualizerSettings={vizSettings}
              onAnalyserReady={handleSynthAnalyserReady}
              onPlayingChange={handleSynthPlayingChange}
              onStartPlaying={(trackTitle) => {
                if (audioRef.current) {
                  audioRef.current.pause();
                }
                setIsPlaying(false);
                setSonicPulseStopSignal((prev) => prev + 1);
                setLiveAnnouncement(`Reproduciendo pista generada: ${trackTitle}`);
                showToast(`Web Audio: ${trackTitle}`);
              }}
            />
          )}

          {/* TAB 2 / Sidebar SonicPulse EQ: Estudio completo */}
          {!selectedPlaylist &&
            (activeNav === 'sonicpulse' || (activeNav === 'explorar' && exploreTab === 'studio')) && (
              <SonicPulseStudio
                eqGains={eqGains}
                eqEnabled={eqEnabled}
                onChangeBand={handleChangeEqBand}
                onSelectPreset={(nextGains) => setEqGains(nextGains)}
                onToggleEnabled={() => setEqEnabled((prev) => !prev)}
                onResetEq={handleResetEq}
                visualizerSettings={vizSettings}
                onChangeVisualizerSettings={handleChangeVisualizerSettings}
                currentTrack={{
                  title: currentTrack.title,
                  artist: currentTrack.artist,
                  album: currentTrack.album,
                  artworkUrl: useGeneratedCover
                    ? GENERATED_MAIN_ALBUM_COVER
                    : currentTrack.artworkUrl,
                }}
                isMainTrackPlaying={isPlaying}
                isExploreSynthPlaying={isSynthPlaying}
                exploreSynthTitle={synthTrackTitle}
                onToggleMainTrack={togglePlayPause}
                getExternalAnalyser={getExternalAnalyser}
                onFocusSearch={() => searchInputRef.current?.focus()}
                onQuickSearch={(term) => {
                  setSearchInput(term);
                  void executeItunesFilter(`Búsqueda: "${term}"`, term, undefined, searchScope);
                  window.setTimeout(() => {
                    filterResultsSectionRef.current?.scrollIntoView({
                      behavior: 'smooth',
                      block: 'start',
                    });
                  }, 120);
                }}
                onAddLocalFilesToQueue={(files, autoPlay) =>
                  handleAddLocalFilesToQueue(files, autoPlay)
                }
                externalStopSignal={sonicPulseStopSignal}
                onStudioSourceStart={handleSonicPulseSourceStart}
                onStudioStateChange={handleSonicPulseStateChange}
                defaultVolumePercent={volume}
              />
            )}

          {/* TAB 3: Explorar Música — Bloque de Sesión Continua de 30 Minutos */}
          {!selectedPlaylist && activeNav === 'explorar' && exploreTab === 'catalog' && (
            <section className="mb-6 rounded-xl bg-gradient-to-r from-[#FF0000]/15 via-[#18181d] to-[#2575fc]/15 border border-white/[0.14] px-5 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[15px] font-bold text-white">
                  <Clock size={17} className="text-[#FF0000] shrink-0" />
                  <span>Sesión Continua de 30 Minutos (Multigénero)</span>
                </div>
                <div className="flex items-baseline gap-3 flex-wrap mt-1">
                  <span className="text-xl font-bold tabular-nums text-white">
                    {formatClockMMSS(sessionRemainingSec)}
                  </span>
                  <span className="text-xs sm:text-[13px] text-[#AAAAAA]">
                    {isBuildingSession
                      ? 'Armando cola variada de múltiples géneros...'
                      : sessionActive
                      ? `Reproduciendo cola multigénero sin interrupciones (${playQueue.length} temas en cola).`
                      : sessionRemainingSec === 0
                      ? 'Sesión de 30 minutos completada. Puedes iniciar otra cola variada.'
                      : 'Arma una cola variada de varios géneros y suena sin interrupciones por 30 min.'}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2 flex-wrap shrink-0">
                <button
                  type="button"
                  onClick={start30MinSession}
                  disabled={isBuildingSession}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full bg-[#FF0000] hover:bg-[#e60000] disabled:opacity-60 text-white text-xs font-bold transition-colors cursor-pointer"
                >
                  {isBuildingSession ? (
                    <Loader2 size={15} className="animate-spin" />
                  ) : (
                    <PlayCircle size={15} />
                  )}
                  <span>
                    {sessionActive
                      ? 'Sesión activa (30m)'
                      : sessionRemainingSec === 0
                      ? 'Iniciar nueva sesión de 30 min'
                      : sessionRemainingSec < SESSION_DURATION_SECONDS
                      ? 'Continuar sesión de 30 min'
                      : 'Iniciar sesión de 30 min'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={pauseSession}
                  disabled={!sessionActive}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#292929] hover:bg-[#383838] disabled:opacity-45 border border-white/[0.12] text-white text-xs font-medium transition-colors cursor-pointer"
                  title="Pausar sesión"
                >
                  <Pause size={14} />
                  <span>Pausar</span>
                </button>
                <button
                  type="button"
                  onClick={resetSessionTimer}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-[#292929] hover:bg-[#383838] border border-white/[0.12] text-white text-xs font-medium transition-colors cursor-pointer"
                  title="Reiniciar 30:00"
                >
                  <RotateCcw size={14} />
                  <span>Reiniciar</span>
                </button>
              </div>
            </section>
          )}

          {/* Vista de Playlist seleccionada en Sidebar (Hero profesional YouTube Music) */}
          {selectedPlaylist && (
            <section className="mb-8 bg-[#121212] border border-white/[0.12] rounded-xl p-5 shadow-lg">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-5 mb-5">
                <div className="flex items-center gap-4 min-w-0">
                  {selectedPlaylist.id === 'pl-liked' ? (
                    <div className="w-20 h-20 rounded-lg bg-gradient-to-br from-[#5b21b6] via-[#4f46e5] to-[#2563eb] flex items-center justify-center shrink-0 shadow-xl">
                      <ThumbsUp size={32} className="text-white fill-white" />
                    </div>
                  ) : selectedPlaylist.tracks[0]?.artworkUrl ? (
                    <ArtworkImg
                      src={selectedPlaylist.tracks[0].artworkUrl}
                      alt={selectedPlaylist.title}
                      className="w-20 h-20 rounded-lg shrink-0 shadow-xl"
                    />
                  ) : (
                    <div className="w-20 h-20 rounded-lg bg-[#212121] border border-white/[0.08] flex items-center justify-center shrink-0 text-[#AAAAAA]">
                      <ListMusic size={30} />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <span className="text-[11px] uppercase tracking-wider text-[#AAAAAA] font-semibold">
                      Lista de reproducción
                    </span>
                    {editingPlaylistId === selectedPlaylist.id ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleRenamePlaylist(selectedPlaylist.id);
                        }}
                        className="flex items-center gap-2 mt-1"
                      >
                        <input
                          type="text"
                          autoFocus
                          value={editingPlaylistTitle}
                          onChange={(e) => setEditingPlaylistTitle(e.target.value)}
                          className="h-9 px-3 rounded-lg bg-[#1c1c1c] border border-white/25 text-base font-bold text-white focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="px-3 py-1.5 rounded-full bg-white text-black text-xs font-bold cursor-pointer"
                        >
                          Guardar
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingPlaylistId(null)}
                          className="px-2.5 py-1.5 rounded-full bg-[#292929] text-xs text-[#AAAAAA] hover:text-white cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </form>
                    ) : (
                      <div className="flex items-center gap-2 mt-0.5">
                        <h2 className="text-2xl font-bold text-white truncate">
                          {selectedPlaylist.title}
                        </h2>
                        {selectedPlaylist.id !== 'pl-liked' && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingPlaylistId(selectedPlaylist.id);
                              setEditingPlaylistTitle(selectedPlaylist.title);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#292929] text-[#AAAAAA] hover:text-white flex items-center justify-center cursor-pointer shrink-0"
                            title="Renombrar lista"
                          >
                            <Pencil size={14} />
                          </button>
                        )}
                      </div>
                    )}
                    <p className="text-xs text-[#AAAAAA] mt-1">
                      {selectedPlaylist.creator} • {selectedPlaylist.tracks.length}{' '}
                      {selectedPlaylist.tracks.length === 1 ? 'canción' : 'canciones'}
                      {selectedPlaylist.tracks.length > 0 &&
                        ` • ${formatTime(
                          selectedPlaylist.tracks.reduce((acc, t) => acc + (t.durationSec || 30), 0)
                        )}`}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 mt-3">
                      {currentTrack.id !== INITIAL_FALLBACK_TRACK.id && (
                        <button
                          onClick={() => toggleTrackInPlaylist(selectedPlaylist.id, currentTrack)}
                          className={`px-3.5 py-1.5 rounded-full text-xs font-semibold flex items-center gap-1.5 cursor-pointer transition-colors ${
                            selectedPlaylist.tracks.some((t) => t.id === currentTrack.id)
                              ? 'bg-emerald-500/20 border border-emerald-500/40 text-emerald-300'
                              : 'bg-[#FF0000] hover:bg-[#e60000] text-white'
                          }`}
                          title="Añadir o quitar la canción que suena en el reproductor"
                        >
                          {selectedPlaylist.tracks.some((t) => t.id === currentTrack.id) ? (
                            <>
                              <Check size={13} />
                              <span>Canción actual guardada</span>
                            </>
                          ) : (
                            <>
                              <ListPlus size={13} />
                              <span>Añadir canción actual</span>
                            </>
                          )}
                        </button>
                      )}
                      {selectedPlaylist.tracks.length > 0 && (
                        <>
                          <button
                            onClick={() => playAllTracks(selectedPlaylist.tracks, false)}
                            className="px-4 py-1.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                          >
                            <Play size={13} className="fill-black" />
                            <span>Reproducir</span>
                          </button>
                          <button
                            onClick={() => playAllTracks(selectedPlaylist.tracks, true)}
                            className="px-3.5 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <Shuffle size={13} />
                            <span>Aleatorio</span>
                          </button>
                          <button
                            onClick={() =>
                              addListToQueue(selectedPlaylist.tracks, selectedPlaylist.title)
                            }
                            className="px-3.5 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <ListEnd size={13} />
                            <span>Añadir a cola</span>
                          </button>
                          <button
                            onClick={() => handleClearPlaylistTracks(selectedPlaylist.id)}
                            className="px-3.5 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-medium text-[#CCCCCC] hover:text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <RotateCcw size={12} />
                            <span>Vaciar</span>
                          </button>
                        </>
                      )}
                      {selectedPlaylist.id !== 'pl-liked' && (
                        <button
                          onClick={() => handleDeletePlaylist(selectedPlaylist.id)}
                          className="px-3.5 py-1.5 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/25 text-xs font-semibold text-rose-300 flex items-center gap-1.5 cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Eliminar lista</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedPlaylistId(null)}
                  className="self-start px-3.5 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white cursor-pointer shrink-0"
                >
                  Volver a Explorar
                </button>
              </div>

              {isLoadingPlaylist ? (
                <div className="space-y-2 border-t border-white/[0.08] pt-3">
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div key={i} className="h-12 rounded-lg bg-[#212121] animate-pulse" />
                  ))}
                </div>
              ) : selectedPlaylist.tracks.length === 0 ? (
                <div className="text-sm text-[#AAAAAA] py-4 border-t border-white/[0.08]">
                  Aún no hay canciones guardadas aquí. Pulsa el botón «+» o «Me gusta» en cualquier pista para añadirla.
                </div>
              ) : (
                <div className="border-t border-white/[0.08] pt-3 space-y-2.5">
                  <div className="relative max-w-sm">
                    <Search
                      size={14}
                      className="absolute left-3 top-1/2 -translate-y-1/2 text-[#AAAAAA] pointer-events-none"
                    />
                    <input
                      type="text"
                      value={playlistFilterQuery}
                      onChange={(e) => setPlaylistFilterQuery(e.target.value)}
                      placeholder="Filtrar en esta lista..."
                      aria-label="Filtrar canciones en esta playlist"
                      className="w-full h-8 pl-8 pr-8 rounded-lg bg-[#1c1c1c] border border-white/[0.1] focus:border-white/30 text-xs text-white placeholder:text-[#888888] outline-none"
                    />
                    {playlistFilterQuery && (
                      <button
                        type="button"
                        onClick={() => setPlaylistFilterQuery('')}
                        aria-label="Limpiar filtro"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[#AAAAAA] hover:text-white cursor-pointer"
                      >
                        <X size={13} />
                      </button>
                    )}
                  </div>

                  {(() => {
                    const normalizedQ = playlistFilterQuery.trim().toLowerCase();
                    const visibleTracks = normalizedQ
                      ? selectedPlaylist.tracks.filter(
                          (t) =>
                            t.title.toLowerCase().includes(normalizedQ) ||
                            t.artist.toLowerCase().includes(normalizedQ) ||
                            t.album.toLowerCase().includes(normalizedQ)
                        )
                      : selectedPlaylist.tracks;

                    if (visibleTracks.length === 0) {
                      return (
                        <div className="text-xs text-[#AAAAAA] py-3">
                          No hay coincidencias para &quot;{playlistFilterQuery.trim()}&quot;.
                        </div>
                      );
                    }

                    return (
                      <div className="space-y-1">
                        {visibleTracks.map((trk, i) => {
                          const isCurrent = currentTrack.id === trk.id;
                          const isLiked = Boolean(
                            likedPlaylist?.tracks.some((t) => t.id === trk.id)
                          );
                          const canReorder = !normalizedQ && selectedPlaylist.tracks.length > 1;
                          return (
                            <div
                              key={trk.id}
                              draggable={canReorder}
                              onDragStart={(e) => {
                                if (!canReorder) return;
                                setDraggedPlaylistIdx(i);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', String(i));
                              }}
                              onDragOver={(e) => {
                                if (!canReorder || draggedPlaylistIdx === null) return;
                                e.preventDefault();
                                e.dataTransfer.dropEffect = 'move';
                                if (dragOverPlaylistIdx !== i) setDragOverPlaylistIdx(i);
                              }}
                              onDragLeave={() => {
                                if (dragOverPlaylistIdx === i) setDragOverPlaylistIdx(null);
                              }}
                              onDrop={(e) => {
                                if (!canReorder) return;
                                e.preventDefault();
                                const fromIdx =
                                  draggedPlaylistIdx !== null
                                    ? draggedPlaylistIdx
                                    : Number(e.dataTransfer.getData('text/plain'));
                                if (Number.isInteger(fromIdx) && fromIdx !== i) {
                                  handleMoveTrackInPlaylist(selectedPlaylist.id, fromIdx, i);
                                }
                                setDraggedPlaylistIdx(null);
                                setDragOverPlaylistIdx(null);
                              }}
                              onDragEnd={() => {
                                setDraggedPlaylistIdx(null);
                                setDragOverPlaylistIdx(null);
                              }}
                              onClick={() => loadAndPlayTrack(trk, selectedPlaylist.tracks)}
                              className={`flex items-center gap-2 sm:gap-3 p-2 rounded-lg cursor-pointer group transition-all ${
                                isCurrent ? 'bg-[#292929]' : 'hover:bg-[#212121]'
                              } ${
                                draggedPlaylistIdx === i ? 'opacity-45' : ''
                              } ${
                                dragOverPlaylistIdx === i && draggedPlaylistIdx !== i
                                  ? 'ring-2 ring-[#FF0000]/80 bg-[#FF0000]/10'
                                  : ''
                              }`}
                            >
                              {canReorder && (
                                <GripVertical
                                  size={14}
                                  className="text-[#666666] group-hover:text-[#CCCCCC] cursor-grab active:cursor-grabbing shrink-0 hidden sm:block"
                                  aria-hidden="true"
                                />
                              )}
                              <span className="w-5 text-xs text-[#AAAAAA] tabular-nums text-center shrink-0">
                                {isCurrent && isPlaying ? <AudioWaveBadge small /> : i + 1}
                              </span>
                              <ArtworkImg
                                src={trk.artworkUrl}
                                alt={trk.title}
                                className="w-10 h-10 rounded shrink-0"
                              />
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <span className="text-sm font-semibold text-white truncate">
                                    {trk.title}
                                  </span>
                                  {trk.explicit && <ExplicitBadge />}
                                </div>
                                <div className="text-xs text-[#AAAAAA] truncate">
                                  {trk.artist} • {trk.album}
                                </div>
                              </div>
                              <div className="flex items-center gap-0.5 shrink-0">
                                {canReorder && (
                                  <>
                                    <button
                                      type="button"
                                      disabled={i === 0}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleMoveTrackInPlaylist(selectedPlaylist.id, i, i - 1);
                                      }}
                                      className="w-6 h-6 rounded-full hover:bg-[#383838] disabled:opacity-25 flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                      title="Subir en la lista"
                                      aria-label={`Subir ${trk.title}`}
                                    >
                                      <ArrowUp size={12} />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={i === visibleTracks.length - 1}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleMoveTrackInPlaylist(selectedPlaylist.id, i, i + 1);
                                      }}
                                      className="w-6 h-6 rounded-full hover:bg-[#383838] disabled:opacity-25 flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                      title="Bajar en la lista"
                                      aria-label={`Bajar ${trk.title}`}
                                    >
                                      <ArrowDown size={12} />
                                    </button>
                                  </>
                                )}
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleLikeTrack(trk);
                                  }}
                                  className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                                    isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                                  }`}
                                  title="Me gusta"
                                >
                                  <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    playNext(trk);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                  title="Reproducir siguiente"
                                >
                                  <CornerDownRight size={13} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    addToQueue(trk);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                  title="Añadir al final de la cola"
                                >
                                  <ListEnd size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setTrackToSaveToPlaylist(trk);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                  title="Guardar en otra lista"
                                >
                                  <ListPlus size={14} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    removeTrackFromPlaylist(selectedPlaylist.id, trk.id);
                                  }}
                                  className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-rose-400 cursor-pointer"
                                  title="Quitar de esta lista"
                                >
                                  <Trash2 size={13} />
                                </button>
                              </div>
                              <span className="text-xs text-[#AAAAAA] tabular-nums ml-1">
                                {trk.durationLabel}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}
            </section>
          )}

          {/* Vistas dedicadas: Inicio / Mi biblioteca / Actualizar */}
          {activeNav === 'inicio' && !selectedPlaylist && (
            <section className="mb-8 space-y-6">
              {recentTracks.length > 0 && (
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <h2 className="text-[20px] font-bold tracking-tight text-white">
                      Volver a escuchar
                    </h2>
                    <button
                      onClick={() => playAllTracks(recentTracks)}
                      className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white cursor-pointer"
                    >
                      Reproducir todo
                    </button>
                  </div>
                  <div className="flex gap-3.5 overflow-x-auto pb-1">
                    {recentTracks.slice(0, 8).map((trk) => {
                      const isCurrent = currentTrack.id === trk.id;
                      return (
                        <div
                          key={`home-recent-${trk.id}`}
                          onClick={() => loadAndPlayTrack(trk, recentTracks)}
                          className="w-[132px] shrink-0 group cursor-pointer"
                        >
                          <div className="relative aspect-square rounded-md overflow-hidden bg-[#212121]">
                            <ArtworkImg
                              src={trk.artworkUrl}
                              alt={trk.title}
                              className="w-full h-full group-hover:brightness-75 transition-all"
                            />
                            <div className="absolute top-1.5 right-1.5 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addToQueue(trk);
                                }}
                                className="w-6 h-6 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                                title="Añadir a la cola"
                              >
                                <ListEnd size={12} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTrackToSaveToPlaylist(trk);
                                }}
                                className="w-6 h-6 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                                title="Guardar en lista"
                              >
                                <ListPlus size={12} />
                              </button>
                            </div>
                            <span
                              className={`absolute right-2 bottom-2 w-9 h-9 rounded-full bg-black/80 text-white flex items-center justify-center transition-opacity ${
                                isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                              }`}
                            >
                              {isCurrent && isPlaying ? (
                                <Pause size={14} className="fill-white" />
                              ) : (
                                <Play size={14} className="fill-white ml-0.5" />
                              )}
                            </span>
                          </div>
                          <div className="mt-1.5 text-xs font-bold text-white truncate">
                            {trk.title}
                          </div>
                          <div className="text-[11px] text-[#AAAAAA] truncate">{trk.artist}</div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                <div className="flex items-center justify-between mb-3">
                  <div>
                    <span className="text-[11px] uppercase tracking-wider text-[#AAAAAA] font-semibold">
                      INICIA UNA RADIO CON UNA CANCIÓN
                    </span>
                    <h2 className="text-[22px] font-bold tracking-tight text-white">
                      Selección rápida
                    </h2>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => playAllTracks([...trendingTracks, ...featuredTracks])}
                      className="px-3.5 py-1 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold cursor-pointer"
                    >
                      Reproducir todo
                    </button>
                    <button
                      onClick={() => setActiveNav('explorar')}
                      className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white cursor-pointer"
                    >
                      Ir a Explorar
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {[...trendingTracks.slice(0, 4), ...featuredTracks.slice(0, 4)].map((trk) => {
                    const isCurrent = currentTrack.id === trk.id;
                    const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                    return (
                      <div
                        key={`quick-${trk.id}`}
                        onClick={() =>
                          loadAndPlayTrack(trk, [...trendingTracks, ...featuredTracks])
                        }
                        className={`flex items-center gap-3 p-2 rounded-lg cursor-pointer group ${
                          isCurrent ? 'bg-[#292929]' : 'hover:bg-[#212121]'
                        }`}
                      >
                        <ArtworkImg
                          src={trk.artworkUrl}
                          alt={trk.title}
                          className="w-12 h-12 rounded shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-white truncate">{trk.title}</div>
                          <div className="text-xs text-[#AAAAAA] truncate">
                            {trk.artist} • {trk.album}
                          </div>
                        </div>
                        <div className="flex items-center gap-0.5 shrink-0">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleLikeTrack(trk);
                            }}
                            className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                              isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                            }`}
                            title="Me gusta"
                          >
                            <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playNext(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                            title="Reproducir siguiente"
                          >
                            <CornerDownRight size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addToQueue(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                            title="Añadir a la cola"
                          >
                            <ListEnd size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                            title="Guardar en lista"
                          >
                            <ListPlus size={14} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {activeNav === 'biblioteca' && !selectedPlaylist && (
            <section className="mb-8 bg-[#121212] border border-white/[0.1] rounded-xl p-5">
              {authReady && !user && (
                <div className="mb-5 p-4 rounded-xl bg-[#18181c] border border-white/[0.1] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-sm font-bold text-white">
                      Guarda tu biblioteca en tiempo real
                    </div>
                    <p className="text-xs text-[#AAAAAA] mt-0.5">
                      Inicia sesión con Google para sincronizar tus listas, Me gusta y reproducciones recientes al instante.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={handleGoogleSignIn}
                    disabled={isSigningIn}
                    className="h-9 px-4 rounded-full bg-white hover:bg-white/90 text-[#030303] text-xs font-bold inline-flex items-center gap-2 shrink-0 cursor-pointer"
                  >
                    {isSigningIn ? (
                      <Loader2 size={14} className="animate-spin" />
                    ) : (
                      <GoogleLogoIcon size={15} />
                    )}
                    <span>Iniciar sesión con Google</span>
                  </button>
                </div>
              )}

              {authReady && user && (
                <div className="mb-5 p-4 rounded-xl bg-[#18181c] border border-white/[0.1] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-full bg-[#292929] flex items-center justify-center text-sm font-bold text-white shrink-0 overflow-hidden">
                      {user.photoURL ? (
                        <img
                          src={user.photoURL}
                          alt={accountProfileName || user.displayName || 'Google'}
                          referrerPolicy="no-referrer"
                          className="w-full h-full object-cover"
                        />
                      ) : (
                        <span>
                          {(accountProfileName || user.displayName || user.email || 'G')[0].toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {accountProfileName || user.displayName || 'Usuario de Google'}
                      </div>
                      <div className="text-xs text-[#AAAAAA] truncate">
                        {user.email || 'Cuenta de Google conectada'}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={handleGoogleSignIn}
                      disabled={isSigningIn}
                      className="h-8 px-3 rounded-full bg-[#292929] hover:bg-[#383838] text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw size={12} />
                      <span>Cambiar cuenta</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleGoogleSignOut}
                      className="h-8 px-3 rounded-full bg-[#292929] hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <LogOut size={12} />
                      <span>Cerrar sesión</span>
                    </button>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h2 className="text-xl font-bold text-white">Mi biblioteca</h2>
                  <p className="text-xs text-[#AAAAAA]">
                    {playlists.length} listas • {likedPlaylist?.tracks.length || 0} canciones favoritas guardadas
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTrackToSaveToPlaylist(null);
                      setIncludeCurrentOnCreate(false);
                      setIsPlaylistModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Plus size={13} />
                    <span>Nueva lista</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleExportPlaylists}
                    className="px-3 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    title="Exportar playlists y favoritos como JSON"
                  >
                    <Download size={13} />
                    <span>Exportar</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => importPlaylistsInputRef.current?.click()}
                    className="px-3 py-1.5 rounded-full bg-[#292929] hover:bg-[#383838] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    title="Importar playlists y favoritos desde JSON"
                  >
                    <Upload size={13} />
                    <span>Importar</span>
                  </button>
                  <input
                    ref={importPlaylistsInputRef}
                    type="file"
                    accept="application/json,.json"
                    onChange={handleImportPlaylistsFile}
                    className="hidden"
                  />
                  {[
                    { id: 'all' as const, label: 'Todas' },
                    { id: 'playlists' as const, label: 'Listas' },
                    { id: 'liked' as const, label: 'Me gusta' },
                    { id: 'recent' as const, label: 'Recientes' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setLibraryFilter(tab.id)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold cursor-pointer transition-colors ${
                        libraryFilter === tab.id
                          ? 'bg-white text-black'
                          : 'bg-[#292929] text-[#AAAAAA] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>
              </div>

              {(libraryFilter === 'all' || libraryFilter === 'playlists') && (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-4 mb-5">
                  {playlists.map((pl) => {
                    const isLikedList = pl.id === 'pl-liked';
                    return (
                      <div
                        key={`lib-${pl.id}`}
                        onClick={() => handleOpenPlaylist(pl)}
                        className="group cursor-pointer rounded-lg p-2.5 bg-[#181818] hover:bg-[#242424] border border-white/[0.06] transition-colors"
                      >
                        <div className="relative aspect-square rounded-md overflow-hidden mb-2.5 bg-[#212121]">
                          {isLikedList ? (
                            <div className="w-full h-full bg-gradient-to-br from-[#5b21b6] via-[#4f46e5] to-[#2563eb] flex items-center justify-center">
                              <ThumbsUp size={34} className="text-white fill-white" />
                            </div>
                          ) : pl.tracks[0]?.artworkUrl ? (
                            <ArtworkImg
                              src={pl.tracks[0].artworkUrl}
                              alt={pl.title}
                              className="w-full h-full"
                            />
                          ) : (
                            <div className="w-full h-full flex items-center justify-center text-[#AAAAAA]">
                              <ListMusic size={30} />
                            </div>
                          )}
                          {!isLikedList && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleDeletePlaylist(pl.id);
                              }}
                              className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/75 hover:bg-rose-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity cursor-pointer"
                              title="Eliminar lista"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                          <span className="absolute right-2 bottom-2 w-9 h-9 rounded-full bg-black/80 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shadow-lg">
                            <Play size={15} className="fill-white ml-0.5" />
                          </span>
                        </div>
                        <div className="text-sm font-bold text-white truncate">{pl.title}</div>
                        <div className="text-xs text-[#AAAAAA] truncate">
                          {pl.creator} • {pl.tracks.length} pistas
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {(libraryFilter === 'liked' || libraryFilter === 'recent') && (
                <div className="space-y-1.5">
                  {(libraryFilter === 'liked'
                    ? likedPlaylist?.tracks || []
                    : recentTracks
                  ).length === 0 ? (
                    <p className="text-sm text-[#AAAAAA] py-4">
                      {libraryFilter === 'liked'
                        ? 'Aún no marcaste canciones con Me gusta.'
                        : 'Tu historial reciente está vacío.'}
                    </p>
                  ) : (
                    (libraryFilter === 'liked' ? likedPlaylist?.tracks || [] : recentTracks).map(
                      (trk) => {
                        const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                        return (
                          <div
                            key={`lib-trk-${trk.id}`}
                            onClick={() =>
                              loadAndPlayTrack(
                                trk,
                                libraryFilter === 'liked'
                                  ? likedPlaylist?.tracks || []
                                  : recentTracks
                              )
                            }
                            className="flex items-center gap-3 p-2 rounded-lg hover:bg-[#212121] cursor-pointer group"
                          >
                            <ArtworkImg
                              src={trk.artworkUrl}
                              alt={trk.title}
                              className="w-10 h-10 rounded shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-white truncate">
                                {trk.title}
                              </div>
                              <div className="text-xs text-[#AAAAAA] truncate">{trk.artist}</div>
                            </div>
                            <div className="flex items-center gap-0.5 shrink-0">
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  toggleLikeTrack(trk);
                                }}
                                className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                                  isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                                }`}
                                title="Me gusta"
                              >
                                <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  playNext(trk);
                                }}
                                className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                title="Reproducir siguiente"
                              >
                                <CornerDownRight size={13} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  addToQueue(trk);
                                }}
                                className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                title="Añadir a la cola"
                              >
                                <ListEnd size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTrackToSaveToPlaylist(trk);
                                }}
                                className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                                title="Guardar en lista"
                              >
                                <ListPlus size={14} />
                              </button>
                            </div>
                            <span className="text-xs text-[#AAAAAA] tabular-nums">
                              {trk.durationLabel}
                            </span>
                          </div>
                        );
                      }
                    )
                  )}
                </div>
              )}
            </section>
          )}

          {activeNav === 'actualizar' && !selectedPlaylist && (
            <section className="mb-8 rounded-xl bg-gradient-to-r from-[#1b1014] via-[#141418] to-[#121212] border border-white/[0.12] p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-[#FF0000]/15 border border-[#FF0000]/30 text-[#ff6b6b] text-[11px] font-semibold mb-2">
                    <Award size={12} />
                    <span>Music Premium</span>
                  </div>
                  <h2 className="text-xl font-bold text-white">
                    Escucha música sin anuncios y sin conexión
                  </h2>
                  <p className="text-xs text-[#AAAAAA] mt-1 max-w-xl leading-relaxed">
                    Disfruta reproducción en segundo plano, descargas inteligentes y calidad de audio superior mientras exploras el catálogo real de iTunes Search API.
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    onClick={() => showToast('Plan Music Premium activado en modo demostración')}
                    className="px-4 py-2 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold cursor-pointer"
                  >
                    Probar gratis
                  </button>
                  <button
                    onClick={() => setActiveNav('explorar')}
                    className="px-3.5 py-2 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white cursor-pointer"
                  >
                    Explorar catálogo
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* 1. Tarjetas de Categoría Superior (3 columnas iguales) — visibles en pestaña Explorar Música */}
          {!selectedPlaylist && activeNav === 'explorar' && exploreTab === 'catalog' && (
            <>
          <section className="grid grid-cols-1 sm:grid-cols-3 gap-4 mb-8">
            <button
              onClick={() => {
                executeItunesFilter('Novedades', 'new music hits 2026');
              }}
              className={`h-14 rounded-lg px-5 flex items-center gap-3.5 transition-all hover:-translate-y-0.5 cursor-pointer text-left border ${
                activeFilterLabel === 'Novedades'
                  ? 'bg-[#383838] border-white/30'
                  : 'bg-[#292929] hover:bg-[#383838] border-white/[0.06]'
              }`}
            >
              <Sparkles size={22} className="text-[#AAAAAA] shrink-0" />
              <span className="text-[16px] font-bold text-white truncate">Novedades</span>
            </button>

            <button
              onClick={() => {
                executeItunesFilter('Listas de éxitos', 'top hits billboard');
              }}
              className={`h-14 rounded-lg px-5 flex items-center gap-3.5 transition-all hover:-translate-y-0.5 cursor-pointer text-left border ${
                activeFilterLabel === 'Listas de éxitos'
                  ? 'bg-[#383838] border-white/30'
                  : 'bg-[#292929] hover:bg-[#383838] border-white/[0.06]'
              }`}
            >
              <TrendingUp size={22} className="text-[#AAAAAA] shrink-0" />
              <span className="text-[16px] font-bold text-white truncate">Listas de éxitos</span>
            </button>

            <button
              onClick={() => {
                executeItunesFilter('Ánimo y géneros', 'latin pop urbano');
                genresSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
              }}
              className={`h-14 rounded-lg px-5 flex items-center gap-3.5 transition-all hover:-translate-y-0.5 cursor-pointer text-left border ${
                activeFilterLabel === 'Ánimo y géneros'
                  ? 'bg-[#383838] border-white/30'
                  : 'bg-[#292929] hover:bg-[#383838] border-white/[0.06]'
              }`}
            >
              <Smile size={22} className="text-[#AAAAAA] shrink-0" />
              <span className="text-[16px] font-bold text-white truncate">Ánimo y géneros</span>
            </button>
          </section>

          {/* Banner de error de carga inicial si aplica */}
          {initialError && (
            <div className="mb-6 bg-[#1c1212] border border-rose-500/30 rounded-xl p-4 flex items-center justify-between gap-3 text-sm text-rose-200">
              <div className="flex items-center gap-3">
                <AlertCircle size={18} className="text-rose-400 shrink-0" />
                <span>{initialError}</span>
              </div>
              <button
                onClick={() => loadInitialExplore()}
                className="px-3 py-1 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white cursor-pointer"
              >
                Reintentar
              </button>
            </div>
          )}

          {/* 2. Sección "Álbumes y singles nuevos" */}
          <section ref={albumsSectionRef} className="mb-10">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[24px] font-bold tracking-tight text-white">
                Álbumes y singles nuevos
              </h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setExpandAlbums((p) => !p)}
                  className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  {expandAlbums ? 'Menos' : 'Más'}
                </button>
                {!expandAlbums && (
                  <>
                    <button
                      onClick={() => scrollCarousel(albumsRowRef, 'left')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar álbumes a la izquierda"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      onClick={() => scrollCarousel(albumsRowRef, 'right')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar álbumes a la derecha"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {isInitialLoading ? (
              <div className="flex gap-4 overflow-hidden">
                {Array.from({ length: 5 }).map((_, i) => (
                  <div key={i} className="w-[172px] shrink-0 space-y-2">
                    <div className="aspect-square rounded-md bg-[#212121] animate-pulse" />
                    <div className="h-3.5 w-3/4 rounded bg-[#212121] animate-pulse" />
                    <div className="h-3 w-1/2 rounded bg-[#181818] animate-pulse" />
                  </div>
                ))}
              </div>
            ) : (
              <div
                ref={albumsRowRef}
                className={
                  expandAlbums
                    ? 'grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5'
                    : 'flex items-start gap-4 overflow-x-auto scroll-smooth pb-1'
                }
              >
                {newAlbums.map((item) => {
                  const isCurrent =
                    currentTrack.id === item.id ||
                    (item.collectionId && currentTrack.collectionId === item.collectionId);
                  return (
                    <div
                      key={item.id}
                      onClick={() => loadAndPlayTrack(item, newAlbums)}
                      className={`${expandAlbums ? 'w-full' : 'w-[172px] shrink-0'} group cursor-pointer`}
                    >
                      <div className="relative aspect-square rounded-md overflow-hidden bg-[#222222] shadow-lg">
                        <ArtworkImg
                          src={item.artworkUrl}
                          alt={item.title}
                          className="w-full h-full transition-all duration-300 group-hover:scale-[1.03] group-hover:brightness-75"
                        />
                        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleLikeTrack(item);
                            }}
                            className={`w-7 h-7 rounded-full bg-black/75 hover:bg-black flex items-center justify-center cursor-pointer ${
                              likedPlaylist?.tracks.some((t) => t.id === item.id)
                                ? 'text-[#ff4d4d]'
                                : 'text-white'
                            }`}
                            title="Me gusta"
                          >
                            <ThumbsUp
                              size={12}
                              className={
                                likedPlaylist?.tracks.some((t) => t.id === item.id)
                                  ? 'fill-[#ff4d4d]'
                                  : ''
                              }
                            />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playNext(item);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Reproducir siguiente"
                          >
                            <CornerDownRight size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addToQueue(item);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Añadir al final de la cola"
                          >
                            <ListEnd size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(item);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Guardar en lista"
                          >
                            <ListPlus size={13} />
                          </button>
                        </div>
                        <div
                          className={`absolute right-2.5 bottom-2.5 transition-all duration-200 ${
                            isCurrent
                              ? 'opacity-100 translate-y-0'
                              : 'opacity-0 translate-y-1.5 group-hover:opacity-100 group-hover:translate-y-0'
                          }`}
                        >
                          <span className="w-11 h-11 rounded-full bg-black/80 hover:bg-[#FF0000] border border-white/20 text-white flex items-center justify-center shadow-xl transition-colors">
                            {isCurrent && isPlaying ? (
                              <Pause size={18} className="fill-white" />
                            ) : (
                              <Play size={18} className="fill-white ml-0.5" />
                            )}
                          </span>
                        </div>
                      </div>
                      <div className="mt-2.5 flex items-center gap-1.5">
                        <span className="text-[15px] font-bold text-white truncate group-hover:underline">
                          {item.title}
                        </span>
                        {item.explicit && <ExplicitBadge />}
                      </div>
                      <div className="text-[13px] text-[#AAAAAA] truncate mt-0.5">
                        {item.type} • {item.artist}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 3. Sección "Ánimo y géneros" */}
          <section ref={genresSectionRef} className="mb-10">
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-3">
                <h2 className="text-[24px] font-bold tracking-tight text-white">
                  Ánimo y géneros
                </h2>
                {selectedGenre && (
                  <button
                    onClick={() => {
                      setSelectedGenre(null);
                      setGenreTracks([]);
                    }}
                    className="flex items-center gap-1.5 text-xs bg-[#292929] hover:bg-[#383838] text-white px-2.5 py-1 rounded-full cursor-pointer"
                  >
                    <span>{selectedGenre.name}</span>
                    <X size={13} />
                  </button>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setExpandGenres((p) => !p)}
                  className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  {expandGenres ? 'Menos' : 'Más'}
                </button>
                {!expandGenres && (
                  <>
                    <button
                      onClick={() => scrollCarousel(genresRowRef, 'left')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar géneros a la izquierda"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      onClick={() => scrollCarousel(genresRowRef, 'right')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar géneros a la derecha"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </>
                )}
              </div>
            </div>

            <div
              ref={genresRowRef}
              className={
                expandGenres
                  ? 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 gap-3'
                  : 'grid grid-rows-3 grid-flow-col auto-cols-[200px] gap-3 overflow-x-auto scroll-smooth pb-1'
              }
            >
              {GENRES.map((genre) => {
                const isActiveGenre = selectedGenre?.id === genre.id;
                return (
                  <button
                    key={genre.id}
                    onClick={() => handleSelectGenre(genre)}
                    className={`h-12 rounded-md overflow-hidden flex items-center text-left transition-colors cursor-pointer ${
                      isActiveGenre
                        ? 'bg-[#383838] ring-1 ring-white/50'
                        : 'bg-[#292929] hover:bg-[#383838]'
                    }`}
                  >
                    <span
                      className="w-[6px] h-full shrink-0"
                      style={{ backgroundColor: genre.color }}
                    />
                    <span className="px-3.5 text-[14px] font-medium text-white truncate">
                      {genre.name}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Pistas reales de iTunes para el género seleccionado */}
            {selectedGenre && (
              <div className="mt-4 bg-[#121212] border border-white/[0.12] rounded-xl p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div className="flex items-center gap-2">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: selectedGenre.color }}
                    />
                    <span className="text-sm font-bold text-white">
                      {selectedGenre.name} — Canciones en iTunes
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    {!isLoadingGenre && genreTracks.length > 0 && (
                      <>
                        <button
                          onClick={() => playAllTracks(genreTracks, false)}
                          className="px-3 py-1 rounded-full bg-white text-black hover:bg-white/90 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Play size={11} className="fill-black" />
                          <span>Reproducir todo</span>
                        </button>
                        <button
                          onClick={() => playAllTracks(genreTracks, true)}
                          className="px-2.5 py-1 rounded-full bg-[#292929] hover:bg-[#383838] text-[11px] font-semibold text-white cursor-pointer"
                        >
                          Aleatorio
                        </button>
                        <button
                          onClick={() => addListToQueue(genreTracks, selectedGenre.name)}
                          className="px-2.5 py-1 rounded-full bg-[#292929] hover:bg-[#383838] text-[11px] font-semibold text-white flex items-center gap-1 cursor-pointer"
                        >
                          <ListEnd size={11} />
                          <span>Añadir a cola</span>
                        </button>
                      </>
                    )}
                    <button
                      onClick={() => {
                        setSelectedGenre(null);
                        setGenreTracks([]);
                      }}
                      className="text-xs text-[#AAAAAA] hover:text-white cursor-pointer ml-1"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>

                {isLoadingGenre ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div key={idx} className="h-14 rounded-lg bg-[#212121] animate-pulse" />
                    ))}
                  </div>
                ) : genreTracks.length === 0 ? (
                  <p className="text-xs text-[#AAAAAA]">
                    No se encontraron canciones con vista previa para {selectedGenre.name}.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    {genreTracks.map((trk) => {
                      const isCurrent = currentTrack.id === trk.id;
                      const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                      return (
                        <div
                          key={trk.id}
                          onClick={() => loadAndPlayTrack(trk, genreTracks)}
                          className={`flex items-center gap-3 p-2 rounded-lg text-left transition-colors cursor-pointer group ${
                            isCurrent ? 'bg-[#292929]' : 'hover:bg-[#212121]'
                          }`}
                        >
                          <ArtworkImg
                            src={trk.artworkUrl}
                            alt={trk.title}
                            className="w-11 h-11 rounded shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="text-sm font-semibold text-white truncate">
                                {trk.title}
                              </span>
                              {trk.explicit && <ExplicitBadge />}
                            </div>
                            <div className="text-xs text-[#AAAAAA] truncate">
                              {trk.artist} • {trk.album}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleLikeTrack(trk);
                              }}
                              className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                                isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                              }`}
                              title="Me gusta"
                            >
                              <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                playNext(trk);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                              title="Reproducir siguiente"
                            >
                              <CornerDownRight size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                addToQueue(trk);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                              title="Añadir al final de la cola"
                            >
                              <ListEnd size={13} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTrackToSaveToPlaylist(trk);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
                              title="Guardar en lista"
                            >
                              <ListPlus size={13} />
                            </button>
                          </div>
                          {isCurrent && isPlaying ? (
                            <Pause size={15} className="text-white shrink-0 mr-1" />
                          ) : (
                            <Play size={15} className="text-white shrink-0 mr-1" />
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* 4. Sección "Tendencias" (Top lista - columnas de 4 filas) */}
          <section ref={trendingSectionRef} className="mb-10">
            <div className="flex items-center justify-between mb-4 gap-2 flex-wrap">
              <h2 className="text-[24px] font-bold tracking-tight text-white">Tendencias</h2>
              <div className="flex items-center gap-2 flex-wrap">
                {trendingTracks.length > 0 && (
                  <button
                    onClick={() => playAllTracks(trendingTracks, false)}
                    className="px-3.5 py-1 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5"
                  >
                    <Play size={12} className="fill-black" />
                    <span>Reproducir todo</span>
                  </button>
                )}
                <button
                  onClick={handleShuffleTrends}
                  disabled={isRefreshingTrends}
                  className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white transition-colors cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw size={12} className={isRefreshingTrends ? 'animate-spin' : ''} />
                  <span>Actualizar lista</span>
                </button>
                <button
                  onClick={() => setExpandTrending((p) => !p)}
                  className="px-3.5 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white transition-colors cursor-pointer"
                >
                  {expandTrending ? 'Menos' : 'Más'}
                </button>
                {!expandTrending && (
                  <>
                    <button
                      onClick={() => scrollCarousel(trendingRowRef, 'left')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar tendencias a la izquierda"
                    >
                      <ChevronLeft size={16} />
                    </button>
                    <button
                      onClick={() => scrollCarousel(trendingRowRef, 'right')}
                      className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                      aria-label="Desplazar tendencias a la derecha"
                    >
                      <ChevronRight size={16} />
                    </button>
                  </>
                )}
              </div>
            </div>

            {isInitialLoading || isRefreshingTrends ? (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {Array.from({ length: 8 }).map((_, i) => (
                  <div key={i} className="h-14 rounded-lg bg-[#212121] animate-pulse" />
                ))}
              </div>
            ) : (
              <div
                ref={trendingRowRef}
                className={
                  expandTrending
                    ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-x-6 gap-y-2'
                    : 'grid grid-rows-4 grid-flow-col auto-cols-[345px] gap-x-6 gap-y-2 overflow-x-auto scroll-smooth pb-1'
                }
              >
                {trendingTracks.map((trk, idx) => {
                  const isCurrent = currentTrack.id === trk.id;
                  const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                  return (
                    <div
                      key={trk.id}
                      onClick={() => loadAndPlayTrack(trk, trendingTracks)}
                      className={`flex items-center gap-3 p-2 rounded-md group cursor-pointer transition-colors ${
                        isCurrent ? 'bg-[#292929]' : 'hover:bg-[#292929]'
                      }`}
                    >
                      <div className="relative w-12 h-12 rounded overflow-hidden shrink-0 bg-[#222222]">
                        <ArtworkImg
                          src={trk.artworkUrl}
                          alt={trk.title}
                          className="w-full h-full"
                        />
                        <div
                          className={`absolute inset-0 bg-black/50 flex items-center justify-center transition-opacity ${
                            isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                          }`}
                        >
                          {isCurrent && isPlaying ? (
                            <Pause size={16} className="fill-white text-white" />
                          ) : (
                            <Play size={16} className="fill-white text-white ml-0.5" />
                          )}
                        </div>
                      </div>

                      <div className="w-5 flex flex-col items-center justify-center shrink-0">
                        <span className="text-sm font-bold text-white tabular-nums leading-none">
                          {idx + 1}
                        </span>
                        <span
                          className={`text-[8px] leading-none mt-1 ${
                            idx < 4 ? 'text-emerald-400' : 'text-[#777777]'
                          }`}
                        >
                          {idx < 4 ? '▲' : '•'}
                        </span>
                      </div>

                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <span className="text-sm font-bold text-white truncate">{trk.title}</span>
                          {trk.explicit && <ExplicitBadge />}
                        </div>
                        <div className="text-[13px] text-[#AAAAAA] truncate">
                          {trk.artist} • {trk.genre}
                        </div>
                      </div>

                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleLikeTrack(trk);
                          }}
                          className={`w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer transition-opacity ${
                            isLiked
                              ? 'text-[#ff4d4d] opacity-100'
                              : 'text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100'
                          }`}
                          title="Me gusta"
                        >
                          <ThumbsUp size={13} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            playNext(trk);
                          }}
                          className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Reproducir siguiente"
                        >
                          <CornerDownRight size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            addToQueue(trk);
                          }}
                          className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer opacity-0 group-hover:opacity-100 transition-opacity"
                          title="Añadir al final de la cola"
                        >
                          <ListEnd size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTrackToSaveToPlaylist(trk);
                          }}
                          className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#CCCCCC] hover:text-white cursor-pointer"
                          title="Guardar en lista de usuario"
                        >
                          <Plus size={15} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 5. Sección "Vídeos musicales / Canciones destacadas" */}
          <section className="mb-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-[24px] font-bold tracking-tight text-white">
                Vídeos musicales / Canciones destacadas
              </h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => scrollCarousel(featuredRowRef, 'left')}
                  className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                  aria-label="Desplazar destacadas a la izquierda"
                >
                  <ChevronLeft size={16} />
                </button>
                <button
                  onClick={() => scrollCarousel(featuredRowRef, 'right')}
                  className="w-8 h-8 rounded-full border border-white/[0.14] hover:bg-[#292929] flex items-center justify-center text-white transition-colors cursor-pointer"
                  aria-label="Desplazar destacadas a la derecha"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
            </div>

            {isInitialLoading ? (
              <div className="flex gap-4 overflow-hidden">
                {Array.from({ length: 4 }).map((_, i) => (
                  <div key={i} className="w-[260px] shrink-0 space-y-2">
                    <div className="aspect-video rounded-md bg-[#212121] animate-pulse" />
                    <div className="h-3.5 w-3/4 rounded bg-[#212121] animate-pulse" />
                  </div>
                ))}
              </div>
            ) : (
              <div
                ref={featuredRowRef}
                className="flex items-start gap-4 overflow-x-auto scroll-smooth pb-1"
              >
                {featuredTracks.map((trk) => {
                  const isCurrent = currentTrack.id === trk.id;
                  return (
                    <div
                      key={trk.id}
                      onClick={() => loadAndPlayTrack(trk, featuredTracks)}
                      className="w-[260px] shrink-0 group cursor-pointer"
                    >
                      <div className="relative aspect-video rounded-md overflow-hidden bg-[#212121]">
                        <ArtworkImg
                          src={trk.artworkUrl}
                          alt={trk.title}
                          className="w-full h-full transition-transform duration-300 group-hover:scale-[1.03]"
                        />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/25 to-transparent flex items-center justify-center">
                          <span
                            className={`w-11 h-11 rounded-full bg-black/75 group-hover:bg-[#FF0000] flex items-center justify-center text-white transition-all ${
                              isCurrent ? 'scale-105 bg-[#FF0000]' : 'group-hover:scale-110'
                            }`}
                          >
                            {isCurrent && isPlaying ? (
                              <Pause size={18} className="fill-white" />
                            ) : (
                              <Play size={18} className="fill-white ml-0.5" />
                            )}
                          </span>
                        </div>
                        <div className="absolute top-2 right-2 flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              toggleLikeTrack(trk);
                            }}
                            className={`w-7 h-7 rounded-full bg-black/75 hover:bg-black flex items-center justify-center cursor-pointer ${
                              likedPlaylist?.tracks.some((t) => t.id === trk.id)
                                ? 'text-[#ff4d4d]'
                                : 'text-white'
                            }`}
                            title="Me gusta"
                          >
                            <ThumbsUp
                              size={12}
                              className={
                                likedPlaylist?.tracks.some((t) => t.id === trk.id)
                                  ? 'fill-[#ff4d4d]'
                                  : ''
                              }
                            />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playNext(trk);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Reproducir siguiente"
                          >
                            <CornerDownRight size={12} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addToQueue(trk);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Añadir al final de la cola"
                          >
                            <ListEnd size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(trk);
                            }}
                            className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                            title="Guardar en lista"
                          >
                            <ListPlus size={13} />
                          </button>
                        </div>
                        <span className="absolute bottom-2 right-2 px-1.5 py-0.5 rounded bg-black/80 text-[11px] font-semibold text-white tabular-nums">
                          {trk.durationLabel}
                        </span>
                      </div>
                      <div className="mt-2 flex items-center gap-1.5">
                        <span className="text-sm font-bold text-white truncate group-hover:underline">
                          {trk.title}
                        </span>
                        {trk.explicit && <ExplicitBadge />}
                      </div>
                      <div className="text-xs text-[#AAAAAA] truncate mt-0.5">
                        {trk.artist} • {trk.album}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
            </>
          )}
          </div>
        </main>

        {/* ==================== VISTA WATCH / MIX COMPLETA (music.youtube.com/watch) ==================== */}
        {watchOpen && (
          <section
            aria-label="Reproductor Watch de YouTube Music"
            className="absolute inset-0 bg-[#030303] z-[25] flex flex-col overflow-hidden"
          >
            <div className="h-12 shrink-0 px-5 border-b border-white/[0.08] flex items-center justify-between gap-3 bg-[#090909]">
              <div className="flex items-center gap-3 min-w-0">
                <button
                  onClick={() => setWatchOpen(false)}
                  className="px-3 py-1 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  <ChevronLeft size={14} />
                  <span>Volver a Explorar</span>
                </button>
                <div className="text-xs text-[#AAAAAA] truncate hidden sm:flex items-center gap-2 min-w-0">
                  <span className="truncate font-semibold text-white">
                    {watchMeta?.title || watchVideoId}
                  </span>
                  {watchListId && (
                    <span className="px-2 py-0.5 rounded bg-white/[0.08] text-[10px] font-semibold text-[#CCCCCC] shrink-0">
                      {watchListId.toUpperCase() === 'LM' ? 'Lista LM • Me gusta' : `Lista ${watchListId}`}
                    </span>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() =>
                    copyTrackInfo(
                      `https://music.youtube.com/watch?v=${watchVideoId}${
                        watchListId ? `&list=${watchListId}` : ''
                      }`,
                      'Enlace de YouTube Music copiado'
                    )
                  }
                  className="px-3 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                  title="Copiar enlace"
                >
                  <Share2 size={12} />
                  <span className="hidden md:inline">Compartir</span>
                </button>
                <a
                  href={`https://music.youtube.com/watch?v=${encodeURIComponent(watchVideoId)}${
                    watchListId ? `&list=${encodeURIComponent(watchListId)}` : ''
                  }`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-3 py-1 rounded-full border border-white/[0.14] hover:bg-[#292929] text-xs font-medium text-white flex items-center gap-1.5 shrink-0"
                >
                  <span>Abrir en YouTube Music</span>
                  <ExternalLink size={12} />
                </a>
              </div>
            </div>

            <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
              {/* Escenario izquierdo: Canción / Vídeo oficial / Derechos y créditos */}
              <div className="flex-1 min-w-0 min-h-0 flex flex-col items-center justify-center p-6 lg:p-10 relative bg-[radial-gradient(ellipse_at_center,_rgba(255,0,0,0.08),_#030303_70%)] overflow-y-auto">
                <div className="inline-flex items-center p-1 rounded-full bg-[#1a1a1a] border border-white/[0.1] mb-6 shrink-0">
                  <button
                    onClick={() => setWatchStageTab('song')}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                      watchStageTab === 'song'
                        ? 'bg-[#292929] text-white'
                        : 'text-[#AAAAAA] hover:text-white'
                    }`}
                  >
                    Canción
                  </button>
                  <button
                    onClick={() => {
                      setWatchStageTab('video');
                      if (audioRef.current) {
                        audioRef.current.pause();
                      }
                      setIsPlaying(false);
                    }}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer ${
                      watchStageTab === 'video'
                        ? 'bg-[#292929] text-white'
                        : 'text-[#AAAAAA] hover:text-white'
                    }`}
                  >
                    Vídeo
                  </button>
                  <button
                    onClick={() => setWatchStageTab('rights')}
                    className={`px-4 py-1.5 rounded-full text-xs font-bold transition-colors cursor-pointer flex items-center gap-1.5 ${
                      watchStageTab === 'rights'
                        ? 'bg-[#292929] text-white'
                        : 'text-[#AAAAAA] hover:text-white'
                    }`}
                  >
                    <ShieldCheck size={13} />
                    <span>Derechos</span>
                  </button>
                </div>

                {watchStageTab === 'video' ? (
                  <div className="w-full max-w-[820px] space-y-3">
                    <div className="w-full aspect-video rounded-xl overflow-hidden bg-black border border-white/[0.12] shadow-2xl">
                      <iframe
                        title={watchMeta?.title || 'YouTube Music Player'}
                        src={`https://www.youtube.com/embed/${encodeURIComponent(
                          watchVideoId
                        )}?${
                          watchListId && watchListId.toUpperCase() !== 'LM'
                            ? `list=${encodeURIComponent(watchListId)}&`
                            : ''
                        }rel=0&playsinline=1&modestbranding=1`}
                        className="w-full h-full border-0"
                        referrerPolicy="strict-origin-when-cross-origin"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                        allowFullScreen
                      />
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                      <div className="min-w-0">
                        <div className="text-sm font-bold text-white truncate">
                          {watchMeta?.title || `Video ${watchVideoId}`}
                        </div>
                        <div className="text-xs text-[#AAAAAA] truncate">
                          {watchMeta?.authorName || 'YouTube Music'} • © Derechos reservados a su titular oficial
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {watchMatchedTrack && (
                          <button
                            type="button"
                            onClick={() => toggleLikeTrack(watchMatchedTrack)}
                            className={`px-3 py-1.5 rounded-full text-xs font-medium flex items-center gap-1.5 cursor-pointer transition-colors ${
                              likedPlaylist?.tracks.some((t) => t.id === watchMatchedTrack.id)
                                ? 'bg-[#ff4d4d]/20 text-[#ff4d4d] border border-[#ff4d4d]/40'
                                : 'bg-[#212121] hover:bg-[#383838] text-white'
                            }`}
                          >
                            <ThumbsUp
                              size={13}
                              className={
                                likedPlaylist?.tracks.some((t) => t.id === watchMatchedTrack.id)
                                  ? 'fill-[#ff4d4d]'
                                  : ''
                              }
                            />
                            <span>Me gusta (LM)</span>
                          </button>
                        )}
                        {watchMatchedTrack && (
                          <button
                            type="button"
                            onClick={() => setTrackToSaveToPlaylist(watchMatchedTrack)}
                            className="px-3 py-1.5 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                          >
                            <ListPlus size={13} />
                            <span>Guardar</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setWatchStageTab('rights')}
                          className="px-3 py-1.5 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                        >
                          <ShieldCheck size={13} />
                          <span>Ver derechos</span>
                        </button>
                      </div>
                    </div>
                  </div>
                ) : watchStageTab === 'rights' ? (
                  <div className="w-full max-w-[640px] bg-[#141414] border border-white/[0.12] rounded-2xl p-6 shadow-2xl space-y-5 text-left">
                    <div className="flex items-start gap-4">
                      <ArtworkImg
                        src={
                          watchMatchedTrack?.artworkUrl ||
                          watchMeta?.thumbnailUrl ||
                          currentTrack.artworkUrl
                        }
                        alt={watchMeta?.title || currentTrack.title}
                        className="w-20 h-20 rounded-xl shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-emerald-400">
                          <ShieldCheck size={13} />
                          <span>Licencia y derechos oficiales</span>
                        </span>
                        <h2 className="text-lg font-bold text-white mt-1 break-words">
                          {isLoadingWatchMeta
                            ? 'Cargando metadatos...'
                            : watchMeta?.title || currentTrack.title}
                        </h2>
                        <p className="text-xs text-[#AAAAAA] mt-0.5">
                          Autor / Canal:{' '}
                          <a
                            href={
                              watchMeta?.authorUrl ||
                              `https://music.youtube.com/watch?v=${watchVideoId}`
                            }
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-white hover:underline font-medium"
                          >
                            {watchMeta?.authorName || currentTrack.artist}
                          </a>
                        </p>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                      <div className="p-3 rounded-xl bg-[#1c1c1c] border border-white/[0.06]">
                        <div className="text-[#AAAAAA] mb-1">Titular de derechos</div>
                        <div className="text-white font-semibold">
                          © {watchMatchedTrack?.year || '2026'}{' '}
                          {watchMeta?.authorName || currentTrack.artist}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#1c1c1c] border border-white/[0.06]">
                        <div className="text-[#AAAAAA] mb-1">Licencia de reproducción</div>
                        <div className="text-white font-semibold">
                          Licencia estándar de {watchMeta?.providerName || 'YouTube'} / YouTube Music
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#1c1c1c] border border-white/[0.06]">
                        <div className="text-[#AAAAAA] mb-1">Lista asociada</div>
                        <div className="text-white font-semibold">
                          {watchListId.toUpperCase() === 'LM'
                            ? 'LM — Música que me gusta (sincronizada)'
                            : watchListId || 'Reproducción individual'}
                        </div>
                      </div>
                      <div className="p-3 rounded-xl bg-[#1c1c1c] border border-white/[0.06]">
                        <div className="text-[#AAAAAA] mb-1">Catálogo / Género</div>
                        <div className="text-white font-semibold">
                          {watchMatchedTrack
                            ? `${watchMatchedTrack.album} • ${watchMatchedTrack.genre}`
                            : 'YouTube Music Official Audio/Video'}
                        </div>
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl bg-[#181818] border border-white/[0.08] text-xs text-[#CCCCCC] space-y-1.5">
                      <div className="font-bold text-white">Permisos activos del reproductor</div>
                      <p className="text-[#AAAAAA] leading-relaxed">
                        Reproducción oficial embebida autorizada por el propietario en YouTube,
                        pantalla completa, imagen en imagen (PiP), multimedia cifrada, acceso a
                        compartir enlace oficial y gestión en tu biblioteca personal (Me gusta LM,
                        listas de reproducción y cola en tiempo real).
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {watchMatchedTrack?.previewUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            setWatchStageTab('song');
                            void loadAndPlayTrack(watchMatchedTrack);
                          }}
                          className="px-4 py-2 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                        >
                          <Play size={13} className="fill-black" />
                          <span>Escuchar vista previa</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setWatchStageTab('video')}
                        className="px-4 py-2 rounded-full bg-[#292929] hover:bg-[#383838] text-white text-xs font-semibold cursor-pointer"
                      >
                        Volver al vídeo
                      </button>
                      <a
                        href={`https://music.youtube.com/watch?v=${encodeURIComponent(watchVideoId)}${
                          watchListId ? `&list=${encodeURIComponent(watchListId)}` : ''
                        }`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-4 py-2 rounded-full border border-white/[0.14] hover:bg-[#292929] text-white text-xs font-medium inline-flex items-center gap-1.5"
                      >
                        <span>Ver en YouTube Music</span>
                        <ExternalLink size={12} />
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center max-w-[420px] w-full text-center">
                    <div className="w-full max-w-[340px] aspect-square rounded-xl overflow-hidden bg-[#181818] border border-white/[0.1] shadow-[0_24px_60px_rgba(0,0,0,0.85)] mb-5">
                      <ArtworkImg
                        src={
                          useGeneratedCover
                            ? GENERATED_MAIN_ALBUM_COVER
                            : currentTrack.id === INITIAL_FALLBACK_TRACK.id &&
                              watchMatchedTrack?.artworkUrl
                            ? watchMatchedTrack.artworkUrl
                            : currentTrack.artworkUrl || watchMeta?.thumbnailUrl
                        }
                        alt={currentTrack.title}
                        className="w-full h-full"
                      />
                    </div>
                    <h2 className="text-xl font-bold text-white truncate w-full">
                      {currentTrack.id === INITIAL_FALLBACK_TRACK.id && watchMatchedTrack
                        ? watchMatchedTrack.title
                        : currentTrack.title}
                    </h2>
                    <p className="text-sm text-[#AAAAAA] truncate w-full mt-1">
                      {currentTrack.id === INITIAL_FALLBACK_TRACK.id && watchMatchedTrack
                        ? `${watchMatchedTrack.artist} • ${watchMatchedTrack.album}`
                        : `${currentTrack.artist} • ${currentTrack.album}`}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-3 mt-5">
                      <button
                        onClick={() => toggleDislikeTrack(currentTrack)}
                        className={`w-9 h-9 rounded-full bg-[#212121] hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                          isCurrentDisliked ? 'text-white' : 'text-[#AAAAAA] hover:text-white'
                        }`}
                        title="No me gusta"
                      >
                        <ThumbsDown size={16} className={isCurrentDisliked ? 'fill-white' : ''} />
                      </button>
                      <button
                        onClick={handlePrevTrack}
                        className="w-10 h-10 rounded-full bg-[#212121] hover:bg-[#383838] flex items-center justify-center text-white cursor-pointer"
                        title="Anterior"
                      >
                        <SkipBack size={18} className="fill-white" />
                      </button>
                      <button
                        onClick={() => {
                          if (
                            currentTrack.id === INITIAL_FALLBACK_TRACK.id &&
                            watchMatchedTrack?.previewUrl
                          ) {
                            void loadAndPlayTrack(watchMatchedTrack);
                          } else {
                            void togglePlayPause();
                          }
                        }}
                        className="w-12 h-12 rounded-full bg-white hover:bg-white/90 text-black flex items-center justify-center shadow-xl cursor-pointer"
                        title="Reproducir / Pausar"
                      >
                        {isPlaying ? (
                          <Pause size={22} className="fill-black" />
                        ) : (
                          <Play size={22} className="fill-black ml-0.5" />
                        )}
                      </button>
                      <button
                        onClick={handleNextTrack}
                        className="w-10 h-10 rounded-full bg-[#212121] hover:bg-[#383838] flex items-center justify-center text-white cursor-pointer"
                        title="Siguiente"
                      >
                        <SkipForward size={18} className="fill-white" />
                      </button>
                      <button
                        onClick={() =>
                          toggleLikeTrack(
                            currentTrack.id === INITIAL_FALLBACK_TRACK.id && watchMatchedTrack
                              ? watchMatchedTrack
                              : currentTrack
                          )
                        }
                        className={`w-9 h-9 rounded-full bg-[#212121] hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                          isCurrentLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white'
                        }`}
                        title="Me gusta"
                      >
                        <ThumbsUp size={16} className={isCurrentLiked ? 'fill-[#ff4d4d]' : ''} />
                      </button>
                    </div>
                    <div className="flex flex-wrap items-center justify-center gap-2 mt-4">
                      <button
                        onClick={() =>
                          setTrackToSaveToPlaylist(
                            currentTrack.id === INITIAL_FALLBACK_TRACK.id && watchMatchedTrack
                              ? watchMatchedTrack
                              : currentTrack
                          )
                        }
                        className="px-3 py-1.5 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <ListPlus size={13} />
                        <span>Guardar en lista</span>
                      </button>
                      <button
                        onClick={() =>
                          addToQueue(
                            currentTrack.id === INITIAL_FALLBACK_TRACK.id && watchMatchedTrack
                              ? watchMatchedTrack
                              : currentTrack
                          )
                        }
                        className="px-3 py-1.5 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <ListEnd size={13} />
                        <span>Añadir a cola</span>
                      </button>
                      <button
                        onClick={() => setWatchStageTab('rights')}
                        className="px-3 py-1.5 rounded-full bg-[#212121] hover:bg-[#383838] text-xs font-medium text-white flex items-center gap-1.5 cursor-pointer"
                      >
                        <ShieldCheck size={13} />
                        <span>Derechos</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Columna derecha: A CONTINUACIÓN / ME GUSTA (LM) / RECIENTES / SIMILARES */}
              <div className="w-full lg:w-[400px] xl:w-[440px] shrink-0 border-t lg:border-t-0 lg:border-l border-white/[0.1] bg-[#0b0b0b] flex flex-col min-h-0">
                <div className="grid grid-cols-4 border-b border-white/[0.1] text-[11px] font-bold tracking-wider">
                  {[
                    { id: 'upnext' as const, label: 'COLA' },
                    { id: 'liked' as const, label: 'LM • GUSTA' },
                    { id: 'recent' as const, label: 'RECIENTES' },
                    { id: 'similar' as const, label: 'SIMILARES' },
                  ].map((tab) => (
                    <button
                      key={tab.id}
                      onClick={() => setWatchPanelTab(tab.id)}
                      className={`py-3.5 text-center border-b-2 transition-colors cursor-pointer ${
                        watchPanelTab === tab.id
                          ? 'border-white text-white'
                          : 'border-transparent text-[#AAAAAA] hover:text-white'
                      }`}
                    >
                      {tab.label}
                    </button>
                  ))}
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-1">
                  {watchPanelTab === 'upnext' &&
                    (playQueue.length === 0 ? (
                      <p className="text-xs text-[#AAAAAA] text-center py-8">
                        Tu cola está vacía.
                      </p>
                    ) : (
                      playQueue.map((trk, idx) => {
                        const isCurrent = trk.id === currentTrack.id;
                        return (
                          <div
                            key={`watch-q-${trk.id}-${idx}`}
                            onClick={() => {
                              setWatchStageTab('song');
                              loadAndPlayTrack(trk, playQueue);
                            }}
                            className={`flex items-center gap-2.5 p-2 rounded-lg cursor-pointer group ${
                              isCurrent ? 'bg-[#292929]' : 'hover:bg-[#1a1a1a]'
                            }`}
                          >
                            <ArtworkImg
                              src={trk.artworkUrl}
                              alt={trk.title}
                              className="w-11 h-11 rounded shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-white truncate">
                                {trk.title}
                              </div>
                              <div className="text-xs text-[#AAAAAA] truncate">{trk.artist}</div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setTrackToSaveToPlaylist(trk);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                              title="Guardar en lista"
                            >
                              <ListPlus size={14} />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeTrackFromQueue(idx);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                              title="Quitar de la cola"
                            >
                              <X size={14} />
                            </button>
                            <span className="text-xs text-[#AAAAAA] tabular-nums shrink-0">
                              {trk.durationLabel}
                            </span>
                          </div>
                        );
                      })
                    ))}

                  {watchPanelTab === 'liked' &&
                    (!likedPlaylist || likedPlaylist.tracks.length === 0 ? (
                      <div className="text-center py-8 px-4 space-y-3">
                        <p className="text-xs text-[#AAAAAA]">
                          Tu lista LM (Música que me gusta) aún no tiene canciones guardadas.
                        </p>
                        {watchMatchedTrack && (
                          <button
                            type="button"
                            onClick={() => toggleLikeTrack(watchMatchedTrack)}
                            className="px-3.5 py-1.5 rounded-full bg-white text-black text-xs font-bold cursor-pointer hover:bg-white/90"
                          >
                            Guardar "{watchMatchedTrack.title}" en LM
                          </button>
                        )}
                      </div>
                    ) : (
                      likedPlaylist.tracks.map((trk) => {
                        const isCurrent = trk.id === currentTrack.id;
                        return (
                          <div
                            key={`watch-lm-${trk.id}`}
                            onClick={() => {
                              setWatchStageTab('song');
                              void loadAndPlayTrack(trk, likedPlaylist.tracks);
                            }}
                            className={`flex items-center gap-2.5 p-2 rounded-lg cursor-pointer group ${
                              isCurrent ? 'bg-[#292929]' : 'hover:bg-[#1a1a1a]'
                            }`}
                          >
                            <ArtworkImg
                              src={trk.artworkUrl}
                              alt={trk.title}
                              className="w-11 h-11 rounded shrink-0"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-sm font-semibold text-white truncate">
                                {trk.title}
                              </div>
                              <div className="text-xs text-[#AAAAAA] truncate">{trk.artist}</div>
                            </div>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleLikeTrack(trk);
                              }}
                              className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#ff4d4d] cursor-pointer shrink-0"
                              title="Quitar de Me gusta (LM)"
                            >
                              <ThumbsUp size={13} className="fill-[#ff4d4d]" />
                            </button>
                            <span className="text-xs text-[#AAAAAA] tabular-nums shrink-0">
                              {trk.durationLabel}
                            </span>
                          </div>
                        );
                      })
                    ))}

                  {watchPanelTab === 'recent' &&
                    (recentTracks.length === 0 ? (
                      <p className="text-xs text-[#AAAAAA] text-center py-8">
                        Aún no hay reproducciones recientes.
                      </p>
                    ) : (
                      recentTracks.map((trk) => (
                        <div
                          key={`watch-r-${trk.id}`}
                          onClick={() => {
                            setWatchStageTab('song');
                            playFromRecent(trk);
                          }}
                          className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-[#1a1a1a] cursor-pointer group"
                        >
                          <ArtworkImg
                            src={trk.artworkUrl}
                            alt={trk.title}
                            className="w-11 h-11 rounded shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-white truncate">
                              {trk.title}
                            </div>
                            <div className="text-xs text-[#AAAAAA] truncate">{trk.artist}</div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playNext(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                            title="Reproducir siguiente"
                          >
                            <CornerDownRight size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                            title="Guardar en lista"
                          >
                            <ListPlus size={14} />
                          </button>
                          <Play size={15} className="text-[#AAAAAA] shrink-0" />
                        </div>
                      ))
                    ))}

                  {watchPanelTab === 'similar' &&
                    (isLoadingSimilar ? (
                      <div className="space-y-2 p-1">
                        {Array.from({ length: 5 }).map((_, i) => (
                          <div key={i} className="h-12 rounded-lg bg-[#1c1c1c] animate-pulse" />
                        ))}
                      </div>
                    ) : similarTracks.length === 0 ? (
                      <p className="text-xs text-[#AAAAAA] text-center py-8">
                        No se encontraron canciones similares.
                      </p>
                    ) : (
                      similarTracks.map((trk) => (
                        <div
                          key={`watch-s-${trk.id}`}
                          onClick={() => {
                            setWatchStageTab('song');
                            loadAndPlayTrack(trk, similarTracks);
                          }}
                          className="flex items-center gap-2.5 p-2 rounded-lg hover:bg-[#1a1a1a] cursor-pointer group"
                        >
                          <ArtworkImg
                            src={trk.artworkUrl}
                            alt={trk.title}
                            className="w-11 h-11 rounded shrink-0"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-white truncate">
                              {trk.title}
                            </div>
                            <div className="text-xs text-[#AAAAAA] truncate">{trk.artist}</div>
                          </div>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              playNext(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                            title="Reproducir siguiente"
                          >
                            <CornerDownRight size={13} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              addToQueue(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer shrink-0"
                            title="Añadir a la cola"
                          >
                            <ListEnd size={14} />
                          </button>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setTrackToSaveToPlaylist(trk);
                            }}
                            className="w-7 h-7 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer shrink-0"
                            title="Guardar en lista"
                          >
                            <ListPlus size={14} />
                          </button>
                        </div>
                      ))
                    ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== PANEL DESPLEGABLE DERECHO: COLA Y RECIENTES ==================== */}
        <aside
          aria-label="Cola de reproducción y recientes"
          className={`absolute top-0 right-0 bottom-0 w-[340px] max-w-full bg-[#141414] border-l border-white/[0.12] z-30 flex flex-col shadow-[-8px_0_28px_rgba(0,0,0,0.65)] transition-transform duration-200 ${
            drawerOpen ? 'translate-x-0' : 'translate-x-full pointer-events-none'
          }`}
        >
          <div className="flex items-center justify-between px-4 pt-3.5 pb-2 border-b border-white/[0.12]">
            <div className="flex items-center gap-2">
              <button
                onClick={() => setActiveDrawerTab('queue')}
                className={`px-3.5 py-1.5 rounded-full text-[13px] font-bold transition-colors cursor-pointer ${
                  activeDrawerTab === 'queue'
                    ? 'bg-white text-[#030303]'
                    : 'bg-[#292929] text-[#AAAAAA] hover:text-white'
                }`}
              >
                Cola actual
              </button>
              <button
                onClick={() => setActiveDrawerTab('recent')}
                className={`px-3.5 py-1.5 rounded-full text-[13px] font-bold transition-colors cursor-pointer ${
                  activeDrawerTab === 'recent'
                    ? 'bg-white text-[#030303]'
                    : 'bg-[#292929] text-[#AAAAAA] hover:text-white'
                }`}
              >
                Recientes
              </button>
            </div>
            <button
              onClick={() => setDrawerOpen(false)}
              className="w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center text-white cursor-pointer"
              title="Cerrar panel"
              aria-label="Cerrar panel"
            >
              <X size={18} />
            </button>
          </div>

          <div className="flex items-center justify-between px-4 py-2.5 text-xs text-[#AAAAAA] border-b border-white/[0.06]">
            <span>
              {activeDrawerTab === 'queue'
                ? `${playQueue.length} ${playQueue.length === 1 ? 'canción en cola' : 'canciones en cola'}`
                : `${recentTracks.length} ${recentTracks.length === 1 ? 'canción reciente' : 'canciones recientes'}`}
            </span>
            <div className="flex items-center gap-2.5">
              {activeDrawerTab === 'queue' && (
                <button
                  type="button"
                  onClick={() => localFilesInputRef.current?.click()}
                  className="text-xs text-sky-400 hover:text-sky-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                  title="Añadir archivos de audio locales a la cola"
                >
                  <Upload size={12} />
                  <span>Subir</span>
                </button>
              )}
              <button
                onClick={handleClearDrawer}
                className="text-xs text-[#AAAAAA] hover:text-white underline cursor-pointer"
              >
                Limpiar
              </button>
            </div>
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2.5 space-y-1.5">
            {activeDrawerTab === 'queue' ? (
              playQueue.length === 0 ? (
                <div className="text-center text-[#AAAAAA] text-[13px] py-9 px-4 leading-relaxed">
                  Tu cola está vacía.
                  <br />
                  Haz clic en cualquier canción o álbum para cargarla.
                </div>
              ) : (
                playQueue.map((trk, idx) => {
                  const isCurrent = trk.id === currentTrack.id;
                  return (
                    <div
                      key={`${trk.id}-${idx}`}
                      draggable={playQueue.length > 1}
                      onDragStart={(e) => {
                        if (playQueue.length <= 1) return;
                        setDraggedQueueIdx(idx);
                        e.dataTransfer.effectAllowed = 'move';
                        e.dataTransfer.setData('text/plain', String(idx));
                      }}
                      onDragOver={(e) => {
                        if (draggedQueueIdx === null) return;
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        if (dragOverQueueIdx !== idx) setDragOverQueueIdx(idx);
                      }}
                      onDragLeave={() => {
                        if (dragOverQueueIdx === idx) setDragOverQueueIdx(null);
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        const fromIdx =
                          draggedQueueIdx !== null
                            ? draggedQueueIdx
                            : Number(e.dataTransfer.getData('text/plain'));
                        if (Number.isInteger(fromIdx) && fromIdx !== idx) {
                          reorderQueueItem(fromIdx, idx);
                        }
                        setDraggedQueueIdx(null);
                        setDragOverQueueIdx(null);
                      }}
                      onDragEnd={() => {
                        setDraggedQueueIdx(null);
                        setDragOverQueueIdx(null);
                      }}
                      onClick={() => loadAndPlayTrack(trk, playQueue)}
                      className={`flex items-center gap-2 px-2 py-2 rounded-lg cursor-pointer transition-all group ${
                        isCurrent
                          ? 'bg-[#FF0000]/15 border border-[#FF0000]/35'
                          : 'hover:bg-[#292929]'
                      } ${
                        draggedQueueIdx === idx ? 'opacity-45' : ''
                      } ${
                        dragOverQueueIdx === idx && draggedQueueIdx !== idx
                          ? 'ring-2 ring-[#FF0000]/80 bg-[#FF0000]/10'
                          : ''
                      }`}
                    >
                      {playQueue.length > 1 && (
                        <GripVertical
                          size={14}
                          className="text-[#666666] group-hover:text-[#CCCCCC] cursor-grab active:cursor-grabbing shrink-0"
                          aria-hidden="true"
                        />
                      )}
                      <ArtworkImg
                        src={trk.artworkUrl}
                        alt={trk.title}
                        className="w-11 h-11 rounded shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-bold text-white truncate">
                          {isCurrent ? '▶ ' : ''}
                          {trk.title}
                        </div>
                        <div className="text-xs text-[#AAAAAA] truncate mt-0.5">{trk.artist}</div>
                      </div>
                      <div className="flex items-center gap-0.5 shrink-0">
                        <button
                          type="button"
                          disabled={idx === 0}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveQueueItem(idx, -1);
                          }}
                          className="w-6 h-6 rounded-full hover:bg-[#383838] disabled:opacity-25 flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                          title="Subir en la cola"
                        >
                          <ArrowUp size={13} />
                        </button>
                        <button
                          type="button"
                          disabled={idx === playQueue.length - 1}
                          onClick={(e) => {
                            e.stopPropagation();
                            moveQueueItem(idx, 1);
                          }}
                          className="w-6 h-6 rounded-full hover:bg-[#383838] disabled:opacity-25 flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                          title="Bajar en la cola"
                        >
                          <ArrowDown size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setTrackToSaveToPlaylist(trk);
                          }}
                          className="w-6 h-6 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                          title="Guardar en lista"
                        >
                          <ListPlus size={13} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeTrackFromQueue(idx);
                          }}
                          className="w-6 h-6 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white shrink-0 cursor-pointer"
                          title="Quitar de la cola"
                          aria-label="Quitar de la cola"
                        >
                          <X size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )
            ) : recentTracks.length === 0 ? (
              <div className="text-center text-[#AAAAAA] text-[13px] py-9 px-4">
                Aún no has reproducido canciones.
              </div>
            ) : (
              recentTracks.map((trk) => {
                const isCurrent = trk.id === currentTrack.id;
                const isLiked = Boolean(likedPlaylist?.tracks.some((t) => t.id === trk.id));
                return (
                  <div
                    key={`recent-${trk.id}`}
                    onClick={() => playFromRecent(trk)}
                    className={`flex items-center gap-2.5 px-2.5 py-2 rounded-lg cursor-pointer transition-colors group ${
                      isCurrent
                        ? 'bg-[#FF0000]/15 border border-[#FF0000]/35'
                        : 'hover:bg-[#292929]'
                    }`}
                  >
                    <ArtworkImg
                      src={trk.artworkUrl}
                      alt={trk.title}
                      className="w-11 h-11 rounded shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-bold text-white truncate">{trk.title}</div>
                      <div className="text-xs text-[#AAAAAA] truncate mt-0.5">
                        {trk.artist} • {trk.album}
                      </div>
                    </div>
                    <div className="flex items-center gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleLikeTrack(trk);
                        }}
                        className={`w-6 h-6 rounded-full hover:bg-[#383838] flex items-center justify-center cursor-pointer ${
                          isLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100'
                        }`}
                        title="Me gusta"
                      >
                        <ThumbsUp size={12} className={isLiked ? 'fill-[#ff4d4d]' : ''} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          addToQueue(trk);
                        }}
                        className="w-6 h-6 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                        title="Añadir a la cola"
                      >
                        <ListEnd size={13} />
                      </button>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setTrackToSaveToPlaylist(trk);
                        }}
                        className="w-6 h-6 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white opacity-0 group-hover:opacity-100 cursor-pointer"
                        title="Guardar en lista"
                      >
                        <ListPlus size={13} />
                      </button>
                      <Play size={15} className="text-[#AAAAAA] shrink-0 ml-0.5" />
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>
      </div>

      {/* ==================== MINI CARÁTULA FLOTANTE (PICTURE-IN-PICTURE) ==================== */}
      {showPip && (
        <div
          className={`absolute bottom-[84px] w-[150px] bg-[#141414] border border-white/[0.14] rounded-lg shadow-[0_8px_24px_rgba(0,0,0,0.75)] overflow-hidden z-30 group transition-all duration-200 ${
            drawerOpen ? 'right-[356px]' : 'right-4'
          }`}
        >
          <div className="relative aspect-square w-full bg-[#141414]">
            <ArtworkImg
              src={useGeneratedCover ? GENERATED_MAIN_ALBUM_COVER : currentTrack.artworkUrl}
              alt={currentTrack.title}
              className="w-full h-full"
            />

            <div className="absolute inset-0 bg-black/35 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
              <button
                onClick={togglePlayPause}
                className="w-9 h-9 rounded-full bg-black/80 hover:bg-[#FF0000] text-white flex items-center justify-center cursor-pointer transition-colors"
                aria-label={isPlaying ? 'Pausar' : 'Reproducir'}
              >
                {isPlaying ? (
                  <Pause size={16} className="fill-white" />
                ) : (
                  <Play size={16} className="fill-white ml-0.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setUseGeneratedCover((prev) => !prev)}
                className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                title={useGeneratedCover ? 'Ver carátula original del álbum' : 'Usar carátula generada'}
                aria-label={useGeneratedCover ? 'Ver carátula original del álbum' : 'Usar carátula generada'}
              >
                <Sparkles size={13} className={useGeneratedCover ? 'text-sky-300' : 'text-[#AAAAAA]'} />
              </button>
              <button
                onClick={() => setShowPip(false)}
                className="w-7 h-7 rounded-full bg-black/75 hover:bg-black text-white flex items-center justify-center cursor-pointer"
                title="Ocultar carátula flotante"
                aria-label="Minimizar"
              >
                <Minimize2 size={13} />
              </button>
            </div>

            {isPlaying && (
              <div className="absolute bottom-2 left-2 flex items-end gap-0.5 h-3 px-1.5 py-0.5 rounded bg-black/70">
                <span className="w-0.5 h-full bg-[#FF0000] animate-pulse" />
                <span className="w-0.5 h-2/3 bg-[#FF0000] animate-pulse" />
                <span className="w-0.5 h-4/5 bg-[#FF0000] animate-pulse" />
              </div>
            )}
          </div>
          <div className="px-2.5 py-1.5 bg-[#181818] border-t border-white/[0.08]">
            <div className="text-[11px] font-semibold text-white truncate">
              {currentTrack.title}
            </div>
            <div className="text-[10px] text-[#AAAAAA] truncate">{currentTrack.artist}</div>
          </div>
        </div>
      )}

      {/* ==================== BARRA DE NAVEGACIÓN MÓVIL (< md) ==================== */}
      <nav
        aria-label="Navegación móvil"
        className="md:hidden h-12 shrink-0 bg-[#121212] border-t border-white/[0.08] grid grid-cols-4 items-center px-1 z-30"
      >
        {(
          [
            { id: 'inicio' as const, label: 'Inicio', icon: Home },
            { id: 'explorar' as const, label: 'Explorar', icon: Compass },
            { id: 'sonicpulse' as const, label: 'Estudio', icon: AudioWaveform },
            { id: 'biblioteca' as const, label: 'Biblioteca', icon: Library },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id && !selectedPlaylistId;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setActiveNav(item.id);
                setSelectedPlaylistId(null);
                setSidebarOpen(false);
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-1 rounded-lg transition-colors cursor-pointer ${
                active ? 'text-white font-semibold' : 'text-[#AAAAAA] hover:text-white'
              }`}
            >
              <Icon size={17} strokeWidth={active ? 2.25 : 1.75} />
              <span className="text-[10px] leading-none">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* ==================== D. REPRODUCTOR INFERIOR FIJO CON AUDIO REAL (72px) ==================== */}
      <footer className="h-[68px] sm:h-[72px] shrink-0 bg-[#212121] border-t border-white/[0.08] px-2.5 sm:px-4 grid grid-cols-[auto_1fr_auto] md:grid-cols-[1fr_minmax(0,1.35fr)_1fr] items-center gap-2 sm:gap-3 relative z-40">
        {/* Barra de progreso roja (#FF0000) sincronizada y clickable/arrastrable con tooltip de tiempo */}
        <div
          ref={progressBarRef}
          onMouseDown={(e) => {
            setIsSeeking(true);
            seekAtClientX(e.clientX);
          }}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
            setHoverSeekPercent(ratio * 100);
            setHoverSeekTime(ratio * audioDuration);
          }}
          onMouseLeave={() => {
            setHoverSeekPercent(null);
            setHoverSeekTime(null);
          }}
          className="absolute -top-[4px] left-0 right-0 h-[8px] cursor-pointer group flex items-center"
          title="Adelantar o retroceder"
        >
          {hoverSeekPercent !== null && hoverSeekTime !== null && (
            <div
              className="absolute -top-7 -translate-x-1/2 px-1.5 py-0.5 rounded bg-[#141414] border border-white/15 text-[10px] font-semibold text-white tabular-nums pointer-events-none shadow-lg"
              style={{ left: `${hoverSeekPercent}%` }}
            >
              {formatTime(hoverSeekTime)}
            </div>
          )}
          <div className="w-full h-[2px] group-hover:h-[4px] bg-white/20 transition-all relative">
            <div
              className="h-full bg-[#FF0000] relative"
              style={{ width: `${progressPercent}%` }}
            >
              <span className="absolute right-0 top-1/2 -translate-y-1/2 translate-x-1/2 w-3 h-3 rounded-full bg-[#FF0000] opacity-0 group-hover:opacity-100 shadow-md transition-opacity" />
            </div>
          </div>
        </div>

        {/* Izquierda: Controles reales + Contador sincronizado */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0 justify-self-start">
          <button
            onClick={handlePrevTrack}
            className="w-9 h-9 rounded-full hover:bg-[#383838] flex items-center justify-center text-white transition-colors cursor-pointer"
            title="Anterior"
            aria-label="Anterior"
          >
            <SkipBack size={18} className="fill-white" />
          </button>

          <button
            onClick={togglePlayPause}
            disabled={isResolvingTrack}
            className="w-10 h-10 rounded-full hover:bg-[#383838] flex items-center justify-center text-white transition-colors cursor-pointer disabled:opacity-60"
            title="Reproducir / Pausar (Espacio)"
            aria-label="Reproducir / Pausar"
          >
            {isResolvingTrack ? (
              <Loader2 size={20} className="animate-spin text-white" />
            ) : isPlaying ? (
              <Pause size={24} className="fill-white" />
            ) : (
              <Play size={24} className="fill-white ml-0.5" />
            )}
          </button>

          <button
            onClick={handleNextTrack}
            className="w-9 h-9 rounded-full hover:bg-[#383838] flex items-center justify-center text-white transition-colors cursor-pointer"
            title="Siguiente"
            aria-label="Siguiente"
          >
            <SkipForward size={18} className="fill-white" />
          </button>

          <span className="text-xs text-[#AAAAAA] tabular-nums ml-1 hidden sm:inline">
            {formatTime(audioCurrentTime)} / {formatTime(audioDuration)}
          </span>
        </div>

        {/* Centro: Miniatura + Título + Artista/Álbum + No me gusta / Me gusta / Más */}
        <div className="flex items-center justify-center gap-3 min-w-0 w-full max-w-[480px] justify-self-center">
          <button
            type="button"
            onClick={() => setShowPip((p) => !p)}
            className="relative w-[46px] h-[46px] rounded overflow-hidden shrink-0 bg-[#141414] cursor-pointer group"
            title="Mostrar/ocultar carátula flotante"
          >
            <ArtworkImg
              src={useGeneratedCover ? GENERATED_MAIN_ALBUM_COVER : currentTrack.artworkUrl}
              alt={currentTrack.title}
              className="w-full h-full"
            />
            {isPlaying && (
              <div className="absolute inset-0 bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity">
                <AudioWaveBadge />
              </div>
            )}
          </button>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold text-white truncate">{currentTrack.title}</span>
              {currentTrack.explicit && <ExplicitBadge />}
            </div>
            <div className="text-xs text-[#AAAAAA] truncate">
              <button
                type="button"
                onClick={() => {
                  if (currentTrack.id === INITIAL_FALLBACK_TRACK.id) return;
                  setSearchInput(currentTrack.artist);
                  executeItunesFilter(`Búsqueda: "${currentTrack.artist}"`, currentTrack.artist);
                }}
                className="hover:text-white hover:underline cursor-pointer"
              >
                {currentTrack.artist}
              </button>{' '}
              • {currentTrack.album}
            </div>
          </div>

          <div className="flex items-center gap-0.5 shrink-0 relative">
            <button
              onClick={() => toggleDislikeTrack(currentTrack)}
              className={`hidden sm:flex w-8 h-8 rounded-full hover:bg-[#383838] items-center justify-center transition-colors cursor-pointer ${
                isCurrentDisliked ? 'text-white' : 'text-[#AAAAAA]'
              }`}
              title="No me gusta"
              aria-label="No me gusta"
            >
              <ThumbsDown size={17} className={isCurrentDisliked ? 'fill-white' : ''} />
            </button>

            <button
              onClick={() => toggleLikeTrack(currentTrack)}
              className={`w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center transition-colors cursor-pointer ${
                isCurrentLiked ? 'text-[#ff4d4d]' : 'text-[#AAAAAA]'
              }`}
              title="Me gusta"
              aria-label="Me gusta"
            >
              <ThumbsUp size={17} className={isCurrentLiked ? 'fill-[#ff4d4d]' : ''} />
            </button>

            <button
              onClick={() => {
                if (currentTrack.id === INITIAL_FALLBACK_TRACK.id) {
                  showToast('Reproduce o selecciona una canción primero');
                  return;
                }
                setTrackToSaveToPlaylist(currentTrack);
              }}
              className={`relative w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center transition-colors cursor-pointer ${
                playlists.some(
                  (pl) => pl.id !== 'pl-liked' && pl.tracks.some((t) => t.id === currentTrack.id)
                )
                  ? 'text-emerald-400'
                  : 'text-[#AAAAAA] hover:text-white'
              }`}
              title="Añadir canción actual a una lista o crear nueva lista"
              aria-label="Guardar en lista"
            >
              <ListPlus size={18} />
            </button>

            <button
              onClick={() => setShowMoreMenu((p) => !p)}
              className="w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white transition-colors cursor-pointer"
              title="Más opciones"
              aria-label="Opciones"
            >
              <MoreVertical size={17} />
            </button>

            {showMoreMenu && (
              <div className="absolute bottom-11 right-0 w-60 bg-[#292929] border border-white/15 rounded-lg shadow-2xl py-1.5 z-50 text-xs">
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    playNext(currentTrack);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <CornerDownRight size={14} />
                  <span>Reproducir siguiente</span>
                </button>
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    addToQueue(currentTrack);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <ListEnd size={14} />
                  <span>Añadir al final de la cola</span>
                </button>
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    setTrackToSaveToPlaylist(currentTrack);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <ListPlus size={14} />
                  <span>Guardar en una lista</span>
                </button>
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    setWatchStageTab('song');
                    setWatchOpen(true);
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <Film size={14} />
                  <span>Abrir vista Watch / Mix</span>
                </button>
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    setWatchOpen(false);
                    setSearchInput(currentTrack.artist);
                    executeItunesFilter(
                      `Búsqueda: "${currentTrack.artist}"`,
                      currentTrack.artist
                    );
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <Search size={14} />
                  <span className="truncate">Buscar más de {currentTrack.artist}</span>
                </button>
                <div className="my-1 border-t border-white/10" />
                <button
                  onClick={() => {
                    setShowMoreMenu(false);
                    copyTrackInfo(
                      `${currentTrack.title} — ${currentTrack.artist}`,
                      'Canción copiada al portapapeles'
                    );
                  }}
                  className="w-full text-left px-3.5 py-2 hover:bg-[#383838] text-white cursor-pointer flex items-center gap-2.5"
                >
                  <Copy size={14} />
                  <span>Copiar título y artista</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Derecha: Volumen + Repetir + Aleatorio + Cola + Mostrar/Ocultar carátula flotante */}
        <div className="flex items-center gap-1 shrink-0 justify-self-end">
          <div className="hidden sm:flex items-center gap-1.5 mr-1">
            <button
              onClick={() => setIsMuted((m) => !m)}
              className="w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white transition-colors cursor-pointer"
              title={isMuted ? 'Activar sonido (M)' : 'Silenciar (M)'}
              aria-label="Volumen"
            >
              {isMuted || volume === 0 ? (
                <VolumeX size={18} />
              ) : volume < 50 ? (
                <Volume1 size={18} />
              ) : (
                <Volume2 size={18} />
              )}
            </button>
            <input
              type="range"
              min={0}
              max={100}
              value={isMuted ? 0 : volume}
              onChange={(e) => {
                setIsMuted(false);
                setVolume(Number(e.target.value));
              }}
              style={{
                background: `linear-gradient(to right, #ffffff ${isMuted ? 0 : volume}%, rgba(255,255,255,0.22) ${isMuted ? 0 : volume}%)`,
              }}
              className="w-[80px] accent-white h-1 rounded-lg cursor-pointer appearance-none"
              title={`Volumen: ${isMuted ? 0 : volume}%`}
              aria-label="Volumen"
            />
          </div>

          <button
            onClick={() => setIsRepeat((r) => !r)}
            className={`hidden sm:flex w-8 h-8 rounded-full hover:bg-[#383838] items-center justify-center transition-colors cursor-pointer ${
              isRepeat ? 'text-[#ff4d4d]' : 'text-[#AAAAAA]'
            }`}
            title="Repetir pista"
            aria-label="Repetir"
          >
            <Repeat size={18} />
          </button>

          <button
            onClick={() => setIsShuffle((s) => !s)}
            className={`hidden sm:flex w-8 h-8 rounded-full hover:bg-[#383838] items-center justify-center transition-colors cursor-pointer ${
              isShuffle ? 'text-[#ff4d4d]' : 'text-[#AAAAAA]'
            }`}
            title="Reproducción aleatoria"
            aria-label="Aleatorio"
          >
            <Shuffle size={17} />
          </button>

          {/* Temporizador de apagado (Sleep Timer) + Transición suave + Presets EQ rápidos */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setSleepTimerOpen((o) => !o)}
              className={`h-8 px-1.5 sm:px-2 rounded-full flex items-center gap-1 transition-colors cursor-pointer ${
                sleepMode !== 'off' || sleepTimerOpen
                  ? 'bg-indigo-500/25 text-indigo-300'
                  : 'hover:bg-[#383838] text-[#AAAAAA] hover:text-white'
              }`}
              title="Temporizador de apagado, transición suave y presets de audio"
              aria-label="Temporizador y ajustes de audio"
              aria-expanded={sleepTimerOpen}
            >
              <Moon size={16} />
              {sleepMode === 'countdown' && (
                <span className="text-[10px] font-mono font-bold tabular-nums hidden sm:inline">
                  {formatClockMMSS(sleepRemainingSec)}
                </span>
              )}
              {sleepMode === 'end-of-track' && (
                <span className="text-[10px] font-bold hidden sm:inline">Fin</span>
              )}
            </button>

            {sleepTimerOpen && (
              <div
                role="dialog"
                aria-label="Temporizador y presets de audio"
                className="fixed sm:absolute bottom-[124px] sm:bottom-11 right-2.5 sm:right-0 w-[min(92vw,270px)] bg-[#1c1c22] border border-white/[0.14] rounded-xl shadow-2xl p-3 z-50 text-xs space-y-3"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <div className="flex items-center gap-1.5 font-bold text-white">
                    <Moon size={14} className="text-indigo-400" />
                    <span>Temporizador de apagado</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSleepTimerOpen(false)}
                    aria-label="Cerrar temporizador"
                    className="p-1 rounded-md hover:bg-white/10 text-[#AAAAAA] hover:text-white cursor-pointer"
                  >
                    <X size={13} />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-1.5">
                  {[5, 15, 30, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => startSleepCountdown(mins)}
                      className="py-1.5 rounded-lg bg-[#292932] hover:bg-indigo-500/30 border border-white/[0.08] text-white font-semibold cursor-pointer transition-colors"
                    >
                      {mins} min
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={setSleepEndOfTrack}
                    className={`col-span-2 py-1.5 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      sleepMode === 'end-of-track'
                        ? 'bg-indigo-500/30 border-indigo-400/50 text-indigo-100'
                        : 'bg-[#292932] hover:bg-indigo-500/30 border-white/[0.08] text-white'
                    }`}
                  >
                    Fin de pista
                  </button>
                </div>

                {sleepMode !== 'off' && (
                  <button
                    type="button"
                    onClick={cancelSleepTimer}
                    className="w-full py-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-200 font-semibold cursor-pointer transition-colors"
                  >
                    Desactivar ({sleepMode === 'end-of-track' ? 'Fin de pista' : formatClockMMSS(sleepRemainingSec)})
                  </button>
                )}

                <label className="flex items-center justify-between gap-2 pt-2 border-t border-white/[0.08] cursor-pointer">
                  <span className="text-[#CCCCCC] font-medium">Transición suave (fade)</span>
                  <input
                    type="checkbox"
                    checked={smoothFadeEnabled}
                    onChange={(e) => setSmoothFadeEnabled(e.target.checked)}
                    className="w-4 h-4 accent-indigo-500 cursor-pointer"
                  />
                </label>

                <div className="pt-2 border-t border-white/[0.08] space-y-1.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold text-[#AAAAAA]">Presets EQ rápidos</span>
                    <button
                      type="button"
                      onClick={() => setEqEnabled((prev) => !prev)}
                      className={`text-[10px] font-bold cursor-pointer ${
                        eqEnabled ? 'text-emerald-400' : 'text-[#888888]'
                      }`}
                    >
                      {eqEnabled ? 'EQ Activo' : 'EQ Bypass'}
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {EQ_PRESETS.map((preset) => {
                      const active = preset.gains.every(
                        (g, idx) => Math.abs(g - (eqGains[idx] ?? 0)) < 0.05
                      );
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => {
                            setEqEnabled(true);
                            setEqGains([...preset.gains]);
                            showToast(`EQ: ${preset.label}`);
                          }}
                          className={`px-2 py-1 rounded-md text-[10px] font-semibold border cursor-pointer transition-colors ${
                            active && eqEnabled
                              ? 'bg-indigo-500/30 border-indigo-400/50 text-indigo-100'
                              : 'bg-[#292932] border-white/[0.08] text-[#CCCCCC] hover:text-white'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setEqPanelOpen((o) => !o)}
            className={`hidden sm:flex h-8 px-2 rounded-full items-center gap-1.5 transition-colors cursor-pointer ${
              eqPanelOpen
                ? 'bg-[#383838] text-white'
                : 'hover:bg-[#383838] text-[#AAAAAA] hover:text-white'
            }`}
            title="Abrir/cerrar ecualizador visual Web Audio"
            aria-label="Abrir o cerrar ecualizador visual"
            aria-pressed={eqPanelOpen}
          >
            <MiniPlayerBars
              getAnalyser={getActiveAnalyser}
              isActive={isPlaying || isSynthPlaying || isSonicPulseActive}
            />
            <Sliders size={16} />
          </button>

          <button
            onClick={() => setDrawerOpen((o) => !o)}
            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
              drawerOpen ? 'bg-[#383838] text-white' : 'hover:bg-[#383838] text-[#AAAAAA] hover:text-white'
            }`}
            title="Abrir/cerrar cola y recientes"
            aria-label="Abrir o cerrar cola y recientes"
          >
            <ListMusic size={18} />
          </button>

          <button
            onClick={() => setShowPip((p) => !p)}
            className="hidden md:flex w-8 h-8 rounded-full hover:bg-[#383838] items-center justify-center text-white transition-colors cursor-pointer"
            title="Mostrar/ocultar carátula flotante"
            aria-label="Mostrar/ocultar carátula flotante"
          >
            {showPip ? <ChevronDown size={20} /> : <ChevronUp size={20} />}
          </button>
        </div>
      </footer>

      {/* ==================== MODAL "+ NUEVA LISTA" ==================== */}
      {isPlaylistModalOpen && (
        <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <form
            onSubmit={handleCreatePlaylist}
            className="w-full max-w-[380px] bg-[#212121] border border-white/[0.12] rounded-xl p-5 shadow-2xl"
          >
            <div className="flex items-center justify-between mb-3.5">
              <h3 className="text-lg font-bold text-white">Nueva lista de reproducción</h3>
              <button
                type="button"
                onClick={() => setIsPlaylistModalOpen(false)}
                className="w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#AAAAAA] mb-1">
                  Nombre de la lista
                </label>
                <input
                  type="text"
                  required
                  autoFocus
                  value={newPlaylistTitle}
                  onChange={(e) => setNewPlaylistTitle(e.target.value)}
                  placeholder="Nombre de la lista (ej. RKT & Chill)"
                  className="w-full h-10 px-3 rounded-md bg-[#121212] border border-white/[0.12] text-sm text-white placeholder-[#777777] focus:outline-none focus:border-white/40"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-[#AAAAAA] mb-1">
                  Creador
                </label>
                <input
                  type="text"
                  value={newPlaylistCreator}
                  onChange={(e) => setNewPlaylistCreator(e.target.value)}
                  placeholder="Tu nombre"
                  className="w-full h-10 px-3 rounded-md bg-[#121212] border border-white/[0.12] text-sm text-white placeholder-[#777777] focus:outline-none focus:border-white/40"
                />
              </div>

              {(trackToSaveToPlaylist || currentTrack.id !== INITIAL_FALLBACK_TRACK.id) && (
                <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#161616] border border-white/[0.08] cursor-pointer hover:border-white/20 transition-colors">
                  <input
                    type="checkbox"
                    checked={Boolean(trackToSaveToPlaylist) || includeCurrentOnCreate}
                    disabled={Boolean(trackToSaveToPlaylist)}
                    onChange={(e) => setIncludeCurrentOnCreate(e.target.checked)}
                    className="accent-[#FF0000] w-4 h-4 rounded shrink-0 cursor-pointer"
                  />
                  <ArtworkImg
                    src={(trackToSaveToPlaylist || currentTrack).artworkUrl}
                    alt={(trackToSaveToPlaylist || currentTrack).title}
                    className="w-8 h-8 rounded shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-semibold text-white">
                      {trackToSaveToPlaylist
                        ? 'Se añadirá automáticamente:'
                        : 'Añadir canción actual del reproductor:'}
                    </div>
                    <div className="text-[11px] text-[#AAAAAA] truncate">
                      {(trackToSaveToPlaylist || currentTrack).title} —{' '}
                      {(trackToSaveToPlaylist || currentTrack).artist}
                    </div>
                  </div>
                </label>
              )}
            </div>

            <div className="flex items-center justify-end gap-2.5 mt-5">
              <button
                type="button"
                onClick={() => setIsPlaylistModalOpen(false)}
                className="px-4 py-2 rounded-full text-xs font-medium text-[#AAAAAA] hover:text-white cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold cursor-pointer"
              >
                Crear lista
              </button>
            </div>
          </form>
        </div>
      )}

      {/* ==================== MODAL GUARDAR EN LISTA ==================== */}
      {trackToSaveToPlaylist && !isPlaylistModalOpen && (
        <div className="absolute inset-0 bg-black/75 backdrop-blur-xs flex items-center justify-center z-50 p-4">
          <div className="w-full max-w-sm bg-[#212121] border border-white/[0.12] rounded-xl p-5 shadow-2xl">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-base font-bold text-white">Guardar en una lista</h3>
              <button
                onClick={() => setTrackToSaveToPlaylist(null)}
                className="w-8 h-8 rounded-full hover:bg-[#383838] flex items-center justify-center text-[#AAAAAA] hover:text-white cursor-pointer"
              >
                <X size={18} />
              </button>
            </div>

            <div className="flex items-center gap-2.5 p-2 rounded-lg bg-[#181818] border border-white/[0.06] mb-3">
              <ArtworkImg
                src={trackToSaveToPlaylist.artworkUrl}
                alt={trackToSaveToPlaylist.title}
                className="w-9 h-9 rounded shrink-0"
              />
              <div className="min-w-0 flex-1">
                <div className="text-xs font-bold text-white truncate">
                  {trackToSaveToPlaylist.title}
                </div>
                <div className="text-[11px] text-[#AAAAAA] truncate">
                  {trackToSaveToPlaylist.artist}
                </div>
              </div>
            </div>

            <div className="max-h-56 overflow-y-auto space-y-1.5 mb-4">
              {playlists.map((pl) => {
                const exists = pl.tracks.some((t) => t.id === trackToSaveToPlaylist.id);
                return (
                  <button
                    key={pl.id}
                    onClick={() => toggleTrackInPlaylist(pl.id, trackToSaveToPlaylist)}
                    className={`w-full text-left px-3 py-2.5 rounded-lg flex items-center justify-between text-xs cursor-pointer transition-colors ${
                      exists
                        ? 'bg-[#292929] text-white border border-emerald-500/30'
                        : 'bg-[#181818] hover:bg-[#292929] text-white border border-transparent'
                    }`}
                  >
                    <span className="truncate font-medium">
                      {pl.title} ({pl.tracks.length})
                    </span>
                    <span
                      className={`shrink-0 ml-2 font-semibold ${
                        exists ? 'text-emerald-400' : 'text-[#AAAAAA]'
                      }`}
                    >
                      {exists ? 'Guardada ✓' : 'Agregar +'}
                    </span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={() => {
                  setIncludeCurrentOnCreate(true);
                  setIsPlaylistModalOpen(true);
                }}
                className="flex-1 h-9 rounded-full bg-white text-black hover:bg-white/90 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus size={15} />
                <span>Crear nueva lista</span>
              </button>
              <button
                onClick={() => setTrackToSaveToPlaylist(null)}
                className="px-4 h-9 rounded-full bg-[#292929] hover:bg-[#383838] text-xs font-semibold text-white cursor-pointer"
              >
                Listo
              </button>
            </div>
          </div>
        </div>
      )}

      <EqualizerPanel
        open={eqPanelOpen}
        onClose={() => setEqPanelOpen(false)}
        gains={eqGains}
        enabled={eqEnabled}
        onChangeBand={handleChangeEqBand}
        onSelectPreset={(nextGains) => setEqGains(nextGains)}
        onToggleEnabled={() => setEqEnabled((prev) => !prev)}
        onReset={handleResetEq}
        getAnalyser={getActiveAnalyser}
        isActive={isPlaying || isSynthPlaying || isSonicPulseActive}
        visualizerSettings={vizSettings}
        onChangeVisualizerSettings={handleChangeVisualizerSettings}
        activeSourceLabel={
          isSonicPulseActive && sonicPulseLabel
            ? `SonicPulse EQ: ${sonicPulseLabel}`
            : isSynthPlaying
            ? `Estudio Web Audio: ${synthTrackTitle}`
            : isPlaying
            ? `${currentTrack.title} • ${currentTrack.artist}`
            : 'Sin reproducción activa'
        }
      />

      <AccessibilitySyncModal
        open={accessibilityModalOpen}
        onClose={() => setAccessibilityModalOpen(false)}
        settings={accessibilitySettings}
        onChangeSetting={handleChangeAccessibilitySetting}
        onResetDefaults={handleResetAccessibilityDefaults}
        isSignedIn={Boolean(authReady && user && user.emailVerified)}
        userEmail={user?.email}
        isSyncing={isSyncingAccessibility}
        lastSyncedLabel={accessibilityLastSyncedLabel}
        onSyncNow={handleSyncAccessibilityNow}
        onSignIn={handleGoogleSignIn}
        isSigningIn={isSigningIn}
      />

      {accessibilitySettings.screenReaderHints && (
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {liveAnnouncement}
        </div>
      )}

      {/* ==================== TOAST FLOTANTE DISCRETO ==================== */}
      {toastMessage && (
        <div className="absolute bottom-[128px] md:bottom-[86px] left-4 md:left-6 bg-[#292929] border border-white/15 text-white text-xs font-medium px-3.5 py-2 rounded-lg shadow-xl flex items-center gap-2 z-50 max-w-[calc(100vw-2rem)]">
          <Check size={14} className="text-emerald-400 shrink-0" />
          <span className="truncate">{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
