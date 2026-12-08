import { and, desc, eq, ilike, inArray, ne, or, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES } from '../../constants/roles';
import type { ProjectPaymentStatus, ProjectStatus } from '../../constants/statuses';
import { db } from '../../db';
import {
  employees,
  projectDevelopers,
  projects,
  projectTasks,
  projectTransactions,
  shops,
  shopStatusHistory,
  users,
} from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { paginateArray, type PaginationQuery } from '../../utils/pagination';
import { listRecentAuditLogs, recordAuditLog } from '../audit-logs/audit.service';

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

export function computeProjectFinancials(
  projectAmountRaw: string | number | null | undefined,
  paidAmountRaw: string | number | null | undefined,
  extraAmountRaw: string | number | null | undefined = 0
): {
  baseProjectAmount: number;
  extraProjectAmount: number;
  projectAmount: number;
  paidAmount: number;
  unpaidAmount: number;
  paymentStatus: ProjectPaymentStatus;
} {
  const baseProjectAmount = roundMoney(Number(projectAmountRaw ?? 0));
  const extraProjectAmount = roundMoney(Number(extraAmountRaw ?? 0));
  const projectAmount = roundMoney(baseProjectAmount + extraProjectAmount);
  const paidAmount = roundMoney(Number(paidAmountRaw ?? 0));
  const unpaidAmount = Math.max(0, roundMoney(projectAmount - paidAmount));

  let paymentStatus: ProjectPaymentStatus = 'Unpaid';
  if (projectAmount > 0 && unpaidAmount <= 0) {
    paymentStatus = 'Fully Paid';
  } else if (paidAmount > 0 && unpaidAmount > 0) {
    paymentStatus = 'Partially Paid';
  } else if (projectAmount === 0 && paidAmount > 0) {
    paymentStatus = 'Fully Paid';
  }

  return {
    baseProjectAmount,
    extraProjectAmount,
    projectAmount,
    paidAmount,
    unpaidAmount,
    paymentStatus,
  };
}

export async function listProjectsForRole(
  params: {
    role: string;
    employeeId: string | null;
    status?: string;
    search?: string;
    year?: number;
  } & PaginationQuery
) {
  let rows;
  const isHistoryCompletedUnpaid = params.status === 'Completed but Unpaid';
  const isCombinedHistory = params.status === 'HISTORY';

  const searchCondition = params.search?.trim()
    ? or(
        ilike(projects.name, `%${params.search.trim()}%`),
        ilike(projects.clientName, `%${params.search.trim()}%`)
      )
    : undefined;

  if (params.role === ROLES.ADMIN) {
    const statusClause = isCombinedHistory
      ? inArray(projects.status, ['Completed', 'Cancelled'])
      : isHistoryCompletedUnpaid
        ? eq(projects.status, 'Completed')
        : params.status
          ? eq(projects.status, params.status as ProjectStatus)
          : undefined;
    const whereClause =
      statusClause && searchCondition
        ? and(statusClause, searchCondition)
        : statusClause ?? searchCondition;

    rows = await db
      .select()
      .from(projects)
      .where(whereClause)
      .orderBy(desc(projects.updatedAt));
  } else if (params.role === ROLES.DEVELOPER) {
    if (!params.employeeId) return paginateArray([], params);
    const assigned = await db
      .select({ projectId: projectDevelopers.projectId })
      .from(projectDevelopers)
      .where(eq(projectDevelopers.employeeId, params.employeeId));
    const ids = assigned.map((a) => a.projectId);
    if (ids.length === 0) return paginateArray([], params);
    const baseDevClause = and(inArray(projects.id, ids), eq(projects.status, 'On Development'));
    rows = await db
      .select()
      .from(projects)
      .where(searchCondition ? and(baseDevClause, searchCondition) : baseDevClause)
      .orderBy(desc(projects.updatedAt));
  } else {
    throw new ForbiddenError('Role not permitted to access projects');
  }

  if (isHistoryCompletedUnpaid) {
    rows = rows.filter((r) => computeProjectFinancials(r.projectAmount, r.paidAmount, r.extraProjectAmount).unpaidAmount > 0);
  }

  if (params.year) {
    rows = rows.filter((row) => {
      const relevantDate = row.completedAt ?? row.cancelledAt ?? row.updatedAt;
      return relevantDate.getFullYear() === params.year;
    });
  }

  const paged = paginateArray(rows, params);
  if (paged.items.length === 0) {
    return paged;
  }

  const projectIds = paged.items.map((r) => r.id);
  const [devs, tasks] = await Promise.all([
    db
      .select({
        projectId: projectDevelopers.projectId,
        employeeId: employees.id,
        fullName: employees.fullName,
      })
      .from(projectDevelopers)
      .innerJoin(employees, eq(employees.id, projectDevelopers.employeeId))
      .where(inArray(projectDevelopers.projectId, projectIds)),
    db
      .select()
      .from(projectTasks)
      .where(inArray(projectTasks.projectId, projectIds)),
  ]);

  const items = paged.items.map((p) => {
    const pDevs = devs.filter((d) => d.projectId === p.id);
    const allTasks = tasks.filter((t) => t.projectId === p.id);
    const visibleTasks =
      params.role === ROLES.DEVELOPER
        ? allTasks.filter((t) => t.assignedTo === params.employeeId)
        : allTasks;
    const completedCount = visibleTasks.filter((t) => t.status === 'Completed').length;
    const totalCount = visibleTasks.length;
    const progress = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;
    const financials = computeProjectFinancials(p.projectAmount, p.paidAmount, p.extraProjectAmount);

    return {
      ...p,
      ...financials,
      developers: pDevs,
      taskStats: {
        total: totalCount,
        public: visibleTasks.filter((t) => t.status === 'Public').length,
        inProcess: visibleTasks.filter((t) => t.status === 'In Process').length,
        completed: completedCount,
        progress,
      },
    };
  });

  return {
    ...paged,
    items,
  };
}

