import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildConflictCopyName,
  classifyFileToFolderKey,
  computeDriveSyncPlan,
  computeSha256Hex,
  DRIVE_FOLDER_TREE,
  ensureDriveFolderTree,
  escapeDriveQueryValue,
  findDuplicateDriveFile,
  isAllowedDriveUploadFile,
  resolveConflictAction,
  selectBackupsToPrune,
  shouldTriggerAutoBackup,
  type DriveBackupEntry,
  type DriveFolderAdapter,
  type DriveSyncRecord,
  type LocalSyncItem,
  type RemoteDriveFileItem,
  DEFAULT_DRIVE_BACKUP_CONFIG,
} from './driveSyncEngine';

test('DRIVE_FOLDER_TREE orders every child strictly after its parent without duplicates', () => {
  const seen = new Set<string>();
  for (const def of DRIVE_FOLDER_TREE) {
    assert.equal(seen.has(def.key), false, `Duplicate folder key: ${def.key}`);
    if (def.parentKey !== null) {
      assert.equal(seen.has(def.parentKey), true, `Parent ${def.parentKey} must appear before ${def.key}`);
    }
    seen.add(def.key);
  }
  assert.equal(seen.has('root'), true);
  assert.equal(seen.has('projects_dj'), true);
  assert.equal(seen.has('media_music'), true);
  assert.equal(seen.has('backups_auto'), true);
  assert.equal(seen.has('backups_manual'), true);
  assert.equal(seen.has('playlists'), true);
  assert.equal(seen.has('exports'), true);
  assert.equal(seen.has('metadata'), true);
});

test('escapeDriveQueryValue neutralizes single quotes and backslashes', () => {
  assert.equal(escapeDriveQueryValue("DJ's \\Mix"), "DJ\\'s \\\\Mix");
});

test('isAllowedDriveUploadFile and classifyFileToFolderKey route supported formats accurately', () => {
  assert.equal(isAllowedDriveUploadFile('track.mp3', 'audio/mpeg'), true);
  assert.equal(isAllowedDriveUploadFile('clip.mp4', 'video/mp4'), true);
  assert.equal(isAllowedDriveUploadFile('cover.webp', 'image/webp'), true);
  assert.equal(isAllowedDriveUploadFile('set.json', 'application/json'), true);
  assert.equal(isAllowedDriveUploadFile('virus.exe', 'application/x-msdownload'), false);

  assert.equal(classifyFileToFolderKey('audio/flac', 'intro.flac'), 'media_music');
  assert.equal(classifyFileToFolderKey('video/webm', 'visual.webm'), 'media_videos');
  assert.equal(classifyFileToFolderKey('image/png', 'logo.png'), 'media_images');
  assert.equal(classifyFileToFolderKey('application/json', 'fiesta-sesion.json'), 'projects_dj');
  assert.equal(classifyFileToFolderKey('application/json', 'my-playlists.json'), 'playlists');
  assert.equal(classifyFileToFolderKey('application/json', 'drck-backup-1.json'), 'backups_manual');
});

