import { Elysia } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError } from '../../utils/errors';
import { paginateArray } from '../../utils/pagination';
import { listSalesExecutivesDirectory, listSalesManagersDirectory } from '../office/employees.service';
import { getCompanyDetails } from '../settings/company-details.service';
import {
  assignShopsToExecutive,
  syncExecutiveAssignments,
  getAssignmentsOverview,
  listAssignments,
  listExecutiveVisitHistory,
  logShopVisit,
  runDailyAssignmentRollover,
} from './assignments.service';
import {
  listExecutiveAddedShops,
  reviewExecutiveAddedShop,
  submitExecutiveAddedShop,
  updateExecutiveAddedShop,
} from './executive-shops.service';
import {
  createQuotation,
  generateQuotationPdf,
  getQuotation,
  getQuotationCompanyDetails,
  listQuotations,
  updateQuotation,
} from './quotations.service';
import {
  AssignDailyShopsBodySchema,
  SyncDailyAssignmentsBodySchema,
  CreateQuotationBodySchema,
  CreateShopBodySchema,
  LogVisitBodySchema,
  ReviewExecutiveShopBodySchema,
  SubmitExecutiveShopBodySchema,
  UpdateExecutiveShopBodySchema,
  UpdateQuotationBodySchema,
  UpdateShopBodySchema,
  ReopenShopBodySchema,
  CreateShopPaymentBodySchema,
} from './sales.schema';
import {
  createShop,
  getShopDetails,
  listSalesHistory,
  listShops,
  listShopTransactions,
  createShopPayment,
  getShopSalesPersonDetails,
  reopenShopFromHistory,
  updateShop,
} from './shops.service';

const SALES_MANAGERS = [ROLES.ADMIN, ROLES.SALES_MANAGER] as const;

