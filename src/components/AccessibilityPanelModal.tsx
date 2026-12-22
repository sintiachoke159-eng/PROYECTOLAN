import React, { useEffect } from 'react';
import { Accessibility, ExternalLink, HardDrive, RotateCcw, X } from 'lucide-react';
import {
  ACCESSIBILITY_OPTIONS,
  CHROME_WEB_STORE_ACCESSIBILITY_URL,
  type AccessibilitySettings,
} from '../services/accessibilitySettings';

interface AccessibilityPanelModalProps {
  open: boolean;
  onClose: () => void;
  settings: AccessibilitySettings;
  onChangeSetting: (key: keyof AccessibilitySettings, value: boolean) => void;
  onResetDefaults: () => void;
  isEs?: boolean;
}

export const AccessibilityPanelModal: React.FC<AccessibilityPanelModalProps> = ({
  open,
  onClose,
  settings,
  onChangeSetting,
  onResetDefaults,
  isEs = true,
}) => {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drck-a11y-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#0d0d0d] border border-white/[0.12] rounded-2xl shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.08] bg-[#060606]">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#ff6b00]/15 border border-[#ff6b00]/30 flex items-center justify-center text-[#ff6b00] shrink-0">
              <Accessibility className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="drck-a11y-modal-title"
                className="font-display text-base font-bold text-white leading-tight truncate"
              >
                {isEs ? 'Accesibilidad' : 'Accessibility'}
              </h2>
              <p className="text-xs text-[#a8a8a8] truncate">
                {isEs
                  ? 'Preferencias visuales guardadas localmente'
                  : 'Visual preferences saved locally'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isEs ? 'Cerrar panel de accesibilidad' : 'Close accessibility panel'}
            className="w-8 h-8 rounded-lg hover:bg-white/10 text-[#a8a8a8] hover:text-white flex items-center justify-center shrink-0 transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Local persistence notice */}
          <div className="p-3 rounded-xl bg-[#141414] border border-white/[0.08] flex items-start gap-2.5">
            <HardDrive className="w-4 h-4 text-[#ff6b00] shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">
                {isEs ? 'Guardado en este navegador' : 'Stored in this browser'}
              </p>
              <p className="text-[11px] text-[#a8a8a8] mt-0.5 leading-snug">
                {isEs
                  ? 'Los cambios se aplican al instante en toda la app sin requerir inicio de sesión con Google.'
                  : 'Changes apply immediately across the app without requiring Google sign-in.'}
              </p>
            </div>
          </div>

          {/* Toggles */}
          <div className="space-y-1.5">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a8a8a8] px-1">
              {isEs ? 'Funciones integradas' : 'Built-in features'}
            </p>
            <div className="divide-y divide-white/[0.07] rounded-xl bg-[#121212] border border-white/[0.08] overflow-hidden">
              {ACCESSIBILITY_OPTIONS.map((option) => {
                const enabled = settings[option.key];
                const title = isEs ? option.titleEs : option.titleEn;
                const description = isEs ? option.descriptionEs : option.descriptionEn;
                return (
                  <div
                    key={option.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-3 hover:bg-white/[0.02] transition-colors"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-white">{title}</p>
                      <p className="text-xs text-[#a8a8a8] leading-snug mt-0.5">{description}</p>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={title}
                      onClick={() => onChangeSetting(option.key, !enabled)}
                      className={`relative w-10 h-6 rounded-full shrink-0 transition-colors cursor-pointer ${
                        enabled ? 'bg-[#ff6b00]' : 'bg-white/20'
                      }`}
                    >
                      <span
                        className={`block w-4 h-4 rounded-full bg-white shadow transition-transform ${
                          enabled ? 'translate-x-5' : 'translate-x-1'
                        }`}
                      />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Chrome Web Store link */}
          <a
            href={CHROME_WEB_STORE_ACCESSIBILITY_URL}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={
              isEs
                ? 'Añadir funciones de accesibilidad — Abre Chrome Web Store'
                : 'Add accessibility features — Opens Chrome Web Store'
            }
            className="w-full p-3.5 rounded-xl bg-[#121212] hover:bg-[#1a1a1a] border border-white/[0.08] hover:border-[#ff6b00]/40 text-white flex items-center justify-between gap-3 transition-colors cursor-pointer group"
          >
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-[#ff6b00]/12 border border-[#ff6b00]/25 flex items-center justify-center shrink-0 text-[#ff6b00]">
                <Accessibility className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-white leading-snug">
                  {isEs ? 'Añadir funciones de accesibilidad' : 'Add accessibility extensions'}
                </p>
                <p className="text-xs text-[#a8a8a8] leading-snug mt-0.5">
                  {isEs ? 'Abre Chrome Web Store' : 'Opens Chrome Web Store'}
                </p>
              </div>
            </div>
            <ExternalLink className="w-4 h-4 text-[#a8a8a8] group-hover:text-[#ff6b00] shrink-0 transition-colors" />
          </a>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#060606] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onResetDefaults}
            className="h-8 px-3 rounded-lg border border-white/[0.12] hover:bg-white/[0.08] text-xs font-medium text-[#d4d4d4] hover:text-white inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{isEs ? 'Restaurar' : 'Reset'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold transition-colors cursor-pointer"
          >
            {isEs ? 'Listo' : 'Done'}
          </button>
        </div>
      </div>
    </div>
  );
};
