import {
  boolean,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { PASSWORD_RESET_STATUSES } from '../../constants/statuses';
import { ROLE_VALUES } from '../../constants/roles';

export const userRoleEnum = pgEnum('user_role', [
  ROLE_VALUES[0],
  ROLE_VALUES[1],
  ROLE_VALUES[2],
  ROLE_VALUES[3],
]);

export const passwordResetStatusEnum = pgEnum('password_reset_status', [
  PASSWORD_RESET_STATUSES[0],
  PASSWORD_RESET_STATUSES[1],
  PASSWORD_RESET_STATUSES[2],
]);

export const users = pgTable(
  'users',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeCode: varchar('employee_code', { length: 32 }).notNull().unique(),
    email: varchar('email', { length: 255 }).notNull().unique(),
    passwordHash: text('password_hash').notNull(),
    passwordEncrypted: text('password_encrypted'),
    role: userRoleEnum('role').notNull(),
    isActive: boolean('is_active').notNull().default(true),
    mustChangePassword: boolean('must_change_password').notNull().default(false),
    themePref: varchar('theme_pref', { length: 16 }).notNull().default('light'),
    notificationsEnabled: boolean('notifications_enabled').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_users_role').on(table.role)]
);

export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    refreshTokenHash: text('refresh_token_hash').notNull(),
    deviceInfo: varchar('device_info', { length: 255 }).notNull().default('Web Client'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_sessions_user_id').on(table.userId),
    index('idx_sessions_expires_at').on(table.expiresAt),
  ]
);

export const passwordResetRequests = pgTable(
  'password_reset_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    requestedEmail: varchar('requested_email', { length: 255 }).notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    status: passwordResetStatusEnum('status').notNull().default('PENDING'),
    resolutionNote: text('resolution_note'),
    resolvedBy: uuid('resolved_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_pw_reset_status').on(table.status),
    index('idx_pw_reset_email').on(table.requestedEmail),
  ]
);
