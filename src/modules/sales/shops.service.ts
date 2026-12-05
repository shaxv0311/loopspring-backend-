import { and, desc, eq, ilike, inArray, or } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ACTIVE_SHOP_FILTER_STATUSES, type ShopStatus } from '../../constants/statuses';
import { db } from '../../db';
import { employees, projects, shops, shopStatusHistory } from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { paginateArray, type PaginationQuery } from '../../utils/pagination';
import { recordAuditLog } from '../audit-logs/audit.service';

export type SalesPersonType = 'SALES_MANAGER' | 'SALES_EXECUTIVE' | 'OTHER';

const ARCHIVABLE_STATUSES: ShopStatus[] = ['Completed', 'Lost'];
const HISTORY_VISIBLE_STATUSES: ShopStatus[] = ['Completed', 'Closed', 'Lost'];

function roundMoney(value: number): number {
  return Math.round((Number.isFinite(value) ? value : 0) * 100) / 100;
}

function formatSalesPersonLabel(
  salesPersonType: string | null | undefined,
  salesPersonName: string | null | undefined,
  resolvedEmployeeName?: string | null
): string {
  if (salesPersonType === 'OTHER') {
    const manual = salesPersonName?.trim();
    return manual && manual.length > 0 ? manual : 'Other';
  }
  if (salesPersonType === 'SALES_EXECUTIVE') {
    const execName = resolvedEmployeeName?.trim() || salesPersonName?.trim();
    return execName ? `Sales Executive (${execName})` : 'Sales Executive';
  }
  return 'Sales Manager';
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
  }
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

  return {
    salesPersonType: 'SALES_MANAGER',
    salesPersonEmployeeId: null,
    salesPersonName: '',
  };
}

async function enrichShopRows<T extends typeof shops.$inferSelect>(rows: T[]) {
  if (rows.length === 0) return [];

  const empIds = Array.from(
    new Set(rows.map((r) => r.salesPersonEmployeeId).filter((id): id is string => Boolean(id)))
  );
  const [empRows, projectRows] = await Promise.all([
    empIds.length > 0
      ? db
          .select({ id: employees.id, fullName: employees.fullName })
          .from(employees)
          .where(inArray(employees.id, empIds))
      : Promise.resolve([]),
    db
      .select({
        id: projects.id,
        clientName: projects.clientName,
        sourceShopId: projects.sourceShopId,
        status: projects.status,
        projectAmount: projects.projectAmount,
        paidAmount: projects.paidAmount,
      })
      .from(projects),
  ]);

  const empNameById = new Map(empRows.map((e) => [e.id, e.fullName]));

  return rows.map((shop) => {
    const normalizedShopName = shop.shopName.trim().toLowerCase();
    const matchedProjects = new Map<string, (typeof projectRows)[number]>();

    for (const proj of projectRows) {
      if (proj.status === 'Cancelled') continue;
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
      projectTotalAmount += Number(proj.projectAmount ?? 0);
      projectPaidAmount += Number(proj.paidAmount ?? 0);
    }
    projectTotalAmount = roundMoney(projectTotalAmount);
    projectPaidAmount = roundMoney(projectPaidAmount);
    const projectUnpaidAmount = Math.max(0, roundMoney(projectTotalAmount - projectPaidAmount));

    const resolvedExecName = shop.salesPersonEmployeeId
      ? empNameById.get(shop.salesPersonEmployeeId) ?? null
      : null;

    return {
      ...shop,
      salesPersonLabel: formatSalesPersonLabel(
        shop.salesPersonType,
        shop.salesPersonName,
        resolvedExecName
      ),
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
  },
  actorUserId: string
) {
  const [existing] = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.sourceShopId, shop.id))
    .limit(1);

  if (existing) {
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
    .orderBy(desc(shops.updatedAt));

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
        ilike(shops.clientRemark, q)
      )!
    );
  }

  const rows = await db
    .select()
    .from(shops)
    .where(and(...conditions))
    .orderBy(desc(shops.archivedAt), desc(shops.updatedAt));

  const dateFiltered = filters.archivedDate
    ? rows.filter(
        (r) => (r.archivedAt ?? r.updatedAt).toISOString().slice(0, 10) === filters.archivedDate
      )
    : rows;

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

  return { shop: enrichedShop, history };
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
    salesPersonType?: SalesPersonType;
    salesPersonEmployeeId?: string | null;
    salesPersonName?: string | null;
  },
  actorUserId: string
) {
  const salesPerson = await resolveSalesPersonInput(input);
  const shouldArchive = ARCHIVABLE_STATUSES.includes(input.status);
  const created = await db.transaction(async (tx) => {
    const [shop] = await tx
      .insert(shops)
      .values({
        shopName: input.shopName.trim(),
        projectName: input.projectName.trim(),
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

  const salesPerson = await resolveSalesPersonInput(input, existing);
  const nextStatus = input.status ?? existing.status;
  const shouldArchive = ARCHIVABLE_STATUSES.includes(nextStatus);

  const updated = await db.transaction(async (tx) => {
    const [saved] = await tx
      .update(shops)
      .set({
        shopName: input.shopName?.trim() ?? existing.shopName,
        projectName: input.projectName?.trim() ?? existing.projectName,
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
      await ensureOnHoldProjectForShop(tx, saved, actorUserId);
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

  return updated;
}

export async function reopenShopFromHistory(shopId: string, actorUserId: string) {
  const [existing] = await db.select().from(shops).where(eq(shops.id, shopId)).limit(1);
  if (!existing) {
    throw new NotFoundError('Archived shop not found');
  }

  const updated = await db.transaction(async (tx) => {
    const [reopened] = await tx
      .update(shops)
      .set({
        isArchived: false,
        archivedAt: null,
        status: 'Open',
        updatedAt: new Date(),
      })
      .where(eq(shops.id, shopId))
      .returning();

    await tx.insert(shopStatusHistory).values({
      shopId,
      fromStatus: existing.status,
      toStatus: 'Open',
      remark: 'Reopened from Sales History',
      changedBy: actorUserId,
    });
    return reopened;
  });

  await recordAuditLog({
    actorId: actorUserId,
    module: 'SALES',
    entityType: 'shop',
    entityId: shopId,
    description: `Reopened shop "${updated.shopName}" from Sales History`,
    statusLabel: 'Reopened',
  });
  await cache.del(CacheKeys.dashboardAdmin(), CacheKeys.dashboardSalesManager());

  return updated;
}
