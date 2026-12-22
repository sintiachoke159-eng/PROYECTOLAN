import { SAVED_ARTISTS_PHOTO_KEY } from '../data/savedArtists';
import {
  mergeRemoteArtistPhotoMap,
  mergeRemoteArtistProfiles,
} from './driveCloudHydration';
import { kvGet, kvSet } from './localAudioStore';

export const ARTIST_PROFILES_UPDATED_EVENT = 'drck:artist-profiles-updated';

export interface CustomArtistProfile {
  key: string;
  name: string;
  photoUrl?: string;
  genre?: string;
  bio?: string;
  createdAt: string;
  updatedAt: string;
}

const CUSTOM_PROFILES_KEY = 'drck_custom_artist_profiles_v1';

export function normalizeArtistProfileKey(name: string): string {
  return name.trim().toLowerCase();
}

let idbPhotoMapLoaded = false;
let idbPhotoMapHydratePromise: Promise<void> | null = null;
let cachedPhotoMapRaw: string | null = null;
let cachedPhotoMap: Record<string, string> = {};
let cachedProfilesRaw: string | null = null;
let cachedProfiles: CustomArtistProfile[] = [];

function hasBrowserIndexedDb(): boolean {
  return typeof window !== 'undefined' && typeof indexedDB !== 'undefined' && indexedDB !== null;
}

function sanitizePhotoMap(parsed: unknown): Record<string, string> {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    if (typeof v === 'string' && v.trim()) {
      out[normalizeArtistProfileKey(k)] = v.trim();
    }
  }
  return out;
}

function readLegacyLocalStoragePhotoMap(): Record<string, string> | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(SAVED_ARTISTS_PHOTO_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    const clean = sanitizePhotoMap(parsed);
    return Object.keys(clean).length > 0 ? clean : null;
  } catch {
    return null;
  }
}

