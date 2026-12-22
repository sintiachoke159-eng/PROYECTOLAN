import {
  EQ_BANDS,
  EQ_PRESETS,
  clampEqGain,
  computeBassEnergy,
  matchEqPreset,
  normalizeEqBands,
  type EqPresetId,
} from './audioFxPresets';
import {
  DEFAULT_DECK_FX_STATE,
  DEFAULT_FX_STATE,
  clampDeckFxState,
  clampFxState,
  extractDeckFxFromMaster,
  type AutomixFxState,
  type DeckFxState,
  type DeckId,
  type SfxSoundId,
} from './automixEditState';
import { computeSpectralBands, type DominantBand } from './deckSpectrum';

const EQ_STORAGE_KEY = 'drck_evento_eq_v1';
const FX_STORAGE_KEY = 'drck_automix_fx_v1';
const DECK_FX_STORAGE_KEY = 'drck_automix_deck_fx_v1';

interface StoredEqState {
  gains: [number, number, number, number, number];
  preset: EqPresetId;
}

interface StoredDeckFx {
  A: DeckFxState;
  B: DeckFxState;
}

function loadStoredEq(): StoredEqState {
  try {
    const raw = localStorage.getItem(EQ_STORAGE_KEY);
    if (!raw) return { gains: [0, 0, 0, 0, 0], preset: 'flat' };
    const parsed = JSON.parse(raw) as Partial<StoredEqState>;
    const gains = normalizeEqBands(parsed.gains);
    return { gains, preset: matchEqPreset(gains) };
  } catch {
    return { gains: [0, 0, 0, 0, 0], preset: 'flat' };
  }
}

function loadStoredFx(): AutomixFxState {
  if (typeof window === 'undefined') return { ...DEFAULT_FX_STATE };
  try {
    const raw = window.localStorage.getItem(FX_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_FX_STATE };
    return clampFxState(JSON.parse(raw) as Partial<AutomixFxState>);
  } catch {
    return { ...DEFAULT_FX_STATE };
  }
}

function loadStoredDeckFx(fallbackFx: AutomixFxState): StoredDeckFx {
  const base = extractDeckFxFromMaster(fallbackFx);
  if (typeof window === 'undefined') return { A: { ...base }, B: { ...base } };
  try {
    const raw = window.localStorage.getItem(DECK_FX_STORAGE_KEY);
    if (!raw) return { A: { ...base }, B: { ...base } };
    const parsed = JSON.parse(raw) as Partial<StoredDeckFx>;
    return {
      A: clampDeckFxState(parsed.A || base),
      B: clampDeckFxState(parsed.B || base),
    };
  } catch {
    return { A: { ...base }, B: { ...base } };
  }
}

function dbToLinear(db: number): number {
  return Math.pow(10, db / 20);
}

/** Detect browser support for pitch-preserving playbackRate (Keylock). */
export function isKeylockSupported(): boolean {
  if (typeof HTMLAudioElement === 'undefined') return true;
  const proto = HTMLAudioElement.prototype as HTMLAudioElement & {
    preservesPitch?: boolean;
    mozPreservesPitch?: boolean;
    webkitPreservesPitch?: boolean;
  };
  return 'preservesPitch' in proto || 'mozPreservesPitch' in proto || 'webkitPreservesPitch' in proto;
}

/** Compute equal-power crossfader gains for Deck A and Deck B given position in [-1, 1]. */
export function computeCrossfaderGains(position: number): { gainA: number; gainB: number } {
  const clamped = Math.max(-1, Math.min(1, Number.isFinite(position) ? position : 0));
  // Center (0) keeps both decks near full presence for smooth DJ mixing
  if (Math.abs(clamped) < 0.005) {
    return { gainA: 1, gainB: 1 };
  }
  const norm = (clamped + 1) * 0.5; // 0 = A only, 0.5 = both, 1 = B only
  const angle = norm * (Math.PI * 0.5);
  return {
    gainA: Math.min(1, Math.cos(angle) * 1.4142),
    gainB: Math.min(1, Math.sin(angle) * 1.4142),
  };
}

/** Generate a smooth procedural stereo reverb impulse response in memory. */
export function buildReverbImpulse(ctx: BaseAudioContext, seconds = 1.9, decay = 2.6): AudioBuffer {
  const length = Math.max(1, Math.floor(ctx.sampleRate * seconds));
  const impulse = ctx.createBuffer(2, length, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      const env = Math.pow(1 - i / length, decay);
      data[i] = (Math.random() * 2 - 1) * env;
    }
  }
  return impulse;
}

interface DeckChannelStrip {
  inputNode: GainNode;
  vocalDryGain: GainNode;
  vocalWetGain: GainNode;
  vocalBassGain: GainNode;
  preGainNode: GainNode;
  noiseFilter: BiquadFilterNode;
  djFilter: BiquadFilterNode;
  djFilterDry: GainNode;
  djFilterWet: GainNode;
  delayNode: DelayNode;
  delayFeedback: GainNode;
  echoWetGain: GainNode;
  convolverNode: ConvolverNode;
  reverbWetGain: GainNode;
  pannerNode: StereoPannerNode;
  analyserNode: AnalyserNode;
  channelGainNode: GainNode;
}