test('computeDriveSyncPlan separates unchanged, upload, download, and conflict without silent overwrites', () => {
  const baseTime = '2026-12-01T10:00:00.000Z';
  const laterTime = '2026-12-02T10:00:00.000Z';

  const syncedRecords: DriveSyncRecord[] = [
    {
      localId: 'same',
      driveFileId: 'd_same',
      name: 'same.mp3',
      mimeType: 'audio/mpeg',
      folderKey: 'media_music',
      sizeBytes: 1000,
      modifiedAt: baseTime,
      contentHash: 'hash_same',
      version: 1,
      syncState: 'synced',
    },
    {
      localId: 'loc_mod',
      driveFileId: 'd_loc',
      name: 'loc.json',
      mimeType: 'application/json',
      folderKey: 'projects_dj',
      sizeBytes: 500,
      modifiedAt: baseTime,
      contentHash: 'hash_base',
      version: 1,
      syncState: 'synced',
    },
    {
      localId: 'drv_mod',
      driveFileId: 'd_drv',
      name: 'drv.json',
      mimeType: 'application/json',
      folderKey: 'playlists',
      sizeBytes: 600,
      modifiedAt: baseTime,
      contentHash: 'hash_p_base',
      version: 1,
      syncState: 'synced',
    },
    {
      localId: 'both_mod',
      driveFileId: 'd_both',
      name: 'both.json',
      mimeType: 'application/json',
      folderKey: 'projects_dj',
      sizeBytes: 700,
      modifiedAt: baseTime,
      contentHash: 'hash_c_base',
      version: 1,
      syncState: 'synced',
    },
  ];

  const localItems: LocalSyncItem[] = [
    { localId: 'same', name: 'same.mp3', mimeType: 'audio/mpeg', folderKey: 'media_music', sizeBytes: 1000, modifiedAt: baseTime, contentHash: 'hash_same' },
    { localId: 'loc_mod', name: 'loc.json', mimeType: 'application/json', folderKey: 'projects_dj', sizeBytes: 550, modifiedAt: laterTime, contentHash: 'hash_loc_new' },
    { localId: 'drv_mod', name: 'drv.json', mimeType: 'application/json', folderKey: 'playlists', sizeBytes: 600, modifiedAt: baseTime, contentHash: 'hash_p_base' },
    { localId: 'both_mod', name: 'both.json', mimeType: 'application/json', folderKey: 'projects_dj', sizeBytes: 710, modifiedAt: laterTime, contentHash: 'hash_c_local' },
    { localId: 'new_local', name: 'fresh.wav', mimeType: 'audio/wav', folderKey: 'media_music', sizeBytes: 2048, modifiedAt: laterTime, contentHash: 'hash_new' },
  ];

  const remoteItems: RemoteDriveFileItem[] = [
    { driveFileId: 'd_same', localId: 'same', name: 'same.mp3', mimeType: 'audio/mpeg', sizeBytes: 1000, modifiedAt: baseTime, contentHash: 'hash_same' },
    { driveFileId: 'd_loc', localId: 'loc_mod', name: 'loc.json', mimeType: 'application/json', sizeBytes: 500, modifiedAt: baseTime, contentHash: 'hash_base' },
    { driveFileId: 'd_drv', localId: 'drv_mod', name: 'drv.json', mimeType: 'application/json', sizeBytes: 650, modifiedAt: laterTime, contentHash: 'hash_p_drive' },
    { driveFileId: 'd_both', localId: 'both_mod', name: 'both.json', mimeType: 'application/json', sizeBytes: 720, modifiedAt: laterTime, contentHash: 'hash_c_drive' },
    { driveFileId: 'd_remote_new', name: 'backup.json', mimeType: 'application/json', sizeBytes: 900, modifiedAt: laterTime, contentHash: 'hash_rem_new' },
  ];

  const plan = computeDriveSyncPlan(localItems, remoteItems, syncedRecords);
  assert.equal(plan.unchangedCount, 1);
  assert.deepEqual(plan.toUploadNew.map((i) => i.localId), ['new_local']);
  assert.deepEqual(plan.toUploadUpdate.map((i) => i.local.localId), ['loc_mod']);
  assert.deepEqual(plan.toDownloadUpdate.map((i) => i.localId), ['drv_mod']);
  assert.deepEqual(plan.toDownloadNew.map((i) => i.driveFileId), ['d_remote_new']);
  assert.deepEqual(plan.conflicts.map((c) => c.localId), ['both_mod']);

  const keepBoth = resolveConflictAction(plan.conflicts[0], 'keep_both');
  assert.equal(keepBoth.action, 'keep_both');
  assert.equal(keepBoth.copyName, 'both (copia local).json');
  assert.equal(buildConflictCopyName('noext', 'drive'), 'noext (copia Drive)');
});

test('findDuplicateDriveFile matches by localId or contentHash/checksum+size', () => {
  const remote: RemoteDriveFileItem[] = [
    { driveFileId: 'd1', name: 'renamed.mp3', mimeType: 'audio/mpeg', sizeBytes: 5000, modifiedAt: '2026-12-01T00:00:00Z', md5Checksum: 'abc123' },
  ];
  const candidate: LocalSyncItem = {
    localId: 'local_x',
    name: 'original.mp3',
    mimeType: 'audio/mpeg',
    folderKey: 'media_music',
    sizeBytes: 5000,
    modifiedAt: '2026-12-02T00:00:00Z',
    contentHash: 'ABC123',
  };
  assert.equal(findDuplicateDriveFile(candidate, remote)?.driveFileId, 'd1');
});

