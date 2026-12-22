import React, { useState } from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock3,
  Download,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useGoogleDrive } from '../../context/GoogleDriveContext';
import { formatStorageBytes, type DriveBackupEntry } from '../../services/driveSyncEngine';
import {
  DriveConfirmDialog,
  DriveReconnectBanner,
  GoogleSignInButton,
  type DriveConfirmState,
} from './DriveSharedUi';

export type DriveClassicSection = 'conflicts' | 'backups' | 'history';

interface DriveClassicToolsPanelProps {
  section: DriveClassicSection;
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

export const DriveClassicToolsPanel: React.FC<DriveClassicToolsPanelProps> = ({ section }) => {
  const { prefs } = useAuth();
  const isEs = prefs.language === 'es';
  const drive = useGoogleDrive();

  const [confirmState, setConfirmState] = useState<DriveConfirmState | null>(null);
  const [confirmBusy, setConfirmBusy] = useState(false);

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

  const handleConfirmRestoreBackup = (entry: DriveBackupEntry) => {
    setConfirmState({
      title: isEs ? 'Restaurar respaldo' : 'Restore backup',
      description: isEs
        ? `Se importarán las playlists, ediciones de AutoMix y preferencias del respaldo "${entry.name}" (v${entry.version}). Tus archivos locales existentes no se eliminarán.`
        : `Playlists, AutoMix edits, and preferences from "${entry.name}" (v${entry.version}) will be imported.`,
      confirmLabel: isEs ? 'Restaurar ahora' : 'Restore now',
      onConfirm: async () => {
        await drive.restoreFromBackup(entry);
      },
    });
  };

  const handleConfirmDeleteBackup = (entry: DriveBackupEntry) => {
    setConfirmState({
      title: isEs ? 'Eliminar respaldo' : 'Delete backup',
      description: isEs
        ? `El respaldo "${entry.name}" se moverá a la papelera de Google Drive y se quitará del historial.`
        : `Backup "${entry.name}" will be moved to Google Drive trash.`,
      confirmLabel: isEs ? 'Eliminar respaldo' : 'Delete backup',
      danger: true,
      onConfirm: async () => {
        await drive.deleteBackupRecord(entry);
      },
    });
  };

  if (!drive.connected && section !== 'history') {
    return (
      <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-8 flex flex-col items-center text-center gap-4">
        {section === 'backups' ? (
          <Archive className="w-9 h-9 text-[#ff6b00]" />
        ) : (
          <AlertTriangle className="w-9 h-9 text-[#ff6b00]" />
        )}
        <div className="max-w-md">
          <h3 className="text-sm sm:text-base font-semibold text-white">
            {section === 'backups'
              ? isEs
                ? 'Respaldos de Google Drive'
                : 'Google Drive Backups'
              : isEs
              ? 'Conflictos de sincronización'
              : 'Sync Conflicts'}
          </h3>
          <p className="text-xs text-[#9e9e9e] mt-1 leading-relaxed">
            {isEs
              ? 'Conecta tu cuenta de Google Drive para gestionar respaldos y conflictos directamente desde Disco local (C:).'
              : 'Connect Google Drive to manage backups and conflicts directly from Local Disk (C:).'}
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
      {drive.connected && (
        <DriveReconnectBanner
          visible={drive.tokenExpired}
          busy={drive.connectionState === 'connecting'}
          email={drive.accountStatus?.user?.emailAddress}
          onReconnect={() => void drive.reconnectDrive()}
          onDisconnect={drive.disconnectDrive}
        />
      )}

      {section === 'conflicts' && (
        <div className="flex flex-col gap-3">
          {drive.conflicts.length === 0 ? (
            <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-8 text-center">
              <CheckCircle2 className="w-8 h-8 text-emerald-400 mx-auto mb-2" />
              <p className="text-sm font-semibold">{isEs ? 'Sin conflictos pendientes' : 'No pending conflicts'}</p>
              <p className="text-xs text-[#9e9e9e] mt-1">
                {isEs
                  ? 'Tus datos locales y en Google Drive no tienen cambios en colisión.'
                  : 'No colliding changes detected between local and Drive.'}
              </p>
            </div>
          ) : (
            drive.conflicts.map((conflict) => (
              <div
                key={`${conflict.localId}:${conflict.driveFileId}`}
                className="rounded-xl bg-[#101010] border border-amber-500/35 p-4 flex flex-col gap-3"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                  <div>
                    <div className="text-sm font-bold">{conflict.name}</div>
                    <p className="text-xs text-[#b5b5b5]">{conflict.reason}</p>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 gap-3 text-xs">
                  <div className="rounded-lg bg-white/[0.04] p-3">
                    <div className="font-semibold text-[#ff9b52] mb-1">
                      {isEs ? 'Versión local' : 'Local version'}
                    </div>
                    <div>
                      {isEs ? 'Tamaño:' : 'Size:'}{' '}
                      <span className="font-mono-tabular">{formatStorageBytes(conflict.local.sizeBytes)}</span>
                    </div>
                    <div>
                      {isEs ? 'Fecha:' : 'Modified:'}{' '}
                      <span className="font-mono-tabular">{formatDriveDate(conflict.local.modifiedAt)}</span>
                    </div>
                  </div>
                  <div className="rounded-lg bg-white/[0.04] p-3">
                    <div className="font-semibold text-sky-300 mb-1">
                      {isEs ? 'Versión en Drive' : 'Drive version'}
                    </div>
                    <div>
                      {isEs ? 'Tamaño:' : 'Size:'}{' '}
                      <span className="font-mono-tabular">{formatStorageBytes(conflict.remote.sizeBytes)}</span>
                    </div>
                    <div>
                      {isEs ? 'Fecha:' : 'Modified:'}{' '}
                      <span className="font-mono-tabular">{formatDriveDate(conflict.remote.modifiedAt)}</span>
                    </div>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={drive.isBusy}
                    onClick={() => void drive.resolveConflict(conflict, 'keep_local')}
                    className="h-8 px-3 rounded-lg bg-[#ff6b00] hover:bg-[#ff7f24] text-black text-xs font-semibold cursor-pointer"
                  >
                    {isEs ? 'Mantener local' : 'Keep local'}
                  </button>
                  <button
                    type="button"
                    disabled={drive.isBusy}
                    onClick={() => void drive.resolveConflict(conflict, 'keep_drive')}
                    className="h-8 px-3 rounded-lg bg-sky-500/20 hover:bg-sky-500/30 text-sky-200 border border-sky-500/30 text-xs font-semibold cursor-pointer"
                  >
                    {isEs ? 'Mantener Drive' : 'Keep Drive'}
                  </button>
                  <button
                    type="button"
                    disabled={drive.isBusy}
                    onClick={() => void drive.resolveConflict(conflict, 'keep_both')}
                    className="h-8 px-3 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold cursor-pointer"
                  >
                    {isEs ? 'Conservar ambos' : 'Keep both'}
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {section === 'backups' && (
        <div className="flex flex-col gap-4">
          <div className="rounded-xl bg-[#101010] border border-white/[0.08] p-4 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold">
                  {isEs ? 'Configuración de respaldos' : 'Backup configuration'}
                </h3>
                <p className="text-xs text-[#9e9e9e]">
                  {isEs
                    ? 'Guarda instantáneas seguras en BACKUPS/AUTOMATIC y BACKUPS/MANUAL.'
                    : 'Stores safe snapshots in BACKUPS/AUTOMATIC and BACKUPS/MANUAL.'}
                </p>
              </div>
              <button
                type="button"
                disabled={drive.isBusy}
                onClick={() => void drive.createBackupSnapshot('manual')}
                className="h-9 px-3.5 rounded-xl bg-[#ff6b00] hover:bg-[#ff7f24] disabled:opacity-60 text-black font-semibold text-xs flex items-center gap-2 cursor-pointer"
              >
                <Archive className="w-3.5 h-3.5" />
                <span>{isEs ? 'Respaldar ahora' : 'Backup now'}</span>
              </button>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-2 border-t border-white/[0.06]">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drive.backupConfig.enabled}
                  onChange={(e) => void drive.updateBackupConfig({ enabled: e.target.checked })}
                  className="accent-[#ff6b00]"
                />
                <span>{isEs ? 'Respaldo automático' : 'Auto backup'}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drive.backupConfig.includeAudio}
                  onChange={(e) => void drive.updateBackupConfig({ includeAudio: e.target.checked })}
                  className="accent-[#ff6b00]"
                />
                <span>{isEs ? 'Incluir audio al sincronizar' : 'Include audio in sync'}</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={drive.backupConfig.includeProjects}
                  onChange={(e) => void drive.updateBackupConfig({ includeProjects: e.target.checked })}
                  className="accent-[#ff6b00]"
                />
                <span>{isEs ? 'Playlists y AutoMix' : 'Playlists & AutoMix'}</span>
              </label>
              <label className="flex items-center gap-2">
                <span className="text-[#9e9e9e]">{isEs ? 'Cada (min):' : 'Every (min):'}</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={drive.backupConfig.intervalMinutes}
                  onChange={(e) =>
                    void drive.updateBackupConfig({
                      intervalMinutes: Math.max(5, Math.min(1440, Number(e.target.value) || 30)),
                    })
                  }
                  className="w-16 h-7 px-2 rounded bg-white/[0.06] border border-white/[0.1] font-mono-tabular"
                />
              </label>
              <label className="flex items-center gap-2">
                <span className="text-[#9e9e9e]">{isEs ? 'Máx. versiones:' : 'Max versions:'}</span>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={drive.backupConfig.maxVersions}
                  onChange={(e) =>
                    void drive.updateBackupConfig({
                      maxVersions: Math.max(1, Math.min(100, Number(e.target.value) || 10)),
                    })
                  }
                  className="w-16 h-7 px-2 rounded bg-white/[0.06] border border-white/[0.1] font-mono-tabular"
                />
              </label>
            </div>
          </div>

          <div className="rounded-xl bg-[#101010] border border-white/[0.08] overflow-hidden">
            {drive.backups.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#9e9e9e]">
                {isEs
                  ? 'Aún no hay respaldos guardados en Google Drive.'
                  : 'No backups saved in Google Drive yet.'}
              </div>
            ) : (
              <div className="divide-y divide-white/[0.06]">
                {drive.backups.map((entry) => (
                  <div key={entry.id} className="p-3.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold truncate">{entry.name}</span>
                        <span className="px-2 py-0.5 rounded bg-white/[0.07] text-[10px] uppercase">
                          {entry.kind === 'automatic' ? 'Auto' : 'Manual'}
                        </span>
                        <span className="text-[#9e9e9e] font-mono-tabular">v{entry.version}</span>
                      </div>
                      <div className="text-[#9e9e9e] mt-1 font-mono-tabular">
                        {formatDriveDate(entry.createdAt)} · {formatStorageBytes(entry.sizeBytes)} · {entry.itemCount}{' '}
                        {isEs ? 'elementos' : 'items'}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleConfirmRestoreBackup(entry)}
                        className="h-8 px-3 rounded-lg bg-[#ff6b00]/15 text-[#ff9b52] hover:bg-[#ff6b00]/25 font-semibold flex items-center gap-1.5 cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>{isEs ? 'Restaurar' : 'Restore'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void drive.downloadFileToBrowser({ id: entry.driveFileId, name: entry.name })}
                        className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/[0.14] cursor-pointer"
                        title={isEs ? 'Descargar JSON' : 'Download JSON'}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleConfirmDeleteBackup(entry)}
                        className="p-2 rounded-lg bg-white/[0.06] hover:bg-red-500/25 hover:text-red-200 cursor-pointer"
                        title={isEs ? 'Eliminar respaldo' : 'Delete backup'}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {section === 'history' && (
        <div className="rounded-xl bg-[#101010] border border-white/[0.08] overflow-hidden">
          {drive.history.length === 0 ? (
            <div className="p-8 text-center text-sm text-[#9e9e9e]">
              {isEs
                ? 'Las operaciones realizadas en esta sesión aparecerán aquí.'
                : 'Operations performed in this session will appear here.'}
            </div>
          ) : (
            <div className="divide-y divide-white/[0.06]">
              {drive.history.map((ev) => (
                <div key={ev.id} className="p-3 flex items-start justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <Clock3
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        ev.status === 'error'
                          ? 'text-red-400'
                          : ev.status === 'warning'
                          ? 'text-amber-400'
                          : 'text-emerald-400'
                      }`}
                    />
                    <span className="text-[#e5e5e5]">{ev.message}</span>
                  </div>
                  <span className="text-[#8e8e8e] font-mono-tabular shrink-0">
                    {formatDriveDate(ev.timestamp)}
                  </span>
                </div>
              ))}
            </div>
          )}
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