export const salesRoutes = new Elysia({ prefix: '/sales' })
  // Shop Profiles (Admin & Sales Manager)
  .get('/shops', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return listShops({
      search: query.search,
      status: query.status,
      followUp: query.followUp as 'required' | 'due_today' | undefined,
      lastEnquiredDate: query.lastEnquiredDate,
      archived: query.archived === 'true',
      page: query.page,
      pageSize: query.pageSize,
    });
  })
  .get('/shops/:id/salesperson', async ({ params, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return getShopSalesPersonDetails(params.id);
  })
  .get('/managers', async ({ headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return { items: await listSalesManagersDirectory() };
  })
  .get('/shops/:id', async ({ params, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return getShopDetails(params.id);
  })
  .get('/shops/:id/transactions', async ({ params, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return listShopTransactions(params.id);
  })
  .post('/shops/:id/transactions', async ({ params, body, headers }) => {
    const user = await authorize(headers, SALES_MANAGERS);
    return createShopPayment(params.id, body, user.userId);
  }, { body: CreateShopPaymentBodySchema })
  .post(
    '/shops',
    async ({ body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return createShop(body, user.userId);
    },
    { body: CreateShopBodySchema }
  )
  .patch(
    '/shops/:id',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return updateShop(params.id, body, user.userId);
    },
    { body: UpdateShopBodySchema }
  )
  // Sales History & Reopen (Admin & Sales Manager)
  .get('/history', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return listSalesHistory({
      search: query.search,
      status: query.status,
      archivedDate: query.archivedDate,
      year: query.year ? Number(query.year) : undefined,
      page: query.page,
      pageSize: query.pageSize,
    });
  })
  .post('/shops/:id/reopen', async ({ params, body, headers }) => {
    const user = await authorize(headers, SALES_MANAGERS);
    return reopenShopFromHistory(params.id, body, user.userId);
  }, { body: ReopenShopBodySchema })
  // Sales Executives Directory (Admin & Sales Manager — excludes sensitive HR fields)
  .get('/executives', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return paginateArray(await listSalesExecutivesDirectory(), query);
  })
  // Daily Assignments (Admin & Sales Manager)
  .get('/assignments/overview', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    const date = query.date ?? todayIsoDate();
    if (date === todayIsoDate()) {
      await runDailyAssignmentRollover(date);
    }
    const paged = paginateArray(await getAssignmentsOverview(date), query);
    return { date, ...paged };
  })
  .get('/assignments', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    const businessDate = todayIsoDate();
    const date = query.date ?? businessDate;
    if (date === businessDate) {
      await runDailyAssignmentRollover(date);
    }
    const items = await listAssignments({
      date,
      executiveId: query.executiveId,
    });
    const paged = paginateArray(items, query);
    return {
      date,
      businessDate,
      isPastDate: date < businessDate,
      ...paged,
    };
  })
  .post(
    '/assignments',
    async ({ body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return assignShopsToExecutive(body, user.userId);
    },
    { body: AssignDailyShopsBodySchema }
  )
  .put(
    '/assignments/sync',
    async ({ body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return syncExecutiveAssignments(body, user.userId);
    },
    { body: SyncDailyAssignmentsBodySchema }
  )
  // Sales Executive own assignments & visit history
  .get('/my-assignments', async ({ query, headers }) => {
    const user = await authorize(headers, [ROLES.SALES_EXECUTIVE]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    const date = query.date ?? todayIsoDate();
    if (date === todayIsoDate()) {
      await runDailyAssignmentRollover(date);
    }
    const items = await listAssignments({
      date,
      executiveId: user.employeeId,
    });
    return paginateArray(items, query);
  })
  .get('/my-visits', async ({ query, headers }) => {
    const user = await authorize(headers, [ROLES.SALES_EXECUTIVE]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return paginateArray(await listExecutiveVisitHistory(user.employeeId), query);
  })
  // Log Visit (Sales Executive for own assigned shops, plus Sales Manager & Admin)
  .patch(
    '/assignments/:id/visit',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [
        ROLES.ADMIN,
        ROLES.SALES_MANAGER,
        ROLES.SALES_EXECUTIVE,
      ]);
      return logShopVisit({
        assignmentId: params.id,
        status: body.status,
        remark: body.remark,
        followUpRequired: body.followUpRequired,
        followUpDate: body.followUpDate,
        actorUserId: user.userId,
        actorRole: user.role,
        actorEmployeeId: user.employeeId,
      });
    },
    { body: LogVisitBodySchema }
  )
  // Executive-Added Shops
  .get('/executive-shops', async ({ query, headers }) => {
    const user = await authorize(headers, [
      ROLES.ADMIN,
      ROLES.SALES_MANAGER,
      ROLES.SALES_EXECUTIVE,
    ]);
    const allItems = await listExecutiveAddedShops({
      addedBy: user.role === ROLES.SALES_EXECUTIVE ? (user.employeeId ?? '') : undefined,
      month: query.month ? Number(query.month) : undefined,
      year: query.year ? Number(query.year) : undefined,
      status: query.status,
    });
    const pendingCount = allItems.filter((i) => i.reviewStatus === 'Pending').length;
    const paged = paginateArray(allItems, query);
    return {
      ...paged,
      pendingCount,
    };
  })
  .post(
    '/executive-shops',
    async ({ body, headers }) => {
      const user = await authorize(headers, [
        ROLES.SALES_EXECUTIVE,
        ROLES.SALES_MANAGER,
        ROLES.ADMIN,
      ]);
      if (!user.employeeId) {
        throw new BadRequestError('An employee profile is required to submit a shop');
      }
      return submitExecutiveAddedShop(body, user.employeeId, user.userId);
    },
    { body: SubmitExecutiveShopBodySchema }
  )
  .patch(
    '/executive-shops/:id',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return updateExecutiveAddedShop(params.id, body, user.userId);
    },
    { body: UpdateExecutiveShopBodySchema }
  )
  .post(
    '/executive-shops/:id/review',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return reviewExecutiveAddedShop(params.id, body.action, user.userId);
    },
    { body: ReviewExecutiveShopBodySchema }
  )
  // Quotations (Admin & Sales Manager only; 15-day validity; no GST)
  .get('/quotations', async ({ query, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return paginateArray(await listQuotations(query.search), query);
  })
  .get('/quotations/company-details', async ({ headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return getCompanyDetails();
  })
  .get('/quotations/:id/company-details', async ({ params, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return getQuotationCompanyDetails(params.id);
  })
  .get('/quotations/:id', async ({ params, headers }) => {
    await authorize(headers, SALES_MANAGERS);
    return getQuotation(params.id);
  })
  .post(
    '/quotations',
    async ({ body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return createQuotation(body, user.userId);
    },
    { body: CreateQuotationBodySchema }
  )
  .patch(
    '/quotations/:id',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, SALES_MANAGERS);
      return updateQuotation(params.id, body, user.userId);
    },
    { body: UpdateQuotationBodySchema }
  )
  .get('/quotations/:id/pdf', async ({ params, headers, set }) => {
    await authorize(headers, SALES_MANAGERS);
    const { bytes, filename } = await generateQuotationPdf(params.id);
    set.headers['content-type'] = 'application/pdf';
    set.headers['content-disposition'] = `attachment; filename="${filename}"`;
    return new Response(bytes, {
      headers: {
        'content-type': 'application/pdf',
        'content-disposition': `attachment; filename="${filename}"`,
      },
    });
  });
