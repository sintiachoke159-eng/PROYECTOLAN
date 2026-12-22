import React, { useCallback, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  FolderHeart,
  GitCompareArrows,
  Loader2,
  Music2,
  Play,
  Save,
  Search,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import {
  buildListeningGenreMixes,
  detectTrackGenreBucket,
  MX_MIX_DEFINITIONS,
  MX_MIX_MAP,
  type MxMixGenreId,
} from '../services/genreMixEngine';
import { MOOD_MAP, resolveTrackFeatures } from '../services/musicAnalysis';
import { recognizeMusicTrack } from '../services/musicRecognizer';
import {
  buildHistoryRemixFolder,
  REMIX_FOLDER_NAME,
  REMIX_MIN_PLAYS,
  REMIX_TARGET_COUNT,
} from '../services/remixHistoryEngine';
import type { LocalAudioTrack } from '../types/spotify';

interface RemixFolderCardProps {
  mode: 'home' | 'history';
  className?: string;
}

type SelectedMixPanelId = 'remix' | MxMixGenreId | null;
type RemixGenreFilter = 'all' | MxMixGenreId | 'unclassified';

interface RemixTrackRowProps {
  track: LocalAudioTrack;
  index: number;
  isEs: boolean;
  isActive: boolean;
  plays: number;
  bpm: number | null;
  camelot: string | null;
  genreId: MxMixGenreId | null;
  recognizing: boolean;
  onPlay: (track: LocalAudioTrack) => void;
  onRecognize: (track: LocalAudioTrack) => void;
  onAssignGenre: (trackId: string, genreValue: string) => void;
}

const RemixTrackRow = React.memo<RemixTrackRowProps>(
  ({
    track,
    index,
    isEs,
    isActive,
    plays,
    bpm,
    camelot,
    genreId,
    recognizing,
    onPlay,
    onRecognize,
    onAssignGenre,
  }) => {
    const genreDef = genreId ? MX_MIX_MAP[genreId] : null;
    return (
      <div
        className={`px-3 py-2 flex items-center gap-2.5 text-xs transition-colors ${
          isActive ? 'bg-[#ff6b00]/14' : 'hover:bg-white/[0.04]'
        }`}
      >
        <span className="w-6 text-right font-mono-tabular text-[11px] text-[#7c828f] shrink-0">
          {index + 1}
        </span>
        <button
          type="button"
          onClick={() => onPlay(track)}
          aria-label={`${isEs ? 'Reproducir' : 'Play'} ${track.name}`}
          className="w-7 h-7 rounded-full bg-white/[0.07] hover:bg-[#ff6b00] text-white hover:text-black flex items-center justify-center shrink-0 transition-colors"
        >
          <Play className="w-3 h-3 fill-current ml-0.5" />
        </button>
        <div className="min-w-0 flex-1">
          <div
            className={`font-semibold truncate ${
              isActive ? 'text-[#ff9142]' : 'text-white'
            }`}
          >
            {track.name}
          </div>
          <div className="flex flex-wrap items-center gap-x-1.5 text-[11px] text-[#9fa5b2] min-w-0">
            <span className="truncate">
              {track.artist || (isEs ? 'Archivo local' : 'Local file')}
            </span>
            {bpm ? <span>· {Math.round(bpm)} BPM</span> : null}
            {camelot ? <span>· {camelot}</span> : null}
            <span className="inline-flex items-center gap-1 font-semibold">
              <span>·</span>
              <span
                className="w-1.5 h-1.5 rounded-full shrink-0"
                style={{ backgroundColor: genreDef?.accentHex || '#6b7280' }}
              />
              <span style={{ color: genreDef?.accentHex || '#9ca3af' }}>
                {genreDef ? genreDef.name : isEs ? 'Sin género' : 'Unclassified'}
              </span>
            </span>
          </div>
        </div>
        <button
          type="button"
          disabled={recognizing}
          onClick={() => onRecognize(track)}
          title={isEs ? 'Reconocer canción y género' : 'Recognize song & genre'}
          aria-label={`${isEs ? 'Reconocer' : 'Recognize'} ${track.name}`}
          className="w-7 h-7 rounded-lg bg-white/[0.06] hover:bg-[#ff6b00] text-[#d4d4d8] hover:text-black flex items-center justify-center shrink-0 transition-colors disabled:opacity-50"
        >
          {recognizing ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Search className="w-3.5 h-3.5" />
          )}
        </button>
        <select
          value={genreId || ''}
          onChange={(e) => onAssignGenre(track.id, e.target.value)}
          aria-label={`${isEs ? 'Género de' : 'Genre for'} ${track.name}`}
          className="h-7 max-w-[132px] rounded-lg bg-[#141418] border border-white/10 text-[11px] text-[#e5e7eb] px-2 focus:outline-none focus:border-[#ff6b00] shrink-0 cursor-pointer"
        >
          <option value="">{isEs ? 'Sin género' : 'Unclassified'}</option>
          {MX_MIX_DEFINITIONS.map((def) => (
            <option key={def.id} value={def.id}>
              {def.name}
            </option>
          ))}
        </select>
        <span className="text-[10px] font-mono-tabular font-bold px-2 py-0.5 rounded-full bg-[#ff6b00]/15 text-[#ff9142] shrink-0">
          ×{plays}
        </span>
      </div>
    );
  }
);
RemixTrackRow.displayName = 'RemixTrackRow';

