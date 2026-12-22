import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  CloudUpload,
  Download,
  FileJson,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayer } from '../../context/PlayerContext';
import { collectAllStoredTrackEdits, saveRemoteTrackEditsBaseline } from '../../services/automixEditState';
import { scheduleCloudAutomixEditsSync } from '../../services/cloudSyncService';
import { onDrivePanelEvent } from '../../services/drivePanelEvents';
import {
  buildBackupAppProperties,
  inferAudioMimeType,
  readUidScopedCache,
  writeUidScopedCache,
} from '../../services/drivePanelsHelper';
import { computeSha256Hex, formatStorageBytes } from '../../services/driveSyncEngine';
import {
  deleteDriveFile,
  downloadDriveFileBlob,
  getInMemoryDriveAccessToken,
  listDriveFiles,
  uploadDriveResumableFile,
  uploadDriveSmallFile,
  type DriveRawFile,
} from '../../services/googleDriveService';
import { getLocalAudioBlob } from '../../services/localAudioStore';
import {
  DriveConfirmDialog,
  DriveReconnectBanner,
  GoogleSignInButton,
  type DriveConfirmState,
} from './DriveSharedUi';

interface FullBackupManifestItem {
  localId: string;
  fileName: string;
  mimeType: string;
  driveFileId: string;
}

interface FullCloudSnapshot {
  schemaVersion: 2;
  app: 'DRCK EVENTO';
  label?: string;
  createdAt: string;
  includesTracks: boolean;
  includesAudio: boolean;
  includesPrefs: boolean;
  includesMacros: boolean;
  prefs?: { language: 'es' | 'en'; compactRows: boolean };
  playlists?: Array<{ name: string; description?: string; trackIds: string[] }>;
  tracksMeta?: Array<{ id: string; name: string; artist: string; fileName: string; sizeBytes: number; durationMs: number; bpm?: number }>;
  automixEdits?: Record<string, unknown>;
  audioManifest?: FullBackupManifestItem[];
}

