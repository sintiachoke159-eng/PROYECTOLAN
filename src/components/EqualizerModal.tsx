import React, { useState } from 'react';
import { AudioWaveform, BarChart3, RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { usePlayer } from '../context/PlayerContext';
import { EQ_BANDS, EQ_MAX_GAIN, EQ_MIN_GAIN, EQ_PRESETS } from '../services/audioFxPresets';
import { LiveVisualizer } from './LiveVisualizer';

export const EqualizerModal: React.FC = () => {
  const { prefs } = useAuth();
  const {
    eqPanelOpen,
    setEqPanelOpen,
    eqBands,
    eqPreset,
    setEqBand,
    applyEqPreset,
    isPlaying,
    activeLocalTrackId,
  } = usePlayer();

  const [vizMode, setVizMode] = useState<'bars' | 'wave'>('bars');
  const isEs = prefs.language === 'es';

  if (!eqPanelOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/90"
      role="dialog"
      aria-modal="true"
      aria-label={isEs ? 'Ecualizador en vivo' : 'Live equalizer'}
      onClick={(e) => {
        if (e.target === e.currentTarget) setEqPanelOpen(false);
      }}
    >
      <div className="w-full max-w-xl rounded-2xl bg-[#060606] border border-white/15 p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="w-10 h-10 rounded-full bg-[#ff6b00]/15 border border-[#ff6b00]/40 text-[#ff6b00] flex items-center justify-center">
              <SlidersHorizontal className="w-5 h-5" />
            </span>
            <div>
              <h2 className="font-display text-lg font-extrabold text-white">
                {isEs ? 'Ecualizador en vivo' : 'Live equalizer'}
              </h2>
              <p className="text-[11px] text-[#c4c4c4]">
                {activeLocalTrackId
                  ? isEs
                    ? 'Audio local procesado en tiempo real'
                    : 'Local audio processed in real time'
                  : isEs
                  ? 'Funciona en tiempo real con tus audios locales'
                  : 'Real-time processing applies to local audio'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setVizMode((m) => (m === 'bars' ? 'wave' : 'bars'))}
              title={isEs ? 'Cambiar visualizador' : 'Switch visualizer'}
              aria-label={isEs ? 'Cambiar visualizador' : 'Switch visualizer'}
              className="w-10 h-10 rounded-full bg-[#121212] hover:bg-[#1f1f1f] text-white flex items-center justify-center transition-colors"
            >
              {vizMode === 'bars' ? (
                <AudioWaveform className="w-4 h-4 text-[#ff6b00]" />
              ) : (
                <BarChart3 className="w-4 h-4 text-[#ff6b00]" />
              )}
            </button>
            <button
              type="button"
              onClick={() => applyEqPreset('flat')}
              title={isEs ? 'Restablecer a plano' : 'Reset flat'}
              aria-label={isEs ? 'Restablecer ecualizador' : 'Reset equalizer'}
              className="w-10 h-10 rounded-full bg-[#121212] hover:bg-[#1f1f1f] text-[#d4d4d4] hover:text-white flex items-center justify-center transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setEqPanelOpen(false)}
              aria-label={isEs ? 'Cerrar ecualizador' : 'Close equalizer'}
              className="w-10 h-10 rounded-full bg-[#121212] hover:bg-white/15 text-white flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Live Visualizer */}
        <div className="rounded-xl bg-black border border-white/10 p-3 overflow-hidden">
          <LiveVisualizer active={isPlaying} mode={vizMode} height={116} />
        </div>

        {/* Presets */}
        <div className="flex flex-wrap gap-2">
          {EQ_PRESETS.map((preset) => {
            const active = eqPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyEqPreset(preset.id)}
                className={`h-10 px-4 rounded-full text-xs font-bold transition-colors ${
                  active
                    ? 'bg-[#ff6b00] text-black'
                    : 'bg-[#121212] text-[#e0e0e0] hover:bg-[#1f1f1f] border border-white/10'
                }`}
              >
                {isEs ? preset.labelEs : preset.labelEn}
              </button>
            );
          })}
        </div>

        {/* 5-Band Sliders */}
        <div className="grid grid-cols-1 gap-3 pt-1">
          {EQ_BANDS.map((band) => {
            const val = eqBands[band.index];
            const pct = ((val - EQ_MIN_GAIN) / (EQ_MAX_GAIN - EQ_MIN_GAIN)) * 100;
            return (
              <label key={band.freq} className="flex items-center gap-3">
                <span className="w-12 text-xs font-mono-tabular font-semibold text-[#d4d4d4]">
                  {band.label} Hz
                </span>
                <input
                  type="range"
                  min={EQ_MIN_GAIN}
                  max={EQ_MAX_GAIN}
                  step={0.5}
                  value={val}
                  onChange={(e) => setEqBand(band.index, Number(e.target.value))}
                  aria-label={`${band.label} Hz`}
                  style={{
                    background: `linear-gradient(to right, #ff6b00 ${pct}%, #262626 ${pct}%)`,
                  }}
                  className="flex-1 h-2 rounded-full appearance-none cursor-pointer accent-white"
                />
                <span className="w-14 text-right text-xs font-mono-tabular font-bold text-[#ff6b00]">
                  {val > 0 ? `+${val.toFixed(1)}` : val.toFixed(1)} dB
                </span>
              </label>
            );
          })}
        </div>
      </div>
    </div>
  );
};
