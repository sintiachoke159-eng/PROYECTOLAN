import crypto from 'node:crypto';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import {
  type DriveFolderKey,
  ensureDriveFolderTree,
  escapeDriveQueryValue,
  isAllowedDriveUploadFile,
} from '../src/services/driveSyncEngine.ts';

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_BASE = 'https://www.googleapis.com/upload/drive/v3';
const DRIVE_FOLDER_MIME = 'application/vnd.google-apps.folder';
const VALID_DRIVE_ID_RE = /^[a-zA-Z0-9_-]{8,128}$/;

interface VerifiedCaller {
  uid: string;
  email: string;
  driveToken: string;
}

interface AuthedDriveRequest extends Request {
  driveCaller?: VerifiedCaller;
}

interface TokenCacheEntry {
  uid: string;
  email: string;
  expiresAt: number;
}

const verifiedIdTokenCache = new Map<string, TokenCacheEntry>();
const TOKEN_CACHE_TTL_MS = 60_000;
const TOKEN_CACHE_MAX = 100;

function isValidDriveId(id: unknown): id is string {
  return typeof id === 'string' && VALID_DRIVE_ID_RE.test(id);
}

function sanitizeFileName(raw: unknown, fallback = 'archivo'): string {
  const str = typeof raw === 'string' ? raw : fallback;
  const cleaned = str
    .replace(/[\r\n\t\x00-\x1f\x7f]/g, ' ')
    .replace(/[/\\]/g, '-')
    .trim()
    .slice(0, 220);
  return cleaned || fallback;
}

function sanitizeMimeType(raw: unknown): string {
  if (typeof raw !== 'string') return 'application/octet-stream';
  const cleaned = raw.split(';')[0].trim().toLowerCase().slice(0, 120);
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(cleaned)) {
    return 'application/octet-stream';
  }
  return cleaned;
}

function sanitizeAppProperties(raw: unknown): Record<string, string> {
  const out: Record<string, string> = { drckApp: '1' };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const allowedKeys = new Set([
    'localId',
    'contentHash',
    'folderKey',
    'kind',
    'version',
    'source',
    'artist',
    'bpm',
    'durationMs',
    'backupType',
    'label',
    'trackCount',
    'audioCount',
    'includesMacros',
    'includesTracks',
    'includesAudio',
    'includesPrefs',
  ]);
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!allowedKeys.has(k) || typeof v !== 'string') continue;
    const val = v.replace(/[\r\n\x00-\x1f]/g, '').slice(0, 100);
    if (val) out[k] = val;
  }
  return out;
}

function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function isRetryableDriveResponse(response: globalThis.Response): Promise<boolean> {
  if (
    response.status === 429 ||
    response.status === 500 ||
    response.status === 502 ||
    response.status === 503 ||
    response.status === 504
  ) {
    return true;
  }
  if (response.status === 403) {
    try {
      const cloned = response.clone();
      const parsed = (await cloned.json()) as {
        error?: { errors?: Array<{ reason?: string }> };
      };
      const reason = parsed.error?.errors?.[0]?.reason || '';
      return reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded';
    } catch {
      return false;
    }
  }
  return false;
}

async function driveFetchWithRetry(
  url: string,
  init: RequestInit,
  options?: { timeoutMs?: number; maxAttempts?: number }
): Promise<globalThis.Response> {
  const timeoutMs = options?.timeoutMs ?? 20_000;
  const maxAttempts = options?.maxAttempts ?? 3;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...init, signal: controller.signal });
      const retryable = attempt < maxAttempts ? await isRetryableDriveResponse(response) : false;
      if (!retryable || attempt === maxAttempts) {
        return response;
      }
      const retryAfterHeader = response.headers.get('retry-after');
      const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
      const delayMs = Number.isFinite(retryAfterSec) && retryAfterSec > 0
        ? Math.min(8000, retryAfterSec * 1000)
        : Math.min(4500, 400 * Math.pow(2, attempt - 1) + Math.floor(Math.random() * 180));
      await sleep(delayMs);
    } catch (err) {
      lastError = err;
      if (attempt === maxAttempts) throw err;
      await sleep(Math.min(3500, 300 * Math.pow(2, attempt - 1)));
    } finally {
      clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('No se pudo conectar con Google Drive.');
}

