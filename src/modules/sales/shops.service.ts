import { and, desc, eq, ilike, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ACTIVE_SHOP_FILTER_STATUSES, type ShopStatus } from '../../constants/statuses';
import { db } from '../../db';
import { employees, projectTransactions, projects, shops, shopStatusHistory, users } from '../../db/schema';
import { ROLES } from '../../constants/roles';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { paginateArray, type PaginationQuery } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.service';
import { getCompanyDetails } from '../settings/company-details.service';
import { createProjectTransaction } from '../projects/projects.service';

export type SalesPersonType = 'SALES_MANAGER' | 'SALES_EXECUTIVE' | 'OTHER';

const ARCHIVABLE_STATUSES: ShopStatus[] = ['Completed', 'Lost', 'Cancelled'];
const HISTORY_VISIBLE_STATUSES: ShopStatus[] = ['Completed', 'Closed', 'Lost', 'Cancelled'];

export async function listShopTransactions(shopId: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!shop) throw new NotFoundError('Shop profile not found');
  let linked = await db.select({ id: projects.id }).from(projects).where(eq(projects.sourceShopId, shopId));
  if (linked.length === 0) {
    const legacyProjects = await db.select({ id: projects.id, clientName: projects.clientName }).from(projects).where(isNull(projects.sourceShopId));
    linked = legacyProjects.filter((project) => project.clientName.trim().toLowerCase() === shop.shopName.trim().toLowerCase());
  }
  const ids = linked.map((row) => row.id);
  if (!ids.length) return [];
  const transactions = await db.select({
    id: projectTransactions.id,
    projectId: projectTransactions.projectId,
    shopId: projectTransactions.shopId,
    transactionDate: projectTransactions.transactionDate,
    transactionType: projectTransactions.transactionType,
    amount: projectTransactions.amount,
    paymentMode: projectTransactions.paymentMode,
    referenceNumber: projectTransactions.referenceNumber,
    description: projectTransactions.description,
    addedByName: employees.fullName,
    addedByEmail: users.email,
    createdAt: projectTransactions.createdAt,
  }).from(projectTransactions)
    .innerJoin(users, eq(users.id, projectTransactions.addedBy))
    .leftJoin(employees, eq(employees.userId, users.id))
    .where(and(inArray(projectTransactions.projectId, ids), eq(projectTransactions.transactionType, 'Payment')))
    .orderBy(desc(projectTransactions.transactionDate), desc(projectTransactions.createdAt));
  return transactions.map((tx) => ({ ...tx, amount: Number(tx.amount), recordedBy: tx.addedByName || tx.addedByEmail }));
}

export async function createShopPayment(shopId: string, input: {
  transactionDate: string; amount: number; paymentMode: string; description?: string;
}, actorUserId: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!shop) throw new NotFoundError('Shop profile not found');
  let linked = await db.select().from(projects).where(eq(projects.sourceShopId, shopId)).orderBy(desc(projects.updatedAt));
  if (linked.length === 0) {
    const legacyProjects = await db.select().from(projects).where(isNull(projects.sourceShopId));
    linked = legacyProjects
      .filter((project) => project.clientName.trim().toLowerCase() === shop.shopName.trim().toLowerCase())
      .sort((left, right) => right.updatedAt.getTime() - left.updatedAt.getTime());
  }
  const project = linked.find((row) => row.status !== 'Cancelled');
  if (!project) throw new BadRequestError('No active project is linked to this shop');
  const result = await createProjectTransaction(project.id, {
    transactionType: 'Payment', transactionDate: input.transactionDate, amount: input.amount,
    paymentMode: input.paymentMode, description: input.description,
  }, actorUserId, shopId);
  await cache.del(CacheKeys.dashboardAdmin(), CacheKeys.dashboardSalesManager());
  return result;
}

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function formatSalesPersonLabel(
  salesPersonType: string | null | undefined,
  salesPersonName: string | null | undefined,
  resolvedEmployeeName?: string | null,
  resolvedManagerName?: string | null
): string {
  if (salesPersonType === 'OTHER') {
    const manual = salesPersonName?.trim();
    return manual && manual.length > 0 ? manual : '';
  }
  if (salesPersonType === 'SALES_EXECUTIVE') {
    const execName = resolvedEmployeeName?.trim() || salesPersonName?.trim();
    return execName ?? '';
  }
  return resolvedManagerName?.trim() ?? '';
}

