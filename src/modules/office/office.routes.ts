import { Elysia, t } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { todayIsoDate } from '../../utils/dates';
import { paginateArray } from '../../utils/pagination';
import {
  exportAttendanceCsv,
  getDailyAttendance,
  getMonthlyAttendanceReport,
  getYearlyAttendanceReport,
  recordAdminAttendance,
  removeAdminAttendance,
} from './attendance.service';
import {
  adminResetEmployeePassword,
  createEmployee,
  getEmployeePasswordVisibility,
  getEmployeeProfile,
  listDevelopersForAssignment,
  listEmployees,
  updateEmployee,
} from './employees.service';
import { applyLeave, listLeaves, revokeLeave } from './leaves.service';
import {
  CreateEmployeeBodySchema,
  CreateLeaveBodySchema,
  RecordSalaryPaymentBodySchema,
  ResetEmployeePasswordBodySchema,
  SalaryAdjustmentBodySchema,
  UpdateEmployeeBodySchema,
  UpdateSalaryBodySchema,
  UpsertAttendanceBodySchema,
} from './office.schema';
import {
  adjustCurrentMonthSalary,
  adjustPreviousMonthBalance,
  listPreviousBalanceTransactions,
  listSalaries,
  listSalaryPayments,
  recordSalaryPayment,
  upsertEmployeeSalaryRecord,
} from './salaries.service';

export const officeRoutes = new Elysia({ prefix: '/office' })
  // Employees
  .get('/employees', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return listEmployees({
      search: query.search,
      role: query.role,
      page: query.page,
      pageSize: query.pageSize,
    });
  })
  .get('/employees/developers', async ({ headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return { items: await listDevelopersForAssignment() };
  })
  .post(
    '/employees',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return createEmployee(body, user.userId);
    },
    { body: CreateEmployeeBodySchema }
  )
  .get('/employees/:id', async ({ params, query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return getEmployeeProfile(
      params.id,
      query.month ? Number(query.month) : undefined,
      query.year ? Number(query.year) : undefined
    );
  })
  .patch(
    '/employees/:id',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return updateEmployee(params.id, body, user.userId);
    },
    { body: UpdateEmployeeBodySchema }
  )
  .post(
    '/employees/:id/reset-password',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return adminResetEmployeePassword(params.id, user.userId, body?.temporaryPassword);
    },
    { body: ResetEmployeePasswordBodySchema }
  )
  .get('/employees/:id/password-visibility', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return getEmployeePasswordVisibility(params.id, user.userId);
  })
  // Attendance (Admin manual recording only)
  .get('/attendance/daily', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const res = await getDailyAttendance({
      date: query.date ?? todayIsoDate(),
      search: query.search,
      role: query.role,
    });
    const paged = paginateArray(res.rows, query);
    return {
      summary: res.summary,
      rows: paged.items,
      page: paged.page,
      pageSize: paged.pageSize,
      totalRecords: paged.totalRecords,
      totalPages: paged.totalPages,
    };
  })
  .get('/attendance/monthly', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const now = new Date();
    const items = await getMonthlyAttendanceReport({
      month: Number(query.month ?? now.getMonth() + 1),
      year: Number(query.year ?? now.getFullYear()),
      search: query.search,
      role: query.role,
    });
    return paginateArray(items, query);
  })
  .get('/attendance/yearly', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const items = await getYearlyAttendanceReport({
      year: Number(query.year ?? new Date().getFullYear()),
      search: query.search,
      role: query.role,
    });
    return paginateArray(items, query);
  })
  .post(
    '/attendance',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return recordAdminAttendance(body, user.userId);
    },
    { body: UpsertAttendanceBodySchema }
  )
  .delete('/attendance/:employeeId/:workDate', async ({ params, query, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return removeAdminAttendance(
      {
        employeeId: params.employeeId,
        workDate: params.workDate,
        reason: query.reason,
      },
      user.userId
    );
  })
  .get('/attendance/export', async ({ query, headers, set }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const mode = (query.mode as 'daily' | 'monthly' | 'yearly') ?? 'daily';
    const csv = await exportAttendanceCsv({
      mode,
      date: query.date,
      month: query.month ? Number(query.month) : undefined,
      year: query.year ? Number(query.year) : undefined,
    });
    set.headers['content-type'] = 'text/csv; charset=utf-8';
    set.headers['content-disposition'] = `attachment; filename="attendance-${mode}.csv"`;
    return csv;
  })
  // Leaves (Admin view/create/revoke all)
  .get('/leaves', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const items = await listLeaves({
      status: query.status as 'ACTIVE' | 'REVOKED' | undefined,
      search: query.search,
    });
    return paginateArray(items, query);
  })
  .post(
    '/leaves',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      if (!body.employeeId) {
        return { error: 'employeeId is required' };
      }
      return applyLeave({
        employeeId: body.employeeId,
        leaveDate: body.leaveDate,
        reason: body.reason,
        actorUserId: user.userId,
      });
    },
    { body: CreateLeaveBodySchema }
  )
  .patch('/leaves/:id/revoke', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return revokeLeave({
      leaveId: params.id,
      actorUserId: user.userId,
      actorRole: user.role,
      actorEmployeeId: user.employeeId,
    });
  })
  // Salaries
  .get('/salaries', async ({ query, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    const now = new Date();
    const res = await listSalaries({
      month: Number(query.month ?? now.getMonth() + 1),
      year: Number(query.year ?? now.getFullYear()),
      status: query.status,
      search: query.search,
      actorUserId: user.userId,
    });
    const paged = paginateArray(res.rows, query);
    return {
      summary: res.summary,
      rows: paged.items,
      page: paged.page,
      pageSize: paged.pageSize,
      totalRecords: paged.totalRecords,
      totalPages: paged.totalPages,
    };
  })
  .put(
    '/salaries/:employeeId/:year/:month',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return upsertEmployeeSalaryRecord(
        {
          employeeId: params.employeeId,
          year: Number(params.year),
          month: Number(params.month),
          paidAmount: body.paidAmount,
          previousBalance: body.previousBalance,
          status: body.status,
        },
        user.userId
      );
    },
    { body: UpdateSalaryBodySchema }
  )
  .post(
    '/salaries/:employeeId/:year/:month/payments',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return recordSalaryPayment(
        {
          employeeId: params.employeeId,
          year: Number(params.year),
          month: Number(params.month),
          amount: body.amount,
          note: body.note,
        },
        user.userId
      );
    },
    { body: RecordSalaryPaymentBodySchema }
  )
  .get('/salaries/records/:recordId/payments', async ({ params, query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return paginateArray(await listSalaryPayments(params.recordId), query);
  })
  .post(
    '/salaries/:employeeId/:year/:month/adjust-current',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return adjustCurrentMonthSalary(
        {
          employeeId: params.employeeId,
          year: Number(params.year),
          month: Number(params.month),
          action: body.action,
          amount: body.amount,
          note: body.note,
        },
        user.userId
      );
    },
    { body: SalaryAdjustmentBodySchema }
  )
  .post(
    '/salaries/:employeeId/:year/:month/adjust-previous',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return adjustPreviousMonthBalance(
        {
          employeeId: params.employeeId,
          year: Number(params.year),
          month: Number(params.month),
          action: body.action,
          amount: body.amount,
          note: body.note,
        },
        user.userId
      );
    },
    { body: SalaryAdjustmentBodySchema }
  )
  .get('/salaries/records/:recordId/previous-transactions', async ({ params, query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return paginateArray(await listPreviousBalanceTransactions(params.recordId), query);
  });
