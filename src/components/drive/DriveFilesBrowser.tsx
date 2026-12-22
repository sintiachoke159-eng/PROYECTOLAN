import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileAudio,
  FileCode2,
  FileImage,
  FileVideo,
  Folder,
  FolderPlus,
  History,
  Import,
  Loader2,
  Pause,
  Play,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useCloudSync } from '../../context/CloudSyncContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { usePlayerActions } from '../../context/PlayerContext';
import {
  collectDroppedFiles,
  filterFilesForDriveFolder,
} from '../../services/driveDirectoryDrop';
import {
  DRIVE_FOLDER_TREE,
  formatStorageBytes,
  type DriveFolderKey,
} from '../../services/driveSyncEngine';
import type { DriveRawFile, DriveRevisionInfo } from '../../services/googleDriveService';
import { saveLocalVideo } from '../../services/localVideoStore';
import {
  DriveConfirmDialog,
  DriveReconnectBanner,
  GoogleSignInButton,
  type DriveConfirmState,
} from './DriveSharedUi';

interface DriveFilesBrowserProps {
  initialFolderKey?: DriveFolderKey;
  onFolderChange?: (folderKey: DriveFolderKey) => void;
}

function formatDriveDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function renderFileIcon(mimeType: string) {
  if (mimeType === 'application/vnd.google-apps.folder') {
    return <Folder className="w-4 h-4 text-[#ff6b00] shrink-0" />;
  }
  if (mimeType.startsWith('audio/')) {
    return <FileAudio className="w-4 h-4 text-emerald-400 shrink-0" />;
  }
  if (mimeType.startsWith('video/')) {
    return <FileVideo className="w-4 h-4 text-sky-400 shrink-0" />;
  }
  if (mimeType.startsWith('image/')) {
    return <FileImage className="w-4 h-4 text-pink-400 shrink-0" />;
  }
  return <FileCode2 className="w-4 h-4 text-[#c4c4c4] shrink-0" />;
}

