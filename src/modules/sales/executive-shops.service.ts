import { and, desc, eq, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import type { ExecutiveShopReviewStatus, ShopStatus } from '../../constants/statuses';
import { db } from '../../db';
import { employees, executiveAddedShops, shops, shopStatusHistory } from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';
import { ensureOnHoldProjectForShop } from './shops.service';

export async function listExecutiveAddedShops(filters: {
  addedBy?: string;
  month?: number;
  year?: number;
  status?: string;
}) {
  const conditions = [];
  if (filters.addedBy) conditions.push(eq(executiveAddedShops.addedBy, filters.addedBy));
  if (filters.month) {
    conditions.push(sql`EXTRACT(MONTH FROM ${executiveAddedShops.addedDate}) = ${filters.month}`);
  }
  if (filters.year) {
    conditions.push(sql`EXTRACT(YEAR FROM ${executiveAddedShops.addedDate}) = ${filters.year}`);
  }
  if (filters.status && filters.status !== 'ALL') {
    conditions.push(
      eq(executiveAddedShops.reviewStatus, filters.status as ExecutiveShopReviewStatus)
    );
  }

  return db
    .select({
      id: executiveAddedShops.id,
      shopName: executiveAddedShops.shopName,
      projectName: executiveAddedShops.projectName,
      spokenTo: executiveAddedShops.spokenTo,
      contactNumber: executiveAddedShops.contactNumber,
      address: executiveAddedShops.address,
      initialRemark: executiveAddedShops.initialRemark,
      extraProjectAmount: executiveAddedShops.extraProjectAmount,
      addedBy: executiveAddedShops.addedBy,
      addedByName: employees.fullName,
      addedDate: executiveAddedShops.addedDate,
      reviewStatus: executiveAddedShops.reviewStatus,
      reviewedAt: executiveAddedShops.reviewedAt,
      linkedShopId: executiveAddedShops.linkedShopId,
    })
    .from(executiveAddedShops)
    .innerJoin(employees, eq(employees.id, executiveAddedShops.addedBy))
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(executiveAddedShops.addedDate), desc(executiveAddedShops.createdAt));
}

export async function submitExecutiveAddedShop(
  input: {
    shopName: string;
    projectName: string;
    spokenTo?: string;
    contactNumber: string;
    address: string;
    initialRemark?: string;
    extraProjectAmount?: number;
  },
  employeeId: string,
  actorUserId: string
) {
  const [created] = await db
    .insert(executiveAddedShops)
    .values({
      shopName: input.shopName.trim(),
      projectName: input.projectName.trim(),
      spokenTo: input.spokenTo?.trim() ?? '',
      contactNumber: input.contactNumber.trim(),
      address: input.address.trim(),
      initialRemark: input.initialRemark?.trim() ?? '',
      extraProjectAmount: Number(input.extraProjectAmount ?? 0).toFixed(2),
      addedBy: employeeId,
      addedDate: todayIsoDate(),
      reviewStatus: 'Pending',
    })
    .returning();

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'executive_added_shop',
    entityId: created.id,
    description: `Submitted field shop "${created.shopName}" for Sales Manager review`,
    statusLabel: 'Pending Review',
  });
  await cache.del(
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(employeeId)
  );

  return created;
}