function buildDeckStrip(
  ctx: AudioContext,
  masterSumNode: AudioNode,
  reverbImpulse: AudioBuffer,
  initialFx: DeckFxState
): DeckChannelStrip {
  const inputNode = ctx.createGain();

  // Stereo mid/side vocal reduction matrix (preserves bass below 180Hz)
  const vocalOut = ctx.createGain();
  const vocalDryGain = ctx.createGain();
  const vocalWetGain = ctx.createGain();
  const vocalBassGain = ctx.createGain();
  const bassKeepLP = ctx.createBiquadFilter();
  bassKeepLP.type = 'lowpass';
  bassKeepLP.frequency.value = 180;
  bassKeepLP.Q.value = 0.7;

  const splitter = ctx.createChannelSplitter(2);
  const merger = ctx.createChannelMerger(2);
  const invertR = ctx.createGain();
  invertR.gain.value = -1;
  const invertL = ctx.createGain();
  invertL.gain.value = -1;
  const sideHP = ctx.createBiquadFilter();
  sideHP.type = 'highpass';
  sideHP.frequency.value = 180;
  sideHP.Q.value = 0.7;

  inputNode.connect(vocalDryGain);
  vocalDryGain.connect(vocalOut);

  inputNode.connect(bassKeepLP);
  bassKeepLP.connect(vocalBassGain);
  vocalBassGain.connect(vocalOut);

  inputNode.connect(splitter);
  // L - R -> ch 0, R - L -> ch 1
  splitter.connect(merger, 0, 0);
  splitter.connect(invertR, 1);
  invertR.connect(merger, 0, 0);

  splitter.connect(merger, 1, 1);
  splitter.connect(invertL, 0);
  invertL.connect(merger, 0, 1);

  merger.connect(sideHP);
  sideHP.connect(vocalWetGain);
  vocalWetGain.connect(vocalOut);

  // Pre-gain (amplify + auto-normalize)
  const preGainNode = ctx.createGain();
  vocalOut.connect(preGainNode);

  // Hum / noise cleanup high-pass
  const noiseFilter = ctx.createBiquadFilter();
  noiseFilter.type = 'highpass';
  noiseFilter.frequency.value = 18;
  noiseFilter.Q.value = 0.7;
  preGainNode.connect(noiseFilter);

  // Click-free parallel DJ Sweep Filter (crossfades dry/wet smoothly without swapping node type abruptly!)
  const djFilterOut = ctx.createGain();
  const djFilterDry = ctx.createGain();
  const djFilterWet = ctx.createGain();
  const djFilter = ctx.createBiquadFilter();
  djFilter.type = initialFx.filterType === 'off' ? 'lowpass' : initialFx.filterType;
  djFilter.frequency.value = initialFx.filterFreq;
  djFilter.Q.value = initialFx.filterQ;

  noiseFilter.connect(djFilterDry);
  djFilterDry.connect(djFilterOut);

  noiseFilter.connect(djFilter);
  djFilter.connect(djFilterWet);
  djFilterWet.connect(djFilterOut);

  // Stereo Panner (collects dry + echo + reverb)
  const pannerNode = ctx.createStereoPanner();
  djFilterOut.connect(pannerNode);

  // Echo / Delay send branch
  const delayNode = ctx.createDelay(1.0);
  delayNode.delayTime.value = initialFx.echoTimeSec;
  const delayFeedback = ctx.createGain();
  delayFeedback.gain.value = initialFx.echoFeedback;
  const echoWetGain = ctx.createGain();
  echoWetGain.gain.value = initialFx.echoMix;

  djFilterOut.connect(delayNode);
  delayNode.connect(delayFeedback);
  delayFeedback.connect(delayNode);
  delayNode.connect(echoWetGain);
  echoWetGain.connect(pannerNode);

  // Reverb send branch (reuses shared impulse buffer to save RAM!)
  const convolverNode = ctx.createConvolver();
  convolverNode.buffer = reverbImpulse;
  const reverbWetGain = ctx.createGain();
  reverbWetGain.gain.value = initialFx.reverbMix;

  djFilterOut.connect(convolverNode);
  convolverNode.connect(reverbWetGain);
  reverbWetGain.connect(pannerNode);

  // Independent side-chain per-deck spectral analyser (post-FX, pre-crossfader)
  const analyserNode = ctx.createAnalyser();
  analyserNode.fftSize = 512;
  analyserNode.smoothingTimeConstant = 0.68;
  analyserNode.minDecibels = -85;
  analyserNode.maxDecibels = -6;
  pannerNode.connect(analyserNode);

  // Channel output gain (driven by crossfader)
  const channelGainNode = ctx.createGain();
  channelGainNode.gain.value = 1;
  pannerNode.connect(channelGainNode);
  channelGainNode.connect(masterSumNode);

  return {
    inputNode,
    vocalDryGain,
    vocalWetGain,
    vocalBassGain,
    preGainNode,
    noiseFilter,
    djFilter,
    djFilterDry,
    djFilterWet,
    delayNode,
    delayFeedback,
    echoWetGain,
    convolverNode,
    reverbWetGain,
    pannerNode,
    analyserNode,
    channelGainNode,
  };
}

class AudioFxEngine {
  private ctx: AudioContext | null = null;
  private strips: Record<DeckId, DeckChannelStrip> | null = null;
  private masterSumNode: GainNode | null = null;
  // Master 5-band EQ
  private filters: BiquadFilterNode[] = [];
  // Master Compressor / Limiter (user-toggleable)
  private compressorNode: DynamicsCompressorNode | null = null;
  // Always-on soft brickwall safety limiter to prevent digital clipping on Deck A + B sums
  private safetyLimiterNode: DynamicsCompressorNode | null = null;
  // Analyser, noise gate & master output
  private analyser: AnalyserNode | null = null;
  // Side-chain true stereo L/R analysers (zero impact on main audio signal)
  private stereoSplitter: ChannelSplitterNode | null = null;
  private analyserL: AnalyserNode | null = null;
  private analyserR: AnalyserNode | null = null;
  private noiseGateNode: GainNode | null = null;
  private gainNode: GainNode | null = null;
  // Clean SFX bus bypassing deck filters with dedicated anti-clip limiter
  private sfxGainNode: GainNode | null = null;
  private sfxLimiterNode: DynamicsCompressorNode | null = null;
  private activeSfxStops = new Map<SfxSoundId, Set<() => void>>();

