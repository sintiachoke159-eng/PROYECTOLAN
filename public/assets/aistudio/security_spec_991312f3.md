# Firestore Security Specification (Phase 0)

## 1. Data Invariants
1. **Strict Ownership & Verified Google Identity**: Every document under `/users/{userId}/...` requires `request.auth != null`, `request.auth.uid == userId`, and `request.auth.token.email_verified == true`.
2. **PII Isolation**: User email, displayName, and photoURL reside exclusively in `/users/{userId}/private/profile`, readable only via `allow get` by the owner (`allow list` is denied).
3. **Immutable Ownership & Timestamps**: `uid` / `ownerId` and `createdAt` cannot be modified after creation. `createdAt` and `updatedAt` / `playedAt` must equal `request.time`.
4. **Master Gate**: Playlist and recent-track creation under `/users/{userId}` verifies that the parent `/users/{userId}/private/profile` exists (`exists(...)`).
5. **Bounded Payloads**: All strings enforce `.size()` bounds, all IDs match `^[a-zA-Z0-9_-]+$`, and `tracks` arrays are strictly capped at `<= 100` entries.

## 2. Adversarial "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. Unauthenticated read/write to `/users/{userId}/private/profile`.
2. Verified user A attempting to read or write user B's `/users/{userId}/playlists/{playlistId}`.
3. Authenticated user with `email_verified: false` attempting to create a playlist.
4. Spoofed `ownerId` inside `/users/{uidA}/playlists/p1` with `ownerId: uidB`.
5. Oversized `playlistId` (> 128 chars) or invalid characters (`../hack`).
6. Shadow/ghost field injection (`isAdmin: true`) in `UserPrivateProfile` or `UserPlaylist`.
7. Client-forged `createdAt` or `updatedAt` timestamp not equal to `request.time`.
8. Mutating `createdAt` or `ownerId` on playlist update.
9. Oversized `title` (> 120 chars) or `email` (> 200 chars).
10. Unbounded `tracks` list (> 100 elements) or invalid first element (`tracks: [123]`).
11. Cross-user `list` query against `/users/{otherUid}/playlists`.
12. Deleting the `pl-liked` system playlist if protected, or creating a playlist without an existing parent profile.
