import type { LocalAudioTrack } from '../types/spotify';
import { encodeWavBytesFromChannels } from './audioDspMath';
import { runWavEncodingInWorker } from './audioWorkerClient';
import { getLocalAudioBlob } from './localAudioStore';
import { audioFxEngine, buildReverbImpulse, computeCrossfaderGains } from './audioFxEngine';
import { EQ_BANDS } from './audioFxPresets';
import {
  computeAutoNormalizeGain,
  extractDeckFxFromMaster,
  getTrackEdit,
  smoothFadeGain,
  type AutomixFxState,
  type DeckFxState,
  type DeckId,
  type TrackEdit,
} from './automixEditState';
import { getCachedWaveform } from './waveformExtractor';

export type WavBitDepth = 16 | 24 | 32;
export type WavSampleRate = 44100 | 48000;

export interface WavExportOptions {
  tracks: LocalAudioTrack[];
  edits: Record<string, TrackEdit>;
  crossfadeSeconds: number;
  fx: AutomixFxState;
  deckFx?: { A: DeckFxState; B: DeckFxState };
  crossfaderPosition?: number;
  maxMinutes?: number;
  bitDepth?: WavBitDepth;
  sampleRate?: WavSampleRate;
  onProgress?: (pct: number, label: string) => void;
  signal?: AbortSignal;
}

