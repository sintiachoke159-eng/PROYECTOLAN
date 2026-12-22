import type {
  SpotifyAlbumFull,
  SpotifyAlbumSimplified,
  SpotifyArtist,
  SpotifyDevice,
  SpotifyPlaybackState,
  SpotifyPlayHistoryItem,
  SpotifyPlaylistFull,
  SpotifyPlaylistSimplified,
  SpotifySearchResult,
  SpotifyTrack,
  SpotifyUserProfile,
} from '../types/spotify';

export class SpotifyApiError extends Error {
  status: number;
  reason?: string;
  code?: string;

  constructor(message: string, status: number, reason?: string, code?: string) {
    super(message);
    this.name = 'SpotifyApiError';
    this.status = status;
    this.reason = reason;
    this.code = code;
  }
}

const REMOVED_MESSAGE = 'Spotify fue eliminado permanentemente. Usa Google Drive y audio local.';

function removedError(): Promise<never> {
  return Promise.reject(new SpotifyApiError(REMOVED_MESSAGE, 410, 'SPOTIFY_REMOVED', 'SPOTIFY_REMOVED'));
}

let inMemorySessionToken: string | null = null;

export function setInMemorySessionToken(token: string | null): void {
  inMemorySessionToken = token;
}

export function getInMemorySessionToken(): string | null {
  return inMemorySessionToken;
}

export interface PublicSpotifyConfig {
  configured: boolean;
  clientId: string | null;
  redirectUri: string;
  appUrl: string;
  scopes: string[];
  diagnostics: {
    serverOnline: boolean;
    hasClientId: boolean;
    hasClientSecret?: boolean;
    publicCatalogReady?: boolean;
    publicCatalogError?: string | null;
    envSource: null;
    expectedEnvVar: string;
  };
}

export interface AuthStatusResponse extends PublicSpotifyConfig {
  authenticated: boolean;
}

const DISABLED_CONFIG: PublicSpotifyConfig = {
  configured: false,
  clientId: null,
  redirectUri: '',
  appUrl: '',
  scopes: [],
  diagnostics: {
    serverOnline: false,
    hasClientId: false,
    hasClientSecret: false,
    publicCatalogReady: false,
    publicCatalogError: null,
    envSource: null,
    expectedEnvVar: '',
  },
};

export const authClient = {
  getPublicConfig: () => Promise.resolve<PublicSpotifyConfig>(DISABLED_CONFIG),
  getStatus: () => Promise.resolve<AuthStatusResponse>({ ...DISABLED_CONFIG, authenticated: false }),
  getAuthUrl: () => removedError() as Promise<{ url: string; redirectUri: string }>,
  getSession: () =>
    Promise.resolve<{ authenticated: boolean; sessionToken?: string; expiresAt?: number }>({
      authenticated: false,
    }),
  getPlaybackToken: () => removedError() as Promise<{ accessToken: string; expiresAt: number }>,
  connectWithCookie: (_cookie: string) =>
    removedError() as Promise<{ authenticated: boolean; sessionToken: string; expiresAt: number }>,
  logout: () => Promise.resolve<{ ok: boolean }>({ ok: true }),
};

const EMPTY_SEARCH: SpotifySearchResult = {};

