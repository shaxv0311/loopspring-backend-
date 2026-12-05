import { and, asc, desc, eq, ilike, ne, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES, type Role } from '../../constants/roles';
import { db } from '../../db';
import { attendanceLogs, employees, users } from '../../db/schema';
import { toCsv } from '../../utils/csv';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

function parseTimeToMinutes(raw: string): number | null {
  const trimmed = raw.trim();
  const match = /^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i.exec(trimmed);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const meridiem = match[3]?.toUpperCase();
  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59) return null;

  if (meridiem) {
    if (hours < 1 || hours > 12) return null;
    if (meridiem === 'AM' && hours === 12) hours = 0;
    else if (meridiem === 'PM' && hours !== 12) hours += 12;
  } else if (hours < 0 || hours > 23) {
    return null;
  }

  return hours * 60 + minutes;
}

function normalizeTime24Hour(raw: string): string | null {
  const mins = parseTimeToMinutes(raw);
  if (mins === null) return null;
  const h = String(Math.floor(mins / 60)).padStart(2, '0');
  const m = String(mins % 60).padStart(2, '0');
  return `${h}:${m}`;
}

export function formatTime12Hour(raw?: string | null): string {
  if (!raw) return '-';
  const mins = parseTimeToMinutes(raw);
  if (mins === null) return raw;
  const h24 = Math.floor(mins / 60);
  const m = mins % 60;
  const period = h24 >= 12 ? 'PM' : 'AM';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${String(h12).padStart(2, '0')}:${String(m).padStart(2, '0')} ${period}`;
}

export async function recordAdminAttendance(
  input: {
    employeeId: string;
    workDate: string;
    officeInTime?: string | null;
    officeOutTime?: string | null;
    status: 'Present' | 'Absent';
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({ id: employees.id, fullName: employees.fullName, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, input.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const [existing] = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, input.employeeId),
        eq(attendanceLogs.workDate, input.workDate)
      )
    )
    .limit(1);

  const rawIn = input.officeInTime?.trim() ? input.officeInTime.trim() : null;
  const rawOut = input.officeOutTime?.trim() ? input.officeOutTime.trim() : null;

  if (input.status === 'Present') {
    const inMinutes = rawIn ? parseTimeToMinutes(rawIn) : null;
    if (rawIn && inMinutes === null) {
      throw new BadRequestError('Office In Time must be a valid time (e.g. 09:30)', [
        { field: 'officeInTime', message: 'Office In Time must be a valid time (e.g. 09:30)' },
      ]);
    }
    const outMinutes = rawOut ? parseTimeToMinutes(rawOut) : null;
    if (rawOut && outMinutes === null) {
      throw new BadRequestError('Office Out Time must be a valid time (e.g. 18:30)', [
        { field: 'officeOutTime', message: 'Office Out Time must be a valid time (e.g. 18:30)' },
      ]);
    }
    if (inMinutes !== null && outMinutes !== null && outMinutes <= inMinutes) {
      throw new BadRequestError('Office Out Time must be later than Office In Time', [
        { field: 'officeOutTime', message: 'Office Out Time must be later than Office In Time' },
      ]);
    }
  }

  const inTime = input.status === 'Absent' || !rawIn ? null : normalizeTime24Hour(rawIn) ?? rawIn;
  const outTime = input.status === 'Absent' || !rawOut ? null : normalizeTime24Hour(rawOut) ?? rawOut;

  let record;
  if (existing) {
    const [updated] = await db
      .update(attendanceLogs)
      .set({
        officeInTime: inTime,
        officeOutTime: outTime,
        status: input.status,
        source: 'ADMIN_MANUAL',
        updatedBy: adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(attendanceLogs.id, existing.id))
      .returning();
    record = updated;
  } else {
    const [inserted] = await db
      .insert(attendanceLogs)
      .values({
        employeeId: input.employeeId,
        workDate: input.workDate,
        officeInTime: inTime,
        officeOutTime: outTime,
        status: input.status,
        source: 'ADMIN_MANUAL',
        updatedBy: adminUserId,
      })
      .returning();
    record = inserted;
  }

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'attendance',
    entityId: record.id,
    description: `${existing ? 'Updated' : 'Recorded'} attendance for ${emp.fullName} on ${input.workDate} as ${input.status}`,
    statusLabel: input.status,
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return record;
}

export async function removeAdminAttendance(
  input: {
    employeeId: string;
    workDate: string;
    reason?: string;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({ id: employees.id, fullName: employees.fullName, role: users.role })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, input.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const [existing] = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, input.employeeId),
        eq(attendanceLogs.workDate, input.workDate)
      )
    )
    .limit(1);

  if (!existing) {
    throw new NotFoundError('No attendance record exists for this employee on the selected date');
  }

  await db.delete(attendanceLogs).where(eq(attendanceLogs.id, existing.id));

  const reasonNote = input.reason?.trim() ? ` Reason: ${input.reason.trim()}` : '';
  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'attendance',
    entityId: existing.id,
    description: `Removed ${existing.status} attendance for ${emp.fullName} on ${input.workDate}.${reasonNote}`,
    statusLabel: 'Removed',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return {
    removed: true,
    employeeId: input.employeeId,
    workDate: input.workDate,
    previousStatus: existing.status,
  };
}

export async function getDailyAttendance(filters: {
  date: string;
  search?: string;
  role?: string;
}) {
  const empConditions = [ne(users.role, ROLES.ADMIN), eq(users.isActive, true)];
  if (filters.role && filters.role !== 'ALL') {
    empConditions.push(eq(users.role, filters.role as Role));
  }
  if (filters.search?.trim()) {
    empConditions.push(ilike(employees.fullName, `%${filters.search.trim()}%`));
  }

  const allNonAdminEmployees = await db
    .select({
      employeeId: employees.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(...empConditions))
    .orderBy(asc(employees.fullName));

  const logsForDate = await db
    .select()
    .from(attendanceLogs)
    .where(eq(attendanceLogs.workDate, filters.date));

  const logByEmp = new Map(logsForDate.map((l) => [l.employeeId, l]));

  const rows = allNonAdminEmployees.map((emp) => {
    const log = logByEmp.get(emp.employeeId);
    return {
      id: log?.id ?? null,
      employeeId: emp.employeeId,
      employeeCode: emp.employeeCode,
      employeeName: emp.fullName,
      role: emp.role,
      workDate: filters.date,
      officeInTime: log?.officeInTime ?? null,
      officeOutTime: log?.officeOutTime ?? null,
      status: log?.status ?? null,
      source: log?.source ?? null,
    };
  });

  const present = rows.filter((r) => r.status === 'Present').length;
  const absent = rows.filter((r) => r.status === 'Absent').length;
  const trackedEmployees = rows.length;
  const marked = present + absent;
  const rate = marked > 0 ? Number(((present / marked) * 100).toFixed(1)) : 0;

  return {
    summary: { trackedEmployees, present, absent, rate },
    rows,
  };
}

export async function getMonthlyAttendanceReport(filters: {
  month: number;
  year: number;
  search?: string;
  role?: string;
  employeeId?: string;
}) {
  const empConditions = [ne(users.role, ROLES.ADMIN)];
  if (filters.employeeId) empConditions.push(eq(employees.id, filters.employeeId));
  if (filters.role && filters.role !== 'ALL') empConditions.push(eq(users.role, filters.role as Role));
  if (filters.search?.trim()) empConditions.push(ilike(employees.fullName, `%${filters.search.trim()}%`));

  const empList = await db
    .select({
      employeeId: employees.id,
      employeeCode: users.employeeCode,
      employeeName: employees.fullName,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(...empConditions))
    .orderBy(asc(employees.fullName));

  const logs = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        sql`EXTRACT(MONTH FROM ${attendanceLogs.workDate}) = ${filters.month}`,
        sql`EXTRACT(YEAR FROM ${attendanceLogs.workDate}) = ${filters.year}`
      )
    );

  const grouped = new Map<string, { presentDays: number; absentDays: number }>();
  for (const log of logs) {
    const entry = grouped.get(log.employeeId) ?? { presentDays: 0, absentDays: 0 };
    if (log.status === 'Present') entry.presentDays += 1;
    else entry.absentDays += 1;
    grouped.set(log.employeeId, entry);
  }

  return empList.map((emp) => {
    const counts = grouped.get(emp.employeeId) ?? { presentDays: 0, absentDays: 0 };
    const total = counts.presentDays + counts.absentDays;
    const rate = total > 0 ? Number(((counts.presentDays / total) * 100).toFixed(1)) : 0;
    return {
      ...emp,
      month: filters.month,
      year: filters.year,
      presentDays: counts.presentDays,
      absentDays: counts.absentDays,
      attendanceRate: rate,
    };
  });
}

export async function getYearlyAttendanceReport(filters: {
  year: number;
  search?: string;
  role?: string;
  employeeId?: string;
}) {
  const empConditions = [ne(users.role, ROLES.ADMIN)];
  if (filters.employeeId) empConditions.push(eq(employees.id, filters.employeeId));
  if (filters.role && filters.role !== 'ALL') empConditions.push(eq(users.role, filters.role as Role));
  if (filters.search?.trim()) empConditions.push(ilike(employees.fullName, `%${filters.search.trim()}%`));

  const empList = await db
    .select({
      employeeId: employees.id,
      employeeCode: users.employeeCode,
      employeeName: employees.fullName,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(...empConditions))
    .orderBy(asc(employees.fullName));

  const logs = await db
    .select()
    .from(attendanceLogs)
    .where(sql`EXTRACT(YEAR FROM ${attendanceLogs.workDate}) = ${filters.year}`);

  const grouped = new Map<string, { presentDays: number; absentDays: number }>();
  for (const log of logs) {
    const entry = grouped.get(log.employeeId) ?? { presentDays: 0, absentDays: 0 };
    if (log.status === 'Present') entry.presentDays += 1;
    else entry.absentDays += 1;
    grouped.set(log.employeeId, entry);
  }

  return empList.map((emp) => {
    const counts = grouped.get(emp.employeeId) ?? { presentDays: 0, absentDays: 0 };
    const total = counts.presentDays + counts.absentDays;
    const rate = total > 0 ? Number(((counts.presentDays / total) * 100).toFixed(1)) : 0;
    return {
      ...emp,
      year: filters.year,
      totalPresent: counts.presentDays,
      totalAbsent: counts.absentDays,
      annualRate: rate,
    };
  });
}

export async function getOwnAttendance(employeeId: string, month: number, year: number) {
  const [logs, monthly] = await Promise.all([
    db
      .select()
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, employeeId),
          sql`EXTRACT(MONTH FROM ${attendanceLogs.workDate}) = ${month}`,
          sql`EXTRACT(YEAR FROM ${attendanceLogs.workDate}) = ${year}`
        )
      )
      .orderBy(desc(attendanceLogs.workDate)),
    getMonthlyAttendanceReport({ month, year, employeeId }),
  ]);

  return {
    summary: monthly[0] ?? { presentDays: 0, absentDays: 0, attendanceRate: 0, month, year },
    logs,
  };
}

export async function exportAttendanceCsv(filters: {
  mode: 'daily' | 'monthly' | 'yearly';
  date?: string;
  month?: number;
  year?: number;
}) {
  const now = new Date();
  const month = filters.month ?? now.getMonth() + 1;
  const year = filters.year ?? now.getFullYear();

  if (filters.mode === 'monthly') {
    const rows = await getMonthlyAttendanceReport({ month, year });
    return toCsv(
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
    );
  }

  if (filters.mode === 'yearly') {
    const rows = await getYearlyAttendanceReport({ year });
    return toCsv(
      ['Employee Code', 'Employee Name', 'Role', 'Year', 'Total Present', 'Total Absent', 'Annual Rate %'],
      rows.map((r) => [
        r.employeeCode,
        r.employeeName,
        r.role,
        r.year,
        r.totalPresent,
        r.totalAbsent,
        `${r.annualRate}%`,
      ])
    );
  }

  const targetDate = filters.date ?? now.toISOString().slice(0, 10);
  const daily = await getDailyAttendance({ date: targetDate });
  return toCsv(
    ['Employee Code', 'Employee Name', 'Role', 'Date', 'Office In Time', 'Office Out Time', 'Status'],
    daily.rows.map((r) => [
      r.employeeCode,
      r.employeeName,
      r.role,
      r.workDate,
      r.officeInTime ? formatTime12Hour(r.officeInTime) : '-',
      r.officeOutTime ? formatTime12Hour(r.officeOutTime) : '-',
      r.status ?? 'Unmarked',
    ])
  );
}