export const DriveCloudSyncPanel: React.FC = () => {
  const { notify, prefs, updatePrefs } = useAuth();
  const { cloudUser } = useCloudSync();
  const drive = useGoogleDrive();
  const { localTracks, localPlaylists, queue, saveNamedLocalPlaylist, uploadLocalAudio } = usePlayer();

  const uid = cloudUser?.uid || null;
  const email = drive.accountStatus?.user?.emailAddress || cloudUser?.email || null;
  const manualFolderId = drive.folderIds.backups_manual || null;
  const musicFolderId = drive.folderIds.media_music || null;

  const [snapshots, setSnapshots] = useState<DriveRawFile[]>(() => {
    const cached = readUidScopedCache<DriveRawFile[]>(uid, 'cloud_snapshots');
    return cached?.data || [];
  });
  const [loading, setLoading] = useState(false);
  const [working, setWorking] = useState(false);
  const [label, setLabel] = useState('');
  const [includeTracks, setIncludeTracks] = useState(true);
  const [includeAudio, setIncludeAudio] = useState(false);
  const [includePrefs, setIncludePrefs] = useState(true);
  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const localAudioSize = useMemo(
    () => localTracks.reduce((sum, t) => sum + (t.sizeBytes || 0), 0),
    [localTracks]
  );

  const automixCount = useMemo(() => Object.keys(collectAllStoredTrackEdits()).length, []);

  const fetchSnapshots = useCallback(
    async (forceRefresh = false) => {
      if (!getInMemoryDriveAccessToken() || !manualFolderId) return;
      setLoading(true);
      try {
        const res = await listDriveFiles({ folderId: manualFolderId, pageSize: 60, forceRefresh });
        const jsonFiles = res.files.filter(
          (f) => f.mimeType.includes('json') || f.name.toLowerCase().endsWith('.json')
        );
        setSnapshots(jsonFiles);
        if (uid) writeUidScopedCache(uid, 'cloud_snapshots', jsonFiles);
      } catch (err) {
        notify(err instanceof Error ? err.message : 'No se pudieron cargar los respaldos.', 'warning');
      } finally {
        setLoading(false);
      }
    },
    [manualFolderId, notify, uid]
  );

  useEffect(() => {
    if (drive.connected && !drive.tokenExpired && manualFolderId) {
      void fetchSnapshots(false);
    }
  }, [drive.connected, drive.tokenExpired, fetchSnapshots, manualFolderId]);

  useEffect(() => {
    const offChanged = onDrivePanelEvent('drive_files_changed', ({ folderKey }) => {
      if (!folderKey || folderKey === 'backups_manual' || folderKey === 'backups_auto') {
        void fetchSnapshots(true);
      }
    });
    const offReconnected = onDrivePanelEvent('auth_reconnected', () => {
      void fetchSnapshots(true);
    });
    const offSignedOut = onDrivePanelEvent('auth_signed_out', () => {
      setSnapshots([]);
    });
    return () => {
      offChanged();
      offReconnected();
      offSignedOut();
    };
  }, [fetchSnapshots]);

  const buildSnapshotObject = async (uploadAudioToDrive: boolean): Promise<FullCloudSnapshot> => {
    const edits = collectAllStoredTrackEdits();
    const audioManifest: FullBackupManifestItem[] = [];

    if (uploadAudioToDrive && getInMemoryDriveAccessToken() && musicFolderId) {
      const existingMusic = await listDriveFiles({ folderId: musicFolderId, pageSize: 100 });
      const byLocalId = new Map<string, string>();
      for (const f of existingMusic.files) {
        if (f.appProperties?.localId) byLocalId.set(f.appProperties.localId, f.id);
      }

      for (const lt of localTracks) {
        const knownId = byLocalId.get(lt.id);
        if (knownId) {
          audioManifest.push({
            localId: lt.id,
            fileName: lt.fileName || `${lt.name}.mp3`,
            mimeType: lt.mimeType || 'audio/mpeg',
            driveFileId: knownId,
          });
          continue;
        }
        const blob = await getLocalAudioBlob(lt.id);
        if (!blob) continue;
        const fileName = lt.fileName || `${lt.artist ? `${lt.artist} - ` : ''}${lt.name}.mp3`;
        const uploaded = await uploadDriveResumableFile({
          blob,
          name: fileName,
          mimeType: inferAudioMimeType(fileName, blob.type),
          parentId: musicFolderId,
          appProperties: {
            folderKey: 'media_music',
            kind: 'audio',
            localId: lt.id,
            artist: (lt.artist || 'Local').slice(0, 80),
          },
        });
        audioManifest.push({
          localId: lt.id,
          fileName,
          mimeType: uploaded.mimeType,
          driveFileId: uploaded.id,
        });
      }
    }

    return {
      schemaVersion: 2,
      app: 'DRCK EVENTO',
      label: label.trim() || undefined,
      createdAt: new Date().toISOString(),
      includesTracks: includeTracks,
      includesAudio: uploadAudioToDrive,
      includesPrefs: includePrefs,
      includesMacros: false,
      ...(includeTracks
        ? {
            playlists: localPlaylists.map((p) => ({
              name: p.name,
              description: p.description,
              trackIds: p.trackIds,
            })),
            tracksMeta: localTracks.map((t) => ({
              id: t.id,
              name: t.name,
              artist: t.artist,
              fileName: t.fileName,
              sizeBytes: t.sizeBytes,
              durationMs: t.durationMs,
              bpm: t.bpm,
            })),
            automixEdits: edits,
          }
        : {}),
      ...(includePrefs
        ? { prefs: { language: prefs.language, compactRows: prefs.compactRows } }
        : {}),
      ...(audioManifest.length > 0 ? { audioManifest } : {}),
    };
  };

  const handleBackupToDrive = async (overwriteFile?: DriveRawFile) => {
    if (!getInMemoryDriveAccessToken()) {
      notify('Conecta o reconecta Google Drive para respaldar.', 'warning');
      return;
    }
    const parentId = manualFolderId || drive.folderIds.root;
    if (!parentId) {
      notify('Estructura de carpetas no preparada. Pulsa Verificar / Crear.', 'warning');
      return;
    }

    setWorking(true);
    try {
      const snapshot = await buildSnapshotObject(includeAudio);
      const jsonText = JSON.stringify(snapshot, null, 2);
      const contentHash = await computeSha256Hex(jsonText).catch(() => '');
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      const safeLabel = label.trim().replace(/[^a-zA-Z0-9_-]+/g, '-').slice(0, 32);
      const fileName =
        overwriteFile?.name ||
        `drck-snapshot${safeLabel ? `-${safeLabel}` : ''}-${stamp}.json`;

      await uploadDriveSmallFile({
        name: fileName,
        mimeType: 'application/json',
        parentId: overwriteFile ? undefined : parentId,
        updateFileId: overwriteFile?.id,
        contentText: jsonText,
        appProperties: buildBackupAppProperties({
          backupType: 'manual',
          label: label.trim() || overwriteFile?.appProperties?.label,
          trackCount: includeTracks ? localTracks.length : 0,
          audioCount: snapshot.audioManifest?.length || 0,
          includesMacros: false,
          includesTracks: includeTracks,
          includesAudio: includeAudio,
          includesPrefs: includePrefs,
          contentHash: contentHash || undefined,
        }),
      });

      notify(
        overwriteFile ? `Respaldo actualizado: ${fileName}` : `Respaldo creado: ${fileName}`,
        'success'
      );
      if (!overwriteFile) setLabel('');
      await fetchSnapshots(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo guardar el respaldo en Drive.', 'error');
    } finally {
      setWorking(false);
    }
  };

  const handleExportLocalJson = async () => {
    const snapshot = await buildSnapshotObject(false);
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `drck-evento-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    notify('Respaldo JSON exportado.', 'success');
  };

  const applySnapshotPayload = async (parsed: Partial<FullCloudSnapshot>) => {
    let restoredPlaylists = 0;
    if (Array.isArray(parsed.playlists)) {
      for (const pl of parsed.playlists) {
        if (!pl?.name) continue;
        await saveNamedLocalPlaylist(pl.name, pl.description, pl.trackIds || []);
        restoredPlaylists += 1;
      }
    }
    if (parsed.prefs) {
      updatePrefs({
        language: parsed.prefs.language === 'en' ? 'en' : 'es',
        compactRows: Boolean(parsed.prefs.compactRows),
      });
    }
    let restoredEdits = 0;
    if (parsed.automixEdits && typeof parsed.automixEdits === 'object') {
      const merged = {
        ...collectAllStoredTrackEdits(),
        ...(parsed.automixEdits as Record<string, never>),
      };
      saveRemoteTrackEditsBaseline(merged);
      scheduleCloudAutomixEditsSync(merged);
      restoredEdits = Object.keys(parsed.automixEdits).length;
    }

    let downloadedAudio = 0;
    if (Array.isArray(parsed.audioManifest) && getInMemoryDriveAccessToken()) {
      const existingNames = new Set(localTracks.map((t) => (t.fileName || '').toLowerCase()));
      for (const item of parsed.audioManifest) {
        if (existingNames.has(item.fileName.toLowerCase())) continue;
        try {
          const blob = await downloadDriveFileBlob(item.driveFileId, item.fileName);
          const f = new File([blob], item.fileName, { type: inferAudioMimeType(item.fileName, item.mimeType) });
          await uploadLocalAudio([f], { sortByArtistAndOrder: false });
          downloadedAudio += 1;
        } catch {
          // continue restoring remaining files
        }
      }
    }

    notify(
      `Restaurado: ${restoredPlaylists} playlist(s), ${restoredEdits} edición(es) AutoMix${downloadedAudio > 0 ? `, ${downloadedAudio} audio(s)` : ''}.`,
      'success'
    );
  };

  const handleImportJsonFile = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<FullCloudSnapshot>;
      setConfirmState({
        title: 'Importar respaldo JSON local',
        description: `Se restaurarán ${parsed.playlists?.length || 0} playlist(s), ${Object.keys(parsed.automixEdits || {}).length} edición(es) AutoMix y preferencias desde "${file.name}".`,
        confirmLabel: 'Restaurar ahora',
        onConfirm: async () => {
          setWorking(true);
          try {
            await applySnapshotPayload(parsed);
          } finally {
            setWorking(false);
          }
        },
      });
    } catch {
      notify('El archivo JSON seleccionado no es válido.', 'error');
    }
  };

  const handleConfirmRestore = (file: DriveRawFile) => {
    setConfirmState({
      title: 'Restaurar respaldo desde Google Drive',
      description: `Se descargará "${file.name}", se restaurarán playlists, ediciones AutoMix y preferencias, y se bajarán los audios faltantes que estén en el manifiesto.`,
      confirmLabel: 'Confirmar restauración',
      onConfirm: async () => {
        setWorking(true);
        try {
          const blob = await downloadDriveFileBlob(file.id, file.name);
          const parsed = JSON.parse(await blob.text()) as Partial<FullCloudSnapshot>;
          await applySnapshotPayload(parsed);
        } catch (err) {
          notify(err instanceof Error ? err.message : 'No se pudo restaurar el respaldo.', 'error');
        } finally {
          setWorking(false);
        }
      },
    });
  };

  const handleConfirmOverwrite = (file: DriveRawFile) => {
    setConfirmState({
      title: 'Sobrescribir respaldo existente',
      description: `¿Deseas reemplazar el contenido de "${file.name}" con el estado actual de tu biblioteca?`,
      confirmLabel: 'Sobrescribir',
      onConfirm: async () => {
        await handleBackupToDrive(file);
      },
    });
  };

  const handleConfirmDelete = (file: DriveRawFile) => {
    setConfirmState({
      title: 'Eliminar respaldo de Drive',
      description: `Se moverá "${file.name}" a la papelera de Drive. Tus archivos de música en la Bóveda no se eliminarán.`,
      confirmLabel: 'Eliminar respaldo',
      danger: true,
      onConfirm: async () => {
        try {
          await deleteDriveFile(file.id, false);
          setSnapshots((prev) => prev.filter((s) => s.id !== file.id));
          notify(`Respaldo eliminado: ${file.name}`, 'info');
        } catch (err) {
          notify(err instanceof Error ? err.message : 'No se pudo eliminar el respaldo.', 'error');
        }
      },
    });
  };

  const handleRunConfirm = async () => {
    if (!confirmState) return;
    setConfirmBusy(true);
    try {
      await confirmState.onConfirm();
    } finally {
      setConfirmBusy(false);
      setConfirmState(null);
    }
  };

  return (
    <section className="rounded-xl border border-cyan-500/25 bg-[#0b0b10] p-4 shadow-xl sm:p-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-cyan-500/15 text-cyan-400">
              <Archive className="h-4 w-4" />
            </span>
            <h2 className="text-base font-bold tracking-tight text-white">
              Google Drive Cloud Sync
            </h2>
            <span className="rounded-md border border-cyan-500/35 bg-cyan-500/15 px-2 py-0.5 text-[11px] font-semibold tracking-wide text-cyan-300">
              {drive.tokenExpired
                ? 'RECONECTAR PARA SINCRONIZAR'
                : `${snapshots.length} RESPALDOS`}
            </span>
          </div>
          <p className="text-xs text-zinc-400">
            Carpeta <span className="text-zinc-200">DRCK EVENTO / BACKUPS / MANUAL</span>
            {email ? ` · ${email}` : ''}
            {drive.lastSyncAt ? ` · Última sync: ${new Date(drive.lastSyncAt).toLocaleString('es-ES')}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={loading || !drive.connected || drive.tokenExpired}
            onClick={() => void fetchSnapshots(true)}
            className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.08] disabled:opacity-45"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
          {drive.connected && (
            <button
              type="button"
              onClick={drive.disconnectDrive}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-300 hover:border-red-500/40 hover:text-red-300"
            >
              <LogOut className="h-3.5 w-3.5" />
              Salir
            </button>
          )}
        </div>
      </div>

      <div className="mt-4">
        <DriveReconnectBanner
          visible={drive.tokenExpired}
          busy={drive.connectionState === 'connecting'}
          email={email}
          onReconnect={() => void drive.reconnectDrive()}
          onDisconnect={drive.disconnectDrive}
        />
      </div>

      {/* 4 Summary cards */}
      <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <div className="rounded-lg border border-white/[0.08] bg-[#111115] p-3">
          <p className="text-[11px] text-zinc-400">Biblioteca y Cola</p>
          <p className="mt-1 text-lg font-bold text-white">{localTracks.length}</p>
          <p className="text-[11px] text-zinc-500">
            {localPlaylists.length} playlists · {queue.length} en cola
          </p>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111115] p-3">
          <p className="text-[11px] text-zinc-400">Audio Local (IndexedDB)</p>
          <p className="mt-1 text-lg font-bold text-cyan-300">{formatStorageBytes(localAudioSize)}</p>
          <p className="text-[11px] text-zinc-500">{localTracks.length} pistas listas offline</p>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111115] p-3">
          <p className="text-[11px] text-zinc-400">Ediciones AutoMix / Prefs</p>
          <p className="mt-1 text-lg font-bold text-white">{automixCount}</p>
          <p className="text-[11px] text-zinc-500">Macros/calibración opcionales</p>
        </div>
        <div className="rounded-lg border border-white/[0.08] bg-[#111115] p-3">
          <p className="text-[11px] text-zinc-400">Respaldos en Drive</p>
          <p className="mt-1 text-lg font-bold text-cyan-300">{snapshots.length}</p>
          <p className="text-[11px] text-zinc-500">No borran música de la bóveda</p>
        </div>
      </div>

      {/* Create snapshot form */}
      <div className="mt-4 rounded-lg border border-cyan-500/20 bg-[#09090d] p-4">
        <div className="grid gap-3 md:grid-cols-[1fr_auto] md:items-end">
          <div className="space-y-3">
            <div>
              <label htmlFor="drive-backup-label" className="block text-[11px] font-medium text-zinc-400">
                Etiqueta opcional del respaldo
              </label>
              <input
                id="drive-backup-label"
                type="text"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Ej. Pre-Evento Sábado"
                className="mt-1 w-full rounded-md border border-white/[0.12] bg-[#111115] px-3 py-2 text-xs text-white placeholder:text-zinc-500 focus:border-cyan-400 focus:outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-zinc-300">
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeTracks}
                  onChange={(e) => setIncludeTracks(e.target.checked)}
                  className="accent-cyan-500"
                />
                Biblioteca, playlists y AutoMix
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includeAudio}
                  onChange={(e) => setIncludeAudio(e.target.checked)}
                  className="accent-cyan-500"
                />
                Subir audio local faltante (manifiesto Drive)
              </label>
              <label className="inline-flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={includePrefs}
                  onChange={(e) => setIncludePrefs(e.target.checked)}
                  className="accent-cyan-500"
                />
                Preferencias (idioma y vista)
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={working || !drive.connected || drive.tokenExpired}
              onClick={() => void handleBackupToDrive()}
              className="inline-flex items-center gap-1.5 rounded-md bg-cyan-500 px-3.5 py-2 text-xs font-semibold text-black transition hover:bg-cyan-400 disabled:opacity-45"
            >
              {working ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5" />}
              Respaldar en Drive
            </button>
            <button
              type="button"
              onClick={() => void handleExportLocalJson()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.08]"
            >
              <FileJson className="h-3.5 w-3.5 text-cyan-300" />
              JSON
            </button>
            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void handleImportJsonFile(file);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/[0.12] bg-white/[0.04] px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/[0.08]"
            >
              <Upload className="h-3.5 w-3.5" />
              Importar
            </button>
          </div>
        </div>
      </div>

      {/* Snapshots list */}
      <div className="mt-4 overflow-hidden rounded-lg border border-white/[0.08] bg-[#09090d]">
        {snapshots.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-8 text-center text-xs text-zinc-500">
            {drive.connected ? (
              <span>
                {loading
                  ? 'Cargando respaldos...'
                  : 'Aún no hay instantáneas en Google Drive. Crea tu primer respaldo arriba.'}
              </span>
            ) : (
              <>
                <span className="text-sm font-medium text-zinc-200">
                  Conecta Google Drive para ver y restaurar tus respaldos en la nube.
                </span>
                <GoogleSignInButton
                  label="Conectar con Google"
                  busy={drive.connectionState === 'connecting'}
                  onClick={() => void drive.connectDrive()}
                />
              </>
            )}
          </div>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {snapshots.map((snap) => {
              const ap = snap.appProperties || {};
              return (
                <li
                  key={snap.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-3 hover:bg-white/[0.03]"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-semibold text-white">
                      {ap.label ? `${ap.label} — ` : ''}
                      {snap.name}
                    </p>
                    <p className="text-[11px] text-zinc-400">
                      {snap.modifiedTime ? new Date(snap.modifiedTime).toLocaleString('es-ES') : '—'}
                      {' · '}
                      {formatStorageBytes(Number(snap.size || 0))}
                      {ap.trackCount ? ` · ${ap.trackCount} pistas` : ''}
                      {ap.audioCount && Number(ap.audioCount) > 0 ? ` · ${ap.audioCount} audios` : ''}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={working || drive.tokenExpired}
                      onClick={() => handleConfirmRestore(snap)}
                      className="inline-flex items-center gap-1 rounded border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Restaurar
                    </button>
                    <button
                      type="button"
                      disabled={working || drive.tokenExpired}
                      onClick={() => handleConfirmOverwrite(snap)}
                      className="inline-flex items-center gap-1 rounded border border-white/[0.12] bg-white/[0.04] px-2.5 py-1 text-[11px] text-zinc-200 hover:bg-white/[0.08] disabled:opacity-40"
                    >
                      Actualizar
                    </button>
                    <button
                      type="button"
                      aria-label={`Descargar respaldo ${snap.name}`}
                      disabled={drive.tokenExpired}
                      onClick={() => void drive.downloadFileToBrowser({ id: snap.id, name: snap.name })}
                      className="rounded border border-white/[0.1] p-1.5 text-zinc-300 hover:bg-white/[0.08] disabled:opacity-40"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Eliminar respaldo ${snap.name}`}
                      disabled={drive.tokenExpired}
                      onClick={() => handleConfirmDelete(snap)}
                      className="rounded border border-white/[0.1] p-1.5 text-zinc-400 hover:border-red-500/40 hover:text-red-300 disabled:opacity-40"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <DriveConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => void handleRunConfirm()}
      />
    </section>
  );
};