function writePhotoMapToStore(next: Record<string, string>): void {
  cachedPhotoMap = next;
  try {
    cachedPhotoMapRaw = JSON.stringify(next);
  } catch {
    cachedPhotoMapRaw = null;
  }
  if (hasBrowserIndexedDb()) {
    void kvSet(SAVED_ARTISTS_PHOTO_KEY, next)
      .then(() => {
        try {
          window.localStorage.removeItem(SAVED_ARTISTS_PHOTO_KEY);
        } catch {
          // ignore
        }
      })
      .catch(() => {
        try {
          if (cachedPhotoMapRaw !== null) {
            window.localStorage.setItem(SAVED_ARTISTS_PHOTO_KEY, cachedPhotoMapRaw);
          }
        } catch {
          // ignore quota errors
        }
      });
    return;
  }
  try {
    if (cachedPhotoMapRaw !== null) {
      window.localStorage.setItem(SAVED_ARTISTS_PHOTO_KEY, cachedPhotoMapRaw);
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Hydrate the saved artist photos cache from IndexedDB and migrate any legacy
 * `deezer_artistas_fotos_v1` entry from localStorage on first run.
 */
export function hydrateArtistPhotoMapFromIdb(): Promise<void> {
  if (!hasBrowserIndexedDb()) return Promise.resolve();
  if (idbPhotoMapLoaded) return Promise.resolve();
  if (idbPhotoMapHydratePromise) return idbPhotoMapHydratePromise;

  idbPhotoMapHydratePromise = (async () => {
    try {
      const fromIdb = sanitizePhotoMap(await kvGet<Record<string, string>>(SAVED_ARTISTS_PHOTO_KEY));
      const legacy = readLegacyLocalStoragePhotoMap();
      const base = Object.keys(cachedPhotoMap).length > 0 ? { ...fromIdb, ...cachedPhotoMap } : fromIdb;

      if (legacy) {
        const merged = { ...legacy, ...base };
        cachedPhotoMap = merged;
        try {
          cachedPhotoMapRaw = JSON.stringify(merged);
        } catch {
          cachedPhotoMapRaw = null;
        }
        await kvSet(SAVED_ARTISTS_PHOTO_KEY, merged);
        try {
          window.localStorage.removeItem(SAVED_ARTISTS_PHOTO_KEY);
        } catch {
          // ignore
        }
        idbPhotoMapLoaded = true;
        emitArtistProfilesUpdated();
        return;
      }

      if (Object.keys(fromIdb).length > 0) {
        cachedPhotoMap = base;
        try {
          cachedPhotoMapRaw = JSON.stringify(base);
        } catch {
          cachedPhotoMapRaw = null;
        }
        emitArtistProfilesUpdated();
      }
      idbPhotoMapLoaded = true;
    } catch {
      // keep legacy localStorage untouched on unexpected IDB error
    } finally {
      idbPhotoMapHydratePromise = null;
    }
  })();

  return idbPhotoMapHydratePromise;
}

function readSavedDirectoryPhotoMap(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  if (idbPhotoMapLoaded || Object.keys(cachedPhotoMap).length > 0) {
    return cachedPhotoMap;
  }
  try {
    const raw = window.localStorage.getItem(SAVED_ARTISTS_PHOTO_KEY);
    if (!raw) {
      if (hasBrowserIndexedDb()) {
        void hydrateArtistPhotoMapFromIdb();
      }
      cachedPhotoMapRaw = null;
      cachedPhotoMap = {};
      return {};
    }
    if (raw === cachedPhotoMapRaw) return cachedPhotoMap;
    const out = sanitizePhotoMap(JSON.parse(raw) as unknown);
    cachedPhotoMapRaw = raw;
    cachedPhotoMap = out;
    if (hasBrowserIndexedDb()) {
      void kvSet(SAVED_ARTISTS_PHOTO_KEY, out)
        .then(() => {
          idbPhotoMapLoaded = true;
          try {
            window.localStorage.removeItem(SAVED_ARTISTS_PHOTO_KEY);
          } catch {
            // ignore
          }
        })
        .catch(() => {});
    }
    return out;
  } catch {
    return {};
  }
}

export function getSavedDirectoryPhoto(name: string): string | undefined {
  const key = normalizeArtistProfileKey(name);
  if (!key) return undefined;
  return readSavedDirectoryPhotoMap()[key];
}

export function emitArtistProfilesUpdated(): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent(ARTIST_PROFILES_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

export function readSavedArtistsPhotoMap(): Record<string, string> {
  return { ...readSavedDirectoryPhotoMap() };
}

export function replaceSavedArtistsPhotoMap(next: Record<string, string>): void {
  if (typeof window === 'undefined') return;
  const clean = sanitizePhotoMap(next);
  idbPhotoMapLoaded = true;
  writePhotoMapToStore(clean);
  emitArtistProfilesUpdated();
}

export function mergeSavedArtistsPhotoMap(incoming: Record<string, string>): boolean {
  if (typeof window === 'undefined') return false;
  const current = readSavedDirectoryPhotoMap();
  const { merged, changed } = mergeRemoteArtistPhotoMap(current, incoming);
  if (!changed) return false;
  idbPhotoMapLoaded = true;
  writePhotoMapToStore(merged);
  emitArtistProfilesUpdated();
  return true;
}

export function setSavedArtistsPhotoEntry(artistName: string, photoUrl: string): void {
  const key = normalizeArtistProfileKey(artistName);
  const url = photoUrl.trim();
  if (typeof window === 'undefined' || !key || !url) return;
  const next = { ...readSavedDirectoryPhotoMap(), [key]: url };
  idbPhotoMapLoaded = true;
  writePhotoMapToStore(next);
  emitArtistProfilesUpdated();
}

function persistProfiles(list: CustomArtistProfile[]): void {
  if (typeof window === 'undefined') return;
  try {
    const raw = JSON.stringify(list);
    window.localStorage.setItem(CUSTOM_PROFILES_KEY, raw);
    cachedProfilesRaw = raw;
    cachedProfiles = list;
    emitArtistProfilesUpdated();
  } catch {
    // ignore storage quota errors
  }
}

export function listCustomArtistProfiles(): CustomArtistProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CUSTOM_PROFILES_KEY);
    if (!raw) {
      cachedProfilesRaw = null;
      cachedProfiles = [];
      return [];
    }
    if (raw === cachedProfilesRaw) return cachedProfiles;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const out: CustomArtistProfile[] = [];
    const seen = new Set<string>();
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Partial<CustomArtistProfile>;
      const name = typeof obj.name === 'string' ? obj.name.trim() : '';
      const key = normalizeArtistProfileKey(name);
      if (!name || !key || seen.has(key)) continue;
      seen.add(key);
      out.push({
        key,
        name,
        ...(typeof obj.photoUrl === 'string' && obj.photoUrl.trim()
          ? { photoUrl: obj.photoUrl.trim() }
          : {}),
        ...(typeof obj.genre === 'string' && obj.genre.trim()
          ? { genre: obj.genre.trim() }
          : {}),
        ...(typeof obj.bio === 'string' && obj.bio.trim() ? { bio: obj.bio.trim() } : {}),
        createdAt:
          typeof obj.createdAt === 'string' && obj.createdAt
            ? obj.createdAt
            : new Date().toISOString(),
        updatedAt:
          typeof obj.updatedAt === 'string' && obj.updatedAt
            ? obj.updatedAt
            : new Date().toISOString(),
      });
    }
    cachedProfilesRaw = raw;
    cachedProfiles = out;
    return out;
  } catch {
    return [];
  }
}