export async function createOnHoldProject(
  input: { name: string; clientName: string; description?: string },
  adminUserId: string
) {
  const [created] = await db
    .insert(projects)
    .values({
      name: input.name.trim(),
      clientName: input.clientName.trim(),
      description: input.description?.trim() ?? '',
      source: 'ADMIN',
      status: 'On Hold',
      createdBy: adminUserId,
    })
    .returning();

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: created.id,
    description: `Created On Hold project "${created.name}"`,
    statusLabel: 'On Hold',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return created;
}

export async function moveProjectToDevelopment(
  projectId: string,
  input: {
    startDate: string;
    estimatedEndDate: string;
    developerIds: string[];
  },
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status !== 'On Hold') {
    throw new BadRequestError('Only On Hold projects can be moved to Development');
  }
  if (input.estimatedEndDate < input.startDate) {
    throw new BadRequestError('Estimated End Date cannot precede Start Date');
  }
  // Verify every assigned employee is strictly a DEVELOPER
  const devRows = await db
    .select({ id: employees.id, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(inArray(employees.id, input.developerIds));

  if (devRows.length !== input.developerIds.length) {
    throw new BadRequestError('One or more selected developers were not found');
  }
  for (const d of devRows) {
    if (d.role !== ROLES.DEVELOPER) {
      throw new BadRequestError('Only employees with role DEVELOPER can be assigned to projects');
    }
  }

  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(projects)
      .set({
        status: 'On Development',
        startDate: input.startDate,
        estimatedEndDate: input.estimatedEndDate,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), eq(projects.status, 'On Hold')))
      .returning();

    if (!saved) throw new BadRequestError('Only On Hold projects can be moved to Development');

    await tx.delete(projectDevelopers).where(eq(projectDevelopers.projectId, projectId));
    await tx.insert(projectDevelopers).values(
      input.developerIds.map((empId) => ({
        projectId,
        employeeId: empId,
        assignedBy: adminUserId,
      }))
    );

    let [shop] = saved.sourceShopId
      ? await tx.select().from(shops).where(eq(shops.id, saved.sourceShopId)).limit(1)
      : [];
    if (!shop) {
      const legacyShops = await tx.select().from(shops).where(sql`lower(trim(${shops.shopName})) = ${saved.clientName.trim().toLowerCase()}`).limit(2);
      if (legacyShops.length === 1) shop = legacyShops[0];
    }
    if (shop && shop.status !== 'On Development') {
      const [updatedShop] = await tx.update(shops).set({
        status: 'On Development',
        isArchived: false,
        archivedAt: null,
        updatedAt: new Date(),
      }).where(and(eq(shops.id, shop.id), ne(shops.status, 'On Development'))).returning({ id: shops.id });
      if (updatedShop) {
        await tx.insert(shopStatusHistory).values({
          shopId: shop.id,
          fromStatus: shop.status,
          toStatus: 'On Development',
          remark: 'Automatically updated when linked project moved from On Hold to Development',
          changedBy: adminUserId,
        });
      }
    }

    return saved;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Moved "${updated.name}" to On Development (${input.developerIds.length} developers)`,
    statusLabel: 'On Development',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.del(CacheKeys.dashboardSalesManager());
  await cache.delByPrefix('kpi:dev:');

  return {
    ...updated,
    ...computeProjectFinancials(updated.projectAmount, updated.paidAmount, updated.extraProjectAmount),
  };
}

export async function getProjectDetailsForRole(params: {
  projectId: string;
  role: string;
  employeeId: string | null;
}) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, params.projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');

  const developers = await db
    .select({
      employeeId: employees.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      email: users.email,
      role: users.role,
    })
    .from(projectDevelopers)
    .innerJoin(employees, eq(employees.id, projectDevelopers.employeeId))
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(projectDevelopers.projectId, params.projectId));

  if (params.role === ROLES.DEVELOPER) {
    const isAssigned = developers.some((d) => d.employeeId === params.employeeId);
    if (!isAssigned || proj.status !== 'On Development') {
      throw new ForbiddenError('You can only view active projects assigned to you');
    }
  } else if (params.role !== ROLES.ADMIN) {
    throw new ForbiddenError('Role not permitted to access projects');
  }

  const allTasks = await db
    .select({
      id: projectTasks.id,
      projectId: projectTasks.projectId,
      section: projectTasks.section,
      title: projectTasks.title,
      description: projectTasks.description,
      priority: projectTasks.priority,
      dueDate: projectTasks.dueDate,
      status: projectTasks.status,
      assignedTo: projectTasks.assignedTo,
      assignedAt: projectTasks.assignedAt,
      completedBy: projectTasks.completedBy,
      completedAt: projectTasks.completedAt,
      createdAt: projectTasks.createdAt,
      assignedToName: employees.fullName,
    })
    .from(projectTasks)
    .leftJoin(employees, eq(employees.id, projectTasks.assignedTo))
    .where(eq(projectTasks.projectId, params.projectId))
    .orderBy(desc(projectTasks.createdAt));

  // Developers assigned to the project see all tasks on that project (including Public tasks & who booked booked tasks)
  const tasks = allTasks;

  const history = await listRecentAuditLogs(30, {
    entityType: 'project',
    entityId: params.projectId,
  });

  const transactions =
    params.role === ROLES.ADMIN
      ? await db
          .select({
            id: projectTransactions.id,
            projectId: projectTransactions.projectId,
            shopId: projectTransactions.shopId,
            transactionDate: projectTransactions.transactionDate,
            transactionType: projectTransactions.transactionType,
            description: projectTransactions.description,
            amount: projectTransactions.amount,
            paymentMode: projectTransactions.paymentMode,
            referenceNumber: projectTransactions.referenceNumber,
            addedBy: projectTransactions.addedBy,
            addedByName: employees.fullName,
            addedByEmail: users.email,
            createdAt: projectTransactions.createdAt,
          })
          .from(projectTransactions)
          .innerJoin(users, eq(users.id, projectTransactions.addedBy))
          .leftJoin(employees, eq(employees.userId, users.id))
          .where(and(
            eq(projectTransactions.projectId, params.projectId),
            inArray(projectTransactions.transactionType, ['Payment', 'Deduction'])
          ))
          .orderBy(desc(projectTransactions.transactionDate), desc(projectTransactions.createdAt))
      : [];

  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const total = tasks.length;
  const financials = computeProjectFinancials(proj.projectAmount, proj.paidAmount, proj.extraProjectAmount);

  return {
    project: {
      ...proj,
      ...financials,
    },
    developers,
    tasks,
    history,
    transactions: transactions.map((txRow) => ({
      id: txRow.id,
      projectId: txRow.projectId,
      shopId: txRow.shopId,
      transactionDate: txRow.transactionDate,
      transactionType: txRow.transactionType,
      description: txRow.description,
      amount: roundMoney(Number(txRow.amount)),
      paymentMode: txRow.paymentMode,
      referenceNumber: txRow.referenceNumber,
      addedBy: txRow.addedBy,
      addedByName: txRow.addedByName ?? txRow.addedByEmail,
      createdAt: txRow.createdAt,
    })),
    stats: {
      total,
      public: tasks.filter((t) => t.status === 'Public').length,
      inProcess: tasks.filter((t) => t.status === 'In Process').length,
      completed,
      progress: total > 0 ? Math.round((completed / total) * 100) : 0,
    },
  };
}

export async function completeProject(projectId: string, adminUserId: string) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  const wasAlreadyCompleted = proj.status === 'Completed';
  if (!wasAlreadyCompleted && proj.status !== 'On Development') {
    throw new BadRequestError('Only On Development projects can be marked Completed');
  }

  const updated = await db.transaction(async (tx) => {
    const now = new Date();
    const [saved] = wasAlreadyCompleted
      ? [proj]
      : await tx
          .update(projects)
          .set({ status: 'Completed', completedAt: proj.completedAt ?? now, updatedAt: now })
          .where(and(eq(projects.id, projectId), eq(projects.status, 'On Development')))
          .returning();
    if (!saved) return (await tx.select().from(projects).where(eq(projects.id, projectId)).limit(1))[0]!;

    let [shop] = proj.sourceShopId
      ? await tx.select().from(shops).where(eq(shops.id, proj.sourceShopId)).limit(1)
      : [];
    if (!shop) {
      const legacyShops = await tx.select().from(shops).where(sql`lower(trim(${shops.shopName})) = ${proj.clientName.trim().toLowerCase()}`).limit(2);
      if (legacyShops.length === 1) shop = legacyShops[0];
    }
    if (shop) {
      if (shop.status !== 'Completed') {
        const [transitionedShop] = await tx.update(shops).set({
          status: 'Completed',
          isArchived: true,
          archivedAt: shop.archivedAt ?? now,
          updatedAt: now,
        }).where(and(eq(shops.id, shop.id), ne(shops.status, 'Completed'))).returning({ id: shops.id });
        if (transitionedShop) {
          await tx.insert(shopStatusHistory).values({
            shopId: shop.id,
            fromStatus: shop.status,
            toStatus: 'Completed',
            remark: 'Automatically marked Completed with linked development project',
            changedBy: adminUserId,
          });
        }
      } else if (!shop.isArchived) {
        await tx.update(shops).set({ isArchived: true, archivedAt: shop.archivedAt ?? now, updatedAt: now }).where(eq(shops.id, shop.id));
      }
    }
    return saved;
  });

  if (!wasAlreadyCompleted) await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Marked project "${updated.name}" as Completed`,
    statusLabel: 'Completed',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.del(CacheKeys.dashboardSalesManager());
  await cache.delByPrefix('kpi:project:');
  await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function restoreProject(
  projectId: string,
  input: {
    startDate: string;
    estimatedEndDate: string;
    extraAmount?: number;
    extraAmountNote?: string;
  },
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status !== 'Completed' && proj.status !== 'Cancelled') {
    throw new BadRequestError('Only Completed or Cancelled projects can be restored');
  }
  if (input.estimatedEndDate < input.startDate) {
    throw new BadRequestError('Estimated End Date cannot precede Start Date');
  }

  const extraAmount = roundMoney(Number(input.extraAmount ?? 0));
  if (!Number.isFinite(extraAmount) || extraAmount < 0) {
    throw new BadRequestError('Extra Amount cannot be negative', [
      { field: 'extraAmount', message: 'Extra Amount must be 0 or greater' },
    ]);
  }

  const currentExtraAmount = roundMoney(Number(proj.extraProjectAmount ?? 0));
  const nextExtraAmount = roundMoney(currentExtraAmount + extraAmount);
  const totalAmount = roundMoney(Number(proj.projectAmount ?? 0) + nextExtraAmount);
  const nextProjectAmount = totalAmount;

  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(projects)
      .set({
        status: 'On Development',
        extraProjectAmount: nextExtraAmount.toFixed(2),
        startDate: input.startDate,
        estimatedEndDate: input.estimatedEndDate,
        completedAt: null,
        cancelledAt: null,
        updatedAt: new Date(),
      })
      .where(and(eq(projects.id, projectId), inArray(projects.status, ['Completed', 'Cancelled'])))
      .returning();

    if (!saved) throw new BadRequestError('Project status changed before it could be restored');

    let [shop] = saved.sourceShopId
      ? await tx.select().from(shops).where(eq(shops.id, saved.sourceShopId)).limit(1)
      : [];
    if (!shop) {
      const legacyShops = await tx.select().from(shops)
        .where(sql`lower(trim(${shops.shopName})) = ${saved.clientName.trim().toLowerCase()}`)
        .limit(2);
      if (legacyShops.length === 1) shop = legacyShops[0];
    }
    if (shop && shop.status !== 'On Development') {
      const [transitionedShop] = await tx.update(shops).set({
        status: 'On Development', isArchived: false, archivedAt: null, updatedAt: new Date(),
      }).where(and(eq(shops.id, shop.id), ne(shops.status, 'On Development'))).returning({ id: shops.id });
      if (transitionedShop) {
        await tx.insert(shopStatusHistory).values({
          shopId: shop.id, fromStatus: shop.status, toStatus: 'On Development',
          remark: 'Automatically updated when linked historical project was restored',
          changedBy: adminUserId,
        });
      }
    } else if (shop?.isArchived) {
      await tx.update(shops).set({ isArchived: false, archivedAt: null, updatedAt: new Date() }).where(eq(shops.id, shop.id));
    }

    return saved;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description:
      extraAmount > 0
        ? `Restored project "${updated.name}" back to On Development with Extra Amount ₹${extraAmount.toFixed(2)} (New Total ₹${nextProjectAmount.toFixed(2)})`
        : `Restored project "${updated.name}" back to On Development (tasks and payments preserved)`,
    statusLabel: 'Restored',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.del(CacheKeys.dashboardSalesManager());
  await cache.delByPrefix('kpi:dev:');

  return {
    ...updated,
    ...computeProjectFinancials(updated.projectAmount, updated.paidAmount, updated.extraProjectAmount),
  };
}

