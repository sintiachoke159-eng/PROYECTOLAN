export type AudioContainerFormat =
  | 'MP3'
  | 'FLAC'
  | 'WAV'
  | 'OGG'
  | 'M4A'
  | 'AIFF'
  | 'AAC'
  | 'OPUS'
  | 'WEBM'
  | 'AUDIO';

export interface ClippingEvent {
  timeSec: number;
  peakDbfs: number;
  channel: number | 'both';
}

export interface WaveformAnalysisOptions {
  /** Number of visual bins to generate for peaks/RMS curves (default: 480). */
  bins?: number;
  /** Sample amplitude threshold considered digital clipping (default: 0.999). */
  clipThreshold?: number;
  /** Minimum spacing in seconds between recorded clipping timestamps (default: 0.05). */
  clipMergeGapSec?: number;
  /** Max number of clipping timestamps returned to keep memory bounded (default: 1000). */
  maxClippingEvents?: number;
  /** Optional abort signal to cancel reading/analysis. */
  signal?: AbortSignal;
}

export interface WaveformAnalysisResult {
  fileName: string;
  format: AudioContainerFormat;
  mimeType: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  bitDepth: number | null;
  fileSizeBytes: number;
  /** Highest raw decoded sample peak in dBFS WITHOUT clamping beforehand (can exceed 0 dBFS on lossy codecs). */
  peakDbfs: number;
  /** Raw linear peak amplitude (unclamped). */
  peakLinear: number;
  /** Estimated inter-sample true peak in dBFS via 4x Catmull-Rom interpolation. */
  truePeakDbfs: number;
  /** Raw estimated true peak amplitude (unclamped). */
  truePeakLinear: number;
  /** Global RMS level across all channels in dBFS. */
  rmsDbfs: number;
  /** Raw linear RMS amplitude. */
  rmsLinear: number;
  /** Dynamic crest factor: peakDbfs - rmsDbfs (in dB). */
  crestFactorDb: number;
  /** True when peak reaches near/above 0 dBFS or clipping samples were detected. */
  clippingProbable: boolean;
  /** Total individual samples across channels meeting or exceeding clipThreshold. */
  clippedSamples: number;
  /** Total samples inspected across channels. */
  totalSamples: number;
  /** Percentage of samples clipping (0..100). */
  clippingPercent: number;
  /** Merged clipping timestamps in seconds sorted chronologically. */
  clippingTimestamps: number[];
  /** Detailed clipping events (timestamp, peak dBFS, channel). */
  clippingEvents: ClippingEvent[];
  /** True when clippingTimestamps were capped at maxClippingEvents. */
  clippingTruncated: boolean;
  /** Mono and stereo normalized peak envelopes (0..1) for waveform canvas rendering. */
  peaks: Float32Array;
  peaksL: Float32Array;
  peaksR: Float32Array;
  /** Mono and stereo RMS envelopes (0..1) for RMS view rendering. */
  rms: Float32Array;
  rmsL: Float32Array;
  rmsR: Float32Array;
  /** Non-fatal notices (e.g. AIFF compatibility note or very large file stride note). */
  warnings: string[];
  /** True when adaptive stride was used for very long/large audio files. */
  usedStride: boolean;
  /** True when an uncompressed AIFF/AIF file was decoded by the built-in JS PCM fallback. */
  aiffDecodedViaFallback?: boolean;
}

export const SUPPORTED_WAVEFORM_FORMATS: AudioContainerFormat[] = [
  'MP3',
  'FLAC',
  'WAV',
  'OGG',
  'M4A',
  'AIFF',
];

export const WAVEFORM_AUDIO_EXT_REGEX = /\.(mp3|flac|wav|ogg|m4a|aiff|aif|aac|opus|webm)$/i;

const SILENCE_FLOOR_DBFS = -120;
const DEFAULT_BINS = 480;
const DEFAULT_CLIP_THRESHOLD = 0.999;
const DEFAULT_CLIP_MERGE_GAP_SEC = 0.05;
const DEFAULT_MAX_CLIP_EVENTS = 1000;
const LARGE_FILE_WARNING_BYTES = 100 * 1024 * 1024; // 100 MB
const MAX_EXACT_INSPECT_SAMPLES = 48_000 * 60 * 25; // ~25 min @ 48 kHz per channel before stride

