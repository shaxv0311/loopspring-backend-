import { inArray, sql } from 'drizzle-orm';
import { db } from '../../db';
import { attendanceLogs, salaryRecords } from '../../db/schema/office.schema';
import { projects } from '../../db/schema/projects.schema';
import { executiveAddedShops, quotations, shops } from '../../db/schema/sales.schema';

type YearRow = { year: number };

function withCurrentYear(rows: YearRow[]): number[] {
  return [...new Set([new Date().getFullYear(), ...rows.map((row) => Number(row.year))])]
    .filter((year) => Number.isInteger(year) && year >= 1900)
    .sort((a, b) => b - a);
}

export async function getAvailableYears() {
  const attendanceYear = sql<number>`EXTRACT(YEAR FROM ${attendanceLogs.workDate})::int`;
  const salaryYear = salaryRecords.year;
  const salesHistoryYear = sql<number>`EXTRACT(YEAR FROM COALESCE(${shops.archivedAt}, ${shops.updatedAt}))::int`;
  const projectHistoryYear = sql<number>`EXTRACT(YEAR FROM COALESCE(${projects.completedAt}, ${projects.cancelledAt}, ${projects.updatedAt}))::int`;
  const reportProjectYear = sql<number>`EXTRACT(YEAR FROM ${projects.startDate})::int`;
  const quotationYear = sql<number>`EXTRACT(YEAR FROM ${quotations.issuedDate})::int`;
  const executiveShopYear = sql<number>`EXTRACT(YEAR FROM ${executiveAddedShops.addedDate})::int`;
  const reportSalesYear = sql<number>`EXTRACT(YEAR FROM ${shops.lastEnquiredDate})::int`;

  const [attendance, salaries, salesHistory, projectHistory, quotationsRows, executiveShops, projectsRows, salesRows] = await Promise.all([
    db.select({ year: attendanceYear }).from(attendanceLogs).groupBy(attendanceYear),
    db.selectDistinct({ year: salaryYear }).from(salaryRecords),
    db.select({ year: salesHistoryYear }).from(shops).where(sql`${shops.isArchived} = true OR ${shops.status} IN ('Completed', 'Closed', 'Lost')`).groupBy(salesHistoryYear),
    db.select({ year: projectHistoryYear }).from(projects).where(inArray(projects.status, ['Completed', 'Cancelled'])).groupBy(projectHistoryYear),
    db.select({ year: quotationYear }).from(quotations).groupBy(quotationYear),
    db.select({ year: executiveShopYear }).from(executiveAddedShops).groupBy(executiveShopYear),
    db.select({ year: reportProjectYear }).from(projects).where(sql`${projects.startDate} IS NOT NULL`).groupBy(reportProjectYear),
    db.select({ year: reportSalesYear }).from(shops).where(sql`${shops.lastEnquiredDate} IS NOT NULL`).groupBy(reportSalesYear),
  ]);

  return {
    currentYear: new Date().getFullYear(),
    attendance: withCurrentYear(attendance),
    salaries: withCurrentYear(salaries),
    salesHistory: withCurrentYear(salesHistory),
    projectHistory: withCurrentYear(projectHistory),
    quotations: withCurrentYear(quotationsRows),
    executiveShops: withCurrentYear(executiveShops),
    reports: {
      attendance: withCurrentYear(attendance),
      salaries: withCurrentYear(salaries),
      sales: withCurrentYear(salesRows),
      projects: withCurrentYear(projectsRows),
    },
  };
}
