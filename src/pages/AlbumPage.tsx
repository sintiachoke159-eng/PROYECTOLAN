import React, { useEffect, useMemo, useState } from 'react';
import { Check, ExternalLink, Heart, Play } from 'lucide-react';
import { CoverArt } from '../components/CoverArt';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayerActions } from '../context/PlayerContext';
import { formatTotalDuration, spotifyApi } from '../services/spotifyClient';
import type { SpotifyAlbumFull, SpotifyTrack } from '../types/spotify';

interface AlbumPageProps {
  albumId: string;
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

export const AlbumPage: React.FC<AlbumPageProps> = ({ albumId, onOpenCreateWithTrack }) => {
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

  const [album, setAlbum] = useState<SpotifyAlbumFull | null>(null);
  const [saved, setSaved] = useState(false);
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
        const [albumData, savedStatus] = await Promise.all([
          spotifyApi.getAlbum(albumId),
          authenticated ? spotifyApi.checkSavedAlbums([albumId]).catch(() => [false]) : Promise.resolve([false]),
        ]);
        if (cancelled) return;
        setAlbum(albumData);
        setSaved(Boolean(savedStatus[0]));
        const ids = (albumData.tracks?.items || []).map((tr) => tr.id).filter(Boolean);
        if (ids.length > 0 && authenticated) syncLikedStatus(ids);
      } catch (err) {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar el álbum.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [albumId, authenticated, canBrowseCatalog, syncLikedStatus]);

  const normalizedTracks = useMemo<SpotifyTrack[]>(() => {
    if (!album?.tracks?.items) return [];
    return album.tracks.items.map((tr) => ({
      ...tr,
      album: {
        id: album.id,
        name: album.name,
        images: album.images,
        artists: album.artists,
        uri: album.uri,
      },
    }));
  }, [album]);

  const totalDurationMs = useMemo(
    () => normalizedTracks.reduce((acc, tr) => acc + (tr.duration_ms || 0), 0),
    [normalizedTracks]
  );

  const handleToggleSaveAlbum = async () => {
    if (!album) return;
    try {
      if (saved) {
        await spotifyApi.removeSavedAlbums([album.id]);
        setSaved(false);
        notify(
          prefs.language === 'es' ? `"${album.name}" eliminado de tus álbumes.` : `Removed "${album.name}".`,
          'info'
        );
      } else {
        await spotifyApi.saveAlbums([album.id]);
        setSaved(true);
        notify(
          prefs.language === 'es' ? `"${album.name}" guardado en tu biblioteca.` : `Saved "${album.name}".`,
          'success'
        );
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo actualizar el álbum.', 'error');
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

  if (errorMsg || !album) {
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
    <div className="space-y-7 pb-10">
      <section className="rounded-2xl bg-gradient-to-b from-[#2f1404]/80 to-[#060606] p-6 sm:p-8 border border-white/[0.06] flex flex-col sm:flex-row sm:items-end gap-6">
        <CoverArt images={album.images} alt={album.name} kind="album" className="w-40 h-40 sm:w-48 sm:h-48 shadow-2xl" />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#ffb87a] mb-1">
            {album.album_type === 'single'
              ? 'Single'
              : prefs.language === 'es'
              ? 'Álbum'
              : 'Album'}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
            {album.name}
          </h1>

          <div className="flex flex-wrap items-center gap-2 text-xs text-[#d4d4d4] mt-3">
            {album.artists.map((artist, idx) => (
              <React.Fragment key={artist.id || artist.name}>
                {idx > 0 && ', '}
                <button
                  type="button"
                  onClick={() => artist.id && navigate({ name: 'artist', id: artist.id })}
                  className="font-semibold text-white hover:underline"
                >
                  {artist.name}
                </button>
              </React.Fragment>
            ))}
            {album.release_date && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">{album.release_date.slice(0, 4)}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">
              {normalizedTracks.length} {t.common.tracksCount}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatTotalDuration(totalDurationMs)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-5">
            {normalizedTracks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  playTrack({
                    track: normalizedTracks[0],
                    contextUri: album.uri,
                    offsetPosition: 0,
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
              onClick={handleToggleSaveAlbum}
              className="h-10 px-5 rounded-full border border-white/25 hover:border-white text-xs font-semibold text-white flex items-center gap-2 transition-colors"
            >
              {saved ? <Check className="w-4 h-4 text-[#ff6b00]" /> : <Heart className="w-4 h-4" />}
              <span>{saved ? t.common.savedAlbum : t.common.saveAlbum}</span>
            </button>

            {album.external_urls?.spotify && (
              <a
                href={album.external_urls.spotify}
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

      <TrackList
        tracks={normalizedTracks}
        contextUri={album.uri}
        showAlbum={false}
        showCover={false}
        onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)}
      />

      {album.copyrights && album.copyrights.length > 0 && (
        <div className="text-[11px] text-[#a3a3a3] pt-4 border-t border-white/[0.06] space-y-1">
          {album.copyrights.map((c, idx) => (
            <p key={idx}>{c.text}</p>
          ))}
        </div>
      )}
    </div>
  );
};