function linearToDbfs(amp: number): number {
  if (!Number.isFinite(amp) || amp <= 0) return SILENCE_FLOOR_DBFS;
  return Math.max(SILENCE_FLOOR_DBFS, 20 * Math.log10(amp));
}

function roundTo(value: number, decimals: number): number {
  const factor = Math.pow(10, decimals);
  return Math.round(value * factor) / factor;
}

export function formatTimeWithTenths(sec: number): string {
  const safe = Number.isFinite(sec) && sec > 0 ? sec : 0;
  const mins = Math.floor(safe / 60);
  const rem = safe - mins * 60;
  const wholeSecs = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSecs) * 10);
  if (mins >= 60) {
    const hrs = Math.floor(mins / 60);
    const m = mins % 60;
    return `${hrs}:${String(m).padStart(2, '0')}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
  }
  return `${mins}:${String(wholeSecs).padStart(2, '0')}.${tenths}`;
}

export function formatFileSizeMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toFixed(1)} MB`;
}

export function classifyCrestFactor(db: number): {
  label: string;
  description: string;
  tone: 'danger' | 'warn' | 'good';
} {
  if (db <= 0) {
    return { label: 'Silencio', description: 'Sin energía dinámica medible.', tone: 'warn' };
  }
  if (db < 7) {
    return {
      label: 'Muy comprimido',
      description: 'Típico de masters al límite («bloque sólido»). Riesgo de fatiga auditiva.',
      tone: 'danger',
    };
  }
  if (db < 10) {
    return {
      label: 'Comprimido moderno',
      description: 'Habitual en pop, urbano y electrónica comercial con volumen alto.',
      tone: 'warn',
    };
  }
  if (db <= 16) {
    return {
      label: 'Dinámica equilibrada',
      description: 'Buen balance entre pegada, volumen percibido y aire dinámico.',
      tone: 'good',
    };
  }
  return {
    label: 'Muy dinámico',
    description: 'Amplio margen entre picos y volumen medio (clásica, jazz, voz limpia).',
    tone: 'good',
  };
}

export function detectAudioFormat(file: Pick<File, 'name' | 'type'>): AudioContainerFormat {
  const name = (file.name || '').toLowerCase();
  const type = (file.type || '').toLowerCase();

  if (/\.(aiff|aif|aifc)$/.test(name) || type.includes('aiff')) return 'AIFF';
  if (/\.mp3$/.test(name) || type.includes('mpeg') || type.includes('mp3')) return 'MP3';
  if (/\.flac$/.test(name) || type.includes('flac')) return 'FLAC';
  if (/\.wav$/.test(name) || type.includes('wav') || type.includes('wave')) return 'WAV';
  if (/\.ogg$/.test(name) || type.includes('ogg')) return 'OGG';
  if (/\.m4a$/.test(name) || type.includes('mp4') || type.includes('m4a')) return 'M4A';
  if (/\.aac$/.test(name) || type.includes('aac')) return 'AAC';
  if (/\.opus$/.test(name) || type.includes('opus')) return 'OPUS';
  if (/\.webm$/.test(name) || type.includes('webm')) return 'WEBM';
  return 'AUDIO';
}

export function isSupportedWaveformFile(file: Pick<File, 'name' | 'type'>): boolean {
  const type = (file.type || '').toLowerCase();
  if (type.startsWith('audio/')) return true;
  return WAVEFORM_AUDIO_EXT_REGEX.test(file.name || '');
}

/** Check whether the current browser reports likely support for AIFF playback/decoding. */
export function canBrowserLikelyDecodeAiff(): boolean {
  if (typeof document === 'undefined') return false;
  const audio = document.createElement('audio');
  return Boolean(
    audio.canPlayType('audio/aiff') ||
      audio.canPlayType('audio/x-aiff') ||
      audio.canPlayType('audio/aif')
  );
}

