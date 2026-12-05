import { Elysia, t } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { BadRequestError } from '../../utils/errors';
import { paginateArray } from '../../utils/pagination';
import { getOwnAttendance } from '../office/attendance.service';
import { applyLeave, listLeaves, revokeLeave } from '../office/leaves.service';
import { getOwnSalaryHistory } from '../office/salaries.service';

const NON_ADMIN_ROLES = [ROLES.SALES_MANAGER, ROLES.SALES_EXECUTIVE, ROLES.DEVELOPER] as const;

export const myHrRoutes = new Elysia({ prefix: '/my' })
  // Read-only attendance for own records; employees cannot check-in/out
  .get('/attendance', async ({ query, headers }) => {
    const user = await authorize(headers, NON_ADMIN_ROLES);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    const now = new Date();
    const res = await getOwnAttendance(
      user.employeeId,
      Number(query.month ?? now.getMonth() + 1),
      Number(query.year ?? now.getFullYear())
    );
    const paged = paginateArray(res.logs, query);
    return {
      summary: res.summary,
      logs: paged.items,
      page: paged.page,
      pageSize: paged.pageSize,
      totalRecords: paged.totalRecords,
      totalPages: paged.totalPages,
    };
  })
  // View own leave records
  .get('/leaves', async ({ query, headers }) => {
    const user = await authorize(headers, NON_ADMIN_ROLES);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return paginateArray(await listLeaves({ employeeId: user.employeeId }), query);
  })
  // Only Developers can apply for their own leave (automatically ACTIVE, no approval needed)
  .post(
    '/leaves',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.DEVELOPER]);
      if (!user.employeeId) throw new BadRequestError('Employee profile missing');
      return applyLeave({
        employeeId: user.employeeId,
        leaveDate: body.leaveDate,
        reason: body.reason,
        actorUserId: user.userId,
      });
    },
    {
      body: t.Object({
        leaveDate: t.String({ pattern: '^\\d{4}-\\d{2}-\\d{2}$' }),
        reason: t.Optional(t.String({ maxLength: 500 })),
      }),
    }
  )
  // Only Developers can revoke their own leave (up to and including leaveDate)
  .patch('/leaves/:id/revoke', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.DEVELOPER]);
    return revokeLeave({
      leaveId: params.id,
      actorUserId: user.userId,
      actorRole: user.role,
      actorEmployeeId: user.employeeId,
    });
  })
  // Read-only salary history for own records
  .get('/salaries', async ({ query, headers }) => {
    const user = await authorize(headers, NON_ADMIN_ROLES);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return paginateArray(await getOwnSalaryHistory(user.employeeId), query);
  });