/**
 * Displays the strict listening-only Remix folder (2+ plays only, no auto-fill)
 * and strictly separated MX genre mixes built strictly as the user listens:
 * Romántica MX, Cumbia MX, Cumbia Sureña MX, Bachata MX, and Reggaeton MX.
 * Never auto-saves or auto-uploads playlists; the user decides when to save.
 */
export const RemixFolderCard: React.FC<RemixFolderCardProps> = React.memo(({
  mode,
  className = '',
}) => {
  const { prefs, navigate } = useAuth();
  const isEs = prefs.language === 'es';
  const {
    localHistory,
    localTracks,
    localPlaylists,
    activeLocalTrackId,
    analysisVersion,
    getTrackAnalysis,
    playLocalTrack,
    playLocalTracks,
    saveNamedLocalPlaylist,
    updateLocalTrackMeta,
  } = usePlayer();

  const [expanded, setExpanded] = useState(false);
  const [selectedPanel, setSelectedPanel] = useState<SelectedMixPanelId>(null);
  const [remixGenreFilter, setRemixGenreFilter] = useState<RemixGenreFilter>('all');
  const [recognizingId, setRecognizingId] = useState<string | null>(null);
  const [failedUrls, setFailedUrls] = useState<Set<string>>(() => new Set());

  const remix = useMemo(() => {
    void analysisVersion;
    return buildHistoryRemixFolder(localHistory, localTracks, {
      limit: REMIX_TARGET_COUNT,
      minPlays: REMIX_MIN_PLAYS,
      fillWithSimilar: false,
      getAnalysis: getTrackAnalysis,
    });
  }, [analysisVersion, getTrackAnalysis, localHistory, localTracks]);

  const genreMixes = useMemo(() => {
    void analysisVersion;
    return buildListeningGenreMixes(localHistory, localTracks, {
      remixMinPlays: REMIX_MIN_PLAYS,
    });
  }, [analysisVersion, localHistory, localTracks]);

  const remixGenreBreakdown = useMemo(() => {
    const counts: Record<MxMixGenreId | 'unclassified', number> = {
      romantica_mx: 0,
      cumbia_mx: 0,
      cumbia_surena_mx: 0,
      bachata_mx: 0,
      reggaeton_mx: 0,
      unclassified: 0,
    };
    const trackGenreMap = new Map<string, MxMixGenreId | null>();
    for (const tr of remix.tracks) {
      const detected = detectTrackGenreBucket(tr);
      trackGenreMap.set(tr.id, detected.genreId);
      if (detected.genreId) {
        counts[detected.genreId] += 1;
      } else {
        counts.unclassified += 1;
      }
    }
    const presentGenres = MX_MIX_DEFINITIONS.filter((def) => counts[def.id] > 0);
    return { counts, trackGenreMap, presentGenres };
  }, [remix.tracks]);

  const remixCardSubtitle = useMemo(() => {
    if (remix.tracks.length === 0) {
      return isEs ? '2+ escuchas' : '2+ plays';
    }
    const { presentGenres, counts } = remixGenreBreakdown;
    if (presentGenres.length === 1 && counts.unclassified === 0) {
      return isEs
        ? `Solo ${presentGenres[0].shortLabel}`
        : `${presentGenres[0].shortLabel} only`;
    }
    if (presentGenres.length > 0) {
      const labels = presentGenres.slice(0, 2).map((g) => g.shortLabel);
      if (presentGenres.length > 2) labels.push(`+${presentGenres.length - 2}`);
      return labels.join(' · ');
    }
    return isEs ? '2+ escuchas · Sin género' : '2+ plays · Unclassified';
  }, [isEs, remix.tracks.length, remixGenreBreakdown]);

  const artistPhotoMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const tr of localTracks) {
      const key = (tr.artist || '').trim().toLowerCase();
      if (
        key &&
        key !== 'archivo local' &&
        key !== 'local file' &&
        tr.artistImageUrl &&
        !map.has(key)
      ) {
        map.set(key, tr.artistImageUrl);
      }
    }
    return map;
  }, [localTracks]);

  const pickCoverCollage = (tracks: LocalAudioTrack[]) => {
    const picked: Array<{ url: string; alt: string }> = [];
    const seenUrls = new Set<string>();
    const seenArtists = new Set<string>();

    const tryPush = (url: string | undefined, artistKey: string, alt: string) => {
      if (!url || failedUrls.has(url) || seenUrls.has(url)) return false;
      if (artistKey && seenArtists.has(artistKey)) return false;
      seenUrls.add(url);
      if (artistKey) seenArtists.add(artistKey);
      picked.push({ url, alt });
      return true;
    };

    for (const tr of tracks) {
      if (picked.length >= 4) break;
      const artistKey = (tr.artist || '').trim().toLowerCase();
      const url = tr.artistImageUrl || artistPhotoMap.get(artistKey) || tr.coverDataUrl;
      tryPush(url, artistKey, tr.artist || tr.name);
    }

    if (picked.length < 4) {
      for (const tr of tracks) {
        if (picked.length >= 4) break;
        const url = tr.artistImageUrl || tr.coverDataUrl;
        tryPush(url, '', tr.artist || tr.name);
      }
    }

    return picked;
  };

  const handleAssignTrackGenre = useCallback(
    (trackId: string, value: string) => {
      if (!value) {
        void updateLocalTrackMeta(trackId, { genre: undefined });
        return;
      }
      const def = MX_MIX_MAP[value as MxMixGenreId];
      if (!def) return;
      void updateLocalTrackMeta(trackId, { genre: def.name });
    },
    [updateLocalTrackMeta]
  );

  const handleRecognizeTrack = useCallback(
    async (track: LocalAudioTrack) => {
      if (recognizingId) return;
      setRecognizingId(track.id);
      try {
        const rec = await recognizeMusicTrack({
          fileName: track.fileName,
          title: track.name,
          artist: track.artist,
          album: track.album,
          genre: track.genre,
        });
        const patch: Partial<
          Pick<LocalAudioTrack, 'name' | 'artist' | 'album' | 'genre'>
        > = {};
        if (rec.genreLabel) patch.genre = rec.genreLabel;
        else if (rec.rawGenre) patch.genre = rec.rawGenre;
        if (
          rec.artist &&
          (!track.artist ||
            track.artist.toLowerCase() === 'archivo local' ||
            track.artist.toLowerCase() === 'local file')
        ) {
          patch.artist = rec.artist;
        }
        if (rec.album && !track.album) patch.album = rec.album;
        if (
          rec.title &&
          (!track.name || track.name === track.fileName.replace(/\.[^.]+$/, ''))
        ) {
          patch.name = rec.title;
        }
        if (Object.keys(patch).length > 0) {
          await updateLocalTrackMeta(track.id, patch);
        }
      } finally {
        setRecognizingId(null);
      }
    },
    [recognizingId, updateLocalTrackMeta]
  );

  const handlePlayRow = useCallback(
    (track: LocalAudioTrack) => {
      void playLocalTrack(track);
    },
    [playLocalTrack]
  );

  if (localTracks.length === 0) return null;

  const existingFolder = localPlaylists.find(
    (pl) => pl.name.trim().toLowerCase() === REMIX_FOLDER_NAME.toLowerCase()
  );
  const topSeedTrack = remix.seedTrackIds
    .map((id) => localTracks.find((t) => t.id === id))
    .find(Boolean);

  const remixDescriptionText = isEs
    ? `Canciones escuchadas ${REMIX_MIN_PLAYS}+ veces sin repetir (${remix.historyCount} pista${remix.historyCount === 1 ? '' : 's'}).`
    : `Songs listened to ${REMIX_MIN_PLAYS}+ times, no duplicates (${remix.historyCount} track${remix.historyCount === 1 ? '' : 's'}).`;

  const handleSavePlaylistExplicit = async (
    name: string,
    description: string,
    tracks: LocalAudioTrack[],
    goHome = false
  ) => {
    if (tracks.length === 0) return;
    await saveNamedLocalPlaylist(
      name,
      description,
      tracks.map((t) => t.id)
    );
    if (goHome) {
      navigate({ name: 'drive' });
    }
  };

  const handleImgError = (url: string) => {
    setFailedUrls((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  };

  const renderCollageArt = (
    collage: Array<{ url: string; alt: string }>,
    gradientClass: string,
    icon: React.ReactNode
  ) => {
    if (collage.length >= 4) {
      return (
        <div className="grid grid-cols-2 grid-rows-2 gap-[2px] w-full h-full bg-[#09090c]">
          {collage.slice(0, 4).map((item) => (
            <img
              key={item.url}
              src={item.url}
              alt={item.alt}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => handleImgError(item.url)}
              className="w-full h-full object-cover"
            />
          ))}
        </div>
      );
    }
    if (collage.length >= 2) {
      return (
        <div className="grid grid-cols-2 gap-[2px] w-full h-full bg-[#09090c]">
          {collage.slice(0, 2).map((item) => (
            <img
              key={item.url}
              src={item.url}
              alt={item.alt}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => handleImgError(item.url)}
              className="w-full h-full object-cover"
            />
          ))}
        </div>
      );
    }
    if (collage.length === 1) {
      return (
        <img
          src={collage[0].url}
          alt={collage[0].alt}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => handleImgError(collage[0].url)}
          className="w-full h-full object-cover"
        />
      );
    }
    return (
      <div className={`w-full h-full bg-gradient-to-br ${gradientClass} flex items-center justify-center`}>
        {icon}
      </div>
    );
  };

  const activeBucket =
    selectedPanel && selectedPanel !== 'remix'
      ? genreMixes.buckets.find((b) => b.definition.id === selectedPanel) || null
      : null;

  const effectiveRemixFilter: RemixGenreFilter =
    remixGenreFilter === 'all'
      ? 'all'
      : remixGenreFilter === 'unclassified'
        ? remixGenreBreakdown.counts.unclassified > 0
          ? 'unclassified'
          : 'all'
        : remixGenreBreakdown.counts[remixGenreFilter] > 0
          ? remixGenreFilter
          : 'all';

  const activeRemixTracks =
    effectiveRemixFilter === 'all'
      ? remix.tracks
      : remix.tracks.filter((tr) => {
          const g = remixGenreBreakdown.trackGenreMap.get(tr.id) ?? null;
          return effectiveRemixFilter === 'unclassified'
            ? g === null
            : g === effectiveRemixFilter;
        });

  const activeRemixFilterLabel =
    effectiveRemixFilter === 'all'
      ? null
      : effectiveRemixFilter === 'unclassified'
        ? isEs
          ? 'Sin género'
          : 'Unclassified'
        : MX_MIX_MAP[effectiveRemixFilter].name;

  const activePanelData =
    selectedPanel === 'remix'
      ? {
          title: activeRemixFilterLabel
            ? `${REMIX_FOLDER_NAME} · ${activeRemixFilterLabel}`
            : REMIX_FOLDER_NAME,
          subtitle: isEs
            ? `Solo canciones escuchadas ${REMIX_MIN_PLAYS}+ veces (${activeRemixTracks.length}). Filtra o asigna el género de cada canción abajo.`
            : `Only songs played ${REMIX_MIN_PLAYS}+ times (${activeRemixTracks.length}). Filter or assign each song's genre below.`,
          tracks: activeRemixTracks,
          playCounts: Object.fromEntries(
            Object.entries(remix.reasons).map(([id, r]) => [id, r.playCount])
          ) as Record<string, number>,
          accentHex:
            effectiveRemixFilter !== 'all' && effectiveRemixFilter !== 'unclassified'
              ? MX_MIX_MAP[effectiveRemixFilter].accentHex
              : '#ff6b00',
          descriptionForSave: remixDescriptionText,
        }
      : activeBucket
        ? {
            title: activeBucket.definition.name,
            subtitle: isEs
              ? `${activeBucket.definition.descriptionEs} Sin entreverar géneros.`
              : `${activeBucket.definition.descriptionEn} Strictly separated.`,
            tracks: activeBucket.tracks,
            playCounts: activeBucket.playCounts,
            accentHex: activeBucket.definition.accentHex,
            descriptionForSave: isEs
              ? activeBucket.definition.descriptionEs
              : activeBucket.definition.descriptionEn,
          }
        : null;

  // --- HOME: Horizontal row of Remix (2+ plays) + strict MX genre mixes (only listened songs) ---
  if (mode === 'home') {
    const remixCollage = pickCoverCollage(remix.tracks);
    return (
      <section className={`space-y-4 ${className}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-extrabold text-white">
              {isEs ? 'Mixes por escucha y género' : 'Listening & genre mixes'}
            </h2>
            <p className="text-xs text-[#a6a6a6] mt-0.5">
              {isEs
                ? 'Solo entran canciones que ya escuchaste (sin entreverar géneros). En Remix entran al escucharlas 2 veces.'
                : 'Only listened songs are added (strictly separated by genre). Remix adds songs after 2 plays.'}
            </p>
          </div>
          {genreMixes.totalListenedTracks > 0 && (
            <span className="text-[11px] font-mono-tabular text-[#c4c4c4]">
              {isEs
                ? `${genreMixes.totalListenedTracks} escuchadas`
                : `${genreMixes.totalListenedTracks} listened`}
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
          {/* Remix Folder Card (2+ plays strictly) */}
          <div
            role="button"
            tabIndex={0}
            onClick={() => {
              setRemixGenreFilter('all');
              setSelectedPanel((prev) => (prev === 'remix' ? null : 'remix'));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                setRemixGenreFilter('all');
                setSelectedPanel((prev) => (prev === 'remix' ? null : 'remix'));
              }
            }}
            aria-label={
              isEs
                ? `Carpeta Remix, ${remix.tracks.length} canciones con 2 o más escuchas`
                : `Remix folder, ${remix.tracks.length} tracks with 2+ plays`
            }
            className={`group rounded-2xl bg-[#0d0d0d] hover:bg-[#161616] border p-3 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
              selectedPanel === 'remix' ? 'border-[#ff6b00]' : 'border-white/[0.08]'
            }`}
          >
            <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#141418]">
              {renderCollageArt(
                remixCollage,
                'from-[#ff6b00] to-[#9a3412]',
                <FolderHeart className="w-10 h-10 text-black" />
              )}
              {remix.tracks.length > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    void playLocalTracks(remix.tracks, remix.tracks[0]?.id);
                  }}
                  aria-label={isEs ? 'Reproducir Remix' : 'Play Remix'}
                  className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black shadow-lg shadow-black/50 flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0 transition-all hover:scale-105"
                >
                  <Play className="w-4 h-4 fill-black ml-0.5" />
                </button>
              )}
            </div>
            <div className="pt-2.5 pb-0.5 px-0.5 space-y-0.5 min-w-0">
              <div className="flex items-baseline justify-between gap-1.5">
                <h3 className="font-display text-sm font-extrabold text-white truncate">
                  {REMIX_FOLDER_NAME}
                </h3>
                <span className="text-xs font-mono-tabular text-[#ff9142] shrink-0 font-bold">
                  {remix.tracks.length}
                </span>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                {remixGenreBreakdown.presentGenres.length > 0 && (
                  <span className="inline-flex items-center gap-0.5 shrink-0" aria-hidden="true">
                    {remixGenreBreakdown.presentGenres.slice(0, 4).map((g) => (
                      <span
                        key={g.id}
                        className="w-1.5 h-1.5 rounded-full"
                        style={{ backgroundColor: g.accentHex }}
                      />
                    ))}
                  </span>
                )}
                <p className="text-[11px] text-[#a6a6a6] truncate">{remixCardSubtitle}</p>
              </div>
            </div>
          </div>

          {/* 5 Strict MX Genre Mix Cards */}
          {genreMixes.buckets.map((bucket) => {
            const { definition, tracks } = bucket;
            const collage = pickCoverCollage(tracks);
            const isSelected = selectedPanel === definition.id;
            return (
              <div
                key={definition.id}
                role="button"
                tabIndex={0}
                onClick={() =>
                  setSelectedPanel((prev) => (prev === definition.id ? null : definition.id))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedPanel((prev) => (prev === definition.id ? null : definition.id));
                  }
                }}
                aria-label={`${definition.name}, ${tracks.length} ${isEs ? 'canciones escuchadas' : 'listened tracks'}`}
                className={`group rounded-2xl bg-[#0d0d0d] hover:bg-[#161616] border p-3 cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                  isSelected ? 'border-[#ff6b00]' : 'border-white/[0.08]'
                }`}
              >
                <div className="relative aspect-square w-full rounded-xl overflow-hidden bg-[#141418]">
                  {renderCollageArt(
                    collage,
                    definition.gradientClass,
                    <Music2 className="w-9 h-9 text-white/90" />
                  )}
                  {tracks.length > 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void playLocalTracks(tracks, tracks[0]?.id);
                      }}
                      aria-label={`${isEs ? 'Reproducir' : 'Play'} ${definition.name}`}
                      className="absolute bottom-2 right-2 w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black shadow-lg shadow-black/50 flex items-center justify-center opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 focus-visible:opacity-100 focus-visible:translate-y-0 transition-all hover:scale-105"
                    >
                      <Play className="w-4 h-4 fill-black ml-0.5" />
                    </button>
                  )}
                </div>
                <div className="pt-2.5 pb-0.5 px-0.5 space-y-0.5 min-w-0">
                  <div className="flex items-baseline justify-between gap-1.5">
                    <h3 className="font-display text-sm font-extrabold text-white truncate">
                      {definition.name}
                    </h3>
                    <span className="text-xs font-mono-tabular text-[#d4d4d4] shrink-0 font-semibold">
                      {tracks.length}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#a6a6a6] truncate">
                    {tracks.length > 0
                      ? isEs
                        ? 'Solo escuchadas'
                        : 'Listened only'
                      : isEs
                        ? 'Sin escuchar'
                        : 'None heard yet'}
                  </p>
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Expanded Drawer (no auto-save / no auto-upload) */}
        {activePanelData && (
          <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: activePanelData.accentHex }}
                  />
                  <h3 className="font-display text-base font-extrabold text-white">
                    {activePanelData.title} ({activePanelData.tracks.length})
                  </h3>
                </div>
                <p className="text-xs text-[#a6a6a6] mt-0.5">{activePanelData.subtitle}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activePanelData.tracks.length > 0 && (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        void playLocalTracks(activePanelData.tracks, activePanelData.tracks[0]?.id)
                      }
                      className="h-8 px-3.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold inline-flex items-center gap-1.5"
                    >
                      <Play className="w-3 h-3 fill-black" />
                      <span>{isEs ? 'Reproducir' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void handleSavePlaylistExplicit(
                          activePanelData.title,
                          activePanelData.descriptionForSave,
                          activePanelData.tracks
                        )
                      }
                      className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                    >
                      <Save className="w-3 h-3 text-[#ff6b00]" />
                      <span>{isEs ? 'Guardar playlist' : 'Save playlist'}</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedPanel(null)}
                  aria-label={isEs ? 'Cerrar' : 'Close'}
                  className="w-8 h-8 rounded-full bg-white/5 hover:bg-white/15 text-[#c4c4c4] hover:text-white flex items-center justify-center"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {selectedPanel === 'remix' && remix.tracks.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRemixGenreFilter('all')}
                  className={`h-7 px-2.5 rounded-full text-[11px] font-semibold transition-colors ${
                    effectiveRemixFilter === 'all'
                      ? 'bg-[#ff6b00] text-black'
                      : 'bg-white/[0.06] text-[#d4d4d8] hover:bg-white/[0.12]'
                  }`}
                >
                  {isEs ? 'Todas' : 'All'} ({remix.tracks.length})
                </button>
                {remixGenreBreakdown.presentGenres.map((def) => {
                  const active = effectiveRemixFilter === def.id;
                  return (
                    <button
                      key={def.id}
                      type="button"
                      onClick={() => setRemixGenreFilter(def.id)}
                      className={`h-7 px-2.5 rounded-full text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors ${
                        active
                          ? 'bg-white text-black'
                          : 'bg-white/[0.06] text-[#d4d4d8] hover:bg-white/[0.12]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: def.accentHex }}
                      />
                      <span>{def.name}</span>
                      <span className="font-mono-tabular opacity-75">
                        ({remixGenreBreakdown.counts[def.id]})
                      </span>
                    </button>
                  );
                })}
                {remixGenreBreakdown.counts.unclassified > 0 && (
                  <button
                    type="button"
                    onClick={() => setRemixGenreFilter('unclassified')}
                    className={`h-7 px-2.5 rounded-full text-[11px] font-semibold transition-colors ${
                      effectiveRemixFilter === 'unclassified'
                        ? 'bg-white text-black'
                        : 'bg-white/[0.06] text-[#d4d4d8] hover:bg-white/[0.12]'
                    }`}
                  >
                    {isEs ? 'Sin género' : 'Unclassified'} ({remixGenreBreakdown.counts.unclassified})
                  </button>
                )}
              </div>
            )}

            {activePanelData.tracks.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/15 p-5 text-center text-xs text-[#a6a6a6]">
                {selectedPanel === 'remix'
                  ? isEs
                    ? `Todavía no hay canciones escuchadas ${REMIX_MIN_PLAYS} veces. Cuando escuches una canción 2 veces aparecerá aquí automáticamente.`
                    : `No songs listened to ${REMIX_MIN_PLAYS}+ times yet. Once you play a song twice it will appear here.`
                  : isEs
                    ? `Aún no has escuchado canciones de ${activePanelData.title}. No se agregan ni se mezclan canciones sin escuchar.`
                    : `No ${activePanelData.title} songs heard yet. Unheard songs are never added or mixed in.`}
              </div>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-xl bg-[#08090c] border border-white/[0.06] divide-y divide-white/[0.05]">
                {activePanelData.tracks.map((tr, idx) => {
                  const feat = resolveTrackFeatures(tr, getTrackAnalysis(tr.id));
                  const detected = detectTrackGenreBucket(tr);
                  return (
                    <RemixTrackRow
                      key={tr.id}
                      track={tr}
                      index={idx}
                      isEs={isEs}
                      isActive={activeLocalTrackId === tr.id}
                      plays={activePanelData.playCounts[tr.id] ?? 1}
                      bpm={feat.bpm ?? null}
                      camelot={feat.camelot ?? null}
                      genreId={detected.genreId}
                      recognizing={recognizingId === tr.id}
                      onPlay={handlePlayRow}
                      onRecognize={handleRecognizeTrack}
                      onAssignGenre={handleAssignTrackGenre}
                    />
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    );
  }

  // --- HISTORY MODE ---
  return (
    <section
      className={`rounded-2xl bg-[#0d0d0d] border border-[#ff6b00]/25 p-4 sm:p-5 space-y-4 ${className}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3 min-w-0">
          <div className="w-12 h-12 rounded-xl bg-gradient-to-br from-[#ff6b00] to-[#c2410c] text-black flex items-center justify-center shrink-0 shadow-lg shadow-[#ff6b00]/15">
            <FolderHeart className="w-6 h-6" />
          </div>
          <div className="min-w-0 space-y-0.5">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="font-display text-lg font-extrabold text-white leading-tight">
                {isEs ? 'Carpeta Remix (2+ escuchas)' : 'Remix Folder (2+ plays)'}
              </h2>
              <span className="font-mono-tabular text-[11px] font-bold px-2 py-0.5 rounded-full bg-[#ff6b00]/15 text-[#ff9142] border border-[#ff6b00]/30">
                {remix.tracks.length}
              </span>
              {existingFolder && (
                <span className="text-[10px] font-semibold text-[#34d399]">
                  ● {isEs ? 'Guardada' : 'Saved'}
                </span>
              )}
            </div>
            <p className="text-xs text-[#b8bcc6]">
              {remix.historyCount > 0
                ? isEs
                  ? `${remix.historyCount} canciones escuchadas ${REMIX_MIN_PLAYS}+ veces · ${remix.playedOnceCount} escuchadas 1 vez (aún fuera de Remix).`
                  : `${remix.historyCount} songs played ${REMIX_MIN_PLAYS}+ times · ${remix.playedOnceCount} played once (not in Remix yet).`
                : isEs
                  ? `Solo se agregan canciones al escucharlas ${REMIX_MIN_PLAYS} veces. Sin rellenar ni subir automático.`
                  : `Songs are added only after ${REMIX_MIN_PLAYS} plays. No auto-fill or auto-upload.`}
            </p>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#9fa5b2] pt-0.5">
              {remix.avgBpm !== null && (
                <span className="font-mono-tabular">
                  {isEs ? 'BPM medio:' : 'Avg BPM:'}{' '}
                  <strong className="text-white">{remix.avgBpm}</strong>
                </span>
              )}
              {remix.dominantMood && (
                <span>
                  {isEs ? 'Ambiente:' : 'Ambience:'}{' '}
                  <strong className="text-[#ff9142]">
                    {isEs
                      ? MOOD_MAP[remix.dominantMood].labelEs
                      : MOOD_MAP[remix.dominantMood].labelEn}
                  </strong>
                </span>
              )}
              {topSeedTrack && (
                <span className="truncate max-w-[240px]">
                  {isEs ? 'Base:' : 'Seed:'}{' '}
                  <strong className="text-[#e5e7eb]">{topSeedTrack.name}</strong>
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={remix.tracks.length === 0}
            onClick={() => void playLocalTracks(remix.tracks, remix.tracks[0]?.id)}
            className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-45 text-black text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
          >
            <Play className="w-3.5 h-3.5 fill-black" />
            <span>{isEs ? 'Reproducir Remix' : 'Play Remix'}</span>
          </button>

          <button
            type="button"
            disabled={remix.tracks.length === 0}
            onClick={() =>
              void handleSavePlaylistExplicit(
                REMIX_FOLDER_NAME,
                remixDescriptionText,
                remix.tracks,
                false
              )
            }
            className="h-9 px-3.5 rounded-full bg-white hover:bg-[#ff6b00] disabled:opacity-45 text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Save className="w-3.5 h-3.5" />
            <span>
              {existingFolder
                ? isEs
                  ? 'Actualizar Remix'
                  : 'Update Remix'
                : isEs
                  ? 'Guardar en Playlists'
                  : 'Save to Playlists'}
            </span>
          </button>

          <button
            type="button"
            onClick={() =>
              navigate({
                name: 'analyze',
                trackId: topSeedTrack?.id,
              })
            }
            className="h-9 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <GitCompareArrows className="w-3.5 h-3.5 text-[#ff9142]" />
            <span>{isEs ? 'Analizar' : 'Analyze'}</span>
          </button>

          <button
            type="button"
            onClick={() => setExpanded((prev) => !prev)}
            className="h-9 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#d4d4d8] text-xs font-semibold inline-flex items-center gap-1 transition-colors"
          >
            <span>
              {expanded
                ? isEs
                  ? 'Ocultar'
                  : 'Hide'
                : isEs
                  ? `Ver lista (${remix.tracks.length})`
                  : `View list (${remix.tracks.length})`}
            </span>
            {expanded ? (
              <ChevronUp className="w-3.5 h-3.5" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>

      {/* Strict MX Genre Buckets Summary inside History */}
      <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-white/[0.06]">
        {genreMixes.buckets.map((bucket) => (
          <button
            key={bucket.definition.id}
            type="button"
            disabled={bucket.tracks.length === 0}
            onClick={() => void playLocalTracks(bucket.tracks, bucket.tracks[0]?.id)}
            className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.14] disabled:opacity-45 text-white text-[11px] font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: bucket.definition.accentHex }}
            />
            <span>{bucket.definition.name}</span>
            <span className="font-mono-tabular text-[#b8bcc6]">({bucket.tracks.length})</span>
          </button>
        ))}
      </div>

      {expanded && (
        <div className="max-h-72 overflow-y-auto rounded-xl bg-[#08090c] border border-white/[0.06] divide-y divide-white/[0.05]">
          {remix.tracks.length === 0 ? (
            <div className="p-5 text-center text-xs text-[#a6a6a6]">
              {isEs
                ? `Escucha una canción ${REMIX_MIN_PLAYS} veces para que se agregue aquí automáticamente.`
                : `Listen to a song ${REMIX_MIN_PLAYS} times to add it here automatically.`}
            </div>
          ) : (
            remix.tracks.map((tr, idx) => {
              const reason = remix.reasons[tr.id];
              const feat = resolveTrackFeatures(tr, getTrackAnalysis(tr.id));
              const detected = detectTrackGenreBucket(tr);
              return (
                <RemixTrackRow
                  key={tr.id}
                  track={tr}
                  index={idx}
                  isEs={isEs}
                  isActive={activeLocalTrackId === tr.id}
                  plays={reason?.playCount ?? 2}
                  bpm={feat.bpm ?? null}
                  camelot={feat.camelot ?? null}
                  genreId={detected.genreId}
                  recognizing={recognizingId === tr.id}
                  onPlay={handlePlayRow}
                  onRecognize={handleRecognizeTrack}
                  onAssignGenre={handleAssignTrackGenre}
                />
              );
            })
          )}
        </div>
      )}
    </section>
  );
});
RemixFolderCard.displayName = 'RemixFolderCard';