async function resolveSalesPersonInput(
  input: {
    salesPersonType?: SalesPersonType;
    salesPersonEmployeeId?: string | null;
    salesPersonName?: string | null;
  },
  existing?: {
    salesPersonType: string;
    salesPersonEmployeeId: string | null;
    salesPersonName: string | null;
    createdBy: string;
  },
  actorUserId?: string
): Promise<{
  salesPersonType: SalesPersonType;
  salesPersonEmployeeId: string | null;
  salesPersonName: string;
}> {
  const nextType = (input.salesPersonType ??
    existing?.salesPersonType ??
    'SALES_MANAGER') as SalesPersonType;

  if (nextType === 'OTHER') {
    const rawName =
      input.salesPersonName !== undefined ? input.salesPersonName : existing?.salesPersonName;
    const trimmed = (rawName ?? '').trim();
    if (trimmed.length < 2) {
      throw new BadRequestError('Sales Person Name is required when Other is selected', [
        {
          field: 'salesPersonName',
          message: 'Sales Person Name must be at least 2 characters when Other is selected',
        },
      ]);
    }
    return {
      salesPersonType: 'OTHER',
      salesPersonEmployeeId: null,
      salesPersonName: trimmed,
    };
  }

  if (nextType === 'SALES_EXECUTIVE') {
    const empId =
      input.salesPersonEmployeeId !== undefined
        ? input.salesPersonEmployeeId
        : existing?.salesPersonEmployeeId ?? null;
    let execName =
      (input.salesPersonName !== undefined ? input.salesPersonName : existing?.salesPersonName)?.trim() ??
      '';
    if (!execName && empId) {
      const [emp] = await db
        .select({ fullName: employees.fullName })
        .from(employees)
        .where(eq(employees.id, empId))
        .limit(1);
      execName = emp?.fullName ?? '';
    }
    return {
      salesPersonType: 'SALES_EXECUTIVE',
      salesPersonEmployeeId: empId,
      salesPersonName: execName,
    };
  }

  let managerEmployeeId = input.salesPersonEmployeeId !== undefined
    ? input.salesPersonEmployeeId
    : existing?.salesPersonEmployeeId ?? null;
  if (!managerEmployeeId && existing?.salesPersonType === 'SALES_MANAGER') {
    const [legacyManager] = await db.select({ id: employees.id })
      .from(employees).innerJoin(users, eq(users.id, employees.userId))
      .where(and(eq(users.id, existing.createdBy), eq(users.role, ROLES.SALES_MANAGER)))
      .limit(1);
    managerEmployeeId = legacyManager?.id ?? null;
  }
  if (!managerEmployeeId && actorUserId) {
    const [actorManager] = await db.select({ id: employees.id })
      .from(employees).innerJoin(users, eq(users.id, employees.userId))
      .where(and(eq(users.id, actorUserId), eq(users.role, ROLES.SALES_MANAGER)))
      .limit(1);
    managerEmployeeId = actorManager?.id ?? null;
  }
  if (!managerEmployeeId) {
    return { salesPersonType: 'SALES_MANAGER', salesPersonEmployeeId: null, salesPersonName: '' };
  }
  const [manager] = await db.select({ id: employees.id, fullName: employees.fullName })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(employees.id, managerEmployeeId), eq(users.role, ROLES.SALES_MANAGER)))
    .limit(1);
  if (!manager) throw new BadRequestError('Assigned Sales Manager must be an active Sales Manager employee');
  return {
    salesPersonType: 'SALES_MANAGER',
    salesPersonEmployeeId: manager.id,
    salesPersonName: manager.fullName.trim(),
  };
}