export interface WavExportResult {
  blob: Blob;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitDepth: WavBitDepth;
  peakDb: number;
  clippedSamples: number;
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

export interface WavMemoryEstimate {
  cappedDurationSec: number;
  float32Mb: number;
  wavMb: number;
  totalEstimatedMb: number;
  isLongMix: boolean;
  exceedsSafeMemory: boolean;
}

export interface TimeRange {
  startSec: number;
  endSec: number;
}

/**
 * Clamp fade-in and fade-out durations so they never overlap on the same GainNode
 * (strict Web Audio implementations throw if two curves or value events share a timestamp).
 */
export function clampFadeWindow(
  startSec: number,
  endSec: number,
  fadeIn: number,
  fadeOut: number
): { safeFadeIn: number; safeFadeOut: number; outStart: number; outDur: number } {
  const clipDur = Math.max(0.1, endSec - startSec);
  const gapSec = 0.004;
  const maxSingle = Math.max(0, clipDur * 0.49);
  const safeFadeIn = Math.max(0, Math.min(fadeIn, maxSingle));
  const rawFadeOut = Math.max(0, Math.min(fadeOut, maxSingle));
  const outStart = Math.max(startSec + (safeFadeIn > 0.05 ? safeFadeIn + gapSec : 0), endSec - rawFadeOut);
  const outDur = Math.max(0, endSec - outStart);
  const safeFadeOut = outDur > 0.05 ? outDur : 0;
  return { safeFadeIn, safeFadeOut, outStart, outDur };
}

/**
 * Sort and merge overlapping or nearly touching muted regions (within 2 * rampSec)
 * so scheduled linearRampToValueAtTime events stay strictly monotonic.
 */
export function mergeMutedRegions(
  regions: TimeRange[],
  clipStartSec: number,
  clipEndSec: number,
  rampSec = 0.008
): TimeRange[] {
  const clamped: TimeRange[] = [];
  for (const r of regions) {
    if (!Number.isFinite(r.startSec) || !Number.isFinite(r.endSec)) continue;
    const a = Math.max(clipStartSec, r.startSec);
    const b = Math.min(clipEndSec, r.endSec);
    if (b > a) clamped.push({ startSec: a, endSec: b });
  }
  clamped.sort((x, y) => x.startSec - y.startSec);
  const merged: TimeRange[] = [];
  const minGap = rampSec * 2 + 0.002;
  for (const cur of clamped) {
    const prev = merged[merged.length - 1];
    if (prev && cur.startSec <= prev.endSec + minGap) {
      prev.endSec = Math.max(prev.endSec, cur.endSec);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

/** Estimate stereo OfflineAudioContext + PCM WAV memory usage before rendering. */
export function estimateWavExportMemory(
  rawDurationSec: number,
  maxMinutes = 12,
  sampleRate: number = 44100,
  bitDepth: WavBitDepth = 16
): WavMemoryEstimate {
  const maxSec = maxMinutes * 60;
  const cappedDurationSec = Math.max(0, Math.min(maxSec, Number.isFinite(rawDurationSec) ? rawDurationSec : 0));
  const bytesPerSample = bitDepth === 32 ? 4 : bitDepth === 24 ? 3 : 2;
  const bytesFloat32 = cappedDurationSec * sampleRate * 2 * 4;
  const bytesWav = 44 + cappedDurationSec * sampleRate * 2 * bytesPerSample;
  const float32Mb = bytesFloat32 / (1024 * 1024);
  const wavMb = bytesWav / (1024 * 1024);
  const totalEstimatedMb = float32Mb + wavMb;
  const deviceMemGb =
    typeof navigator !== 'undefined' && 'deviceMemory' in navigator
      ? Number((navigator as unknown as { deviceMemory?: number }).deviceMemory) || 4
      : 4;
  const safeBudgetMb = deviceMemGb <= 2 ? 110 : deviceMemGb <= 4 ? 190 : 280;
  return {
    cappedDurationSec,
    float32Mb: Number(float32Mb.toFixed(1)),
    wavMb: Number(wavMb.toFixed(1)),
    totalEstimatedMb: Number(totalEstimatedMb.toFixed(1)),
    isLongMix: rawDurationSec > maxSec || cappedDurationSec >= 480,
    exceedsSafeMemory: totalEstimatedMb > safeBudgetMb,
  };
}

/** Verify that a rendered WAV Blob has a valid RIFF/WAVE header and non-empty PCM payload. */
export async function validateWavBlob(blob: Blob): Promise<boolean> {
  if (!blob || blob.size <= 44) return false;
  try {
    const header = new Uint8Array(await blob.slice(0, 12).arrayBuffer());
    const riff = String.fromCharCode(header[0], header[1], header[2], header[3]);
    const wave = String.fromCharCode(header[8], header[9], header[10], header[11]);
    return riff === 'RIFF' && wave === 'WAVE';
  } catch {
    return false;
  }
}

/** Analyze an AudioBuffer for peak dBFS and clipped sample count. */
export function inspectBufferPeaks(buffer: AudioBuffer): { peakDb: number; clippedSamples: number } {
  const numChannels = Math.min(2, buffer.numberOfChannels);
  let maxAmp = 0;
  let clippedSamples = 0;
  for (let ch = 0; ch < numChannels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < data.length; i += 1) {
      const a = Math.abs(data[i] || 0);
      if (a > maxAmp) maxAmp = a;
      if (a >= 0.999) clippedSamples += 1;
    }
  }
  const peakDb = maxAmp > 1e-5 ? Number(Math.max(-60, 20 * Math.log10(maxAmp)).toFixed(1)) : -60;
  return { peakDb, clippedSamples };
}

/** Encode an AudioBuffer-like object synchronously as RIFF/WAVE in 16-bit PCM, 24-bit PCM, or 32-bit IEEE float. */
export function encodeAudioBufferToWav(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>,
  bitDepth: WavBitDepth = 16
): Blob {
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch += 1) {
    channels.push(buffer.getChannelData(ch));
  }
  const arrayBuffer = encodeWavBytesFromChannels(channels, buffer.sampleRate, bitDepth);
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/**
 * Encode an AudioBuffer-like object to RIFF/WAVE off the main thread using the
 * dedicated Web Worker (with AbortSignal cancellation, progress reporting, and
 * automatic main-thread fallback).
 */
export async function encodeAudioBufferToWavAsync(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>,
  bitDepth: WavBitDepth = 16,
  options?: {
    signal?: AbortSignal;
    onProgress?: (fraction: number) => void;
  }
): Promise<Blob> {
  const numChannels = Math.min(2, Math.max(1, buffer.numberOfChannels));
  const channels: Float32Array[] = [];
  for (let ch = 0; ch < numChannels; ch += 1) {
    channels.push(buffer.getChannelData(ch));
  }
  const arrayBuffer = await runWavEncodingInWorker(channels, buffer.sampleRate, bitDepth, {
    signal: options?.signal,
    onProgress: options?.onProgress,
  });
  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

/** Connect an offline per-deck DSP strip mirroring AudioFxEngine (vocal reduce, gain, hum HP, DJ filter, echo, reverb, pan, crossfader). */
function buildOfflineDeckBus(
  offline: OfflineAudioContext,
  destination: AudioNode,
  sharedImpulse: AudioBuffer,
  masterBypass: boolean,
  dFx: DeckFxState,
  crossfaderGain: number
): AudioNode {
  const input = offline.createGain();
  const active = !masterBypass && !dFx.bypass;
  let tail: AudioNode = input;

  // Stereo mid/side vocal reduction matrix (preserves bass < 180Hz)
  if (active && dFx.vocalReduce) {
    const vocalOut = offline.createGain();
    const bassKeepLP = offline.createBiquadFilter();
    bassKeepLP.type = 'lowpass';
    bassKeepLP.frequency.value = 180;
    bassKeepLP.Q.value = 0.7;

    const splitter = offline.createChannelSplitter(2);
    const merger = offline.createChannelMerger(2);
    const invertR = offline.createGain();
    invertR.gain.value = -1;
    const invertL = offline.createGain();
    invertL.gain.value = -1;
    const sideHP = offline.createBiquadFilter();
    sideHP.type = 'highpass';
    sideHP.frequency.value = 180;
    sideHP.Q.value = 0.7;
    const sideGain = offline.createGain();
    sideGain.gain.value = 1.15;

    tail.connect(bassKeepLP);
    bassKeepLP.connect(vocalOut);

    tail.connect(splitter);
    splitter.connect(merger, 0, 0);
    splitter.connect(invertR, 1);
    invertR.connect(merger, 0, 0);
    splitter.connect(merger, 1, 1);
    splitter.connect(invertL, 0);
    invertL.connect(merger, 0, 1);

    merger.connect(sideHP);
    sideHP.connect(sideGain);
    sideGain.connect(vocalOut);
    tail = vocalOut;
  }

  // Deck gain
  if (active && Math.abs(dFx.gainDb) > 0.05) {
    const pre = offline.createGain();
    pre.gain.value = dbToLinear(dFx.gainDb);
    tail.connect(pre);
    tail = pre;
  }

  // Hum cleanup high-pass
  if (active && dFx.noiseCleanup) {
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 95;
    hp.Q.value = 0.7;
    tail.connect(hp);
    tail = hp;
  }

  // DJ Sweep Filter
  if (active && dFx.filterType !== 'off') {
    const f = offline.createBiquadFilter();
    f.type = dFx.filterType;
    f.frequency.value = dFx.filterFreq;
    f.Q.value = dFx.filterQ;
    tail.connect(f);
    tail = f;
  }

  // Dry + Echo + Reverb send mix
  const sendMixBus = offline.createGain();
  tail.connect(sendMixBus);

  if (active && dFx.echoMix > 0.01) {
    const delay = offline.createDelay(1.0);
    delay.delayTime.value = dFx.echoTimeSec;
    const fb = offline.createGain();
    fb.gain.value = dFx.echoFeedback;
    const wet = offline.createGain();
    wet.gain.value = dFx.echoMix;
    tail.connect(delay);
    delay.connect(fb);
    fb.connect(delay);
    delay.connect(wet);
    wet.connect(sendMixBus);
  }

  if (active && dFx.reverbMix > 0.01) {
    const conv = offline.createConvolver();
    conv.buffer = sharedImpulse;
    const wet = offline.createGain();
    wet.gain.value = dFx.reverbMix;
    tail.connect(conv);
    conv.connect(wet);
    wet.connect(sendMixBus);
  }

  tail = sendMixBus;

  if (active && Math.abs(dFx.pan) > 0.01) {
    const pan = offline.createStereoPanner();
    pan.pan.value = dFx.pan;
    tail.connect(pan);
    tail = pan;
  }

  const chGain = offline.createGain();
  chGain.gain.value = Math.max(0, Math.min(1, crossfaderGain));
  tail.connect(chGain);
  chGain.connect(destination);

  return input;
}

/** Render the edited Automix timeline offline to a verified stereo 16-bit PCM WAV with metadata. */
export async function exportAutomixToWavDetailed(opts: WavExportOptions): Promise<WavExportResult> {
  const {
    tracks,
    edits,
    crossfadeSeconds,
    fx,
    deckFx,
    crossfaderPosition = 0,
    maxMinutes = 12,
    bitDepth = 16,
    sampleRate = 44100,
    onProgress,
    signal,
  } = opts;
  if (tracks.length === 0) throw new Error('No hay pistas para exportar.');

  const safeBitDepth: WavBitDepth = bitDepth === 32 ? 32 : bitDepth === 24 ? 24 : 16;
  const safeSampleRate: WavSampleRate = sampleRate === 48000 ? 48000 : 44100;
  const maxSec = maxMinutes * 60;
  const decodedItems: Array<{
    track: LocalAudioTrack;
    lane: DeckId;
    buffer: AudioBuffer;
    trimStart: number;
    trimEnd: number;
    playableDur: number;
    mixOffsetSec: number;
    explicitFadeIn?: number;
    explicitFadeOut?: number;
    normGain: number;
    mutedRegions: Array<{ startSec: number; endSec: number }>;
  }> = [];

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) throw new Error('Web Audio API no disponible en este navegador.');
  const decodeCtx = new AudioCtx();

  try {
    let accumulatedSec = 0;
    for (let i = 0; i < tracks.length; i += 1) {
      if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
      const track = tracks[i];
      onProgress?.(Math.round((i / tracks.length) * 45), `Decodificando ${track.name}`);

      const blob = await getLocalAudioBlob(track.id);
      if (!blob) continue;
      const rawBuf = await blob.arrayBuffer();
      const buffer = await decodeCtx.decodeAudioData(rawBuf.slice(0));
      const edit = getTrackEdit(edits, track.id);
      const trimStart = Math.max(0, Math.min(buffer.duration - 1, edit.trimStartSec));
      const trimEnd =
        edit.trimEndSec !== null
          ? Math.max(trimStart + 1, Math.min(buffer.duration, edit.trimEndSec))
          : buffer.duration;
      const playableDur = Math.max(1, trimEnd - trimStart);

      const wf = getCachedWaveform(track.id);
      const normGain = fx.autoNormalize ? computeAutoNormalizeGain(wf?.peaks) : 1;

      const mixOffsetSec = Number.isFinite(edit.mixOffsetSec) ? Number(edit.mixOffsetSec) : 0;
      const fadeOverlap = i === 0 ? 0 : Math.min(crossfadeSeconds, playableDur * 0.4);
      const effectiveStart = Math.max(0, accumulatedSec - fadeOverlap + mixOffsetSec);
      if (effectiveStart >= maxSec) break;
      accumulatedSec = Math.min(maxSec, effectiveStart + playableDur);

      decodedItems.push({
        track,
        lane: i % 2 === 0 ? 'A' : 'B',
        buffer,
        trimStart,
        trimEnd,
        playableDur,
        mixOffsetSec,
        explicitFadeIn:
          typeof edit.fadeInSec === 'number' && Number.isFinite(edit.fadeInSec)
            ? edit.fadeInSec
            : undefined,
        explicitFadeOut:
          typeof edit.fadeOutSec === 'number' && Number.isFinite(edit.fadeOutSec)
            ? edit.fadeOutSec
            : undefined,
        normGain,
        mutedRegions: edit.mutedRegions,
      });

      if (accumulatedSec >= maxSec) break;
    }
  } finally {
    void decodeCtx.close();
  }

  if (decodedItems.length === 0) {
    throw new Error('No se encontraron audios locales para exportar.');
  }

  const effectiveDeckFx: { A: DeckFxState; B: DeckFxState } = deckFx || {
    A: extractDeckFxFromMaster(fx),
    B: extractDeckFxFromMaster(fx),
  };

  const speedForLane = (lane: DeckId) => {
    if (fx.bypass || effectiveDeckFx[lane].bypass) return 1;
    const raw = effectiveDeckFx[lane].speed;
    return Number.isFinite(raw) && raw > 0 ? Math.max(0.5, Math.min(1.5, raw)) : 1;
  };
  const eqGains = audioFxEngine.getGains();

  // Compute exact timeline placement respecting trims, crossfade, offsets, and speed
  const scheduled: Array<{
    item: (typeof decodedItems)[number];
    speed: number;
    startSec: number;
    endSec: number;
    fadeIn: number;
    fadeOut: number;
  }> = [];

  let cursor = 0;
  for (let i = 0; i < decodedItems.length; i += 1) {
    const item = decodedItems[i];
    const itemSpeed = speedForLane(item.lane);
    const scaledDur = Math.max(1, item.playableDur / itemSpeed);
    const prevSched = i > 0 ? scheduled[i - 1] : null;
    const baseFade = i === 0 ? 0 : Math.min(crossfadeSeconds, scaledDur * 0.4);
    const minStart = prevSched ? prevSched.startSec + 2 : 0;
    const startSec = Math.max(minStart, cursor - baseFade + item.mixOffsetSec);
    const endSec = Math.min(maxSec, startSec + scaledDur);
    const actualOverlap = prevSched ? Math.max(0, prevSched.endSec - startSec) : 0;
    const defaultEdgeFade = Math.min(crossfadeSeconds, scaledDur * 0.25);
    const autoFadeIn = actualOverlap > 0.05 ? Math.min(actualOverlap, scaledDur * 0.9) : defaultEdgeFade;
    const fadeIn =
      item.explicitFadeIn !== undefined
        ? Math.max(0, Math.min(scaledDur * 0.48, item.explicitFadeIn))
        : autoFadeIn;
    const autoSelfFadeOut = i === decodedItems.length - 1 ? defaultEdgeFade : 0;
    const fadeOut =
      item.explicitFadeOut !== undefined
        ? Math.max(0, Math.min(scaledDur * 0.48, item.explicitFadeOut))
        : autoSelfFadeOut;
    scheduled.push({ item, speed: itemSpeed, startSec, endSec, fadeIn, fadeOut });
    if (prevSched && prevSched.item.explicitFadeOut === undefined) {
      const prevDur = Math.max(1, prevSched.endSec - prevSched.startSec);
      const prevMax = prevDur * 0.48;
      const overlapFadeOut =
        actualOverlap > 0.05
          ? Math.min(actualOverlap, prevMax)
          : Math.min(crossfadeSeconds, prevDur * 0.25);
      prevSched.fadeOut = overlapFadeOut;
    }
    cursor = endSec;
  }

  const totalSec = Math.max(1, Math.min(maxSec, cursor));
  const totalFrames = Math.ceil(totalSec * safeSampleRate);

  onProgress?.(55, 'Preparando mezcla estéreo...');
  if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');

  const offline = new OfflineAudioContext(2, totalFrames, safeSampleRate);
  const masterSum = offline.createGain();
  const sharedImpulse = buildReverbImpulse(offline, 1.9, 2.5);
  const xfGains = computeCrossfaderGains(crossfaderPosition);

  const deckBuses: Record<DeckId, AudioNode> = {
    A: buildOfflineDeckBus(offline, masterSum, sharedImpulse, fx.bypass, effectiveDeckFx.A, xfGains.gainA),
    B: buildOfflineDeckBus(offline, masterSum, sharedImpulse, fx.bypass, effectiveDeckFx.B, xfGains.gainB),
  };

  // Master Chain: 5-band EQ -> Compressor/Limiter -> Always-on Safety Limiter
  let tail: AudioNode = masterSum;

  if (!fx.bypass && eqGains.some((g) => Math.abs(g) > 0.05)) {
    EQ_BANDS.forEach((band, idx) => {
      const filter = offline.createBiquadFilter();
      filter.type =
        idx === 0 ? 'lowshelf' : idx === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
      filter.frequency.value = band.freq;
      filter.Q.value = idx === 0 || idx === EQ_BANDS.length - 1 ? 0.7 : 1.1;
      filter.gain.value = eqGains[idx] || 0;
      tail.connect(filter);
      tail = filter;
    });
  }

  if (!fx.bypass && fx.compressorEnabled) {
    const comp = offline.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 12;
    comp.ratio.value = 6;
    comp.attack.value = 0.008;
    comp.release.value = 0.14;
    tail.connect(comp);
    tail = comp;
  }

  // Always-on soft brickwall safety limiter to guarantee zero harsh digital clipping
  const safetyLimiter = offline.createDynamicsCompressor();
  safetyLimiter.threshold.value = -1.0;
  safetyLimiter.knee.value = 4;
  safetyLimiter.ratio.value = 20;
  safetyLimiter.attack.value = 0.002;
  safetyLimiter.release.value = 0.08;
  tail.connect(safetyLimiter);
  safetyLimiter.connect(offline.destination);

  for (const s of scheduled) {
    const src = offline.createBufferSource();
    src.buffer = s.item.buffer;
    src.playbackRate.value = s.speed;

    // Fade envelope gain node
    const envGain = offline.createGain();
    const peak = s.item.normGain;

    const buildFadeCurve = (direction: 'in' | 'out') => {
      const steps = 32;
      const curve = new Float32Array(steps);
      for (let i = 0; i < steps; i += 1) {
        const t = i / (steps - 1);
        const shaped = smoothFadeGain(direction === 'in' ? t : 1 - t);
        curve[i] = Math.max(0.0001, peak * shaped);
      }
      return curve;
    };

    const { safeFadeIn, safeFadeOut, outStart, outDur } = clampFadeWindow(
      s.startSec,
      s.endSec,
      s.fadeIn,
      s.fadeOut
    );

    if (safeFadeIn > 0.05) {
      envGain.gain.setValueCurveAtTime(buildFadeCurve('in'), s.startSec, safeFadeIn);
    } else {
      envGain.gain.setValueAtTime(peak, s.startSec);
    }

    if (safeFadeOut > 0.05) {
      envGain.gain.setValueAtTime(peak, outStart);
      envGain.gain.setValueCurveAtTime(buildFadeCurve('out'), outStart, outDur);
    }

    // Separate mute-gate GainNode so muted regions NEVER collide with setValueCurveAtTime!
    const muteGate = offline.createGain();
    muteGate.gain.setValueAtTime(1, s.startSec);
    const rampSec = 0.008;
    const mappedMutes = s.item.mutedRegions.map((mr) => ({
      startSec: s.startSec + Math.max(0, (mr.startSec - s.item.trimStart) / s.speed),
      endSec: s.startSec + Math.max(0, (mr.endSec - s.item.trimStart) / s.speed),
    }));
    const mergedMutes = mergeMutedRegions(mappedMutes, s.startSec, s.endSec, rampSec);
    let lastEventTime = s.startSec;
    for (const mr of mergedMutes) {
      const safeA = Math.max(lastEventTime, mr.startSec);
      const safeB = Math.min(s.endSec, mr.endSec);
      if (safeB - safeA > rampSec * 2) {
        const rampInStart = Math.max(lastEventTime, safeA - rampSec);
        muteGate.gain.setValueAtTime(1, rampInStart);
        muteGate.gain.linearRampToValueAtTime(0.0001, Math.max(rampInStart + 0.0005, safeA));
        const holdEnd = Math.max(safeA + 0.0005, safeB - rampSec);
        muteGate.gain.setValueAtTime(0.0001, holdEnd);
        muteGate.gain.linearRampToValueAtTime(1, Math.max(holdEnd + 0.0005, safeB));
        lastEventTime = Math.max(holdEnd + 0.0005, safeB);
      } else if (safeB > safeA) {
        muteGate.gain.setValueAtTime(0.0001, safeA);
        muteGate.gain.setValueAtTime(1, safeB);
        lastEventTime = safeB;
      }
    }

    src.connect(envGain);
    envGain.connect(muteGate);
    muteGate.connect(deckBuses[s.item.lane]);

    const srcDur = Math.min(s.item.playableDur, (s.endSec - s.startSec) * s.speed);
    src.start(s.startSec, s.item.trimStart, srcDur);
  }

  onProgress?.(72, 'Renderizando archivo WAV...');
  if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
  const rendered = await offline.startRendering();

  onProgress?.(90, `Codificando WAV ${safeBitDepth}-bit en segundo plano...`);
  const { peakDb, clippedSamples } = inspectBufferPeaks(rendered);
  const wavBlob = await encodeAudioBufferToWavAsync(rendered, safeBitDepth, {
    signal,
    onProgress: (fraction) => {
      const pct = Math.min(98, Math.round(90 + fraction * 8));
      onProgress?.(pct, `Codificando WAV ${safeBitDepth}-bit (${Math.round(fraction * 100)}%)...`);
    },
  });
  if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
  onProgress?.(99, 'Verificando integridad...');
  const valid = await validateWavBlob(wavBlob);
  if (!valid) {
    throw new Error('El archivo WAV generado no superó la verificación de integridad.');
  }
  onProgress?.(100, 'Listo');
  return {
    blob: wavBlob,
    durationSec: rendered.duration,
    sampleRate: rendered.sampleRate,
    channels: Math.min(2, rendered.numberOfChannels),
    bitDepth: safeBitDepth,
    peakDb,
    clippedSamples,
  };
}

/** Convenience wrapper returning only the verified stereo WAV Blob. */
export async function exportAutomixToWav(opts: WavExportOptions): Promise<Blob> {
  const result = await exportAutomixToWavDetailed(opts);
  return result.blob;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
}
