import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AccessGate } from './components/AccessGate';
import { CanvasViewerModal } from './components/CanvasViewerModal';
import { CreatePlaylistModal } from './components/CreatePlaylistModal';
import { EqualizerModal } from './components/EqualizerModal';
import { FloatingPad } from './components/FloatingPad';
import { PartyModeModal } from './components/PartyModeModal';
import { QueuePanel } from './components/QueuePanel';
import { Sidebar } from './components/Sidebar';
import { ToastContainer } from './components/ToastContainer';
import { TopBar, type DriveStudioView } from './components/TopBar';
import { AuthProvider, useAuth } from './context/AuthContext';
import { CloudSyncProvider } from './context/CloudSyncContext';
import { GoogleDriveProvider } from './context/GoogleDriveContext';
import { PlayerProvider } from './context/PlayerContext';
import { AdminPage } from './pages/AdminPage';
import { AlbumPage } from './pages/AlbumPage';
import { AnalyzePage } from './pages/AnalyzePage';
import { ArtistPage } from './pages/ArtistPage';
import { DownloadsPage } from './pages/DownloadsPage';
import { ExplorePage } from './pages/ExplorePage';
import { ExplorerSectionPage } from './pages/ExplorerSectionPage';
import { GoogleDrivePage } from './pages/GoogleDrivePage';
import { HistoryPage } from './pages/HistoryPage';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { PlaylistPage } from './pages/PlaylistPage';
import { ProfilePage } from './pages/ProfilePage';
import { SearchPage } from './pages/SearchPage';
import { SettingsPage } from './pages/SettingsPage';
import { WaveformViewerPage } from './pages/WaveformViewerPage';
import { WorkspacePage } from './pages/WorkspacePage';
import type { SpotifyTrack } from './types/spotify';

const MIN_SIDEBAR_WIDTH = 200;
const MAX_SIDEBAR_WIDTH = 420;
const DEFAULT_SIDEBAR_WIDTH = 260;
const COLLAPSE_THRESHOLD = 140;

