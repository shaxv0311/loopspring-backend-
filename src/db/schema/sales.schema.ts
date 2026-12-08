import {
  boolean,
  date,
  index,
  integer,
  jsonb,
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
  ASSIGNMENT_STATUSES,
  EXECUTIVE_SHOP_REVIEW_STATUSES,
  SHOP_STATUSES,
} from '../../constants/statuses';
import { users } from './auth.schema';
import { employees } from './office.schema';
import { companyDetailsVersions } from './company.schema';

export const shopStatusEnum = pgEnum('shop_status', [
  SHOP_STATUSES[0],
  SHOP_STATUSES[1],
  SHOP_STATUSES[2],
  SHOP_STATUSES[3],
  SHOP_STATUSES[4],
  SHOP_STATUSES[5],
  SHOP_STATUSES[6],
  SHOP_STATUSES[7],
  SHOP_STATUSES[8],
  SHOP_STATUSES[9],
  SHOP_STATUSES[10],
]);

export const assignmentStatusEnum = pgEnum('assignment_status', [
  ASSIGNMENT_STATUSES[0],
  ASSIGNMENT_STATUSES[1],
  ASSIGNMENT_STATUSES[2],
]);

export const execShopReviewStatusEnum = pgEnum('exec_shop_review_status', [
  EXECUTIVE_SHOP_REVIEW_STATUSES[0],
  EXECUTIVE_SHOP_REVIEW_STATUSES[1],
  EXECUTIVE_SHOP_REVIEW_STATUSES[2],
  EXECUTIVE_SHOP_REVIEW_STATUSES[3],
  EXECUTIVE_SHOP_REVIEW_STATUSES[4],
]);

export const shops = pgTable(
  'shops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shopName: varchar('shop_name', { length: 200 }).notNull(),
    projectName: varchar('project_name', { length: 200 }).notNull(),
    extraProjectAmount: numeric('extra_project_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    spokenTo: varchar('spoken_to', { length: 160 }).notNull(),
    contactNumber: varchar('contact_number', { length: 32 }).notNull(),
    address: text('address').notNull().default(''),
    status: shopStatusEnum('status').notNull().default('Not Discussed'),
    followUpRequired: boolean('follow_up_required').notNull().default(false),
    followUpDate: date('follow_up_date'),
    lastEnquiredDate: date('last_enquired_date'),
    clientRemark: text('client_remark').notNull().default(''),
    salesPersonType: varchar('sales_person_type', { length: 32 }).notNull().default('SALES_MANAGER'),
    salesPersonEmployeeId: uuid('sales_person_employee_id').references(() => employees.id, {
      onDelete: 'set null',
    }),
    salesPersonName: varchar('sales_person_name', { length: 160 }),
    isArchived: boolean('is_archived').notNull().default(false),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_shops_status').on(table.status),
    index('idx_shops_archived').on(table.isArchived),
    index('idx_shops_follow_up').on(table.followUpDate),
  ]
);

export const shopStatusHistory = pgTable(
  'shop_status_history',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    fromStatus: shopStatusEnum('from_status'),
    toStatus: shopStatusEnum('to_status').notNull(),
    remark: text('remark').notNull().default(''),
    changedBy: uuid('changed_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    changedAt: timestamp('changed_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_shop_history_shop_id').on(table.shopId)]
);

export const dailyAssignments = pgTable(
  'daily_assignments',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shopId: uuid('shop_id')
      .notNull()
      .references(() => shops.id, { onDelete: 'cascade' }),
    executiveId: uuid('executive_id')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    assignedBy: uuid('assigned_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    assignedDate: date('assigned_date').notNull(),
    originalAssignedDate: date('original_assigned_date').notNull(),
    status: assignmentStatusEnum('status').notNull().default('Pending'),
    isCarriedOver: boolean('is_carried_over').notNull().default(false),
    rolledOver: boolean('rolled_over').notNull().default(false),
    visitedAt: timestamp('visited_at', { withTimezone: true }),
    visitRemark: text('visit_remark'),
    statusUpdatedTo: shopStatusEnum('status_updated_to'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('uq_assignment_exec_shop_date').on(
      table.executiveId,
      table.shopId,
      table.assignedDate
    ),
    index('idx_assignments_date').on(table.assignedDate),
    index('idx_assignments_exec_date').on(table.executiveId, table.assignedDate),
  ]
);

export const executiveAddedShops = pgTable(
  'executive_added_shops',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    shopName: varchar('shop_name', { length: 200 }).notNull(),
    projectName: varchar('project_name', { length: 200 }).notNull(),
    spokenTo: varchar('spoken_to', { length: 160 }).notNull().default(''),
    contactNumber: varchar('contact_number', { length: 32 }).notNull(),
    address: text('address').notNull().default(''),
    initialRemark: text('initial_remark').notNull().default(''),
    extraProjectAmount: numeric('extra_project_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    addedBy: uuid('added_by')
      .notNull()
      .references(() => employees.id, { onDelete: 'cascade' }),
    addedDate: date('added_date').notNull(),
    reviewStatus: execShopReviewStatusEnum('review_status').notNull().default('Pending'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    linkedShopId: uuid('linked_shop_id').references(() => shops.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_exec_shops_added_by').on(table.addedBy),
    index('idx_exec_shops_review_status').on(table.reviewStatus),
    index('idx_exec_shops_added_date').on(table.addedDate),
  ]
);

export interface QuotationLineItem {
  description: string;
  quantity: number;
  unitPrice: number;
  total: number;
}

export interface QuotationDescriptionPoint {
  description: string;
  amount?: number | null;
}

export const quotations = pgTable(
  'quotations',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    quotationNumber: varchar('quotation_number', { length: 32 }).notNull().unique(),
    shopId: uuid('shop_id').references(() => shops.id, { onDelete: 'set null' }),
    clientName: varchar('client_name', { length: 200 }).notNull(),
    clientContact: varchar('client_contact', { length: 200 }).notNull(),
    clientEmail: varchar('client_email', { length: 254 }),
    clientAddress: text('client_address'),
    salespersonName: varchar('salesperson_name', { length: 160 }),
    salespersonPhone: varchar('salesperson_phone', { length: 32 }),
    projectName: varchar('project_name', { length: 200 }),
    projectAmount: numeric('project_amount', { precision: 12, scale: 2 }).notNull().default('0.00'),
    projectTimeline: varchar('project_timeline', { length: 100 }),
    companyDetailsVersionId: uuid('company_details_version_id').references(() => companyDetailsVersions.id, { onDelete: 'set null' }),
    projectDescription: text('project_description').notNull(),
    items: jsonb('items').$type<QuotationLineItem[] | null>(),
    descriptionPoints: jsonb('description_points').$type<QuotationDescriptionPoint[]>().notNull().default([]),
    quotedAmount: numeric('quoted_amount', { precision: 12, scale: 2 }).notNull(),
    workingDays: integer('working_days').notNull(),
    validityDays: integer('validity_days').notNull().default(15),
    issuedDate: date('issued_date').notNull(),
    validUntil: date('valid_until').notNull(),
    createdBy: uuid('created_by')
      .notNull()
      .references(() => users.id, { onDelete: 'restrict' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_quotations_issued_date').on(table.issuedDate),
    index('idx_quotations_client').on(table.clientName),
  ]
);
