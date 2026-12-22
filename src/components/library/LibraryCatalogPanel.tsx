import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Accessibility,
  BookmarkPlus,
  Check,
  Clock,
  Compass,
  Copy,
  Download,
  Heart,
  ListMusic,
  Loader2,
  Moon,
  Music2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  RotateCcw,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Timer,
  TrendingUp,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePlayer } from '../../context/PlayerContext';
import { AccessibilityPanelModal } from '../AccessibilityPanelModal';
import {
  IMPORTED_CATALOG_PLAYLISTS,
  type ImportedCatalogPlaylist,
} from '../../data/importedCatalogPlaylists';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  applyAccessibilityToDocument,
  getActiveAccessibilityCount,
  loadAccessibilityFromStorage,
  saveAccessibilityToStorage,
  type AccessibilitySettings,
} from '../../services/accessibilitySettings';
import {
  CATALOG_FAVORITES_STORAGE_KEY,
  CATALOG_GENRES,
  CATALOG_RECENTS_STORAGE_KEY,
  SESSION_DURATION_SECONDS,
  buildMixedSessionQueue,
  buildPlaylistExportBundle,
  formatCatalogTime,
  formatClockMMSS,
  loadCatalogTracksStorage,
  parseImportedPlaylistsJson,
  queryItunesCatalog,
  saveCatalogTracksStorage,
  triggerJsonDownload,
  type CatalogGenreItem,
  type CatalogQuickFilter,
  type CatalogSearchScope,
  type CatalogTrack,
} from '../../services/catalogExplorer';

interface LibraryCatalogPanelProps {
  onImportPlaylists?: (
    playlists: Array<{ name: string; description?: string; trackIds: string[] }>
  ) => Promise<void>;
}

function CatalogArtwork({ src, alt, className = '' }: { src?: string; alt: string; className?: string }) {
  const [errored, setErrored] = useState(false);

  useEffect(() => {
    setErrored(false);
  }, [src]);

  if (!src || errored) {
    return (
      <div
        className={`flex items-center justify-center bg-[#141414] text-[#ff6b00]/80 ${className}`}
        aria-hidden="true"
      >
        <Music2 className="w-6 h-6" />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setErrored(true)}
      className={`object-cover bg-[#141414] ${className}`}
    />
  );
}

