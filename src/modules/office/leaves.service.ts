import { and, desc, eq, ilike } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES } from '../../constants/roles';
import { db } from '../../db';
import { attendanceLogs, employees, leaveRequests, users } from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

export async function listLeaves(filters: {
  employeeId?: string;
  status?: 'ACTIVE' | 'REVOKED';
  search?: string;
}) {
  const conditions = [];
  if (filters.employeeId) conditions.push(eq(leaveRequests.employeeId, filters.employeeId));
  if (filters.status) conditions.push(eq(leaveRequests.status, filters.status));
  if (filters.search?.trim()) conditions.push(ilike(employees.fullName, `%${filters.search.trim()}%`));

  const rows = await db
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      employeeName: employees.fullName,
      employeeCode: users.employeeCode,
      role: users.role,
      leaveDate: leaveRequests.leaveDate,
      submittedDate: leaveRequests.submittedDate,
      reason: leaveRequests.reason,
      status: leaveRequests.status,
      revokedAt: leaveRequests.revokedAt,
      createdAt: leaveRequests.createdAt,
    })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .innerJoin(users, eq(users.id, employees.userId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(leaveRequests.leaveDate), desc(leaveRequests.createdAt));

  return rows;
}

export async function applyLeave(params: {
  employeeId: string;
  leaveDate: string;
  reason?: string;
  actorUserId: string;
}) {
  const [emp] = await db
    .select({ id: employees.id, fullName: employees.fullName, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  if (params.leaveDate < todayIsoDate()) {
    throw new BadRequestError('Cannot apply for leave on a past date');
  }

  const [duplicate] = await db
    .select({ id: leaveRequests.id })
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, params.employeeId),
        eq(leaveRequests.leaveDate, params.leaveDate),
        eq(leaveRequests.status, 'ACTIVE')
      )
    )
    .limit(1);

  if (duplicate) {
    throw new ConflictError(`An active leave already exists for ${params.leaveDate}`);
  }

  const submittedDate = todayIsoDate();

  const created = await db.transaction(async (tx) => {
    // Automatically marked ACTIVE — no PENDING or APPROVED status
    const [leave] = await tx
      .insert(leaveRequests)
      .values({
        employeeId: params.employeeId,
        leaveDate: params.leaveDate,
        submittedDate,
        reason: params.reason?.trim() ?? '',
        status: 'ACTIVE',
        createdBy: params.actorUserId,
      })
      .returning();

    // Sync active leave date with attendance as Absent
    const [existingAtt] = await tx
      .select({ id: attendanceLogs.id })
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, params.employeeId),
          eq(attendanceLogs.workDate, params.leaveDate)
        )
      )
      .limit(1);

    if (existingAtt) {
      await tx
        .update(attendanceLogs)
        .set({
          officeInTime: null,
          officeOutTime: null,
          status: 'Absent',
          source: 'LEAVE_SYNC',
          updatedBy: params.actorUserId,
          updatedAt: new Date(),
        })
        .where(eq(attendanceLogs.id, existingAtt.id));
    } else {
      await tx.insert(attendanceLogs).values({
        employeeId: params.employeeId,
        workDate: params.leaveDate,
        officeInTime: null,
        officeOutTime: null,
        status: 'Absent',
        source: 'LEAVE_SYNC',
        updatedBy: params.actorUserId,
      });
    }

    return leave;
  });

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'OFFICE',
    entityType: 'leave',
    entityId: created.id,
    description: `Submitted ACTIVE leave for ${emp.fullName} on ${params.leaveDate} (synced Absent in attendance)`,
    statusLabel: 'Active Leave',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return created;
}

export async function revokeLeave(params: {
  leaveId: string;
  actorUserId: string;
  actorRole: string;
  actorEmployeeId: string | null;
}) {
  const [leave] = await db
    .select({
      id: leaveRequests.id,
      employeeId: leaveRequests.employeeId,
      leaveDate: leaveRequests.leaveDate,
      status: leaveRequests.status,
      employeeName: employees.fullName,
    })
    .from(leaveRequests)
    .innerJoin(employees, eq(employees.id, leaveRequests.employeeId))
    .where(eq(leaveRequests.id, params.leaveId))
    .limit(1);

  if (!leave) {
    throw new NotFoundError('Leave record not found');
  }

  if (params.actorRole !== ROLES.ADMIN && leave.employeeId !== params.actorEmployeeId) {
    throw new ForbiddenError('You can only revoke your own leave records');
  }

  if (leave.status === 'REVOKED') {
    throw new BadRequestError('Leave is already revoked');
  }

  if (todayIsoDate() > leave.leaveDate) {
    throw new BadRequestError(
      'Leave can only be revoked up to and including the leave date'
    );
  }

  const updated = await db.transaction(async (tx) => {
    const [revoked] = await tx
      .update(leaveRequests)
      .set({
        status: 'REVOKED',
        revokedBy: params.actorUserId,
        revokedAt: new Date(),
        updatedAt: new Date(),
      })
      .where(eq(leaveRequests.id, params.leaveId))
      .returning();

    // Remove auto-synced Absent attendance entry so attendance is no longer marked Absent from leave
    await tx
      .delete(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, leave.employeeId),
          eq(attendanceLogs.workDate, leave.leaveDate),
          eq(attendanceLogs.source, 'LEAVE_SYNC')
        )
      );

    return revoked;
  });

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'OFFICE',
    entityType: 'leave',
    entityId: leave.id,
    description: `Revoked leave for ${leave.employeeName} (${leave.leaveDate}) and cleared synced Absent record`,
    statusLabel: 'Revoked',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return updated;
}