  private sourceMap = new WeakMap<HTMLAudioElement, MediaElementAudioSourceNode>();
  private sourceDeckMap = new WeakMap<HTMLAudioElement, DeckId>();
  private attachedCount = 0;
  private freqData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private waveData: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(256));
  private stereoFreqL: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(512));
  private stereoFreqR: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(512));
  private stereoWaveL: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));
  private stereoWaveR: Float32Array<ArrayBuffer> = new Float32Array(new ArrayBuffer(1024 * 4));
  private deckFreqData: Record<DeckId, Uint8Array<ArrayBuffer>> = {
    A: new Uint8Array(new ArrayBuffer(256)),
    B: new Uint8Array(new ArrayBuffer(256)),
  };
  private deckWaveData: Record<DeckId, Uint8Array<ArrayBuffer>> = {
    A: new Uint8Array(new ArrayBuffer(512)),
    B: new Uint8Array(new ArrayBuffer(512)),
  };
  private gains: [number, number, number, number, number];
  private preset: EqPresetId;
  private fx: AutomixFxState;
  private deckFx: StoredDeckFx;
  private crossfaderPosition = 0; // -1 = Deck A, 0 = Center (both), +1 = Deck B
  private activeDeck: DeckId = 'A';
  private autoNormalizeFactor = 1;
  private envelopeGain = 1;
  private regionMuted = false;
  private noiseGateOpen = true;
  private prevTransientEnergy = 0;
  private lastTransientAt = 0;
  private disabled = false;

  constructor() {
    const initial = loadStoredEq();
    this.gains = initial.gains;
    this.preset = initial.preset;
    this.fx = loadStoredFx();
    this.deckFx = loadStoredDeckFx(this.fx);
  }

  private ensureGraph(): boolean {
    if (this.disabled || typeof window === 'undefined') return false;
    if (this.ctx && this.analyser && this.filters.length === 5 && this.strips) return true;

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) {
        this.disabled = true;
        return false;
      }

      const ctx = new AudioCtx();
      const masterSumNode = ctx.createGain();
      const sharedImpulse = buildReverbImpulse(ctx, 1.9, 2.5);

      const strips: Record<DeckId, DeckChannelStrip> = {
        A: buildDeckStrip(ctx, masterSumNode, sharedImpulse, this.deckFx.A),
        B: buildDeckStrip(ctx, masterSumNode, sharedImpulse, this.deckFx.B),
      };

      // 5-band Master EQ
      const filters: BiquadFilterNode[] = EQ_BANDS.map((band, idx) => {
        const filter = ctx.createBiquadFilter();
        filter.type =
          idx === 0 ? 'lowshelf' : idx === EQ_BANDS.length - 1 ? 'highshelf' : 'peaking';
        filter.frequency.value = band.freq;
        filter.Q.value = idx === 0 || idx === EQ_BANDS.length - 1 ? 0.7 : 1.1;
        filter.gain.value = this.gains[idx];
        return filter;
      });
      masterSumNode.connect(filters[0]);
      for (let i = 0; i < filters.length - 1; i++) {
        filters[i].connect(filters[i + 1]);
      }

      // Master Compressor / Limiter (user-toggleable)
      const compressorNode = ctx.createDynamicsCompressor();
      compressorNode.threshold.value = -10;
      compressorNode.knee.value = 12;
      compressorNode.ratio.value = 6;
      compressorNode.attack.value = 0.008;
      compressorNode.release.value = 0.14;
      filters[filters.length - 1].connect(compressorNode);

      // Real-time Noise Gate gain stage (smooth RMS envelope gating)
      const noiseGateNode = ctx.createGain();
      noiseGateNode.gain.value = 1;
      compressorNode.connect(noiseGateNode);

      // Always-on soft brickwall safety limiter to prevent harsh digital clipping
      const safetyLimiterNode = ctx.createDynamicsCompressor();
      safetyLimiterNode.threshold.value = -1.0;
      safetyLimiterNode.knee.value = 4;
      safetyLimiterNode.ratio.value = 20;
      safetyLimiterNode.attack.value = 0.002;
      safetyLimiterNode.release.value = 0.08;
      noiseGateNode.connect(safetyLimiterNode);

      // Live FFT Analyser (512 points -> 256 bins)
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.78;
      safetyLimiterNode.connect(analyser);

      // Side-chain true stereo L/R splitter & dual 1024-pt analysers for Spectral Unit
      const stereoSplitter = ctx.createChannelSplitter(2);
      const analyserL = ctx.createAnalyser();
      analyserL.fftSize = 1024;
      analyserL.smoothingTimeConstant = 0.35;
      analyserL.minDecibels = -85;
      analyserL.maxDecibels = -6;
      const analyserR = ctx.createAnalyser();
      analyserR.fftSize = 1024;
      analyserR.smoothingTimeConstant = 0.35;
      analyserR.minDecibels = -85;
      analyserR.maxDecibels = -6;
      safetyLimiterNode.connect(stereoSplitter);
      stereoSplitter.connect(analyserL, 0);
      stereoSplitter.connect(analyserR, 1);

      const masterGain = ctx.createGain();
      masterGain.gain.value = 1;
      analyser.connect(masterGain);
      masterGain.connect(ctx.destination);

      // Independent clean SFX bus with dedicated brickwall-style soft limiter
      const sfxGainNode = ctx.createGain();
      sfxGainNode.gain.value = this.fx.sfxVolume;
      const sfxLimiterNode = ctx.createDynamicsCompressor();
      sfxLimiterNode.threshold.value = -6;
      sfxLimiterNode.knee.value = 6;
      sfxLimiterNode.ratio.value = 12;
      sfxLimiterNode.attack.value = 0.003;
      sfxLimiterNode.release.value = 0.12;
      sfxGainNode.connect(sfxLimiterNode);
      sfxLimiterNode.connect(ctx.destination);

      this.ctx = ctx;
      this.masterSumNode = masterSumNode;
      this.strips = strips;
      this.filters = filters;
      this.compressorNode = compressorNode;
      this.noiseGateNode = noiseGateNode;
      this.safetyLimiterNode = safetyLimiterNode;
      this.analyser = analyser;
      this.stereoSplitter = stereoSplitter;
      this.analyserL = analyserL;
      this.analyserR = analyserR;
      this.gainNode = masterGain;
      this.sfxGainNode = sfxGainNode;
      this.sfxLimiterNode = sfxLimiterNode;
      this.freqData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.waveData = new Uint8Array(new ArrayBuffer(analyser.frequencyBinCount));
      this.stereoFreqL = new Uint8Array(new ArrayBuffer(analyserL.frequencyBinCount));
      this.stereoFreqR = new Uint8Array(new ArrayBuffer(analyserR.frequencyBinCount));
      this.stereoWaveL = new Float32Array(new ArrayBuffer(analyserL.fftSize * 4));
      this.stereoWaveR = new Float32Array(new ArrayBuffer(analyserR.fftSize * 4));
      this.deckFreqData = {
        A: new Uint8Array(new ArrayBuffer(strips.A.analyserNode.frequencyBinCount)),
        B: new Uint8Array(new ArrayBuffer(strips.B.analyserNode.frequencyBinCount)),
      };
      this.deckWaveData = {
        A: new Uint8Array(new ArrayBuffer(strips.A.analyserNode.fftSize)),
        B: new Uint8Array(new ArrayBuffer(strips.B.analyserNode.fftSize)),
      };

      this.applyFxNodes();
      return true;
    } catch {
      this.disabled = true;
      return false;
    }
  }

  private applyStripNodes(deck: DeckId): void {
    const ctx = this.ctx;
    const strip = this.strips?.[deck];
    if (!ctx || !strip) return;

    const now = ctx.currentTime;
    const tc = 0.03;
    const dFx = this.deckFx[deck];
    const active = !this.fx.bypass && !dFx.bypass;

    // Vocal reduction matrix
    const reduce = active && dFx.vocalReduce;
    strip.vocalDryGain.gain.setTargetAtTime(reduce ? 0 : 1, now, tc);
    strip.vocalWetGain.gain.setTargetAtTime(reduce ? 1.15 : 0, now, tc);
    strip.vocalBassGain.gain.setTargetAtTime(reduce ? 1 : 0, now, tc);

    // Pre-gain (deck gain + auto-normalize on active deck)
    const norm = this.fx.autoNormalize && this.activeDeck === deck ? this.autoNormalizeFactor : 1;
    const gainLinear = active ? dbToLinear(dFx.gainDb) * norm : 1;
    strip.preGainNode.gain.setTargetAtTime(gainLinear, now, tc);

    // Hum / noise cleanup high-pass
    strip.noiseFilter.frequency.setTargetAtTime(active && dFx.noiseCleanup ? 95 : 18, now, tc);

    // Click-free parallel DJ Filter (smoothly crossfade dry/wet instead of toggling type='allpass')
    const filterActive = active && dFx.filterType !== 'off';
    if (active && dFx.filterType !== 'off') {
      if (strip.djFilter.type !== dFx.filterType) {
        strip.djFilter.type = dFx.filterType;
      }
      strip.djFilter.frequency.setTargetAtTime(dFx.filterFreq, now, tc);
      strip.djFilter.Q.setTargetAtTime(dFx.filterQ, now, tc);
    }
    strip.djFilterDry.gain.setTargetAtTime(filterActive ? 0 : 1, now, 0.018);
    strip.djFilterWet.gain.setTargetAtTime(filterActive ? 1 : 0, now, 0.018);

    // Echo / Delay
    strip.delayNode.delayTime.setTargetAtTime(dFx.echoTimeSec, now, 0.05);
    strip.delayFeedback.gain.setTargetAtTime(active ? dFx.echoFeedback : 0, now, tc);
    strip.echoWetGain.gain.setTargetAtTime(active ? dFx.echoMix : 0, now, tc);

    // Reverb
    strip.reverbWetGain.gain.setTargetAtTime(active ? dFx.reverbMix : 0, now, tc);

    // Stereo Pan
    strip.pannerNode.pan.setTargetAtTime(active ? dFx.pan : 0, now, tc);

    // Equal-power crossfader gain
    const xf = computeCrossfaderGains(this.crossfaderPosition);
    const xfGain = deck === 'A' ? xf.gainA : xf.gainB;
    strip.channelGainNode.gain.setTargetAtTime(xfGain, now, 0.02);
  }

  private applyFxNodes(): void {
    const ctx = this.ctx;
    if (!ctx) return;
    const now = ctx.currentTime;
    const tc = 0.03;
    const active = !this.fx.bypass;

    this.applyStripNodes('A');
    this.applyStripNodes('B');

    // Compressor / Limiter
    if (this.compressorNode) {
      const comp = active && this.fx.compressorEnabled;
      this.compressorNode.threshold.setTargetAtTime(comp ? -10 : 0, now, tc);
      this.compressorNode.ratio.setTargetAtTime(comp ? 6 : 1, now, tc);
    }

    // Reset noise gate open when disabled or bypassed
    if (this.noiseGateNode && (!active || !this.fx.noiseGateEnabled)) {
      this.noiseGateOpen = true;
      this.noiseGateNode.gain.setTargetAtTime(1, now, 0.02);
    }

    // Muted region silence gate + live per-clip fade envelope
    if (this.gainNode) {
      const targetGain = this.regionMuted ? 0 : this.envelopeGain;
      this.gainNode.gain.setTargetAtTime(targetGain, now, this.regionMuted ? 0.015 : 0.025);
    }

    // Master 5-band EQ (respects bypass state)
    this.filters.forEach((filter, idx) => {
      filter.gain.setTargetAtTime(active ? this.gains[idx] : 0, now, tc);
    });

    if (this.sfxGainNode) {
      this.sfxGainNode.gain.setTargetAtTime(this.fx.sfxVolume, now, tc);
    }
  }

  /** Attach an HTMLAudioElement to a specific independent Deck A or Deck B FX strip. */
  public attachDeckElement(deck: DeckId, el: HTMLAudioElement | null): void {
    if (!el) return;
    if (!this.ensureGraph() || !this.ctx || !this.strips) return;

    const existing = this.sourceMap.get(el);
    if (existing) {
      const prevDeck = this.sourceDeckMap.get(el);
      if (prevDeck !== deck) {
        try {
          existing.disconnect();
          existing.connect(this.strips[deck].inputNode);
          this.sourceDeckMap.set(el, deck);
        } catch {
          // ignore routing failure
        }
      }
      return;
    }

    try {
      const source = this.ctx.createMediaElementSource(el);
      source.connect(this.strips[deck].inputNode);
      this.sourceMap.set(el, source);
      this.sourceDeckMap.set(el, deck);
      this.attachedCount += 1;
    } catch {
      // Ignore if element is already bound in another context or browser blocks Web Audio routing
    }
  }

  /** Legacy helper attaching an audio element to Deck A (preserves backwards compatibility). */
  public attachElement(el: HTMLAudioElement | null): void {
    this.attachDeckElement('A', el);
  }

  public setActiveDeck(deck: DeckId): void {
    if (this.activeDeck === deck) return;
    this.activeDeck = deck;
    this.applyStripNodes('A');
    this.applyStripNodes('B');
  }

  public getActiveDeck(): DeckId {
    return this.activeDeck;
  }

  public setCrossfader(position: number): number {
    const clamped = Math.max(-1, Math.min(1, Number.isFinite(position) ? position : 0));
    this.crossfaderPosition = Number(clamped.toFixed(2));
    this.applyStripNodes('A');
    this.applyStripNodes('B');
    return this.crossfaderPosition;
  }

  public getCrossfader(): number {
    return this.crossfaderPosition;
  }

  public async resume(): Promise<void> {
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch {
        // Ignore autoplay resume errors until next user gesture
      }
    }
  }

  public getFxState(): AutomixFxState {
    return { ...this.fx };
  }

  public getDeckFxState(deck: DeckId): DeckFxState {
    return { ...this.deckFx[deck] };
  }

  public getAllDeckFxStates(): { A: DeckFxState; B: DeckFxState } {
    return { A: { ...this.deckFx.A }, B: { ...this.deckFx.B } };
  }

  public updateDeckFx(deck: DeckId, patch: Partial<DeckFxState>): DeckFxState {
    this.deckFx[deck] = clampDeckFxState({ ...this.deckFx[deck], ...patch });
    this.applyStripNodes(deck);
    this.persistDeckFx();
    return this.getDeckFxState(deck);
  }

  public resetDeckFx(deck: DeckId): DeckFxState {
    this.deckFx[deck] = { ...DEFAULT_DECK_FX_STATE };
    this.applyStripNodes(deck);
    this.persistDeckFx();
    return this.getDeckFxState(deck);
  }

  public updateFx(patch: Partial<AutomixFxState>): AutomixFxState {
    const nextPadVols = patch.sfxPadVolumes
      ? { ...this.fx.sfxPadVolumes, ...patch.sfxPadVolumes }
      : this.fx.sfxPadVolumes;
    this.fx = clampFxState({ ...this.fx, ...patch, sfxPadVolumes: nextPadVols });

    // Mirror shared master FX controls to both deck strips so global edits remain intuitive
    const deckPatch: Partial<DeckFxState> = {};
    const deckKeys: Array<keyof DeckFxState> = [
      'filterType',
      'filterFreq',
      'filterQ',
      'gainDb',
      'noiseCleanup',
      'vocalReduce',
      'pan',
      'echoMix',
      'echoTimeSec',
      'echoFeedback',
      'reverbMix',
      'speed',
      'keylock',
    ];
    for (const key of deckKeys) {
      if (key in patch) {
        (deckPatch as Record<string, unknown>)[key] = this.fx[key];
      }
    }
    if (Object.keys(deckPatch).length > 0) {
      this.deckFx.A = clampDeckFxState({ ...this.deckFx.A, ...deckPatch });
      this.deckFx.B = clampDeckFxState({ ...this.deckFx.B, ...deckPatch });
      this.persistDeckFx();
    }

    this.applyFxNodes();
    this.persistFx();
    return this.getFxState();
  }

  public updateSfxPadVolume(sound: SfxSoundId, volume: number): AutomixFxState {
    return this.updateFx({
      sfxPadVolumes: {
        ...this.fx.sfxPadVolumes,
        [sound]: Math.max(0, Math.min(1, Number.isFinite(volume) ? volume : 0.8)),
      },
    });
  }

  public resetFx(): AutomixFxState {
    this.fx = { ...DEFAULT_FX_STATE };
    this.deckFx = { A: { ...DEFAULT_DECK_FX_STATE }, B: { ...DEFAULT_DECK_FX_STATE } };
    this.crossfaderPosition = 0;
    this.applyFxNodes();
    this.persistFx();
    this.persistDeckFx();
    return this.getFxState();
  }

  public setAutoNormalizeFactor(factor: number): void {
    const safe = Number.isFinite(factor) ? Math.max(0.5, Math.min(1.8, factor)) : 1;
    if (Math.abs(safe - this.autoNormalizeFactor) < 0.01) return;
    this.autoNormalizeFactor = safe;
    this.applyStripNodes(this.activeDeck);
  }

  public setRegionMuted(muted: boolean): void {
    if (this.regionMuted === muted) return;
    this.regionMuted = muted;
    this.applyFxNodes();
  }

  public setEnvelopeGain(factor: number): void {
    const safe = Number.isFinite(factor) ? Math.max(0, Math.min(1, factor)) : 1;
    if (Math.abs(safe - this.envelopeGain) < 0.008) return;
    this.envelopeGain = safe;
    if (this.ctx && this.gainNode) {
      const targetGain = this.regionMuted ? 0 : this.envelopeGain;
      this.gainNode.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.025);
    }
  }

  /** Smoothly evaluate real-time noise gate against live audio RMS level. */
  public sampleNoiseGate(): void {
    if (!this.ctx || !this.noiseGateNode || !this.analyser) return;
    if (this.fx.bypass || !this.fx.noiseGateEnabled) {
      if (!this.noiseGateOpen) {
        this.noiseGateOpen = true;
        this.noiseGateNode.gain.setTargetAtTime(1, this.ctx.currentTime, 0.02);
      }
      return;
    }
    this.analyser.getByteTimeDomainData(this.waveData);
    let sumSq = 0;
    for (let i = 0; i < this.waveData.length; i += 1) {
      const s = (this.waveData[i] - 128) / 128;
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / Math.max(1, this.waveData.length));
    const rmsDb = rms > 1e-5 ? 20 * Math.log10(rms) : -100;
    const thresh = this.fx.noiseGateThresholdDb;
    const shouldOpen = this.noiseGateOpen ? rmsDb >= thresh - 3 : rmsDb >= thresh;
    if (shouldOpen !== this.noiseGateOpen) {
      this.noiseGateOpen = shouldOpen;
      this.noiseGateNode.gain.setTargetAtTime(
        shouldOpen ? 1 : 0.04,
        this.ctx.currentTime,
        shouldOpen ? 0.008 : 0.085
      );
    }
  }

  public stopSfx(sound: SfxSoundId): void {
    const stops = this.activeSfxStops.get(sound);
    if (!stops || stops.size === 0) return;
    for (const stopFn of Array.from(stops)) {
      try {
        stopFn();
      } catch {
        // already stopped
      }
    }
    stops.clear();
  }

  public stopAllSfx(): void {
    for (const id of Array.from(this.activeSfxStops.keys())) {
      this.stopSfx(id);
    }
  }

  public getActiveSfxIds(): SfxSoundId[] {
    const active: SfxSoundId[] = [];
    for (const [id, stops] of this.activeSfxStops.entries()) {
      if (stops.size > 0) active.push(id);
    }
    return active;
  }

  /** Trigger an instant synthesized DJ sound effect on the limiter-protected SFX bus. */
  public async triggerSfx(sound: SfxSoundId, customVolume?: number): Promise<void> {
    if (!this.ensureGraph() || !this.ctx || !this.sfxGainNode) return;
    await this.resume();

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const out = ctx.createGain();
    const padVol = this.fx.sfxPadVolumes?.[sound] ?? 0.85;
    const vol =
      customVolume !== undefined ? Math.max(0, Math.min(1, customVolume)) : Math.max(0, Math.min(1, padVol));
    out.gain.value = vol;
    out.connect(this.sfxGainNode);

    const nodesToStop: Array<OscillatorNode | AudioBufferSourceNode> = [];
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      for (const n of nodesToStop) {
        try {
          n.stop();
        } catch {
          // already ended
        }
      }
      try {
        out.disconnect();
      } catch {
        // ignore
      }
      this.activeSfxStops.get(sound)?.delete(cleanup);
    };
    if (!this.activeSfxStops.has(sound)) {
      this.activeSfxStops.set(sound, new Set());
    }
    this.activeSfxStops.get(sound)!.add(cleanup);

    const makeNoiseBuffer = (durationSec: number) => {
      const buf = ctx.createBuffer(1, Math.max(1, Math.floor(ctx.sampleRate * durationSec)), ctx.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < data.length; i += 1) data[i] = Math.random() * 2 - 1;
      return buf;
    };

    switch (sound) {
      case 'airhorn': {
        const freqs = [349, 440, 523, 659];
        freqs.forEach((f, idx) => {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = idx % 2 === 0 ? 'sawtooth' : 'square';
          osc.frequency.setValueAtTime(f * 0.96, now);
          osc.frequency.exponentialRampToValueAtTime(f, now + 0.04);
          osc.frequency.setValueAtTime(f * 0.99, now + 0.52);
          g.gain.setValueAtTime(0.001, now);
          g.gain.linearRampToValueAtTime(0.14, now + 0.02);
          g.gain.setValueAtTime(0.12, now + 0.45);
          g.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
          osc.connect(g);
          g.connect(out);
          nodesToStop.push(osc);
          osc.start(now);
          osc.stop(now + 0.8);
        });
        window.setTimeout(cleanup, 840);
        break;
      }
      case 'siren': {
        const osc = ctx.createOscillator();
        const lfo = ctx.createOscillator();
        const lfoGain = ctx.createGain();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.value = 720;
        lfo.frequency.value = 3.2;
        lfoGain.gain.value = 260;
        lfo.connect(lfoGain);
        lfoGain.connect(osc.frequency);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.22, now + 0.05);
        g.gain.setValueAtTime(0.2, now + 1.0);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.25);
        osc.connect(g);
        g.connect(out);
        nodesToStop.push(osc, lfo);
        osc.start(now);
        lfo.start(now);
        osc.stop(now + 1.28);
        lfo.stop(now + 1.28);
        window.setTimeout(cleanup, 1320);
        break;
      }
      case 'riser': {
        const src = ctx.createBufferSource();
        src.buffer = makeNoiseBuffer(1.8);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 3.5;
        bp.frequency.setValueAtTime(220, now);
        bp.frequency.exponentialRampToValueAtTime(5200, now + 1.65);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.01, now);
        g.gain.exponentialRampToValueAtTime(0.38, now + 1.55);
        g.gain.exponentialRampToValueAtTime(0.001, now + 1.8);
        src.connect(bp);
        bp.connect(g);
        g.connect(out);
        nodesToStop.push(src);
        src.start(now);
        src.stop(now + 1.82);
        window.setTimeout(cleanup, 1860);
        break;
      }
      case 'drop': {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(160, now);
        osc.frequency.exponentialRampToValueAtTime(34, now + 0.72);
        g.gain.setValueAtTime(0.55, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        osc.connect(g);
        g.connect(out);
        nodesToStop.push(osc);
        osc.start(now);
        osc.stop(now + 0.95);
        window.setTimeout(cleanup, 1000);
        break;
      }
      case 'sweep': {
        const src = ctx.createBufferSource();
        src.buffer = makeNoiseBuffer(0.9);
        const hp = ctx.createBiquadFilter();
        hp.type = 'lowpass';
        hp.Q.value = 2.2;
        hp.frequency.setValueAtTime(4800, now);
        hp.frequency.exponentialRampToValueAtTime(180, now + 0.85);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.32, now);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
        src.connect(hp);
        hp.connect(g);
        g.connect(out);
        nodesToStop.push(src);
        src.start(now);
        src.stop(now + 0.92);
        window.setTimeout(cleanup, 960);
        break;
      }
      case 'applause': {
        for (let i = 0; i < 6; i += 1) {
          const offset = i * 0.09 + Math.random() * 0.04;
          const src = ctx.createBufferSource();
          src.buffer = makeNoiseBuffer(0.18);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1100 + Math.random() * 900;
          bp.Q.value = 1.1;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.001, now + offset);
          g.gain.linearRampToValueAtTime(0.24, now + offset + 0.02);
          g.gain.exponentialRampToValueAtTime(0.001, now + offset + 0.32);
          src.connect(bp);
          bp.connect(g);
          g.connect(out);
          nodesToStop.push(src);
          src.start(now + offset);
          src.stop(now + offset + 0.34);
        }
        window.setTimeout(cleanup, 1000);
        break;
      }
      case 'whip': {
        const src = ctx.createBufferSource();
        src.buffer = makeNoiseBuffer(0.26);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.Q.value = 5;
        bp.frequency.setValueAtTime(550, now);
        bp.frequency.exponentialRampToValueAtTime(3600, now + 0.08);
        bp.frequency.exponentialRampToValueAtTime(750, now + 0.24);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.42, now + 0.07);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
        src.connect(bp);
        bp.connect(g);
        g.connect(out);
        nodesToStop.push(src);
        src.start(now);
        src.stop(now + 0.28);
        window.setTimeout(cleanup, 340);
        break;
      }
      case 'beep': {
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(1040, now);
        g.gain.setValueAtTime(0.001, now);
        g.gain.linearRampToValueAtTime(0.26, now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
        osc.connect(g);
        g.connect(out);
        nodesToStop.push(osc);
        osc.start(now);
        osc.stop(now + 0.18);
        window.setTimeout(cleanup, 240);
        break;
      }
    }
  }

  public getGains(): [number, number, number, number, number] {
    return [...this.gains] as [number, number, number, number, number];
  }

  public getPreset(): EqPresetId {
    return this.preset;
  }

  public setBand(index: number, gainDb: number): [number, number, number, number, number] {
    if (index < 0 || index >= 5) return this.getGains();
    const clamped = clampEqGain(gainDb);
    const next = [...this.gains] as [number, number, number, number, number];
    next[index] = clamped;
    this.gains = next;
    this.preset = matchEqPreset(next);

    if (this.filters[index]) {
      this.filters[index].gain.setTargetAtTime(
        this.fx.bypass ? 0 : clamped,
        this.ctx?.currentTime ?? 0,
        0.02
      );
    }
    this.persistEq();
    return this.getGains();
  }

  public applyPreset(presetId: Exclude<EqPresetId, 'custom'>): [number, number, number, number, number] {
    const found = EQ_PRESETS.find((p) => p.id === presetId) || EQ_PRESETS[0];
    this.gains = [...found.gains] as [number, number, number, number, number];
    this.preset = found.id;
    const now = this.ctx?.currentTime ?? 0;
    this.gains.forEach((g, idx) => {
      if (this.filters[idx]) {
        this.filters[idx].gain.setTargetAtTime(this.fx.bypass ? 0 : g, now, 0.02);
      }
    });
    this.persistEq();
    return this.getGains();
  }

  public hasActiveSignal(): boolean {
    return Boolean(this.analyser && this.ctx && this.ctx.state === 'running' && this.attachedCount > 0);
  }

  public getDiagnostics(): {
    contextState: AudioContextState | 'uninitialized' | 'unsupported';
    sampleRate: number | null;
    baseLatencyMs: number | null;
    outputLatencyMs: number | null;
    attachedDecks: number;
    bypass: boolean;
    crossfader: number;
    keylockSupported: boolean;
  } {
    const ctx = this.ctx;
    const rawBase = ctx && 'baseLatency' in ctx ? ctx.baseLatency : undefined;
    const rawOut =
      ctx && 'outputLatency' in ctx
        ? (ctx as AudioContext & { outputLatency?: number }).outputLatency
        : undefined;
    return {
      contextState: this.disabled ? 'unsupported' : ctx ? ctx.state : 'uninitialized',
      sampleRate: ctx ? ctx.sampleRate : null,
      baseLatencyMs:
        typeof rawBase === 'number' && Number.isFinite(rawBase)
          ? Math.round(rawBase * 10000) / 10
          : null,
      outputLatencyMs:
        typeof rawOut === 'number' && Number.isFinite(rawOut)
          ? Math.round(rawOut * 10000) / 10
          : null,
      attachedDecks: this.attachedCount,
      bypass: this.fx.bypass,
      crossfader: this.crossfaderPosition,
      keylockSupported: isKeylockSupported(),
    };
  }

  public readFrequencyData(): Uint8Array | null {
    if (!this.analyser) return null;
    this.analyser.getByteFrequencyData(this.freqData);
    return this.freqData;
  }

  public readWaveformData(): Uint8Array | null {
    if (!this.analyser) return null;
    this.analyser.getByteTimeDomainData(this.waveData);
    return this.waveData;
  }

  public readBassEnergy(): number {
    const freq = this.readFrequencyData();
    if (!freq) return 0;
    return computeBassEnergy(freq);
  }

  /** Compute live Low / Mid / High band energy (0..1), peak dBFS, clip flag & real-time transient detection. */
  public readBandLevels(): {
    low: number;
    mid: number;
    high: number;
    peak: number;
    peakDb: number;
    isClipping: boolean;
    transient: boolean;
  } {
    if (!this.analyser || !this.ctx || this.ctx.state !== 'running') {
      return { low: 0, mid: 0, high: 0, peak: 0, peakDb: -60, isClipping: false, transient: false };
    }
    this.analyser.getByteFrequencyData(this.freqData);
    this.analyser.getByteTimeDomainData(this.waveData);
    const len = this.freqData.length;
    const lowEnd = Math.max(1, Math.floor(len * 0.09));
    const midEnd = Math.max(lowEnd + 1, Math.floor(len * 0.36));

    const avgSlice = (start: number, end: number) => {
      let sum = 0;
      const count = Math.max(1, end - start);
      for (let i = start; i < end; i += 1) sum += this.freqData[i] || 0;
      return Math.max(0, Math.min(1, sum / (count * 255)));
    };

    let peak = 0;
    for (let i = 0; i < this.waveData.length; i += 1) {
      const amp = Math.abs((this.waveData[i] - 128) / 128);
      if (amp > peak) peak = amp;
    }
    const low = avgSlice(0, lowEnd);
    const mid = avgSlice(lowEnd, midEnd);
    const high = avgSlice(midEnd, len);

    // Real-time kick/transient spike detection with cooldown
    const energy = low * 0.7 + mid * 0.3;
    const nowPerf = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const jump = energy - this.prevTransientEnergy;
    const isHit = jump > 0.14 && energy > 0.34 && nowPerf - this.lastTransientAt > 140;
    if (isHit) {
      this.lastTransientAt = nowPerf;
    }
    this.prevTransientEnergy = this.prevTransientEnergy * 0.76 + energy * 0.24;

    const peakDb = peak > 1e-4 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    return {
      low,
      mid,
      high,
      peak,
      peakDb,
      isClipping: peak >= 0.96,
      transient: isHit || nowPerf - this.lastTransientAt < 110,
    };
  }

  /**
   * Read true stereo L/R FFT & floating-point time-domain buffers plus live metrics.
   * Uses a side-chain ChannelSplitterNode off safetyLimiterNode so audio output is untouched.
   */
  public readStereoSpectralData(): StereoSpectralFrame {
    const running = Boolean(
      this.ctx &&
        this.ctx.state === 'running' &&
        this.analyserL &&
        this.analyserR &&
        this.stereoSplitter
    );
    if (!running || !this.ctx || !this.analyserL || !this.analyserR) {
      this.stereoFreqL.fill(0);
      this.stereoFreqR.fill(0);
      this.stereoWaveL.fill(0);
      this.stereoWaveR.fill(0);
      return {
        active: false,
        sampleRate: this.ctx?.sampleRate || 44100,
        fftSize: 1024,
        freqL: this.stereoFreqL,
        freqR: this.stereoFreqR,
        waveL: this.stereoWaveL,
        waveR: this.stereoWaveR,
        peak: 0,
        peakDb: -60,
        rms: 0,
        rmsDb: -60,
        peakL: 0,
        peakR: 0,
        correlation: 0,
        isClipping: false,
      };
    }

    this.analyserL.getByteFrequencyData(this.stereoFreqL);
    this.analyserR.getByteFrequencyData(this.stereoFreqR);
    this.analyserL.getFloatTimeDomainData(this.stereoWaveL);
    this.analyserR.getFloatTimeDomainData(this.stereoWaveR);

    const n = this.stereoWaveL.length;
    let peakL = 0;
    let peakR = 0;
    let sumSqL = 0;
    let sumSqR = 0;
    let sumLR = 0;

    for (let i = 0; i < n; i += 1) {
      const l = this.stereoWaveL[i];
      const r = this.stereoWaveR[i];
      const al = Math.abs(l);
      const ar = Math.abs(r);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
      sumSqL += l * l;
      sumSqR += r * r;
      sumLR += l * r;
    }

    const peak = Math.max(peakL, peakR);
    const rms = Math.sqrt((sumSqL + sumSqR) / Math.max(1, n * 2));
    const denom = Math.sqrt(sumSqL * sumSqR);
    const correlation = denom > 1e-8 ? Math.max(-1, Math.min(1, sumLR / denom)) : 0;
    const peakDb = peak > 1e-4 ? Math.max(-60, 20 * Math.log10(peak)) : -60;
    const rmsDb = rms > 1e-4 ? Math.max(-60, 20 * Math.log10(rms)) : -60;

    return {
      active: true,
      sampleRate: this.ctx.sampleRate,
      fftSize: this.analyserL.fftSize,
      freqL: this.stereoFreqL,
      freqR: this.stereoFreqR,
      waveL: this.stereoWaveL,
      waveR: this.stereoWaveR,
      peak,
      peakDb,
      rms,
      rmsDb,
      peakL,
      peakR,
      correlation,
      isClipping: peak >= 0.985,
    };
  }

  /**
   * Read independent real-time FFT + waveform + Low/Mid/High spectral bands for a single Deck (A or B).
   * Tapped post-FX, pre-crossfader so both decks display live spectral activity during transitions.
   */
  public readDeckSpectralFrame(deck: DeckId): DeckSpectralFrame {
    const strip = this.strips?.[deck];
    const analyser = strip?.analyserNode;
    const freqBuf = this.deckFreqData[deck];
    const waveBuf = this.deckWaveData[deck];
    const running = Boolean(this.ctx && this.ctx.state === 'running' && analyser);

    if (!running || !this.ctx || !analyser) {
      freqBuf.fill(0);
      waveBuf.fill(128);
      return {
        deck,
        active: false,
        hasSignal: false,
        sampleRate: this.ctx?.sampleRate || 48000,
        fftSize: analyser?.fftSize || 512,
        freq: freqBuf,
        wave: waveBuf,
        low: 0,
        mid: 0,
        high: 0,
        lowDb: -60,
        midDb: -60,
        highDb: -60,
        peak: 0,
        peakDb: -60,
        isClipping: false,
        dominant: 'none',
      };
    }

    analyser.getByteFrequencyData(freqBuf);
    analyser.getByteTimeDomainData(waveBuf);

    let timePeak = 0;
    for (let i = 0; i < waveBuf.length; i += 1) {
      const amp = Math.abs((waveBuf[i] - 128) / 128);
      if (amp > timePeak) timePeak = amp;
    }

    const bands = computeSpectralBands(freqBuf, this.ctx.sampleRate, analyser.fftSize);
    const peak = Math.max(timePeak, bands.peak * 0.72);
    const peakDb = peak > 1e-4 ? Math.max(-60, Math.min(0, 20 * Math.log10(peak))) : -60;

    return {
      deck,
      active: true,
      hasSignal: timePeak > 0.008 || bands.peak > 0.025,
      sampleRate: this.ctx.sampleRate,
      fftSize: analyser.fftSize,
      freq: freqBuf,
      wave: waveBuf,
      low: bands.low,
      mid: bands.mid,
      high: bands.high,
      lowDb: bands.lowDb,
      midDb: bands.midDb,
      highDb: bands.highDb,
      peak,
      peakDb,
      isClipping: timePeak >= 0.97,
      dominant: bands.dominant,
    };
  }

  public readAllDecksSpectralFrames(): { A: DeckSpectralFrame; B: DeckSpectralFrame } {
    return {
      A: this.readDeckSpectralFrame('A'),
      B: this.readDeckSpectralFrame('B'),
    };
  }

  private persistEq(): void {
    try {
      localStorage.setItem(
        EQ_STORAGE_KEY,
        JSON.stringify({ gains: this.gains, preset: this.preset })
      );
    } catch {
      // ignore storage quota errors
    }
  }

  private persistFx(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(FX_STORAGE_KEY, JSON.stringify(this.fx));
    } catch {
      // ignore storage quota errors
    }
  }

  private persistDeckFx(): void {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(DECK_FX_STORAGE_KEY, JSON.stringify(this.deckFx));
    } catch {
      // ignore storage quota errors
    }
  }
}

export interface StereoSpectralFrame {
  active: boolean;
  sampleRate: number;
  fftSize: number;
  freqL: Uint8Array;
  freqR: Uint8Array;
  waveL: Float32Array;
  waveR: Float32Array;
  peak: number;
  peakDb: number;
  rms: number;
  rmsDb: number;
  peakL: number;
  peakR: number;
  correlation: number;
  isClipping: boolean;
}

export interface DeckSpectralFrame {
  deck: DeckId;
  active: boolean;
  hasSignal: boolean;
  sampleRate: number;
  fftSize: number;
  freq: Uint8Array;
  wave: Uint8Array;
  low: number;
  mid: number;
  high: number;
  lowDb: number;
  midDb: number;
  highDb: number;
  peak: number;
  peakDb: number;
  isClipping: boolean;
  dominant: DominantBand;
}

export const audioFxEngine = new AudioFxEngine();
