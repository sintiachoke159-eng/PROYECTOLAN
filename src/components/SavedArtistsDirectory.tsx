import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Image as ImageIcon, Loader2, Search, Star, X } from 'lucide-react';
import {
  SAVED_ARTISTS,
  SAVED_ARTISTS_SELECT_KEY,
} from '../data/savedArtists';
import { analyzeArtistCandidate, type ArtistValidationResult } from '../services/artistValidation';
import {
  ARTIST_PROFILES_UPDATED_EVENT,
  readSavedArtistsPhotoMap,
  replaceSavedArtistsPhotoMap,
} from '../services/artistProfilesStore';

interface SavedArtistsDirectoryProps {
  isEs: boolean;
  globalFilter?: string;
  existingArtistKeys?: Set<string>;
  existingArtistPhotos?: Record<string, string>;
  onSelectArtist?: (artistName: string) => void;
  minimal?: boolean;
}

function loadPhotosMap(): Record<string, string> {
  return readSavedArtistsPhotoMap();
}

function loadSelectedSet(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = window.localStorage.getItem(SAVED_ARTISTS_SELECT_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.filter((item): item is string => typeof item === 'string'));
  } catch {
    return new Set();
  }
}

function getInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return '??';
  return cleaned.slice(0, 2).toUpperCase();
}

