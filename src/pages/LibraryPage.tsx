import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Disc3,
  Download,
  FileAudio,
  FolderOpen,
  FolderUp,
  GitCompareArrows,
  Heart,
  Image as ImageIcon,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  Pause,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { AutomixEditor } from '../components/AutomixEditor';
import { CloudPlaylistFolderBar } from '../components/drive/CloudPlaylistFolderBar';
import { MusicFolderTable } from '../components/explorer/MusicFolderTable';
import { LibraryCatalogPanel } from '../components/library/LibraryCatalogPanel';
import { MediaCard } from '../components/MediaCard';
import { SavedArtistsDirectory } from '../components/SavedArtistsDirectory';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { SAVED_ARTISTS } from '../data/savedArtists';
import {
  ARTIST_PROFILES_UPDATED_EVENT,
  listCustomArtistProfiles,
  normalizeArtistProfileKey,
  removeCustomArtistProfile,
  upsertCustomArtistProfile,
  upsertManyCustomArtistProfiles,
  type CustomArtistProfile,
} from '../services/artistProfilesStore';
import {
  type ArtistUploadProgress,
  compareNaturalOrder,
} from '../services/artistUploadOrder';
import {
  analyzeArtistCandidate,
  isValidArtistName,
} from '../services/artistValidation';
import {
  MOOD_MAP,
  findSimilarTracks,
  resolveTrackFeatures,
} from '../services/musicAnalysis';
import {
  buildPlaylistExportBundle,
  parseImportedPlaylistsJson,
  triggerJsonDownload,
} from '../services/catalogExplorer';
import { formatDuration, spotifyApi } from '../services/spotifyClient';
import type { LocalAudioTrack, SpotifyAlbumFull, SpotifyArtist, SpotifyTrack } from '../types/spotify';

interface LibraryPageProps {
  initialTab?: 'playlists' | 'tracks' | 'albums' | 'artists' | 'catalog';
  initialPlaylistId?: string;
  initialArtistName?: string;
  resetKey?: number;
  onOpenCreatePlaylist: (track?: SpotifyTrack) => void;
  onAutomixModeChange?: (open: boolean) => void;
}

interface LocalAlbumCardProps {
  albumKey: string;
  name: string;
  coverUrl?: string;
  tracks: LocalAudioTrack[];
  minBpm: number | null;
  isEs: boolean;
  onSelect: (key: string) => void;
  onPlay: (tracks: LocalAudioTrack[]) => void;
}

const LocalAlbumCard = React.memo<LocalAlbumCardProps>(
  ({ albumKey, name, coverUrl, tracks, minBpm, isEs, onSelect, onPlay }) => (
    <div className="group relative rounded-xl bg-[#0d0d0d] hover:bg-[#161616] border border-white/[0.08] p-3.5 transition-colors flex flex-col">
      <button
        type="button"
        onClick={() => onSelect(albumKey)}
        className="text-left flex-1 flex flex-col gap-3 min-w-0"
      >
        <div className="w-full aspect-square rounded-lg bg-[#1a1a1a] overflow-hidden flex items-center justify-center">
          {coverUrl ? (
            <img
              src={coverUrl}
              alt={name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          ) : (
            <Disc3 className="w-10 h-10 text-[#ff6b00]/80" />
          )}
        </div>
        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-bold text-white truncate">{name}</p>
          <p className="text-[11px] text-[#c4c4c4] truncate tabular-nums">
            {tracks.length} {isEs ? 'pistas' : 'tracks'}
            {minBpm !== null ? ` · ${minBpm} BPM` : ''}
          </p>
        </div>
      </button>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onPlay(tracks);
        }}
        aria-label={isEs ? `Reproducir ${name}` : `Play ${name}`}
        className="absolute right-5 bottom-[4.75rem] w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black shadow-xl flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all"
      >
        <Play className="w-4 h-4 fill-black ml-0.5" />
      </button>
    </div>
  )
);
LocalAlbumCard.displayName = 'LocalAlbumCard';

interface LocalArtistFolderCardProps {
  folderKey: string;
  name: string;
  imgUrl?: string;
  genre?: string;
  tracks: LocalAudioTrack[];
  isEs: boolean;
  isFolderPlaying: boolean;
  onSelect: (key: string) => void;
  onUploadPhoto: (name: string, trackId?: string) => void;
  onToggleOrPlay: (tracks: LocalAudioTrack[], isFolderPlaying: boolean) => void;
}

const LocalArtistFolderCard = React.memo<LocalArtistFolderCardProps>(
  ({
    folderKey,
    name,
    imgUrl,
    genre,
    tracks,
    isEs,
    isFolderPlaying,
    onSelect,
    onUploadPhoto,
    onToggleOrPlay,
  }) => (
    <div className="group relative rounded-xl bg-[#0d0d0d] hover:bg-[#161616] border border-white/[0.08] hover:border-[#ff6b00]/45 p-3.5 transition-colors flex flex-col">
      <button
        type="button"
        onClick={() => onSelect(folderKey)}
        className="text-left flex-1 flex flex-col gap-3 min-w-0"
      >
        <div className="relative w-full aspect-square rounded-full bg-[#1c1c1c] overflow-hidden flex items-center justify-center shadow-lg ring-1 ring-white/10 group-hover:ring-[#ff6b00]/70 transition-all">
          {imgUrl ? (
            <img
              src={imgUrl}
              alt={name}
              loading="lazy"
              decoding="async"
              className="w-full h-full object-cover"
            />
          ) : (
            <Mic2 className="w-10 h-10 text-[#c4c4c4]" />
          )}
        </div>

        <div className="min-w-0 space-y-0.5">
          <p className="text-sm font-bold text-white truncate">{name}</p>
          <p className="text-[11px] text-[#c4c4c4] truncate">
            {tracks.length > 0
              ? `${tracks.length} ${
                  tracks.length === 1
                    ? isEs
                      ? 'canción'
                      : 'song'
                    : isEs
                      ? 'canciones'
                      : 'songs'
                }`
              : genre || (isEs ? 'Perfil · 0 canciones' : 'Profile · 0 songs')}
          </p>
        </div>
      </button>

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onUploadPhoto(name, tracks[0]?.id);
        }}
        title={isEs ? `Cambiar foto de ${name}` : `Change photo for ${name}`}
        aria-label={isEs ? `Cambiar foto de ${name}` : `Change photo for ${name}`}
        className="absolute top-3 right-3 w-8 h-8 rounded-full bg-black/80 border border-white/20 hover:border-[#ff6b00] text-white flex items-center justify-center opacity-0 group-hover:opacity-100 max-md:opacity-100 transition-opacity"
      >
        <Camera className="w-3.5 h-3.5 text-[#ff6b00]" />
      </button>

      {tracks.length > 0 && (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onToggleOrPlay(tracks, isFolderPlaying);
          }}
          aria-label={
            isFolderPlaying
              ? isEs
                ? `Pausar ${name}`
                : `Pause ${name}`
              : isEs
                ? `Reproducir ${name}`
                : `Play ${name}`
          }
          className={`absolute right-5 bottom-[4.75rem] w-10 h-10 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black shadow-xl flex items-center justify-center transition-all ${
            isFolderPlaying
              ? 'opacity-100 translate-y-0'
              : 'opacity-0 translate-y-2 group-hover:opacity-100 group-hover:translate-y-0'
          }`}
        >
          {isFolderPlaying ? (
            <Pause className="w-4 h-4 fill-black" />
          ) : (
            <Play className="w-4 h-4 fill-black ml-0.5" />
          )}
        </button>
      )}
    </div>
  )
);
LocalArtistFolderCard.displayName = 'LocalArtistFolderCard';

