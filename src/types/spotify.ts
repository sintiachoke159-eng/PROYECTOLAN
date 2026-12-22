export interface SpotifyImage {
  url: string;
  height: number | null;
  width: number | null;
}

export interface SpotifyExternalUrls {
  spotify?: string;
}

export interface SpotifyUserProfile {
  id: string;
  display_name: string | null;
  email?: string;
  country?: string;
  product?: 'premium' | 'free' | 'open' | string;
  images?: SpotifyImage[];
  followers?: { total: number };
  external_urls?: SpotifyExternalUrls;
}

export interface SpotifyArtistSimplified {
  id: string;
  name: string;
  uri: string;
  external_urls?: SpotifyExternalUrls;
}

export interface SpotifyArtist extends SpotifyArtistSimplified {
  images?: SpotifyImage[];
  genres?: string[];
  followers?: { total: number };
  popularity?: number;
}

export interface SpotifyAlbumSimplified {
  id: string;
  name: string;
  album_type?: string;
  release_date?: string;
  total_tracks?: number;
  images: SpotifyImage[];
  artists: SpotifyArtistSimplified[];
  uri: string;
  external_urls?: SpotifyExternalUrls;
}

export interface SpotifyTrack {
  id: string;
  name: string;
  uri: string;
  duration_ms: number;
  explicit?: boolean;
  popularity?: number;
  track_number?: number;
  preview_url?: string | null;
  album?: SpotifyAlbumSimplified;
  artists: SpotifyArtistSimplified[];
  external_urls?: SpotifyExternalUrls;
}

export interface SpotifyAlbumFull extends SpotifyAlbumSimplified {
  label?: string;
  copyrights?: Array<{ text: string; type: string }>;
  tracks?: {
    items: SpotifyTrack[];
    total: number;
  };
}

export interface SpotifyPlaylistSimplified {
  id: string;
  name: string;
  description: string | null;
  images: SpotifyImage[] | null;
  public?: boolean | null;
  collaborative?: boolean;
  owner: {
    id: string;
    display_name?: string | null;
  };
  tracks?: {
    total: number;
  };
  items?: {
    total: number;
  };
  uri: string;
  external_urls?: SpotifyExternalUrls;
}

export interface SpotifyPlaylistTrackItem {
  added_at: string;
  track: SpotifyTrack | null;
}

export interface SpotifyPlaylistFull extends SpotifyPlaylistSimplified {
  followers?: { total: number };
  tracks: {
    total: number;
    items: SpotifyPlaylistTrackItem[];
  };
}

export interface SpotifyPlayHistoryItem {
  track: SpotifyTrack;
  played_at: string;
  context?: {
    type: string;
    uri: string;
  } | null;
}

export interface SpotifyDevice {
  id: string | null;
  is_active: boolean;
  is_private_session: boolean;
  is_restricted: boolean;
  name: string;
  type: string;
  volume_percent: number | null;
  supports_volume?: boolean;
}

export interface SpotifyPlaybackState {
  device: SpotifyDevice | null;
  repeat_state: 'off' | 'track' | 'context';
  shuffle_state: boolean;
  timestamp: number;
  progress_ms: number | null;
  is_playing: boolean;
  item: SpotifyTrack | null;
}

export interface SpotifySearchResult {
  tracks?: { items: SpotifyTrack[]; total: number };
  artists?: { items: SpotifyArtist[]; total: number };
  albums?: { items: SpotifyAlbumSimplified[]; total: number };
  playlists?: { items: Array<SpotifyPlaylistSimplified | null>; total: number };
}

export type MoodId = 'fiesta' | 'alegre' | 'triste' | 'ritmo' | 'chill';

export type AppRoute =
  | { name: 'home'; openEditor?: boolean }
  | { name: 'search'; query?: string; filter?: 'all' | 'tracks' | 'artists' | 'albums' | 'playlists' }
  | { name: 'explore'; genre?: string }
  | {
      name: 'library';
      tab?: 'playlists' | 'tracks' | 'albums' | 'artists' | 'catalog';
      playlistId?: string;
      artistName?: string;
    }
  | { name: 'analyze'; trackId?: string; compareId?: string }
  | { name: 'waveform'; tool?: 'viewer' | 'spectrum' | 'metadata' | 'spectrogram' | 'bitdepth' }
  | { name: 'history' }
  | { name: 'downloads' }
  | { name: 'artist'; id: string }
  | { name: 'album'; id: string }
  | { name: 'playlist'; id: string }
  | { name: 'profile' }
  | { name: 'settings'; section?: 'backup' }
  | { name: 'drive' }
  | { name: 'workspace'; tab?: 'gmail' | 'docs' | 'chat' | 'calendar' | 'tasks' }
  | { name: 'explorer'; folder: string; sub?: string }
  | { name: 'admin' };

export type Language = 'es' | 'en';

export interface UiPreferences {
  language: Language;
  compactRows: boolean;
  sidebarCollapsed: boolean;
  sidebarWidth: number;
}

export interface CachedPlaylistSnapshot {
  id: string;
  name: string;
  owner: string;
  savedAt: string;
  trackCount: number;
  tracks: Array<{
    name: string;
    artists: string;
    album: string;
    durationMs: number;
    uri: string;
  }>;
}

export interface ToastNotice {
  id: string;
  type: 'info' | 'warning' | 'error' | 'success';
  message: string;
}

export interface LocalAudioTrack {
  id: string;
  name: string;
  artist: string;
  album?: string;
  genre?: string;
  year?: number;
  bpm?: number;
  musicalKey?: string;
  camelot?: string;
  energy?: number;
  valence?: number;
  rhythmScore?: number;
  mood?: MoodId;
  lyrics?: string;
  tags?: string[];
  coverDataUrl?: string;
  artistImageUrl?: string;
  visualType?: 'video' | 'image';
  liked?: boolean;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  durationMs: number;
  addedAt: string;
}

export interface LocalPlaylist {
  id: string;
  name: string;
  description?: string;
  trackIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface LocalPlayHistoryEntry {
  id: string;
  trackId: string;
  name: string;
  artist: string;
  source: 'local' | 'drive';
  coverUrl?: string;
  durationMs: number;
  playedAt: string;
}


