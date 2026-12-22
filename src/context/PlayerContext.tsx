import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  batchUpsertCloudAutomixEdits,
  batchUpsertCloudLocalPlaylists,
  batchUpsertCloudLocalTrackMeta,
  clearCloudHistory,
  clearCloudLibrary,
  clearSyncManifest,
  deleteCloudAutomixEdit,
  deleteCloudLocalPlaylist,
  deleteCloudLocalTrackMeta,
  ensureCloudUserProfile,
  pushCloudHistoryEntry,
  saveCloudPlaybackState,
  saveSyncManifest,
  scheduleCloudAutomixEditsSync,
  upsertCloudAudioCatalogEntry,
  upsertCloudLocalPlaylist,
  upsertCloudLocalTrackMeta,
} from '../services/cloudSyncService';
import { isAllowedEmail } from '../services/accessAllowlist';
import {
  buildSyncManifest,
  cloudRecordToTrackEdit,
  computePlaylistSyncPlan,
  computeRemoteTrackMergePatch,
  computeTrackEditSyncPlan,
  computeTrackSyncPlan,
  mergeRemotePlaylists,
  safeCloudDocId,
  safeCloudPlaylistId,
} from '../services/cloudSyncDiff';
import {
  clearStoredTrackEditsFromIdb,
  collectAllStoredTrackEdits,
  saveRemoteTrackEditsBaseline,
  type TrackEdit,
} from '../services/automixEditState';
import {
  mergeCustomArtistProfilesFromCloud,
  mergeSavedArtistsPhotoMap,
} from '../services/artistProfilesStore';
import {
  formatCloudSaveSummary,
  isFirestoreQuotaError,
  mergeLocalHistoryEntries,
  mergeLocalPlaylistsForRestore,
  type CloudSaveResult,
  type PortableDataBackup,
} from '../services/dataBackup';
import {
  getPlaybackProgressMs,
  setPlaybackProgressMs as setProgressMs,
} from '../services/playbackProgressStore';
import {
  getAnalysisFingerprintKey,
  getCachedStagingAnalysis,
  saveCachedStagingAnalysis,
} from '../services/audioStagingStore';
import {
  clearAllLocalAudio,
  deleteLocalAudio,
  deleteLocalVisual,
  extractTagsFromStoredTrack,
  getLocalAudioBlob,
  isStoragePersisted,
  listLocalAudio,
  requestPersistentStorage,
  saveLocalAudio,
  saveLocalVisual,
  updateArtistPhotoForMatchingTracks,
  updateLocalAudioMeta,
  verifyLocalAudioBlobs,
} from '../services/localAudioStore';
import {
  analyzeTrackAudio,
  clearAllTrackAnalysisCache,
  clearTrackAnalysisCache,
  computeBeatMatchRate,
  getCachedBpm,
  getCachedTrackAnalysis,
  type TrackAudioAnalysis,
} from '../services/bpmDetector';
import { clearWaveformCache, deleteCachedWaveform } from '../services/waveformExtractor';
import {
  type ComparisonCriteria,
  findSimilarTracks,
  parseMusicalKey,
  sortTracksHarmonically,
} from '../services/musicAnalysis';
import { audioFxEngine } from '../services/audioFxEngine';
import type { EqPresetId } from '../services/audioFxPresets';
import {
  type ArtistUploadProgress,
  groupAndSortFilesByArtist,
  isAudioFileLike,
} from '../services/artistUploadOrder';
import {
  buildContinuousUpcomingQueue,
  canContinueSkipAttempt,
  isIgnorablePlayError,
  resolveNextTrackIndex,
  resolvePrevTrackIndex,
  shouldAllowAutoAdvance,
  shouldHandleDeckEvent,
  shouldRearmAutoAdvance,
} from '../services/playbackContinuity';
import {
  type AutomixTransitionMode,
  clampTransitionDuration,
  computeDeckBeatMatchRatio,
  computeEqualPowerTransitionGains,
} from '../services/automixTransitionEngine';
import { authClient, spotifyApi } from '../services/spotifyClient';
import type {
  LocalAudioTrack,
  LocalPlayHistoryEntry,
  LocalPlaylist,
  MoodId,
  SpotifyDevice,
  SpotifyTrack,
} from '../types/spotify';
import { useAuth } from './AuthContext';
import { useCloudSync } from './CloudSyncContext';

const LOCAL_PLAYLISTS_KEY = 'sensi_local_playlists_v1';
const LOCAL_HISTORY_KEY = 'sensi_local_history_v1';
const CROSSFADE_KEY = 'sensi_crossfade_seconds_v1';
const TRANSITION_MODE_KEY = 'drck_transition_mode_v1';
const BPM_SYNC_KEY = 'sensi_bpm_sync_enabled_v1';
const EMPTY_INTERFACE_FLAG = 'drive_emptied_v1';
const SKIP_AUTO_PULL_FLAG = 'drive_skip_cloud_pull_v1';

function clearMusicLocalStorageKeys(): void {
  try {
    const exactKeys = [
      LOCAL_PLAYLISTS_KEY,
      LOCAL_HISTORY_KEY,
      'sensi_bpm_cache_v1',
      'sensi_track_analysis_v2',
      'sensi_spotify_offline_snapshots_v1',
      'drck_automix_fx_v1',
      'drck_automix_deck_fx_v1',
      'drck_automix_remote_edits_v1',
    ];
    for (const k of exactKeys) {
      localStorage.removeItem(k);
    }
    const prefixMatches: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (
        k &&
        (k.startsWith('drck_automix_order_v1_') || k.startsWith('drck_automix_edits_v1_'))
      ) {
        prefixMatches.push(k);
      }
    }
    for (const k of prefixMatches) {
      localStorage.removeItem(k);
    }
    clearStoredTrackEditsFromIdb();
  } catch {
    // ignore storage errors
  }
}

function needsOneTimeEmptyReset(): boolean {
  try {
    return localStorage.getItem(EMPTY_INTERFACE_FLAG) !== '1';
  } catch {
    return false;
  }
}

function setAudioPreservesPitch(el: HTMLAudioElement, enabled: boolean): void {
  const anyEl = el as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  if ('preservesPitch' in anyEl) anyEl.preservesPitch = enabled;
  if ('mozPreservesPitch' in anyEl) anyEl.mozPreservesPitch = enabled;
  if ('webkitPreservesPitch' in anyEl) anyEl.webkitPreservesPitch = enabled;
}

function loadJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

interface SpotifySdkPlayer {
  connect: () => Promise<boolean>;
  disconnect: () => void;
  addListener: (event: string, cb: (payload: unknown) => void) => void;
  togglePlay: () => Promise<void>;
  previousTrack: () => Promise<void>;
  nextTrack: () => Promise<void>;
  seek: (positionMs: number) => Promise<void>;
  setVolume: (volume: number) => Promise<void>;
}

declare global {
  interface Window {
    Spotify?: {
      Player: new (options: {
        name: string;
        getOAuthToken: (cb: (token: string) => void) => void;
        volume?: number;
      }) => SpotifySdkPlayer;
    };
    onSpotifyWebPlaybackSDKReady?: () => void;
  }
}

interface PlayRequestOptions {
  track: SpotifyTrack;
  contextUri?: string;
  uris?: string[];
  offsetPosition?: number;
}

export interface PlayerStateValue {
  currentTrack: SpotifyTrack | null;
  isPlaying: boolean;
  durationMs: number;
  volume: number;
  shuffle: boolean;
  repeat: 'off' | 'context' | 'track';
  devices: SpotifyDevice[];
  activeDeviceId: string | null;
  sdkReady: boolean;
  sdkDeviceId: string | null;
  sdkStatusMessage: string | null;
  // Local audio & organization
  localTracks: LocalAudioTrack[];
  activeLocalTrackId: string | null;
  storagePersisted: boolean;
  verifiedLocalIds: Set<string>;
  likedLocalIds: Set<string>;
  localPlaylists: LocalPlaylist[];
  localHistory: LocalPlayHistoryEntry[];
  queue: LocalAudioTrack[];
  queuePanelOpen: boolean;
  crossfadeSeconds: number;
  transitionMode: AutomixTransitionMode;
  preloadedTrackId: string | null;
  isCrossfading: boolean;
  bpmSyncEnabled: boolean;
  currentBpm: number | null;
  currentAnalysis: TrackAudioAnalysis | null;
  analysisVersion: number;
  isBeatMatching: boolean;
  sleepTimerEndsAt: number | null;
  sleepTimerMinutes: number | null;
  // Equalizer & Party Mode
  eqPanelOpen: boolean;
  eqBands: [number, number, number, number, number];
  eqPreset: EqPresetId;
  partyModeOpen: boolean;
  playbackSpeed: number;
  keylockEnabled: boolean;
}

export interface PlayerActionsValue {
  playTrack: (opts: PlayRequestOptions) => Promise<void>;
  togglePlay: () => Promise<void>;
  next: () => Promise<void>;
  previous: () => Promise<void>;
  seek: (ms: number) => Promise<void>;
  changeVolume: (percent: number) => Promise<void>;
  toggleShuffle: () => Promise<void>;
  cycleRepeat: () => Promise<void>;
  refreshDevices: () => Promise<void>;
  transferToDevice: (deviceId: string) => Promise<void>;
  setQueuePanelOpen: (open: boolean) => void;
  setCrossfadeSeconds: (seconds: number) => void;
  setTransitionMode: (mode: AutomixTransitionMode) => void;
  setBpmSyncEnabled: (enabled: boolean) => void;
  getTrackAnalysis: (trackId: string) => TrackAudioAnalysis | null;
  analyzeSingleLocalTrack: (trackId: string, opts?: { force?: boolean; silent?: boolean }) => Promise<TrackAudioAnalysis | null>;
  analyzeAllLocalTracks: (opts?: {
    force?: boolean;
    onProgress?: (done: number, total: number, trackName: string) => void;
  }) => Promise<number>;
  fetchAndSaveLyricsForTrack: (trackId: string, opts?: { silent?: boolean }) => Promise<string | null>;
  setSleepTimer: (minutes: number | null) => void;
  uploadLocalAudio: (
    files: FileList | File[],
    options?: {
      artistOverride?: string;
      sortByArtistAndOrder?: boolean;
      onProgress?: (progress: ArtistUploadProgress) => void;
    }
  ) => Promise<{ savedArtists: string[]; savedCount: number; skippedDuplicates: number }>;
  playLocalTrack: (
    track: LocalAudioTrack,
    opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
  ) => Promise<void>;
  getFreeDeckByCrossfader: () => 'A' | 'B';
  loadTrackIntoDeck: (
    deck: 'A' | 'B',
    track: LocalAudioTrack,
    opts?: { blob?: Blob; autoPlay?: boolean }
  ) => Promise<boolean>;
  autoMixNextTrack: (fallback?: { track: LocalAudioTrack; blob?: Blob }) => Promise<boolean>;
  removeLocalTrack: (id: string) => Promise<void>;
  toggleLikeLocalTrack: (id: string) => Promise<void>;
  createLocalPlaylist: (name: string, description?: string, initialTrackId?: string) => Promise<LocalPlaylist | null>;
  saveNamedLocalPlaylist: (name: string, description: string | undefined, trackIds: string[]) => Promise<LocalPlaylist | null>;
  updateLocalPlaylist: (id: string, patch: { name?: string; description?: string }) => Promise<void>;
  reorderLocalPlaylistTracks: (playlistId: string, fromIndex: number, toIndex: number) => void;
  sortLocalPlaylistHarmonically: (playlistId: string) => void;
  deleteLocalPlaylist: (id: string) => Promise<void>;
  addTrackToLocalPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  removeTrackFromLocalPlaylist: (playlistId: string, trackId: string) => Promise<void>;
  playLocalPlaylist: (playlist: LocalPlaylist, startTrackId?: string) => Promise<void>;
  playLocalTracks: (
    tracks: LocalAudioTrack[],
    startTrackId?: string,
    startOffsetSec?: number
  ) => Promise<void>;
  syncPlaybackOrder: (tracks: LocalAudioTrack[]) => void;
  requestAutoAdvance: (
    fromTrackId: string,
    opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
  ) => void;
  triggerManualTransition: (opts?: {
    startOffsetSec?: number;
    crossfadeOverrideSec?: number;
  }) => void;
  preloadNextTrack: (nextTrackId: string | null, startOffsetSec?: number) => void;
  clearLocalHistory: () => void;
  clearAllMusic: (opts?: { includeCloud?: boolean; silent?: boolean }) => Promise<void>;
  addToQueue: (track: LocalAudioTrack) => void;
  playNextInQueue: (track: LocalAudioTrack) => void;
  moveQueueItem: (fromIndex: number, toIndex: number) => void;
  queueSimilarTracks: (
    trackId: string,
    opts?: { limit?: number; moodFilter?: MoodId | 'all'; criteria?: Partial<ComparisonCriteria> }
  ) => number;
  sortQueueHarmonically: () => void;
  removeFromQueue: (index: number) => void;
  clearQueue: () => void;
  saveLocalLibraryToDevice: () => Promise<void>;
  downloadLocalTrack: (track: LocalAudioTrack) => Promise<void>;
  updateLocalTrackMeta: (
    id: string,
    patch: Partial<
      Pick<
        LocalAudioTrack,
        | 'name'
        | 'artist'
        | 'album'
        | 'genre'
        | 'bpm'
        | 'musicalKey'
        | 'camelot'
        | 'energy'
        | 'valence'
        | 'rhythmScore'
        | 'mood'
        | 'lyrics'
        | 'tags'
        | 'artistImageUrl'
      >
    >
  ) => Promise<void>;
  scanLocalAudioTags: () => Promise<void>;
  setLocalArtistPhoto: (artistName: string, imageUrl: string | undefined, trackId?: string) => Promise<void>;
  fetchArtistPhoto: (
    artistName: string,
    opts?: { silent?: boolean; trackId?: string; force?: boolean }
  ) => Promise<string | null>;
  fetchAllArtistPhotos: (opts?: { silent?: boolean; force?: boolean }) => Promise<void>;
  saveLocalTrackVisual: (trackId: string, file: File) => Promise<'video' | 'image' | null>;
  removeLocalTrackVisual: (trackId: string) => Promise<void>;
  syncWithCloud: (opts?: { force?: boolean }) => Promise<CloudSaveResult>;
  restorePortableData: (backup: PortableDataBackup) => Promise<{
    playlistsAdded: number;
    playlistsUpdated: number;
    tracksUpdated: number;
    historyAdded: number;
    editsRestored: number;
    profilesUpdated: number;
  }>;
  setEqPanelOpen: (open: boolean) => void;
  setEqBand: (index: number, gainDb: number) => void;
  applyEqPreset: (presetId: Exclude<EqPresetId, 'custom'>) => void;
  setPartyModeOpen: (open: boolean) => void;
  setPlaybackSpeed: (speed: number) => void;
  setKeylockEnabled: (enabled: boolean) => void;
}

interface PlayerContextValue extends PlayerStateValue, PlayerActionsValue {}

const PlayerStateContext = createContext<PlayerStateValue | null>(null);
const PlayerActionsContext = createContext<PlayerActionsValue | null>(null);
const PlayerContext = createContext<PlayerContextValue | null>(null);

