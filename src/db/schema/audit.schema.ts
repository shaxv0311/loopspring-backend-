import { index, pgEnum, pgTable, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';
import { users } from './auth.schema';

export const auditModuleEnum = pgEnum('audit_module', ['OFFICE', 'SALES', 'PROJECTS', 'SYSTEM']);

export const activityLogs = pgTable(
  'activity_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    actorId: uuid('actor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    module: auditModuleEnum('module').notNull(),
    entityType: varchar('entity_type', { length: 64 }).notNull(),
    entityId: varchar('entity_id', { length: 64 }).notNull(),
    description: text('description').notNull(),
    statusLabel: varchar('status_label', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_audit_created_at').on(table.createdAt),
    index('idx_audit_entity').on(table.entityType, table.entityId),
    index('idx_audit_module').on(table.module),
  ]
);
