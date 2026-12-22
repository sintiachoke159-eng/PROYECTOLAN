import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompareArrows,
  ListEnd,
  ListMusic,
  Play,
  Radio,
  Save,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { audioFxEngine } from '../services/audioFxEngine';
import {
  DEFAULT_COMPARISON_CRITERIA,
  findSimilarTracks,
  getHarmonicLabel,
  MOOD_MAP,
  resolveTrackFeatures,
  type TrackComparisonResult,
} from '../services/musicAnalysis';
import type { LocalAudioTrack, MoodId } from '../types/spotify';

interface LivePlaybackRadarProps {
  variant: 'strip' | 'sidebar' | 'panel';
  className?: string;
}

interface LiveTelemetry {
  hasSignal: boolean;
  low: number;
  mid: number;
  high: number;
  energyPct: number;
  rhythmPct: number;
  liveBpm: number | null;
  beatPulse: boolean;
  liveMood: MoodId;
}

const DEFAULT_TELEMETRY: LiveTelemetry = {
  hasSignal: false,
  low: 0,
  mid: 0,
  high: 0,
  energyPct: 0,
  rhythmPct: 0,
  liveBpm: null,
  beatPulse: false,
  liveMood: 'ritmo',
};

const COMPACT_FACTOR_LABELS: Record<
  string,
  { es: string; en: string }
> = {
  harmony: { es: 'Armonía', en: 'Harmony' },
  bpm: { es: 'BPM', en: 'BPM' },
  genre: { es: 'Género', en: 'Genre' },
  mood: { es: 'Ánimo', en: 'Mood' },
  rhythm: { es: 'Ritmo', en: 'Rhythm' },
  album: { es: 'Álbum', en: 'Album' },
  lyrics: { es: 'Letras', en: 'Lyrics' },
};

function inferLiveAmbience(
  baseMood: MoodId,
  energyPct: number,
  low: number,
  high: number,
  hasSignal: boolean
): MoodId {
  if (!hasSignal || energyPct < 8) return baseMood;
  if (energyPct >= 72 && low >= 0.48) return 'fiesta';
  if (energyPct >= 48 && high >= 0.34) return 'alegre';
  if (energyPct >= 42) return 'ritmo';
  if (baseMood === 'triste' && energyPct < 38) return 'triste';
  return 'chill';
}

function estimateBpmFromTimestamps(timestamps: number[]): number | null {
  if (timestamps.length < 4) return null;
  const intervals: number[] = [];
  for (let i = 1; i < timestamps.length; i += 1) {
    const dt = timestamps[i] - timestamps[i - 1];
    if (dt >= 300 && dt <= 950) {
      intervals.push(dt);
    }
  }
  if (intervals.length < 3) return null;
  intervals.sort((a, b) => a - b);
  const median = intervals[Math.floor(intervals.length / 2)];
  const bpm = Math.round(60000 / median);
  return bpm >= 65 && bpm <= 185 ? bpm : null;
}

function factorColorClass(score: number | null): string {
  if (score === null) return 'text-[#8c929d] bg-white/[0.04] border-white/[0.06]';
  if (score >= 80) return 'text-[#34d399] bg-[#34d399]/10 border-[#34d399]/25';
  if (score >= 60) return 'text-[#fbbf24] bg-[#fbbf24]/10 border-[#fbbf24]/25';
  return 'text-[#f87171] bg-[#f87171]/10 border-[#f87171]/25';
}

/**
 * Monitors all active playback in real time via Web Audio (low/mid/high energy,
 * beat transients, live BPM & ambience) and surfaces similar tracks comparing
 * genre, album, BPM, Camelot key, harmony, rhythm, mood, and lyrics.
 */