export const LibraryPage: React.FC<LibraryPageProps> = ({
  initialTab = 'playlists',
  initialPlaylistId,
  initialArtistName,
  resetKey = 0,
  onOpenCreatePlaylist,
  onAutomixModeChange,
}) => {
  const { authenticated, playlists, prefs, t, navigate, connectSpotify, syncLikedStatus, notify } = useAuth();
  const {
    localTracks,
    localPlaylists,
    likedLocalIds,
    activeLocalTrackId,
    isPlaying,
    analysisVersion,
    getTrackAnalysis,
    playLocalTrack,
    togglePlay,
    toggleLikeLocalTrack,
    createLocalPlaylist,
    updateLocalPlaylist,
    reorderLocalPlaylistTracks,
    sortLocalPlaylistHarmonically,
    deleteLocalPlaylist,
    addTrackToLocalPlaylist,
    removeTrackFromLocalPlaylist,
    playLocalPlaylist,
    playLocalTracks,
    fetchArtistPhoto,
    fetchAllArtistPhotos,
    setLocalArtistPhoto,
    uploadLocalAudio,
    addToQueue,
  } = usePlayer();

  const isEs = prefs.language === 'es';
  const [tab, setTab] = useState<'playlists' | 'tracks' | 'albums' | 'artists' | 'catalog'>(initialTab);
  const importPlaylistsInputRef = useRef<HTMLInputElement | null>(null);
  const [filterText, setFilterText] = useState('');
  const [savedTracks, setSavedTracks] = useState<SpotifyTrack[]>([]);
  const [savedAlbums, setSavedAlbums] = useState<SpotifyAlbumFull[]>([]);
  const [followedArtists, setFollowedArtists] = useState<SpotifyArtist[]>([]);
  const [loading, setLoading] = useState(false);

  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [newPlaylistDesc, setNewPlaylistDesc] = useState('');
  const [creatingOpen, setCreatingOpen] = useState(false);
  const [expandedLocalId, setExpandedLocalId] = useState<string | null>(initialPlaylistId || null);
  const [editingPlaylistId, setEditingPlaylistId] = useState<string | null>(null);
  const [editPlaylistName, setEditPlaylistName] = useState('');
  const [editPlaylistDesc, setEditPlaylistDesc] = useState('');
  const [selectedArtistKey, setSelectedArtistKey] = useState<string | null>(
    initialArtistName ? initialArtistName.trim().toLowerCase() : null
  );
  const [selectedAlbumKey, setSelectedAlbumKey] = useState<string | null>(null);
  const [loadingArtistPhotoKey, setLoadingArtistPhotoKey] = useState<string | null>(null);
  const [refreshingAllProfiles, setRefreshingAllProfiles] = useState(false);
  const [artistUploadOpen, setArtistUploadOpen] = useState(false);
  const [addProfileOpen, setAddProfileOpen] = useState(false);
  const [customArtistProfiles, setCustomArtistProfiles] = useState<CustomArtistProfile[]>(() =>
    listCustomArtistProfiles()
  );
  useEffect(() => {
    const onProfilesUpdated = () => setCustomArtistProfiles(listCustomArtistProfiles());
    window.addEventListener(ARTIST_PROFILES_UPDATED_EVENT, onProfilesUpdated);
    return () => window.removeEventListener(ARTIST_PROFILES_UPDATED_EVENT, onProfilesUpdated);
  }, []);
  const [newProfileName, setNewProfileName] = useState('');
  const [newProfileGenre, setNewProfileGenre] = useState('');
  const [newProfileBio, setNewProfileBio] = useState('');
  const [newProfilePhotoUrl, setNewProfilePhotoUrl] = useState<string | undefined>(undefined);
  const [newProfileFetchingPhoto, setNewProfileFetchingPhoto] = useState(false);
  const [editingProfileOpen, setEditingProfileOpen] = useState(false);
  const [editProfileGenre, setEditProfileGenre] = useState('');
  const [editProfileBio, setEditProfileBio] = useState('');
  const [automixOpen, setAutomixOpen] = useState(false);
  const [automixArtistKey, setAutomixArtistKey] = useState<string>('');
  const [artistAutomixOpen, setArtistAutomixOpen] = useState(false);
  const [uploadArtistName, setUploadArtistName] = useState('');
  const [showExcludedLocalArtists, setShowExcludedLocalArtists] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<ArtistUploadProgress | null>(null);
  const [uploadingByArtist, setUploadingByArtist] = useState(false);
  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const photoUploadTargetRef = useRef<{ name: string; trackId?: string; isDraft?: boolean } | null>(null);
  const artistAudioInputRef = useRef<HTMLInputElement | null>(null);
  const artistFolderInputRef = useRef<HTMLInputElement | null>(null);
  const audioUploadArtistRef = useRef<string | undefined>(undefined);

  const resizeArtistPhotoToDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.onload = () => {
        const src = String(reader.result || '');
        const img = new Image();
        img.onerror = () => reject(new Error('Formato de imagen no válido.'));
        img.onload = () => {
          const maxSide = 512;
          const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(img.width * scale));
          canvas.height = Math.max(1, Math.round(img.height * scale));
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(src);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          resolve(canvas.toDataURL('image/jpeg', 0.86));
        };
        img.src = src;
      };
      reader.readAsDataURL(file);
    });

  const handleTriggerPhotoUpload = useCallback((name: string, trackId?: string, isDraft?: boolean) => {
    photoUploadTargetRef.current = { name, trackId, isDraft };
    photoInputRef.current?.click();
  }, []);

  const handlePlayAlbumTracks = useCallback(
    (tracks: LocalAudioTrack[]) => {
      void playLocalTracks(tracks);
    },
    [playLocalTracks]
  );

  const handleToggleOrPlayArtistFolder = useCallback(
    (tracks: LocalAudioTrack[], isFolderPlaying: boolean) => {
      if (isFolderPlaying) {
        void togglePlay();
      } else {
        void playLocalTracks(tracks);
      }
    },
    [playLocalTracks, togglePlay]
  );

  const handlePhotoFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = photoUploadTargetRef.current;
    e.target.value = '';
    if (!file || !target) return;
    try {
      const dataUrl = await resizeArtistPhotoToDataUrl(file);
      if (target.isDraft) {
        setNewProfilePhotoUrl(dataUrl);
      } else {
        const res = upsertCustomArtistProfile({ name: target.name, photoUrl: dataUrl });
        setCustomArtistProfiles(res.profiles);
        await setLocalArtistPhoto(target.name, dataUrl, target.trackId);
      }
    } catch {
      // handled cleanly
    } finally {
      photoUploadTargetRef.current = null;
    }
  };

  const fetchSingleProfilePhoto = async (artistName: string, force = false): Promise<string | null> => {
    try {
      const url = `/api/artist-photo?q=${encodeURIComponent(artistName)}${force ? '&refresh=1' : ''}`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const data = (await res.json()) as { found?: boolean; imageUrl?: string | null };
      return data.found && data.imageUrl ? data.imageUrl : null;
    } catch {
      return null;
    }
  };

  const handleCreateCustomProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newProfileName.trim();
    if (!trimmedName) return;
    let photoUrl = newProfilePhotoUrl;
    if (!photoUrl && isValidArtistName(trimmedName)) {
      setNewProfileFetchingPhoto(true);
      try {
        photoUrl = (await fetchSingleProfilePhoto(trimmedName)) || undefined;
      } finally {
        setNewProfileFetchingPhoto(false);
      }
    }
    const { profile, profiles } = upsertCustomArtistProfile({
      name: trimmedName,
      photoUrl,
      genre: newProfileGenre,
      bio: newProfileBio,
    });
    setCustomArtistProfiles(profiles);
    if (profile) {
      if (photoUrl) {
        await setLocalArtistPhoto(profile.name, photoUrl).catch(() => {});
      }
      setNewProfileName('');
      setNewProfileGenre('');
      setNewProfileBio('');
      setNewProfilePhotoUrl(undefined);
      setAddProfileOpen(false);
      setSelectedArtistKey(profile.key);
      notify(
        isEs ? `Perfil de "${profile.name}" agregado.` : `Added profile for "${profile.name}".`,
        'success'
      );
    }
  };

  const handleImportAllSavedArtists = () => {
    const validNames = SAVED_ARTISTS.filter((name) => isValidArtistName(name));
    const { addedCount, profiles } = upsertManyCustomArtistProfiles(validNames);
    setCustomArtistProfiles(profiles);
    if (addedCount > 0) {
      notify(
        isEs
          ? `Se agregaron ${addedCount} perfiles desde Artistas guardados.`
          : `Added ${addedCount} profiles from Saved artists.`,
        'success'
      );
    } else {
      notify(
        isEs
          ? 'Todos los artistas guardados ya están en tus perfiles.'
          : 'All saved artists are already in your profiles.',
        'info'
      );
    }
  };

  const handleRefreshAllProfiles = async () => {
    setRefreshingAllProfiles(true);
    try {
      await fetchAllArtistPhotos({ force: true });
      const targets = customArtistProfiles.filter((p) => !p.photoUrl && isValidArtistName(p.name));
      if (targets.length > 0) {
        let latest = customArtistProfiles;
        const batchSize = 4;
        for (let i = 0; i < Math.min(targets.length, 24); i += batchSize) {
          const batch = targets.slice(i, i + batchSize);
          const found = await Promise.all(
            batch.map(async (p) => ({
              name: p.name,
              photoUrl: await fetchSingleProfilePhoto(p.name),
            }))
          );
          for (const item of found) {
            if (item.photoUrl) {
              latest = upsertCustomArtistProfile({ name: item.name, photoUrl: item.photoUrl }).profiles;
            }
          }
        }
        setCustomArtistProfiles(latest);
      }
      if (authenticated) {
        try {
          const res = await spotifyApi.getFollowedArtists(30);
          setFollowedArtists(res.artists?.items || []);
        } catch {
          // ignore if Spotify not ready
        }
      }
    } finally {
      setRefreshingAllProfiles(false);
    }
  };

  const handleTriggerArtistAudioUpload = (artistOverride?: string, mode: 'files' | 'folder' = 'files') => {
    audioUploadArtistRef.current = artistOverride?.trim() || undefined;
    if (mode === 'folder') {
      artistFolderInputRef.current?.click();
    } else {
      artistAudioInputRef.current?.click();
    }
  };

  const handleArtistAudioSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    const files = fileList ? Array.from(fileList) : [];
    const targetArtist = audioUploadArtistRef.current;
    e.target.value = '';
    audioUploadArtistRef.current = undefined;
    if (files.length === 0) return;

    setUploadingByArtist(true);
    setUploadProgress({
      totalArtists: 1,
      completedArtists: 0,
      currentArtist: targetArtist || (isEs ? 'Agrupando artistas...' : 'Grouping artists...'),
      totalFiles: files.length,
      completedFiles: 0,
      currentFile: '',
    });
    try {
      const result = await uploadLocalAudio(files, {
        artistOverride: targetArtist,
        sortByArtistAndOrder: true,
        onProgress: (progress) => setUploadProgress(progress),
      });
      if (result.savedArtists.length > 0) {
        for (const artistName of result.savedArtists) {
          const lower = artistName.trim().toLowerCase();
          if (!lower || !isValidArtistName(artistName)) continue;
          const hasPhoto = localTracks.some(
            (tr) => tr.artist.trim().toLowerCase() === lower && Boolean(tr.artistImageUrl)
          );
          if (!hasPhoto) {
            await fetchArtistPhoto(artistName, { silent: true });
          }
        }
      }
      if (targetArtist) {
        setSelectedArtistKey(targetArtist.trim().toLowerCase());
      } else {
        setUploadArtistName('');
        setArtistUploadOpen(false);
      }
    } finally {
      setUploadingByArtist(false);
      setUploadProgress(null);
    }
  };

  useEffect(() => {
    setTab(initialTab);
    if (initialPlaylistId) {
      setExpandedLocalId(initialPlaylistId);
    }
    if (initialArtistName) {
      setSelectedArtistKey(initialArtistName.trim().toLowerCase());
    } else {
      setSelectedArtistKey(null);
    }
    setSelectedAlbumKey(null);
  }, [initialArtistName, initialPlaylistId, initialTab, resetKey]);

  useEffect(() => {
    if (!authenticated) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        if (tab === 'tracks') {
          const res = await spotifyApi.getSavedTracks(40, 0);
          if (cancelled) return;
          const items = (res.items || []).map((i) => i.track).filter(Boolean);
          setSavedTracks(items);
          if (items.length > 0) syncLikedStatus(items.map((tr) => tr.id));
        } else if (tab === 'albums') {
          const res = await spotifyApi.getSavedAlbums(30, 0);
          if (cancelled) return;
          setSavedAlbums((res.items || []).map((i) => i.album).filter(Boolean));
        } else if (tab === 'artists') {
          const res = await spotifyApi.getFollowedArtists(30);
          if (cancelled) return;
          setFollowedArtists(res.artists?.items || []);
        }
      } catch {
        // handled cleanly with empty state
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, syncLikedStatus, tab]);

  const normalized = filterText.trim().toLowerCase();
  const localTrackMap = useMemo(
    () => new Map(localTracks.map((item) => [item.id, item])),
    [localTracks]
  );

  const filteredLocalPlaylists = useMemo(
    () =>
      localPlaylists.filter(
        (p) =>
          !normalized ||
          p.name.toLowerCase().includes(normalized) ||
          (p.description || '').toLowerCase().includes(normalized)
      ),
    [localPlaylists, normalized]
  );

  const filteredLikedLocal = useMemo(
    () =>
      localTracks.filter(
        (tr) =>
          likedLocalIds.has(tr.id) &&
          (!normalized ||
            tr.name.toLowerCase().includes(normalized) ||
            tr.artist.toLowerCase().includes(normalized))
      ),
    [likedLocalIds, localTracks, normalized]
  );

  const filteredPlaylists = useMemo(
    () =>
      playlists.filter(
        (p) =>
          !normalized ||
          p.name.toLowerCase().includes(normalized) ||
          (p.owner?.display_name || '').toLowerCase().includes(normalized)
      ),
    [normalized, playlists]
  );

  const filteredTracks = useMemo(
    () =>
      savedTracks.filter(
        (tr) =>
          !normalized ||
          tr.name.toLowerCase().includes(normalized) ||
          tr.artists.some((a) => a.name.toLowerCase().includes(normalized))
      ),
    [normalized, savedTracks]
  );

  const filteredAlbums = useMemo(
    () =>
      savedAlbums.filter(
        (al) =>
          !normalized ||
          al.name.toLowerCase().includes(normalized) ||
          al.artists.some((a) => a.name.toLowerCase().includes(normalized))
      ),
    [normalized, savedAlbums]
  );

  const localAlbumGroups = useMemo(() => {
    void analysisVersion;
    const map = new Map<
      string,
      {
        key: string;
        name: string;
        artists: Set<string>;
        genres: Set<string>;
        tracks: LocalAudioTrack[];
        coverUrl?: string;
        minBpm: number | null;
        maxBpm: number | null;
        totalDurationMs: number;
      }
    >();
    for (const track of localTracks) {
      const albumName = (track.album || '').trim() || (isEs ? 'Sencillos / Sin álbum' : 'Singles / No album');
      const key = albumName.toLowerCase();
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          name: albumName,
          artists: new Set(),
          genres: new Set(),
          tracks: [],
          minBpm: null,
          maxBpm: null,
          totalDurationMs: 0,
        };
        map.set(key, group);
      }
      group.tracks.push(track);
      group.totalDurationMs += track.durationMs || 0;
      if (track.artist.trim()) group.artists.add(track.artist.trim());
      const feat = resolveTrackFeatures(track, getTrackAnalysis(track.id));
      if (feat.genre) group.genres.add(feat.genre);
      if (feat.bpm) {
        const rounded = Math.round(feat.bpm);
        group.minBpm = group.minBpm === null ? rounded : Math.min(group.minBpm, rounded);
        group.maxBpm = group.maxBpm === null ? rounded : Math.max(group.maxBpm, rounded);
      }
      if (!group.coverUrl && (track.coverDataUrl || track.artistImageUrl)) {
        group.coverUrl = track.coverDataUrl || track.artistImageUrl;
      }
    }
    return Array.from(map.values()).sort((a, b) =>
      compareNaturalOrder(a.name, b.name, isEs ? 'es' : 'en')
    );
  }, [analysisVersion, getTrackAnalysis, isEs, localTracks]);

  const filteredLocalAlbums = useMemo(() => {
    if (!normalized) return localAlbumGroups;
    return localAlbumGroups.filter(
      (al) =>
        al.name.toLowerCase().includes(normalized) ||
        Array.from(al.artists).some((a) => a.toLowerCase().includes(normalized)) ||
        Array.from(al.genres).some((g) => g.toLowerCase().includes(normalized))
    );
  }, [localAlbumGroups, normalized]);

  const selectedLocalAlbum = useMemo(
    () =>
      selectedAlbumKey
        ? localAlbumGroups.find((al) => al.key === selectedAlbumKey) || null
        : null,
    [localAlbumGroups, selectedAlbumKey]
  );

  const filteredArtists = useMemo(
    () =>
      followedArtists.filter((ar) => !normalized || ar.name.toLowerCase().includes(normalized)),
    [followedArtists, normalized]
  );

  const {
    allLocalArtistFolders,
    localArtistFolders,
    excludedArtistFolders,
  } = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        name: string;
        tracks: typeof localTracks;
        photoUrl?: string;
        coverUrl?: string;
        genre?: string;
        bio?: string;
        isCustomProfile: boolean;
        totalDurationMs: number;
        validation: ReturnType<typeof analyzeArtistCandidate>;
      }
    >();

    for (const profile of customArtistProfiles) {
      const key = normalizeArtistProfileKey(profile.name);
      if (!key) continue;
      groups.set(key, {
        key,
        name: profile.name,
        tracks: [],
        photoUrl: profile.photoUrl,
        genre: profile.genre,
        bio: profile.bio,
        isCustomProfile: true,
        totalDurationMs: 0,
        validation: analyzeArtistCandidate(profile.name),
      });
    }

    for (const track of localTracks) {
      const cleanName = (track.artist || '').trim();
      const displayName = cleanName || (isEs ? 'Archivo local' : 'Local file');
      const key = cleanName.toLowerCase() || 'archivo local';
      let folder = groups.get(key);
      if (!folder) {
        folder = {
          key,
          name: displayName,
          tracks: [],
          isCustomProfile: false,
          totalDurationMs: 0,
          validation: analyzeArtistCandidate(displayName),
        };
        groups.set(key, folder);
      }
      folder.tracks.push(track);
      folder.totalDurationMs += track.durationMs || 0;
      if (!folder.photoUrl && track.artistImageUrl) {
        folder.photoUrl = track.artistImageUrl;
      }
      if (!folder.coverUrl && track.coverDataUrl) {
        folder.coverUrl = track.coverDataUrl;
      }
      if (!folder.genre && track.genre) {
        folder.genre = track.genre;
      }
    }

    const list = Array.from(groups.values()).sort((a, b) =>
      compareNaturalOrder(a.name, b.name, isEs ? 'es' : 'en')
    );
    for (const folder of list) {
      folder.tracks.sort((a, b) =>
        compareNaturalOrder(a.fileName || a.name, b.fileName || b.name, isEs ? 'es' : 'en')
      );
    }

    return {
      allLocalArtistFolders: list,
      localArtistFolders: list.filter((folder) => folder.validation.isValid),
      excludedArtistFolders: list.filter((folder) => !folder.validation.isValid),
    };
  }, [customArtistProfiles, isEs, localTracks]);

  const missingSavedArtistsCount = useMemo(() => {
    const existing = new Set(localArtistFolders.map((f) => f.key));
    return SAVED_ARTISTS.filter((name) => {
      const key = normalizeArtistProfileKey(name);
      return key && !existing.has(key) && isValidArtistName(name);
    }).length;
  }, [localArtistFolders]);

  const newProfileValidation = useMemo(
    () => (newProfileName.trim() ? analyzeArtistCandidate(newProfileName) : null),
    [newProfileName]
  );

  const uploadArtistValidation = useMemo(
    () => (uploadArtistName.trim() ? analyzeArtistCandidate(uploadArtistName) : null),
    [uploadArtistName]
  );

  const filteredLocalArtistFolders = useMemo(() => {
    if (!normalized) return localArtistFolders;
    return localArtistFolders.filter(
      (folder) =>
        folder.name.toLowerCase().includes(normalized) ||
        folder.tracks.some(
          (tr) =>
            tr.name.toLowerCase().includes(normalized) ||
            (tr.album || '').toLowerCase().includes(normalized)
        )
    );
  }, [localArtistFolders, normalized]);

  const localArtistKeys = useMemo(
    () =>
      new Set(
        localArtistFolders.filter((folder) => folder.tracks.length > 0).map((folder) => folder.key)
      ),
    [localArtistFolders]
  );

  const localProfileKeys = useMemo(
    () => new Set(localArtistFolders.map((folder) => folder.key)),
    [localArtistFolders]
  );

  const localArtistPhotosMap = useMemo(() => {
    const map: Record<string, string> = {};
    for (const folder of localArtistFolders) {
      const url = folder.photoUrl || folder.coverUrl;
      if (url) map[folder.key] = url;
    }
    return map;
  }, [localArtistFolders]);

  const selectedArtistFolder = useMemo(
    () =>
      selectedArtistKey
        ? allLocalArtistFolders.find((folder) => folder.key === selectedArtistKey) || null
        : null,
    [allLocalArtistFolders, selectedArtistKey]
  );

  const selectedArtistTracks = useMemo(() => {
    if (!selectedArtistFolder) return [];
    if (!normalized) return selectedArtistFolder.tracks;
    return selectedArtistFolder.tracks.filter(
      (tr) =>
        tr.name.toLowerCase().includes(normalized) ||
        (tr.album || '').toLowerCase().includes(normalized) ||
        selectedArtistFolder.name.toLowerCase().includes(normalized)
    );
  }, [normalized, selectedArtistFolder]);

  const selectedAutomixFolder = useMemo(
    () =>
      automixArtistKey
        ? localArtistFolders.find((folder) => folder.key === automixArtistKey) || null
        : null,
    [automixArtistKey, localArtistFolders]
  );

  const selectedAutomixTracks = useMemo(
    () => (selectedAutomixFolder ? selectedAutomixFolder.tracks : []),
    [selectedAutomixFolder]
  );

  const handleCreateLocal = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPlaylistName.trim()) return;
    const created = await createLocalPlaylist(newPlaylistName, newPlaylistDesc);
    if (created) {
      setNewPlaylistName('');
      setNewPlaylistDesc('');
      setCreatingOpen(false);
      setExpandedLocalId(created.id);
    }
  };

  const handleSavePlaylistEdit = async (e: React.FormEvent, playlistId: string) => {
    e.preventDefault();
    if (!editPlaylistName.trim()) return;
    await updateLocalPlaylist(playlistId, {
      name: editPlaylistName.trim(),
      description: editPlaylistDesc.trim(),
    });
    setEditingPlaylistId(null);
  };

  const handleAddSimilarToPlaylist = async (playlistId: string, tracksInPl: LocalAudioTrack[]) => {
    if (tracksInPl.length === 0) return;
    const anchor = tracksInPl[tracksInPl.length - 1];
    const inPlIds = new Set(tracksInPl.map((tr) => tr.id));
    const candidates = localTracks.filter((tr) => !inPlIds.has(tr.id));
    if (candidates.length === 0) {
      notify(isEs ? 'Ya incluiste todas las canciones locales.' : 'All local tracks are already in this playlist.', 'info');
      return;
    }
    const matches = findSimilarTracks(anchor, candidates, {
      limit: 3,
      getAnalysis: getTrackAnalysis,
    });
    if (matches.length === 0) {
      notify(isEs ? 'No se encontraron canciones similares.' : 'No similar songs found.', 'info');
      return;
    }
    for (const m of matches) {
      await addTrackToLocalPlaylist(playlistId, m.trackB.id);
    }
    notify(
      isEs
        ? `Se añadieron ${matches.length} canciones similares a "${anchor.name}".`
        : `Added ${matches.length} songs similar to "${anchor.name}".`,
      'success'
    );
  };

  const handleImportPlaylistsBatch = async (
    imported: Array<{ name: string; description?: string; trackIds: string[] }>
  ) => {
    const existingNames = new Set(localPlaylists.map((pl) => pl.name.trim().toLowerCase()));
    const validLocalTrackIds = new Set(localTracks.map((tr) => tr.id));
    let createdCount = 0;

    for (const pl of imported) {
      const normalizedName = pl.name.trim().toLowerCase();
      if (!normalizedName || existingNames.has(normalizedName)) continue;
      const created = await createLocalPlaylist(pl.name.trim(), pl.description || '');
      if (created) {
        existingNames.add(normalizedName);
        createdCount += 1;
        for (const tid of pl.trackIds) {
          if (validLocalTrackIds.has(tid)) {
            await addTrackToLocalPlaylist(created.id, tid);
          }
        }
      }
    }

    if (createdCount > 0) {
      notify(
        isEs
          ? `Se importaron ${createdCount} playlists nuevas.`
          : `Imported ${createdCount} new playlists.`,
        'success'
      );
    }
  };

  const handleExportLocalPlaylists = () => {
    try {
      const bundle = buildPlaylistExportBundle(localPlaylists);
      const stamp = new Date().toISOString().slice(0, 10);
      triggerJsonDownload(bundle, `drck-evento-playlists-${stamp}.json`);
      notify(
        isEs
          ? 'Respaldo JSON de playlists descargado.'
          : 'JSON playlist backup downloaded.',
        'success'
      );
    } catch {
      notify(isEs ? 'No se pudo exportar el respaldo JSON.' : 'Failed to export JSON backup.', 'error');
    }
  };

  const handleImportLocalPlaylistsFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';
    try {
      const text = await file.text();
      const parsed = parseImportedPlaylistsJson(text);
      await handleImportPlaylistsBatch(parsed.playlists);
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

  const tabs: Array<{ id: typeof tab; label: string }> = [
    { id: 'playlists', label: t.nav.playlists },
    { id: 'catalog', label: isEs ? 'Catálogo' : 'Catalog' },
    { id: 'tracks', label: t.nav.likedSongs },
    { id: 'albums', label: t.nav.albums },
    { id: 'artists', label: t.nav.artists },
  ];

  const isAnyAutomixOpen =
    tab === 'artists' && (selectedArtistFolder ? artistAutomixOpen : automixOpen);
  const hideLibraryChrome = true;

  useEffect(() => {
    onAutomixModeChange?.(isAnyAutomixOpen);
  }, [isAnyAutomixOpen, onAutomixModeChange]);

  useEffect(() => {
    return () => {
      onAutomixModeChange?.(false);
    };
  }, [onAutomixModeChange]);

  return (
    <div className={hideLibraryChrome ? 'space-y-3 pb-10' : 'space-y-6 pb-10'}>
      {!hideLibraryChrome && (
        <div className="flex flex-wrap items-center justify-between gap-4">
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">{t.library.title}</h1>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setTab('playlists');
                setCreatingOpen((prev) => !prev);
              }}
              className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>{isEs ? 'Nueva playlist local' : 'New local playlist'}</span>
            </button>

            {authenticated && (
              <button
                type="button"
                onClick={() => onOpenCreatePlaylist()}
                className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-bold flex items-center gap-1.5 transition-colors whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>{t.library.createPlaylist}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Inline Local Playlist Creator */}
      {!hideLibraryChrome && creatingOpen && (
        <form
          onSubmit={handleCreateLocal}
          className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/35 p-4 flex flex-wrap items-end gap-3"
        >
          <label className="flex-1 min-w-[200px] space-y-1">
            <span className="text-[11px] font-semibold text-[#c4c4c4] block">
              {isEs ? 'Nombre de la playlist local' : 'Local playlist name'}
            </span>
            <input
              type="text"
              required
              value={newPlaylistName}
              onChange={(e) => setNewPlaylistName(e.target.value)}
              placeholder={isEs ? 'Ej. Para entrenar, Favoritas...' : 'e.g. Workout, Favorites...'}
              className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
            />
          </label>
          <label className="flex-1 min-w-[200px] space-y-1">
            <span className="text-[11px] font-semibold text-[#c4c4c4] block">
              {isEs ? 'Descripción (opcional)' : 'Description (optional)'}
            </span>
            <input
              type="text"
              value={newPlaylistDesc}
              onChange={(e) => setNewPlaylistDesc(e.target.value)}
              placeholder={isEs ? 'Opcional' : 'Optional'}
              className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
            />
          </label>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setCreatingOpen(false)}
              className="h-9 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
            >
              {t.common.cancel}
            </button>
            <button
              type="submit"
              className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold"
            >
              {isEs ? 'Crear' : 'Create'}
            </button>
          </div>
        </form>
      )}

      {!hideLibraryChrome && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5 flex-wrap">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setSelectedArtistKey(null);
                }}
                className={`h-8 px-4 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                  tab === item.id
                    ? 'bg-white text-black'
                    : 'bg-[#161616] text-[#d4d4d4] hover:bg-[#222222] hover:text-white'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-[#c4c4c4] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder={t.library.filterPlaceholder}
              className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#131313] text-xs text-white placeholder:text-[#c4c4c4] border border-white/[0.08] focus:border-white/25 focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* PLAYLISTS TAB */}
      {tab === 'playlists' && (
        <div className="space-y-8">
          <section className="space-y-3">
            <CloudPlaylistFolderBar showFolderGrid />
          </section>

          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                <ListMusic className="w-5 h-5 text-[#ff6b00]" />
                <span>
                  {isEs ? 'Playlists locales' : 'Local playlists'} ({filteredLocalPlaylists.length})
                </span>
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={importPlaylistsInputRef}
                  type="file"
                  accept="application/json,.json"
                  className="hidden"
                  onChange={(e) => void handleImportLocalPlaylistsFile(e)}
                />
                <button
                  type="button"
                  onClick={() => navigate({ name: 'library', tab: 'catalog' })}
                  className="h-8 px-3 rounded-full bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Search className="w-3.5 h-3.5 text-[#ff6b00]" />
                  <span>{isEs ? 'Catálogo online' : 'Online catalog'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleExportLocalPlaylists}
                  className="h-8 px-3 rounded-full bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5 text-[#ff6b00]" />
                  <span>{isEs ? 'Exportar JSON' : 'Export JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => importPlaylistsInputRef.current?.click()}
                  className="h-8 px-3 rounded-full bg-[#141414] hover:bg-[#1f1f1f] border border-white/10 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#ff6b00]" />
                  <span>{isEs ? 'Importar JSON' : 'Import JSON'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingOpen((prev) => !prev)}
                  className="h-8 px-3.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{isEs ? 'Nueva playlist local' : 'New local playlist'}</span>
                </button>
              </div>
            </div>

            {creatingOpen && (
              <form
                onSubmit={handleCreateLocal}
                className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/35 p-4 flex flex-wrap items-end gap-3"
              >
                <label className="flex-1 min-w-[200px] space-y-1">
                  <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                    {isEs ? 'Nombre de la playlist local' : 'Local playlist name'}
                  </span>
                  <input
                    type="text"
                    required
                    value={newPlaylistName}
                    onChange={(e) => setNewPlaylistName(e.target.value)}
                    placeholder={isEs ? 'Ej. Para entrenar, Favoritas...' : 'e.g. Workout, Favorites...'}
                    className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                  />
                </label>
                <label className="flex-1 min-w-[200px] space-y-1">
                  <span className="text-[11px] font-semibold text-[#c4c4c4] block">
                    {isEs ? 'Descripción (opcional)' : 'Description (optional)'}
                  </span>
                  <input
                    type="text"
                    value={newPlaylistDesc}
                    onChange={(e) => setNewPlaylistDesc(e.target.value)}
                    placeholder={isEs ? 'Opcional' : 'Optional'}
                    className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                  />
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCreatingOpen(false)}
                    className="h-9 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                  >
                    {t.common.cancel}
                  </button>
                  <button
                    type="submit"
                    className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold"
                  >
                    {isEs ? 'Crear' : 'Create'}
                  </button>
                </div>
              </form>
            )}

            {filteredLocalPlaylists.length === 0 ? (
              <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                {isEs
                  ? 'Todavía no tienes playlists locales. Pulsa "Nueva playlist local" para agrupar tus audios guardados.'
                  : 'No local playlists yet. Click "New local playlist" to organize your saved audio.'}
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {filteredLocalPlaylists.map((pl) => {
                  const isExpanded = expandedLocalId === pl.id;
                  const tracksInPl = pl.trackIds
                    .map((id) => localTrackMap.get(id))
                    .filter((item): item is NonNullable<typeof item> => Boolean(item));
                  const availableToAdd = localTracks.filter((item) => !pl.trackIds.includes(item.id));
                  const cover = tracksInPl[0]?.artistImageUrl || tracksInPl[0]?.coverDataUrl;

                  return (
                    <div
                      key={pl.id}
                      className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] overflow-hidden"
                    >
                      <div className="p-4 flex items-center gap-3.5">
                        <div className="w-14 h-14 rounded-xl bg-[#181818] overflow-hidden flex items-center justify-center shrink-0">
                          {cover ? (
                            <img src={cover} alt={pl.name} className="w-full h-full object-cover" />
                          ) : (
                            <ListMusic className="w-6 h-6 text-[#ff6b00]" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <h3 className="font-display text-base font-bold text-white truncate">
                            {pl.name}
                          </h3>
                          {pl.description && (
                            <p className="text-xs text-[#c4c4c4] truncate">{pl.description}</p>
                          )}
                          <p className="text-[11px] text-[#a6a6a6] mt-0.5">
                            {tracksInPl.length} {isEs ? 'canciones disponibles' : 'tracks ready'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => playLocalPlaylist(pl)}
                            aria-label={`Reproducir ${pl.name}`}
                            className="w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center"
                          >
                            <Play className="w-4 h-4 fill-black ml-0.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setExpandedLocalId(isExpanded ? null : pl.id)}
                            className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                          >
                            {isExpanded ? (isEs ? 'Ocultar' : 'Hide') : isEs ? 'Editar' : 'Edit'}
                          </button>
                          <button
                            type="button"
                            onClick={() => deleteLocalPlaylist(pl.id)}
                            aria-label={isEs ? 'Eliminar playlist' : 'Delete playlist'}
                            className="w-8 h-8 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-red-400 hover:bg-white/5"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-white/[0.06] p-4 space-y-3 bg-[#080808]">
                          {/* Playlist Metadata Editor & Smart Actions */}
                          {editingPlaylistId === pl.id ? (
                            <form
                              onSubmit={(e) => void handleSavePlaylistEdit(e, pl.id)}
                              className="flex flex-wrap items-end gap-2 pb-2 border-b border-white/[0.06]"
                            >
                              <input
                                type="text"
                                required
                                value={editPlaylistName}
                                onChange={(e) => setEditPlaylistName(e.target.value)}
                                placeholder={isEs ? 'Nombre' : 'Name'}
                                className="flex-1 min-w-[140px] h-8 px-2.5 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                              />
                              <input
                                type="text"
                                value={editPlaylistDesc}
                                onChange={(e) => setEditPlaylistDesc(e.target.value)}
                                placeholder={isEs ? 'Descripción' : 'Description'}
                                className="flex-1 min-w-[140px] h-8 px-2.5 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                              />
                              <button
                                type="submit"
                                className="h-8 px-3 rounded-full bg-[#ff6b00] text-black text-xs font-bold inline-flex items-center gap-1"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>{isEs ? 'Guardar' : 'Save'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingPlaylistId(null)}
                                className="h-8 px-2.5 rounded-full bg-white/10 text-xs text-white"
                              >
                                {t.common.cancel}
                              </button>
                            </form>
                          ) : (
                            <div className="flex flex-wrap items-center gap-1.5 pb-2 border-b border-white/[0.06]">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPlaylistId(pl.id);
                                  setEditPlaylistName(pl.name);
                                  setEditPlaylistDesc(pl.description || '');
                                }}
                                className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white inline-flex items-center gap-1"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>{isEs ? 'Renombrar' : 'Rename'}</span>
                              </button>
                              {tracksInPl.length >= 2 && (
                                <button
                                  type="button"
                                  onClick={() => sortLocalPlaylistHarmonically(pl.id)}
                                  className="h-7 px-2.5 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff6b00] hover:text-black text-[11px] font-semibold inline-flex items-center gap-1 transition-colors"
                                >
                                  <Sparkles className="w-3 h-3" />
                                  <span>{isEs ? 'Orden armónico' : 'Harmonic sort'}</span>
                                </button>
                              )}
                              {tracksInPl.length >= 1 && availableToAdd.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => void handleAddSimilarToPlaylist(pl.id, tracksInPl)}
                                  className="h-7 px-2.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-[11px] font-semibold text-white inline-flex items-center gap-1"
                                >
                                  <GitCompareArrows className="w-3 h-3 text-[#ff6b00]" />
                                  <span>{isEs ? 'Añadir similares' : 'Add similar'}</span>
                                </button>
                              )}
                            </div>
                          )}

                          {availableToAdd.length > 0 && (
                            <div className="flex items-center gap-2">
                              <select
                                defaultValue=""
                                onChange={(e) => {
                                  const val = e.target.value;
                                  if (val) addTrackToLocalPlaylist(pl.id, val);
                                  e.target.value = '';
                                }}
                                className="flex-1 h-8 px-2.5 rounded-lg bg-[#161616] text-xs text-white border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                              >
                                <option value="">
                                  {isEs ? '+ Añadir audio local...' : '+ Add local audio...'}
                                </option>
                                {availableToAdd.map((tr) => (
                                  <option key={tr.id} value={tr.id}>
                                    {tr.name} — {tr.artist}
                                  </option>
                                ))}
                              </select>
                            </div>
                          )}

                          {tracksInPl.length === 0 ? (
                            <p className="text-xs text-[#a6a6a6]">
                              {isEs
                                ? 'Añade tus canciones locales usando el menú desplegable de arriba.'
                                : 'Add local songs using the dropdown above.'}
                            </p>
                          ) : (
                            <div className="space-y-1">
                              {tracksInPl.map((tr, idx) => {
                                const feat = resolveTrackFeatures(tr, getTrackAnalysis(tr.id));
                                return (
                                  <div
                                    key={tr.id}
                                    className="flex items-center gap-2 px-2 py-1.5 rounded-lg hover:bg-white/[0.05]"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => playLocalPlaylist(pl, tr.id)}
                                      className="w-7 h-7 rounded-full bg-white/10 hover:bg-[#ff6b00] hover:text-black flex items-center justify-center shrink-0"
                                      aria-label={`Reproducir ${tr.name}`}
                                    >
                                      <Play className="w-3 h-3 fill-current ml-0.5" />
                                    </button>
                                    <div className="min-w-0 flex-1">
                                      <div className="text-xs font-semibold text-white truncate">
                                        {tr.name}
                                      </div>
                                      <div className="text-[11px] text-[#c4c4c4] truncate tabular-nums">
                                        {tr.artist}
                                        {feat.bpm ? ` · ${Math.round(feat.bpm)} BPM` : ''}
                                        {feat.camelot ? ` · ${feat.camelot}` : ''}
                                      </div>
                                    </div>
                                    <button
                                      type="button"
                                      disabled={idx === 0}
                                      onClick={() => reorderLocalPlaylistTracks(pl.id, idx, idx - 1)}
                                      aria-label={isEs ? 'Subir' : 'Move up'}
                                      className="w-6 h-6 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-white disabled:opacity-25 shrink-0"
                                    >
                                      <ArrowUp className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      disabled={idx === tracksInPl.length - 1}
                                      onClick={() => reorderLocalPlaylistTracks(pl.id, idx, idx + 1)}
                                      aria-label={isEs ? 'Bajar' : 'Move down'}
                                      className="w-6 h-6 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-white disabled:opacity-25 shrink-0"
                                    >
                                      <ArrowDown className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => navigate({ name: 'analyze', trackId: tr.id })}
                                      title={isEs ? 'Similares' : 'Similar'}
                                      aria-label={isEs ? 'Similares' : 'Similar'}
                                      className="w-6 h-6 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-[#ff6b00] shrink-0"
                                    >
                                      <GitCompareArrows className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => removeTrackFromLocalPlaylist(pl.id, tr.id)}
                                      aria-label={isEs ? 'Quitar de playlist' : 'Remove from playlist'}
                                      className="w-7 h-7 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-red-400 shrink-0"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {authenticated ? (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Spotify</h2>
              {filteredPlaylists.length > 0 ? (
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                  {filteredPlaylists.map((pl) => (
                    <MediaCard
                      key={pl.id}
                      title={pl.name}
                      subtitle={`${pl.owner?.display_name || 'Playlist'} · ${pl.tracks?.total ?? pl.items?.total ?? 0} ${t.common.tracksCount}`}
                      images={pl.images}
                      kind="playlist"
                      onClick={() => navigate({ name: 'playlist', id: pl.id })}
                    />
                  ))}
                </div>
              ) : (
                <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                  {t.library.emptyItems}
                </div>
              )}
            </section>
          ) : (
            <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-5 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-[#d4d4d4] max-w-xl">{t.library.emptyConnect}</p>
              <button
                type="button"
                onClick={() => navigate({ name: 'drive' })}
                className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold whitespace-nowrap cursor-pointer"
              >
                {t.topbar.connect}
              </button>
            </div>
          )}
        </div>
      )}

      {/* CATALOG EXPLORER TAB */}
      {tab === 'catalog' && (
        <LibraryCatalogPanel onImportPlaylists={handleImportPlaylistsBatch} />
      )}

      {/* LIKED SONGS TAB */}
      {tab === 'tracks' && (
        <div className="space-y-8">
          <section className="space-y-3">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <Heart className="w-5 h-5 text-[#ff6b00] fill-[#ff6b00]" />
              <span>
                {isEs ? 'Favoritas locales' : 'Local favorites'} ({filteredLikedLocal.length})
              </span>
            </h2>
            <MusicFolderTable
              tracks={filteredLikedLocal}
              showHeaderWhenEmpty
            />
          </section>

          {authenticated && (
            <section className="space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Spotify</h2>
              {loading ? (
                <div className="space-y-2">
                  {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
                  ))}
                </div>
              ) : filteredTracks.length > 0 ? (
                <TrackList
                  tracks={filteredTracks}
                  onOpenCreateWithTrack={(tr) => onOpenCreatePlaylist(tr)}
                />
              ) : (
                <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                  {t.library.emptyItems}
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {/* ALBUMS TAB */}
      {tab === 'albums' && (
        <div className="space-y-8">
          {selectedLocalAlbum ? (
            <section className="space-y-4">
              <button
                type="button"
                onClick={() => setSelectedAlbumKey(null)}
                className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>{isEs ? 'Todos los álbumes' : 'All albums'}</span>
              </button>

              <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-5 flex flex-wrap items-end gap-5">
                <div className="w-24 h-24 sm:w-28 sm:h-28 rounded-xl bg-[#181818] overflow-hidden flex items-center justify-center shrink-0">
                  {selectedLocalAlbum.coverUrl ? (
                    <img
                      src={selectedLocalAlbum.coverUrl}
                      alt={selectedLocalAlbum.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Disc3 className="w-10 h-10 text-[#ff6b00]" />
                  )}
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-[#ff6b00]">
                    {isEs ? 'Álbum local' : 'Local album'}
                  </div>
                  <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-white truncate">
                    {selectedLocalAlbum.name}
                  </h2>
                  <p className="text-xs text-[#c4c4c4] tabular-nums">
                    {Array.from(selectedLocalAlbum.artists).slice(0, 3).join(', ') || 'Archivo local'}
                    {' · '}
                    {selectedLocalAlbum.tracks.length} {isEs ? 'canciones' : 'tracks'}
                    {selectedLocalAlbum.minBpm !== null
                      ? ` · ${
                          selectedLocalAlbum.minBpm === selectedLocalAlbum.maxBpm
                            ? `${selectedLocalAlbum.minBpm} BPM`
                            : `${selectedLocalAlbum.minBpm}–${selectedLocalAlbum.maxBpm} BPM`
                        }`
                      : ''}
                    {selectedLocalAlbum.genres.size > 0
                      ? ` · ${Array.from(selectedLocalAlbum.genres).slice(0, 2).join(', ')}`
                      : ''}
                  </p>
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => playLocalTracks(selectedLocalAlbum.tracks)}
                      className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3.5 h-3.5 fill-black" />
                      <span>{isEs ? 'Reproducir álbum' : 'Play album'}</span>
                    </button>
                  </div>
                </div>
              </div>

              <MusicFolderTable
                tracks={selectedLocalAlbum.tracks}
                showHeaderWhenEmpty
                onPlayTrack={(tr) => playLocalTracks(selectedLocalAlbum.tracks, tr.id)}
              />
            </section>
          ) : (
            <>
              <section className="space-y-3">
                <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                  <Disc3 className="w-5 h-5 text-[#ff6b00]" />
                  <span>
                    {isEs ? 'Álbumes locales' : 'Local albums'} ({filteredLocalAlbums.length})
                  </span>
                </h2>
                {filteredLocalAlbums.length === 0 ? (
                  <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                    {isEs
                      ? 'Sube canciones con etiqueta de álbum para agruparlas aquí automáticamente.'
                      : 'Upload songs with album tags to group them here automatically.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                    {filteredLocalAlbums.map((al) => (
                      <LocalAlbumCard
                        key={al.key}
                        albumKey={al.key}
                        name={al.name}
                        coverUrl={al.coverUrl}
                        tracks={al.tracks}
                        minBpm={al.minBpm}
                        isEs={isEs}
                        onSelect={setSelectedAlbumKey}
                        onPlay={handlePlayAlbumTracks}
                      />
                    ))}
                  </div>
                )}
              </section>

              {authenticated && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-bold text-white">Spotify</h2>
                  {loading ? (
                    <div className="space-y-2">
                      {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
                      ))}
                    </div>
                  ) : filteredAlbums.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                      {filteredAlbums.map((al) => (
                        <MediaCard
                          key={al.id}
                          title={al.name}
                          subtitle={al.artists.map((a) => a.name).join(', ')}
                          images={al.images}
                          kind="album"
                          onClick={() => navigate({ name: 'album', id: al.id })}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                      {t.library.emptyItems}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}

      {/* ARTISTS TAB */}
      {tab === 'artists' && (
        <div className="space-y-6">
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            onChange={(e) => void handlePhotoFileSelected(e)}
            className="hidden"
          />
          <input
            ref={artistAudioInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm"
            multiple
            onChange={(e) => void handleArtistAudioSelected(e)}
            className="hidden"
          />
          <input
            ref={artistFolderInputRef}
            type="file"
            accept="audio/*,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm"
            multiple
            {...({ webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
            onChange={(e) => void handleArtistAudioSelected(e)}
            className="hidden"
          />
          {selectedArtistFolder ? (
            <section className={artistAutomixOpen ? 'space-y-3' : 'space-y-6'}>
              {!artistAutomixOpen && (
                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedArtistKey(null);
                      setEditingProfileOpen(false);
                    }}
                    className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>{isEs ? 'Todos los artistas' : 'All artists'}</span>
                  </button>
                </div>
              )}

              <div className="rounded-2xl bg-gradient-to-br from-[#2a1103] via-[#0a0a0a] to-[#000000] border border-[#ff6b00]/25 p-6 flex flex-col sm:flex-row sm:items-end gap-6">
                <button
                  type="button"
                  onClick={() =>
                    handleTriggerPhotoUpload(
                      selectedArtistFolder.name,
                      selectedArtistFolder.tracks[0]?.id
                    )
                  }
                  title={isEs ? 'Cambiar foto de perfil' : 'Change profile photo'}
                  aria-label={isEs ? 'Cambiar foto de perfil' : 'Change profile photo'}
                  className="group relative w-28 h-28 sm:w-36 sm:h-36 rounded-full bg-[#161616] overflow-hidden flex items-center justify-center shrink-0 shadow-2xl ring-2 ring-[#ff6b00]/60"
                >
                  {selectedArtistFolder.photoUrl || selectedArtistFolder.coverUrl ? (
                    <img
                      src={selectedArtistFolder.photoUrl || selectedArtistFolder.coverUrl}
                      alt={selectedArtistFolder.name}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <Mic2 className="w-12 h-12 text-[#c4c4c4]" />
                  )}
                  <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1 text-white text-[11px] font-bold">
                    <Camera className="w-5 h-5 text-[#ff6b00]" />
                    <span>{isEs ? 'Cambiar' : 'Change'}</span>
                  </span>
                </button>

                <div className="min-w-0 flex-1 space-y-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#ff6b00]">
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{isEs ? 'Perfil de artista' : 'Artist profile'}</span>
                  </span>
                  <h2 className="font-display text-3xl sm:text-4xl font-extrabold text-white truncate">
                    {selectedArtistFolder.name}
                  </h2>
                  <p className="text-xs text-[#cfcfcf]">
                    {selectedArtistFolder.tracks.length}{' '}
                    {selectedArtistFolder.tracks.length === 1
                      ? isEs
                        ? 'canción'
                        : 'song'
                      : isEs
                        ? 'canciones'
                        : 'songs'}
                    {selectedArtistFolder.genre ? ` · ${selectedArtistFolder.genre}` : ''}
                    {selectedArtistFolder.totalDurationMs > 0
                      ? ` · ${formatDuration(selectedArtistFolder.totalDurationMs)}`
                      : ''}
                  </p>
                  {selectedArtistFolder.bio && (
                    <p className="text-xs text-[#d4d4d4]/90 max-w-2xl leading-relaxed">
                      {selectedArtistFolder.bio}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center gap-2.5 pt-2">
                    <button
                      type="button"
                      disabled={selectedArtistFolder.tracks.length === 0}
                      onClick={() => playLocalTracks(selectedArtistFolder.tracks)}
                      className="h-10 px-6 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-45 disabled:cursor-not-allowed text-black text-xs font-bold inline-flex items-center gap-2 transition-transform hover:scale-[1.02]"
                    >
                      <Play className="w-4 h-4 fill-black" />
                      <span>{isEs ? 'Reproducir todo' : 'Play all'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setArtistAutomixOpen((prev) => !prev)}
                      className={`h-10 px-4 rounded-full text-xs font-bold inline-flex items-center gap-2 transition-colors ${
                        artistAutomixOpen
                          ? 'bg-[#3b82f6] text-white'
                          : 'bg-white/10 hover:bg-white/15 text-white'
                      }`}
                    >
                      <SlidersHorizontal className="w-4 h-4" />
                      <span>{isEs ? 'Editor Automix' : 'Automix Editor'}</span>
                    </button>

                    <button
                      type="button"
                      disabled={uploadingByArtist}
                      onClick={() =>
                        handleTriggerArtistAudioUpload(
                          selectedArtistFolder.key === 'archivo local'
                            ? undefined
                            : selectedArtistFolder.name,
                          'files'
                        )
                      }
                      className="h-10 px-4 rounded-full bg-white text-black hover:bg-[#e8e8e8] disabled:opacity-60 text-xs font-bold inline-flex items-center gap-2 transition-colors"
                    >
                      {uploadingByArtist ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
                      ) : (
                        <Upload className="w-4 h-4" />
                      )}
                      <span>{isEs ? 'Subir canciones' : 'Upload songs'}</span>
                    </button>

                    <button
                      type="button"
                      onClick={() =>
                        handleTriggerPhotoUpload(
                          selectedArtistFolder.name,
                          selectedArtistFolder.tracks[0]?.id
                        )
                      }
                      className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <Camera className="w-4 h-4 text-[#ff6b00]" />
                      <span>{isEs ? 'Subir foto' : 'Upload photo'}</span>
                    </button>

                    {selectedArtistFolder.key !== 'archivo local' && (
                      <button
                        type="button"
                        disabled={loadingArtistPhotoKey === selectedArtistFolder.key}
                        onClick={async () => {
                          setLoadingArtistPhotoKey(selectedArtistFolder.key);
                          try {
                            const url = await fetchSingleProfilePhoto(selectedArtistFolder.name, true);
                            if (url) {
                              const res = upsertCustomArtistProfile({
                                name: selectedArtistFolder.name,
                                photoUrl: url,
                              });
                              setCustomArtistProfiles(res.profiles);
                            }
                            if (selectedArtistFolder.tracks.length > 0) {
                              await fetchArtistPhoto(selectedArtistFolder.name, {
                                trackId: selectedArtistFolder.tracks[0]?.id,
                                force: true,
                              });
                            }
                          } finally {
                            setLoadingArtistPhotoKey(null);
                          }
                        }}
                        className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-60 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                      >
                        {loadingArtistPhotoKey === selectedArtistFolder.key ? (
                          <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
                        ) : (
                          <RefreshCw className="w-4 h-4 text-[#ff6b00]" />
                        )}
                        <span>{isEs ? 'Actualizar foto' : 'Refresh photo'}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setEditProfileGenre(selectedArtistFolder.genre || '');
                        setEditProfileBio(selectedArtistFolder.bio || '');
                        setEditingProfileOpen((prev) => !prev);
                      }}
                      className="h-10 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#ff6b00]" />
                      <span>{isEs ? 'Editar perfil' : 'Edit profile'}</span>
                    </button>

                    {selectedArtistFolder.photoUrl && (
                      <button
                        type="button"
                        onClick={() => {
                          const res = upsertCustomArtistProfile({
                            name: selectedArtistFolder.name,
                            photoUrl: null,
                          });
                          setCustomArtistProfiles(res.profiles);
                          if (selectedArtistFolder.tracks.length > 0) {
                            void setLocalArtistPhoto(
                              selectedArtistFolder.name,
                              undefined,
                              selectedArtistFolder.tracks[0]?.id
                            );
                          }
                        }}
                        className="h-10 px-3.5 rounded-full border border-white/15 hover:border-white/40 text-[#d4d4d4] hover:text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <ImageIcon className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Quitar foto' : 'Remove photo'}</span>
                      </button>
                    )}

                    {selectedArtistFolder.isCustomProfile &&
                      selectedArtistFolder.tracks.length === 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const next = removeCustomArtistProfile(selectedArtistFolder.key);
                            setCustomArtistProfiles(next);
                            setSelectedArtistKey(null);
                            setEditingProfileOpen(false);
                            notify(
                              isEs
                                ? `Perfil de "${selectedArtistFolder.name}" eliminado.`
                                : `Removed profile "${selectedArtistFolder.name}".`,
                              'info'
                            );
                          }}
                          className="h-10 px-3.5 rounded-full border border-red-500/35 hover:bg-red-500/15 text-red-300 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{isEs ? 'Eliminar perfil' : 'Delete profile'}</span>
                        </button>
                      )}
                  </div>
                </div>
              </div>

              {editingProfileOpen && !artistAutomixOpen && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    const res = upsertCustomArtistProfile({
                      name: selectedArtistFolder.name,
                      genre: editProfileGenre,
                      bio: editProfileBio,
                    });
                    setCustomArtistProfiles(res.profiles);
                    setEditingProfileOpen(false);
                    notify(
                      isEs ? 'Perfil actualizado.' : 'Profile updated.',
                      'success'
                    );
                  }}
                  className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/35 p-4 flex flex-col sm:flex-row sm:items-end gap-3"
                >
                  <label className="sm:w-52 space-y-1">
                    <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                      {isEs ? 'Género' : 'Genre'}
                    </span>
                    <input
                      type="text"
                      value={editProfileGenre}
                      onChange={(e) => setEditProfileGenre(e.target.value)}
                      placeholder={isEs ? 'Ej. Urbano, Salsa, Cumbia...' : 'e.g. Pop, Rock...'}
                      className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                    />
                  </label>
                  <label className="flex-1 space-y-1">
                    <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                      {isEs ? 'Descripción / Notas' : 'Bio / Notes'}
                    </span>
                    <input
                      type="text"
                      value={editProfileBio}
                      onChange={(e) => setEditProfileBio(e.target.value)}
                      placeholder={
                        isEs ? 'Notas sobre el estilo o set del artista...' : 'Notes about this artist...'
                      }
                      className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                    />
                  </label>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setEditingProfileOpen(false)}
                      className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                    >
                      {t.common.cancel}
                    </button>
                    <button
                      type="submit"
                      className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold"
                    >
                      {isEs ? 'Guardar' : 'Save'}
                    </button>
                  </div>
                </form>
              )}

              {artistAutomixOpen && (
                <AutomixEditor
                  tracks={selectedArtistTracks}
                  title={
                    isEs
                      ? `Editor para el Automix — ${selectedArtistFolder.name}`
                      : `Automix Editor — ${selectedArtistFolder.name}`
                  }
                  onClose={() => setArtistAutomixOpen(false)}
                />
              )}

              {!artistAutomixOpen && (selectedArtistTracks.length === 0 ? (
                <div className="p-8 rounded-2xl border border-dashed border-white/15 text-center space-y-3 bg-[#0d0d0d]">
                  <p className="text-sm font-semibold text-white">
                    {selectedArtistFolder.tracks.length === 0
                      ? isEs
                        ? `Este perfil de "${selectedArtistFolder.name}" aún no tiene canciones.`
                        : `This profile for "${selectedArtistFolder.name}" has no songs yet.`
                      : isEs
                        ? 'Ninguna canción de este artista coincide con tu filtro.'
                        : 'No songs from this artist match your filter.'}
                  </p>
                  {selectedArtistFolder.tracks.length === 0 && (
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          handleTriggerArtistAudioUpload(selectedArtistFolder.name, 'files')
                        }
                        className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold inline-flex items-center gap-1.5"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Subir canciones' : 'Upload songs'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          handleTriggerArtistAudioUpload(selectedArtistFolder.name, 'folder')
                        }
                        className="h-9 px-4 rounded-full bg-white hover:bg-[#e8e8e8] text-black text-xs font-bold inline-flex items-center gap-1.5"
                      >
                        <FolderUp className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Subir carpeta' : 'Upload folder'}</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden">
                  {selectedArtistTracks.map((tr, idx) => {
                    const isCurrent = activeLocalTrackId === tr.id;
                    const isLiked = likedLocalIds.has(tr.id);
                    return (
                      <div
                        key={tr.id}
                        className={`px-4 py-3 flex items-center gap-3 hover:bg-white/[0.05] transition-colors ${
                          isCurrent ? 'bg-white/[0.04]' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            isCurrent ? togglePlay() : playLocalTracks(selectedArtistTracks, tr.id)
                          }
                          aria-label={
                            isCurrent && isPlaying
                              ? isEs
                                ? 'Pausar'
                                : 'Pause'
                              : isEs
                                ? 'Reproducir'
                                : 'Play'
                          }
                          className="w-8 h-8 rounded-full bg-white/5 hover:bg-[#ff6b00] hover:text-black text-[#d4d4d4] flex items-center justify-center shrink-0 transition-colors"
                        >
                          {isCurrent && isPlaying ? (
                            <Pause className="w-3.5 h-3.5 fill-current" />
                          ) : isCurrent ? (
                            <Play className="w-3.5 h-3.5 fill-current ml-0.5 text-[#ff6b00]" />
                          ) : (
                            <span className="text-[11px] font-semibold tabular-nums">{idx + 1}</span>
                          )}
                        </button>

                        <div className="w-10 h-10 rounded-md bg-[#161616] overflow-hidden flex items-center justify-center shrink-0">
                          {tr.coverDataUrl || selectedArtistFolder.photoUrl ? (
                            <img
                              src={tr.coverDataUrl || selectedArtistFolder.photoUrl}
                              alt={tr.name}
                              loading="lazy"
                              decoding="async"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <FileAudio className="w-4 h-4 text-[#c4c4c4]" />
                          )}
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            isCurrent ? togglePlay() : playLocalTracks(selectedArtistTracks, tr.id)
                          }
                          className="min-w-0 flex-1 text-left"
                        >
                          <p
                            className={`text-sm font-semibold truncate ${
                              isCurrent ? 'text-[#ff6b00]' : 'text-white'
                            }`}
                          >
                            {tr.name}
                          </p>
                          <p className="text-[11px] text-[#c4c4c4] truncate tabular-nums">
                            {(() => {
                              const feat = resolveTrackFeatures(tr, getTrackAnalysis(tr.id));
                              const parts = [tr.album || selectedArtistFolder.name];
                              if (feat.genre) parts.push(feat.genre);
                              if (feat.bpm) parts.push(`${Math.round(feat.bpm)} BPM`);
                              if (feat.camelot) parts.push(feat.camelot);
                              parts.push(
                                isEs
                                  ? MOOD_MAP[feat.mood].shortEs
                                  : MOOD_MAP[feat.mood].shortEn
                              );
                              return parts.join(' · ');
                            })()}
                          </p>
                        </button>

                        <span className="hidden sm:inline text-xs text-[#c4c4c4] tabular-nums pr-1">
                          {tr.durationMs ? formatDuration(tr.durationMs) : '—'}
                        </span>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => navigate({ name: 'analyze', trackId: tr.id })}
                            aria-label={isEs ? 'Similares y comparar' : 'Similar & compare'}
                            title={isEs ? 'Similares y comparar' : 'Similar & compare'}
                            className="p-2 rounded-full text-[#c4c4c4] hover:text-[#ff6b00] transition-colors"
                          >
                            <GitCompareArrows className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => toggleLikeLocalTrack(tr.id)}
                            aria-label={isEs ? 'Me gusta' : 'Like'}
                            className={`p-2 rounded-full transition-colors ${
                              isLiked ? 'text-[#ff6b00]' : 'text-[#c4c4c4] hover:text-white'
                            }`}
                          >
                            <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
                          </button>

                          <button
                            type="button"
                            onClick={() => addToQueue(tr)}
                            aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
                            title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                            className="p-2 rounded-full text-[#c4c4c4] hover:text-white transition-colors"
                          >
                            <ListPlus className="w-4 h-4" />
                          </button>

                          {localPlaylists.length > 0 && (
                            <select
                              defaultValue=""
                              aria-label={isEs ? 'Añadir a playlist local' : 'Add to local playlist'}
                              onChange={(e) => {
                                const plId = e.target.value;
                                if (!plId) return;
                                addTrackToLocalPlaylist(plId, tr.id);
                                e.target.value = '';
                              }}
                              className="hidden md:block h-8 max-w-[130px] px-2 rounded-lg bg-[#161616] text-[11px] text-[#d4d4d4] border border-white/10 focus:border-[#ff6b00] focus:outline-none"
                            >
                              <option value="">{isEs ? '+ Playlist' : '+ Playlist'}</option>
                              {localPlaylists.map((pl) => (
                                <option key={pl.id} value={pl.id}>
                                  {pl.name}
                                </option>
                              ))}
                            </select>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}
            </section>
          ) : (
            <>
              {(automixOpen ||
                (uploadingByArtist && uploadProgress) ||
                filteredLocalArtistFolders.length > 0) && (
                <section className="space-y-4">
                {false && !automixOpen && (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
                      <FolderOpen className="w-5 h-5 text-[#ff6b00]" />
                      <span>
                        {isEs ? 'Perfiles de artistas' : 'Artist profiles'} (
                        {filteredLocalArtistFolders.length})
                      </span>
                    </h2>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setAddProfileOpen((prev) => !prev);
                          setArtistUploadOpen(false);
                        }}
                        className={`h-9 px-4 rounded-full text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors ${
                          addProfileOpen
                            ? 'bg-white text-black'
                            : 'bg-[#ff6b00] hover:bg-[#ff8224] text-black'
                        }`}
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Agregar perfil' : 'Add profile'}</span>
                      </button>

                      {missingSavedArtistsCount > 0 && (
                        <button
                          type="button"
                          onClick={handleImportAllSavedArtists}
                          className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Users className="w-3.5 h-3.5 text-[#ff6b00]" />
                          <span>
                            {isEs
                              ? `Agregar guardados (${missingSavedArtistsCount})`
                              : `Add saved (${missingSavedArtistsCount})`}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setAutomixOpen((prev) => !prev)}
                        className="h-9 px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors bg-white/10 hover:bg-white/15 text-white"
                      >
                        <SlidersHorizontal className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Editor Automix' : 'Automix Editor'}</span>
                      </button>

                      <button
                        type="button"
                        disabled={refreshingAllProfiles}
                        onClick={() => void handleRefreshAllProfiles()}
                        className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-60 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                      >
                        <RefreshCw
                          className={`w-3.5 h-3.5 text-[#ff6b00] ${refreshingAllProfiles ? 'animate-spin' : ''}`}
                        />
                        <span>
                          {refreshingAllProfiles
                            ? isEs
                              ? 'Actualizando...'
                              : 'Updating...'
                            : isEs
                            ? 'Actualizar fotos'
                            : 'Refresh photos'}
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setArtistUploadOpen((prev) => !prev);
                          setAddProfileOpen(false);
                        }}
                        className={`h-9 px-4 rounded-full text-xs font-bold inline-flex items-center gap-1.5 transition-colors ${
                          artistUploadOpen
                            ? 'bg-white text-black'
                            : 'bg-white/10 hover:bg-white/15 text-white'
                        }`}
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Subir por artista' : 'Upload by artist'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {!automixOpen && addProfileOpen && (
                  <form
                    onSubmit={(e) => void handleCreateCustomProfile(e)}
                    className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/40 p-4 sm:p-5 space-y-4"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-2">
                        <UserPlus className="w-4 h-4 text-[#ff6b00]" />
                        <span>
                          {isEs ? 'Nuevo perfil de artista' : 'New artist profile'}
                        </span>
                      </h3>
                      <button
                        type="button"
                        onClick={() => setAddProfileOpen(false)}
                        aria-label={isEs ? 'Cerrar' : 'Close'}
                        className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 text-[#c4c4c4] hover:text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                      <button
                        type="button"
                        onClick={() =>
                          handleTriggerPhotoUpload(newProfileName || 'Nuevo artista', undefined, true)
                        }
                        title={isEs ? 'Subir foto del artista' : 'Upload artist photo'}
                        className="group relative w-20 h-20 rounded-full bg-[#1a1a1a] border border-white/15 hover:border-[#ff6b00] overflow-hidden flex items-center justify-center shrink-0"
                      >
                        {newProfilePhotoUrl ? (
                          <img
                            src={newProfilePhotoUrl}
                            alt={newProfileName || 'Preview'}
                            className="w-full h-full object-cover"
                          />
                        ) : (
                          <Mic2 className="w-7 h-7 text-[#a6a6a6]" />
                        )}
                        <span className="absolute inset-0 bg-black/55 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity">
                          <Camera className="w-4 h-4 text-[#ff6b00]" />
                        </span>
                      </button>

                      <div className="flex-1 w-full grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <label className="space-y-1">
                          <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                            {isEs ? 'Nombre del artista *' : 'Artist name *'}
                          </span>
                          <input
                            type="text"
                            required
                            value={newProfileName}
                            onChange={(e) => setNewProfileName(e.target.value)}
                            placeholder={isEs ? 'Ej. Bad Bunny, Romeo Santos...' : 'e.g. Bad Bunny...'}
                            className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                            {isEs ? 'Género (opcional)' : 'Genre (optional)'}
                          </span>
                          <input
                            type="text"
                            value={newProfileGenre}
                            onChange={(e) => setNewProfileGenre(e.target.value)}
                            placeholder={isEs ? 'Ej. Urbano, Bachata, Cumbia...' : 'e.g. Urban, Pop...'}
                            className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                          />
                        </label>
                        <label className="sm:col-span-2 space-y-1">
                          <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                            {isEs ? 'Descripción / Notas (opcional)' : 'Bio / Notes (optional)'}
                          </span>
                          <input
                            type="text"
                            value={newProfileBio}
                            onChange={(e) => setNewProfileBio(e.target.value)}
                            placeholder={
                              isEs ? 'Estilo, referencias o notas del artista...' : 'Style or notes...'
                            }
                            className="w-full h-9 px-3 rounded-lg bg-[#161616] text-xs text-white border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                          />
                        </label>
                      </div>
                    </div>

                    {newProfileValidation?.suggestedPrimaryArtist && (
                      <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#d4d4d4]">
                        <span>
                          {isEs
                            ? 'Parece una colaboración. Puedes usar solo el artista principal:'
                            : 'Looks like a collaboration. Use the primary artist:'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setNewProfileName(newProfileValidation.suggestedPrimaryArtist || '')
                          }
                          className="h-6 px-2.5 rounded-full bg-[#ff6b00]/20 hover:bg-[#ff6b00] text-[#ff9d52] hover:text-black font-bold transition-colors"
                        >
                          {newProfileValidation.suggestedPrimaryArtist}
                        </button>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          disabled={!newProfileName.trim() || newProfileFetchingPhoto}
                          onClick={async () => {
                            setNewProfileFetchingPhoto(true);
                            try {
                              const url = await fetchSingleProfilePhoto(newProfileName.trim(), true);
                              if (url) {
                                setNewProfilePhotoUrl(url);
                                notify(isEs ? 'Foto encontrada.' : 'Photo found.', 'success');
                              } else {
                                notify(
                                  isEs
                                    ? 'No se encontró foto automática.'
                                    : 'No automatic photo found.',
                                  'info'
                                );
                              }
                            } finally {
                              setNewProfileFetchingPhoto(false);
                            }
                          }}
                          className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-45 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                        >
                          {newProfileFetchingPhoto ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff6b00]" />
                          ) : (
                            <ImageIcon className="w-3.5 h-3.5 text-[#ff6b00]" />
                          )}
                          <span>{isEs ? 'Buscar foto' : 'Find photo'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleTriggerPhotoUpload(
                              newProfileName || 'Nuevo artista',
                              undefined,
                              true
                            )
                          }
                          className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white inline-flex items-center gap-1.5"
                        >
                          <Camera className="w-3.5 h-3.5 text-[#ff6b00]" />
                          <span>{isEs ? 'Subir foto' : 'Upload photo'}</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setAddProfileOpen(false)}
                          className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white"
                        >
                          {t.common.cancel}
                        </button>
                        <button
                          type="submit"
                          disabled={!newProfileName.trim() || newProfileFetchingPhoto}
                          className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-45 text-black text-xs font-extrabold inline-flex items-center gap-1.5"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{isEs ? 'Guardar perfil' : 'Save profile'}</span>
                        </button>
                      </div>
                    </div>
                  </form>
                )}

                {automixOpen && (
                  <div className="space-y-3">
                    <div className="rounded-xl bg-[#111115] border border-white/[0.08] px-3.5 py-2.5 flex flex-wrap items-center gap-3">
                      <label className="text-xs font-semibold text-[#e5e5e5] flex items-center gap-2 shrink-0">
                        <Mic2 className="w-3.5 h-3.5 text-[#ff6b00]" />
                        <span>{isEs ? 'Artista para Automix:' : 'Artist for Automix:'}</span>
                      </label>
                      <select
                        value={automixArtistKey}
                        onChange={(e) => setAutomixArtistKey(e.target.value)}
                        aria-label={isEs ? 'Seleccionar artista para Automix' : 'Select artist for Automix'}
                        className="h-8 min-w-[200px] flex-1 max-w-xs px-2.5 rounded-lg bg-[#09090c] border border-white/15 text-xs text-white focus:border-[#ff6b00] focus:outline-none"
                      >
                        <option value="">
                          {isEs ? '— Selecciona un artista —' : '— Select an artist —'}
                        </option>
                        {localArtistFolders.map((folder) => (
                          <option key={folder.key} value={folder.key}>
                            {folder.name} ({folder.tracks.length})
                          </option>
                        ))}
                      </select>
                      {selectedAutomixFolder && (
                        <span className="text-[11px] text-[#a3a3a3] tabular-nums">
                          {selectedAutomixFolder.tracks.length}{' '}
                          {selectedAutomixFolder.tracks.length === 1
                            ? isEs
                              ? 'canción cargada'
                              : 'track loaded'
                            : isEs
                              ? 'canciones cargadas'
                              : 'tracks loaded'}
                        </span>
                      )}
                      {localArtistFolders.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 w-full sm:w-auto sm:ml-auto">
                          {localArtistFolders.slice(0, 6).map((folder) => (
                            <button
                              key={folder.key}
                              type="button"
                              onClick={() => setAutomixArtistKey(folder.key)}
                              className={`h-6 px-2.5 rounded-full text-[11px] font-semibold transition-colors whitespace-nowrap ${
                                automixArtistKey === folder.key
                                  ? 'bg-[#ff6b00] text-black'
                                  : 'bg-white/[0.07] hover:bg-white/[0.15] text-[#d4d4d4] hover:text-white'
                              }`}
                            >
                              {folder.name}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>

                    <AutomixEditor
                      tracks={selectedAutomixTracks}
                      title={
                        selectedAutomixFolder
                          ? isEs
                            ? `Editor para el Automix — ${selectedAutomixFolder.name}`
                            : `Automix Editor — ${selectedAutomixFolder.name}`
                          : isEs
                            ? 'Editor para el Automix'
                            : 'Automix Editor'
                      }
                      emptyTitle={
                        isEs
                          ? 'Selecciona un artista para cargar sus pistas'
                          : 'Select an artist to load their tracks'
                      }
                      emptyDescription={
                        isEs
                          ? 'Solo se leerán y mostrarán las ondas del artista que elijas arriba.'
                          : 'Only tracks and waveforms for the artist you pick above will be loaded.'
                      }
                      onClose={() => setAutomixOpen(false)}
                    />
                  </div>
                )}

                {uploadingByArtist && uploadProgress && (
                  <div className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/45 p-4 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-white flex items-center gap-2">
                        <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
                        <span>
                          {isEs ? 'Subiendo en orden:' : 'Uploading in order:'}{' '}
                          <span className="text-[#ff6b00]">{uploadProgress.currentArtist}</span>
                        </span>
                      </span>
                      <span className="text-[#c4c4c4] tabular-nums">
                        {isEs
                          ? `Artista ${Math.min(uploadProgress.completedArtists + 1, uploadProgress.totalArtists)}/${uploadProgress.totalArtists} · ${uploadProgress.completedFiles}/${uploadProgress.totalFiles} canciones`
                          : `Artist ${Math.min(uploadProgress.completedArtists + 1, uploadProgress.totalArtists)}/${uploadProgress.totalArtists} · ${uploadProgress.completedFiles}/${uploadProgress.totalFiles} songs`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-white/10 overflow-hidden">
                      <div
                        className="h-full bg-[#ff6b00] transition-all duration-200"
                        style={{
                          width: `${
                            uploadProgress.totalFiles > 0
                              ? Math.round(
                                  (uploadProgress.completedFiles / uploadProgress.totalFiles) * 100
                                )
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                    {uploadProgress.currentFile && (
                      <p className="text-[11px] text-[#a6a6a6] truncate">
                        {uploadProgress.currentFile}
                      </p>
                    )}
                  </div>
                )}

                {artistUploadOpen && (
                  <div className="rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/35 p-4 sm:p-5 space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <h3 className="font-display text-sm sm:text-base font-bold text-white">
                        {isEs ? 'Subir música por artista en orden' : 'Upload music by artist in order'}
                      </h3>
                      <button
                        type="button"
                        onClick={() => setArtistUploadOpen(false)}
                        aria-label={isEs ? 'Cerrar' : 'Close'}
                        className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 text-[#c4c4c4] hover:text-white flex items-center justify-center"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="flex flex-col sm:flex-row sm:items-end gap-3">
                      <label className="flex-1 min-w-[220px] space-y-1">
                        <span className="text-[11px] font-semibold text-[#d4d4d4] block">
                          {isEs ? 'Artista (opcional)' : 'Artist (optional)'}
                        </span>
                        <input
                          type="text"
                          value={uploadArtistName}
                          onChange={(e) => setUploadArtistName(e.target.value)}
                          placeholder={
                            isEs
                              ? 'Ej. Bad Bunny, Karol G, Feid... (vacío = automático)'
                              : 'e.g. Bad Bunny, Karol G... (blank = auto)'
                          }
                          className="w-full h-10 px-3 rounded-lg bg-[#161616] text-xs text-white placeholder:text-[#8f8f8f] border border-white/15 focus:border-[#ff6b00] focus:outline-none"
                        />
                      </label>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={uploadingByArtist}
                          onClick={() =>
                            handleTriggerArtistAudioUpload(uploadArtistName, 'files')
                          }
                          className="h-10 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-60 text-black text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          <span>{isEs ? 'Elegir canciones' : 'Choose songs'}</span>
                        </button>

                        <button
                          type="button"
                          disabled={uploadingByArtist}
                          onClick={() =>
                            handleTriggerArtistAudioUpload(uploadArtistName, 'folder')
                          }
                          className="h-10 px-4 rounded-full bg-white text-black hover:bg-[#e8e8e8] disabled:opacity-60 text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
                        >
                          <FolderUp className="w-3.5 h-3.5" />
                          <span>{isEs ? 'Elegir carpeta' : 'Choose folder'}</span>
                        </button>
                      </div>
                    </div>

                    {uploadArtistValidation && !uploadArtistValidation.isValid && (
                      <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-amber-200">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                        <div className="space-y-0.5">
                          <p className="font-bold text-amber-300">
                            {isEs
                              ? 'Este nombre no se recomienda como perfil de artista'
                              : 'This name is not recommended as an artist profile'}
                          </p>
                          <p className="text-[11px] text-amber-100/90">
                            {isEs
                              ? uploadArtistValidation.reasonEs
                              : uploadArtistValidation.reasonEn}
                          </p>
                        </div>
                      </div>
                    )}

                    {uploadArtistValidation?.isValid &&
                      uploadArtistValidation.suggestedPrimaryArtist && (
                        <div className="rounded-xl bg-white/[0.04] border border-white/10 px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#d4d4d4]">
                          <span>
                            {isEs
                              ? 'Parece una colaboración. Para evitar perfiles duplicados, puedes usar solo el artista principal:'
                              : 'Looks like a collaboration. To avoid duplicate profiles, you can use the primary artist:'}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setUploadArtistName(
                                uploadArtistValidation.suggestedPrimaryArtist || ''
                              )
                            }
                            className="h-6 px-2.5 rounded-full bg-[#ff6b00]/20 hover:bg-[#ff6b00] text-[#ff9d52] hover:text-black font-bold transition-colors"
                          >
                            {uploadArtistValidation.suggestedPrimaryArtist}
                          </button>
                        </div>
                      )}

                    {localArtistFolders.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-1">
                        <span className="text-[11px] text-[#a6a6a6] mr-1">
                          {isEs ? 'Artistas guardados:' : 'Saved artists:'}
                        </span>
                        {localArtistFolders
                          .filter((f) => f.key !== 'archivo local')
                          .slice(0, 8)
                          .map((f) => (
                            <button
                              key={f.key}
                              type="button"
                              onClick={() => setUploadArtistName(f.name)}
                              className={`h-7 px-3 rounded-full text-[11px] font-semibold transition-colors ${
                                uploadArtistName.trim().toLowerCase() === f.key
                                  ? 'bg-[#ff6b00] text-black'
                                  : 'bg-white/10 hover:bg-white/20 text-white'
                              }`}
                            >
                              {f.name}
                            </button>
                          ))}
                      </div>
                    )}
                  </div>
                )}

                {filteredLocalArtistFolders.length > 0 && (
                  <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                    {filteredLocalArtistFolders.map((folder) => {
                      const imgUrl = folder.photoUrl || folder.coverUrl;
                      const isFolderPlaying =
                        isPlaying && folder.tracks.some((tr) => tr.id === activeLocalTrackId);
                      return (
                        <LocalArtistFolderCard
                          key={folder.key}
                          folderKey={folder.key}
                          name={folder.name}
                          imgUrl={imgUrl}
                          genre={folder.genre}
                          tracks={folder.tracks}
                          isEs={isEs}
                          isFolderPlaying={isFolderPlaying}
                          onSelect={setSelectedArtistKey}
                          onUploadPhoto={handleTriggerPhotoUpload}
                          onToggleOrPlay={handleToggleOrPlayArtistFolder}
                        />
                      );
                    })}
                  </div>
                )}

                {!automixOpen && excludedArtistFolders.length > 0 && (
                  <div className="rounded-2xl bg-[#0d0d0d] border border-amber-500/25 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowExcludedLocalArtists((prev) => !prev)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-white/[0.03] transition-colors"
                    >
                      <span className="flex items-center gap-2 text-xs font-bold text-amber-300">
                        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>
                          {isEs
                            ? `No clasificados como artista (${excludedArtistFolders.length})`
                            : `Not classified as artist (${excludedArtistFolders.length})`}
                        </span>
                      </span>
                      {showExcludedLocalArtists ? (
                        <ChevronUp className="w-4 h-4 text-amber-300 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-amber-300 shrink-0" />
                      )}
                    </button>
                    {showExcludedLocalArtists && (
                      <div className="border-t border-white/[0.06] px-4 py-3 space-y-2">
                        <p className="text-[11px] text-[#c4c4c4]">
                          {isEs
                            ? 'Estas etiquetas fueron separadas para no mezclar mixes, recopilaciones, géneros o archivos sin artista con tus perfiles reales:'
                            : 'These labels were separated so mixes, compilations, genres, or untagged files do not mix with real artist profiles:'}
                        </p>
                        <div className="divide-y divide-white/[0.05]">
                          {excludedArtistFolders.map((folder) => (
                            <div
                              key={folder.key}
                              className="py-2 flex flex-wrap items-center justify-between gap-2"
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-white truncate">
                                  {folder.name}{' '}
                                  <span className="text-[#a6a6a6] font-normal tabular-nums">
                                    ({folder.tracks.length})
                                  </span>
                                </p>
                                <p className="text-[11px] text-amber-200/85">
                                  {isEs
                                    ? folder.validation.reasonEs
                                    : folder.validation.reasonEn}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => setSelectedArtistKey(folder.key)}
                                className="h-7 px-3 rounded-full bg-white/10 hover:bg-white/20 text-[11px] font-semibold text-white transition-colors shrink-0"
                              >
                                {isEs ? 'Revisar' : 'Review'}
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </section>
              )}

              {!automixOpen && (
                <SavedArtistsDirectory
                  isEs={isEs}
                  minimal
                  globalFilter={filterText}
                  existingArtistKeys={localArtistKeys}
                  existingArtistPhotos={localArtistPhotosMap}
                  onSelectArtist={(artistName) => {
                    const key = normalizeArtistProfileKey(artistName);
                    if (localProfileKeys.has(key)) {
                      setSelectedArtistKey(key);
                    } else {
                      const { profile, profiles } = upsertCustomArtistProfile({ name: artistName });
                      setCustomArtistProfiles(profiles);
                      if (profile) {
                        setSelectedArtistKey(profile.key);
                        notify(
                          isEs
                            ? `Perfil de "${profile.name}" agregado.`
                            : `Added profile for "${profile.name}".`,
                          'success'
                        );
                        window.scrollTo({ top: 0, behavior: 'smooth' });
                      }
                    }
                  }}
                />
              )}

              {authenticated && (
                <section className="space-y-3">
                  <h2 className="font-display text-lg font-bold text-white">
                    {isEs ? 'Artistas seguidos en Spotify' : 'Followed Spotify artists'} (
                    {filteredArtists.length})
                  </h2>
                  {loading ? (
                    <div className="space-y-2">
                      {[1, 2, 3, 4].map((i) => (
                        <div key={i} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
                      ))}
                    </div>
                  ) : filteredArtists.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                      {filteredArtists.map((ar) => (
                        <MediaCard
                          key={ar.id}
                          title={ar.name}
                          subtitle={
                            ar.genres?.[0] ||
                            (isEs ? 'Artista seguido' : 'Followed artist')
                          }
                          images={ar.images}
                          kind="artist"
                          onClick={() => navigate({ name: 'artist', id: ar.id })}
                        />
                      ))}
                    </div>
                  ) : (
                    <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
                      {t.library.emptyItems}
                    </div>
                  )}
                </section>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
};
