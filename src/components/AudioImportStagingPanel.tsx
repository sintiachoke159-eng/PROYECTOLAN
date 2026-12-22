import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioWaveform,
  Check,
  CheckCircle2,
  Database,
  Loader2,
  Pencil,
  RefreshCw,
  RotateCcw,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import type { PersistedStagingRecord } from '../services/audioStagingStore';
import { detectTrackGenreBucket, MX_MIX_MAP } from '../services/genreMixEngine';
import { formatFileSizeMb, formatTimeWithTenths } from '../services/waveformAnalyzer';

export type StagedItemUiStatus = 'pending' | 'analyzing' | 'ready' | 'duplicate' | 'error';

export interface StagedAudioItem extends Omit<PersistedStagingRecord, 'status'> {
  status: StagedItemUiStatus;
}

interface AudioImportStagingPanelProps {
  items: StagedAudioItem[];
  analyzing: boolean;
  distributingId: string | null;
  distributingBulk: boolean;
  progressText: string;
  isEs: boolean;
  onToggleItem: (id: string) => void;
  onUpdateMeta: (id: string, patch: { title?: string; artist?: string; album?: string }) => void;
  onSelectAllValid: () => void;
  onClearSelection: () => void;
  onAnalyzePending: () => void;
  onDistributeOne: (id: string) => void;
  onDistributeSelected: () => void;
  onRemoveOne: (id: string) => void;
  onClearAll: () => void;
}

type StagingColId =
  | 'select'
  | 'title'
  | 'artist'
  | 'album'
  | 'duration'
  | 'bpm'
  | 'key'
  | 'waveform'
  | 'actions';

const STAGING_COL_ORDER: StagingColId[] = [
  'select',
  'title',
  'artist',
  'album',
  'duration',
  'bpm',
  'key',
  'waveform',
  'actions',
];

const STAGING_COL_DEFAULT_PCT: Record<StagingColId, number> = {
  select: 4,
  title: 21,
  artist: 13,
  album: 11,
  duration: 7,
  bpm: 6,
  key: 8,
  waveform: 13,
  actions: 17,
};

const STAGING_COL_MIN_PCT: Record<StagingColId, number> = {
  select: 3.5,
  title: 10,
  artist: 7,
  album: 6,
  duration: 5,
  bpm: 4.5,
  key: 5.5,
  waveform: 7,
  actions: 10,
};

const STAGING_COL_STORAGE_KEY = 'drck_staging_col_weights_v1';

function normalizeStagingWeights(raw: Record<StagingColId, number>): Record<StagingColId, number> {
  const next = { ...STAGING_COL_DEFAULT_PCT };
  let sum = 0;
  for (const id of STAGING_COL_ORDER) {
    const val = Number(raw[id]);
    const clamped = Number.isFinite(val)
      ? Math.max(STAGING_COL_MIN_PCT[id], val)
      : STAGING_COL_DEFAULT_PCT[id];
    next[id] = clamped;
    sum += clamped;
  }
  if (sum <= 0) return { ...STAGING_COL_DEFAULT_PCT };
  const scale = 100 / sum;
  for (const id of STAGING_COL_ORDER) {
    next[id] = Math.round(next[id] * scale * 100) / 100;
  }
  const roundedSum = STAGING_COL_ORDER.reduce((acc, id) => acc + next[id], 0);
  next.title = Math.round((next.title + (100 - roundedSum)) * 100) / 100;
  return next;
}

function loadSavedStagingWeights(): Record<StagingColId, number> {
  if (typeof window === 'undefined') return { ...STAGING_COL_DEFAULT_PCT };
  try {
    const raw = window.localStorage.getItem(STAGING_COL_STORAGE_KEY);
    if (!raw) return { ...STAGING_COL_DEFAULT_PCT };
    const parsed = JSON.parse(raw) as Partial<Record<StagingColId, number>>;
    return normalizeStagingWeights({ ...STAGING_COL_DEFAULT_PCT, ...parsed });
  } catch {
    return { ...STAGING_COL_DEFAULT_PCT };
  }
}

