export const MAX_AUTO_RETRIES = 4;
export const BASE_RETRY_DELAY_MS = 3_000;
export const MAX_RETRY_DELAY_MS = 30_000;
export const DRIVE_TOKEN_REFRESH_BUFFER_MS = 120_000;

export type GoogleAuthErrorKind =
  | 'access_denied'
  | 'popup_blocked'
  | 'popup_closed'
  | 'cancelled'
  | 'unauthorized_domain'
  | 'operation_not_allowed'
  | 'iframe_storage'
  | 'network'
  | 'unknown';

export interface ClassifiedGoogleAuthError {
  kind: GoogleAuthErrorKind;
  messageEs: string;
  messageEn: string;
  canOpenNewTab: boolean;
  shouldOfferBasicSignInFallback: boolean;
}

export type CloudSyncState =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'retrying'
  | 'offline'
  | 'error';

export type SyncIndicatorTone =
  | 'idle'
  | 'syncing'
  | 'synced'
  | 'retrying'
  | 'offline'
  | 'expired'
  | 'error';

export interface CloudSyncIndicator {
  tone: SyncIndicatorTone;
  labelEs: string;
  labelEn: string;
  shortLabelEs: string;
  shortLabelEn: string;
  isBusy: boolean;
}

export function classifyGoogleAuthError(
  err: unknown,
  fallbackEs = 'No se pudo conectar con Google.',
  fallbackEn = 'Could not connect to Google.'
): ClassifiedGoogleAuthError {
  const code = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code
    : '';
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';

  if (
    code === 'auth/invalid-oauth-client' ||
    /invalid_client|deleted_client/i.test(rawMessage)
  ) {
    return {
      kind: 'unauthorized_domain',
      messageEs:
        rawMessage ||
        'El ID de cliente OAuth (VITE_GOOGLE_DRIVE_CLIENT_ID) no es válido o fue eliminado en Google Cloud Console.',
      messageEn:
        rawMessage ||
        'The OAuth Client ID (VITE_GOOGLE_DRIVE_CLIENT_ID) is invalid or deleted in Google Cloud Console.',
      canOpenNewTab: false,
      shouldOfferBasicSignInFallback: true,
    };
  }

  if (
    code === 'auth/unauthorized-domain' ||
    /origin_mismatch|redirect_uri_mismatch|idpiframe_initialization_failed|origen no autorizado/i.test(
      rawMessage
    )
  ) {
    return {
      kind: 'unauthorized_domain',
      messageEs:
        rawMessage ||
        'Este dominio/origen no está autorizado en Google OAuth ni en Firebase Authentication. Agrégalo sin barra final en Orígenes autorizados de JavaScript.',
      messageEn:
        rawMessage ||
        'This domain/origin is not authorized in Google OAuth or Firebase Authentication. Add it without a trailing slash under Authorized JavaScript origins.',
      canOpenNewTab: false,
      shouldOfferBasicSignInFallback: true,
    };
  }

  if (
    code === 'auth/access-denied' ||
    /access_denied|no ha completado el proceso de verificación|testers aprobados|testing|\b403\b/i.test(
      rawMessage
    )
  ) {
    return {
      kind: 'access_denied',
      messageEs:
        'Google bloqueó el acceso (403: access_denied) porque la app está en modo "Prueba". El propietario debe agregar tu correo en Usuarios de prueba o publicar la app en Google Cloud Console (proyecto glowing-loader-vdrm3).',
      messageEn:
        'Google blocked access (403: access_denied) because the app is in Testing mode. The owner must add your email under Test users or publish the app in Google Cloud Console (project glowing-loader-vdrm3).',
      canOpenNewTab: false,
      shouldOfferBasicSignInFallback: true,
    };
  }

  switch (code) {
    case 'auth/popup-blocked':
      return {
        kind: 'popup_blocked',
        messageEs:
          'El navegador bloqueó la ventana emergente. Permite ventanas emergentes o pulsa "Abrir en pestaña nueva".',
        messageEn:
          'Your browser blocked the popup window. Allow popups or choose "Open in new tab".',
        canOpenNewTab: true,
        shouldOfferBasicSignInFallback: false,
      };
    case 'auth/popup-closed-by-user':
      return {
        kind: 'popup_closed',
        messageEs:
          'La ventana de Google se cerró antes de completar la conexión. Si apareció "Acceso bloqueado (403)", agrega tu correo en Usuarios de prueba en Google Cloud Console.',
        messageEn:
          'The Google window was closed before completing sign-in. If you saw "Access blocked (403)", add your email under Test users in Google Cloud Console.',
        canOpenNewTab: false,
        shouldOfferBasicSignInFallback: true,
      };
    case 'auth/cancelled-popup-request':
      return {
        kind: 'cancelled',
        messageEs:
          'Se canceló la solicitud porque había otra ventana abierta. Pulsa "Reintentar".',
        messageEn: 'The request was cancelled because another window was open. Tap "Retry".',
        canOpenNewTab: false,
        shouldOfferBasicSignInFallback: false,
      };
    case 'auth/operation-not-allowed':
      return {
        kind: 'operation_not_allowed',
        messageEs:
          'El inicio de sesión con Google no está habilitado en Firebase Authentication.',
        messageEn: 'Google sign-in is not enabled in Firebase Authentication.',
        canOpenNewTab: false,
        shouldOfferBasicSignInFallback: false,
      };
    case 'auth/operation-not-supported-in-this-environment':
    case 'auth/web-storage-unsupported':
      return {
        kind: 'iframe_storage',
        messageEs:
          'Este marco restringe el almacenamiento o la ventana de Google. Pulsa "Abrir en pestaña nueva".',
        messageEn:
          'This frame restricts storage or the Google window. Choose "Open in new tab".',
        canOpenNewTab: true,
        shouldOfferBasicSignInFallback: false,
      };
    case 'auth/network-request-failed':
      return {
        kind: 'network',
        messageEs: 'Error de red al conectar con Google. Revisa tu conexión e inténtalo de nuevo.',
        messageEn: 'Network error while connecting to Google. Check your connection and retry.',
        canOpenNewTab: false,
        shouldOfferBasicSignInFallback: false,
      };
    default:
      return {
        kind: 'unknown',
        messageEs: rawMessage || fallbackEs,
        messageEn: rawMessage || fallbackEn,
        canOpenNewTab: false,
        shouldOfferBasicSignInFallback: false,
      };
  }
}