function transactionCents(value: string | number): number {
  return Math.round(Number(value) * 100);
}

function transactionImpact(type: string, cents: number): number {
  return type === 'Deduction' ? -cents : cents;
}

export async function updateProjectTransaction(
  projectId: string,
  transactionId: string,
  input: { transactionDate: string; amount: number; paymentMode: string; referenceNumber?: string; description?: string },
  adminUserId: string
) {
  const amountCents = transactionCents(input.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw new BadRequestError('Amount must be greater than 0');
  const result = await db.transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    const [entry] = await tx.select().from(projectTransactions).where(and(eq(projectTransactions.id, transactionId), eq(projectTransactions.projectId, projectId))).limit(1);
    if (!project || !entry) throw new NotFoundError('Project transaction not found');
    if (!['Payment', 'Deduction'].includes(entry.transactionType)) throw new BadRequestError('Only payment transactions can be edited');
    if (['Cheque', 'Card', 'Adjustment'].includes(input.paymentMode) && input.paymentMode !== entry.paymentMode) {
      throw new BadRequestError('This payment mode is available only on historical transactions');
    }
    const paid = transactionCents(project.paidAmount);
    const total = transactionCents(project.projectAmount) + transactionCents(project.extraProjectAmount);
    const nextPaid = paid + transactionImpact(entry.transactionType, amountCents) - transactionImpact(entry.transactionType, transactionCents(entry.amount));
    if (nextPaid < 0 || nextPaid > total) throw new BadRequestError('Updated amount would make project paid amount invalid');
    const [updated] = await tx.update(projectTransactions).set({
      transactionDate: input.transactionDate,
      amount: (amountCents / 100).toFixed(2),
      paymentMode: input.paymentMode.trim(),
      referenceNumber: input.referenceNumber?.trim() ?? '',
      description: input.description?.trim() ?? '',
    }).where(eq(projectTransactions.id, transactionId)).returning();
    const [updatedProject] = await tx.update(projects).set({ paidAmount: (nextPaid / 100).toFixed(2), updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    return { updated, updatedProject };
  });
  await recordAuditLog({ actorId: adminUserId, module: 'PROJECTS', entityType: 'project_transaction', entityId: transactionId, description: `Edited payment transaction on project "${result.updatedProject.name}"`, statusLabel: 'Updated' });
  await cache.del(CacheKeys.dashboardAdmin());
  return { transaction: result.updated, project: { ...result.updatedProject, ...computeProjectFinancials(result.updatedProject.projectAmount, result.updatedProject.paidAmount, result.updatedProject.extraProjectAmount) } };
}

export async function deleteProjectTransaction(projectId: string, transactionId: string, adminUserId: string) {
  const result = await db.transaction(async (tx) => {
    const [project] = await tx.select().from(projects).where(eq(projects.id, projectId)).limit(1);
    const [entry] = await tx.select().from(projectTransactions).where(and(eq(projectTransactions.id, transactionId), eq(projectTransactions.projectId, projectId))).limit(1);
    if (!project || !entry) throw new NotFoundError('Project transaction not found');
    if (!['Payment', 'Deduction'].includes(entry.transactionType)) throw new BadRequestError('Only payment transactions can be deleted');
    const nextPaid = transactionCents(project.paidAmount) - transactionImpact(entry.transactionType, transactionCents(entry.amount));
    if (nextPaid < 0) throw new BadRequestError('Deleting this entry would make paid amount negative');
    await tx.delete(projectTransactions).where(eq(projectTransactions.id, transactionId));
    const [updatedProject] = await tx.update(projects).set({ paidAmount: (nextPaid / 100).toFixed(2), updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    return { project: updatedProject, entry };
  });
  await recordAuditLog({ actorId: adminUserId, module: 'PROJECTS', entityType: 'project_transaction', entityId: transactionId, description: `Deleted ${result.entry.transactionType} of ₹${Number(result.entry.amount).toFixed(2)} from project "${result.project.name}"`, statusLabel: 'Deleted' });
  await cache.del(CacheKeys.dashboardAdmin());
  return { deleted: true, project: { ...result.project, ...computeProjectFinancials(result.project.projectAmount, result.project.paidAmount, result.project.extraProjectAmount) } };
}

export async function updateProject(
  projectId: string,
  input: { name: string; clientName: string; description: string; startDate: string | null; estimatedEndDate: string | null; projectAmount: number; extraProjectAmount: number },
  adminUserId: string
) {
  const [existing] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!existing) throw new NotFoundError('Project not found');
  if (existing.status !== 'On Development') throw new BadRequestError('Only On Development projects can be edited here');
  if (input.startDate && input.estimatedEndDate && input.estimatedEndDate < input.startDate) throw new BadRequestError('Estimated End Date cannot precede Start Date');
  const base = roundMoney(input.projectAmount);
  const extra = roundMoney(input.extraProjectAmount);
  const total = roundMoney(base + extra);
  if (base < 0 || extra < 0 || total < roundMoney(Number(existing.paidAmount))) throw new BadRequestError('Estimated total cannot be less than the paid amount');
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx.update(projects).set({ name: input.name.trim(), clientName: input.clientName.trim(), description: input.description.trim(), startDate: input.startDate, estimatedEndDate: input.estimatedEndDate, projectAmount: base.toFixed(2), extraProjectAmount: extra.toFixed(2), updatedAt: new Date() }).where(eq(projects.id, projectId)).returning();
    return row;
  });
  await recordAuditLog({ actorId: adminUserId, module: 'PROJECTS', entityType: 'project', entityId: projectId, description: `Updated project "${updated.name}"`, statusLabel: updated.status });
  await cache.del(CacheKeys.dashboardAdmin());
  return { ...updated, ...computeProjectFinancials(updated.projectAmount, updated.paidAmount, updated.extraProjectAmount) };
}

