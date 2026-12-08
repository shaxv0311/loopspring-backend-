import { t } from 'elysia';
import {
  EXECUTIVE_SHOP_REVIEW_STATUSES,
  SHOP_EDIT_STATUSES,
  SHOP_STATUSES,
} from '../../constants/statuses';

export const ShopStatusSchema = t.Union([
  t.Literal(SHOP_STATUSES[0]),
  t.Literal(SHOP_STATUSES[1]),
  t.Literal(SHOP_STATUSES[2]),
  t.Literal(SHOP_STATUSES[3]),
  t.Literal(SHOP_STATUSES[4]),
  t.Literal(SHOP_STATUSES[5]),
  t.Literal(SHOP_STATUSES[6]),
  t.Literal(SHOP_STATUSES[7]),
  t.Literal(SHOP_STATUSES[8]),
  t.Literal(SHOP_STATUSES[9]),
  t.Literal(SHOP_STATUSES[10]),
]);

export const ActiveShopEditStatusSchema = t.Union([
  t.Literal(SHOP_EDIT_STATUSES[0]),
  t.Literal(SHOP_EDIT_STATUSES[1]),
  t.Literal(SHOP_EDIT_STATUSES[2]),
  t.Literal(SHOP_EDIT_STATUSES[3]),
  t.Literal(SHOP_EDIT_STATUSES[4]),
  t.Literal(SHOP_EDIT_STATUSES[5]),
  t.Literal(SHOP_EDIT_STATUSES[6]),
  t.Literal(SHOP_EDIT_STATUSES[7]),
  t.Literal(SHOP_EDIT_STATUSES[8]),
]);

export const SalesPersonTypeSchema = t.Union([
  t.Literal('SALES_MANAGER'),
  t.Literal('SALES_EXECUTIVE'),
  t.Literal('OTHER'),
]);

export const CreateShopBodySchema = t.Object({
  shopName: t.String({ minLength: 2, maxLength: 200 }),
  projectName: t.String({ minLength: 2, maxLength: 200 }),
  spokenTo: t.String({ minLength: 1, maxLength: 160 }),
  contactNumber: t.String({ minLength: 6, maxLength: 32 }),
  address: t.Optional(t.String({ maxLength: 500 })),
  status: ActiveShopEditStatusSchema,
  followUpRequired: t.Optional(t.Boolean()),
  followUpDate: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  lastEnquiredDate: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  clientRemark: t.Optional(t.String({ maxLength: 1000 })),
  extraProjectAmount: t.Optional(t.Number({ minimum: 0 })),
  salesPersonType: t.Optional(SalesPersonTypeSchema),
  salesPersonEmployeeId: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
  salesPersonName: t.Optional(t.Union([t.String({ maxLength: 160 }), t.Null()])),
});

export const UpdateShopBodySchema = t.Partial(CreateShopBodySchema);

export const UpdateExecutiveShopBodySchema = t.Object({
  shopName: t.String({ minLength: 2, maxLength: 200 }),
  projectName: t.String({ minLength: 2, maxLength: 200 }),
  spokenTo: t.Optional(t.String({ maxLength: 160 })),
  contactNumber: t.String({ minLength: 6, maxLength: 32 }),
  address: t.String({ minLength: 2, maxLength: 500 }),
  initialRemark: t.Optional(t.String({ maxLength: 1000 })),
  extraProjectAmount: t.Optional(t.Number({ minimum: 0, maximum: 9999999999.99 })),
});

export const ReopenShopBodySchema = t.Object({
  extraProjectAmount: t.Optional(t.Number({ minimum: 0, maximum: 9999999999.99 })),
  extraProjectDescription: t.Optional(t.String({ maxLength: 2000 })),
});

export const CreateShopPaymentBodySchema = t.Object({
  transactionDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  amount: t.Number({ minimum: 0.01 }),
  paymentMode: t.Union([t.Literal('Bank Transfer'), t.Literal('UPI'), t.Literal('Cash')]),
  description: t.Optional(t.String({ maxLength: 500 })),
});

export const AssignDailyShopsBodySchema = t.Object({
  executiveId: t.String({ format: 'uuid' }),
  assignedDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  shopIds: t.Array(t.String({ format: 'uuid' }), { minItems: 1 }),
});