export const spotifyApi = {
  getMe: () => removedError() as Promise<SpotifyUserProfile>,

  getTopTracks: (_timeRange: 'short_term' | 'medium_term' | 'long_term' = 'medium_term', _limit = 15) =>
    Promise.resolve<{ items: SpotifyTrack[] }>({ items: [] }),

  getTopArtists: (_timeRange: 'short_term' | 'medium_term' | 'long_term' = 'medium_term', _limit = 12) =>
    Promise.resolve<{ items: SpotifyArtist[] }>({ items: [] }),

  getMyPlaylists: (_limit = 30, _offset = 0) =>
    Promise.resolve<{ items: SpotifyPlaylistSimplified[]; total: number }>({ items: [], total: 0 }),

  getSavedTracks: (_limit = 30, _offset = 0) =>
    Promise.resolve<{ items: Array<{ added_at: string; track: SpotifyTrack }>; total: number }>({
      items: [],
      total: 0,
    }),

  checkSavedTracks: (_ids: string[]) => Promise.resolve([] as boolean[]),

  saveTracks: (_ids: string[]) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  removeSavedTracks: (_ids: string[]) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  getSavedAlbums: (_limit = 24, _offset = 0) =>
    Promise.resolve<{ items: Array<{ added_at: string; album: SpotifyAlbumFull }>; total: number }>({
      items: [],
      total: 0,
    }),

  checkSavedAlbums: (_ids: string[]) => Promise.resolve([] as boolean[]),

  saveAlbums: (_ids: string[]) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  removeSavedAlbums: (_ids: string[]) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  getFollowedArtists: (_limit = 24) =>
    Promise.resolve<{ artists: { items: SpotifyArtist[]; total: number } }>({
      artists: { items: [], total: 0 },
    }),

  checkFollowingArtist: (_id: string) => Promise.resolve([] as boolean[]),

  followArtist: (_id: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  unfollowArtist: (_id: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  getRecentlyPlayed: (_limit = 25) => Promise.resolve<{ items: SpotifyPlayHistoryItem[] }>({ items: [] }),

  getNewReleases: (_limit = 12) =>
    Promise.resolve<{ albums: { items: SpotifyAlbumSimplified[] } }>({ albums: { items: [] } }),

  search: (_query: string, _types = 'track,artist,album,playlist', _limit = 12) =>
    Promise.resolve<SpotifySearchResult>(EMPTY_SEARCH),

  getArtist: (_id: string) => removedError() as Promise<SpotifyArtist>,

  getArtistTopTracks: (_id: string) => Promise.resolve<{ tracks: SpotifyTrack[] }>({ tracks: [] }),

  getArtistAlbums: (_id: string, _limit = 18) =>
    Promise.resolve<{ items: SpotifyAlbumSimplified[] }>({ items: [] }),

  getAlbum: (_id: string) => removedError() as Promise<SpotifyAlbumFull>,

  getPlaylist: (_id: string) => removedError() as Promise<SpotifyPlaylistFull>,

  createPlaylist: (_userId: string, _name: string, _description = '', _isPublic = false) =>
    removedError() as Promise<SpotifyPlaylistFull>,

  addTracksToPlaylist: (_playlistId: string, _uris: string[]) =>
    removedError() as Promise<{ snapshot_id?: string }>,

  getPlaybackState: () => Promise.resolve<SpotifyPlaybackState | { ok: true }>({ ok: true }),

  getDevices: () => Promise.resolve<{ devices: SpotifyDevice[] }>({ devices: [] }),

  transferPlayback: (_deviceId: string, _play = true) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  startPlayback: (
    _options: { uris?: string[]; context_uri?: string; offset?: { position: number }; position_ms?: number },
    _deviceId?: string
  ) => removedError() as Promise<{ ok: boolean }>,

  pausePlayback: (_deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  nextTrack: (_deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  previousTrack: (_deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  seekPlayback: (_positionMs: number, _deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  setShuffle: (_state: boolean, _deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),

  setRepeat: (_state: 'track' | 'context' | 'off', _deviceId?: string) =>
    Promise.resolve<{ ok: boolean }>({ ok: false }),

  setVolume: (_volumePercent: number, _deviceId?: string) => Promise.resolve<{ ok: boolean }>({ ok: false }),
};

export function formatDuration(ms?: number | null): string {
  if (!ms || ms < 0) return '0:00';
  const totalSeconds = Math.floor(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatTotalDuration(totalMs: number): string {
  const totalMinutes = Math.floor(totalMs / 60000);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours > 0) {
    return `${hours} h ${minutes} min`;
  }
  return `${minutes} min`;
}
