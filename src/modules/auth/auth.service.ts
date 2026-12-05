import crypto from 'node:crypto';
import { and, eq, isNull } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { db } from '../../db';
import { employees, passwordResetRequests, sessions, users } from '../../db/schema';
import type { Role } from '../../constants/roles';
import {
  BadRequestError,
  TooManyRequestsError,
  UnauthorizedError,
} from '../../utils/errors';
import {
  signAccessToken,
  signRefreshToken,
  verifyRefreshToken,
} from '../../utils/jwt';
import {
  encryptPasswordForAdminView,
  hashPassword,
  hashToken,
  verifyPassword,
} from '../../utils/password';
import { recordAuditLog } from '../audit-logs/audit.service';

const LOGIN_MAX_ATTEMPTS = 10;
const LOGIN_WINDOW_SEC = 15 * 60;

export async function loginUser(params: {
  email: string;
  password: string;
  rememberMe?: boolean;
  deviceInfo?: string;
  clientIp: string;
}) {
  const email = params.email.trim().toLowerCase();
  const rateKey = CacheKeys.loginRateLimit(params.clientIp, email);
  const attempts = await cache.incrWithWindow(rateKey, LOGIN_WINDOW_SEC);
  if (attempts > LOGIN_MAX_ATTEMPTS) {
    throw new TooManyRequestsError('Too many login attempts. Please wait 15 minutes.');
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      passwordHash: users.passwordHash,
      role: users.role,
      employeeCode: users.employeeCode,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      themePref: users.themePref,
      notificationsEnabled: users.notificationsEnabled,
      employeeId: employees.id,
      fullName: employees.fullName,
    })
    .from(users)
    .leftJoin(employees, eq(employees.userId, users.id))
    .where(eq(users.email, email))
    .limit(1);

  if (!user || !(await verifyPassword(params.password, user.passwordHash))) {
    throw new UnauthorizedError('Invalid email or password', 'INVALID_CREDENTIALS');
  }

  if (!user.isActive) {
    throw new UnauthorizedError('This employee account is deactivated', 'ACCOUNT_DISABLED');
  }

  await cache.del(rateKey);

  const sessionId = crypto.randomUUID();
  const jti = crypto.randomUUID();
  const ttlDays = params.rememberMe ? 30 : 7;
  const expiresAt = new Date(Date.now() + ttlDays * 24 * 60 * 60 * 1000);

  const refreshToken = await signRefreshToken(
    { sub: user.id, sessionId, jti },
    Boolean(params.rememberMe)
  );
  const accessToken = await signAccessToken({
    sub: user.id,
    sessionId,
    role: user.role as Role,
    employeeId: user.employeeId ?? null,
    email: user.email,
  });

  await db.transaction(async (tx) => {
    await tx.insert(sessions).values({
      id: sessionId,
      userId: user.id,
      refreshTokenHash: hashToken(refreshToken),
      deviceInfo: params.deviceInfo ?? 'LoopSpring Client',
      expiresAt,
    });
    await tx
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, user.id));
  });

  await cache.set(
    CacheKeys.refreshToken(user.id, sessionId),
    hashToken(refreshToken),
    ttlDays * 24 * 60 * 60
  );

  return {
    accessToken,
    refreshToken,
    user: {
      id: user.id,
      employeeId: user.employeeId ?? null,
      employeeCode: user.employeeCode,
      fullName: user.fullName ?? 'System Administrator',
      email: user.email,
      role: user.role as Role,
      mustChangePassword: user.mustChangePassword,
      themePref: user.themePref,
      notificationsEnabled: user.notificationsEnabled,
    },
  };
}

