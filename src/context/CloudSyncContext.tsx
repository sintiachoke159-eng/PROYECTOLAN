import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  getRedirectResult,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
  type UserCredential,
} from 'firebase/auth';
import { auth, googleProvider } from '../firebase';
import { DRIVE_SCOPE } from '../services/driveSyncEngine';
import { emitDrivePanelEvent } from '../services/drivePanelEvents';
import {
  clearInMemoryDriveAccessToken,
  getInMemoryDriveAccessToken,
  setInMemoryDriveAccessToken,
} from '../services/googleDriveService';
import {
  DEFAULT_ACCESS_CONFIG,
  checkUserAccessStatus,
  fetchAccessConfig,
  isAdminEmail,
  isAllowedEmail,
  type AccessConfig,
} from '../services/accessService';
import {
  ensureCloudUserProfile,
  loadCloudLibrarySnapshot,
  resetCloudProfileCache,
  type CloudLibrarySnapshot,
} from '../services/cloudSyncService';
import {
  classifyGoogleAuthError,
  computeRetryDelayMs,
  isRetryableSyncError,
  MAX_AUTO_RETRIES,
  type ClassifiedGoogleAuthError,
  type CloudSyncState,
} from '../services/cloudSyncStatus';
import { useAuth } from './AuthContext';

export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function createGoogleAuthProviderWithDrive(loginHint?: string): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  provider.addScope(DRIVE_SCOPE);
  provider.setCustomParameters({
    prompt: 'select_account',
    include_granted_scopes: 'true',
    ...(loginHint ? { login_hint: loginHint } : {}),
  });
  return provider;
}

export type AccessDeniedReason = 'locked' | 'blocked' | 'not_allowlisted' | null;

interface CloudSyncContextValue {
  authReady: boolean;
  cloudUser: User | null;
  cloudSyncing: boolean;
  syncStatus: CloudSyncState;
  retryCount: number;
  nextRetryAt: string | null;
  lastRetryError: string | null;
  isOnline: boolean;
  lastSyncedAt: string | null;
  lastSnapshot: CloudLibrarySnapshot | null;
  cloudError: string | null;
  authErrorInfo: ClassifiedGoogleAuthError | null;
  isAdmin: boolean;
  accessConfig: AccessConfig;
  accessLoading: boolean;
  accessDeniedReason: AccessDeniedReason;
  refreshAccessConfig: () => Promise<void>;
  signInCloud: (opts?: { withDrive?: boolean }) => Promise<void>;
  signInCloudRedirect: () => Promise<void>;
  signOutCloud: () => Promise<void>;
  pullCloudSnapshot: (opts?: { silent?: boolean }) => Promise<CloudLibrarySnapshot | null>;
  triggerSyncNow: () => Promise<void>;
  markSyncedNow: () => void;
  setCloudErrorMessage: (message: string | null) => void;
}

const CloudSyncContext = createContext<CloudSyncContextValue | null>(null);

