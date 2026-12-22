import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPortableBackup,
  formatCloudSaveSummary,
  isFirestoreQuotaError,
  mergeLocalHistoryEntries,
  mergeLocalPlaylistsForRestore,
  parsePortableBackup,
} from './dataBackup';
import type { LocalAudioTrack, LocalPlayHistoryEntry, LocalPlaylist } from '../types/spotify';
import type { TrackEdit } from './automixEditState';

const sampleTrack: LocalAudioTrack = {
  id: 'local:t1',
  name: 'Set Apertura',
  artist: 'DJ Demo',
  album: 'Noche Viernes',
  genre: 'House',
  fileName: 'set-apertura.mp3',
  mimeType: 'audio/mpeg',
  sizeBytes: 2048000,
  durationMs: 185000,
  liked: true,
  tags: ['fiesta', 'apertura'],
  artistImageUrl: 'https://example.com/artist.jpg',
  addedAt: '2026-12-01T10:00:00.000Z',
};

const samplePlaylist: LocalPlaylist = {
  id: 'pl_1',
  name: 'Warmup',
  description: 'Inicio de evento',
  trackIds: ['local:t1'],
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T12:00:00.000Z',
};

const sampleHistory: LocalPlayHistoryEntry = {
  id: 'h1',
  trackId: 'local:t1',
  name: 'Set Apertura',
  artist: 'DJ Demo',
  source: 'local',
  durationMs: 185000,
  playedAt: '2026-12-01T13:00:00.000Z',
};

const sampleEdit: TrackEdit = {
  trimStartSec: 3.5,
  trimEndSec: 170,
  mixOffsetSec: -2,
  cues: [{ id: 'c1', label: 'DROP', timeSec: 45, color: '#ff6b00' }],
  splits: [],
  mutedRegions: [],
  loopStartSec: null,
  loopEndSec: null,
  loopEnabled: false,
};

test('buildPortableBackup strips huge base64 data URIs and clamps preferences', () => {
  const backup = buildPortableBackup({
    language: 'es',
    compactRows: true,
    crossfadeSeconds: 99,
    localPlaylists: [samplePlaylist],
    localTracks: [{ ...sampleTrack, artistImageUrl: 'data:image/png;base64,AAAA' }],
    localHistory: [sampleHistory],
    automixEdits: { 'local:t1': sampleEdit },
    artistProfiles: [
      {
        key: 'dj demo',
        name: 'DJ Demo',
        photoUrl: 'data:image/jpeg;base64,HUGE',
        createdAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
      },
    ],
    artistPhotoMap: {
      'dj demo': 'https://example.com/dj.jpg',
      'bad artist': 'data:image/png;base64,BLOB',
    },
  });

  assert.equal(backup.prefs.crossfadeSeconds, 32);
  assert.equal(backup.localTracksMeta[0].artistImageUrl, undefined);
  assert.equal(backup.artistProfiles[0].photoUrl, undefined);
  assert.deepEqual(backup.artistPhotoMap, { 'dj demo': 'https://example.com/dj.jpg' });
});

test('parsePortableBackup round-trips valid v1 backup and also reads v2 Drive snapshots', () => {
  const backup = buildPortableBackup({
    language: 'es',
    compactRows: false,
    crossfadeSeconds: 8,
    localPlaylists: [samplePlaylist],
    localTracks: [sampleTrack],
    localHistory: [sampleHistory],
    automixEdits: { 'local:t1': sampleEdit },
    artistProfiles: [],
    artistPhotoMap: {},
  });

  const parsed = parsePortableBackup(JSON.stringify(backup), 'es');
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.stats.playlists, 1);
    assert.equal(parsed.stats.tracksMeta, 1);
    assert.equal(parsed.stats.history, 1);
    assert.equal(parsed.stats.automixEdits, 1);
    assert.equal(parsed.backup.prefs.crossfadeSeconds, 8);
  }

  const v2 = JSON.stringify({
    schemaVersion: 2,
    app: 'DRCK EVENTO',
    createdAt: '2026-12-10T00:00:00.000Z',
    playlists: [{ name: 'Drive Mix', trackIds: ['local:t1'] }],
    tracksMeta: [sampleTrack],
    prefs: { language: 'en', compactRows: true },
  });
  const parsedV2 = parsePortableBackup(v2, 'es');
  assert.equal(parsedV2.ok, true);
  if (parsedV2.ok) {
    assert.equal(parsedV2.stats.playlists, 1);
    assert.equal(parsedV2.backup.localPlaylists[0].name, 'Drive Mix');
    assert.equal(parsedV2.backup.prefs.language, 'en');
  }
});

