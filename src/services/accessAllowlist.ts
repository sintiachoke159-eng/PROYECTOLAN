export const ADMIN_EMAILS = [
  'yanep721@gmail.com',
  'gugup4087@gmail.com',
] as const;

/** Keep primary constant exported for compatibility with existing imports. */
export const ADMIN_EMAIL = ADMIN_EMAILS[0];

/**
 * Exact allowlist of Google accounts authorized to access DRCK EVENTO.
 * Kept strictly in sync with `isAllowedEmail()` in `firestore.rules`.
 */
export const ALLOWED_EMAILS = [
  'you222029@gmail.com',
  'rusoakino@gmail.com',
  'beivicruz159@gmail.com',
  'yanep721@gmail.com',
  'gugup4087@gmail.com',
  'psusu159@gmail.com',
  'sensigamer158@gmail.com',
  'yakelin15963@gmail.com',
  'yulisaaveizaga@gmail.com',
  'fonsifc258@gmail.com',
  'lilianafc258@gmail.com',
  'rrrayan369@gmail.com',
  'ruislino159@gmail.com',
  'sintiachoke159@gmail.com',
  'hanelinguzma147@gmail.com',
] as const;

const ADMIN_EMAIL_SET = new Set<string>(ADMIN_EMAILS);
const ALLOWED_EMAIL_SET = new Set<string>(ALLOWED_EMAILS);

export function normalizeAccessEmail(email: string | null | undefined): string {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

export function isAdminEmail(email: string | null | undefined): boolean {
  const normalized = normalizeAccessEmail(email);
  return Boolean(normalized) && ADMIN_EMAIL_SET.has(normalized);
}

export function isAllowedEmail(email: string | null | undefined): boolean {
  const normalized = normalizeAccessEmail(email);
  return Boolean(normalized) && ALLOWED_EMAIL_SET.has(normalized);
}
