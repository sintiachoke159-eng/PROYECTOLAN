import React, { useState } from 'react';
import {
  Briefcase,
  Cloud,
  CloudOff,
  ExternalLink,
  Loader2,
  LogOut,
  Radio,
  Save,
  ShieldCheck,
  User as UserIcon,
} from 'lucide-react';
import { CoverArt } from '../components/CoverArt';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import { usePlayerActions } from '../context/PlayerContext';
import { requestPersistentStorage } from '../services/localAudioStore';

const GoogleMark: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg viewBox="0 0 24 24" aria-hidden="true" className={className}>
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
      fill="#EA4335"
    />
  </svg>
);

export const ProfilePage: React.FC = () => {
  const { authenticated, user, playlists, likedTrackIds, prefs, t, disconnectSpotify, navigate } =
    useAuth();
  const { cloudUser, cloudSyncing, isAdmin, signInCloud, signOutCloud } = useCloudSync();
  const drive = useGoogleDrive();
  const { syncWithCloud } = usePlayerActions();
  const [savingQuick, setSavingQuick] = useState(false);
  const isEs = prefs.language === 'es';

  const handleSaveData = () => {
    if (cloudUser) {
      setSavingQuick(true);
      void Promise.all([
        requestPersistentStorage().catch(() => false),
        syncWithCloud({ force: true }),
      ]).finally(() => {
        setSavingQuick(false);
      });
      return;
    }
    navigate({ name: 'settings', section: 'backup' });
  };

  const toolsSection = (
    <section
      aria-label={isEs ? 'Herramientas y controles' : 'Tools and controls'}
      className="rounded-xl bg-[#0d0d0d] border border-white/[0.08] p-5 text-left space-y-3"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-white">
          {isEs ? 'Herramientas y cuenta' : 'Tools & account'}
        </h2>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-medium ${
            drive.connected ? 'text-emerald-300' : 'text-[#a6a6a6]'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              drive.connected ? 'bg-emerald-400' : 'bg-[#6b7280]'
            }`}
            aria-hidden="true"
          />
          {drive.connected
            ? isEs
              ? 'Drive conectado'
              : 'Drive connected'
            : isEs
            ? 'Drive desconectado'
            : 'Drive disconnected'}
        </span>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() => navigate({ name: 'waveform', tool: 'spectrum' })}
          className="h-11 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-left flex items-center gap-2.5 text-sm font-medium text-[#e0e0e0] hover:text-white transition-colors cursor-pointer"
        >
          <Radio className="w-4 h-4 text-[#ff6b00] shrink-0" />
          <span className="truncate">{isEs ? 'Espectro D3' : 'D3 Spectrum'}</span>
        </button>

        <button
          type="button"
          onClick={() => navigate({ name: 'workspace', tab: 'gmail' })}
          className="h-11 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.08] text-left flex items-center gap-2.5 text-sm font-medium text-[#e0e0e0] hover:text-white transition-colors cursor-pointer"
        >
          <Briefcase className="w-4 h-4 text-[#4285f4] shrink-0" />
          <span className="truncate">Google Workspace</span>
        </button>

        <button
          type="button"
          disabled={savingQuick}
          onClick={handleSaveData}
          className="h-11 px-3.5 rounded-lg bg-[#ff6b00]/12 hover:bg-[#ff6b00]/22 border border-[#ff6b00]/25 text-left flex items-center gap-2.5 text-sm font-semibold text-[#ff9b52] hover:text-white transition-colors cursor-pointer disabled:opacity-60"
        >
          {savingQuick ? (
            <Loader2 className="w-4 h-4 shrink-0 animate-spin" />
          ) : (
            <Save className="w-4 h-4 shrink-0" />
          )}
          <span className="truncate">
            {savingQuick
              ? isEs
                ? 'Guardando...'
                : 'Saving...'
              : isEs
              ? 'Guardar datos'
              : 'Save data'}
          </span>
        </button>

        {drive.connected ? (
          <button
            type="button"
            onClick={drive.disconnectDrive}
            className="h-11 px-3.5 rounded-lg bg-white/[0.05] hover:bg-red-500/20 border border-white/[0.1] hover:border-red-400/35 text-left flex items-center gap-2.5 text-sm font-medium text-[#d6d6d6] hover:text-red-200 transition-colors cursor-pointer"
          >
            <CloudOff className="w-4 h-4 shrink-0" />
            <span className="truncate">{isEs ? 'Desconectar Drive' : 'Disconnect Drive'}</span>
          </button>
        ) : (
          <button
            type="button"
            disabled={drive.connectionState === 'connecting'}
            onClick={() => void drive.connectDrive()}
            className="h-11 px-3.5 rounded-lg bg-white/[0.05] hover:bg-white/[0.1] border border-white/[0.1] text-left flex items-center gap-2.5 text-sm font-medium text-[#e0e0e0] hover:text-white transition-colors cursor-pointer disabled:opacity-60"
          >
            <Cloud className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{isEs ? 'Conectar Drive' : 'Connect Drive'}</span>
          </button>
        )}
      </div>
    </section>
  );

  if (!authenticated || !user) {
    return (
      <div className="max-w-xl mx-auto py-12 px-4 text-center space-y-5">
        <div className="w-16 h-16 rounded-full bg-[#0d0d0d] border border-white/10 mx-auto flex items-center justify-center text-[#c4c4c4] overflow-hidden">
          {cloudUser?.photoURL ? (
            <img
              src={cloudUser.photoURL}
              alt={cloudUser.displayName || cloudUser.email || 'Google'}
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
          ) : (
            <UserIcon className="w-7 h-7" />
          )}
        </div>

        <div className="space-y-1.5">
          <h1 className="font-display text-2xl font-bold text-white">
            {cloudUser
              ? cloudUser.displayName || (isEs ? 'Tu cuenta DRCK EVENTO' : 'Your DRCK EVENTO account')
              : isEs
              ? 'Inicia sesión para acceder'
              : 'Sign in to access'}
          </h1>
          <p className="text-sm text-[#c4c4c4]">
            {cloudUser
              ? cloudUser.email
              : isEs
              ? 'Inicia sesión con tu cuenta de Google para sincronizar tu biblioteca, AutoMix y Google Drive.'
              : 'Sign in with your Google account to sync your library, AutoMix edits, and Google Drive.'}
          </p>
        </div>

        {!cloudUser ? (
          <button
            type="button"
            disabled={cloudSyncing}
            onClick={() => void signInCloud()}
            className="h-11 px-6 mx-auto rounded-full bg-white hover:bg-neutral-200 disabled:opacity-60 text-black text-sm font-bold flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
          >
            <GoogleMark className="w-4 h-4 shrink-0" />
            <span>{isEs ? 'Iniciar sesión con Google' : 'Sign in with Google'}</span>
          </button>
        ) : (
          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {isAdmin && (
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-[#ff6b00]/15 border border-[#ff6b00]/35 text-[#ff9b52] text-xs font-semibold">
                <ShieldCheck className="w-3.5 h-3.5" />
                {isEs ? 'Administrador' : 'Admin'}
              </span>
            )}
            <button
              type="button"
              onClick={() => navigate({ name: 'drive' })}
              className="h-10 px-5 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <Cloud className="w-4 h-4" />
              <span>{isEs ? 'Abrir Google Drive' : 'Open Google Drive'}</span>
            </button>
            <button
              type="button"
              onClick={() => void signOutCloud()}
              className="h-10 px-5 rounded-full border border-white/20 hover:bg-white/10 text-white text-xs font-semibold flex items-center gap-2 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isEs ? 'Cerrar sesión' : 'Sign out'}</span>
            </button>
          </div>
        )}

        <div className="pt-2">{toolsSection}</div>
      </div>
    );
  }

  return (
    <div className="space-y-8 pb-10">
      <section className="rounded-2xl bg-gradient-to-b from-[#3d1904]/70 to-[#060606] p-6 sm:p-8 border border-white/[0.06] flex flex-col sm:flex-row sm:items-center gap-6">
        <CoverArt
          images={user.images}
          alt={user.display_name || user.id}
          kind="user"
          rounded="full"
          className="w-28 h-28 sm:w-36 sm:h-36 shadow-2xl"
        />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-[#ffb87a] mb-1">
            {prefs.language === 'es' ? 'Perfil de Spotify' : 'Spotify Profile'}
          </p>
          <h1 className="font-display text-3xl sm:text-5xl font-extrabold text-white tracking-tight truncate">
            {user.display_name || user.id}
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#d4d4d4] mt-3">
            <span className="inline-flex items-center gap-1.5 text-[#ff6b00] font-semibold">
              <span className="w-2 h-2 rounded-full bg-[#ff6b00]" aria-hidden="true" />
              {prefs.language === 'es' ? 'Conectado' : 'Connected'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{user.product === 'premium' ? 'Spotify Premium' : `Spotify ${user.product || 'Free'}`}</span>
            {user.country && (
              <>
                <span aria-hidden="true">·</span>
                <span>{user.country}</span>
              </>
            )}
            {typeof user.followers?.total === 'number' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono-tabular">
                  {user.followers.total.toLocaleString()} {t.common.followers}
                </span>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 mt-5">
            {user.external_urls?.spotify && (
              <a
                href={user.external_urls.spotify}
                target="_blank"
                rel="noreferrer"
                className="h-9 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-xs font-semibold text-white flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t.common.openInSpotify}</span>
              </a>
            )}
            <button
              type="button"
              onClick={disconnectSpotify}
              className="h-9 px-4 rounded-full border border-white/20 hover:bg-white/10 text-xs font-semibold text-white flex items-center gap-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{t.topbar.disconnect}</span>
            </button>
          </div>
        </div>
      </section>

      {/* Google Account & Cloud Sync card */}
      <section className="rounded-xl bg-[#0d0d0d] border border-white/[0.08] p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-10 h-10 rounded-full bg-white/[0.06] flex items-center justify-center shrink-0 overflow-hidden">
            {cloudUser?.photoURL ? (
              <img src={cloudUser.photoURL} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
            ) : (
              <GoogleMark className="w-5 h-5" />
            )}
          </div>
          <div className="min-w-0">
            <p className="text-sm font-bold text-white truncate">
              {cloudUser ? cloudUser.displayName || cloudUser.email : isEs ? 'Cuenta de Google' : 'Google Account'}
            </p>
            <p className="text-xs text-[#9e9e9e] truncate">
              {cloudUser ? cloudUser.email : isEs ? 'Inicia sesión para sincronizar en la nube y usar Google Drive.' : 'Sign in to sync to cloud and use Google Drive.'}
            </p>
          </div>
        </div>
        {!cloudUser ? (
          <button
            type="button"
            disabled={cloudSyncing}
            onClick={() => void signInCloud()}
            className="h-9 px-4 rounded-full bg-white hover:bg-neutral-200 text-black text-xs font-bold flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            <GoogleMark className="w-3.5 h-3.5" />
            <span>{isEs ? 'Iniciar sesión con Google' : 'Sign in with Google'}</span>
          </button>
        ) : (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => navigate({ name: 'drive' })}
              className="h-9 px-4 rounded-full bg-[#ff6b00] hover:bg-[#ff8224] text-black text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Cloud className="w-3.5 h-3.5" />
              <span>Drive</span>
            </button>
            <button
              type="button"
              onClick={() => void signOutCloud()}
              className="h-9 px-4 rounded-full border border-white/20 hover:bg-white/10 text-xs font-semibold text-white flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{isEs ? 'Salir' : 'Sign out'}</span>
            </button>
          </div>
        )}
      </section>

      {toolsSection}

      <section className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] p-5">
          <div className="text-xs text-[#c4c4c4]">{t.nav.playlists}</div>
          <div className="font-display text-3xl font-extrabold text-white mt-1 font-mono-tabular">
            {playlists.length}
          </div>
        </div>
        <div className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] p-5">
          <div className="text-xs text-[#c4c4c4]">{t.nav.likedSongs}</div>
          <div className="font-display text-3xl font-extrabold text-white mt-1 font-mono-tabular">
            {likedTrackIds.size}
          </div>
        </div>
        <div className="rounded-xl bg-[#0d0d0d] border border-white/[0.06] p-5">
          <div className="text-xs text-[#c4c4c4]">{prefs.language === 'es' ? 'Cuenta' : 'Account'}</div>
          <div className="font-display text-lg font-bold text-white mt-2 truncate">{user.email || user.id}</div>
        </div>
      </section>

      <div className="flex justify-start">
        <button
          type="button"
          onClick={() => navigate({ name: 'settings' })}
          className="h-9 px-4 rounded-full bg-[#161616] hover:bg-[#222222] text-xs font-semibold text-white"
        >
          {t.topbar.settings} →
        </button>
      </div>
    </div>
  );
};