function resizeStagingBoundary(
  weights: Record<StagingColId, number>,
  boundaryIdx: number,
  deltaPct: number
): Record<StagingColId, number> {
  const vals = STAGING_COL_ORDER.map((id) => weights[id]);
  const mins = STAGING_COL_ORDER.map((id) => STAGING_COL_MIN_PCT[id]);
  if (Math.abs(deltaPct) < 0.001) return weights;

  if (deltaPct > 0) {
    let remaining = deltaPct;
    let maxTakeRight = 0;
    for (let r = boundaryIdx + 1; r < vals.length; r += 1) {
      maxTakeRight += Math.max(0, vals[r] - mins[r]);
    }
    remaining = Math.min(remaining, maxTakeRight);
    if (remaining <= 0) return weights;

    let toDeduct = remaining;
    for (let r = boundaryIdx + 1; r < vals.length && toDeduct > 0; r += 1) {
      const avail = Math.max(0, vals[r] - mins[r]);
      const take = Math.min(avail, toDeduct);
      vals[r] -= take;
      toDeduct -= take;
    }
    vals[boundaryIdx] += remaining - toDeduct;
  } else {
    let remaining = -deltaPct;
    let maxTakeLeft = 0;
    for (let l = boundaryIdx; l >= 0; l -= 1) {
      maxTakeLeft += Math.max(0, vals[l] - mins[l]);
    }
    remaining = Math.min(remaining, maxTakeLeft);
    if (remaining <= 0) return weights;

    let toDeduct = remaining;
    for (let l = boundaryIdx; l >= 0 && toDeduct > 0; l -= 1) {
      const avail = Math.max(0, vals[l] - mins[l]);
      const take = Math.min(avail, toDeduct);
      vals[l] -= take;
      toDeduct -= take;
    }
    vals[boundaryIdx + 1] += remaining - toDeduct;
  }

  const next = {} as Record<StagingColId, number>;
  let sum = 0;
  STAGING_COL_ORDER.forEach((id, i) => {
    const v = Math.round(vals[i] * 100) / 100;
    next[id] = v;
    sum += v;
  });
  next[STAGING_COL_ORDER[boundaryIdx]] =
    Math.round((next[STAGING_COL_ORDER[boundaryIdx]] + (100 - sum)) * 100) / 100;
  return next;
}

const MiniStagedBars: React.FC<{ peaks?: number[]; danger?: boolean }> = ({
  peaks,
  danger = false,
}) => {
  if (!peaks || peaks.length === 0) return null;
  return (
    <div
      className="flex items-center gap-[1.5px] h-6 px-1.5 rounded bg-black/60 border border-white/[0.06] w-full max-w-[140px] min-w-[44px] overflow-hidden"
      aria-hidden="true"
    >
      {peaks.map((v, i) => (
        <span
          key={i}
          style={{ height: `${Math.round(Math.max(0.14, Math.min(1, v)) * 18)}px` }}
          className={`flex-1 min-w-[1.5px] rounded-full ${
            danger ? 'bg-red-400/85' : 'bg-[#ff6b00]/85'
          }`}
        />
      ))}
    </div>
  );
};