export const DriveFilesBrowser: React.FC<DriveFilesBrowserProps> = ({
  initialFolderKey,
  onFolderChange,
}) => {
  const { notify, prefs } = useAuth();
  const { cloudUser } = useCloudSync();
  const { uploadLocalAudio, syncWithCloud } = usePlayerActions();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();

  const [newFolderName, setNewFolderName] = useState('');
  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [dropHoverKey, setDropHoverKey] = useState<DriveFolderKey | null>(null);
  const [syncingPillKey, setSyncingPillKey] = useState<Record<string, 'uploading' | 'syncing' | 'done'>>({});
  const [tableDropActive, setTableDropActive] = useState(false);
  const [revisionsModal, setRevisionsModal] = useState<{
    fileName: string;
    fileId: string;
    loading: boolean;
    items: DriveRevisionInfo[];
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const lastBrowsedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!drive.connected || drive.tokenExpired) {
      lastBrowsedRef.current = null;
      return;
    }
    const targetKey = initialFolderKey || 'root';
    if (lastBrowsedRef.current === targetKey) return;
    lastBrowsedRef.current = targetKey;
    void drive.browseFolder(targetKey);
  }, [drive, drive.connected, drive.tokenExpired, initialFolderKey]);

  const uploadTotals = useMemo(() => {
    const total = drive.uploadQueue.reduce((sum, u) => sum + u.sizeBytes, 0);
    const uploaded = drive.uploadQueue.reduce((sum, u) => sum + u.uploadedBytes, 0);
    const percent = total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 0;
    return { total, uploaded, percent };
  }, [drive.uploadQueue]);

  const handleSelectFolder = (key: DriveFolderKey) => {
    lastBrowsedRef.current = key;
    void drive.browseFolder(key);
    onFolderChange?.(key);
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim()) return;
    const ok = await drive.createFolderInCurrent(newFolderName.trim());
    if (ok) setNewFolderName('');
  };

  const handleBrowseEntry = (file: DriveRawFile) => {
    if (file.mimeType === 'application/vnd.google-apps.folder') {
      const matched = DRIVE_FOLDER_TREE.find((def) => drive.folderIds[def.key] === file.id);
      const nextKey = matched?.key || drive.currentFolderKey;
      lastBrowsedRef.current = nextKey;
      void drive.browseFolder(nextKey, { folderId: file.id });
      if (matched) onFolderChange?.(matched.key);
    }
  };

  const handleOpenRevisions = async (file: { id: string; name: string }) => {
    setRevisionsModal({ fileId: file.id, fileName: file.name, loading: true, items: [] });
    const items = await drive.fetchRevisions(file.id);
    setRevisionsModal({ fileId: file.id, fileName: file.name, loading: false, items });
  };

  const handleConfirmDeleteFile = (file: DriveRawFile) => {
    setConfirmState({
      title: isEs ? 'Mover archivo a la papelera' : 'Move file to trash',
      description: isEs
        ? `"${file.name}" se moverá a la papelera de Google Drive. Podrás recuperarlo desde Drive si lo necesitas.`
        : `"${file.name}" will be moved to Google Drive trash.`,
      confirmLabel: isEs ? 'Mover a papelera' : 'Move to trash',
      danger: true,
      onConfirm: async () => {
        await drive.deleteRemoteFile(file.id, file.name, false);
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

  const handleAutoSyncDropToFolder = async (
    dataTransfer: DataTransfer,
    folderKey: DriveFolderKey,
    folderLabel: string
  ) => {
    const dropped = await collectDroppedFiles(dataTransfer);
    if (dropped.length === 0) return;

    if (drive.tokenExpired) {
      void drive.reconnectDrive();
      return;
    }

    const { accepted, rejectedCount } = filterFilesForDriveFolder(dropped, folderKey);
    if (accepted.length === 0) {
      notify(
        isEs
          ? `Ningún archivo compatible para «${folderLabel}».`
          : `No compatible files for "${folderLabel}".`,
        'warning'
      );
      return;
    }

    setSyncingPillKey((prev) => ({ ...prev, [folderKey]: 'uploading' }));
    try {
      if (folderKey === 'media_music' || folderKey === 'projects_audio') {
        await uploadLocalAudio(accepted, { sortByArtistAndOrder: true }).catch(() => undefined);
      } else if (folderKey === 'media_videos' || folderKey === 'projects_video') {
        const videoCat = folderKey === 'projects_video' ? 'projects-video' : 'clips';
        for (const vf of accepted) {
          await saveLocalVideo(vf, videoCat).catch(() => undefined);
        }
      }

      const targetKey = folderKey === 'root' ? undefined : folderKey;
      const uploadRes = await drive.queueFileUploads(accepted, targetKey, {
        skipRefresh: true,
      });

      setSyncingPillKey((prev) => ({ ...prev, [folderKey]: 'syncing' }));
      await Promise.all([
        drive.runBidirectionalSync({ silent: true, skipEnsureFolders: true }),
        cloudUser ? syncWithCloud({ force: true }).catch(() => undefined) : Promise.resolve(),
      ]);

      if (drive.backupConfig.enabled && drive.backupConfig.onSaveProject) {
        void drive.createBackupSnapshot('automatic');
      }

      setSyncingPillKey((prev) => ({ ...prev, [folderKey]: 'done' }));
      window.setTimeout(() => {
        setSyncingPillKey((prev) => {
          if (prev[folderKey] !== 'done') return prev;
          const next = { ...prev };
          delete next[folderKey];
          return next;
        });
      }, 3500);

      const skippedNote =
        rejectedCount > 0
          ? isEs
            ? ` (${rejectedCount} omitido(s))`
            : ` (${rejectedCount} skipped)`
          : '';
      notify(
        isEs
          ? `«${folderLabel}»: ${uploadRes.uploadedCount || accepted.length} archivo(s) subidos y sincronizados${skippedNote}.`
          : `"${folderLabel}": ${uploadRes.uploadedCount || accepted.length} file(s) uploaded and synced${skippedNote}.`,
        uploadRes.failedCount > 0 ? 'warning' : 'success'
      );
    } catch {
      setSyncingPillKey((prev) => {
        const next = { ...prev };
        delete next[folderKey];
        return next;
      });
    }
  };

  if (!drive.connected) {
    return (
      <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-8 flex flex-col items-center text-center gap-4">
        <Folder className="w-9 h-9 text-[#ff6b00]" />
        <div className="max-w-md">
          <h3 className="text-sm sm:text-base font-semibold text-white">
            {isEs ? 'Archivos y Carpetas de Google Drive' : 'Google Drive Files & Folders'}
          </h3>
          <p className="text-xs text-[#9e9e9e] mt-1 leading-relaxed">
            {isEs
              ? 'Conecta tu Google Drive para explorar, subir y crear subcarpetas dentro de DRCK EVENTO directamente desde Disco local (C:).'
              : 'Connect Google Drive to browse, upload, and create subfolders inside DRCK EVENTO directly from Local Disk (C:).'}
          </p>
        </div>
        <GoogleSignInButton
          label={isEs ? 'Conectar Google Drive' : 'Connect Google Drive'}
          busy={drive.connectionState === 'connecting'}
          onClick={() => void drive.connectDrive()}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4 text-white">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void drive.queueFileUploads(
              e.target.files,
              drive.currentFolderKey === 'root' ? undefined : drive.currentFolderKey,
              { syncAfterUpload: true }
            );
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '' } as React.InputHTMLAttributes<HTMLInputElement>)}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) {
            void drive.queueFileUploads(e.target.files, undefined, { syncAfterUpload: true });
          }
          e.target.value = '';
        }}
      />

      <DriveReconnectBanner
        visible={drive.tokenExpired}
        busy={drive.connectionState === 'connecting'}
        email={drive.accountStatus?.user?.emailAddress}
        onReconnect={() => void drive.reconnectDrive()}
        onDisconnect={drive.disconnectDrive}
      />

      {/* Folder Pills (with drag-and-drop auto-sync triggers) */}
      <div className="flex flex-wrap gap-1.5">
        {DRIVE_FOLDER_TREE.map((def) => {
          const isDropTarget = dropHoverKey === def.key;
          const stage = syncingPillKey[def.key];
          return (
            <button
              key={def.key}
              type="button"
              onDragOver={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (dropHoverKey !== def.key) setDropHoverKey(def.key);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                  setDropHoverKey((prev) => (prev === def.key ? null : prev));
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                setDropHoverKey(null);
                void handleAutoSyncDropToFolder(e.dataTransfer, def.key, def.name);
              }}
              onClick={() => handleSelectFolder(def.key)}
              title={
                isEs
                  ? `Abrir ${def.name} o soltar archivos para subir y sincronizar automáticamente`
                  : `Open ${def.name} or drop files to upload and auto-sync`
              }
              className={`px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-all cursor-pointer border ${
                isDropTarget
                  ? 'bg-[#ff6b00]/25 text-white border-[#ff6b00] ring-1 ring-[#ff6b00]/60'
                  : stage === 'done'
                  ? 'bg-emerald-500/15 text-emerald-200 border-emerald-500/40'
                  : stage === 'uploading' || stage === 'syncing'
                  ? 'bg-[#ff6b00]/15 text-[#ffb077] border-[#ff6b00]/45'
                  : drive.currentFolderKey === def.key
                  ? 'bg-[#ff6b00]/20 text-[#ffb077] border-[#ff6b00]/40'
                  : 'bg-white/[0.04] text-[#c4c4c4] hover:bg-white/[0.08] border-white/[0.06]'
              }`}
            >
              {stage === 'uploading' || stage === 'syncing' ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff6b00]" />
              ) : stage === 'done' ? (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Folder className="w-3.5 h-3.5" />
              )}
              <span>{def.name}</span>
              {stage === 'uploading' && (
                <span className="text-[10px] opacity-90">{isEs ? 'Subiendo' : 'Up'}</span>
              )}
              {stage === 'syncing' && (
                <span className="text-[10px] opacity-90">{isEs ? 'Sync' : 'Sync'}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* Actions bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-[#101010] border border-white/[0.08] p-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="h-8 px-3 rounded-lg bg-[#ff6b00] hover:bg-[#ff7f24] text-black font-semibold text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{isEs ? 'Subir archivos' : 'Upload files'}</span>
          </button>
          <button
            type="button"
            onClick={() => folderInputRef.current?.click()}
            className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-medium flex items-center gap-1.5 cursor-pointer"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>{isEs ? 'Subir carpeta' : 'Upload folder'}</span>
          </button>
        </div>

        <form onSubmit={(e) => void handleCreateFolder(e)} className="flex items-center gap-1.5">
          <input
            type="text"
            value={newFolderName}
            onChange={(e) => setNewFolderName(e.target.value)}
            placeholder={isEs ? 'Nueva subcarpeta...' : 'New subfolder...'}
            className="h-8 px-2.5 rounded-lg bg-white/[0.06] border border-white/[0.1] text-xs text-white placeholder:text-[#888] focus:outline-none focus:border-[#ff6b00]"
          />
          <button
            type="submit"
            className="h-8 px-3 rounded-lg bg-white/[0.1] hover:bg-white/[0.16] text-xs font-semibold cursor-pointer"
          >
            {isEs ? 'Crear' : 'Create'}
          </button>
        </form>
      </div>

      {/* Upload Queue */}
      {drive.uploadQueue.length > 0 && (
        <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-3.5 flex flex-col gap-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold">
              {isEs ? 'Cola de subidas' : 'Upload queue'} · {uploadTotals.percent}%{' '}
              <span className="text-[#9e9e9e] font-mono-tabular">
                ({formatStorageBytes(uploadTotals.uploaded)} / {formatStorageBytes(uploadTotals.total)})
              </span>
            </span>
            <button
              type="button"
              onClick={drive.clearCompletedUploads}
              className="text-[#9e9e9e] hover:text-white cursor-pointer"
            >
              {isEs ? 'Limpiar finalizadas' : 'Clear finished'}
            </button>
          </div>
          <div className="w-full h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
            <div className="h-full bg-[#ff6b00] transition-all" style={{ width: `${uploadTotals.percent}%` }} />
          </div>
          <div className="flex flex-col gap-1.5 max-h-56 overflow-y-auto">
            {drive.uploadQueue.map((task) => {
              const pct = task.sizeBytes > 0 ? Math.min(100, Math.round((task.uploadedBytes / task.sizeBytes) * 100)) : 0;
              return (
                <div
                  key={task.id}
                  className="rounded-lg bg-white/[0.03] border border-white/[0.06] p-2.5 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="font-medium truncate">{task.name}</div>
                    <div className="text-[11px] text-[#9e9e9e] mt-0.5 flex flex-wrap gap-2">
                      <span>{task.folderKey}</span>
                      <span className="font-mono-tabular">{pct}%</span>
                      {task.status === 'duplicate' && (
                        <span className="text-amber-300">{isEs ? 'Posible duplicado' : 'Possible duplicate'}</span>
                      )}
                      {task.status === 'error' && <span className="text-red-300">{task.error}</span>}
                      {task.status === 'completed' && (
                        <span className="text-emerald-300">{isEs ? 'Completado' : 'Completed'}</span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {task.status === 'uploading' && (
                      <button
                        type="button"
                        onClick={() => drive.pauseUploadTask(task.id)}
                        title={isEs ? 'Pausar' : 'Pause'}
                        className="p-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] cursor-pointer"
                      >
                        <Pause className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {task.status === 'paused' && (
                      <button
                        type="button"
                        onClick={() => drive.resumeUploadTask(task.id)}
                        title={isEs ? 'Reanudar' : 'Resume'}
                        className="p-1.5 rounded-md bg-white/[0.08] hover:bg-white/[0.15] cursor-pointer"
                      >
                        <Play className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(task.status === 'uploading' || task.status === 'paused' || task.status === 'queued') && (
                      <button
                        type="button"
                        onClick={() => drive.cancelUploadTask(task.id)}
                        title={isEs ? 'Cancelar' : 'Cancel'}
                        className="p-1.5 rounded-md bg-white/[0.08] hover:bg-red-500/25 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {(task.status === 'error' || task.status === 'cancelled' || task.status === 'duplicate') && task.file && (
                      <button
                        type="button"
                        onClick={() => drive.retryUploadTask(task.id)}
                        title={task.status === 'duplicate' ? (isEs ? 'Subir de todos modos' : 'Upload anyway') : isEs ? 'Reintentar' : 'Retry'}
                        className="px-2 py-1 rounded-md bg-[#ff6b00]/20 text-[#ff9b52] hover:bg-[#ff6b00]/30 font-semibold cursor-pointer"
                      >
                        {task.status === 'duplicate' ? (isEs ? 'Subir' : 'Upload') : isEs ? 'Reintentar' : 'Retry'}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* File list (drop zone for current Drive folder with auto-sync) */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          if (!tableDropActive) setTableDropActive(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setTableDropActive(false);
          }
        }}
        onDrop={(e) => {
          e.preventDefault();
          setTableDropActive(false);
          const curDef = DRIVE_FOLDER_TREE.find((d) => d.key === drive.currentFolderKey);
          void handleAutoSyncDropToFolder(
            e.dataTransfer,
            drive.currentFolderKey,
            curDef?.name || 'DRCK EVENTO'
          );
        }}
        className={`rounded-xl bg-[#101010] border overflow-hidden transition-colors ${
          tableDropActive ? 'border-[#ff6b00] ring-1 ring-[#ff6b00]/50 bg-[#18100a]' : 'border-white/[0.08]'
        }`}
      >
        {tableDropActive && (
          <div className="px-4 py-2 bg-[#ff6b00]/15 border-b border-[#ff6b00]/30 text-xs text-[#ffb077] font-medium flex items-center gap-2">
            <Upload className="w-3.5 h-3.5 text-[#ff6b00]" />
            <span>
              {isEs
                ? 'Suelta aquí para subir y sincronizar automáticamente en esta carpeta.'
                : 'Drop here to upload and auto-sync to this folder.'}
            </span>
          </div>
        )}
        {drive.folderLoading ? (
          <div className="p-8 flex items-center justify-center gap-2 text-sm text-[#a6a6a6]">
            <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
            <span>{isEs ? 'Cargando archivos de Drive...' : 'Loading Drive files...'}</span>
          </div>
        ) : drive.folderFiles.length === 0 ? (
          <div className="p-8 text-center text-sm text-[#9e9e9e]">
            {isEs ? 'Esta carpeta está vacía por ahora.' : 'This folder is currently empty.'}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/[0.04] text-[#9e9e9e] uppercase tracking-wider text-[11px]">
                <tr>
                  <th className="py-2.5 px-3">{isEs ? 'Nombre' : 'Name'}</th>
                  <th className="py-2.5 px-3">{isEs ? 'Tamaño' : 'Size'}</th>
                  <th className="py-2.5 px-3">{isEs ? 'Modificado' : 'Modified'}</th>
                  <th className="py-2.5 px-3 text-right">{isEs ? 'Acciones' : 'Actions'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {drive.folderFiles.map((file) => {
                  const isFolder = file.mimeType === 'application/vnd.google-apps.folder';
                  const isAudio = file.mimeType.startsWith('audio/');
                  return (
                    <tr key={file.id} className="hover:bg-white/[0.03]">
                      <td className="py-2.5 px-3">
                        <button
                          type="button"
                          disabled={!isFolder}
                          onClick={() => handleBrowseEntry(file)}
                          className={`flex items-center gap-2 text-left max-w-[320px] ${
                            isFolder ? 'hover:text-[#ff9b52] cursor-pointer font-semibold' : 'cursor-default'
                          }`}
                        >
                          {renderFileIcon(file.mimeType)}
                          <span className="truncate">{file.name}</span>
                        </button>
                      </td>
                      <td className="py-2.5 px-3 font-mono-tabular text-[#b5b5b5]">
                        {isFolder ? '—' : formatStorageBytes(Number(file.size || 0))}
                      </td>
                      <td className="py-2.5 px-3 text-[#b5b5b5] font-mono-tabular">
                        {formatDriveDate(file.modifiedTime)}
                      </td>
                      <td className="py-2.5 px-3">
                        <div className="flex items-center justify-end gap-1">
                          {!isFolder && (
                            <>
                              {isAudio && (
                                <button
                                  type="button"
                                  onClick={() => void drive.importDriveAudioToLibrary(file)}
                                  title={isEs ? 'Importar a biblioteca local' : 'Import to local library'}
                                  className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25 cursor-pointer"
                                >
                                  <Import className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => void drive.downloadFileToBrowser({ id: file.id, name: file.name })}
                                title={isEs ? 'Descargar' : 'Download'}
                                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] cursor-pointer"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleOpenRevisions({ id: file.id, name: file.name })}
                                title={isEs ? 'Historial de versiones' : 'Version history'}
                                className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] cursor-pointer"
                              >
                                <History className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => handleConfirmDeleteFile(file)}
                            title={isEs ? 'Mover a papelera' : 'Move to trash'}
                            className="p-1.5 rounded-lg bg-white/[0.06] hover:bg-red-500/25 hover:text-red-200 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {drive.nextPageToken && (
          <div className="p-3 border-t border-white/[0.06] flex justify-center">
            <button
              type="button"
              onClick={() => void drive.browseFolder(drive.currentFolderKey, { append: true })}
              className="h-8 px-4 rounded-lg bg-white/[0.08] hover:bg-white/[0.14] text-xs font-semibold cursor-pointer"
            >
              {isEs ? 'Cargar más archivos' : 'Load more files'}
            </button>
          </div>
        )}
      </div>

      {/* Revisions modal */}
      {revisionsModal && (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setRevisionsModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-2xl bg-[#111111] border border-white/[0.12] p-5 flex flex-col gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-bold text-white truncate">
                  {isEs ? 'Historial de versiones' : 'Version history'}
                </h3>
                <p className="text-xs text-[#9e9e9e] truncate">{revisionsModal.fileName}</p>
              </div>
              <button
                type="button"
                onClick={() => setRevisionsModal(null)}
                className="p-1.5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {revisionsModal.loading ? (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#a6a6a6]">
                <Loader2 className="w-4 h-4 animate-spin text-[#ff6b00]" />
                <span>{isEs ? 'Cargando versiones...' : 'Loading versions...'}</span>
              </div>
            ) : revisionsModal.items.length === 0 ? (
              <p className="py-6 text-center text-xs text-[#9e9e9e]">
                {isEs ? 'No se encontraron versiones anteriores.' : 'No previous versions found.'}
              </p>
            ) : (
              <div className="flex flex-col gap-2 max-h-64 overflow-y-auto">
                {revisionsModal.items.map((rev) => (
                  <div
                    key={rev.id}
                    className="rounded-lg bg-white/[0.04] border border-white/[0.08] px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <span className="font-mono-tabular text-[#d4d4d4]">{formatDriveDate(rev.modifiedTime)}</span>
                    <span className="font-mono-tabular text-[#9e9e9e]">
                      {rev.size ? formatStorageBytes(Number(rev.size)) : '—'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      <DriveConfirmDialog
        state={confirmState}
        busy={confirmBusy}
        onCancel={() => setConfirmState(null)}
        onConfirm={() => void handleRunConfirm()}
      />
    </div>
  );
};
