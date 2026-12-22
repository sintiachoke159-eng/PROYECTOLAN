import React, { useMemo } from 'react';
import { ListPlus, Pause, Play } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePlayer } from '../../context/PlayerContext';
import { formatDuration } from '../../services/spotifyClient';
import { formatStorageBytes } from '../../services/storageQuota';
import type { WindowsExplorerItemId } from '../WindowsExplorerNav';
import { CloudPlaylistFolderBar } from '../drive/CloudPlaylistFolderBar';
import {
  WinEditorDesktopIcon,
  WinEqualizerDesktopIcon,
  WinLiveMusicDesktopIcon,
  WinPeakAnalyzerDesktopIcon,
} from './ExplorerIcons';
import { MusicFolderTable } from './MusicFolderTable';

interface ExplorerFolderContentProps {
  folder: WindowsExplorerItemId;
  sub?: string;
}

/**
 * Renders Explorer folder views:
 * - 'desktop': medium desktop shortcut icon for the existing Automix Editor
 * - 'music': full organization folders already built in the app (Artistas, Álbumes, Géneros, Playlists, Favoritas, Descargas, Historial, Sets DJ, Forma de Onda)
 * - other folders: strictly real music/media items if present, otherwise blank
 */
export const ExplorerFolderContent: React.FC<ExplorerFolderContentProps> = ({ folder, sub }) => {
  const { prefs, navigate } = useAuth();
  const {
    localTracks,
    localPlaylists,
    activeLocalTrackId,
    isPlaying,
    playLocalTrack,
    playLocalPlaylist,
    togglePlay,
    addToQueue,
    setEqPanelOpen,
  } = usePlayer();

  const isEs = prefs.language === 'es';

  const nonEmptyPlaylists = useMemo(() => {
    const trackIds = new Set(localTracks.map((t) => t.id));
    return localPlaylists.filter((pl) => pl.trackIds.some((id) => trackIds.has(id)));
  }, [localPlaylists, localTracks]);

  const renderTrackRows = (tracks: typeof localTracks) => {
    if (tracks.length === 0) return null;

    return (
      <div className="divide-y divide-white/[0.06] rounded-xl bg-[#0b0b0d] border border-white/[0.07] overflow-hidden">
        {tracks.map((track) => {
          const isCurrent = activeLocalTrackId === track.id;
          return (
            <div
              key={track.id}
              className="px-4 py-2.5 flex items-center gap-3 hover:bg-white/[0.04] transition-colors"
            >
              <button
                type="button"
                onClick={() => (isCurrent ? togglePlay() : playLocalTrack(track))}
                aria-label={isCurrent && isPlaying ? `Pausar ${track.name}` : `Reproducir ${track.name}`}
                className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                  isCurrent ? 'bg-[#ff6b00] text-black' : 'bg-white/[0.08] text-white hover:bg-[#ff6b00] hover:text-black'
                }`}
              >
                {isCurrent && isPlaying ? (
                  <Pause className="w-3.5 h-3.5 fill-current" />
                ) : (
                  <Play className="w-3.5 h-3.5 fill-current ml-0.5" />
                )}
              </button>
              <div className="min-w-0 flex-1">
                <div className={`text-sm font-semibold truncate ${isCurrent ? 'text-[#ff6b00]' : 'text-white'}`}>
                  {track.name}
                </div>
                <div className="text-xs text-[#a6a6a6] truncate">
                  {track.artist}
                  {track.genre ? ` · ${track.genre}` : ''}
                </div>
              </div>
              <span className="text-xs text-[#8f8f8f] font-mono-tabular shrink-0 max-sm:hidden">
                {track.durationMs > 0 ? formatDuration(track.durationMs) : '—'}
              </span>
              <span className="text-xs text-[#8f8f8f] font-mono-tabular shrink-0 max-md:hidden">
                {formatStorageBytes(track.sizeBytes)}
              </span>
              <button
                type="button"
                onClick={() => addToQueue(track)}
                title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                aria-label={`${isEs ? 'Añadir a la cola' : 'Add to queue'}: ${track.name}`}
                className="w-8 h-8 rounded-lg hover:bg-white/[0.1] text-[#c4c4c4] hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
              >
                <ListPlus className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>
    );
  };

  const renderContent = () => {
    switch (folder) {
      case 'this-pc':
        return <MusicFolderTable tracks={localTracks} />;

      case 'music': {
        if (sub?.startsWith('cloud-playlist:')) {
          const targetId = sub.slice('cloud-playlist:'.length);
          return (
            <CloudPlaylistFolderBar
              selectedPlaylistId={targetId}
              showFolderGrid={false}
              showTracksForSelected
              onBackToFolders={() => navigate({ name: 'library', tab: 'playlists' })}
              onSelectPlaylist={(pl) =>
                navigate({ name: 'explorer', folder: 'music', sub: `cloud-playlist:${pl.id}` })
              }
            />
          );
        }

        if (sub === 'playlists') {
          return (
            <div className="space-y-5">
              <CloudPlaylistFolderBar showFolderGrid />
              {nonEmptyPlaylists.length > 0 && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {nonEmptyPlaylists.map((pl) => (
                    <div
                      key={pl.id}
                      className="p-4 rounded-xl bg-[#0d0d0d] border border-white/[0.08] flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white truncate">{pl.name}</div>
                        <div className="text-xs text-[#a6a6a6] font-mono-tabular">
                          {pl.trackIds.length} {isEs ? 'pistas' : 'tracks'}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => playLocalPlaylist(pl)}
                        aria-label={`Reproducir ${pl.name}`}
                        className="w-9 h-9 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black flex items-center justify-center shrink-0 cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-black ml-0.5" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          );
        }

        let filtered = localTracks;
        if (sub?.startsWith('artist:')) {
          const target = sub.slice('artist:'.length).toLowerCase();
          filtered = localTracks.filter((tr) => tr.artist.toLowerCase() === target);
        } else if (sub?.startsWith('genre:')) {
          const target = sub.slice('genre:'.length).toLowerCase();
          filtered = localTracks.filter((tr) => (tr.genre || '').toLowerCase() === target);
        } else if (sub?.startsWith('playlist:')) {
          const plId = sub.slice('playlist:'.length);
          const pl = localPlaylists.find((p) => p.id === plId);
          filtered = pl ? localTracks.filter((tr) => pl.trackIds.includes(tr.id)) : [];
        }

        return <MusicFolderTable tracks={filtered} showHeaderWhenEmpty />;
      }

      case 'documents': {
        if (nonEmptyPlaylists.length === 0) return null;

        return (
          <div className="rounded-xl bg-[#0b0b0d] border border-white/[0.07] divide-y divide-white/[0.06]">
            {nonEmptyPlaylists.map((pl) => (
              <div key={pl.id} className="px-4 py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm font-semibold text-white truncate">{pl.name}</div>
                  <div className="text-xs text-[#a6a6a6] truncate">
                    {pl.description || (isEs ? 'Lista local para mezcla' : 'Local mix playlist')}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => navigate({ name: 'library', tab: 'playlists', playlistId: pl.id })}
                  className="h-8 px-3 rounded-full bg-white/10 hover:bg-white/15 text-xs font-semibold text-white shrink-0 cursor-pointer"
                >
                  {isEs ? 'Abrir' : 'Open'}
                </button>
              </div>
            ))}
          </div>
        );
      }

      case 'pictures': {
        const mediaItems = localTracks.filter((t) => {
          if (sub === 'artists') return Boolean(t.artistImageUrl);
          if (sub === 'covers') return Boolean(t.coverDataUrl);
          return Boolean(t.coverDataUrl || t.artistImageUrl);
        });

        if (mediaItems.length === 0) return null;

        return (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3">
            {mediaItems.map((track) => {
              const src =
                (sub === 'artists' ? track.artistImageUrl : track.coverDataUrl) ||
                track.coverDataUrl ||
                track.artistImageUrl;
              return (
                <button
                  key={track.id}
                  type="button"
                  onClick={() => playLocalTrack(track)}
                  className="rounded-xl bg-[#0d0d0d] border border-white/[0.08] overflow-hidden text-left group cursor-pointer"
                >
                  <div className="aspect-square bg-[#141414] overflow-hidden">
                    {src && (
                      <img
                        src={src}
                        alt={track.name}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                      />
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs font-semibold text-white truncate">{track.name}</div>
                    <div className="text-[11px] text-[#a6a6a6] truncate">{track.artist}</div>
                  </div>
                </button>
              );
            })}
          </div>
        );
      }

      case 'videos': {
        const videoTracks = localTracks.filter((t) => t.visualType === 'video');
        return renderTrackRows(videoTracks);
      }

      case 'desktop': {
        const shortcuts = [
          {
            id: 'editor',
            label: isEs ? 'Editor' : 'Editor',
            title: isEs ? 'Abrir Editor Automix' : 'Open Automix Editor',
            icon: WinEditorDesktopIcon,
            onClick: () => navigate({ name: 'home', openEditor: true }),
          },
          {
            id: 'equalizer',
            label: isEs ? 'Ecualizador' : 'Equalizer',
            title: isEs ? 'Abrir Ecualizador en vivo' : 'Open Live Equalizer',
            icon: WinEqualizerDesktopIcon,
            onClick: () => setEqPanelOpen(true),
          },
          {
            id: 'live-music',
            label: isEs ? 'Música en vivo' : 'Live music',
            title: isEs ? 'Música en vivo (desvinculado)' : 'Live music (unlinked)',
            icon: WinLiveMusicDesktopIcon,
            onClick: undefined,
          },
          {
            id: 'peak-analyzer',
            label: isEs ? 'Analizador de pico' : 'Peak analyzer',
            title: isEs ? 'Abrir Analizador de picos y forma de onda' : 'Open Peak & Waveform Analyzer',
            icon: WinPeakAnalyzerDesktopIcon,
            onClick: () => navigate({ name: 'waveform', tool: 'viewer' }),
          },
        ];

        return (
          <div className="flex flex-wrap content-start items-start gap-2 pt-1">
            {shortcuts.map(({ id, label, title, icon: Icon, onClick }) => (
              <button
                key={id}
                type="button"
                onClick={onClick}
                aria-disabled={!onClick || undefined}
                title={title}
                aria-label={label}
                className={`group w-[108px] px-2 py-3 rounded-lg flex flex-col items-center justify-start gap-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#0078D7] transition-colors select-none ${
                  onClick
                    ? 'hover:bg-white/[0.08] active:bg-white/[0.14] cursor-pointer'
                    : 'cursor-default'
                }`}
              >
                <Icon className="w-16 h-16 drop-shadow-[0_4px_10px_rgba(0,0,0,0.65)] group-hover:scale-[1.03] transition-transform duration-150" />
                <span className="text-[12.5px] font-medium text-white text-center leading-tight drop-shadow-[0_1px_2px_rgba(0,0,0,0.9)]">
                  {label}
                </span>
              </button>
            ))}
          </div>
        );
      }

      case '3d-objects':
      case 'drive-d':
      default:
        return null;
    }
  };

  const content = renderContent();
  if (!content) return null;

  return <div className="flex-1 flex flex-col pt-0 min-h-0">{content}</div>;
};