async function enrichShopRows<T extends typeof shops.$inferSelect>(rows: T[]) {
  if (rows.length === 0) return [];

  const empIds = Array.from(
    new Set(rows.map((r) => r.salesPersonEmployeeId).filter((id): id is string => Boolean(id)))
  );
  const managerUserIds = Array.from(new Set(rows
    .filter((row) => row.salesPersonType === 'SALES_MANAGER')
    .map((row) => row.createdBy)));
  const [empRows, managerRows, projectRows] = await Promise.all([
    empIds.length > 0
      ? db
          .select({ id: employees.id, fullName: employees.fullName })
          .from(employees)
          .where(inArray(employees.id, empIds))
      : Promise.resolve([]),
    managerUserIds.length > 0
      ? db.select({ id: employees.id, userId: employees.userId, fullName: employees.fullName })
          .from(employees)
          .innerJoin(users, eq(users.id, employees.userId))
          .where(and(inArray(users.id, managerUserIds), eq(users.role, ROLES.SALES_MANAGER)))
      : Promise.resolve([]),
    db
      .select({
        id: projects.id,
        clientName: projects.clientName,
        sourceShopId: projects.sourceShopId,
        status: projects.status,
        updatedAt: projects.updatedAt,
        projectAmount: projects.projectAmount,
        extraProjectAmount: projects.extraProjectAmount,
        paidAmount: projects.paidAmount,
      })
      .from(projects),
  ]);

  const empNameById = new Map(empRows.map((e) => [e.id, e.fullName]));
  const managerNameByUserId = new Map(managerRows.map((employee) => [employee.userId, employee.fullName]));
  const managerIdByUserId = new Map(managerRows.map((employee) => [employee.userId, employee.id]));

  return rows.map((shop) => {
    const normalizedShopName = shop.shopName.trim().toLowerCase();
    const matchedProjects = new Map<string, (typeof projectRows)[number]>();

    for (const proj of projectRows) {
      if (proj.sourceShopId === shop.id) {
        matchedProjects.set(proj.id, proj);
      } else if (
        proj.sourceShopId === null &&
        proj.clientName.trim().toLowerCase() === normalizedShopName
      ) {
        matchedProjects.set(proj.id, proj);
      }
    }

    let projectTotalAmount = 0;
    let projectPaidAmount = 0;
    for (const proj of matchedProjects.values()) {
      projectTotalAmount += Number(proj.projectAmount ?? 0) + Number(proj.extraProjectAmount ?? 0);
      projectPaidAmount += Number(proj.paidAmount ?? 0);
    }
    // Shops may hold an estimate before they have an associated project. Keep
    // that saved estimate visible until a project is linked, then use project
    // financials to avoid counting the same estimate twice.
    if (matchedProjects.size === 0) {
      projectTotalAmount = Number(shop.extraProjectAmount ?? 0);
    }
    projectTotalAmount = roundMoney(projectTotalAmount);
    projectPaidAmount = roundMoney(projectPaidAmount);
    const projectUnpaidAmount = Math.max(0, roundMoney(projectTotalAmount - projectPaidAmount));
    const linkedProjects = Array.from(matchedProjects.values()).sort(
      (left, right) => right.updatedAt.getTime() - left.updatedAt.getTime()
    );

    const resolvedExecName = shop.salesPersonEmployeeId
      ? empNameById.get(shop.salesPersonEmployeeId) ?? null
      : null;
    const resolvedManagerName = (shop.salesPersonEmployeeId ? empNameById.get(shop.salesPersonEmployeeId) : null)
      ?? managerNameByUserId.get(shop.createdBy)
      ?? null;
    const resolvedManagerEmployeeId = shop.salesPersonEmployeeId
      ?? managerIdByUserId.get(shop.createdBy)
      ?? null;

    return {
      ...shop,
      ...(shop.salesPersonType === 'SALES_MANAGER' ? {
        salesPersonEmployeeId: resolvedManagerEmployeeId,
        salesPersonName: resolvedManagerName ?? '',
      } : {}),
      salesPersonLabel: formatSalesPersonLabel(
        shop.salesPersonType,
        shop.salesPersonName,
        resolvedExecName,
        resolvedManagerName
      ),
      projectStatus: linkedProjects[0]?.status ?? shop.status,
      projectTotalAmount,
      projectPaidAmount,
      projectUnpaidAmount,
    };
  });
}