test('selectBackupsToPrune keeps newest N and shouldTriggerAutoBackup skips unchanged/disabled', () => {
  const backups: DriveBackupEntry[] = [1, 2, 3, 4].map((n) => ({
    id: `b${n}`,
    driveFileId: `db${n}`,
    name: `backup-${n}.json`,
    kind: 'automatic',
    sizeBytes: 100,
    version: n,
    itemCount: n,
    createdAt: `2026-12-0${n}T00:00:00.000Z`,
  }));
  assert.deepEqual(selectBackupsToPrune(backups, 2).map((b) => b.id), ['b2', 'b1']);

  const now = new Date('2026-12-20T12:00:00.000Z').getTime();
  assert.equal(
    shouldTriggerAutoBackup({
      config: { ...DEFAULT_DRIVE_BACKUP_CONFIG, enabled: false },
      hasChanges: true,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoBackup({
      config: { ...DEFAULT_DRIVE_BACKUP_CONFIG, enabled: true, intervalMinutes: 30 },
      lastBackupAt: '2026-12-20T11:45:00.000Z',
      hasChanges: true,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoBackup({
      config: { ...DEFAULT_DRIVE_BACKUP_CONFIG, enabled: true, intervalMinutes: 30 },
      lastBackupAt: '2026-12-20T11:15:00.000Z',
      hasChanges: false,
      nowMs: now,
    }),
    false
  );
  assert.equal(
    shouldTriggerAutoBackup({
      config: { ...DEFAULT_DRIVE_BACKUP_CONFIG, enabled: true, intervalMinutes: 30 },
      lastBackupAt: '2026-12-20T11:15:00.000Z',
      hasChanges: true,
      nowMs: now,
    }),
    true
  );
});

test('computeSha256Hex returns stable 64-char hex digest', async () => {
  const a = await computeSha256Hex('drck-evento');
  const b = await computeSha256Hex('drck-evento');
  const c = await computeSha256Hex('other');
  assert.equal(a.length, 64);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

test('ensureDriveFolderTree creates hierarchy once, reuses idempotently, and repairs moved/deleted folders', async () => {
  interface MockFolder {
    id: string;
    name: string;
    parentId?: string;
    trashed: boolean;
  }
  let seq = 1;
  const store = new Map<string, MockFolder>();
  const adapter: DriveFolderAdapter = {
    async verifyFolder({ folderId, expectedName, expectedParentId, isRoot }) {
      const f = store.get(folderId);
      if (!f || f.trashed || f.name !== expectedName) return false;
      if (isRoot) return f.parentId === undefined;
      return f.parentId === expectedParentId;
    },
    async findFolder({ name, parentId, isRoot }) {
      for (const f of store.values()) {
        if (f.trashed || f.name !== name) continue;
        if (isRoot && f.parentId === undefined) return f.id;
        if (!isRoot && f.parentId === parentId) return f.id;
      }
      return null;
    },
    async createFolder({ name, parentId }) {
      const id = `fld_${seq++}`;
      store.set(id, { id, name, parentId, trashed: false });
      return id;
    },
  };

  // 1) First connect: creates all 16 folders parent-before-child
  const first = await ensureDriveFolderTree(adapter);
  assert.equal(first.createdCount, DRIVE_FOLDER_TREE.length);
  assert.equal(first.reusedCount, 0);
  assert.equal(first.recreatedCount, 0);
  assert.equal(store.size, DRIVE_FOLDER_TREE.length);
  assert.equal(store.get(first.folderIds.projects!)?.parentId, first.folderIds.root);
  assert.equal(store.get(first.folderIds.media!)?.parentId, first.folderIds.root);
  assert.equal(store.get(first.folderIds.backups!)?.parentId, first.folderIds.root);
  assert.equal(store.get(first.folderIds.playlists!)?.parentId, first.folderIds.root);
  assert.equal(store.get(first.folderIds.media_music!)?.parentId, first.folderIds.media);

  // 2) Second connect: reuses all 16 with ZERO duplicates created
  const second = await ensureDriveFolderTree(adapter, first.folderIds);
  assert.equal(second.createdCount, 0);
  assert.equal(second.recreatedCount, 0);
  assert.equal(second.reusedCount, DRIVE_FOLDER_TREE.length);
  assert.equal(store.size, DRIVE_FOLDER_TREE.length);

  // 3) Simulate user trashing PLAYLISTS and moving MEDIA out of root
  store.get(first.folderIds.playlists!)!.trashed = true;
  store.get(first.folderIds.media!)!.parentId = 'some_other_folder';

  const third = await ensureDriveFolderTree(adapter, first.folderIds);
  assert.equal(third.recreatedCount, 2 + 4); // PLAYLISTS + MEDIA + 4 MEDIA children (parent changed)
  assert.equal(third.details.find((d) => d.key === 'playlists')?.status, 'recreated');
  assert.equal(third.details.find((d) => d.key === 'media')?.status, 'recreated');
  assert.equal(store.get(third.folderIds.playlists!)?.parentId, third.folderIds.root);
  assert.equal(store.get(third.folderIds.media!)?.parentId, third.folderIds.root);
  assert.equal(store.get(third.folderIds.media_music!)?.parentId, third.folderIds.media);

  // 4) Lookup failure aborts cleanly without creating a duplicate folder
  const countBeforeErr = store.size;
  const failingAdapter: DriveFolderAdapter = {
    verifyFolder: async () => false,
    findFolder: async () => {
      throw new Error('Upstream 500');
    },
    createFolder: adapter.createFolder,
  };
  await assert.rejects(() => ensureDriveFolderTree(failingAdapter, third.folderIds), /Upstream 500/);
  assert.equal(store.size, countBeforeErr);
});
