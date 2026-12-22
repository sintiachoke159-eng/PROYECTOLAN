import type { MiniAppId } from './androidMiniApps';

export const FLOATING_PAD_STORAGE_KEY = 'drck:floating-pad-v1';

/** 1080 × 1920 exact vertical 9:16 proportion */
export const FLOATING_PAD_ASPECT_WIDTH = 1080;
export const FLOATING_PAD_ASPECT_HEIGHT = 1920;
export const FLOATING_PAD_DEFAULT_WIDTH = 240;
export const FLOATING_PAD_MIN_WIDTH = 140;
export const FLOATING_PAD_MAX_WIDTH = 460;
export const FLOATING_PAD_EDGE_MARGIN = 12;

export interface FloatingPadRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FloatingPadState {
  x: number;
  y: number;
  width: number;
  activeApp: MiniAppId;
  youtubeUrl: string;
  spotifyUrl: string;
  googleQuery: string;
  googleHistory: string[];
}

export function getPadHeightForWidth(width: number): number {
  const safeW = Number.isFinite(width) && width > 0 ? width : FLOATING_PAD_DEFAULT_WIDTH;
  return Math.round((safeW * FLOATING_PAD_ASPECT_HEIGHT) / FLOATING_PAD_ASPECT_WIDTH);
}

export function getMaxPadWidth(
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): number {
  const safeVW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeVH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const usableW = Math.max(80, safeVW - margin * 2);
  const usableH = Math.max(80, safeVH - margin * 2);
  const maxFromHeight = Math.floor((usableH * FLOATING_PAD_ASPECT_WIDTH) / FLOATING_PAD_ASPECT_HEIGHT);
  return Math.max(1, Math.min(FLOATING_PAD_MAX_WIDTH, usableW, maxFromHeight));
}

export function clampPadWidth(
  width: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): number {
  const maxW = getMaxPadWidth(viewportWidth, viewportHeight, margin);
  const minW = Math.min(FLOATING_PAD_MIN_WIDTH, maxW);
  const candidate = Number.isFinite(width) ? width : FLOATING_PAD_DEFAULT_WIDTH;
  return Math.round(Math.max(minW, Math.min(maxW, candidate)));
}

export function clampPadPosition(
  x: number,
  y: number,
  width: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): { x: number; y: number } {
  const safeVW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeVH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const clampedW = clampPadWidth(width, safeVW, safeVH, margin);
  const height = getPadHeightForWidth(clampedW);

  const minX = Math.min(margin, Math.max(0, (safeVW - clampedW) / 2));
  const minY = Math.min(margin, Math.max(0, (safeVH - height) / 2));
  const maxX = Math.max(minX, safeVW - clampedW - minX);
  const maxY = Math.max(minY, safeVH - height - minY);

  const safeX = Number.isFinite(x) ? x : maxX;
  const safeY = Number.isFinite(y) ? y : minY;

  return {
    x: Math.round(Math.max(minX, Math.min(maxX, safeX))),
    y: Math.round(Math.max(minY, Math.min(maxY, safeY))),
  };
}

export function getDefaultPadRect(
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): FloatingPadRect {
  const safeVW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeVH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;
  const width = clampPadWidth(FLOATING_PAD_DEFAULT_WIDTH, safeVW, safeVH, margin);
  const height = getPadHeightForWidth(width);
  const rawX = safeVW - width - Math.max(margin, 20);
  const rawY = Math.round((safeVH - height) / 2);
  const pos = clampPadPosition(rawX, rawY, width, safeVW, safeVH, margin);
  return { x: pos.x, y: pos.y, width, height };
}

/**
 * Resizes smoothly from the bottom-right corner while locking the exact 9:16 proportion.
 */
export function computeResizedPadWidth(
  startWidth: number,
  deltaX: number,
  deltaY: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): number {
  const safeDX = Number.isFinite(deltaX) ? deltaX : 0;
  const safeDY = Number.isFinite(deltaY) ? deltaY : 0;
  const widthFromY = (safeDY * FLOATING_PAD_ASPECT_WIDTH) / FLOATING_PAD_ASPECT_HEIGHT;
  const effectiveDelta = Math.abs(safeDX) >= Math.abs(widthFromY) ? safeDX : widthFromY;
  return clampPadWidth(startWidth + effectiveDelta, viewportWidth, viewportHeight, margin);
}

