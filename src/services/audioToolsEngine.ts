/**
 * Client-side audio tools engine for Waveform Studio:
 * - Real ID3v2.3 metadata writer for MP3 files (keeps original audio payload untouched)
 * - Real RIFF LIST/INFO metadata writer for WAV files
 * - Real 16-bit (optional TPDF dither), 24-bit PCM, and 32-bit float WAV encoder
 * - Real STFT Spectrogram generator (radix-2 FFT + Hann window) for A/B comparison
 */

export interface EditableAudioMetadata {
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: string;
  bpm: string;
  musicalKey: string;
  lyrics: string;
  coverDataUrl?: string;
}

function utf8Bytes(str: string): Uint8Array {
  return new TextEncoder().encode(str);
}

function encodeSyncSafeInt(value: number): Uint8Array {
  return new Uint8Array([
    (value >> 21) & 0x7f,
    (value >> 14) & 0x7f,
    (value >> 7) & 0x7f,
    value & 0x7f,
  ]);
}

function writeUint32BE(out: Uint8Array, offset: number, val: number): void {
  out[offset] = (val >>> 24) & 0xff;
  out[offset + 1] = (val >>> 16) & 0xff;
  out[offset + 2] = (val >>> 8) & 0xff;
  out[offset + 3] = val & 0xff;
}

function concatBytes(chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((sum, c) => sum + c.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let ptr = 0;
  for (const c of chunks) {
    out.set(c, ptr);
    ptr += c.length;
  }
  return out;
}

function buildId3v23TextFrame(id: string, value: string): Uint8Array | null {
  const clean = value.trim();
  if (!clean) return null;
  // UTF-16LE with BOM (encoding = 1) is universally supported in ID3v2.3 readers
  const payloadLen = 1 + 2 + clean.length * 2;
  const payload = new Uint8Array(payloadLen);
  payload[0] = 0x01; // UTF-16
  payload[1] = 0xff; // LE BOM
  payload[2] = 0xfe;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    payload[3 + i * 2] = code & 0xff;
    payload[3 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  const frame = new Uint8Array(10 + payload.length);
  for (let i = 0; i < 4; i += 1) frame[i] = id.charCodeAt(i);
  writeUint32BE(frame, 4, payload.length);
  // flags = 0, 0
  frame.set(payload, 10);
  return frame;
}

function buildId3v23LyricsFrame(lyrics: string): Uint8Array | null {
  const clean = lyrics.trim();
  if (!clean) return null;
  const enc = new Uint8Array([0x01]);
  const lang = utf8Bytes('spa');
  const desc = new Uint8Array([0xff, 0xfe, 0x00, 0x00]); // empty UTF-16LE desc + null
  const textBytes = new Uint8Array(2 + clean.length * 2);
  textBytes[0] = 0xff;
  textBytes[1] = 0xfe;
  for (let i = 0; i < clean.length; i += 1) {
    const code = clean.charCodeAt(i);
    textBytes[2 + i * 2] = code & 0xff;
    textBytes[2 + i * 2 + 1] = (code >> 8) & 0xff;
  }
  const payload = concatBytes([enc, lang, desc, textBytes]);
  const frame = new Uint8Array(10 + payload.length);
  for (let i = 0; i < 4; i += 1) frame[i] = 'USLT'.charCodeAt(i);
  writeUint32BE(frame, 4, payload.length);
  frame.set(payload, 10);
  return frame;
}

function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) return null;
  try {
    const mime = match[1];
    const bin = atob(match[2]);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
    return { mime, bytes };
  } catch {
    return null;
  }
}

function buildId3v23ApicFrame(coverDataUrl: string): Uint8Array | null {
  const parsed = dataUrlToBytes(coverDataUrl);
  if (!parsed) return null;
  const mimeBytes = utf8Bytes(parsed.mime);
  const payload = concatBytes([
    new Uint8Array([0x00]), // ISO-8859-1
    mimeBytes,
    new Uint8Array([0x00]), // null terminator for mime
    new Uint8Array([0x03]), // Cover (front)
    new Uint8Array([0x00]), // empty desc + null
    parsed.bytes,
  ]);
  const frame = new Uint8Array(10 + payload.length);
  for (let i = 0; i < 4; i += 1) frame[i] = 'APIC'.charCodeAt(i);
  writeUint32BE(frame, 4, payload.length);
  frame.set(payload, 10);
  return frame;
}

