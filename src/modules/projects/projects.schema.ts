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
  projectAmount: t.Number({ minimum: 0 }),
});

export const RestoreProjectBodySchema = t.Object({
  startDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  estimatedEndDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  extraAmount: t.Optional(t.Number({ minimum: 0 })),
  extraAmountNote: t.Optional(t.String({ maxLength: 500 })),
});

export const CreateProjectTransactionBodySchema = t.Object({
  transactionType: t.Union([t.Literal('Payment'), t.Literal('Deduction')]),
  transactionDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  amount: t.Number({ minimum: 0.01 }),
  paymentMode: t.String({ minLength: 2, maxLength: 40 }),
  referenceNumber: t.Optional(t.String({ maxLength: 120 })),
  description: t.Optional(t.String({ maxLength: 500 })),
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
    t.Literal(PROJECT_STATUSES[3]),
  ]),
});

export const SyncProjectDevelopersBodySchema = t.Object({
  developerIds: t.Array(t.String({ format: 'uuid' })),
});

export const UpdateTaskStatusBodySchema = t.Object({
  status: t.Union([t.Literal(TASK_STATUSES[1]), t.Literal(TASK_STATUSES[2])]),
  assignedTo: t.Optional(t.Union([t.String({ format: 'uuid' }), t.Null()])),
});