export const CloudSyncProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { notify, prefs } = useAuth();
  const [authReady, setAuthReady] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [syncStatus, setSyncStatus] = useState<CloudSyncState>(() =>
    typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'idle'
  );
  const [retryCount, setRetryCount] = useState(0);
  const [nextRetryAt, setNextRetryAt] = useState<string | null>(null);
  const [lastRetryError, setLastRetryError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine !== false : true
  );
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [lastSnapshot, setLastSnapshot] = useState<CloudLibrarySnapshot | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [authErrorInfo, setAuthErrorInfo] = useState<ClassifiedGoogleAuthError | null>(null);
  const [accessConfig, setAccessConfig] = useState<AccessConfig>(DEFAULT_ACCESS_CONFIG);
  const [accessLoading, setAccessLoading] = useState(true);
  const [accessDeniedReason, setAccessDeniedReason] = useState<AccessDeniedReason>(null);

  const retryTimerRef = useRef<number | null>(null);
  const retryAttemptRef = useRef(0);
  const isMountedRef = useRef(true);
  const isOnlineRef = useRef(isOnline);
  const pullRef = useRef<((opts?: { silent?: boolean }) => Promise<CloudLibrarySnapshot | null>) | null>(
    null
  );

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
        retryTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    isOnlineRef.current = isOnline;
  }, [isOnline]);

  const clearScheduledRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setNextRetryAt(null);
  }, []);

  const isAdmin = Boolean(cloudUser?.emailVerified && isAdminEmail(cloudUser.email));

  const evaluateAccess = useCallback(async (user: User | null) => {
    setAccessLoading(true);
    try {
      const cfg = await fetchAccessConfig().catch(() => DEFAULT_ACCESS_CONFIG);
      setAccessConfig(cfg);

      if (user?.emailVerified && isAdminEmail(user.email)) {
        setAccessDeniedReason(null);
        return;
      }

      if (cfg.locked) {
        setAccessDeniedReason('locked');
        return;
      }

      if (user?.email && user.emailVerified) {
        const status = await checkUserAccessStatus(user.email).catch(() => null);
        if (status === 'blocked') {
          setAccessDeniedReason('blocked');
          return;
        }
        if (cfg.requireAllowlist && !isAllowedEmail(user.email) && status !== 'allowed') {
          setAccessDeniedReason('not_allowlisted');
          return;
        }
      } else if (cfg.requireAllowlist) {
        setAccessDeniedReason('not_allowlisted');
        return;
      }

      setAccessDeniedReason(null);
    } catch {
      setAccessDeniedReason(null);
    } finally {
      setAccessLoading(false);
    }
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setAuthReady(true);
      if (!user) {
        clearScheduledRetry();
        retryAttemptRef.current = 0;
        setRetryCount(0);
        setLastRetryError(null);
        setAuthErrorInfo(null);
        resetCloudProfileCache();
        setLastSnapshot(null);
        setLastSyncedAt(null);
        setSyncStatus(isOnlineRef.current ? 'idle' : 'offline');
      }
      void evaluateAccess(user);
    });
    return unsub;
  }, [clearScheduledRetry, evaluateAccess]);

  const refreshAccessConfig = useCallback(async () => {
    await evaluateAccess(auth.currentUser);
  }, [evaluateAccess]);

  const captureDriveTokenFromCredential = useCallback((cred: UserCredential | null | undefined) => {
    if (!cred?.user) return false;
    const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
    const accessToken = oauthCred?.accessToken || null;
    if (!accessToken) return false;
    setInMemoryDriveAccessToken(accessToken, 3500, {
      uid: cred.user.uid,
      email: cred.user.email || undefined,
    });
    emitDrivePanelEvent('token_acquired', { email: cred.user.email || undefined });
    return true;
  }, []);

  const scheduleAutoRetry = useCallback(
    (err: unknown) => {
      if (!isMountedRef.current || !auth.currentUser?.emailVerified) return;
      if (!isAllowedEmail(auth.currentUser.email)) return;
      if (!isRetryableSyncError(err)) {
        clearScheduledRetry();
        setSyncStatus('error');
        return;
      }
      if (!isOnlineRef.current) {
        clearScheduledRetry();
        setSyncStatus('offline');
        return;
      }
      const nextAttempt = retryAttemptRef.current + 1;
      if (nextAttempt > MAX_AUTO_RETRIES) {
        clearScheduledRetry();
        setSyncStatus('error');
        return;
      }
      const delayMs = computeRetryDelayMs(retryAttemptRef.current);
      retryAttemptRef.current = nextAttempt;
      setRetryCount(nextAttempt);
      setSyncStatus('retrying');
      setLastRetryError(err instanceof Error ? err.message : String(err));
      setNextRetryAt(new Date(Date.now() + delayMs).toISOString());

      if (retryTimerRef.current !== null) {
        window.clearTimeout(retryTimerRef.current);
      }
      retryTimerRef.current = window.setTimeout(() => {
        retryTimerRef.current = null;
        setNextRetryAt(null);
        if (!isMountedRef.current || !isOnlineRef.current) return;
        void pullRef.current?.({ silent: true });
      }, delayMs);
    },
    [clearScheduledRetry]
  );

  const finalizeSignedInUser = useCallback(
    async (user: User, opts?: { driveTokenCaptured?: boolean }) => {
      try {
        window.localStorage.removeItem('drive_skip_cloud_pull_v1');
      } catch {
        // ignore storage errors
      }
      setAuthErrorInfo(null);
      await evaluateAccess(user);
      if (!user.emailVerified) {
        const unverifiedMsg =
          prefs.language === 'es'
            ? 'Tu correo de Google no está verificado. Verifícalo para activar la sincronización en Firestore.'
            : 'Your Google email is not verified. Verify it to enable Firestore sync.';
        setCloudError(unverifiedMsg);
        setSyncStatus('error');
        notify(unverifiedMsg, 'warning');
        return;
      }
      if (!isAllowedEmail(user.email)) {
        const deniedMsg =
          prefs.language === 'es'
            ? `La cuenta ${user.email || ''} no está autorizada para acceder a DRCK EVENTO.`
            : `The account ${user.email || ''} is not authorized to access DRCK EVENTO.`;
        setCloudError(deniedMsg);
        setSyncStatus('error');
        notify(deniedMsg, 'error');
        return;
      }
      setSyncStatus('syncing');
      try {
        await ensureCloudUserProfile({
          language: prefs.language,
          compactRows: prefs.compactRows,
        });
        clearScheduledRetry();
        retryAttemptRef.current = 0;
        setRetryCount(0);
        setLastRetryError(null);
        setLastSyncedAt(new Date().toISOString());
        setSyncStatus('synced');
        notify(
          prefs.language === 'es'
            ? opts?.driveTokenCaptured
              ? `Sesión iniciada y sincronización con Google Drive activa (${user.displayName || user.email || 'Google'}).`
              : `Guardado en la nube activo (${user.displayName || user.email || 'Google'}).`
            : opts?.driveTokenCaptured
            ? `Signed in with automatic Google Drive sync (${user.displayName || user.email || 'Google'}).`
            : `Cloud sync enabled (${user.displayName || user.email || 'Google'}).`,
          'success'
        );
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : 'No se pudo inicializar el perfil en la nube.';
        setCloudError(msg);
        scheduleAutoRetry(err);
      }
    },
    [clearScheduledRetry, evaluateAccess, notify, prefs.compactRows, prefs.language, scheduleAutoRetry]
  );

  // Handle Google sign-in returning from same-tab signInWithRedirect (top-level windows only)
  useEffect(() => {
    if (isEmbeddedInIframe()) return;
    let active = true;
    void getRedirectResult(auth)
      .then(async (cred) => {
        if (!active || !cred?.user) return;
        setCloudSyncing(true);
        setCloudError(null);
        setAuthErrorInfo(null);
        try {
          const driveTokenCaptured = captureDriveTokenFromCredential(cred);
          await finalizeSignedInUser(cred.user, { driveTokenCaptured });
        } finally {
          if (active) setCloudSyncing(false);
        }
      })
      .catch((err) => {
        if (!active) return;
        const code = (err as { code?: string })?.code;
        if (code === 'auth/no-auth-event' || code === 'auth/null-user') return;
        const info = classifyGoogleAuthError(err);
        const msg = prefs.language === 'es' ? info.messageEs : info.messageEn;
        setAuthErrorInfo(info);
        setCloudError(msg);
        setSyncStatus('error');
        notify(msg, 'error');
      });
    return () => {
      active = false;
    };
  }, [captureDriveTokenFromCredential, finalizeSignedInUser, notify, prefs.language]);

  const signInCloud = useCallback(
    async (opts?: { withDrive?: boolean }) => {
      const withDrive = opts?.withDrive !== false;
      setCloudError(null);
      setAuthErrorInfo(null);
      setCloudSyncing(true);
      try {
        const provider = withDrive
          ? createGoogleAuthProviderWithDrive(auth.currentUser?.email || undefined)
          : googleProvider;
        const cred = await signInWithPopup(auth, provider);
        if (cred.user) {
          const driveTokenCaptured = withDrive ? captureDriveTokenFromCredential(cred) : false;
          await finalizeSignedInUser(cred.user, { driveTokenCaptured });
        }
      } catch (err) {
        const info = classifyGoogleAuthError(err);
        const msg = prefs.language === 'es' ? info.messageEs : info.messageEn;
        setAuthErrorInfo(info);
        setCloudError(msg);
        setSyncStatus('error');
        notify(msg, 'error');
      } finally {
        setCloudSyncing(false);
      }
    },
    [captureDriveTokenFromCredential, finalizeSignedInUser, notify, prefs.language]
  );

  const signInCloudRedirect = useCallback(async () => {
    // Google blocks OAuth redirects inside iframes with HTTP 403; automatically use popup when framed.
    if (isEmbeddedInIframe()) {
      await signInCloud({ withDrive: true });
      return;
    }
    setCloudError(null);
    setAuthErrorInfo(null);
    setCloudSyncing(true);
    try {
      await signInWithRedirect(
        auth,
        createGoogleAuthProviderWithDrive(auth.currentUser?.email || undefined)
      );
    } catch (err) {
      const info = classifyGoogleAuthError(err);
      const msg = prefs.language === 'es' ? info.messageEs : info.messageEn;
      setAuthErrorInfo(info);
      setCloudError(msg);
      setSyncStatus('error');
      notify(msg, 'error');
      setCloudSyncing(false);
    }
  }, [notify, prefs.language, signInCloud]);

  const signOutCloud = useCallback(async () => {
    try {
      clearScheduledRetry();
      retryAttemptRef.current = 0;
      setRetryCount(0);
      setLastRetryError(null);
      setAuthErrorInfo(null);
      await signOut(auth);
      clearInMemoryDriveAccessToken();
      emitDrivePanelEvent('auth_signed_out', {});
      resetCloudProfileCache();
      setCloudUser(null);
      setLastSyncedAt(null);
      setLastSnapshot(null);
      setCloudError(null);
      setSyncStatus(isOnlineRef.current ? 'idle' : 'offline');
      await evaluateAccess(null);
      notify(
        prefs.language === 'es'
          ? 'Sesión de respaldo en la nube cerrada.'
          : 'Cloud backup signed out.',
        'info'
      );
    } catch (err) {
      notify(err instanceof Error ? err.message : 'No se pudo cerrar sesión.', 'error');
    }
  }, [clearScheduledRetry, evaluateAccess, notify, prefs.language]);

  const pullCloudSnapshot = useCallback(
    async (opts?: { silent?: boolean }): Promise<CloudLibrarySnapshot | null> => {
      if (!auth.currentUser || !auth.currentUser.emailVerified) return null;
      if (!isAllowedEmail(auth.currentUser.email)) return null;
      if (!isOnlineRef.current) {
        setSyncStatus('offline');
        return null;
      }
      if (!opts?.silent) {
        setCloudSyncing(true);
      }
      setSyncStatus('syncing');
      try {
        const snap = await loadCloudLibrarySnapshot();
        if (!isMountedRef.current) return snap;
        clearScheduledRetry();
        retryAttemptRef.current = 0;
        setRetryCount(0);
        setLastRetryError(null);
        setCloudError(null);
        setLastSnapshot(snap);
        setLastSyncedAt(new Date().toISOString());
        setSyncStatus('synced');
        return snap;
      } catch (err) {
        if (!isMountedRef.current) return null;
        const msg =
          err instanceof Error ? err.message : 'No se pudo sincronizar con la nube.';
        if (!opts?.silent) {
          setCloudError(msg);
        }
        setLastRetryError(msg);
        scheduleAutoRetry(err);
        return null;
      } finally {
        if (!opts?.silent && isMountedRef.current) {
          setCloudSyncing(false);
        }
      }
    },
    [clearScheduledRetry, scheduleAutoRetry]
  );

  useEffect(() => {
    pullRef.current = pullCloudSnapshot;
  }, [pullCloudSnapshot]);

  const triggerSyncNow = useCallback(async () => {
    clearScheduledRetry();
    retryAttemptRef.current = 0;
    setRetryCount(0);
    setLastRetryError(null);
    await pullCloudSnapshot({ silent: false });
    if (getInMemoryDriveAccessToken()) {
      emitDrivePanelEvent('drive_files_changed', {});
    }
  }, [clearScheduledRetry, pullCloudSnapshot]);

  // Silent network & visibility auto-retry listeners (zero touch interruption / no toast spam).
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleOnline = () => {
      setIsOnline(true);
      isOnlineRef.current = true;
      if (auth.currentUser?.emailVerified && isAllowedEmail(auth.currentUser.email)) {
        clearScheduledRetry();
        retryAttemptRef.current = 0;
        setRetryCount(0);
        void pullRef.current?.({ silent: true });
      } else {
        setSyncStatus('idle');
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
      isOnlineRef.current = false;
      clearScheduledRetry();
      setSyncStatus('offline');
    };

    const handleVisibility = () => {
      if (document.visibilityState !== 'visible') return;
      if (!isOnlineRef.current) return;
      if (!auth.currentUser?.emailVerified || !isAllowedEmail(auth.currentUser.email)) return;
      if (retryTimerRef.current !== null || retryAttemptRef.current > 0) {
        clearScheduledRetry();
        void pullRef.current?.({ silent: true });
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [clearScheduledRetry]);

  const markSyncedNow = useCallback(() => {
    clearScheduledRetry();
    retryAttemptRef.current = 0;
    setRetryCount(0);
    setLastRetryError(null);
    setLastSyncedAt(new Date().toISOString());
    setCloudError(null);
    setSyncStatus('synced');
  }, [clearScheduledRetry]);

  const setCloudErrorMessage = useCallback((message: string | null) => {
    setCloudError(message);
    if (!message) {
      setAuthErrorInfo(null);
    }
  }, []);

  const value = useMemo<CloudSyncContextValue>(
    () => ({
      authReady,
      cloudUser,
      cloudSyncing,
      syncStatus,
      retryCount,
      nextRetryAt,
      lastRetryError,
      isOnline,
      lastSyncedAt,
      lastSnapshot,
      cloudError,
      authErrorInfo,
      isAdmin,
      accessConfig,
      accessLoading,
      accessDeniedReason,
      refreshAccessConfig,
      signInCloud,
      signInCloudRedirect,
      signOutCloud,
      pullCloudSnapshot,
      triggerSyncNow,
      markSyncedNow,
      setCloudErrorMessage,
    }),
    [
      accessConfig,
      accessDeniedReason,
      accessLoading,
      authErrorInfo,
      authReady,
      cloudError,
      cloudSyncing,
      cloudUser,
      isAdmin,
      isOnline,
      lastRetryError,
      lastSnapshot,
      lastSyncedAt,
      markSyncedNow,
      nextRetryAt,
      pullCloudSnapshot,
      refreshAccessConfig,
      retryCount,
      setCloudErrorMessage,
      signInCloud,
      signInCloudRedirect,
      signOutCloud,
      syncStatus,
      triggerSyncNow,
    ]
  );

  return <CloudSyncContext.Provider value={value}>{children}</CloudSyncContext.Provider>;
};

export function useCloudSync(): CloudSyncContextValue {
  const ctx = useContext(CloudSyncContext);
  if (!ctx) throw new Error('useCloudSync must be used inside CloudSyncProvider');
  return ctx;
}
