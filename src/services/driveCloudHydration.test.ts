import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildTrackMetaPatchFromIndexEntry,
  findMatchingLocalTrackForRemoteAudio,
  isAudioRemoteItem,
  isImageRemoteItem,
  matchRemoteImageTarget,
  mergeRemoteArtistPhotoMap,
  mergeRemoteArtistProfiles,
  remapPlaylistTrackIds,
} from './driveCloudHydration';
import type { LocalAudioTrack } from '../types/spotify';
import type { RemoteDriveFileItem } from './driveSyncEngine';

function makeLocalTrack(overrides: Partial<LocalAudioTrack> = {}): LocalAudioTrack {
  return {
    id: 'local_1',
    name: 'Tití Me Preguntó',
    artist: 'Bad Bunny',
    album: 'Un Verano Sin Ti',
    fileName: 'titi.mp3',
    mimeType: 'audio/mpeg',
    sizeBytes: 5_000_000,
    durationMs: 240_000,
    addedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

test('isAudioRemoteItem and isImageRemoteItem classify Drive files by folder and type', () => {
  assert.equal(
    isAudioRemoteItem({
      driveFileId: '1',
      name: 'remix.mp3',
      mimeType: 'audio/mpeg',
      folderKey: 'media_music',
      sizeBytes: 100,
      modifiedAt: '2026-12-01T00:00:00Z',
    }),
    true
  );
  assert.equal(
    isAudioRemoteItem({
      driveFileId: '2',
      name: 'set-final.wav',
      mimeType: 'application/octet-stream',
      folderKey: 'exports',
      sizeBytes: 100,
      modifiedAt: '2026-12-01T00:00:00Z',
    }),
    true
  );
  assert.equal(
    isAudioRemoteItem({
      driveFileId: '3',
      name: 'notes.json',
      mimeType: 'application/json',
      folderKey: 'metadata',
      sizeBytes: 100,
      modifiedAt: '2026-12-01T00:00:00Z',
    }),
    false
  );
  assert.equal(
    isImageRemoteItem({
      driveFileId: '4',
      name: 'Bad Bunny.jpg',
      mimeType: 'image/jpeg',
      folderKey: 'media_images',
      sizeBytes: 100,
      modifiedAt: '2026-12-01T00:00:00Z',
    }),
    true
  );
  assert.equal(
    isImageRemoteItem({
      driveFileId: '5',
      name: 'video.mp4',
      mimeType: 'video/mp4',
      folderKey: 'media_videos',
      sizeBytes: 100,
      modifiedAt: '2026-12-01T00:00:00Z',
    }),
    false
  );
});

test('findMatchingLocalTrackForRemoteAudio prevents duplicate imports on re-login', () => {
  const local = makeLocalTrack();
  const byRecord: RemoteDriveFileItem = {
    driveFileId: 'drv_123',
    name: 'renamed.mp3',
    mimeType: 'audio/mpeg',
    folderKey: 'media_music',
    sizeBytes: 1234,
    modifiedAt: '2026-12-01T00:00:00Z',
  };
  assert.equal(
    findMatchingLocalTrackForRemoteAudio(byRecord, [local], [
      {
        localId: 'local_1',
        driveFileId: 'drv_123',
        name: 'renamed.mp3',
        mimeType: 'audio/mpeg',
        folderKey: 'media_music',
        sizeBytes: 1234,
        modifiedAt: '2026-12-01T00:00:00Z',
        version: 1,
        syncState: 'synced',
      },
    ])?.id,
    'local_1'
  );

  const byNameSize: RemoteDriveFileItem = {
    driveFileId: 'drv_999',
    name: 'TITI.MP3',
    mimeType: 'audio/mpeg',
    folderKey: 'media_music',
    sizeBytes: 5_000_000,
    modifiedAt: '2026-12-01T00:00:00Z',
  };
  assert.equal(findMatchingLocalTrackForRemoteAudio(byNameSize, [local], [])?.id, 'local_1');
});

test('mergeRemoteArtistProfiles and mergeRemoteArtistPhotoMap merge non-destructively', () => {
  const local = [
    {
      key: 'bad bunny',
      name: 'Bad Bunny',
      genre: 'Reggaeton',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-02T00:00:00.000Z',
    },
  ];
  const remote = [
    {
      key: 'bad bunny',
      name: 'Bad Bunny',
      photoUrl: 'https://example.com/bb.jpg',
      bio: 'Artista PR',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T12:00:00.000Z',
    },
    {
      key: 'feid',
      name: 'Feid',
      photoUrl: 'https://example.com/feid.jpg',
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-03T00:00:00.000Z',
    },
  ];

  const { merged, added, updated } = mergeRemoteArtistProfiles(local, remote);
  assert.equal(added, 1);
  assert.equal(updated, 1);
  const bb = merged.find((p) => p.key === 'bad bunny');
  assert.equal(bb?.genre, 'Reggaeton');
  assert.equal(bb?.photoUrl, 'https://example.com/bb.jpg');
  assert.equal(bb?.bio, 'Artista PR');

  const photoMerge = mergeRemoteArtistPhotoMap(
    { 'bad bunny': 'https://local/bb.jpg' },
    { 'Bad Bunny': 'https://remote/bb.jpg', Feid: 'https://remote/feid.jpg' }
  );
  assert.equal(photoMerge.changed, true);
  assert.equal(photoMerge.merged['bad bunny'], 'https://local/bb.jpg');
  assert.equal(photoMerge.merged['feid'], 'https://remote/feid.jpg');
});

test('matchRemoteImageTarget matches artist photos and track visuals accurately', () => {
  const tracks = [makeLocalTrack({ id: 't1', fileName: 'mi_cancion_remix.mp3', name: 'Mi Canción Remix' })];
  const artists = ['Bad Bunny', 'Feid'];

  assert.deepEqual(
    matchRemoteImageTarget(
      {
        driveFileId: 'img1',
        name: 'custom.png',
        mimeType: 'image/png',
        folderKey: 'media_images',
        sizeBytes: 1000,
        modifiedAt: '2026-12-01T00:00:00Z',
        appProperties: { kind: 'artist_photo', artist: 'Karol G' },
      },
      tracks,
      artists
    ),
    { target: 'artist_photo', artistName: 'Karol G' }
  );

  assert.deepEqual(
    matchRemoteImageTarget(
      {
        driveFileId: 'img2',
        name: 'Bad Bunny.jpg',
        mimeType: 'image/jpeg',
        folderKey: 'media_images',
        sizeBytes: 1000,
        modifiedAt: '2026-12-01T00:00:00Z',
      },
      tracks,
      artists
    ),
    { target: 'artist_photo', artistName: 'Bad Bunny' }
  );

  assert.deepEqual(
    matchRemoteImageTarget(
      {
        driveFileId: 'img3',
        name: 'mi cancion remix.webp',
        mimeType: 'image/webp',
        folderKey: 'media_images',
        sizeBytes: 1000,
        modifiedAt: '2026-12-01T00:00:00Z',
      },
      tracks,
      artists
    ),
    { target: 'track_visual', trackId: 't1' }
  );
});

test('buildTrackMetaPatchFromIndexEntry and remapPlaylistTrackIds hydrate imported tracks', () => {
  const local = makeLocalTrack({ id: 'new_id', artist: 'Archivo local', bpm: undefined, liked: false });
  const patch = buildTrackMetaPatchFromIndexEntry(local, {
    id: 'old_id',
    name: 'Tití Me Preguntó',
    artist: 'Bad Bunny',
    bpm: 107,
    liked: true,
    camelot: '9A',
    tags: ['party'],
  });
  assert.deepEqual(patch, {
    liked: true,
    artist: 'Bad Bunny',
    bpm: 107,
    camelot: '9A',
    tags: ['party'],
  });

  const remapped = remapPlaylistTrackIds(
    ['old_id'],
    [{ id: 'old_id', name: 'Tití Me Preguntó', artist: 'Bad Bunny', fileName: 'titi.mp3', sizeBytes: 5_000_000 }],
    [local]
  );
  assert.deepEqual(remapped, ['new_id']);
});