/** Read 4-byte ASCII FourCC from DataView. */
function readAscii4(view: DataView, offset: number): string {
  if (offset + 4 > view.byteLength) return '';
  return String.fromCharCode(
    view.getUint8(offset),
    view.getUint8(offset + 1),
    view.getUint8(offset + 2),
    view.getUint8(offset + 3)
  );
}

/** Read 80-bit IEEE 754 extended float (used for AIFF sampleRate inside COMM chunk). */
function readIeeeExtended80(view: DataView, offset: number): number {
  if (offset + 10 > view.byteLength) return 0;
  const expRaw = view.getUint16(offset, false);
  const sign = (expRaw & 0x8000) !== 0 ? -1 : 1;
  const exponent = expRaw & 0x7fff;
  const hiMant = view.getUint32(offset + 2, false);
  const loMant = view.getUint32(offset + 6, false);

  if (exponent === 0 && hiMant === 0 && loMant === 0) return 0;
  if (exponent === 0x7fff) return 0;

  const val = hiMant * Math.pow(2, exponent - 16383 - 31) + loMant * Math.pow(2, exponent - 16383 - 63);
  return sign * val;
}

/** Inspect WAV, FLAC, or AIFF/AIF binary headers to extract real bit depth (e.g. 16, 24, 32). */
export function inspectAudioBitDepth(
  buffer: ArrayBuffer,
  format: AudioContainerFormat
): number | null {
  if (!buffer || buffer.byteLength < 12) return null;
  const view = new DataView(buffer);

  try {
    if (format === 'WAV' || readAscii4(view, 0) === 'RIFF') {
      if (readAscii4(view, 0) !== 'RIFF' || readAscii4(view, 8) !== 'WAVE') return null;
      let offset = 12;
      while (offset + 8 <= view.byteLength) {
        const chunkId = readAscii4(view, offset);
        const chunkSize = view.getUint32(offset + 4, true);
        if (chunkId === 'fmt ' && offset + 24 <= view.byteLength) {
          const bits = view.getUint16(offset + 22, true);
          return bits >= 8 && bits <= 64 ? bits : null;
        }
        const next = offset + 8 + chunkSize + (chunkSize & 1);
        if (next <= offset) break;
        offset = next;
      }
      return null;
    }

    if (format === 'AIFF' || readAscii4(view, 0) === 'FORM') {
      const formType = readAscii4(view, 8);
      if (readAscii4(view, 0) !== 'FORM' || (formType !== 'AIFF' && formType !== 'AIFC')) return null;
      let offset = 12;
      while (offset + 8 <= view.byteLength) {
        const chunkId = readAscii4(view, offset);
        const chunkSize = view.getUint32(offset + 4, false);
        if (chunkId === 'COMM' && offset + 16 <= view.byteLength) {
          const bits = view.getUint16(offset + 14, false);
          return bits >= 8 && bits <= 64 ? bits : null;
        }
        const next = offset + 8 + chunkSize + (chunkSize & 1);
        if (next <= offset) break;
        offset = next;
      }
      return null;
    }

    if (format === 'FLAC' || readAscii4(view, 0) === 'fLaC') {
      if (readAscii4(view, 0) !== 'fLaC' || view.byteLength < 26) return null;
      const blockType = view.getUint8(4) & 0x7f;
      if (blockType === 0) {
        // STREAMINFO: bytes 12..13 hold sampleRate (20 bits), channels (3 bits), bps-1 (5 bits)
        const b12 = view.getUint8(4 + 4 + 12);
        const b13 = view.getUint8(4 + 4 + 13);
        const bitsPerSample = (((b12 & 0x01) << 4) | ((b13 >> 4) & 0x0f)) + 1;
        return bitsPerSample >= 4 && bitsPerSample <= 32 ? bitsPerSample : null;
      }
      return null;
    }
  } catch {
    return null;
  }

  return null;
}

export interface DecodedPcmData {
  channelData: Float32Array[];
  sampleRate: number;
  channels: number;
  bitDepth: number;
  durationSec: number;
}

/**
 * Pure JS decoder for uncompressed AIFF / AIFF-C (NONE, sowt, fl32) PCM files.
 * Allows Chrome and Firefox to analyze AIFF/AIF directly without Safari.
 */
