import { and, asc, desc, eq, lt, ne } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES } from '../../constants/roles';
import type { ShopStatus } from '../../constants/statuses';
import { db } from '../../db';
import {
  dailyAssignments,
  employees,
  shops,
  shopStatusHistory,
  users,
} from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';
import { ensureOnHoldProjectForShop } from './shops.service';

export async function runDailyAssignmentRollover(targetDate = todayIsoDate()) {
  const lockAcquired = await cache.acquireLock(CacheKeys.dailyRolloverLock(targetDate), 300);
  if (!lockAcquired) return { carriedOver: 0 };

  const unvisitedPast = await db
    .select()
    .from(dailyAssignments)
    .where(
      and(
        lt(dailyAssignments.assignedDate, targetDate),
        ne(dailyAssignments.status, 'Visited'),
        eq(dailyAssignments.rolledOver, false)
      )
    );

  let carriedOver = 0;
  for (const item of unvisitedPast) {
    const [alreadyToday] = await db
      .select({ id: dailyAssignments.id })
      .from(dailyAssignments)
      .where(
        and(
          eq(dailyAssignments.executiveId, item.executiveId),
          eq(dailyAssignments.shopId, item.shopId),
          eq(dailyAssignments.assignedDate, targetDate)
        )
      )
      .limit(1);

    if (!alreadyToday) {
      await db
        .insert(dailyAssignments)
        .values({
          shopId: item.shopId,
          executiveId: item.executiveId,
          assignedBy: item.assignedBy,
          assignedDate: targetDate,
          originalAssignedDate: item.originalAssignedDate,
          status: 'Carried Over',
          isCarriedOver: true,
          rolledOver: false,
        })
        .onConflictDoNothing({
          target: [dailyAssignments.executiveId, dailyAssignments.shopId, dailyAssignments.assignedDate],
        });
      carriedOver += 1;
    }

    await db
      .update(dailyAssignments)
      .set({
        status: item.status === 'Pending' ? 'Carried Over' : item.status,
        rolledOver: true,
        updatedAt: new Date(),
      })
      .where(eq(dailyAssignments.id, item.id));
  }

  return { carriedOver };
}

export async function getAssignmentsOverview(date: string) {
  const execs = await db
    .select({
      executiveId: employees.id,
      executiveName: employees.fullName,
      territory: employees.territory,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(users.role, ROLES.SALES_EXECUTIVE), eq(users.isActive, true)))
    .orderBy(asc(employees.fullName));

  const items = await db
    .select()
    .from(dailyAssignments)
    .where(eq(dailyAssignments.assignedDate, date));

  return execs.map((ex) => {
    const mine = items.filter((i) => i.executiveId === ex.executiveId);
    return {
      executiveId: ex.executiveId,
      executiveName: ex.executiveName,
      territory: ex.territory ?? '',
      totalAssigned: mine.length,
      visitedShops: mine.filter((i) => i.status === 'Visited').length,
      pendingShops: mine.filter((i) => i.status === 'Pending').length,
      carriedOverShops: mine.filter((i) => i.status === 'Carried Over' || i.isCarriedOver).length,
    };
  });
}

export async function listAssignments(filters: {
  date?: string;
  executiveId?: string;
}) {
  const conditions = [];
  if (filters.date) conditions.push(eq(dailyAssignments.assignedDate, filters.date));
  if (filters.executiveId) conditions.push(eq(dailyAssignments.executiveId, filters.executiveId));

  return db
    .select({
      id: dailyAssignments.id,
      shopId: dailyAssignments.shopId,
      shopName: shops.shopName,
      projectName: shops.projectName,
      spokenTo: shops.spokenTo,
      contactNumber: shops.contactNumber,
      address: shops.address,
      shopStatus: shops.status,
      executiveId: dailyAssignments.executiveId,
      executiveName: employees.fullName,
      assignedDate: dailyAssignments.assignedDate,
      originalAssignedDate: dailyAssignments.originalAssignedDate,
      status: dailyAssignments.status,
      isCarriedOver: dailyAssignments.isCarriedOver,
      visitedAt: dailyAssignments.visitedAt,
      visitRemark: dailyAssignments.visitRemark,
      statusUpdatedTo: dailyAssignments.statusUpdatedTo,
    })
    .from(dailyAssignments)
    .innerJoin(shops, eq(shops.id, dailyAssignments.shopId))
    .innerJoin(employees, eq(employees.id, dailyAssignments.executiveId))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(dailyAssignments.assignedDate), asc(shops.shopName));
}

