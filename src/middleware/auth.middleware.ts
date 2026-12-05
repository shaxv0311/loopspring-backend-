import { and, eq, isNull } from 'drizzle-orm';
import { cache } from '../cache/dragonfly';
import { CacheKeys } from '../cache/keys';
import { db } from '../db';
import { employees, sessions, users } from '../db/schema';
import type { Role } from '../constants/roles';
import { ForbiddenError, UnauthorizedError } from '../utils/errors';
import { verifyAccessToken } from '../utils/jwt';

export interface AuthContextUser {
  userId: string;
  sessionId: string;
  role: Role;
  employeeId: string | null;
  email: string;
  employeeCode: string;
  fullName: string;
  mustChangePassword: boolean;
}

export async function authenticateRequest(authHeader?: string | null): Promise<AuthContextUser> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new UnauthorizedError('Missing or invalid Authorization header', 'UNAUTHORIZED');
  }
  const token = authHeader.slice(7).trim();
  if (!token) {
    throw new UnauthorizedError('Missing access token', 'UNAUTHORIZED');
  }

  let payload;
  try {
    payload = await verifyAccessToken(token);
  } catch {
    throw new UnauthorizedError('Access token expired or invalid', 'TOKEN_EXPIRED');
  }

  // Check Dragonfly session & user-wide revocation timestamps
  const [sessionRevoked, revokedBeforeStr] = await Promise.all([
    cache.get(CacheKeys.revokedSession(payload.sessionId)),
    cache.get(CacheKeys.revokedUserBefore(payload.sub)),
  ]);

  if (sessionRevoked) {
    throw new UnauthorizedError('Session has been revoked', 'SESSION_REVOKED');
  }

  if (revokedBeforeStr && payload.iat) {
    const revokedBefore = Number(revokedBeforeStr);
    if (payload.iat <= revokedBefore) {
      throw new UnauthorizedError('Session invalidated. Please sign in again.', 'SESSION_REVOKED');
    }
  }

  // Verify active session & active user in PostgreSQL
  const [row] = await db
    .select({
      userId: users.id,
      email: users.email,
      role: users.role,
      employeeCode: users.employeeCode,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      employeeId: employees.id,
      fullName: employees.fullName,
      sessionRevokedAt: sessions.revokedAt,
      sessionExpiresAt: sessions.expiresAt,
    })
    .from(users)
    .leftJoin(employees, eq(employees.userId, users.id))
    .innerJoin(
      sessions,
      and(eq(sessions.id, payload.sessionId), eq(sessions.userId, users.id))
    )
    .where(and(eq(users.id, payload.sub), isNull(sessions.revokedAt)))
    .limit(1);

  if (!row || !row.isActive) {
    throw new UnauthorizedError('Session is no longer active', 'SESSION_REVOKED');
  }

  if (row.sessionExpiresAt && row.sessionExpiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError('Session expired', 'SESSION_EXPIRED');
  }

  return {
    userId: row.userId,
    sessionId: payload.sessionId,
    role: row.role as Role,
    employeeId: row.employeeId ?? null,
    email: row.email,
    employeeCode: row.employeeCode,
    fullName: row.fullName ?? row.email,
    mustChangePassword: row.mustChangePassword,
  };
}

export function requireRoles(user: AuthContextUser, allowedRoles: readonly Role[]): void {
  if (!allowedRoles.includes(user.role)) {
    throw new ForbiddenError(`Role ${user.role} is not permitted to access this resource`);
  }
}

export function requirePasswordChanged(user: AuthContextUser): void {
  if (user.mustChangePassword) {
    throw new ForbiddenError('Password change is required before accessing application resources');
  }
}