export function decodeUncompressedAiff(buffer: ArrayBuffer): DecodedPcmData {
  if (!buffer || buffer.byteLength < 12) {
    throw new Error('Archivo AIFF inválido o truncado.');
  }
  const view = new DataView(buffer);
  const magic = readAscii4(view, 0);
  const formType = readAscii4(view, 8);
  if (magic !== 'FORM' || (formType !== 'AIFF' && formType !== 'AIFC')) {
    throw new Error('Cabecera FORM AIFF/AIFC no válida.');
  }

  let channels = 0;
  let numFrames = 0;
  let bitDepth = 0;
  let sampleRate = 0;
  let compression = 'NONE';
  let ssndDataOffset = -1;
  let ssndDataLength = 0;

  let offset = 12;
  while (offset + 8 <= view.byteLength) {
    const chunkId = readAscii4(view, offset);
    const chunkSize = view.getUint32(offset + 4, false);
    const payloadStart = offset + 8;

    if (chunkId === 'COMM' && payloadStart + 18 <= view.byteLength) {
      channels = view.getInt16(payloadStart, false);
      numFrames = view.getUint32(payloadStart + 2, false);
      bitDepth = view.getInt16(payloadStart + 6, false);
      sampleRate = Math.round(readIeeeExtended80(view, payloadStart + 8));
      if (formType === 'AIFC' && chunkSize >= 22 && payloadStart + 22 <= view.byteLength) {
        compression = readAscii4(view, payloadStart + 18);
      }
    } else if (chunkId === 'SSND' && payloadStart + 8 <= view.byteLength) {
      const ssndOffset = view.getUint32(payloadStart, false);
      ssndDataOffset = payloadStart + 8 + ssndOffset;
      ssndDataLength = Math.max(0, Math.min(chunkSize - 8 - ssndOffset, view.byteLength - ssndDataOffset));
    }

    const next = payloadStart + chunkSize + (chunkSize & 1);
    if (next <= offset) break;
    offset = next;
  }

  if (channels <= 0 || numFrames <= 0 || sampleRate <= 0 || ssndDataOffset < 0) {
    throw new Error('Metadatos AIFF incompletos (COMM/SSND ausente).');
  }

  const isLittleEndian = compression === 'sowt' || compression === 'twos' ? compression === 'sowt' : false;
  const isFloat32 = compression === 'fl32' || compression === 'FL32';
  const isUncompressed =
    compression === 'NONE' || compression === 'twos' || compression === 'sowt' || isFloat32;

  if (!isUncompressed) {
    throw new Error(`Compresión AIFF no soportada (${compression}). Convierte el archivo a WAV o FLAC.`);
  }

  if (bitDepth !== 8 && bitDepth !== 16 && bitDepth !== 24 && bitDepth !== 32) {
    throw new Error(`Profundidad de bits AIFF no soportada (${bitDepth}-bit).`);
  }

  const bytesPerSample = bitDepth / 8;
  const blockAlign = bytesPerSample * channels;
  const availableFrames = Math.min(numFrames, Math.floor(ssndDataLength / blockAlign));
  if (availableFrames <= 0) {
    throw new Error('El chunk SSND del archivo AIFF no contiene muestras válidas.');
  }

  const channelData: Float32Array[] = Array.from({ length: channels }, () => new Float32Array(availableFrames));
  let ptr = ssndDataOffset;

  for (let i = 0; i < availableFrames; i += 1) {
    for (let ch = 0; ch < channels; ch += 1) {
      let sample = 0;
      if (bitDepth === 8) {
        sample = view.getInt8(ptr) / 128;
      } else if (bitDepth === 16) {
        sample = view.getInt16(ptr, isLittleEndian) / 32768;
      } else if (bitDepth === 24) {
        const b0 = view.getUint8(ptr);
        const b1 = view.getUint8(ptr + 1);
        const b2 = view.getUint8(ptr + 2);
        let val = isLittleEndian ? b0 | (b1 << 8) | (b2 << 16) : (b0 << 16) | (b1 << 8) | b2;
        if (val & 0x800000) val -= 0x1000000;
        sample = val / 8388608;
      } else if (bitDepth === 32) {
        sample = isFloat32
          ? view.getFloat32(ptr, false)
          : view.getInt32(ptr, isLittleEndian) / 2147483648;
      }
      channelData[ch][i] = sample;
      ptr += bytesPerSample;
    }
  }

  return {
    channelData,
    sampleRate,
    channels,
    bitDepth,
    durationSec: availableFrames / sampleRate,
  };
}