export async function createProjectTransaction(
  projectId: string,
  input: {
    transactionType: 'Payment';
    transactionDate: string;
    amount: number;
    paymentMode: string;
    referenceNumber?: string;
    description?: string;
  },
  adminUserId: string,
  shopIdOverride?: string
) {
  const amt = roundMoney(input.amount);
  if (!Number.isFinite(amt) || amt <= 0) {
    throw new BadRequestError('Transaction amount must be greater than ₹0', [
      { field: 'amount', message: 'Amount must be greater than 0' },
    ]);
  }

  const result = await db.transaction(async (tx) => {
    const [proj] = await tx
      .select()
      .from(projects)
      .where(eq(projects.id, projectId))
      .limit(1);

    if (!proj) throw new NotFoundError('Project not found');
    if (proj.status === 'Cancelled') {
      throw new BadRequestError('Cannot record transactions on a Cancelled project');
    }

    const projectAmount = roundMoney(Number(proj.projectAmount ?? 0) + Number(proj.extraProjectAmount ?? 0));
    const currentPaid = roundMoney(Number(proj.paidAmount ?? 0));
    const currentUnpaid = Math.max(0, roundMoney(projectAmount - currentPaid));

    let nextPaid = currentPaid;
    if (input.transactionType === 'Payment') {
      if (amt > currentUnpaid) {
        throw new BadRequestError(
          `Payment amount cannot exceed unpaid balance (₹${currentUnpaid.toFixed(2)})`,
          [
            {
              field: 'amount',
              message: `Payment cannot exceed unpaid balance (₹${currentUnpaid.toFixed(2)})`,
            },
          ]
        );
      }
      nextPaid = roundMoney(currentPaid + amt);
    } else {
      if (currentPaid <= 0) {
        throw new BadRequestError('Paid amount is ₹0.00; no payment available for deduction', [
          {
            field: 'amount',
            message: 'Paid amount is ₹0.00; deduction is not applicable',
          },
        ]);
      }
      if (amt > currentPaid) {
        throw new BadRequestError(
          `Deduction amount cannot exceed paid amount (₹${currentPaid.toFixed(2)})`,
          [
            {
              field: 'amount',
              message: `Deduction cannot exceed paid amount (₹${currentPaid.toFixed(2)})`,
            },
          ]
        );
      }
      nextPaid = roundMoney(currentPaid - amt);
    }

    const [txRow] = await tx
      .insert(projectTransactions)
      .values({
        projectId,
        shopId: shopIdOverride ?? proj.sourceShopId,
        transactionDate: input.transactionDate,
        transactionType: input.transactionType,
        description: input.description?.trim() ?? '',
        amount: amt.toFixed(2),
        paymentMode: input.paymentMode.trim(),
        referenceNumber: input.referenceNumber?.trim() ?? '',
        addedBy: adminUserId,
      })
      .returning();

    const [updatedProject] = await tx
      .update(projects)
      .set({
        paidAmount: nextPaid.toFixed(2),
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId))
      .returning();

    return { txRow, updatedProject };
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Recorded project ${input.transactionType} of ₹${amt.toFixed(2)} (${input.paymentMode}) on "${result.updatedProject.name}"`,
    statusLabel: input.transactionType,
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return {
    transaction: {
      ...result.txRow,
      amount: roundMoney(Number(result.txRow.amount)),
    },
    project: {
      ...result.updatedProject,
      ...computeProjectFinancials(
        result.updatedProject.projectAmount,
        result.updatedProject.paidAmount,
        result.updatedProject.extraProjectAmount
      ),
    },
  };
}

export async function updateProjectStatus(
  projectId: string,
  status: 'On Hold' | 'On Development' | 'Completed',
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status === status) return proj;

  if (status === 'Completed') return completeProject(projectId, adminUserId);
  if (status === 'On Development') {
    if (proj.status === 'Completed' || proj.status === 'Cancelled') {
      if (!proj.startDate || !proj.estimatedEndDate) {
        throw new BadRequestError('Use Restore to set dates before returning to On Development');
      }
      return restoreProject(
        projectId,
        { startDate: proj.startDate, estimatedEndDate: proj.estimatedEndDate },
        adminUserId
      );
    }
    throw new BadRequestError('Use Move to Development to set dates and assign developers');
  }

  const [updated] = await db
    .update(projects)
    .set({
      status: 'On Hold',
      completedAt: null,
      cancelledAt: null,
      updatedAt: new Date(),
    })
    .where(eq(projects.id, projectId))
    .returning();

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Changed project "${updated.name}" status from ${proj.status} to On Hold`,
    statusLabel: 'On Hold',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function syncProjectDevelopers(
  projectId: string,
  developerIds: string[],
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');

  const uniqueIds = Array.from(new Set(developerIds));
  if (uniqueIds.length > 0) {
    const devRows = await db
      .select({ id: employees.id, role: users.role, isActive: users.isActive })
      .from(employees)
      .innerJoin(users, eq(users.id, employees.userId))
      .where(inArray(employees.id, uniqueIds));

    if (devRows.length !== uniqueIds.length) {
      throw new BadRequestError('One or more selected employees were not found');
    }
    for (const d of devRows) {
      if (d.role !== ROLES.DEVELOPER || !d.isActive) {
        throw new BadRequestError('Only active Developers can be assigned to project teams');
      }
    }
  }

  const existingDevs = await db
    .select({ employeeId: projectDevelopers.employeeId })
    .from(projectDevelopers)
    .where(eq(projectDevelopers.projectId, projectId));
  const existingSet = new Set(existingDevs.map((d) => d.employeeId));
  const nextSet = new Set(uniqueIds);
  const removedIds = existingDevs
    .filter((d) => !nextSet.has(d.employeeId))
    .map((d) => d.employeeId);
  const addedIds = uniqueIds.filter((id) => !existingSet.has(id));

  await db.transaction(async (tx) => {
    for (const removedId of removedIds) {
      await tx
        .delete(projectDevelopers)
        .where(
          and(
            eq(projectDevelopers.projectId, projectId),
            eq(projectDevelopers.employeeId, removedId)
          )
        );
      await tx
        .update(projectTasks)
        .set({
          assignedTo: null,
          assignedAt: null,
          status: 'Public',
          updatedAt: new Date(),
        })
        .where(
          and(
            eq(projectTasks.projectId, projectId),
            eq(projectTasks.assignedTo, removedId),
            eq(projectTasks.status, 'In Process')
          )
        );
    }

    if (addedIds.length > 0) {
      await tx.insert(projectDevelopers).values(
        addedIds.map((empId) => ({
          projectId,
          employeeId: empId,
          assignedBy: adminUserId,
        }))
      );
    }
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Updated team members for "${proj.name}" (+${addedIds.length} added, -${removedIds.length} removed)`,
    statusLabel: 'Team Updated',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return { addedCount: addedIds.length, removedCount: removedIds.length, totalMembers: uniqueIds.length };
}

export async function removeProjectDeveloper(
  projectId: string,
  employeeId: string,
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');

  const [emp] = await db
    .select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);
  if (!emp) throw new NotFoundError('Employee not found');

  const [assignment] = await db
    .select()
    .from(projectDevelopers)
    .where(
      and(
        eq(projectDevelopers.projectId, projectId),
        eq(projectDevelopers.employeeId, employeeId)
      )
    )
    .limit(1);
  if (!assignment) {
    throw new NotFoundError('Developer is not assigned to this project');
  }

  await db.transaction(async (tx) => {
    await tx
      .delete(projectDevelopers)
      .where(
        and(
          eq(projectDevelopers.projectId, projectId),
          eq(projectDevelopers.employeeId, employeeId)
        )
      );

    await tx
      .update(projectTasks)
      .set({
        assignedTo: null,
        assignedAt: null,
        status: 'Public',
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(projectTasks.projectId, projectId),
          eq(projectTasks.assignedTo, employeeId),
          eq(projectTasks.status, 'In Process')
        )
      );
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Removed team member ${emp.fullName} from "${proj.name}" (project and history preserved)`,
    statusLabel: 'Team Removed',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return { removed: true, projectId, employeeId };
}
