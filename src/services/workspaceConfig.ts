/**
 * Google Workspace configuration, OAuth scopes, and pure helpers.
 *
 * All scopes listed here match the OAuth brand configuration for this project.
 * Keep this list synchronized with OAuth setup — do NOT add admin/bot/addon
 * scopes such as chat.app.*, chat.import, chat.admin.*, or gmail.addons.*.
 */

export const WORKSPACE_PROJECT_ID = 'gen-lang-client-0106986108';

export const CHAT_CONFIG_CONSOLE_URL = `https://console.cloud.google.com/apis/api/chat.googleapis.com/hangouts-chat?project=${WORKSPACE_PROJECT_ID}`;

export const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
export const DRIVE_METADATA_READONLY_SCOPE = 'https://www.googleapis.com/auth/drive.metadata.readonly';

export const WORKSPACE_SCOPES: readonly string[] = [
  // Gmail (10)
  'https://mail.google.com/',
  'https://www.googleapis.com/auth/gmail.readonly',
  'https://www.googleapis.com/auth/gmail.compose',
  'https://www.googleapis.com/auth/gmail.modify',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/gmail.labels',
  'https://www.googleapis.com/auth/gmail.metadata',
  'https://www.googleapis.com/auth/gmail.insert',
  'https://www.googleapis.com/auth/gmail.settings.basic',
  'https://www.googleapis.com/auth/gmail.settings.sharing',
  // Drive / Google Picker (4)
  DRIVE_FILE_SCOPE,
  DRIVE_METADATA_READONLY_SCOPE,
  'https://www.googleapis.com/auth/drive',
  'https://www.googleapis.com/auth/drive.readonly',
  // Google Docs (2)
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/documents.readonly',
  // Google Chat (11)
  'https://www.googleapis.com/auth/chat.spaces',
  'https://www.googleapis.com/auth/chat.spaces.create',
  'https://www.googleapis.com/auth/chat.spaces.readonly',
  'https://www.googleapis.com/auth/chat.messages',
  'https://www.googleapis.com/auth/chat.messages.create',
  'https://www.googleapis.com/auth/chat.messages.readonly',
  'https://www.googleapis.com/auth/chat.messages.reactions',
  'https://www.googleapis.com/auth/chat.messages.reactions.create',
  'https://www.googleapis.com/auth/chat.messages.reactions.readonly',
  'https://www.googleapis.com/auth/chat.memberships',
  'https://www.googleapis.com/auth/chat.memberships.readonly',
  // Google Calendar (6)
  'https://www.googleapis.com/auth/calendar',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/calendar.readonly',
  'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
  'https://www.googleapis.com/auth/calendar.settings.readonly',
  // Google Tasks (2)
  'https://www.googleapis.com/auth/tasks',
  'https://www.googleapis.com/auth/tasks.readonly',
];

export type WorkspaceTab = 'gmail' | 'docs' | 'chat' | 'calendar' | 'tasks';

export const WORKSPACE_TABS: readonly WorkspaceTab[] = [
  'gmail',
  'docs',
  'chat',
  'calendar',
  'tasks',
];

export function isWorkspaceTab(value: string | null | undefined): value is WorkspaceTab {
  if (!value) return false;
  return (WORKSPACE_TABS as readonly string[]).includes(value);
}

/**
 * Resolve the top-level origin needed by Google Picker `.setOrigin(...)`
 * when running inside an iframe (e.g. AI Studio preview).
 */
export function resolvePickerOrigin(
  ancestorOrigins: readonly string[] | undefined,
  fallbackOrigin: string,
): string {
  if (ancestorOrigins && ancestorOrigins.length > 0) {
    const top = ancestorOrigins[ancestorOrigins.length - 1];
    if (top && top.startsWith('http')) {
      return top;
    }
  }
  return fallbackOrigin;
}

/**
 * UTF-8 safe base64url encoder (works in both Node and browser).
 */
export function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 = btoa(binary);
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * UTF-8 safe base64url decoder (works in both Node and browser).
 */