/** Estimate inter-sample True Peak using 4x Catmull-Rom cubic interpolation across channels. */
export function estimateTruePeakLinear(channelData: Float32Array[], stride = 1): number {
  let maxTp = 0;
  for (let ch = 0; ch < channelData.length; ch += 1) {
    const data = channelData[ch];
    const len = data.length;
    if (len === 0) continue;
    for (let i = 0; i < len; i += stride) {
      const a0 = Math.abs(data[i]);
      if (a0 > maxTp) maxTp = a0;

      // Only interpolate around high-energy regions close to current max to stay very fast.
      if (a0 < Math.max(0.45, maxTp * 0.72) || i === 0 || i + 2 >= len) continue;
      const y0 = data[i - 1];
      const y1 = data[i];
      const y2 = data[i + 1];
      const y3 = data[i + 2];

      // Evaluate at fractional phases t = 0.25, 0.5, 0.75 (4x oversampling)
      for (const t of [0.25, 0.5, 0.75]) {
        const t2 = t * t;
        const t3 = t2 * t;
        const interp =
          0.5 *
          (2 * y1 +
            (-y0 + y2) * t +
            (2 * y0 - 5 * y1 + 4 * y2 - y3) * t2 +
            (-y0 + 3 * y1 - 3 * y2 + y3) * t3);
        const absInterp = Math.abs(interp);
        if (absInterp > maxTp) maxTp = absInterp;
      }
    }
  }
  return maxTp;
}

/** Create a detached-safe copy of an ArrayBuffer so the caller's source buffer is never modified. */
function cloneArrayBuffer(source: ArrayBuffer): ArrayBuffer {
  return source.slice(0);
}

function getAudioContextCtor(): typeof AudioContext | null {
  if (typeof window === 'undefined') return null;
  return (
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext ||
    null
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Análisis de forma de onda cancelado.', 'AbortError');
  }
}

export interface RawChannelAnalysisMeta {
  fileName: string;
  format: AudioContainerFormat;
  mimeType?: string;
  sampleRate: number;
  fileSizeBytes: number;
  bitDepth?: number | null;
  warnings?: string[];
  aiffDecodedViaFallback?: boolean;
}

/**
 * Pure channel analyzer (runs identically in browser and Node unit tests).
 * Measures peakDbfs, truePeakDbfs, rmsDbfs, crestFactorDb, clippingPercent and timestamps
 * WITHOUT clamping decoded sample amplitudes beforehand.
 */
