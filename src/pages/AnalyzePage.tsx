import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Download,
  FileText,
  Heart,
  ListMusic,
  ListPlus,
  Music2,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  SlidersHorizontal,
  Volume2,
} from 'lucide-react';
import { LivePlaybackRadar } from '../components/LivePlaybackRadar';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import {
  buildCatalogCsv,
  compareTracks,
  type ComparisonCriteria,
  DEFAULT_COMPARISON_CRITERIA,
  findSimilarTracks,
  formatKeyDisplay,
  getHarmonicLabel,
  MOOD_DEFINITIONS,
  MOOD_MAP,
  resolveTrackFeatures,
  sortTracksHarmonically,
} from '../services/musicAnalysis';
import type { LocalAudioTrack, MoodId } from '../types/spotify';

interface AnalyzePageProps {
  initialTrackId?: string;
  initialCompareId?: string;
}

type SortField = 'match' | 'name' | 'artist' | 'album' | 'genre' | 'bpm' | 'camelot' | 'mood' | 'energy' | 'rhythm';

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0:00';
  const totalSec = Math.floor(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

export const AnalyzePage: React.FC<AnalyzePageProps> = ({ initialTrackId, initialCompareId }) => {
  const { prefs, navigate, notify } = useAuth();
  const isEs = prefs.language === 'es';

  const {
    localTracks,
    activeLocalTrackId,
    analysisVersion,
    getTrackAnalysis,
    analyzeSingleLocalTrack,
    analyzeAllLocalTracks,
    fetchAndSaveLyricsForTrack,
    playLocalTrack,
    playLocalTracks,
    addToQueue,
    playNextInQueue,
    toggleLikeLocalTrack,
    createLocalPlaylist,
    addTrackToLocalPlaylist,
  } = usePlayer();

  const [selectedAId, setSelectedAId] = useState<string>(
    () => initialTrackId || activeLocalTrackId || ''
  );
  const [followLive, setFollowLive] = useState<boolean>(() => !initialTrackId);
  const [selectedBId, setSelectedBId] = useState<string>(() => initialCompareId || '');
  const [criteria, setCriteria] = useState<ComparisonCriteria>(DEFAULT_COMPARISON_CRITERIA);
  const [moodFilter, setMoodFilter] = useState<MoodId | 'all'>('all');
  const [genreFilter, setGenreFilter] = useState<string>('');
  const [requireHarmonic, setRequireHarmonic] = useState(false);
  const [showLyricsCompare, setShowLyricsCompare] = useState(false);

  const [analyzingAll, setAnalyzingAll] = useState(false);
  const [analyzeProgress, setAnalyzeProgress] = useState<{ done: number; total: number; name: string } | null>(null);
  const [fetchingLyrics, setFetchingLyrics] = useState(false);
  const [fetchingOneId, setFetchingOneId] = useState<string | null>(null);

  const [catalogSearch, setCatalogSearch] = useState('');
  const [catalogSort, setCatalogSort] = useState<SortField>('bpm');

  const resolvedTracks = useMemo(() => {
    void analysisVersion;
    return localTracks.map((track) => ({
      track,
      features: resolveTrackFeatures(track, getTrackAnalysis(track.id)),
    }));
  }, [analysisVersion, getTrackAnalysis, localTracks]);

  const trackById = useMemo(() => {
    const map = new Map<string, LocalAudioTrack>();
    for (const t of localTracks) map.set(t.id, t);
    return map;
  }, [localTracks]);

  useEffect(() => {
    if (followLive && activeLocalTrackId && trackById.has(activeLocalTrackId)) {
      setSelectedAId((prev) => (prev === activeLocalTrackId ? prev : activeLocalTrackId));
    }
  }, [activeLocalTrackId, followLive, trackById]);

  const trackA: LocalAudioTrack | null = useMemo(() => {
    if (selectedAId && trackById.has(selectedAId)) return trackById.get(selectedAId)!;
    if (activeLocalTrackId && trackById.has(activeLocalTrackId)) return trackById.get(activeLocalTrackId)!;
    return localTracks[0] || null;
  }, [activeLocalTrackId, localTracks, selectedAId, trackById]);

  const similarResults = useMemo(() => {
    void analysisVersion;
    if (!trackA) return [];
    return findSimilarTracks(trackA, localTracks, {
      criteria,
      moodFilter,
      genreFilter: genreFilter || undefined,
      requireHarmonic,
      limit: 50,
      getAnalysis: getTrackAnalysis,
    });
  }, [analysisVersion, criteria, genreFilter, getTrackAnalysis, localTracks, moodFilter, requireHarmonic, trackA]);

  const trackB: LocalAudioTrack | null = useMemo(() => {
    if (selectedBId && trackById.has(selectedBId) && selectedBId !== trackA?.id) {
      return trackById.get(selectedBId)!;
    }
    if (similarResults.length > 0) return similarResults[0].trackB;
    return localTracks.find((t) => t.id !== trackA?.id) || null;
  }, [localTracks, selectedBId, similarResults, trackA?.id, trackById]);

  const comparison = useMemo(() => {
    void analysisVersion;
    if (!trackA || !trackB) return null;
    return compareTracks(trackA, trackB, { criteria, getAnalysis: getTrackAnalysis });
  }, [analysisVersion, criteria, getTrackAnalysis, trackA, trackB]);

  const featA = useMemo(() => {
    void analysisVersion;
    return trackA ? resolveTrackFeatures(trackA, getTrackAnalysis(trackA.id)) : null;
  }, [analysisVersion, getTrackAnalysis, trackA]);

  const featB = useMemo(() => {
    void analysisVersion;
    return trackB ? resolveTrackFeatures(trackB, getTrackAnalysis(trackB.id)) : null;
  }, [analysisVersion, getTrackAnalysis, trackB]);

  // Mood, genre, album & BPM summary stats
  const summary = useMemo(() => {
    const moodCounts: Record<MoodId, number> = {
      fiesta: 0,
      alegre: 0,
      ritmo: 0,
      triste: 0,
      chill: 0,
    };
    const genres = new Map<string, number>();
    const albums = new Set<string>();
    let bpmSum = 0;
    let bpmCount = 0;
    let analyzedCount = 0;
    let lyricsCount = 0;

    for (const item of resolvedTracks) {
      moodCounts[item.features.mood] += 1;
      if (item.features.genre) {
        genres.set(item.features.genre, (genres.get(item.features.genre) || 0) + 1);
      }
      if (item.features.album) albums.add(item.features.album);
      if (item.features.bpm) {
        bpmSum += item.features.bpm;
        bpmCount += 1;
      }
      if (item.features.camelot || item.features.energy !== null) analyzedCount += 1;
      if (item.features.lyrics) lyricsCount += 1;
    }

    const topGenres = Array.from(genres.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 12);

    return {
      moodCounts,
      topGenres,
      albumCount: albums.size,
      avgBpm: bpmCount > 0 ? Math.round(bpmSum / bpmCount) : null,
      analyzedCount,
      lyricsCount,
    };
  }, [resolvedTracks]);

  const organizedCatalog = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase();
    const list = resolvedTracks.filter(({ track, features }) => {
      if (moodFilter !== 'all' && features.mood !== moodFilter) return false;
      if (genreFilter && !features.genre.toLowerCase().includes(genreFilter.toLowerCase())) return false;
      if (!q) return true;
      return (
        track.name.toLowerCase().includes(q) ||
        track.artist.toLowerCase().includes(q) ||
        features.album.toLowerCase().includes(q) ||
        features.genre.toLowerCase().includes(q) ||
        (features.camelot || '').toLowerCase().includes(q) ||
        (features.musicalKey || '').toLowerCase().includes(q) ||
        String(features.bpm || '').includes(q) ||
        features.mood.includes(q) ||
        features.lyrics.toLowerCase().includes(q)
      );
    });

    list.sort((a, b) => {
      switch (catalogSort) {
        case 'artist':
          return a.track.artist.localeCompare(b.track.artist, prefs.language);
        case 'album':
          return a.features.album.localeCompare(b.features.album, prefs.language);
        case 'genre':
          return a.features.genre.localeCompare(b.features.genre, prefs.language);
        case 'bpm':
          return (b.features.bpm || 0) - (a.features.bpm || 0);
        case 'camelot':
          return (a.features.camelot || 'ZZ').localeCompare(b.features.camelot || 'ZZ');
        case 'mood':
          return a.features.mood.localeCompare(b.features.mood);
        case 'energy':
          return (b.features.energy || 0) - (a.features.energy || 0);
        case 'rhythm':
          return (b.features.rhythmScore || 0) - (a.features.rhythmScore || 0);
        case 'name':
        default:
          return a.track.name.localeCompare(b.track.name, prefs.language);
      }
    });
    return list;
  }, [catalogSearch, catalogSort, genreFilter, moodFilter, prefs.language, resolvedTracks]);

  const handleAnalyzeAll = async (force = false) => {
    if (analyzingAll || localTracks.length === 0) return;
    setAnalyzingAll(true);
    setAnalyzeProgress({ done: 0, total: localTracks.length, name: '' });
    try {
      await analyzeAllLocalTracks({
        force,
        onProgress: (done, total, name) => setAnalyzeProgress({ done, total, name }),
      });
    } finally {
      setAnalyzingAll(false);
      setAnalyzeProgress(null);
    }
  };

  const handleFetchMissingLyrics = async () => {
    if (fetchingLyrics || localTracks.length === 0) return;
    const targets = localTracks.filter((t) => !t.lyrics).slice(0, 25);
    if (targets.length === 0) {
      notify(isEs ? 'Todas tus canciones ya tienen letra guardada.' : 'All tracks already have saved lyrics.', 'info');
      return;
    }
    setFetchingLyrics(true);
    let found = 0;
    try {
      for (const track of targets) {
        const res = await fetchAndSaveLyricsForTrack(track.id, { silent: true });
        if (res) found += 1;
      }
      notify(
        isEs
          ? `Letras encontradas y guardadas en ${found} de ${targets.length} canciones.`
          : `Lyrics fetched and saved for ${found} of ${targets.length} tracks.`,
        found > 0 ? 'success' : 'info'
      );
    } finally {
      setFetchingLyrics(false);
    }
  };

  const handleFetchLyricsOne = async (trackId: string) => {
    setFetchingOneId(trackId);
    try {
      await fetchAndSaveLyricsForTrack(trackId);
    } finally {
      setFetchingOneId(null);
    }
  };

  const handlePlayMoodMix = async (moodId: MoodId) => {
    const subset = resolvedTracks.filter((i) => i.features.mood === moodId).map((i) => i.track);
    if (subset.length === 0) {
      notify(isEs ? 'No hay canciones en este ánimo todavía.' : 'No tracks for this mood yet.', 'info');
      return;
    }
    const ordered = sortTracksHarmonically(subset, subset[0]?.id, getTrackAnalysis);
    await playLocalTracks(ordered, ordered[0]?.id);
  };

  const handleCreateSmartMixPlaylist = async () => {
    if (!trackA) return;
    const pool = [trackA, ...similarResults.slice(0, 14).map((s) => s.trackB)];
    const ordered = sortTracksHarmonically(pool, trackA.id, getTrackAnalysis);
    const created = await createLocalPlaylist(
      isEs ? `Mix similar · ${trackA.name.slice(0, 32)}` : `Similar mix · ${trackA.name.slice(0, 32)}`,
      isEs
        ? `Generado por armonía, BPM, género y ánimo desde "${trackA.name}".`
        : `Generated by harmony, BPM, genre, and mood from "${trackA.name}".`,
      ordered[0]?.id
    );
    if (created && ordered.length > 1) {
      for (let i = 1; i < ordered.length; i += 1) {
        await addTrackToLocalPlaylist(created.id, ordered[i].id);
      }
      await playLocalTracks(ordered, ordered[0]?.id);
      navigate({ name: 'library', tab: 'playlists', playlistId: created.id });
    }
  };

  const handleExportCsv = () => {
    const csv = buildCatalogCsv(localTracks, getTrackAnalysis);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'drck-evento-analisis.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(isEs ? 'Informe CSV descargado.' : 'CSV report downloaded.', 'success');
  };

  const handleExportJson = () => {
    const report = resolvedTracks.map(({ track, features }) => ({
      id: track.id,
      name: track.name,
      artist: track.artist,
      album: features.album,
      genre: features.genre,
      bpm: features.bpm,
      musicalKey: features.musicalKey,
      camelot: features.camelot,
      mood: features.mood,
      energy: features.energy,
      valence: features.valence,
      rhythmScore: features.rhythmScore,
      durationMs: track.durationMs,
      hasLyrics: Boolean(features.lyrics),
    }));
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'drck-evento-analisis.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify(isEs ? 'Informe JSON descargado.' : 'JSON report downloaded.', 'success');
  };

  const toggleCriterion = (key: keyof ComparisonCriteria) => {
    setCriteria((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const swapComparison = () => {
    if (!trackA || !trackB) return;
    setSelectedAId(trackB.id);
    setSelectedBId(trackA.id);
  };

  const criteriaLabels: Array<{ id: keyof ComparisonCriteria; es: string; en: string }> = [
    { id: 'harmony', es: 'Armonía', en: 'Harmony' },
    { id: 'bpm', es: 'BPM', en: 'BPM' },
    { id: 'genre', es: 'Género', en: 'Genre' },
    { id: 'album', es: 'Álbum', en: 'Album' },
    { id: 'mood', es: 'Ánimo', en: 'Mood' },
    { id: 'rhythm', es: 'Ritmo', en: 'Rhythm' },
    { id: 'lyrics', es: 'Letras', en: 'Lyrics' },
  ];

  if (localTracks.length === 0) {
    return (
      <div className="max-w-3xl mx-auto py-16 text-center space-y-5">
        <div className="w-14 h-14 mx-auto rounded-xl bg-[#ff6b00]/15 text-[#ff6b00] flex items-center justify-center">
          <SlidersHorizontal className="w-7 h-7" />
        </div>
        <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
          {isEs ? 'Análisis, comparación y similares' : 'Analysis, comparison & similar songs'}
        </h1>
        <p className="text-sm text-[#a3a3a3] max-w-lg mx-auto leading-relaxed">
          {isEs
            ? 'Sube tus canciones en Audio local para analizar BPM, tonalidad Camelot, armonía, género, álbum, letras y ánimo (fiesta, alegre, ritmo, triste, chill).'
            : 'Upload songs in Local Audio to analyze BPM, Camelot key, harmony, genre, album, lyrics, and mood (party, happy, groove, sad, chill).'}
        </p>
        <button
          type="button"
          onClick={() => navigate({ name: 'downloads' })}
          className="inline-flex items-center gap-2 rounded-full bg-[#ff6b00] hover:bg-[#ff8533] text-black font-semibold text-sm px-6 py-2.5 transition"
        >
          <Music2 className="w-4 h-4" />
          {isEs ? 'Ir a Audio local' : 'Go to Local Audio'}
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-8">
      {/* Header & actions */}
      <header className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div className="space-y-1.5">
          <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-[#ff6b00]">
            {isEs ? 'Organización armónica' : 'Harmonic organization'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight">
            {isEs ? 'Análisis y canciones similares' : 'Analysis & similar songs'}
          </h1>
          <p className="text-xs sm:text-sm text-[#a3a3a3] tabular-nums">
            {localTracks.length} {isEs ? 'canciones' : 'tracks'} · {summary.analyzedCount}{' '}
            {isEs ? 'analizadas' : 'analyzed'} · {summary.albumCount}{' '}
            {isEs ? 'álbumes' : 'albums'} · {summary.lyricsCount}{' '}
            {isEs ? 'con letra' : 'with lyrics'}
            {summary.avgBpm ? ` · Ø ${summary.avgBpm} BPM` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleAnalyzeAll(false)}
            disabled={analyzingAll}
            className="inline-flex items-center gap-2 rounded-full bg-[#ff6b00] hover:bg-[#ff8533] disabled:opacity-60 text-black font-semibold text-xs px-4 py-2 transition"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${analyzingAll ? 'animate-spin' : ''}`} />
            {analyzingAll && analyzeProgress
              ? `${analyzeProgress.done}/${analyzeProgress.total}`
              : isEs
              ? 'Analizar biblioteca'
              : 'Analyze library'}
          </button>

          <button
            type="button"
            onClick={() => void handleFetchMissingLyrics()}
            disabled={fetchingLyrics}
            className="inline-flex items-center gap-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-60 text-white text-xs font-medium px-3.5 py-2 transition"
          >
            <FileText className={`w-3.5 h-3.5 ${fetchingLyrics ? 'animate-spin' : ''}`} />
            {fetchingLyrics
              ? isEs
                ? 'Buscando letras...'
                : 'Fetching lyrics...'
              : isEs
              ? 'Buscar letras'
              : 'Fetch lyrics'}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium px-3.5 py-2 transition"
          >
            <Download className="w-3.5 h-3.5" />
            CSV
          </button>

          <button
            type="button"
            onClick={() => setFollowLive((prev) => !prev)}
            aria-pressed={followLive}
            className={`inline-flex items-center gap-1.5 rounded-full text-xs font-semibold px-3.5 py-2 transition ${
              followLive
                ? 'bg-[#34d399]/15 border border-[#34d399]/40 text-[#34d399]'
                : 'bg-white/[0.08] hover:bg-white/[0.14] text-white'
            }`}
          >
            <span
              className={`w-2 h-2 rounded-full ${
                followLive ? 'bg-[#34d399]' : 'bg-[#6b7280]'
              }`}
              aria-hidden="true"
            />
            {isEs ? 'Seguir en vivo' : 'Follow live'}
          </button>

          <button
            type="button"
            onClick={handleExportJson}
            className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-medium px-3.5 py-2 transition"
          >
            <Download className="w-3.5 h-3.5" />
            JSON
          </button>
        </div>
      </header>

      <LivePlaybackRadar variant="panel" />

      {analyzingAll && analyzeProgress && (
        <div className="bg-[#0c0c0c] border border-white/[0.08] rounded-xl px-4 py-3 space-y-2">
          <div className="flex items-center justify-between text-xs text-[#d4d4d4] tabular-nums">
            <span className="truncate">
              {isEs ? 'Analizando' : 'Analyzing'}: {analyzeProgress.name || '...'}
            </span>
            <span>
              {analyzeProgress.done} / {analyzeProgress.total}
            </span>
          </div>
          <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div
              className="h-full bg-[#ff6b00] transition-all duration-200"
              style={{
                width: `${Math.round(
                  (analyzeProgress.done / Math.max(1, analyzeProgress.total)) * 100
                )}%`,
              }}
            />
          </div>
        </div>
      )}

      {/* Mood & Rhythm Organization Bar */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-white">
            {isEs ? 'Organización por ánimo y vibra' : 'Mood & vibe organization'}
          </h2>
          {moodFilter !== 'all' && (
            <button
              type="button"
              onClick={() => void handlePlayMoodMix(moodFilter)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#ff6b00] hover:text-[#ff8533] transition"
            >
              <Play className="w-3.5 h-3.5 fill-current" />
              {isEs
                ? `Reproducir mezcla ${MOOD_MAP[moodFilter].labelEs}`
                : `Play ${MOOD_MAP[moodFilter].labelEn} mix`}
            </button>
          )}
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
          <button
            type="button"
            onClick={() => setMoodFilter('all')}
            className={`text-left rounded-xl border px-3.5 py-3 transition ${
              moodFilter === 'all'
                ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                : 'bg-[#0c0c0c] border-white/[0.08] text-white hover:border-white/25'
            }`}
          >
            <div className="text-xs font-semibold">{isEs ? 'Todos' : 'All'}</div>
            <div
              className={`text-lg font-display font-bold tabular-nums mt-0.5 ${
                moodFilter === 'all' ? 'text-black' : 'text-white'
              }`}
            >
              {localTracks.length}
            </div>
          </button>

          {MOOD_DEFINITIONS.map((mood) => {
            const active = moodFilter === mood.id;
            return (
              <button
                key={mood.id}
                type="button"
                onClick={() => setMoodFilter(active ? 'all' : mood.id)}
                className={`text-left rounded-xl border px-3.5 py-3 transition ${
                  active
                    ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                    : 'bg-[#0c0c0c] border-white/[0.08] text-white hover:border-white/25'
                }`}
              >
                <div className="text-xs font-semibold">{isEs ? mood.labelEs : mood.labelEn}</div>
                <div
                  className={`text-lg font-display font-bold tabular-nums mt-0.5 ${
                    active ? 'text-black' : 'text-white'
                  }`}
                >
                  {summary.moodCounts[mood.id]}
                </div>
              </button>
            );
          })}
        </div>

        {summary.topGenres.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs pt-1">
            <span className="text-[#737373] font-medium">
              {isEs ? 'Géneros:' : 'Genres:'}
            </span>
            <button
              type="button"
              onClick={() => setGenreFilter('')}
              className={`transition ${
                !genreFilter ? 'text-[#ff6b00] font-semibold' : 'text-[#a3a3a3] hover:text-white'
              }`}
            >
              {isEs ? 'Todos' : 'All'}
            </button>
            {summary.topGenres.map(([genre, count]) => (
              <button
                key={genre}
                type="button"
                onClick={() => setGenreFilter(genreFilter === genre ? '' : genre)}
                className={`transition tabular-nums ${
                  genreFilter === genre
                    ? 'text-[#ff6b00] font-semibold'
                    : 'text-[#a3a3a3] hover:text-white'
                }`}
              >
                {genre} ({count})
              </button>
            ))}
          </div>
        )}
      </section>

      {/* Comparison Deck A vs B */}
      {trackA && featA && (
        <section className="bg-[#0c0c0c] border border-white/[0.08] rounded-xl p-4 sm:p-5 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold">
                {isEs ? 'Comparador de canciones' : 'Track comparison'}
              </h2>
              <p className="text-xs text-[#a3a3a3]">
                {isEs
                  ? 'Compara género, álbum, BPM, tonalidad Camelot, armonía, ritmo, ánimo y letras.'
                  : 'Compare genre, album, BPM, Camelot key, harmony, rhythm, mood, and lyrics.'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={swapComparison}
                disabled={!trackB}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] disabled:opacity-40 text-xs font-medium px-3 py-1.5 transition"
              >
                <ArrowLeftRight className="w-3.5 h-3.5" />
                {isEs ? 'Invertir A/B' : 'Swap A/B'}
              </button>
              <button
                type="button"
                onClick={() => void handleCreateSmartMixPlaylist()}
                className="inline-flex items-center gap-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium px-3 py-1.5 transition"
              >
                <Shuffle className="w-3.5 h-3.5" />
                {isEs ? 'Mezcla armónica' : 'Harmonic mix'}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[1fr_auto_1fr] gap-4 items-stretch">
            {/* Track A */}
            <div className="space-y-3 min-w-0">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#ff6b00]">
                  {isEs ? 'Canción base (A)' : 'Base track (A)'}
                </span>
                <select
                  value={trackA.id}
                  onChange={(e) => setSelectedAId(e.target.value)}
                  className="w-full rounded-lg bg-[#141414] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff6b00]"
                >
                  {localTracks.map((t) => (
                    <option key={t.id} value={t.id} className="bg-black text-white">
                      {t.name} — {t.artist}
                    </option>
                  ))}
                </select>
              </label>

              <div className="text-xs text-[#a3a3a3] space-y-1.5 tabular-nums">
                <div className="text-white font-medium truncate">
                  {trackA.artist} · {featA.album || (isEs ? 'Sin álbum' : 'No album')} ·{' '}
                  {formatDuration(trackA.durationMs)}
                </div>
                <div>
                  {featA.genre || (isEs ? 'Sin género' : 'No genre')} ·{' '}
                  {featA.bpm ? `${featA.bpm} BPM` : 'BPM –'} ·{' '}
                  {formatKeyDisplay(featA.musicalKey, featA.camelot) || (isEs ? 'Tonalidad –' : 'Key –')} ·{' '}
                  {isEs ? MOOD_MAP[featA.mood].labelEs : MOOD_MAP[featA.mood].labelEn}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div>
                    <div className="text-[10px] text-[#737373]">{isEs ? 'Energía' : 'Energy'}</div>
                    <div className="text-sm font-semibold text-white">{featA.energy ?? '–'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#737373]">{isEs ? 'Brillo' : 'Valence'}</div>
                    <div className="text-sm font-semibold text-white">{featA.valence ?? '–'}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#737373]">{isEs ? 'Ritmo' : 'Rhythm'}</div>
                    <div className="text-sm font-semibold text-white">{featA.rhythmScore ?? '–'}</div>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void playLocalTrack(trackA)}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8533] text-black font-semibold text-xs px-3 py-1.5 transition"
                >
                  <Play className="w-3 h-3 fill-current" />
                  {isEs ? 'Reproducir' : 'Play'}
                </button>
                <button
                  type="button"
                  onClick={() => void analyzeSingleLocalTrack(trackA.id, { force: true })}
                  className="inline-flex items-center gap-1.5 text-xs text-[#a3a3a3] hover:text-white px-2 py-1.5 transition"
                >
                  <RefreshCw className="w-3 h-3" />
                  {isEs ? 'Re-analizar' : 'Re-analyze'}
                </button>
                {!featA.lyrics && (
                  <button
                    type="button"
                    onClick={() => void handleFetchLyricsOne(trackA.id)}
                    disabled={fetchingOneId === trackA.id}
                    className="inline-flex items-center gap-1.5 text-xs text-[#a3a3a3] hover:text-white px-2 py-1.5 transition"
                  >
                    <FileText className="w-3 h-3" />
                    {isEs ? 'Buscar letra' : 'Fetch lyrics'}
                  </button>
                )}
              </div>
            </div>

            {/* Match Score Center */}
            <div className="flex flex-col items-center justify-center px-4 py-3 border-y lg:border-y-0 lg:border-x border-white/[0.08] min-w-[140px] text-center">
              <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-[#737373]">
                {isEs ? 'Compatibilidad' : 'Match'}
              </div>
              <div className="font-display text-4xl font-extrabold text-[#ff6b00] tabular-nums leading-none mt-1">
                {comparison ? `${comparison.overallScore}%` : '–'}
              </div>
              {comparison && (
                <div className="text-[11px] text-[#a3a3a3] mt-2 tabular-nums">
                  {getHarmonicLabel(comparison.harmonicRelation, prefs.language)}
                  {comparison.bpmDiff !== null ? ` · Δ${comparison.bpmDiff} BPM` : ''}
                </div>
              )}
              {comparison?.pitchShiftPct !== null && comparison && Math.abs(comparison.pitchShiftPct) > 0.3 && (
                <div className="text-[10px] text-[#737373] mt-1 tabular-nums">
                  {isEs ? 'Ajuste tempo' : 'Pitch sync'}: {comparison.pitchShiftPct > 0 ? '+' : ''}
                  {comparison.pitchShiftPct}%
                </div>
              )}
            </div>

            {/* Track B */}
            <div className="space-y-3 min-w-0">
              <label className="block space-y-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-[#a3a3a3]">
                  {isEs ? 'Comparar con (B)' : 'Compare with (B)'}
                </span>
                <select
                  value={trackB?.id || ''}
                  onChange={(e) => setSelectedBId(e.target.value)}
                  className="w-full rounded-lg bg-[#141414] border border-white/[0.12] px-3 py-2 text-sm text-white focus:outline-none focus:border-[#ff6b00]"
                >
                  {localTracks
                    .filter((t) => t.id !== trackA.id)
                    .map((t) => (
                      <option key={t.id} value={t.id} className="bg-black text-white">
                        {t.name} — {t.artist}
                      </option>
                    ))}
                </select>
              </label>

              {trackB && featB ? (
                <>
                  <div className="text-xs text-[#a3a3a3] space-y-1.5 tabular-nums">
                    <div className="text-white font-medium truncate">
                      {trackB.artist} · {featB.album || (isEs ? 'Sin álbum' : 'No album')} ·{' '}
                      {formatDuration(trackB.durationMs)}
                    </div>
                    <div>
                      {featB.genre || (isEs ? 'Sin género' : 'No genre')} ·{' '}
                      {featB.bpm ? `${featB.bpm} BPM` : 'BPM –'} ·{' '}
                      {formatKeyDisplay(featB.musicalKey, featB.camelot) ||
                        (isEs ? 'Tonalidad –' : 'Key –')}{' '}
                      · {isEs ? MOOD_MAP[featB.mood].labelEs : MOOD_MAP[featB.mood].labelEn}
                    </div>
                    <div className="grid grid-cols-3 gap-2 pt-1">
                      <div>
                        <div className="text-[10px] text-[#737373]">{isEs ? 'Energía' : 'Energy'}</div>
                        <div className="text-sm font-semibold text-white">{featB.energy ?? '–'}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#737373]">{isEs ? 'Brillo' : 'Valence'}</div>
                        <div className="text-sm font-semibold text-white">{featB.valence ?? '–'}</div>
                      </div>
                      <div>
                        <div className="text-[10px] text-[#737373]">{isEs ? 'Ritmo' : 'Rhythm'}</div>
                        <div className="text-sm font-semibold text-white">{featB.rhythmScore ?? '–'}</div>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => void playLocalTrack(trackB)}
                      className="inline-flex items-center gap-1.5 rounded-full bg-white text-black hover:bg-neutral-200 font-semibold text-xs px-3 py-1.5 transition"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      {isEs ? 'Reproducir' : 'Play'}
                    </button>
                    <button
                      type="button"
                      onClick={() => playNextInQueue(trackB)}
                      className="inline-flex items-center gap-1.5 text-xs text-[#a3a3a3] hover:text-white px-2 py-1.5 transition"
                    >
                      <ListPlus className="w-3 h-3" />
                      {isEs ? 'Sonar siguiente' : 'Play next'}
                    </button>
                    {!featB.lyrics && (
                      <button
                        type="button"
                        onClick={() => void handleFetchLyricsOne(trackB.id)}
                        disabled={fetchingOneId === trackB.id}
                        className="inline-flex items-center gap-1.5 text-xs text-[#a3a3a3] hover:text-white px-2 py-1.5 transition"
                      >
                        <FileText className="w-3 h-3" />
                        {isEs ? 'Buscar letra' : 'Fetch lyrics'}
                      </button>
                    )}
                  </div>
                </>
              ) : (
                <p className="text-xs text-[#737373] pt-2">
                  {isEs ? 'Sube al menos 2 canciones para comparar.' : 'Upload at least 2 tracks to compare.'}
                </p>
              )}
            </div>
          </div>

          {/* Factor Breakdown */}
          {comparison && (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-5 gap-y-3 pt-3 border-t border-white/[0.08]">
              {comparison.factors.map((f) => {
                const enabled = criteria[f.id];
                return (
                  <div key={f.id} className={`space-y-1 ${enabled ? '' : 'opacity-45'}`}>
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#d4d4d4] font-medium">
                        {isEs ? f.labelEs : f.labelEn}
                      </span>
                      <span className="font-mono text-[#ff6b00] tabular-nums">
                        {f.score !== null ? `${f.score}%` : '–'}
                      </span>
                    </div>
                    <div className="h-1 rounded-full bg-white/[0.08] overflow-hidden">
                      <div
                        className="h-full bg-[#ff6b00] transition-all duration-300"
                        style={{ width: `${f.score ?? 0}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#737373] truncate">
                      {isEs ? f.detailEs : f.detailEn}
                    </p>
                  </div>
                );
              })}
            </div>
          )}

          {/* Optional Lyrics Comparison */}
          {trackB && featB && (featA.lyrics || featB.lyrics) && (
            <div className="pt-2 border-t border-white/[0.08] space-y-2">
              <button
                type="button"
                onClick={() => setShowLyricsCompare((v) => !v)}
                className="text-xs font-medium text-[#ff6b00] hover:text-[#ff8533] transition"
              >
                {showLyricsCompare
                  ? isEs
                    ? 'Ocultar comparación de letras'
                    : 'Hide lyrics comparison'
                  : isEs
                  ? 'Ver comparación de letras'
                  : 'Show lyrics comparison'}
                {comparison && comparison.sharedKeywords.length > 0
                  ? ` (${comparison.sharedKeywords.length} ${isEs ? 'palabras en común' : 'shared words'})`
                  : ''}
              </button>

              {showLyricsCompare && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-white">{trackA.name}</div>
                    <pre className="text-xs text-[#a3a3a3] whitespace-pre-wrap font-sans max-h-48 overflow-y-auto bg-black/50 rounded-lg p-3 leading-relaxed">
                      {featA.lyrics || (isEs ? 'Sin letra guardada.' : 'No saved lyrics.')}
                    </pre>
                  </div>
                  <div className="space-y-1">
                    <div className="text-xs font-semibold text-white">{trackB?.name}</div>
                    <pre className="text-xs text-[#a3a3a3] whitespace-pre-wrap font-sans max-h-48 overflow-y-auto bg-black/50 rounded-lg p-3 leading-relaxed">
                      {featB?.lyrics || (isEs ? 'Sin letra guardada.' : 'No saved lyrics.')}
                    </pre>
                  </div>
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* Similar Tracks List */}
      {trackA && (
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-bold">
                {isEs ? `Similares a "${trackA.name}"` : `Similar to "${trackA.name}"`}
              </h2>
              <p className="text-xs text-[#a3a3a3]">
                {isEs
                  ? 'Activa o desactiva criterios para ajustar las recomendaciones.'
                  : 'Toggle criteria to tune recommendations.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {criteriaLabels.map((c) => {
                const on = criteria[c.id];
                return (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => toggleCriterion(c.id)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition border ${
                      on
                        ? 'bg-[#ff6b00]/15 border-[#ff6b00] text-[#ff8533]'
                        : 'bg-transparent border-white/[0.12] text-[#737373] hover:text-white'
                    }`}
                  >
                    {isEs ? c.es : c.en}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setRequireHarmonic((v) => !v)}
                className={`rounded-full px-3 py-1 text-[11px] font-medium transition border ${
                  requireHarmonic
                    ? 'bg-white text-black border-white'
                    : 'bg-transparent border-white/[0.12] text-[#a3a3a3] hover:text-white'
                }`}
              >
                {isEs ? 'Solo armónicas' : 'Harmonic only'}
              </button>
            </div>
          </div>

          {similarResults.length === 0 ? (
            <div className="bg-[#0c0c0c] border border-white/[0.08] rounded-xl p-6 text-sm text-[#a3a3a3]">
              {isEs
                ? 'No hay otras canciones que cumplan los filtros actuales. Prueba quitar "Solo armónicas" o cambiar el ánimo.'
                : 'No other tracks match the current filters. Try disabling "Harmonic only" or changing the mood filter.'}
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06] border-t border-b border-white/[0.08]">
              {similarResults.slice(0, 20).map((item) => {
                const f = resolveTrackFeatures(item.trackB, getTrackAnalysis(item.trackB.id));
                const isActive = activeLocalTrackId === item.trackB.id;
                return (
                  <div
                    key={item.trackB.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 py-3 px-2 hover:bg-white/[0.03] transition"
                  >
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-mono text-xs font-semibold text-[#ff6b00] tabular-nums w-10 shrink-0">
                          {item.overallScore}%
                        </span>
                        <button
                          type="button"
                          onClick={() => void playLocalTrack(item.trackB)}
                          className={`text-sm font-semibold truncate hover:underline text-left ${
                            isActive ? 'text-[#ff6b00]' : 'text-white'
                          }`}
                        >
                          {item.trackB.name}
                        </button>
                      </div>
                      <div className="text-[11px] text-[#a3a3a3] pl-12 truncate tabular-nums">
                        {item.trackB.artist}
                        {f.album ? ` · ${f.album}` : ''}
                        {f.genre ? ` · ${f.genre}` : ''}
                        {f.bpm ? ` · ${f.bpm} BPM` : ''}
                        {f.camelot ? ` · ${f.camelot}` : ''}
                        {` · ${isEs ? MOOD_MAP[f.mood].labelEs : MOOD_MAP[f.mood].labelEn}`}
                      </div>
                      {(isEs ? item.reasonsEs : item.reasonsEn).length > 0 && (
                        <div className="text-[11px] text-[#737373] pl-12 truncate">
                          {(isEs ? item.reasonsEs : item.reasonsEn).join(' · ')}
                        </div>
                      )}
                    </div>

                    <div className="flex items-center gap-1 pl-12 sm:pl-0 shrink-0">
                      <button
                        type="button"
                        onClick={() => setSelectedBId(item.trackB.id)}
                        className="text-[11px] font-medium text-[#d4d4d4] hover:text-[#ff6b00] px-2.5 py-1 transition"
                      >
                        {isEs ? 'Comparar' : 'Compare'}
                      </button>
                      <button
                        type="button"
                        onClick={() => playNextInQueue(item.trackB)}
                        title={isEs ? 'Sonar siguiente' : 'Play next'}
                        className="p-1.5 text-[#a3a3a3] hover:text-white transition"
                      >
                        <ListPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => addToQueue(item.trackB)}
                        title={isEs ? 'Añadir a cola' : 'Add to queue'}
                        className="p-1.5 text-[#a3a3a3] hover:text-white transition"
                      >
                        <ListMusic className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void toggleLikeLocalTrack(item.trackB.id)}
                        title={isEs ? 'Favorito' : 'Favorite'}
                        className={`p-1.5 transition ${
                          item.trackB.liked ? 'text-[#ff6b00]' : 'text-[#a3a3a3] hover:text-white'
                        }`}
                      >
                        <Heart className={`w-4 h-4 ${item.trackB.liked ? 'fill-current' : ''}`} />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Organized Catalog Explorer */}
      <section className="space-y-4 pt-2">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h2 className="font-display text-lg font-bold">
            {isEs ? 'Catálogo organizado' : 'Organized catalog'}
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 sm:w-64">
              <Search className="w-3.5 h-3.5 text-[#737373] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder={isEs ? 'Buscar género, BPM, letra...' : 'Search genre, BPM, lyrics...'}
                className="w-full rounded-full bg-[#141414] border border-white/[0.1] pl-8 pr-3 py-1.5 text-xs text-white placeholder:text-[#737373] focus:outline-none focus:border-[#ff6b00]"
              />
            </div>

            <select
              value={catalogSort}
              onChange={(e) => setCatalogSort(e.target.value as SortField)}
              aria-label={isEs ? 'Ordenar catálogo' : 'Sort catalog'}
              className="rounded-full bg-[#141414] border border-white/[0.1] px-3 py-1.5 text-xs text-white focus:outline-none focus:border-[#ff6b00]"
            >
              <option value="bpm">BPM</option>
              <option value="camelot">{isEs ? 'Tonalidad (Camelot)' : 'Key (Camelot)'}</option>
              <option value="mood">{isEs ? 'Ánimo' : 'Mood'}</option>
              <option value="genre">{isEs ? 'Género' : 'Genre'}</option>
              <option value="album">{isEs ? 'Álbum' : 'Album'}</option>
              <option value="artist">{isEs ? 'Artista' : 'Artist'}</option>
              <option value="energy">{isEs ? 'Energía' : 'Energy'}</option>
              <option value="rhythm">{isEs ? 'Ritmo' : 'Rhythm'}</option>
              <option value="name">{isEs ? 'Título' : 'Title'}</option>
            </select>
          </div>
        </div>

        <div className="overflow-x-auto border-t border-b border-white/[0.08]">
          <table className="w-full text-left text-xs">
            <thead className="text-[11px] uppercase tracking-wider text-[#737373] border-b border-white/[0.08]">
              <tr>
                <th className="py-2.5 pr-3 font-medium">{isEs ? 'Canción' : 'Track'}</th>
                <th className="py-2.5 px-2 font-medium hidden md:table-cell">{isEs ? 'Álbum' : 'Album'}</th>
                <th className="py-2.5 px-2 font-medium hidden sm:table-cell">{isEs ? 'Género' : 'Genre'}</th>
                <th className="py-2.5 px-2 font-medium text-right">BPM</th>
                <th className="py-2.5 px-2 font-medium">{isEs ? 'Clave' : 'Key'}</th>
                <th className="py-2.5 px-2 font-medium">{isEs ? 'Ánimo' : 'Mood'}</th>
                <th className="py-2.5 px-2 font-medium text-right hidden lg:table-cell">{isEs ? 'Energía' : 'Energy'}</th>
                <th className="py-2.5 pl-2 font-medium text-right">{isEs ? 'Acciones' : 'Actions'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {organizedCatalog.map(({ track, features }) => {
                const isActive = activeLocalTrackId === track.id;
                return (
                  <tr key={track.id} className="hover:bg-white/[0.03] transition">
                    <td className="py-2.5 pr-3 max-w-[240px]">
                      <button
                        type="button"
                        onClick={() => void playLocalTrack(track)}
                        className={`flex items-center gap-2 text-left min-w-0 w-full ${
                          isActive ? 'text-[#ff6b00]' : 'text-white'
                        }`}
                      >
                        {isActive && <Volume2 className="w-3.5 h-3.5 shrink-0" />}
                        <span className="truncate font-medium">{track.name}</span>
                      </button>
                      <div className="text-[11px] text-[#737373] truncate">{track.artist}</div>
                    </td>
                    <td className="py-2.5 px-2 text-[#a3a3a3] truncate max-w-[140px] hidden md:table-cell">
                      {features.album || '–'}
                    </td>
                    <td className="py-2.5 px-2 text-[#a3a3a3] truncate max-w-[120px] hidden sm:table-cell">
                      {features.genre || '–'}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-white">
                      {features.bpm ?? '–'}
                    </td>
                    <td className="py-2.5 px-2 font-mono tabular-nums text-[#d4d4d4]">
                      {features.camelot ? `${features.camelot}` : '–'}
                    </td>
                    <td className="py-2.5 px-2 text-[#d4d4d4]">
                      {isEs ? MOOD_MAP[features.mood].labelEs : MOOD_MAP[features.mood].labelEn}
                    </td>
                    <td className="py-2.5 px-2 text-right font-mono tabular-nums text-[#a3a3a3] hidden lg:table-cell">
                      {features.energy ?? '–'}
                    </td>
                    <td className="py-2.5 pl-2 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedAId(track.id)}
                        className="text-[11px] font-medium text-[#ff6b00] hover:text-[#ff8533] px-1.5"
                      >
                        A
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedBId(track.id)}
                        className="text-[11px] font-medium text-[#d4d4d4] hover:text-white px-1.5"
                      >
                        B
                      </button>
                      <button
                        type="button"
                        onClick={() => playNextInQueue(track)}
                        title={isEs ? 'Sonar siguiente' : 'Play next'}
                        className="text-[#a3a3a3] hover:text-white px-1 align-middle"
                      >
                        <ListPlus className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
};
