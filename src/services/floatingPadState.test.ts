import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FLOATING_PAD_DEFAULT_WIDTH,
  FLOATING_PAD_EDGE_MARGIN,
  FLOATING_PAD_MAX_WIDTH,
  FLOATING_PAD_MIN_WIDTH,
  FLOATING_PAD_STORAGE_KEY,
  clampPadPosition,
  clampPadWidth,
  clampResizedPadRect,
  computeResizedPadWidth,
  getDefaultPadRect,
  getMaxPadWidth,
  getPadHeightForWidth,
  loadFloatingPadState,
  saveFloatingPadState,
} from './floatingPadState';

test('maintains exact 9:16 (1080x1920) vertical proportion', () => {
  assert.equal(getPadHeightForWidth(240), 427);
  assert.equal(getPadHeightForWidth(270), 480);
  assert.equal(getPadHeightForWidth(1080), 1920);
  assert.equal(getPadHeightForWidth(Number.NaN), 427);
});

test('clamps pad width between 140px and min(460px, height/width limit)', () => {
  assert.equal(getMaxPadWidth(1440, 900), FLOATING_PAD_MAX_WIDTH);
  assert.equal(clampPadWidth(80, 1440, 900), FLOATING_PAD_MIN_WIDTH);
  assert.equal(clampPadWidth(600, 1440, 900), FLOATING_PAD_MAX_WIDTH);

  // Shorter screen restricts max width so the 9:16 box fits vertically
  const shortMax = getMaxPadWidth(1280, 500);
  assert.equal(shortMax, Math.floor(((500 - FLOATING_PAD_EDGE_MARGIN * 2) * 9) / 16));
  assert.equal(clampPadWidth(460, 1280, 500), shortMax);
});

test('keeps dragged position strictly inside visible viewport edges', () => {
  const rect = getDefaultPadRect(1440, 900);
  assert.equal(rect.width, FLOATING_PAD_DEFAULT_WIDTH);
  assert.equal(rect.height, 427);

  const clampedTL = clampPadPosition(-200, -100, 240, 1440, 900);
  assert.equal(clampedTL.x, FLOATING_PAD_EDGE_MARGIN);
  assert.equal(clampedTL.y, FLOATING_PAD_EDGE_MARGIN);

  const clampedBR = clampPadPosition(5000, 5000, 240, 1440, 900);
  assert.equal(clampedBR.x, 1440 - 240 - FLOATING_PAD_EDGE_MARGIN);
  assert.equal(clampedBR.y, 900 - 427 - FLOATING_PAD_EDGE_MARGIN);
});

test('resizes proportionally and respects viewport right/bottom edges', () => {
  const grown = computeResizedPadWidth(240, 60, 20, 1440, 900);
  assert.equal(grown, 300);

  const grownByY = computeResizedPadWidth(240, 0, 160, 1440, 900);
  assert.equal(grownByY, 330);

  const bounded = clampResizedPadRect(1200, 100, 460, 1440, 900);
  assert.equal(bounded.width, 1440 - 1200 - FLOATING_PAD_EDGE_MARGIN);
  assert.equal(bounded.height, getPadHeightForWidth(bounded.width));
});

test('loads and saves floating pad state safely via localStorage', () => {
  const mem = new Map<string, string>();
  const storage = {
    getItem: (k: string) => mem.get(k) ?? null,
    setItem: (k: string, v: string) => {
      mem.set(k, v);
    },
  };

  const initial = loadFloatingPadState(1440, 900, storage);
  assert.equal(initial.width, FLOATING_PAD_DEFAULT_WIDTH);
  assert.equal(initial.activeApp, 'home');
  assert.equal(initial.youtubeUrl, '');
  assert.equal(initial.spotifyUrl, '');
  assert.deepEqual(initial.googleHistory, []);

  saveFloatingPadState(
    {
      x: 9999,
      y: -50,
      width: 320,
      activeApp: 'spotify',
      youtubeUrl: 'https://youtu.be/dQw4w9WgXcQ',
      spotifyUrl: 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC',
      googleQuery: 'techno 130 bpm',
      googleHistory: ['techno 130 bpm', 'house mix'],
    },
    storage
  );
  const loaded = loadFloatingPadState(1440, 900, storage);
  assert.equal(loaded.width, 320);
  assert.equal(loaded.activeApp, 'spotify');
  assert.equal(loaded.youtubeUrl, 'https://youtu.be/dQw4w9WgXcQ');
  assert.equal(loaded.spotifyUrl, 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC');
  assert.equal(loaded.googleQuery, 'techno 130 bpm');
  assert.deepEqual(loaded.googleHistory, ['techno 130 bpm', 'house mix']);
  assert.equal(loaded.x, 1440 - 320 - FLOATING_PAD_EDGE_MARGIN);
  assert.equal(loaded.y, FLOATING_PAD_EDGE_MARGIN);

  mem.set(FLOATING_PAD_STORAGE_KEY, '{invalid-json');
  const recovered = loadFloatingPadState(1440, 900, storage);
  assert.equal(recovered.width, FLOATING_PAD_DEFAULT_WIDTH);
  assert.equal(recovered.activeApp, 'home');
  assert.equal(recovered.youtubeUrl, '');
});
