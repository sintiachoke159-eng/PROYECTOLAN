import { DRIVE_SCOPE } from './driveSyncEngine.ts';

export interface GisTokenResponse {
  access_token?: string;
  expires_in?: number;
  error?: string;
  error_description?: string;
}

interface GisTokenClient {
  requestAccessToken: (overrideConfig?: { prompt?: string; login_hint?: string }) => void;
}

interface GisWindow extends Window {
  google?: {
    accounts?: {
      oauth2?: {
        initTokenClient: (config: {
          client_id: string;
          scope: string;
          include_granted_scopes?: boolean;
          prompt?: string;
          hint?: string;
          callback: (response: GisTokenResponse) => void;
          error_callback?: (error: { type?: string; message?: string }) => void;
        }) => GisTokenClient;
      };
    };
  };
}

export interface IndependentClientSetupStatus {
  configured: boolean;
  clientId: string | null;
  origin: string | null;
  isAllowedOriginScheme: boolean;
  warningEs: string | null;
}

const GIS_SCRIPT_SRC = 'https://accounts.google.com/gsi/client';
const GOOGLE_OAUTH_CLIENT_ID_PATTERN = /^[0-9]+-[a-zA-Z0-9_-]+\.apps\.googleusercontent\.com$/;

let gisScriptPromise: Promise<void> | null = null;

export function normalizeGoogleOAuthClientId(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return GOOGLE_OAUTH_CLIENT_ID_PATTERN.test(trimmed) ? trimmed : null;
}

