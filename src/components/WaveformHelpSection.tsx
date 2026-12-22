import React, { useState } from 'react';
import {
  Activity,
  ChevronDown,
  FileEdit,
  Layers,
  ThumbsDown,
  ThumbsUp,
  Volume2,
} from 'lucide-react';

export type WaveformToolId = 'viewer' | 'spectrum' | 'metadata' | 'spectrogram' | 'bitdepth';

interface WaveformHelpSectionProps {
  onSelectTool: (tool: WaveformToolId) => void;
  activeTool: WaveformToolId;
}

const FEEDBACK_KEY = 'drck_waveform_tool_feedback_v1';

const FAQ_ITEMS: Array<{ q: string; a: string }> = [
  {
    q: '¿Cómo veo la forma de onda de una canción, un MP3 o una grabación de voz?',
    a: 'Arrastra el archivo a la zona superior o pulsa «Elegir archivo» y la forma de onda se dibuja en segundos en tu propio navegador: los pasajes fuertes son altos, los suaves son finos y el silencio es una línea plana. Pulsa Reproducir para seguir el cabezal, usa el zoom y cambia a División L/R para inspeccionar cada canal.',
  },
  {
    q: '¿Puedo reproducir un archivo WAV aquí?',
    a: 'Sí. Los archivos WAV PCM se reproducen y analizan sin compresión adicional y con total fidelidad directamente desde la memoria del navegador.',
  },
  {
    q: '¿Puedo guardar la forma de onda como imagen?',
    a: 'Sí. Pulsa el botón «Descargar» sobre la gráfica para exportar un archivo PNG de alta resolución que incluye la forma de onda (en el modo activo Picos/RMS y Mono o División L/R), la ficha técnica, las métricas dBFS y tus anotaciones.',
  },
  {
    q: '¿Cuál es la diferencia entre una forma de onda y un espectrograma?',
    a: 'La forma de onda muestra la amplitud (volumen) en el tiempo. El espectrograma muestra cómo se reparten las frecuencias (graves, medios y agudos) a lo largo del tiempo, lo que permite detectar cortes de agudos típicos de MP3 frente a archivos sin pérdida como FLAC o WAV.',
  },
  {
    q: '¿Qué formatos de audio son compatibles?',
    a: 'El visor admite MP3, FLAC, WAV, OGG, M4A y AIFF/AIF (además de AAC, OPUS y WEBM si tu navegador soporta el códec). Para archivos AIFF/AIF sin comprimir en Chrome o Firefox, se incluye un decodificador PCM interno.',
  },
  {
    q: '¿Están seguros mis datos?',
    a: 'Totalmente. Todo el análisis, la reproducción, la edición de metadatos, los espectrogramas y la exportación se ejecutan 100% en tu dispositivo. Ningún archivo se sube a servidores externos ni requiere cuenta.',
  },
  {
    q: '¿Qué puedo hacer con las anotaciones?',
    a: 'Haz clic en cualquier punto de la forma de onda o pulsa la tecla M mientras escuchas para fijar una marca con texto. Puedes editar la nota, saltar al segundo exacto, eliminarla y verla reflejada al descargar la imagen PNG. Las notas se guardan solo en tu navegador por nombre y tamaño de archivo.',
  },
  {
    q: '¿Qué mide el analizador de forma de onda?',
    a: 'Calcula el Nivel de Pico (dBFS sin recortar muestras previas), el True Peak estimado (sobremuestreo 4× para picos inter-sample), el Nivel RMS (dBFS), el Factor de Cresta (diferencia entre pico y RMS en dB), el porcentaje de Clipping y las marcas temporales exactas donde ocurre saturación.',
  },
  {
    q: '¿Qué es el factor de cresta y cuánto debería ser?',
    a: 'Es la diferencia en decibelios entre el pico máximo y el nivel RMS promedio. Valores bajos (menos de 7 dB) indican sobrecompresión extrema. Entre 8 y 12 dB es habitual en música pop, urbana y electrónica moderna; más de 12 dB ofrece gran rango dinámico (ideal para jazz, clásica o voz natural).',
  },
  {
    q: '¿Cómo detecto el clipping en la forma de onda?',
    a: 'Cuando las muestras alcanzan o superan 0 dBFS (o hay picos inter-sample > 0 dBFS), el analizador marca las zonas en rojo sobre la gráfica, muestra la alerta «Clipping probable» y lista los tiempos exactos para que puedas saltar y escuchar si existe distorsión audible.',
  },
  {
    q: '¿Cuál es la diferencia entre las vistas Picos y RMS?',
    a: 'La vista «Picos» resalta los transitorios instantáneos más altos (golpes de batería, ataques). La vista «RMS» suaviza la curva para reflejar la energía y el volumen percibido real a lo largo de la canción.',
  },
  {
    q: '¿Por qué mi forma de onda parece un bloque sólido?',
    a: 'Porque la canción está muy limitada o comprimida (típico de la «guerra del volumen»), dejando muy poca diferencia entre los momentos suaves y los fuertes. Suele acompañarse de un factor de cresta bajo y un RMS cercano a -9 o -7 dBFS.',
  },
  {
    q: '¿Qué muestra la vista L/R Split?',
    a: 'Separa el canal izquierdo (L) y el canal derecho (R) en dos carriles independientes para comprobar balance estéreo, diferencias de volumen entre lados o picos presentes en un solo canal.',
  },
  {
    q: '¿Puedo abrir archivos largos como sesiones de DJ o álbumes enteros?',
    a: 'Sí. Si el archivo supera un umbral largo de muestras, el analizador activa muestreo adaptativo (stride) y muestra un aviso para mantener fluida la interfaz sin agotar la memoria del navegador.',
  },
  {
    q: '¿Por qué no se carga mi archivo?',
    a: 'Puede estar dañado, vacío, tener DRM o usar un códec no soportado por el navegador (por ejemplo, ciertas variantes comprimidas de AIFF o M4A ALAC). En ese caso aparecerá un aviso concreto; convertirlo a WAV o FLAC suele resolverlo.',
  },
  {
    q: '¿Algo de lo que hago aquí cambia el archivo original?',
    a: 'No. Todas las lecturas usan copias en memoria (slice) y el reproductor solo lee el archivo. Las anotaciones se guardan aparte en localStorage. Incluso en el Editor de Metadatos y el Conversor de Profundidad de Bits siempre se descarga una copia nueva.',
  },
  {
    q: '¿Cuál es un buen nivel RMS?',
    a: 'Depende del género: música urbana/EDM suele situarse entre -10 y -7 dBFS; pop/rock equilibrado entre -13 y -10 dBFS; pódcast y voz entre -20 y -16 dBFS; música acústica o cinematográfica por debajo de -16 dBFS para conservar expresividad.',
  },
];

