import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ListPlus, Pause, Play } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { usePlayer } from '../../context/PlayerContext';
import {
  extractMusicFolderMeta,
  sortMusicFolderRows,
  type MusicFolderSortField,
  type SortDirection,
} from '../../services/musicFolderMeta';
import { getCachedTrackAnalysis } from '../../services/bpmDetector';
import { formatDuration } from '../../services/spotifyClient';
import { formatStorageBytes } from '../../services/storageQuota';
import type { LocalAudioTrack } from '../../types/spotify';

interface MusicFolderTableProps {
  tracks: LocalAudioTrack[];
  showHeaderWhenEmpty?: boolean;
  onPlayTrack?: (track: LocalAudioTrack) => void;
}

interface ColumnDef {
  field: MusicFolderSortField;
  labelEs: string;
  labelEn: string;
  className: string;
  align?: 'left' | 'right';
}

const COLUMNS: ColumnDef[] = [
  { field: 'title', labelEs: 'Título', labelEn: 'Title', className: 'min-w-[180px]' },
  { field: 'artist', labelEs: 'Artista', labelEn: 'Artist', className: 'w-[140px]' },
  { field: 'collaboration', labelEs: 'Colaboración', labelEn: 'Collaboration', className: 'w-[130px] max-lg:hidden' },
  { field: 'album', labelEs: 'Álbum', labelEn: 'Album', className: 'w-[140px] max-md:hidden' },
  { field: 'genre', labelEs: 'Género', labelEn: 'Genre', className: 'w-[110px] max-xl:hidden' },
  { field: 'year', labelEs: 'Año', labelEn: 'Year', className: 'w-[70px] max-sm:hidden' },
  { field: 'bpm', labelEs: 'BPM', labelEn: 'BPM', className: 'w-[72px]' },
  { field: 'key', labelEs: 'Tonalidad', labelEn: 'Key', className: 'w-[104px] max-md:hidden' },
  { field: 'duration', labelEs: 'Duración', labelEn: 'Duration', className: 'w-[78px] max-sm:hidden', align: 'right' },
  { field: 'size', labelEs: 'Tamaño', labelEn: 'Size', className: 'w-[84px] max-xl:hidden', align: 'right' },
];

