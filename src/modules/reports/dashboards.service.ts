import { and, desc, eq, inArray, ne, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES } from '../../constants/roles';
import { SHOP_STATUSES } from '../../constants/statuses';
import { db } from '../../db';
import {
  attendanceLogs,
  dailyAssignments,
  employees,
  executiveAddedShops,
  projectDevelopers,
  projects,
  projectTasks,
  shops,
  users,
} from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { listRecentAuditLogs } from '../audit-logs/audit.service';
import { getAssignmentsOverview, listAssignments, runDailyAssignmentRollover } from '../sales/assignments.service';
import { listExecutiveAddedShops } from '../sales/executive-shops.service';

export async function getAdminDashboard() {
  const cached = await cache.get(CacheKeys.dashboardAdmin());
  if (cached) return JSON.parse(cached);

  const today = todayIsoDate();
  const [nonAdminEmps, todayAtt, allProjects, allShops, recentActivities] = await Promise.all([
    db
      .select({ id: employees.id })
      .from(employees)
      .innerJoin(users, eq(users.id, employees.userId))
      .where(and(ne(users.role, ROLES.ADMIN), eq(users.isActive, true))),
    db.select().from(attendanceLogs).where(eq(attendanceLogs.workDate, today)),
    db.select({ status: projects.status }).from(projects),
    db.select({ status: shops.status, followUpDate: shops.followUpDate, isArchived: shops.isArchived }).from(shops),
    listRecentAuditLogs(10),
  ]);

  const totalEmployees = nonAdminEmps.length;
  const presentToday = todayAtt.filter((a) => a.status === 'Present').length;
  const absentToday = todayAtt.filter((a) => a.status === 'Absent').length;
  const marked = presentToday + absentToday;
  const attendanceRate = marked > 0 ? Number(((presentToday / marked) * 100).toFixed(1)) : 0;

  const projectOverview = {
    onDevelopment: allProjects.filter((p) => p.status === 'On Development').length,
    onHold: allProjects.filter((p) => p.status === 'On Hold').length,
    completed: allProjects.filter((p) => p.status === 'Completed').length,
    cancelled: allProjects.filter((p) => p.status === 'Cancelled').length,
  };

  // Last 7 days attendance trend
  const last7Days: Array<{ label: string; date: string; rate: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    const iso = d.toISOString().slice(0, 10);
    const label = i === 0 ? 'Today' : d.toLocaleDateString('en-US', { weekday: 'short' });
    const logs = await db
      .select({ status: attendanceLogs.status })
      .from(attendanceLogs)
      .where(eq(attendanceLogs.workDate, iso));
    const p = logs.filter((l) => l.status === 'Present').length;
    const rate = logs.length > 0 ? Math.round((p / logs.length) * 100) : 0;
    last7Days.push({ label, date: iso, rate });
  }

  const salesOverview = {
    totalShops: allShops.length,
    openAndDiscussed: allShops.filter((s) => s.status === 'Open' || s.status === 'Discussed').length,
    followUpsDue: allShops.filter((s) => s.followUpDate === today).length,
    onDevelopment: allShops.filter((s) => s.status === 'On Development').length,
    completed: allShops.filter((s) => s.status === 'Completed').length,
  };

  const result = {
    kpis: {
      totalEmployees,
      presentToday,
      absentToday,
      attendanceRate,
      activeProjects: projectOverview.onDevelopment,
      onHoldProjects: projectOverview.onHold,
      completedProjects: projectOverview.completed,
      totalShopProfiles: allShops.length,
    },
    attendanceOverview: last7Days,
    projectOverview,
    salesOverview,
    recentActivities,
  };

  await cache.set(CacheKeys.dashboardAdmin(), JSON.stringify(result), 45);
  return result;
}

export async function getSalesManagerDashboard() {
  const cached = await cache.get(CacheKeys.dashboardSalesManager());
  if (cached) return JSON.parse(cached);

  const today = todayIsoDate();
  await runDailyAssignmentRollover(today);

  const [allShops, execProgress, execQueue] = await Promise.all([
    db.select({ status: shops.status, isArchived: shops.isArchived }).from(shops),
    getAssignmentsOverview(today),
    listExecutiveAddedShops({ status: 'Pending' }),
  ]);

  const pipelineByStatus = SHOP_STATUSES.map((status) => ({
    status,
    count: allShops.filter((s) => s.status === status).length,
  }));

  const totalAssignedToday = execProgress.reduce((acc, r) => acc + r.totalAssigned, 0);
  const visitedToday = execProgress.reduce((acc, r) => acc + r.visitedShops, 0);

  const result = {
    kpis: {
      totalActiveShops: allShops.filter((s) => !s.isArchived).length,
      totalShops: allShops.length,
      todayVisitsLogged: visitedToday,
      todayTotalAssigned: totalAssignedToday,
      pendingOrCarriedOver: Math.max(0, totalAssignedToday - visitedToday),
      executiveAddedPending: execQueue.length,
      completedDeals: allShops.filter((s) => s.status === 'Completed').length,
    },
    pipelineByStatus,
    executiveProgress: execProgress,
    pendingExecutiveShops: execQueue.slice(0, 6),
  };

  await cache.set(CacheKeys.dashboardSalesManager(), JSON.stringify(result), 45);
  return result;
}