/** Strip existing leading ID3v2 header bytes and trailing ID3v1 tag (if present) without altering audio frames. */
function stripExistingMp3Tags(source: Uint8Array): Uint8Array {
  let start = 0;
  if (
    source.length >= 10 &&
    source[0] === 0x49 && // I
    source[1] === 0x44 && // D
    source[2] === 0x33    // 3
  ) {
    const size =
      ((source[6] & 0x7f) << 21) |
      ((source[7] & 0x7f) << 14) |
      ((source[8] & 0x7f) << 7) |
      (source[9] & 0x7f);
    const hasFooter = (source[5] & 0x10) !== 0;
    const totalTag = 10 + size + (hasFooter ? 10 : 0);
    if (totalTag < source.length) start = totalTag;
  }

  let end = source.length;
  if (
    end - start >= 128 &&
    source[end - 128] === 0x54 && // T
    source[end - 127] === 0x41 && // A
    source[end - 126] === 0x47    // G
  ) {
    end -= 128;
  }

  return source.subarray(start, end);
}

/** Embed edited ID3v2.3 metadata into a copy of an MP3 File and return a downloadable Blob. */
export async function writeId3v23ToMp3Blob(
  file: File,
  meta: EditableAudioMetadata
): Promise<Blob> {
  const original = new Uint8Array((await file.arrayBuffer()).slice(0));
  const audioPayload = stripExistingMp3Tags(original);

  const frames: Uint8Array[] = [];
  const push = (f: Uint8Array | null) => {
    if (f) frames.push(f);
  };
  push(buildId3v23TextFrame('TIT2', meta.title));
  push(buildId3v23TextFrame('TPE1', meta.artist));
  push(buildId3v23TextFrame('TALB', meta.album));
  push(buildId3v23TextFrame('TCON', meta.genre));
  push(buildId3v23TextFrame('TYER', meta.year));
  push(buildId3v23TextFrame('TBPM', meta.bpm));
  push(buildId3v23TextFrame('TKEY', meta.musicalKey));
  push(buildId3v23LyricsFrame(meta.lyrics));
  if (meta.coverDataUrl) {
    push(buildId3v23ApicFrame(meta.coverDataUrl));
  }

  const framesBody = concatBytes(frames);
  const header = new Uint8Array(10);
  header[0] = 0x49; // I
  header[1] = 0x44; // D
  header[2] = 0x33; // 3
  header[3] = 0x03; // v2.3
  header[4] = 0x00;
  header[5] = 0x00;
  header.set(encodeSyncSafeInt(framesBody.length), 6);

  const combined = concatBytes([header, framesBody, audioPayload]);
  return new Blob([combined], { type: 'audio/mpeg' });
}

/** Write updated RIFF LIST/INFO metadata chunk into a copy of a WAV file (preserving PCM samples). */
export async function writeListInfoToWavBlob(
  file: File,
  meta: EditableAudioMetadata
): Promise<Blob> {
  const buffer = (await file.arrayBuffer()).slice(0);
  const view = new DataView(buffer);
  const readId = (off: number) =>
    String.fromCharCode(
      view.getUint8(off),
      view.getUint8(off + 1),
      view.getUint8(off + 2),
      view.getUint8(off + 3)
    );

  if (buffer.byteLength < 12 || readId(0) !== 'RIFF' || readId(8) !== 'WAVE') {
    throw new Error('El archivo WAV no tiene una cabecera RIFF/WAVE válida.');
  }

  // Copy all non-LIST-INFO chunks verbatim
  const keptChunks: Uint8Array[] = [];
  const srcBytes = new Uint8Array(buffer);
  let offset = 12;
  while (offset + 8 <= buffer.byteLength) {
    const id = readId(offset);
    const size = view.getUint32(offset + 4, true);
    const paddedSize = size + (size & 1);
    const end = Math.min(buffer.byteLength, offset + 8 + paddedSize);
    const isInfoList = id === 'LIST' && offset + 12 <= buffer.byteLength && readId(offset + 8) === 'INFO';
    if (!isInfoList) {
      keptChunks.push(srcBytes.slice(offset, end));
    }
    if (end <= offset) break;
    offset = end;
  }

  const infoItems: Uint8Array[] = [];
  const addInfo = (fourCC: string, value: string) => {
    const clean = value.trim();
    if (!clean) return;
    const text = utf8Bytes(clean);
    const size = text.length + 1; // null-terminated
    const padded = size + (size & 1);
    const chunk = new Uint8Array(8 + padded);
    for (let i = 0; i < 4; i += 1) chunk[i] = fourCC.charCodeAt(i);
    const dv = new DataView(chunk.buffer);
    dv.setUint32(4, size, true);
    chunk.set(text, 8);
    infoItems.push(chunk);
  };

  addInfo('INAM', meta.title);
  addInfo('IART', meta.artist);
  addInfo('IPRD', meta.album);
  addInfo('IGNR', meta.genre);
  addInfo('ICRD', meta.year);
  if (meta.bpm.trim() || meta.musicalKey.trim()) {
    addInfo(
      'ICMT',
      [meta.bpm.trim() ? `BPM: ${meta.bpm.trim()}` : '', meta.musicalKey.trim() ? `Key: ${meta.musicalKey.trim()}` : '']
        .filter(Boolean)
        .join(' | ')
    );
  }

  if (infoItems.length > 0) {
    const body = concatBytes(infoItems);
    const listChunk = new Uint8Array(12 + body.length);
    for (let i = 0; i < 4; i += 1) listChunk[i] = 'LIST'.charCodeAt(i);
    const dv = new DataView(listChunk.buffer);
    dv.setUint32(4, 4 + body.length, true);
    for (let i = 0; i < 4; i += 1) listChunk[8 + i] = 'INFO'.charCodeAt(i);
    listChunk.set(body, 12);
    keptChunks.push(listChunk);
  }

  const payload = concatBytes(keptChunks);
  const riffHeader = new Uint8Array(12);
  riffHeader.set(utf8Bytes('RIFF'), 0);
  new DataView(riffHeader.buffer).setUint32(4, 4 + payload.length, true);
  riffHeader.set(utf8Bytes('WAVE'), 8);

  const combined = concatBytes([riffHeader, payload]);
  return new Blob([combined], { type: 'audio/wav' });
}

