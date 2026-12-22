import React, { useEffect, useMemo, useState } from 'react';
import { FileAudio, Heart, ListPlus, Pause, Play, Upload } from 'lucide-react';
import { MediaCard } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { ALL_GENRES, findGenreById, type GenreDefinition } from '../data/genres';
import { spotifyApi } from '../services/spotifyClient';
import type { LocalAudioTrack, SpotifyAlbumSimplified, SpotifyTrack } from '../types/spotify';

interface ExplorePageProps {
  initialGenre?: string;
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

function trackMatchesGenre(track: LocalAudioTrack, genre: GenreDefinition): boolean {
  const haystack = [
    track.genre || '',
    track.name || '',
    track.artist || '',
    track.album || '',
    ...(track.tags || []),
  ]
    .join(' ')
    .toLowerCase();
  return genre.matchTerms.some((term) => haystack.includes(term));
}

export const ExplorePage: React.FC<ExplorePageProps> = ({
  initialGenre,
  onOpenCreateWithTrack,
}) => {
  const {
    authenticated,
    publicCatalogReady,
    prefs,
    t,
    navigate,
    connectSpotify,
    syncLikedStatus,
  } = useAuth();
  const {
    localTracks,
    likedLocalIds,
    activeLocalTrackId,
    isPlaying,
    playLocalTrack,
    playLocalTracks,
    togglePlay,
    toggleLikeLocalTrack,
    addToQueue,
  } = usePlayer();

  const isEs = prefs.language === 'es';
  const canBrowseCatalog = authenticated || publicCatalogReady;
  const [selectedGenre, setSelectedGenre] = useState<GenreDefinition>(() =>
    findGenreById(initialGenre)
  );
  const [moodTracks, setMoodTracks] = useState<SpotifyTrack[]>([]);
  const [newReleases, setNewReleases] = useState<SpotifyAlbumSimplified[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    setSelectedGenre(findGenreById(initialGenre));
  }, [initialGenre]);

  useEffect(() => {
    if (!canBrowseCatalog) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [searchRes, releasesRes] = await Promise.all([
          spotifyApi.search(selectedGenre.query, 'track', 12),
          spotifyApi.getNewReleases(12).catch(() => ({ albums: { items: [] } })),
        ]);
        if (cancelled) return;
        const tracks = searchRes.tracks?.items || [];
        setMoodTracks(tracks);
        setNewReleases(releasesRes.albums?.items || []);
        if (tracks.length > 0 && authenticated) syncLikedStatus(tracks.map((tr) => tr.id));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, canBrowseCatalog, selectedGenre, syncLikedStatus]);

  const matchingLocalTracks = useMemo(
    () => localTracks.filter((tr) => trackMatchesGenre(tr, selectedGenre)),
    [localTracks, selectedGenre]
  );

  const genreLabel = isEs ? selectedGenre.labelEs : selectedGenre.labelEn;

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
            {genreLabel}
          </h1>
          <p className="text-xs text-[#c4c4c4] mt-0.5 tabular-nums">
            {matchingLocalTracks.length}{' '}
            {matchingLocalTracks.length === 1
              ? isEs
                ? 'canción en tu biblioteca'
                : 'track in your library'
              : isEs
              ? 'canciones en tu biblioteca'
              : 'tracks in your library'}
          </p>
        </div>
        {matchingLocalTracks.length > 0 && (
          <button
            type="button"
            onClick={() => void playLocalTracks(matchingLocalTracks)}
            className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-extrabold inline-flex items-center gap-1.5 transition-colors"
          >
            <Play className="w-3.5 h-3.5 fill-black" />
            <span>{isEs ? 'Reproducir género' : 'Play genre'}</span>
          </button>
        )}
      </div>

      {/* All 22 genres selector */}
      <div className="flex items-center gap-2 flex-wrap">
        {ALL_GENRES.map((genre) => {
          const active = selectedGenre.id === genre.id;
          return (
            <button
              key={genre.id}
              type="button"
              onClick={() => {
                setSelectedGenre(genre);
                navigate({ name: 'explore', genre: genre.id });
              }}
              className={`h-8 px-3.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#ff6b00] text-black font-bold'
                  : genre.featured
                  ? 'bg-white/10 text-white hover:bg-white/20'
                  : 'bg-[#141414] text-[#d4d4d4] hover:bg-[#222222] hover:text-white'
              }`}
            >
              {isEs ? genre.labelEs : genre.labelEn}
            </button>
          );
        })}
      </div>