test('parsePortableBackup rejects invalid JSON, wrong app, and unsupported version', () => {
  assert.equal(parsePortableBackup('', 'es').ok, false);
  assert.equal(parsePortableBackup('{bad json', 'es').ok, false);
  assert.equal(parsePortableBackup(JSON.stringify({ app: 'OTHER', schemaVersion: 1 }), 'es').ok, false);
  assert.equal(
    parsePortableBackup(JSON.stringify({ app: 'DRCK EVENTO', schemaVersion: 99 }), 'es').ok,
    false
  );
});

test('mergeLocalPlaylistsForRestore and mergeLocalHistoryEntries are idempotent', () => {
  const older: LocalPlaylist = { ...samplePlaylist, name: 'Old', updatedAt: '2026-12-01T10:00:00.000Z' };
  const newer: LocalPlaylist = { ...samplePlaylist, name: 'Updated', updatedAt: '2026-12-02T10:00:00.000Z' };
  const extra: LocalPlaylist = { ...samplePlaylist, id: 'pl_2', name: 'Peak' };

  const plMerge = mergeLocalPlaylistsForRestore([older], [newer, extra]);
  assert.equal(plMerge.added, 1);
  assert.equal(plMerge.updated, 1);
  assert.equal(plMerge.playlists.find((p) => p.id === 'pl_1')?.name, 'Updated');

  const h2: LocalPlayHistoryEntry = {
    ...sampleHistory,
    id: 'h2',
    playedAt: '2026-12-02T00:00:00.000Z',
  };
  const hMerge = mergeLocalHistoryEntries([sampleHistory], [sampleHistory, h2]);
  assert.equal(hMerge.added, 1);
  assert.equal(hMerge.history[0].id, 'h2');
});

test('formatCloudSaveSummary and isFirestoreQuotaError format user-friendly messages', () => {
  assert.equal(isFirestoreQuotaError(new Error('Quota exceeded for free daily write units')), true);
  assert.equal(isFirestoreQuotaError(new Error('permission-denied')), false);

  const syncedMsg = formatCloudSaveSummary(
    {
      ok: true,
      savedTracks: 0,
      savedPlaylists: 0,
      savedEdits: 0,
      savedProfile: false,
      savedPlayback: false,
      alreadySynced: true,
    },
    'es'
  );
  assert.match(syncedMsg, /ya están guardados/i);

  const savedMsg = formatCloudSaveSummary(
    {
      ok: true,
      savedTracks: 2,
      savedPlaylists: 1,
      savedEdits: 3,
      savedProfile: true,
      savedPlayback: true,
      alreadySynced: false,
    },
    'es'
  );
  assert.match(savedMsg, /2 canciones/);
  assert.match(savedMsg, /1 playlist/);
  assert.match(savedMsg, /3 ediciones AutoMix/);

  const quotaMsg = formatCloudSaveSummary(
    {
      ok: false,
      savedTracks: 0,
      savedPlaylists: 0,
      savedEdits: 0,
      savedProfile: false,
      savedPlayback: false,
      alreadySynced: false,
      isQuotaError: true,
    },
    'es'
  );
  assert.match(quotaMsg, /límite diario gratuito/i);
});