export async function refreshSession(refreshToken: string) {
  let payload;
  try {
    payload = await verifyRefreshToken(refreshToken);
  } catch {
    throw new UnauthorizedError('Refresh token expired or invalid', 'SESSION_EXPIRED');
  }

  const tokenHash = hashToken(refreshToken);
  const [session] = await db
    .select({
      id: sessions.id,
      userId: sessions.userId,
      refreshTokenHash: sessions.refreshTokenHash,
      expiresAt: sessions.expiresAt,
      revokedAt: sessions.revokedAt,
    })
    .from(sessions)
    .where(and(eq(sessions.id, payload.sessionId), eq(sessions.userId, payload.sub)))
    .limit(1);

  if (!session || session.revokedAt || session.expiresAt.getTime() < Date.now()) {
    throw new UnauthorizedError('Session expired. Please sign in again.', 'SESSION_EXPIRED');
  }

  if (session.refreshTokenHash !== tokenHash) {
    // Token reuse detected: revoke session
    await db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(eq(sessions.id, session.id));
    await cache.set(CacheKeys.revokedSession(session.id), '1', 3600);
    throw new UnauthorizedError('Session invalidated due to token mismatch', 'SESSION_REVOKED');
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      role: users.role,
      employeeCode: users.employeeCode,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
      themePref: users.themePref,
      notificationsEnabled: users.notificationsEnabled,
      employeeId: employees.id,
      fullName: employees.fullName,
    })
    .from(users)
    .leftJoin(employees, eq(employees.userId, users.id))
    .where(eq(users.id, payload.sub))
    .limit(1);

  if (!user || !user.isActive) {
    throw new UnauthorizedError('User account inactive', 'ACCOUNT_DISABLED');
  }

  const newRefreshToken = await signRefreshToken({
    sub: user.id,
    sessionId: session.id,
    jti: crypto.randomUUID(),
  });
  const newAccessToken = await signAccessToken({
    sub: user.id,
    sessionId: session.id,
    role: user.role as Role,
    employeeId: user.employeeId ?? null,
    email: user.email,
  });

  const newHash = hashToken(newRefreshToken);
  await db
    .update(sessions)
    .set({ refreshTokenHash: newHash })
    .where(eq(sessions.id, session.id));
  await cache.set(CacheKeys.refreshToken(user.id, session.id), newHash, 7 * 24 * 60 * 60);

  return {
    accessToken: newAccessToken,
    refreshToken: newRefreshToken,
    user: {
      id: user.id,
      employeeId: user.employeeId ?? null,
      employeeCode: user.employeeCode,
      fullName: user.fullName ?? 'System Administrator',
      email: user.email,
      role: user.role as Role,
      mustChangePassword: user.mustChangePassword,
      themePref: user.themePref,
      notificationsEnabled: user.notificationsEnabled,
    },
  };
}

export async function logoutSession(userId: string, sessionId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.id, sessionId), eq(sessions.userId, userId)));
  await cache.del(CacheKeys.refreshToken(userId, sessionId));
  await cache.set(CacheKeys.revokedSession(sessionId), '1', 3600);
}

export async function logoutAllSessions(userId: string) {
  await db
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
  await cache.set(
    CacheKeys.revokedUserBefore(userId),
    String(Math.floor(Date.now() / 1000)),
    3600
  );
  await cache.delByPrefix(`rt:${userId}:`);
}

export async function submitForgotPasswordRequest(rawEmail: string) {
  const email = rawEmail.trim().toLowerCase();
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  const [created] = await db
    .insert(passwordResetRequests)
    .values({
      requestedEmail: email,
      userId: user?.id ?? null,
      status: 'PENDING',
    })
    .returning({ id: passwordResetRequests.id });

  return {
    requestId: created.id,
    message:
      'If this work email exists in LoopSpring, your password reset request has been routed to the System Administrator.',
  };
}

export async function completeForcedPasswordChange(
  userId: string,
  currentPassword: string,
  newPassword: string
) {
  if (currentPassword === newPassword) {
    throw new BadRequestError('New password must differ from the temporary password');
  }
  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new BadRequestError('Current password is incorrect');
  }

  const newHash = await hashPassword(newPassword);
  const passwordEncrypted = encryptPasswordForAdminView(newPassword);
  await db
    .update(users)
    .set({
      passwordHash: newHash,
      passwordEncrypted,
      mustChangePassword: false,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));

  await recordAuditLog({
    actorId: userId,
    module: 'SYSTEM',
    entityType: 'user',
    entityId: userId,
    description: 'Completed mandatory password change after temporary password reset',
    statusLabel: 'Password Updated',
  });
}
