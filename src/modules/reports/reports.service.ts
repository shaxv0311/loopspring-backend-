import { and, asc, desc, eq, ilike, sql } from 'drizzle-orm';
import { ROLES } from '../../constants/roles';
import { db } from '../../db';
import {
  employees,
  projectDevelopers,
  projects,
  projectTasks,
  shops,
  users,
} from '../../db/schema';
import { toCsv } from '../../utils/csv';
import { getMonthlyAttendanceReport } from '../office/attendance.service';
import { listSalaries } from '../office/salaries.service';

export async function getProjectReports(search?: string, month?: number, year?: number) {
  const devs = await db
    .select({
      employeeId: employees.id,
      developerName: employees.fullName,
      employeeCode: users.employeeCode,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(users.role, ROLES.DEVELOPER))
    .orderBy(asc(employees.fullName));

  const [assignments, tasks, projectRows] = await Promise.all([
    db.select().from(projectDevelopers),
    db.select().from(projectTasks),
    db.select({ id: projects.id, startDate: projects.startDate }).from(projects),
  ]);
  const projectIdsForPeriod = new Set(projectRows.filter((project) => {
    if (!project.startDate) return false;
    const [projectYear, projectMonth] = project.startDate.split('-').map(Number);
    return (year === undefined || projectYear === year) && (month === undefined || projectMonth === month);
  }).map((project) => project.id));

  let items = devs.map((d) => {
    const assignedProjects = assignments.filter((a) => a.employeeId === d.employeeId && projectIdsForPeriod.has(a.projectId)).length;
    const myTasks = tasks.filter((t) => t.assignedTo === d.employeeId && projectIdsForPeriod.has(t.projectId));
    const inProcess = myTasks.filter((t) => t.status === 'In Process').length;
    const completedTasks = myTasks.filter((t) => t.status === 'Completed').length;

    const sectionCounts = new Map<string, number>();
    for (const t of myTasks) {
      sectionCounts.set(t.section, (sectionCounts.get(t.section) ?? 0) + 1);
    }
    const primarySection =
      [...sectionCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '—';

    return {
      employeeId: d.employeeId,
      employeeCode: d.employeeCode,
      developerName: d.developerName,
      assignedProjects,
      inProcess,
      completedTasks,
      primarySection,
    };
  });

  if (search?.trim()) {
    const q = search.trim().toLowerCase();
    items = items.filter(
      (i) =>
        i.developerName.toLowerCase().includes(q) ||
        i.primarySection.toLowerCase().includes(q)
    );
  }

  return items;
}

export async function getSalesReports(search?: string, month?: number, year?: number) {
  const conditions = [];
  if (search?.trim()) {
    conditions.push(ilike(shops.shopName, `%${search.trim()}%`));
  }
  if (month !== undefined && year !== undefined) {
    conditions.push(sql`EXTRACT(MONTH FROM ${shops.lastEnquiredDate}) = ${month}`);
    conditions.push(sql`EXTRACT(YEAR FROM ${shops.lastEnquiredDate}) = ${year}`);
  }
  return db
    .select({
      id: shops.id,
      shopName: shops.shopName,
      projectName: shops.projectName,
      spokenTo: shops.spokenTo,
      status: shops.status,
      lastEnquiredDate: shops.lastEnquiredDate,
      followUpDate: shops.followUpDate,
      isArchived: shops.isArchived,
    })
    .from(shops)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(desc(shops.updatedAt));
}

export async function getReportsByCategory(params: {
  category: 'projects' | 'attendance' | 'salaries' | 'sales';
  month: number;
  year: number;
  search?: string;
}) {
  if (params.category === 'projects') {
    return { items: await getProjectReports(params.search, params.month, params.year) };
  }
  if (params.category === 'attendance') {
    return {
      items: await getMonthlyAttendanceReport({
        month: params.month,
        year: params.year,
        search: params.search,
      }),
    };
  }
  if (params.category === 'salaries') {
    const res = await listSalaries({
      month: params.month,
      year: params.year,
      search: params.search,
    });
    return { items: res.rows, summary: res.summary };
  }
  return { items: await getSalesReports(params.search, params.month, params.year) };
}

export async function exportReportCsv(params: {
  category: 'projects' | 'attendance' | 'salaries' | 'sales';
  month: number;
  year: number;
  search?: string;
}): Promise<{ csv: string; filename: string }> {
  if (params.category === 'projects') {
    const rows = await getProjectReports(params.search, params.month, params.year);
    return {
      filename: `project-report-${params.year}-${params.month}.csv`,
      csv: toCsv(
        ['Employee Code', 'Developer', 'Assigned Projects', 'In Process Tasks', 'Completed Tasks', 'Primary Section'],
        rows.map((r) => [
          r.employeeCode,
          r.developerName,
          r.assignedProjects,
          r.inProcess,
          r.completedTasks,
          r.primarySection,
        ])
      ),
    };
  }

  if (params.category === 'attendance') {
    const rows = await getMonthlyAttendanceReport({
      month: params.month,
      year: params.year,
      search: params.search,
    });
    return {
      filename: `attendance-report-${params.year}-${params.month}.csv`,
      csv: toCsv(
        ['Employee Code', 'Employee Name', 'Role', 'Month', 'Year', 'Present Days', 'Absent Days', 'Attendance %'],
        rows.map((r) => [
          r.employeeCode,
          r.employeeName,
          r.role,
          r.month,
          r.year,
          r.presentDays,
          r.absentDays,
          `${r.attendanceRate}%`,
        ])
      ),
    };
  }

  if (params.category === 'salaries') {
    const res = await listSalaries({
      month: params.month,
      year: params.year,
      search: params.search,
    });
    return {
      filename: `salary-report-${params.year}-${params.month}.csv`,
      csv: toCsv(
        ['Employee Code', 'Employee Name', 'Role', 'Base Salary', 'Paid Amount', 'Current Month Balance', 'Previous Balance', 'Status'],
        res.rows.map((r) => [
          r.employeeCode,
          r.employeeName,
          r.role,
          r.baseSalary,
          r.paidAmount,
          r.currentMonthBalance,
          r.previousBalance,
          r.status,
        ])
      ),
    };
  }

  const salesRows = await getSalesReports(params.search, params.month, params.year);
  return {
    filename: `sales-report-${params.year}-${params.month}.csv`,
    csv: toCsv(
      ['Shop Name', 'Project', 'Spoken To', 'Status', 'Last Enquired', 'Follow-up Date', 'Archived'],
      salesRows.map((r) => [
        r.shopName,
        r.projectName,
        r.spokenTo,
        r.status,
        r.lastEnquiredDate ?? '-',
        r.followUpDate ?? '-',
        r.isArchived ? 'Yes' : 'No',
      ])
    ),
  };
}

export async function getAllProjectsSummary() {
  return db.select().from(projects).orderBy(desc(projects.updatedAt));
}
