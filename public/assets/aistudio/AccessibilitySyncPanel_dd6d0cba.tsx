import React from 'react';
import {
  Accessibility,
  Check,
  Cloud,
  CloudOff,
  ExternalLink,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';

export const CHROME_WEB_STORE_ACCESSIBILITY_URL =
  'https://chromewebstore.google.com/category/extensions/make_chrome_yours/accessibility';

export const ACCESSIBILITY_STORAGE_KEY = 'ytm_clone_accessibility_v1';

export interface AccessibilitySettings {
  highContrast: boolean;
  largeText: boolean;
  reduceMotion: boolean;
  enhancedFocus: boolean;
  screenReaderHints: boolean;
}

export const DEFAULT_ACCESSIBILITY_SETTINGS: AccessibilitySettings = {
  highContrast: false,
  largeText: false,
  reduceMotion: false,
  enhancedFocus: false,
  screenReaderHints: true,
};

export function sanitizeAccessibilitySettings(raw: unknown): AccessibilitySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  }
  const obj = raw as Record<string, unknown>;
  return {
    highContrast: Boolean(obj.highContrast),
    largeText: Boolean(obj.largeText),
    reduceMotion: Boolean(obj.reduceMotion),
    enhancedFocus: Boolean(obj.enhancedFocus),
    screenReaderHints:
      typeof obj.screenReaderHints === 'boolean'
        ? obj.screenReaderHints
        : DEFAULT_ACCESSIBILITY_SETTINGS.screenReaderHints,
  };
}

export function areAccessibilitySettingsEqual(
  a: AccessibilitySettings,
  b: AccessibilitySettings
): boolean {
  return (
    a.highContrast === b.highContrast &&
    a.largeText === b.largeText &&
    a.reduceMotion === b.reduceMotion &&
    a.enhancedFocus === b.enhancedFocus &&
    a.screenReaderHints === b.screenReaderHints
  );
}

