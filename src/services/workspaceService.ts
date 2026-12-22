import { GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import { auth } from '../firebase';
import { emitDrivePanelEvent } from './drivePanelEvents';
import {
  clearInMemoryDriveAccessToken,
  getInMemoryDriveAccessToken,
  getStoredWorkspaceScopesFlag,
  setInMemoryDriveAccessToken,
} from './googleDriveService';
import {
  buildRawMimeEmail,
  classifyWorkspaceHttpError,
  extractGmailBodyText,
  extractGoogleDocText,
  getGmailHeader,
  resolvePickerOrigin,
  WORKSPACE_SCOPES,
  type WorkspaceErrorKind,
  type WorkspaceTab,
} from './workspaceConfig';

export class WorkspaceApiError extends Error {
  status: number;
  kind: WorkspaceErrorKind;
  requiresReauth: boolean;
  isChatSetupIssue: boolean;
  consoleUrl?: string;

  constructor(
    service: WorkspaceTab | 'drive',
    status: number,
    message: string,
  ) {
    super(message);
    this.name = 'WorkspaceApiError';
    this.status = status;
    const classified = classifyWorkspaceHttpError(service, status, message);
    this.kind = classified.kind;
    this.requiresReauth = classified.requiresReauth;
    this.isChatSetupIssue = classified.isChatSetupIssue;
    this.consoleUrl = classified.consoleUrl;
  }
}

function buildWorkspaceProvider(forceConsent: boolean): GoogleAuthProvider {
  const provider = new GoogleAuthProvider();
  for (const scope of WORKSPACE_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({
    prompt: forceConsent ? 'consent select_account' : 'select_account',
  });
  return provider;
}

/**
 * Keep the OAuth access token strictly in JS memory.
 * Tracks whether the current in-memory token was obtained with Workspace scopes
 * so users who only signed in with Drive can upgrade scopes cleanly when needed.
 */
let hasWorkspaceScopesInSession = false;

export function hasActiveWorkspaceToken(): boolean {
  return Boolean(getInMemoryDriveAccessToken());
}

export function getWorkspaceTokenStatus(): {
  connected: boolean;
  hasFullWorkspaceScopes: boolean;
} {
  const token = getInMemoryDriveAccessToken();
  return {
    connected: Boolean(token),
    hasFullWorkspaceScopes:
      Boolean(token) && (hasWorkspaceScopesInSession || getStoredWorkspaceScopesFlag()),
  };
}

export function clearWorkspaceAccessToken(): void {
  hasWorkspaceScopesInSession = false;
  clearInMemoryDriveAccessToken();
}

export async function signInWorkspaceWithGoogle(options?: {
  forceConsent?: boolean;
}): Promise<{ email: string; displayName: string; photoURL: string | null }> {
  const forceConsent = Boolean(options?.forceConsent);
  let result;
  try {
    result = await signInWithPopup(auth, buildWorkspaceProvider(forceConsent));
  } catch (err) {
    const code = (err as { code?: string })?.code ?? '';
    if (
      !forceConsent &&
      (code === 'auth/popup-blocked' || code === 'auth/cancelled-popup-request')
    ) {
      throw err;
    }
    throw err;
  }

  let credential = GoogleAuthProvider.credentialFromResult(result);
  let accessToken = credential?.accessToken ?? null;

  if (!accessToken && !forceConsent) {
    result = await signInWithPopup(auth, buildWorkspaceProvider(true));
    credential = GoogleAuthProvider.credentialFromResult(result);
    accessToken = credential?.accessToken ?? null;
  }

  if (!accessToken) {
    throw new WorkspaceApiError(
      'gmail',
      401,
      'Google did not return an OAuth access token. Please try again and approve permissions.',
    );
  }

  const email = result.user.email ?? '';
  setInMemoryDriveAccessToken(accessToken, 3500, {
    uid: result.user.uid,
    email,
    hasWorkspaceScopes: true,
  });
  hasWorkspaceScopesInSession = true;
  emitDrivePanelEvent('token_acquired', { email });
  emitDrivePanelEvent('auth_reconnected', { email });

  return {
    email,
    displayName: result.user.displayName ?? email,
    photoURL: result.user.photoURL ?? null,
  };
}

export async function signOutWorkspace(): Promise<void> {
  clearWorkspaceAccessToken();
  emitDrivePanelEvent('auth_signed_out', {});
  await signOut(auth);
}

async function workspaceFetch<T>(
  service: WorkspaceTab | 'drive',
  url: string,
  init?: RequestInit,
): Promise<T> {
  const token = getInMemoryDriveAccessToken();
  if (!token) {
    throw new WorkspaceApiError(
      service,
      401,
      'Google Workspace session expired. Please sign in with Google to continue.',
    );
  }

  const headers = new Headers(init?.headers);
  headers.set('Authorization', `Bearer ${token}`);
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(url, { ...init, headers });

  if (!response.ok) {
    let message = `${response.status} ${response.statusText}`;
    try {
      const data = (await response.json()) as {
        error?: { message?: string } | string;
        message?: string;
      };
      if (typeof data?.error === 'string') {
        message = data.error;
      } else if (data?.error?.message) {
        message = data.error.message;
      } else if (data?.message) {
        message = data.message;
      }
    } catch {
      // Keep HTTP status message
    }

    if (response.status === 401) {
      clearWorkspaceAccessToken();
      emitDrivePanelEvent('auth_expired', { message });
    }

    throw new WorkspaceApiError(service, response.status, message);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  const text = await response.text();
  if (!text) return undefined as T;
  return JSON.parse(text) as T;
}

// ---------------------------------------------------------------------------
// Gmail API
// ---------------------------------------------------------------------------

export interface GmailMessageSummary {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  date: string;
  snippet: string;
  labelIds: string[];
}

export interface GmailMessageDetail extends GmailMessageSummary {
  bodyText: string;
}

interface RawGmailMessage {
  id: string;
  threadId: string;
  snippet?: string;
  labelIds?: string[];
  payload?: {
    mimeType?: string;
    headers?: Array<{ name?: string; value?: string }>;
    body?: { data?: string };
    parts?: Array<{
      mimeType?: string;
      body?: { data?: string };
      parts?: Array<{ mimeType?: string; body?: { data?: string } }>;
    }>;
  };
}

function mapGmailMessage(raw: RawGmailMessage): GmailMessageDetail {
  const headers = raw.payload?.headers;
  return {
    id: raw.id,
    threadId: raw.threadId,
    subject: getGmailHeader(headers, 'Subject') || '(No subject)',
    from: getGmailHeader(headers, 'From'),
    to: getGmailHeader(headers, 'To'),
    date: getGmailHeader(headers, 'Date'),
    snippet: raw.snippet ?? '',
    labelIds: raw.labelIds ?? [],
    bodyText: extractGmailBodyText(raw.payload) || raw.snippet || '',
  };
}

export async function listGmailMessages(options?: {
  q?: string;
  maxResults?: number;
}): Promise<GmailMessageSummary[]> {
  const params = new URLSearchParams();
  params.set('maxResults', String(options?.maxResults ?? 20));
  if (options?.q?.trim()) {
    params.set('q', options.q.trim());
  }

  const list = await workspaceFetch<{ messages?: Array<{ id: string; threadId: string }> }>(
    'gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?${params.toString()}`,
  );

  const ids = list.messages ?? [];
  if (ids.length === 0) return [];

  const details = await Promise.all(
    ids.map((m) =>
      workspaceFetch<RawGmailMessage>(
        'gmail',
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(m.id)}?format=metadata&metadataHeaders=Subject&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Date`,
      ),
    ),
  );

  return details.map((raw) => {
    const mapped = mapGmailMessage(raw);
    return {
      id: mapped.id,
      threadId: mapped.threadId,
      subject: mapped.subject,
      from: mapped.from,
      to: mapped.to,
      date: mapped.date,
      snippet: mapped.snippet,
      labelIds: mapped.labelIds,
    };
  });
}

export async function getGmailMessage(id: string): Promise<GmailMessageDetail> {
  const raw = await workspaceFetch<RawGmailMessage>(
    'gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}?format=full`,
  );
  return mapGmailMessage(raw);
}

export async function sendGmailMessage(input: {
  to: string;
  subject: string;
  body: string;
}): Promise<{ id: string; threadId: string }> {
  const raw = buildRawMimeEmail({
    to: input.to,
    subject: input.subject,
    body: input.body,
    from: auth.currentUser?.email ?? undefined,
  });
  return workspaceFetch<{ id: string; threadId: string }>(
    'gmail',
    'https://gmail.googleapis.com/gmail/v1/users/me/messages/send',
    {
      method: 'POST',
      body: JSON.stringify({ raw }),
    },
  );
}

export async function trashGmailMessage(id: string): Promise<void> {
  await workspaceFetch<unknown>(
    'gmail',
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(id)}/trash`,
    { method: 'POST' },
  );
}

// ---------------------------------------------------------------------------
// Google Docs API + Drive Picker
// ---------------------------------------------------------------------------

export interface WorkspaceDriveDoc {
  id: string;
  name: string;
  mimeType: string;
  modifiedTime?: string;
  webViewLink?: string;
  size?: string;
}

export interface GoogleDocContent {
  documentId: string;
  title: string;
  text: string;
  endIndex: number;
}

export async function listGoogleDocs(options?: {
  pageSize?: number;
  query?: string;
}): Promise<WorkspaceDriveDoc[]> {
  const filters = [
    "mimeType = 'application/vnd.google-apps.document'",
    'trashed = false',
  ];
  if (options?.query?.trim()) {
    const escaped = options.query.trim().replace(/\\/g, '\\\\').replace(/'/g, "\\'");
    filters.push(`name contains '${escaped}'`);
  }
  const params = new URLSearchParams({
    q: filters.join(' and '),
    pageSize: String(options?.pageSize ?? 25),
    orderBy: 'modifiedTime desc',
    fields: 'files(id,name,mimeType,modifiedTime,webViewLink,size)',
  });

  const data = await workspaceFetch<{ files?: WorkspaceDriveDoc[] }>(
    'docs',
    `https://www.googleapis.com/drive/v3/files?${params.toString()}`,
  );
  return data.files ?? [];
}

export async function getGoogleDoc(documentId: string): Promise<GoogleDocContent> {
  const doc = await workspaceFetch<{
    documentId: string;
    title?: string;
    body?: {
      content?: Array<{
        endIndex?: number;
        paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
        table?: {
          tableRows?: Array<{
            tableCells?: Array<{
              content?: Array<{
                paragraph?: { elements?: Array<{ textRun?: { content?: string } }> };
              }>;
            }>;
          }>;
        };
      }>;
    };
  }>('docs', `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}`);

  const content = doc.body?.content ?? [];
  const lastEnd = content.reduce((max, el) => Math.max(max, el.endIndex ?? 1), 1);
  return {
    documentId: doc.documentId,
    title: doc.title ?? 'Untitled',
    text: extractGoogleDocText(doc),
    endIndex: Math.max(1, lastEnd - 1),
  };
}

export async function createGoogleDoc(title: string): Promise<{ documentId: string; title: string }> {
  const created = await workspaceFetch<{ documentId: string; title: string }>(
    'docs',
    'https://docs.googleapis.com/v1/documents',
    {
      method: 'POST',
      body: JSON.stringify({ title }),
    },
  );
  return created;
}

export async function appendGoogleDocText(
  documentId: string,
  text: string,
  endIndex: number,
): Promise<void> {
  const insertText = text.endsWith('\n') ? `\n${text}` : `\n${text}\n`;
  await workspaceFetch<unknown>(
    'docs',
    `https://docs.googleapis.com/v1/documents/${encodeURIComponent(documentId)}:batchUpdate`,
    {
      method: 'POST',
      body: JSON.stringify({
        requests: [
          {
            insertText: {
              location: { index: Math.max(1, endIndex) },
              text: insertText,
            },
          },
        ],
      }),
    },
  );
}

export async function trashDriveFile(fileId: string): Promise<void> {
  await workspaceFetch<unknown>(
    'docs',
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({ trashed: true }),
    },
  );
}

interface GooglePickerGlobal {
  load: (api: string, callback: () => void) => void;
}

interface PickerBuilderInstance {
  addView: (view: unknown) => PickerBuilderInstance;
  setOAuthToken: (token: string) => PickerBuilderInstance;
  setOrigin: (origin: string) => PickerBuilderInstance;
  setCallback: (cb: (data: { action: string; docs?: WorkspaceDriveDoc[] }) => void) => PickerBuilderInstance;
  setTitle: (title: string) => PickerBuilderInstance;
  build: () => { setVisible: (visible: boolean) => void };
}

interface GooglePickerApi {
  picker: {
    PickerBuilder: new () => PickerBuilderInstance;
    ViewId: { DOCS: string };
    Action: { PICKED: string; CANCEL: string };
  };
}

let pickerLoadPromise: Promise<void> | null = null;

function loadGooglePickerScript(): Promise<void> {
  const win = window as unknown as { gapi?: GooglePickerGlobal; google?: GooglePickerApi };
  if (win.google?.picker) {
    return Promise.resolve();
  }
  if (pickerLoadPromise) return pickerLoadPromise;

  pickerLoadPromise = new Promise<void>((resolve, reject) => {
    const finishLoad = () => {
      if (!win.gapi) {
        pickerLoadPromise = null;
        reject(new Error('Google API loader unavailable.'));
        return;
      }
      win.gapi.load('picker', () => {
        if (win.google?.picker) {
          resolve();
        } else {
          pickerLoadPromise = null;
          reject(new Error('Failed to load Google Picker library.'));
        }
      });
    };

    const existing = document.querySelector('script[data-google-picker="true"]');
    if (existing) {
      if (win.gapi) {
        finishLoad();
      } else {
        existing.addEventListener('load', finishLoad, { once: true });
        existing.addEventListener(
          'error',
          () => {
            pickerLoadPromise = null;
            reject(new Error('Could not load https://apis.google.com/js/api.js'));
          },
          { once: true },
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.dataset.googlePicker = 'true';
    script.onload = finishLoad;
    script.onerror = () => {
      pickerLoadPromise = null;
      reject(new Error('Could not load Google Picker script.'));
    };
    document.head.appendChild(script);
  });

  return pickerLoadPromise;
}

/**
 * Open the client-side Google Picker widget.
 * Uses `.setOAuthToken()` and `.setOrigin()` with NO developer key.
 */
export async function openGooglePicker(options?: {
  title?: string;
}): Promise<WorkspaceDriveDoc[] | null> {
  const token = getInMemoryDriveAccessToken();
  if (!token) {
    throw new WorkspaceApiError(
      'docs',
      401,
      'Google Workspace session expired. Please sign in with Google to open Picker.',
    );
  }

  await loadGooglePickerScript();
  const win = window as unknown as { google?: GooglePickerApi };
  const pickerApi = win.google?.picker;
  if (!pickerApi) {
    throw new WorkspaceApiError('docs', 500, 'Google Picker failed to initialize.');
  }

  const ancestorOrigins = window.location.ancestorOrigins
    ? Array.from(window.location.ancestorOrigins)
    : undefined;
  const origin = resolvePickerOrigin(ancestorOrigins, window.location.origin);

  return new Promise<WorkspaceDriveDoc[] | null>((resolve) => {
    const picker = new pickerApi.PickerBuilder()
      .addView(pickerApi.ViewId.DOCS)
      .setOAuthToken(token)
      .setOrigin(origin)
      .setTitle(options?.title ?? 'Select Google Drive file')
      .setCallback((data) => {
        if (data.action === pickerApi.Action.PICKED) {
          resolve(
            (data.docs ?? []).map((doc) => ({
              id: doc.id,
              name: doc.name,
              mimeType: doc.mimeType,
              size: doc.size,
              webViewLink: (doc as { url?: string }).url ?? doc.webViewLink,
            })),
          );
        } else if (data.action === pickerApi.Action.CANCEL) {
          resolve(null);
        }
      })
      .build();
    picker.setVisible(true);
  });
}

// ---------------------------------------------------------------------------
// Google Chat API
// ---------------------------------------------------------------------------

export interface ChatSpace {
  name: string;
  displayName?: string;
  spaceType?: string;
  singleUserBotDm?: boolean;
}

export interface ChatMessage {
  name: string;
  text?: string;
  createTime?: string;
  sender?: {
    displayName?: string;
    name?: string;
    type?: string;
  };
}

export async function listChatSpaces(): Promise<ChatSpace[]> {
  const data = await workspaceFetch<{ spaces?: ChatSpace[] }>(
    'chat',
    'https://chat.googleapis.com/v1/spaces?pageSize=25',
  );
  return data.spaces ?? [];
}

export async function listChatMessages(spaceName: string): Promise<ChatMessage[]> {
  const data = await workspaceFetch<{ messages?: ChatMessage[] }>(
    'chat',
    `https://chat.googleapis.com/v1/${spaceName}/messages?pageSize=40`,
  );
  return data.messages ?? [];
}

export async function sendChatMessage(spaceName: string, text: string): Promise<ChatMessage> {
  return workspaceFetch<ChatMessage>(
    'chat',
    `https://chat.googleapis.com/v1/${spaceName}/messages`,
    {
      method: 'POST',
      body: JSON.stringify({ text }),
    },
  );
}

export async function createChatSpace(displayName: string): Promise<ChatSpace> {
  return workspaceFetch<ChatSpace>('chat', 'https://chat.googleapis.com/v1/spaces', {
    method: 'POST',
    body: JSON.stringify({
      spaceType: 'SPACE',
      displayName,
    }),
  });
}

// ---------------------------------------------------------------------------
// Google Calendar API
// ---------------------------------------------------------------------------

export interface CalendarEvent {
  id: string;
  summary?: string;
  description?: string;
  location?: string;
  htmlLink?: string;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
}

export async function listCalendarEvents(options?: {
  timeMin?: string;
  maxResults?: number;
}): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    singleEvents: 'true',
    orderBy: 'startTime',
    maxResults: String(options?.maxResults ?? 25),
    timeMin: options?.timeMin ?? new Date().toISOString(),
  });
  const data = await workspaceFetch<{ items?: CalendarEvent[] }>(
    'calendar',
    `https://www.googleapis.com/calendar/v3/calendars/primary/events?${params.toString()}`,
  );
  return data.items ?? [];
}

export async function createCalendarEvent(input: {
  summary: string;
  description?: string;
  location?: string;
  startIso: string;
  endIso: string;
}): Promise<CalendarEvent> {
  return workspaceFetch<CalendarEvent>(
    'calendar',
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      body: JSON.stringify({
        summary: input.summary,
        description: input.description || undefined,
        location: input.location || undefined,
        start: { dateTime: input.startIso },
        end: { dateTime: input.endIso },
      }),
    },
  );
}

export async function updateCalendarEvent(
  eventId: string,
  input: {
    summary: string;
    description?: string;
    location?: string;
    startIso: string;
    endIso: string;
  },
): Promise<CalendarEvent> {
  return workspaceFetch<CalendarEvent>(
    'calendar',
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify({
        summary: input.summary,
        description: input.description || '',
        location: input.location || '',
        start: { dateTime: input.startIso },
        end: { dateTime: input.endIso },
      }),
    },
  );
}

