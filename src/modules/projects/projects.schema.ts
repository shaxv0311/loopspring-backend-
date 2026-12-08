import { t } from 'elysia';
import {
  PROJECT_SECTIONS,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
  TASK_STATUSES,
} from '../../constants/statuses';

export const CreateProjectBodySchema = t.Object({
  name: t.String({ minLength: 2, maxLength: 200 }),
  clientName: t.String({ minLength: 2, maxLength: 200 }),
  description: t.Optional(t.String({ maxLength: 2000 })),
});

export const MoveToDevelopmentBodySchema = t.Object({
  startDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  estimatedEndDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  developerIds: t.Array(t.String({ format: 'uuid' }), { minItems: 1 }),
});

export const RestoreProjectBodySchema = t.Object({
  startDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  estimatedEndDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  extraAmount: t.Optional(t.Number({ minimum: 0 })),
  extraAmountNote: t.Optional(t.String({ maxLength: 500 })),
});

export const CreateProjectTransactionBodySchema = t.Object({
  transactionType: t.Literal('Payment'),
  transactionDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  amount: t.Number({ minimum: 0.01 }),
  paymentMode: t.Union([t.Literal('Bank Transfer'), t.Literal('UPI'), t.Literal('Cash')]),
  referenceNumber: t.Optional(t.String({ maxLength: 120 })),
  description: t.Optional(t.String({ maxLength: 500 })),
});

export const UpdateProjectTransactionBodySchema = t.Object({
  transactionDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  amount: t.Number({ minimum: 0.01 }),
  paymentMode: t.Union([
    t.Literal('Bank Transfer'), t.Literal('UPI'), t.Literal('Cash'),
    // Accepted only to preserve an unchanged historical transaction mode.
    t.Literal('Cheque'), t.Literal('Card'), t.Literal('Adjustment'),
  ]),
  referenceNumber: t.Optional(t.String({ maxLength: 120 })),
  description: t.Optional(t.String({ maxLength: 500 })),
});

export const UpdateProjectBodySchema = t.Object({
  name: t.String({ minLength: 2, maxLength: 200 }),
  clientName: t.String({ minLength: 2, maxLength: 200 }),
  description: t.String({ maxLength: 2000 }),
  startDate: t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()]),
  estimatedEndDate: t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()]),
  projectAmount: t.Number({ minimum: 0 }),
  extraProjectAmount: t.Number({ minimum: 0 }),
});

export const CreateTaskBodySchema = t.Object({
  section: t.Union([
    t.Literal(PROJECT_SECTIONS[0]),
    t.Literal(PROJECT_SECTIONS[1]),
    t.Literal(PROJECT_SECTIONS[2]),
    t.Literal(PROJECT_SECTIONS[3]),
  ]),
  title: t.String({ minLength: 2, maxLength: 200 }),
  description: t.Optional(t.String({ maxLength: 1000 })),
  priority: t.Optional(
    t.Union([
      t.Literal(TASK_PRIORITIES[0]),
      t.Literal(TASK_PRIORITIES[1]),
      t.Literal(TASK_PRIORITIES[2]),
    ])
  ),
  dueDate: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  assignedTo: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
});

export const UpdateTaskBodySchema = t.Object({
  section: t.Optional(
    t.Union([
      t.Literal(PROJECT_SECTIONS[0]),
      t.Literal(PROJECT_SECTIONS[1]),
      t.Literal(PROJECT_SECTIONS[2]),
      t.Literal(PROJECT_SECTIONS[3]),
    ])
  ),
  title: t.Optional(t.String({ minLength: 2, maxLength: 200 })),
  description: t.Optional(t.String({ maxLength: 1000 })),
  priority: t.Optional(
    t.Union([
      t.Literal(TASK_PRIORITIES[0]),
      t.Literal(TASK_PRIORITIES[1]),
      t.Literal(TASK_PRIORITIES[2]),
    ])
  ),
  dueDate: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  assignedTo: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
  status: t.Optional(
    t.Union([
      t.Literal(TASK_STATUSES[0]),
      t.Literal(TASK_STATUSES[1]),
      t.Literal(TASK_STATUSES[2]),
    ])
  ),
});

export const UpdateProjectStatusBodySchema = t.Object({
  status: t.Union([
    t.Literal(PROJECT_STATUSES[0]),
    t.Literal(PROJECT_STATUSES[1]),
    t.Literal(PROJECT_STATUSES[2]),
  ]),
});

export const SyncProjectDevelopersBodySchema = t.Object({
  developerIds: t.Array(t.String({ format: 'uuid' })),
});

export const UpdateTaskStatusBodySchema = t.Object({
  status: t.Union([t.Literal(TASK_STATUSES[1]), t.Literal(TASK_STATUSES[2])]),
  assignedTo: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
});