export function loadAccessibilityFromStorage(): AccessibilitySettings {
  try {
    const raw = localStorage.getItem(ACCESSIBILITY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
    return sanitizeAccessibilitySettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  }
}

export function saveAccessibilityToStorage(settings: AccessibilitySettings): void {
  try {
    localStorage.setItem(ACCESSIBILITY_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage quota errors
  }
}

export function applyAccessibilityToDocument(settings: AccessibilitySettings): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.setAttribute('data-a11y-high-contrast', settings.highContrast ? 'true' : 'false');
  root.setAttribute('data-a11y-large-text', settings.largeText ? 'true' : 'false');
  root.setAttribute('data-a11y-reduce-motion', settings.reduceMotion ? 'true' : 'false');
  root.setAttribute('data-a11y-enhanced-focus', settings.enhancedFocus ? 'true' : 'false');
}

interface AccessibilityChromeStoreRowProps {
  compact?: boolean;
  onAfterClick?: () => void;
}

export function AccessibilityChromeStoreRow({
  compact = false,
  onAfterClick,
}: AccessibilityChromeStoreRowProps) {
  return (
    <a
      href={CHROME_WEB_STORE_ACCESSIBILITY_URL}
      target="_blank"
      rel="noopener noreferrer"
      onClick={onAfterClick}
      aria-label="Añadir funciones de accesibilidad — Abre Chrome Web Store"
      className={
        compact
          ? 'w-full px-3 py-2 rounded-lg hover:bg-[#292929] text-white flex items-center justify-between gap-2.5 transition-colors cursor-pointer group'
          : 'w-full p-3.5 rounded-xl bg-[#181818] hover:bg-[#262626] border border-white/[0.12] hover:border-white/[0.24] text-white flex items-center justify-between gap-3 transition-colors cursor-pointer group'
      }
    >
      <div className="flex items-center gap-3 min-w-0">
        <div
          className={
            compact
              ? 'w-6 h-6 rounded-md bg-white/[0.08] flex items-center justify-center shrink-0 text-sky-400'
              : 'w-10 h-10 rounded-lg bg-sky-500/15 border border-sky-400/25 flex items-center justify-center shrink-0 text-sky-300'
          }
        >
          <Accessibility size={compact ? 14 : 20} />
        </div>
        <div id={compact ? undefined : 'labelWrapper'} className="min-w-0 flex-1">
          <div
            id={compact ? undefined : 'label'}
            className={
              compact
                ? 'text-xs font-medium text-white truncate'
                : 'text-sm font-semibold text-white leading-snug'
            }
          >
            Añadir funciones de accesibilidad
          </div>
          <div
            id={compact ? undefined : 'subLabel'}
            className={
              compact
                ? 'cr-secondary-text text-[11px] text-[#AAAAAA] truncate'
                : 'cr-secondary-text text-xs text-[#AAAAAA] leading-snug mt-0.5'
            }
          >
            Abre Chrome Web Store
          </div>
        </div>
      </div>
      <ExternalLink
        size={compact ? 13 : 16}
        className="text-[#AAAAAA] group-hover:text-white shrink-0 transition-colors"
      />
    </a>
  );
}

interface AccessibilitySyncModalProps {
  open: boolean;
  onClose: () => void;
  settings: AccessibilitySettings;
  onChangeSetting: (key: keyof AccessibilitySettings, value: boolean) => void;
  onResetDefaults: () => void;
  isSignedIn: boolean;
  userEmail?: string | null;
  isSyncing: boolean;
  lastSyncedLabel: string | null;
  onSyncNow: () => void;
  onSignIn: () => void;
  isSigningIn: boolean;
}

const ACCESSIBILITY_OPTIONS: {
  key: keyof AccessibilitySettings;
  title: string;
  description: string;
}[] = [
  {
    key: 'highContrast',
    title: 'Alto contraste',
    description: 'Refuerza bordes y contraste visual para mejorar la lectura.',
  },
  {
    key: 'largeText',
    title: 'Texto grande',
    description: 'Aumenta el tamaño de fuente en toda la interfaz.',
  },
  {
    key: 'reduceMotion',
    title: 'Reducir animaciones',
    description: 'Desactiva transiciones y efectos de movimiento continuo.',
  },
  {
    key: 'enhancedFocus',
    title: 'Foco visible mejorado',
    description: 'Destaca el contorno del elemento seleccionado con teclado.',
  },
  {
    key: 'screenReaderHints',
    title: 'Avisos para lector de pantalla',
    description: 'Anuncia cambios de canción y ajustes mediante regiones aria-live.',
  },
];

export function AccessibilitySyncModal({
  open,
  onClose,
  settings,
  onChangeSetting,
  onResetDefaults,
  isSignedIn,
  userEmail,
  isSyncing,
  lastSyncedLabel,
  onSyncNow,
  onSignIn,
  isSigningIn,
}: AccessibilitySyncModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="a11y-sync-modal-title"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg bg-[#212121] border border-white/[0.14] rounded-2xl shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-white/[0.1] bg-[#181818]">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-full bg-sky-500/15 border border-sky-400/25 flex items-center justify-center text-sky-300 shrink-0">
              <Accessibility size={18} />
            </div>
            <div className="min-w-0">
              <h2
                id="a11y-sync-modal-title"
                className="text-base font-bold text-white leading-tight truncate"
              >
                Accesibilidad y sincronización
              </h2>
              <p className="text-xs text-[#AAAAAA] truncate">
                {isSignedIn
                  ? `Sincronizado con ${userEmail || 'Google'}`
                  : 'Guardado localmente en este navegador'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar panel de accesibilidad"
            className="w-8 h-8 rounded-full hover:bg-white/10 text-[#AAAAAA] hover:text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
          {/* Enlace directo solicitado: Chrome Web Store */}
          <AccessibilityChromeStoreRow />

          {/* Barra de sincronización */}
          <div className="p-3.5 rounded-xl bg-[#161618] border border-white/[0.1] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              {isSignedIn ? (
                <Cloud size={18} className="text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <CloudOff size={18} className="text-amber-400 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <span>
                    {isSignedIn
                      ? 'Sincronización en la nube activa'
                      : 'Sincronización en la nube inactiva'}
                  </span>
                  {isSignedIn && !isSyncing && (
                    <Check size={12} className="text-emerald-400 shrink-0" />
                  )}
                </div>
                <div className="text-[11px] text-[#AAAAAA] mt-0.5">
                  {isSignedIn
                    ? lastSyncedLabel
                      ? `Última sincronización: ${lastSyncedLabel}`
                      : 'Los cambios se sincronizan al instante entre tus sesiones.'
                    : 'Inicia sesión con Google para sincronizar estas funciones en todos tus dispositivos.'}
                </div>
              </div>
            </div>

            {isSignedIn ? (
              <button
                type="button"
                onClick={onSyncNow}
                disabled={isSyncing}
                className="h-8 px-3.5 rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-[#030303] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                {isSyncing ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <RefreshCw size={13} />
                )}
                <span>Sincronizar</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={onSignIn}
                disabled={isSigningIn}
                className="h-8 px-3.5 rounded-full bg-white hover:bg-white/90 disabled:opacity-60 text-[#030303] text-xs font-bold inline-flex items-center justify-center gap-1.5 shrink-0 cursor-pointer"
              >
                {isSigningIn ? (
                  <Loader2 size={13} className="animate-spin" />
                ) : (
                  <Cloud size={13} />
                )}
                <span>Conectar Google</span>
              </button>
            )}
          </div>

          {/* Opciones sincronizables */}
          <div className="space-y-1.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#AAAAAA] px-1">
              Funciones integradas
            </div>
            <div className="divide-y divide-white/[0.08] rounded-xl bg-[#181818] border border-white/[0.1] overflow-hidden">
              {ACCESSIBILITY_OPTIONS.map((option) => {
                const enabled = settings[option.key];
                return (
                  <div
                    key={option.key}
                    className="flex items-center justify-between gap-3 px-3.5 py-3 hover:bg-white/[0.03] transition-colors"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-white">{option.title}</div>
                      <div className="text-xs text-[#AAAAAA] leading-snug">
                        {option.description}
                      </div>
                    </div>
                    <button
                      type="button"
                      role="switch"
                      aria-checked={enabled}
                      aria-label={option.title}
                      onClick={() => onChangeSetting(option.key, !enabled)}
                      className={`relative w-10 h-6 rounded-full shrink-0 transition-colors cursor-pointer ${
                        enabled ? 'bg-sky-500' : 'bg-white/20'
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
        </div>

        {/* Pie */}
        <div className="px-5 py-3 border-t border-white/[0.1] bg-[#181818] flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onResetDefaults}
            className="h-8 px-3 rounded-full border border-white/[0.14] hover:bg-white/[0.08] text-xs font-medium text-[#CCCCCC] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RotateCcw size={13} />
            <span>Restaurar</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-4 rounded-full bg-white hover:bg-white/90 text-[#030303] text-xs font-bold cursor-pointer"
          >
            Listo
          </button>
        </div>
      </div>
    </div>
  );
}