      {/* Local Library matches for this genre */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-white">
          {isEs ? `En tu biblioteca · ${genreLabel}` : `In your library · ${genreLabel}`}
        </h2>

        {matchingLocalTracks.length === 0 ? (
          <div className="rounded-2xl bg-[#0d0d0d] border border-dashed border-white/15 p-6 flex flex-wrap items-center justify-between gap-4">
            <div className="space-y-1 max-w-xl">
              <p className="text-sm font-semibold text-white">
                {isEs
                  ? `Todavía no hay canciones de ${genreLabel}`
                  : `No ${genreLabel} songs yet`}
              </p>
              <p className="text-xs text-[#c4c4c4]">
                {isEs
                  ? `Sube pistas o agrega la etiqueta "${genreLabel}" en Descargas para verlas aquí automáticamente.`
                  : `Upload tracks or add the "${genreLabel}" tag in Downloads to see them here automatically.`}
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate({ name: 'downloads' })}
              className="h-9 px-4 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <Upload className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>{isEs ? 'Ir a Descargas' : 'Go to Downloads'}</span>
            </button>
          </div>
        ) : (
          <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] divide-y divide-white/[0.05]">
            {matchingLocalTracks.map((track) => {
              const isCurrent = activeLocalTrackId === track.id;
              const playingThis = isCurrent && isPlaying;
              const thumb = track.artistImageUrl || track.coverDataUrl;
              const isLiked = likedLocalIds.has(track.id);
              return (
                <div
                  key={track.id}
                  className="px-4 py-2.5 flex items-center gap-3 hover:bg-white/[0.04]"
                >
                  <button
                    type="button"
                    onClick={() => (isCurrent ? togglePlay() : void playLocalTrack(track))}
                    className={`w-10 h-10 overflow-hidden flex items-center justify-center shrink-0 ${
                      track.artistImageUrl ? 'rounded-full' : 'rounded-md'
                    } bg-[#1a1a1a] text-white`}
                    aria-label={playingThis ? 'Pausar' : `Reproducir ${track.name}`}
                  >
                    {thumb ? (
                      <img src={thumb} alt={track.artist} className="w-full h-full object-cover" />
                    ) : playingThis ? (
                      <Pause className="w-4 h-4 fill-current text-[#ff6b00]" />
                    ) : (
                      <FileAudio className="w-4 h-4 text-[#c4c4c4]" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => (isCurrent ? togglePlay() : void playLocalTrack(track))}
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
                    onClick={() => void toggleLikeLocalTrack(track.id)}
                    aria-label={isEs ? 'Favorita' : 'Like'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                      isLiked ? 'text-[#ff6b00]' : 'text-[#a6a6a6] hover:text-white'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => addToQueue(track)}
                    aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#a6a6a6] hover:text-white shrink-0"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Optional Spotify catalog results */}
      {canBrowseCatalog ? (
        <>
          <section className="space-y-3">
            <h2 className="font-display text-lg font-bold text-white">
              {isEs ? `Catálogo · ${genreLabel}` : `Catalog · ${genreLabel}`}
            </h2>
            {loading ? (
              <div className="space-y-2">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
                ))}
              </div>
            ) : (
              <TrackList tracks={moodTracks} onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)} />
            )}
          </section>

          {newReleases.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-bold text-white mb-4">{t.home.newReleases}</h2>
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
        </>
      ) : (
        <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-5 flex flex-wrap items-center justify-between gap-4">
          <p className="text-xs text-[#d4d4d4]">{t.home.connectToLoad}</p>
          <button
            type="button"
            onClick={() => navigate({ name: 'drive' })}
            className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold cursor-pointer"
          >
            {t.topbar.connect}
          </button>
        </div>
      )}
    </div>
  );
};