export const AudioImportStagingPanel: React.FC<AudioImportStagingPanelProps> = ({
  items,
  analyzing,
  distributingId,
  distributingBulk,
  progressText,
  isEs,
  onToggleItem,
  onUpdateMeta,
  onSelectAllValid,
  onClearSelection,
  onAnalyzePending,
  onDistributeOne,
  onDistributeSelected,
  onRemoveOne,
  onClearAll,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [colWeights, setColWeights] = useState<Record<StagingColId, number>>(
    loadSavedStagingWeights
  );
  const [draggingBoundary, setDraggingBoundary] = useState<number | null>(null);
  const tableRef = useRef<HTMLTableElement | null>(null);

  useEffect(() => {
    try {
      window.localStorage.setItem(STAGING_COL_STORAGE_KEY, JSON.stringify(colWeights));
    } catch {
      // ignore storage quota errors
    }
  }, [colWeights]);

  const isCustomColLayout = useMemo(
    () =>
      STAGING_COL_ORDER.some(
        (id) => Math.abs(colWeights[id] - STAGING_COL_DEFAULT_PCT[id]) > 0.25
      ),
    [colWeights]
  );

  const resetColWeights = () => {
    setColWeights({ ...STAGING_COL_DEFAULT_PCT });
  };

  const startColResize = (e: React.PointerEvent<HTMLDivElement>, boundaryIdx: number) => {
    e.preventDefault();
    e.stopPropagation();
    const tableWidth = Math.max(640, tableRef.current?.getBoundingClientRect().width || 960);
    const startX = e.clientX;
    const startWeights = { ...colWeights };
    setDraggingBoundary(boundaryIdx);
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';

    const onMove = (moveEv: PointerEvent) => {
      const dx = moveEv.clientX - startX;
      const deltaPct = (dx / tableWidth) * 100;
      setColWeights(resizeStagingBoundary(startWeights, boundaryIdx, deltaPct));
    };

    const onUp = () => {
      setDraggingBoundary(null);
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>, boundaryIdx: number) => {
    const step = e.shiftKey ? 5 : 2;
    if (e.key === 'ArrowRight') {
      e.preventDefault();
      setColWeights((prev) => resizeStagingBoundary(prev, boundaryIdx, step));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setColWeights((prev) => resizeStagingBoundary(prev, boundaryIdx, -step));
    }
  };

  const autoFitColumn = (boundaryIdx: number) => {
    const colId = STAGING_COL_ORDER[boundaryIdx];
    const tableWidth = Math.max(640, tableRef.current?.getBoundingClientRect().width || 960);
    let targetPct = STAGING_COL_DEFAULT_PCT[colId];
    if (colId === 'title') {
      const maxChars = Math.max(10, ...items.map((it) => (it.title || it.fileName).length));
      targetPct = (Math.min(340, Math.max(96, maxChars * 7.2 + 28)) / tableWidth) * 100;
    } else if (colId === 'artist') {
      const maxChars = Math.max(8, ...items.map((it) => (it.artist || 'Archivo local').length));
      targetPct = (Math.min(260, Math.max(76, maxChars * 7.2 + 24)) / tableWidth) * 100;
    } else if (colId === 'album') {
      const maxChars = Math.max(6, ...items.map((it) => (it.album || '').length));
      targetPct = (Math.min(240, Math.max(64, maxChars * 7.2 + 24)) / tableWidth) * 100;
    }
    const clampedPct = Math.max(STAGING_COL_MIN_PCT[colId], Math.min(40, targetPct));
    setColWeights((prev) => resizeStagingBoundary(prev, boundaryIdx, clampedPct - prev[colId]));
  };

  const renderResizeHandle = (boundaryIdx: number) => {
    const isActive = draggingBoundary === boundaryIdx;
    return (
      <div
        role="separator"
        aria-orientation="vertical"
        tabIndex={0}
        aria-label={isEs ? 'Ajustar ancho de columna' : 'Resize column'}
        title={
          isEs
            ? 'Arrastra hacia ambos lados · Doble clic para autoajustar'
            : 'Drag either side · Double-click to auto-fit'
        }
        onPointerDown={(e) => startColResize(e, boundaryIdx)}
        onDoubleClick={(e) => {
          e.stopPropagation();
          autoFitColumn(boundaryIdx);
        }}
        onKeyDown={(e) => handleResizeKeyDown(e, boundaryIdx)}
        className="absolute top-0 bottom-0 -right-[6px] z-20 w-3 cursor-col-resize touch-none group/handle flex items-center justify-center focus:outline-none"
      >
        <span
          className={`w-[2px] h-full transition-colors ${
            isActive
              ? 'bg-[#ff6b00]'
              : 'bg-transparent group-hover/handle:bg-[#ff6b00]/80 group-focus/handle:bg-[#ff6b00]'
          }`}
        />
      </div>
    );
  };

  if (items.length === 0 && !analyzing) return null;

  const readyItems = items.filter((i) => i.status === 'ready');
  const pendingCount = items.filter((i) => i.status === 'pending' || i.status === 'error').length;
  const duplicateCount = items.filter((i) => i.status === 'duplicate').length;
  const clipCount = items.filter((i) => i.summary?.clippingProbable).length;
  const selectedCount = readyItems.filter((i) => i.selected).length;
  const isBusy = distributingBulk || Boolean(distributingId);

  return (
    <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] overflow-hidden">
      {/* Header matching the Saved on this device bar */}
      <div className="px-4 py-3 border-b border-white/[0.08] bg-[#111114] flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-white">
            {analyzing ? (
              <Loader2 className="w-3.5 h-3.5 text-[#ff6b00] animate-spin shrink-0" />
            ) : (
              <Database className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
            )}
            <span>
              {analyzing
                ? isEs
                  ? 'Analizando y guardando automáticamente...'
                  : 'Analyzing & auto-saving...'
                : isEs
                  ? `Almacén previo (${items.length})`
                  : `Staging storage (${items.length})`}
            </span>
          </div>
          <p className="text-[11px] text-[#c4c4c4] mt-0.5 font-mono-tabular">
            {analyzing
              ? progressText
              : isEs
                ? `Análisis guardado automáticamente · ${readyItems.length} listas · ${pendingCount} pendientes · ${duplicateCount} duplicadas · ${clipCount} con clipping`
                : `Analysis auto-saved · ${readyItems.length} ready · ${pendingCount} pending · ${duplicateCount} duplicates · ${clipCount} clipping`}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {isCustomColLayout && (
            <button
              type="button"
              onClick={resetColWeights}
              title={isEs ? 'Restablecer ancho de columnas' : 'Reset column widths'}
              aria-label={isEs ? 'Restablecer ancho de columnas' : 'Reset column widths'}
              className="h-8 px-2.5 rounded-full bg-white/[0.06] hover:bg-[#ff6b00] hover:text-black text-[#c8ccd4] text-xs font-semibold inline-flex items-center gap-1 transition-colors"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          )}

          {!analyzing && pendingCount > 0 && (
            <button
              type="button"
              onClick={onAnalyzePending}
              disabled={isBusy}
              className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white inline-flex items-center gap-1.5 transition-colors disabled:opacity-40"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#ff6b00]" />
              <span>{isEs ? `Analizar (${pendingCount})` : `Analyze (${pendingCount})`}</span>
            </button>
          )}

          {!analyzing && readyItems.length > 0 && (
            <>
              <button
                type="button"
                onClick={selectedCount === readyItems.length ? onClearSelection : onSelectAllValid}
                className="h-8 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white transition-colors"
              >
                {selectedCount === readyItems.length
                  ? isEs
                    ? 'Deseleccionar'
                    : 'Clear'
                  : isEs
                    ? 'Seleccionar todas'
                    : 'Select all'}
              </button>
              <button
                type="button"
                onClick={onDistributeSelected}
                disabled={isBusy || selectedCount === 0}
                className="h-8 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-45 text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
              >
                {distributingBulk ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>
                  {isEs
                    ? `Distribuir a Álbumes y Artistas (${selectedCount})`
                    : `Distribute to Albums & Artists (${selectedCount})`}
                </span>
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onClearAll}
            disabled={isBusy}
            title={isEs ? 'Vaciar almacén previo' : 'Clear staging inbox'}
            className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-red-500/20 text-[#c4c4c4] hover:text-red-200 text-xs font-semibold inline-flex items-center gap-1 transition-colors disabled:opacity-40"
          >
            <X className="w-3.5 h-3.5" />
            <span>{isEs ? 'Vaciar' : 'Clear'}</span>
          </button>
        </div>
      </div>

      {/* Flexible bidirectional resizable song data table */}
      <div className="overflow-x-auto bg-[#08080b] max-h-[460px] overflow-y-auto">
        <table
          ref={tableRef}
          className="w-full min-w-[780px] table-fixed border-collapse text-left"
        >
          <colgroup>
            {STAGING_COL_ORDER.map((colId) => (
              <col key={colId} style={{ width: `${colWeights[colId]}%` }} />
            ))}
          </colgroup>
          <thead className="sticky top-0 z-10 bg-[#1c1d22] text-[11px] font-semibold text-[#c9cdd4] border-b border-white/[0.12] select-none">
            <tr className="divide-x divide-white/[0.08]">
              <th scope="col" className="relative px-2 py-1.5 text-center overflow-visible">
                <span className="sr-only">{isEs ? 'Seleccionar' : 'Select'}</span>
                {renderResizeHandle(0)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                <span className="block truncate">{isEs ? 'Título' : 'Title'}</span>
                {renderResizeHandle(1)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                <span className="block truncate">{isEs ? 'Artista' : 'Artist'}</span>
                {renderResizeHandle(2)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                <span className="block truncate">{isEs ? 'Álbum' : 'Album'}</span>
                {renderResizeHandle(3)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 text-right overflow-visible">
                <span className="block truncate">{isEs ? 'Duración' : 'Length'}</span>
                {renderResizeHandle(4)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 text-right overflow-visible">
                <span className="block truncate">Bpm</span>
                {renderResizeHandle(5)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                <span className="block truncate">{isEs ? 'Tono' : 'Key'}</span>
                {renderResizeHandle(6)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 overflow-visible">
                <span className="block truncate">{isEs ? 'Gráfico de Onda' : 'Waveform'}</span>
                {renderResizeHandle(7)}
              </th>
              <th scope="col" className="relative px-2.5 py-1.5 text-right overflow-visible">
                <span className="block truncate">{isEs ? 'Acciones' : 'Actions'}</span>
              </th>
            </tr>
          </thead>
          <tbody className="text-[12px] leading-tight">
            {items.map((item, rowIndex) => {
              const s = item.summary;
              const isReady = item.status === 'ready';
              const isDup = item.status === 'duplicate';
              const isErr = item.status === 'error';
              const isEditing = editingId === item.id;
              const isDistributingThis = distributingId === item.id;
              const rowStripe = rowIndex % 2 === 0 ? 'bg-[#09090d]' : 'bg-[#0f1014]';
              const artistLabel =
                item.artist.trim() || (isEs ? 'Archivo local' : 'Local file');
              const bpmValue = item.bpmTag ?? item.cachedAnalysis?.bpm ?? null;
              const keyValue =
                item.keyTag ||
                item.cachedAnalysis?.camelot ||
                item.cachedAnalysis?.musicalKey ||
                '';
              const detectedGenre = detectTrackGenreBucket({
                name: item.title || item.fileName,
                artist: item.artist || '',
                album: item.album,
                genre: item.genreTag,
                fileName: item.fileName,
              });
              const genreDef = detectedGenre.genreId ? MX_MIX_MAP[detectedGenre.genreId] : null;
              const genreLabel = genreDef?.name || item.genreTag || '';
              const metricsTitle = s
                ? `${s.format} · ${(s.sampleRate / 1000).toFixed(1)} kHz · ${formatFileSizeMb(item.sizeBytes)} · Pico ${s.peakDbfs > 0 ? '+' : ''}${s.peakDbfs.toFixed(1)} dB · RMS ${s.rmsDbfs.toFixed(1)} dB · Cresta ${s.crestFactorDb.toFixed(1)}${s.clippingPercent > 0 ? ` · Clip ${s.clippingPercent.toFixed(2)}%` : ''}`
                : formatFileSizeMb(item.sizeBytes);

              return (
                <React.Fragment key={item.id}>
                  <tr
                    className={`border-b border-white/[0.04] transition-colors ${
                      item.selected && isReady
                        ? 'bg-[#ff6b00]/10 hover:bg-[#ff6b00]/15'
                        : `${rowStripe} hover:bg-white/[0.06]`
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="px-2 py-1.5 text-center overflow-hidden">
                      <button
                        type="button"
                        disabled={!isReady || isBusy}
                        onClick={() => onToggleItem(item.id)}
                        aria-label={isEs ? `Seleccionar ${item.title}` : `Select ${item.title}`}
                        aria-pressed={item.selected && isReady}
                        className={`w-4 h-4 rounded border flex items-center justify-center mx-auto transition-colors disabled:opacity-35 ${
                          item.selected && isReady
                            ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                            : 'border-white/25 bg-black/50 hover:border-white/50'
                        }`}
                      >
                        {item.selected && isReady && <Check className="w-3 h-3 stroke-[3]" />}
                      </button>
                    </td>

                    {/* Título + compact technical sub-line */}
                    <td className="px-2.5 py-1.5 overflow-hidden" title={metricsTitle}>
                      <div className="truncate font-medium text-[#e8eaef]">
                        {item.title || item.fileName}
                      </div>
                      <div className="truncate text-[10px] font-mono-tabular text-[#8f959f] mt-0.5 flex items-center gap-1.5">
                        {item.status === 'analyzing' ? (
                          <span className="inline-flex items-center gap-1 text-[#ff9d52]">
                            <AudioWaveform className="w-3 h-3 animate-pulse shrink-0" />
                            <span>{isEs ? 'Analizando...' : 'Analyzing...'}</span>
                          </span>
                        ) : isDup ? (
                          <span className="text-amber-300">
                            {isEs ? 'Ya en biblioteca' : 'Already in library'}
                          </span>
                        ) : isErr ? (
                          <span className="inline-flex items-center gap-1 text-red-300 truncate">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span className="truncate">
                              {item.error || (isEs ? 'Error' : 'Error')}
                            </span>
                          </span>
                        ) : s ? (
                          <>
                            <span>{s.format}</span>
                            <span>·</span>
                            <span>{(s.sampleRate / 1000).toFixed(1)} kHz</span>
                            <span>·</span>
                            <span
                              className={
                                s.clippingProbable ? 'text-red-300 font-semibold' : 'text-emerald-400'
                              }
                            >
                              {s.peakDbfs > 0 ? '+' : ''}
                              {s.peakDbfs.toFixed(1)} dB
                            </span>
                            {s.clippingPercent > 0 && (
                              <>
                                <span>·</span>
                                <span className="text-red-300">
                                  Clip {s.clippingPercent.toFixed(2)}%
                                </span>
                              </>
                            )}
                            {genreLabel && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-semibold truncate">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: genreDef?.accentHex || '#9ca3af' }}
                                  />
                                  <span style={{ color: genreDef?.accentHex || '#c4c4c4' }}>
                                    {genreLabel}
                                  </span>
                                </span>
                              </>
                            )}
                          </>
                        ) : (
                          <>
                            <span>{formatFileSizeMb(item.sizeBytes)}</span>
                            {genreLabel && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-1 font-semibold truncate">
                                  <span
                                    className="w-1.5 h-1.5 rounded-full shrink-0"
                                    style={{ backgroundColor: genreDef?.accentHex || '#9ca3af' }}
                                  />
                                  <span style={{ color: genreDef?.accentHex || '#c4c4c4' }}>
                                    {genreLabel}
                                  </span>
                                </span>
                              </>
                            )}
                          </>
                        )}
                      </div>
                    </td>

                    {/* Artista */}
                    <td className="px-2.5 py-1.5 overflow-hidden text-[#c6cbd3]">
                      <span className="truncate block" title={artistLabel}>
                        {artistLabel}
                      </span>
                    </td>

                    {/* Álbum */}
                    <td className="px-2.5 py-1.5 overflow-hidden text-[#9fa5b0]">
                      <span className="truncate block" title={item.album || ''}>
                        {item.album || '—'}
                      </span>
                    </td>

                    {/* Duración */}
                    <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#d0d4dc] whitespace-nowrap overflow-hidden">
                      {s ? formatTimeWithTenths(s.durationSec) : '--:--'}
                    </td>

                    {/* BPM */}
                    <td className="px-2.5 py-1.5 text-right font-mono-tabular text-[#e2e6ee] whitespace-nowrap overflow-hidden">
                      {bpmValue ? Math.round(bpmValue) : '—'}
                    </td>

                    {/* Tono / Key */}
                    <td className="px-2.5 py-1.5 overflow-hidden text-[#c6cbd3]">
                      <span className="truncate block font-mono-tabular">
                        {keyValue || '—'}
                      </span>
                    </td>

                    {/* Waveform + Auto-saved ready check */}
                    <td className="px-2.5 py-1.5 overflow-hidden" title={metricsTitle}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        {s ? (
                          <MiniStagedBars peaks={s.previewPeaks} danger={s.clippingProbable} />
                        ) : (
                          <span className="text-[10.5px] text-[#7f858f]">—</span>
                        )}
                        {isReady && (
                          <CheckCircle2
                            className="w-3.5 h-3.5 text-emerald-400 shrink-0"
                            aria-label={isEs ? 'Analizada y guardada' : 'Analyzed & saved'}
                          />
                        )}
                      </div>
                    </td>

                    {/* Acciones */}
                    <td className="px-2.5 py-1.5 text-right whitespace-nowrap overflow-hidden">
                      <div className="inline-flex items-center justify-end gap-1">
                        {isReady && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => onDistributeOne(item.id)}
                            className="h-7 px-2.5 rounded-md bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff9d52] hover:text-black border border-[#ff6b00]/40 text-[11px] font-bold inline-flex items-center gap-1 transition-colors disabled:opacity-40"
                          >
                            {isDistributingThis ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Send className="w-3 h-3" />
                            )}
                            <span>{isEs ? 'Distribuir' : 'Distribute'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => setEditingId((prev) => (prev === item.id ? null : item.id))}
                          aria-label={isEs ? 'Editar datos de la canción' : 'Edit track metadata'}
                          title={isEs ? 'Editar título, artista y álbum' : 'Edit title, artist & album'}
                          className={`w-7 h-7 rounded-md inline-flex items-center justify-center transition-colors disabled:opacity-35 shrink-0 ${
                            isEditing
                              ? 'bg-[#ff6b00] text-black'
                              : 'bg-white/[0.05] hover:bg-white/[0.12] text-[#b8bcc4] hover:text-white'
                          }`}
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onRemoveOne(item.id)}
                          aria-label={isEs ? 'Quitar de la bandeja' : 'Remove from staging'}
                          title={isEs ? 'Quitar de la bandeja' : 'Remove from staging'}
                          className="w-7 h-7 rounded-md bg-white/[0.05] hover:bg-red-500/20 text-[#9e9e9e] hover:text-red-300 inline-flex items-center justify-center transition-colors disabled:opacity-35 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>

                  {/* Optional inline editor drawer when user clicks Pencil */}
                  {isEditing && (
                    <tr className="border-b border-white/[0.08] bg-[#121218]">
                      <td colSpan={9} className="px-4 py-2.5">
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-center">
                          <label className="space-y-1">
                            <span className="text-[10px] font-semibold text-[#9fa5b0] uppercase tracking-wider">
                              {isEs ? 'Título' : 'Title'}
                            </span>
                            <input
                              type="text"
                              value={item.title}
                              disabled={isBusy}
                              onChange={(e) => onUpdateMeta(item.id, { title: e.target.value })}
                              className="w-full h-8 px-2.5 rounded bg-black/70 border border-white/15 focus:border-[#ff6b00] focus:outline-none text-white text-xs"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] font-semibold text-[#9fa5b0] uppercase tracking-wider">
                              {isEs ? 'Artista destino' : 'Target artist'}
                            </span>
                            <input
                              type="text"
                              value={item.artist}
                              disabled={isBusy}
                              onChange={(e) => onUpdateMeta(item.id, { artist: e.target.value })}
                              className="w-full h-8 px-2.5 rounded bg-black/70 border border-white/15 focus:border-[#ff6b00] focus:outline-none text-[#e5e5e5] text-xs"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-[10px] font-semibold text-[#9fa5b0] uppercase tracking-wider">
                              {isEs ? 'Álbum destino' : 'Target album'}
                            </span>
                            <input
                              type="text"
                              value={item.album}
                              disabled={isBusy}
                              placeholder={isEs ? 'Opcional' : 'Optional'}
                              onChange={(e) => onUpdateMeta(item.id, { album: e.target.value })}
                              className="w-full h-8 px-2.5 rounded bg-black/70 border border-white/15 focus:border-[#ff6b00] focus:outline-none text-[#d4d4d4] placeholder:text-[#666] text-xs"
                            />
                          </label>
                        </div>
                      </td>
                    </tr>
                  )}
                </React.Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
