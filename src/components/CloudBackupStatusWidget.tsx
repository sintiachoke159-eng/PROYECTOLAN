import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cloud,
  CloudOff,
  CloudUpload,
  FolderDown,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import { MAX_AUTO_RETRIES } from '../services/cloudSyncStatus';
import { formatStorageBytes } from '../services/driveSyncEngine';

function formatShortTime(iso: string | null | undefined, isEs: boolean): string {
  if (!iso) return isEs ? 'Sin registro' : 'None yet';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return isEs ? 'Sin registro' : 'None yet';
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString(isEs ? 'es-ES' : 'en-US', {
      hour: '2-digit',
      minute: '2-digit',
    });
  }
  return d.toLocaleString(isEs ? 'es-ES' : 'en-US', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const CloudBackupStatusWidget: React.FC = () => {
  const { prefs, navigate } = useAuth();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();
  const { isOnline, syncStatus, retryCount, triggerSyncNow } = useCloudSync();
  const [open, setOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{ top: number; right: number }>({ top: 56, right: 16 });
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const updatePos = () => {
      const rect = rootRef.current?.getBoundingClientRect();
      if (!rect) return;
      setPopoverPos({
        top: Math.round(rect.bottom + 8),
        right: Math.max(12, Math.round(window.innerWidth - rect.right)),
      });
    };
    updatePos();
    const onPointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        rootRef.current &&
        !rootRef.current.contains(target) &&
        (!popoverRef.current || !popoverRef.current.contains(target))
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('resize', updatePos);
    window.addEventListener('scroll', updatePos, true);
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('resize', updatePos);
      window.removeEventListener('scroll', updatePos, true);
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  const activeUploads = useMemo(() => {
    const active = drive.uploadQueue.filter(
      (u) => u.status === 'queued' || u.status === 'uploading' || u.status === 'paused'
    );
    const total = active.reduce((sum, u) => sum + u.sizeBytes, 0);
    const uploaded = active.reduce((sum, u) => sum + u.uploadedBytes, 0);
    const percent = total > 0 ? Math.min(100, Math.round((uploaded / total) * 100)) : 0;
    return { count: active.length, total, uploaded, percent };
  }, [drive.uploadQueue]);

  const status = useMemo(() => {
    if (drive.backgroundBackup.active) {
      return {
        label: isEs ? 'Respaldando...' : 'Backing up...',
        shortLabel: isEs ? 'Respaldo...' : 'Backup...',
        tone: 'bg-[#ff6b00]/15 border-[#ff6b00]/45 text-[#ffb077]',
        dot: 'bg-[#ff6b00] animate-pulse',
        icon: <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff6b00] shrink-0" />,
      };
    }
    if (activeUploads.count > 0) {
      return {
        label: isEs
          ? `Subiendo ${activeUploads.count} (${activeUploads.percent}%)`
          : `Uploading ${activeUploads.count} (${activeUploads.percent}%)`,
        shortLabel: `${activeUploads.percent}%`,
        tone: 'bg-[#ff6b00]/15 border-[#ff6b00]/45 text-[#ffb077]',
        dot: 'bg-[#ff6b00] animate-pulse',
        icon: <CloudUpload className="w-3.5 h-3.5 text-[#ff8224] animate-pulse shrink-0" />,
      };
    }
    if (!isOnline) {
      return {
        label: isEs ? 'Sin conexión' : 'Offline',
        shortLabel: isEs ? 'Offline' : 'Offline',
        tone: 'bg-[#141414] border-white/[0.12] text-zinc-300',
        dot: 'bg-zinc-400',
        icon: <CloudOff className="w-3.5 h-3.5 text-zinc-400 shrink-0" />,
      };
    }
    if (syncStatus === 'retrying') {
      const step = Math.min(MAX_AUTO_RETRIES, Math.max(1, retryCount));
      return {
        label: isEs ? `Reintentando (${step}/${MAX_AUTO_RETRIES})` : `Retrying (${step}/${MAX_AUTO_RETRIES})`,
        shortLabel: `${step}/${MAX_AUTO_RETRIES}`,
        tone: 'bg-amber-500/15 border-amber-400/40 text-amber-200',
        dot: 'bg-amber-400 animate-pulse',
        icon: <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-300 shrink-0" />,
      };
    }
    if (drive.connectionState === 'syncing' || drive.cloudSyncProgress.active || syncStatus === 'syncing') {
      return {
        label: isEs ? 'Sincronizando...' : 'Syncing...',
        shortLabel: isEs ? 'Sync...' : 'Sync...',
        tone: 'bg-sky-500/15 border-sky-400/40 text-sky-200',
        dot: 'bg-sky-400 animate-pulse',
        icon: <RefreshCw className="w-3.5 h-3.5 animate-spin text-sky-400 shrink-0" />,
      };
    }
    if (drive.connectionState === 'connecting') {
      return {
        label: isEs ? 'Conectando...' : 'Connecting...',
        shortLabel: isEs ? 'Conect...' : 'Conn...',
        tone: 'bg-[#ff6b00]/15 border-[#ff6b00]/35 text-[#ffb077]',
        dot: 'bg-[#ff6b00] animate-pulse',
        icon: <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff8224] shrink-0" />,
      };
    }
    if (drive.connected && drive.tokenExpired) {
      return {
        label: isEs ? 'Reconectar Drive' : 'Reconnect Drive',
        shortLabel: isEs ? 'Reconectar' : 'Reconnect',
        tone: 'bg-amber-500/15 border-amber-400/40 text-amber-200',
        dot: 'bg-amber-400',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />,
      };
    }
    if (drive.conflicts.length > 0) {
      return {
        label: isEs
          ? `${drive.conflicts.length} conflicto(s)`
          : `${drive.conflicts.length} conflict(s)`,
        shortLabel: `${drive.conflicts.length}!`,
        tone: 'bg-amber-500/15 border-amber-400/40 text-amber-200',
        dot: 'bg-amber-400',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />,
      };
    }
    if (drive.connectionState === 'error' || drive.backgroundBackup.phase === 'error') {
      return {
        label: isEs ? 'Error en respaldo' : 'Backup error',
        shortLabel: isEs ? 'Error' : 'Error',
        tone: 'bg-red-500/15 border-red-400/40 text-red-200',
        dot: 'bg-red-400',
        icon: <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />,
      };
    }
    if (drive.connected) {
      const timeTag = drive.lastBackupAt ? formatShortTime(drive.lastBackupAt, isEs) : null;
      return {
        label: drive.backupConfig.enabled
          ? timeTag
            ? isEs
              ? `Respaldo · ${timeTag}`
              : `Backup · ${timeTag}`
            : isEs
            ? 'Respaldo activo'
            : 'Backup active'
          : isEs
          ? 'Drive activo'
          : 'Drive active',
        shortLabel: isEs ? 'Nube OK' : 'Cloud OK',
        tone: 'bg-[#141414] hover:bg-[#1e1e1e] border-emerald-500/30 text-emerald-200',
        dot: 'bg-emerald-400',
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />,
      };
    }
    return {
      label: isEs ? 'Sin respaldo nube' : 'No cloud backup',
      shortLabel: isEs ? 'Offline' : 'Offline',
      tone: 'bg-[#141414] hover:bg-[#1e1e1e] border-white/[0.12] text-[#b8b8b8]',
      dot: 'bg-[#777]',
      icon: <CloudOff className="w-3.5 h-3.5 text-[#8f8f8f] shrink-0" />,
    };
  }, [
    activeUploads.count,
    activeUploads.percent,
    drive.backgroundBackup.active,
    drive.backgroundBackup.phase,
    drive.backupConfig.enabled,
    drive.cloudSyncProgress.active,
    drive.conflicts.length,
    drive.connected,
    drive.connectionState,
    drive.lastBackupAt,
    drive.tokenExpired,
    isEs,
    isOnline,
    retryCount,
    syncStatus,
  ]);

  return (
    <div ref={rootRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={isEs ? 'Estado de sincronización y respaldos en Google Drive' : 'Google Drive sync and backup status'}
        title={isEs ? 'Monitor de sincronización y respaldos de Google Drive' : 'Google Drive sync & backup monitor'}
        className={`h-8 px-2.5 max-sm:px-2 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${status.tone}`}
      >
        {status.icon}
        <span className="max-md:hidden">{status.label}</span>
        <span className="md:hidden max-sm:hidden">{status.shortLabel}</span>
      </button>

      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popoverRef}
            role="dialog"
            aria-label={isEs ? 'Monitor de respaldos en Google Drive' : 'Google Drive backup monitor'}
            style={{ top: `${popoverPos.top}px`, right: `${popoverPos.right}px` }}
            className="fixed w-80 max-w-[calc(100vw-24px)] rounded-xl bg-[#101012] border border-white/[0.12] shadow-2xl shadow-black/75 p-3.5 z-[45] flex flex-col gap-3 text-xs text-white"
          >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 font-semibold text-white">
                <Cloud className="w-3.5 h-3.5 text-[#ff6b00] shrink-0" />
                <span className="truncate">
                  {isEs ? 'Monitor Google Drive' : 'Google Drive Monitor'}
                </span>
              </div>
              <p className="text-[11px] text-[#9e9e9e] mt-0.5 truncate">
                {drive.connected
                  ? drive.accountStatus?.user?.emailAddress || (isEs ? 'Cuenta conectada' : 'Account connected')
                  : isEs
                  ? 'Conecta Drive para respaldos automáticos'
                  : 'Connect Drive for automatic backups'}
              </p>
            </div>
            <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${status.dot}`} aria-hidden="true" />
          </div>

          {/* Live background backup status */}
          {(drive.backgroundBackup.active || drive.backgroundBackup.message) && (
            <div
              className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-center gap-2 ${
                drive.backgroundBackup.phase === 'error'
                  ? 'bg-red-500/10 border-red-400/30 text-red-200'
                  : drive.backgroundBackup.active
                  ? 'bg-[#ff6b00]/10 border-[#ff6b00]/30 text-[#ffcca3]'
                  : 'bg-white/[0.04] border-white/[0.08] text-[#d4d4d4]'
              }`}
            >
              {drive.backgroundBackup.active ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#ff6b00] shrink-0" />
              ) : drive.backgroundBackup.phase === 'error' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-red-300 shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              )}
              <span className="truncate">{drive.backgroundBackup.message}</span>
            </div>
          )}

          {/* Active upload queue bar */}
          {activeUploads.count > 0 && (
            <div className="rounded-lg bg-white/[0.04] border border-white/[0.08] p-2.5 flex flex-col gap-1.5">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium text-white">
                  {isEs
                    ? `Subiendo ${activeUploads.count} archivo(s)...`
                    : `Uploading ${activeUploads.count} file(s)...`}
                </span>
                <span className="font-mono-tabular text-[#ff8224]">{activeUploads.percent}%</span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-white/[0.08] overflow-hidden">
                <div
                  className="h-full bg-[#ff6b00] transition-all duration-200"
                  style={{ width: `${activeUploads.percent}%` }}
                />
              </div>
              <span className="text-[10.5px] text-[#9e9e9e] font-mono-tabular">
                {formatStorageBytes(activeUploads.uploaded)} / {formatStorageBytes(activeUploads.total)}
              </span>
            </div>
          )}

          {/* Active sync / retry message */}
          {(drive.connectionState === 'syncing' ||
            drive.cloudSyncProgress.active ||
            syncStatus === 'retrying' ||
            syncStatus === 'error') && (
            <div
              className={`rounded-lg border px-2.5 py-2 text-[11px] flex items-center justify-between gap-2 ${
                syncStatus === 'retrying'
                  ? 'bg-amber-500/10 border-amber-400/30 text-amber-200'
                  : syncStatus === 'error'
                  ? 'bg-red-500/10 border-red-400/30 text-red-200'
                  : 'bg-sky-500/10 border-sky-400/25 text-sky-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <RefreshCw
                  className={`w-3.5 h-3.5 shrink-0 ${
                    syncStatus === 'error' ? '' : 'animate-spin'
                  }`}
                />
                <span className="truncate">
                  {syncStatus === 'retrying'
                    ? isEs
                      ? `Reintentando nube (${Math.min(MAX_AUTO_RETRIES, Math.max(1, retryCount))}/${MAX_AUTO_RETRIES})...`
                      : `Retrying cloud sync (${Math.min(MAX_AUTO_RETRIES, Math.max(1, retryCount))}/${MAX_AUTO_RETRIES})...`
                    : syncStatus === 'error'
                    ? isEs
                      ? 'Sync en pausa. Pulsa reintentar.'
                      : 'Sync paused. Tap retry.'
                    : drive.cloudSyncProgress.message ||
                      drive.statusMessage ||
                      (isEs ? 'Sincronizando con Google Drive...' : 'Syncing with Google Drive...')}
                </span>
              </div>
              {(syncStatus === 'retrying' || syncStatus === 'error') && isOnline && (
                <button
                  type="button"
                  onClick={() => void triggerSyncNow()}
                  className="shrink-0 px-2 py-0.5 rounded bg-white/10 hover:bg-white/20 text-[10px] font-semibold text-white cursor-pointer"
                >
                  {isEs ? 'Reintentar' : 'Retry'}
                </button>
              )}
            </div>
          )}

          {/* Metrics grid */}
          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2">
              <div className="text-[#8e8e8e]">{isEs ? 'Último respaldo' : 'Last backup'}</div>
              <div className="font-medium text-white mt-0.5 font-mono-tabular truncate">
                {formatShortTime(drive.lastBackupAt, isEs)}
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2">
              <div className="text-[#8e8e8e]">{isEs ? 'Última sync' : 'Last sync'}</div>
              <div className="font-medium text-white mt-0.5 font-mono-tabular truncate">
                {formatShortTime(drive.lastSyncAt, isEs)}
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2">
              <div className="text-[#8e8e8e]">{isEs ? 'Auto-respaldo' : 'Auto-backup'}</div>
              <div className="font-medium text-white mt-0.5 truncate">
                {drive.backupConfig.enabled
                  ? isEs
                    ? `Cada ${drive.backupConfig.intervalMinutes} min`
                    : `Every ${drive.backupConfig.intervalMinutes} min`
                  : isEs
                  ? 'Desactivado'
                  : 'Off'}
              </div>
            </div>
            <div className="rounded-lg bg-white/[0.03] border border-white/[0.06] px-2.5 py-2">
              <div className="text-[#8e8e8e]">{isEs ? 'Versiones' : 'Versions'}</div>
              <div className="font-medium text-white mt-0.5 font-mono-tabular">
                {drive.backups.length} / {drive.backupConfig.maxVersions}
              </div>
            </div>
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-1.5 pt-0.5">
            {!drive.connected ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void drive.connectDrive();
                }}
                className="h-8 w-full rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] text-black font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Cloud className="w-3.5 h-3.5" />
                <span>{isEs ? 'Conectar Google Drive' : 'Connect Google Drive'}</span>
              </button>
            ) : drive.tokenExpired ? (
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  void drive.reconnectDrive();
                }}
                className="h-8 w-full rounded-lg bg-amber-500 hover:bg-amber-400 text-black font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{isEs ? 'Reconectar Google Drive' : 'Reconnect Google Drive'}</span>
              </button>
            ) : (
              <button
                type="button"
                disabled={drive.backgroundBackup.active || drive.isBusy}
                onClick={() => void drive.createBackupSnapshot('manual')}
                className="h-8 w-full rounded-lg bg-[#ff6b00] hover:bg-[#ff8224] disabled:opacity-50 text-black font-semibold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
              >
                {drive.backgroundBackup.active ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                <span>{isEs ? 'Respaldar ahora' : 'Backup now'}</span>
              </button>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate({ name: 'explorer', folder: 'drive-c', sub: 'drive-backups' });
                }}
                className="h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#e0e0e0] text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
              >
                <Archive className="w-3 h-3 text-[#ff6b00]" />
                <span>{isEs ? 'Respaldos' : 'Backups'}</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpen(false);
                  navigate({ name: 'explorer', folder: 'downloads' });
                }}
                className="h-7 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-[#e0e0e0] text-[11px] font-medium flex items-center justify-center gap-1 cursor-pointer"
              >
                <FolderDown className="w-3 h-3 text-[#5eb8ff]" />
                <span>{isEs ? 'Descargas' : 'Downloads'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </div>
  );
};