export function analyzeRawChannels(
  sourceChannels: Float32Array[],
  meta: RawChannelAnalysisMeta,
  options: WaveformAnalysisOptions = {}
): WaveformAnalysisResult {
  const channels = sourceChannels.length;
  if (channels === 0 || sourceChannels[0].length === 0) {
    throw new Error('El archivo de audio no contiene muestras válidas.');
  }

  const bins = Math.max(64, Math.min(4096, Math.round(options.bins ?? DEFAULT_BINS)));
  const clipThreshold = Math.max(0.5, Math.min(1.5, options.clipThreshold ?? DEFAULT_CLIP_THRESHOLD));
  const clipMergeGapSec = Math.max(0.01, options.clipMergeGapSec ?? DEFAULT_CLIP_MERGE_GAP_SEC);
  const maxClippingEvents = Math.max(
    10,
    Math.min(10000, Math.round(options.maxClippingEvents ?? DEFAULT_MAX_CLIP_EVENTS))
  );
  const { signal } = options;

  const warnings = [...(meta.warnings || [])];
  const sampleRate = Math.max(1, meta.sampleRate);
  const frameCount = sourceChannels[0].length;
  const durationSec = frameCount / sampleRate;

  // Defensive clone via slice(0) so caller-owned buffers are never mutated.
  const channelData = sourceChannels.map((ch) => ch.slice(0));
  const chL = channelData[0];
  const chR = channels > 1 ? channelData[1] : chL;

  const stride =
    frameCount > MAX_EXACT_INSPECT_SAMPLES
      ? Math.max(2, Math.floor(frameCount / MAX_EXACT_INSPECT_SAMPLES))
      : 1;
  const usedStride = stride > 1;
  if (usedStride) {
    warnings.push(
      `Archivo muy largo (${Math.round(durationSec / 60)} min): se aplicó muestreo adaptativo (1 de cada ${stride} muestras) para mantener fluidez.`
    );
  }

  const peaksRaw = new Float32Array(bins);
  const peaksLRaw = new Float32Array(bins);
  const peaksRRaw = new Float32Array(bins);
  const rmsRaw = new Float32Array(bins);
  const rmsLRaw = new Float32Array(bins);
  const rmsRRaw = new Float32Array(bins);

  const blockSize = Math.max(1, frameCount / bins);

  // Global metrics WITHOUT clamping sample amplitudes beforehand!
  let globalPeakLinear = 0;
  let globalSumSq = 0;
  let totalSamples = 0;
  let clippedSamples = 0;

  const clippingEvents: ClippingEvent[] = [];
  let clippingTruncated = false;
  let lastClipTimeSec = -Infinity;

  for (let b = 0; b < bins; b += 1) {
    if (b % 64 === 0) throwIfAborted(signal);

    const start = Math.floor(b * blockSize);
    const end = b === bins - 1 ? frameCount : Math.min(frameCount, Math.floor((b + 1) * blockSize));

    let binPeakMono = 0;
    let binPeakL = 0;
    let binPeakR = 0;
    let binSumSqMono = 0;
    let binSumSqL = 0;
    let binSumSqR = 0;
    let binFrames = 0;

    for (let i = start; i < end; i += stride) {
      let frameClippedL = false;
      let frameClippedR = false;
      let frameMaxAbs = 0;
      let frameSumAbsSq = 0;

      for (let ch = 0; ch < channels; ch += 1) {
        const sample = channelData[ch][i];
        const abs = Math.abs(sample);

        if (abs > globalPeakLinear) globalPeakLinear = abs;
        if (abs > frameMaxAbs) frameMaxAbs = abs;
        globalSumSq += sample * sample;
        frameSumAbsSq += sample * sample;
        totalSamples += 1;

        if (abs >= clipThreshold) {
          clippedSamples += 1;
          if (ch === 0) frameClippedL = true;
          else if (ch === 1) frameClippedR = true;
        }
      }

      if (frameClippedL || frameClippedR || frameMaxAbs >= clipThreshold) {
        const timeSec = i / sampleRate;
        const eventPeakDb = roundTo(linearToDbfs(frameMaxAbs), 2);
        const eventCh: number | 'both' =
          frameClippedL && frameClippedR ? 'both' : frameClippedL ? 0 : frameClippedR ? 1 : 0;

        if (timeSec - lastClipTimeSec >= clipMergeGapSec) {
          if (clippingEvents.length < maxClippingEvents) {
            clippingEvents.push({
              timeSec: roundTo(timeSec, 3),
              peakDbfs: eventPeakDb,
              channel: eventCh,
            });
            lastClipTimeSec = timeSec;
          } else {
            clippingTruncated = true;
          }
        } else if (clippingEvents.length > 0) {
          const prev = clippingEvents[clippingEvents.length - 1];
          if (eventPeakDb > prev.peakDbfs) prev.peakDbfs = eventPeakDb;
          if (prev.channel !== eventCh) prev.channel = 'both';
        }
      }

      const sL = chL[i];
      const sR = chR[i];
      const absL = Math.abs(sL);
      const absR = Math.abs(sR);
      const monoAmp = channels > 1 ? Math.max(absL, absR, Math.abs((sL + sR) * 0.5)) : absL;

      if (monoAmp > binPeakMono) binPeakMono = monoAmp;
      if (absL > binPeakL) binPeakL = absL;
      if (absR > binPeakR) binPeakR = absR;

      binSumSqMono += frameSumAbsSq / channels;
      binSumSqL += sL * sL;
      binSumSqR += sR * sR;
      binFrames += 1;
    }

    const n = Math.max(1, binFrames);
    peaksRaw[b] = binPeakMono;
    peaksLRaw[b] = binPeakL;
    peaksRRaw[b] = binPeakR;
    rmsRaw[b] = Math.sqrt(binSumSqMono / n);
    rmsLRaw[b] = Math.sqrt(binSumSqL / n);
    rmsRRaw[b] = Math.sqrt(binSumSqR / n);
  }

  throwIfAborted(signal);
  const truePeakLinear = estimateTruePeakLinear(channelData, stride);

  // Normalize display envelopes strictly for visual drawing (does NOT affect dBFS metrics above).
  const displayScalePeak = Math.max(1.0, globalPeakLinear);
  const peaks = new Float32Array(bins);
  const peaksL = new Float32Array(bins);
  const peaksR = new Float32Array(bins);
  const rms = new Float32Array(bins);
  const rmsL = new Float32Array(bins);
  const rmsR = new Float32Array(bins);

  for (let b = 0; b < bins; b += 1) {
    peaks[b] = Math.min(1, peaksRaw[b] / displayScalePeak);
    peaksL[b] = Math.min(1, peaksLRaw[b] / displayScalePeak);
    peaksR[b] = Math.min(1, peaksRRaw[b] / displayScalePeak);
    rms[b] = Math.min(1, rmsRaw[b] / displayScalePeak);
    rmsL[b] = Math.min(1, rmsLRaw[b] / displayScalePeak);
    rmsR[b] = Math.min(1, rmsRRaw[b] / displayScalePeak);
  }

  const rmsLinear = totalSamples > 0 ? Math.sqrt(globalSumSq / totalSamples) : 0;
  const peakDbfsRaw = linearToDbfs(globalPeakLinear);
  const truePeakDbfsRaw = linearToDbfs(Math.max(globalPeakLinear, truePeakLinear));
  const rmsDbfsRaw = linearToDbfs(rmsLinear);
  const crestFactorRaw =
    globalPeakLinear > 0 && rmsLinear > 0 ? Math.max(0, peakDbfsRaw - rmsDbfsRaw) : 0;
  const clippingPercent = totalSamples > 0 ? (clippedSamples / totalSamples) * 100 : 0;
  const clippingProbable = peakDbfsRaw >= -0.1 || truePeakDbfsRaw > 0 || clippedSamples > 0;

  return {
    fileName: meta.fileName,
    format: meta.format,
    mimeType: meta.mimeType || '',
    durationSec: roundTo(durationSec, 3),
    sampleRate,
    channels,
    bitDepth: meta.bitDepth ?? null,
    fileSizeBytes: meta.fileSizeBytes,
    peakDbfs: roundTo(peakDbfsRaw, 2),
    peakLinear: roundTo(globalPeakLinear, 5),
    truePeakDbfs: roundTo(truePeakDbfsRaw, 2),
    truePeakLinear: roundTo(Math.max(globalPeakLinear, truePeakLinear), 5),
    rmsDbfs: roundTo(rmsDbfsRaw, 2),
    rmsLinear: roundTo(rmsLinear, 5),
    crestFactorDb: roundTo(crestFactorRaw, 2),
    clippingProbable,
    clippedSamples,
    totalSamples,
    clippingPercent: roundTo(clippingPercent, 4),
    clippingTimestamps: clippingEvents.map((e) => e.timeSec),
    clippingEvents,
    clippingTruncated,
    peaks,
    peaksL,
    peaksR,
    rms,
    rmsL,
    rmsR,
    warnings,
    usedStride,
    aiffDecodedViaFallback: meta.aiffDecodedViaFallback,
  };
}

