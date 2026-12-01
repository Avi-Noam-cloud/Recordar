/**
 * Firestore Security Rules Test Specification (Phase 0 TDD)
 * Validates all 12 "Dirty Dozen" adversarial payloads against firestore.rules.
 */

export interface SecurityTestCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  auth: { uid: string; email_verified: boolean } | null;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED' | 'ALLOW';
}

export const DIRTY_DOZEN_TESTS: SecurityTestCase[] = [
  {
    id: 1,
    name: 'Unauthenticated read of private recording',
    operation: 'get',
    path: '/users/alice/recordings/rec_01',
    auth: null,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Unverified email user attempting profile creation',
    operation: 'create',
    path: '/users/alice',
    auth: { uid: 'alice', email_verified: false },
    payload: { uid: 'alice', email: 'alice@example.com' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Cross-tenant PII read on /users/{userId}',
    operation: 'get',
    path: '/users/alice',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'User collection list scraping attempt',
    operation: 'list',
    path: '/users',
    auth: { uid: 'bob', email_verified: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Identity spoofing via mismatched ownerId on create',
    operation: 'create',
    path: '/users/alice/recordings/rec_02',
    auth: { uid: 'alice', email_verified: true },
    payload: { id: 'rec_02', ownerId: 'bob', title: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow ghost field injection on update',
    operation: 'update',
    path: '/users/alice/recordings/rec_01',
    auth: { uid: 'alice', email_verified: true },
    payload: { title: 'Updated', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'ID poisoning with invalid characters or excessive length',
    operation: 'create',
    path: '/users/alice/recordings/' + 'a'.repeat(180),
    auth: { uid: 'alice', email_verified: true },
    payload: { id: 'a'.repeat(180), ownerId: 'alice' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Immortal field tampering on recording update',
    operation: 'update',
    path: '/users/alice/recordings/rec_01',
    auth: { uid: 'alice', email_verified: true },
    payload: { ownerId: 'bob', createdAt: '1999-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Client timestamp forgery not matching request.time',
    operation: 'create',
    path: '/users/alice/recordings/rec_03',
    auth: { uid: 'alice', email_verified: true },
    payload: { id: 'rec_03', ownerId: 'alice', createdAt: '2020-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Value poisoning with wrong type or oversized title on update',
    operation: 'update',
    path: '/users/alice/recordings/rec_01',
    auth: { uid: 'alice', email_verified: true },
    payload: { title: 'x'.repeat(250) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Denial-of-wallet oversized array injection',
    operation: 'create',
    path: '/users/alice/recordings/rec_04',
    auth: { uid: 'alice', email_verified: true },
    payload: { id: 'rec_04', ownerId: 'alice', tags: Array(25).fill('tag') },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Orphaned audio chunk or immutable audio chunk update',
    operation: 'update',
    path: '/users/alice/recordings/rec_01/audioChunks/chunk_0',
    auth: { uid: 'alice', email_verified: true },
    payload: { data: 'tampered_base64' },
    expected: 'PERMISSION_DENIED',
  },
];