export const SavedArtistsDirectory: React.FC<SavedArtistsDirectoryProps> = ({
  isEs,
  globalFilter = '',
  existingArtistKeys,
  existingArtistPhotos,
  onSelectArtist,
  minimal = false,
}) => {
  const [photos, setPhotos] = useState<Record<string, string>>(loadPhotosMap);
  const [selected, setSelected] = useState<Set<string>>(loadSelectedSet);
  const [search, setSearch] = useState('');
  const [onlySelected, setOnlySelected] = useState(false);
  const [showExcluded, setShowExcluded] = useState(false);
  const [loadingPhotos, setLoadingPhotos] = useState(false);
  const [photoProgress, setPhotoProgress] = useState<{ done: number; total: number } | null>(null);
  const cancelPhotosRef = useRef(false);

  useEffect(() => {
    const onProfilesUpdated = () => setPhotos(loadPhotosMap());
    window.addEventListener(ARTIST_PROFILES_UPDATED_EVENT, onProfilesUpdated);
    return () => {
      cancelPhotosRef.current = true;
      window.removeEventListener(ARTIST_PROFILES_UPDATED_EVENT, onProfilesUpdated);
    };
  }, []);

  const persistSelected = useCallback((next: Set<string>) => {
    try {
      window.localStorage.setItem(SAVED_ARTISTS_SELECT_KEY, JSON.stringify(Array.from(next)));
    } catch {
      // ignore storage quota errors
    }
  }, []);

  const persistPhotos = useCallback((next: Record<string, string>) => {
    replaceSavedArtistsPhotoMap(next);
  }, []);

  const { allArtists, excludedEntries } = useMemo(() => {
    const byLower = new Map<string, string>();
    for (const name of SAVED_ARTISTS) {
      byLower.set(name.trim().toLowerCase(), name);
    }
    for (const name of Object.keys(photos)) {
      const key = name.trim().toLowerCase();
      if (key && !byLower.has(key)) {
        byLower.set(key, name);
      }
    }
    const valid: string[] = [];
    const excluded: Array<{ name: string; result: ArtistValidationResult }> = [];
    for (const candidate of byLower.values()) {
      const result = analyzeArtistCandidate(candidate);
      if (result.isValid) {
        valid.push(candidate);
      } else {
        excluded.push({ name: candidate, result });
      }
    }
    const locale = isEs ? 'es' : 'en';
    valid.sort((a, b) => a.localeCompare(b, locale));
    excluded.sort((a, b) => a.name.localeCompare(b.name, locale));
    return { allArtists: valid, excludedEntries: excluded };
  }, [isEs, photos]);

  const effectiveQuery = (search.trim() || globalFilter.trim()).toLowerCase();

  const visibleArtists = useMemo(() => {
    return allArtists.filter((name) => {
      if (onlySelected && !selected.has(name)) return false;
      if (effectiveQuery && !name.toLowerCase().includes(effectiveQuery)) return false;
      return true;
    });
  }, [allArtists, effectiveQuery, onlySelected, selected]);

  const toggleArtist = useCallback(
    (name: string) => {
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(name)) next.delete(name);
        else next.add(name);
        persistSelected(next);
        return next;
      });
    },
    [persistSelected]
  );

  const handleSelectAllVisible = useCallback(() => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const name of visibleArtists) {
        next.add(name);
      }
      persistSelected(next);
      return next;
    });
  }, [persistSelected, visibleArtists]);

  const handleClearSelection = useCallback(() => {
    const next = new Set<string>();
    setSelected(next);
    setOnlySelected(false);
    persistSelected(next);
  }, [persistSelected]);

  const handleFetchMissingPhotos = useCallback(async () => {
    const targets = visibleArtists.filter((name) => {
      const lower = name.toLowerCase();
      return !photos[lower] && !photos[name] && !existingArtistPhotos?.[lower];
    });
    if (targets.length === 0) return;

    cancelPhotosRef.current = false;
    setLoadingPhotos(true);
    setPhotoProgress({ done: 0, total: targets.length });

    let working = { ...photos };
    let done = 0;
    const concurrency = 4;

    try {
      for (let i = 0; i < targets.length; i += concurrency) {
        if (cancelPhotosRef.current) break;
        const batch = targets.slice(i, i + concurrency);
        const results = await Promise.all(
          batch.map(async (name) => {
            try {
              const res = await fetch(`/api/artist-photo?q=${encodeURIComponent(name)}`);
              if (!res.ok) return { name, url: null as string | null };
              const data = (await res.json()) as { found?: boolean; imageUrl?: string | null };
              return { name, url: data.found && data.imageUrl ? data.imageUrl : null };
            } catch {
              return { name, url: null as string | null };
            }
          })
        );
        let changed = false;
        for (const item of results) {
          done += 1;
          if (item.url) {
            working = { ...working, [item.name]: item.url };
            changed = true;
          }
        }
        if (changed) {
          setPhotos(working);
          persistPhotos(working);
        }
        setPhotoProgress({ done, total: targets.length });
      }
    } finally {
      setLoadingPhotos(false);
      setPhotoProgress(null);
    }
  }, [existingArtistPhotos, persistPhotos, photos, visibleArtists]);

  const missingPhotosCount = useMemo(
    () =>
      visibleArtists.filter((name) => {
        const lower = name.toLowerCase();
        return !photos[lower] && !photos[name] && !existingArtistPhotos?.[lower];
      })
        .length,
    [existingArtistPhotos, photos, visibleArtists]
  );

  return (
    <section className={minimal ? 'w-full' : 'w-full space-y-4'}>
      {!minimal && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-white">
                {isEs ? 'Artistas guardados' : 'Saved artists'}
              </h2>
              <p className="text-xs text-[#c4c4c4] tabular-nums">
                {visibleArtists.length} {isEs ? 'artistas' : 'artists'} · {selected.size}{' '}
                {isEs ? 'seleccionados' : 'selected'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {loadingPhotos ? (
                <button
                  type="button"
                  onClick={() => {
                    cancelPhotosRef.current = true;
                  }}
                  className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff6b00]" />
                  <span className="tabular-nums">
                    {photoProgress
                      ? `${photoProgress.done}/${photoProgress.total}`
                      : isEs
                      ? 'Detener'
                      : 'Stop'}
                  </span>
                  <X className="w-3 h-3" />
                </button>
              ) : (
                missingPhotosCount > 0 && (
                  <button
                    type="button"
                    onClick={() => void handleFetchMissingPhotos()}
                    className="h-8 px-3.5 rounded-full bg-white/10 hover:bg-white/15 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors"
                  >
                    <ImageIcon className="w-3.5 h-3.5 text-[#ff6b00]" />
                    <span>{isEs ? 'Buscar fotos' : 'Fetch photos'}</span>
                  </button>
                )
              )}

              {selected.size > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlySelected((prev) => !prev)}
                  className={`h-8 px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    onlySelected
                      ? 'bg-[#ff6b00] text-black font-bold'
                      : 'bg-white/10 hover:bg-white/15 text-white'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${onlySelected ? 'fill-black' : 'text-[#ff6b00]'}`} />
                  <span>{isEs ? 'Favoritos' : 'Selected'}</span>
                </button>
              )}
              {excludedEntries.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowExcluded((prev) => !prev)}
                  className={`h-8 px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-colors ${
                    showExcluded
                      ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                      : 'bg-white/[0.06] hover:bg-white/15 text-[#c4c4c4] hover:text-white'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />
                  <span className="tabular-nums">
                    {isEs
                      ? `Excluidos (${excludedEntries.length})`
                      : `Excluded (${excludedEntries.length})`}
                  </span>
                  {showExcluded ? (
                    <ChevronUp className="w-3 h-3" />
                  ) : (
                    <ChevronDown className="w-3 h-3" />
                  )}
                </button>
              )}
            </div>
          </div>

          {showExcluded && excludedEntries.length > 0 && (
            <div className="rounded-xl bg-[#0d0d0d] border border-amber-500/25 p-3.5 space-y-2">
              <p className="text-[11px] font-semibold text-amber-300">
                {isEs
                  ? 'Estos nombres se omitieron del directorio porque no corresponden a un artista:'
                  : 'These entries were skipped from the directory because they do not look like artists:'}
              </p>
              <ul className="divide-y divide-white/[0.06] max-h-48 overflow-y-auto">
                {excludedEntries.map(({ name, result }) => (
                  <li key={name} className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-white">{name}</span>
                    <span className="text-[11px] text-[#c4c4c4]">
                      {isEs ? result.reasonEs : result.reasonEn}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[200px]">
              <Search className="w-3.5 h-3.5 text-[#a6a6a6] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={isEs ? 'Buscar artista...' : 'Search artist...'}
                aria-label={isEs ? 'Buscar artista guardado' : 'Search saved artist'}
                className="w-full h-9 pl-8 pr-3 rounded-lg bg-[#161616] text-xs text-white placeholder:text-[#9a9a9a] border border-white/10 focus:border-[#ff6b00] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={handleSelectAllVisible}
              disabled={visibleArtists.length === 0}
              className="h-9 px-3.5 rounded-full bg-white/10 hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-white transition-colors whitespace-nowrap"
            >
              {isEs ? 'Seleccionar todos' : 'Select all'}
            </button>
            <button
              type="button"
              onClick={handleClearSelection}
              disabled={selected.size === 0 && !onlySelected}
              className="h-9 px-3.5 rounded-full bg-white/[0.06] hover:bg-white/15 disabled:opacity-40 text-xs font-semibold text-[#d4d4d4] hover:text-white transition-colors whitespace-nowrap"
            >
              {isEs ? 'Limpiar' : 'Clear'}
            </button>
          </div>
        </>
      )}

      {visibleArtists.length === 0 ? (
        <div className="p-6 rounded-xl border border-dashed border-white/15 text-center text-xs text-[#c4c4c4]">
          {isEs
            ? 'No se encontraron artistas que coincidan con tu búsqueda.'
            : 'No artists matched your search.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 gap-5">
          {visibleArtists.map((name) => {
            const lower = name.toLowerCase();
            const photo = photos[lower] || photos[name] || existingArtistPhotos?.[lower];
            const isSelected = selected.has(name);
            const hasLocalTracks = Boolean(existingArtistKeys?.has(lower));
            return (
              <article
                key={name}
                className="group relative flex flex-col items-center bg-transparent border-0 p-0"
              >
                <button
                  type="button"
                  onClick={() => onSelectArtist?.(name)}
                  className="w-full text-center flex flex-col items-center gap-2.5 min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded-full"
                  title={
                    hasLocalTracks
                      ? isEs
                        ? `Abrir perfil de ${name}`
                        : `Open ${name} profile`
                      : isEs
                      ? `Subir canciones para ${name}`
                      : `Upload songs for ${name}`
                  }
                >
                  <div
                    className={`relative w-full aspect-square rounded-full bg-[#1c1c1c] overflow-hidden flex items-center justify-center transition-all ${
                      isSelected
                        ? 'ring-2 ring-[#ff6b00]'
                        : 'ring-1 ring-white/10 group-hover:ring-[#ff6b00]/70'
                    }`}
                  >
                    {photo ? (
                      <img
                        src={photo}
                        alt={name}
                        loading="lazy"
                        decoding="async"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      <span
                        aria-label={isEs ? 'Foto no disponible' : 'Photo unavailable'}
                        className="font-display text-2xl sm:text-3xl font-extrabold text-[#ff6b00] select-none tracking-tight"
                      >
                        {getInitials(name)}
                      </span>
                    )}
                  </div>

                  <div className="w-full min-w-0 space-y-0.5 text-center px-1">
                    <p className="text-sm font-bold text-white truncate">{name}</p>
                    <p
                      className={`text-[11px] truncate ${
                        hasLocalTracks ? 'text-[#ff6b00] font-semibold' : 'text-[#c4c4c4]'
                      }`}
                    >
                      {hasLocalTracks
                        ? isEs
                          ? 'Con canciones'
                          : 'Has songs'
                        : isEs
                        ? 'Artista'
                        : 'Artist'}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    toggleArtist(name);
                  }}
                  aria-pressed={isSelected}
                  title={
                    isSelected
                      ? isEs
                        ? `Deseleccionar ${name}`
                        : `Deselect ${name}`
                      : isEs
                      ? `Seleccionar ${name}`
                      : `Select ${name}`
                  }
                  className={`absolute top-1.5 right-1.5 w-8 h-8 rounded-full border flex items-center justify-center transition-all ${
                    isSelected
                      ? 'bg-[#ff6b00] border-[#ff6b00] text-black opacity-100'
                      : 'bg-black/80 border-white/20 hover:border-[#ff6b00] text-[#c4c4c4] hover:text-[#ff6b00] opacity-0 group-hover:opacity-100 max-md:opacity-100'
                  }`}
                >
                  <Star className={`w-3.5 h-3.5 ${isSelected ? 'fill-black' : ''}`} />
                </button>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
