import test from 'node:test';
import assert from 'node:assert/strict';
import {
  addTrackToPlaylistList,
  buildAudioAppProperties,
  buildBackupAppProperties,
  buildUidCacheStorageKey,
  createDefaultCloudPlaylists,
  DEFAULT_UP_NEXT_PLAYLIST_ID,
  deleteCloudPlaylistById,
  exportCloudPlaylistJson,
  formatDurationClock,
  inferAudioMimeType,
  isAudioDriveFile,
  loadCloudPlaylists,
  ObjectUrlCache,
  parseAndValidatePlaylistImport,
  parseDriveDragPayload,
  parseTrackArtistTitle,
  readUidScopedCache,
  reorderPlaylistTracks,
  saveCloudPlaylists,
  serializeDriveDragPayload,
  shufflePlaylistTracks,
  writeUidScopedCache,
  type StorageLike,
} from './drivePanelsHelper';
import {
  emitDrivePanelEvent,
  onDrivePanelEvent,
  resetDrivePanelEventsForTests,
} from './drivePanelEvents';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => { map.set(k, v); },
    removeItem: (k) => { map.delete(k); },
  };
}

test('inferAudioMimeType infers missing or generic MIME types from extension', () => {
  assert.equal(inferAudioMimeType('mix.mp3', ''), 'audio/mpeg');
  assert.equal(inferAudioMimeType('track.flac', 'application/octet-stream'), 'audio/flac');
  assert.equal(inferAudioMimeType('loop.m4a'), 'audio/mp4');
  assert.equal(inferAudioMimeType('live.webm', 'audio/webm; codecs=opus'), 'audio/webm');
  assert.equal(inferAudioMimeType('stem.wav', 'audio/wav'), 'audio/wav');
  assert.equal(isAudioDriveFile({ name: 'song.ogg', mimeType: 'application/octet-stream' }), true);
  assert.equal(isAudioDriveFile({ name: 'folder', mimeType: 'application/vnd.google-apps.folder' }), false);
});

test('parseTrackArtistTitle splits Artist - Title cleanly', () => {
  assert.deepEqual(parseTrackArtistTitle('DJ Nova - Summer Set.mp3'), {
    artist: 'DJ Nova',
    title: 'Summer Set',
  });
  assert.deepEqual(parseTrackArtistTitle('Intro Mixtape.wav'), {
    artist: 'Google Drive',
    title: 'Intro Mixtape',
  });
});

test('buildAudioAppProperties and buildBackupAppProperties keep compact metadata', () => {
  const audioProps = buildAudioAppProperties({
    fileName: 'Armin - Blah.mp3',
    bpm: 138.4,
    durationMs: 215400,
    localId: 'local:1',
  });
  assert.equal(audioProps.artist, 'Armin');
  assert.equal(audioProps.bpm, '138');
  assert.equal(audioProps.durationMs, '215400');
  assert.equal(audioProps.folderKey, 'media_music');

  const backupProps = buildBackupAppProperties({
    backupType: 'manual',
    label: 'Pre-Evento',
    trackCount: 25,
    audioCount: 10,
    includesMacros: false,
    includesTracks: true,
    includesAudio: true,
    includesPrefs: true,
  });
  assert.equal(backupProps.backupType, 'manual');
  assert.equal(backupProps.label, 'Pre-Evento');
  assert.equal(backupProps.includesMacros, '0');
  assert.equal(backupProps.includesAudio, '1');
});

test('UID-scoped cache isolates users and refuses to store token fields', () => {
  const storage = createMemoryStorage();
  assert.notEqual(buildUidCacheStorageKey('uid-1', 'music'), buildUidCacheStorageKey('uid-2', 'music'));

  assert.equal(writeUidScopedCache('uid-1', 'music', [{ id: '1', name: 'a.mp3' }], storage), true);
  assert.equal(readUidScopedCache('uid-2', 'music', storage), null);
  assert.deepEqual(readUidScopedCache<Array<{ id: string }>>('uid-1', 'music', storage)?.data, [
    { id: '1', name: 'a.mp3' },
  ]);

  // Reject any accidental token storage
  assert.equal(writeUidScopedCache('uid-1', 'bad', { accessToken: 'secret' }, storage), false);
  assert.equal(readUidScopedCache('uid-1', 'bad', storage), null);
});

