import { eq } from 'drizzle-orm';
import { Elysia } from 'elysia';
import { db } from '../../db';
import { employees, users } from '../../db/schema';
import { authorize } from '../../middleware/rbac.middleware';
import {
  ForceChangePasswordBodySchema,
  ForgotPasswordBodySchema,
  LoginBodySchema,
  RefreshBodySchema,
} from './auth.schema';
import {
  completeForcedPasswordChange,
  loginUser,
  logoutAllSessions,
  logoutSession,
  refreshSession,
  submitForgotPasswordRequest,
} from './auth.service';

export const authRoutes = new Elysia({ prefix: '/auth' })
  .post(
    '/login',
    async ({ body, headers, server, request }) => {
      const forwarded = headers['x-forwarded-for'];
      const clientIp =
        (typeof forwarded === 'string' ? forwarded.split(',')[0]?.trim() : undefined) ??
        server?.requestIP(request)?.address ??
        '127.0.0.1';

      return loginUser({
        email: body.email,
        password: body.password,
        rememberMe: body.rememberMe,
        deviceInfo: body.deviceInfo,
        clientIp,
      });
    },
    { body: LoginBodySchema }
  )
  .post(
    '/refresh',
    async ({ body }) => {
      return refreshSession(body.refreshToken);
    },
    { body: RefreshBodySchema }
  )
  .post(
    '/forgot-password',
    async ({ body }) => {
      return submitForgotPasswordRequest(body.email);
    },
    { body: ForgotPasswordBodySchema }
  )
  .get('/me', async ({ headers }) => {
    const user = await authorize(headers, undefined, { allowDuringPasswordReset: true });
    const [profile] = await db
      .select({
        id: users.id,
        employeeCode: users.employeeCode,
        email: users.email,
        role: users.role,
        mustChangePassword: users.mustChangePassword,
        themePref: users.themePref,
        notificationsEnabled: users.notificationsEnabled,
        lastLoginAt: users.lastLoginAt,
        employeeId: employees.id,
        fullName: employees.fullName,
        phone: employees.phone,
      })
      .from(users)
      .leftJoin(employees, eq(employees.userId, users.id))
      .where(eq(users.id, user.userId))
      .limit(1);

    return { user: profile };
  })
  .post(
    '/force-change-password',
    async ({ body, headers }) => {
      const user = await authorize(headers, undefined, { allowDuringPasswordReset: true });
      await completeForcedPasswordChange(user.userId, body.currentPassword, body.newPassword);
      return { success: true, message: 'Password updated successfully' };
    },
    { body: ForceChangePasswordBodySchema }
  )
  .post('/logout', async ({ headers }) => {
    const user = await authorize(headers, undefined, { allowDuringPasswordReset: true });
    await logoutSession(user.userId, user.sessionId);
    return { success: true };
  })
  .post('/logout-all', async ({ headers }) => {
    const user = await authorize(headers, undefined, { allowDuringPasswordReset: true });
    await logoutAllSessions(user.userId);
    return { success: true };
  });
