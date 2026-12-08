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

export const UpdateCompanyDetailsBodySchema = t.Object({
  companyName: t.String({ minLength: 1, maxLength: 200 }),
  companyEmail: t.Optional(t.Union([t.String({ format: 'email', maxLength: 254 }), t.Literal('')])),
  companyAddress: t.String({ minLength: 1, maxLength: 500 }),
  companyPhone: t.String({ minLength: 6, maxLength: 32 }),
  bankName: t.String({ minLength: 1, maxLength: 160 }),
  accountHolderName: t.String({ minLength: 1, maxLength: 160 }),
  accountNumber: t.String({ minLength: 1, maxLength: 64 }),
  ifscCode: t.String({ minLength: 1, maxLength: 32 }),
  upiQrDataUrl: t.Optional(t.Union([t.String({ maxLength: 3000000 }), t.Null()])),
  upiId: t.Optional(t.Union([t.String({ pattern: '^[A-Za-z0-9._-]{2,256}@[A-Za-z0-9.-]{2,64}$', maxLength: 256 }), t.Literal('')])),
});