export function normalizeAuthorizedOrigin(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp =
      parsed.protocol === 'http:' &&
      (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
    if (!isHttps && !isLocalHttp) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function getCurrentAppOrigin(): string | null {
  if (typeof window === 'undefined' || !window.location?.origin) return null;
  return normalizeAuthorizedOrigin(window.location.origin);
}

export function getIndependentDriveClientId(): string | null {
  try {
    const metaEnv = (import.meta as { env?: Record<string, string | undefined> }).env;
    return normalizeGoogleOAuthClientId(metaEnv?.VITE_GOOGLE_DRIVE_CLIENT_ID);
  } catch {
    return null;
  }
}

export function validateIndependentClientSetup(
  rawClientId?: string | null,
  rawOrigin?: string | null
): IndependentClientSetupStatus {
  const clientId = normalizeGoogleOAuthClientId(
    rawClientId !== undefined ? rawClientId : getIndependentDriveClientId()
  );
  const origin = normalizeAuthorizedOrigin(
    rawOrigin !== undefined ? rawOrigin : getCurrentAppOrigin()
  );
  const configured = Boolean(clientId);
  const isAllowedOriginScheme = Boolean(origin);

  let warningEs: string | null = null;
  if (configured && !isAllowedOriginScheme) {
    warningEs =
      'Este entorno no usa un origen HTTPS o localhost válido para Google OAuth. Ábrelo desde HTTPS o localhost.';
  }

  return {
    configured,
    clientId,
    origin,
    isAllowedOriginScheme,
    warningEs,
  };
}

export function mapGisErrorToAuthCode(
  error: string | undefined,
  origin?: string | null
): { code: string; message: string } {
  const lower = (error || '').toLowerCase();
  const safeOrigin = normalizeAuthorizedOrigin(origin) || getCurrentAppOrigin();
  const originHint = safeOrigin ? ` Agrega exactamente "${safeOrigin}" (sin barra final)` : ' Agrega este origen exacto (sin barra final)';

  if (
    lower.includes('origin_mismatch') ||
    lower.includes('redirect_uri_mismatch') ||
    lower.includes('idpiframe_initialization_failed') ||
    lower.includes('unauthorized_domain') ||
    lower.includes('not authorized')
  ) {
    return {
      code: 'auth/unauthorized-domain',
      message: `Origen no autorizado por Google OAuth (origin_mismatch).${originHint} en Orígenes autorizados de JavaScript en Google Cloud Console.`,
    };
  }
  if (lower.includes('invalid_client') || lower.includes('deleted_client')) {
    return {
      code: 'auth/invalid-oauth-client',
      message:
        'El ID de cliente OAuth (VITE_GOOGLE_DRIVE_CLIENT_ID) no es válido o fue eliminado en Google Cloud Console.',
    };
  }
  if (lower.includes('access_denied')) {
    return {
      code: 'auth/access-denied',
      message: 'access_denied (403): cuenta no autorizada en el cliente OAuth configurado.',
    };
  }
  if (lower.includes('popup_closed') || lower.includes('closed')) {
    return {
      code: 'auth/popup-closed-by-user',
      message: 'La ventana de Google se cerró antes de completar la conexión.',
    };
  }
  if (lower.includes('popup_failed_to_open') || lower.includes('blocked')) {
    return {
      code: 'auth/popup-blocked',
      message: 'El navegador bloqueó la ventana emergente de Google.',
    };
  }
  return {
    code: 'auth/unknown',
    message: error || 'No se pudo obtener el permiso de Google Drive.',
  };
}

function loadGisScript(): Promise<void> {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return Promise.reject(new Error('Google Identity Services solo está disponible en el navegador.'));
  }
  const gisWin = window as GisWindow;
  if (gisWin.google?.accounts?.oauth2?.initTokenClient) {
    return Promise.resolve();
  }
  if (gisScriptPromise) return gisScriptPromise;

  gisScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${GIS_SCRIPT_SRC}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener(
        'error',
        () => {
          gisScriptPromise = null;
          reject(new Error('No se pudo cargar Google Identity Services.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = GIS_SCRIPT_SRC;
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gisScriptPromise = null;
      reject(new Error('No se pudo cargar Google Identity Services.'));
    };
    document.head.appendChild(script);
  });

  return gisScriptPromise;
}

export async function requestIndependentDriveAccessToken(opts: {
  clientId: string;
  loginHint?: string;
  forceConsent?: boolean;
}): Promise<{ accessToken: string; expiresInSec: number }> {
  const setup = validateIndependentClientSetup(opts.clientId);
  if (!setup.clientId) {
    const err = new Error(
      'El ID de cliente OAuth (VITE_GOOGLE_DRIVE_CLIENT_ID) no tiene un formato válido.'
    ) as Error & { code?: string };
    err.code = 'auth/invalid-oauth-client';
    throw err;
  }
  if (setup.warningEs) {
    const err = new Error(setup.warningEs) as Error & { code?: string };
    err.code = 'auth/unauthorized-domain';
    throw err;
  }

  await loadGisScript();
  const gisWin = window as GisWindow;
  const initTokenClient = gisWin.google?.accounts?.oauth2?.initTokenClient;
  if (!initTokenClient) {
    throw new Error('Google Identity Services no se inicializó correctamente.');
  }

  const validClientId = setup.clientId;
  const prompt = opts.forceConsent
    ? 'consent select_account'
    : opts.loginHint
    ? ''
    : 'select_account';

  return new Promise<{ accessToken: string; expiresInSec: number }>((resolve, reject) => {
    let settled = false;
    const finishError = (raw: string | undefined) => {
      if (settled) return;
      settled = true;
      const mapped = mapGisErrorToAuthCode(raw, setup.origin);
      const err = new Error(mapped.message) as Error & { code?: string };
      err.code = mapped.code;
      reject(err);
    };

    const client = initTokenClient({
      client_id: validClientId,
      scope: DRIVE_SCOPE,
      include_granted_scopes: true,
      prompt,
      ...(opts.loginHint ? { hint: opts.loginHint } : {}),
      callback: (response) => {
        if (settled) return;
        if (response.error || !response.access_token) {
          finishError(response.error_description || response.error);
          return;
        }
        settled = true;
        resolve({
          accessToken: response.access_token,
          expiresInSec:
            typeof response.expires_in === 'number' && Number.isFinite(response.expires_in)
              ? response.expires_in
              : 3500,
        });
      },
      error_callback: (error) => {
        finishError(error.type || error.message);
      },
    });

    client.requestAccessToken({
      prompt,
      ...(opts.loginHint ? { login_hint: opts.loginHint } : {}),
    });
  });
}
