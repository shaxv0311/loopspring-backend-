import { and, desc, eq, ilike, inArray, or } from 'drizzle-orm';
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
  paidAmountRaw: string | number | null | undefined
): {
  projectAmount: number;
  paidAmount: number;
  unpaidAmount: number;
  paymentStatus: ProjectPaymentStatus;
} {
  const projectAmount = roundMoney(Number(projectAmountRaw ?? 0));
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
    rows = rows.filter((r) => computeProjectFinancials(r.projectAmount, r.paidAmount).unpaidAmount > 0);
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
    const financials = computeProjectFinancials(p.projectAmount, p.paidAmount);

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
    projectAmount: number;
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
  const nextProjectAmount = roundMoney(input.projectAmount);
  if (!Number.isFinite(nextProjectAmount) || nextProjectAmount < 0) {
    throw new BadRequestError('Project Amount must be a valid non-negative number', [
      { field: 'projectAmount', message: 'Project Amount cannot be negative' },
    ]);
  }
  const existingPaid = roundMoney(Number(proj.paidAmount ?? 0));
  if (nextProjectAmount < existingPaid) {
    throw new BadRequestError('Project Amount cannot be less than already paid amount', [
      {
        field: 'projectAmount',
        message: `Project Amount must be at least ₹${existingPaid.toFixed(2)}`,
      },
    ]);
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
        projectAmount: nextProjectAmount.toFixed(2),
        startDate: input.startDate,
        estimatedEndDate: input.estimatedEndDate,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId))
      .returning();

    await tx.delete(projectDevelopers).where(eq(projectDevelopers.projectId, projectId));
    await tx.insert(projectDevelopers).values(
      input.developerIds.map((empId) => ({
        projectId,
        employeeId: empId,
        assignedBy: adminUserId,
      }))
    );

    if (nextProjectAmount > 0) {
      await tx.insert(projectTransactions).values({
        projectId,
        shopId: proj.sourceShopId,
        transactionDate: todayIsoDate(),
        transactionType: 'Initial Amount',
        description: 'Initial project amount set on Move to Development',
        amount: nextProjectAmount.toFixed(2),
        paymentMode: 'Project Quote',
        referenceNumber: '',
        addedBy: adminUserId,
      });
    }

    return saved;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Moved "${updated.name}" to On Development (${input.developerIds.length} developers, Amount ₹${nextProjectAmount.toFixed(2)})`,
    statusLabel: 'On Development',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return {
    ...updated,
    ...computeProjectFinancials(updated.projectAmount, updated.paidAmount),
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
          .where(eq(projectTransactions.projectId, params.projectId))
          .orderBy(desc(projectTransactions.transactionDate), desc(projectTransactions.createdAt))
      : [];

  const completed = tasks.filter((t) => t.status === 'Completed').length;
  const total = tasks.length;
  const financials = computeProjectFinancials(proj.projectAmount, proj.paidAmount);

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
  if (proj.status !== 'On Development') {
    throw new BadRequestError('Only On Development projects can be marked Completed');
  }

  const [updated] = await db
    .update(projects)
    .set({ status: 'Completed', completedAt: new Date(), updatedAt: new Date() })
    .where(eq(projects.id, projectId))
    .returning();

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Marked project "${updated.name}" as Completed`,
    statusLabel: 'Completed',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function cancelProject(projectId: string, adminUserId: string) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status === 'Cancelled' || proj.status === 'Completed') {
    throw new BadRequestError('Archived project cannot be cancelled');
  }

  const [updated] = await db
    .update(projects)
    .set({ status: 'Cancelled', cancelledAt: new Date(), updatedAt: new Date() })
    .where(eq(projects.id, projectId))
    .returning();

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Cancelled project "${updated.name}"`,
    statusLabel: 'Cancelled',
  });
  await cache.del(CacheKeys.dashboardAdmin());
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

  const currentProjectAmount = roundMoney(Number(proj.projectAmount ?? 0));
  const nextProjectAmount = roundMoney(currentProjectAmount + extraAmount);

  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(projects)
      .set({
        status: 'On Development',
        projectAmount: nextProjectAmount.toFixed(2),
        startDate: input.startDate,
        estimatedEndDate: input.estimatedEndDate,
        completedAt: null,
        cancelledAt: null,
        updatedAt: new Date(),
      })
      .where(eq(projects.id, projectId))
      .returning();

    if (extraAmount > 0) {
      await tx.insert(projectTransactions).values({
        projectId,
        shopId: proj.sourceShopId,
        transactionDate: todayIsoDate(),
        transactionType: 'Extra Amount',
        description:
          input.extraAmountNote?.trim() || 'Extra amount added during project restore',
        amount: extraAmount.toFixed(2),
        paymentMode: 'Project Revision',
        referenceNumber: '',
        addedBy: adminUserId,
      });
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
  await cache.delByPrefix('kpi:dev:');

  return {
    ...updated,
    ...computeProjectFinancials(updated.projectAmount, updated.paidAmount),
  };
}

export async function createProjectTransaction(
  projectId: string,
  input: {
    transactionType: 'Payment' | 'Deduction';
    transactionDate: string;
    amount: number;
    paymentMode: string;
    referenceNumber?: string;
    description?: string;
  },
  adminUserId: string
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

    const projectAmount = roundMoney(Number(proj.projectAmount ?? 0));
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
        shopId: proj.sourceShopId,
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
        result.updatedProject.paidAmount
      ),
    },
  };
}

export async function updateProjectStatus(
  projectId: string,
  status: 'On Hold' | 'On Development' | 'Completed' | 'Cancelled',
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status === status) return proj;

  if (status === 'Completed') return completeProject(projectId, adminUserId);
  if (status === 'Cancelled') return cancelProject(projectId, adminUserId);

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