export async function assignShopsToExecutive(
  params: {
    executiveId: string;
    assignedDate: string;
    shopIds: string[];
  },
  actorUserId: string
) {
  if (params.assignedDate < todayIsoDate()) {
    throw new BadRequestError('Assignments cannot be created or modified for past dates');
  }

  const [exec] = await db
    .select({ id: employees.id, fullName: employees.fullName, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.executiveId))
    .limit(1);

  if (!exec || exec.role !== ROLES.SALES_EXECUTIVE) {
    throw new NotFoundError('Sales Executive not found');
  }

  const uniqueShopIds = Array.from(new Set(params.shopIds));
  let assignedCount = 0;
  for (const shopId of uniqueShopIds) {
    const [existing] = await db
      .select({ id: dailyAssignments.id })
      .from(dailyAssignments)
      .where(
        and(
          eq(dailyAssignments.executiveId, params.executiveId),
          eq(dailyAssignments.shopId, shopId),
          eq(dailyAssignments.assignedDate, params.assignedDate)
        )
      )
      .limit(1);

    if (!existing) {
      await db
        .insert(dailyAssignments)
        .values({
          shopId,
          executiveId: params.executiveId,
          assignedBy: actorUserId,
          assignedDate: params.assignedDate,
          originalAssignedDate: params.assignedDate,
          status: 'Pending',
          isCarriedOver: false,
          rolledOver: false,
        })
        .onConflictDoNothing({
          target: [dailyAssignments.executiveId, dailyAssignments.shopId, dailyAssignments.assignedDate],
        });
      assignedCount += 1;
    }
  }

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'daily_assignment',
    entityId: params.executiveId,
    description: `Assigned ${assignedCount} shop(s) to ${exec.fullName} for ${params.assignedDate}`,
    statusLabel: 'Assigned',
  });
  await cache.del(
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(params.executiveId)
  );

  return { assignedCount };
}

export async function syncExecutiveAssignments(
  params: {
    executiveId: string;
    assignedDate: string;
    shopIds: string[];
  },
  actorUserId: string
) {
  if (params.assignedDate < todayIsoDate()) {
    throw new BadRequestError('Assignments cannot be created or modified for past dates');
  }

  const [exec] = await db
    .select({ id: employees.id, fullName: employees.fullName, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.executiveId))
    .limit(1);

  if (!exec || exec.role !== ROLES.SALES_EXECUTIVE) {
    throw new NotFoundError('Sales Executive not found');
  }

  const targetSet = new Set(params.shopIds);

  const summary = await db.transaction(async (tx) => {
    const existingRows = await tx
      .select()
      .from(dailyAssignments)
      .where(
        and(
          eq(dailyAssignments.executiveId, params.executiveId),
          eq(dailyAssignments.assignedDate, params.assignedDate)
        )
      );

    const existingShopMap = new Map(existingRows.map((r) => [r.shopId, r]));
    let addedCount = 0;
    let removedCount = 0;

    for (const row of existingRows) {
      if (!targetSet.has(row.shopId) && row.status !== 'Visited') {
        await tx.delete(dailyAssignments).where(eq(dailyAssignments.id, row.id));
        removedCount += 1;
      }
    }

    for (const shopId of targetSet) {
      if (!existingShopMap.has(shopId)) {
        await tx
          .insert(dailyAssignments)
          .values({
            shopId,
            executiveId: params.executiveId,
            assignedBy: actorUserId,
            assignedDate: params.assignedDate,
            originalAssignedDate: params.assignedDate,
            status: 'Pending',
            isCarriedOver: false,
            rolledOver: false,
          })
          .onConflictDoNothing({
            target: [dailyAssignments.executiveId, dailyAssignments.shopId, dailyAssignments.assignedDate],
          });
        addedCount += 1;
      }
    }

    return { addedCount, removedCount };
  });

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'daily_assignment',
    entityId: params.executiveId,
    description: `Synced daily assignments for ${exec.fullName} on ${params.assignedDate} (+${summary.addedCount}, -${summary.removedCount})`,
    statusLabel: 'Synced',
  });
  await cache.del(
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(params.executiveId)
  );

  return summary;
}