export function upsertCustomArtistProfile(input: {
  name: string;
  photoUrl?: string | null;
  genre?: string | null;
  bio?: string | null;
}): { profile: CustomArtistProfile | null; profiles: CustomArtistProfile[] } {
  const name = input.name.trim();
  const key = normalizeArtistProfileKey(name);
  const current = listCustomArtistProfiles();
  if (!name || !key) return { profile: null, profiles: current };

  const now = new Date().toISOString();
  const existingIdx = current.findIndex((p) => p.key === key);
  const existing = existingIdx >= 0 ? current[existingIdx] : undefined;
  const fallbackPhoto = getSavedDirectoryPhoto(name);

  const nextPhoto =
    input.photoUrl === null
      ? undefined
      : typeof input.photoUrl === 'string' && input.photoUrl.trim()
        ? input.photoUrl.trim()
        : existing?.photoUrl || fallbackPhoto;

  const nextGenre =
    input.genre === null
      ? undefined
      : typeof input.genre === 'string'
        ? input.genre.trim() || undefined
        : existing?.genre;

  const nextBio =
    input.bio === null
      ? undefined
      : typeof input.bio === 'string'
        ? input.bio.trim() || undefined
        : existing?.bio;

  const profile: CustomArtistProfile = {
    key,
    name: existing?.name || name,
    ...(nextPhoto ? { photoUrl: nextPhoto } : {}),
    ...(nextGenre ? { genre: nextGenre } : {}),
    ...(nextBio ? { bio: nextBio } : {}),
    createdAt: existing?.createdAt || now,
    updatedAt: now,
  };

  const nextList =
    existingIdx >= 0
      ? current.map((p, i) => (i === existingIdx ? profile : p))
      : [...current, profile];
  persistProfiles(nextList);
  return { profile, profiles: nextList };
}

export function upsertManyCustomArtistProfiles(names: readonly string[]): {
  addedCount: number;
  profiles: CustomArtistProfile[];
} {
  const current = listCustomArtistProfiles();
  const photoMap = readSavedDirectoryPhotoMap();
  const seen = new Set(current.map((p) => p.key));
  const now = new Date().toISOString();
  const additions: CustomArtistProfile[] = [];

  for (const raw of names) {
    const name = raw.trim();
    const key = normalizeArtistProfileKey(name);
    if (!name || !key || seen.has(key)) continue;
    seen.add(key);
    const photoUrl = photoMap[key];
    additions.push({
      key,
      name,
      ...(photoUrl ? { photoUrl } : {}),
      createdAt: now,
      updatedAt: now,
    });
  }

  if (additions.length === 0) return { addedCount: 0, profiles: current };
  const nextList = [...current, ...additions];
  persistProfiles(nextList);
  return { addedCount: additions.length, profiles: nextList };
}

export function removeCustomArtistProfile(keyOrName: string): CustomArtistProfile[] {
  const key = normalizeArtistProfileKey(keyOrName);
  const current = listCustomArtistProfiles();
  const nextList = current.filter((p) => p.key !== key);
  persistProfiles(nextList);
  return nextList;
}

export function mergeCustomArtistProfilesFromCloud(incoming: CustomArtistProfile[]): {
  added: number;
  updated: number;
  profiles: CustomArtistProfile[];
} {
  const current = listCustomArtistProfiles();
  const { merged, added, updated } = mergeRemoteArtistProfiles(current, incoming);
  if (added > 0 || updated > 0) {
    persistProfiles(merged);
  }
  return { added, updated, profiles: merged };
}
