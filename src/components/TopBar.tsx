import React, { useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LogOut, Menu, Search, Settings, User as UserIcon, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { CloudBackupStatusWidget } from './CloudBackupStatusWidget';
import { CoverArt } from './CoverArt';

export type DriveStudioView = 'vault' | 'sync' | 'queue' | 'classic';

interface TopBarProps {
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  onOpenMobileMenu?: () => void;
  driveStudioView?: DriveStudioView;
  onChangeDriveStudioView?: (view: DriveStudioView) => void;
}

interface GlobalSearchFormProps {
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  className?: string;
  inputClassName?: string;
  navigateOnFocus?: boolean;
}

export const GlobalSearchForm: React.FC<GlobalSearchFormProps> = ({
  searchInputRef,
  className = 'relative flex-1 max-w-md min-w-[160px]',
  inputClassName = 'w-full h-10 pl-10 pr-9 rounded-full bg-[#161616] text-sm text-white placeholder:text-[#c4c4c4] border border-transparent focus:border-white/25 focus:bg-[#1c1c1c] focus:outline-none transition-colors',
  navigateOnFocus = true,
}) => {
  const { t, route, navigate } = useAuth();
  const [query, setQuery] = useState(route.name === 'search' ? route.query || '' : '');
  const debounceRef = useRef<number | null>(null);
  const routeSearchQuery = route.name === 'search' ? route.query || '' : null;

  useEffect(() => {
    if (routeSearchQuery !== null) {
      setQuery(routeSearchQuery);
    }
  }, [routeSearchQuery]);

  useEffect(() => {
    return () => {
      if (debounceRef.current) window.clearTimeout(debounceRef.current);
    };
  }, []);

  const handleSearchChange = (value: string) => {
    setQuery(value);
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    if (!navigateOnFocus && !value.trim() && route.name !== 'search') return;
    debounceRef.current = window.setTimeout(() => {
      navigate({ name: 'search', query: value, filter: route.name === 'search' ? route.filter : 'all' });
    }, 320);
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (debounceRef.current) window.clearTimeout(debounceRef.current);
    navigate({ name: 'search', query, filter: route.name === 'search' ? route.filter : 'all' });
  };

  return (
    <form onSubmit={handleSearchSubmit} className={className}>
      <Search className="w-4 h-4 text-[#c4c4c4] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        ref={searchInputRef}
        type="search"
        value={query}
        onChange={(e) => handleSearchChange(e.target.value)}
        onFocus={() => {
          if (navigateOnFocus && route.name !== 'search') {
            navigate({ name: 'search', query });
          }
        }}
        placeholder={t.topbar.searchPlaceholder}
        aria-label={t.topbar.searchPlaceholder}
        className={inputClassName}
      />
      {query && (
        <button
          type="button"
          onClick={() => handleSearchChange('')}
          aria-label="Limpiar búsqueda"
          className="absolute right-3 top-1/2 -translate-y-1/2 text-[#c4c4c4] hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </form>
  );
};

const CONTROLS_POS_KEY = 'drck_home_controls_pos_v1';

interface ControlOffsets {
  nav: { x: number; y: number };
  account: { x: number; y: number };
}

function loadControlOffsets(): ControlOffsets {
  const fallback: ControlOffsets = { nav: { x: 0, y: 0 }, account: { x: 0, y: 0 } };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(CONTROLS_POS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<ControlOffsets>;
    const clampAxis = (v: unknown) => {
      const n = Number(v);
      return Number.isFinite(n) ? Math.max(-1600, Math.min(1600, Math.round(n))) : 0;
    };
    return {
      nav: { x: clampAxis(parsed.nav?.x), y: clampAxis(parsed.nav?.y) },
      account: { x: clampAxis(parsed.account?.x), y: clampAxis(parsed.account?.y) },
    };
  } catch {
    return fallback;
  }
}

function saveControlOffsets(offsets: ControlOffsets): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CONTROLS_POS_KEY, JSON.stringify(offsets));
  } catch {
    // ignore storage quota errors
  }
}

const DraggableControlGroup: React.FC<{
  enabled: boolean;
  locked?: boolean;
  offset: { x: number; y: number };
  onCommit: (next: { x: number; y: number }) => void;
  className: string;
  children: React.ReactNode;
}> = ({ enabled, locked = false, offset, onCommit, className, children }) => {
  const [live, setLive] = useState<{ x: number; y: number } | null>(null);
  const justDraggedRef = useRef(false);
  const dragRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  if (!enabled) {
    return <div className={className}>{children}</div>;
  }

  const current = live ?? offset;

  if (locked) {
    return (
      <div
        className={`${className} relative z-30`}
        style={{ transform: `translate3d(${offset.x}px, ${offset.y}px, 0)` }}
      >
        {children}
      </div>
    );
  }

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    justDraggedRef.current = false;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: current.x,
      origY: current.y,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state) return;
    const dx = e.clientX - state.startX;
    const dy = e.clientY - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 5) return;
    state.moved = true;
    setLive({ x: Math.round(state.origX + dx), y: Math.round(state.origY + dy) });
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const state = dragRef.current;
    if (!state) return;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (state.moved) {
      justDraggedRef.current = true;
      window.setTimeout(() => {
        justDraggedRef.current = false;
      }, 0);
      const next = {
        x: Math.round(state.origX + (e.clientX - state.startX)),
        y: Math.round(state.origY + (e.clientY - state.startY)),
      };
      setLive(null);
      onCommit(next);
    }
  };

  const handleClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
    if (justDraggedRef.current) {
      justDraggedRef.current = false;
      e.preventDefault();
      e.stopPropagation();
    }
  };

  return (
    <div
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onClickCapture={handleClickCapture}
      onDoubleClick={() => onCommit({ x: 0, y: 0 })}
      title="Arrastra para mover (doble clic para restablecer)"
      className={`${className} relative z-30 cursor-grab active:cursor-grabbing touch-none select-none`}
      style={{ transform: `translate3d(${current.x}px, ${current.y}px, 0)` }}
    >
      {children}
    </div>
  );
};