async function sendDriveUpstreamError(res: Response, upstream: globalThis.Response): Promise<void> {
  const status = upstream.status;
  let rawMessage = '';
  let reason = '';
  try {
    const parsed = (await upstream.json()) as {
      error?: {
        message?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    };
    rawMessage = parsed.error?.message || '';
    reason = parsed.error?.errors?.[0]?.reason || '';
  } catch {
    rawMessage = '';
  }

  if (status === 401) {
    res.status(401).json({
      error: {
        status: 401,
        code: 'DRIVE_AUTH_EXPIRED',
        message: 'La sesión de Google Drive caducó. Vuelve a conectar tu cuenta Google.',
      },
    });
    return;
  }

  if (status === 403 && reason === 'storageQuotaExceeded') {
    res.status(403).json({
      error: {
        status: 403,
        code: 'DRIVE_QUOTA_EXCEEDED',
        message: 'No queda suficiente espacio en tu cuenta de Google Drive.',
      },
    });
    return;
  }

  if (status === 403 && (reason === 'userRateLimitExceeded' || reason === 'rateLimitExceeded')) {
    res.status(429).json({
      error: {
        status: 429,
        code: 'DRIVE_RATE_LIMITED',
        message: 'Google Drive limitó temporalmente las solicitudes (Rate exceeded). Reintenta en unos segundos.',
      },
    });
    return;
  }

  if (status === 403) {
    res.status(403).json({
      error: {
        status: 403,
        code: 'DRIVE_PERMISSION_DENIED',
        message: 'Google Drive rechazó el permiso para esta operación. Verifica la autorización de la app.',
      },
    });
    return;
  }

  if (status === 404) {
    res.status(404).json({
      error: {
        status: 404,
        code: 'DRIVE_NOT_FOUND',
        message: 'El archivo o carpeta no existe en Google Drive o no fue creado por DRCK EVENTO.',
      },
    });
    return;
  }

  if (status === 429) {
    res.status(429).json({
      error: {
        status: 429,
        code: 'DRIVE_RATE_LIMITED',
        message: 'Google Drive limitó temporalmente las solicitudes. Reintenta en unos segundos.',
      },
    });
    return;
  }

  res.status(status >= 400 && status < 600 ? status : 502).json({
    error: {
      status: status >= 400 && status < 600 ? status : 502,
      code: 'DRIVE_UPSTREAM_ERROR',
      message: rawMessage || 'No se pudo completar la operación en Google Drive.',
    },
  });
}

async function verifyFirebaseIdToken(
  idToken: string,
  apiKey: string
): Promise<{ uid: string; email: string } | null> {
  if (!idToken || !apiKey) return null;
  const cacheKey = hashToken(idToken);
  const cached = verifiedIdTokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { uid: cached.uid, email: cached.email };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: controller.signal,
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.email || !user.emailVerified) return null;

    if (verifiedIdTokenCache.size >= TOKEN_CACHE_MAX) {
      const oldest = verifiedIdTokenCache.keys().next().value;
      if (oldest) verifiedIdTokenCache.delete(oldest);
    }
    verifiedIdTokenCache.set(cacheKey, {
      uid: user.localId,
      email: user.email,
      expiresAt: Date.now() + TOKEN_CACHE_TTL_MS,
    });
    return { uid: user.localId, email: user.email };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function findFolderByName(
  driveToken: string,
  name: string,
  parentId?: string,
  options?: { isRoot?: boolean; folderKey?: DriveFolderKey }
): Promise<string | null> {
  const escaped = escapeDriveQueryValue(name);
  const clauses = [
    `name = '${escaped}'`,
    `mimeType = '${DRIVE_FOLDER_MIME}'`,
    'trashed = false',
  ];
  if (parentId && isValidDriveId(parentId)) {
    clauses.push(`'${parentId}' in parents`);
  } else if (options?.isRoot) {
    clauses.push(`'root' in parents`);
  }
  const params = new URLSearchParams({
    q: clauses.join(' and '),
    fields: 'files(id,name,appProperties,parents)',
    pageSize: '20',
    spaces: 'drive',
  });
  const res = await driveFetchWithRetry(`${DRIVE_API_BASE}/files?${params.toString()}`, {
    headers: { Authorization: `Bearer ${driveToken}` },
  });
  if (!res.ok) {
    // Propagate upstream errors instead of silently returning null and creating duplicates
    throw res;
  }
  const data = (await res.json()) as {
    files?: Array<{ id?: string; name?: string; appProperties?: Record<string, string> }>;
  };
  const candidates = (data.files || []).filter((f) => f.name === name && isValidDriveId(f.id));
  if (candidates.length === 0) return null;

  const taggedExact = candidates.find(
    (f) => f.appProperties?.drckApp === '1' && (!options?.folderKey || f.appProperties?.drckFolderKey === options.folderKey)
  );
  if (taggedExact?.id) return taggedExact.id;

  const taggedApp = candidates.find((f) => f.appProperties?.drckApp === '1');
  if (taggedApp?.id) return taggedApp.id;

  return candidates[0].id || null;
}

async function checkFolderAlive(
  driveToken: string,
  folderId: string,
  expectedName?: string,
  expectedParentId?: string
): Promise<boolean> {
  if (!isValidDriveId(folderId)) return false;
  const params = new URLSearchParams({ fields: 'id,name,mimeType,trashed,parents' });
  const res = await driveFetchWithRetry(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(folderId)}?${params.toString()}`,
    { headers: { Authorization: `Bearer ${driveToken}` } }
  );
  if (res.status === 404) return false;
  if (!res.ok) {
    // Propagate auth/rate/server errors instead of pretending the folder vanished
    throw res;
  }
  const data = (await res.json()) as {
    name?: string;
    mimeType?: string;
    trashed?: boolean;
    parents?: string[];
  };
  if (data.mimeType !== DRIVE_FOLDER_MIME || data.trashed) return false;
  if (expectedName && data.name !== expectedName) return false;
  if (expectedParentId && isValidDriveId(expectedParentId)) {
    if (!Array.isArray(data.parents) || !data.parents.includes(expectedParentId)) {
      return false;
    }
  }
  return true;
}

async function createDriveFolder(
  driveToken: string,
  name: string,
  parentId?: string,
  folderKey?: DriveFolderKey
): Promise<string> {
  const appProperties: Record<string, string> = { drckApp: '1' };
  if (folderKey) appProperties.drckFolderKey = folderKey;

  const metadata: Record<string, unknown> = {
    name: sanitizeFileName(name, 'carpeta'),
    mimeType: DRIVE_FOLDER_MIME,
    appProperties,
  };
  if (parentId && isValidDriveId(parentId)) {
    metadata.parents = [parentId];
  }
  const res = await driveFetchWithRetry(`${DRIVE_API_BASE}/files?fields=id,name`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${driveToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(metadata),
  });
  if (!res.ok) {
    throw res;
  }
  const data = (await res.json()) as { id?: string };
  if (!data.id || !isValidDriveId(data.id)) {
    throw new Error('Google Drive no devolvió un ID de carpeta válido.');
  }
  return data.id;
}

export function createGoogleDriveRouter(getFirebaseApiKey: () => string): Router {
  const router = express.Router();

  // Disable caching on all Drive API proxy endpoints
  router.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  // Require both a verified Firebase ID token and a Google Drive OAuth Bearer token
  router.use(async (req: AuthedDriveRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const driveToken =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
    const firebaseIdToken =
      typeof req.headers['x-firebase-id-token'] === 'string'
        ? req.headers['x-firebase-id-token'].trim()
        : '';

    if (!firebaseIdToken) {
      res.status(401).json({
        error: {
          status: 401,
          code: 'FIREBASE_AUTH_REQUIRED',
          message: 'Inicia sesión con tu cuenta de Google en DRCK EVENTO para usar Google Drive.',
        },
      });
      return;
    }

    if (!driveToken || driveToken.length > 4096) {
      res.status(401).json({
        error: {
          status: 401,
          code: 'DRIVE_TOKEN_REQUIRED',
          message: 'Conecta tu cuenta de Google Drive para continuar.',
        },
      });
      return;
    }

    const apiKey = getFirebaseApiKey();
    const verified = await verifyFirebaseIdToken(firebaseIdToken, apiKey);
    if (!verified) {
      res.status(401).json({
        error: {
          status: 401,
          code: 'FIREBASE_TOKEN_INVALID',
          message: 'Tu sesión de Firebase expiró o no está verificada. Inicia sesión nuevamente.',
        },
      });
      return;
    }

    req.driveCaller = {
      uid: verified.uid,
      email: verified.email,
      driveToken,
    };
    next();
  });

  // GET /api/drive/status -> account info & storage quota
  router.get('/status', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    try {
      const upstream = await driveFetchWithRetry(
        `${DRIVE_API_BASE}/about?fields=user(displayName,emailAddress,photoLink),storageQuota(limit,usage,usageInDrive,usageInDriveTrash)`,
        { headers: { Authorization: `Bearer ${caller.driveToken}` } }
      );
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      const data = await upstream.json();
      res.json({ connected: true, firebaseEmail: caller.email, ...data });
    } catch {
      res.status(502).json({
        error: {
          status: 502,
          code: 'DRIVE_NETWORK_ERROR',
          message: 'No se pudo consultar el estado de Google Drive.',
        },
      });
    }
  });

  // POST /api/drive/folders/ensure -> create/verify/repair full DRCK EVENTO folder tree without duplicates
  router.post('/folders/ensure', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const rawExisting =
      req.body?.existingFolderIds && typeof req.body.existingFolderIds === 'object'
        ? (req.body.existingFolderIds as Record<string, string | undefined>)
        : {};

    try {
      const result = await ensureDriveFolderTree(
        {
          verifyFolder: ({ folderId, expectedName, expectedParentId }) =>
            checkFolderAlive(caller.driveToken, folderId, expectedName, expectedParentId),
          findFolder: ({ name, parentId, folderKey, isRoot }) =>
            findFolderByName(caller.driveToken, name, parentId, { isRoot, folderKey }),
          createFolder: ({ name, parentId, folderKey }) =>
            createDriveFolder(caller.driveToken, name, parentId, folderKey),
        },
        rawExisting
      );

      res.json(result);
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && typeof (err as globalThis.Response).json === 'function') {
        await sendDriveUpstreamError(res, err as globalThis.Response);
        return;
      }
      res.status(502).json({
        error: {
          status: 502,
          code: 'DRIVE_FOLDER_ERROR',
          message: 'No se pudo preparar la estructura de carpetas en Google Drive.',
        },
      });
    }
  });

  // POST /api/drive/folders -> create custom subfolder (deduplicated)
  router.post('/folders', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const name = sanitizeFileName(req.body?.name, '');
    const parentId = req.body?.parentId;

    if (!name || !isValidDriveId(parentId)) {
      res.status(400).json({
        error: { status: 400, code: 'INVALID_FOLDER_REQUEST', message: 'Nombre o carpeta padre inválidos.' },
      });
      return;
    }

    try {
      const existingId = await findFolderByName(caller.driveToken, name, parentId);
      if (existingId) {
        res.json({ id: existingId, name, reused: true });
        return;
      }
      const id = await createDriveFolder(caller.driveToken, name, parentId);
      res.status(201).json({ id, name, reused: false });
    } catch (err) {
      if (err && typeof err === 'object' && 'status' in err && typeof (err as globalThis.Response).json === 'function') {
        await sendDriveUpstreamError(res, err as globalThis.Response);
        return;
      }
      res.status(502).json({
        error: { status: 502, code: 'DRIVE_FOLDER_ERROR', message: 'No se pudo crear la carpeta.' },
      });
    }
  });

  // GET /api/drive/files -> paginated listing
  router.get('/files', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const folderId = typeof req.query.folderId === 'string' ? req.query.folderId.trim() : '';
    const mimeType = typeof req.query.mimeType === 'string' ? req.query.mimeType.trim() : '';
    const pageToken = typeof req.query.pageToken === 'string' ? req.query.pageToken.trim() : '';
    const rawSize = Number(req.query.pageSize);
    const pageSize = Number.isFinite(rawSize) ? Math.max(1, Math.min(100, Math.round(rawSize))) : 50;

    const clauses = ['trashed = false'];
    if (folderId) {
      if (!isValidDriveId(folderId)) {
        res.status(400).json({
          error: { status: 400, code: 'INVALID_FOLDER_ID', message: 'Identificador de carpeta inválido.' },
        });
        return;
      }
      clauses.push(`'${folderId}' in parents`);
    }
    if (mimeType) {
      clauses.push(`mimeType contains '${escapeDriveQueryValue(mimeType.slice(0, 60))}'`);
    }

    const params = new URLSearchParams({
      q: clauses.join(' and '),
      fields: 'nextPageToken,files(id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties,webViewLink,iconLink)',
      pageSize: String(pageSize),
      orderBy: 'folder,modifiedTime desc',
      spaces: 'drive',
    });
    if (pageToken) {
      params.set('pageToken', pageToken.slice(0, 512));
    }

    try {
      const upstream = await driveFetchWithRetry(`${DRIVE_API_BASE}/files?${params.toString()}`, {
        headers: { Authorization: `Bearer ${caller.driveToken}` },
      });
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      const data = await upstream.json();
      res.json(data);
    } catch {
      res.status(502).json({
        error: { status: 502, code: 'DRIVE_LIST_ERROR', message: 'No se pudo listar los archivos de Drive.' },
      });
    }
  });

  // GET /api/drive/files/:fileId/metadata
  router.get('/files/:fileId/metadata', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo inválido.' } });
      return;
    }

    const params = new URLSearchParams({
      fields: 'id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties,webViewLink,trashed',
    });
    try {
      const upstream = await driveFetchWithRetry(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?${params.toString()}`,
        { headers: { Authorization: `Bearer ${caller.driveToken}` } }
      );
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      const data = await upstream.json();
      res.json(data);
    } catch {
      res.status(502).json({
        error: { status: 502, code: 'DRIVE_METADATA_ERROR', message: 'No se pudieron leer los metadatos.' },
      });
    }
  });

  // GET /api/drive/files/:fileId/revisions
  router.get('/files/:fileId/revisions', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo inválido.' } });
      return;
    }

    const params = new URLSearchParams({
      fields: 'revisions(id,modifiedTime,size,originalFilename,md5Checksum,keepForever,lastModifyingUser(displayName,emailAddress))',
      pageSize: '50',
    });
    try {
      const upstream = await driveFetchWithRetry(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}/revisions?${params.toString()}`,
        { headers: { Authorization: `Bearer ${caller.driveToken}` } }
      );
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      const data = await upstream.json();
      res.json(data);
    } catch {
      res.status(502).json({
        error: { status: 502, code: 'DRIVE_REVISIONS_ERROR', message: 'No se pudo obtener el historial de versiones.' },
      });
    }
  });

  // GET /api/drive/files/:fileId/download -> streams content safely to client
  router.get('/files/:fileId/download', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo inválido.' } });
      return;
    }

    const requestedName = sanitizeFileName(req.query.name, 'archivo');
    try {
      const upstream = await driveFetchWithRetry(
        `${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}?alt=media`,
        { headers: { Authorization: `Bearer ${caller.driveToken}` } },
        { timeoutMs: 60_000, maxAttempts: 2 }
      );
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      const contentLength = upstream.headers.get('content-length');
      res.setHeader('Content-Type', contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${encodeURIComponent(requestedName)}"`);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      if (contentLength) res.setHeader('Content-Length', contentLength);

      if (!upstream.body) {
        res.end();
        return;
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) res.write(Buffer.from(value));
      }
      res.end();
    } catch {
      if (!res.headersSent) {
        res.status(502).json({
          error: { status: 502, code: 'DRIVE_DOWNLOAD_ERROR', message: 'No se pudo descargar el archivo desde Drive.' },
        });
      } else {
        res.end();
      }
    }
  });

  // POST /api/drive/files/upload -> multipart upload for JSON/backups/playlists/metadata/small files (<= 10 MB)
  router.post(
    '/files/upload',
    express.json({ limit: '12mb' }),
    async (req: AuthedDriveRequest, res: Response) => {
      const caller = req.driveCaller!;
      const name = sanitizeFileName(req.body?.name, '');
      const mimeType = sanitizeMimeType(req.body?.mimeType);
      const parentId = req.body?.parentId;
      const updateFileId = req.body?.updateFileId;
      const contentBase64 = typeof req.body?.contentBase64 === 'string' ? req.body.contentBase64 : null;
      const contentText = typeof req.body?.contentText === 'string' ? req.body.contentText : null;
      const appProperties = sanitizeAppProperties(req.body?.appProperties);

      if (!name || !isAllowedDriveUploadFile(name, mimeType)) {
        res.status(400).json({
          error: { status: 400, code: 'INVALID_UPLOAD_FILE', message: 'Nombre o tipo de archivo no permitido.' },
        });
        return;
      }

      if (updateFileId && !isValidDriveId(updateFileId)) {
        res.status(400).json({
          error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo a actualizar inválido.' },
        });
        return;
      }

      if (!updateFileId && parentId && !isValidDriveId(parentId)) {
        res.status(400).json({
          error: { status: 400, code: 'INVALID_PARENT_ID', message: 'Carpeta destino inválida.' },
        });
        return;
      }

      const contentBuffer = contentBase64 !== null
        ? Buffer.from(contentBase64, 'base64')
        : Buffer.from(contentText ?? '', 'utf8');

      if (contentBuffer.length > 10 * 1024 * 1024) {
        res.status(413).json({
          error: {
            status: 413,
            code: 'USE_RESUMABLE_UPLOAD',
            message: 'Este archivo supera 10 MB; utiliza carga reanudable.',
          },
        });
        return;
      }

      const metadata: Record<string, unknown> = {
        name,
        mimeType,
        appProperties,
      };
      if (!updateFileId && isValidDriveId(parentId)) {
        metadata.parents = [parentId];
      }

      const boundary = `drck_${crypto.randomBytes(12).toString('hex')}`;
      const bodyParts = [
        Buffer.from(
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
          `--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`,
          'utf8'
        ),
        contentBuffer,
        Buffer.from(`\r\n--${boundary}--`, 'utf8'),
      ];
      const multipartBody = Buffer.concat(bodyParts);

      const url = updateFileId
        ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(updateFileId)}?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties`
        : `${DRIVE_UPLOAD_BASE}/files?uploadType=multipart&fields=id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties`;

      try {
        const upstream = await driveFetchWithRetry(
          url,
          {
            method: updateFileId ? 'PATCH' : 'POST',
            headers: {
              Authorization: `Bearer ${caller.driveToken}`,
              'Content-Type': `multipart/related; boundary=${boundary}`,
              'Content-Length': String(multipartBody.length),
            },
            body: multipartBody,
          },
          { timeoutMs: 45_000, maxAttempts: 2 }
        );
        if (!upstream.ok) {
          await sendDriveUpstreamError(res, upstream);
          return;
        }
        const data = await upstream.json();
        res.status(updateFileId ? 200 : 201).json(data);
      } catch {
        res.status(502).json({
          error: { status: 502, code: 'DRIVE_UPLOAD_ERROR', message: 'No se pudo subir el archivo a Google Drive.' },
        });
      }
    }
  );

  // POST /api/drive/files/resumable-session -> initiates resumable upload URI for direct chunked browser uploads
  router.post('/files/resumable-session', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const name = sanitizeFileName(req.body?.name, '');
    const mimeType = sanitizeMimeType(req.body?.mimeType);
    const parentId = req.body?.parentId;
    const updateFileId = req.body?.updateFileId;
    const sizeBytes = Number(req.body?.sizeBytes);
    const appProperties = sanitizeAppProperties(req.body?.appProperties);

    if (!name || !isAllowedDriveUploadFile(name, mimeType)) {
      res.status(400).json({
        error: { status: 400, code: 'INVALID_UPLOAD_FILE', message: 'Nombre o tipo de archivo no permitido.' },
      });
      return;
    }

    if (!Number.isFinite(sizeBytes) || sizeBytes < 0 || sizeBytes > 50 * 1024 * 1024 * 1024) {
      res.status(400).json({
        error: { status: 400, code: 'INVALID_FILE_SIZE', message: 'Tamaño de archivo inválido.' },
      });
      return;
    }

    if (updateFileId && !isValidDriveId(updateFileId)) {
      res.status(400).json({
        error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo a actualizar inválido.' },
      });
      return;
    }

    if (!updateFileId && parentId && !isValidDriveId(parentId)) {
      res.status(400).json({
        error: { status: 400, code: 'INVALID_PARENT_ID', message: 'Carpeta destino inválida.' },
      });
      return;
    }

    const metadata: Record<string, unknown> = {
      name,
      mimeType,
      appProperties,
    };
    if (!updateFileId && isValidDriveId(parentId)) {
      metadata.parents = [parentId];
    }

    const initUrl = updateFileId
      ? `${DRIVE_UPLOAD_BASE}/files/${encodeURIComponent(updateFileId)}?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties`
      : `${DRIVE_UPLOAD_BASE}/files?uploadType=resumable&fields=id,name,mimeType,size,modifiedTime,md5Checksum,version,parents,appProperties`;

    const headers: Record<string, string> = {
      Authorization: `Bearer ${caller.driveToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
      'X-Upload-Content-Type': mimeType,
      'X-Upload-Content-Length': String(Math.round(sizeBytes)),
    };
    if (typeof req.headers.origin === 'string' && req.headers.origin.startsWith('https://')) {
      headers.Origin = req.headers.origin;
    }

    try {
      const upstream = await driveFetchWithRetry(initUrl, {
        method: updateFileId ? 'PATCH' : 'POST',
        headers,
        body: JSON.stringify(metadata),
      });
      if (!upstream.ok) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      const uploadUrl = upstream.headers.get('location');
      if (!uploadUrl || !uploadUrl.startsWith('https://www.googleapis.com/')) {
        res.status(502).json({
          error: {
            status: 502,
            code: 'DRIVE_RESUMABLE_INIT_FAILED',
            message: 'Google Drive no devolvió una sesión de carga válida.',
          },
        });
        return;
      }
      res.json({ uploadUrl });
    } catch {
      res.status(502).json({
        error: {
          status: 502,
          code: 'DRIVE_RESUMABLE_ERROR',
          message: 'No se pudo iniciar la carga reanudable en Google Drive.',
        },
      });
    }
  });

  // DELETE /api/drive/files/:fileId -> moves to trash by default; permanent only when ?permanent=true
  router.delete('/files/:fileId', async (req: AuthedDriveRequest, res: Response) => {
    const caller = req.driveCaller!;
    const fileId = req.params.fileId;
    if (!isValidDriveId(fileId)) {
      res.status(400).json({ error: { status: 400, code: 'INVALID_FILE_ID', message: 'ID de archivo inválido.' } });
      return;
    }

    const permanent = req.query.permanent === 'true';
    try {
      const upstream = permanent
        ? await driveFetchWithRetry(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
            method: 'DELETE',
            headers: { Authorization: `Bearer ${caller.driveToken}` },
          })
        : await driveFetchWithRetry(`${DRIVE_API_BASE}/files/${encodeURIComponent(fileId)}`, {
            method: 'PATCH',
            headers: {
              Authorization: `Bearer ${caller.driveToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ trashed: true }),
          });

      if (!upstream.ok && upstream.status !== 204) {
        await sendDriveUpstreamError(res, upstream);
        return;
      }
      res.json({ ok: true, trashed: !permanent, deleted: permanent });
    } catch {
      res.status(502).json({
        error: { status: 502, code: 'DRIVE_DELETE_ERROR', message: 'No se pudo eliminar el archivo de Google Drive.' },
      });
    }
  });

  return router;
}
