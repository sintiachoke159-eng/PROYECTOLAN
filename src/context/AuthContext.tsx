import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { translations, type TranslationDictionary } from '../i18n/translations';
import {
  type PublicSpotifyConfig,
  setInMemorySessionToken,
} from '../services/spotifyClient';
import type {
  AppRoute,
  CachedPlaylistSnapshot,
  Language,
  SpotifyPlaylistFull,
  SpotifyPlaylistSimplified,
  SpotifyTrack,
  SpotifyUserProfile,
  ToastNotice,
  UiPreferences,
} from '../types/spotify';

const PREFS_STORAGE_KEY = 'sensi_spotify_prefs_v1';
const SNAPSHOTS_STORAGE_KEY = 'sensi_spotify_offline_snapshots_v1';

const DEFAULT_PREFS: UiPreferences = {
  language: 'es',
  compactRows: false,
  sidebarCollapsed: false,
  sidebarWidth: 260,
};

function clampSidebarWidth(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? value : 260;
  return Math.max(200, Math.min(420, Math.round(n)));
}

function loadPrefs(): UiPreferences {
  try {
    const raw = localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      language: parsed.language === 'en' ? 'en' : 'es',
      compactRows: Boolean(parsed.compactRows),
      sidebarCollapsed: Boolean(parsed.sidebarCollapsed),
      sidebarWidth: clampSidebarWidth(parsed.sidebarWidth),
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

function loadSnapshots(): CachedPlaylistSnapshot[] {
  try {
    const raw = localStorage.getItem(SNAPSHOTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseRouteFromLocation(): AppRoute {
  if (typeof window === 'undefined') return { name: 'drive' };
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const params = new URLSearchParams(window.location.search);

  if (path === '/search') {
    const filter = params.get('filter');
    const validFilter =
      filter === 'tracks' || filter === 'artists' || filter === 'albums' || filter === 'playlists'
        ? filter
        : 'all';
    return { name: 'search', query: params.get('q') || '', filter: validFilter };
  }
  if (path === '/explore') {
    const genre = params.get('genre') || undefined;
    return { name: 'explore', genre };
  }
  if (path === '/analyze') {
    return {
      name: 'analyze',
      trackId: params.get('track') || undefined,
      compareId: params.get('compare') || undefined,
    };
  }
  if (path === '/waveform') {
    const tool = params.get('tool');
    const validTool =
      tool === 'spectrum' || tool === 'metadata' || tool === 'spectrogram' || tool === 'bitdepth'
        ? tool
        : 'viewer';
    return { name: 'waveform', tool: validTool };
  }
  if (path === '/library') {
    const tab = params.get('tab');
    const validTab =
      tab === 'tracks' ||
      tab === 'albums' ||
      tab === 'artists' ||
      tab === 'playlists' ||
      tab === 'catalog'
        ? tab
        : 'playlists';
    return {
      name: 'library',
      tab: validTab,
      playlistId: params.get('playlist') || undefined,
      artistName: params.get('artist') || undefined,
    };
  }
  if (path === '/history') return { name: 'history' };
  if (path === '/downloads') return { name: 'downloads' };
  if (path === '/profile') return { name: 'profile' };
  if (path === '/settings') {
    const hash = window.location.hash;
    const section = hash === '#guardar-datos' || params.get('section') === 'backup' ? 'backup' : undefined;
    return section ? { name: 'settings', section } : { name: 'settings' };
  }
  if (path === '/drive') return { name: 'drive' };
  if (path === '/workspace') {
    const tab = params.get('tab');
    const validTab =
      tab === 'gmail' || tab === 'docs' || tab === 'chat' || tab === 'calendar' || tab === 'tasks'
        ? tab
        : 'gmail';
    return { name: 'workspace', tab: validTab };
  }
  if (path === '/explorer') {
    const sub = params.get('sub') || undefined;
    return { name: 'explorer', folder: params.get('folder') || 'desktop', sub };
  }
  if (path === '/admin') return { name: 'admin' };
  if (path.startsWith('/artist/')) {
    const id = decodeURIComponent(path.slice('/artist/'.length));
    if (id) return { name: 'artist', id };
  }
  if (path.startsWith('/album/')) {
    const id = decodeURIComponent(path.slice('/album/'.length));
    if (id) return { name: 'album', id };
  }
  if (path.startsWith('/playlist/')) {
    const id = decodeURIComponent(path.slice('/playlist/'.length));
    if (id) return { name: 'playlist', id };
  }
  return params.get('editor') === '1' ? { name: 'home', openEditor: true } : { name: 'drive' };
}

function routeToPath(r: AppRoute): string {
  switch (r.name) {
    case 'home':
      return r.openEditor ? '/?editor=1' : '/';
    case 'search': {
      const p = new URLSearchParams();
      if (r.query) p.set('q', r.query);
      if (r.filter && r.filter !== 'all') p.set('filter', r.filter);
      const qs = p.toString();
      return qs ? `/search?${qs}` : '/search';
    }
    case 'explore': {
      const qs = r.genre ? `?genre=${encodeURIComponent(r.genre)}` : '';
      return `/explore${qs}`;
    }
    case 'analyze': {
      const p = new URLSearchParams();
      if (r.trackId) p.set('track', r.trackId);
      if (r.compareId) p.set('compare', r.compareId);
      const qs = p.toString();
      return qs ? `/analyze?${qs}` : '/analyze';
    }
    case 'waveform': {
      const qs = r.tool && r.tool !== 'viewer' ? `?tool=${encodeURIComponent(r.tool)}` : '';
      return `/waveform${qs}`;
    }
    case 'library': {
      const p = new URLSearchParams();
      if (r.tab && r.tab !== 'playlists') p.set('tab', r.tab);
      if (r.playlistId) p.set('playlist', r.playlistId);
      if (r.artistName) p.set('artist', r.artistName);
      const qs = p.toString();
      return qs ? `/library?${qs}` : '/library';
    }
    case 'history':
      return '/history';
    case 'downloads':
      return '/downloads';
    case 'artist':
      return `/artist/${encodeURIComponent(r.id)}`;
    case 'album':
      return `/album/${encodeURIComponent(r.id)}`;
    case 'playlist':
      return `/playlist/${encodeURIComponent(r.id)}`;
    case 'profile':
      return '/profile';
    case 'settings':
      return r.section === 'backup' ? '/settings#guardar-datos' : '/settings';
    case 'drive':
      return '/';
    case 'workspace': {
      const qs = r.tab && r.tab !== 'gmail' ? `?tab=${encodeURIComponent(r.tab)}` : '';
      return `/workspace${qs}`;
    }
    case 'explorer': {
      const p = new URLSearchParams();
      if (r.folder) p.set('folder', r.folder);
      if (r.sub) p.set('sub', r.sub);
      const qs = p.toString();
      return qs ? `/explorer?${qs}` : '/explorer';
    }
    case 'admin':
      return '/admin';
  }
}

export type SpotifyConfigStatus = 'checking' | 'ready' | 'missing_client_id' | 'server_unreachable';

export interface AuthDiagnosticError {
  status?: number;
  code?: string;
  message: string;
}

interface AuthContextValue {
  configured: boolean;
  publicCatalogReady: boolean;
  configStatus: SpotifyConfigStatus;
  configError: string | null;
  authError: AuthDiagnosticError | null;
  clearAuthError: () => void;
  publicClientId: string | null;
  envSource: string | null;
  redirectUri: string;
  appUrl: string;
  authenticated: boolean;
  loadingAuth: boolean;
  connecting: boolean;
  user: SpotifyUserProfile | null;
  playlists: SpotifyPlaylistSimplified[];
  likedTrackIds: Set<string>;
  prefs: UiPreferences;
  t: TranslationDictionary;
  toasts: ToastNotice[];
  snapshots: CachedPlaylistSnapshot[];
  route: AppRoute;
  canGoBack: boolean;
  canGoForward: boolean;
  navigate: (next: AppRoute) => void;
  goBack: () => void;
  goForward: () => void;
  recheckConfig: () => Promise<PublicSpotifyConfig | null>;
  connectSpotify: () => Promise<void>;
  connectWithCookie: (cookieInput: string) => Promise<{ ok: boolean; error?: string }>;
  disconnectSpotify: () => Promise<void>;
  refreshAccountData: () => Promise<void>;
  syncLikedStatus: (trackIds: string[]) => Promise<void>;
  toggleLikeTrack: (track: SpotifyTrack) => Promise<void>;
  createUserPlaylist: (name: string, description?: string, isPublic?: boolean, initialTrackUri?: string) => Promise<SpotifyPlaylistFull | null>;
  addTrackToUserPlaylist: (playlistId: string, trackUri: string) => Promise<boolean>;
  saveOfflineSnapshot: (playlist: SpotifyPlaylistFull) => void;
  removeOfflineSnapshot: (playlistId: string) => void;
  clearOfflineSnapshots: () => void;
  updatePrefs: (patch: Partial<UiPreferences>) => void;
  setLanguage: (lang: Language) => void;
  notify: (message: string, type?: ToastNotice['type']) => void;
  dismissToast: (id: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [configured] = useState(false);
  const [publicCatalogReady] = useState(false);
  const [configStatus] = useState<SpotifyConfigStatus>('missing_client_id');
  const [configError] = useState<string | null>(null);
  const [authError, setAuthError] = useState<AuthDiagnosticError | null>(null);
  const [publicClientId] = useState<string | null>(null);
  const [envSource] = useState<string | null>(null);
  const [redirectUri] = useState('');
  const [appUrl] = useState('');
  const [authenticated, setAuthenticated] = useState(false);
  const [loadingAuth] = useState(false);
  const [connecting] = useState(false);
  const [user, setUser] = useState<SpotifyUserProfile | null>(null);
  const [playlists, setPlaylists] = useState<SpotifyPlaylistSimplified[]>([]);
  const [likedTrackIds, setLikedTrackIds] = useState<Set<string>>(new Set());
  const [prefs, setPrefs] = useState<UiPreferences>(loadPrefs);
  const [snapshots, setSnapshots] = useState<CachedPlaylistSnapshot[]>(loadSnapshots);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const [history, setHistory] = useState<AppRoute[]>(() => [parseRouteFromLocation()]);
  const [historyIndex, setHistoryIndex] = useState(0);
  const historyRef = useRef<AppRoute[]>(history);
  const historyIndexRef = useRef<number>(historyIndex);
  historyRef.current = history;
  historyIndexRef.current = historyIndex;
  const route = history[historyIndex] || { name: 'drive' };

  useEffect(() => {
    document.documentElement.lang = prefs.language;
  }, [prefs.language]);

  useEffect(() => {
    const onPopState = () => {
      const next = parseRouteFromLocation();
      const targetPath = routeToPath(next);
      const currentHistory = historyRef.current;
      const existingIdx = currentHistory.findIndex((item) => routeToPath(item) === targetPath);
      if (existingIdx >= 0) {
        historyIndexRef.current = existingIdx;
        setHistoryIndex(existingIdx);
      } else {
        const updated = [...currentHistory.slice(0, historyIndexRef.current + 1), next];
        historyRef.current = updated;
        historyIndexRef.current = updated.length - 1;
        setHistory(updated);
        setHistoryIndex(updated.length - 1);
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const notify = useCallback((message: string, type: ToastNotice['type'] = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 5200);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const navigate = useCallback((next: AppRoute) => {
    const targetPath = routeToPath(next);
    if (typeof window !== 'undefined' && window.location.pathname + window.location.search !== targetPath) {
      window.history.pushState({}, '', targetPath);
    }
    const updated = [...historyRef.current.slice(0, historyIndexRef.current + 1), next];
    historyRef.current = updated;
    historyIndexRef.current = updated.length - 1;
    setHistory(updated);
    setHistoryIndex(updated.length - 1);
  }, []);

  const goBack = useCallback(() => {
    if (historyIndex <= 0) return;
    const prevIdx = historyIndex - 1;
    setHistoryIndex(prevIdx);
    const target = history[prevIdx];
    if (target && typeof window !== 'undefined') {
      window.history.replaceState({}, '', routeToPath(target));
    }
  }, [history, historyIndex]);

  const goForward = useCallback(() => {
    if (historyIndex >= history.length - 1) return;
    const nextIdx = historyIndex + 1;
    setHistoryIndex(nextIdx);
    const target = history[nextIdx];
    if (target && typeof window !== 'undefined') {
      window.history.replaceState({}, '', routeToPath(target));
    }
  }, [history, historyIndex]);

  const updatePrefs = useCallback((patch: Partial<UiPreferences>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      try {
        localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore storage quota errors
      }
      return next;
    });
  }, []);

  const setLanguage = useCallback(
    (language: Language) => {
      updatePrefs({ language });
    },
    [updatePrefs]
  );

  const clearAuthError = useCallback(() => {
    setAuthError(null);
  }, []);

  const loadAccountData = useCallback(async () => {
    setInMemorySessionToken(null);
    setAuthenticated(false);
    setUser(null);
    setPlaylists([]);
  }, []);

  const recheckConfig = useCallback(async (): Promise<PublicSpotifyConfig | null> => null, []);

  const connectSpotify = useCallback(async () => {
    notify(
      prefs.language === 'es'
        ? 'Spotify fue eliminado permanentemente. Usa Google Drive para sincronizar tu música.'
        : 'Spotify was permanently removed. Use Google Drive to sync your music.',
      'info'
    );
  }, [notify, prefs.language]);

  const connectWithCookie = useCallback(
    async (_cookieInput: string): Promise<{ ok: boolean; error?: string }> => ({
      ok: false,
      error:
        prefs.language === 'es'
          ? 'Spotify fue eliminado permanentemente. Usa Google Drive.'
          : 'Spotify was permanently removed. Use Google Drive.',
    }),
    [prefs.language]
  );

  const disconnectSpotify = useCallback(async () => {
    setInMemorySessionToken(null);
    setAuthenticated(false);
    setAuthError(null);
    setUser(null);
    setPlaylists([]);
    setLikedTrackIds(new Set());
  }, []);

  const syncLikedStatus = useCallback(async (_trackIds: string[]) => {}, []);

  const toggleLikeTrack = useCallback(
    async (_track: SpotifyTrack) => {
      notify(
        prefs.language === 'es'
          ? 'Administra tus favoritos desde tu biblioteca local y Google Drive.'
          : 'Manage your favorites from your local library and Google Drive.',
        'info'
      );
    },
    [notify, prefs.language]
  );

  const createUserPlaylist = useCallback(
    async (_name: string, _description = '', _isPublic = false, _initialTrackUri?: string) => null,
    []
  );

  const addTrackToUserPlaylist = useCallback(
    async (_playlistId: string, _trackUri: string) => false,
    []
  );

  const saveOfflineSnapshot = useCallback(
    (playlist: SpotifyPlaylistFull) => {
      const snapshot: CachedPlaylistSnapshot = {
        id: playlist.id,
        name: playlist.name,
        owner: playlist.owner?.display_name || playlist.owner?.id || 'Spotify',
        savedAt: new Date().toISOString(),
        trackCount: playlist.tracks?.items?.length || 0,
        tracks: (playlist.tracks?.items || [])
          .filter((i) => i.track)
          .map((i) => ({
            name: i.track!.name,
            artists: i.track!.artists.map((a) => a.name).join(', '),
            album: i.track!.album?.name || '',
            durationMs: i.track!.duration_ms,
            uri: i.track!.uri,
          })),
      };
      setSnapshots((prev) => {
        const next = [snapshot, ...prev.filter((s) => s.id !== snapshot.id)];
        try {
          localStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // ignore
        }
        return next;
      });
      notify(
        prefs.language === 'es'
          ? `Lista "${playlist.name}" guardada para consulta sin conexión.`
          : `Saved "${playlist.name}" metadata for offline browsing.`,
        'success'
      );
    },
    [notify, prefs.language]
  );

  const removeOfflineSnapshot = useCallback((playlistId: string) => {
    setSnapshots((prev) => {
      const next = prev.filter((s) => s.id !== playlistId);
      try {
        localStorage.setItem(SNAPSHOTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const clearOfflineSnapshots = useCallback(() => {
    setSnapshots([]);
    try {
      localStorage.removeItem(SNAPSHOTS_STORAGE_KEY);
    } catch {
      // ignore
    }
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      configured,
      publicCatalogReady,
      configStatus,
      configError,
      authError,
      clearAuthError,
      publicClientId,
      envSource,
      redirectUri,
      appUrl,
      authenticated,
      loadingAuth,
      connecting,
      user,
      playlists,
      likedTrackIds,
      prefs,
      t: translations[prefs.language],
      toasts,
      snapshots,
      route,
      canGoBack: historyIndex > 0,
      canGoForward: historyIndex < history.length - 1,
      navigate,
      goBack,
      goForward,
      recheckConfig,
      connectSpotify,
      connectWithCookie,
      disconnectSpotify,
      refreshAccountData: loadAccountData,
      syncLikedStatus,
      toggleLikeTrack,
      createUserPlaylist,
      addTrackToUserPlaylist,
      saveOfflineSnapshot,
      removeOfflineSnapshot,
      clearOfflineSnapshots,
      updatePrefs,
      setLanguage,
      notify,
      dismissToast,
    }),
    [
      configured,
      publicCatalogReady,
      configStatus,
      configError,
      authError,
      clearAuthError,
      publicClientId,
      envSource,
      redirectUri,
      appUrl,
      authenticated,
      loadingAuth,
      connecting,
      user,
      playlists,
      likedTrackIds,
      prefs,
      toasts,
      snapshots,
      route,
      historyIndex,
      history.length,
      navigate,
      goBack,
      goForward,
      recheckConfig,
      connectSpotify,
      connectWithCookie,
      disconnectSpotify,
      loadAccountData,
      syncLikedStatus,
      toggleLikeTrack,
      createUserPlaylist,
      addTrackToUserPlaylist,
      saveOfflineSnapshot,
      removeOfflineSnapshot,
      clearOfflineSnapshots,
      updatePrefs,
      setLanguage,
      notify,
      dismissToast,
    ]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
