import { sql } from 'drizzle-orm';
import { check, pgTable, smallint, text, timestamp, uuid, varchar } from 'drizzle-orm/pg-core';

export const companyDetailsVersions = pgTable('company_details_versions', {
  id: uuid('id').defaultRandom().primaryKey(),
  companyName: varchar('company_name', { length: 200 }).notNull(),
  companyEmail: varchar('company_email', { length: 254 }).notNull().default(''),
  companyAddress: text('company_address').notNull(),
  companyPhone: varchar('company_phone', { length: 32 }).notNull(),
  bankName: varchar('bank_name', { length: 160 }).notNull(),
  accountHolderName: varchar('account_holder_name', { length: 160 }).notNull(),
  accountNumber: varchar('account_number', { length: 64 }).notNull(),
  ifscCode: varchar('ifsc_code', { length: 32 }).notNull(),
  branchName: varchar('branch_name', { length: 160 }).notNull(),
  upiQrDataUrl: text('upi_qr_data_url'),
  upiId: varchar('upi_id', { length: 256 }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const companyDetails = pgTable(
  'company_details',
  {
    id: smallint('id').primaryKey().default(1),
    companyName: varchar('company_name', { length: 200 }).notNull().default('LoopSpring Technologies & Consultancy Pvt Ltd'),
    companyEmail: varchar('company_email', { length: 254 }).notNull().default('loopspring2@gmail.com'),
    companyAddress: text('company_address').notNull().default(''),
    companyPhone: varchar('company_phone', { length: 32 }).notNull().default('+91 7708064355'),
    bankName: varchar('bank_name', { length: 160 }).notNull().default(''),
    accountHolderName: varchar('account_holder_name', { length: 160 }).notNull().default(''),
    accountNumber: varchar('account_number', { length: 64 }).notNull().default(''),
    ifscCode: varchar('ifsc_code', { length: 32 }).notNull().default(''),
    branchName: varchar('branch_name', { length: 160 }).notNull().default(''),
    upiQrDataUrl: text('upi_qr_data_url'),
    upiId: varchar('upi_id', { length: 256 }),
    versionId: uuid('version_id').references(() => companyDetailsVersions.id, { onDelete: 'set null' }),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [check('company_details_singleton_id', sql`${table.id} = 1`)]
);
