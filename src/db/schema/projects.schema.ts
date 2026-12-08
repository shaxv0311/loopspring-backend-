import { sql } from 'drizzle-orm';
import {
  date,
  index,
  numeric,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  PROJECT_SECTIONS,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from '../../constants/statuses';
import { users } from './auth.schema';
import { employees } from './office.schema';
import { shops } from './sales.schema';

export const projectStatusEnum = pgEnum('project_status', [
  PROJECT_STATUSES[0],
  PROJECT_STATUSES[1],
  PROJECT_STATUSES[2],
  PROJECT_STATUSES[3],
]);

export const projectSourceEnum = pgEnum('project_source', ['ADMIN', 'SALES_MANAGER']);

export const projectSectionEnum = pgEnum('project_section', [
  PROJECT_SECTIONS[0],
  PROJECT_SECTIONS[1],
  PROJECT_SECTIONS[2],
  PROJECT_SECTIONS[3],
]);

export const taskStatusEnum = pgEnum('task_status', [
  TASK_STATUSES[0],
  TASK_STATUSES[1],
  TASK_STATUSES[2],
]);

export const taskPriorityEnum = pgEnum('task_priority', [
  TASK_PRIORITIES[0],
  TASK_PRIORITIES[1],
  TASK_PRIORITIES[2],
]);

export const projects = pgTable(
  'projects',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    name: varchar('name', { length: 200 }).notNull(),
    clientName: varchar('client_name', { length: 200 }).notNull(),
    description: text('description').notNull().default(''),
    source: projectSourceEnum('source').notNull().default('ADMIN'),
    sourceShopId: uuid('source_shop_id').references(() => shops.id, { onDelete: 'set null' }),
    status: projectStatusEnum('status').notNull().default('On Hold'),
    projectAmount: numeric('project_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    extraProjectAmount: numeric('extra_project_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    startDate: date('start_date'),
    estimatedEndDate: date('estimated_end_date'),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_projects_status').on(table.status),
    uniqueIndex('uq_projects_source_shop')
      .on(table.sourceShopId)
      .where(sql`${table.sourceShopId} IS NOT NULL`),
  ]
);

export const projectDevelopers = pgTable(
  'project_developers',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.projectId, table.employeeId] }),
    index('idx_project_devs_employee').on(table.employeeId),
  ]
);

export const projectTasks = pgTable(
  'project_tasks',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    section: projectSectionEnum('section').notNull(),
    title: varchar('title', { length: 200 }).notNull(),
    description: text('description').notNull().default(''),
    priority: taskPriorityEnum('priority').notNull().default('Medium'),
    dueDate: date('due_date'),
    status: taskStatusEnum('status').notNull().default('Public'),
    assignedTo: uuid('assigned_to').references(() => employees.id, { onDelete: 'set null' }),
    assignedAt: timestamp('assigned_at', { withTimezone: true }),
    completedBy: uuid('completed_by').references(() => employees.id, { onDelete: 'set null' }),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_tasks_project_section').on(table.projectId, table.section),
    index('idx_tasks_assigned_to').on(table.assignedTo),
    index('idx_tasks_status').on(table.status),
  ]
);

export const projectTransactions = pgTable(
  'project_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    shopId: uuid('shop_id').references(() => shops.id, { onDelete: 'set null' }),
    transactionDate: date('transaction_date').notNull(),
    transactionType: varchar('transaction_type', { length: 40 }).notNull().default('Payment'),
    description: text('description').notNull().default(''),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    paymentMode: varchar('payment_mode', { length: 40 }).notNull().default('Bank Transfer'),
    referenceNumber: varchar('reference_number', { length: 120 }).notNull().default(''),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_project_tx_project_date').on(table.projectId, table.transactionDate),
    index('idx_project_tx_shop').on(table.shopId),
  ]
);