export async function getSalesExecutiveDashboard(employeeId: string) {
  const today = todayIsoDate();
  await runDailyAssignmentRollover(today);

  const [todayQueue, mySubmittedShops, recentVisits] = await Promise.all([
    listAssignments({ date: today, executiveId: employeeId }),
    listExecutiveAddedShops({ addedBy: employeeId }),
    db
      .select({
        id: dailyAssignments.id,
        shopName: shops.shopName,
        projectName: shops.projectName,
        visitedAt: dailyAssignments.visitedAt,
        visitRemark: dailyAssignments.visitRemark,
        statusUpdatedTo: dailyAssignments.statusUpdatedTo,
      })
      .from(dailyAssignments)
      .innerJoin(shops, eq(shops.id, dailyAssignments.shopId))
      .where(and(eq(dailyAssignments.executiveId, employeeId), eq(dailyAssignments.status, 'Visited')))
      .orderBy(desc(dailyAssignments.visitedAt))
      .limit(10),
  ]);

  return {
    kpis: {
      todayAssigned: todayQueue.length,
      carriedOver: todayQueue.filter((i) => i.status === 'Carried Over' || i.isCarriedOver).length,
      pending: todayQueue.filter((i) => i.status === 'Pending' || i.status === 'Carried Over').length,
      visited: todayQueue.filter((i) => i.status === 'Visited').length,
      submittedShopsCount: mySubmittedShops.length,
    },
    todayQueue,
    mySubmittedShops: mySubmittedShops.slice(0, 10),
    recentVisits,
  };
}

export async function getDeveloperDashboard(employeeId: string) {
  const assignedRows = await db
    .select({ projectId: projectDevelopers.projectId })
    .from(projectDevelopers)
    .where(eq(projectDevelopers.employeeId, employeeId));

  const projectIds = assignedRows.map((r) => r.projectId);
  if (projectIds.length === 0) {
    return {
      kpis: {
        assignedProjects: 0,
        inProcessTasks: 0,
        completedTasks: 0,
        totalAssignedTasks: 0,
      },
      assignedProjects: [],
      assignedTasks: [],
    };
  }

  const activeProjects = await db
    .select()
    .from(projects)
    .where(and(inArray(projects.id, projectIds), eq(projects.status, 'On Development')))
    .orderBy(desc(projects.updatedAt));

  const activeIds = activeProjects.map((p) => p.id);
  const projectTasksRows =
    activeIds.length > 0
      ? await db
          .select({
            id: projectTasks.id,
            projectId: projectTasks.projectId,
            projectName: projects.name,
            section: projectTasks.section,
            title: projectTasks.title,
            description: projectTasks.description,
            priority: projectTasks.priority,
            dueDate: projectTasks.dueDate,
            status: projectTasks.status,
            assignedTo: projectTasks.assignedTo,
            assignedToName: employees.fullName,
            assignedAt: projectTasks.assignedAt,
            completedAt: projectTasks.completedAt,
          })
          .from(projectTasks)
          .innerJoin(projects, eq(projects.id, projectTasks.projectId))
          .leftJoin(employees, eq(employees.id, projectTasks.assignedTo))
          .where(inArray(projectTasks.projectId, activeIds))
          .orderBy(desc(projectTasks.updatedAt))
      : [];

  const assignedTasks = projectTasksRows.filter((t) => t.assignedTo === employeeId);
  const publicTasks = projectTasksRows.filter((t) => t.status === 'Public' && !t.assignedTo);

  return {
    kpis: {
      assignedProjects: activeProjects.length,
      inProcessTasks: assignedTasks.filter((t) => t.status === 'In Process').length,
      completedTasks: assignedTasks.filter((t) => t.status === 'Completed').length,
      totalAssignedTasks: assignedTasks.length,
      publicTasksAvailable: publicTasks.length,
    },
    assignedProjects: activeProjects,
    assignedTasks,
    publicTasks,
  };
}