export const WaveformHelpSection: React.FC<WaveformHelpSectionProps> = ({
  onSelectTool,
  activeTool,
}) => {
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [feedback, setFeedback] = useState<'up' | 'down' | null>(() => {
    try {
      const saved = localStorage.getItem(FEEDBACK_KEY);
      return saved === 'up' || saved === 'down' ? saved : null;
    } catch {
      return null;
    }
  });

  const handleFeedback = (vote: 'up' | 'down') => {
    setFeedback(vote);
    try {
      localStorage.setItem(FEEDBACK_KEY, vote);
    } catch {
      // ignore storage errors
    }
  };

  const relatedTools: Array<{
    id: WaveformToolId;
    badgeTop: string;
    badgeSub: string;
    category: string;
    title: string;
    desc: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    {
      id: 'metadata',
      badgeTop: 'FLAC',
      badgeSub: '44.1 kHz',
      category: 'Analizar e Inspeccionar',
      title: 'Editor de Metadatos',
      desc: 'Lee y edita título, artista, álbum, género, BPM, tono, letras y portada en MP3 y WAV.',
      icon: FileEdit,
    },
    {
      id: 'spectrogram',
      badgeTop: 'A',
      badgeSub: 'B',
      category: 'Analizar e Inspeccionar',
      title: 'Comparador de Espectrogramas',
      desc: 'Compara dos canciones en frecuencia vs. tiempo y detecta cortes de agudos reales.',
      icon: Layers,
    },
    {
      id: 'spectrum',
      badgeTop: 'D3.js',
      badgeSub: 'FFT',
      category: 'Tiempo Real',
      title: 'Analizador de Espectro en Vivo',
      desc: 'Visualiza en tiempo real las frecuencias de la pista en escala logarítmica con barras, curva y modo estéreo L/R.',
      icon: Activity,
    },
    {
      id: 'bitdepth',
      badgeTop: '16 bit',
      badgeSub: '24 bit',
      category: 'Convertir',
      title: 'Profundidad de Bits',
      desc: 'Convierte archivos a WAV PCM 16-bit (con dithering TPDF), 24-bit o 32-bit float.',
      icon: Activity,
    },
  ];

  return (
    <div className="space-y-8 pt-4">
      {/* Feedback widget */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-white">
            ¿Te resultó útil esta herramienta?
          </h3>
          <p className="text-xs text-[#a3a3a3] mt-0.5">
            {feedback === 'up'
              ? 'Gracias por tu valoración.'
              : feedback === 'down'
                ? 'Gracias, lo tendremos en cuenta para seguir mejorando.'
                : 'Tu respuesta se guarda únicamente en este navegador.'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => handleFeedback('up')}
            aria-pressed={feedback === 'up'}
            className={`h-9 px-3.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
              feedback === 'up'
                ? 'bg-[#ff6b00] border-[#ff6b00] text-black'
                : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.1] text-[#e5e5e5]'
            }`}
          >
            <ThumbsUp className="w-3.5 h-3.5" />
            <span>Útil</span>
          </button>
          <button
            type="button"
            onClick={() => handleFeedback('down')}
            aria-pressed={feedback === 'down'}
            className={`h-9 px-3.5 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition-colors ${
              feedback === 'down'
                ? 'bg-red-500 border-red-400 text-white'
                : 'bg-white/[0.04] hover:bg-white/[0.1] border-white/[0.1] text-[#e5e5e5]'
            }`}
          >
            <ThumbsDown className="w-3.5 h-3.5" />
            <span>No mucho</span>
          </button>
        </div>
      </section>

      {/* Also of interest */}
      <section className="space-y-3">
        <div>
          <h2 className="font-display text-lg font-bold text-white">
            También te puede interesar
          </h2>
          <p className="text-xs text-[#a3a3a3]">
            Gratis y funciona por completo en tu navegador.
          </p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
          {relatedTools.map((item) => {
            const Icon = item.icon;
            const isCurrent = activeTool === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTool(item.id)}
                className={`text-left rounded-2xl p-4 border transition-colors flex flex-col gap-3 ${
                  isCurrent
                    ? 'bg-[#ff6b00]/12 border-[#ff6b00]/60'
                    : 'bg-[#0d0d0d] hover:bg-[#141414] border-white/[0.08] hover:border-white/[0.18]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold">
                    <span className="px-2 py-0.5 rounded bg-white/[0.08] text-white">
                      {item.badgeTop}
                    </span>
                    <span className="px-2 py-0.5 rounded bg-[#ff6b00]/20 text-[#ff9d52]">
                      {item.badgeSub}
                    </span>
                  </div>
                  <Icon className="w-4 h-4 text-[#ff6b00]" />
                </div>
                <div>
                  <span className="text-[11px] text-[#9a9a9a] font-medium block">
                    {item.category}
                  </span>
                  <h3 className="text-sm font-bold text-white mt-0.5">{item.title}</h3>
                  <p className="text-xs text-[#b5b5b5] mt-1 leading-relaxed">{item.desc}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Guide: The Loudness War */}
      <section className="rounded-2xl bg-[#0d0d0d] border border-white/[0.08] p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 text-[#ff6b00]">
          <Volume2 className="w-5 h-5" />
          <span className="text-xs font-bold uppercase tracking-wider">Guía rápida</span>
        </div>
        <h2 className="font-display text-xl font-bold text-white">
          La guerra del volumen: por qué algunas ondas parecen un bloque
        </h2>
        <p className="text-sm text-[#c4c4c4] leading-relaxed">
          Durante décadas, muchos discos y singles se masterizaron cada vez más fuerte usando limitadores agresivos para destacar sobre otras canciones. El resultado es un <strong className="text-white">RMS alto</strong> (cerca de -8 dBFS o más), un <strong className="text-white">factor de cresta bajo</strong> y una forma de onda aplastada que puede producir fatiga y picos inter-sample (&gt; 0 dBFS) al convertir a MP3 o AAC.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          <div className="rounded-xl bg-black/50 border border-emerald-500/25 p-3.5">
            <div className="font-mono font-bold text-emerald-400">Cresta &gt; 12 dB</div>
            <div className="text-white font-semibold mt-1">Dinámica natural</div>
            <p className="text-[#a3a3a3] mt-1">RMS típico: -18 a -13 dBFS. Transitorios vivos y gran separación.</p>
          </div>
          <div className="rounded-xl bg-black/50 border border-amber-500/25 p-3.5">
            <div className="font-mono font-bold text-amber-400">Cresta 8 – 12 dB</div>
            <div className="text-white font-semibold mt-1">Master moderno</div>
            <p className="text-[#a3a3a3] mt-1">RMS típico: -12 a -9 dBFS. Común en pop, reguetón, rap y electrónica.</p>
          </div>
          <div className="rounded-xl bg-black/50 border border-red-500/25 p-3.5">
            <div className="font-mono font-bold text-red-400">Cresta &lt; 7 dB</div>
            <div className="text-white font-semibold mt-1">Límite extremo</div>
            <p className="text-[#a3a3a3] mt-1">RMS típico: &gt; -8 dBFS. Riesgo alto de clipping al codificar a MP3/streaming.</p>
          </div>
        </div>
      </section>

      {/* 17 FAQ Accordion */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-bold text-white uppercase tracking-wide">
          Preguntas frecuentes
        </h2>
        <div className="divide-y divide-white/[0.08] rounded-2xl bg-[#0d0d0d] border border-white/[0.08] overflow-hidden">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  className="w-full px-5 py-3.5 text-left flex items-center justify-between gap-4 hover:bg-white/[0.03] transition-colors"
                >
                  <span className="text-sm font-medium text-white">{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#a3a3a3] shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180 text-[#ff6b00]' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 text-xs sm:text-sm text-[#b8b8b8] leading-relaxed">
                    {item.a}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