const AppShell: React.FC = () => {
  const { route, prefs, updatePrefs } = useAuth();
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const liveWidthRef = useRef<number>(prefs.sidebarWidth || DEFAULT_SIDEBAR_WIDTH);
  const dragCollapsedRef = useRef<boolean>(prefs.sidebarCollapsed);

  const [playlistModalOpen, setPlaylistModalOpen] = useState(false);
  const [modalInitialTrack, setModalInitialTrack] = useState<SpotifyTrack | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isResizing, setIsResizing] = useState(false);
  const [libraryResetKey, setLibraryResetKey] = useState(0);
  const [driveStudioView, setDriveStudioView] = useState<DriveStudioView>('vault');
  const [automixMode, setAutomixMode] = useState(false);
  const [canvasOpen, setCanvasOpen] = useState(false);
  const [canvasDetached, setCanvasDetached] = useState(false);

  const handleOpenCanvas = useCallback((detached = false) => {
    setCanvasDetached(detached);
    setCanvasOpen(true);
  }, []);

  const handleCloseCanvas = useCallback(() => {
    setCanvasOpen(false);
  }, []);

  const handleToggleCanvasDetached = useCallback(() => {
    setCanvasDetached((prev) => !prev);
  }, []);

  useEffect(() => {
    if (route.name !== 'library' && automixMode) {
      setAutomixMode(false);
    }
  }, [automixMode, route.name]);

  const getMaxAllowedWidth = useCallback(() => {
    const containerWidth = workspaceRef.current?.clientWidth || window.innerWidth;
    return Math.max(MIN_SIDEBAR_WIDTH, Math.min(MAX_SIDEBAR_WIDTH, Math.floor(containerWidth * 0.42)));
  }, []);

  // Sync CSS variable with saved preference and clamp gracefully on viewport resize
  useEffect(() => {
    const applyWidth = () => {
      const clamped = Math.max(
        MIN_SIDEBAR_WIDTH,
        Math.min(getMaxAllowedWidth(), prefs.sidebarWidth || DEFAULT_SIDEBAR_WIDTH)
      );
      liveWidthRef.current = clamped;
      document.documentElement.style.setProperty('--sidebar-width', `${clamped}px`);
    };
    applyWidth();
    window.addEventListener('resize', applyWidth);
    return () => window.removeEventListener('resize', applyWidth);
  }, [getMaxAllowedWidth, prefs.sidebarWidth]);

  useEffect(() => {
    dragCollapsedRef.current = prefs.sidebarCollapsed;
  }, [prefs.sidebarCollapsed]);

  const handleResizePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const containerLeft = workspaceRef.current?.getBoundingClientRect().left ?? 0;
    const maxW = getMaxAllowedWidth();
    setIsResizing(true);
    document.body.classList.add('select-none', 'cursor-col-resize');

    const onPointerMove = (ev: PointerEvent) => {
      const rawWidth = ev.clientX - containerLeft - 8;
      if (rawWidth < COLLAPSE_THRESHOLD) {
        if (!dragCollapsedRef.current) {
          dragCollapsedRef.current = true;
          updatePrefs({ sidebarCollapsed: true });
        }
        return;
      }

      if (dragCollapsedRef.current) {
        dragCollapsedRef.current = false;
        updatePrefs({ sidebarCollapsed: false });
      }

      const nextWidth = Math.max(MIN_SIDEBAR_WIDTH, Math.min(maxW, Math.round(rawWidth)));
      liveWidthRef.current = nextWidth;
      document.documentElement.style.setProperty('--sidebar-width', `${nextWidth}px`);
    };

    const onPointerUp = () => {
      setIsResizing(false);
      document.body.classList.remove('select-none', 'cursor-col-resize');
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      if (!dragCollapsedRef.current) {
        updatePrefs({ sidebarWidth: liveWidthRef.current, sidebarCollapsed: false });
      }
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
  };

  const handleResizeKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const maxW = getMaxAllowedWidth();
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      if (prefs.sidebarCollapsed) return;
      const next = (prefs.sidebarWidth || DEFAULT_SIDEBAR_WIDTH) - 20;
      if (next < MIN_SIDEBAR_WIDTH) {
        updatePrefs({ sidebarCollapsed: true });
      } else {
        updatePrefs({ sidebarWidth: next });
      }
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      if (prefs.sidebarCollapsed) {
        updatePrefs({ sidebarCollapsed: false, sidebarWidth: MIN_SIDEBAR_WIDTH });
      } else {
        updatePrefs({ sidebarWidth: Math.min(maxW, (prefs.sidebarWidth || DEFAULT_SIDEBAR_WIDTH) + 20) });
      }
    } else if (e.key === 'Home') {
      e.preventDefault();
      updatePrefs({ sidebarCollapsed: true });
    } else if (e.key === 'End') {
      e.preventDefault();
      updatePrefs({ sidebarCollapsed: false, sidebarWidth: maxW });
    }
  };

  const openCreatePlaylist = (track?: SpotifyTrack) => {
    setModalInitialTrack(track || null);
    setPlaylistModalOpen(true);
  };

  const renderPage = () => {
    switch (route.name) {
      case 'home':
        return (
          <HomePage
            onOpenCreateWithTrack={openCreatePlaylist}
            searchInputRef={searchInputRef}
            onOpenMobileMenu={() => setMobileMenuOpen(true)}
          />
        );
      case 'search':
        return (
          <SearchPage
            query={route.query || ''}
            filter={route.filter}
            onOpenCreateWithTrack={openCreatePlaylist}
          />
        );
      case 'explore':
        return (
          <ExplorePage
            initialGenre={route.genre}
            onOpenCreateWithTrack={openCreatePlaylist}
          />
        );
      case 'library':
        return (
          <LibraryPage
            initialTab={route.tab}
            initialPlaylistId={route.playlistId}
            initialArtistName={route.artistName}
            resetKey={libraryResetKey}
            onOpenCreatePlaylist={openCreatePlaylist}
            onAutomixModeChange={setAutomixMode}
          />
        );
      case 'analyze':
        return (
          <AnalyzePage
            key={`${route.trackId || ''}:${route.compareId || ''}`}
            initialTrackId={route.trackId}
            initialCompareId={route.compareId}
          />
        );
      case 'waveform':
        return <WaveformViewerPage initialTool={route.tool} />;
      case 'history':
        return <HistoryPage onOpenCreateWithTrack={openCreatePlaylist} />;
      case 'downloads':
        return <DownloadsPage />;
      case 'artist':
        return <ArtistPage artistId={route.id} onOpenCreateWithTrack={openCreatePlaylist} />;
      case 'album':
        return <AlbumPage albumId={route.id} onOpenCreateWithTrack={openCreatePlaylist} />;
      case 'playlist':
        return <PlaylistPage playlistId={route.id} onOpenCreateWithTrack={openCreatePlaylist} />;
      case 'profile':
        return <ProfilePage />;
      case 'settings':
        return <SettingsPage />;
      case 'drive':
        return <GoogleDrivePage studioView={driveStudioView} />;
      case 'workspace':
        return <WorkspacePage initialTab={route.tab} />;
      case 'explorer':
        return <ExplorerSectionPage folder={route.folder} sub={route.sub} />;
      case 'admin':
        return <AdminPage />;
      default:
        return <GoogleDrivePage studioView={driveStudioView} />;
    }
  };

  return (
    <div className="h-screen w-screen overflow-hidden bg-black text-white flex flex-col">
      <div
        ref={workspaceRef}
        className="flex-1 min-h-0 min-w-0 flex gap-0 p-2 max-md:gap-0 max-sm:p-0 overflow-hidden"
      >
        <Sidebar
          onOpenCreatePlaylist={() => openCreatePlaylist()}
          onFocusSearch={() => searchInputRef.current?.focus()}
          onResetLibrary={() => setLibraryResetKey((k) => k + 1)}
          mobileOpen={mobileMenuOpen}
          onCloseMobile={() => setMobileMenuOpen(false)}
          isResizing={isResizing}
        />

        {/* Flexible Spotify-style draggable split handle */}
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Redimensionar barra lateral"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={prefs.sidebarCollapsed ? 72 : prefs.sidebarWidth}
          tabIndex={0}
          onPointerDown={handleResizePointerDown}
          onDoubleClick={() =>
            updatePrefs({ sidebarCollapsed: false, sidebarWidth: DEFAULT_SIDEBAR_WIDTH })
          }
          onKeyDown={handleResizeKeyDown}
          title={
            prefs.language === 'es'
              ? 'Arrastra para redimensionar (doble clic para restablecer)'
              : 'Drag to resize (double-click to reset)'
          }
          className="max-md:hidden w-2 shrink-0 flex items-center justify-center cursor-col-resize group focus-visible:outline-none touch-none"
        >
          <span
            className={`w-[2px] h-full rounded-full transition-colors duration-150 ${
              isResizing
                ? 'bg-[#ff6b00]'
                : 'bg-transparent group-hover:bg-white/30 group-focus-visible:bg-[#ff6b00]'
            }`}
          />
        </div>

        <main className="flex-1 min-w-0 min-h-0 bg-[#060606] rounded-none border-0 flex flex-col overflow-hidden">
          {!automixMode && route.name !== 'home' && route.name !== 'explorer' && (
            <TopBar
              searchInputRef={searchInputRef}
              onOpenMobileMenu={() => setMobileMenuOpen(true)}
              driveStudioView={driveStudioView}
              onChangeDriveStudioView={setDriveStudioView}
            />
          )}
          <div
            className={`flex-1 min-w-0 w-full ${
              route.name === 'home'
                ? 'p-0 overflow-hidden overscroll-none'
                : route.name === 'explorer' ||
                  route.name === 'downloads' ||
                  route.name === 'drive' ||
                  route.name === 'workspace' ||
                  route.name === 'waveform' ||
                  (route.name === 'library' && automixMode)
                ? 'p-0 overflow-y-auto overflow-x-hidden'
                : 'p-6 max-sm:p-4 overflow-y-auto overflow-x-hidden'
            }`}
          >
            {renderPage()}
          </div>
        </main>

        <QueuePanel onOpenCanvas={handleOpenCanvas} />
      </div>

      <CreatePlaylistModal
        open={playlistModalOpen}
        initialTrack={modalInitialTrack}
        onClose={() => {
          setPlaylistModalOpen(false);
          setModalInitialTrack(null);
        }}
      />

      <CanvasViewerModal
        open={canvasOpen}
        detached={canvasDetached}
        onToggleDetached={handleToggleCanvasDetached}
        onClose={handleCloseCanvas}
      />

      <EqualizerModal />
      <PartyModeModal />
      <FloatingPad />

      <ToastContainer />
    </div>
  );
};

export default function App() {
  return (
    <AuthProvider>
      <CloudSyncProvider>
        <PlayerProvider>
          <GoogleDriveProvider>
            <AccessGate>
              <AppShell />
            </AccessGate>
          </GoogleDriveProvider>
        </PlayerProvider>
      </CloudSyncProvider>
    </AuthProvider>
  );
}