export type WavBitDepthOption = 16 | 24 | 32;

/** Encode raw Float32 channels into a real 16-bit PCM, 24-bit PCM, or 32-bit IEEE Float WAV Blob. */
export function encodeChannelsToWavBitDepth(
  channelData: Float32Array[],
  sampleRate: number,
  bitDepth: WavBitDepthOption,
  applyTpdfDither = false
): Blob {
  const numChannels = Math.max(1, Math.min(2, channelData.length));
  const numFrames = channelData[0]?.length || 0;
  const bytesPerSample = bitDepth / 8;
  const blockAlign = numChannels * bytesPerSample;
  const dataSize = numFrames * blockAlign;
  const arrayBuffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(arrayBuffer);

  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i += 1) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, bitDepth === 32 ? 3 : 1, true); // 3 = IEEE float, 1 = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, Math.round(sampleRate), true);
  view.setUint32(28, Math.round(sampleRate) * blockAlign, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitDepth, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  let offset = 44;
  if (bitDepth === 16) {
    for (let i = 0; i < numFrames; i += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        let s = channelData[ch][i] || 0;
        if (applyTpdfDither) {
          // Triangular PDF dither ±1 LSB for 16-bit quantization
          s += (Math.random() - Math.random()) / 32768;
        }
        const clamped = Math.max(-1, Math.min(1, s));
        view.setInt16(offset, clamped < 0 ? Math.round(clamped * 0x8000) : Math.round(clamped * 0x7fff), true);
        offset += 2;
      }
    }
  } else if (bitDepth === 24) {
    for (let i = 0; i < numFrames; i += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        const clamped = Math.max(-1, Math.min(1, channelData[ch][i] || 0));
        const val = Math.max(-8388608, Math.min(8388607, Math.round(clamped * 8388607)));
        view.setUint8(offset, val & 0xff);
        view.setUint8(offset + 1, (val >> 8) & 0xff);
        view.setUint8(offset + 2, (val >> 16) & 0xff);
        offset += 3;
      }
    }
  } else {
    for (let i = 0; i < numFrames; i += 1) {
      for (let ch = 0; ch < numChannels; ch += 1) {
        view.setFloat32(offset, channelData[ch][i] || 0, true);
        offset += 4;
      }
    }
  }

  return new Blob([arrayBuffer], { type: 'audio/wav' });
}

export function estimateWavOutputBytes(
  durationSec: number,
  sampleRate: number,
  channels: number,
  bitDepth: WavBitDepthOption
): number {
  const ch = Math.max(1, Math.min(2, channels));
  return 44 + Math.ceil(durationSec * sampleRate) * ch * (bitDepth / 8);
}

/** Fast in-place radix-2 Cooley-Tukey FFT. */
function fftRadix2(re: Float32Array, im: Float32Array): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i += 1) {
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
    let m = n >> 1;
    while (m >= 1 && j >= m) {
      j -= m;
      m >>= 1;
    }
    j += m;
  }

  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const angleStep = (-2 * Math.PI) / size;
    const wMulRe = Math.cos(angleStep);
    const wMulIm = Math.sin(angleStep);
    for (let i = 0; i < n; i += size) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < half; k += 1) {
        const even = i + k;
        const odd = even + half;
        const tRe = wRe * re[odd] - wIm * im[odd];
        const tIm = wRe * im[odd] + wIm * re[odd];
        re[odd] = re[even] - tRe;
        im[odd] = im[even] - tIm;
        re[even] += tRe;
        im[even] += tIm;
        const nextRe = wRe * wMulRe - wIm * wMulIm;
        wIm = wRe * wMulIm + wIm * wMulRe;
        wRe = nextRe;
      }
    }
  }
}

