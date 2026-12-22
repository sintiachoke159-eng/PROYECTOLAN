import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FileAudio2,
  Image as ImageIcon,
  Loader2,
  Upload,
} from 'lucide-react';
import { readAudioTags } from '../services/audioTags';
import {
  computeSpectrogramData,
  type EditableAudioMetadata,
  encodeChannelsToWavBitDepth,
  estimateWavOutputBytes,
  spectrogramColor,
  type SpectrogramData,
  type WavBitDepthOption,
  writeId3v23ToMp3Blob,
  writeListInfoToWavBlob,
} from '../services/audioToolsEngine';
import {
  decodeAudioFileToChannels,
  detectAudioFormat,
  formatFileSizeMb,
  formatTimeWithTenths,
} from '../services/waveformAnalyzer';
import { triggerBlobDownload } from '../services/wavExporter';

function stripExt(name: string): string {
  return name.replace(/\.[^.]+$/, '');
}

/* =========================================================================
 * 1) EDITOR DE METADATOS (Lectura real + Escritura real MP3 ID3v2.3 / WAV)
 * ========================================================================= */
export const MetadataEditorTool: React.FC = () => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const coverRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [format, setFormat] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [meta, setMeta] = useState<EditableAudioMetadata>({
    title: '',
    artist: '',
    album: '',
    genre: '',
    year: '',
    bpm: '',
    musicalKey: '',
    lyrics: '',
    coverDataUrl: undefined,
  });

  const handleLoadFile = async (next: File) => {
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const detected = detectAudioFormat(next);
      const buf = (await next.arrayBuffer()).slice(0);
      const parsed = readAudioTags(buf);
      setFile(next);
      setFormat(detected);
      setMeta({
        title: parsed.title || stripExt(next.name),
        artist: parsed.artist || '',
        album: parsed.album || '',
        genre: parsed.genre || '',
        year: '',
        bpm: parsed.bpm ? String(parsed.bpm) : '',
        musicalKey: parsed.musicalKey || '',
        lyrics: parsed.lyrics || '',
        coverDataUrl: parsed.coverDataUrl,
      });
      if (detected !== 'MP3' && detected !== 'WAV') {
        setNotice(
          `Se leyeron metadatos disponibles en ${detected}. La escritura directa en el navegador está disponible para MP3 (ID3v2.3) y WAV (RIFF LIST/INFO).`
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudieron leer las etiquetas del archivo.');
    } finally {
      setLoading(false);
    }
  };

  const handleCoverPick = (coverFile: File) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setMeta((prev) => ({ ...prev, coverDataUrl: reader.result as string }));
      }
    };
    reader.readAsDataURL(coverFile);
  };

  const handleDownloadUpdated = async () => {
    if (!file) return;
    setError(null);
    setNotice(null);
    setSaving(true);
    try {
      if (format === 'MP3') {
        const blob = await writeId3v23ToMp3Blob(file, meta);
        triggerBlobDownload(blob, `${stripExt(file.name)}-editado.mp3`);
        setNotice('Copia MP3 descargada con etiquetas ID3v2.3 actualizadas. Tu archivo original no fue modificado.');
      } else if (format === 'WAV') {
        const blob = await writeListInfoToWavBlob(file, meta);
        triggerBlobDownload(blob, `${stripExt(file.name)}-editado.wav`);
        setNotice('Copia WAV descargada con cabecera LIST/INFO actualizada. Tu archivo original no fue modificado.');
      } else {
        setError(`La escritura de metadatos binarios no está soportada aún para ${format} (usa MP3 o WAV).`);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar la copia con metadatos.');
    } finally {
      setSaving(false);
    }
  };

  const canWrite = format === 'MP3' || format === 'WAV';

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-[#0d0d0d] border border-dashed border-white/[0.18] p-6 text-center space-y-3">
        <FileAudio2 className="w-8 h-8 text-[#ff6b00] mx-auto" />
        <div>
          <h2 className="font-display text-lg font-bold text-white">Editor de Metadatos</h2>
          <p className="text-xs text-[#b5b5b5] mt-1">
            Lee etiquetas reales desde tu archivo y descarga una copia actualizada sin alterar el original.
            Escritura directa compatible con <strong className="text-white">MP3 (ID3v2.3)</strong> y{' '}
            <strong className="text-white">WAV (LIST/INFO)</strong>.
          </p>
        </div>
        <div className="flex justify-center gap-2">
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="h-9 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{file ? 'Cambiar archivo' : 'Elegir archivo'}</span>
          </button>
        </div>
        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.wav,.flac,.ogg,.m4a,.aiff,.aif,audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleLoadFile(f);
            e.target.value = '';
          }}
        />
      </div>

      {loading && (
        <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#c4c4c4]">
          <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
          <span>Leyendo etiquetas...</span>
        </div>
      )}

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-[#ff6b00]/10 border border-[#ff6b00]/35 px-4 py-3 text-xs text-[#ffd2b0]">
          {notice}
        </div>
      )}

      {file && !loading && (
        <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-5 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-white/[0.08]">
            <div className="min-w-0">
              <div className="text-sm font-bold text-white truncate">{file.name}</div>
              <div className="text-xs font-mono text-[#a3a3a3] mt-0.5">
                {format} · {formatFileSizeMb(file.size)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => void handleDownloadUpdated()}
              disabled={saving || !canWrite}
              className="h-9 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-40 text-black text-xs font-bold inline-flex items-center gap-1.5 transition-colors"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Descargar copia editada</span>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-[180px_1fr] gap-5">
            {/* Cover editor */}
            <div className="space-y-2.5">
              <div className="aspect-square w-full max-w-[180px] rounded-xl overflow-hidden bg-black/60 border border-white/[0.1] flex items-center justify-center">
                {meta.coverDataUrl ? (
                  <img
                    src={meta.coverDataUrl}
                    alt="Portada de la pista"
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="text-center text-[#737373] p-3">
                    <ImageIcon className="w-8 h-8 mx-auto mb-1.5" />
                    <span className="text-[11px]">Sin portada</span>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => coverRef.current?.click()}
                className="w-full max-w-[180px] h-8 px-3 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white border border-white/[0.1]"
              >
                {meta.coverDataUrl ? 'Cambiar portada' : 'Subir portada'}
              </button>
              <input
                ref={coverRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handleCoverPick(f);
                  e.target.value = '';
                }}
              />
            </div>

            {/* Editable fields */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              {(
                [
                  { key: 'title', label: 'Título', placeholder: 'Nombre de la canción' },
                  { key: 'artist', label: 'Artista', placeholder: 'Artista principal' },
                  { key: 'album', label: 'Álbum', placeholder: 'Álbum o single' },
                  { key: 'genre', label: 'Género', placeholder: 'Reguetón, Pop, House...' },
                  { key: 'year', label: 'Año', placeholder: '2026' },
                  { key: 'bpm', label: 'BPM', placeholder: '128' },
                  { key: 'musicalKey', label: 'Tonalidad', placeholder: 'Am / 8A' },
                ] as const
              ).map((field) => (
                <label key={field.key} className="space-y-1">
                  <span className="text-[#a3a3a3] font-medium block">{field.label}</span>
                  <input
                    type="text"
                    value={meta[field.key]}
                    placeholder={field.placeholder}
                    onChange={(e) =>
                      setMeta((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="w-full h-9 px-3 rounded-lg bg-black/70 border border-white/[0.12] focus:border-[#ff6b00] focus:outline-none text-white placeholder:text-[#5c5c5c]"
                  />
                </label>
              ))}

              <label className="space-y-1 sm:col-span-2">
                <span className="text-[#a3a3a3] font-medium block">Letra (USLT en MP3)</span>
                <textarea
                  rows={4}
                  value={meta.lyrics}
                  placeholder="Letra opcional..."
                  onChange={(e) => setMeta((prev) => ({ ...prev, lyrics: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg bg-black/70 border border-white/[0.12] focus:border-[#ff6b00] focus:outline-none text-white placeholder:text-[#5c5c5c] resize-y"
                />
              </label>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

/* =========================================================================
 * 2) COMPARADOR DE ESPECTROGRAMAS A / B (STFT real en navegador)
 * ========================================================================= */
interface LoadedSpecSlot {
  fileName: string;
  format: string;
  sampleRate: number;
  bitDepth: number | null;
  durationSec: number;
  data: SpectrogramData;
}

export const SpectrogramCompareTool: React.FC = () => {
  const inputARef = useRef<HTMLInputElement | null>(null);
  const inputBRef = useRef<HTMLInputElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [slotA, setSlotA] = useState<LoadedSpecSlot | null>(null);
  const [slotB, setSlotB] = useState<LoadedSpecSlot | null>(null);
  const [loadingSide, setLoadingSide] = useState<'A' | 'B' | null>(null);
  const [viewMode, setViewMode] = useState<'slider' | 'side'>('slider');
  const [splitPct, setSplitPct] = useState(50);
  const [error, setError] = useState<string | null>(null);

  const loadSlot = async (side: 'A' | 'B', file: File) => {
    setError(null);
    setLoadingSide(side);
    try {
      const decoded = await decodeAudioFileToChannels(file);
      const spec = computeSpectrogramData(decoded.channelData, decoded.sampleRate, 360, 168, 1024);
      const loaded: LoadedSpecSlot = {
        fileName: file.name,
        format: decoded.format,
        sampleRate: decoded.sampleRate,
        bitDepth: decoded.bitDepth,
        durationSec: decoded.durationSec,
        data: spec,
      };
      if (side === 'A') setSlotA(loaded);
      else setSlotB(loaded);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo generar el espectrograma.');
    } finally {
      setLoadingSide(null);
    }
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || (!slotA && !slotB)) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const W = 960;
    const H = 360;
    canvas.width = W;
    canvas.height = H;
    ctx.fillStyle = '#07080b';
    ctx.fillRect(0, 0, W, H);

    const drawSpecToRect = (spec: SpectrogramData, dx: number, dy: number, dw: number, dh: number) => {
      const off = document.createElement('canvas');
      off.width = spec.width;
      off.height = spec.height;
      const octx = off.getContext('2d');
      if (!octx) return;
      const img = octx.createImageData(spec.width, spec.height);
      for (let i = 0; i < spec.magnitudes.length; i += 1) {
        const [r, g, b] = spectrogramColor(spec.magnitudes[i]);
        const p = i * 4;
        img.data[p] = r;
        img.data[p + 1] = g;
        img.data[p + 2] = b;
        img.data[p + 3] = 255;
      }
      octx.putImageData(img, 0, 0);
      ctx.drawImage(off, dx, dy, dw, dh);
    };

    const drawFreqGuides = (dx: number, dw: number, nyquist: number) => {
      ctx.save();
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.fillStyle = 'rgba(255,255,255,0.78)';
      ctx.strokeStyle = 'rgba(255,255,255,0.12)';
      ctx.lineWidth = 1;
      for (const hz of [4000, 8000, 12000, 16000, 20000]) {
        if (hz >= nyquist) continue;
        const y = H - (hz / nyquist) * H;
        ctx.beginPath();
        ctx.moveTo(dx, y);
        ctx.lineTo(dx + dw, y);
        ctx.stroke();
        ctx.fillText(`${Math.round(hz / 1000)} kHz`, dx + 8, Math.max(12, y - 4));
      }
      ctx.restore();
    };

    if (viewMode === 'side' && slotA && slotB) {
      const half = Math.floor(W / 2) - 2;
      drawSpecToRect(slotA.data, 0, 0, half, H);
      drawFreqGuides(0, half, slotA.sampleRate * 0.5);
      drawSpecToRect(slotB.data, half + 4, 0, half, H);
      drawFreqGuides(half + 4, half, slotB.sampleRate * 0.5);
      ctx.fillStyle = '#000';
      ctx.fillRect(half, 0, 4, H);
    } else if (slotA && slotB) {
      const splitX = Math.round((splitPct / 100) * W);
      ctx.save();
      ctx.beginPath();
      ctx.rect(0, 0, splitX, H);
      ctx.clip();
      drawSpecToRect(slotA.data, 0, 0, W, H);
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.rect(splitX, 0, W - splitX, H);
      ctx.clip();
      drawSpecToRect(slotB.data, 0, 0, W, H);
      ctx.restore();

      drawFreqGuides(0, W, Math.max(slotA.sampleRate, slotB.sampleRate) * 0.5);
      ctx.fillStyle = '#ff6b00';
      ctx.fillRect(splitX - 1, 0, 2, H);
    } else if (slotA) {
      drawSpecToRect(slotA.data, 0, 0, W, H);
      drawFreqGuides(0, W, slotA.sampleRate * 0.5);
    } else if (slotB) {
      drawSpecToRect(slotB.data, 0, 0, W, H);
      drawFreqGuides(0, W, slotB.sampleRate * 0.5);
    }
  }, [slotA, slotB, splitPct, viewMode]);

  const handleExportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob((blob) => {
      if (blob) triggerBlobDownload(blob, 'comparador-espectrograma.png');
    }, 'image/png');
  };

  return (
    <div className="space-y-5">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        {(['A', 'B'] as const).map((side) => {
          const slot = side === 'A' ? slotA : slotB;
          const ref = side === 'A' ? inputARef : inputBRef;
          return (
            <div
              key={side}
              className="rounded-2xl bg-[#0d0d0d] border border-white/[0.1] p-4 flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <span
                  className={`inline-block text-[10px] font-mono font-bold px-2 py-0.5 rounded mb-1.5 ${
                    side === 'A' ? 'bg-[#ff6b00] text-black' : 'bg-[#38bdf8] text-black'
                  }`}
                >
                  PISTA {side}
                </span>
                <div className="text-sm font-semibold text-white truncate">
                  {slot ? slot.fileName : `Sin archivo ${side}`}
                </div>
                {slot ? (
                  <div className="text-[11px] font-mono text-[#a3a3a3] mt-0.5">
                    {slot.format} · {(slot.sampleRate / 1000).toFixed(1)} kHz
                    {slot.bitDepth ? ` · ${slot.bitDepth}-bit` : ''} · {formatTimeWithTenths(slot.durationSec)} · Corte ~
                    <span className="text-white font-semibold">
                      {(slot.data.estimatedCutoffHz / 1000).toFixed(1)} kHz
                    </span>
                  </div>
                ) : (
                  <div className="text-xs text-[#737373] mt-0.5">MP3, FLAC, WAV, OGG, M4A, AIFF</div>
                )}
              </div>
              <button
                type="button"
                onClick={() => ref.current?.click()}
                disabled={loadingSide === side}
                className="h-9 px-3.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white shrink-0 inline-flex items-center gap-1.5"
              >
                {loadingSide === side ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                <span>{slot ? 'Cambiar' : 'Cargar'}</span>
              </button>
              <input
                ref={ref}
                type="file"
                accept=".mp3,.flac,.wav,.ogg,.m4a,.aiff,.aif,audio/*"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadSlot(side, f);
                  e.target.value = '';
                }}
              />
            </div>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {(slotA || slotB) && (
        <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewMode('slider')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border ${
                  viewMode === 'slider'
                    ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#d4d4d4]'
                }`}
              >
                Deslizador A/B
              </button>
              <button
                type="button"
                onClick={() => setViewMode('side')}
                className={`h-8 px-3 rounded-lg text-xs font-semibold border ${
                  viewMode === 'side'
                    ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                    : 'bg-white/[0.05] border-white/[0.1] text-[#d4d4d4]'
                }`}
              >
                Lado a lado
              </button>
            </div>
            <button
              type="button"
              onClick={handleExportPng}
              className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold text-white inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Descargar PNG</span>
            </button>
          </div>

          <canvas
            ref={canvasRef}
            className="w-full h-auto rounded-xl border border-white/[0.08] block bg-[#07080b]"
          />

          {viewMode === 'slider' && slotA && slotB && (
            <label className="flex items-center gap-3 text-xs font-mono text-[#c4c4c4]">
              <span className="text-[#ff6b00] font-bold">A</span>
              <input
                type="range"
                min={0}
                max={100}
                value={splitPct}
                onChange={(e) => setSplitPct(Number(e.target.value))}
                className="flex-1 accent-[#ff6b00] cursor-pointer"
              />
              <span className="text-[#38bdf8] font-bold">B</span>
              <span className="w-10 text-right">{splitPct}%</span>
            </label>
          )}
        </div>
      )}
    </div>
  );
};

/* =========================================================================
 * 3) CONVERSOR DE PROFUNDIDAD DE BITS (16-bit / 24-bit / 32-bit float WAV)
 * ========================================================================= */
export const BitDepthConverterTool: React.FC = () => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<{
    format: string;
    sampleRate: number;
    channels: number;
    durationSec: number;
    bitDepth: number | null;
  } | null>(null);
  const [targetDepth, setTargetDepth] = useState<WavBitDepthOption>(24);
  const [dither, setDither] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneMsg, setDoneMsg] = useState<string | null>(null);

  const handlePick = async (next: File) => {
    setError(null);
    setDoneMsg(null);
    setBusy(true);
    try {
      const decoded = await decodeAudioFileToChannels(next);
      setFile(next);
      setInfo({
        format: decoded.format,
        sampleRate: decoded.sampleRate,
        channels: decoded.channels,
        durationSec: decoded.durationSec,
        bitDepth: decoded.bitDepth,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer el archivo de audio.');
    } finally {
      setBusy(false);
    }
  };

  const handleConvert = async () => {
    if (!file || !info) return;
    setError(null);
    setDoneMsg(null);
    setBusy(true);
    try {
      const decoded = await decodeAudioFileToChannels(file);
      const blob = encodeChannelsToWavBitDepth(
        decoded.channelData,
        decoded.sampleRate,
        targetDepth,
        targetDepth === 16 && dither
      );
      const outName = `${stripExt(file.name)}-${targetDepth}bit.wav`;
      triggerBlobDownload(blob, outName);
      setDoneMsg(
        `Archivo exportado: ${outName} (${formatFileSizeMb(blob.size)}, ${targetDepth}-bit ${
          targetDepth === 32 ? 'IEEE Float' : 'PCM'
        }).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo convertir el archivo.');
    } finally {
      setBusy(false);
    }
  };

  const estimatedBytes = info
    ? estimateWavOutputBytes(info.durationSec, info.sampleRate, info.channels, targetDepth)
    : 0;

  return (
    <div className="space-y-5">
      <div className="rounded-2xl bg-[#0d0d0d] border border-dashed border-white/[0.18] p-6 text-center space-y-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            Conversor de Profundidad de Bits
          </h2>
          <p className="text-xs text-[#b5b5b5] mt-1">
            Exporta cualquier canción a WAV real en <strong className="text-white">16-bit PCM</strong> (con dithering TPDF opcional),{' '}
            <strong className="text-white">24-bit PCM</strong> o <strong className="text-white">32-bit float</strong>.
          </p>
        </div>
        <button
          type="button"
          onClick={() => inputRef.current?.click()}
          disabled={busy}
          className="h-9 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold inline-flex items-center gap-1.5"
        >
          {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
          <span>{file ? 'Cambiar archivo' : 'Elegir archivo'}</span>
        </button>
        <input
          ref={inputRef}
          type="file"
          accept=".mp3,.flac,.wav,.ogg,.m4a,.aiff,.aif,audio/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handlePick(f);
            e.target.value = '';
          }}
        />
      </div>

      {error && (
        <div className="rounded-xl bg-red-500/10 border border-red-500/35 px-4 py-3 text-xs text-red-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {doneMsg && (
        <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/35 px-4 py-3 text-xs text-emerald-200">
          {doneMsg}
        </div>
      )}

      {file && info && (
        <div className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-5 space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="rounded-xl bg-black/50 p-3 border border-white/[0.06]">
              <div className="text-[#8e8e8e]">Origen</div>
              <div className="text-white font-bold mt-1">{info.format}</div>
            </div>
            <div className="rounded-xl bg-black/50 p-3 border border-white/[0.06]">
              <div className="text-[#8e8e8e]">Frec. muestreo</div>
              <div className="text-white font-bold mt-1">{(info.sampleRate / 1000).toFixed(1)} kHz</div>
            </div>
            <div className="rounded-xl bg-black/50 p-3 border border-white/[0.06]">
              <div className="text-[#8e8e8e]">Bits origen</div>
              <div className="text-white font-bold mt-1">
                {info.bitDepth ? `${info.bitDepth}-bit` : 'Con pérdida'}
              </div>
            </div>
            <div className="rounded-xl bg-black/50 p-3 border border-white/[0.06]">
              <div className="text-[#8e8e8e]">Duración</div>
              <div className="text-white font-bold mt-1">{formatTimeWithTenths(info.durationSec)}</div>
            </div>
          </div>

          <div className="space-y-2">
            <span className="text-xs font-semibold text-[#c4c4c4] block">
              Profundidad de salida (WAV)
            </span>
            <div className="grid grid-cols-3 gap-2.5">
              {([16, 24, 32] as WavBitDepthOption[]).map((bits) => (
                <button
                  key={bits}
                  type="button"
                  onClick={() => setTargetDepth(bits)}
                  className={`py-3 px-3 rounded-xl border text-center transition-colors ${
                    targetDepth === bits
                      ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                      : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.1] text-white'
                  }`}
                >
                  <div className="font-mono font-bold text-sm">{bits}-bit</div>
                  <div className={`text-[11px] mt-0.5 ${targetDepth === bits ? 'text-black/80' : 'text-[#9e9e9e]'}`}>
                    {bits === 16 ? 'PCM (CD)' : bits === 24 ? 'PCM (Estudio)' : 'IEEE Float'}
                  </div>
                </button>
              ))}
            </div>
          </div>

          {targetDepth === 16 && (
            <label className="flex items-center gap-2 text-xs text-[#d4d4d4] cursor-pointer">
              <input
                type="checkbox"
                checked={dither}
                onChange={(e) => setDither(e.target.checked)}
                className="accent-[#ff6b00] w-4 h-4"
              />
              <span>Aplicar dithering TPDF al cuantizar a 16-bit (reduce distorsión en pasajes suaves)</span>
            </label>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-white/[0.08]">
            <span className="text-xs font-mono text-[#a3a3a3]">
              Tamaño WAV estimado: <strong className="text-white">{formatFileSizeMb(estimatedBytes)}</strong>
            </span>
            <button
              type="button"
              onClick={() => void handleConvert()}
              disabled={busy}
              className="h-9 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-40 text-black text-xs font-bold inline-flex items-center gap-1.5"
            >
              {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              <span>Convertir y descargar WAV</span>
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