export const MusicFolderTable: React.FC<MusicFolderTableProps> = ({
  tracks,
  showHeaderWhenEmpty = false,
  onPlayTrack,
}) => {
  const { prefs } = useAuth();
  const {
    activeLocalTrackId,
    isPlaying,
    playLocalTrack,
    togglePlay,
    addToQueue,
  } = usePlayer();

  const isEs = prefs.language === 'es';
  const [sortField, setSortField] = useState<MusicFolderSortField>('artist');
  const [sortDir, setSortDir] = useState<SortDirection>('asc');

  const rows = useMemo(() => {
    const mapped = tracks.map((track) => {
      const analysis = getCachedTrackAnalysis(track.id);
      return extractMusicFolderMeta(track, {
        bpm: analysis?.bpm ?? null,
        camelot: analysis?.camelot ?? null,
        musicalKey: analysis?.musicalKey ?? null,
      });
    });
    return sortMusicFolderRows(mapped, sortField, sortDir);
  }, [tracks, sortField, sortDir]);

  if (rows.length === 0 && !showHeaderWhenEmpty) {
    return null;
  }

  const handleSort = (field: MusicFolderSortField) => {
    if (sortField === field) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortField(field);
      setSortDir(field === 'year' || field === 'bpm' || field === 'duration' || field === 'size' ? 'desc' : 'asc');
    }
  };

  return (
    <div className="w-full overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr className="border-b border-white/[0.08] text-[11px] font-semibold text-[#a6a6a6] select-none">
            <th className="w-10 py-2 pl-2 pr-1" aria-label={isEs ? 'Reproducir' : 'Play'} />
            {COLUMNS.map((col) => {
              const active = sortField === col.field;
              return (
                <th
                  key={col.field}
                  scope="col"
                  className={`py-2 px-2 ${col.className} ${col.align === 'right' ? 'text-right' : 'text-left'}`}
                >
                  <button
                    type="button"
                    onClick={() => handleSort(col.field)}
                    className={`inline-flex items-center gap-1 hover:text-white transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'text-white' : 'text-[#a6a6a6]'
                    } ${col.align === 'right' ? 'ml-auto' : ''}`}
                  >
                    <span>{isEs ? col.labelEs : col.labelEn}</span>
                    {active &&
                      (sortDir === 'asc' ? (
                        <ArrowUp className="w-3 h-3 text-[#ff6b00]" />
                      ) : (
                        <ArrowDown className="w-3 h-3 text-[#ff6b00]" />
                      ))}
                  </button>
                </th>
              );
            })}
            <th className="w-9 py-2 pl-1 pr-2" aria-label={isEs ? 'Cola' : 'Queue'} />
          </tr>
        </thead>
        {rows.length > 0 && (
          <tbody className="divide-y divide-white/[0.05]">
            {rows.map((row) => {
              const isCurrent = activeLocalTrackId === row.track.id;
              return (
                <tr
                  key={row.track.id}
                  className="hover:bg-white/[0.04] transition-colors group"
                >
                  <td className="py-2 pl-2 pr-1">
                    <button
                      type="button"
                      onClick={() => {
                        if (isCurrent) {
                          togglePlay();
                        } else if (onPlayTrack) {
                          onPlayTrack(row.track);
                        } else {
                          playLocalTrack(row.track);
                        }
                      }}
                      aria-label={
                        isCurrent && isPlaying
                          ? `Pausar ${row.title}`
                          : `Reproducir ${row.title}`
                      }
                      className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer ${
                        isCurrent
                          ? 'bg-[#ff6b00] text-black'
                          : 'bg-white/[0.06] text-white hover:bg-[#ff6b00] hover:text-black'
                      }`}
                    >
                      {isCurrent && isPlaying ? (
                        <Pause className="w-3 h-3 fill-current" />
                      ) : (
                        <Play className="w-3 h-3 fill-current ml-0.5" />
                      )}
                    </button>
                  </td>
                  <td className="py-2 px-2 max-w-[260px]">
                    <span
                      className={`block truncate font-semibold ${
                        isCurrent ? 'text-[#ff6b00]' : 'text-white'
                      }`}
                    >
                      {row.title}
                    </span>
                  </td>
                  <td className="py-2 px-2 text-[#e0e0e0] max-w-[180px]">
                    <span className="block truncate">{row.primaryArtist}</span>
                  </td>
                  <td className="py-2 px-2 text-[#b3b3b3] max-w-[160px] max-lg:hidden">
                    <span className="block truncate">{row.collaboration || '—'}</span>
                  </td>
                  <td className="py-2 px-2 text-[#b3b3b3] max-w-[180px] max-md:hidden">
                    <span className="block truncate">{row.album || '—'}</span>
                  </td>
                  <td className="py-2 px-2 text-[#b3b3b3] max-w-[130px] max-xl:hidden">
                    <span className="block truncate">{row.genre || '—'}</span>
                  </td>
                  <td className="py-2 px-2 text-[#b3b3b3] font-mono-tabular max-sm:hidden">
                    {row.year ?? '—'}
                  </td>
                  <td className="py-2 px-2 text-[#e5e5e5] font-mono-tabular">
                    {row.bpm ?? '—'}
                  </td>
                  <td className="py-2 px-2 text-[#e5e5e5] font-mono-tabular max-md:hidden whitespace-nowrap">
                    {row.keyLabel || '—'}
                  </td>
                  <td className="py-2 px-2 text-[#a6a6a6] font-mono-tabular text-right max-sm:hidden">
                    {row.durationMs > 0 ? formatDuration(row.durationMs) : '—'}
                  </td>
                  <td className="py-2 px-2 text-[#a6a6a6] font-mono-tabular text-right max-xl:hidden whitespace-nowrap">
                    {row.sizeBytes > 0 ? formatStorageBytes(row.sizeBytes) : '—'}
                  </td>
                  <td className="py-2 pl-1 pr-2 text-right">
                    <button
                      type="button"
                      onClick={() => addToQueue(row.track)}
                      title={isEs ? 'Añadir a la cola' : 'Add to queue'}
                      aria-label={`${isEs ? 'Añadir a la cola' : 'Add to queue'}: ${row.title}`}
                      className="w-7 h-7 rounded-md hover:bg-white/[0.1] text-[#b3b3b3] hover:text-white inline-flex items-center justify-center cursor-pointer"
                    >
                      <ListPlus className="w-3.5 h-3.5" />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        )}
      </table>
    </div>
  );
};