export interface SpectrogramData {
  width: number;
  height: number;
  /** Row-major normalized dB intensities (0..1), row 0 = highest frequency, row height-1 = lowest. */
  magnitudes: Float32Array;
  sampleRate: number;
  durationSec: number;
  /** Estimated upper frequency shelf where meaningful audio energy drops below threshold (in Hz). */
  estimatedCutoffHz: number;
}

/** Compute an offscreen STFT spectrogram (log/linear hybrid frequency bins) for comparison UI. */
export function computeSpectrogramData(
  channelData: Float32Array[],
  sampleRate: number,
  columns = 320,
  rows = 160,
  fftSize = 1024
): SpectrogramData {
  const chL = channelData[0];
  const chR = channelData.length > 1 ? channelData[1] : null;
  const totalFrames = chL.length;
  const durationSec = totalFrames / Math.max(1, sampleRate);
  const halfFft = fftSize >> 1;
  const nyquist = sampleRate * 0.5;

  const hann = new Float32Array(fftSize);
  for (let i = 0; i < fftSize; i += 1) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (fftSize - 1)));
  }

  const re = new Float32Array(fftSize);
  const im = new Float32Array(fftSize);
  const magnitudes = new Float32Array(columns * rows);
  const binEnergySum = new Float32Array(halfFft);

  const minDb = -92;
  const maxDb = -6;
  const spanDb = maxDb - minDb;

  for (let x = 0; x < columns; x += 1) {
    const center = Math.floor((x / Math.max(1, columns - 1)) * Math.max(0, totalFrames - fftSize));
    for (let i = 0; i < fftSize; i += 1) {
      const idx = Math.min(totalFrames - 1, center + i);
      const sample = chR ? (chL[idx] + chR[idx]) * 0.5 : chL[idx];
      re[i] = sample * hann[i];
      im[i] = 0;
    }

    fftRadix2(re, im);

    for (let k = 1; k < halfFft; k += 1) {
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]) / (fftSize * 0.25);
      binEnergySum[k] += mag;
    }

    for (let y = 0; y < rows; y += 1) {
      // Linear-weighted frequency axis (better for visually spotting 16kHz / 18kHz MP3 cutoffs)
      const normFromBottom = 1 - y / Math.max(1, rows - 1);
      const k = Math.max(1, Math.min(halfFft - 1, Math.round(normFromBottom * (halfFft - 1))));
      const mag = Math.sqrt(re[k] * re[k] + im[k] * im[k]) / (fftSize * 0.25);
      const db = mag > 1e-6 ? 20 * Math.log10(mag) : minDb;
      const val = Math.max(0, Math.min(1, (db - minDb) / spanDb));
      magnitudes[y * columns + x] = val;
    }
  }

  // Estimate upper frequency cutoff (highest bin with mean dB > -74 dBFS)
  let highestActiveBin = 1;
  for (let k = halfFft - 1; k >= 1; k -= 1) {
    const meanMag = binEnergySum[k] / Math.max(1, columns);
    const meanDb = meanMag > 1e-6 ? 20 * Math.log10(meanMag) : -120;
    if (meanDb > -72) {
      highestActiveBin = k;
      break;
    }
  }
  const estimatedCutoffHz = Math.round((highestActiveBin / halfFft) * nyquist);

  return {
    width: columns,
    height: rows,
    magnitudes,
    sampleRate,
    durationSec,
    estimatedCutoffHz,
  };
}

/** Inferno/Magma-inspired color ramp for crisp spectrogram rendering. */
export function spectrogramColor(v: number): [number, number, number] {
  const t = Math.max(0, Math.min(1, v));
  if (t < 0.25) {
    const k = t / 0.25;
    return [Math.round(8 + 54 * k), Math.round(10 + 8 * k), Math.round(24 + 80 * k)];
  }
  if (t < 0.55) {
    const k = (t - 0.25) / 0.3;
    return [Math.round(62 + 168 * k), Math.round(18 + 64 * k), Math.round(104 - 24 * k)];
  }
  if (t < 0.82) {
    const k = (t - 0.55) / 0.27;
    return [Math.round(230 + 25 * k), Math.round(82 + 118 * k), Math.round(80 - 48 * k)];
  }
  const k = (t - 0.82) / 0.18;
  return [255, Math.round(200 + 55 * k), Math.round(32 + 188 * k)];
}
