import React from 'react';
import { AlertTriangle, ExternalLink, RefreshCw, X } from 'lucide-react';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import { DriveReconnectBanner } from '../components/drive/DriveSharedUi';
import type { DriveStudioView } from '../components/TopBar';
import { ExplorerSectionPage } from './ExplorerSectionPage';

interface GoogleDrivePageProps {
  studioView?: DriveStudioView;
}

export const GoogleDrivePage: React.FC<GoogleDrivePageProps> = () => {
  const drive = useGoogleDrive();
  const isBusyConnecting = drive.connectionState === 'connecting';

  return (
    <div className="min-h-full w-full flex flex-col">
      {!drive.connected && drive.connectionState === 'error' && drive.statusMessage && (
        <div className="px-6 pt-5">
          <div
            role="alert"
            className="max-w-xl rounded-xl border border-red-500/35 bg-red-950/30 p-3.5 text-xs text-red-200 flex flex-col gap-3"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
              <span className="flex-1 leading-relaxed">{drive.statusMessage}</span>
              <button
                type="button"
                aria-label="Cerrar aviso"
                onClick={drive.clearDriveError}
                className="rounded p-0.5 text-red-300/70 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <button
                type="button"
                disabled={isBusyConnecting}
                onClick={() => void drive.connectDrive({ forceConsent: true })}
                className="inline-flex items-center gap-1.5 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/35 px-3 py-1.5 text-[11px] font-semibold text-red-100 transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isBusyConnecting ? 'animate-spin' : ''}`} />
                Reintentar
              </button>
              <a
                href={typeof window !== 'undefined' ? window.location.href : '#'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-lg bg-white/10 hover:bg-white/15 border border-white/15 px-3 py-1.5 text-[11px] font-semibold text-white transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                Abrir en pestaña nueva
              </a>
            </div>
          </div>
        </div>
      )}

      {drive.connected && drive.tokenExpired && (
        <div className="px-4 sm:px-6 pt-4">
          <DriveReconnectBanner
            visible={drive.tokenExpired}
            busy={drive.connectionState === 'connecting'}
            email={drive.accountStatus?.user?.emailAddress}
            onReconnect={() => void drive.reconnectDrive()}
            onDisconnect={drive.disconnectDrive}
          />
        </div>
      )}

      <ExplorerSectionPage folder="desktop" />
    </div>
  );
};
