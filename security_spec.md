# Kola Recorder Security Specification

## 1. Data Invariants
1. **Strict PII Isolation**: `/users/{userId}` documents contain Google Account `email`, `displayName`, and `photoURL`. Only the authenticated owner (`request.auth.uid == userId`) can read or write their own profile; listing `/users` is strictly forbidden.
2. **Verified Identity for All Writes**: Every create, update, and delete operation requires `request.auth != null && request.auth.token.email_verified == true`.
3. **Master Gate Relational Integrity**:
   - A recording at `/users/{userId}/recordings/{recordingId}` cannot be created unless the parent `/users/{userId}` document exists and `ownerId == request.auth.uid == userId`.
   - An audio chunk at `/users/{userId}/recordings/{recordingId}/audioChunks/{chunkId}` cannot be created unless the parent recording exists and its `ownerId == request.auth.uid == userId`.
4. **Immutable Ownership & Timestamps**: `uid`, `ownerId`, `id`, `recordingId`, and `createdAt` can never be mutated after creation. `createdAt` and `updatedAt` must equal server `request.time`.
5. **Bounded Payloads (Denial-of-Wallet Guard)**: Every string and array enforces explicit `.size()` ceilings (`title <= 200`, `searchText <= 100000`, `waveform <= 160`, `speakers <= 20`, `segments <= 1500`, `summaryBullets <= 10`, `tags <= 12`, `audioChunk.data <= 350000`, `chunkIndex` in `0..29`).
6. **Zero-Trust Queries**: `allow list` on recordings and audioChunks explicitly verifies `isOwner(userId) && resource.data.ownerId == request.auth.uid` without any `get()` or `exists()` calls.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated Read/Write**: Read `/users/alice/recordings/rec1` with `auth: null`. -> `PERMISSION_DENIED`
2. **Unverified Email Write**: Create `/users/alice` with `auth: { uid: 'alice', token: { email_verified: false } }`. -> `PERMISSION_DENIED`
3. **Cross-Tenant PII Read**: Authenticated user `bob` reads `/users/alice`. -> `PERMISSION_DENIED`
4. **Cross-Tenant User List**: Authenticated user `bob` lists `/users`. -> `PERMISSION_DENIED`
5. **Identity Spoofing on Recording Create**: User `alice` creates `/users/alice/recordings/rec1` with `{ ownerId: 'bob', ... }`. -> `PERMISSION_DENIED`
6. **Shadow Ghost Field Injection**: User `alice` updates `/users/alice/recordings/rec1` adding `{ isAdmin: true }`. -> `PERMISSION_DENIED`
7. **ID Poisoning Attack**: User `alice` creates `/users/alice/recordings/../../etc/passwd` or a 200-char ID. -> `PERMISSION_DENIED`
8. **Immortal Field Tampering**: User `alice` updates `/users/alice/recordings/rec1` changing `createdAt` or `ownerId`. -> `PERMISSION_DENIED`
9. **Client Timestamp Forgery**: User `alice` creates a recording with a backdated `createdAt` not equal to `request.time`. -> `PERMISSION_DENIED`
10. **Value Poisoning on Update**: User `alice` updates `title` to a number `12345` or a 500-character string. -> `PERMISSION_DENIED`
11. **Array Flood / Denial of Wallet**: User `alice` creates a recording with `tags` length 50 or `waveform` length 500. -> `PERMISSION_DENIED`
12. **Orphaned AudioChunk Write / Chunk Mutation**: User `alice` creates an audioChunk under a non-existent recording ID, or attempts to update an existing immutable audioChunk. -> `PERMISSION_DENIED`
