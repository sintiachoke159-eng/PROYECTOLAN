import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpDown,
  Download,
  FileAudio,
  GitCompareArrows,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  LocateFixed,
  Lock,
  Magnet,
  Maximize2,
  Pause,
  Play,
  Plus,
  Redo2,
  RefreshCw,
  RotateCcw,
  Save,
  Settings2,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Undo2,
  Unlock,
  Upload,
} from 'lucide-react';
import {
  AutomixEditor,
  type AutomixToolbarActionId,
  type AutomixToolbarBridge,
  type AutomixToolbarState,
} from '../components/AutomixEditor';
import { CoverArt } from '../components/CoverArt';
import { D3SpectrumAnalyzer } from '../components/D3SpectrumAnalyzer';
import { MediaCard } from '../components/MediaCard';
import { RemixFolderCard } from '../components/RemixFolderCard';
import { GlobalSearchForm, TopBarControls } from '../components/TopBar';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlaybackProgress } from '../context/PlaybackProgressContext';
import { usePlayer } from '../context/PlayerContext';
import { MOOD_DEFINITIONS, resolveTrackFeatures } from '../services/musicAnalysis';
import { spotifyApi } from '../services/spotifyClient';
import type {
  MoodId,
  SpotifyAlbumSimplified,
  SpotifyArtist,
  SpotifyPlayHistoryItem,
  SpotifyTrack,
} from '../types/spotify';

interface HomePageProps {
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onOpenMobileMenu?: () => void;
}

const HERO_HEIGHT_KEY = 'drck_home_hero_height_v1';
const SPECTRUM_OPEN_KEY = 'drck_home_spectrum_open_v1';
const CUSTOM_LAYOUT_KEY = 'drck_home_custom_layout_v2';
const LEGACY_CUSTOM_LAYOUT_KEY = 'drck_home_custom_layout_v1';
const MIN_HERO_HEIGHT = 120;
const MAX_HERO_RATIO = 0.78;

type HeroActionId = 'upload' | 'mix' | 'spectrum' | 'party' | 'eq';

interface HomeCustomLayout {
  heroFrozen: boolean;
  editorOnTop: boolean;
  showEyebrow: boolean;
  showTitle: boolean;
  showSearch: boolean;
  promotedActions: AutomixToolbarActionId[];
  heroActionOrder: HeroActionId[];
}

const DEFAULT_HERO_ORDER: HeroActionId[] = ['upload', 'mix', 'spectrum', 'party', 'eq'];
const ALL_PROMOTABLE_ACTIONS: AutomixToolbarActionId[] = [
  'snap',
  'follow',
  'undo_redo',
  'harmonic',
  'save',
  'wav',
];

const DEFAULT_CUSTOM_LAYOUT: HomeCustomLayout = {
  heroFrozen: true,
  editorOnTop: false,
  showEyebrow: true,
  showTitle: true,
  showSearch: true,
  promotedActions: [...ALL_PROMOTABLE_ACTIONS],
  heroActionOrder: DEFAULT_HERO_ORDER,
};

function loadCustomLayout(): HomeCustomLayout {
  if (typeof window === 'undefined') return DEFAULT_CUSTOM_LAYOUT;
  try {
    const rawV2 = window.localStorage.getItem(CUSTOM_LAYOUT_KEY);
    const raw = rawV2 ?? window.localStorage.getItem(LEGACY_CUSTOM_LAYOUT_KEY);
    if (!raw) return DEFAULT_CUSTOM_LAYOUT;
    const parsed = JSON.parse(raw) as Partial<HomeCustomLayout>;
    const validOrder = Array.isArray(parsed.heroActionOrder)
      ? parsed.heroActionOrder.filter((id): id is HeroActionId =>
          DEFAULT_HERO_ORDER.includes(id as HeroActionId)
        )
      : [];
    const dedupOrder = [...new Set(validOrder)];
    for (const id of DEFAULT_HERO_ORDER) {
      if (!dedupOrder.includes(id)) dedupOrder.push(id);
    }
    const validPromoted =
      rawV2 && Array.isArray(parsed.promotedActions)
        ? [
            ...new Set(
              parsed.promotedActions.filter((id): id is AutomixToolbarActionId =>
                ALL_PROMOTABLE_ACTIONS.includes(id as AutomixToolbarActionId)
              )
            ),
          ]
        : [...ALL_PROMOTABLE_ACTIONS];
    const heroFrozen = parsed.heroFrozen !== false;
    return {
      heroFrozen,
      editorOnTop: heroFrozen ? false : Boolean(parsed.editorOnTop),
      showEyebrow: parsed.showEyebrow !== false,
      showTitle: parsed.showTitle !== false,
      showSearch: parsed.showSearch !== false,
      promotedActions: validPromoted,
      heroActionOrder: dedupOrder,
    };
  } catch {
    return DEFAULT_CUSTOM_LAYOUT;
  }
}

function saveCustomLayout(layout: HomeCustomLayout): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CUSTOM_LAYOUT_KEY, JSON.stringify(layout));
  } catch {
    // ignore storage quota errors
  }
}

function loadSavedHeroHeight(): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(HERO_HEIGHT_KEY);
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= MIN_HERO_HEIGHT ? Math.round(n) : null;
  } catch {
    return null;
  }
}

function saveHeroHeight(height: number | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (height === null) {
      window.localStorage.removeItem(HERO_HEIGHT_KEY);
    } else {
      window.localStorage.setItem(HERO_HEIGHT_KEY, String(Math.round(height)));
    }
  } catch {
    // ignore storage quota errors
  }
}

