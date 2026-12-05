import { Elysia } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { BadRequestError } from '../../utils/errors';
import { paginateArray } from '../../utils/pagination';
import { listRecentAuditLogs } from '../audit-logs/audit.service';
import {
  getAdminDashboard,
  getDeveloperDashboard,
  getSalesExecutiveDashboard,
  getSalesManagerDashboard,
} from './dashboards.service';
import { exportReportCsv, getReportsByCategory } from './reports.service';

export const dashboardRoutes = new Elysia({ prefix: '/dashboard' })
  .get('/admin', async ({ headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return getAdminDashboard();
  })
  .get('/sales-manager', async ({ headers }) => {
    await authorize(headers, [ROLES.SALES_MANAGER, ROLES.ADMIN]);
    return getSalesManagerDashboard();
  })
  .get('/sales-executive', async ({ headers }) => {
    const user = await authorize(headers, [ROLES.SALES_EXECUTIVE]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return getSalesExecutiveDashboard(user.employeeId);
  })
  .get('/developer', async ({ headers }) => {
    const user = await authorize(headers, [ROLES.DEVELOPER]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return getDeveloperDashboard(user.employeeId);
  });

export const reportsRoutes = new Elysia({ prefix: '/reports' })
  .get('/audit-logs', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const items = await listRecentAuditLogs(Number(query.limit ?? 100));
    return paginateArray(items, query);
  })
  .get('/export', async ({ query, headers, set }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const category = (query.category as 'projects' | 'attendance' | 'salaries' | 'sales') ?? 'projects';
    const now = new Date();
    const { csv, filename } = await exportReportCsv({
      category,
      month: Number(query.month ?? now.getMonth() + 1),
      year: Number(query.year ?? now.getFullYear()),
      search: query.search,
    });
    set.headers['content-type'] = 'text/csv; charset=utf-8';
    set.headers['content-disposition'] = `attachment; filename="${filename}"`;
    return csv;
  })
  .get('/:category', async ({ params, query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    const category = params.category as 'projects' | 'attendance' | 'salaries' | 'sales';
    if (!['projects', 'attendance', 'salaries', 'sales'].includes(category)) {
      throw new BadRequestError('Invalid report category');
    }
    const now = new Date();
    const res = await getReportsByCategory({
      category,
      month: Number(query.month ?? now.getMonth() + 1),
      year: Number(query.year ?? now.getFullYear()),
      search: query.search,
    });
    const paged = paginateArray(res.items as Record<string, unknown>[], query);
    return {
      ...res,
      items: paged.items,
      page: paged.page,
      pageSize: paged.pageSize,
      totalRecords: paged.totalRecords,
      totalPages: paged.totalPages,
    };
  });
