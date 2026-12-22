import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildDiagnosticsReport,
  formatLatencyMs,
  sanitizeDiagnosticLabel,
} from './diagnosticsService';

test('formatLatencyMs handles valid values and missing metrics cleanly', () => {
  assert.equal(formatLatencyMs(12.345), '12.3 ms');
  assert.equal(formatLatencyMs(0), '0.0 ms');
  assert.equal(formatLatencyMs(null), '—');
  assert.equal(formatLatencyMs(-5), '—');
});

test('sanitizeDiagnosticLabel redacts emails, bearer tokens, and secret query pairs', () => {
  const clean = sanitizeDiagnosticLabel(
    'user@example.com Bearer abc.def.ghi token=supersecret123 key=xyz'
  );
  assert.equal(clean.includes('user@example.com'), false);
  assert.equal(clean.includes('abc.def.ghi'), false);
  assert.equal(clean.includes('supersecret123'), false);
  assert.ok(clean.includes('[redacted]'));
});

test('buildDiagnosticsReport classifies ok, warn, and error overall statuses accurately', () => {
  const okReport = buildDiagnosticsReport({
    isEs: true,
    audioContextState: 'running',
    sampleRate: 48000,
    baseLatencyMs: 5.2,
    outputLatencyMs: 10.4,
    attachedDecks: 2,
    bypass: false,
    keylockSupported: true,
    offlineAudioSupported: true,
    audioWorkletSupported: true,
    online: true,
    storageSupported: true,
    storagePersisted: true,
    storagePercentUsed: 18.5,
    cloudConnected: true,
    cloudSyncing: false,
    cloudHasError: false,
    lastSyncedAt: Date.now(),
    localTrackCount: 12,
    localPlaylistCount: 3,
    automixEditCount: 4,
  });
  assert.equal(okReport.overallStatus, 'ok');
  assert.equal(okReport.items.length, 6);

  const errorReport = buildDiagnosticsReport({
    isEs: false,
    audioContextState: 'running',
    sampleRate: 44100,
    baseLatencyMs: 8,
    outputLatencyMs: null,
    attachedDecks: 1,
    bypass: true,
    keylockSupported: false,
    offlineAudioSupported: true,
    audioWorkletSupported: false,
    online: false,
    storageSupported: true,
    storagePersisted: false,
    storagePercentUsed: 94.2,
    cloudConnected: false,
    cloudSyncing: false,
    cloudHasError: true,
    lastSyncedAt: null,
    localTrackCount: 1,
    localPlaylistCount: 0,
    automixEditCount: 0,
  });
  assert.equal(errorReport.overallStatus, 'error');
  assert.equal(
    errorReport.items.find((i) => i.id === 'network')?.status,
    'warn'
  );
  assert.equal(
    errorReport.items.find((i) => i.id === 'storage')?.status,
    'error'
  );
});
