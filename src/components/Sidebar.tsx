import React, { useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  ListMusic,
  Loader2,
  Maximize2,
  PanelRight,
  Search,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import driveRemixLogo from '../assets/images/drive_remix_logo_1797704285489.jpg';
import { useAuth } from '../context/AuthContext';
import { useCloudSync } from '../context/CloudSyncContext';
import { useGoogleDrive } from '../context/GoogleDriveContext';
import { usePlayer } from '../context/PlayerContext';
import type { AppRoute } from '../types/spotify';
import { CoverArt } from './CoverArt';
import { LivePlaybackRadar } from './LivePlaybackRadar';
import { WindowsExplorerNav, type WindowsExplorerItemId } from './WindowsExplorerNav';

interface SidebarProps {
  onOpenCreatePlaylist: () => void;
  onFocusSearch?: () => void;
  onResetLibrary?: () => void;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
  isResizing?: boolean;
}

export const Sidebar: React.FC<SidebarProps> = ({
  onResetLibrary,
  mobileOpen = false,
  onCloseMobile,
  isResizing = false,
}) => {
  const {
    authenticated,
    playlists,
    prefs,
    t,
    route,
    navigate,
    updatePrefs,
  } = useAuth();
  const { isAdmin } = useCloudSync();
  const drive = useGoogleDrive();
  const isConnectingGoogle = drive.connectionState === 'connecting';
  const {
    localPlaylists,
    eqPanelOpen,
    setEqPanelOpen,
    partyModeOpen,
    setPartyModeOpen,
    queuePanelOpen,
    setQueuePanelOpen,
  } = usePlayer();

  const [playlistFilter, setPlaylistFilter] = useState('');
  const isEs = prefs.language === 'es';
  const connectionBadge = (() => {
    switch (drive.connectionState) {
      case 'connected':
      case 'up_to_date':
        return {
          label: isEs ? 'Conectado' : 'Connected',
          dot: 'bg-emerald-400',
          text: 'text-emerald-300',
        };
      case 'syncing':
        return {
          label: isEs ? 'Sincronizando...' : 'Syncing...',
          dot: 'bg-[#ff6b00] animate-pulse',
          text: 'text-[#ff9b52]',
        };
      case 'connecting':
        return {
          label: isEs ? 'Conectando...' : 'Connecting...',
          dot: 'bg-[#ff6b00] animate-pulse',
          text: 'text-[#ff9b52]',
        };
      case 'pending':
        return {
          label: isEs ? 'Pendiente' : 'Pending',
          dot: 'bg-amber-400',
          text: 'text-amber-300',
        };
      case 'conflict':
        return {
          label: isEs ? 'Conflicto' : 'Conflict',
          dot: 'bg-amber-400',
          text: 'text-amber-200',
        };
      case 'error':
        return {
          label: isEs ? 'Error' : 'Error',
          dot: 'bg-red-400',
          text: 'text-red-300',
        };
      default:
        return {
          label: isEs ? 'Desconectado' : 'Disconnected',
          dot: 'bg-[#8a8a8a]',
          text: 'text-[#a6a6a6]',
        };
    }
  })();
  const collapsed = prefs.sidebarCollapsed && !mobileOpen;
  const isWide = !collapsed && !mobileOpen && prefs.sidebarWidth >= 320;

  const isRouteActive = (check: (r: AppRoute) => boolean) => check(route);

  const handleNav = (action: () => void) => {
    action();
    if (mobileOpen && onCloseMobile) {
      onCloseMobile();
    }
  };

  const filteredLocalPlaylists = useMemo(() => {
    const q = playlistFilter.trim().toLowerCase();
    if (!q) return localPlaylists;
    return localPlaylists.filter(
      (pl) =>
        pl.name.toLowerCase().includes(q) ||
        (pl.description || '').toLowerCase().includes(q)
    );
  }, [localPlaylists, playlistFilter]);

  const filteredPlaylists = useMemo(() => {
    const q = playlistFilter.trim().toLowerCase();
    if (!q) return playlists;
    return playlists.filter(
      (pl) =>
        pl.name.toLowerCase().includes(q) ||
        (pl.owner?.display_name || '').toLowerCase().includes(q)
    );
  }, [playlistFilter, playlists]);

  const hasSidebarPlaylists =
    localPlaylists.length > 0 || (authenticated && playlists.length > 0);

  const GoogleMarkIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" aria-hidden="true" className={className}>
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );

  const GoogleDriveNavIcon: React.FC<{ className?: string }> = ({ className = 'w-5 h-5' }) => (
    <svg viewBox="0 0 87.3 78" aria-hidden="true" className={className} fill="none">
      <path d="m6.6 66.85 3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8h-27.5c0 1.55.4 3.1 1.2 4.5z" fill="#0066da" />
      <path d="m43.65 25-13.75-23.8c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44a9.06 9.06 0 0 0 -1.2 4.5h27.5z" fill="#00ac47" />
      <path d="m73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5h-27.502l5.852 11.5z" fill="#ea4335" />
      <path d="m43.65 25 13.75-23.8c-1.35-.8-2.9-1.2-4.5-1.2h-18.5c-1.6 0-3.15.45-4.5 1.2z" fill="#00832d" />
      <path d="m59.8 53h-32.3l-13.75 23.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684fc" />
      <path d="m73.4 26.5-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3l-13.75 23.8 16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z" fill="#ffba00" />
    </svg>
  );

  const primaryItems: Array<{
    key: string;
    label: string;
    icon: React.FC<{ className?: string }>;
    active: boolean;
    disabled?: boolean;
    className?: string;
    onClick: () => void;
  }> = drive.connected
    ? [
        {
          key: 'drive',
          label: 'Google Drive',
          icon: GoogleDriveNavIcon,
          active: isRouteActive((r) => r.name === 'drive'),
          onClick: () => handleNav(() => navigate({ name: 'drive' })),
        },
      ]
    : [
        {
          key: 'google-sign-in',
          label: isConnectingGoogle
            ? isEs
              ? 'Conectando...'
              : 'Connecting...'
            : isEs
            ? 'Iniciar sesión con Google'
            : 'Sign in with Google',
          icon: isConnectingGoogle
            ? ({ className = 'w-4 h-4' }) => <Loader2 className={`${className} animate-spin text-[#4285f4]`} />
            : GoogleMarkIcon,
          active: false,
          disabled: isConnectingGoogle,
          className:
            'bg-white text-[#1f1f1f] hover:bg-[#f1f3f4] border border-[#dadce0] shadow-sm disabled:opacity-60 disabled:cursor-not-allowed',
          onClick: () =>
            handleNav(() => {
              void drive.connectDrive();
            }),
        },
      ];

  const asideContent = (
    <aside
      className={`flex flex-col gap-2 min-h-0 min-w-0 h-full shrink-0 select-none ${
        isResizing ? 'transition-none' : 'transition-[width] duration-200 ease-out'
      } ${
        mobileOpen
          ? 'w-[min(288px,85vw)]'
          : collapsed
          ? 'w-[72px] max-md:hidden'
          : 'w-[var(--sidebar-width)] max-md:hidden'
      }`}
      aria-label="Menú lateral"
    >
      {/* Top Brand & Primary Navigation */}
      <div
        className={`bg-[#060606] rounded-xl p-2.5 sm:p-3 flex flex-col gap-1 border shrink-0 min-w-0 overflow-hidden transition-colors ${
          !drive.connected ? 'border-[#ff6b00]/35' : 'border-white/[0.09]'
        }`}
      >
        <div
          className={`flex items-center gap-2 ${
            collapsed ? 'justify-center' : 'justify-between'
          } px-1 pt-1 pb-2.5 min-w-0`}
        >
          <button
            type="button"
            onClick={() => handleNav(() => navigate({ name: 'drive' }))}
            title={isEs ? 'Ir a Google Drive' : 'Go to Google Drive'}
            aria-label={isEs ? 'DRCK EVENTO — Ir a Google Drive' : 'DRCK EVENTO — Go to Google Drive'}
            className="flex items-center gap-2.5 text-left group min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] rounded-lg cursor-pointer"
          >
            <span
              className={`${
                collapsed ? 'w-11 h-11' : 'w-14 h-14'
              } rounded-full overflow-hidden bg-black ring-2 ring-[#ff6b00]/75 shadow-lg shadow-black/60 flex items-center justify-center shrink-0 transition-transform duration-150 group-hover:scale-105`}
            >
              <img
                src={driveRemixLogo}
                alt=""
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover scale-[1.36]"
              />
            </span>
            {!collapsed && (
              <span
                className={`inline-flex items-center gap-1.5 text-[13px] font-semibold tracking-tight leading-tight truncate ${connectionBadge.text}`}
              >
                <span className={`w-2 h-2 rounded-full shrink-0 ${connectionBadge.dot}`} aria-hidden="true" />
                <span className="truncate">{connectionBadge.label}</span>
              </span>
            )}
          </button>

          {mobileOpen && onCloseMobile ? (
            <button
              type="button"
              onClick={onCloseMobile}
              aria-label={t.common.cancel}
              className="w-8 h-8 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => updatePrefs({ sidebarCollapsed: !collapsed })}
              title={collapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
              aria-label={collapsed ? t.nav.expandSidebar : t.nav.collapseSidebar}
              className="max-md:hidden w-7 h-7 rounded-full flex items-center justify-center text-[#c4c4c4] hover:text-white hover:bg-white/10 transition-colors shrink-0"
            >
              {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
            </button>
          )}
        </div>

        <nav className="flex flex-col gap-0.5 min-w-0" aria-label="Navegación principal">
          {primaryItems.map((item) => {
            const Icon = item.icon;
            if (item.key === 'drive' && drive.connected) {
              return (
                <div
                  key={item.key}
                  className={`flex gap-1.5 min-w-0 ${collapsed ? 'flex-col items-center' : 'items-center'}`}
                >
                  <button
                    type="button"
                    disabled={item.disabled}
                    onClick={item.onClick}
                    title={item.label}
                    aria-current={item.active ? 'page' : undefined}
                    className={`flex items-center gap-2 px-2.5 py-2 rounded-lg text-sm font-semibold transition-colors min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                      collapsed ? 'w-full justify-center px-0' : 'flex-1'
                    } ${
                      item.active
                        ? 'text-white bg-white/[0.08]'
                        : 'text-[#c4c4c4] hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    {!collapsed && <span className="truncate">{item.label}</span>}
                  </button>
                </div>
              );
            }
            return (
              <button
                key={item.key}
                type="button"
                disabled={item.disabled}
                onClick={item.onClick}
                title={
                  item.key === 'google-sign-in'
                    ? isEs
                      ? 'Iniciar sesión con Google y sincronizar automáticamente'
                      : 'Sign in with Google and sync automatically'
                    : item.label
                }
                aria-current={item.active ? 'page' : undefined}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-sm font-semibold transition-colors min-w-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                  collapsed ? 'justify-center px-0' : ''
                } ${
                  item.className
                    ? item.className
                    : item.active
                    ? 'text-white bg-white/[0.08]'
                    : 'text-[#c4c4c4] hover:text-white hover:bg-white/[0.04]'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Personal Library Navigation & Flexible Playlists Panel */}
      <div
        className={`bg-[#060606] rounded-xl p-2.5 sm:p-3 flex-1 min-h-0 min-w-0 flex flex-col border overflow-hidden transition-colors ${
          !drive.connected && route.name === 'drive' ? 'border-[#ff6b00]/35' : 'border-white/[0.09]'
        }`}
      >

        <div className="flex flex-col gap-0.5 overflow-y-auto overflow-x-hidden overscroll-contain pr-0.5 flex-1 min-h-0 min-w-0">
          <div className="flex flex-col gap-0.5 min-w-0">
            <WindowsExplorerNav
              collapsed={collapsed}
              activeId={
                route.name === 'explorer'
                  ? (route.folder as WindowsExplorerItemId)
                  : route.name === 'library' ||
                    route.name === 'explore' ||
                    route.name === 'downloads' ||
                    route.name === 'history' ||
                    route.name === 'analyze' ||
                    route.name === 'waveform'
                  ? 'music'
                  : route.name === 'drive' && !drive.connected
                  ? 'desktop'
                  : null
              }
              activeSub={
                route.name === 'explorer'
                  ? route.sub || null
                  : route.name === 'library'
                  ? route.tab === 'artists'
                    ? route.artistName
                      ? `artist:${route.artistName}`
                      : 'by-artist'
                    : route.tab === 'albums'
                    ? 'by-album'
                    : route.tab === 'tracks'
                    ? 'liked'
                    : route.tab === 'catalog'
                    ? 'catalog'
                    : route.playlistId
                    ? `playlist:${route.playlistId}`
                    : 'playlists'
                  : route.name === 'explore'
                  ? 'by-genre'
                  : route.name === 'downloads'
                  ? 'downloads'
                  : route.name === 'history'
                  ? 'history'
                  : route.name === 'analyze'
                  ? 'dj-sets'
                  : route.name === 'waveform'
                  ? 'waveform'
                  : null
              }
              onSelect={(id, sub) => {
                if (id === 'music' && sub) {
                  if (sub === 'by-artist') {
                    handleNav(() => {
                      onResetLibrary?.();
                      navigate({ name: 'library', tab: 'artists' });
                    });
                    return;
                  }
                  if (sub === 'by-album') {
                    handleNav(() => navigate({ name: 'library', tab: 'albums' }));
                    return;
                  }
                  if (sub === 'by-genre') {
                    handleNav(() => navigate({ name: 'explore' }));
                    return;
                  }
                  if (sub === 'catalog') {
                    handleNav(() => navigate({ name: 'library', tab: 'catalog' }));
                    return;
                  }
                  if (sub === 'playlists') {
                    handleNav(() => navigate({ name: 'library', tab: 'playlists' }));
                    return;
                  }
                  if (sub === 'liked') {
                    handleNav(() => navigate({ name: 'library', tab: 'tracks' }));
                    return;
                  }
                  if (sub === 'downloads') {
                    handleNav(() => navigate({ name: 'downloads' }));
                    return;
                  }
                  if (sub === 'history') {
                    handleNav(() => navigate({ name: 'history' }));
                    return;
                  }
                  if (sub === 'dj-sets') {
                    handleNav(() => navigate({ name: 'analyze' }));
                    return;
                  }
                  if (sub === 'waveform') {
                    handleNav(() => navigate({ name: 'waveform', tool: 'viewer' }));
                    return;
                  }
                  if (sub.startsWith('artist:')) {
                    handleNav(() =>
                      navigate({
                        name: 'library',
                        tab: 'artists',
                        artistName: sub.slice('artist:'.length),
                      })
                    );
                    return;
                  }
                  if (sub.startsWith('playlist:')) {
                    handleNav(() =>
                      navigate({
                        name: 'library',
                        tab: 'playlists',
                        playlistId: sub.slice('playlist:'.length),
                      })
                    );
                    return;
                  }
                  if (sub.startsWith('cloud-playlist:')) {
                    handleNav(() => navigate({ name: 'explorer', folder: 'music', sub }));
                    return;
                  }
                }
                handleNav(() => navigate({ name: 'explorer', folder: id, sub }));
              }}
            />
          </div>

          {!collapsed && hasSidebarPlaylists && (
            <div className="mt-2 pt-2.5 border-t border-white/[0.06] flex-1 min-h-0 flex flex-col gap-2 min-w-0">
              <div className="relative px-0.5 shrink-0">
                <Search className="w-3.5 h-3.5 text-[#c4c4c4] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={playlistFilter}
                  onChange={(e) => setPlaylistFilter(e.target.value)}
                  placeholder={t.library.filterPlaceholder}
                  aria-label={t.library.filterPlaceholder}
                  className="w-full h-8 pl-8 pr-2.5 rounded-md bg-white/[0.06] text-xs text-white placeholder:text-[#a6a6a6] border border-transparent focus:border-white/20 focus:bg-white/[0.09] focus:outline-none transition-colors"
                />
              </div>
              <div className="flex flex-col gap-1 min-w-0">
                {filteredLocalPlaylists.map((pl) => {
                  const isActiveLocalPl =
                    route.name === 'library' && route.playlistId === pl.id;
                  return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() =>
                      handleNav(() =>
                        navigate({ name: 'library', tab: 'playlists', playlistId: pl.id })
                      )
                    }
                    className={`flex items-center gap-2.5 p-1.5 rounded-lg text-left transition-colors min-w-0 ${
                      isActiveLocalPl
                        ? 'bg-white/[0.09] text-white'
                        : 'hover:bg-white/[0.05] text-[#e0e0e0]'
                    }`}
                  >
                    <span
                      className={`${
                        isWide ? 'w-11 h-11' : 'w-9 h-9'
                      } rounded-sm bg-[#161616] border border-[#ff6b00]/30 flex items-center justify-center shrink-0`}
                    >
                      <ListMusic className="w-4 h-4 text-[#ff6b00]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium truncate">{pl.name}</div>
                      <div className="text-[11px] text-[#c4c4c4] truncate">
                        {isEs ? 'Local' : 'Local'} ·{' '}
                        <span className="font-mono-tabular">{pl.trackIds.length}</span>
                      </div>
                    </div>
                  </button>
                  );
                })}

                {authenticated &&
                  filteredPlaylists.map((pl) => {
                    const active = route.name === 'playlist' && route.id === pl.id;
                    const count = pl.tracks?.total ?? pl.items?.total ?? 0;
                    return (
                      <button
                        key={pl.id}
                        type="button"
                        onClick={() => handleNav(() => navigate({ name: 'playlist', id: pl.id }))}
                        className={`flex items-center gap-2.5 p-1.5 rounded-lg text-left transition-colors min-w-0 ${
                          active ? 'bg-white/[0.09] text-white' : 'hover:bg-white/[0.05] text-[#e0e0e0]'
                        }`}
                      >
                        <CoverArt
                          images={pl.images}
                          alt={pl.name}
                          kind="playlist"
                          className={isWide ? 'w-11 h-11 shrink-0' : 'w-9 h-9 shrink-0'}
                          rounded="sm"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium truncate">{pl.name}</div>
                          <div className="text-[11px] text-[#c4c4c4] truncate">
                            {pl.owner?.display_name || 'Playlist'} ·{' '}
                            <span className="font-mono-tabular">{count}</span>
                          </div>
                        </div>
                      </button>
                    );
                  })}

                {filteredLocalPlaylists.length === 0 &&
                  (!authenticated || filteredPlaylists.length === 0) && (
                    <p className="text-xs text-[#a6a6a6] px-2 py-3 text-center">
                      {t.search.noResults}
                    </p>
                  )}
              </div>
            </div>
          )}
        </div>

        <LivePlaybackRadar variant="sidebar" />

        {/* DJ Tools & App Options Footer */}
        <div className="mt-2 pt-2 border-t border-white/[0.06] shrink-0 flex flex-col gap-1 min-w-0">
          <div
            className={`grid gap-1 ${collapsed ? 'grid-cols-1' : 'grid-cols-3'}`}
            aria-label={isEs ? 'Controles DJ' : 'DJ tools'}
          >
            <button
              type="button"
              onClick={() => handleNav(() => setEqPanelOpen(!eqPanelOpen))}
              title={isEs ? 'Ecualizador' : 'Equalizer'}
              aria-label={isEs ? 'Abrir ecualizador' : 'Open equalizer'}
              aria-pressed={eqPanelOpen}
              className={`h-8 rounded-lg flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                eqPanelOpen
                  ? 'bg-[#ff6b00] text-black'
                  : 'bg-white/[0.05] text-[#c4c4c4] hover:text-white hover:bg-white/[0.1]'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
              {!collapsed && <span className="truncate">EQ</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNav(() => setPartyModeOpen(!partyModeOpen))}
              title={isEs ? 'Modo fiesta' : 'Party mode'}
              aria-label={isEs ? 'Abrir modo fiesta' : 'Open party mode'}
              aria-pressed={partyModeOpen}
              className={`h-8 rounded-lg flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                partyModeOpen
                  ? 'bg-[#ff6b00] text-black'
                  : 'bg-white/[0.05] text-[#c4c4c4] hover:text-white hover:bg-white/[0.1]'
              }`}
            >
              <Maximize2 className="w-3.5 h-3.5 shrink-0" />
              {!collapsed && <span className="truncate">{isEs ? 'Fiesta' : 'Party'}</span>}
            </button>

            <button
              type="button"
              onClick={() => handleNav(() => setQueuePanelOpen(!queuePanelOpen))}
              title={isEs ? 'Cola y Sonando ahora' : 'Queue & Now Playing'}
              aria-label={isEs ? 'Abrir cola' : 'Open queue'}
              aria-pressed={queuePanelOpen}
              className={`h-8 rounded-lg flex items-center justify-center gap-1 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                queuePanelOpen
                  ? 'bg-[#ff6b00] text-black'
                  : 'bg-white/[0.05] text-[#c4c4c4] hover:text-white hover:bg-white/[0.1]'
              }`}
            >
              <PanelRight className="w-3.5 h-3.5 shrink-0" />
              {!collapsed && <span className="truncate">{isEs ? 'Cola' : 'Queue'}</span>}
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => handleNav(() => navigate({ name: 'admin' }))}
              title={t.nav.admin}
              aria-current={isRouteActive((r) => r.name === 'admin') ? 'page' : undefined}
              className={`w-full flex items-center gap-2.5 px-2.5 py-1.5 rounded-lg text-[13px] font-medium transition-colors min-w-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#ff6b00] ${
                collapsed ? 'justify-center px-0' : ''
              } ${
                isRouteActive((r) => r.name === 'admin')
                  ? 'text-white bg-white/[0.08]'
                  : 'text-[#c4c4c4] hover:text-white hover:bg-white/[0.04]'
              }`}
            >
              <ShieldCheck
                className={`w-4 h-4 shrink-0 ${
                  isRouteActive((r) => r.name === 'admin') ? 'text-[#ff6b00]' : ''
                }`}
              />
              {!collapsed && <span className="truncate">{t.nav.admin}</span>}
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  if (mobileOpen) {
    return (
      <div className="fixed inset-0 z-50 md:hidden flex">
        <div
          className="fixed inset-0 bg-black/75 backdrop-blur-sm"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
        <div className="relative z-10 h-full p-2 bg-black">{asideContent}</div>
      </div>
    );
  }

  return asideContent;
};
