import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  CalendarDays,
  CheckSquare,
  FileText,
  Loader2,
  LogOut,
  Mail,
  MessageSquare,
} from 'lucide-react';
import { auth } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { onDrivePanelEvent } from '../services/drivePanelEvents';
import { type WorkspaceTab } from '../services/workspaceConfig';
import {
  clearWorkspaceAccessToken,
  getWorkspaceTokenStatus,
  signInWorkspaceWithGoogle,
  signOutWorkspace,
} from '../services/workspaceService';
import { CalendarPanel } from '../components/workspace/CalendarPanel';
import { ChatPanel } from '../components/workspace/ChatPanel';
import { DocsPickerPanel } from '../components/workspace/DocsPickerPanel';
import { GmailPanel } from '../components/workspace/GmailPanel';
import { TasksPanel } from '../components/workspace/TasksPanel';
import { WorkspaceConnectCard } from '../components/workspace/WorkspaceConnectCard';

interface WorkspacePageProps {
  initialTab?: WorkspaceTab;
}

export const WorkspacePage: React.FC<WorkspacePageProps> = ({ initialTab = 'gmail' }) => {
  const { prefs, navigate } = useAuth();
  const isEs = prefs.language === 'es';

  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialTab);
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [tokenConnected, setTokenConnected] = useState(false);
  const [hasFullScopes, setHasFullScopes] = useState(false);
  const [expiredReason, setExpiredReason] = useState<'disconnected' | 'expired' | 'upgrade_scopes'>('disconnected');
  const [connecting, setConnecting] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  const syncTokenState = useCallback(() => {
    const status = getWorkspaceTokenStatus();
    setTokenConnected(status.connected);
    setHasFullScopes(status.hasFullWorkspaceScopes);
    if (status.connected && !status.hasFullWorkspaceScopes) {
      setExpiredReason('upgrade_scopes');
    }
  }, []);

  useEffect(() => {
    const unsubAuth = onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) {
        clearWorkspaceAccessToken();
        setUserEmail(null);
        setTokenConnected(false);
        setHasFullScopes(false);
        setExpiredReason('disconnected');
      } else {
        setUserEmail(fbUser.email ?? null);
        syncTokenState();
      }
      setIsCheckingAuth(false);
    });

    const unsubExpired = onDrivePanelEvent('auth_expired', ({ message }) => {
      setTokenConnected(false);
      setHasFullScopes(false);
      setExpiredReason('expired');
      if (message) setAuthError(message);
    });

    const unsubSignedOut = onDrivePanelEvent('auth_signed_out', () => {
      setTokenConnected(false);
      setHasFullScopes(false);
      setExpiredReason('disconnected');
    });

    const unsubReconnected = onDrivePanelEvent('auth_reconnected', ({ email }) => {
      if (email) setUserEmail(email);
      syncTokenState();
    });

    return () => {
      unsubAuth();
      unsubExpired();
      unsubSignedOut();
      unsubReconnected();
    };
  }, [syncTokenState]);

  const handleConnect = async () => {
    setConnecting(true);
    setAuthError(null);
    try {
      const result = await signInWorkspaceWithGoogle({
        forceConsent: expiredReason === 'upgrade_scopes' || expiredReason === 'expired',
      });
      setUserEmail(result.email || null);
      setTokenConnected(true);
      setHasFullScopes(true);
      setExpiredReason('disconnected');
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : isEs ? 'Error al conectar con Google.' : 'Failed to connect with Google.';
      setAuthError(msg);
    } finally {
      setConnecting(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutWorkspace();
      setAuthError(null);
      setExpiredReason('disconnected');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  };

  const handleTabAuthError = useCallback((message: string) => {
    clearWorkspaceAccessToken();
    setTokenConnected(false);
    setHasFullScopes(false);
    setExpiredReason('expired');
    setAuthError(message);
  }, []);

  const handleSelectTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    navigate({ name: 'workspace', tab });
  };

  if (isCheckingAuth) {
    return (
      <div className="flex min-h-[420px] items-center justify-center p-6">
        <Loader2 className="h-6 w-6 animate-spin text-[#ff6b00]" />
      </div>
    );
  }

  if (!tokenConnected || !hasFullScopes) {
    return (
      <WorkspaceConnectCard
        isEs={isEs}
        reason={expiredReason}
        connecting={connecting}
        errorMessage={authError}
        onConnect={() => void handleConnect()}
      />
    );
  }

  const tabs: Array<{ id: WorkspaceTab; label: string; icon: React.FC<{ className?: string }> }> = [
    { id: 'gmail', label: 'Gmail', icon: Mail },
    { id: 'docs', label: isEs ? 'Docs y Picker' : 'Docs & Picker', icon: FileText },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
    { id: 'calendar', label: 'Calendar', icon: CalendarDays },
    { id: 'tasks', label: 'Tasks', icon: CheckSquare },
  ];

  return (
    <div className="mx-auto flex w-full max-w-7xl flex-col gap-5 p-4 sm:p-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 pb-4">
        <div className="min-w-0">
          <h1 className="text-xl font-bold tracking-tight text-white sm:text-2xl">
            Google Workspace
          </h1>
          {userEmail && (
            <p className="mt-0.5 truncate text-xs text-white/55">{userEmail}</p>
          )}
        </div>

        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-white/15 bg-white/[0.04] px-3.5 py-2 text-xs font-semibold text-white/85 hover:bg-white/[0.08]"
        >
          <LogOut className="h-3.5 w-3.5" />
          {isEs ? 'Desconectar' : 'Sign out'}
        </button>
      </header>

      <nav
        aria-label={isEs ? 'Servicios de Google Workspace' : 'Google Workspace services'}
        className="flex flex-wrap items-center gap-1.5 border-b border-white/[0.07] pb-3"
      >
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => handleSelectTab(tab.id)}
              aria-current={active ? 'page' : undefined}
              className={`inline-flex items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors ${
                active
                  ? 'bg-[#ff6b00] text-black'
                  : 'border border-white/10 bg-white/[0.03] text-white/75 hover:bg-white/[0.08] hover:text-white'
              }`}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </nav>

      <section className="min-w-0">
        {activeTab === 'gmail' && (
          <GmailPanel isEs={isEs} onAuthError={handleTabAuthError} />
        )}
        {activeTab === 'docs' && (
          <DocsPickerPanel isEs={isEs} onAuthError={handleTabAuthError} />
        )}
        {activeTab === 'chat' && (
          <ChatPanel isEs={isEs} onAuthError={handleTabAuthError} />
        )}
        {activeTab === 'calendar' && (
          <CalendarPanel isEs={isEs} onAuthError={handleTabAuthError} />
        )}
        {activeTab === 'tasks' && (
          <TasksPanel isEs={isEs} onAuthError={handleTabAuthError} />
        )}
      </section>
    </div>
  );
};