export async function ensureOnHoldProjectForShop(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  shop: {
    id: string;
    shopName: string;
    projectName: string;
    clientRemark: string;
    extraProjectAmount?: number | string;
  },
  actorUserId: string
) {
  let [existing] = await tx
    .select({ id: projects.id, status: projects.status, projectAmount: projects.projectAmount, extraProjectAmount: projects.extraProjectAmount })
    .from(projects)
    .where(eq(projects.sourceShopId, shop.id))
    .limit(1);

  if (!existing) {
    const legacyMatches = await tx.select({ id: projects.id, status: projects.status, projectAmount: projects.projectAmount, extraProjectAmount: projects.extraProjectAmount }).from(projects)
      .where(and(isNull(projects.sourceShopId), sql`lower(trim(${projects.clientName})) = ${shop.shopName.trim().toLowerCase()}`))
      .limit(2);
    if (legacyMatches.length > 1) {
      throw new BadRequestError('Multiple legacy projects match this shop; link the correct project before changing status');
    }
    [existing] = legacyMatches;
    if (existing) {
      await tx.update(projects).set({ sourceShopId: shop.id }).where(eq(projects.id, existing.id));
    }
  }

  if (existing) {
    const savedEstimate = roundMoney(Number(shop.extraProjectAmount ?? 0));
    if (savedEstimate > 0 && Number(existing.projectAmount ?? 0) === 0 && Number(existing.extraProjectAmount ?? 0) === 0) {
      await tx.update(projects).set({ extraProjectAmount: savedEstimate.toFixed(2) }).where(eq(projects.id, existing.id));
    }
    if (existing.status === 'Completed' || existing.status === 'Cancelled') {
      await tx.update(projects).set({
        status: 'On Hold',
        completedAt: null,
        cancelledAt: null,
        updatedAt: new Date(),
      }).where(eq(projects.id, existing.id));
    }
    return existing.id;
  }

  const [createdProject] = await tx
    .insert(projects)
    .values({
      name: shop.projectName,
      clientName: shop.shopName,
      description: shop.clientRemark
        ? `Prefilled from Sales • ${shop.clientRemark}`
        : `Prefilled from Sales for ${shop.shopName}`,
      source: 'SALES_MANAGER',
      sourceShopId: shop.id,
      status: 'On Hold',
      extraProjectAmount: roundMoney(Number(shop.extraProjectAmount ?? 0)).toFixed(2),
      createdBy: actorUserId,
    })
    .returning({ id: projects.id });

  return createdProject.id;
}

export async function listShops(
  filters: {
    search?: string;
    status?: string;
    followUp?: 'required' | 'due_today';
    lastEnquiredDate?: string;
    archived?: boolean;
  } & PaginationQuery
) {
  const isArchived = filters.archived ?? false;
  const baseConditions = [eq(shops.isArchived, isArchived)];

  if (!isArchived) {
    baseConditions.push(inArray(shops.status, [...ACTIVE_SHOP_FILTER_STATUSES]));
  }
  if (filters.followUp === 'required') {
    baseConditions.push(eq(shops.followUpRequired, true));
  } else if (filters.followUp === 'due_today') {
    baseConditions.push(eq(shops.followUpDate, todayIsoDate()));
  }
  if (filters.lastEnquiredDate) {
    baseConditions.push(eq(shops.lastEnquiredDate, filters.lastEnquiredDate));
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    baseConditions.push(
      or(
        ilike(shops.shopName, q),
        ilike(shops.projectName, q),
        ilike(shops.spokenTo, q),
        ilike(shops.clientRemark, q)
      )!
    );
  }

  const baseRows = await db
    .select()
    .from(shops)
    .where(and(...baseConditions))
    .orderBy(desc(shops.createdAt), desc(shops.updatedAt));

  const statusCounts: Record<string, number> = { ALL: baseRows.length };
  for (const st of ACTIVE_SHOP_FILTER_STATUSES) {
    statusCounts[st] = 0;
  }
  for (const row of baseRows) {
    statusCounts[row.status] = (statusCounts[row.status] ?? 0) + 1;
  }

  const filteredRows =
    filters.status && filters.status !== 'ALL'
      ? baseRows.filter((row) => row.status === filters.status)
      : baseRows;

  const paged = paginateArray(filteredRows, filters);

  return {
    items: await enrichShopRows(paged.items),
    statusCounts,
    page: paged.page,
    pageSize: paged.pageSize,
    totalRecords: paged.totalRecords,
    totalPages: paged.totalPages,
  };
}