/**
 * Helper to decode an audio File into raw channel Float32Arrays + metadata,
 * with automatic JS PCM fallback for uncompressed AIFF/AIF in Chrome & Firefox.
 */
export async function decodeAudioFileToChannels(
  file: File,
  signal?: AbortSignal
): Promise<{
  channelData: Float32Array[];
  sampleRate: number;
  channels: number;
  durationSec: number;
  bitDepth: number | null;
  format: AudioContainerFormat;
  warnings: string[];
  aiffDecodedViaFallback: boolean;
}> {
  if (!file) throw new Error('No se proporcionó ningún archivo de audio.');
  if (file.size <= 0) throw new Error('El archivo seleccionado está vacío.');

  const format = detectAudioFormat(file);
  const warnings: string[] = [];

  if (file.size >= LARGE_FILE_WARNING_BYTES) {
    const sizeMb = (file.size / (1024 * 1024)).toFixed(1);
    warnings.push(
      `Archivo grande (${sizeMb} MB): el análisis local puede tardar unos segundos y consumir más memoria.`
    );
  }

  throwIfAborted(signal);
  const originalBuffer = await file.arrayBuffer();
  throwIfAborted(signal);

  const bitDepth = inspectAudioBitDepth(originalBuffer, format);

  const AudioCtx = getAudioContextCtor();
  if (!AudioCtx) {
    if (format === 'AIFF') {
      const pcm = decodeUncompressedAiff(cloneArrayBuffer(originalBuffer));
      return {
        channelData: pcm.channelData,
        sampleRate: pcm.sampleRate,
        channels: pcm.channels,
        durationSec: pcm.durationSec,
        bitDepth: pcm.bitDepth,
        format,
        warnings,
        aiffDecodedViaFallback: true,
      };
    }
    throw new Error('Web Audio API no está disponible en este navegador.');
  }

  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(cloneArrayBuffer(originalBuffer));
    const channelData: Float32Array[] = [];
    for (let ch = 0; ch < audioBuffer.numberOfChannels; ch += 1) {
      channelData.push(audioBuffer.getChannelData(ch).slice(0));
    }
    return {
      channelData,
      sampleRate: audioBuffer.sampleRate,
      channels: Math.max(1, audioBuffer.numberOfChannels),
      durationSec: audioBuffer.duration,
      bitDepth,
      format,
      warnings,
      aiffDecodedViaFallback: false,
    };
  } catch (err) {
    if (format === 'AIFF') {
      try {
        const pcm = decodeUncompressedAiff(cloneArrayBuffer(originalBuffer));
        warnings.push(
          'AIFF decodificado con el lector PCM interno del navegador (compatibilidad completa sin Safari).'
        );
        return {
          channelData: pcm.channelData,
          sampleRate: pcm.sampleRate,
          channels: pcm.channels,
          durationSec: pcm.durationSec,
          bitDepth: pcm.bitDepth,
          format,
          warnings,
          aiffDecodedViaFallback: true,
        };
      } catch (aiffErr) {
        const msg = aiffErr instanceof Error ? aiffErr.message : '';
        throw new Error(
          `Tu navegador no pudo decodificar este archivo AIFF/AIF de forma nativa${msg ? ` (${msg})` : ''}. Convierte el archivo a WAV o FLAC para analizarlo.`
        );
      }
    }
    const detail = err instanceof Error && err.message ? ` (${err.message})` : '';
    throw new Error(
      `No se pudo decodificar el archivo ${format}: es posible que esté dañado o que este navegador no soporte su códec${detail}.`
    );
  } finally {
    void ctx.close().catch(() => {});
  }
}

/**
 * Analyze an in-memory audio File completely client-side without uploading or mutating it.
 * Supports MP3, FLAC, WAV, OGG, M4A, AIFF/AIF, AAC, OPUS and WEBM (with JS fallback for uncompressed AIFF).
 */
export async function analyzeAudioFileWaveform(
  file: File,
  options: WaveformAnalysisOptions = {}
): Promise<WaveformAnalysisResult> {
  const decoded = await decodeAudioFileToChannels(file, options.signal);
  return analyzeRawChannels(
    decoded.channelData,
    {
      fileName: file.name,
      format: decoded.format,
      mimeType: file.type || '',
      sampleRate: decoded.sampleRate,
      fileSizeBytes: file.size,
      bitDepth: decoded.bitDepth,
      warnings: decoded.warnings,
      aiffDecodedViaFallback: decoded.aiffDecodedViaFallback,
    },
    options
  );
}
