import { t } from 'elysia';

export const UpdateProfileBodySchema = t.Object({
  fullName: t.String({ minLength: 2, maxLength: 160 }),
  phone: t.String({ minLength: 6, maxLength: 32 }),
});

export const UpdatePreferencesBodySchema = t.Object({
  themePref: t.Optional(t.Union([t.Literal('light'), t.Literal('dark')])),
  notificationsEnabled: t.Optional(t.Boolean()),
});

export const ChangePasswordBodySchema = t.Object({
  currentPassword: t.String({ minLength: 1 }),
  newPassword: t.String({ minLength: 8, maxLength: 128 }),
});

export const ResolveResetBodySchema = t.Object({
  note: t.Optional(t.String({ maxLength: 500 })),
});