export const TopBarControls: React.FC<{
  onOpenMobileMenu?: () => void;
  showSearch?: boolean;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  draggableGroups?: boolean;
  locked?: boolean;
  className?: string;
}> = ({
  onOpenMobileMenu,
  showSearch = false,
  searchInputRef,
  draggableGroups = false,
  locked = false,
  className = 'flex items-center justify-between gap-3 w-full',
}) => {
  const {
    authenticated,
    user,
    t,
    route,
    canGoBack,
    canGoForward,
    navigate,
    goBack,
    goForward,
    disconnectSpotify,
  } = useAuth();
  const [offsets, setOffsets] = useState<ControlOffsets>(() => loadControlOffsets());

  const updateOffset = (key: keyof ControlOffsets, next: { x: number; y: number }) => {
    setOffsets((prev) => {
      const updated = { ...prev, [key]: next };
      saveControlOffsets(updated);
      return updated;
    });
  };

  return (
    <div className={className}>
      {/* Left: Mobile Menu + History Navigation + optional Search */}
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        {onOpenMobileMenu && (
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Abrir menú de navegación"
            className="md:hidden w-9 h-9 rounded-full bg-[#161616] text-white flex items-center justify-center hover:bg-[#242424] transition-colors shrink-0"
          >
            <Menu className="w-4 h-4" />
          </button>
        )}
        <DraggableControlGroup
          enabled={draggableGroups}
          locked={locked}
          offset={offsets.nav}
          onCommit={(next) => updateOffset('nav', next)}
          className="flex items-center gap-1.5 shrink-0 max-sm:hidden"
        >
          <button
            type="button"
            onClick={goBack}
            disabled={!canGoBack}
            title={t.topbar.back}
            aria-label={t.topbar.back}
            className="w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center transition-colors hover:bg-black disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={goForward}
            disabled={!canGoForward}
            title={t.topbar.forward}
            aria-label={t.topbar.forward}
            className="w-8 h-8 rounded-full bg-black/60 text-white flex items-center justify-center transition-colors hover:bg-black disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </DraggableControlGroup>

        {showSearch && <GlobalSearchForm searchInputRef={searchInputRef} />}
      </div>

      {/* Right: Cloud Backup Status Monitor + Drive home Settings/Profile/Disconnect */}
      <div className="flex items-center gap-2 shrink-0">
        <CloudBackupStatusWidget />
        {route.name === 'drive' && (
      <DraggableControlGroup
        enabled={draggableGroups}
        locked={locked}
        offset={offsets.account}
        onCommit={(next) => updateOffset('account', next)}
        className="flex items-center gap-2.5 shrink-0"
      >
        <button
          type="button"
          onClick={() => navigate({ name: 'settings' })}
          title={t.topbar.settings}
          aria-label={t.topbar.settings}
          className="w-9 h-9 rounded-full flex items-center justify-center transition-colors bg-[#161616] text-[#e0e0e0] hover:bg-[#242424] hover:text-white"
        >
          <Settings className="w-4 h-4" />
        </button>

        {authenticated && user ? (
          <>
            <button
              type="button"
              onClick={() => navigate({ name: 'profile' })}
              title={user.display_name ? `${user.display_name} · Conectado` : 'Conectado'}
              className="flex items-center gap-2 h-9 pl-1.5 pr-3 rounded-full text-xs font-semibold transition-colors whitespace-nowrap shrink-0 bg-[#161616] text-white hover:bg-[#242424]"
            >
              <CoverArt images={user.images} alt={user.display_name || user.id} kind="user" className="w-6 h-6" rounded="full" />
              <span className="max-w-[120px] truncate max-sm:hidden">{user.display_name || user.id}</span>
              <span
                className="w-2 h-2 rounded-full bg-[#ff6b00] shrink-0"
                aria-label="Conectado con Google"
              />
            </button>

            <button
              type="button"
              onClick={disconnectSpotify}
              title={t.topbar.disconnect}
              className="h-9 px-3.5 rounded-full border border-white/20 text-xs font-semibold text-white hover:border-white/50 hover:bg-white/10 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="max-sm:hidden">{t.topbar.disconnect}</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => navigate({ name: 'profile' })}
            title={t.topbar.profile}
            aria-label={t.topbar.profile}
            className="h-9 px-3.5 max-sm:w-9 max-sm:px-0 rounded-full border border-white/20 text-xs font-semibold text-white hover:border-white/40 hover:bg-white/10 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <UserIcon className="w-3.5 h-3.5 shrink-0" />
            <span className="max-sm:hidden">{t.topbar.profile}</span>
          </button>
        )}
      </DraggableControlGroup>
        )}
      </div>
    </div>
  );
};

export const TopBar: React.FC<TopBarProps> = ({
  searchInputRef,
  onOpenMobileMenu,
}) => {
  const { route } = useAuth();

  return (
    <header className="sticky top-0 z-20 flex items-center justify-between gap-3 px-6 py-3.5 bg-[#060606]/95 backdrop-blur-md border-b border-white/[0.08] max-sm:px-3 max-sm:py-2.5">
      <TopBarControls
        onOpenMobileMenu={onOpenMobileMenu}
        showSearch={route.name !== 'home'}
        searchInputRef={searchInputRef}
      />
    </header>
  );
};