export async function listSalesHistory(
  filters: {
    search?: string;
    status?: string;
    archivedDate?: string;
    year?: number;
  } & PaginationQuery
) {
  const conditions = [
    or(
      eq(shops.isArchived, true),
      inArray(shops.status, HISTORY_VISIBLE_STATUSES)
    )!,
  ];
  if (filters.status && filters.status !== 'ALL') {
    conditions.push(eq(shops.status, filters.status as ShopStatus));
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    conditions.push(
      or(
        ilike(shops.shopName, q),
        ilike(shops.projectName, q),
        ilike(shops.clientRemark, q),
        ilike(shops.salesPersonName, q),
        ilike(shops.contactNumber, q),
        ilike(shops.spokenTo, q)
      )!
    );
  }

  const rows = await db
    .select()
    .from(shops)
    .where(and(...conditions))
    .orderBy(desc(shops.archivedAt), desc(shops.updatedAt));

  const dateFiltered = rows.filter((row) => {
    const recordDate = (row.archivedAt ?? row.updatedAt).toISOString();
    if (filters.archivedDate && recordDate.slice(0, 10) !== filters.archivedDate) return false;
    if (filters.year && Number(recordDate.slice(0, 4)) !== filters.year) return false;
    return true;
  });

  const paged = paginateArray(dateFiltered, filters);

  return {
    items: await enrichShopRows(paged.items),
    page: paged.page,
    pageSize: paged.pageSize,
    totalRecords: paged.totalRecords,
    totalPages: paged.totalPages,
  };
}

export async function getShopDetails(shopId: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!shop) {
    throw new NotFoundError('Shop profile not found');
  }
  const [enrichedShop] = await enrichShopRows([shop]);
  const history = await db
    .select()
    .from(shopStatusHistory)
    .where(eq(shopStatusHistory.shopId, shopId))
    .orderBy(desc(shopStatusHistory.changedAt));

  let linkedProjects = await db.select({
    id: projects.id,
    name: projects.name,
    description: projects.description,
    status: projects.status,
    startDate: projects.startDate,
    estimatedEndDate: projects.estimatedEndDate,
    projectAmount: projects.projectAmount,
    extraProjectAmount: projects.extraProjectAmount,
    paidAmount: projects.paidAmount,
  }).from(projects).where(eq(projects.sourceShopId, shopId));
  if (linkedProjects.length === 0) {
    const legacyProjects = await db.select({
      id: projects.id,
      name: projects.name,
      description: projects.description,
      status: projects.status,
      startDate: projects.startDate,
      estimatedEndDate: projects.estimatedEndDate,
      projectAmount: projects.projectAmount,
      extraProjectAmount: projects.extraProjectAmount,
      paidAmount: projects.paidAmount,
      clientName: projects.clientName,
    }).from(projects).where(isNull(projects.sourceShopId));
    linkedProjects = legacyProjects
      .filter((project) => project.clientName.trim().toLowerCase() === shop.shopName.trim().toLowerCase())
      .map(({ clientName: _clientName, ...project }) => project);
  }
  linkedProjects.sort((left, right) => right.id.localeCompare(left.id));

  return {
    shop: enrichedShop,
    history,
    projects: linkedProjects.map((project) => ({
      ...project,
      projectAmount: Number(project.projectAmount),
      extraProjectAmount: Number(project.extraProjectAmount),
      paidAmount: Number(project.paidAmount),
    })),
  };
}