export async function logShopVisit(params: {
  assignmentId: string;
  status: ShopStatus;
  remark: string;
  followUpRequired?: boolean;
  followUpDate?: string | null;
  actorUserId: string;
  actorRole: string;
  actorEmployeeId: string | null;
}) {
  const remark = params.remark.trim();
  if (!remark) {
    throw new BadRequestError('A non-empty remark is required when logging a shop visit');
  }

  const [assignment] = await db
    .select({
      id: dailyAssignments.id,
      shopId: dailyAssignments.shopId,
      executiveId: dailyAssignments.executiveId,
      shopName: shops.shopName,
      prevShopStatus: shops.status,
    })
    .from(dailyAssignments)
    .innerJoin(shops, eq(shops.id, dailyAssignments.shopId))
    .where(eq(dailyAssignments.id, params.assignmentId))
    .limit(1);

  if (!assignment) {
    throw new NotFoundError('Daily assignment not found');
  }

  if (
    params.actorRole === ROLES.SALES_EXECUTIVE &&
    assignment.executiveId !== params.actorEmployeeId
  ) {
    throw new ForbiddenError('Sales Executives can only log visits for their own assigned shops');
  }

  const today = todayIsoDate();
  const isArchived = ['Completed', 'Closed', 'Lost'].includes(params.status);

  const result = await db.transaction(async (tx) => {
    const [updatedAssignment] = await tx
      .update(dailyAssignments)
      .set({
        status: 'Visited',
        visitedAt: new Date(),
        visitRemark: remark,
        statusUpdatedTo: params.status,
        updatedAt: new Date(),
      })
      .where(eq(dailyAssignments.id, params.assignmentId))
      .returning();

    const [updatedShop] = await tx
      .update(shops)
      .set({
        status: params.status,
        clientRemark: remark,
        lastEnquiredDate: today,
        followUpRequired: params.followUpRequired ?? Boolean(params.followUpDate),
        followUpDate: params.followUpDate ?? null,
        isArchived,
        archivedAt: isArchived ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(shops.id, assignment.shopId))
      .returning();

    await tx.insert(shopStatusHistory).values({
      shopId: assignment.shopId,
      fromStatus: assignment.prevShopStatus,
      toStatus: params.status,
      remark,
      changedBy: params.actorUserId,
    });

    if (params.status === 'On Development') {
      await ensureOnHoldProjectForShop(tx, updatedShop, params.actorUserId);
    }

    return updatedAssignment;
  });

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'SALES',
    entityType: 'visit',
    entityId: result.id,
    description: `Logged visit for "${assignment.shopName}" -> ${params.status}`,
    statusLabel: 'Visited',
  });
  await cache.del(
    CacheKeys.dashboardAdmin(),
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(assignment.executiveId)
  );

  return result;
}

export async function listExecutiveVisitHistory(executiveId: string) {
  return db
    .select({
      id: dailyAssignments.id,
      shopId: dailyAssignments.shopId,
      shopName: shops.shopName,
      projectName: shops.projectName,
      assignedDate: dailyAssignments.assignedDate,
      visitedAt: dailyAssignments.visitedAt,
      visitRemark: dailyAssignments.visitRemark,
      statusUpdatedTo: dailyAssignments.statusUpdatedTo,
    })
    .from(dailyAssignments)
    .innerJoin(shops, eq(shops.id, dailyAssignments.shopId))
    .where(
      and(
        eq(dailyAssignments.executiveId, executiveId),
        eq(dailyAssignments.status, 'Visited')
      )
    )
    .orderBy(desc(dailyAssignments.visitedAt));
}
