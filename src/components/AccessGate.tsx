import React from 'react';
import {
  CheckCircle2,
  ExternalLink,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import {
  classifyGoogleAuthError,
  deriveCloudSyncIndicator,
} from '../services/cloudSyncStatus';

export const AccessGate: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { prefs } = useAuth();
  const {
    cloudUser,
    cloudSyncing,
    syncStatus,
    retryCount,
    isOnline,
    cloudError,
    authErrorInfo,
    isAdmin,
    accessConfig,
    accessDeniedReason,
    signInCloud,
    signOutCloud,
    triggerSyncNow,
  } = useCloudSync();
  const drive = useGoogleDrive();

  const isEs = prefs.language === 'es';

  if (isAdmin || !accessDeniedReason) {
    return <>{children}</>;
  }

  const isConnecting = drive.connectionState === 'connecting' || cloudSyncing;
  const isSyncing = drive.connectionState === 'syncing' || drive.cloudSyncProgress.active;
  const activeErrorMessage =
    drive.connectionState === 'error' ? drive.statusMessage : cloudError;
  const resolvedAuthError =
    authErrorInfo || (activeErrorMessage ? classifyGoogleAuthError(activeErrorMessage) : null);
  const showOpenTabLink = Boolean(resolvedAuthError?.canOpenNewTab);
  const showBasicSignInFallback = Boolean(
    !cloudUser && resolvedAuthError?.shouldOfferBasicSignInFallback
  );

  const indicator = deriveCloudSyncIndicator({
    isOnline,
    isConnecting,
    isSyncing,
    syncStatus,
    retryCount,
    driveConnected: drive.connected && !drive.tokenExpired,
    tokenExpired: drive.tokenExpired,
    hasError: Boolean(activeErrorMessage),
  });

  const title =
    accessDeniedReason === 'blocked'
      ? isEs
        ? 'Acceso bloqueado'
        : 'Access blocked'
      : accessDeniedReason === 'not_allowlisted'
      ? cloudUser
        ? isEs
          ? 'Cuenta no autorizada'
          : 'Account not authorized'
        : isEs
        ? 'Inicia sesión con Google'
        : 'Sign in with Google'
      : isEs
      ? 'Cabina cerrada temporalmente'
      : 'Temporarily locked';

  const body =
    accessConfig.lockMessage.trim() ||
    (accessDeniedReason === 'blocked'
      ? isEs
        ? 'Tu cuenta no tiene permiso para usar DRCK EVENTO en este momento.'
        : 'Your account is not permitted to access DRCK EVENTO right now.'
      : accessDeniedReason === 'not_allowlisted'
      ? cloudUser
        ? isEs
          ? `El correo ${cloudUser.email || ''} no está en la lista de acceso autorizado de DRCK EVENTO.`
          : `The email ${cloudUser.email || ''} is not on the authorized DRCK EVENTO access list.`
        : isEs
        ? 'Inicia sesión con tu correo autorizado para desbloquear DRCK EVENTO y sincronizar Google Drive automáticamente.'
        : 'Sign in with your authorized email to unlock DRCK EVENTO and automatically sync Google Drive.'
      : isEs
      ? 'El administrador cerró el acceso público temporalmente. Si eres el propietario, inicia sesión con Google para abrir el panel admin.'
      : 'The administrator has temporarily closed public access. If you are the owner, sign in with Google to open the admin panel.');

  const statusToneClass =
    indicator.tone === 'offline'
      ? 'text-zinc-300'
      : indicator.tone === 'retrying'
      ? 'text-amber-300'
      : indicator.tone === 'syncing'
      ? 'text-[#ff9b52]'
      : indicator.tone === 'synced'
      ? 'text-emerald-300'
      : indicator.tone === 'error'
      ? 'text-red-300'
      : 'text-[#bdbdbd]';

  return (
    <div className="min-h-screen w-screen bg-black text-white flex items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl bg-[#080808] border border-white/15 p-8 text-center space-y-6">
        <div className="mx-auto w-20 h-20 rounded-full overflow-hidden ring-2 ring-[#ff6b00] bg-black">
          <img
            src="/assets/aistudio/image_6135b69d_896c0bab.jpg"
            alt="DRCK EVENTO"
            className="w-full h-full object-cover scale-[1.08]"
          />
        </div>

        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#ff6b00]/15 border border-[#ff6b00]/40 text-[#ff6b00] text-xs font-bold uppercase tracking-wider">
          {accessDeniedReason === 'blocked' ? (
            <ShieldAlert className="w-3.5 h-3.5" />
          ) : (
            <Lock className="w-3.5 h-3.5" />
          )}
          <span>DRCK EVENTO</span>
        </div>

        <div className="space-y-2">
          <h1 className="font-display text-2xl font-extrabold text-white">{title}</h1>
          <p className="text-sm text-[#d4d4d4] leading-relaxed">{body}</p>
          {(isConnecting || isSyncing || syncStatus === 'retrying' || !isOnline || cloudUser) && (
            <div
              role="status"
              aria-live="polite"
              className={`inline-flex items-center justify-center gap-1.5 text-xs font-medium pt-1 ${statusToneClass}`}
            >
              {indicator.tone === 'offline' ? (
                <WifiOff className="w-3.5 h-3.5 shrink-0" />
              ) : indicator.isBusy ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : indicator.tone === 'synced' ? (
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              ) : null}
              <span>{isEs ? indicator.labelEs : indicator.labelEn}</span>
            </div>
          )}
          {activeErrorMessage && (
            <div className="text-xs text-amber-200 bg-amber-500/10 border border-amber-400/25 rounded-xl px-3.5 py-2.5 leading-relaxed space-y-2">
              <p>{activeErrorMessage}</p>
              {showOpenTabLink && (
                <a
                  href={typeof window !== 'undefined' ? window.location.href : '#'}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-white underline underline-offset-2 font-medium"
                >
                  <span>{isEs ? 'Abrir en pestaña nueva' : 'Open in new tab'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2.5 pt-2">
          {!cloudUser ? (
            <>
              <button
                type="button"
                disabled={isConnecting}
                onClick={() => void drive.connectDrive()}
                className="h-12 w-full rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black font-bold text-sm flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
              >
                {isConnecting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <LogIn className="w-4 h-4" />
                )}
                <span>
                  {isConnecting
                    ? isEs
                      ? 'Conectando...'
                      : 'Connecting...'
                    : isEs
                    ? 'Iniciar sesión con Google'
                    : 'Sign in with Google'}
                </span>
              </button>
              {showBasicSignInFallback && (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void signInCloud({ withDrive: false })}
                  className="h-10 w-full rounded-full border border-white/20 hover:bg-white/10 text-white/90 font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>
                    {isEs ? 'Entrar sin Google Drive' : 'Sign in without Google Drive'}
                  </span>
                </button>
              )}
            </>
          ) : (
            <>
              <div className="text-xs text-[#c4c4c4] truncate px-2">
                {cloudUser.email}
              </div>
              {syncStatus === 'error' && isOnline && (
                <button
                  type="button"
                  disabled={isSyncing}
                  onClick={() => void triggerSyncNow()}
                  className="h-10 w-full rounded-full bg-white/10 hover:bg-white/15 text-white font-semibold text-xs flex items-center justify-center gap-2 transition-colors disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>{isEs ? 'Reintentar sincronización' : 'Retry sync'}</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => void signOutCloud()}
                className="h-11 w-full rounded-full border border-white/20 hover:bg-white/10 text-white font-semibold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <LogOut className="w-4 h-4" />
                <span>{isEs ? 'Cambiar de cuenta' : 'Switch account'}</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
