import React, { useEffect, useState } from 'react';
import { ExternalLink, Play, UserCheck, UserPlus } from 'lucide-react';
import { CoverArt } from '../components/CoverArt';
import { MediaCard } from '../components/MediaCard';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayerActions } from '../context/PlayerContext';
import { spotifyApi } from '../services/spotifyClient';
import type { SpotifyAlbumSimplified, SpotifyArtist, SpotifyTrack } from '../types/spotify';

interface ArtistPageProps {
  artistId: string;
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

export const ArtistPage: React.FC<ArtistPageProps> = ({ artistId, onOpenCreateWithTrack }) => {
  const {
    authenticated,
    publicCatalogReady,
    connecting,
    connectSpotify,
    prefs,
    t,
    navigate,
    notify,
    syncLikedStatus,
  } = useAuth();
  const { playTrack } = usePlayerActions();
  const canBrowseCatalog = authenticated || publicCatalogReady;

  const [artist, setArtist] = useState<SpotifyArtist | null>(null);
  const [topTracks, setTopTracks] = useState<SpotifyTrack[]>([]);
  const [albums, setAlbums] = useState<SpotifyAlbumSimplified[]>([]);
  const [following, setFollowing] = useState(false);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!canBrowseCatalog) {
      setLoading(false);
      return;
    }
    let cancelled = false;
    (async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const [artistData, topData, albumsData, followData] = await Promise.all([
          spotifyApi.getArtist(artistId),
          spotifyApi.getArtistTopTracks(artistId),
          spotifyApi.getArtistAlbums(artistId, 18),
          authenticated ? spotifyApi.checkFollowingArtist(artistId).catch(() => [false]) : Promise.resolve([false]),
        ]);
        if (cancelled) return;
        setArtist(artistData);
        const tracks = topData.tracks || [];
        setTopTracks(tracks);
        setAlbums(albumsData.items || []);
        setFollowing(Boolean(followData[0]));
        if (tracks.length > 0 && authenticated) syncLikedStatus(tracks.map((tr) => tr.id));
      } catch (err) {
        if (!cancelled) {
          setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el artista.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [artistId, authenticated, canBrowseCatalog, syncLikedStatus]);

  const handleToggleFollow = async () => {
    if (!artist) return;
    try {
      if (following) {
        await spotifyApi.unfollowArtist(artist.id);
        setFollowing(false);
        notify(
          prefs.language === 'es' ? `Dejaste de seguir a ${artist.name}.` : `Unfollowed ${artist.name}.`,
          'info'
        );
      } else {
        await spotifyApi.followArtist(artist.id);
        setFollowing(true);
        notify(
          prefs.language === 'es' ? `Ahora sigues a ${artist.name}.` : `Following ${artist.name}.`,
          'success'
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo actualizar seguimiento.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-48 rounded-2xl bg-white/[0.05] animate-pulse" />
        <div className="h-64 rounded-2xl bg-white/[0.04] animate-pulse" />
      </div>
    );
  }

  if (errorMsg || !artist) {
    return (
      <div className="p-6 rounded-2xl bg-[#0d0d0d] border border-white/10 text-sm text-[#d4d4d4] space-y-4 max-w-xl">
        <p>{errorMsg || t.home.connectToLoad}</p>
        {!authenticated && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => navigate({ name: 'drive' })}
              disabled={connecting}
              className="h-10 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold disabled:opacity-60 transition-colors"
            >
              {connecting ? t.topbar.connecting : t.topbar.connect}
            </button>
            <button
              type="button"
              onClick={() => navigate({ name: 'drive' })}
              className="h-10 px-4 rounded-full border border-white/15 hover:bg-white/10 text-xs font-semibold text-white transition-colors"
            >
              Google Drive
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-10">
      <section className="rounded-2xl bg-gradient-to-b from-[#3d1904]/70 to-[#060606] p-6 sm:p-8 border border-white/[0.06] flex flex-col sm:flex-row sm:items-end gap-6">
        <CoverArt
          images={artist.images}
          alt={artist.name}
          kind="artist"
          rounded="full"
          className="w-36 h-36 sm:w-44 sm:h-44 shadow-2xl"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#ffb87a] mb-1">
            {prefs.language === 'es' ? 'Artista' : 'Artist'}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight truncate">
            {artist.name}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#d4d4d4] mt-3">
            {typeof artist.followers?.total === 'number' && (
              <span className="font-mono-tabular">
                {artist.followers.total.toLocaleString()} {t.common.followers}
              </span>
            )}
            {artist.genres && artist.genres.length > 0 && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-[#c4c4c4]">{artist.genres.slice(0, 3).join(' / ')}</span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-5">
            {topTracks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  playTrack({
                    track: topTracks[0],
                    uris: topTracks.map((tr) => tr.uri),
                  })
                }
                className="h-10 px-6 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-2 transition-colors"
              >
                <Play className="w-4 h-4 fill-black" />
                <span>{t.common.playAll}</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleToggleFollow}
              className="h-10 px-5 rounded-full border border-white/25 hover:border-white text-xs font-semibold text-white flex items-center gap-2 transition-colors"
            >
              {following ? <UserCheck className="w-4 h-4 text-[#ff6b00]" /> : <UserPlus className="w-4 h-4" />}
              <span>{following ? t.common.following : t.common.follow}</span>
            </button>

            {artist.external_urls?.spotify && (
              <a
                href={artist.external_urls.spotify}
                target="_blank"
                rel="noreferrer"
                className="h-10 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t.common.openInSpotify}</span>
              </a>
            )}
          </div>
        </div>
      </section>

      {topTracks.length > 0 && (
        <section>
          <h2 className="font-display text-xl font-bold text-white mb-3">
            {prefs.language === 'es' ? 'Canciones populares' : 'Popular tracks'}
          </h2>
          <TrackList tracks={topTracks} onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)} />
        </section>
      )}

      {albums.length > 0 && (
        <section>
          <h2 className="font-display text-xl font-bold text-white mb-3">
            {prefs.language === 'es' ? 'Discografía' : 'Discography'}
          </h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-4">
            {albums.map((album) => (
              <MediaCard
                key={album.id}
                title={album.name}
                subtitle={`${album.release_date?.slice(0, 4) || ''} · ${album.album_type || 'album'}`}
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