export function isRetryableSyncError(err: unknown): boolean {
  const code = typeof (err as { code?: unknown })?.code === 'string'
    ? (err as { code: string }).code.toLowerCase()
    : '';
  const status = typeof (err as { status?: unknown })?.status === 'number'
    ? (err as { status: number }).status
    : 0;
  const rawMessage = err instanceof Error ? err.message : typeof err === 'string' ? err : '';
  const text = `${code} ${rawMessage}`.toLowerCase();

  // Never retry auth, permission, or validation failures automatically.
  if (
    status === 401 ||
    status === 403 ||
    status === 400 ||
    status === 404 ||
    /permission[-_ ]denied|missing or insufficient permissions|unauthenticated|access_denied|invalid[-_ ]argument|not_allowlisted|unauthorized|bloquead|no está autorizad|verificad/.test(
      text
    )
  ) {
    return false;
  }

  if (status === 429 || (status >= 500 && status <= 599)) {
    return true;
  }

  return /unavailable|deadline[-_ ]exceeded|resource[-_ ]exhausted|network|offline|fetch|timeout|timed out|failed to fetch|econnreset|aborted|rate ?limit|internal|503|502|504|429/.test(
    text
  );
}

export function computeRetryDelayMs(
  attempt: number,
  opts?: { baseMs?: number; maxMs?: number }
): number {
  const baseMs = Math.max(500, opts?.baseMs ?? BASE_RETRY_DELAY_MS);
  const maxMs = Math.max(baseMs, opts?.maxMs ?? MAX_RETRY_DELAY_MS);
  const safeAttempt = Math.max(0, Math.floor(attempt));
  return Math.min(maxMs, baseMs * Math.pow(2, safeAttempt));
}

