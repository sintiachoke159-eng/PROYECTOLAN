# DRCK EVENTO — Firestore Security Specification

Synchronized with `firestore.rules` (720 lines, `rules_version = '2'`).

## 1. Data Invariants & Global Controls
1. **Global default-deny safety net:** `match /{document=**} { allow read, write: if false; }` is declared first inside `match /databases/{database}/documents`.
2. **Verified token check:** `isVerified()` strictly requires `request.auth != null && ('email_verified' in request.auth.token) && request.auth.token.email_verified == true`.
3. **Allowlist & Admin roles:**
   - `isAllowedEmail()` enforces `isVerified()`, `('email' in request.auth.token)`, string type, and exact membership in the 15-account allowlist.
   - `isOwner(userId)` requires `isAllowedEmail() && request.auth.uid == userId`.
   - `isAdmin()` enforces `isVerified()` and exact membership in the 2 admin accounts (`yanep721@gmail.com`, `gugup4087@gmail.com`).
4. **Path ID hardening:**
   - `isValidId(id)`: `1..128` chars matching `^[a-zA-Z0-9_-]+$` (used on `users`, `localPlaylists`, `playHistory`, `audioCatalog`, `driveBackups`, `accessUsers`, and fixed singletons).
   - `isValidTrackId(id)`: `1..128` chars matching `^[a-zA-Z0-9_:-]+$` (restricted **only** to `localMeta`, `automixEdits`, and `driveSyncRecords` where prefixed track/local IDs legitimately include `:`).
5. **Bounded lists & strings:** `isValidStringList(listVal, maxItems, maxElemLen)` checks total length plus first-element type and `.size() <= maxElemLen`. Every required string enforces explicit min/max `.size()` bounds.
6. **Immutability & strict update keys:** Every `allow update` calls the entity validation helper, checks immutable fields (`ownerId`, `createdAt`, `trackId`/`playlistId`/`entryId`/`localId`/`addedAt`/`emailLower` where applicable), enforces `updatedAt == request.time`, and restricts mutated keys with `incoming().diff(existing()).affectedKeys().hasOnly(...)`.
7. **Master Gate:** Creating documents in any user subcollection requires `exists(/databases/$(database)/documents/users/$(userId))`.
8. **Secure `list` queries:** Every allowed `list` enforces `isOwner(userId) && resource.data.ownerId == request.auth.uid` (or `isAdmin()` on `/accessUsers`). `list` is explicitly denied on `/users`, `/playbackState`, `/driveConfig`, and `/appConfig`.
9. **No blobs or tokens:** Binary audio/video blobs, base64 audio payloads, and OAuth access tokens are never stored in Firestore.
10. **PII isolation evaluation:** `/users/{userId}` does not store email/phone/address; it stores only `displayName`, `photoUrl`, and UI preferences with `allow list: if false` and owner-only `get`. Splitting into `/users/{userId}/private/profile` is only needed if public profiles are added in the future.

## 2. Active Collections & Subcollections (12 Paths)