export const LivePlaybackRadar: React.FC<LivePlaybackRadarProps> = ({
  variant,
  className = '',
}) => {
  const { prefs, navigate, notify } = useAuth();
  const isEs = prefs.language === 'es';
  const collapsed = prefs.sidebarCollapsed;

  const {
    localTracks,
    activeLocalTrackId,
    isPlaying,
    analysisVersion,
    getTrackAnalysis,
    playLocalTrack,
    playNextInQueue,
    saveNamedLocalPlaylist,
  } = usePlayer();

  const [telemetry, setTelemetry] = useState<LiveTelemetry>(DEFAULT_TELEMETRY);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [listExpanded, setListExpanded] = useState(true);
  const [savingList, setSavingList] = useState(false);
  const [builtList, setBuiltList] = useState<
    Array<{
      trackId: string;
      name: string;
      artist: string;
      bpm: number | null;
      camelot: string | null;
      energyPct: number;
      rhythmPct: number;
      mood: MoodId;
      analyzed: boolean;
      addedAt: string;
    }>
  >(() => {
    if (typeof window === 'undefined') return [];
    try {
      const raw = window.localStorage.getItem('drck_live_built_list_v1');
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(0, 50) : [];
    } catch {
      return [];
    }
  });
  const beatTimesRef = useRef<number[]>([]);
  const lastBeatAtRef = useRef(0);

  const activeTrack: LocalAudioTrack | null = useMemo(() => {
    if (activeLocalTrackId) {
      const found = localTracks.find((t) => t.id === activeLocalTrackId);
      if (found) return found;
    }
    return null;
  }, [activeLocalTrackId, localTracks]);

  const activeFeatures = useMemo(() => {
    void analysisVersion;
    if (!activeTrack) return null;
    return resolveTrackFeatures(activeTrack, getTrackAnalysis(activeTrack.id));
  }, [activeTrack, analysisVersion, getTrackAnalysis]);

  const baseMood: MoodId = activeFeatures?.mood || 'ritmo';

  // Reset live beat buffer whenever the active song changes
  useEffect(() => {
    beatTimesRef.current = [];
    lastBeatAtRef.current = 0;
  }, [activeLocalTrackId]);

  // Persist auto-built analyzed listening list in localStorage (debounced to avoid thrashing)
  useEffect(() => {
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem('drck_live_built_list_v1', JSON.stringify(builtList.slice(0, 50)));
      } catch {
        // ignore storage quota errors
      }
    }, 500);
    return () => window.clearTimeout(timer);
  }, [builtList]);

  // Automatically add & enrich the currently played song with its live/cached analysis
  useEffect(() => {
    if (!activeTrack) return;
    const analysis = getTrackAnalysis(activeTrack.id);
    const feat = resolveTrackFeatures(activeTrack, analysis);
    const isAnalyzed = Boolean(analysis?.analyzed || activeTrack.bpm || activeTrack.camelot);
    const bpmVal =
      typeof feat.bpm === 'number'
        ? Math.round(feat.bpm)
        : telemetry.liveBpm ?? null;
    const camelotVal = feat.camelot || feat.musicalKey || null;
    const analyzedEnergy =
      typeof feat.energy === 'number' && feat.energy > 0 ? Math.round(feat.energy) : 0;
    const analyzedRhythm =
      typeof feat.rhythmScore === 'number' && feat.rhythmScore > 0
        ? Math.round(feat.rhythmScore)
        : 0;
    const energyVal =
      analyzedEnergy > 0
        ? analyzedEnergy
        : telemetry.hasSignal && telemetry.energyPct > 0
          ? telemetry.energyPct
          : 0;
    const rhythmVal =
      analyzedRhythm > 0
        ? analyzedRhythm
        : telemetry.hasSignal && telemetry.rhythmPct > 0
          ? telemetry.rhythmPct
          : 0;
    const moodVal: MoodId =
      isAnalyzed && feat.mood ? feat.mood : telemetry.hasSignal ? telemetry.liveMood : feat.mood;

    setBuiltList((prev) => {
      const idx = prev.findIndex((item) => item.trackId === activeTrack.id);
      if (idx === -1) {
        const entry = {
          trackId: activeTrack.id,
          name: activeTrack.name,
          artist: activeTrack.artist || (isEs ? 'Archivo local' : 'Local file'),
          bpm: bpmVal,
          camelot: camelotVal,
          energyPct: energyVal,
          rhythmPct: rhythmVal,
          mood: moodVal,
          analyzed: isAnalyzed,
          addedAt: new Date().toISOString(),
        };
        return [...prev, entry].slice(-50);
      }
      const existing = prev[idx];
      const nextBpm = bpmVal ?? existing.bpm;
      const nextCamelot = camelotVal ?? existing.camelot;
      const shouldUpdateEnergy =
        analyzedEnergy > 0
          ? analyzedEnergy !== existing.energyPct
          : existing.energyPct === 0 && energyVal > 0;
      const shouldUpdateRhythm =
        analyzedRhythm > 0
          ? analyzedRhythm !== existing.rhythmPct
          : existing.rhythmPct === 0 && rhythmVal > 0;
      const nextEnergy = shouldUpdateEnergy ? energyVal : existing.energyPct;
      const nextRhythm = shouldUpdateRhythm ? rhythmVal : existing.rhythmPct;
      const nextAnalyzed = existing.analyzed || isAnalyzed;
      if (
        existing.bpm === nextBpm &&
        existing.camelot === nextCamelot &&
        existing.energyPct === nextEnergy &&
        existing.rhythmPct === nextRhythm &&
        existing.mood === moodVal &&
        existing.analyzed === nextAnalyzed
      ) {
        return prev;
      }
      const copy = [...prev];
      copy[idx] = {
        ...existing,
        name: activeTrack.name,
        artist: activeTrack.artist || existing.artist,
        bpm: nextBpm,
        camelot: nextCamelot,
        energyPct: nextEnergy,
        rhythmPct: nextRhythm,
        mood: moodVal,
        analyzed: nextAnalyzed,
      };
      return copy;
    });
  }, [
    activeTrack,
    analysisVersion,
    getTrackAnalysis,
    isEs,
    telemetry.energyPct,
    telemetry.hasSignal,
    telemetry.liveBpm,
    telemetry.liveMood,
    telemetry.rhythmPct,
  ]);

  const handleSaveBuiltListAsPlaylist = async () => {
    const validIds = builtList
      .map((item) => item.trackId)
      .filter((id) => localTracks.some((t) => t.id === id));
    if (validIds.length === 0) {
      notify(
        isEs
          ? 'No hay canciones disponibles en tu biblioteca para guardar.'
          : 'No available library tracks to save.',
        'warning'
      );
      return;
    }
    setSavingList(true);
    try {
      const dateLabel = new Date().toLocaleDateString(isEs ? 'es-ES' : 'en-US', {
        day: '2-digit',
        month: 'short',
      });
      const plName = isEs ? `Lista en vivo (${dateLabel})` : `Live list (${dateLabel})`;
      await saveNamedLocalPlaylist(
        plName,
        isEs
          ? `Armada automáticamente al escuchar (${validIds.length} pistas analizadas).`
          : `Auto-built while listening (${validIds.length} analyzed tracks).`,
        validIds
      );
    } finally {
      setSavingList(false);
    }
  };

  // Real-time Web Audio listener (runs only while actively playing)
  useEffect(() => {
    if (!isPlaying || !activeTrack) {
      setTelemetry((prev) =>
        prev.hasSignal || prev.beatPulse ? { ...DEFAULT_TELEMETRY, liveMood: baseMood } : prev
      );
      return;
    }

    let rafId = 0;
    let isDisposed = false;
    let sLow = 0;
    let sMid = 0;
    let sHigh = 0;
    let sRhythm = 0;
    let lastEmit = 0;
    let pulseUntil = 0;

    const tick = (now: number) => {
      rafId = 0;
      if (isDisposed || document.hidden) return;
      const hasSignal = audioFxEngine.hasActiveSignal();
      if (hasSignal) {
        const levels = audioFxEngine.readBandLevels();
        sLow = sLow * 0.72 + levels.low * 0.28;
        sMid = sMid * 0.74 + levels.mid * 0.26;
        sHigh = sHigh * 0.74 + levels.high * 0.26;
        const instantRhythm = Math.min(1, levels.low * 0.65 + levels.mid * 0.25 + levels.peak * 0.2);
        sRhythm = sRhythm * 0.8 + instantRhythm * 0.2;

        if (levels.transient && now - lastBeatAtRef.current > 290) {
          lastBeatAtRef.current = now;
          pulseUntil = now + 150;
          const next = beatTimesRef.current;
          next.push(now);
          if (next.length > 14) next.shift();
        }
      } else {
        sLow *= 0.85;
        sMid *= 0.85;
        sHigh *= 0.85;
        sRhythm *= 0.85;
      }

      if (now - lastEmit >= 115) {
        lastEmit = now;
        const energyPct = Math.round(
          Math.max(0, Math.min(100, (sLow * 0.45 + sMid * 0.35 + sHigh * 0.2) * 145))
        );
        const rhythmPct = Math.round(Math.max(0, Math.min(100, sRhythm * 135)));
        const liveBpm = estimateBpmFromTimestamps(beatTimesRef.current);
        const liveMood = inferLiveAmbience(baseMood, energyPct, sLow, sHigh, hasSignal);

        setTelemetry({
          hasSignal,
          low: sLow,
          mid: sMid,
          high: sHigh,
          energyPct,
          rhythmPct,
          liveBpm,
          beatPulse: now < pulseUntil,
          liveMood,
        });
      }

      if (!isDisposed && !document.hidden) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
      } else if (!isDisposed && !rafId) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    if (!document.hidden) {
      rafId = window.requestAnimationFrame(tick);
    }
    return () => {
      isDisposed = true;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [activeTrack, baseMood, isPlaying]);

  // Rank similar tracks comparing all 8 criteria + nudge by live vibe when active
  const matches: TrackComparisonResult[] = useMemo(() => {
    void analysisVersion;
    const anchor = activeTrack || localTracks[0];
    if (!anchor || localTracks.length < 2) return [];
    const limit = variant === 'sidebar' ? 3 : variant === 'strip' ? 1 : 6;
    const raw = findSimilarTracks(anchor, localTracks, {
      getAnalysis: getTrackAnalysis,
      criteria: DEFAULT_COMPARISON_CRITERIA,
      limit: Math.max(limit, 8),
    });

    if (!telemetry.hasSignal) return raw.slice(0, limit);

    // Subtle real-time re-ranking so tracks matching live ambience & energy float up
    const boosted = raw.map((item) => {
      const featB = resolveTrackFeatures(item.trackB, getTrackAnalysis(item.trackB.id));
      let liveBonus = 0;
      if (featB.mood === telemetry.liveMood) liveBonus += 3;
      if (featB.energy !== null && Math.abs(featB.energy - telemetry.energyPct) <= 18) {
        liveBonus += 2;
      }
      if (
        telemetry.liveBpm !== null &&
        featB.bpm !== null &&
        Math.abs(featB.bpm - telemetry.liveBpm) <= 6
      ) {
        liveBonus += 2;
      }
      return { item, rank: item.overallScore + liveBonus };
    });

    boosted.sort((a, b) => b.rank - a.rank);
    return boosted.slice(0, limit).map((b) => b.item);
  }, [
    activeTrack,
    analysisVersion,
    getTrackAnalysis,
    localTracks,
    telemetry.energyPct,
    telemetry.hasSignal,
    telemetry.liveBpm,
    telemetry.liveMood,
    variant,
  ]);

  const effectiveBpm =
    telemetry.liveBpm ??
    (typeof activeFeatures?.bpm === 'number' ? Math.round(activeFeatures.bpm) : null);
  const effectiveEnergy =
    telemetry.hasSignal && telemetry.energyPct > 0
      ? telemetry.energyPct
      : typeof activeFeatures?.energy === 'number'
      ? Math.round(activeFeatures.energy)
      : 0;
  const effectiveRhythm =
    telemetry.hasSignal && telemetry.rhythmPct > 0
      ? telemetry.rhythmPct
      : typeof activeFeatures?.rhythmScore === 'number'
      ? Math.round(activeFeatures.rhythmScore)
      : 0;
  const moodDef = MOOD_MAP[telemetry.hasSignal ? telemetry.liveMood : baseMood];
  const anchorTrack = activeTrack || localTracks[0] || null;
  const topMatch = matches[0] || null;

  const openFullCompare = (compareId?: string) => {
    if (!anchorTrack) {
      navigate({ name: 'analyze' });
      return;
    }
    navigate({
      name: 'analyze',
      trackId: anchorTrack.id,
      compareId: compareId || topMatch?.trackB.id,
    });
  };

  // --- SIDEBAR COMPACT LIVE RADAR ---
  if (variant === 'sidebar') {
    if (localTracks.length === 0) return null;

    if (collapsed) {
      return (
        <button
          type="button"
          onClick={() => openFullCompare()}
          title={
            isEs
              ? 'Radar en tiempo real y similares'
              : 'Live playback radar & similar'
          }
          aria-label={isEs ? 'Radar en tiempo real' : 'Live playback radar'}
          className={`mt-2 w-10 h-10 mx-auto rounded-lg border flex items-center justify-center shrink-0 transition-colors ${
            isPlaying && telemetry.hasSignal
              ? 'border-[#ff6b00]/60 bg-[#ff6b00]/15 text-[#ff6b00]'
              : 'border-white/[0.08] bg-white/[0.04] text-[#c4c4c4] hover:text-white'
          } ${className}`}
        >
          <Radio
            className={`w-4 h-4 ${isPlaying && telemetry.beatPulse ? 'scale-110' : ''} transition-transform`}
          />
        </button>
      );
    }

    return (
      <div
        className={`mt-2 pt-2.5 border-t border-white/[0.08] shrink-0 space-y-2 min-w-0 ${className}`}
      >
        <div className="flex items-center justify-between gap-1.5 px-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span
              className={`w-2 h-2 rounded-full shrink-0 transition-transform ${
                isPlaying
                  ? telemetry.beatPulse
                    ? 'bg-[#ff6b00] scale-125 shadow-[0_0_8px_#ff6b00]'
                    : 'bg-[#34d399]'
                  : 'bg-[#6b7280]'
              }`}
              aria-hidden="true"
            />
            <span className="text-[10px] font-bold uppercase tracking-wider text-[#d4d4d8] truncate">
              {isPlaying
                ? isEs
                  ? 'Escucha en vivo'
                  : 'Live listening'
                : isEs
                ? 'Radar similar'
                : 'Similar radar'}
            </span>
          </div>
          <button
            type="button"
            onClick={() => openFullCompare()}
            className="text-[10px] font-semibold text-[#ff9142] hover:text-[#ffb070] shrink-0"
          >
            {isEs ? 'Comparar' : 'Compare'}
          </button>
        </div>

        {/* Live Telemetry: BPM / Energy / Rhythm / Ambience */}
        <div className="rounded-lg bg-[#0d0e13] border border-white/[0.07] p-2 space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-[11px]">
            <span className="font-semibold text-white truncate">
              {activeTrack
                ? activeTrack.name
                : isEs
                ? 'Esperando reproducción'
                : 'Waiting for playback'}
            </span>
            {activeFeatures?.camelot && (
              <span className="font-mono-tabular text-[10px] font-bold text-[#ff9142] shrink-0">
                {activeFeatures.camelot}
              </span>
            )}
          </div>

          <div className="grid grid-cols-3 gap-1 text-[10px] font-mono-tabular text-[#c8ccd4]">
            <div className="rounded bg-white/[0.04] px-1.5 py-0.5 text-center">
              <span className="block text-[9px] text-[#8f95a0]">BPM</span>
              <span className="text-white font-semibold">{effectiveBpm ?? '—'}</span>
            </div>
            <div className="rounded bg-white/[0.04] px-1.5 py-0.5 text-center">
              <span className="block text-[9px] text-[#8f95a0]">
                {isEs ? 'Energía' : 'Energy'}
              </span>
              <span className="text-white font-semibold">{effectiveEnergy}%</span>
            </div>
            <div className="rounded bg-white/[0.04] px-1.5 py-0.5 text-center">
              <span className="block text-[9px] text-[#8f95a0]">
                {isEs ? 'Ambiente' : 'Vibe'}
              </span>
              <span className="text-[#ff9142] font-semibold truncate block">
                {isEs ? moodDef.shortEs : moodDef.shortEn}
              </span>
            </div>
          </div>

          {/* Real-time 3-band spectral energy mini meters */}
          <div className="grid grid-cols-3 gap-1 h-1.5" aria-hidden="true">
            <div className="rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-[#ff6b00] transition-[width] duration-100"
                style={{ width: `${Math.round(Math.min(100, telemetry.low * 135))}%` }}
              />
            </div>
            <div className="rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-[#fbbf24] transition-[width] duration-100"
                style={{ width: `${Math.round(Math.min(100, telemetry.mid * 135))}%` }}
              />
            </div>
            <div className="rounded-full bg-white/[0.06] overflow-hidden">
              <div
                className="h-full bg-[#38bdf8] transition-[width] duration-100"
                style={{ width: `${Math.round(Math.min(100, telemetry.high * 155))}%` }}
              />
            </div>
          </div>
        </div>

        {/* Top Live Similar Tracks */}
        {matches.length > 0 && (
          <div className="space-y-1">
            {matches.map((m) => {
              const fb = resolveTrackFeatures(m.trackB, getTrackAnalysis(m.trackB.id));
              return (
                <div
                  key={m.trackB.id}
                  className="group rounded-md bg-white/[0.03] hover:bg-white/[0.08] px-2 py-1 flex items-center gap-1.5 min-w-0 transition-colors"
                >
                  <button
                    type="button"
                    onClick={() => void playLocalTrack(m.trackB)}
                    aria-label={`${isEs ? 'Reproducir' : 'Play'} ${m.trackB.name}`}
                    className="w-5 h-5 rounded-full bg-[#ff6b00]/20 hover:bg-[#ff6b00] text-[#ff9142] hover:text-black flex items-center justify-center shrink-0 transition-colors"
                  >
                    <Play className="w-2.5 h-2.5 fill-current ml-0.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => openFullCompare(m.trackB.id)}
                    className="flex-1 min-w-0 text-left"
                    title={`${m.trackB.name} · ${m.overallScore}% ${
                      isEs ? 'compatible' : 'match'
                    }`}
                  >
                    <div className="text-[11px] font-medium text-[#e5e7eb] truncate leading-tight">
                      {m.trackB.name}
                    </div>
                    <div className="text-[10px] text-[#9ca3af] font-mono-tabular truncate">
                      {fb.bpm ? `${Math.round(fb.bpm)} BPM` : '—'}
                      {fb.camelot ? ` · ${fb.camelot}` : ''}
                    </div>
                  </button>
                  <span className="text-[10px] font-mono-tabular font-bold text-[#34d399] shrink-0">
                    {m.overallScore}%
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  // --- DOWNLOADS EMPTY-BASE HORIZONTAL STRIP + AUTO-BUILT ANALYZED LIST ---
  if (variant === 'strip') {
    return (
      <div
        className={`rounded-xl bg-[#0d0d0d] border border-white/[0.06] overflow-hidden ${className}`}
      >
        <div className="px-4 py-3 min-h-[58px] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 transition-all ${
                isPlaying
                  ? telemetry.beatPulse
                    ? 'bg-[#ff6b00] text-black scale-105 shadow-[0_0_12px_rgba(255,107,0,0.6)]'
                    : 'bg-[#ff6b00]/20 text-[#ff9142]'
                  : 'bg-white/[0.06] text-[#9ca3af]'
              }`}
            >
              <Activity className="w-4 h-4" />
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-semibold text-white truncate max-w-[260px]">
                  {activeTrack
                    ? activeTrack.name
                    : isEs
                    ? 'Monitor en tiempo real listo'
                    : 'Live playback monitor ready'}
                </span>
                {isPlaying && (
                  <span className="text-[10px] font-semibold text-[#34d399]">
                    {isEs ? 'EN VIVO' : 'LIVE'}
                  </span>
                )}
                {effectiveBpm !== null && (
                  <span className="text-[11px] font-mono-tabular text-[#ff9142] font-semibold">
                    {effectiveBpm} BPM
                  </span>
                )}
                {activeFeatures?.camelot && (
                  <span className="text-[11px] font-mono-tabular text-[#38bdf8] font-semibold">
                    {activeFeatures.camelot}
                  </span>
                )}
                <span className="text-[11px] text-[#c4c4c4]">
                  {isEs ? moodDef.labelEs : moodDef.labelEn} ·{' '}
                  {isEs ? 'Energía' : 'Energy'} {effectiveEnergy}% ·{' '}
                  {isEs ? 'Ritmo' : 'Rhythm'} {effectiveRhythm}%
                </span>
              </div>
              <div className="text-[11px] text-[#9ca3af] truncate">
                {topMatch
                  ? `${isEs ? 'Similar:' : 'Similar:'} ${topMatch.trackB.name} (${topMatch.overallScore}%) · ${getHarmonicLabel(
                      topMatch.harmonicRelation,
                      isEs ? 'es' : 'en'
                    )}`
                  : isEs
                  ? 'Al escuchar canciones se analizan y se va armando la lista automáticamente.'
                  : 'As you listen, tracks are analyzed and automatically added to your list.'}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {builtList.length > 0 && (
              <button
                type="button"
                onClick={() => setListExpanded((v) => !v)}
                className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
              >
                <ListMusic className="w-3.5 h-3.5 text-[#34d399]" />
                <span>
                  {isEs ? `Lista (${builtList.length})` : `List (${builtList.length})`}
                </span>
                {listExpanded ? (
                  <ChevronUp className="w-3 h-3 text-[#9ca3af]" />
                ) : (
                  <ChevronDown className="w-3 h-3 text-[#9ca3af]" />
                )}
              </button>
            )}
            {topMatch && (
              <>
                <button
                  type="button"
                  onClick={() => void playNextInQueue(topMatch.trackB)}
                  title={isEs ? 'Poner similar como siguiente' : 'Play similar next'}
                  className="h-8 px-3 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5 transition-colors"
                >
                  <ListEnd className="w-3.5 h-3.5 text-[#ff9142]" />
                  <span className="hidden sm:inline">{isEs ? 'Siguiente' : 'Next'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void playLocalTrack(topMatch.trackB)}
                  className="h-8 px-3 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff9142] hover:text-black text-xs font-semibold flex items-center gap-1.5 transition-colors"
                >
                  <Play className="w-3 h-3 fill-current" />
                  <span className="hidden sm:inline">
                    {isEs ? 'Escuchar similar' : 'Play match'}
                  </span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => openFullCompare()}
              className="h-8 px-3.5 rounded-full bg-white hover:bg-[#ff6b00] text-black text-xs font-bold flex items-center gap-1.5 transition-colors"
            >
              <GitCompareArrows className="w-3.5 h-3.5" />
              <span>{isEs ? 'Comparar' : 'Compare'}</span>
            </button>
          </div>
        </div>

        {/* Auto-building live analyzed listening list */}
        {builtList.length > 0 && listExpanded && (
          <div className="border-t border-white/[0.06] bg-[#09090d] px-4 py-2.5 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-semibold text-[#d4d4d8]">
                {isEs
                  ? `Lista armada en vivo · ${builtList.filter((i) => i.analyzed).length} / ${builtList.length} analizadas`
                  : `Live built list · ${builtList.filter((i) => i.analyzed).length} / ${builtList.length} analyzed`}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={savingList}
                  onClick={() => void handleSaveBuiltListAsPlaylist()}
                  className="h-7 px-2.5 rounded-full bg-[#ff6b00]/15 hover:bg-[#ff6b00] text-[#ff9d52] hover:text-black text-[11px] font-bold flex items-center gap-1 transition-colors disabled:opacity-45"
                >
                  <Save className="w-3 h-3" />
                  <span>{isEs ? 'Guardar playlist' : 'Save playlist'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setBuiltList([])}
                  title={isEs ? 'Limpiar lista armada' : 'Clear live list'}
                  className="h-7 px-2 rounded-full bg-white/[0.05] hover:bg-red-500/20 text-[#9ca3af] hover:text-red-300 text-[11px] flex items-center gap-1 transition-colors"
                >
                  <Trash2 className="w-3 h-3" />
                  <span>{isEs ? 'Limpiar' : 'Clear'}</span>
                </button>
              </div>
            </div>

            <div className="max-h-[210px] overflow-y-auto divide-y divide-white/[0.05] rounded-lg border border-white/[0.06] bg-[#0c0d12]">
              {builtList.map((entry, idx) => {
                const trackObj = localTracks.find((t) => t.id === entry.trackId);
                const isCurrent = activeLocalTrackId === entry.trackId;
                const entryMood = MOOD_MAP[entry.mood] || MOOD_MAP.ritmo;
                return (
                  <div
                    key={entry.trackId}
                    className={`px-3 py-1.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-[11px] transition-colors ${
                      isCurrent ? 'bg-[#ff6b00]/12' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={!trackObj}
                      onClick={() => trackObj && void playLocalTrack(trackObj)}
                      className="flex items-center gap-2 min-w-0 flex-1 text-left disabled:opacity-60"
                    >
                      <span className="font-mono-tabular text-[10px] text-[#7f858f] w-5 shrink-0">
                        {idx + 1}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div
                          className={`truncate font-medium ${
                            isCurrent ? 'text-[#ff9142] font-semibold' : 'text-white'
                          }`}
                        >
                          {entry.name}
                        </div>
                        <div className="truncate text-[10px] text-[#8f959f]">{entry.artist}</div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 font-mono-tabular text-[10.5px] shrink-0">
                      <span className="text-[#ff9142] font-semibold w-14 text-right">
                        {entry.bpm ? `${entry.bpm} BPM` : '— BPM'}
                      </span>
                      <span className="text-[#38bdf8] font-semibold w-10 text-center">
                        {entry.camelot || '—'}
                      </span>
                      <span className="text-[#d4d4d8] w-9 text-right">
                        {entry.energyPct}%
                      </span>
                      <span className="hidden md:inline text-[#a6acb8] w-16 truncate text-right">
                        {isEs ? entryMood.shortEs : entryMood.shortEn}
                      </span>
                      {entry.analyzed ? (
                        <CheckCircle2
                          className="w-3.5 h-3.5 text-[#34d399] shrink-0"
                          aria-label={isEs ? 'Analizada y guardada' : 'Analyzed & saved'}
                        />
                      ) : (
                        <span className="w-2 h-2 rounded-full bg-[#ff6b00] animate-pulse shrink-0" />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    );
  }

  // --- FULL REAL-TIME PANEL (AnalyzePage / Main Workspace) ---
  return (
    <section
      className={`rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4 sm:p-5 space-y-4 ${className}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-transform ${
              isPlaying && telemetry.beatPulse
                ? 'bg-[#ff6b00] text-black scale-105'
                : 'bg-[#ff6b00]/15 text-[#ff6b00]'
            }`}
          >
            <Sparkles className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="font-display text-sm sm:text-base font-bold text-white flex items-center gap-2 truncate">
              <span>
                {isEs
                  ? 'Monitor en tiempo real y similares'
                  : 'Real-time playback monitor & similar'}
              </span>
              {isPlaying && (
                <span className="text-[10px] font-mono-tabular text-[#34d399] font-bold">
                  ● {isEs ? 'ESCUCHANDO' : 'LISTENING'}
                </span>
              )}
            </h2>
            <p className="text-[11px] text-[#b4b8c2] truncate">
              {activeTrack
                ? `${activeTrack.name} · ${activeTrack.artist || (isEs ? 'Archivo local' : 'Local file')}`
                : isEs
                ? 'Compara género, álbum, BPM, tonalidad Camelot, armonía, ritmo, ánimo y letras.'
                : 'Compares genre, album, BPM, Camelot key, harmony, rhythm, mood, and lyrics.'}
            </p>
          </div>
        </div>

        {/* Live Telemetry Gauges */}
        <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono-tabular">
          <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-white">
            BPM <strong className="text-[#ff9142]">{effectiveBpm ?? '—'}</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-white">
            {isEs ? 'Energía' : 'Energy'}{' '}
            <strong className="text-[#fbbf24]">{effectiveEnergy}%</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-white">
            {isEs ? 'Ritmo' : 'Rhythm'}{' '}
            <strong className="text-[#38bdf8]">{effectiveRhythm}%</strong>
          </span>
          <span className="px-2.5 py-1 rounded-lg bg-white/[0.05] border border-white/[0.08] text-white">
            {isEs ? 'Ambiente' : 'Ambience'}{' '}
            <strong className="text-[#34d399]">
              {isEs ? moodDef.shortEs : moodDef.shortEn}
            </strong>
          </span>
        </div>
      </div>

      {/* Live 3-band energy bar */}
      <div className="grid grid-cols-3 gap-2">
        {[
          {
            label: isEs ? 'Graves / Pulso' : 'Low / Pulse',
            val: telemetry.low,
            color: 'bg-[#ff6b00]',
          },
          {
            label: isEs ? 'Medios / Voz' : 'Mid / Vocal',
            val: telemetry.mid,
            color: 'bg-[#fbbf24]',
          },
          {
            label: isEs ? 'Agudos / Brillo' : 'High / Air',
            val: telemetry.high,
            color: 'bg-[#38bdf8]',
          },
        ].map((band) => (
          <div key={band.label} className="space-y-1">
            <div className="flex justify-between text-[10px] text-[#a6acb8]">
              <span>{band.label}</span>
              <span className="font-mono-tabular">
                {Math.round(Math.min(100, band.val * 135))}%
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-white/[0.07] overflow-hidden">
              <div
                className={`h-full rounded-full transition-[width] duration-100 ${band.color}`}
                style={{ width: `${Math.round(Math.min(100, band.val * 135))}%` }}
              />
            </div>
          </div>
        ))}
      </div>

      {/* Matched tracks with full 8-factor comparison */}
      {matches.length === 0 ? (
        <div className="text-xs text-[#a6acb8] py-2">
          {isEs
            ? 'Sube al menos 2 canciones locales para mostrar comparaciones en tiempo real.'
            : 'Upload at least 2 local tracks to display real-time comparisons.'}
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2.5">
          {matches.map((m) => {
            const isExpanded = expandedId === m.trackB.id;
            const fb = resolveTrackFeatures(m.trackB, getTrackAnalysis(m.trackB.id));
            return (
              <div
                key={m.trackB.id}
                className="rounded-xl bg-[#121319] border border-white/[0.07] p-3 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white truncate">
                      {m.trackB.name}
                    </div>
                    <div className="text-[11px] text-[#9fa5b2] truncate">
                      {m.trackB.artist || (isEs ? 'Archivo local' : 'Local file')} ·{' '}
                      <span className="font-mono-tabular">
                        {fb.bpm ? `${Math.round(fb.bpm)} BPM` : '—'}
                      </span>
                      {fb.camelot ? ` · ${fb.camelot}` : ''}
                    </div>
                  </div>
                  <span className="text-xs font-mono-tabular font-extrabold text-[#34d399] shrink-0">
                    {m.overallScore}%
                  </span>
                </div>

                {/* All comparison dimensions */}
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-1">
                  {m.factors.map((f) => {
                    const label = COMPACT_FACTOR_LABELS[f.id]
                      ? isEs
                        ? COMPACT_FACTOR_LABELS[f.id].es
                        : COMPACT_FACTOR_LABELS[f.id].en
                      : isEs
                      ? f.labelEs
                      : f.labelEn;
                    return (
                      <div
                        key={f.id}
                        title={isEs ? f.detailEs : f.detailEn}
                        className={`rounded border px-1.5 py-0.5 text-[10px] flex items-center justify-between gap-1 ${factorColorClass(
                          f.score
                        )}`}
                      >
                        <span className="truncate">{label}</span>
                        <span className="font-mono-tabular font-bold shrink-0">
                          {f.score !== null ? `${f.score}%` : '—'}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {isExpanded && (
                  <div className="text-[10px] text-[#c4c8d2] space-y-0.5 pt-1 border-t border-white/[0.06]">
                    {m.factors.map((f) => (
                      <div key={f.id} className="truncate">
                        <strong className="text-white">
                          {isEs ? f.labelEs : f.labelEn}:
                        </strong>{' '}
                        {isEs ? f.detailEs : f.detailEn}
                      </div>
                    ))}
                  </div>
                )}

                <div className="flex items-center justify-between gap-1.5 pt-1">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => void playLocalTrack(m.trackB)}
                      className="h-7 px-2.5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-[11px] font-bold flex items-center gap-1 transition-colors"
                    >
                      <Play className="w-3 h-3 fill-current" />
                      <span>{isEs ? 'Oír' : 'Play'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void playNextInQueue(m.trackB)}
                      className="h-7 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.15] text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
                      title={isEs ? 'Sonar siguiente' : 'Play next'}
                    >
                      <ListEnd className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openFullCompare(m.trackB.id)}
                      className="h-7 px-2 rounded-full bg-white/[0.07] hover:bg-white/[0.15] text-white text-[11px] font-semibold flex items-center gap-1 transition-colors"
                      title={isEs ? 'Abrir comparación A/B' : 'Open A/B comparison'}
                    >
                      <GitCompareArrows className="w-3 h-3" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : m.trackB.id)}
                    className="h-7 px-2 rounded-full text-[10px] text-[#a6acb8] hover:text-white flex items-center gap-0.5"
                  >
                    <span>{isEs ? 'Detalles' : 'Details'}</span>
                    {isExpanded ? (
                      <ChevronUp className="w-3 h-3" />
                    ) : (
                      <ChevronDown className="w-3 h-3" />
                    )}
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
