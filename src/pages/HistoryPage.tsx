import React, { useEffect, useMemo, useState } from 'react';
import { Clock3, FileAudio, GitCompareArrows, ListPlus, Play, RefreshCw, Trash2 } from 'lucide-react';
import { RemixFolderCard } from '../components/RemixFolderCard';
import { TrackList } from '../components/TrackList';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { MOOD_MAP, resolveTrackFeatures } from '../services/musicAnalysis';
import { formatDuration, spotifyApi } from '../services/spotifyClient';
import type { SpotifyPlayHistoryItem, SpotifyTrack } from '../types/spotify';

interface HistoryPageProps {
  onOpenCreateWithTrack: (track?: SpotifyTrack) => void;
}

export const HistoryPage: React.FC<HistoryPageProps> = ({ onOpenCreateWithTrack }) => {
  const { authenticated, prefs, t, syncLikedStatus, navigate } = useAuth();
  const { localHistory, localTracks, getTrackAnalysis, clearLocalHistory, playLocalTrack, addToQueue } = usePlayer();
  const [items, setItems] = useState<SpotifyPlayHistoryItem[]>([]);
  const [loading, setLoading] = useState(false);

  const isEs = prefs.language === 'es';
  const localTrackMap = useMemo(
    () => new Map(localTracks.map((tr) => [tr.id, tr])),
    [localTracks]
  );

  const loadHistory = async () => {
    if (!authenticated) return;
    setLoading(true);
    try {
      const res = await spotifyApi.getRecentlyPlayed(30);
      const list = res.items || [];
      setItems(list);
      const ids = list.map((i) => i.track?.id).filter(Boolean);
      if (ids.length > 0) syncLikedStatus(ids);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadHistory();
  }, [authenticated]);

  return (
    <div className="space-y-8 pb-10">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Clock3 className="w-7 h-7 text-[#ff6b00]" />
          <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-white">{t.nav.history}</h1>
        </div>
        <div className="flex items-center gap-2">
          {localHistory.length > 0 && (
            <button
              type="button"
              onClick={clearLocalHistory}
              className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-red-500/20 text-xs font-semibold text-[#d4d4d4] hover:text-red-300 flex items-center gap-1.5"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{isEs ? 'Limpiar historial local' : 'Clear local history'}</span>
            </button>
          )}
          {authenticated && (
            <button
              type="button"
              onClick={loadHistory}
              className="h-9 px-3.5 rounded-full bg-[#161616] hover:bg-[#222222] text-xs font-semibold text-white flex items-center gap-1.5"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
              <span>{t.common.retry}</span>
            </button>
          )}
        </div>
      </div>

      {/* History-driven 50-song deduplicated Remix folder builder */}
      <RemixFolderCard mode="history" />

      {/* Local Play History */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-white">
          {isEs ? 'Historial local de reproducciones' : 'Local play history'} ({localHistory.length})
        </h2>
        {localHistory.length === 0 ? (
          <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
            {isEs
              ? 'Cuando reproduzcas canciones desde tus audios locales aparecerán registradas aquí.'
              : 'Songs you play from your local audio library will appear here.'}
          </div>
        ) : (
          <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.06] divide-y divide-white/[0.05]">
            {localHistory.map((entry) => {
              const track = localTrackMap.get(entry.trackId);
              const thumb = track?.artistImageUrl || track?.coverDataUrl || entry.coverUrl;
              return (
                <div
                  key={entry.id}
                  className="px-4 py-2.5 flex items-center gap-3 hover:bg-white/[0.04] transition-colors"
                >
                  <button
                    type="button"
                    disabled={!track}
                    onClick={() => track && playLocalTrack(track)}
                    aria-label={track ? `Reproducir ${entry.name}` : entry.name}
                    className={`w-10 h-10 overflow-hidden flex items-center justify-center shrink-0 relative ${
                      track?.artistImageUrl ? 'rounded-full' : 'rounded-md'
                    } bg-[#1a1a1a] text-white disabled:opacity-50 hover:bg-[#ff6b00] hover:text-black`}
                  >
                    {thumb ? (
                      <img src={thumb} alt={entry.artist} className="w-full h-full object-cover" />
                    ) : track ? (
                      <Play className="w-4 h-4 fill-current ml-0.5" />
                    ) : (
                      <FileAudio className="w-4 h-4 text-[#a6a6a6]" />
                    )}
                  </button>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white truncate">{entry.name}</div>
                    <div className="text-xs text-[#c4c4c4] truncate tabular-nums">
                      {track
                        ? (() => {
                            const feat = resolveTrackFeatures(track, getTrackAnalysis(track.id));
                            const parts = [entry.artist];
                            if (feat.bpm) parts.push(`${Math.round(feat.bpm)} BPM`);
                            if (feat.camelot) parts.push(feat.camelot);
                            parts.push(
                              isEs ? MOOD_MAP[feat.mood].shortEs : MOOD_MAP[feat.mood].shortEn
                            );
                            return parts.join(' · ');
                          })()
                        : entry.artist}
                    </div>
                  </div>
                  <span className="text-xs font-mono-tabular text-[#a6a6a6] max-sm:hidden">
                    {entry.durationMs && entry.durationMs > 0
                      ? formatDuration(entry.durationMs)
                      : '--:--'}
                  </span>
                  {track && (
                    <>
                      <button
                        type="button"
                        onClick={() => navigate({ name: 'analyze', trackId: track.id })}
                        title={isEs ? 'Similares y comparar' : 'Similar & compare'}
                        aria-label={isEs ? 'Similares y comparar' : 'Similar & compare'}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-[#ff6b00] shrink-0"
                      >
                        <GitCompareArrows className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => addToQueue(track)}
                        title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                        aria-label={isEs ? 'Añadir a la cola' : 'Add to queue'}
                        className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white shrink-0"
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                    </>
                  )}
                  <span className="text-xs font-mono-tabular text-[#c4c4c4] shrink-0">
                    {new Date(entry.playedAt).toLocaleString(isEs ? 'es-ES' : 'en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Spotify Play History (only shown when connected) */}
      {authenticated && (
        <section className="space-y-3">
          <h2 className="font-display text-lg font-bold text-white">Spotify</h2>
          {loading && items.length === 0 ? (
            <div className="space-y-2">
              {[1, 2, 3, 4, 5].map((i) => (
                <div key={i} className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="p-6 rounded-xl border border-dashed border-white/15 text-sm text-[#c4c4c4]">
              {t.library.emptyItems}
            </div>
          ) : (
            <TrackList
              tracks={items.map((i) => i.track)}
              extraColumnHeader={isEs ? 'Reproducida' : 'Played at'}
              renderExtraColumn={(_tr, index) => {
                const playedAt = items[index]?.played_at;
                if (!playedAt) return null;
                return (
                  <span className="text-xs font-mono-tabular text-[#c4c4c4]">
                    {new Date(playedAt).toLocaleString(isEs ? 'es-ES' : 'en-US', {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                );
              }}
              onOpenCreateWithTrack={(tr) => onOpenCreateWithTrack(tr)}
            />
          )}
        </section>
      )}
    </div>
  );
};