export function decodeBase64Url(input: string): string {
  if (!input) return '';
  const normalized = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLength = (4 - (normalized.length % 4)) % 4;
  const padded = normalized + '='.repeat(padLength);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Sanitize header values to prevent CRLF injection.
 */
function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

/**
 * Encode RFC 2047 UTF-8 subject header when non-ASCII characters are present.
 */
function encodeMimeHeader(value: string): string {
  const clean = sanitizeHeaderValue(value);
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  const bytes = new TextEncoder().encode(clean);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return `=?UTF-8?B?${btoa(binary)}?=`;
}

export interface ComposeMimeInput {
  to: string;
  subject: string;
  body: string;
  from?: string;
}

/**
 * Build a base64url-encoded RFC 2822 plain-text email for Gmail API `raw`.
 */
export function buildRawMimeEmail(input: ComposeMimeInput): string {
  const lines: string[] = [];
  if (input.from) {
    lines.push(`From: ${sanitizeHeaderValue(input.from)}`);
  }
  lines.push(`To: ${sanitizeHeaderValue(input.to)}`);
  lines.push(`Subject: ${encodeMimeHeader(input.subject)}`);
  lines.push('MIME-Version: 1.0');
  lines.push('Content-Type: text/plain; charset="UTF-8"');
  lines.push('Content-Transfer-Encoding: base64');
  lines.push('');
  const bodyBytes = new TextEncoder().encode(input.body);
  let binary = '';
  for (let i = 0; i < bodyBytes.length; i += 1) {
    binary += String.fromCharCode(bodyBytes[i]);
  }
  const bodyBase64 = btoa(binary);
  lines.push(bodyBase64);
  return encodeBase64Url(lines.join('\r\n'));
}

export interface GmailHeaderLike {
  name?: string;
  value?: string;
}

export function getGmailHeader(
  headers: readonly GmailHeaderLike[] | undefined,
  name: string,
): string {
  if (!headers) return '';
  const target = name.toLowerCase();
  const match = headers.find((h) => h.name?.toLowerCase() === target);
  return match?.value ?? '';
}

export interface GmailPayloadLike {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPayloadLike[];
}

/**
 * Extract readable plain text (or stripped HTML fallback) from a Gmail message payload.
 */
export function extractGmailBodyText(payload: GmailPayloadLike | undefined): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts && payload.parts.length > 0) {
    for (const part of payload.parts) {
      if (part.mimeType === 'text/plain' && part.body?.data) {
        return decodeBase64Url(part.body.data);
      }
    }
    for (const part of payload.parts) {
      const nested = extractGmailBodyText(part);
      if (nested) return nested;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data) {
    return decodeBase64Url(payload.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, '')
      .replace(/<script[\s\S]*?<\/script>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (payload.body?.data) {
    return decodeBase64Url(payload.body.data);
  }
  return '';
}

export interface GoogleDocStructuralElement {
  paragraph?: {
    elements?: Array<{
      textRun?: {
        content?: string;
      };
    }>;
  };
  table?: {
    tableRows?: Array<{
      tableCells?: Array<{
        content?: GoogleDocStructuralElement[];
      }>;
    }>;
  };
}

export interface GoogleDocLike {
  body?: {
    content?: GoogleDocStructuralElement[];
  };
}

/**
 * Extract plain text from a Google Docs API document JSON object.
 */
export function extractGoogleDocText(doc: GoogleDocLike | undefined): string {
  const content = doc?.body?.content;
  if (!content || !Array.isArray(content)) return '';

  const chunks: string[] = [];

  const visit = (elements: GoogleDocStructuralElement[]) => {
    for (const el of elements) {
      if (el.paragraph?.elements) {
        for (const pe of el.paragraph.elements) {
          if (typeof pe.textRun?.content === 'string') {
            chunks.push(pe.textRun.content);
          }
        }
      } else if (el.table?.tableRows) {
        for (const row of el.table.tableRows) {
          const cells: string[] = [];
          for (const cell of row.tableCells ?? []) {
            if (cell.content) {
              const inner = extractGoogleDocText({ body: { content: cell.content } }).trim();
              cells.push(inner);
            }
          }
          if (cells.some(Boolean)) {
            chunks.push(`${cells.join(' | ')}\n`);
          }
        }
      }
    }
  };

  visit(content);
  return chunks.join('').replace(/\n{3,}/g, '\n\n').trim();
}

export type WorkspaceErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'chat_app_not_configured'
  | 'not_found'
  | 'rate_limited'
  | 'api_error';

export interface ClassifiedWorkspaceError {
  kind: WorkspaceErrorKind;
  requiresReauth: boolean;
  isChatSetupIssue: boolean;
  consoleUrl?: string;
}

/**
 * Classify HTTP error responses from Google Workspace REST APIs.
 */
export function classifyWorkspaceHttpError(
  service: WorkspaceTab | 'drive',
  status: number,
  message: string,
): ClassifiedWorkspaceError {
  const lower = message.toLowerCase();

  if (status === 401) {
    return {
      kind: 'unauthorized',
      requiresReauth: true,
      isChatSetupIssue: false,
    };
  }

  if (
    service === 'chat' &&
    (status === 404 ||
      lower.includes('google chat app not found') ||
      lower.includes('chat app not configured') ||
      lower.includes('hangouts-chat'))
  ) {
    return {
      kind: 'chat_app_not_configured',
      requiresReauth: false,
      isChatSetupIssue: true,
      consoleUrl: CHAT_CONFIG_CONSOLE_URL,
    };
  }

  if (status === 403) {
    return {
      kind: 'forbidden',
      requiresReauth: lower.includes('insufficient authentication scopes') || lower.includes('insufficient permissions'),
      isChatSetupIssue: service === 'chat' && lower.includes('chat app'),
      consoleUrl: service === 'chat' ? CHAT_CONFIG_CONSOLE_URL : undefined,
    };
  }

  if (status === 404) {
    return {
      kind: 'not_found',
      requiresReauth: false,
      isChatSetupIssue: false,
    };
  }

  if (status === 429) {
    return {
      kind: 'rate_limited',
      requiresReauth: false,
      isChatSetupIssue: false,
    };
  }

  return {
    kind: 'api_error',
    requiresReauth: false,
    isChatSetupIssue: false,
  };
}

/**
 * Format an ISO date or date-only string for Calendar event display.
 */
export function formatEventTimeRange(
  start: { dateTime?: string; date?: string } | undefined,
  end: { dateTime?: string; date?: string } | undefined,
  locale: string,
): string {
  if (!start) return '';
  if (start.date && !start.dateTime) {
    return start.date;
  }
  if (!start.dateTime) return '';
  const startDate = new Date(start.dateTime);
  if (Number.isNaN(startDate.getTime())) return start.dateTime;

  const dateFmt = new Intl.DateTimeFormat(locale, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  });
  const timeFmt = new Intl.DateTimeFormat(locale, {
    hour: '2-digit',
    minute: '2-digit',
  });

  const datePart = dateFmt.format(startDate);
  const startTime = timeFmt.format(startDate);
  if (!end?.dateTime) return `${datePart} · ${startTime}`;
  const endDate = new Date(end.dateTime);
  if (Number.isNaN(endDate.getTime())) return `${datePart} · ${startTime}`;
  return `${datePart} · ${startTime} – ${timeFmt.format(endDate)}`;
}
