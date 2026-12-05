import { and, eq } from 'drizzle-orm';
import { db } from '../db';
import { attendanceLogs, leaveRequests } from '../db/schema';
import { todayIsoDate } from '../utils/dates';
import { runDailyAssignmentRollover } from '../modules/sales/assignments.service';
import { ensureMonthlyCarryForward } from '../modules/office/salaries.service';

export async function runDailyMaintenanceJobs() {
  const today = todayIsoDate();
  const [yearStr, monthStr] = today.split('-');
  const salaryCarryForward = await ensureMonthlyCarryForward({
    year: Number(yearStr),
    month: Number(monthStr),
  });

  // 1. Carry over unvisited sales assignments to today
  const rollover = await runDailyAssignmentRollover(today);

  // 2. Ensure all ACTIVE leaves for today are synced as Absent in attendance_logs
  const activeTodayLeaves = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.leaveDate, today), eq(leaveRequests.status, 'ACTIVE')));

  let leavesSynced = 0;
  for (const leave of activeTodayLeaves) {
    const [existing] = await db
      .select({ id: attendanceLogs.id })
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, leave.employeeId),
          eq(attendanceLogs.workDate, today)
        )
      )
      .limit(1);

    if (!existing) {
      await db.insert(attendanceLogs).values({
        employeeId: leave.employeeId,
        workDate: today,
        officeInTime: null,
        officeOutTime: null,
        status: 'Absent',
        source: 'LEAVE_SYNC',
        updatedBy: leave.createdBy,
      });
      leavesSynced += 1;
    }
  }

  return { carriedOver: rollover.carriedOver, leavesSynced, salaryCarryForward: salaryCarryForward.appliedCount };
}

export function startScheduledJobs(): ReturnType<typeof setInterval> {
  // Run once shortly after startup, then hourly check for day rollover
  runDailyMaintenanceJobs().catch((err) => {
    console.warn('[DailyJobs] Initial run skipped/failed:', err instanceof Error ? err.message : err);
  });

  return setInterval(() => {
    runDailyMaintenanceJobs().catch((err) => {
      console.warn('[DailyJobs] Scheduled run failed:', err instanceof Error ? err.message : err);
    });
  }, 60 * 60 * 1000);
}