export const LibraryCatalogPanel: React.FC<LibraryCatalogPanelProps> = ({ onImportPlaylists }) => {
  const { prefs, notify } = useAuth();
  const { localPlaylists, createLocalPlaylist, isPlaying: isMainPlaying, togglePlay: toggleMainPlay } = usePlayer();
  const isEs = prefs.language === 'es';

  const [searchInput, setSearchInput] = useState('');
  const [searchScope, setSearchScope] = useState<CatalogSearchScope>('all');
  const [quickFilter, setQuickFilter] = useState<CatalogQuickFilter>('new');
  const [selectedGenre, setSelectedGenre] = useState<CatalogGenreItem | null>(null);
  const [resultsLabel, setResultsLabel] = useState<string>(isEs ? 'Novedades' : 'New Releases');

  const [tracks, setTracks] = useState<CatalogTrack[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [showAllGenres, setShowAllGenres] = useState(false);

  const [favorites, setFavorites] = useState<CatalogTrack[]>(() =>
    loadCatalogTracksStorage(CATALOG_FAVORITES_STORAGE_KEY)
  );
  const [recents, setRecents] = useState<CatalogTrack[]>(() =>
    loadCatalogTracksStorage(CATALOG_RECENTS_STORAGE_KEY)
  );
  const [activeCollectionTab, setActiveCollectionTab] = useState<'explore' | 'favorites' | 'recents'>('explore');

  // 30-minute continuous multi-genre session
  const [sessionRemainingSec, setSessionRemainingSec] = useState(SESSION_DURATION_SECONDS);
  const [sessionActive, setSessionActive] = useState(false);
  const [isBuildingSession, setIsBuildingSession] = useState(false);
  const [sessionQueue, setSessionQueue] = useState<CatalogTrack[]>([]);

  // Sleep timer with smooth fade-out
  const [sleepPopoverOpen, setSleepPopoverOpen] = useState(false);
  const [sleepMode, setSleepMode] = useState<'off' | 'end-of-track' | 'countdown'>('off');
  const [sleepRemainingSec, setSleepRemainingSec] = useState(0);
  const [smoothFadeEnabled, setSmoothFadeEnabled] = useState(true);

  // Preview audio player state
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fadeTimerRef = useRef<number | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const [currentTrack, setCurrentTrack] = useState<CatalogTrack | null>(null);
  const [playQueue, setPlayQueue] = useState<CatalogTrack[]>([]);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(30);
  const [volume, setVolume] = useState(80);
  const [isMuted, setIsMuted] = useState(false);
  const [isRepeat, setIsRepeat] = useState(false);
  const [isShuffle, setIsShuffle] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Accessibility modal & live announcer
  const [accessibilityOpen, setAccessibilityOpen] = useState(false);
  const [a11ySettings, setA11ySettings] = useState<AccessibilitySettings>(() =>
    loadAccessibilityFromStorage()
  );
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  // Imported user playlists state
  const [activeImportedPlaylistId, setActiveImportedPlaylistId] = useState<string | null>(null);
  const [savingPlaylistId, setSavingPlaylistId] = useState<string | null>(null);

  const favoriteIds = useMemo(() => new Set(favorites.map((t) => t.id)), [favorites]);
  const localPlaylistNames = useMemo(
    () => new Set(localPlaylists.map((pl) => pl.name.trim().toLowerCase())),
    [localPlaylists]
  );
  const activeA11yCount = useMemo(
    () => getActiveAccessibilityCount(a11ySettings),
    [a11ySettings]
  );

  const announce = useCallback(
    (message: string) => {
      if (!a11ySettings.screenReaderHints) return;
      setLiveAnnouncement('');
      window.setTimeout(() => setLiveAnnouncement(message), 20);
    },
    [a11ySettings.screenReaderHints]
  );

  const handleChangeA11ySetting = useCallback(
    (key: keyof AccessibilitySettings, value: boolean) => {
      const next: AccessibilitySettings = { ...a11ySettings, [key]: value };
      setA11ySettings(next);
      saveAccessibilityToStorage(next);
      applyAccessibilityToDocument(next);
      if (key === 'screenReaderHints') {
        if (value) {
          setLiveAnnouncement(
            isEs
              ? 'Avisos para lector de pantalla activados.'
              : 'Screen reader hints enabled.'
          );
        }
      } else {
        announce(
          isEs
            ? 'Preferencia de accesibilidad actualizada.'
            : 'Accessibility preference updated.'
        );
      }
    },
    [a11ySettings, announce, isEs]
  );

  const handleResetA11yDefaults = useCallback(() => {
    const next = { ...DEFAULT_ACCESSIBILITY_SETTINGS };
    setA11ySettings(next);
    saveAccessibilityToStorage(next);
    applyAccessibilityToDocument(next);
    announce(
      isEs
        ? 'Preferencias de accesibilidad restauradas.'
        : 'Accessibility preferences reset.'
    );
    notify(
      isEs
        ? 'Accesibilidad restaurada a valores predeterminados.'
        : 'Accessibility reset to defaults.',
      'info'
    );
  }, [announce, isEs, notify]);

  useEffect(() => {
    saveCatalogTracksStorage(CATALOG_FAVORITES_STORAGE_KEY, favorites, 150);
  }, [favorites]);

  useEffect(() => {
    saveCatalogTracksStorage(CATALOG_RECENTS_STORAGE_KEY, recents, 50);
  }, [recents]);

  const clearFadeTimer = useCallback(() => {
    if (fadeTimerRef.current !== null) {
      window.clearInterval(fadeTimerRef.current);
      fadeTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearFadeTimer();
      searchAbortRef.current?.abort();
    };
  }, [clearFadeTimer]);

  const runSearch = useCallback(
    async (
      term: string,
      label: string,
      options?: { scope?: CatalogSearchScope; entity?: 'song' | 'album' }
    ) => {
      searchAbortRef.current?.abort();
      const controller = new AbortController();
      searchAbortRef.current = controller;

      setIsLoading(true);
      setErrorMsg(null);
      setResultsLabel(label);
      setActiveCollectionTab('explore');

      try {
        const items = await queryItunesCatalog(term, {
          scope: options?.scope ?? 'all',
          entity: options?.entity,
          limit: 24,
          signal: controller.signal,
        });
        if (!controller.signal.aborted) {
          setTracks(items);
          if (items.length === 0) {
            setErrorMsg(
              isEs
                ? 'No se encontraron resultados para esta búsqueda.'
                : 'No results found for this search.'
            );
          }
        }
      } catch (err) {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setTracks([]);
        setErrorMsg(
          isEs
            ? 'No se pudo cargar el catálogo en este momento. Intenta de nuevo.'
            : 'Unable to load the catalog right now. Please try again.'
        );
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      }
    },
    [isEs]
  );

  // Initial load with real iTunes releases
  useEffect(() => {
    void runSearch('latin hits 2026', isEs ? 'Novedades' : 'New Releases', {
      entity: 'song',
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Debounced search input
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) return;
    const timer = window.setTimeout(() => {
      setSelectedGenre(null);
      void runSearch(
        trimmed,
        isEs ? `Resultados: "${trimmed}"` : `Results: "${trimmed}"`,
        { scope: searchScope }
      );
    }, 380);
    return () => window.clearTimeout(timer);
  }, [isEs, runSearch, searchInput, searchScope]);

  const handleQuickFilter = (filter: CatalogQuickFilter) => {
    setQuickFilter(filter);
    setSelectedGenre(null);
    setActiveImportedPlaylistId(null);
    setSearchInput('');
    if (filter === 'new') {
      void runSearch('latin hits 2026', isEs ? 'Novedades' : 'New Releases', { entity: 'song' });
    } else if (filter === 'charts') {
      void runSearch('top global hits', isEs ? 'Listas de éxitos' : 'Top Charts', { entity: 'song' });
    } else {
      setShowAllGenres(true);
      void runSearch('pop latino hits', isEs ? 'Ánimo y géneros' : 'Moods & Genres', {
        entity: 'song',
      });
    }
  };

  const handleSelectGenre = (genre: CatalogGenreItem) => {
    setSelectedGenre(genre);
    setActiveImportedPlaylistId(null);
    setQuickFilter('moods');
    setSearchInput('');
    void runSearch(genre.queryTerm, genre.name, { entity: 'song' });
  };

  const handleOpenImportedPlaylist = (playlist: ImportedCatalogPlaylist) => {
    setActiveImportedPlaylistId(playlist.id);
    setSelectedGenre(null);
    setSearchInput('');

    if (playlist.isFavoritesShortcut) {
      setActiveCollectionTab('favorites');
      announce(
        isEs
          ? `Mostrando favoritos del catálogo (${favorites.length}).`
          : `Showing catalog favorites (${favorites.length}).`
      );
      return;
    }

    if (playlist.tracks.length > 0) {
      searchAbortRef.current?.abort();
      setIsLoading(false);
      setErrorMsg(null);
      setResultsLabel(playlist.title);
      setActiveCollectionTab('explore');
      setTracks(playlist.tracks);
      announce(
        isEs
          ? `Playlist ${playlist.title} abierta con ${playlist.tracks.length} pista.`
          : `Playlist ${playlist.title} opened with ${playlist.tracks.length} track.`
      );
      return;
    }

    if (playlist.queryHint) {
      void runSearch(playlist.queryHint, playlist.title, { entity: 'song' });
      announce(
        isEs
          ? `Cargando canciones para ${playlist.title}.`
          : `Loading songs for ${playlist.title}.`
      );
    }
  };

  const handleSaveImportedPlaylistToLocal = async (playlist: ImportedCatalogPlaylist) => {
    if (localPlaylistNames.has(playlist.title.trim().toLowerCase())) {
      notify(
        isEs
          ? `"${playlist.title}" ya está en tu biblioteca local.`
          : `"${playlist.title}" is already in your local library.`,
        'info'
      );
      return;
    }

    setSavingPlaylistId(playlist.id);
    try {
      const description =
        playlist.tracks.length > 0
          ? `${playlist.creator} · ${playlist.tracks
              .map((t) => `${t.title} (${t.artist})`)
              .join(', ')}`
          : playlist.queryHint
          ? `${playlist.creator} · Búsqueda sugerida: ${playlist.queryHint}`
          : playlist.creator;
      const created = await createLocalPlaylist(playlist.title, description);
      if (created) {
        notify(
          isEs
            ? `Playlist "${playlist.title}" guardada en tu biblioteca local.`
            : `Playlist "${playlist.title}" saved to your local library.`,
          'success'
        );
      }
    } finally {
      setSavingPlaylistId(null);
    }
  };

  const recordRecent = useCallback((track: CatalogTrack) => {
    setRecents((prev) => [track, ...prev.filter((item) => item.id !== track.id)].slice(0, 30));
  }, []);

  const playCatalogTrack = useCallback(
    async (track: CatalogTrack, queueSource?: CatalogTrack[]) => {
      if (!track.previewUrl) {
        notify(
          isEs
            ? 'Esta pista no incluye vista previa de 30s.'
            : 'This track does not have a 30s preview.',
          'warning'
        );
        return;
      }

      if (isMainPlaying) {
        try {
          await toggleMainPlay();
        } catch {
          // ignore main player pause error
        }
      }

      const audio = audioRef.current;
      if (!audio) return;

      clearFadeTimer();
      setCurrentTrack(track);
      setDuration(track.durationSec || 30);
      setCurrentTime(0);
      if (queueSource && queueSource.length > 0) {
        setPlayQueue(queueSource.filter((t) => Boolean(t.previewUrl)));
      }
      recordRecent(track);
      announce(
        isEs
          ? `Reproduciendo vista previa de ${track.title} de ${track.artist}.`
          : `Playing preview of ${track.title} by ${track.artist}.`
      );

      const targetVol = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
      audio.src = track.previewUrl;
      audio.loop = isRepeat;
      audio.volume = smoothFadeEnabled && targetVol > 0 ? targetVol * 0.12 : targetVol;
      audio.load();

      try {
        await audio.play();
        setIsPlaying(true);
        if (smoothFadeEnabled && targetVol > 0) {
          let step = 0;
          fadeTimerRef.current = window.setInterval(() => {
            step += 1;
            const el = audioRef.current;
            if (!el) {
              clearFadeTimer();
              return;
            }
            el.volume = targetVol * (0.12 + 0.88 * Math.min(1, step / 10));
            if (step >= 10) clearFadeTimer();
          }, 40);
        }
      } catch {
        setIsPlaying(false);
        notify(
          isEs
            ? 'El navegador bloqueó la reproducción automática. Pulsa Play.'
            : 'Browser blocked autoplay. Press Play.',
          'info'
        );
      }
    },
    [clearFadeTimer, isEs, isMainPlaying, isMuted, isRepeat, notify, recordRecent, smoothFadeEnabled, toggleMainPlay, volume]
  );

  const toggleCatalogPlayPause = useCallback(async () => {
    const audio = audioRef.current;
    if (!audio || !currentTrack?.previewUrl) return;
    if (isPlaying) {
      audio.pause();
      setIsPlaying(false);
      setSessionActive(false);
    } else {
      if (isMainPlaying) {
        try {
          await toggleMainPlay();
        } catch {
          // ignore
        }
      }
      try {
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    }
  }, [currentTrack, isMainPlaying, isPlaying, toggleMainPlay]);

  const handleStepTrack = useCallback(
    (direction: 1 | -1) => {
      if (playQueue.length === 0 || !currentTrack) return;
      if (isShuffle && direction === 1 && playQueue.length > 1) {
        const candidates = playQueue.filter((t) => t.id !== currentTrack.id);
        const pick = candidates[Math.floor(Math.random() * candidates.length)];
        if (pick) void playCatalogTrack(pick);
        return;
      }
      const idx = playQueue.findIndex((t) => t.id === currentTrack.id);
      const nextIdx =
        idx < 0
          ? 0
          : (idx + direction + playQueue.length) % playQueue.length;
      void playCatalogTrack(playQueue[nextIdx]);
    },
    [currentTrack, isShuffle, playCatalogTrack, playQueue]
  );

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.volume = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
    audio.muted = isMuted;
  }, [isMuted, volume]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.loop = isRepeat;
  }, [isRepeat]);

  // 30-min session countdown
  useEffect(() => {
    if (!sessionActive) return;
    const id = window.setInterval(() => {
      setSessionRemainingSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [sessionActive]);

  useEffect(() => {
    if (!sessionActive || sessionRemainingSec > 0) return;
    setSessionActive(false);
    audioRef.current?.pause();
    setIsPlaying(false);
    notify(
      isEs
        ? 'Sesión continua de 30 minutos completada.'
        : '30-minute continuous session completed.',
      'info'
    );
  }, [isEs, notify, sessionActive, sessionRemainingSec]);

  // Sleep timer countdown with optional smooth fade-out
  useEffect(() => {
    if (sleepMode !== 'countdown' || sleepRemainingSec <= 0) return;
    const id = window.setInterval(() => {
      setSleepRemainingSec((prev) => Math.max(0, prev - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [sleepMode, sleepRemainingSec]);

  useEffect(() => {
    if (sleepMode !== 'countdown' || sleepRemainingSec > 0) return;
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      if (smoothFadeEnabled && audio.volume > 0.05) {
        const startVol = audio.volume;
        let step = 0;
        clearFadeTimer();
        fadeTimerRef.current = window.setInterval(() => {
          step += 1;
          const el = audioRef.current;
          if (!el) {
            clearFadeTimer();
            return;
          }
          el.volume = startVol * Math.max(0, 1 - step / 8);
          if (step >= 8) {
            clearFadeTimer();
            el.pause();
            el.volume = isMuted ? 0 : Math.min(1, Math.max(0, volume / 100));
          }
        }, 75);
      } else {
        audio.pause();
      }
    }
    setIsPlaying(false);
    setSessionActive(false);
    setSleepMode('off');
    notify(
      isEs
        ? 'Temporizador finalizado: vista previa pausada.'
        : 'Sleep timer finished: preview paused.',
      'info'
    );
  }, [clearFadeTimer, isEs, isMuted, notify, sleepMode, sleepRemainingSec, smoothFadeEnabled, volume]);

  const handleToggle30MinSession = async () => {
    if (sessionActive) {
      setSessionActive(false);
      audioRef.current?.pause();
      setIsPlaying(false);
      return;
    }

    if (sessionQueue.length > 0 && sessionRemainingSec < SESSION_DURATION_SECONDS && sessionRemainingSec > 0) {
      setSessionActive(true);
      if (currentTrack?.previewUrl) {
        await toggleCatalogPlayPause();
      } else {
        await playCatalogTrack(sessionQueue[0], sessionQueue);
      }
      return;
    }

    setIsBuildingSession(true);
    try {
      const mixed = await buildMixedSessionQueue();
      if (mixed.length === 0) {
        notify(
          isEs
            ? 'No se pudieron obtener pistas para la sesión.'
            : 'Could not load tracks for the session.',
          'warning'
        );
        return;
      }
      setSessionQueue(mixed);
      setTracks(mixed);
      setResultsLabel(isEs ? 'Sesión continua 30 min (6 géneros)' : '30-min Continuous Session (6 genres)');
      setActiveCollectionTab('explore');
      setSessionRemainingSec(SESSION_DURATION_SECONDS);
      setSessionActive(true);
      await playCatalogTrack(mixed[0], mixed);
    } catch {
      notify(
        isEs ? 'Error al crear la sesión continua.' : 'Failed to build continuous session.',
        'error'
      );
    } finally {
      setIsBuildingSession(false);
    }
  };

  const handleResetSession = () => {
    setSessionActive(false);
    setSessionRemainingSec(SESSION_DURATION_SECONDS);
    setSessionQueue([]);
  };

  const toggleFavorite = (track: CatalogTrack) => {
    const exists = favoriteIds.has(track.id);
    setFavorites((prev) => {
      if (prev.some((item) => item.id === track.id)) {
        return prev.filter((item) => item.id !== track.id);
      }
      return [track, ...prev].slice(0, 150);
    });
    if (!exists) {
      notify(
        isEs
          ? `Guardada en favoritos del catálogo: "${track.title}"`
          : `Saved to catalog favorites: "${track.title}"`,
        'success'
      );
    }
  };

  const handleCopyTrack = async (track: CatalogTrack) => {
    const text = `${track.title} — ${track.artist}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(track.id);
      window.setTimeout(() => setCopiedId((prev) => (prev === track.id ? null : prev)), 1800);
      notify(isEs ? 'Título y artista copiados.' : 'Title and artist copied.', 'success');
    } catch {
      notify(isEs ? 'No se pudo copiar al portapapeles.' : 'Clipboard copy failed.', 'warning');
    }
  };

  const handleSaveFavoritesAsPlaylist = async () => {
    if (favorites.length === 0) return;
    const plName = isEs ? 'Favoritos del Catálogo' : 'Catalog Favorites';
    const created = await createLocalPlaylist(
      plName,
      isEs
        ? `${favorites.length} referencias guardadas desde el Catálogo online (previews de 30s).`
        : `${favorites.length} saved references from the online Catalog (30s previews).`
    );
    if (created) {
      notify(
        isEs
          ? `Playlist "${plName}" creada en tu biblioteca local.`
          : `Playlist "${plName}" created in your local library.`,
        'success'
      );
    }
  };

  const handleExportJson = () => {
    try {
      const bundle = buildPlaylistExportBundle(localPlaylists, favorites);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(bundle, `drck-evento-playlists-${stamp}.json`);
      notify(
        isEs
          ? 'Respaldo JSON de playlists y favoritos descargado.'
          : 'JSON backup of playlists and favorites downloaded.',
        'success'
      );
    } catch {
      notify(isEs ? 'No se pudo exportar el respaldo JSON.' : 'Failed to export JSON backup.', 'error');
    }
  };

  const handleImportJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const parsed = parseImportedPlaylistsJson(text);

      if (parsed.catalogFavorites.length > 0) {
        setFavorites((prev) => {
          const existing = new Set(prev.map((t) => t.id));
          const merged = [...parsed.catalogFavorites.filter((t) => !existing.has(t.id)), ...prev];
          return merged.slice(0, 150);
        });
      }

      if (onImportPlaylists && parsed.playlists.length > 0) {
        await onImportPlaylists(
          parsed.playlists.map((pl) => ({
            name: pl.name,
            description: pl.description,
            trackIds: pl.trackIds,
          }))
        );
      }

      notify(
        isEs
          ? `Importación lista: ${parsed.playlists.length} playlists y ${parsed.catalogFavorites.length} favoritos.`
          : `Import ready: ${parsed.playlists.length} playlists and ${parsed.catalogFavorites.length} favorites.`,
        'success'
      );
    } catch (err) {
      notify(
        err instanceof Error
          ? err.message
          : isEs
          ? 'No se pudo importar el archivo JSON.'
          : 'Could not import JSON file.',
        'error'
      );
    }
  };

  const displayedTracks =
    activeCollectionTab === 'favorites'
      ? favorites
      : activeCollectionTab === 'recents'
      ? recents
      : tracks;

  const visibleGenres = showAllGenres ? CATALOG_GENRES : CATALOG_GENRES.slice(0, 8);
  const progressPercent = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

  return (
    <div className="space-y-5 pb-6">
      <audio
        ref={audioRef}
        preload="none"
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onLoadedMetadata={(e) => {
          if (Number.isFinite(e.currentTarget.duration) && e.currentTarget.duration > 0) {
            setDuration(e.currentTarget.duration);
          }
        }}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          if (sleepMode === 'end-of-track') {
            setSleepMode('off');
            setIsPlaying(false);
            setSessionActive(false);
            notify(
              isEs
                ? 'Temporizador: reproducción pausada al finalizar la pista.'
                : 'Sleep timer: playback paused at end of track.',
              'info'
            );
            return;
          }
          if (!isRepeat && playQueue.length > 1) {
            handleStepTrack(1);
          } else {
            setIsPlaying(false);
          }
        }}
      />

      <input
        ref={importInputRef}
        type="file"
        accept="application/json,.json"
        className="hidden"
        onChange={(e) => void handleImportJson(e)}
      />

      {/* Header & Local Backup Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-xl sm:text-2xl font-extrabold text-white flex items-center gap-2">
            <Compass className="w-5 h-5 text-[#ff6b00]" />
            <span>{isEs ? 'Catálogo musical' : 'Music catalog'}</span>
          </h1>
          <p className="text-xs text-[#a8a8a8] mt-0.5">
            {isEs
              ? 'Explora vistas previas de 30s, crea sesiones multigénero y respalda tus playlists en JSON sin depender de Google.'
              : 'Browse 30s previews, build multi-genre sessions, and back up playlists to JSON offline.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setAccessibilityOpen(true)}
            aria-label={isEs ? 'Abrir ajustes de accesibilidad' : 'Open accessibility settings'}
            className="h-8 px-3 rounded-lg bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Accessibility className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Accesibilidad' : 'Accessibility'}</span>
            {activeA11yCount > 0 && (
              <span className="ml-0.5 px-1.5 py-0.5 rounded bg-[#ff6b00] text-black text-[10px] font-bold leading-none tabular-nums">
                {activeA11yCount}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={handleExportJson}
            className="h-8 px-3 rounded-lg bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Exportar JSON' : 'Export JSON'}</span>
          </button>
          <button
            type="button"
            onClick={() => importInputRef.current?.click()}
            className="h-8 px-3 rounded-lg bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>{isEs ? 'Importar JSON' : 'Import JSON'}</span>
          </button>
        </div>
      </div>

      <div className="sr-only" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      {/* Search + Scope + 30-Minute Session Bar */}
      <div className="rounded-2xl bg-[#080808] border border-white/[0.08] p-3.5 sm:p-4 space-y-3.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#9e9e9e] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder={
                isEs
                  ? 'Buscar canción, artista o álbum en catálogo...'
                  : 'Search song, artist, or album in catalog...'
              }
              aria-label={isEs ? 'Buscar en catálogo musical' : 'Search music catalog'}
              className="w-full h-10 pl-9 pr-9 rounded-xl bg-[#121212] text-sm text-white placeholder:text-[#7f7f7f] border border-white/10 focus:border-[#ff6b00] focus:outline-none"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                aria-label={isEs ? 'Limpiar búsqueda' : 'Clear search'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#9e9e9e] hover:text-white p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <label className="sm:w-40 shrink-0">
            <span className="sr-only">{isEs ? 'Alcance de búsqueda' : 'Search scope'}</span>
            <select
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value as CatalogSearchScope)}
              className="w-full h-10 pl-3 pr-8 rounded-xl bg-[#121212] text-xs font-semibold text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none cursor-pointer"
            >
              <option value="all">{isEs ? 'Filtro: Todo' : 'Scope: All'}</option>
              <option value="artist">{isEs ? 'Por artista' : 'By artist'}</option>
              <option value="album">{isEs ? 'Por álbum' : 'By album'}</option>
              <option value="song">{isEs ? 'Por canción' : 'By song'}</option>
            </select>
          </label>
        </div>

        {/* Quick Filter Buttons + 30-Minute Multi-Genre Session Control */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleQuickFilter('new')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                quickFilter === 'new' && !selectedGenre && activeCollectionTab === 'explore'
                  ? 'bg-[#ff6b00] text-black border-[#ff6b00]'
                  : 'bg-[#121212] text-[#d4d4d4] border-white/10 hover:bg-[#1c1c1c]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>{isEs ? 'Novedades' : 'New'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleQuickFilter('charts')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                quickFilter === 'charts' && !selectedGenre && activeCollectionTab === 'explore'
                  ? 'bg-[#ff6b00] text-black border-[#ff6b00]'
                  : 'bg-[#121212] text-[#d4d4d4] border-white/10 hover:bg-[#1c1c1c]'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>{isEs ? 'Listas de éxitos' : 'Charts'}</span>
            </button>
            <button
              type="button"
              onClick={() => handleQuickFilter('moods')}
              className={`h-8 px-3 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                quickFilter === 'moods' && activeCollectionTab === 'explore'
                  ? 'bg-[#ff6b00] text-black border-[#ff6b00]'
                  : 'bg-[#121212] text-[#d4d4d4] border-white/10 hover:bg-[#1c1c1c]'
              }`}
            >
              <Compass className="w-3.5 h-3.5" />
              <span>{isEs ? 'Ánimo y géneros' : 'Moods & genres'}</span>
            </button>
          </div>

          {/* 30-Minute Session Bar */}
          <div className="flex items-center gap-1.5 bg-[#121212] border border-[#ff6b00]/30 rounded-xl px-2.5 py-1">
            <Timer className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
            <span className="text-[11px] font-mono font-bold text-white tabular-nums">
              {formatClockMMSS(sessionRemainingSec)}
            </span>
            <button
              type="button"
              onClick={() => void handleToggle30MinSession()}
              disabled={isBuildingSession}
              className="h-6 px-2.5 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-[11px] font-bold inline-flex items-center gap-1 disabled:opacity-60 cursor-pointer"
            >
              {isBuildingSession ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : sessionActive ? (
                <Pause className="w-3 h-3 fill-black" />
              ) : (
                <Play className="w-3 h-3 fill-black" />
              )}
              <span>
                {sessionActive
                  ? isEs
                    ? 'Pausar sesión'
                    : 'Pause session'
                  : isEs
                  ? 'Sesión 30 min'
                  : '30m session'}
              </span>
            </button>
            {(sessionActive || sessionRemainingSec < SESSION_DURATION_SECONDS) && (
              <button
                type="button"
                onClick={handleResetSession}
                aria-label={isEs ? 'Reiniciar sesión de 30 minutos' : 'Reset 30-minute session'}
                className="w-6 h-6 rounded-lg text-[#b3b3b3] hover:text-white hover:bg-white/10 inline-flex items-center justify-center cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Imported User Playlists (from attached JSON exports) */}
      <section className="space-y-2.5" aria-labelledby="imported-playlists-heading">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="imported-playlists-heading" className="font-display text-sm font-bold text-white">
            {isEs
              ? `Playlists importadas (${IMPORTED_CATALOG_PLAYLISTS.length})`
              : `Imported playlists (${IMPORTED_CATALOG_PLAYLISTS.length})`}
          </h2>
          <p className="text-[11px] text-[#9e9e9e]">
            {isEs
              ? 'Pulsa una lista para abrir sus pistas o cargarla desde el catálogo.'
              : 'Select a playlist to open its tracks or load previews from the catalog.'}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2.5">
          {IMPORTED_CATALOG_PLAYLISTS.map((pl) => {
            const isSelected = activeImportedPlaylistId === pl.id;
            const isSavedLocal = localPlaylistNames.has(pl.title.trim().toLowerCase());
            const cover = pl.tracks[0]?.artworkUrl;
            const subtitle = pl.isFavoritesShortcut
              ? `${favorites.length} ${isEs ? 'favoritos' : 'favorites'}`
              : pl.tracks.length > 0
              ? `${pl.tracks.length} ${isEs ? 'pista guardada' : 'saved track'} · ${pl.creator}`
              : pl.creator;

            return (
              <div
                key={pl.id}
                className={`rounded-xl border p-2.5 flex items-center gap-2.5 transition-colors ${
                  isSelected
                    ? 'bg-[#17100a] border-[#ff6b00]/55'
                    : 'bg-[#0b0b0b] border-white/[0.08] hover:bg-[#141414]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleOpenImportedPlaylist(pl)}
                  className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                >
                  {cover ? (
                    <CatalogArtwork
                      src={cover}
                      alt={pl.title}
                      className="w-11 h-11 rounded-lg shrink-0"
                    />
                  ) : (
                    <div
                      className={`w-11 h-11 rounded-lg shrink-0 flex items-center justify-center border ${
                        pl.isFavoritesShortcut
                          ? 'bg-[#ff6b00]/15 border-[#ff6b00]/30 text-[#ff6b00]'
                          : 'bg-[#141414] border-white/[0.08] text-[#ff8a33]'
                      }`}
                      aria-hidden="true"
                    >
                      {pl.isFavoritesShortcut ? (
                        <Heart className="w-5 h-5 fill-[#ff6b00]" />
                      ) : (
                        <ListMusic className="w-5 h-5" />
                      )}
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <p
                      className={`text-xs font-bold truncate ${
                        isSelected ? 'text-[#ff8a33]' : 'text-white'
                      }`}
                    >
                      {pl.title}
                    </p>
                    <p className="text-[11px] text-[#9e9e9e] truncate mt-0.5">{subtitle}</p>
                  </div>
                </button>

                {!pl.isFavoritesShortcut && (
                  <button
                    type="button"
                    disabled={savingPlaylistId === pl.id}
                    onClick={() => void handleSaveImportedPlaylistToLocal(pl)}
                    title={
                      isSavedLocal
                        ? isEs
                          ? 'Ya guardada en biblioteca local'
                          : 'Already saved locally'
                        : isEs
                        ? 'Guardar en biblioteca local'
                        : 'Save to local library'
                    }
                    aria-label={
                      isSavedLocal
                        ? `${pl.title} ${isEs ? 'guardada en biblioteca local' : 'saved in local library'}`
                        : `${isEs ? 'Guardar en biblioteca local:' : 'Save to local library:'} ${pl.title}`
                    }
                    className={`w-8 h-8 rounded-lg shrink-0 inline-flex items-center justify-center transition-colors cursor-pointer disabled:opacity-50 ${
                      isSavedLocal
                        ? 'text-emerald-400 bg-emerald-500/10'
                        : 'text-[#a8a8a8] hover:text-[#ff6b00] hover:bg-white/10'
                    }`}
                  >
                    {savingPlaylistId === pl.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : isSavedLocal ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <BookmarkPlus className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 17 Mood & Genre Chips */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-white">
            {isEs ? 'Géneros y estados de ánimo' : 'Genres & moods'}
          </h2>
          <button
            type="button"
            onClick={() => setShowAllGenres((prev) => !prev)}
            className="text-xs font-semibold text-[#ff6b00] hover:text-[#ff8a33] cursor-pointer"
          >
            {showAllGenres
              ? isEs
                ? 'Ver menos'
                : 'Show less'
              : isEs
              ? `Ver todos (${CATALOG_GENRES.length})`
              : `Show all (${CATALOG_GENRES.length})`}
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {visibleGenres.map((genre) => {
            const active = selectedGenre?.id === genre.id && activeCollectionTab === 'explore';
            return (
              <button
                key={genre.id}
                type="button"
                onClick={() => handleSelectGenre(genre)}
                className={`h-10 px-3 rounded-xl bg-[#0e0e0e] hover:bg-[#181818] border text-left text-xs font-semibold truncate transition-colors flex items-center gap-2 cursor-pointer ${
                  active ? 'border-[#ff6b00] text-white' : 'border-white/[0.08] text-[#e0e0e0]'
                }`}
              >
                <span
                  className="w-1.5 h-5 rounded-full shrink-0"
                  style={{ backgroundColor: genre.color }}
                  aria-hidden="true"
                />
                <span className="truncate">{genre.name}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Collection Switcher (Resultados / Favoritos / Recientes) */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/[0.08] pb-2.5">
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={() => setActiveCollectionTab('explore')}
            className={`text-sm font-bold pb-1 border-b-2 transition-colors cursor-pointer ${
              activeCollectionTab === 'explore'
                ? 'text-white border-[#ff6b00]'
                : 'text-[#8e8e8e] border-transparent hover:text-white'
            }`}
          >
            {resultsLabel} ({tracks.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveCollectionTab('favorites')}
            className={`text-sm font-bold pb-1 border-b-2 transition-colors cursor-pointer ${
              activeCollectionTab === 'favorites'
                ? 'text-white border-[#ff6b00]'
                : 'text-[#8e8e8e] border-transparent hover:text-white'
            }`}
          >
            {isEs ? 'Favoritos' : 'Favorites'} ({favorites.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveCollectionTab('recents')}
            className={`text-sm font-bold pb-1 border-b-2 transition-colors cursor-pointer ${
              activeCollectionTab === 'recents'
                ? 'text-white border-[#ff6b00]'
                : 'text-[#8e8e8e] border-transparent hover:text-white'
            }`}
          >
            {isEs ? 'Recientes' : 'Recents'} ({recents.length})
          </button>
        </div>

        <div className="flex items-center gap-2">
          {activeCollectionTab === 'favorites' && favorites.length > 0 && (
            <button
              type="button"
              onClick={() => void handleSaveFavoritesAsPlaylist()}
              className="h-7 px-3 rounded-lg bg-[#ff6b00]/15 hover:bg-[#ff6b00]/25 border border-[#ff6b00]/40 text-[#ffb070] text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Plus className="w-3 h-3" />
              <span>{isEs ? 'Crear playlist local' : 'Create local playlist'}</span>
            </button>
          )}
          {activeCollectionTab === 'explore' && (
            <button
              type="button"
              onClick={() => {
                if (selectedGenre) {
                  handleSelectGenre(selectedGenre);
                } else if (searchInput.trim()) {
                  void runSearch(searchInput.trim(), resultsLabel, { scope: searchScope });
                } else {
                  handleQuickFilter(quickFilter);
                }
              }}
              aria-label={isEs ? 'Actualizar catálogo' : 'Refresh catalog'}
              className="h-7 px-2.5 rounded-lg bg-[#121212] hover:bg-[#1c1c1c] border border-white/10 text-[11px] text-[#d4d4d4] inline-flex items-center gap-1 cursor-pointer"
            >
              <RefreshCw className={`w-3 h-3 ${isLoading ? 'animate-spin' : ''}`} />
              <span>{isEs ? 'Actualizar' : 'Refresh'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Results List */}
      {isLoading && activeCollectionTab === 'explore' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div
              key={n}
              className="h-16 rounded-xl bg-[#0e0e0e] border border-white/[0.05] animate-pulse"
            />
          ))}
        </div>
      ) : errorMsg && activeCollectionTab === 'explore' ? (
        <div className="p-6 rounded-xl bg-[#0d0d0d] border border-dashed border-white/15 text-sm text-[#c4c4c4]">
          {errorMsg}
        </div>
      ) : displayedTracks.length === 0 ? (
        <div className="p-6 rounded-xl bg-[#0d0d0d] border border-dashed border-white/15 text-sm text-[#c4c4c4]">
          {activeCollectionTab === 'favorites'
            ? isEs
              ? 'Todavía no tienes favoritos del catálogo. Pulsa el corazón en cualquier canción.'
              : 'No catalog favorites yet. Click the heart on any song.'
            : activeCollectionTab === 'recents'
            ? isEs
              ? 'Las vistas previas que reproduzcas aparecerán aquí.'
              : 'Previews you play will appear here.'
            : isEs
            ? 'No hay canciones para mostrar.'
            : 'No tracks to show.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
          {displayedTracks.map((track) => {
            const isCurrent = currentTrack?.id === track.id;
            const isFav = favoriteIds.has(track.id);
            const isCopied = copiedId === track.id;

            return (
              <div
                key={track.id}
                className={`group rounded-xl p-2.5 border flex items-center gap-3 transition-colors ${
                  isCurrent
                    ? 'bg-[#17100a] border-[#ff6b00]/45'
                    : 'bg-[#0b0b0b] border-white/[0.06] hover:bg-[#141414]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    if (isCurrent) {
                      void toggleCatalogPlayPause();
                    } else {
                      void playCatalogTrack(track, displayedTracks);
                    }
                  }}
                  aria-label={
                    isCurrent && isPlaying
                      ? `${isEs ? 'Pausar' : 'Pause'} ${track.title}`
                      : `${isEs ? 'Reproducir vista previa de' : 'Play preview of'} ${track.title}`
                  }
                  className="relative w-12 h-12 rounded-lg overflow-hidden shrink-0 cursor-pointer"
                >
                  <CatalogArtwork src={track.artworkUrl} alt={track.title} className="w-full h-full" />
                  <span
                    className={`absolute inset-0 bg-black/55 flex items-center justify-center transition-opacity ${
                      isCurrent ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                    }`}
                  >
                    {isCurrent && isPlaying ? (
                      <Pause className="w-4 h-4 text-[#ff6b00] fill-[#ff6b00]" />
                    ) : (
                      <Play className="w-4 h-4 text-white fill-white ml-0.5" />
                    )}
                  </span>
                </button>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5">
                    <p
                      className={`text-sm font-semibold truncate ${
                        isCurrent ? 'text-[#ff8a33]' : 'text-white'
                      }`}
                    >
                      {track.title}
                    </p>
                    {track.explicit && (
                      <span
                        className="px-1 h-[14px] inline-flex items-center justify-center rounded-[2px] bg-white/15 text-[9px] font-bold text-[#d4d4d4] shrink-0"
                        title={isEs ? 'Contenido explícito' : 'Explicit'}
                      >
                        E
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-[#a8a8a8] truncate">
                    {track.artist} · {track.genre}
                  </p>
                </div>

                <span className="text-[11px] font-mono text-[#8e8e8e] tabular-nums hidden sm:inline shrink-0">
                  {track.previewUrl ? '0:30' : track.durationLabel}
                </span>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => toggleFavorite(track)}
                    aria-label={
                      isFav
                        ? `${isEs ? 'Quitar de favoritos' : 'Remove favorite'} ${track.title}`
                        : `${isEs ? 'Guardar en favoritos' : 'Save favorite'} ${track.title}`
                    }
                    className={`w-8 h-8 rounded-lg inline-flex items-center justify-center transition-colors cursor-pointer ${
                      isFav
                        ? 'text-[#ff6b00] bg-[#ff6b00]/10'
                        : 'text-[#9e9e9e] hover:text-white hover:bg-white/10'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isFav ? 'fill-[#ff6b00]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyTrack(track)}
                    aria-label={`${isEs ? 'Copiar' : 'Copy'} ${track.title}`}
                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#9e9e9e] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    {isCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Preview Player Bar with Sleep Timer */}
      <div className="sticky bottom-2 z-20 rounded-2xl bg-[#0a0a0a]/95 backdrop-blur-md border border-white/[0.12] p-3 flex flex-wrap items-center gap-3 shadow-2xl">
        <div className="flex items-center gap-2.5 min-w-[180px] flex-1">
          <CatalogArtwork
            src={currentTrack?.artworkUrl}
            alt={currentTrack?.title || 'Vista previa'}
            className="w-11 h-11 rounded-lg shrink-0"
          />
          <div className="min-w-0">
            <p className="text-xs font-bold text-white truncate">
              {currentTrack ? currentTrack.title : isEs ? 'Selecciona una vista previa' : 'Select a preview'}
            </p>
            <p className="text-[11px] text-[#a3a3a3] truncate">
              {currentTrack
                ? `${currentTrack.artist} · ${isEs ? 'Preview 30s' : '30s Preview'}`
                : isEs
                ? 'Catálogo iTunes en vivo'
                : 'Live iTunes catalog'}
            </p>
          </div>
        </div>

        {/* Transport & Progress */}
        <div className="flex flex-col items-center gap-1 flex-[1.4] min-w-[220px]">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsShuffle((prev) => !prev)}
              aria-label={isEs ? 'Aleatorio' : 'Shuffle'}
              className={`w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                isShuffle ? 'text-[#ff6b00]' : 'text-[#9e9e9e] hover:text-white'
              }`}
            >
              <Shuffle className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleStepTrack(-1)}
              aria-label={isEs ? 'Anterior' : 'Previous'}
              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#d4d4d4] hover:text-white cursor-pointer"
            >
              <SkipBack className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => void toggleCatalogPlayPause()}
              disabled={!currentTrack?.previewUrl}
              aria-label={isPlaying ? (isEs ? 'Pausar' : 'Pause') : isEs ? 'Reproducir' : 'Play'}
              className="w-8 h-8 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black inline-flex items-center justify-center disabled:opacity-40 cursor-pointer"
            >
              {isPlaying ? (
                <Pause className="w-4 h-4 fill-black" />
              ) : (
                <Play className="w-4 h-4 fill-black ml-0.5" />
              )}
            </button>
            <button
              type="button"
              onClick={() => handleStepTrack(1)}
              aria-label={isEs ? 'Siguiente' : 'Next'}
              className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#d4d4d4] hover:text-white cursor-pointer"
            >
              <SkipForward className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsRepeat((prev) => !prev)}
              aria-label={isEs ? 'Repetir' : 'Repeat'}
              className={`w-7 h-7 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                isRepeat ? 'text-[#ff6b00]' : 'text-[#9e9e9e] hover:text-white'
              }`}
            >
              <Repeat className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="w-full flex items-center gap-2">
            <span className="text-[10px] font-mono text-[#9e9e9e] tabular-nums w-8 text-right">
              {formatCatalogTime(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={Math.max(1, duration)}
              step={0.1}
              value={Math.min(currentTime, duration)}
              aria-label={isEs ? 'Progreso de vista previa' : 'Preview progress'}
              onChange={(e) => {
                const next = Number(e.target.value);
                setCurrentTime(next);
                if (audioRef.current) audioRef.current.currentTime = next;
              }}
              className="flex-1 h-1 accent-[#ff6b00] cursor-pointer"
              style={{
                background: `linear-gradient(to right, #ff6b00 ${progressPercent}%, #262626 ${progressPercent}%)`,
              }}
            />
            <span className="text-[10px] font-mono text-[#9e9e9e] tabular-nums w-8">
              {formatCatalogTime(duration)}
            </span>
          </div>
        </div>

        {/* Sleep Timer & Volume */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="relative">
            <button
              type="button"
              onClick={() => setSleepPopoverOpen((prev) => !prev)}
              aria-expanded={sleepPopoverOpen}
              aria-label={isEs ? 'Temporizador de apagado' : 'Sleep timer'}
              className={`h-8 px-2.5 rounded-lg border text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer ${
                sleepMode !== 'off'
                  ? 'bg-[#ff6b00]/15 border-[#ff6b00]/50 text-[#ffb070]'
                  : 'bg-[#121212] border-white/10 text-[#d4d4d4] hover:bg-[#1c1c1c]'
              }`}
            >
              <Moon className="w-3.5 h-3.5" />
              <span>
                {sleepMode === 'countdown'
                  ? formatClockMMSS(sleepRemainingSec)
                  : sleepMode === 'end-of-track'
                  ? isEs
                    ? 'Fin pista'
                    : 'Track end'
                  : isEs
                  ? 'Apagado'
                  : 'Timer'}
              </span>
            </button>

            {sleepPopoverOpen && (
              <div className="absolute right-0 bottom-10 w-56 rounded-xl bg-[#101010] border border-white/15 p-3 shadow-2xl z-30 space-y-2">
                <p className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-[#ff6b00]" />
                  <span>{isEs ? 'Temporizador de apagado' : 'Sleep timer'}</span>
                </p>
                <div className="grid grid-cols-2 gap-1.5">
                  {[5, 15, 30, 60].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      onClick={() => {
                        setSleepMode('countdown');
                        setSleepRemainingSec(mins * 60);
                        setSleepPopoverOpen(false);
                        notify(
                          isEs
                            ? `Temporizador activo: ${mins} min.`
                            : `Sleep timer set: ${mins} min.`,
                          'success'
                        );
                      }}
                      className="h-7 rounded-lg bg-[#1a1a1a] hover:bg-[#ff6b00] hover:text-black text-[11px] font-semibold text-white transition-colors cursor-pointer"
                    >
                      {mins} min
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setSleepMode('end-of-track');
                    setSleepRemainingSec(0);
                    setSleepPopoverOpen(false);
                    notify(
                      isEs
                        ? 'Se pausará al terminar la pista actual.'
                        : 'Will pause at end of current track.',
                      'info'
                    );
                  }}
                  className="w-full h-7 rounded-lg bg-[#1a1a1a] hover:bg-[#252525] text-[11px] font-semibold text-[#e5e5e5] cursor-pointer"
                >
                  {isEs ? 'Fin de pista actual' : 'End of current track'}
                </button>
                <label className="flex items-center gap-2 text-[11px] text-[#c4c4c4] pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={smoothFadeEnabled}
                    onChange={(e) => setSmoothFadeEnabled(e.target.checked)}
                    className="accent-[#ff6b00]"
                  />
                  <span>{isEs ? 'Desvanecimiento suave' : 'Smooth fade-out'}</span>
                </label>
                {sleepMode !== 'off' && (
                  <button
                    type="button"
                    onClick={() => {
                      setSleepMode('off');
                      setSleepRemainingSec(0);
                      setSleepPopoverOpen(false);
                    }}
                    className="w-full h-7 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-[11px] font-semibold text-red-300 cursor-pointer"
                  >
                    {isEs ? 'Desactivar' : 'Disable'}
                  </button>
                )}
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setIsMuted((prev) => !prev)}
            aria-label={isMuted ? (isEs ? 'Activar sonido' : 'Unmute') : isEs ? 'Silenciar' : 'Mute'}
            className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#c4c4c4] hover:text-white cursor-pointer"
          >
            {isMuted || volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </button>
          <input
            type="range"
            min={0}
            max={100}
            value={isMuted ? 0 : volume}
            aria-label={isEs ? 'Volumen de vista previa' : 'Preview volume'}
            onChange={(e) => {
              const next = Number(e.target.value);
              setVolume(next);
              if (next > 0 && isMuted) setIsMuted(false);
            }}
            className="w-16 h-1 accent-[#ff6b00] cursor-pointer hidden sm:block"
          />
        </div>
      </div>

      <AccessibilityPanelModal
        open={accessibilityOpen}
        onClose={() => setAccessibilityOpen(false)}
        settings={a11ySettings}
        onChangeSetting={handleChangeA11ySetting}
        onResetDefaults={handleResetA11yDefaults}
        isEs={isEs}
      />
    </div>
  );
};