| Path | Operations | Key Invariants & Limits |
| :--- | :--- | :--- |
| `/users/{userId}` | `get`, `create`, `update`, `delete` (`list`: denied) | `ownerId`, `language` (`es`/`en`), `compactRows`, `crossfadeSeconds` (`0..32`), optional `displayName` (`<= 120`), `photoUrl` (`<= 512`), immutable `ownerId` & `createdAt`, `request.time`. |
| `/users/{userId}/localMeta/{trackId}` | `get`, `list`, `create`, `update`, `delete` | `isValidTrackId`. `name`/`artist` (`1..200`), `album` (`<= 200`), `fileName` (`1..240`), `mimeType` (`1..100`), `tags` (`<= 12`, elem `<= 40`), `artistImageUrl` (`<= 512`), `addedAt` (`1..64`, immutable on update), `liked` bool. |
| `/users/{userId}/localPlaylists/{playlistId}` | `get`, `list`, `create`, `update`, `delete` | `isValidId`. `name` (`1..120`), `description` (`<= 300`), `trackIds` (`<= 100`, elem `<= 128`), immutable `ownerId`, `playlistId`, `createdAt`. **`delete` denied for protected system playlist ID `'pl-liked'`.** |
| `/users/{userId}/playHistory/{entryId}` | `get`, `list`, `create`, `delete` (`update`: denied) | `isValidId`. Immutable entries: `trackId` (`1..128`), `name`/`artist` (`<= 200`), `source` (`local`/`drive`), `coverUrl` (`<= 512`), `durationMs >= 0`, `playedAt == request.time`. |
| `/users/{userId}/audioCatalog/{entryId}` | `get`, `list`, `create`, `update`, `delete` | `isValidId`. Compact audio fingerprint metrics only (no blobs): `fileName` (`1..240`), `sizeBytes >= 0`, optional title/artist/album (`<= 200`), genre (`<= 80`), format (`<= 24`), bounded DSP metrics (`bpm` `20..320`, `mood` enum, `durationSec`/`cueSec`/`outroEndSec` `0..86400`), `analyzedAt` (`1..64`). Immutable `ownerId`, `entryId`, `fileName`, `sizeBytes`. |
| `/users/{userId}/automixEdits/{editId}` | `get`, `list`, `create`, `update`, `delete` | `isValidTrackId`. Non-destructive edits: `trimStartSec`/`trimEndSec`/`loopStartSec`/`loopEndSec` (`0..86400`), `mixOffsetSec` (`-120..120`), `fadeInSec`/`fadeOutSec` (`0..60`), `cues` (`<= 32`, elem `map`), `splits` (`<= 64`, elem `number`), `mutedRegions` (`<= 32`, elem `map`), `loopEnabled` bool. Immutable `ownerId`, `trackId`. |
| `/users/{userId}/playbackState/{stateId}` | `get`, `create`, `update`, `delete` (`list`: denied) | Fixed `stateId == 'current'`. `lastTrackId` (`<= 128`), `lastPositionMs` (`0..86400000`), `queueTrackIds` (`<= 200`, elem `<= 128`). Immutable `ownerId`. |
| `/users/{userId}/driveConfig/{configId}` | `get`, `create`, `update`, `delete` (`list`: denied) | Fixed `configId == 'default'`. `folderIds` map (`<= 32`), `accountEmail` (`<= 254`), `intervalMinutes` (`5..1440`), `includedFolders` (`<= 20`, elem `<= 40`), `maxVersions` (`1..100`), backup booleans, optional ISO timestamps (`<= 64`). No OAuth tokens. Immutable `ownerId`. |
| `/users/{userId}/driveSyncRecords/{recordId}` | `get`, `list`, `create`, `update`, `delete` | `isValidTrackId`. `localId`/`driveFileId` (`1..128`), `name` (`1..240`), `mimeType` (`1..120`), `folderKey` (`1..40`), `sizeBytes` (`0..536870912000`), `version` (`1..100000`), `syncState` enum (`synced`/`pending`/`uploading`/`conflict`/`error`), optional `contentHash` (`<= 128`). Immutable `ownerId`, `localId`. |
| `/users/{userId}/driveBackups/{backupId}` | `get`, `list`, `create`, `delete` (`update`: denied) | `isValidId`. Immutable snapshot index: `driveFileId` (`1..128`), `name` (`1..240`), `kind` (`automatic`/`manual`), `sizeBytes` (`0..536870912000`), `version` (`1..100000`), `itemCount` (`0..1000000`), optional `contentHash` (`<= 128`), `createdAt` (`1..64`). |
| `/appConfig/{configId}` | `get` (public), `create`/`update` (`isAdmin()`) (`list`, `delete`: denied) | Fixed `configId == 'access'`. Non-PII global access gate (`locked`, `requireAllowlist`, optional `lockMessage <= 240`, `updatedAt == request.time`). Used safely by `src/firebase.ts` connectivity check. |
| `/accessUsers/{entryId}` | `get` (admin or matching verified email hash), `list`/`create`/`update`/`delete` (`isAdmin()`) | Keyed by SHA-256 hex digest of lowercased email. `emailLower` (`3..254`, immutable on update), optional `label` (`<= 80`), `status` (`allowed`/`blocked`), `updatedAt == request.time`. |

## 3. Attack Payloads That MUST Return `PERMISSION_DENIED`
1. Unauthenticated read of `/users/alice`.
2. User `bob` reading `/users/alice/localPlaylists/pl1`.
3. User `alice` creating `/users/alice` with `ownerId: "bob"` (identity spoofing).
4. User `alice` creating `/users/alice` with extra shadow field `isAdmin: true`.
5. User `alice` creating `/users/alice/localMeta/t1` with `email_verified: false` or missing `email_verified` claim.
6. User `alice` creating `/users/alice/localMeta/t1` with `tags` array of 50 items (`> 12` limit) or tag string `> 40` chars.
7. User `alice` updating `/users/alice/localMeta/t1` changing immutable `addedAt`, `ownerId`, or `trackId`.
8. User `alice` creating/updating `/users/alice/localPlaylists/pl1` with `101` items in `trackIds` (`> 100` limit).
9. User `alice` deleting protected system playlist `/users/alice/localPlaylists/pl-liked`.
10. User `alice` updating `/users/alice/localPlaylists/pl1` with client-forged `updatedAt != request.time`.
11. User `alice` inserting `:` into a playlist/catalog/backup ID (only allowed on `localMeta`, `automixEdits`, `driveSyncRecords`).
12. User `alice` pushing non-number elements into `automixEdits.splits` or non-map elements into `automixEdits.cues` / `mutedRegions`.
13. User `alice` updating immutable `playHistory` or `driveBackups` documents.
14. User `alice` updating `/appConfig/access` (non-admin attempting to unlock app).
15. User `bob` listing `/accessUsers` or reading another user's `/accessUsers/{hash}`.
16. Non-allowlisted verified user reading/writing `/users/{uid}/driveConfig/default`, `/driveSyncRecords/{id}`, `/driveBackups/{id}`, or `/audioCatalog/{id}`.
17. Any client reading/writing an undeclared path such as `/admins/alice` or `/test/connection`.
