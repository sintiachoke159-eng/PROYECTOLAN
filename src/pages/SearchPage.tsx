import React, { useEffect, useMemo, useState } from 'react';
import { FileAudio, GitCompareArrows, Heart, ListEnd, ListMusic, ListPlus, Pause, Play } from 'lucide-react';
import { MediaCard } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { MOOD_MAP, resolveTrackFeatures } from '../services/musicAnalysis';
import { formatDuration, spotifyApi } from '../services/spotifyClient';
import type { SpotifySearchResult, SpotifyTrack } from '../types/spotify';

interface SearchPageProps {
  query: string;
  filter?: 'all' | 'tracks' | 'artists' | 'albums' | 'playlists';
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

const DISCOVERY_CATEGORIES = [
  { id: 'latin', labelEs: 'Latina y Urbana', labelEn: 'Latin & Urban', query: 'genre:latin', gradient: 'from-orange-900 to-[#0d0d0d]' },
  { id: 'electronic', labelEs: 'Electrónica', labelEn: 'Electronic', query: 'genre:electronic', gradient: 'from-cyan-900 to-[#0d0d0d]' },
  { id: 'rock', labelEs: 'Rock Alternativo', labelEn: 'Alternative Rock', query: 'genre:rock', gradient: 'from-rose-900 to-[#0d0d0d]' },
  { id: 'jazz', labelEs: 'Jazz y Soul', labelEn: 'Jazz & Soul', query: 'genre:jazz', gradient: 'from-amber-900 to-[#0d0d0d]' },
  { id: 'hiphop', labelEs: 'Hip-Hop', labelEn: 'Hip-Hop', query: 'genre:hip-hop', gradient: 'from-orange-900 to-[#0d0d0d]' },
  { id: 'ambient', labelEs: 'Focus & Chill', labelEn: 'Focus & Chill', query: 'ambient instrumental', gradient: 'from-teal-900 to-[#0d0d0d]' },
];

export const SearchPage: React.FC<SearchPageProps> = ({
  query,
  filter = 'all',
  onOpenCreateWithTrack,
}) => {
  const { authenticated, publicCatalogReady, prefs, t, navigate, connectSpotify, syncLikedStatus } = useAuth();
  const {
    playTrack,
    localTracks,
    localPlaylists,
    activeLocalTrackId,
    isPlaying,
    likedLocalIds,
    analysisVersion,
    getTrackAnalysis,
    playLocalTrack,
    togglePlay,
    toggleLikeLocalTrack,
    addToQueue,
    playNextInQueue,
    playLocalPlaylist,
  } = usePlayer();
  const canBrowseCatalog = authenticated || publicCatalogReady;
  const isEs = prefs.language === 'es';

  const [activeFilter, setActiveFilter] = useState<'all' | 'tracks' | 'artists' | 'albums' | 'playlists'>(filter);
  const [results, setResults] = useState<SpotifySearchResult | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setActiveFilter(filter);
  }, [filter]);

  useEffect(() => {
    if (!canBrowseCatalog || !query.trim()) {
      setResults(null);
      setErrorMsg(null);
      return;
    }

    let cancelled = false;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const res = await spotifyApi.search(query.trim(), 'track,artist,album,playlist', 12);
        if (cancelled) return;
        setResults(res);
        const trackIds = (res.tracks?.items || []).map((item) => item.id).filter(Boolean);
        if (trackIds.length > 0) syncLikedStatus(trackIds);
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'Error al buscar en Spotify.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canBrowseCatalog, query, syncLikedStatus]);

  const normalizedQuery = query.trim().toLowerCase();

  const matchingLocalTracks = useMemo(() => {
    void analysisVersion;
    if (!normalizedQuery) return localTracks.slice(0, 6);
    return localTracks.filter((item) => {
      const feat = resolveTrackFeatures(item, getTrackAnalysis(item.id));
      const moodInfo = MOOD_MAP[feat.mood];
      return (
        item.name.toLowerCase().includes(normalizedQuery) ||
        item.artist.toLowerCase().includes(normalizedQuery) ||
        (item.album || '').toLowerCase().includes(normalizedQuery) ||
        feat.genre.toLowerCase().includes(normalizedQuery) ||
        (feat.camelot || '').toLowerCase().includes(normalizedQuery) ||
        (feat.musicalKey || '').toLowerCase().includes(normalizedQuery) ||
        (feat.bpm ? String(Math.round(feat.bpm)).includes(normalizedQuery) : false) ||
        moodInfo.labelEs.toLowerCase().includes(normalizedQuery) ||
        moodInfo.labelEn.toLowerCase().includes(normalizedQuery) ||
        feat.lyrics.toLowerCase().includes(normalizedQuery) ||
        (item.tags || []).some((tag) => tag.toLowerCase().includes(normalizedQuery))
      );
    });
  }, [analysisVersion, getTrackAnalysis, localTracks, normalizedQuery]);

  const matchingLocalArtists = useMemo(() => {
    if (!normalizedQuery) return [];
    const seen = new Map<string, { name: string; image?: string; count: number }>();
    for (const item of localTracks) {
      if (!item.artist.toLowerCase().includes(normalizedQuery)) continue;
      const key = item.artist.trim().toLowerCase();
      const existing = seen.get(key);
      if (existing) {
        existing.count += 1;
        if (!existing.image && item.artistImageUrl) existing.image = item.artistImageUrl;
      } else {
        seen.set(key, { name: item.artist, image: item.artistImageUrl, count: 1 });
      }
    }
    return Array.from(seen.values());
  }, [localTracks, normalizedQuery]);

  const matchingLocalPlaylists = useMemo(() => {
    if (!normalizedQuery) return [];
    return localPlaylists.filter(
      (pl) =>
        pl.name.toLowerCase().includes(normalizedQuery) ||
        (pl.description || '').toLowerCase().includes(normalizedQuery)
    );
  }, [localPlaylists, normalizedQuery]);

  const filterTabs: Array<{ id: typeof activeFilter; label: string }> = [
    { id: 'all', label: t.search.all },
    { id: 'tracks', label: t.search.tracks },
    { id: 'artists', label: t.search.artists },
    { id: 'albums', label: t.search.albums },
    { id: 'playlists', label: t.search.playlists },
  ];

  const tracks = results?.tracks?.items || [];
  const artists = results?.artists?.items || [];
  const albums = results?.albums?.items || [];
  const playlists = (results?.playlists?.items || []).filter((p): p is NonNullable<typeof p> => Boolean(p));

  const hasSpotifyResults = tracks.length > 0 || artists.length > 0 || albums.length > 0 || playlists.length > 0;
  const hasLocalMatches =
    matchingLocalTracks.length > 0 ||
    matchingLocalArtists.length > 0 ||
    matchingLocalPlaylists.length > 0;

  return (
    <div className="space-y-6 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">
          {query.trim() ? `${t.search.title}: “${query.trim()}”` : t.search.title}
        </h1>

        <div className="flex items-center gap-1.5 flex-wrap">
          {filterTabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveFilter(tab.id)}
              className={`h-8 px-3.5 rounded-full text-xs font-semibold transition-colors whitespace-nowrap ${
                activeFilter === tab.id
                  ? 'bg-white text-black'
                  : 'bg-[#161616] text-[#d4d4d4] hover:bg-[#222222] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {!canBrowseCatalog && (
        <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] p-5 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-[#d4d4d4] max-w-xl">
            {isEs
              ? 'Puedes buscar tus audios locales al instante. Conecta Spotify para explorar también su catálogo oficial.'
              : 'You can search your local audio instantly. Connect Spotify to browse its official catalog too.'}
          </p>
          <button
            type="button"
            onClick={connectSpotify}
            className="h-9 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold whitespace-nowrap"
          >
            {t.topbar.connect}
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-xl bg-red-950/50 border border-red-500/30 text-sm text-red-200">{errorMsg}</div>
      )}

      {/* Local Search Results (always available offline & without Spotify login) */}
      {(activeFilter === 'all' || activeFilter === 'tracks') && matchingLocalTracks.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-lg font-bold text-white flex items-center gap-2">
              <FileAudio className="w-4 h-4 text-[#ff6b00]" />
              <span>
                {normalizedQuery
                  ? isEs
                    ? 'Audios locales encontrados'
                    : 'Matching local audio'
                  : isEs
                  ? 'Tus audios locales'
                  : 'Your local audio'}
              </span>
            </h2>
            <button
              type="button"
              onClick={() => navigate({ name: 'downloads' })}
              className="text-xs font-semibold text-[#c4c4c4] hover:text-white"
            >
              {isEs ? 'Abrir biblioteca local' : 'Open local library'} →
            </button>
          </div>
          <div className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] divide-y divide-white/[0.05]">
            {matchingLocalTracks.map((track) => {
              const isCurrent = activeLocalTrackId === track.id;
              const playingThis = isCurrent && isPlaying;
              const isLiked = likedLocalIds.has(track.id);
              const thumb = track.artistImageUrl || track.coverDataUrl;
              return (
                <div key={track.id} className="px-3 py-2.5 flex items-center gap-3 hover:bg-white/[0.04]">
                  <button
                    type="button"
                    onClick={() => (isCurrent ? togglePlay() : playLocalTrack(track))}
                    className={`w-10 h-10 overflow-hidden flex items-center justify-center shrink-0 relative ${
                      track.artistImageUrl ? 'rounded-full' : 'rounded-md'
                    } bg-[#1a1a1a] text-white hover:bg-[#ff6b00] hover:text-black`}
                    aria-label={playingThis ? 'Pausar' : `Reproducir ${track.name}`}
                  >
                    {thumb ? (
                      <img src={thumb} alt={track.artist} className="w-full h-full object-cover" />
                    ) : playingThis ? (
                      <Pause className="w-4 h-4 fill-current" />
                    ) : (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <button
                      type="button"
                      onClick={() => (isCurrent ? togglePlay() : playLocalTrack(track))}
                      className={`text-sm font-semibold truncate block text-left max-w-full ${
                        isCurrent ? 'text-[#ff6b00]' : 'text-white'
                      }`}
                    >
                      {track.name}
                    </button>
                    <div className="text-xs text-[#c4c4c4] truncate tabular-nums">
                      {(() => {
                        const feat = resolveTrackFeatures(track, getTrackAnalysis(track.id));
                        const parts = [track.artist];
                        if (track.album) parts.push(track.album);
                        if (feat.genre) parts.push(feat.genre);
                        if (feat.bpm) parts.push(`${Math.round(feat.bpm)} BPM`);
                        if (feat.camelot) parts.push(feat.camelot);
                        parts.push(
                          isEs ? MOOD_MAP[feat.mood].shortEs : MOOD_MAP[feat.mood].shortEn
                        );
                        return parts.join(' · ');
                      })()}
                    </div>
                  </div>
                  <span className="text-xs font-mono-tabular text-[#a6a6a6] max-sm:hidden">
                    {track.durationMs > 0 ? formatDuration(track.durationMs) : ''}
                  </span>
                  <button
                    type="button"
                    onClick={() => navigate({ name: 'analyze', trackId: track.id })}
                    title={isEs ? 'Similares y comparar' : 'Similar & compare'}
                    aria-label={isEs ? 'Similares y comparar' : 'Similar & compare'}
                    className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[#c4c4c4] hover:text-[#ff6b00]"
                  >
                    <GitCompareArrows className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => playNextInQueue(track)}
                    title={isEs ? 'Sonar siguiente' : 'Play next'}
                    aria-label={isEs ? 'Sonar siguiente' : 'Play next'}
                    className="w-8 h-8 rounded-full flex items-center justify-center shrink-0 text-[#c4c4c4] hover:text-white max-sm:hidden"
                  >
                    <ListEnd className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => toggleLikeLocalTrack(track.id)}
                    aria-label={isLiked ? 'Quitar de favoritas' : 'Guardar en favoritas'}
                    className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                      isLiked ? 'text-[#ff6b00]' : 'text-[#c4c4c4] hover:text-white'
                    }`}
                  >
                    <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
                  </button>
                  <button
                    type="button"
                    onClick={() => addToQueue(track)}
                    aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white shrink-0"
                  >
                    <ListPlus className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {(activeFilter === 'all' || activeFilter === 'artists') && matchingLocalArtists.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white">
            {isEs ? 'Artistas locales' : 'Local artists'}
          </h2>
          <div className="flex flex-wrap gap-2.5">
            {matchingLocalArtists.map((artist) => (
              <button
                key={artist.name}
                type="button"
                onClick={() =>
                  navigate({ name: 'library', tab: 'artists', artistName: artist.name })
                }
                className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-[#0d0d0d] hover:bg-[#161616] border border-white/[0.06] transition-colors"
              >
                <div className="w-9 h-9 rounded-full bg-[#1a1a1a] overflow-hidden flex items-center justify-center shrink-0">
                  {artist.image ? (
                    <img src={artist.image} alt={artist.name} className="w-full h-full object-cover" />
                  ) : (
                    <FileAudio className="w-4 h-4 text-[#a6a6a6]" />
                  )}
                </div>
                <div className="text-left">
                  <div className="text-xs font-semibold text-white">{artist.name}</div>
                  <div className="text-[11px] text-[#c4c4c4]">
                    {artist.count} {isEs ? 'audios' : 'tracks'}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {(activeFilter === 'all' || activeFilter === 'playlists') && matchingLocalPlaylists.length > 0 && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white">
            {isEs ? 'Playlists locales' : 'Local playlists'}
          </h2>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {matchingLocalPlaylists.map((pl) => (
              <div
                key={pl.id}
                className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] p-3.5 flex items-center gap-3"
              >
                <ListMusic className="w-5 h-5 text-[#ff6b00] shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-semibold text-white truncate">{pl.name}</div>
                  <div className="text-xs text-[#c4c4c4]">
                    {pl.trackIds.length} {isEs ? 'canciones' : 'tracks'}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => playLocalPlaylist(pl)}
                  className="w-8 h-8 rounded-full bg-[#ff6b00] text-black flex items-center justify-center shrink-0"
                  aria-label={`Reproducir ${pl.name}`}
                >
                  <Play className="w-3.5 h-3.5 fill-black ml-0.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {!query.trim() ? (
        <section>
          <h2 className="font-display text-lg font-bold text-white mb-4">{t.search.browseGenres}</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4">
            {DISCOVERY_CATEGORIES.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => navigate({ name: 'search', query: cat.query, filter: 'all' })}
                className={`h-28 rounded-xl bg-gradient-to-br ${cat.gradient} border border-white/[0.08] p-4 text-left flex flex-col justify-end hover:scale-[1.02] transition-transform`}
              >
                <span className="font-display text-base font-bold text-white">
                  {prefs.language === 'es' ? cat.labelEs : cat.labelEn}
                </span>
              </button>
            ))}
          </div>
          <p className="text-sm text-[#c4c4c4] mt-6">{t.search.emptyPrompt}</p>
        </section>
      ) : loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="h-14 rounded-lg bg-white/[0.05] animate-pulse" />
          ))}
        </div>
      ) : !hasSpotifyResults && !hasLocalMatches && canBrowseCatalog ? (
        <div className="p-8 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
          {t.search.noResults}
        </div>
      ) : !hasSpotifyResults && !hasLocalMatches ? (
        <div className="p-8 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
          {isEs
            ? 'No se encontraron audios locales que coincidan con tu búsqueda.'
            : 'No local audio tracks matched your search.'}
        </div>
      ) : (
        <div className="space-y-8">
          {(activeFilter === 'all' || activeFilter === 'tracks') && tracks.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-bold text-white mb-3">{t.search.tracks}</h2>
              <TrackList
                tracks={activeFilter === 'all' ? tracks.slice(0, 8) : tracks}
                onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)}
              />
            </section>
          )}

          {(activeFilter === 'all' || activeFilter === 'artists') && artists.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-bold text-white mb-3">{t.search.artists}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {artists.map((artist) => (
                  <MediaCard
                    key={artist.id}
                    title={artist.name}
                    subtitle={artist.genres?.[0] || t.search.artists}
                    images={artist.images}
                    kind="artist"
                    onClick={() => navigate({ name: 'artist', id: artist.id })}
                  />
                ))}
              </div>
            </section>
          )}

          {(activeFilter === 'all' || activeFilter === 'albums') && albums.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-bold text-white mb-3">{t.search.albums}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {albums.map((album) => (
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

          {(activeFilter === 'all' || activeFilter === 'playlists') && playlists.length > 0 && (
            <section>
              <h2 className="font-display text-xl font-bold text-white mb-3">{t.search.playlists}</h2>
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
                {playlists.map((pl) => (
                  <MediaCard
                    key={pl.id}
                    title={pl.name}
                    subtitle={pl.owner?.display_name || 'Playlist'}
                    images={pl.images}
                    kind="playlist"
                    onClick={() => navigate({ name: 'playlist', id: pl.id })}
                    onQuickPlay={() =>
                      playTrack({
                        track: {
                          id: pl.id,
                          name: pl.name,
                          uri: pl.uri,
                          duration_ms: 0,
                          artists: [{ id: '', name: pl.owner?.display_name || 'Spotify', uri: '' }],
                          album: { id: '', name: pl.name, uri: pl.uri, images: pl.images || [], artists: [] },
                        },
                        contextUri: pl.uri,
                        offsetPosition: 0,
                      })
                    }
                  />
                ))}
              </div>
            </section>
          )}
        </div>
      )}
    </div>
  );
};
