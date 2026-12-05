import { sql } from 'drizzle-orm';
import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import {
  ATTENDANCE_STATUSES,
  LEAVE_STATUSES,
  SALARY_STATUSES,
} from '../../constants/statuses';
import { users } from './auth.schema';

export const attendanceStatusEnum = pgEnum('attendance_status', [
  ATTENDANCE_STATUSES[0],
  ATTENDANCE_STATUSES[1],
]);

export const attendanceSourceEnum = pgEnum('attendance_source', [
  'ADMIN_MANUAL',
  'LEAVE_SYNC',
]);

export const leaveStatusEnum = pgEnum('leave_status', [
  LEAVE_STATUSES[0],
  LEAVE_STATUSES[1],
]);

export const salaryStatusEnum = pgEnum('salary_status', [
  SALARY_STATUSES[0],
  SALARY_STATUSES[1],
  SALARY_STATUSES[2],
]);

export const employees = pgTable(
  'employees',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .unique()
      .references(() => users.id, { onDelete: 'cascade' }),
    fullName: varchar('full_name', { length: 160 }).notNull(),
    gender: varchar('gender', { length: 32 }).notNull().default('Other'),
    dob: date('dob'),
    phone: varchar('phone', { length: 32 }).notNull(),
    address: text('address').notNull().default(''),
    joinedDate: date('joined_date').notNull(),
    baseSalary: numeric('base_salary', { precision: 12, scale: 2 }),
    territory: varchar('territory', { length: 160 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_employees_full_name').on(table.fullName)]
);

export const attendanceLogs = pgTable(
  'attendance_logs',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    workDate: date('work_date').notNull(),
    officeInTime: varchar('office_in_time', { length: 16 }),
    officeOutTime: varchar('office_out_time', { length: 16 }),
    status: attendanceStatusEnum('status').notNull(),
    source: attendanceSourceEnum('source').notNull().default('ADMIN_MANUAL'),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_attendance_emp_date').on(table.employeeId, table.workDate),
    index('idx_attendance_work_date').on(table.workDate),
  ]
);

export const leaveRequests = pgTable(
  'leave_requests',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    leaveDate: date('leave_date').notNull(),
    submittedDate: date('submitted_date').notNull(),
    reason: text('reason').notNull().default(''),
    status: leaveStatusEnum('status').notNull().default('ACTIVE'),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    revokedBy: uuid('revoked_by').references(() => users.id, { onDelete: 'set null' }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_active_leave_emp_date')
      .on(table.employeeId, table.leaveDate)
      .where(sql`${table.status} = 'ACTIVE'`),
    index('idx_leave_emp_date').on(table.employeeId, table.leaveDate),
    index('idx_leave_status').on(table.status),
  ]
);

export const salaryRecords = pgTable(
  'salary_records',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    employeeId: uuid('employee_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    month: integer('month').notNull(),
    year: integer('year').notNull(),
    baseSalary: numeric('base_salary', { precision: 12, scale: 2 }).notNull(),
    paidAmount: numeric('paid_amount', { precision: 12, scale: 2 }).notNull().default('0'),
    currentMonthBalance: numeric('current_month_balance', { precision: 12, scale: 2 }).notNull(),
    previousOpeningBalance: numeric('previous_opening_balance', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    previousPaidAmount: numeric('previous_paid_amount', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    previousBalance: numeric('previous_balance', { precision: 12, scale: 2 }).notNull().default('0'),
    carryForwardApplied: boolean('carry_forward_applied').notNull().default(false),
    status: salaryStatusEnum('status').notNull().default('Unpaid'),
    updatedBy: uuid('updated_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_salary_emp_month_year').on(table.employeeId, table.month, table.year),
    index('idx_salary_period').on(table.year, table.month),
  ]
);

export const salaryPayments = pgTable(
  'salary_payments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    salaryRecordId: uuid('salary_record_id')
      .notNull()
      .references(() => salaryRecords.id, { onDelete: 'cascade' }),
    actionType: varchar('action_type', { length: 16 }).notNull().default('ADD'),
    previousAmount: numeric('previous_amount', { precision: 12, scale: 2 }).notNull().default('0'),
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    updatedAmount: numeric('updated_amount', { precision: 12, scale: 2 }).notNull().default('0'),
    note: text('note').notNull().default(''),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_salary_payments_record_id').on(table.salaryRecordId)]
);

export const salaryPreviousBalanceTransactions = pgTable(
  'salary_previous_balance_transactions',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    salaryRecordId: uuid('salary_record_id')
      .notNull()
      .references(() => salaryRecords.id, { onDelete: 'cascade' }),
    actionType: varchar('action_type', { length: 16 }).notNull(),
    previousBalance: numeric('previous_balance', { precision: 12, scale: 2 }).notNull(),
    previousAdjustedAmount: numeric('previous_adjusted_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),
    adjustmentAmount: numeric('adjustment_amount', { precision: 12, scale: 2 }).notNull(),
    updatedAdjustedAmount: numeric('updated_adjusted_amount', {
      precision: 12,
      scale: 2,
    }).notNull(),
    updatedBalance: numeric('updated_balance', { precision: 12, scale: 2 }).notNull(),
    note: text('note').notNull().default(''),
    recordedBy: uuid('recorded_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    recordedAt: timestamp('recorded_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_salary_prev_tx_record_id').on(table.salaryRecordId)]
);
