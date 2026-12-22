import React, { useEffect, useMemo, useState } from 'react';
import { BookmarkPlus, Download, ExternalLink, Play } from 'lucide-react';
import { CoverArt } from '../components/CoverArt';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayerActions } from '../context/PlayerContext';
import { formatTotalDuration, spotifyApi } from '../services/spotifyClient';
import type { SpotifyPlaylistFull, SpotifyTrack } from '../types/spotify';

interface PlaylistPageProps {
  playlistId: string;
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export const PlaylistPage: React.FC<PlaylistPageProps> = ({
  playlistId,
  onOpenCreateWithTrack,
}) => {
  const {
    authenticated,
    publicCatalogReady,
    connecting,
    connectSpotify,
    navigate,
    prefs,
    t,
    saveOfflineSnapshot,
    syncLikedStatus,
  } = useAuth();
  const { playTrack } = usePlayerActions();
  const canBrowseCatalog = authenticated || publicCatalogReady;

  const [playlist, setPlaylist] = useState<SpotifyPlaylistFull | null>(null);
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
        const data = await spotifyApi.getPlaylist(playlistId);
        if (cancelled) return;
        setPlaylist(data);
        const ids = (data.tracks?.items || []).map((i) => i.track?.id).filter((id): id is string => Boolean(id));
        if (ids.length > 0 && authenticated) syncLikedStatus(ids);
      } catch (err) {
        if (!cancelled) setErrorMsg(err instanceof Error ? err.message : 'No se pudo cargar la playlist.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [authenticated, canBrowseCatalog, playlistId, syncLikedStatus]);

  const tracks = useMemo<SpotifyTrack[]>(
    () => (playlist?.tracks?.items || []).map((item) => item.track).filter((tr): tr is SpotifyTrack => Boolean(tr)),
    [playlist]
  );

  const totalDurationMs = useMemo(
    () => tracks.reduce((acc, tr) => acc + (tr.duration_ms || 0), 0),
    [tracks]
  );

  const exportJson = () => {
    if (!playlist) return;
    const payload = {
      name: playlist.name,
      description: playlist.description,
      owner: playlist.owner?.display_name || playlist.owner?.id,
      exportedAt: new Date().toISOString(),
      tracks: tracks.map((tr, index) => ({
        position: index + 1,
        name: tr.name,
        artists: tr.artists.map((a) => a.name).join(', '),
        album: tr.album?.name || '',
        durationMs: tr.duration_ms,
        uri: tr.uri,
      })),
    };
    const slug = playlist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'playlist';
    triggerDownload(`${slug}.json`, JSON.stringify(payload, null, 2), 'application/json');
  };

  const exportCsv = () => {
    if (!playlist) return;
    const escapeCsv = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      ['Position', 'Title', 'Artists', 'Album', 'DurationMs', 'SpotifyURI'].join(','),
      ...tracks.map((tr, i) =>
        [
          i + 1,
          escapeCsv(tr.name),
          escapeCsv(tr.artists.map((a) => a.name).join('; ')),
          escapeCsv(tr.album?.name || ''),
          tr.duration_ms,
          escapeCsv(tr.uri),
        ].join(',')
      ),
    ];
    const slug = playlist.name.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'playlist';
    triggerDownload(`${slug}.csv`, rows.join('\n'), 'text/csv;charset=utf-8');
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-48 rounded-2xl bg-white/[0.05] animate-pulse" />
        <div className="h-64 rounded-2xl bg-white/[0.04] animate-pulse" />
      </div>
    );
  }

  if (errorMsg || !playlist) {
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
      <section className="rounded-2xl bg-gradient-to-b from-[#351604]/80 to-[#060606] p-6 sm:p-8 border border-white/[0.06] flex flex-col sm:flex-row sm:items-end gap-6">
        <CoverArt
          images={playlist.images}
          alt={playlist.name}
          kind="playlist"
          className="w-40 h-40 sm:w-48 sm:h-48 shadow-2xl"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#ffb87a] mb-1">Playlist</p>
          <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight">
            {playlist.name}
          </h1>
          {playlist.description && (
            <p className="text-xs text-[#f2d3b8] mt-2 max-w-2xl leading-relaxed">{playlist.description}</p>
          )}
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#d4d4d4] mt-3">
            <span className="font-semibold text-white">
              {playlist.owner?.display_name || playlist.owner?.id}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">
              {tracks.length} {t.common.tracksCount}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono-tabular">{formatTotalDuration(totalDurationMs)}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 mt-5">
            {tracks.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  playTrack({
                    track: tracks[0],
                    contextUri: playlist.uri,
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
              onClick={() => saveOfflineSnapshot(playlist)}
              className="h-10 px-4 rounded-full border border-white/20 hover:border-white/50 text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
            >
              <BookmarkPlus className="w-3.5 h-3.5" />
              <span>{prefs.language === 'es' ? 'Guardar ficha local' : 'Cache metadata'}</span>
            </button>

            <button
              type="button"
              onClick={exportJson}
              className="h-10 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.common.exportJson}</span>
            </button>

            <button
              type="button"
              onClick={exportCsv}
              className="h-10 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{t.common.exportCsv}</span>
            </button>

            {playlist.external_urls?.spotify && (
              <a
                href={playlist.external_urls.spotify}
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

      {tracks.length > 0 ? (
        <TrackList
          tracks={tracks}
          contextUri={playlist.uri}
          onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)}
        />
      ) : (
        <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
          {t.library.emptyItems}
        </div>
      )}
    </div>
  );
};
