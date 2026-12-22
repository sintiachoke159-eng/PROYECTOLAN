export const CHROME_WEB_STORE_ACCESSIBILITY_URL =
  'https://chromewebstore.google.com/category/extensions/make_chrome_yours/accessibility';

export const ACCESSIBILITY_STORAGE_KEY = 'drck_accessibility_v1';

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

export interface AccessibilityOptionMeta {
  key: keyof AccessibilitySettings;
  titleEs: string;
  titleEn: string;
  descriptionEs: string;
  descriptionEn: string;
}

export const ACCESSIBILITY_OPTIONS: AccessibilityOptionMeta[] = [
  {
    key: 'highContrast',
    titleEs: 'Alto contraste',
    titleEn: 'High contrast',
    descriptionEs: 'Refuerza bordes y contraste visual para mejorar la lectura.',
    descriptionEn: 'Boosts visual contrast and edges for easier reading.',
  },
  {
    key: 'largeText',
    titleEs: 'Texto grande',
    titleEn: 'Large text',
    descriptionEs: 'Aumenta el tamaño de fuente en toda la interfaz.',
    descriptionEn: 'Increases font sizing across the entire interface.',
  },
  {
    key: 'reduceMotion',
    titleEs: 'Reducir animaciones',
    titleEn: 'Reduce motion',
    descriptionEs: 'Desactiva transiciones y efectos de movimiento continuo.',
    descriptionEn: 'Disables continuous motion effects and transitions.',
  },
  {
    key: 'enhancedFocus',
    titleEs: 'Foco visible mejorado',
    titleEn: 'Enhanced focus ring',
    descriptionEs: 'Destaca el contorno del elemento seleccionado con teclado.',
    descriptionEn: 'Highlights the keyboard-focused element with a bold ring.',
  },
  {
    key: 'screenReaderHints',
    titleEs: 'Avisos para lector de pantalla',
    titleEn: 'Screen reader hints',
    descriptionEs: 'Anuncia cambios de canción y ajustes mediante regiones aria-live.',
    descriptionEn: 'Announces track and setting changes via aria-live regions.',
  },
];

export function sanitizeAccessibilitySettings(raw: unknown): AccessibilitySettings {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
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
    if (typeof localStorage === 'undefined') {
      return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
    }
    const raw = localStorage.getItem(ACCESSIBILITY_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
    return sanitizeAccessibilitySettings(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  }
}

export function saveAccessibilityToStorage(settings: AccessibilitySettings): void {
  try {
    if (typeof localStorage === 'undefined') return;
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

export function getActiveAccessibilityCount(settings: AccessibilitySettings): number {
  let count = 0;
  if (settings.highContrast) count += 1;
  if (settings.largeText) count += 1;
  if (settings.reduceMotion) count += 1;
  if (settings.enhancedFocus) count += 1;
  return count;
}