export async function deleteCalendarEvent(eventId: string): Promise<void> {
  await workspaceFetch<unknown>(
    'calendar',
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(eventId)}`,
    { method: 'DELETE' },
  );
}

// ---------------------------------------------------------------------------
// Google Tasks API
// ---------------------------------------------------------------------------

export interface TaskListSummary {
  id: string;
  title: string;
}

export interface WorkspaceTask {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  updated?: string;
}

export async function listTaskLists(): Promise<TaskListSummary[]> {
  const data = await workspaceFetch<{ items?: TaskListSummary[] }>(
    'tasks',
    'https://tasks.googleapis.com/tasks/v1/users/@me/lists?maxResults=25',
  );
  return data.items ?? [];
}

export async function listTasks(taskListId: string): Promise<WorkspaceTask[]> {
  const params = new URLSearchParams({
    showCompleted: 'true',
    showHidden: 'false',
    maxResults: '50',
  });
  const data = await workspaceFetch<{ items?: WorkspaceTask[] }>(
    'tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks?${params.toString()}`,
  );
  return data.items ?? [];
}

export async function createTask(
  taskListId: string,
  input: { title: string; notes?: string; due?: string },
): Promise<WorkspaceTask> {
  return workspaceFetch<WorkspaceTask>(
    'tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify({
        title: input.title,
        notes: input.notes || undefined,
        due: input.due || undefined,
      }),
    },
  );
}

export async function updateTask(
  taskListId: string,
  taskId: string,
  patch: Partial<Pick<WorkspaceTask, 'title' | 'notes' | 'status' | 'due'>>,
): Promise<WorkspaceTask> {
  return workspaceFetch<WorkspaceTask>(
    'tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(patch),
    },
  );
}

export async function deleteTask(taskListId: string, taskId: string): Promise<void> {
  await workspaceFetch<unknown>(
    'tasks',
    `https://tasks.googleapis.com/tasks/v1/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'DELETE' },
  );
}