test('Cloud playlists protect Up Next Queue, deduplicate, reorder, shuffle, and validate imports', () => {
  const storage = createMemoryStorage();
  let list = loadCloudPlaylists('u1', storage);
  assert.equal(list.length, 1);
  assert.equal(list[0].id, DEFAULT_UP_NEXT_PLAYLIST_ID);
  assert.equal(list[0].protected, true);

  // Cannot delete protected queue
  list = deleteCloudPlaylistById(list, DEFAULT_UP_NEXT_PLAYLIST_ID);
  assert.equal(list.length, 1);

  const t1 = { driveFileId: 'drive-id-0001', name: 'One.mp3', mimeType: 'audio/mpeg', sizeBytes: 100 };
  const t2 = { driveFileId: 'drive-id-0002', name: 'Two.mp3', mimeType: 'audio/mpeg', sizeBytes: 200 };

  const add1 = addTrackToPlaylistList(list, DEFAULT_UP_NEXT_PLAYLIST_ID, t1);
  assert.equal(add1.added, true);
  const addDup = addTrackToPlaylistList(add1.playlists, DEFAULT_UP_NEXT_PLAYLIST_ID, t1);
  assert.equal(addDup.added, false);
  const add2 = addTrackToPlaylistList(addDup.playlists, DEFAULT_UP_NEXT_PLAYLIST_ID, t2);
  assert.equal(add2.playlists[0].tracks.length, 2);

  const reordered = reorderPlaylistTracks(add2.playlists[0].tracks, 0, 1);
  assert.equal(reordered[0].driveFileId, 'drive-id-0002');

  const shuffled = shufflePlaylistTracks(add2.playlists[0].tracks, () => 0);
  assert.equal(shuffled.length, 2);

  saveCloudPlaylists('u1', add2.playlists, storage);
  const loaded = loadCloudPlaylists('u1', storage);
  assert.equal(loaded[0].tracks.length, 2);

  const json = exportCloudPlaylistJson(loaded[0]);
  const validated = parseAndValidatePlaylistImport(json, new Set(['drive-id-0001']));
  assert.equal(validated.accepted.length, 1);
  assert.equal(validated.skippedIds.length, 1);
  assert.equal(validated.skippedIds[0], 'drive-id-0002');
});

test('Drag payload, duration formatting, ObjectUrlCache, and shared events work properly', () => {
  const track = { driveFileId: 'file_12345', name: 'Track.mp3', artist: 'DJ', mimeType: 'audio/mpeg', sizeBytes: 500 };
  const raw = serializeDriveDragPayload(track);
  assert.deepEqual(parseDriveDragPayload(raw), track);
  assert.equal(parseDriveDragPayload('{bad json'), null);

  assert.equal(formatDurationClock(125000), '2:05');
  assert.equal(formatDurationClock(3665, true), '1:01:05');

  const revoked: string[] = [];
  const cache = new ObjectUrlCache((u) => revoked.push(u));
  cache.set('a', 'blob:1');
  cache.set('a', 'blob:2');
  cache.set('b', 'blob:3');
  cache.revoke('a');
  cache.clear();
  assert.deepEqual(revoked, ['blob:1', 'blob:2', 'blob:3']);
  assert.equal(cache.size, 0);

  resetDrivePanelEventsForTests();
  const seen: string[] = [];
  const off = onDrivePanelEvent('add_to_queue', (p) => seen.push(p.track.driveFileId));
  emitDrivePanelEvent('add_to_queue', { track });
  off();
  emitDrivePanelEvent('add_to_queue', { track });
  assert.deepEqual(seen, ['file_12345']);
  assert.equal(createDefaultCloudPlaylists()[0].protected, true);
});