export async function getShopSalesPersonDetails(shopId: string) {
  const [shop] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!shop) throw new NotFoundError('Shop profile not found');

  if (shop.salesPersonType === 'OTHER') {
    const company = await getCompanyDetails();
    return {
      salesPersonType: 'OTHER' as const,
      salespersonName: shop.salesPersonName?.trim() ?? '',
      salespersonPhone: company.companyPhone?.trim() ?? '',
    };
  }

  if (shop.salesPersonType === 'SALES_EXECUTIVE') {
    if (!shop.salesPersonEmployeeId) {
      return { salesPersonType: 'SALES_EXECUTIVE' as const, salespersonName: '', salespersonPhone: '' };
    }
    const [employee] = await db
      .select({ fullName: employees.fullName, phone: employees.phone })
      .from(employees)
      .where(eq(employees.id, shop.salesPersonEmployeeId))
      .limit(1);
    return {
      salesPersonType: 'SALES_EXECUTIVE' as const,
      salespersonName: employee?.fullName?.trim() ?? '',
      salespersonPhone: employee?.phone?.trim() ?? '',
    };
  }

  if (shop.salesPersonEmployeeId) {
    const [manager] = await db.select({ fullName: employees.fullName, phone: employees.phone })
      .from(employees)
      .innerJoin(users, eq(users.id, employees.userId))
      .where(and(eq(employees.id, shop.salesPersonEmployeeId), eq(users.role, ROLES.SALES_MANAGER)))
      .limit(1);
    return {
      salesPersonType: 'SALES_MANAGER' as const,
      salespersonName: manager?.fullName?.trim() ?? '',
      salespersonPhone: manager?.phone?.trim() ?? '',
    };
  }

  const [manager] = await db
    .select({ fullName: employees.fullName, phone: employees.phone })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(users.id, shop.createdBy), eq(users.role, ROLES.SALES_MANAGER)))
    .limit(1);
  return {
    salesPersonType: 'SALES_MANAGER' as const,
    salespersonName: manager?.fullName?.trim() ?? '',
    salespersonPhone: manager?.phone?.trim() ?? '',
  };
}

export async function createShop(
  input: {
    shopName: string;
    projectName: string;
    spokenTo: string;
    contactNumber: string;
    address?: string;
    status: ShopStatus;
    followUpRequired?: boolean;
    followUpDate?: string | null;
    lastEnquiredDate?: string | null;
    clientRemark?: string;
    extraProjectAmount?: number;
    salesPersonType?: SalesPersonType;
    salesPersonEmployeeId?: string | null;
    salesPersonName?: string | null;
  },
  actorUserId: string
) {
  const salesPerson = await resolveSalesPersonInput(input, undefined, actorUserId);
  const shouldArchive = ARCHIVABLE_STATUSES.includes(input.status);
  const created = await db.transaction(async (tx) => {
    const [shop] = await tx
      .insert(shops)
      .values({
        shopName: input.shopName.trim(),
        projectName: input.projectName.trim(),
        extraProjectAmount: roundMoney(Number(input.extraProjectAmount ?? 0)).toFixed(2),
        spokenTo: input.spokenTo.trim(),
        contactNumber: input.contactNumber.trim(),
        address: input.address?.trim() ?? '',
        status: input.status,
        followUpRequired: input.followUpRequired ?? Boolean(input.followUpDate),
        followUpDate: input.followUpDate ?? null,
        lastEnquiredDate: input.lastEnquiredDate ?? todayIsoDate(),
        clientRemark: input.clientRemark?.trim() ?? '',
        salesPersonType: salesPerson.salesPersonType,
        salesPersonEmployeeId: salesPerson.salesPersonEmployeeId,
        salesPersonName: salesPerson.salesPersonName,
        isArchived: shouldArchive,
        archivedAt: shouldArchive ? new Date() : null,
        createdBy: actorUserId,
      })
      .returning();

    await tx.insert(shopStatusHistory).values({
      shopId: shop.id,
      fromStatus: null,
      toStatus: input.status,
      remark: input.clientRemark?.trim() ?? 'Initial shop profile created',
      changedBy: actorUserId,
    });

    if (input.status === 'On Development') {
      await ensureOnHoldProjectForShop(tx, shop, actorUserId);
    }

    return shop;
  });

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'shop',
    entityId: created.id,
    description: `Created shop "${created.shopName}" (${created.status})`,
    statusLabel: created.status,
  });
  await cache.del(CacheKeys.dashboardAdmin(), CacheKeys.dashboardSalesManager());

  return created;
}