/**
 * Ensures the pad remains completely inside the viewport while resizing from the bottom-right corner.
 */
export function clampResizedPadRect(
  anchorX: number,
  anchorY: number,
  desiredWidth: number,
  viewportWidth: number,
  viewportHeight: number,
  margin = FLOATING_PAD_EDGE_MARGIN
): FloatingPadRect {
  const safeVW = Number.isFinite(viewportWidth) && viewportWidth > 0 ? viewportWidth : 1280;
  const safeVH = Number.isFinite(viewportHeight) && viewportHeight > 0 ? viewportHeight : 800;

  const maxFromRight = Math.max(1, safeVW - Math.max(0, anchorX) - margin);
  const maxFromBottom = Math.max(
    1,
    Math.floor(((safeVH - Math.max(0, anchorY) - margin) * FLOATING_PAD_ASPECT_WIDTH) / FLOATING_PAD_ASPECT_HEIGHT)
  );
  const globalMax = getMaxPadWidth(safeVW, safeVH, margin);
  const minW = Math.min(FLOATING_PAD_MIN_WIDTH, globalMax);

  const boundedMax = Math.max(minW, Math.min(globalMax, maxFromRight, maxFromBottom));
  const width = Math.round(Math.max(minW, Math.min(boundedMax, desiredWidth)));
  const height = getPadHeightForWidth(width);
  const pos = clampPadPosition(anchorX, anchorY, width, safeVW, safeVH, margin);

  return { x: pos.x, y: pos.y, width, height };
}

const VALID_APPS = new Set<MiniAppId>(['home', 'youtube', 'google', 'spotify']);

export function loadFloatingPadState(
  viewportWidth: number,
  viewportHeight: number,
  storage?: Pick<Storage, 'getItem'> | null
): FloatingPadState {
  const fallbackRect = getDefaultPadRect(viewportWidth, viewportHeight);
  const fallback: FloatingPadState = {
    x: fallbackRect.x,
    y: fallbackRect.y,
    width: fallbackRect.width,
    activeApp: 'home',
    youtubeUrl: '',
    spotifyUrl: '',
    googleQuery: '',
    googleHistory: [],
  };

  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return fallback;

  try {
    const raw = store.getItem(FLOATING_PAD_STORAGE_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<FloatingPadState> | null;
    if (!parsed || typeof parsed !== 'object') return fallback;

    const width = clampPadWidth(
      typeof parsed.width === 'number' ? parsed.width : fallback.width,
      viewportWidth,
      viewportHeight
    );
    const pos = clampPadPosition(
      typeof parsed.x === 'number' ? parsed.x : fallback.x,
      typeof parsed.y === 'number' ? parsed.y : fallback.y,
      width,
      viewportWidth,
      viewportHeight
    );
    const activeApp: MiniAppId =
      typeof parsed.activeApp === 'string' && VALID_APPS.has(parsed.activeApp as MiniAppId)
        ? (parsed.activeApp as MiniAppId)
        : 'home';
    const youtubeUrl = typeof parsed.youtubeUrl === 'string' ? parsed.youtubeUrl : '';
    const spotifyUrl = typeof parsed.spotifyUrl === 'string' ? parsed.spotifyUrl : '';
    const googleQuery = typeof parsed.googleQuery === 'string' ? parsed.googleQuery : '';
    const googleHistory = Array.isArray(parsed.googleHistory)
      ? parsed.googleHistory
          .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          .slice(0, 6)
      : [];

    return {
      x: pos.x,
      y: pos.y,
      width,
      activeApp,
      youtubeUrl,
      spotifyUrl,
      googleQuery,
      googleHistory,
    };
  } catch {
    return fallback;
  }
}

export function saveFloatingPadState(
  state: FloatingPadState,
  storage?: Pick<Storage, 'setItem'> | null
): void {
  const store = storage ?? (typeof window !== 'undefined' ? window.localStorage : null);
  if (!store) return;
  try {
    store.setItem(FLOATING_PAD_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // ignore storage quota errors
  }
}