export async function reviewExecutiveAddedShop(
  submissionId: string,
  action: 'Move to main list' | 'On Development' | 'Completed' | 'Already in my list',
  reviewerUserId: string
) {
  const [sub] = await db
    .select()
    .from(executiveAddedShops)
    .where(eq(executiveAddedShops.id, submissionId))
    .limit(1);

  if (!sub) {
    throw new NotFoundError('Submitted shop record not found');
  }
  if (sub.reviewStatus !== 'Pending') {
    throw new BadRequestError('This submission has already been reviewed');
  }

  const [execEmp] = await db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(eq(employees.id, sub.addedBy))
    .limit(1);

  const updated = await db.transaction(async (tx) => {
    let linkedShopId: string | null = null;

    if (action !== 'Already in my list') {
      const targetShopStatus: ShopStatus =
        action === 'On Development'
          ? 'On Development'
          : action === 'Completed'
            ? 'Completed'
            : 'Open';
      const isArchived = targetShopStatus === 'Completed';

      const [shop] = await tx
        .insert(shops)
        .values({
          shopName: sub.shopName,
          projectName: sub.projectName,
          spokenTo: sub.spokenTo || 'Owner',
          contactNumber: sub.contactNumber,
          address: sub.address,
          extraProjectAmount: sub.extraProjectAmount,
          status: targetShopStatus,
          lastEnquiredDate: sub.addedDate,
          clientRemark: sub.initialRemark || `Reviewed from executive submission (${action})`,
          salesPersonType: 'SALES_EXECUTIVE',
          salesPersonEmployeeId: sub.addedBy,
          salesPersonName: execEmp?.fullName ?? '',
          isArchived,
          archivedAt: isArchived ? new Date() : null,
          createdBy: reviewerUserId,
        })
        .returning();

      linkedShopId = shop.id;

      await tx.insert(shopStatusHistory).values({
        shopId: shop.id,
        fromStatus: null,
        toStatus: targetShopStatus,
        remark: `Executive submission reviewed as "${action}"`,
        changedBy: reviewerUserId,
      });

      if (targetShopStatus === 'On Development') {
        await ensureOnHoldProjectForShop(tx, shop, reviewerUserId);
      }
    }

    const [saved] = await tx
      .update(executiveAddedShops)
      .set({
        reviewStatus: action,
        reviewedBy: reviewerUserId,
        reviewedAt: new Date(),
        linkedShopId,
        updatedAt: new Date(),
      })
      .where(eq(executiveAddedShops.id, submissionId))
      .returning();

    return saved;
  });

  await recordAuditLog({
    actorId: reviewerUserId,
    module: 'SALES',
    entityType: 'executive_added_shop',
    entityId: submissionId,
    description: `Reviewed "${sub.shopName}" -> ${action}`,
    statusLabel: action,
  });
  await cache.del(
    CacheKeys.dashboardAdmin(),
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(sub.addedBy)
  );

  return updated;
}

export async function updateExecutiveAddedShop(
  submissionId: string,
  input: {
    shopName: string;
    projectName: string;
    spokenTo?: string;
    contactNumber: string;
    address: string;
    initialRemark?: string;
    extraProjectAmount?: number;
  },
  actorUserId: string
) {
  const [sub] = await db
    .select()
    .from(executiveAddedShops)
    .where(eq(executiveAddedShops.id, submissionId))
    .limit(1);

  if (!sub) {
    throw new NotFoundError('Submitted shop record not found');
  }

  const nextValues = {
    shopName: input.shopName.trim(),
    projectName: input.projectName.trim(),
    spokenTo: input.spokenTo?.trim() ?? '',
    contactNumber: input.contactNumber.trim(),
    address: input.address.trim(),
    initialRemark: input.initialRemark?.trim() ?? '',
    extraProjectAmount: input.extraProjectAmount !== undefined
      ? Number(input.extraProjectAmount).toFixed(2)
      : sub.extraProjectAmount,
    updatedAt: new Date(),
  };

  const saved = await db.transaction(async (tx) => {
    const [updated] = await tx
      .update(executiveAddedShops)
      .set(nextValues)
      .where(eq(executiveAddedShops.id, submissionId))
      .returning();

    if (sub.linkedShopId) {
      await tx
        .update(shops)
        .set({
          shopName: nextValues.shopName,
          projectName: nextValues.projectName,
          spokenTo: nextValues.spokenTo || 'Owner',
          contactNumber: nextValues.contactNumber,
          address: nextValues.address,
          extraProjectAmount: nextValues.extraProjectAmount,
          clientRemark: nextValues.initialRemark,
          updatedAt: new Date(),
        })
        .where(eq(shops.id, sub.linkedShopId));
    }

    return updated;
  });

  const [execEmp] = await db
    .select({ fullName: employees.fullName })
    .from(employees)
    .where(eq(employees.id, saved.addedBy))
    .limit(1);

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'executive_added_shop',
    entityId: submissionId,
    description: `Edited executive-submitted shop "${saved.shopName}"`,
    statusLabel: saved.reviewStatus,
  });
  await cache.del(
    CacheKeys.dashboardAdmin(),
    CacheKeys.dashboardSalesManager(),
    CacheKeys.dashboardSalesExecutive(saved.addedBy)
  );

  return {
    ...saved,
    addedByName: execEmp?.fullName ?? '',
  };
}
