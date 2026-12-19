import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { db, pool } from '../../src/db/index.js';
import { refreshTokenFamilies, type User, users } from '../../src/db/schema.js';
import { createRefreshTokenFamily, rotateRefreshToken, verifyToken } from '../../src/utils/auth.js';

let user: User;

beforeEach(async () => {
  [user] = await db
    .insert(users)
    .values({
      email: `refresh-${randomUUID()}@example.com`,
      name: 'Refresh Integration Test',
      role: 'developer',
    })
    .returning();
});

afterEach(async () => {
  if (user) await db.delete(users).where(eq(users.id, user.id));
});

afterAll(async () => {
  await pool.end();
});

describe('refresh token rotation with PostgreSQL', () => {
  it('rotates once and revokes the family when the old token is replayed', async () => {
    const { token, familyId } = await createRefreshTokenFamily(user.id);
    const payload = verifyToken(token, 'refresh');
    expect(payload.jti).toBeDefined();

    const rotated = await rotateRefreshToken(user.id, familyId, payload.jti!);
    expect(rotated?.token).toBeDefined();
    expect(verifyToken(rotated!.token, 'refresh').jti).not.toBe(payload.jti);

    const replay = await rotateRefreshToken(user.id, familyId, payload.jti!);
    expect(replay).toBeNull();
    const rows = await db
      .select()
      .from(refreshTokenFamilies)
      .where(eq(refreshTokenFamilies.family, familyId));
    expect(rows.length).toBe(2);
    expect(rows.every((row) => row.revoked !== null)).toBe(true);
  });

  it('allows only one of two concurrent uses of the same token', async () => {
    const { token, familyId } = await createRefreshTokenFamily(user.id);
    const payload = verifyToken(token, 'refresh');
    const attempts = await Promise.all([
      rotateRefreshToken(user.id, familyId, payload.jti!),
      rotateRefreshToken(user.id, familyId, payload.jti!),
    ]);

    expect(attempts.filter((attempt) => attempt !== null)).toHaveLength(1);
    const activeRows = await db
      .select()
      .from(refreshTokenFamilies)
      .where(eq(refreshTokenFamilies.family, familyId));
    expect(activeRows.every((row) => row.revoked !== null)).toBe(true);
  });
});