export function shouldProactivelyRefreshDriveToken(
  expiresAtMs: number,
  nowMs = Date.now(),
  bufferMs = DRIVE_TOKEN_REFRESH_BUFFER_MS
): boolean {
  if (!Number.isFinite(expiresAtMs) || expiresAtMs <= 0) return true;
  return nowMs >= expiresAtMs - Math.max(0, bufferMs);
}

export interface SyncIndicatorInput {
  isOnline: boolean;
  isConnecting: boolean;
  isSyncing: boolean;
  syncStatus: CloudSyncState;
  retryCount: number;
  maxRetries?: number;
  driveConnected: boolean;
  tokenExpired: boolean;
  hasError: boolean;
}

export function deriveCloudSyncIndicator(input: SyncIndicatorInput): CloudSyncIndicator {
  const maxRetries = input.maxRetries ?? MAX_AUTO_RETRIES;

  if (!input.isOnline) {
    return {
      tone: 'offline',
      labelEs: 'Sin conexión',
      labelEn: 'Offline',
      shortLabelEs: 'Offline',
      shortLabelEn: 'Offline',
      isBusy: false,
    };
  }

  if (input.isConnecting) {
    return {
      tone: 'syncing',
      labelEs: 'Conectando...',
      labelEn: 'Connecting...',
      shortLabelEs: 'Conect...',
      shortLabelEn: 'Conn...',
      isBusy: true,
    };
  }

  if (input.isSyncing || input.syncStatus === 'syncing') {
    return {
      tone: 'syncing',
      labelEs: 'Sincronizando...',
      labelEn: 'Syncing...',
      shortLabelEs: 'Sync...',
      shortLabelEn: 'Sync...',
      isBusy: true,
    };
  }

  if (input.syncStatus === 'retrying') {
    const step = Math.min(maxRetries, Math.max(1, input.retryCount));
    return {
      tone: 'retrying',
      labelEs: `Reintentando (${step}/${maxRetries})...`,
      labelEn: `Retrying (${step}/${maxRetries})...`,
      shortLabelEs: `Reint. ${step}/${maxRetries}`,
      shortLabelEn: `Retry ${step}/${maxRetries}`,
      isBusy: true,
    };
  }

  if (input.driveConnected && input.tokenExpired) {
    return {
      tone: 'expired',
      labelEs: 'Permiso Drive caducado',
      labelEn: 'Drive permission expired',
      shortLabelEs: 'Reconectar',
      shortLabelEn: 'Reconnect',
      isBusy: false,
    };
  }

  if (input.hasError || input.syncStatus === 'error') {
    return {
      tone: 'error',
      labelEs: 'Error de sincronización',
      labelEn: 'Sync error',
      shortLabelEs: 'Error',
      shortLabelEn: 'Error',
      isBusy: false,
    };
  }

  if (input.driveConnected) {
    return {
      tone: 'synced',
      labelEs: 'Sincronizado con Drive',
      labelEn: 'Synced with Drive',
      shortLabelEs: 'Nube OK',
      shortLabelEn: 'Cloud OK',
      isBusy: false,
    };
  }

  if (input.syncStatus === 'synced') {
    return {
      tone: 'synced',
      labelEs: 'Nube activa (sin Drive)',
      labelEn: 'Cloud active (no Drive)',
      shortLabelEs: 'Nube',
      shortLabelEn: 'Cloud',
      isBusy: false,
    };
  }

  return {
    tone: 'idle',
    labelEs: 'Drive pendiente',
    labelEn: 'Drive pending',
    shortLabelEs: 'Pendiente',
    shortLabelEn: 'Pending',
    isBusy: false,
  };
}