export const PlayerProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { authenticated, user, notify, prefs, clearOfflineSnapshots } = useAuth();
  const { cloudUser, pullCloudSnapshot, markSyncedNow, setCloudErrorMessage } = useCloudSync();

  const [currentTrack, setCurrentTrack] = useState<SpotifyTrack | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [durationMs, setDurationMs] = useState(0);
  const [volume, setVolume] = useState(70);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<'off' | 'context' | 'track'>('off');
  const [devices, setDevices] = useState<SpotifyDevice[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [sdkReady, setSdkReady] = useState(false);
  const [sdkDeviceId, setSdkDeviceId] = useState<string | null>(null);
  const [sdkStatusMessage, setSdkStatusMessage] = useState<string | null>(null);

  // Local audio library & features
  const [localTracks, setLocalTracks] = useState<LocalAudioTrack[]>([]);
  const [localTracksReady, setLocalTracksReady] = useState(false);
  const [activeLocalTrackId, setActiveLocalTrackId] = useState<string | null>(null);
  const [storagePersisted, setStoragePersisted] = useState(false);
  const [verifiedLocalIds, setVerifiedLocalIds] = useState<Set<string>>(() => new Set());
  const [localPlaylists, setLocalPlaylists] = useState<LocalPlaylist[]>(() =>
    needsOneTimeEmptyReset() ? [] : loadJsonStorage<LocalPlaylist[]>(LOCAL_PLAYLISTS_KEY, [])
  );
  const [localHistory, setLocalHistory] = useState<LocalPlayHistoryEntry[]>(() =>
    needsOneTimeEmptyReset() ? [] : loadJsonStorage<LocalPlayHistoryEntry[]>(LOCAL_HISTORY_KEY, [])
  );
  const localHistoryRef = useRef<LocalPlayHistoryEntry[]>(localHistory);
  const [queue, setQueue] = useState<LocalAudioTrack[]>([]);
  const [queuePanelOpen, setQueuePanelOpen] = useState(false);
  const [crossfadeSeconds, setCrossfadeSecondsState] = useState<number>(() => {
    const raw = loadJsonStorage<number | null>(CROSSFADE_KEY, null);
    if (raw === null) return 4;
    const saved = Number(raw);
    return Number.isFinite(saved) && saved >= 0 && saved <= 32 ? saved : 4;
  });
  const [transitionMode, setTransitionModeState] = useState<AutomixTransitionMode>(() => {
    const saved = loadJsonStorage<string>(TRANSITION_MODE_KEY, 'auto');
    return saved === 'manual' ? 'manual' : 'auto';
  });
  const [preloadedTrackId, setPreloadedTrackId] = useState<string | null>(null);
  const [isCrossfading, setIsCrossfading] = useState(false);
  const [bpmSyncEnabled, setBpmSyncEnabledState] = useState<boolean>(() => {
    const saved = loadJsonStorage<boolean>(BPM_SYNC_KEY, true);
    return typeof saved === 'boolean' ? saved : true;
  });
  const [currentBpm, setCurrentBpm] = useState<number | null>(null);
  const [currentAnalysis, setCurrentAnalysis] = useState<TrackAudioAnalysis | null>(null);
  const [analysisVersion, setAnalysisVersion] = useState(0);
  const [isBeatMatching, setIsBeatMatching] = useState(false);
  const [sleepTimerEndsAt, setSleepTimerEndsAt] = useState<number | null>(null);
  const [sleepTimerMinutes, setSleepTimerMinutes] = useState<number | null>(null);
  const [eqPanelOpen, setEqPanelOpen] = useState(false);
  const [partyModeOpen, setPartyModeOpen] = useState(false);
  const [eqBands, setEqBands] = useState<[number, number, number, number, number]>(() =>
    audioFxEngine.getGains()
  );
  const [eqPreset, setEqPreset] = useState<EqPresetId>(() => audioFxEngine.getPreset());
  const [playbackSpeed, setPlaybackSpeedState] = useState<number>(() => audioFxEngine.getFxState().speed);
  const [keylockEnabled, setKeylockEnabledState] = useState<boolean>(() => audioFxEngine.getFxState().keylock);
  const playbackSpeedRef = useRef(playbackSpeed);
  const keylockRef = useRef(keylockEnabled);

  useEffect(() => {
    playbackSpeedRef.current = playbackSpeed;
  }, [playbackSpeed]);

  useEffect(() => {
    keylockRef.current = keylockEnabled;
  }, [keylockEnabled]);

  const setEqBand = useCallback((index: number, gainDb: number) => {
    const updated = audioFxEngine.setBand(index, gainDb);
    setEqBands(updated);
    setEqPreset(audioFxEngine.getPreset());
  }, []);

  const applyEqPreset = useCallback((presetId: Exclude<EqPresetId, 'custom'>) => {
    const updated = audioFxEngine.applyPreset(presetId);
    setEqBands(updated);
    setEqPreset(audioFxEngine.getPreset());
  }, []);

  const playerRef = useRef<SpotifySdkPlayer | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const deckARef = useRef<HTMLAudioElement | null>(null);
  const deckBRef = useRef<HTMLAudioElement | null>(null);

  const setPlaybackSpeed = useCallback((speed: number) => {
    const clamped = Math.max(0.5, Math.min(1.5, Number(speed.toFixed(2))));
    playbackSpeedRef.current = clamped;
    setPlaybackSpeedState(clamped);
    audioFxEngine.updateFx({ speed: clamped });
    const active = activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current;
    if (active) {
      setAudioPreservesPitch(active, keylockRef.current);
      active.playbackRate = clamped;
    }
  }, []);

  const setKeylockEnabled = useCallback((enabled: boolean) => {
    keylockRef.current = enabled;
    setKeylockEnabledState(enabled);
    audioFxEngine.updateFx({ keylock: enabled });
    const active = activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current;
    if (active) {
      setAudioPreservesPitch(active, enabled);
    }
  }, []);
  const activeDeckRef = useRef<'A' | 'B'>('A');
  const deckUrlRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });
  const deckTrackIdRef = useRef<{ A: string | null; B: string | null }>({ A: null, B: null });
  const transitionTimerRef = useRef<number | null>(null);
  const autoAdvancingForIdRef = useRef<string | null>(null);
  const inFlightTrackIdRef = useRef<string | null>(null);
  const playRequestSeqRef = useRef<number>(0);
  const skipAttemptCountRef = useRef<number>(0);
  const playbackOrderRef = useRef<LocalAudioTrack[]>([]);
  const playLocalTrackRef = useRef<
    (
      track: LocalAudioTrack,
      opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
    ) => Promise<void>
  >(async () => {});
  const advanceFromErrorRef = useRef<(failedTrackId: string) => void>(() => {});
  const advanceToNextSeamlessRef = useRef<
    (
      currentId: string,
      force?: boolean,
      opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
    ) => void
  >(() => {});
  const preloadSeqRef = useRef<number>(0);
  const preloadedDeckRef = useRef<{
    deck: 'A' | 'B';
    trackId: string;
    url: string;
    entrySec: number;
  } | null>(null);
  const bpmSyncRef = useRef(bpmSyncEnabled);
  const localTracksRef = useRef<LocalAudioTrack[]>([]);
  const lastProgressEmitRef = useRef<number>(0);
  const activeLocalIdRef = useRef<string | null>(null);
  const queueRef = useRef<LocalAudioTrack[]>([]);
  const localPlaylistsRef = useRef<LocalPlaylist[]>(localPlaylists);
  const shuffleRef = useRef(false);
  const repeatRef = useRef<'off' | 'context' | 'track'>('off');
  const volumeRef = useRef(volume);
  const crossfadeRef = useRef(crossfadeSeconds);
  const transitionModeRef = useRef<AutomixTransitionMode>(transitionMode);
  const cloudUserRef = useRef(cloudUser);
  const lastHistoryPushRef = useRef<{ id: string; at: number }>({ id: '', at: 0 });
  const isPremium = user?.product === 'premium';

  const likedLocalIds = useMemo(
    () => new Set(localTracks.filter((item) => item.liked).map((item) => item.id)),
    [localTracks]
  );

  useEffect(() => {
    volumeRef.current = volume;
  }, [volume]);

  useEffect(() => {
    localTracksRef.current = localTracks;
  }, [localTracks]);

  useEffect(() => {
    activeLocalIdRef.current = activeLocalTrackId;
  }, [activeLocalTrackId]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  const setQueueSync = useCallback((nextQueue: LocalAudioTrack[]) => {
    const prev = queueRef.current;
    if (
      prev.length === nextQueue.length &&
      prev.every((item, idx) => item === nextQueue[idx])
    ) {
      return;
    }
    queueRef.current = nextQueue;
    setQueue(nextQueue);
  }, []);

  const shiftQueueHeadSync = useCallback(() => {
    const sliced = queueRef.current.slice(1);
    queueRef.current = sliced;
    setQueue(sliced);
  }, []);

  useEffect(() => {
    localPlaylistsRef.current = localPlaylists;
  }, [localPlaylists]);

  useEffect(() => {
    shuffleRef.current = shuffle;
  }, [shuffle]);

  useEffect(() => {
    repeatRef.current = repeat;
  }, [repeat]);

  useEffect(() => {
    crossfadeRef.current = crossfadeSeconds;
  }, [crossfadeSeconds]);

  useEffect(() => {
    transitionModeRef.current = transitionMode;
  }, [transitionMode]);

  useEffect(() => {
    bpmSyncRef.current = bpmSyncEnabled;
  }, [bpmSyncEnabled]);

  useEffect(() => {
    cloudUserRef.current = cloudUser;
  }, [cloudUser]);

  // Persist local playlists, history & crossfade in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_PLAYLISTS_KEY, JSON.stringify(localPlaylists));
    } catch {
      // ignore quota error
    }
  }, [localPlaylists]);

  useEffect(() => {
    localHistoryRef.current = localHistory;
    try {
      localStorage.setItem(LOCAL_HISTORY_KEY, JSON.stringify(localHistory.slice(0, 50)));
    } catch {
      // ignore quota error
    }
  }, [localHistory]);

  const setCrossfadeSeconds = useCallback(
    (seconds: number) => {
      const clamped = clampTransitionDuration(seconds);
      setCrossfadeSecondsState(clamped);
      try {
        localStorage.setItem(CROSSFADE_KEY, JSON.stringify(clamped));
      } catch {
        // ignore
      }
      if (cloudUserRef.current && isAllowedEmail(cloudUserRef.current.email)) {
        ensureCloudUserProfile({
          language: prefs.language,
          compactRows: prefs.compactRows,
          crossfadeSeconds: clamped,
        }).catch(() => {});
      }
    },
    [prefs.compactRows, prefs.language]
  );

  const setTransitionMode = useCallback((mode: AutomixTransitionMode) => {
    const safeMode: AutomixTransitionMode = mode === 'manual' ? 'manual' : 'auto';
    setTransitionModeState(safeMode);
    transitionModeRef.current = safeMode;
    try {
      localStorage.setItem(TRANSITION_MODE_KEY, JSON.stringify(safeMode));
    } catch {
      // ignore
    }
  }, []);

  const setBpmSyncEnabled = useCallback(
    (enabled: boolean) => {
      setBpmSyncEnabledState(enabled);
      try {
        localStorage.setItem(BPM_SYNC_KEY, JSON.stringify(enabled));
      } catch {
        // ignore
      }
      notify(
        enabled
          ? prefs.language === 'es'
            ? 'Emparejado BPM y mezcla continua activados.'
            : 'BPM sync & seamless mix enabled.'
          : prefs.language === 'es'
          ? 'Emparejado BPM desactivado.'
          : 'BPM sync disabled.',
        'info'
      );
    },
    [notify, prefs.language]
  );

  const recordHistory = useCallback((entry: Omit<LocalPlayHistoryEntry, 'id' | 'playedAt'>) => {
    const now = Date.now();
    if (
      lastHistoryPushRef.current.id === entry.trackId &&
      now - lastHistoryPushRef.current.at < 8000
    ) {
      return;
    }
    lastHistoryPushRef.current = { id: entry.trackId, at: now };

    const item: LocalPlayHistoryEntry = {
      ...entry,
      id: `hist_${now}_${Math.random().toString(36).slice(2, 7)}`,
      playedAt: new Date(now).toISOString(),
    };
    setLocalHistory((prev) => [item, ...prev].slice(0, 50));
    if (cloudUserRef.current) {
      pushCloudHistoryEntry(item).catch(() => {});
    }
  }, []);

  const toSpotifyShape = useCallback((track: LocalAudioTrack): SpotifyTrack => {
    const thumb = track.artistImageUrl || track.coverDataUrl;
    return {
      id: track.id,
      name: track.name,
      uri: track.id,
      duration_ms: track.durationMs,
      artists: [{ id: '', name: track.artist, uri: '' }],
      album: {
        id: '',
        name: track.album || track.fileName,
        images: thumb ? [{ url: thumb, width: null, height: null }] : [],
        artists: [],
        uri: '',
      },
    };
  }, []);

  const cancelTransition = useCallback(() => {
    if (transitionTimerRef.current !== null) {
      window.clearInterval(transitionTimerRef.current);
      transitionTimerRef.current = null;
    }
    const standbyKey: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
    const standby = standbyKey === 'A' ? deckARef.current : deckBRef.current;
    if (standby) {
      standby.pause();
      standby.volume = 0;
      setAudioPreservesPitch(standby, true);
      standby.playbackRate = 1;
    }
    const active = activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current;
    if (active) {
      const baseVol = Math.max(0, Math.min(1, volumeRef.current / 100));
      active.volume = baseVol;
      setAudioPreservesPitch(active, keylockRef.current);
      active.playbackRate = playbackSpeedRef.current;
    }
    setIsBeatMatching(false);
    setIsCrossfading(false);
  }, []);

  const stopLocalAudio = useCallback(() => {
    cancelTransition();
    if (deckARef.current) deckARef.current.pause();
    if (deckBRef.current) deckBRef.current.pause();
    setActiveLocalTrackId(null);
    setCurrentBpm(null);
    setCurrentAnalysis(null);
  }, [cancelTransition]);

  const getActiveOrderList = useCallback((currentId?: string | null): LocalAudioTrack[] => {
    const order = playbackOrderRef.current;
    if (order.length > 0 && (!currentId || order.some((t) => t.id === currentId))) {
      return order;
    }
    return localTracksRef.current;
  }, []);

  const pickNextLocalTrack = useCallback(
    (currentId: string): { track: LocalAudioTrack | null; fromQueue: boolean } => {
      if (queueRef.current.length > 0) {
        return { track: queueRef.current[0] || null, fromQueue: true };
      }
      const list = getActiveOrderList(currentId);
      if (list.length === 0) return { track: null, fromQueue: false };
      const idx = list.findIndex((item) => item.id === currentId);
      const nextIdx = resolveNextTrackIndex(list.length, idx, shuffleRef.current);
      return { track: list[nextIdx] || null, fromQueue: false };
    },
    [getActiveOrderList]
  );

  const prefetchNextTrackBpm = useCallback(
    (currentId: string) => {
      if (!bpmSyncRef.current) return;
      const { track: nextTrack } = pickNextLocalTrack(currentId);
      if (!nextTrack) return;
      const cached = getCachedTrackAnalysis(nextTrack.id);
      if (cached?.analyzed) return;
      getLocalAudioBlob(nextTrack.id)
        .then((blob) => {
          if (blob) analyzeTrackAudio(nextTrack.id, blob).catch(() => {});
        })
        .catch(() => {});
    },
    [pickNextLocalTrack]
  );

  const advanceFromError = useCallback(
    (failedTrackId: string) => {
      if (inFlightTrackIdRef.current === failedTrackId) {
        inFlightTrackIdRef.current = null;
      }
      const list = getActiveOrderList(failedTrackId);
      if (list.length <= 1 || !canContinueSkipAttempt(skipAttemptCountRef.current, list.length)) {
        skipAttemptCountRef.current = 0;
        setIsPlaying(false);
        setIsBeatMatching(false);
        return;
      }
      skipAttemptCountRef.current += 1;
      autoAdvancingForIdRef.current = null;
      const { track: nextTrack, fromQueue } = pickNextLocalTrack(failedTrackId);
      if (!nextTrack || nextTrack.id === failedTrackId) {
        skipAttemptCountRef.current = 0;
        setIsPlaying(false);
        setIsBeatMatching(false);
        return;
      }
      if (fromQueue) {
        shiftQueueHeadSync();
      }
      void playLocalTrackRef.current(nextTrack);
    },
    [getActiveOrderList, pickNextLocalTrack, shiftQueueHeadSync]
  );

  useEffect(() => {
    advanceFromErrorRef.current = advanceFromError;
  }, [advanceFromError]);

  const preloadNextTrack = useCallback(
    (nextTrackId: string | null, startOffsetSec = 0) => {
      if (!nextTrackId) return;
      if (activeLocalIdRef.current === nextTrackId) return;
      // Do not overwrite standby deck while an active crossfade is fading it out
      if (transitionTimerRef.current !== null) return;
      const standbyKey: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
      const existing = preloadedDeckRef.current;
      if (
        existing &&
        existing.deck === standbyKey &&
        existing.trackId === nextTrackId &&
        deckTrackIdRef.current[standbyKey] === nextTrackId
      ) {
        const standby = standbyKey === 'A' ? deckARef.current : deckBRef.current;
        if (standby && Math.abs(existing.entrySec - startOffsetSec) > 0.25 && standby.paused) {
          existing.entrySec = startOffsetSec;
          try {
            standby.currentTime = Math.max(0, startOffsetSec);
          } catch {
            // ignore until metadata loads
          }
        }
        return;
      }

      const seq = ++preloadSeqRef.current;
      void getLocalAudioBlob(nextTrackId)
        .then((blob) => {
          if (seq !== preloadSeqRef.current || !blob) return;
          if (transitionTimerRef.current !== null) return;
          const targetKey: 'A' | 'B' = activeDeckRef.current === 'A' ? 'B' : 'A';
          if (activeLocalIdRef.current === nextTrackId) return;
          if (!deckARef.current) deckARef.current = new Audio();
          if (!deckBRef.current) deckBRef.current = new Audio();
          const standby = targetKey === 'A' ? deckARef.current : deckBRef.current;

          deckTrackIdRef.current[targetKey] = null;
          standby.pause();
          const oldUrl = deckUrlRef.current[targetKey];
          if (oldUrl) {
            URL.revokeObjectURL(oldUrl);
            deckUrlRef.current[targetKey] = null;
          }

          const url = URL.createObjectURL(blob);
          deckUrlRef.current[targetKey] = url;
          deckTrackIdRef.current[targetKey] = nextTrackId;
          preloadedDeckRef.current = {
            deck: targetKey,
            trackId: nextTrackId,
            url,
            entrySec: Math.max(0, startOffsetSec),
          };
          standby.preload = 'auto';
          standby.volume = 0;
          standby.src = url;
          audioFxEngine.attachDeckElement(targetKey, standby);
          if (startOffsetSec > 0.05) {
            const applyEntry = () => {
              if (deckTrackIdRef.current[targetKey] !== nextTrackId) return;
              try {
                standby.currentTime = Math.max(0, startOffsetSec);
              } catch {
                // ignore
              }
            };
            if (standby.readyState >= 1) applyEntry();
            else standby.addEventListener('loadedmetadata', applyEntry, { once: true });
          }
          standby.load();
          setPreloadedTrackId(nextTrackId);
          if (bpmSyncRef.current && !getCachedTrackAnalysis(nextTrackId)?.analyzed) {
            analyzeTrackAudio(nextTrackId, blob).catch(() => {});
          }
        })
        .catch(() => {});
    },
    []
  );

  const playLocalTrack = useCallback(
    async (
      track: LocalAudioTrack,
      opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
    ) => {
      const requestSeq = ++playRequestSeqRef.current;
      inFlightTrackIdRef.current = track.id;
      try {
        if (!deckARef.current) deckARef.current = new Audio();
        if (!deckBRef.current) deckBRef.current = new Audio();

        const outgoingKey = activeDeckRef.current;
        const outgoing = outgoingKey === 'A' ? deckARef.current : deckBRef.current;
        const outgoingTrackId = deckTrackIdRef.current[outgoingKey];
        const hasOutgoingPlaying = Boolean(
          outgoing &&
            outgoingTrackId &&
            outgoingTrackId !== track.id &&
            !outgoing.paused &&
            outgoing.currentTime > 0
        );

        const standbyKey: 'A' | 'B' = outgoingKey === 'A' ? 'B' : 'A';
        const preloaded = preloadedDeckRef.current;
        const canReusePreloaded = Boolean(
          preloaded &&
            preloaded.deck === standbyKey &&
            preloaded.trackId === track.id &&
            deckTrackIdRef.current[standbyKey] === track.id &&
            deckUrlRef.current[standbyKey]
        );

        let blob: Blob | null = null;
        if (!canReusePreloaded) {
          blob = await getLocalAudioBlob(track.id);
          if (requestSeq !== playRequestSeqRef.current) return;
          if (!blob) {
            notify(
              prefs.language === 'es'
                ? 'No se encontró el archivo de audio guardado en este dispositivo. Continuando con la siguiente pista...'
                : 'Saved audio file could not be found on this device. Skipping to next track...',
              'warning'
            );
            advanceFromErrorRef.current(track.id);
            return;
          }
        }

        const requestedFadeSec =
          opts?.crossfadeOverrideSec !== undefined
            ? clampTransitionDuration(opts.crossfadeOverrideSec)
            : clampTransitionDuration(crossfadeRef.current);
        const shouldMix =
          hasOutgoingPlaying && (Boolean(opts?.forceMix) || requestedFadeSec > 0.05);
        const effectiveFadeSec = shouldMix ? Math.max(0.25, requestedFadeSec || 4) : 0;
        const fadeMs = Math.round(effectiveFadeSec * 1000);
        const glideMs = shouldMix && bpmSyncRef.current ? fadeMs + 2500 : 0;

        if (authenticated && isPremium && (activeDeviceId || sdkDeviceId)) {
          spotifyApi.pausePlayback(activeDeviceId || sdkDeviceId || undefined).catch(() => {});
        }

        let incomingAnalysis = getCachedTrackAnalysis(track.id);
        if (blob && bpmSyncRef.current && !incomingAnalysis?.analyzed && !hasOutgoingPlaying) {
          try {
            incomingAnalysis = await Promise.race([
              analyzeTrackAudio(track.id, blob),
              new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 450)),
            ]);
          } catch {
            // proceed immediately
          }
          if (requestSeq !== playRequestSeqRef.current) return;
        }

        const cachedIncomingBpm = incomingAnalysis?.bpm ?? getCachedBpm(track.id) ?? track.bpm ?? null;
        const safeDurationSec = (track.durationMs || 0) / 1000;
        const requestedStart = Math.max(0, Number(opts?.startOffsetSec ?? 0) || 0);
        const startOffsetSec =
          safeDurationSec > 0 ? Math.min(Math.max(0, safeDurationSec - 1), requestedStart) : requestedStart;

        // Stop any previous transition cleanly before launching the new one
        if (transitionTimerRef.current !== null) {
          window.clearInterval(transitionTimerRef.current);
          transitionTimerRef.current = null;
        }
        setIsCrossfading(false);

        const incomingKey: 'A' | 'B' = shouldMix ? standbyKey : outgoingKey;
        const incoming = incomingKey === 'A' ? deckARef.current : deckBRef.current;

        const outgoingBpm = outgoingTrackId
          ? getCachedBpm(outgoingTrackId) ??
            localTracksRef.current.find((t) => t.id === outgoingTrackId)?.bpm ??
            null
          : null;
        let initialRate = playbackSpeedRef.current;
        if (shouldMix && bpmSyncRef.current && outgoingBpm && cachedIncomingBpm) {
          initialRate = computeDeckBeatMatchRatio(outgoingBpm, cachedIncomingBpm);
        }

        if (incomingKey === standbyKey && canReusePreloaded) {
          // Instantaneous zero-gap reuse of preloaded standby deck!
          preloadedDeckRef.current = null;
          setPreloadedTrackId(null);
          if (Math.abs((incoming.currentTime || 0) - startOffsetSec) > 0.25) {
            try {
              incoming.currentTime = startOffsetSec;
            } catch {
              // ignore if seekable range is settling
            }
          }
        } else {
          // Standard load when not preloaded
          deckTrackIdRef.current[incomingKey] = null;
          incoming.pause();
          const prevIncomingUrl = deckUrlRef.current[incomingKey];
          if (prevIncomingUrl) {
            URL.revokeObjectURL(prevIncomingUrl);
            deckUrlRef.current[incomingKey] = null;
          }
          if (preloadedDeckRef.current?.deck === incomingKey) {
            preloadedDeckRef.current = null;
            setPreloadedTrackId(null);
          }

          const objectUrl = URL.createObjectURL(blob!);
          deckUrlRef.current[incomingKey] = objectUrl;
          deckTrackIdRef.current[incomingKey] = track.id;
          incoming.preload = 'auto';
          incoming.src = objectUrl;
          if (startOffsetSec > 0.05) {
            const applyEntry = () => {
              if (deckTrackIdRef.current[incomingKey] !== track.id) return;
              try {
                incoming.currentTime = startOffsetSec;
              } catch {
                // ignore
              }
            };
            if (incoming.readyState >= 1) applyEntry();
            else incoming.addEventListener('loadedmetadata', applyEntry, { once: true });
          } else {
            try {
              incoming.currentTime = 0;
            } catch {
              // ignore
            }
          }
        }

        setAudioPreservesPitch(incoming, shouldMix ? true : keylockRef.current);
        incoming.playbackRate = initialRate;
        const baseVol = Math.max(0, Math.min(1, volumeRef.current / 100));
        // True equal-power crossfade starts incoming cleanly at 0 (no harsh pop/burst)
        incoming.volume = shouldMix ? 0 : baseVol;

        activeDeckRef.current = incomingKey;
        audioRef.current = incoming;
        activeLocalIdRef.current = track.id;
        autoAdvancingForIdRef.current = null;

        setActiveLocalTrackId(track.id);
        setCurrentTrack(toSpotifyShape(track));
        setCurrentBpm(cachedIncomingBpm);
        setCurrentAnalysis(incomingAnalysis);
        setProgressMs(Math.round(startOffsetSec * 1000));
        setDurationMs(track.durationMs || 0);

        audioFxEngine.attachDeckElement(incomingKey, incoming);
        audioFxEngine.setActiveDeck(incomingKey);
        void audioFxEngine.resume();
        await incoming.play();
        if (requestSeq !== playRequestSeqRef.current) return;
        skipAttemptCountRef.current = 0;
        if (startOffsetSec > 0.1 && Math.abs((incoming.currentTime || 0) - startOffsetSec) > 0.25) {
          try {
            incoming.currentTime = startOffsetSec;
          } catch {
            // ignore
          }
        }
        setIsPlaying(true);

        if (shouldMix && fadeMs > 0) {
          setIsCrossfading(true);
          setIsBeatMatching(bpmSyncRef.current && initialRate !== playbackSpeedRef.current);
          const startedAt = performance.now();
          let outgoingStopped = false;
          let activeStartRate = initialRate;

          if (blob && bpmSyncRef.current && !incomingAnalysis?.analyzed) {
            analyzeTrackAudio(track.id, blob)
              .then((res) => {
                if (activeLocalIdRef.current === track.id && res.bpm !== null) {
                  setCurrentBpm(res.bpm);
                  const elapsed = performance.now() - startedAt;
                  if (outgoingBpm && elapsed < fadeMs * 0.7 && transitionTimerRef.current !== null) {
                    activeStartRate = computeDeckBeatMatchRatio(outgoingBpm, res.bpm);
                  }
                }
              })
              .catch(() => {});
          }

          transitionTimerRef.current = window.setInterval(() => {
            const elapsed = performance.now() - startedAt;
            const targetVol = Math.max(0, Math.min(1, volumeRef.current / 100));
            const fadeT = Math.min(1, elapsed / fadeMs);
            const { outgoingGain, incomingGain } = computeEqualPowerTransitionGains(fadeT);

            incoming.volume = Math.max(0, Math.min(1, targetVol * incomingGain));
            if (!outgoingStopped && outgoing) {
              outgoing.volume = Math.max(0, Math.min(1, targetVol * outgoingGain));
            }

            if (fadeT >= 1 && !outgoingStopped) {
              outgoingStopped = true;
              setIsCrossfading(false);
              if (outgoing) {
                outgoing.pause();
                outgoing.volume = 0;
                outgoing.currentTime = 0;
                setAudioPreservesPitch(outgoing, true);
                outgoing.playbackRate = 1;
              }
              const oldUrl = deckUrlRef.current[outgoingKey];
              if (oldUrl && deckTrackIdRef.current[outgoingKey] === outgoingTrackId) {
                URL.revokeObjectURL(oldUrl);
                deckUrlRef.current[outgoingKey] = null;
                deckTrackIdRef.current[outgoingKey] = null;
              }
              // Immediately preload the following track onto the newly freed standby deck!
              const upcoming = pickNextLocalTrack(track.id).track;
              if (upcoming && upcoming.id !== track.id) {
                preloadNextTrack(upcoming.id, 0);
              }
            }

            if (glideMs > 0) {
              const targetRate = playbackSpeedRef.current;
              const glideT = Math.min(1, elapsed / glideMs);
              const eased = glideT < 0.5 ? 2 * glideT * glideT : 1 - Math.pow(-2 * glideT + 2, 2) / 2;
              incoming.playbackRate = activeStartRate + (targetRate - activeStartRate) * eased;
              if (glideT >= 1) {
                incoming.playbackRate = targetRate;
                if (transitionTimerRef.current !== null) {
                  window.clearInterval(transitionTimerRef.current);
                  transitionTimerRef.current = null;
                }
                setIsBeatMatching(false);
              }
            } else if (fadeT >= 1) {
              if (transitionTimerRef.current !== null) {
                window.clearInterval(transitionTimerRef.current);
                transitionTimerRef.current = null;
              }
              setIsBeatMatching(false);
            }
          }, 25);
        } else {
          setIsCrossfading(false);
          setIsBeatMatching(false);
          // Immediately preload the next track onto the standby deck so zero gap occurs!
          const upcoming = pickNextLocalTrack(track.id).track;
          if (upcoming && upcoming.id !== track.id) {
            preloadNextTrack(upcoming.id, 0);
          }
        }

        // Ensure current track finishes caching full analysis & prefetch next track's rhythm cue
        if (blob && (!incomingAnalysis?.analyzed || (incomingAnalysis.featuresVersion || 2) < 3)) {
          analyzeTrackAudio(track.id, blob)
            .then((res) => {
              setAnalysisVersion((v) => v + 1);
              if (activeLocalIdRef.current === track.id) {
                setCurrentAnalysis(res);
                if (res.bpm !== null) setCurrentBpm(res.bpm);
              }
              const existingTrack = localTracksRef.current.find((t) => t.id === track.id);
              if (existingTrack) {
                const autoPatch: Partial<LocalAudioTrack> = {};
                if (!existingTrack.bpm && res.bpm) autoPatch.bpm = res.bpm;
                if (!existingTrack.musicalKey && res.musicalKey) autoPatch.musicalKey = res.musicalKey;
                if (!existingTrack.camelot && res.camelot) autoPatch.camelot = res.camelot;
                if (existingTrack.energy === undefined && typeof res.energy === 'number') autoPatch.energy = res.energy;
                if (existingTrack.valence === undefined && typeof res.valence === 'number') autoPatch.valence = res.valence;
                if (existingTrack.rhythmScore === undefined && typeof res.rhythmScore === 'number') autoPatch.rhythmScore = res.rhythmScore;
                if (!existingTrack.mood && res.suggestedMood) autoPatch.mood = res.suggestedMood;
                if (Object.keys(autoPatch).length > 0) {
                  updateLocalAudioMeta(track.id, autoPatch)
                    .then((updated) => {
                      if (updated) {
                        setLocalTracks((prev) => prev.map((it) => (it.id === track.id ? updated : it)));
                      }
                    })
                    .catch(() => {});
                }

                // Permanently save listened track's analysis so it is recognized instantly forever
                if (res.analyzed && existingTrack.fileName) {
                  const prevCat = getCachedStagingAnalysis(
                    existingTrack.fileName,
                    existingTrack.sizeBytes || 0
                  );
                  const formatGuess = (existingTrack.fileName.split('.').pop() || 'AUDIO')
                    .toUpperCase()
                    .slice(0, 12);
                  const analyzedAt = new Date().toISOString();
                  const entry = {
                    summary: prevCat?.summary || {
                      format: formatGuess,
                      durationSec: existingTrack.durationMs > 0 ? existingTrack.durationMs / 1000 : 0,
                      sampleRate: 44100,
                      channels: 2,
                      bitDepth: null,
                      peakDbfs: 0,
                      truePeakDbfs: 0,
                      rmsDbfs: -14,
                      crestFactorDb: 10,
                      clippingPercent: 0,
                      clippingProbable: false,
                      previewPeaks: [],
                    },
                    cachedAnalysis: res,
                    ...(res.bpm ? { bpmTag: Math.round(res.bpm) } : {}),
                    ...(res.camelot || res.musicalKey
                      ? { keyTag: res.camelot || res.musicalKey || undefined }
                      : {}),
                    ...(existingTrack.genre ? { genreTag: existingTrack.genre } : {}),
                    title: existingTrack.name,
                    artist: existingTrack.artist,
                    ...(existingTrack.album ? { album: existingTrack.album } : {}),
                    analyzedAt,
                  };
                  saveCachedStagingAnalysis(
                    existingTrack.fileName,
                    existingTrack.sizeBytes || 0,
                    entry
                  );
                  if (cloudUserRef.current?.emailVerified) {
                    void upsertCloudAudioCatalogEntry({
                      fingerprint: getAnalysisFingerprintKey(
                        existingTrack.fileName,
                        existingTrack.sizeBytes || 0
                      ),
                      fileName: existingTrack.fileName,
                      sizeBytes: existingTrack.sizeBytes || 0,
                      ...entry,
                    }).catch(() => {});
                  }
                }
              }
            })
            .catch(() => {});
        }
        window.setTimeout(() => prefetchNextTrackBpm(track.id), 450);

        recordHistory({
          trackId: track.id,
          name: track.name,
          artist: track.artist,
          source: 'local',
          coverUrl: track.artistImageUrl,
          durationMs: track.durationMs,
        });
      } catch (err) {
        if (requestSeq !== playRequestSeqRef.current) return;
        const errName = err instanceof Error ? err.name : '';
        if (isIgnorablePlayError(errName)) {
          autoAdvancingForIdRef.current = null;
          if (errName === 'NotAllowedError') {
            setIsPlaying(false);
            setIsBeatMatching(false);
            notify(
              prefs.language === 'es'
                ? 'El navegador pausó el audio automático. Pulsa Reproducir para continuar.'
                : 'Browser paused autoplay. Press Play to continue.',
              'warning'
            );
          }
          return;
        }
        notify(
          err instanceof Error
            ? err.message
            : prefs.language === 'es'
            ? 'No se pudo reproducir el archivo de audio. Pasando a la siguiente pista.'
            : 'Could not play the audio file. Skipping to next track.',
          'error'
        );
        advanceFromErrorRef.current(track.id);
      } finally {
        if (playRequestSeqRef.current === requestSeq) {
          inFlightTrackIdRef.current = null;
        }
      }
    },
    [
      activeDeviceId,
      authenticated,
      isPremium,
      notify,
      pickNextLocalTrack,
      prefetchNextTrackBpm,
      preloadNextTrack,
      prefs.language,
      recordHistory,
      sdkDeviceId,
      toSpotifyShape,
    ]
  );

  useEffect(() => {
    playLocalTrackRef.current = playLocalTrack;
  }, [playLocalTrack]);

  // Sleep timer countdown watcher
  useEffect(() => {
    if (!sleepTimerEndsAt) return;
    const interval = window.setInterval(() => {
      if (Date.now() >= sleepTimerEndsAt) {
        cancelTransition();
        if (deckARef.current) deckARef.current.pause();
        if (deckBRef.current) deckBRef.current.pause();
        if (authenticated && isPremium && (activeDeviceId || sdkDeviceId)) {
          spotifyApi.pausePlayback(activeDeviceId || sdkDeviceId || undefined).catch(() => {});
        }
        setIsPlaying(false);
        setSleepTimerEndsAt(null);
        setSleepTimerMinutes(null);
        notify(
          prefs.language === 'es'
            ? 'Temporizador finalizado: reproducción pausada.'
            : 'Sleep timer ended: playback paused.',
          'info'
        );
      }
    }, 1000);
    return () => window.clearInterval(interval);
  }, [activeDeviceId, authenticated, cancelTransition, isPremium, notify, prefs.language, sdkDeviceId, sleepTimerEndsAt]);

  const setSleepTimer = useCallback(
    (minutes: number | null) => {
      if (!minutes || minutes <= 0) {
        setSleepTimerEndsAt(null);
        setSleepTimerMinutes(null);
        notify(
          prefs.language === 'es' ? 'Temporizador desactivado.' : 'Sleep timer cleared.',
          'info'
        );
        return;
      }
      setSleepTimerMinutes(minutes);
      setSleepTimerEndsAt(Date.now() + minutes * 60 * 1000);
      notify(
        prefs.language === 'es'
          ? `La reproducción se pausará en ${minutes} min.`
          : `Playback will pause in ${minutes} min.`,
        'success'
      );
    },
    [notify, prefs.language]
  );

  // One-time empty-interface reset + load saved local audio tracks from IndexedDB
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        if (needsOneTimeEmptyReset()) {
          clearMusicLocalStorageKeys();
          clearAllTrackAnalysisCache();
          clearWaveformCache();
          clearOfflineSnapshots();
          await clearAllLocalAudio().catch(() => {});
          try {
            localStorage.setItem(EMPTY_INTERFACE_FLAG, '1');
          } catch {
            // ignore storage errors
          }
          if (!cancelled) {
            setLocalTracks([]);
            setLocalPlaylists([]);
            setLocalHistory([]);
            setVerifiedLocalIds(new Set());
            setQueue([]);
            setCurrentTrack(null);
            setActiveLocalTrackId(null);
            setCurrentBpm(null);
            setCurrentAnalysis(null);
            setAnalysisVersion((v) => v + 1);
            setIsPlaying(false);
            setProgressMs(0);
            setDurationMs(0);
            setLocalTracksReady(true);
          }
          return;
        }
        const items = await listLocalAudio();
        if (cancelled) return;
        setLocalTracks(items);
        setLocalTracksReady(true);
        if (items.length > 0) {
          const { verifiedIds } = await verifyLocalAudioBlobs(items);
          if (!cancelled) setVerifiedLocalIds(new Set(verifiedIds));
        }
        const persisted = await isStoragePersisted();
        if (!cancelled) setStoragePersisted(persisted);
      } catch {
        // IndexedDB unavailable
        if (!cancelled) setLocalTracksReady(true);
      }
    })();

    const deckA = new Audio();
    const deckB = new Audio();
    deckARef.current = deckA;
    deckBRef.current = deckB;
    audioRef.current = deckA;

    const advanceToNextSeamless = (
      currentId: string,
      force = false,
      opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
    ) => {
      if (
        !shouldAllowAutoAdvance({
          currentId,
          autoAdvancingForId: autoAdvancingForIdRef.current,
          inFlightTrackId: inFlightTrackIdRef.current,
          force,
        })
      ) {
        return;
      }
      autoAdvancingForIdRef.current = currentId;

      const { track: nextTrack, fromQueue } = pickNextLocalTrack(currentId);
      if (!nextTrack) {
        autoAdvancingForIdRef.current = null;
        setIsPlaying(false);
        return;
      }
      if (fromQueue) {
        shiftQueueHeadSync();
      }
      // Single-track continuous playback: cleanly restart the track from its entry point
      if (nextTrack.id === currentId) {
        autoAdvancingForIdRef.current = null;
        const active = activeDeckRef.current === 'A' ? deckARef.current : deckBRef.current;
        if (active) {
          const entry = Math.max(0, Number(opts?.startOffsetSec ?? 0) || 0);
          active.currentTime = entry;
          active.play().catch(() => setIsPlaying(false));
          setProgressMs(Math.round(entry * 1000));
          setIsPlaying(true);
          return;
        }
      }
      void playLocalTrackRef.current(nextTrack, opts);
    };
    advanceToNextSeamlessRef.current = advanceToNextSeamless;

    const bindDeck = (key: 'A' | 'B', audio: HTMLAudioElement) => {
      const isCurrentActiveDeck = () =>
        shouldHandleDeckEvent({
          eventDeck: key,
          activeDeck: activeDeckRef.current,
          deckTrackId: deckTrackIdRef.current[key],
          activeTrackId: activeLocalIdRef.current,
          hasSrc: Boolean(audio.getAttribute('src')),
        });

      const onTimeUpdate = () => {
        if (!isCurrentActiveDeck()) return;
        const currentId = activeLocalIdRef.current!;
        if (audio.seeking || audio.readyState < 2) return;

        const now = performance.now();
        if (now - lastProgressEmitRef.current >= 120) {
          lastProgressEmitRef.current = now;
          setProgressMs(Math.round(audio.currentTime * 1000));
        }

        // Let the current song play cleanly to its natural end (onEnded) so it never jumps early
      };

      const onLoadedMetadata = () => {
        if (!isCurrentActiveDeck()) return;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setDurationMs(Math.round(audio.duration * 1000));
        }
      };

      const onEnded = () => {
        if (!isCurrentActiveDeck()) return;
        const currentId = activeLocalIdRef.current!;

        // 1) Repeat single track
        if (repeatRef.current === 'track') {
          autoAdvancingForIdRef.current = null;
          audio.currentTime = 0;
          audio.play().catch(() => setIsPlaying(false));
          setProgressMs(0);
          return;
        }

        // 2) Continue seamlessly without double-advancing over an in-flight transition
        advanceToNextSeamless(currentId, true);
      };

      const onError = () => {
        if (!isCurrentActiveDeck()) return;
        if (inFlightTrackIdRef.current && inFlightTrackIdRef.current !== activeLocalIdRef.current) return;
        advanceFromErrorRef.current(activeLocalIdRef.current!);
      };

      audio.addEventListener('timeupdate', onTimeUpdate);
      audio.addEventListener('loadedmetadata', onLoadedMetadata);
      audio.addEventListener('ended', onEnded);
      audio.addEventListener('error', onError);

      return () => {
        audio.pause();
        audio.removeEventListener('timeupdate', onTimeUpdate);
        audio.removeEventListener('loadedmetadata', onLoadedMetadata);
        audio.removeEventListener('ended', onEnded);
        audio.removeEventListener('error', onError);
      };
    };

    const cleanupA = bindDeck('A', deckA);
    const cleanupB = bindDeck('B', deckB);

    return () => {
      cancelled = true;
      if (transitionTimerRef.current !== null) {
        window.clearInterval(transitionTimerRef.current);
        transitionTimerRef.current = null;
      }
      cleanupA();
      cleanupB();
      if (deckUrlRef.current.A) {
        URL.revokeObjectURL(deckUrlRef.current.A);
        deckUrlRef.current.A = null;
      }
      if (deckUrlRef.current.B) {
        URL.revokeObjectURL(deckUrlRef.current.B);
        deckUrlRef.current.B = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cloud sync (pull-first, diff-only, batched — zero redundant writes when already synced)
  const syncInFlightRef = useRef<boolean>(false);
  const lastAutoSyncAtRef = useRef<{ uid: string; at: number } | null>(null);

  const syncWithCloud = useCallback(async (opts?: { force?: boolean }): Promise<CloudSaveResult> => {
    const emptyResult: CloudSaveResult = {
      ok: false,
      savedTracks: 0,
      savedPlaylists: 0,
      savedEdits: 0,
      savedProfile: false,
      savedPlayback: false,
      alreadySynced: false,
    };
    const activeCloudUser = cloudUserRef.current;
    if (!activeCloudUser) {
      return {
        ...emptyResult,
        error: prefs.language === 'es'
          ? 'Inicia sesión con Google para guardar tus datos en la nube.'
          : 'Sign in with Google to save your data to the cloud.',
      };
    }
    if (!activeCloudUser.emailVerified || !isAllowedEmail(activeCloudUser.email)) {
      return {
        ...emptyResult,
        error: prefs.language === 'es'
          ? 'Esta cuenta no está autorizada para sincronizar con Firestore.'
          : 'This account is not authorized to sync with Firestore.',
      };
    }
    if (syncInFlightRef.current) {
      return { ...emptyResult, ok: true, alreadySynced: true };
    }

    if (!opts?.force) {
      try {
        if (localStorage.getItem(SKIP_AUTO_PULL_FLAG) === '1') {
          return { ...emptyResult, ok: true, alreadySynced: true };
        }
      } catch {
        // ignore storage errors
      }
      if (
        lastAutoSyncAtRef.current &&
        lastAutoSyncAtRef.current.uid === activeCloudUser.uid &&
        Date.now() - lastAutoSyncAtRef.current.at < 60_000
      ) {
        return { ...emptyResult, ok: true, alreadySynced: true };
      }
    } else {
      try {
        localStorage.removeItem(SKIP_AUTO_PULL_FLAG);
      } catch {
        // ignore storage errors
      }
    }

    syncInFlightRef.current = true;
    try {
      // 1) Pull full cloud snapshot in ONE parallel round-trip (profile + meta + playlists + history)
      const snap = await pullCloudSnapshot();
      if (!snap) {
        const result: CloudSaveResult = {
          ...emptyResult,
          error:
            prefs.language === 'es'
              ? 'No se pudo conectar con Firestore. Revisa tu sesión de Google e inténtalo de nuevo.'
              : 'Could not reach Firestore. Check your Google session and try again.',
        };
        if (opts?.force) notify(result.error!, 'error');
        return result;
      }

      // 2) Ensure profile exists / only update if preferences genuinely differ
      await ensureCloudUserProfile({
        language: prefs.language,
        compactRows: prefs.compactRows,
        crossfadeSeconds: crossfadeRef.current,
      });

      if (typeof snap.crossfadeSeconds === 'number') {
        const clampedCloudCrossfade = clampTransitionDuration(snap.crossfadeSeconds);
        setCrossfadeSecondsState((prev) =>
          prev === clampedCloudCrossfade ? prev : clampedCloudCrossfade
        );
        try {
          localStorage.setItem(CROSSFADE_KEY, JSON.stringify(clampedCloudCrossfade));
        } catch {
          // ignore storage errors
        }
      }

      // 3) Merge remote -> local in ONE batched state update (no per-track setState loop)
      const localTracksSnapshot = localTracksRef.current;
      const remoteMetaMap = new Map(snap.localMeta.map((m) => [m.trackId, m]));
      const mergedTracksById = new Map<string, LocalAudioTrack>();

      if (snap.localMeta.length > 0 && localTracksSnapshot.length > 0) {
        const mergeTasks: Array<Promise<LocalAudioTrack | null>> = [];
        for (const local of localTracksSnapshot) {
          const remote = remoteMetaMap.get(safeCloudDocId(local.id));
          if (!remote) continue;
          const mergedPatch = computeRemoteTrackMergePatch(local, remote);
          if (mergedPatch) {
            mergeTasks.push(updateLocalAudioMeta(local.id, mergedPatch));
          }
        }
        if (mergeTasks.length > 0) {
          const updatedList = await Promise.all(mergeTasks);
          for (const u of updatedList) {
            if (u) mergedTracksById.set(u.id, u);
          }
          if (mergedTracksById.size > 0) {
            setLocalTracks((prev) => prev.map((item) => mergedTracksById.get(item.id) || item));
            const activeId = activeLocalIdRef.current;
            if (activeId && mergedTracksById.has(activeId)) {
              setCurrentTrack(toSpotifyShape(mergedTracksById.get(activeId)!));
            }
          }
        }
      }

      const effectiveLocalTracks =
        mergedTracksById.size > 0
          ? localTracksSnapshot.map((item) => mergedTracksById.get(item.id) || item)
          : localTracksSnapshot;

      // 4) Diff local vs remote and batch-upload ONLY created or changed docs (0 writes if already synced!)
      const trackPlan = computeTrackSyncPlan(effectiveLocalTracks, snap.localMeta);
      if (trackPlan.toCreate.length > 0 || trackPlan.toUpdate.length > 0) {
        await batchUpsertCloudLocalTrackMeta(
          trackPlan.toCreate,
          trackPlan.toUpdate,
          remoteMetaMap
        );
      }

      // 5) Merge remote playlists without replacing array reference if unchanged
      const localPlaylistsSnapshot = localPlaylistsRef.current;
      const mergedPlResult = mergeRemotePlaylists(localPlaylistsSnapshot, snap.playlists);
      if (mergedPlResult.changed) {
        setLocalPlaylists(mergedPlResult.playlists);
      }

      const remotePlMap = new Map(
        snap.playlists.map((p) => [safeCloudPlaylistId(p.id), p])
      );
      const playlistPlan = computePlaylistSyncPlan(mergedPlResult.playlists, snap.playlists);
      if (playlistPlan.toCreate.length > 0 || playlistPlan.toUpdate.length > 0) {
        await batchUpsertCloudLocalPlaylists(
          playlistPlan.toCreate,
          playlistPlan.toUpdate,
          remotePlMap
        );
      }

      // 6) Merge play history without triggering unnecessary re-renders when identical
      if (snap.history.length > 0) {
        setLocalHistory((prev) => {
          const seen = new Set(prev.map((h) => h.id));
          let added = false;
          const merged = [...prev];
          for (const item of snap.history) {
            if (!seen.has(item.id)) {
              merged.push(item);
              added = true;
            }
          }
          if (!added) return prev;
          merged.sort((a, b) => (b.playedAt > a.playedAt ? 1 : -1));
          return merged.slice(0, 50);
        });
      }

      // 6b) Sync AutoMix edits & cue points (merge remote baseline + batch-upload local diffs)
      const remoteEditRecords = snap.automixEdits || [];
      const remoteEditMap = new Map(
        remoteEditRecords.map((r) => [safeCloudDocId(r.trackId), r])
      );
      const localEditsCollected = collectAllStoredTrackEdits();
      const mergedRemoteBaseline: Record<string, TrackEdit> = {};
      for (const r of remoteEditRecords) {
        mergedRemoteBaseline[r.trackId] = cloudRecordToTrackEdit(r);
      }
      if (Object.keys(mergedRemoteBaseline).length > 0) {
        saveRemoteTrackEditsBaseline(mergedRemoteBaseline);
      }
      const editPlan = computeTrackEditSyncPlan(localEditsCollected, remoteEditRecords);
      if (editPlan.toCreate.length > 0 || editPlan.toUpdate.length > 0) {
        await batchUpsertCloudAutomixEdits(
          editPlan.toCreate,
          editPlan.toUpdate,
          remoteEditMap
        );
      }

      // 6c) Gently restore last track & queue when idle (never interrupts live playback)
      if (snap.playbackState && !activeLocalIdRef.current && effectiveLocalTracks.length > 0) {
        const byId = new Map(effectiveLocalTracks.map((t) => [t.id, t]));
        if (snap.playbackState.lastTrackId && byId.has(snap.playbackState.lastTrackId)) {
          const restored = byId.get(snap.playbackState.lastTrackId)!;
          activeLocalIdRef.current = restored.id;
          setActiveLocalTrackId(restored.id);
          setCurrentTrack(toSpotifyShape(restored));
          setDurationMs(restored.durationMs || 0);
          setProgressMs(Math.min(restored.durationMs || snap.playbackState.lastPositionMs, snap.playbackState.lastPositionMs));
        }
        if (snap.playbackState.queueTrackIds.length > 0 && queueRef.current.length === 0) {
          const restoredQueue = snap.playbackState.queueTrackIds
            .map((id) => byId.get(id))
            .filter((t): t is LocalAudioTrack => Boolean(t));
          if (restoredQueue.length > 0) {
            setQueueSync(restoredQueue);
          }
        }
      }

      const savedTracksCount = trackPlan.toCreate.length + trackPlan.toUpdate.length;
      const savedPlaylistsCount = playlistPlan.toCreate.length + playlistPlan.toUpdate.length;
      const savedEditsCount = editPlan.toCreate.length + editPlan.toUpdate.length;

      // 6d) Flush current playback state (track, position & queue) when active
      let savedPlayback = false;
      if (activeLocalIdRef.current || queueRef.current.length > 0) {
        savedPlayback = await saveCloudPlaybackState({
          lastTrackId: activeLocalIdRef.current,
          lastPositionMs: getPlaybackProgressMs(),
          queueTrackIds: queueRef.current.map((t) => t.id),
        });
      }

      // 7) Persist manifest for instant recognition of synced state
      saveSyncManifest(
        activeCloudUser.uid,
        buildSyncManifest(
          {
            language: prefs.language,
            compactRows: prefs.compactRows,
            crossfadeSeconds: crossfadeRef.current,
          },
          effectiveLocalTracks,
          mergedPlResult.playlists
        )
      );
      lastAutoSyncAtRef.current = { uid: activeCloudUser.uid, at: Date.now() };
      markSyncedNow();

      const alreadySynced =
        savedTracksCount === 0 &&
        savedPlaylistsCount === 0 &&
        savedEditsCount === 0 &&
        !savedPlayback;
      const result: CloudSaveResult = {
        ok: true,
        savedTracks: savedTracksCount,
        savedPlaylists: savedPlaylistsCount,
        savedEdits: savedEditsCount,
        savedProfile: false,
        savedPlayback,
        alreadySynced,
      };
      if (opts?.force) {
        notify(formatCloudSaveSummary(result, prefs.language), 'success');
      }
      return result;
    } catch (err) {
      const quotaErr = isFirestoreQuotaError(err);
      const rawMessage = err instanceof Error ? err.message : String(err || '');
      const result: CloudSaveResult = {
        ok: false,
        savedTracks: 0,
        savedPlaylists: 0,
        savedEdits: 0,
        savedProfile: false,
        savedPlayback: false,
        alreadySynced: false,
        isQuotaError: quotaErr,
        error: quotaErr
          ? undefined
          : prefs.language === 'es'
            ? 'No se pudieron guardar los datos en Firestore. Revisa tu conexión y vuelve a intentarlo.'
            : 'Could not save data to Firestore. Check your connection and try again.',
      };
      const displayMsg = formatCloudSaveSummary(result, prefs.language);
      setCloudErrorMessage(displayMsg);
      if (opts?.force || quotaErr) {
        notify(displayMsg, 'error');
      } else if (rawMessage) {
        console.error('Cloud sync error:', rawMessage);
      }
      return result;
    } finally {
      syncInFlightRef.current = false;
    }
  }, [markSyncedNow, notify, prefs.compactRows, prefs.language, pullCloudSnapshot, setCloudErrorMessage, setQueueSync, toSpotifyShape]);

  const restorePortableData = useCallback(
    async (backup: PortableDataBackup) => {
      // 1) Crossfade preference
      setCrossfadeSecondsState(backup.prefs.crossfadeSeconds);
      try {
        localStorage.setItem(CROSSFADE_KEY, String(backup.prefs.crossfadeSeconds));
      } catch {
        // ignore storage errors
      }

      // 2) Playlists (idempotent merge)
      const plResult = mergeLocalPlaylistsForRestore(
        localPlaylistsRef.current,
        backup.localPlaylists
      );
      setLocalPlaylists(plResult.playlists);

      // 3) History (deduped newest-first)
      const mergedHistory = mergeLocalHistoryEntries(
        localHistoryRef.current,
        backup.localHistory
      );
      const historyAdded = mergedHistory.added;
      localHistoryRef.current = mergedHistory.history;
      setLocalHistory(mergedHistory.history);

      // 4) Matching local track metadata (never destroys binary audio blobs)
      let tracksUpdated = 0;
      if (backup.localTracksMeta.length > 0 && localTracksRef.current.length > 0) {
        const metaById = new Map(backup.localTracksMeta.map((m) => [m.id, m]));
        const updates: Array<Promise<LocalAudioTrack | null>> = [];
        for (const track of localTracksRef.current) {
          const incoming = metaById.get(track.id);
          if (!incoming) continue;
          const patch: Partial<LocalAudioTrack> = {
            name: incoming.name,
            artist: incoming.artist,
            liked: incoming.liked,
            ...(incoming.album ? { album: incoming.album } : {}),
            ...(incoming.genre ? { genre: incoming.genre } : {}),
            ...(incoming.tags ? { tags: incoming.tags } : {}),
            ...(incoming.artistImageUrl ? { artistImageUrl: incoming.artistImageUrl } : {}),
          };
          updates.push(updateLocalAudioMeta(track.id, patch));
        }
        if (updates.length > 0) {
          const results = await Promise.all(updates);
          const updatedMap = new Map<string, LocalAudioTrack>();
          for (const item of results) {
            if (item) {
              updatedMap.set(item.id, item);
              tracksUpdated += 1;
            }
          }
          if (updatedMap.size > 0) {
            setLocalTracks((prev) => prev.map((t) => updatedMap.get(t.id) || t));
          }
        }
      }

      // 5) AutoMix edits
      const editsRestored = Object.keys(backup.automixEdits).length;
      if (editsRestored > 0) {
        const mergedEdits = {
          ...collectAllStoredTrackEdits(),
          ...backup.automixEdits,
        };
        saveRemoteTrackEditsBaseline(mergedEdits);
        scheduleCloudAutomixEditsSync(mergedEdits);
      }

      // 6) Artist profiles & photo URLs
      const profileMerge = mergeCustomArtistProfilesFromCloud(backup.artistProfiles);
      const photosChanged = mergeSavedArtistsPhotoMap(backup.artistPhotoMap);
      const profilesUpdated = profileMerge.added + profileMerge.updated + (photosChanged ? 1 : 0);

      // 7) Push merged data to cloud if signed in
      if (cloudUserRef.current) {
        void syncWithCloud({ force: false });
      }

      return {
        playlistsAdded: plResult.added,
        playlistsUpdated: plResult.updated,
        tracksUpdated,
        historyAdded,
        editsRestored,
        profilesUpdated,
      };
    },
    [syncWithCloud]
  );

  // Debounced cloud backup of last track, position & queue (zero redundant writes)
  useEffect(() => {
    if (!cloudUser?.uid || !localTracksReady) return;
    if (!activeLocalTrackId && queue.length === 0) return;
    const timer = window.setTimeout(() => {
      if (!cloudUserRef.current) return;
      void saveCloudPlaybackState({
        lastTrackId: activeLocalIdRef.current,
        lastPositionMs: getPlaybackProgressMs(),
        queueTrackIds: queueRef.current.map((t) => t.id),
      }).catch(() => {});
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [activeLocalTrackId, cloudUser?.uid, localTracksReady, queue]);

  // Auto-sync once when Google user signs in AND local IndexedDB hydration finishes
  const lastSyncedUidRef = useRef<string | null>(null);
  useEffect(() => {
    if (!cloudUser?.uid || !cloudUser.emailVerified || !isAllowedEmail(cloudUser.email)) {
      lastSyncedUidRef.current = null;
      lastAutoSyncAtRef.current = null;
      return;
    }
    if (!localTracksReady) return;
    if (lastSyncedUidRef.current === cloudUser.uid) return;
    lastSyncedUidRef.current = cloudUser.uid;
    void syncWithCloud();
  }, [cloudUser?.email, cloudUser?.emailVerified, cloudUser?.uid, localTracksReady, syncWithCloud]);

  const uploadLocalAudio = useCallback(
    async (
      files: FileList | File[],
      options?: {
        artistOverride?: string;
        sortByArtistAndOrder?: boolean;
        onProgress?: (progress: ArtistUploadProgress) => void;
      }
    ): Promise<{ savedArtists: string[]; savedCount: number; skippedDuplicates: number }> => {
      const list = Array.from(files).filter((f) => isAudioFileLike(f));
      if (list.length === 0) {
        notify(
          prefs.language === 'es'
            ? 'Selecciona archivos de audio válidos (MP3, WAV, M4A, OGG, FLAC, AAC).'
            : 'Please select valid audio files (MP3, WAV, M4A, OGG, FLAC, AAC).',
          'warning'
        );
        return { savedArtists: [], savedCount: 0, skippedDuplicates: 0 };
      }
      try {
        localStorage.removeItem(SKIP_AUTO_PULL_FLAG);
      } catch {
        // ignore
      }

      const saved: LocalAudioTrack[] = [];
      const savedArtistNames = new Set<string>();
      let skippedDuplicates = 0;
      const existing = localTracksRef.current;
      const useOrderedGroups = Boolean(options?.sortByArtistAndOrder || options?.artistOverride?.trim());

      if (useOrderedGroups) {
        const groups = groupAndSortFilesByArtist(list, {
          artistOverride: options?.artistOverride,
          locale: prefs.language === 'es' ? 'es' : 'en',
        });
        const totalFiles = groups.reduce((sum, g) => sum + g.files.length, 0);
        const baseMs = Date.now();
        let completedFiles = 0;
        let completedArtists = 0;
        let seq = 0;

        for (const group of groups) {
          const groupSaved: LocalAudioTrack[] = [];
          const resolvedArtistOverride =
            options?.artistOverride?.trim() ||
            (group.artist.toLowerCase() !== 'archivo local' ? group.artist : undefined);

          for (const file of group.files) {
            options?.onProgress?.({
              totalArtists: groups.length,
              completedArtists,
              currentArtist: group.artist,
              totalFiles,
              completedFiles,
              currentFile: file.name,
            });

            const isDuplicate =
              existing.some((item) => item.fileName === file.name && item.sizeBytes === file.size) ||
              saved.some((item) => item.fileName === file.name && item.sizeBytes === file.size);

            if (isDuplicate) {
              skippedDuplicates += 1;
              completedFiles += 1;
              continue;
            }

            try {
              const orderedAddedAt = new Date(baseMs + seq * 10).toISOString();
              seq += 1;
              const item = await saveLocalAudio(file, {
                artistOverride: resolvedArtistOverride,
                addedAt: orderedAddedAt,
              });
              saved.push(item);
              groupSaved.push(item);
              if (item.artist.trim()) savedArtistNames.add(item.artist.trim());
              if (cloudUserRef.current) {
                upsertCloudLocalTrackMeta(item, false).catch(() => {});
              }
            } catch (err) {
              notify(
                err instanceof Error
                  ? err.message
                  : prefs.language === 'es'
                  ? `No se pudo guardar "${file.name}".`
                  : `Could not save "${file.name}".`,
                'error'
              );
            }
            completedFiles += 1;
          }

          if (groupSaved.length > 0) {
            setLocalTracks((prev) => [...prev, ...groupSaved]);
            setVerifiedLocalIds((prev) => {
              const next = new Set(prev);
              for (const item of groupSaved) next.add(item.id);
              return next;
            });
          }

          completedArtists += 1;
          options?.onProgress?.({
            totalArtists: groups.length,
            completedArtists,
            currentArtist: group.artist,
            totalFiles,
            completedFiles,
            currentFile: '',
          });
        }
      } else {
        for (const file of list) {
          const isDuplicate = existing.some(
            (item) => item.fileName === file.name && item.sizeBytes === file.size
          );
          if (isDuplicate) {
            skippedDuplicates += 1;
            continue;
          }
          try {
            const item = await saveLocalAudio(file);
            saved.push(item);
            if (item.artist.trim()) savedArtistNames.add(item.artist.trim());
            if (cloudUserRef.current) {
              upsertCloudLocalTrackMeta(item, false).catch(() => {});
            }
          } catch (err) {
            notify(
              err instanceof Error
                ? err.message
                : prefs.language === 'es'
                ? `No se pudo guardar "${file.name}".`
                : `Could not save "${file.name}".`,
              'error'
            );
          }
        }

        if (saved.length > 0) {
          setLocalTracks((prev) => [...[...saved].reverse(), ...prev]);
          setVerifiedLocalIds((prev) => {
            const next = new Set(prev);
            for (const item of saved) next.add(item.id);
            return next;
          });
        }
      }

      if (saved.length > 0) {
        const persisted = await isStoragePersisted();
        setStoragePersisted(persisted);
        const artistCount = savedArtistNames.size;
        notify(
          prefs.language === 'es'
            ? useOrderedGroups
              ? `Subidas ${saved.length} canciones en orden (${artistCount} ${artistCount === 1 ? 'artista' : 'artistas'}).`
              : saved.length === 1
              ? `Audio guardado en este dispositivo: "${saved[0].name}".`
              : `${saved.length} audios guardados en este dispositivo.`
            : useOrderedGroups
            ? `Uploaded ${saved.length} songs in order (${artistCount} ${artistCount === 1 ? 'artist' : 'artists'}).`
            : saved.length === 1
            ? `Saved on this device: "${saved[0].name}".`
            : `${saved.length} audio files saved on this device.`,
          'success'
        );
      } else if (skippedDuplicates > 0) {
        notify(
          prefs.language === 'es'
            ? skippedDuplicates === 1
              ? 'Esta canción ya está guardada en este dispositivo.'
              : `${skippedDuplicates} canciones ya estaban guardadas en este dispositivo.`
            : skippedDuplicates === 1
            ? 'This song is already saved on this device.'
            : `${skippedDuplicates} songs are already saved on this device.`,
          'info'
        );
      }

      return {
        savedArtists: Array.from(savedArtistNames),
        savedCount: saved.length,
        skippedDuplicates,
      };
    },
    [notify, prefs.language]
  );

  const toggleLikeLocalTrack = useCallback(
    async (id: string) => {
      const target = localTracksRef.current.find((item) => item.id === id);
      if (!target) return;
      const nextLiked = !target.liked;
      const updated = await updateLocalAudioMeta(id, { liked: nextLiked });
      if (updated) {
        setLocalTracks((prev) => prev.map((item) => (item.id === id ? updated : item)));
        if (cloudUserRef.current) {
          upsertCloudLocalTrackMeta(updated, nextLiked).catch(() => {});
        }
        notify(
          prefs.language === 'es'
            ? nextLiked
              ? 'Añadida a Canciones favoritas.'
              : 'Quitada de Canciones favoritas.'
            : nextLiked
            ? 'Added to Liked Songs.'
            : 'Removed from Liked Songs.',
          'success'
        );
      }
    },
    [notify, prefs.language]
  );

  const createLocalPlaylist = useCallback(
    async (
      name: string,
      description?: string,
      initialTrackId?: string
    ): Promise<LocalPlaylist | null> => {
      const cleanName = name.trim();
      if (!cleanName) return null;
      const now = new Date().toISOString();
      const playlist: LocalPlaylist = {
        id: `lpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName.slice(0, 120),
        description: description?.trim().slice(0, 300) || undefined,
        trackIds: initialTrackId ? [initialTrackId] : [],
        createdAt: now,
        updatedAt: now,
      };
      try {
        localStorage.removeItem(SKIP_AUTO_PULL_FLAG);
      } catch {
        // ignore
      }
      setLocalPlaylists((prev) => [playlist, ...prev]);
      if (cloudUserRef.current) {
        upsertCloudLocalPlaylist(playlist).catch(() => {});
      }
      notify(
        prefs.language === 'es'
          ? `Playlist local "${playlist.name}" creada.`
          : `Local playlist "${playlist.name}" created.`,
        'success'
      );
      return playlist;
    },
    [notify, prefs.language]
  );

  const saveNamedLocalPlaylist = useCallback(
    async (
      name: string,
      description: string | undefined,
      trackIds: string[]
    ): Promise<LocalPlaylist | null> => {
      const cleanName = name.trim();
      if (!cleanName) return null;
      const uniqueIds = Array.from(new Set(trackIds.filter(Boolean))).slice(0, 100);
      const now = new Date().toISOString();
      const targetKey = cleanName.toLowerCase();
      let result: LocalPlaylist | null = null;
      let existed = false;

      setLocalPlaylists((prev) => {
        const match = prev.find((pl) => pl.name.trim().toLowerCase() === targetKey);
        if (match) {
          existed = true;
          result = {
            ...match,
            name: cleanName.slice(0, 120),
            description: description?.trim().slice(0, 300) || undefined,
            trackIds: uniqueIds,
            updatedAt: now,
          };
          return [result, ...prev.filter((pl) => pl.id !== match.id)];
        }
        result = {
          id: `lpl_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          name: cleanName.slice(0, 120),
          description: description?.trim().slice(0, 300) || undefined,
          trackIds: uniqueIds,
          createdAt: now,
          updatedAt: now,
        };
        return [result, ...prev];
      });

      try {
        localStorage.removeItem(SKIP_AUTO_PULL_FLAG);
      } catch {
        // ignore
      }
      if (result && cloudUserRef.current) {
        upsertCloudLocalPlaylist(result).catch(() => {});
      }
      notify(
        existed
          ? prefs.language === 'es'
            ? `Carpeta "${cleanName}" actualizada (${uniqueIds.length} canciones únicas).`
            : `Folder "${cleanName}" updated (${uniqueIds.length} unique tracks).`
          : prefs.language === 'es'
          ? `Carpeta "${cleanName}" creada (${uniqueIds.length} canciones únicas).`
          : `Folder "${cleanName}" created (${uniqueIds.length} unique tracks).`,
        'success'
      );
      return result;
    },
    [notify, prefs.language]
  );

  const deleteLocalPlaylist = useCallback(
    async (id: string) => {
      setLocalPlaylists((prev) => prev.filter((item) => item.id !== id));
      if (cloudUserRef.current) {
        deleteCloudLocalPlaylist(id).catch(() => {});
      }
      notify(
        prefs.language === 'es' ? 'Playlist local eliminada.' : 'Local playlist deleted.',
        'info'
      );
    },
    [notify, prefs.language]
  );

  const addTrackToLocalPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      let updated: LocalPlaylist | null = null;
      let alreadyExisted = false;
      setLocalPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          if (pl.trackIds.includes(trackId)) {
            alreadyExisted = true;
            return pl;
          }
          updated = {
            ...pl,
            trackIds: [...pl.trackIds, trackId].slice(0, 100),
            updatedAt: new Date().toISOString(),
          };
          return updated;
        })
      );
      if (alreadyExisted) {
        notify(
          prefs.language === 'es'
            ? 'Esta canción ya está en esa playlist.'
            : 'This track is already in that playlist.',
          'info'
        );
        return;
      }
      if (updated && cloudUserRef.current) {
        upsertCloudLocalPlaylist(updated).catch(() => {});
      }
      notify(
        prefs.language === 'es' ? 'Canción añadida a la playlist local.' : 'Track added to local playlist.',
        'success'
      );
    },
    [notify, prefs.language]
  );

  const updateLocalPlaylist = useCallback(
    async (id: string, patch: { name?: string; description?: string }) => {
      let updated: LocalPlaylist | null = null;
      setLocalPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== id) return pl;
          const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 120) || pl.name : pl.name;
          const nextDesc =
            patch.description !== undefined
              ? patch.description.trim().slice(0, 300) || undefined
              : pl.description;
          updated = {
            ...pl,
            name: nextName,
            description: nextDesc,
            updatedAt: new Date().toISOString(),
          };
          return updated;
        })
      );
      if (updated && cloudUserRef.current) {
        upsertCloudLocalPlaylist(updated).catch(() => {});
      }
      notify(
        prefs.language === 'es' ? 'Playlist actualizada.' : 'Playlist updated.',
        'success'
      );
    },
    [notify, prefs.language]
  );

  const reorderLocalPlaylistTracks = useCallback((playlistId: string, fromIndex: number, toIndex: number) => {
    let updated: LocalPlaylist | null = null;
    setLocalPlaylists((prev) =>
      prev.map((pl) => {
        if (pl.id !== playlistId) return pl;
        if (
          fromIndex < 0 ||
          toIndex < 0 ||
          fromIndex >= pl.trackIds.length ||
          toIndex >= pl.trackIds.length ||
          fromIndex === toIndex
        ) {
          return pl;
        }
        const nextIds = [...pl.trackIds];
        const [moved] = nextIds.splice(fromIndex, 1);
        nextIds.splice(toIndex, 0, moved);
        updated = { ...pl, trackIds: nextIds, updatedAt: new Date().toISOString() };
        return updated;
      })
    );
    if (updated && cloudUserRef.current) {
      upsertCloudLocalPlaylist(updated).catch(() => {});
    }
  }, []);

  const sortLocalPlaylistHarmonically = useCallback(
    (playlistId: string) => {
      const target = localPlaylistsRef.current.find((p) => p.id === playlistId);
      if (!target || target.trackIds.length < 2) return;
      const trackMap = new Map(localTracksRef.current.map((t) => [t.id, t]));
      const tracks = target.trackIds
        .map((id) => trackMap.get(id))
        .filter((t): t is LocalAudioTrack => Boolean(t));
      const missingIds = target.trackIds.filter((id) => !trackMap.has(id));
      const ordered = sortTracksHarmonically(tracks, tracks[0]?.id, getCachedTrackAnalysis);
      const nextIds = [...ordered.map((t) => t.id), ...missingIds];
      const updated: LocalPlaylist = {
        ...target,
        trackIds: nextIds,
        updatedAt: new Date().toISOString(),
      };
      setLocalPlaylists((prev) => prev.map((pl) => (pl.id === playlistId ? updated : pl)));
      if (cloudUserRef.current) {
        upsertCloudLocalPlaylist(updated).catch(() => {});
      }
      notify(
        prefs.language === 'es'
          ? 'Playlist ordenada por armonía, BPM y ánimo.'
          : 'Playlist sorted by harmony, BPM, and mood.',
        'success'
      );
    },
    [notify, prefs.language]
  );

  const removeTrackFromLocalPlaylist = useCallback(
    async (playlistId: string, trackId: string) => {
      let updated: LocalPlaylist | null = null;
      setLocalPlaylists((prev) =>
        prev.map((pl) => {
          if (pl.id !== playlistId) return pl;
          updated = {
            ...pl,
            trackIds: pl.trackIds.filter((id) => id !== trackId),
            updatedAt: new Date().toISOString(),
          };
          return updated;
        })
      );
      if (updated && cloudUserRef.current) {
        upsertCloudLocalPlaylist(updated).catch(() => {});
      }
    },
    []
  );

  const playLocalPlaylist = useCallback(
    async (playlist: LocalPlaylist, startTrackId?: string) => {
      const map = new Map(localTracksRef.current.map((t) => [t.id, t]));
      const tracks = playlist.trackIds
        .map((id) => map.get(id))
        .filter((t): t is LocalAudioTrack => Boolean(t));
      if (tracks.length === 0) {
        notify(
          prefs.language === 'es'
            ? 'Esta playlist local aún no tiene audios en este dispositivo.'
            : 'This local playlist has no tracks on this device yet.',
          'info'
        );
        return;
      }
      const startIndex = startTrackId
        ? Math.max(0, tracks.findIndex((t) => t.id === startTrackId))
        : 0;
      const first = tracks[startIndex];
      playbackOrderRef.current = tracks;
      setQueueSync(buildContinuousUpcomingQueue(tracks, first.id));
      await playLocalTrack(first);
    },
    [notify, playLocalTrack, prefs.language, setQueueSync]
  );

  const playLocalTracks = useCallback(
    async (tracks: LocalAudioTrack[], startTrackId?: string, startOffsetSec?: number) => {
      if (tracks.length === 0) return;
      const startIndex = startTrackId
        ? Math.max(0, tracks.findIndex((t) => t.id === startTrackId))
        : 0;
      const first = tracks[startIndex];
      playbackOrderRef.current = tracks;
      setQueueSync(buildContinuousUpcomingQueue(tracks, first.id));
      await playLocalTrack(
        first,
        startOffsetSec !== undefined ? { startOffsetSec } : undefined
      );
    },
    [playLocalTrack, setQueueSync]
  );

  const syncPlaybackOrder = useCallback(
    (tracks: LocalAudioTrack[]) => {
      playbackOrderRef.current = tracks;
      const currentId = activeLocalIdRef.current;
      if (!currentId || !tracks.some((t) => t.id === currentId)) return;
      const nextQueue = buildContinuousUpcomingQueue(tracks, currentId);
      const prev = queueRef.current;
      if (
        prev.length === nextQueue.length &&
        prev.every((item, idx) => item === nextQueue[idx])
      ) {
        return;
      }
      setQueueSync(nextQueue);
    },
    [setQueueSync]
  );

  const requestAutoAdvance = useCallback(
    (
      fromTrackId: string,
      opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number; forceMix?: boolean }
    ) => {
      if (!fromTrackId || activeLocalIdRef.current !== fromTrackId) return;
      advanceToNextSeamlessRef.current(fromTrackId, false, opts);
    },
    []
  );

  const triggerManualTransition = useCallback(
    (opts?: { startOffsetSec?: number; crossfadeOverrideSec?: number }) => {
      const currentId = activeLocalIdRef.current;
      if (!currentId) return;
      advanceToNextSeamlessRef.current(currentId, true, {
        startOffsetSec: opts?.startOffsetSec ?? 0,
        crossfadeOverrideSec: opts?.crossfadeOverrideSec ?? Math.max(2, crossfadeRef.current || 4),
        forceMix: true,
      });
    },
    []
  );

  const clearLocalHistory = useCallback(() => {
    setLocalHistory([]);
    if (cloudUserRef.current) {
      clearCloudHistory().catch(() => {});
    }
    notify(
      prefs.language === 'es' ? 'Historial local limpiado.' : 'Local history cleared.',
      'info'
    );
  }, [notify, prefs.language]);

  const clearAllMusic = useCallback(
    async (opts?: { includeCloud?: boolean; silent?: boolean }) => {
      cancelTransition();
      for (const key of ['A', 'B'] as const) {
        const deck = key === 'A' ? deckARef.current : deckBRef.current;
        if (deck) {
          deck.pause();
          deck.src = '';
        }
        const oldUrl = deckUrlRef.current[key];
        if (oldUrl) {
          URL.revokeObjectURL(oldUrl);
          deckUrlRef.current[key] = null;
        }
        deckTrackIdRef.current[key] = null;
      }
      autoAdvancingForIdRef.current = null;
      inFlightTrackIdRef.current = null;
      playRequestSeqRef.current += 1;
      skipAttemptCountRef.current = 0;
      playbackOrderRef.current = [];
      activeLocalIdRef.current = null;
      setActiveLocalTrackId(null);
      setCurrentTrack(null);
      setCurrentBpm(null);
      setCurrentAnalysis(null);
      setIsPlaying(false);
      setProgressMs(0);
      setDurationMs(0);
      setQueueSync([]);
      setLocalTracks([]);
      setLocalPlaylists([]);
      setLocalHistory([]);
      setVerifiedLocalIds(new Set());
      setAnalysisVersion((v) => v + 1);
      clearAllTrackAnalysisCache();
      clearWaveformCache();
      clearOfflineSnapshots();
      clearMusicLocalStorageKeys();
      try {
        localStorage.setItem(EMPTY_INTERFACE_FLAG, '1');
        localStorage.setItem(SKIP_AUTO_PULL_FLAG, '1');
        clearSyncManifest();
      } catch {
        // ignore
      }
      await clearAllLocalAudio().catch(() => {});
      if (opts?.includeCloud && cloudUserRef.current) {
        await clearCloudLibrary().catch(() => {});
      }
      if (!opts?.silent) {
        notify(
          prefs.language === 'es'
            ? opts?.includeCloud && cloudUserRef.current
              ? 'Toda la música, playlists, historial y respaldo en la nube fueron vaciados.'
              : 'Toda la interfaz y la biblioteca de música fueron vaciadas.'
            : opts?.includeCloud && cloudUserRef.current
            ? 'All music, playlists, history, and cloud backup have been cleared.'
            : 'All music and library data have been cleared.',
          'success'
        );
      }
    },
    [cancelTransition, clearOfflineSnapshots, notify, prefs.language]
  );

  const addToQueue = useCallback(
    (track: LocalAudioTrack) => {
      setQueue((prev) => [...prev, track]);
      notify(
        prefs.language === 'es'
          ? `"${track.name}" añadida a la cola.`
          : `"${track.name}" added to queue.`,
        'success'
      );
    },
    [notify, prefs.language]
  );

  const playNextInQueue = useCallback(
    (track: LocalAudioTrack) => {
      setQueue((prev) => [track, ...prev]);
      notify(
        prefs.language === 'es'
          ? `"${track.name}" sonará a continuación.`
          : `"${track.name}" queued to play next.`,
        'success'
      );
    },
    [notify, prefs.language]
  );

  const moveQueueItem = useCallback((fromIndex: number, toIndex: number) => {
    setQueue((prev) => {
      if (
        fromIndex < 0 ||
        toIndex < 0 ||
        fromIndex >= prev.length ||
        toIndex >= prev.length ||
        fromIndex === toIndex
      ) {
        return prev;
      }
      const next = [...prev];
      const [moved] = next.splice(fromIndex, 1);
      next.splice(toIndex, 0, moved);
      return next;
    });
  }, []);

  const queueSimilarTracks = useCallback(
    (
      trackId: string,
      opts?: { limit?: number; moodFilter?: MoodId | 'all'; criteria?: Partial<ComparisonCriteria> }
    ): number => {
      const pool = localTracksRef.current;
      const target = pool.find((t) => t.id === trackId);
      if (!target) return 0;
      const existingIds = new Set(queueRef.current.map((t) => t.id));
      existingIds.add(target.id);
      const candidates = pool.filter((t) => !existingIds.has(t.id));
      const matches = findSimilarTracks(target, candidates, {
        limit: opts?.limit ?? 6,
        moodFilter: opts?.moodFilter ?? 'all',
        criteria: opts?.criteria,
        getAnalysis: getCachedTrackAnalysis,
      });
      if (matches.length === 0) {
        notify(
          prefs.language === 'es'
            ? 'No hay canciones similares disponibles fuera de la cola.'
            : 'No similar tracks available outside the queue.',
          'info'
        );
        return 0;
      }
      const tracksToAdd = matches.map((m) => m.trackB);
      setQueue((prev) => [...prev, ...tracksToAdd]);
      notify(
        prefs.language === 'es'
          ? `${tracksToAdd.length} canciones similares añadidas a la cola.`
          : `${tracksToAdd.length} similar tracks added to queue.`,
        'success'
      );
      return tracksToAdd.length;
    },
    [notify, prefs.language]
  );

  const sortQueueHarmonically = useCallback(() => {
    const activeId = activeLocalIdRef.current;
    const currentQ = queueRef.current;
    if (currentQ.length < 2) return;
    const anchor = activeId ? localTracksRef.current.find((t) => t.id === activeId) : undefined;
    const orderedWithAnchor = anchor
      ? sortTracksHarmonically([anchor, ...currentQ], anchor.id, getCachedTrackAnalysis).slice(1)
      : sortTracksHarmonically(currentQ, currentQ[0]?.id, getCachedTrackAnalysis);
    setQueue(orderedWithAnchor);
    notify(
      prefs.language === 'es'
        ? 'Cola ordenada por armonía Camelot, BPM y ánimo.'
        : 'Queue ordered by Camelot harmony, BPM, and mood.',
      'success'
    );
  }, [notify, prefs.language]);

  const removeFromQueue = useCallback((index: number) => {
    setQueue((prev) => prev.filter((_, i) => i !== index));
  }, []);

  const clearQueue = useCallback(() => {
    setQueue([]);
  }, []);

  const saveLocalLibraryToDevice = useCallback(async () => {
    try {
      const persisted = await requestPersistentStorage();
      setStoragePersisted(persisted);
      const current = localTracksRef.current;
      const { verifiedIds, missingIds } = await verifyLocalAudioBlobs(current);
      setVerifiedLocalIds(new Set(verifiedIds));

      if (current.length === 0) {
        notify(
          prefs.language === 'es'
            ? persisted
              ? 'Almacenamiento fijo activado. Los audios que subas quedarán guardados en este dispositivo.'
              : 'No hay canciones subidas todavía para guardar.'
            : persisted
            ? 'Persistent storage enabled. Uploaded audio will stay saved on this device.'
            : 'No uploaded tracks yet to save.',
          persisted ? 'success' : 'info'
        );
        return;
      }

      if (missingIds.length > 0) {
        notify(
          prefs.language === 'es'
            ? `Guardadas ${verifiedIds.length} canciones. ${missingIds.length} necesitan volver a subirse.`
            : `${verifiedIds.length} songs saved. ${missingIds.length} need to be uploaded again.`,
          'warning'
        );
        return;
      }

      notify(
        prefs.language === 'es'
          ? persisted
            ? `Listo: ${verifiedIds.length} ${verifiedIds.length === 1 ? 'canción guardada' : 'canciones guardadas'} de forma persistente en este dispositivo.`
            : `Listo: ${verifiedIds.length} ${verifiedIds.length === 1 ? 'canción verificada y guardada' : 'canciones verificadas y guardadas'} en este navegador.`
          : persisted
          ? `Done: ${verifiedIds.length} ${verifiedIds.length === 1 ? 'song' : 'songs'} persistently saved on this device.`
          : `Done: ${verifiedIds.length} ${verifiedIds.length === 1 ? 'song' : 'songs'} verified and saved in this browser.`,
        'success'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo confirmar el guardado local.', 'error');
    }
  }, [notify, prefs.language]);

  const downloadLocalTrack = useCallback(
    async (track: LocalAudioTrack) => {
      try {
        const blob = await getLocalAudioBlob(track.id);
        if (!blob) {
          notify(
            prefs.language === 'es'
              ? 'No se encontró el archivo de audio para descargar.'
              : 'Audio file not found for download.',
            'error'
          );
          return;
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = track.fileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo descargar el audio.', 'error');
      }
    },
    [notify, prefs.language]
  );

  const updateLocalTrackMeta = useCallback(
    async (
      id: string,
      patch: Partial<
        Pick<
          LocalAudioTrack,
          | 'name'
          | 'artist'
          | 'album'
          | 'genre'
          | 'bpm'
          | 'musicalKey'
          | 'camelot'
          | 'energy'
          | 'valence'
          | 'rhythmScore'
          | 'mood'
          | 'lyrics'
          | 'tags'
          | 'artistImageUrl'
        >
      >
    ) => {
      try {
        const normalizedPatch = { ...patch };
        if (patch.musicalKey !== undefined && patch.camelot === undefined) {
          const parsed = parseMusicalKey(patch.musicalKey);
          if (parsed) {
            normalizedPatch.musicalKey = parsed.key;
            normalizedPatch.camelot = parsed.camelot;
          }
        }
        const updated = await updateLocalAudioMeta(id, normalizedPatch);
        if (!updated) return;
        setLocalTracks((prev) => prev.map((item) => (item.id === id ? updated : item)));
        if (cloudUserRef.current) {
          upsertCloudLocalTrackMeta(updated, Boolean(updated.liked)).catch(() => {});
        }
        if (activeLocalIdRef.current === id) {
          setCurrentTrack(toSpotifyShape(updated));
          if (updated.bpm) setCurrentBpm(updated.bpm);
        }
        notify(prefs.language === 'es' ? 'Etiquetas actualizadas.' : 'Tags updated.', 'success');
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'No se pudieron actualizar las etiquetas.',
          'error'
        );
      }
    },
    [notify, prefs.language, toSpotifyShape]
  );

  const getTrackAnalysis = useCallback((trackId: string): TrackAudioAnalysis | null => {
    return getCachedTrackAnalysis(trackId);
  }, []);

  const analyzeSingleLocalTrack = useCallback(
    async (
      trackId: string,
      opts?: { force?: boolean; silent?: boolean }
    ): Promise<TrackAudioAnalysis | null> => {
      const target = localTracksRef.current.find((t) => t.id === trackId);
      if (!target) return null;
      const blob = await getLocalAudioBlob(trackId);
      if (!blob) return null;
      if (opts?.force) clearTrackAnalysisCache(trackId);
      const res = await analyzeTrackAudio(trackId, blob, { force: opts?.force });
      setAnalysisVersion((v) => v + 1);

      const patch: Partial<LocalAudioTrack> = {};
      if (res.bpm && (opts?.force || !target.bpm)) patch.bpm = res.bpm;
      if (res.musicalKey && (opts?.force || !target.musicalKey)) patch.musicalKey = res.musicalKey;
      if (res.camelot && (opts?.force || !target.camelot)) patch.camelot = res.camelot;
      if (typeof res.energy === 'number' && (opts?.force || target.energy === undefined)) patch.energy = res.energy;
      if (typeof res.valence === 'number' && (opts?.force || target.valence === undefined)) patch.valence = res.valence;
      if (typeof res.rhythmScore === 'number' && (opts?.force || target.rhythmScore === undefined)) patch.rhythmScore = res.rhythmScore;
      if (res.suggestedMood && (opts?.force || !target.mood)) patch.mood = res.suggestedMood;

      if (Object.keys(patch).length > 0) {
        const updated = await updateLocalAudioMeta(trackId, patch);
        if (updated) {
          setLocalTracks((prev) => prev.map((it) => (it.id === trackId ? updated : it)));
        }
      }
      if (activeLocalIdRef.current === trackId) {
        setCurrentAnalysis(res);
        if (res.bpm) setCurrentBpm(res.bpm);
      }
      if (!opts?.silent) {
        notify(
          prefs.language === 'es'
            ? `Análisis completo: ${res.bpm ?? '–'} BPM · ${res.camelot || '–'}`
            : `Analysis done: ${res.bpm ?? '–'} BPM · ${res.camelot || '–'}`,
          'success'
        );
      }
      return res;
    },
    [notify, prefs.language]
  );

  const analyzeAllLocalTracks = useCallback(
    async (opts?: {
      force?: boolean;
      onProgress?: (done: number, total: number, trackName: string) => void;
    }): Promise<number> => {
      const tracks = [...localTracksRef.current];
      if (tracks.length === 0) return 0;
      let done = 0;
      let analyzedCount = 0;
      for (const track of tracks) {
        opts?.onProgress?.(done, tracks.length, track.name);
        try {
          const res = await analyzeSingleLocalTrack(track.id, { force: opts?.force, silent: true });
          if (res?.analyzed) analyzedCount += 1;
        } catch {
          // skip unreadable audio
        }
        done += 1;
        opts?.onProgress?.(done, tracks.length, track.name);
      }
      notify(
        prefs.language === 'es'
          ? `Biblioteca analizada: ${analyzedCount} de ${tracks.length} canciones (BPM, tonalidad, ritmo y ánimo).`
          : `Library analyzed: ${analyzedCount} of ${tracks.length} tracks (BPM, key, rhythm, and mood).`,
        analyzedCount > 0 ? 'success' : 'info'
      );
      return analyzedCount;
    },
    [analyzeSingleLocalTrack, notify, prefs.language]
  );

  const fetchAndSaveLyricsForTrack = useCallback(
    async (trackId: string, opts?: { silent?: boolean }): Promise<string | null> => {
      const track = localTracksRef.current.find((t) => t.id === trackId);
      if (!track) return null;
      try {
        const res = await fetch(
          `/api/lyrics?title=${encodeURIComponent(track.name)}&artist=${encodeURIComponent(
            track.artist === 'Archivo local' ? '' : track.artist
          )}`
        );
        const data = (await res.json()) as {
          found?: boolean;
          syncedLyrics?: string | null;
          plainLyrics?: string | null;
        };
        const rawText = (data.plainLyrics || data.syncedLyrics || '').trim();
        if (!data.found || !rawText) {
          if (!opts?.silent) {
            notify(
              prefs.language === 'es'
                ? `No se encontró letra para "${track.name}".`
                : `No lyrics found for "${track.name}".`,
              'info'
            );
          }
          return null;
        }
        const cleaned = rawText.replace(/\[\d{1,2}:\d{2}(?:\.\d{1,3})?\]\s*/g, '').trim().slice(0, 12000);
        const updated = await updateLocalAudioMeta(trackId, { lyrics: cleaned });
        if (updated) {
          setLocalTracks((prev) => prev.map((it) => (it.id === trackId ? updated : it)));
        }
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? `Letra guardada en "${track.name}".`
              : `Lyrics saved to "${track.name}".`,
            'success'
          );
        }
        return cleaned;
      } catch {
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? 'No se pudo buscar la letra ahora.'
              : 'Could not fetch lyrics right now.',
            'error'
          );
        }
        return null;
      }
    },
    [notify, prefs.language]
  );

  const setLocalArtistPhoto = useCallback(
    async (artistName: string, imageUrl: string | undefined, trackId?: string) => {
      const normalized = artistName.trim().toLowerCase();
      const targetIds = trackId
        ? [trackId]
        : localTracksRef.current
            .filter((item) => item.artist.trim().toLowerCase() === normalized)
            .map((item) => item.id);
      if (targetIds.length === 0) return;

      const idSet = new Set(targetIds);
      await updateArtistPhotoForMatchingTracks(targetIds, imageUrl);

      const updatedTracksForCloud: LocalAudioTrack[] = localTracksRef.current
        .filter((item) => idSet.has(item.id))
        .map((item) => {
          const next: LocalAudioTrack = { ...item };
          if (imageUrl) {
            next.artistImageUrl = imageUrl;
          } else {
            delete next.artistImageUrl;
          }
          return next;
        });

      setLocalTracks((prev) =>
        prev.map((item) => {
          if (!idSet.has(item.id)) return item;
          const next: LocalAudioTrack = { ...item };
          if (imageUrl) {
            next.artistImageUrl = imageUrl;
          } else {
            delete next.artistImageUrl;
          }
          return next;
        })
      );

      if (cloudUserRef.current) {
        for (const next of updatedTracksForCloud) {
          upsertCloudLocalTrackMeta(next, Boolean(next.liked)).catch(() => {});
        }
      }

      const activeId = activeLocalIdRef.current;
      if (activeId && idSet.has(activeId)) {
        const current = localTracksRef.current.find((item) => item.id === activeId);
        if (current) {
          const nextTrack: LocalAudioTrack = { ...current };
          if (imageUrl) nextTrack.artistImageUrl = imageUrl;
          else delete nextTrack.artistImageUrl;
          setCurrentTrack(toSpotifyShape(nextTrack));
        }
      }
    },
    [toSpotifyShape]
  );

  const fetchArtistPhoto = useCallback(
    async (
      artistName: string,
      opts?: { silent?: boolean; trackId?: string; force?: boolean }
    ): Promise<string | null> => {
      const trimmed = artistName.trim();
      const lower = trimmed.toLowerCase();
      if (!trimmed || lower === 'archivo local' || lower === 'local file') {
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? 'Primero escribe el nombre del artista para buscar su foto.'
              : 'Enter the artist name first to search for their photo.',
            'warning'
          );
        }
        return null;
      }

      try {
        const refreshParam = opts?.force ? '&refresh=1' : '';
        const res = await fetch(`/api/artist-photo?q=${encodeURIComponent(trimmed)}${refreshParam}`);
        const data = (await res.json()) as { found?: boolean; imageUrl?: string | null };
        if (data.found && data.imageUrl) {
          await setLocalArtistPhoto(trimmed, data.imageUrl, opts?.trackId);
          if (!opts?.silent) {
            notify(
              prefs.language === 'es'
                ? `Foto de "${trimmed}" aplicada.`
                : `Applied photo for "${trimmed}".`,
              'success'
            );
          }
          return data.imageUrl;
        }
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? `No se encontró foto pública para "${trimmed}". Puedes subir una manualmente.`
              : `No public photo found for "${trimmed}". You can upload one manually.`,
            'info'
          );
        }
        return null;
      } catch {
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? 'No se pudo buscar la foto del artista ahora.'
              : 'Could not search for artist photo right now.',
            'error'
          );
        }
        return null;
      }
    },
    [notify, prefs.language, setLocalArtistPhoto]
  );

  const fetchAllArtistPhotos = useCallback(
    async (opts?: { silent?: boolean; force?: boolean }) => {
      const current = localTracksRef.current;
      const targetArtists = Array.from(
        new Set(
          current
            .filter(
              (item) =>
                (opts?.force ? true : !item.artistImageUrl) &&
                item.artist.trim() &&
                item.artist.trim().toLowerCase() !== 'archivo local' &&
                item.artist.trim().toLowerCase() !== 'local file'
            )
            .map((item) => item.artist.trim())
        )
      );

      if (targetArtists.length === 0) {
        if (!opts?.silent) {
          notify(
            prefs.language === 'es'
              ? 'Edita el nombre del artista en tus canciones para actualizar sus perfiles.'
              : 'Add artist names to your songs to update their profiles.',
            'info'
          );
        }
        return;
      }

      let foundCount = 0;
      for (const artist of targetArtists) {
        const url = await fetchArtistPhoto(artist, { silent: true, force: opts?.force });
        if (url) foundCount += 1;
      }

      if (!opts?.silent) {
        notify(
          foundCount > 0
            ? prefs.language === 'es'
              ? `Perfiles actualizados para ${foundCount} ${foundCount === 1 ? 'artista' : 'artistas'}.`
              : `Updated profiles for ${foundCount} ${foundCount === 1 ? 'artist' : 'artists'}.`
            : prefs.language === 'es'
            ? 'No se encontraron fotos automáticas. Puedes subir una foto manualmente en cada artista.'
            : 'No automatic photos found. You can upload a photo manually on each artist.',
          foundCount > 0 ? 'success' : 'info'
        );
      }
    },
    [fetchArtistPhoto, notify, prefs.language]
  );

  const saveLocalTrackVisual = useCallback(
    async (trackId: string, file: File): Promise<'video' | 'image' | null> => {
      try {
        const visualType = await saveLocalVisual(trackId, file);
        setLocalTracks((prev) =>
          prev.map((item) => (item.id === trackId ? { ...item, visualType } : item))
        );
        notify(
          prefs.language === 'es'
            ? visualType === 'video'
              ? 'Video guardado para esta canción.'
              : 'Imagen 1080×1920 guardada para esta canción.'
            : visualType === 'video'
            ? 'Video saved for this song.'
            : '1080×1920 image saved for this song.',
          'success'
        );
        return visualType;
      } catch (err) {
        notify(
          err instanceof Error ? err.message : 'No se pudo guardar el video o imagen.',
          'error'
        );
        return null;
      }
    },
    [notify, prefs.language]
  );

  const removeLocalTrackVisual = useCallback(
    async (trackId: string) => {
      try {
        await deleteLocalVisual(trackId);
        setLocalTracks((prev) =>
          prev.map((item) => {
            if (item.id !== trackId) return item;
            const next: LocalAudioTrack = { ...item };
            delete next.visualType;
            return next;
          })
        );
        notify(
          prefs.language === 'es' ? 'Visual personalizado quitado.' : 'Custom visual removed.',
          'info'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo quitar el visual.', 'error');
      }
    },
    [notify, prefs.language]
  );

  const scanLocalAudioTags = useCallback(async () => {
    const current = localTracksRef.current;
    if (current.length === 0) return;
    let updatedCount = 0;
    const updatedMap = new Map<string, LocalAudioTrack>();

    for (const track of current) {
      try {
        const updated = await extractTagsFromStoredTrack(track);
        if (updated) {
          updatedMap.set(track.id, updated);
          updatedCount += 1;
          if (cloudUserRef.current) {
            upsertCloudLocalTrackMeta(updated, Boolean(updated.liked)).catch(() => {});
          }
        }
      } catch {
        // ignore unreadable files
      }
    }

    if (updatedCount > 0) {
      setLocalTracks((prev) => prev.map((item) => updatedMap.get(item.id) || item));
      const activeId = activeLocalIdRef.current;
      if (activeId && updatedMap.has(activeId)) {
        setCurrentTrack(toSpotifyShape(updatedMap.get(activeId)!));
      }
      notify(
        prefs.language === 'es'
          ? `Etiquetas detectadas en ${updatedCount} ${updatedCount === 1 ? 'canción' : 'canciones'}.`
          : `Detected tags in ${updatedCount} ${updatedCount === 1 ? 'song' : 'songs'}.`,
        'success'
      );
    } else {
      notify(
        prefs.language === 'es'
          ? 'No se encontraron etiquetas nuevas dentro de los archivos. Puedes editarlas manualmente.'
          : 'No new embedded tags found in your files. You can edit them manually.',
        'info'
      );
    }
  }, [notify, prefs.language, toSpotifyShape]);

  const removeLocalTrack = useCallback(
    async (id: string) => {
      try {
        await deleteLocalAudio(id);
        deleteCachedWaveform(id);
        setLocalTracks((prev) => prev.filter((item) => item.id !== id));
        setVerifiedLocalIds((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
        setQueue((prev) => prev.filter((item) => item.id !== id));
        const affectedPlaylists: LocalPlaylist[] = [];
        setLocalPlaylists((prev) =>
          prev.map((pl) => {
            if (!pl.trackIds.includes(id)) return pl;
            const nextPl: LocalPlaylist = {
              ...pl,
              trackIds: pl.trackIds.filter((tid) => tid !== id),
              updatedAt: new Date().toISOString(),
            };
            affectedPlaylists.push(nextPl);
            return nextPl;
          })
        );
        if (cloudUserRef.current) {
          deleteCloudLocalTrackMeta(id).catch(() => {});
          deleteCloudAutomixEdit(id).catch(() => {});
          for (const pl of affectedPlaylists) {
            upsertCloudLocalPlaylist(pl).catch(() => {});
          }
        }
        if (activeLocalTrackId === id) {
          cancelTransition();
          for (const key of ['A', 'B'] as const) {
            if (deckTrackIdRef.current[key] === id) {
              const deck = key === 'A' ? deckARef.current : deckBRef.current;
              if (deck) {
                deck.pause();
                deck.src = '';
              }
              const oldUrl = deckUrlRef.current[key];
              if (oldUrl) {
                URL.revokeObjectURL(oldUrl);
                deckUrlRef.current[key] = null;
              }
              deckTrackIdRef.current[key] = null;
            }
          }
          setActiveLocalTrackId(null);
          setCurrentTrack(null);
          setCurrentBpm(null);
          setCurrentAnalysis(null);
          setIsPlaying(false);
          setProgressMs(0);
          setDurationMs(0);
        }
        notify(prefs.language === 'es' ? 'Audio eliminado.' : 'Audio removed.', 'info');
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo eliminar el audio.', 'error');
      }
    },
    [activeLocalTrackId, cancelTransition, notify, prefs.language]
  );

  const refreshDevices = useCallback(async () => {
    if (!authenticated) return;
    try {
      const res = await spotifyApi.getDevices();
      const list = res.devices || [];
      setDevices(list);
      const active = list.find((d) => d.is_active);
      if (active?.id) setActiveDeviceId(active.id);
    } catch {
      // ignore background polling error
    }
  }, [authenticated]);

  const syncPlaybackState = useCallback(async () => {
    if (!authenticated || activeLocalIdRef.current) return;
    try {
      const state = await spotifyApi.getPlaybackState();
      if ('item' in state && state.item) {
        setCurrentTrack(state.item);
        setIsPlaying(Boolean(state.is_playing));
        setProgressMs(state.progress_ms || 0);
        setDurationMs(state.item.duration_ms || 0);
        setShuffle(Boolean(state.shuffle_state));
        setRepeat(state.repeat_state || 'off');
        if (state.device?.id) setActiveDeviceId(state.device.id);
        if (typeof state.device?.volume_percent === 'number') setVolume(state.device.volume_percent);
      }
    } catch {
      // 204 or no active device
    }
  }, [authenticated]);

  // Initialize Spotify Web Playback SDK only when authenticated + Premium
  useEffect(() => {
    if (!authenticated || !user) {
      if (playerRef.current) {
        playerRef.current.disconnect();
        playerRef.current = null;
      }
      setSdkReady(false);
      setSdkDeviceId(null);
      setSdkStatusMessage(null);
      setDevices([]);
      setActiveDeviceId(null);
      if (!activeLocalIdRef.current) setIsPlaying(false);
      return;
    }

    if (!isPremium) {
      setSdkReady(false);
      setSdkStatusMessage(
        prefs.language === 'es'
          ? 'Tu cuenta es Spotify Free. La reproducción integrada requiere Spotify Premium.'
          : 'Spotify Free account detected. In-app playback requires Spotify Premium.'
      );
      refreshDevices();
      return;
    }

    let cancelled = false;

    const initSdk = () => {
      if (cancelled || !window.Spotify || playerRef.current) return;

      const player = new window.Spotify.Player({
        name: 'DRCK EVENTO Web Player',
        getOAuthToken: (cb) => {
          authClient
            .getPlaybackToken()
            .then((res) => cb(res.accessToken))
            .catch(() => cb(''));
        },
        volume: volumeRef.current / 100,
      });

      player.addListener('ready', (payload) => {
        const { device_id } = (payload || {}) as { device_id?: string };
        if (cancelled || !device_id) return;
        setSdkDeviceId(device_id);
        setSdkReady(true);
        setSdkStatusMessage(null);
        refreshDevices();
      });

      player.addListener('not_ready', () => {
        if (!cancelled) setSdkReady(false);
      });

      player.addListener('initialization_error', (payload) => {
        const { message } = (payload || {}) as { message?: string };
        if (!cancelled) setSdkStatusMessage(message || 'Error al inicializar Web Playback SDK.');
      });

      player.addListener('authentication_error', (payload) => {
        const { message } = (payload || {}) as { message?: string };
        if (!cancelled) setSdkStatusMessage(message || 'Error de autenticación del reproductor.');
      });

      player.addListener('account_error', () => {
        if (!cancelled) {
          setSdkStatusMessage(
            prefs.language === 'es'
              ? 'Spotify Web Playback SDK requiere una cuenta Spotify Premium.'
              : 'Spotify Web Playback SDK requires Spotify Premium.'
          );
        }
      });

      player.addListener('player_state_changed', (payload) => {
        const state = payload as {
          paused?: boolean;
          position?: number;
          duration?: number;
          shuffle?: boolean;
          repeat_mode?: number;
          track_window?: {
            current_track?: {
              id?: string;
              name?: string;
              uri?: string;
              duration_ms?: number;
              artists?: Array<{ name: string; uri: string }>;
              album?: {
                name: string;
                uri: string;
                images: Array<{ url: string; width: number | null; height: number | null }>;
              };
            };
          };
        } | null;
        if (cancelled || !state || activeLocalIdRef.current) return;
        setIsPlaying(!state.paused);
        if (typeof state.position === 'number') setProgressMs(state.position);
        if (typeof state.duration === 'number') setDurationMs(state.duration);
        if (typeof state.shuffle === 'boolean') setShuffle(state.shuffle);
        if (typeof state.repeat_mode === 'number') {
          setRepeat(state.repeat_mode === 2 ? 'track' : state.repeat_mode === 1 ? 'context' : 'off');
        }
        const ct = state.track_window?.current_track;
        if (ct?.name) {
          setCurrentTrack({
            id: ct.id || '',
            name: ct.name,
            uri: ct.uri || '',
            duration_ms: ct.duration_ms || state.duration || 0,
            artists: (ct.artists || []).map((a) => ({
              id: a.uri?.split(':').pop() || '',
              name: a.name,
              uri: a.uri,
            })),
            album: ct.album
              ? {
                  id: ct.album.uri?.split(':').pop() || '',
                  name: ct.album.name,
                  uri: ct.album.uri,
                  images: ct.album.images || [],
                  artists: [],
                }
              : undefined,
          });
        }
      });

      player.connect();
      playerRef.current = player;
    };

    if (window.Spotify) {
      initSdk();
    } else {
      window.onSpotifyWebPlaybackSDKReady = initSdk;
      if (!document.getElementById('spotify-sdk-script')) {
        const script = document.createElement('script');
        script.id = 'spotify-sdk-script';
        script.src = 'https://sdk.scdn.co/spotify-player.js';
        script.async = true;
        document.body.appendChild(script);
      }
    }

    syncPlaybackState();
    refreshDevices();

    return () => {
      cancelled = true;
    };
  }, [authenticated, isPremium, prefs.language, refreshDevices, syncPlaybackState, user]);

  useEffect(() => {
    if (!isPlaying || activeLocalTrackId) return;
    const id = window.setInterval(() => {
      setProgressMs((prev) => (durationMs > 0 ? Math.min(durationMs, prev + 1000) : prev + 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [activeLocalTrackId, isPlaying, durationMs]);

  useEffect(() => {
    if (!authenticated) return;
    const id = window.setInterval(() => {
      syncPlaybackState();
    }, 12000);
    return () => window.clearInterval(id);
  }, [authenticated, syncPlaybackState]);

  const getTargetDeviceId = useCallback(() => {
    return activeDeviceId || sdkDeviceId || devices.find((d) => d.id)?.id || undefined;
  }, [activeDeviceId, devices, sdkDeviceId]);

  const playTrack = useCallback(
    async ({ track, contextUri, uris, offsetPosition }: PlayRequestOptions) => {
      stopLocalAudio();
      setCurrentTrack(track);
      setDurationMs(track.duration_ms || 0);
      setProgressMs(0);

      if (!authenticated) {
        setIsPlaying(false);
        notify(
          prefs.language === 'es'
            ? `"${track.name}" seleccionada. Conecta tu cuenta Spotify Premium para reproducir audio completo.`
            : `"${track.name}" selected. Connect a Spotify Premium account for full audio playback.`,
          'info'
        );
        return;
      }

      if (!isPremium) {
        setIsPlaying(false);
        notify(
          prefs.language === 'es'
            ? 'Spotify Web Playback y el control remoto requieren una cuenta Spotify Premium. Puedes abrir la canción directamente en Spotify.'
            : 'Spotify Web Playback and remote playback control require Spotify Premium. You can open the track in Spotify.',
          'warning'
        );
        return;
      }

      const targetId = getTargetDeviceId();
      if (!targetId) {
        setIsPlaying(false);
        notify(
          prefs.language === 'es'
            ? 'Spotify fue eliminado permanentemente. Reproduce pistas locales o desde Google Drive.'
            : 'Spotify was permanently removed. Play local tracks or sync from Google Drive.',
          'warning'
        );
        await refreshDevices();
        return;
      }

      try {
        if (contextUri && typeof offsetPosition === 'number') {
          await spotifyApi.startPlayback(
            { context_uri: contextUri, offset: { position: offsetPosition } },
            targetId
          );
        } else if (uris && uris.length > 0) {
          await spotifyApi.startPlayback({ uris }, targetId);
        } else {
          await spotifyApi.startPlayback({ uris: [track.uri] }, targetId);
        }
        setActiveDeviceId(targetId);
        setIsPlaying(true);
        recordHistory({
          trackId: track.id,
          name: track.name,
          artist: track.artists.map((a) => a.name).join(', '),
          source: 'drive',
          coverUrl: track.album?.images?.[0]?.url,
          durationMs: track.duration_ms,
        });
        setTimeout(() => syncPlaybackState(), 500);
      } catch (err) {
        setIsPlaying(false);
        notify(err instanceof Error ? err.message : 'No se pudo iniciar la reproducción.', 'error');
      }
    },
    [
      authenticated,
      getTargetDeviceId,
      isPremium,
      notify,
      prefs.language,
      recordHistory,
      refreshDevices,
      stopLocalAudio,
      syncPlaybackState,
    ]
  );

  const togglePlay = useCallback(async () => {
    if (activeLocalTrackId && audioRef.current) {
      if (isPlaying) {
        cancelTransition();
        if (deckARef.current) deckARef.current.pause();
        if (deckBRef.current) deckBRef.current.pause();
        setIsPlaying(false);
      } else {
        try {
          audioFxEngine.attachDeckElement(activeDeckRef.current, audioRef.current);
          audioFxEngine.setActiveDeck(activeDeckRef.current);
          void audioFxEngine.resume();
          await audioRef.current.play();
          setIsPlaying(true);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'No se pudo reproducir el audio.', 'error');
        }
      }
      return;
    }
    if (!authenticated) {
      notify(
        prefs.language === 'es'
          ? 'Conecta tu cuenta de Spotify o elige un audio local para reproducir.'
          : 'Connect Spotify or pick a local audio file to play.',
        'info'
      );
      return;
    }
    if (!isPremium) {
      notify(
        prefs.language === 'es'
          ? 'La reproducción desde la API requiere Spotify Premium.'
          : 'API playback requires Spotify Premium.',
        'warning'
      );
      return;
    }

    const targetId = getTargetDeviceId();
    if (!targetId) {
      notify(
        prefs.language === 'es'
          ? 'Selecciona un dispositivo en la vista de reproducción.'
          : 'Select an active device to start playback.',
        'warning'
      );
      await refreshDevices();
      return;
    }

    try {
      if (isPlaying) {
        await spotifyApi.pausePlayback(targetId);
        setIsPlaying(false);
      } else {
        if (currentTrack?.uri) {
          await spotifyApi.startPlayback(
            { uris: [currentTrack.uri], position_ms: getPlaybackProgressMs() },
            targetId
          );
        } else {
          await spotifyApi.startPlayback({}, targetId);
        }
        setIsPlaying(true);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Error al controlar reproducción.', 'error');
    }
  }, [activeLocalTrackId, authenticated, cancelTransition, currentTrack, getTargetDeviceId, isPlaying, isPremium, notify, prefs.language, refreshDevices]);

  const next = useCallback(async () => {
    if (activeLocalTrackId) {
      autoAdvancingForIdRef.current = null;
      skipAttemptCountRef.current = 0;
      const { track: nextTrack, fromQueue } = pickNextLocalTrack(activeLocalTrackId);
      if (nextTrack) {
        if (fromQueue) {
          shiftQueueHeadSync();
        }
        if (nextTrack.id === activeLocalTrackId && audioRef.current) {
          cancelTransition();
          audioRef.current.currentTime = 0;
          setProgressMs(0);
          await audioRef.current.play().catch(() => {});
          setIsPlaying(true);
          return;
        }
        await playLocalTrack(nextTrack);
        return;
      }
    }
    if (!authenticated || !isPremium) {
      notify(
        prefs.language === 'es'
          ? 'El salto de canción requiere una sesión activa con Spotify Premium.'
          : 'Skipping tracks requires an active Spotify Premium session.',
        'info'
      );
      return;
    }
    try {
      await spotifyApi.nextTrack(getTargetDeviceId());
      setTimeout(() => syncPlaybackState(), 400);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo avanzar a la siguiente canción.', 'error');
    }
  }, [activeLocalTrackId, authenticated, cancelTransition, getTargetDeviceId, isPremium, notify, pickNextLocalTrack, playLocalTrack, prefs.language, shiftQueueHeadSync, syncPlaybackState]);

  const previous = useCallback(async () => {
    if (activeLocalTrackId) {
      const list = getActiveOrderList(activeLocalTrackId);
      if (audioRef.current && audioRef.current.currentTime > 3) {
        cancelTransition();
        autoAdvancingForIdRef.current = null;
        audioRef.current.currentTime = 0;
        lastProgressEmitRef.current = 0;
        setProgressMs(0);
        return;
      }
      if (list.length > 0) {
        cancelTransition();
        autoAdvancingForIdRef.current = null;
        skipAttemptCountRef.current = 0;
        const idx = list.findIndex((item) => item.id === activeLocalTrackId);
        const prevIdx = resolvePrevTrackIndex(list.length, idx);
        const prevTrack = list[prevIdx];
        if (prevTrack) {
          if (playbackOrderRef.current.length > 0 && playbackOrderRef.current.some((t) => t.id === prevTrack.id)) {
            setQueueSync(buildContinuousUpcomingQueue(playbackOrderRef.current, prevTrack.id));
          }
          await playLocalTrack(prevTrack);
          return;
        }
      }
    }
    if (!authenticated || !isPremium) {
      notify(
        prefs.language === 'es'
          ? 'El control anterior requiere una sesión activa con Spotify Premium.'
          : 'Previous track requires an active Spotify Premium session.',
        'info'
      );
      return;
    }
    try {
      await spotifyApi.previousTrack(getTargetDeviceId());
      setTimeout(() => syncPlaybackState(), 400);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo volver a la canción anterior.', 'error');
    }
  }, [activeLocalTrackId, authenticated, cancelTransition, getActiveOrderList, getTargetDeviceId, isPremium, notify, playLocalTrack, prefs.language, setQueueSync, syncPlaybackState]);

  const seek = useCallback(
    async (ms: number) => {
      if (activeLocalTrackId && audioRef.current) {
        const rawSec = Math.max(0, ms / 1000);
        const dur = audioRef.current.duration;
        const clampedSec =
          Number.isFinite(dur) && dur > 0.2 ? Math.min(dur - 0.05, rawSec) : rawSec;
        const clampedMs = Math.round(clampedSec * 1000);
        // Cancel any in-flight crossfade transition so rewinding never fades out or revokes the active deck
        if (transitionTimerRef.current !== null && clampedSec < audioRef.current.currentTime) {
          cancelTransition();
        }
        audioRef.current.currentTime = clampedSec;
        lastProgressEmitRef.current = 0;
        if (shouldRearmAutoAdvance(clampedSec, dur, crossfadeRef.current)) {
          autoAdvancingForIdRef.current = null;
        }
        setProgressMs(clampedMs);
        return;
      }
      if (!authenticated || !isPremium || !isPlaying) return;
      try {
        setProgressMs(ms);
        await spotifyApi.seekPlayback(ms, getTargetDeviceId());
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo mover el progreso.', 'error');
      }
    },
    [activeLocalTrackId, authenticated, cancelTransition, getTargetDeviceId, isPlaying, isPremium, notify]
  );

  const changeVolume = useCallback(
    async (percent: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(percent)));
      setVolume(clamped);
      if (audioRef.current && transitionTimerRef.current === null) {
        audioRef.current.volume = clamped / 100;
      }
      if (playerRef.current && sdkDeviceId === activeDeviceId) {
        playerRef.current.setVolume(clamped / 100).catch(() => {});
      }
      if (activeLocalTrackId || !authenticated || !isPremium || !getTargetDeviceId()) return;
      try {
        await spotifyApi.setVolume(clamped, getTargetDeviceId());
      } catch {
        // ignore unsupported device volume
      }
    },
    [activeDeviceId, activeLocalTrackId, authenticated, getTargetDeviceId, isPremium, sdkDeviceId]
  );

  const toggleShuffle = useCallback(async () => {
    if (activeLocalTrackId) {
      setShuffle((prev) => !prev);
      return;
    }
    if (!authenticated || !isPremium) {
      notify(
        prefs.language === 'es'
          ? 'El modo aleatorio requiere una sesión Spotify Premium activa.'
          : 'Shuffle control requires an active Spotify Premium session.',
        'info'
      );
      return;
    }
    try {
      const nextState = !shuffle;
      await spotifyApi.setShuffle(nextState, getTargetDeviceId());
      setShuffle(nextState);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cambiar el modo aleatorio.', 'error');
    }
  }, [activeLocalTrackId, authenticated, getTargetDeviceId, isPremium, notify, prefs.language, shuffle]);

  const cycleRepeat = useCallback(async () => {
    const order: Array<'off' | 'context' | 'track'> = ['off', 'context', 'track'];
    const nextRepeat = order[(order.indexOf(repeat) + 1) % order.length];
    if (activeLocalTrackId) {
      setRepeat(nextRepeat);
      return;
    }
    if (!authenticated || !isPremium) {
      notify(
        prefs.language === 'es'
          ? 'El modo repetición requiere una sesión Spotify Premium activa.'
          : 'Repeat control requires an active Spotify Premium session.',
        'info'
      );
      return;
    }
    try {
      await spotifyApi.setRepeat(nextRepeat, getTargetDeviceId());
      setRepeat(nextRepeat);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cambiar la repetición.', 'error');
    }
  }, [activeLocalTrackId, authenticated, getTargetDeviceId, isPremium, notify, prefs.language, repeat]);

  const transferToDevice = useCallback(
    async (deviceId: string) => {
      if (!authenticated || !isPremium) return;
      try {
        await spotifyApi.transferPlayback(deviceId, isPlaying);
        setActiveDeviceId(deviceId);
        await refreshDevices();
        notify(
          prefs.language === 'es' ? 'Dispositivo de reproducción actualizado.' : 'Playback device switched.',
          'success'
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudo cambiar de dispositivo.', 'error');
      }
    },
    [authenticated, isPlaying, isPremium, notify, prefs.language, refreshDevices]
  );

  const getFreeDeckByCrossfader = useCallback((): 'A' | 'B' => {
    return activeDeckRef.current === 'A' ? 'B' : 'A';
  }, []);

  const loadTrackIntoDeck = useCallback(
    async (
      deck: 'A' | 'B',
      track: LocalAudioTrack,
      opts?: { blob?: Blob; autoPlay?: boolean }
    ): Promise<boolean> => {
      try {
        if (!deckARef.current) deckARef.current = new Audio();
        if (!deckBRef.current) deckBRef.current = new Audio();
        const target = deck === 'A' ? deckARef.current : deckBRef.current;

        const blob = opts?.blob || (await getLocalAudioBlob(track.id));
        if (!blob) {
          notify(
            prefs.language === 'es'
              ? `No se encontró el audio de "${track.name}".`
              : `Audio for "${track.name}" could not be found.`,
            'warning'
          );
          return false;
        }

        const prevUrl = deckUrlRef.current[deck];
        if (prevUrl) {
          try {
            URL.revokeObjectURL(prevUrl);
          } catch {
            // ignore
          }
          deckUrlRef.current[deck] = null;
        }

        const url = URL.createObjectURL(blob);
        deckUrlRef.current[deck] = url;
        deckTrackIdRef.current[deck] = track.id;
        target.src = url;
        target.preload = 'auto';
        target.load();

        preloadedDeckRef.current = {
          deck,
          trackId: track.id,
          url,
          entrySec: 0,
        };

        if (opts?.autoPlay) {
          if (opts.blob) {
            activeDeckRef.current = deck;
            target.volume = Math.max(0, Math.min(1, volume / 100));
            await target.play();
            setIsPlaying(true);
          } else {
            await playLocalTrack(track, { forceMix: true });
          }
        }

        notify(
          prefs.language === 'es'
            ? `"${track.name}" cargado en Deck ${deck}.`
            : `"${track.name}" loaded into Deck ${deck}.`,
          'success'
        );
        return true;
      } catch (err) {
        notify(
          err instanceof Error
            ? err.message
            : prefs.language === 'es'
            ? `No se pudo cargar en Deck ${deck}.`
            : `Could not load into Deck ${deck}.`,
          'error'
        );
        return false;
      }
    },
    [notify, playLocalTrack, prefs.language, volume]
  );

  const autoMixNextTrack = useCallback(
    async (fallback?: { track: LocalAudioTrack; blob?: Blob }): Promise<boolean> => {
      if (fallback) {
        const freeDeck = getFreeDeckByCrossfader();
        return loadTrackIntoDeck(freeDeck, fallback.track, { blob: fallback.blob, autoPlay: true });
      }
      const nextQueued = queue[0];
      if (!nextQueued) {
        notify(
          prefs.language === 'es' ? 'La cola de mezcla está vacía.' : 'Mix queue is empty.',
          'info'
        );
        return false;
      }
      const freeDeck = getFreeDeckByCrossfader();
      const loaded = await loadTrackIntoDeck(freeDeck, nextQueued, { autoPlay: true });
      if (loaded) {
        shiftQueueHeadSync();
      }
      return loaded;
    },
    [getFreeDeckByCrossfader, loadTrackIntoDeck, notify, prefs.language, queue, shiftQueueHeadSync]
  );

  const latestActionsRef = useRef<PlayerActionsValue>(null as unknown as PlayerActionsValue);
  latestActionsRef.current = {
    playTrack,
    togglePlay,
    next,
    previous,
    seek,
    changeVolume,
    toggleShuffle,
    cycleRepeat,
    refreshDevices,
    transferToDevice,
    setQueuePanelOpen,
    setCrossfadeSeconds,
    setTransitionMode,
    setBpmSyncEnabled,
    getTrackAnalysis,
    analyzeSingleLocalTrack,
    analyzeAllLocalTracks,
    fetchAndSaveLyricsForTrack,
    setSleepTimer,
    uploadLocalAudio,
    playLocalTrack,
    getFreeDeckByCrossfader,
    loadTrackIntoDeck,
    autoMixNextTrack,
    removeLocalTrack,
    toggleLikeLocalTrack,
    createLocalPlaylist,
    saveNamedLocalPlaylist,
    updateLocalPlaylist,
    reorderLocalPlaylistTracks,
    sortLocalPlaylistHarmonically,
    deleteLocalPlaylist,
    addTrackToLocalPlaylist,
    removeTrackFromLocalPlaylist,
    playLocalPlaylist,
    playLocalTracks,
    syncPlaybackOrder,
    requestAutoAdvance,
    triggerManualTransition,
    preloadNextTrack,
    clearLocalHistory,
    clearAllMusic,
    addToQueue,
    playNextInQueue,
    moveQueueItem,
    queueSimilarTracks,
    sortQueueHarmonically,
    removeFromQueue,
    clearQueue,
    saveLocalLibraryToDevice,
    downloadLocalTrack,
    updateLocalTrackMeta,
    scanLocalAudioTags,
    setLocalArtistPhoto,
    fetchArtistPhoto,
    fetchAllArtistPhotos,
    saveLocalTrackVisual,
    removeLocalTrackVisual,
    syncWithCloud,
    restorePortableData,
    setEqPanelOpen,
    setEqBand,
    applyEqPreset,
    setPartyModeOpen,
    setPlaybackSpeed,
    setKeylockEnabled,
  };

  // Stable action proxies: consumers of usePlayerActions() never re-render on state changes
  const stableActions = useMemo<PlayerActionsValue>(
    () => ({
      playTrack: (opts) => latestActionsRef.current.playTrack(opts),
      togglePlay: () => latestActionsRef.current.togglePlay(),
      next: () => latestActionsRef.current.next(),
      previous: () => latestActionsRef.current.previous(),
      seek: (ms) => latestActionsRef.current.seek(ms),
      changeVolume: (percent) => latestActionsRef.current.changeVolume(percent),
      toggleShuffle: () => latestActionsRef.current.toggleShuffle(),
      cycleRepeat: () => latestActionsRef.current.cycleRepeat(),
      refreshDevices: () => latestActionsRef.current.refreshDevices(),
      transferToDevice: (deviceId) => latestActionsRef.current.transferToDevice(deviceId),
      setQueuePanelOpen: (open) => latestActionsRef.current.setQueuePanelOpen(open),
      setCrossfadeSeconds: (seconds) => latestActionsRef.current.setCrossfadeSeconds(seconds),
      setTransitionMode: (mode) => latestActionsRef.current.setTransitionMode(mode),
      setBpmSyncEnabled: (enabled) => latestActionsRef.current.setBpmSyncEnabled(enabled),
      getTrackAnalysis: (trackId) => latestActionsRef.current.getTrackAnalysis(trackId),
      analyzeSingleLocalTrack: (trackId, opts) =>
        latestActionsRef.current.analyzeSingleLocalTrack(trackId, opts),
      analyzeAllLocalTracks: (opts) => latestActionsRef.current.analyzeAllLocalTracks(opts),
      fetchAndSaveLyricsForTrack: (trackId, opts) =>
        latestActionsRef.current.fetchAndSaveLyricsForTrack(trackId, opts),
      setSleepTimer: (minutes) => latestActionsRef.current.setSleepTimer(minutes),
      uploadLocalAudio: (files, options) => latestActionsRef.current.uploadLocalAudio(files, options),
      playLocalTrack: (track, opts) => latestActionsRef.current.playLocalTrack(track, opts),
      getFreeDeckByCrossfader: () => latestActionsRef.current.getFreeDeckByCrossfader(),
      loadTrackIntoDeck: (deck, track, opts) =>
        latestActionsRef.current.loadTrackIntoDeck(deck, track, opts),
      autoMixNextTrack: (fallback) => latestActionsRef.current.autoMixNextTrack(fallback),
      removeLocalTrack: (id) => latestActionsRef.current.removeLocalTrack(id),
      toggleLikeLocalTrack: (id) => latestActionsRef.current.toggleLikeLocalTrack(id),
      createLocalPlaylist: (name, description, initialTrackId) =>
        latestActionsRef.current.createLocalPlaylist(name, description, initialTrackId),
      saveNamedLocalPlaylist: (name, description, trackIds) =>
        latestActionsRef.current.saveNamedLocalPlaylist(name, description, trackIds),
      updateLocalPlaylist: (id, patch) => latestActionsRef.current.updateLocalPlaylist(id, patch),
      reorderLocalPlaylistTracks: (playlistId, fromIndex, toIndex) =>
        latestActionsRef.current.reorderLocalPlaylistTracks(playlistId, fromIndex, toIndex),
      sortLocalPlaylistHarmonically: (playlistId) =>
        latestActionsRef.current.sortLocalPlaylistHarmonically(playlistId),
      deleteLocalPlaylist: (id) => latestActionsRef.current.deleteLocalPlaylist(id),
      addTrackToLocalPlaylist: (playlistId, trackId) =>
        latestActionsRef.current.addTrackToLocalPlaylist(playlistId, trackId),
      removeTrackFromLocalPlaylist: (playlistId, trackId) =>
        latestActionsRef.current.removeTrackFromLocalPlaylist(playlistId, trackId),
      playLocalPlaylist: (playlist, startTrackId) =>
        latestActionsRef.current.playLocalPlaylist(playlist, startTrackId),
      playLocalTracks: (tracks, startTrackId, startOffsetSec) =>
        latestActionsRef.current.playLocalTracks(tracks, startTrackId, startOffsetSec),
      syncPlaybackOrder: (tracks) => latestActionsRef.current.syncPlaybackOrder(tracks),
      requestAutoAdvance: (fromTrackId, opts) =>
        latestActionsRef.current.requestAutoAdvance(fromTrackId, opts),
      triggerManualTransition: (opts) => latestActionsRef.current.triggerManualTransition(opts),
      preloadNextTrack: (nextTrackId, startOffsetSec) =>
        latestActionsRef.current.preloadNextTrack(nextTrackId, startOffsetSec),
      clearLocalHistory: () => latestActionsRef.current.clearLocalHistory(),
      clearAllMusic: (opts) => latestActionsRef.current.clearAllMusic(opts),
      addToQueue: (track) => latestActionsRef.current.addToQueue(track),
      playNextInQueue: (track) => latestActionsRef.current.playNextInQueue(track),
      moveQueueItem: (fromIndex, toIndex) => latestActionsRef.current.moveQueueItem(fromIndex, toIndex),
      queueSimilarTracks: (trackId, opts) =>
        latestActionsRef.current.queueSimilarTracks(trackId, opts),
      sortQueueHarmonically: () => latestActionsRef.current.sortQueueHarmonically(),
      removeFromQueue: (index) => latestActionsRef.current.removeFromQueue(index),
      clearQueue: () => latestActionsRef.current.clearQueue(),
      saveLocalLibraryToDevice: () => latestActionsRef.current.saveLocalLibraryToDevice(),
      downloadLocalTrack: (track) => latestActionsRef.current.downloadLocalTrack(track),
      updateLocalTrackMeta: (id, patch) => latestActionsRef.current.updateLocalTrackMeta(id, patch),
      scanLocalAudioTags: () => latestActionsRef.current.scanLocalAudioTags(),
      setLocalArtistPhoto: (artistName, imageUrl, trackId) =>
        latestActionsRef.current.setLocalArtistPhoto(artistName, imageUrl, trackId),
      fetchArtistPhoto: (artistName, opts) =>
        latestActionsRef.current.fetchArtistPhoto(artistName, opts),
      fetchAllArtistPhotos: (opts) => latestActionsRef.current.fetchAllArtistPhotos(opts),
      saveLocalTrackVisual: (trackId, file) =>
        latestActionsRef.current.saveLocalTrackVisual(trackId, file),
      removeLocalTrackVisual: (trackId) => latestActionsRef.current.removeLocalTrackVisual(trackId),
      syncWithCloud: (opts) => latestActionsRef.current.syncWithCloud(opts),
      restorePortableData: (backup) => latestActionsRef.current.restorePortableData(backup),
      setEqPanelOpen: (open) => latestActionsRef.current.setEqPanelOpen(open),
      setEqBand: (index, gainDb) => latestActionsRef.current.setEqBand(index, gainDb),
      applyEqPreset: (presetId) => latestActionsRef.current.applyEqPreset(presetId),
      setPartyModeOpen: (open) => latestActionsRef.current.setPartyModeOpen(open),
      setPlaybackSpeed: (speed) => latestActionsRef.current.setPlaybackSpeed(speed),
      setKeylockEnabled: (enabled) => latestActionsRef.current.setKeylockEnabled(enabled),
    }),
    []
  );

  const stateValue = useMemo<PlayerStateValue>(
    () => ({
      currentTrack,
      isPlaying,
      durationMs,
      volume,
      shuffle,
      repeat,
      devices,
      activeDeviceId,
      sdkReady,
      sdkDeviceId,
      sdkStatusMessage,
      localTracks,
      activeLocalTrackId,
      storagePersisted,
      verifiedLocalIds,
      likedLocalIds,
      localPlaylists,
      localHistory,
      queue,
      queuePanelOpen,
      crossfadeSeconds,
      transitionMode,
      preloadedTrackId,
      isCrossfading,
      bpmSyncEnabled,
      currentBpm,
      currentAnalysis,
      analysisVersion,
      isBeatMatching,
      sleepTimerEndsAt,
      sleepTimerMinutes,
      eqPanelOpen,
      eqBands,
      eqPreset,
      partyModeOpen,
      playbackSpeed,
      keylockEnabled,
    }),
    [
      currentTrack,
      isPlaying,
      durationMs,
      volume,
      shuffle,
      repeat,
      devices,
      activeDeviceId,
      sdkReady,
      sdkDeviceId,
      sdkStatusMessage,
      localTracks,
      activeLocalTrackId,
      storagePersisted,
      verifiedLocalIds,
      likedLocalIds,
      localPlaylists,
      localHistory,
      queue,
      queuePanelOpen,
      crossfadeSeconds,
      transitionMode,
      preloadedTrackId,
      isCrossfading,
      bpmSyncEnabled,
      currentBpm,
      currentAnalysis,
      analysisVersion,
      isBeatMatching,
      sleepTimerEndsAt,
      sleepTimerMinutes,
      eqPanelOpen,
      eqBands,
      eqPreset,
      partyModeOpen,
      playbackSpeed,
      keylockEnabled,
    ]
  );

  const value = useMemo<PlayerContextValue>(
    () => ({
      ...stateValue,
      ...stableActions,
    }),
    [stateValue, stableActions]
  );

  return (
    <PlayerActionsContext.Provider value={stableActions}>
      <PlayerStateContext.Provider value={stateValue}>
        <PlayerContext.Provider value={value}>{children}</PlayerContext.Provider>
      </PlayerStateContext.Provider>
    </PlayerActionsContext.Provider>
  );
};

export function usePlayerState(): PlayerStateValue {
  const ctx = useContext(PlayerStateContext);
  if (!ctx) throw new Error('usePlayerState must be used inside PlayerProvider');
  return ctx;
}

export function usePlayerActions(): PlayerActionsValue {
  const ctx = useContext(PlayerActionsContext);
  if (!ctx) throw new Error('usePlayerActions must be used inside PlayerProvider');
  return ctx;
}

export function usePlayer(): PlayerContextValue {
  const ctx = useContext(PlayerContext);
  if (!ctx) throw new Error('usePlayer must be used inside PlayerProvider');
  return ctx;
}
