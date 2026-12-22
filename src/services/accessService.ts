import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';

import {
  ADMIN_EMAIL,
  ADMIN_EMAILS,
  ALLOWED_EMAILS,
  isAdminEmail,
  isAllowedEmail,
} from './accessAllowlist';

export { ADMIN_EMAIL, ADMIN_EMAILS, ALLOWED_EMAILS, isAdminEmail, isAllowedEmail };

const ACCESS_CONFIG_COLLECTION = 'appConfig';
const ACCESS_CONFIG_ID = 'access';
const ACCESS_USERS_COLLECTION = 'accessUsers';

export interface AccessConfig {
  locked: boolean;
  requireAllowlist: boolean;
  lockMessage: string;
}

export type AccessUserStatus = 'allowed' | 'blocked';

export interface AccessUserEntry {
  id: string;
  emailLower: string;
  label?: string;
  status: AccessUserStatus;
  updatedAt?: string;
}

export const DEFAULT_ACCESS_CONFIG: AccessConfig = {
  locked: false,
  requireAllowlist: false,
  lockMessage: '',
};

export async function hashEmailForAccess(email: string): Promise<string> {
  const normalized = email.trim().toLowerCase();
  const encoded = new TextEncoder().encode(normalized);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function fetchAccessConfig(): Promise<AccessConfig> {
  const ref = doc(db, ACCESS_CONFIG_COLLECTION, ACCESS_CONFIG_ID);
  const snap = await getDoc(ref);
  if (!snap.exists()) {
    return DEFAULT_ACCESS_CONFIG;
  }
  const data = snap.data() as Partial<AccessConfig>;
  return {
    locked: Boolean(data.locked),
    requireAllowlist: Boolean(data.requireAllowlist),
    lockMessage: typeof data.lockMessage === 'string' ? data.lockMessage.slice(0, 240) : '',
  };
}

export async function saveAccessConfig(patch: AccessConfig): Promise<void> {
  const user = auth.currentUser;
  if (!user || !isAdminEmail(user.email) || !user.emailVerified) {
    throw new Error('Solo el administrador autorizado puede modificar el control de acceso.');
  }
  const ref = doc(db, ACCESS_CONFIG_COLLECTION, ACCESS_CONFIG_ID);
  const existing = await getDoc(ref);
  const payload = {
    locked: Boolean(patch.locked),
    requireAllowlist: Boolean(patch.requireAllowlist),
    lockMessage: patch.lockMessage.trim().slice(0, 240),
    updatedAt: serverTimestamp(),
  };
  if (existing.exists()) {
    await updateDoc(ref, payload);
  } else {
    await setDoc(ref, payload);
  }
}

export async function checkUserAccessStatus(email: string): Promise<AccessUserStatus | null> {
  const id = await hashEmailForAccess(email);
  const ref = doc(db, ACCESS_USERS_COLLECTION, id);
  const snap = await getDoc(ref);
  if (!snap.exists()) return null;
  const status = snap.data()?.status;
  return status === 'allowed' || status === 'blocked' ? status : null;
}

export async function listAccessUsers(): Promise<AccessUserEntry[]> {
  const snap = await getDocs(collection(db, ACCESS_USERS_COLLECTION));
  const entries: AccessUserEntry[] = [];
  snap.forEach((docSnap) => {
    const data = docSnap.data();
    const updatedAt =
      data.updatedAt && typeof data.updatedAt.toDate === 'function'
        ? (data.updatedAt.toDate() as Date).toISOString()
        : undefined;
    entries.push({
      id: docSnap.id,
      emailLower: String(data.emailLower || ''),
      label: typeof data.label === 'string' ? data.label : undefined,
      status: data.status === 'blocked' ? 'blocked' : 'allowed',
      updatedAt,
    });
  });
  return entries.sort((a, b) => a.emailLower.localeCompare(b.emailLower));
}

export async function upsertAccessUser(
  email: string,
  status: AccessUserStatus,
  label?: string
): Promise<AccessUserEntry> {
  const emailLower = email.trim().toLowerCase();
  if (!emailLower || !emailLower.includes('@') || emailLower.length > 254) {
    throw new Error('Ingresa un correo electrónico válido.');
  }
  const cleanLabel = (label || '').trim().slice(0, 80);
  const id = await hashEmailForAccess(emailLower);
  const ref = doc(db, ACCESS_USERS_COLLECTION, id);
  const existing = await getDoc(ref);

  if (existing.exists()) {
    const updatePayload: Record<string, unknown> = {
      emailLower,
      status,
      updatedAt: serverTimestamp(),
    };
    if (cleanLabel) {
      updatePayload.label = cleanLabel;
    }
    await updateDoc(ref, updatePayload);
  } else {
    const createPayload: Record<string, unknown> = {
      emailLower,
      status,
      updatedAt: serverTimestamp(),
    };
    if (cleanLabel) {
      createPayload.label = cleanLabel;
    }
    await setDoc(ref, createPayload);
  }

  return {
    id,
    emailLower,
    label: cleanLabel || undefined,
    status,
    updatedAt: new Date().toISOString(),
  };
}

export async function deleteAccessUser(entryId: string): Promise<void> {
  await deleteDoc(doc(db, ACCESS_USERS_COLLECTION, entryId));
}
