import { t } from 'elysia';

export const LoginBodySchema = t.Object({
  email: t.String({ format: 'email' }),
  password: t.String({ minLength: 1 }),
  rememberMe: t.Optional(t.Boolean()),
  deviceInfo: t.Optional(t.String({ maxLength: 200 })),
});

export const RefreshBodySchema = t.Object({
  refreshToken: t.String({ minLength: 1 }),
});

export const ForgotPasswordBodySchema = t.Object({
  email: t.String({ format: 'email' }),
});

export const ForceChangePasswordBodySchema = t.Object({
  currentPassword: t.String({ minLength: 1 }),
  newPassword: t.String({ minLength: 8, maxLength: 128 }),
});
