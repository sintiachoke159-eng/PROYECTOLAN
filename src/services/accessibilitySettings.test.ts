import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_ACCESSIBILITY_SETTINGS,
  areAccessibilitySettingsEqual,
  getActiveAccessibilityCount,
  sanitizeAccessibilitySettings,
} from './accessibilitySettings';

test('sanitizeAccessibilitySettings returns defaults for invalid inputs', () => {
  assert.deepEqual(sanitizeAccessibilitySettings(null), DEFAULT_ACCESSIBILITY_SETTINGS);
  assert.deepEqual(sanitizeAccessibilitySettings(undefined), DEFAULT_ACCESSIBILITY_SETTINGS);
  assert.deepEqual(sanitizeAccessibilitySettings('invalid'), DEFAULT_ACCESSIBILITY_SETTINGS);
  assert.deepEqual(sanitizeAccessibilitySettings([]), DEFAULT_ACCESSIBILITY_SETTINGS);
});

test('sanitizeAccessibilitySettings coerces valid fields and preserves screenReaderHints default', () => {
  const sanitized = sanitizeAccessibilitySettings({
    highContrast: 1,
    largeText: true,
    reduceMotion: 0,
    enhancedFocus: 'yes',
  });
  assert.deepEqual(sanitized, {
    highContrast: true,
    largeText: true,
    reduceMotion: false,
    enhancedFocus: true,
    screenReaderHints: true,
  });

  const explicitOff = sanitizeAccessibilitySettings({
    screenReaderHints: false,
  });
  assert.equal(explicitOff.screenReaderHints, false);
});

test('areAccessibilitySettingsEqual compares all five flags accurately', () => {
  const a = { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  const b = { ...DEFAULT_ACCESSIBILITY_SETTINGS };
  assert.equal(areAccessibilitySettingsEqual(a, b), true);
  b.largeText = true;
  assert.equal(areAccessibilitySettingsEqual(a, b), false);
});

test('getActiveAccessibilityCount counts visual toggles excluding default screenReaderHints', () => {
  assert.equal(getActiveAccessibilityCount(DEFAULT_ACCESSIBILITY_SETTINGS), 0);
  assert.equal(
    getActiveAccessibilityCount({
      ...DEFAULT_ACCESSIBILITY_SETTINGS,
      highContrast: true,
      largeText: true,
      reduceMotion: true,
    }),
    3
  );
});
