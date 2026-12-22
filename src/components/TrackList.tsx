import React, { useEffect, useRef, useState } from 'react';
import { ExternalLink, Heart, ListPlus, Pause, Play } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { formatDuration } from '../services/spotifyClient';
import type { SpotifyTrack } from '../types/spotify';
import { CoverArt } from './CoverArt';

interface TrackListProps {
  tracks: SpotifyTrack[];
  contextUri?: string;
  showAlbum?: boolean;
  showCover?: boolean;
  extraColumnHeader?: string;
  renderExtraColumn?: (track: SpotifyTrack, index: number) => React.ReactNode;
  onOpenCreateWithTrack?: (track: SpotifyTrack) => void;
}

export const TrackList: React.FC<TrackListProps> = ({
  tracks,
  contextUri,
  showAlbum = true,
  showCover = true,
  extraColumnHeader,
  renderExtraColumn,
  onOpenCreateWithTrack,
}) => {
  const { authenticated, likedTrackIds, playlists, prefs, t, navigate, toggleLikeTrack, addTrackToUserPlaylist } =
    useAuth();
  const { currentTrack, isPlaying, playTrack, togglePlay } = usePlayer();
  const [menuTrackId, setMenuTrackId] = useState<string | null>(null);
  const openMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuTrackId) return;
    const onPointerDown = (e: MouseEvent) => {
      if (openMenuRef.current && !openMenuRef.current.contains(e.target as Node)) {
        setMenuTrackId(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuTrackId(null);
    };
    document.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menuTrackId]);

  if (tracks.length === 0) {
    return null;
  }

  return (
    <div className="w-full">
      {/* Header Row */}
      <div className="grid grid-cols-[36px_minmax(0,1.6fr)_minmax(0,1fr)_auto] max-md:grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-3 py-2 border-b border-white/[0.08] text-xs font-medium text-[#c4c4c4] select-none">
        <span className="text-center font-mono-tabular">#</span>
        <span>{prefs.language === 'es' ? 'Título' : 'Title'}</span>
        {showAlbum ? (
          <span className="max-md:hidden">{extraColumnHeader || (prefs.language === 'es' ? 'Álbum' : 'Album')}</span>
        ) : extraColumnHeader ? (
          <span className="max-md:hidden">{extraColumnHeader}</span>
        ) : (
          <span className="max-md:hidden" />
        )}
        <span className="text-right pr-2">{prefs.language === 'es' ? 'Duración' : 'Duration'}</span>
      </div>

      {/* Rows */}
      <div className="divide-y divide-white/[0.03]">
        {tracks.map((track, index) => {
          const isCurrent = currentTrack?.id === track.id;
          const isCurrentPlaying = isCurrent && isPlaying;
          const isLiked = likedTrackIds.has(track.id);

          return (
            <div
              key={`${track.id}-${index}`}
              className={`group relative grid grid-cols-[36px_minmax(0,1.6fr)_minmax(0,1fr)_auto] max-md:grid-cols-[32px_minmax(0,1fr)_auto] items-center gap-3 px-3 ${
                prefs.compactRows ? 'py-1.5' : 'py-2.5'
              } rounded-lg hover:bg-white/[0.06] transition-colors`}
            >
              {/* Index / Play Button */}
              <div className="flex items-center justify-center">
                <span
                  className={`text-xs font-mono-tabular group-hover:hidden ${
                    isCurrent ? 'text-[#ff6b00] font-semibold' : 'text-[#c4c4c4]'
                  }`}
                >
                  {isCurrentPlaying ? '▶' : index + 1}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (isCurrentPlaying) {
                      togglePlay();
                    } else {
                      playTrack({
                        track,
                        contextUri,
                        offsetPosition: contextUri ? index : undefined,
                        uris: !contextUri ? tracks.slice(index, index + 20).map((item) => item.uri) : undefined,
                      });
                    }
                  }}
                  aria-label={isCurrentPlaying ? t.player.pause : `${t.player.play} ${track.name}`}
                  className="hidden group-hover:flex w-7 h-7 items-center justify-center text-white hover:text-[#ff6b00] transition-colors"
                >
                  {isCurrentPlaying ? (
                    <Pause className="w-4 h-4 fill-current" />
                  ) : (
                    <Play className="w-4 h-4 fill-current ml-0.5" />
                  )}
                </button>
              </div>

              {/* Cover + Title + Artists */}
              <div className="flex items-center gap-3 min-w-0">
                {showCover && (
                  <CoverArt
                    images={track.album?.images}
                    alt={track.name}
                    kind="track"
                    className={prefs.compactRows ? 'w-9 h-9' : 'w-11 h-11'}
                    rounded="sm"
                  />
                )}
                <div className="min-w-0 flex-1">
                  <button
                    type="button"
                    onClick={() =>
                      playTrack({
                        track,
                        contextUri,
                        offsetPosition: contextUri ? index : undefined,
                      })
                    }
                    className={`block w-full text-left text-sm font-medium truncate hover:underline ${
                      isCurrent ? 'text-[#ff6b00]' : 'text-white'
                    }`}
                  >
                    {track.name}
                  </button>
                  <div className="text-xs text-[#c4c4c4] truncate mt-0.5">
                    {track.artists.map((artist, aIdx) => (
                      <React.Fragment key={`${artist.id || artist.name}-${aIdx}`}>
                        {aIdx > 0 && ', '}
                        {artist.id ? (
                          <button
                            type="button"
                            onClick={() => navigate({ name: 'artist', id: artist.id })}
                            className="hover:text-white hover:underline transition-colors"
                          >
                            {artist.name}
                          </button>
                        ) : (
                          <span>{artist.name}</span>
                        )}
                      </React.Fragment>
                    ))}
                  </div>
                </div>
              </div>

              {/* Album or Extra Column */}
              <div className="min-w-0 max-md:hidden">
                {renderExtraColumn ? (
                  renderExtraColumn(track, index)
                ) : showAlbum && track.album ? (
                  <button
                    type="button"
                    onClick={() => track.album?.id && navigate({ name: 'album', id: track.album.id })}
                    className="block w-full text-left text-xs text-[#c4c4c4] hover:text-white hover:underline truncate transition-colors"
                  >
                    {track.album.name}
                  </button>
                ) : null}
              </div>

              {/* Actions + Duration */}
              <div className="flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => toggleLikeTrack(track)}
                  title={isLiked ? t.player.removeFavorite : t.player.saveFavorite}
                  aria-label={isLiked ? t.player.removeFavorite : t.player.saveFavorite}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    isLiked
                      ? 'text-[#ff6b00]'
                      : 'text-[#c4c4c4] opacity-70 group-hover:opacity-100 hover:text-white'
                  }`}
                >
                  <Heart className={`w-4 h-4 ${isLiked ? 'fill-[#ff6b00]' : ''}`} />
                </button>

                {authenticated && (
                  <div className="relative" ref={menuTrackId === track.id ? openMenuRef : undefined}>
                    <button
                      type="button"
                      onClick={() => setMenuTrackId((prev) => (prev === track.id ? null : track.id))}
                      title={t.common.addToPlaylist}
                      aria-label={t.common.addToPlaylist}
                      className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] opacity-70 group-hover:opacity-100 hover:text-white transition-colors"
                    >
                      <ListPlus className="w-4 h-4" />
                    </button>

                    {menuTrackId === track.id && (
                      <div className="absolute right-0 top-9 z-30 w-56 rounded-xl bg-[#161616] border border-white/10 shadow-2xl p-1.5 text-xs">
                        <div className="px-2.5 py-1.5 text-[11px] font-semibold text-[#c4c4c4] border-b border-white/[0.08] mb-1">
                          {t.common.addToPlaylist}
                        </div>
                        {onOpenCreateWithTrack && (
                          <button
                            type="button"
                            onClick={() => {
                              setMenuTrackId(null);
                              onOpenCreateWithTrack(track);
                            }}
                            className="w-full text-left px-2.5 py-2 rounded-lg text-[#ff6b00] font-semibold hover:bg-white/10 transition-colors"
                          >
                            + {t.library.createPlaylist}
                          </button>
                        )}
                        <div className="max-h-44 overflow-y-auto">
                          {playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={async () => {
                                setMenuTrackId(null);
                                await addTrackToUserPlaylist(pl.id, track.uri);
                              }}
                              className="w-full text-left px-2.5 py-2 rounded-lg text-white hover:bg-white/10 truncate transition-colors"
                            >
                              {pl.name}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {track.external_urls?.spotify && (
                  <a
                    href={track.external_urls.spotify}
                    target="_blank"
                    rel="noreferrer"
                    title={t.common.openInSpotify}
                    aria-label={t.common.openInSpotify}
                    className="w-8 h-8 rounded-full hidden sm:flex items-center justify-center text-[#c4c4c4] opacity-0 group-hover:opacity-100 hover:text-white transition-opacity"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}

                <span className="text-xs font-mono-tabular text-[#c4c4c4] w-11 text-right">
                  {formatDuration(track.duration_ms)}
                </span>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
