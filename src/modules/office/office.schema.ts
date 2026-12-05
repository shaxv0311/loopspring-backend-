import { t } from 'elysia';
import { ATTENDANCE_STATUSES, SALARY_STATUSES } from '../../constants/statuses';

export const CreateEmployeeBodySchema = t.Object({
  fullName: t.String({ minLength: 2, maxLength: 160 }),
  gender: t.Union([t.Literal('Female'), t.Literal('Male'), t.Literal('Other')]),
  dob: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  phone: t.String({ minLength: 6, maxLength: 32 }),
  address: t.String({ minLength: 1, maxLength: 500 }),
  email: t.String({ format: 'email' }),
  password: t.String({ minLength: 8, maxLength: 128 }),
  role: t.Union([
    t.Literal('DEVELOPER'),
    t.Literal('SALES_MANAGER'),
    t.Literal('SALES_EXECUTIVE'),
  ]),
  joinedDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  baseSalary: t.Number({ minimum: 0 }),
  territory: t.Optional(t.Union([t.String({ maxLength: 160 }), t.Null()])),
});

export const UpdateEmployeeBodySchema = t.Object({
  fullName: t.Optional(t.String({ minLength: 2, maxLength: 160 })),
  gender: t.Optional(t.Union([t.Literal('Female'), t.Literal('Male'), t.Literal('Other')])),
  dob: t.Optional(t.Union([t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }), t.Null()])),
  phone: t.Optional(t.String({ minLength: 6, maxLength: 32 })),
  address: t.Optional(t.String({ maxLength: 500 })),
  role: t.Optional(
    t.Union([
      t.Literal('DEVELOPER'),
      t.Literal('SALES_MANAGER'),
      t.Literal('SALES_EXECUTIVE'),
    ])
  ),
  joinedDate: t.Optional(t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' })),
  baseSalary: t.Optional(t.Number({ minimum: 0 })),
  territory: t.Optional(t.Union([t.String({ maxLength: 160 }), t.Null()])),
  isActive: t.Optional(t.Boolean()),
});

export const UpsertAttendanceBodySchema = t.Object({
  employeeId: t.String({ format: 'uuid' }),
  workDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  officeInTime: t.Optional(t.Union([t.String({ maxLength: 16 }), t.Null()])),
  officeOutTime: t.Optional(t.Union([t.String({ maxLength: 16 }), t.Null()])),
  status: t.Union([t.Literal(ATTENDANCE_STATUSES[0]), t.Literal(ATTENDANCE_STATUSES[1])]),
});

export const CreateLeaveBodySchema = t.Object({
  employeeId: t.Optional(t.String({ format: 'uuid' })),
  leaveDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
  reason: t.Optional(t.String({ maxLength: 500 })),
});

export const UpdateSalaryBodySchema = t.Object({
  paidAmount: t.Optional(t.Number({ minimum: 0 })),
  previousBalance: t.Optional(t.Number()),
  status: t.Optional(
    t.Union([
      t.Literal(SALARY_STATUSES[0]),
      t.Literal(SALARY_STATUSES[1]),
      t.Literal(SALARY_STATUSES[2]),
    ])
  ),
});

export const RecordSalaryPaymentBodySchema = t.Object({
  amount: t.Number({ minimum: 0.01 }),
  note: t.Optional(t.String({ maxLength: 300 })),
});

export const SalaryAdjustmentBodySchema = t.Object({
  action: t.Union([t.Literal('ADD'), t.Literal('DEDUCTION')]),
  amount: t.Number({ minimum: 0 }),
  note: t.Optional(t.String({ maxLength: 300 })),
});

export const ResetEmployeePasswordBodySchema = t.Optional(
  t.Object({
    temporaryPassword: t.Optional(t.String({ minLength: 8, maxLength: 128 })),
  })
);