export const SyncDailyAssignmentsBodySchema = t.Object({
  executiveId: t.String({ format: 'uuid' }),
  assignedDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  shopIds: t.Array(t.String({ format: 'uuid' })),
});

export const LogVisitBodySchema = t.Object({
  status: t.Union([
    t.Literal(SHOP_EDIT_STATUSES[0]),
    t.Literal(SHOP_EDIT_STATUSES[1]),
    t.Literal(SHOP_EDIT_STATUSES[2]),
    t.Literal(SHOP_EDIT_STATUSES[3]),
    t.Literal(SHOP_EDIT_STATUSES[4]),
    t.Literal(SHOP_EDIT_STATUSES[5]),
    t.Literal(SHOP_EDIT_STATUSES[6]),
    t.Literal(SHOP_EDIT_STATUSES[7]),
  ]),
  remark: t.String({ minLength: 1, maxLength: 1000 }),
  followUpRequired: t.Optional(t.Boolean()),
  followUpDate: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
});

export const SubmitExecutiveShopBodySchema = t.Object({
  shopName: t.String({ minLength: 2, maxLength: 200 }),
  projectName: t.String({ minLength: 2, maxLength: 200 }),
  spokenTo: t.Optional(t.String({ maxLength: 160 })),
  contactNumber: t.String({ minLength: 6, maxLength: 32 }),
  address: t.String({ minLength: 2, maxLength: 500 }),
  initialRemark: t.Optional(t.String({ maxLength: 1000 })),
  extraProjectAmount: t.Optional(t.Number({ minimum: 0, maximum: 9999999999.99 })),
});

export const ReviewExecutiveShopBodySchema = t.Object({
  action: t.Union([
    t.Literal(EXECUTIVE_SHOP_REVIEW_STATUSES[1]),
    t.Literal(EXECUTIVE_SHOP_REVIEW_STATUSES[2]),
    t.Literal(EXECUTIVE_SHOP_REVIEW_STATUSES[3]),
    t.Literal(EXECUTIVE_SHOP_REVIEW_STATUSES[4]),
  ]),
});

export const QuotationLineItemSchema = t.Object({
  description: t.String({ minLength: 1, maxLength: 400 }),
  quantity: t.Number({ minimum: 0.01 }),
  unitPrice: t.Number({ minimum: 0 }),
  total: t.Optional(t.Number({ minimum: 0 })),
});

export const QuotationDescriptionPointSchema = t.Object({
  description: t.String({ minLength: 1, maxLength: 1000 }),
  amount: t.Optional(t.Union([t.Number({ minimum: 0, maximum: 9999999999.99 }), t.Null()])),
});

export const CreateQuotationBodySchema = t.Object({
  shopId: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
  clientName: t.String({ minLength: 2, maxLength: 200 }),
  clientContact: t.String({ minLength: 2, maxLength: 200 }),
  clientEmail: t.Optional(t.Union([t.String({ format: 'email', maxLength: 254 }), t.Literal(''), t.Null()])),
  clientAddress: t.Optional(t.Union([t.String({ maxLength: 5000 }), t.Null()])),
  salespersonName: t.Optional(t.Union([t.String({ maxLength: 160 }), t.Null()])),
  salespersonPhone: t.Optional(t.Union([t.String({ maxLength: 32 }), t.Null()])),
  projectName: t.Optional(t.Union([t.String({ maxLength: 200 }), t.Null()])),
  projectAmount: t.Optional(t.Number({ minimum: 0, maximum: 9999999999.99 })),
  projectTimeline: t.Optional(t.Union([t.String({ maxLength: 100 }), t.Null()])),
  projectDescription: t.Optional(t.String({ minLength: 1, maxLength: 4000 })),
  descriptionPoints: t.Optional(t.Array(QuotationDescriptionPointSchema, { minItems: 1, maxItems: 100 })),
  quotedAmount: t.Optional(t.Number({ minimum: 0, maximum: 9999999999.99 })),
  workingDays: t.Optional(t.Integer({ minimum: 1 })),
  issuedDate: t.Optional(t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })),
  validUntil: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  items: t.Optional(t.Array(QuotationLineItemSchema)),
});

export const UpdateQuotationBodySchema = t.Partial(CreateQuotationBodySchema);
