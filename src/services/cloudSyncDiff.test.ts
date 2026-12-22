import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildPlaybackStateSignature,
  buildPlaylistSignature,
  buildProfileSignature,
  buildSyncManifest,
  buildTrackEditSignature,
  buildTrackMetaSignature,
  clampCloudCrossfade,
  cloudRecordToTrackEdit,
  computePlaylistSyncPlan,
  computeRemoteTrackMergePatch,
  computeTrackEditSyncPlan,
  computeTrackSyncPlan,
  hasCloudSyncableTrackEdit,
  mergeRemotePlaylists,
  normalizePlaybackStateForCloud,
  normalizeTrackEditForCloud,
} from './cloudSyncDiff';
import type { LocalAudioTrack, LocalPlaylist } from '../types/spotify';
import type { TrackEdit } from './automixEditState';

function makeTrack(overrides: Partial<LocalAudioTrack> = {}): LocalAudioTrack {
  return {
    id: 'local:t1',
    name: 'Song One',
    artist: 'DJ Test',
    album: 'Set 1',
    tags: ['house', 'warm'],
    artistImageUrl: 'https://example.com/dj.jpg',
    liked: false,
    fileName: 'song-one.mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 1024,
    durationMs: 180000,
    addedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

function makePlaylist(overrides: Partial<LocalPlaylist> = {}): LocalPlaylist {
  return {
    id: 'pl_1',
    name: 'Evento Viernes',
    description: 'Set principal',
    trackIds: ['local:t1', 'local:t2'],
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

test('computeTrackSyncPlan skips unchanged tracks and uploads zero docs when already synced', () => {
  const tracks = [
    makeTrack({ id: 'local:t1', name: 'A' }),
    makeTrack({ id: 'local:t2', name: 'B', liked: true }),
  ];
  const remote = tracks.map((t) => ({
    trackId: t.id,
    name: t.name,
    artist: t.artist,
    album: t.album,
    tags: t.tags,
    artistImageUrl: t.artistImageUrl,
    liked: Boolean(t.liked),
  }));

  const plan = computeTrackSyncPlan(tracks, remote);
  assert.equal(plan.toCreate.length, 0);
  assert.equal(plan.toUpdate.length, 0);
  assert.equal(plan.unchangedCount, 2);
});

test('computeTrackSyncPlan detects only modified and missing tracks', () => {
  const local = [
    makeTrack({ id: 'local:t1', name: 'Same' }),
    makeTrack({ id: 'local:t2', name: 'Edited Title' }),
    makeTrack({ id: 'local:t3', name: 'Brand New' }),
  ];
  const remote = [
    {
      trackId: 'local:t1',
      name: 'Same',
      artist: 'DJ Test',
      album: 'Set 1',
      tags: ['house', 'warm'],
      artistImageUrl: 'https://example.com/dj.jpg',
      liked: false,
    },
    {
      trackId: 'local:t2',
      name: 'Old Title',
      artist: 'DJ Test',
      album: 'Set 1',
      tags: ['house', 'warm'],
      artistImageUrl: 'https://example.com/dj.jpg',
      liked: false,
    },
  ];

  const plan = computeTrackSyncPlan(local, remote);
  assert.equal(plan.unchangedCount, 1);
  assert.deepEqual(
    plan.toUpdate.map((t) => t.id),
    ['local:t2']
  );
  assert.deepEqual(
    plan.toCreate.map((t) => t.id),
    ['local:t3']
  );
});

test('computeTrackSyncPlan ignores non-https artistImageUrl so local data URLs do not cause perpetual diffs', () => {
  const local = [makeTrack({ id: 'local:t1', artistImageUrl: 'data:image/jpeg;base64,abc123' })];
  const remote = [
    {
      trackId: 'local:t1',
      name: 'Song One',
      artist: 'DJ Test',
      album: 'Set 1',
      tags: ['house', 'warm'],
      artistImageUrl: undefined,
      liked: false,
    },
  ];
  const plan = computeTrackSyncPlan(local, remote);
  assert.equal(plan.unchangedCount, 1);
  assert.equal(plan.toUpdate.length, 0);
});

test('computePlaylistSyncPlan differentiates create, update, and unchanged playlists', () => {
  const local = [
    makePlaylist({ id: 'pl_1', trackIds: ['local:t1'] }),
    makePlaylist({ id: 'pl_2', trackIds: ['local:t1', 'local:t2'] }),
    makePlaylist({ id: 'pl_3', name: 'Nueva' }),
  ];
  const remote = [
    makePlaylist({ id: 'pl_1', trackIds: ['local:t1'] }),
    makePlaylist({ id: 'pl_2', trackIds: ['local:t2', 'local:t1'] }),
  ];
  const plan = computePlaylistSyncPlan(local, remote);
  assert.equal(plan.unchangedCount, 1);
  assert.deepEqual(
    plan.toUpdate.map((p) => p.id),
    ['pl_2']
  );
  assert.deepEqual(
    plan.toCreate.map((p) => p.id),
    ['pl_3']
  );
});

test('computeRemoteTrackMergePatch returns null when already in sync', () => {
  const local = makeTrack();
  const patch = computeRemoteTrackMergePatch(local, {
    trackId: local.id,
    name: local.name,
    artist: local.artist,
    album: local.album,
    tags: local.tags,
    artistImageUrl: local.artistImageUrl,
    liked: Boolean(local.liked),
  });
  assert.equal(patch, null);
});

test('mergeRemotePlaylists preserves reference when content is identical even if timestamps differ', () => {
  const local = [makePlaylist({ updatedAt: '2026-12-01T00:00:00.000Z' })];
  const remote = [makePlaylist({ updatedAt: '2026-12-20T00:00:00.000Z' })];
  const result = mergeRemotePlaylists(local, remote);
  assert.equal(result.changed, false);
  assert.equal(result.playlists, local);
});

test('profile signature and crossfade clamp support full 0..32 range', () => {
  assert.equal(clampCloudCrossfade(24), 24);
  assert.equal(clampCloudCrossfade(45), 32);
  assert.equal(clampCloudCrossfade(-5), 0);

  const a = buildProfileSignature({ language: 'es', compactRows: false, crossfadeSeconds: 20 });
  const b = buildProfileSignature({ language: 'es', compactRows: false, crossfadeSeconds: 20 });
  const c = buildProfileSignature({ language: 'es', compactRows: false, crossfadeSeconds: 12 });
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('buildSyncManifest captures canonical signatures for tracks, playlists, and profile', () => {
  const track = makeTrack();
  const playlist = makePlaylist();
  const manifest = buildSyncManifest(
    { language: 'es', compactRows: false, crossfadeSeconds: 16 },
    [track],
    [playlist]
  );
  assert.equal(manifest.tracks[track.id], buildTrackMetaSignature(track));
  assert.equal(manifest.playlists[playlist.id], buildPlaylistSignature(playlist));
  assert.equal(
    manifest.profileSig,
    buildProfileSignature({ language: 'es', compactRows: false, crossfadeSeconds: 16 })
  );
});

function makeEdit(overrides: Partial<TrackEdit> = {}): TrackEdit {
  return {
    trimStartSec: 4.5,
    trimEndSec: 172.0,
    mixOffsetSec: -2.0,
    cues: [{ id: 'c1', label: 'DROP', timeSec: 32.5, color: '#ff6b00' }],
    splits: [64.25],
    mutedRegions: [],
    loopStartSec: null,
    loopEndSec: null,
    loopEnabled: false,
    ...overrides,
  };
}

test('computeTrackEditSyncPlan skips unedited and unchanged tracks and detects modified/new edits', () => {
  const sameEdit = makeEdit();
  const changedEdit = makeEdit({ trimStartSec: 8.0 });
  const newEdit = makeEdit({ cues: [{ id: 'c2', label: 'IN', timeSec: 2, color: '#00ff00' }] });
  const emptyEdit: TrackEdit = {
    trimStartSec: 0,
    trimEndSec: null,
    cues: [],
    splits: [],
    mutedRegions: [],
    loopStartSec: null,
    loopEndSec: null,
    loopEnabled: false,
  };

  assert.equal(hasCloudSyncableTrackEdit(emptyEdit), false);
  assert.equal(hasCloudSyncableTrackEdit(sameEdit), true);

  const remote = [
    { trackId: 'local:t1', ...normalizeTrackEditForCloud(sameEdit) },
    { trackId: 'local:t2', ...normalizeTrackEditForCloud(makeEdit({ trimStartSec: 4.0 })) },
  ];

  const plan = computeTrackEditSyncPlan(
    {
      'local:t1': sameEdit,
      'local:t2': changedEdit,
      'local:t3': newEdit,
      'local:empty': emptyEdit,
    },
    remote
  );

  assert.equal(plan.unchangedCount, 1);
  assert.deepEqual(plan.toUpdate.map((x) => x.trackId), ['local:t2']);
  assert.deepEqual(plan.toCreate.map((x) => x.trackId), ['local:t3']);
  assert.equal(
    buildTrackEditSignature(cloudRecordToTrackEdit(remote[0])),
    buildTrackEditSignature(sameEdit)
  );
});

test('normalizePlaybackStateForCloud clamps bounds and signature buckets position to 5s', () => {
  const ids = Array.from({ length: 240 }, (_, i) => `local:t${i}`);
  const norm = normalizePlaybackStateForCloud({
    lastTrackId: 'local:t1',
    lastPositionMs: -100,
    queueTrackIds: ids,
  });
  assert.equal(norm.lastPositionMs, 0);
  assert.equal(norm.queueTrackIds.length, 200);

  const a = buildPlaybackStateSignature({ lastTrackId: 'local:t1', lastPositionMs: 1000, queueTrackIds: ['local:t1'] });
  const b = buildPlaybackStateSignature({ lastTrackId: 'local:t1', lastPositionMs: 4900, queueTrackIds: ['local:t1'] });
  const c = buildPlaybackStateSignature({ lastTrackId: 'local:t1', lastPositionMs: 6000, queueTrackIds: ['local:t1'] });
  assert.equal(a, b);
  assert.notEqual(a, c);
});