export async function updateShop(
  shopId: string,
  input: Partial<{
    shopName: string;
    projectName: string;
    spokenTo: string;
    contactNumber: string;
    address: string;
    status: ShopStatus;
    followUpRequired: boolean;
    followUpDate: string | null;
    lastEnquiredDate: string | null;
    clientRemark: string;
    extraProjectAmount: number;
    salesPersonType: SalesPersonType;
    salesPersonEmployeeId: string | null;
    salesPersonName: string | null;
  }>,
  actorUserId: string
) {
  const [existing] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!existing) {
    throw new NotFoundError('Shop profile not found');
  }

  const salesPerson = await resolveSalesPersonInput(input, existing, actorUserId);
  const nextStatus = input.status ?? existing.status;
  const shouldArchive = ARCHIVABLE_STATUSES.includes(nextStatus);

  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(shops)
      .set({
        shopName: input.shopName?.trim() ?? existing.shopName,
        projectName: input.projectName?.trim() ?? existing.projectName,
        extraProjectAmount: input.extraProjectAmount !== undefined
          ? roundMoney(Number(input.extraProjectAmount)).toFixed(2)
          : existing.extraProjectAmount,
        spokenTo: input.spokenTo?.trim() ?? existing.spokenTo,
        contactNumber: input.contactNumber?.trim() ?? existing.contactNumber,
        address: input.address?.trim() ?? existing.address,
        status: nextStatus,
        followUpRequired:
          input.followUpRequired !== undefined
            ? input.followUpRequired
            : existing.followUpRequired,
        followUpDate:
          input.followUpDate !== undefined ? input.followUpDate : existing.followUpDate,
        lastEnquiredDate:
          input.lastEnquiredDate !== undefined
            ? input.lastEnquiredDate
            : existing.lastEnquiredDate,
        clientRemark: input.clientRemark?.trim() ?? existing.clientRemark,
        salesPersonType: salesPerson.salesPersonType,
        salesPersonEmployeeId: salesPerson.salesPersonEmployeeId,
        salesPersonName: salesPerson.salesPersonName,
        isArchived: shouldArchive,
        archivedAt: shouldArchive ? existing.archivedAt ?? new Date() : null,
        updatedAt: new Date(),
      })
      .where(eq(shops.id, shopId))
      .returning();

    if (input.status && input.status !== existing.status) {
      await tx.insert(shopStatusHistory).values({
        shopId,
        fromStatus: existing.status,
        toStatus: input.status,
        remark: input.clientRemark?.trim() ?? existing.clientRemark,
        changedBy: actorUserId,
      });
    }

    if (nextStatus === 'On Development') {
      const projectId = await ensureOnHoldProjectForShop(tx, saved, actorUserId);
      if (input.extraProjectAmount !== undefined) {
        await tx.update(projects).set({ extraProjectAmount: roundMoney(Number(input.extraProjectAmount)).toFixed(2) }).where(eq(projects.id, projectId));
      }
    }

    if (nextStatus === 'Cancelled' && existing.status !== 'Cancelled') {
      let [linkedProject] = await tx
        .select()
        .from(projects)
        .where(eq(projects.sourceShopId, shopId))
        .limit(1);
      if (!linkedProject) {
        const legacyProjects = await tx
          .select()
          .from(projects)
          .where(and(isNull(projects.sourceShopId), eq(projects.clientName, existing.shopName)))
          .limit(2);
        if (legacyProjects.length === 1) linkedProject = legacyProjects[0];
      }
      if (linkedProject && linkedProject.status !== 'Cancelled') {
        await tx.update(projects).set({
          status: 'Cancelled',
          cancelledAt: linkedProject.cancelledAt ?? new Date(),
          updatedAt: new Date(),
        }).where(eq(projects.id, linkedProject.id));
      }
    }

    return saved;
  });

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'shop',
    entityId: shopId,
    description:
      nextStatus === 'On Development' && existing.status !== 'On Development'
        ? `Marked Shop "${updated.shopName}" as On Development (auto-created On Hold project)`
        : `Updated shop "${updated.shopName}" (${updated.status})`,
    statusLabel: updated.status,
  });
  await cache.del(CacheKeys.dashboardAdmin(), CacheKeys.dashboardSalesManager());
  if (nextStatus === 'Cancelled') await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function reopenShopFromHistory(
  shopId: string,
  input: { extraProjectAmount?: number; extraProjectDescription?: string },
  actorUserId: string
) {
  const [existing] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!existing) {
    throw new NotFoundError('Archived shop not found');
  }
  if (!existing.isArchived && existing.status === 'Open') {
    throw new BadRequestError('Shop profile is already reopened');
  }

  const extraAmount = roundMoney(Number(input.extraProjectAmount ?? 0));
  if (!Number.isFinite(extraAmount) || extraAmount < 0 || extraAmount > 9999999999.99) {
    throw new BadRequestError('Extra Project Amount must be a valid non-negative amount');
  }
  const extraDescription = input.extraProjectDescription?.trim() ?? '';

  const { reopened, linkedProject } = await db.transaction(async (tx) => {
    const [linkedProject] = await tx.select().from(projects).where(eq(projects.sourceShopId, shopId)).limit(1);
    const [reopened] = await tx
      .update(shops)
      .set({
        isArchived: false,
        archivedAt: null,
        status: 'Open',
        extraProjectAmount: roundMoney(Number(existing.extraProjectAmount ?? 0) + extraAmount).toFixed(2),
        updatedAt: new Date(),
      })
      .where(and(eq(shops.id, shopId), or(eq(shops.isArchived, true), ne(shops.status, 'Open'))!))
      .returning();
    if (!reopened) throw new BadRequestError('Shop profile is already reopened');

    if (linkedProject && extraAmount > 0) {
      await tx.update(projects).set({
        extraProjectAmount: roundMoney(Number(linkedProject.extraProjectAmount ?? 0) + extraAmount).toFixed(2),
        updatedAt: new Date(),
      }).where(eq(projects.id, linkedProject.id));
    }

    await tx.insert(shopStatusHistory).values({
      shopId,
      fromStatus: existing.status,
      toStatus: 'Open',
      remark: [
        'Reopened from Sales History',
        input.extraProjectAmount !== undefined ? `Extra Project Amount: ₹${extraAmount.toFixed(2)}` : '',
        extraDescription ? `Extra Project Description: ${extraDescription}` : '',
      ].filter(Boolean).join('\n'),
      changedBy: actorUserId,
    });
    return { reopened, linkedProject };
  });

  const auditDescription = [
    `Reopened shop "${reopened.shopName}" from Sales History`,
    input.extraProjectAmount !== undefined ? `Extra Project Amount ₹${extraAmount.toFixed(2)}` : '',
    extraDescription ? `Extra Project Description: ${extraDescription}` : '',
  ].filter(Boolean).join(' — ');
  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'shop',
    entityId: shopId,
    description: auditDescription,
    statusLabel: 'Reopened',
  });
  if (linkedProject && (extraAmount > 0 || extraDescription)) {
    await recordAuditLog({
      actorId: actorUserId,
      module: 'PROJECTS',
      entityType: 'project',
      entityId: linkedProject.id,
      description: [
        `Additional project work added while reopening shop "${reopened.shopName}"`,
        extraAmount > 0 ? `Extra Project Amount ₹${extraAmount.toFixed(2)}` : '',
        extraDescription ? `Extra Project Description: ${extraDescription}` : '',
      ].filter(Boolean).join(' — '),
      statusLabel: 'Reopened',
    });
  }
  await cache.del(CacheKeys.dashboardAdmin(), CacheKeys.dashboardSalesManager());
  await cache.delByPrefix('kpi:dev:');

  return reopened;
}
