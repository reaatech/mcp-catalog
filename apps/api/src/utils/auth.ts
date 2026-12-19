import { randomBytes, randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { and, eq, isNull } from 'drizzle-orm';
import jwt, { type Secret, type SignOptions } from 'jsonwebtoken';
import { env } from '../config.js';
import { db } from '../db/index.js';
import { refreshTokenFamilies, type User } from '../db/schema.js';

export type TokenType = 'access' | 'refresh';

export interface TokenPayload {
  userId: string;
  email: string;
  role: string;
  typ: TokenType;
  family?: string;
  jti?: string;
}

function signToken(user: User, typ: TokenType): string {
  const payload: TokenPayload = {
    userId: user.id,
    email: user.email,
    role: user.role,
    typ,
  };
  const expiresIn = typ === 'access' ? env.JWT_EXPIRES_IN : env.JWT_REFRESH_EXPIRES_IN;
  return jwt.sign(payload, env.JWT_SECRET as Secret, {
    expiresIn: expiresIn as SignOptions['expiresIn'],
  });
}

export function generateToken(user: User): string {
  return signToken(user, 'access');
}

export function generateRefreshToken(user: User): string {
  return signToken(user, 'refresh');
}

export function generateFamilyId(): string {
  return randomBytes(32).toString('hex');
}

export async function createRefreshTokenFamily(
  userId: string,
): Promise<{ familyId: string; token: string }> {
  const familyId = generateFamilyId();
  const tokenId = randomUUID();
  const token = jwt.sign(
    { userId, family: familyId, typ: 'refresh' as const },
    env.JWT_SECRET as Secret,
    { expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'], jwtid: tokenId },
  );
  await db.insert(refreshTokenFamilies).values({
    userId,
    family: familyId,
    tokenId,
  });
  return { familyId, token };
}

export async function rotateRefreshToken(
  userId: string,
  familyId: string,
  tokenId: string,
): Promise<{ token: string } | null> {
  return db.transaction(async (tx) => {
    const now = new Date();
    const [existing] = await tx
      .update(refreshTokenFamilies)
      .set({ revoked: now })
      .where(
        and(
          eq(refreshTokenFamilies.tokenId, tokenId),
          eq(refreshTokenFamilies.family, familyId),
          eq(refreshTokenFamilies.userId, userId),
          isNull(refreshTokenFamilies.revoked),
        ),
      )
      .returning();

    if (!existing) {
      await tx
        .update(refreshTokenFamilies)
        .set({ revoked: now })
        .where(
          and(eq(refreshTokenFamilies.family, familyId), isNull(refreshTokenFamilies.revoked)),
        );
      return null;
    }

    const nextTokenId = randomUUID();
    await tx.insert(refreshTokenFamilies).values({
      userId,
      family: familyId,
      tokenId: nextTokenId,
    });

    const token = jwt.sign(
      { userId, family: familyId, typ: 'refresh' as const },
      env.JWT_SECRET as Secret,
      { expiresIn: env.JWT_REFRESH_EXPIRES_IN as SignOptions['expiresIn'], jwtid: nextTokenId },
    );

    return { token };
  });
}

export async function revokeRefreshTokenFamily(familyId: string): Promise<void> {
  await db
    .update(refreshTokenFamilies)
    .set({ revoked: new Date() })
    .where(and(eq(refreshTokenFamilies.family, familyId), isNull(refreshTokenFamilies.revoked)));
}

export function verifyToken(token: string, expectedType: TokenType = 'access'): TokenPayload {
  const payload = jwt.verify(token, env.JWT_SECRET, { algorithms: ['HS256'] }) as TokenPayload;
  if (payload.typ !== expectedType) {
    throw new Error(`Invalid token type: expected ${expectedType}, got ${payload.typ}`);
  }
  return payload;
}

export function validatePasswordComplexity(password: string): boolean {
  const hasUpper = /[A-Z]/.test(password);
  const hasLower = /[a-z]/.test(password);
  const hasDigit = /[0-9]/.test(password);
  const hasSpecial = /[^A-Za-z0-9]/.test(password);
  return hasUpper && hasLower && hasDigit && hasSpecial;
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, env.API_KEY_HASH_ROUNDS);
}

export async function comparePassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export const API_KEY_PREFIX_LEN = 16;

export function apiKeyPrefix(key: string): string {
  return key.slice(0, API_KEY_PREFIX_LEN);
}

export async function generateApiKey(): Promise<{ key: string; prefix: string; hash: string }> {
  const key = `mcp_${randomBytes(32).toString('hex')}`;
  const hash = await bcrypt.hash(key, env.API_KEY_HASH_ROUNDS);
  return { key, prefix: apiKeyPrefix(key), hash };
}

export async function verifyApiKey(key: string, hash: string): Promise<boolean> {
  return bcrypt.compare(key, hash);
}