export const HomePage: React.FC<HomePageProps> = ({
  onOpenCreateWithTrack,
  searchInputRef,
  onOpenMobileMenu,
}) => {
  const {
    configured,
    configStatus,
    configError,
    authError,
    clearAuthError,
    authenticated,
    connecting,
    user,
    playlists,
    prefs,
    t,
    route,
    navigate,
    recheckConfig,
    connectSpotify,
    syncLikedStatus,
    createUserPlaylist,
    notify,
  } = useAuth();
  const {
    playTrack,
    localTracks,
    localPlaylists,
    currentTrack,
    activeLocalTrackId,
    isPlaying,
    isCrossfading,
    durationMs,
    likedLocalIds,
    analysisVersion,
    getTrackAnalysis,
    playLocalTrack,
    playLocalTracks,
    togglePlay,
    previous,
    next,
    seek,
    toggleLikeLocalTrack,
    addToQueue,
    playLocalPlaylist,
    uploadLocalAudio,
    setEqPanelOpen,
    setPartyModeOpen,
  } = usePlayer();
  const progressMs = usePlaybackProgress();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const editorSectionRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const topPanelRef = useRef<HTMLDivElement | null>(null);
  const heroSectionRef = useRef<HTMLElement | null>(null);
  const toolbarBridgeRef = useRef<AutomixToolbarBridge | null>(null);
  const [inlineEditorOpen, setInlineEditorOpen] = useState(
    () => route.name === 'home' && Boolean(route.openEditor)
  );
  const [spectrumOpen, setSpectrumOpen] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    try {
      return window.localStorage.getItem(SPECTRUM_OPEN_KEY) !== '0';
    } catch {
      return true;
    }
  });
  const toggleSpectrumOpen = useCallback((next?: boolean) => {
    setSpectrumOpen((prev) => {
      const value = typeof next === 'boolean' ? next : !prev;
      try {
        window.localStorage.setItem(SPECTRUM_OPEN_KEY, value ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return value;
    });
  }, []);
  useEffect(() => {
    if (route.name === 'home' && route.openEditor) {
      setInlineEditorOpen(true);
      if (typeof window !== 'undefined' && window.location.search.includes('editor=1')) {
        window.history.replaceState(null, '', '/');
      }
    }
  }, [route]);
  const [customizeOpen, setCustomizeOpen] = useState(false);
  const [customLayout, setCustomLayout] = useState<HomeCustomLayout>(() => loadCustomLayout());
  const [toolbarState, setToolbarState] = useState<AutomixToolbarState>({
    snapToBeat: true,
    autoFollow: true,
    canUndo: false,
    canRedo: false,
    canSort: false,
    canSave: false,
    exporting: false,
    exportPct: 0,
    isPlayingActive: false,
    activeTrackName: null,
    activeTrackArtist: null,
    activeLane: null,
    activeBpm: null,
    activeCamelot: null,
    inMixZone: false,
    isCrossfading: false,
    mixOutRemainingSec: 0,
    trackTrimStartSec: 0,
    trackDurationSec: 0,
    nextTrackName: null,
    canSkip: false,
    canMixNow: false,
  });
  const [heroHeight, setHeroHeight] = useState<number | null>(() => loadSavedHeroHeight());
  const [isResizingHero, setIsResizingHero] = useState(false);
  const liveHeroHeightRef = useRef<number | null>(heroHeight);
  const isEs = prefs.language === 'es';

  const updateCustomLayout = useCallback(
    (updater: (prev: HomeCustomLayout) => HomeCustomLayout) => {
      setCustomLayout((prev) => {
        const next = updater(prev);
        saveCustomLayout(next);
        return next;
      });
    },
    []
  );

  const togglePromotedAction = useCallback(
    (id: AutomixToolbarActionId) => {
      updateCustomLayout((prev) => {
        const exists = prev.promotedActions.includes(id);
        return {
          ...prev,
          promotedActions: exists
            ? prev.promotedActions.filter((x) => x !== id)
            : [...prev.promotedActions, id],
        };
      });
    },
    [updateCustomLayout]
  );

  const moveHeroAction = useCallback(
    (id: HeroActionId, dir: -1 | 1) => {
      updateCustomLayout((prev) => {
        const list = [...prev.heroActionOrder];
        const idx = list.indexOf(id);
        const target = idx + dir;
        if (idx < 0 || target < 0 || target >= list.length) return prev;
        [list[idx], list[target]] = [list[target], list[idx]];
        return { ...prev, heroActionOrder: list };
      });
    },
    [updateCustomLayout]
  );

  const handleResetCustomLayout = useCallback(() => {
    setCustomLayout(DEFAULT_CUSTOM_LAYOUT);
    saveCustomLayout(DEFAULT_CUSTOM_LAYOUT);
    liveHeroHeightRef.current = null;
    setHeroHeight(null);
    saveHeroHeight(null);
    splitContainerRef.current?.style.removeProperty('--home-hero-height');
  }, []);

  const handleToolbarStateChange = useCallback((nextState: AutomixToolbarState) => {
    setToolbarState((prev) => {
      if (
        prev.snapToBeat === nextState.snapToBeat &&
        prev.autoFollow === nextState.autoFollow &&
        prev.canUndo === nextState.canUndo &&
        prev.canRedo === nextState.canRedo &&
        prev.canSort === nextState.canSort &&
        prev.canSave === nextState.canSave &&
        prev.exporting === nextState.exporting &&
        prev.exportPct === nextState.exportPct &&
        prev.isPlayingActive === nextState.isPlayingActive &&
        prev.activeTrackName === nextState.activeTrackName &&
        prev.activeTrackArtist === nextState.activeTrackArtist &&
        prev.activeLane === nextState.activeLane &&
        Object.is(prev.activeBpm, nextState.activeBpm) &&
        prev.activeCamelot === nextState.activeCamelot &&
        prev.inMixZone === nextState.inMixZone &&
        prev.isCrossfading === nextState.isCrossfading &&
        Object.is(prev.mixOutRemainingSec, nextState.mixOutRemainingSec) &&
        Object.is(prev.trackTrimStartSec, nextState.trackTrimStartSec) &&
        Object.is(prev.trackDurationSec, nextState.trackDurationSec) &&
        prev.nextTrackName === nextState.nextTrackName &&
        prev.canSkip === nextState.canSkip &&
        prev.canMixNow === nextState.canMixNow
      ) {
        return prev;
      }
      return nextState;
    });
  }, []);

  const getMaxHeroHeight = useCallback(() => {
    const containerH = splitContainerRef.current?.clientHeight || window.innerHeight;
    return Math.max(MIN_HERO_HEIGHT + 80, Math.floor(containerH * MAX_HERO_RATIO));
  }, []);

  const clampHeroHeight = useCallback(
    (raw: number) => Math.max(MIN_HERO_HEIGHT, Math.min(getMaxHeroHeight(), Math.round(raw))),
    [getMaxHeroHeight]
  );

  useEffect(() => {
    const syncHeroVar = () => {
      const container = splitContainerRef.current;
      if (!container) return;
      if (heroHeight === null) {
        container.style.removeProperty('--home-hero-height');
        liveHeroHeightRef.current = null;
        return;
      }
      const clamped = clampHeroHeight(heroHeight);
      liveHeroHeightRef.current = clamped;
      container.style.setProperty('--home-hero-height', `${clamped}px`);
    };
    syncHeroVar();
    window.addEventListener('resize', syncHeroVar);
    return () => window.removeEventListener('resize', syncHeroVar);
  }, [clampHeroHeight, heroHeight]);

  const getTopPanelRectHeight = () => {
    const activeTop =
      !customLayout.heroFrozen && customLayout.editorOnTop
        ? topPanelRef.current
        : heroSectionRef.current;
    return Math.round(activeTop?.getBoundingClientRect().height || 260);
  };

  const handleHeroResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (customLayout.heroFrozen) return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const container = splitContainerRef.current;
    if (!container) return;
    e.preventDefault();
    const containerTop = container.getBoundingClientRect().top;
    const initialHeight = liveHeroHeightRef.current ?? getTopPanelRectHeight();
    liveHeroHeightRef.current = clampHeroHeight(initialHeight);
    container.style.setProperty('--home-hero-height', `${liveHeroHeightRef.current}px`);
    setHeroHeight(liveHeroHeightRef.current);
    setIsResizingHero(true);
    document.body.classList.add('select-none', 'cursor-row-resize');

    const onPointerMove = (ev: PointerEvent) => {
      const next = clampHeroHeight(ev.clientY - containerTop);
      liveHeroHeightRef.current = next;
      container.style.setProperty('--home-hero-height', `${next}px`);
    };

    const onPointerUp = () => {
      setIsResizingHero(false);
      document.body.classList.remove('select-none', 'cursor-row-resize');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      const finalH = liveHeroHeightRef.current;
      setHeroHeight(finalH);
      saveHeroHeight(finalH);
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  const handleHeroResizeReset = () => {
    if (customLayout.heroFrozen) return;
    liveHeroHeightRef.current = null;
    setHeroHeight(null);
    saveHeroHeight(null);
    splitContainerRef.current?.style.removeProperty('--home-hero-height');
  };

  const handleHeroResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (customLayout.heroFrozen) return;
    const current = liveHeroHeightRef.current ?? getTopPanelRectHeight();
    let next: number | null = null;
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      next = clampHeroHeight(current - 20);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      next = clampHeroHeight(current + 20);
    } else if (e.key === 'Home') {
      e.preventDefault();
      next = MIN_HERO_HEIGHT;
    } else if (e.key === 'End') {
      e.preventDefault();
      next = getMaxHeroHeight();
    }
    if (next !== null) {
      liveHeroHeightRef.current = next;
      splitContainerRef.current?.style.setProperty('--home-hero-height', `${next}px`);
      setHeroHeight(next);
      saveHeroHeight(next);
    }
  };

  const handleUploadPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      await uploadLocalAudio(files);
    }
    e.target.value = '';
  };

  const handleMixNow = () => {
    setInlineEditorOpen((prev) => {
      const next = !prev;
      if (next && !customLayout.heroFrozen) {
        window.setTimeout(() => {
          editorSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 60);
      }
      return next;
    });
  };

  const [timeRange, setTimeRange] = useState<'short_term' | 'medium_term' | 'long_term'>('medium_term');
  const [topTracks, setTopTracks] = useState<SpotifyTrack[]>([]);
  const [topArtists, setTopArtists] = useState<SpotifyArtist[]>([]);
  const [recentlyPlayed, setRecentlyPlayed] = useState<SpotifyPlayHistoryItem[]>([]);
  const [newReleases, setNewReleases] = useState<SpotifyAlbumSimplified[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [creatingMixId, setCreatingMixId] = useState<string | null>(null);

  const localTrackMap = useMemo(
    () => new Map(localTracks.map((item) => [item.id, item])),
    [localTracks]
  );

  const activeLocalTrack = activeLocalTrackId ? localTrackMap.get(activeLocalTrackId) || null : null;
  const activeLocalFeatures = useMemo(
    () =>
      activeLocalTrack
        ? resolveTrackFeatures(activeLocalTrack, getTrackAnalysis(activeLocalTrack.id))
        : null,
    [activeLocalTrack, getTrackAnalysis, analysisVersion]
  );

  const formatMmSs = (sec: number): string => {
    const safe = Math.max(0, Math.floor(Number.isFinite(sec) ? sec : 0));
    const m = Math.floor(safe / 60);
    const s = safe % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const renderLiveSyncBar = (editorMounted: boolean) => {
    const hasEditorTrack = editorMounted && Boolean(toolbarState.activeTrackName);
    const trackTitle = hasEditorTrack
      ? toolbarState.activeTrackName
      : activeLocalTrack?.name || currentTrack?.name || null;
    const trackArtist = hasEditorTrack
      ? toolbarState.activeTrackArtist
      : activeLocalTrack?.artist ||
        currentTrack?.artists?.map((a) => a.name).join(', ') ||
        null;

    if (!trackTitle) return null;

    const playing = hasEditorTrack ? toolbarState.isPlayingActive : isPlaying;
    const useEditorClock = hasEditorTrack && toolbarState.trackDurationSec > 0;
    const rawCurrentSec = Math.max(0, progressMs / 1000);
    const posSec = useEditorClock
      ? Math.max(0, Math.min(toolbarState.trackDurationSec, rawCurrentSec - toolbarState.trackTrimStartSec))
      : rawCurrentSec;
    const totalSec = useEditorClock
      ? toolbarState.trackDurationSec
      : Math.max(0, durationMs / 1000);
    const pct = totalSec > 0 ? Math.max(0, Math.min(100, (posSec / totalSec) * 100)) : 0;

    const bpmValue = hasEditorTrack
      ? toolbarState.activeBpm
      : activeLocalFeatures?.bpm
        ? Number(activeLocalFeatures.bpm.toFixed(1))
        : null;
    const camelotValue = hasEditorTrack
      ? toolbarState.activeCamelot
      : activeLocalFeatures?.camelot || null;
    const lane = hasEditorTrack ? toolbarState.activeLane : null;
    const mixingNow = hasEditorTrack
      ? toolbarState.isCrossfading || toolbarState.inMixZone
      : isCrossfading;

    const handleSeekClick = (e: React.MouseEvent<HTMLDivElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      if (hasEditorTrack && toolbarBridgeRef.current) {
        toolbarBridgeRef.current.seekTrackFraction(ratio);
      } else if (durationMs > 0) {
        void seek(Math.round(ratio * durationMs));
      }
    };

    const handleBarPrev = () => {
      if (hasEditorTrack && toolbarBridgeRef.current) toolbarBridgeRef.current.prevTrack();
      else void previous();
    };

    const handleBarPlay = () => {
      if (hasEditorTrack && toolbarBridgeRef.current) toolbarBridgeRef.current.playPause();
      else void togglePlay();
    };

    const handleBarNext = () => {
      if (hasEditorTrack && toolbarBridgeRef.current) toolbarBridgeRef.current.nextTrack();
      else void next();
    };

    return (
      <div className="mt-2.5 pt-2.5 border-t border-white/[0.1] flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={handleBarPrev}
            aria-label={isEs ? 'Anterior' : 'Previous'}
            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.18] text-white flex items-center justify-center transition-colors"
          >
            <SkipBack className="w-3.5 h-3.5 fill-current" />
          </button>
          <button
            type="button"
            onClick={handleBarPlay}
            aria-label={playing ? (isEs ? 'Pausar' : 'Pause') : isEs ? 'Reproducir' : 'Play'}
            className="w-8 h-8 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center transition-colors"
          >
            {playing ? (
              <Pause className="w-3.5 h-3.5 fill-black" />
            ) : (
              <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
            )}
          </button>
          <button
            type="button"
            onClick={handleBarNext}
            aria-label={isEs ? 'Siguiente' : 'Next'}
            className="w-7 h-7 rounded-full bg-white/[0.08] hover:bg-white/[0.18] text-white flex items-center justify-center transition-colors"
          >
            <SkipForward className="w-3.5 h-3.5 fill-current" />
          </button>
        </div>

        <div className="flex items-center gap-2 min-w-0 max-w-[230px] shrink">
          {lane !== null ? (
            <span
              className={`w-5 h-5 rounded text-[10px] font-extrabold font-mono flex items-center justify-center shrink-0 text-[#050507] ${
                lane === 0 ? 'bg-[#ff6b00]' : 'bg-[#38bdf8]'
              }`}
            >
              {lane === 0 ? 'A' : 'B'}
            </span>
          ) : (
            <span className="w-2 h-2 rounded-full bg-[#ff6b00] shrink-0" />
          )}
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate leading-tight">{trackTitle}</p>
            {trackArtist && (
              <p className="text-[10px] text-[#c4c4c4] truncate leading-tight">{trackArtist}</p>
            )}
          </div>
        </div>

        <div className="flex-1 min-w-[140px] flex items-center gap-2">
          <span className="text-[10px] font-mono-tabular text-[#d4d4d4] w-9 text-right shrink-0">
            {formatMmSs(posSec)}
          </span>
          <div
            role="slider"
            tabIndex={0}
            aria-label={isEs ? 'Progreso de reproducción' : 'Playback progress'}
            aria-valuemin={0}
            aria-valuemax={Math.round(totalSec)}
            aria-valuenow={Math.round(posSec)}
            onClick={handleSeekClick}
            onKeyDown={(e) => {
              if (e.key === 'ArrowRight') {
                e.preventDefault();
                if (totalSec > 0) {
                  const nextRatio = Math.min(1, (posSec + 5) / totalSec);
                  if (hasEditorTrack && toolbarBridgeRef.current) toolbarBridgeRef.current.seekTrackFraction(nextRatio);
                  else void seek(Math.round(nextRatio * durationMs));
                }
              } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                if (totalSec > 0) {
                  const nextRatio = Math.max(0, (posSec - 5) / totalSec);
                  if (hasEditorTrack && toolbarBridgeRef.current) toolbarBridgeRef.current.seekTrackFraction(nextRatio);
                  else void seek(Math.round(nextRatio * durationMs));
                }
              }
            }}
            className="relative flex-1 h-4 flex items-center cursor-pointer group"
          >
            <div className="w-full h-1 rounded-full bg-white/15 overflow-hidden">
              <div
                className={`h-full transition-[width] duration-150 ${
                  mixingNow ? 'bg-[#38bdf8]' : 'bg-[#ff6b00]'
                }`}
                style={{ width: `${pct}%` }}
              />
            </div>
            <span
              className="absolute w-2.5 h-2.5 rounded-full bg-white shadow opacity-0 group-hover:opacity-100 transition-opacity -translate-x-1/2 pointer-events-none"
              style={{ left: `${pct}%` }}
            />
          </div>
          <span className="text-[10px] font-mono-tabular text-[#a6a6a6] w-9 shrink-0">
            {totalSec > 0 ? formatMmSs(totalSec) : '--:--'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0 text-[10px] font-mono-tabular">
          {(bpmValue || camelotValue) && (
            <span className="hidden sm:inline text-[#e5e5e5] whitespace-nowrap">
              {bpmValue ? `${bpmValue} BPM` : ''}
              {bpmValue && camelotValue ? ' · ' : ''}
              {camelotValue || ''}
            </span>
          )}
          {mixingNow && (
            <span className="text-[#7dd3fc] font-bold uppercase whitespace-nowrap">
              {toolbarState.mixOutRemainingSec > 0 && hasEditorTrack
                ? `${isEs ? 'Mezcla' : 'Mix'} −${toolbarState.mixOutRemainingSec}s`
                : isEs
                  ? 'Mezclando'
                  : 'Mixing'}
            </span>
          )}
          {hasEditorTrack && toolbarState.canMixNow && (
            <button
              type="button"
              onClick={() => toolbarBridgeRef.current?.mixNow()}
              className="h-7 px-2.5 rounded-full bg-[#38bdf8]/15 hover:bg-[#38bdf8] text-[#7dd3fc] hover:text-black border border-[#38bdf8]/35 font-sans text-[11px] font-bold transition-colors whitespace-nowrap"
            >
              {isEs ? 'Mezclar ya' : 'Mix now'}
            </button>
          )}
          {!editorMounted && activeLocalTrack && (
            <button
              type="button"
              onClick={() => setInlineEditorOpen(true)}
              className="h-7 px-2.5 rounded-full bg-white/10 hover:bg-[#ff6b00] hover:text-black text-white font-sans text-[11px] font-bold transition-colors whitespace-nowrap"
            >
              {isEs ? 'Ver en editor' : 'Open editor'}
            </button>
          )}
        </div>
      </div>
    );
  };

  const greetingText = useMemo(() => {
    const hour = new Date().getHours();
    const base =
      hour < 12 ? t.home.greetingMorning : hour < 19 ? t.home.greetingAfternoon : t.home.greetingEvening;
    if (authenticated && user?.display_name) {
      return `${base}, ${user.display_name}`;
    }
    return t.home.heroTitle;
  }, [authenticated, t.home, user]);

  const loadHomeData = async () => {
    if (!authenticated) return;
    setLoading(true);
    setErrorMsg(null);
    try {
      const [tracksRes, artistsRes, recentRes, releasesRes] = await Promise.all([
        spotifyApi.getTopTracks(timeRange, 10).catch(() => ({ items: [] })),
        spotifyApi.getTopArtists(timeRange, 8).catch(() => ({ items: [] })),
        spotifyApi.getRecentlyPlayed(10).catch(() => ({ items: [] })),
        spotifyApi.getNewReleases(8).catch(() => ({ albums: { items: [] } })),
      ]);

      const tracks = tracksRes.items || [];
      setTopTracks(tracks);
      setTopArtists(artistsRes.items || []);
      setRecentlyPlayed(recentRes.items || []);
      setNewReleases(releasesRes.albums?.items || []);
      if (tracks.length > 0) {
        syncLikedStatus(tracks.map((tr) => tr.id));
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error cargando tu inicio de Spotify.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHomeData();
  }, [authenticated, timeRange]);

  // Smart mixes computed strictly locally from real user Spotify tracks (no external AI calls)
  const smartMixes = useMemo(() => {
    if (topTracks.length < 3) return [];
    const highEnergy = [...topTracks]
      .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0))
      .slice(0, 6);
    const deepCuts = [...topTracks]
      .sort((a, b) => (a.popularity ?? 50) - (b.popularity ?? 50))
      .slice(0, 6);
    const recentLoop = recentlyPlayed
      .map((item) => item.track)
      .filter((tr, idx, arr) => tr?.id && arr.findIndex((x) => x.id === tr.id) === idx)
      .slice(0, 6);

    const mixes: Array<{ id: string; title: string; subtitle: string; tracks: SpotifyTrack[] }> = [
      {
        id: 'high-rotation',
        title: prefs.language === 'es' ? 'Mix Alta Rotación' : 'High Rotation Mix',
        subtitle:
          prefs.language === 'es'
            ? 'Tus canciones más reproducidas ordenadas por afinidad'
            : 'Your most played tracks ranked by affinity',
        tracks: highEnergy,
      },
      {
        id: 'deep-cuts',
        title: prefs.language === 'es' ? 'Joyas Ocultas' : 'Deep Cuts Selection',
        subtitle:
          prefs.language === 'es'
            ? 'Selección de temas menos comerciales de tu historial'
            : 'Less mainstream favorites from your listening profile',
        tracks: deepCuts,
      },
    ];

    if (recentLoop.length >= 3) {
      mixes.push({
        id: 'recent-session',
        title: prefs.language === 'es' ? 'Sesión Reciente' : 'Recent Session Mix',
        subtitle:
          prefs.language === 'es'
            ? 'Basado en tus últimas reproducciones reales'
            : 'Generated from your latest listening history',
        tracks: recentLoop,
      });
    }

    return mixes;
  }, [prefs.language, recentlyPlayed, topTracks]);

  const handleSaveSmartMix = async (mix: { id: string; title: string; subtitle: string; tracks: SpotifyTrack[] }) => {
    if (!authenticated || mix.tracks.length === 0) return;
    setCreatingMixId(mix.id);
    try {
      const created = await createUserPlaylist(mix.title, mix.subtitle, false);
      if (created) {
        await spotifyApi.addTracksToPlaylist(
          created.id,
          mix.tracks.map((tr) => tr.uri)
        );
        notify(
          prefs.language === 'es'
            ? `Mix "${mix.title}" guardado en tu cuenta de Spotify.`
            : `Saved "${mix.title}" to your Spotify account.`,
          'success'
        );
        navigate({ name: 'playlist', id: created.id });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo guardar el mix.', 'error');
    } finally {
      setCreatingMixId(null);
    }
  };

  const moodMixGroups = useMemo(() => {
    void analysisVersion;
    const grouped: Record<MoodId, typeof localTracks> = {
      fiesta: [],
      alegre: [],
      ritmo: [],
      triste: [],
      chill: [],
    };
    for (const track of localTracks) {
      const feat = resolveTrackFeatures(track, getTrackAnalysis(track.id));
      grouped[feat.mood].push(track);
    }
    return grouped;
  }, [analysisVersion, getTrackAnalysis, localTracks]);

  const renderLocalHomeSections = (includeTracksAndMoods = true) => {
    const showTracksAndMoods = includeTracksAndMoods && localTracks.length > 0;
    if (localTracks.length === 0 && localPlaylists.length === 0) {
      return null;
    }

    return (
      <div className="space-y-7">
        {/* History-based 50-song deduplicated Remix folder */}
        {localTracks.length > 0 && <RemixFolderCard mode="home" />}

        {/* Quick Mood Mixes & Harmonic Comparison */}
        {showTracksAndMoods && (
          <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-4 sm:p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="font-display text-base sm:text-lg font-bold text-white flex items-center gap-2">
                  <GitCompareArrows className="w-4 h-4 text-[#ff6b00]" />
                  <span>{isEs ? 'Mezclas por ánimo y análisis' : 'Mood mixes & analysis'}</span>
                </h2>
                <p className="text-xs text-[#c4c4c4] mt-0.5">
                  {isEs
                    ? 'Agrupa tus pistas por fiesta, alegre, ritmo, triste o chill y encuentra canciones similares.'
                    : 'Play local tracks grouped by party, happy, groove, sad, or chill and compare similar songs.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate({ name: 'analyze' })}
                className="h-8 px-3.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 shrink-0"
              >
                <GitCompareArrows className="w-3.5 h-3.5" />
                <span>{isEs ? 'Comparar canciones' : 'Compare songs'}</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2">
              {MOOD_DEFINITIONS.map((m) => {
                const list = moodMixGroups[m.id];
                if (list.length === 0) return null;
                return (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void playLocalTracks(list)}
                    className="h-9 px-3.5 rounded-full bg-white/[0.07] hover:bg-[#ff6b00] hover:text-black text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors tabular-nums"
                  >
                    <Play className="w-3 h-3 fill-current" />
                    <span>{isEs ? m.shortEs : m.shortEn}</span>
                    <span className="opacity-70">({list.length})</span>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Local Tracks */}
        {showTracksAndMoods && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                <FileAudio className="w-5 h-5 text-[#ff6b00]" />
                <span>{isEs ? 'Tus audios locales' : 'Your local audio'}</span>
              </h2>
              <button
                type="button"
                onClick={() => navigate({ name: 'downloads' })}
                className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
              >
                {isEs ? 'Ver todos' : 'See all'} ({localTracks.length}) →
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
              {localTracks.slice(0, 6).map((track) => {
                const isCurrent = activeLocalTrackId === track.id;
                const playingThis = isCurrent && isPlaying;
                const thumb = track.artistImageUrl || track.coverDataUrl;
                const isLiked = likedLocalIds.has(track.id);
                return (
                  <div
                    key={track.id}
                    className={`group flex items-center gap-3 rounded-xl p-2 pr-2.5 border transition-colors ${
                      isCurrent
                        ? 'bg-[#ff6b00]/10 border-[#ff6b00]/35'
                        : 'bg-[#0d0d0d] hover:bg-[#141414] border-white/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => (isCurrent ? togglePlay() : playLocalTrack(track))}
                      aria-label={playingThis ? 'Pausar' : `Reproducir ${track.name}`}
                      className={`w-12 h-12 overflow-hidden flex items-center justify-center shrink-0 relative ${
                        track.artistImageUrl ? 'rounded-full' : 'rounded-lg'
                      } bg-[#1a1a1a] text-white`}
                    >
                      {thumb ? (
                        <img src={thumb} alt={track.artist} className="w-full h-full object-cover" />
                      ) : (
                        <FileAudio className="w-5 h-5 text-[#c4c4c4]" />
                      )}
                      <span
                        className={`absolute inset-0 bg-black/50 flex items-center justify-center text-[#ff6b00] transition-opacity ${
                          playingThis ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                        }`}
                      >
                        {playingThis ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => (isCurrent ? togglePlay() : playLocalTrack(track))}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div
                        className={`text-sm font-semibold truncate ${
                          isCurrent ? 'text-[#ff6b00]' : 'text-white'
                        }`}
                      >
                        {track.name}
                      </div>
                      <div className="text-xs text-[#c4c4c4] truncate">{track.artist}</div>
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleLikeLocalTrack(track.id)}
                      aria-label={isLiked ? 'Quitar de favoritas' : 'Guardar en favoritas'}
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                        isLiked ? 'text-[#ff6b00]' : 'text-[#a6a6a6] hover:text-white'
                      }`}
                    >
                      <Heart className={`w-3.5 h-3.5 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
                    </button>

                    <button
                      type="button"
                      onClick={() => addToQueue(track)}
                      aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
                      title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-white shrink-0"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Local Playlists */}
        {localPlaylists.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-display text-xl font-bold text-white flex items-center gap-2">
                <ListMusic className="w-5 h-5 text-[#ff6b00]" />
                <span>{isEs ? 'Tus playlists locales' : 'Your local playlists'}</span>
              </h2>
              <button
                type="button"
                onClick={() => navigate({ name: 'library', tab: 'playlists' })}
                className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
              >
                {isEs ? 'Gestionar' : 'Manage'} →
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {localPlaylists.slice(0, 4).map((pl) => {
                const firstTrack = pl.trackIds.map((id) => localTrackMap.get(id)).find(Boolean);
                const cover = firstTrack?.artistImageUrl || firstTrack?.coverDataUrl;
                return (
                  <div
                    key={pl.id}
                    className="group rounded-xl bg-[#0d0d0d] hover:bg-[#141414] border border-white/[0.06] p-3.5 flex items-center gap-3 transition-colors"
                  >
                    <div className="w-12 h-12 rounded-lg bg-[#1a1a1a] overflow-hidden flex items-center justify-center shrink-0">
                      {cover ? (
                        <img src={cover} alt={pl.name} className="w-full h-full object-cover" />
                      ) : (
                        <ListMusic className="w-5 h-5 text-[#ff6b00]" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => navigate({ name: 'library', tab: 'playlists' })}
                        className="text-sm font-semibold text-white hover:underline truncate block max-w-full text-left"
                      >
                        {pl.name}
                      </button>
                      <div className="text-xs text-[#c4c4c4]">
                        {pl.trackIds.length} {isEs ? 'canciones' : 'tracks'}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => playLocalPlaylist(pl)}
                      aria-label={`Reproducir ${pl.name}`}
                      className="w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center shrink-0 transition-transform hover:scale-105"
                    >
                      <Play className="w-4 h-4 fill-black ml-0.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </div>
    );
  };

  if (!authenticated) {
    const hasBelowHero =
      inlineEditorOpen ||
      spectrumOpen ||
      Boolean(authError) ||
      configStatus === 'server_unreachable' ||
      localPlaylists.length > 0 ||
      localTracks.length > 0;
    const isHeroFrozen = customLayout.heroFrozen;
    const isEditorTop = !isHeroFrozen && hasBelowHero && customLayout.editorOnTop;

    const heroActionMeta: Record<HeroActionId, { label: string; render: () => React.ReactNode }> = {
      upload: {
        label: isEs ? 'Subir audio' : 'Upload audio',
        render: () => (
          <button
            key="upload"
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs sm:text-[13px] font-extrabold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isEs ? 'Subir audio' : 'Upload audio'}</span>
          </button>
        ),
      },
      mix: {
        label: isEs ? 'Mezclar ahora' : 'Mix now',
        render: () => (
          <button
            key="mix"
            type="button"
            onClick={handleMixNow}
            aria-pressed={inlineEditorOpen}
            className={`h-9 px-4 rounded-full text-xs sm:text-[13px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              inlineEditorOpen
                ? 'bg-[#ff6b00] hover:bg-[#ff8224] text-black'
                : 'bg-white hover:bg-[#e8e8e8] text-black'
            }`}
          >
            <Play className="w-3.5 h-3.5 fill-black" />
            <span>{isEs ? 'Mezclar ahora' : 'Mix now'}</span>
          </button>
        ),
      },
      spectrum: {
        label: isEs ? 'Espectro' : 'Spectrum',
        render: () => (
          <button
            key="spectrum"
            type="button"
            onClick={() => toggleSpectrumOpen()}
            aria-pressed={spectrumOpen}
            className={`h-9 px-3.5 rounded-full border text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              spectrumOpen
                ? 'bg-[#ff6b00]/20 hover:bg-[#ff6b00]/30 border-[#ff6b00]/55 text-[#ff9b52]'
                : 'bg-[#111111] hover:bg-[#1f1f1f] border-white/20 text-white'
            }`}
          >
            <Activity className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Espectro' : 'Spectrum'}</span>
          </button>
        ),
      },
      party: {
        label: isEs ? 'Modo fiesta' : 'Party mode',
        render: () => (
          <button
            key="party"
            type="button"
            onClick={() => setPartyModeOpen(true)}
            className="h-9 px-3.5 rounded-full bg-[#111111] hover:bg-[#1f1f1f] border border-white/20 text-white text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Maximize2 className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Modo fiesta' : 'Party mode'}</span>
          </button>
        ),
      },
      eq: {
        label: isEs ? 'Ecualizador' : 'Equalizer',
        render: () => (
          <button
            key="eq"
            type="button"
            onClick={() => setEqPanelOpen(true)}
            className="h-9 px-3.5 rounded-full bg-[#111111] hover:bg-[#1f1f1f] border border-white/20 text-white text-xs sm:text-[13px] font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Ecualizador' : 'Equalizer'}</span>
          </button>
        ),
      },
    };

    const promotedActionLabels: Record<AutomixToolbarActionId, string> = {
      snap: 'SNAP',
      follow: isEs ? 'Seguir' : 'Follow',
      undo_redo: isEs ? 'Deshacer / Rehacer' : 'Undo / Redo',
      harmonic: isEs ? 'Armónico' : 'Harmonic',
      save: isEs ? 'Guardar' : 'Save',
      wav: isEs ? 'Exportar WAV' : 'Export WAV',
    };

    const triggerEditorAction = (fn: () => void) => {
      if (!inlineEditorOpen) {
        setInlineEditorOpen(true);
        return;
      }
      fn();
    };

    const renderPromotedActionControl = (id: AutomixToolbarActionId) => {
      switch (id) {
        case 'snap':
          return (
            <button
              key="snap"
              type="button"
              onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.toggleSnap())}
              aria-pressed={inlineEditorOpen && toolbarState.snapToBeat}
              className={`h-8 px-3 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                inlineEditorOpen && toolbarState.snapToBeat
                  ? 'bg-[#ff6b00]/25 text-[#ff9d52] border border-[#ff6b00]/40'
                  : 'bg-white/[0.07] hover:bg-white/[0.15] text-[#e4e4e7] border border-white/10'
              }`}
            >
              <Magnet className="w-3.5 h-3.5" />
              <span>SNAP</span>
            </button>
          );
        case 'follow':
          return (
            <button
              key="follow"
              type="button"
              onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.toggleFollow())}
              aria-pressed={inlineEditorOpen && toolbarState.autoFollow}
              className={`h-8 px-3 rounded-full text-[11px] font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                inlineEditorOpen && toolbarState.autoFollow
                  ? 'bg-[#38bdf8]/25 text-[#7dd3fc] border border-[#38bdf8]/40'
                  : 'bg-white/[0.07] hover:bg-white/[0.15] text-[#e4e4e7] border border-white/10'
              }`}
            >
              <LocateFixed className="w-3.5 h-3.5" />
              <span>{isEs ? 'Seguir' : 'Follow'}</span>
            </button>
          );
        case 'undo_redo':
          return (
            <div key="undo_redo" className="inline-flex items-center gap-1">
              <button
                type="button"
                disabled={inlineEditorOpen && !toolbarState.canUndo}
                onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.undo())}
                title={isEs ? 'Deshacer' : 'Undo'}
                aria-label={isEs ? 'Deshacer' : 'Undo'}
                className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/[0.16] disabled:opacity-35 text-[#e4e4e7] border border-white/10 flex items-center justify-center transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={inlineEditorOpen && !toolbarState.canRedo}
                onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.redo())}
                title={isEs ? 'Rehacer' : 'Redo'}
                aria-label={isEs ? 'Rehacer' : 'Redo'}
                className="w-8 h-8 rounded-full bg-white/[0.07] hover:bg-white/[0.16] disabled:opacity-35 text-[#e4e4e7] border border-white/10 flex items-center justify-center transition-colors"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        case 'harmonic':
          return (
            <button
              key="harmonic"
              type="button"
              disabled={inlineEditorOpen && !toolbarState.canSort}
              onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.harmonicSort())}
              className="h-8 px-3 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] hover:text-black disabled:opacity-40 text-[11px] font-bold text-[#ff9d52] border border-[#ff6b00]/30 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isEs ? 'Armónico' : 'Harmonic'}</span>
            </button>
          );
        case 'save':
          return (
            <button
              key="save"
              type="button"
              disabled={inlineEditorOpen && !toolbarState.canSave}
              onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.saveMix())}
              className="h-8 px-3 rounded-full bg-[#38bdf8]/15 hover:bg-[#38bdf8] hover:text-black disabled:opacity-40 text-[11px] font-bold text-[#7dd3fc] border border-[#38bdf8]/30 inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{isEs ? 'Guardar' : 'Save'}</span>
            </button>
          );
        case 'wav':
          return (
            <button
              key="wav"
              type="button"
              disabled={inlineEditorOpen && !toolbarState.canSave}
              onClick={() => triggerEditorAction(() => toolbarBridgeRef.current?.exportWav())}
              className={`h-8 px-3 rounded-full text-[11px] font-bold border inline-flex items-center gap-1.5 transition-colors whitespace-nowrap disabled:opacity-40 ${
                inlineEditorOpen && toolbarState.exporting
                  ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                  : 'bg-emerald-500/15 hover:bg-emerald-500 hover:text-black border-emerald-500/30 text-emerald-300'
              }`}
            >
              {inlineEditorOpen && toolbarState.exporting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span className="tabular-nums">
                {inlineEditorOpen && toolbarState.exporting ? `${toolbarState.exportPct}%` : 'WAV'}
              </span>
            </button>
          );
      }
    };

    const heroPanel = (
      <section
        ref={heroSectionRef}
        className={`rounded-2xl bg-gradient-to-br from-[#3a1804] via-[#120802] to-[#000000] ${
          inlineEditorOpen ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
        } border border-[#ff6b00]/25 ${
          isHeroFrozen
            ? `shrink-0 min-h-0 max-h-[78%] overscroll-none ${
                customizeOpen ? 'overflow-y-auto overflow-x-hidden' : 'overflow-hidden'
              } ${!isEditorTop && heroHeight !== null ? 'h-[var(--home-hero-height)]' : ''}`
            : isEditorTop
              ? 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-none'
              : `shrink-0 min-h-0 max-h-[78%] overflow-y-auto overflow-x-hidden ${
                  heroHeight !== null ? 'h-[var(--home-hero-height)]' : ''
                }`
        }`}
      >
        <TopBarControls
          onOpenMobileMenu={onOpenMobileMenu}
          draggableGroups
          locked={isHeroFrozen}
          className="mb-3 flex items-center justify-between gap-2.5"
        />

        {(customLayout.showEyebrow || customLayout.showTitle || customLayout.showSearch) && (
          <div className="flex flex-col lg:flex-row lg:items-end lg:justify-between gap-3">
            {(customLayout.showEyebrow || customLayout.showTitle) && (
              <div className="min-w-0">
                {customLayout.showEyebrow && (
                  <p className="text-[11px] font-bold tracking-widest text-[#ff8224] mb-1 uppercase">
                    {t.home.eyebrow}
                  </p>
                )}

                {customLayout.showTitle && (
                  <h1 className="font-display text-2xl sm:text-3xl lg:text-4xl font-extrabold tracking-tight text-white max-w-xl text-balance leading-[1.08]">
                    {t.home.heroTitle}
                  </h1>
                )}
              </div>
            )}

            {customLayout.showSearch && (
              <GlobalSearchForm
                searchInputRef={searchInputRef}
                navigateOnFocus={false}
                className="relative w-full lg:w-[340px] xl:w-[380px] shrink-0"
                inputClassName="w-full h-10 pl-10 pr-9 rounded-full bg-black/65 text-sm text-white placeholder:text-[#c4c4c4] border border-white/15 focus:border-[#ff6b00]/75 focus:bg-black/85 focus:outline-none transition-colors"
              />
            )}
          </div>
        )}

        <div className="mt-3.5 flex flex-wrap items-center gap-2">
          {customLayout.heroActionOrder.map((id) => heroActionMeta[id].render())}

          {hasBelowHero && !isHeroFrozen && (
            <button
              type="button"
              onClick={() =>
                updateCustomLayout((prev) => ({ ...prev, editorOnTop: !prev.editorOnTop }))
              }
              title={
                customLayout.editorOnTop
                  ? isEs
                    ? 'Mover editor abajo'
                    : 'Move editor to bottom'
                  : isEs
                    ? 'Subir editor arriba'
                    : 'Move editor to top'
              }
              className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.16] border border-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <ArrowUpDown className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>
                {customLayout.editorOnTop
                  ? isEs
                    ? 'Editor abajo'
                    : 'Editor bottom'
                  : isEs
                    ? 'Editor arriba'
                    : 'Editor top'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => setCustomizeOpen((prev) => !prev)}
            aria-pressed={customizeOpen}
            className={`h-9 px-3.5 rounded-full border text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
              customizeOpen
                ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                : 'bg-black/60 hover:bg-white/10 border-white/20 text-white'
            }`}
          >
            <Settings2 className="w-3.5 h-3.5" />
            <span>{isEs ? 'Personalizar' : 'Customize'}</span>
          </button>
        </div>

        {customLayout.promotedActions.length > 0 && (
          <div className="mt-3 pt-2.5 border-t border-white/[0.08] flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] font-bold uppercase tracking-wider text-white/45 mr-1 select-none">
              {isEs ? 'Editor' : 'Editor'}
            </span>
            {customLayout.promotedActions.map((id) => renderPromotedActionControl(id))}
          </div>
        )}

        {renderLiveSyncBar(inlineEditorOpen)}

        {/* Interactive customization panel */}
        {customizeOpen && (
          <div className="mt-4 rounded-xl bg-black/75 border border-[#ff6b00]/30 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-extrabold uppercase tracking-wider text-[#ff9d52]">
                {isEs ? 'Personalizar inicio y editor' : 'Customize home & editor'}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateCustomLayout((prev) => ({ ...prev, heroFrozen: !prev.heroFrozen }))
                  }
                  aria-pressed={isHeroFrozen}
                  className={`h-7 px-3 rounded-full text-[11px] font-bold inline-flex items-center gap-1 border transition-colors ${
                    isHeroFrozen
                      ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                      : 'bg-white/10 border-white/15 text-white hover:bg-white/20'
                  }`}
                >
                  {isHeroFrozen ? <Lock className="w-3 h-3" /> : <Unlock className="w-3 h-3" />}
                  <span>
                    {isHeroFrozen
                      ? isEs
                        ? 'Congelados (ambos)'
                        : 'Frozen (both)'
                      : isEs
                        ? 'Congelar ambos'
                        : 'Freeze both'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={handleResetCustomLayout}
                  className="h-7 px-3 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white inline-flex items-center gap-1"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isEs ? 'Restablecer' : 'Reset'}</span>
                </button>
              </div>
            </div>

            {/* Position swap & Hero visibility toggles */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#c4c4c4]">
                {isEs ? 'Posición y elementos visibles' : 'Position & visible elements'}
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={isHeroFrozen}
                  onClick={() =>
                    updateCustomLayout((prev) => ({ ...prev, editorOnTop: !prev.editorOnTop }))
                  }
                  className={`h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors disabled:opacity-40 ${
                    customLayout.editorOnTop
                      ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                      : 'bg-white/[0.06] border-white/15 text-white hover:bg-white/[0.12]'
                  }`}
                >
                  <ArrowUpDown className="w-3.5 h-3.5" />
                  <span>
                    {customLayout.editorOnTop
                      ? isEs
                        ? 'Editor arriba'
                        : 'Editor on top'
                      : isEs
                        ? 'Editor abajo'
                        : 'Editor below'}
                  </span>
                </button>
                {(
                  [
                    { key: 'showEyebrow', label: 'DRCK EVENTO' },
                    { key: 'showTitle', label: isEs ? 'Título' : 'Title' },
                    { key: 'showSearch', label: isEs ? 'Buscador' : 'Search' },
                  ] as const
                ).map((item) => {
                  const active = customLayout[item.key];
                  return (
                    <button
                      key={item.key}
                      type="button"
                      onClick={() =>
                        updateCustomLayout((prev) => ({ ...prev, [item.key]: !prev[item.key] }))
                      }
                      aria-pressed={active}
                      className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${
                        active
                          ? 'bg-white/15 border-white/30 text-white'
                          : 'bg-transparent border-white/10 text-[#888888] hover:text-white'
                      }`}
                    >
                      {active ? '✓ ' : ''}
                      {item.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Promote / move editor toolbar actions up into Hero */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#c4c4c4]">
                {isEs
                  ? 'Subir opciones del editor aquí arriba (clic para subir o devolver)'
                  : 'Move editor options up here (click to promote or return)'}
              </div>
              <div className="flex flex-wrap gap-2">
                {ALL_PROMOTABLE_ACTIONS.map((id) => {
                  const promoted = customLayout.promotedActions.includes(id);
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => togglePromotedAction(id)}
                      aria-pressed={promoted}
                      className={`h-8 px-3 rounded-full text-xs font-semibold border transition-colors ${
                        promoted
                          ? 'bg-[#ff6b00]/25 border-[#ff6b00]/60 text-[#ffb074]'
                          : 'bg-white/[0.05] border-white/12 text-[#d4d4d4] hover:bg-white/[0.12]'
                      }`}
                    >
                      {promoted ? '↑ ' : '+ '}
                      {promotedActionLabels[id]}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reorder Hero buttons */}
            <div className="space-y-2">
              <div className="text-[11px] font-semibold text-[#c4c4c4]">
                {isEs ? 'Orden de los botones principales' : 'Main button order'}
              </div>
              <div className="flex flex-wrap gap-2">
                {customLayout.heroActionOrder.map((id, idx) => (
                  <div
                    key={id}
                    className="h-8 pl-2 pr-1 rounded-full bg-white/[0.06] border border-white/12 inline-flex items-center gap-1.5 text-xs text-white"
                  >
                    <span className="font-semibold">{heroActionMeta[id].label}</span>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveHeroAction(id, -1)}
                      aria-label={isEs ? `Mover ${heroActionMeta[id].label} a la izquierda` : 'Move left'}
                      className="w-6 h-6 rounded-full hover:bg-white/15 disabled:opacity-25 flex items-center justify-center"
                    >
                      <ArrowLeft className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === customLayout.heroActionOrder.length - 1}
                      onClick={() => moveHeroAction(id, 1)}
                      aria-label={isEs ? `Mover ${heroActionMeta[id].label} a la derecha` : 'Move right'}
                      className="w-6 h-6 rounded-full hover:bg-white/15 disabled:opacity-25 flex items-center justify-center"
                    >
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </section>
    );

    const splitDivider = hasBelowHero ? (
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-disabled={isHeroFrozen}
        aria-label={
          isHeroFrozen
            ? isEs
              ? 'Paneles congelados'
              : 'Panels frozen'
            : isEs
              ? 'Redimensionar panel superior e inferior'
              : 'Resize top and bottom panels'
        }
        aria-valuemin={MIN_HERO_HEIGHT}
        aria-valuemax={getMaxHeroHeight()}
        aria-valuenow={heroHeight ?? undefined}
        tabIndex={isHeroFrozen ? -1 : 0}
        onPointerDown={isHeroFrozen ? undefined : handleHeroResizePointerDown}
        onDoubleClick={isHeroFrozen ? undefined : handleHeroResizeReset}
        onKeyDown={isHeroFrozen ? undefined : handleHeroResizeKeyDown}
        title={
          isHeroFrozen
            ? isEs
              ? 'Ambos paneles están congelados'
              : 'Both panels are frozen'
            : isEs
              ? 'Arrastra para ajustar la altura (doble clic para restablecer)'
              : 'Drag to resize height (double-click to reset)'
        }
        className={`h-3 shrink-0 flex items-center justify-center focus-visible:outline-none ${
          isHeroFrozen ? 'cursor-default pointer-events-none' : 'cursor-row-resize group touch-none'
        }`}
      >
        <span
          className={`h-[3px] w-16 rounded-full transition-colors duration-150 ${
            isHeroFrozen
              ? 'bg-white/10'
              : isResizingHero
                ? 'bg-[#ff6b00]'
                : 'bg-white/25 group-hover:bg-[#ff6b00] group-focus-visible:bg-[#ff6b00]'
          }`}
        />
      </div>
    ) : null;

    const lowerPanel = hasBelowHero ? (
      <div
        ref={isEditorTop ? topPanelRef : undefined}
        className={
          isHeroFrozen
            ? inlineEditorOpen && !spectrumOpen && localTracks.length === 0 && localPlaylists.length === 0
              ? 'flex-1 min-h-0 overflow-hidden overscroll-none pt-0 pb-1 space-y-4'
              : 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-none pt-0 pb-1 space-y-4'
            : isEditorTop
              ? `shrink-0 min-h-0 max-h-[78%] overflow-y-auto overflow-x-hidden overscroll-none pt-0 pb-1 space-y-4 ${
                  heroHeight !== null ? 'h-[var(--home-hero-height)]' : ''
                }`
              : 'flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-none pt-0 pb-1 space-y-4'
        }
      >
        {inlineEditorOpen && (
          <div ref={editorSectionRef} className="scroll-mt-2">
            <AutomixEditor
              tracks={localTracks}
              title={isEs ? 'Editor para el Automix' : 'Automix Editor'}
              onUploadTracks={() => fileInputRef.current?.click()}
              onClose={() => setInlineEditorOpen(false)}
              onToggleCustomize={() => setCustomizeOpen((prev) => !prev)}
              promotedToolbarActions={customLayout.promotedActions}
              toolbarBridgeRef={toolbarBridgeRef}
              onToolbarStateChange={handleToolbarStateChange}
              className="rounded-2xl border border-white/[0.08]"
            />
          </div>
        )}

        {spectrumOpen && (
          <D3SpectrumAnalyzer
            isEs={isEs}
            height={240}
            compact
            onClose={() => toggleSpectrumOpen(false)}
          />
        )}

        {/* Real OAuth / HTTP 401 / 403 / Redirect URI Error Diagnostics */}
        {authError && (
          <section
            role="alert"
            className="rounded-2xl bg-red-950/40 border border-red-500/35 p-6 space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-base font-bold text-red-200">
                {prefs.language === 'es'
                  ? 'Diagnóstico de error en conexión Spotify'
                  : 'Spotify connection diagnostic'}
                {authError.status ? ` (HTTP ${authError.status})` : ''}
                {authError.code ? ` · ${authError.code}` : ''}
              </h2>
              <button
                type="button"
                onClick={clearAuthError}
                className="text-xs text-red-200/80 hover:text-white underline"
              >
                {t.common.cancel}
              </button>
            </div>
            <p className="text-sm text-red-100 leading-relaxed">{authError.message}</p>
          </section>
        )}

        {/* Server connectivity warning only if backend is unreachable */}
        {configStatus === 'server_unreachable' && (
          <section className="rounded-2xl bg-[#0d0d0d] border border-amber-400/25 p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-amber-200">
                {prefs.language === 'es'
                  ? 'Servidor backend sin respuesta'
                  : 'Backend server unreachable'}
              </h2>
              <button
                type="button"
                onClick={() => recheckConfig()}
                className="h-8 px-3.5 rounded-full bg-[#161616] hover:bg-[#222222] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>
                  {prefs.language === 'es' ? 'Verificar configuración' : 'Recheck config'}
                </span>
              </button>
            </div>
            <p className="text-sm text-[#d4d4d4] mt-2 leading-relaxed max-w-3xl">
              {configError}
            </p>
          </section>
        )}

        {/* Local Playlists */}
        {renderLocalHomeSections(false)}
      </div>
    ) : null;

    return (
      <div
        ref={splitContainerRef}
        className="h-full flex flex-col overflow-hidden overscroll-none"
      >
        {/* Hidden Audio Picker */}
        <input
          ref={fileInputRef}
          type="file"
          accept="audio/*"
          multiple
          onChange={(e) => void handleUploadPick(e)}
          className="hidden"
        />

        {isEditorTop ? (
          <>
            {lowerPanel}
            {splitDivider}
            {heroPanel}
          </>
        ) : (
          <>
            {heroPanel}
            {splitDivider}
            {lowerPanel}
          </>
        )}
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto overflow-x-hidden space-y-9 pb-10">
      {/* Authenticated Personalized Header */}
      <section className="rounded-2xl bg-gradient-to-b from-[#3d1904]/80 to-[#060606] p-6 max-sm:p-4 border border-white/[0.06]">
        <TopBarControls
          onOpenMobileMenu={onOpenMobileMenu}
          draggableGroups
          className="mb-3 flex items-center justify-between gap-2.5"
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <input
            ref={fileInputRef}
            type="file"
            accept="audio/*"
            multiple
            onChange={(e) => void handleUploadPick(e)}
            className="hidden"
          />
          <div className="flex-1 min-w-0">
            <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
              {greetingText}
            </h1>
            <p className="text-xs text-[#f2d3b8] mt-1">
              DRCK EVENTO · {user?.product === 'premium' ? 'Spotify Premium' : 'Spotify Free'} · {playlists.length}{' '}
              {t.nav.playlists.toLowerCase()}
            </p>
            <GlobalSearchForm
              searchInputRef={searchInputRef}
              navigateOnFocus={false}
              className="relative mt-3 max-w-md w-full"
              inputClassName="w-full h-10 pl-10 pr-9 rounded-full bg-black/65 text-sm text-white placeholder:text-[#c4c4c4] border border-white/15 focus:border-[#ff6b00]/75 focus:bg-black/85 focus:outline-none transition-colors"
            />
            <div className="flex flex-wrap items-center gap-2 mt-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{isEs ? 'Subir audio' : 'Upload'}</span>
              </button>
              <button
                type="button"
                onClick={() => setPartyModeOpen(true)}
                className="h-9 px-4 rounded-full bg-black/70 hover:bg-black border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5 text-[#ff6b00]" />
                <span>{isEs ? 'Modo fiesta' : 'Party mode'}</span>
              </button>
              <button
                type="button"
                onClick={() => setEqPanelOpen(true)}
                className="h-9 px-4 rounded-full bg-black/70 hover:bg-black border border-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#ff6b00]" />
                <span>EQ</span>
              </button>
              <button
                type="button"
                onClick={() => toggleSpectrumOpen()}
                aria-pressed={spectrumOpen}
                className={`h-9 px-4 rounded-full border text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                  spectrumOpen
                    ? 'bg-[#ff6b00]/20 hover:bg-[#ff6b00]/30 border-[#ff6b00]/55 text-[#ff9b52]'
                    : 'bg-black/70 hover:bg-black border-white/20 text-white'
                }`}
              >
                <Activity className="w-3.5 h-3.5 text-[#ff6b00]" />
                <span>{isEs ? 'Espectro' : 'Spectrum'}</span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <div className="flex items-center p-1 rounded-lg bg-black/40 border border-white/[0.06]">
              {(
                [
                  { id: 'short_term', label: prefs.language === 'es' ? '4 sem' : '4 wks' },
                  { id: 'medium_term', label: prefs.language === 'es' ? '6 meses' : '6 mos' },
                  { id: 'long_term', label: prefs.language === 'es' ? 'Siempre' : 'All time' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setTimeRange(opt.id)}
                  className={`px-3 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
                    timeRange === opt.id ? 'bg-[#ff6b00] text-black' : 'text-[#d4d4d4] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={loadHomeData}
              title={t.common.retry}
              aria-label={t.common.retry}
              className="w-8 h-8 rounded-full bg-black/40 hover:bg-black/70 text-white flex items-center justify-center transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Quick-access playlist tiles */}
        {playlists.length > 0 && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 mt-5">
            {playlists.slice(0, 6).map((pl) => (
              <button
                key={pl.id}
                type="button"
                onClick={() => navigate({ name: 'playlist', id: pl.id })}
                className="group flex items-center gap-3 rounded-lg bg-white/[0.07] hover:bg-white/[0.14] transition-colors overflow-hidden text-left pr-3"
              >
                <CoverArt images={pl.images} alt={pl.name} kind="playlist" className="w-14 h-14" rounded="sm" />
                <span className="text-sm font-semibold text-white truncate flex-1">{pl.name}</span>
                <span className="w-9 h-9 rounded-full bg-[#ff6b00] text-black flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity shrink-0">
                  <Play className="w-4 h-4 fill-black ml-0.5" />
                </span>
              </button>
            ))}
          </div>
        )}

        {renderLiveSyncBar(inlineEditorOpen)}
      </section>

      {inlineEditorOpen && (
        <div ref={editorSectionRef} className="scroll-mt-2">
          <AutomixEditor
            tracks={localTracks}
            title={isEs ? 'Editor para el Automix' : 'Automix Editor'}
            onUploadTracks={() => fileInputRef.current?.click()}
            onClose={() => setInlineEditorOpen(false)}
            onToggleCustomize={() => setCustomizeOpen((prev) => !prev)}
            promotedToolbarActions={customLayout.promotedActions}
            toolbarBridgeRef={toolbarBridgeRef}
            onToolbarStateChange={handleToolbarStateChange}
            className="rounded-2xl border border-white/[0.08]"
          />
        </div>
      )}

      {spectrumOpen && (
        <D3SpectrumAnalyzer
          isEs={isEs}
          height={240}
          compact
          onClose={() => toggleSpectrumOpen(false)}
        />
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/30 text-sm text-red-200 flex items-center justify-between gap-3">
          <span>{errorMsg}</span>
          <button
            type="button"
            onClick={loadHomeData}
            className="px-3 py-1.5 rounded-full bg-white/10 hover:bg-white/20 text-xs font-semibold text-white"
          >
            {t.common.retry}
          </button>
        </div>
      )}

      {/* Local Audio & Local Playlists */}
      {renderLocalHomeSections(true)}

      {/* Top Tracks */}
      <section>
        <div className="flex items-center justify-between mb-3">
          <h2 className="font-display text-xl font-bold text-white">{t.home.topTracks}</h2>
          <button
            type="button"
            onClick={() => navigate({ name: 'library', tab: 'tracks' })}
            className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
          >
            {t.nav.likedSongs} →
          </button>
        </div>
        {loading && topTracks.length === 0 ? (
          <div className="space-y-2">
            {[1, 2, 3, 4, 5].map((n) => (
              <div key={n} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
            ))}
          </div>
        ) : topTracks.length > 0 ? (
          <TrackList tracks={topTracks} onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)} />
        ) : (
          <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
            {t.library.emptyItems}
          </div>
        )}
      </section>

      {/* Top Artists */}
      {topArtists.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-xl font-bold text-white">{t.home.topArtists}</h2>
            <button
              type="button"
              onClick={() => navigate({ name: 'library', tab: 'artists' })}
              className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
            >
              {t.nav.artists} →
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {topArtists.map((artist) => (
              <MediaCard
                key={artist.id}
                title={artist.name}
                subtitle={artist.genres?.[0] || (prefs.language === 'es' ? 'Artista' : 'Artist')}
                images={artist.images}
                kind="artist"
                onClick={() => navigate({ name: 'artist', id: artist.id })}
              />
            ))}
          </div>
        </section>
      )}

      {/* Smart Mixes */}
      {smartMixes.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-xl font-bold text-white">{t.home.smartMixes}</h2>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {smartMixes.map((mix) => (
              <div
                key={mix.id}
                className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] p-4 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-center gap-3 mb-3">
                    <CoverArt
                      images={mix.tracks[0]?.album?.images}
                      alt={mix.title}
                      kind="playlist"
                      className="w-14 h-14"
                      rounded="md"
                    />
                    <div className="min-w-0 flex-1">
                      <h3 className="font-display text-base font-bold text-white truncate">{mix.title}</h3>
                      <p className="text-xs text-[#c4c4c4] line-clamp-2 mt-0.5">{mix.subtitle}</p>
                    </div>
                  </div>
                  <ul className="space-y-1 text-xs text-[#c7c7c7]">
                    {mix.tracks.slice(0, 3).map((tr) => (
                      <li key={tr.id} className="truncate">
                        {tr.name} <span className="text-[#c4c4c4]">· {tr.artists[0]?.name}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <div className="flex items-center gap-2 pt-2 border-t border-white/[0.06]">
                  <button
                    type="button"
                    onClick={() =>
                      playTrack({
                        track: mix.tracks[0],
                        uris: mix.tracks.map((tr) => tr.uri),
                      })
                    }
                    className="flex-1 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                  >
                    <Play className="w-3.5 h-3.5 fill-black" />
                    <span>{t.common.playAll}</span>
                  </button>
                  <button
                    type="button"
                    disabled={creatingMixId === mix.id}
                    onClick={() => handleSaveSmartMix(mix)}
                    className="h-9 px-3.5 rounded-full border border-white/15 hover:bg-white/10 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors disabled:opacity-50"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{prefs.language === 'es' ? 'Guardar' : 'Save'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Recently Played */}
      {recentlyPlayed.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-xl font-bold text-white">{t.home.recentlyPlayed}</h2>
            <button
              type="button"
              onClick={() => navigate({ name: 'history' })}
              className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
            >
              {t.nav.history} →
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {recentlyPlayed
              .filter((item, idx, arr) => arr.findIndex((x) => x.track.id === item.track.id) === idx)
              .slice(0, 6)
              .map((item) => (
                <MediaCard
                  key={`${item.track.id}-${item.played_at}`}
                  title={item.track.name}
                  subtitle={item.track.artists.map((a) => a.name).join(', ')}
                  images={item.track.album?.images}
                  kind="album"
                  onClick={() =>
                    item.track.album?.id
                      ? navigate({ name: 'album', id: item.track.album.id })
                      : playTrack({ track: item.track })
                  }
                  onQuickPlay={() => playTrack({ track: item.track })}
                />
              ))}
          </div>
        </section>
      )}

      {/* New Releases */}
      {newReleases.length > 0 && (
        <section>
          <div className="flex items-center justify-between mb-3">
            <h2 className="font-display text-xl font-bold text-white">{t.home.newReleases}</h2>
            <button
              type="button"
              onClick={() => navigate({ name: 'explore' })}
              className="text-xs font-semibold text-[#c4c4c4] hover:text-white transition-colors"
            >
              {t.nav.explore} →
            </button>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {newReleases.map((album) => (
              <MediaCard
                key={album.id}
                title={album.name}
                subtitle={album.artists.map((a) => a.name).join(', ')}
                images={album.images}
                kind="album"
                onClick={() => navigate({ name: 'album', id: album.id })}
              />
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
