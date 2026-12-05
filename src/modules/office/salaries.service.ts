import { and, asc, desc, eq, ilike, ne } from 'drizzle-orm';
import { ROLES } from '../../constants/roles';
import type { SalaryStatus } from '../../constants/statuses';
import { db } from '../../db';
import {
  employees,
  salaryPayments,
  salaryPreviousBalanceTransactions,
  salaryRecords,
  users,
} from '../../db/schema';
import { todayIsoDate } from '../../utils/dates';
import { BadRequestError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

function computeSalaryStatus(baseSalary: number, paidAmount: number): SalaryStatus {
  if (paidAmount <= 0) return 'Unpaid';
  if (paidAmount >= baseSalary) return 'Paid';
  return 'Partial';
}

function getPreviousMonthPeriod(year: number, month: number): { year: number; month: number } {
  if (month <= 1) {
    return { year: year - 1, month: 12 };
  }
  return { year, month: month - 1 };
}

/**
 * Carries forward each employee's previous month closing balance
 * (`previousBalance + currentMonthBalance`) into the target month's
 * `previousBalance` exactly once (`carryForwardApplied = true`).
 * Keeps `previousBalance` and `currentMonthBalance` strictly separate
 * and preserves both positive and negative balances.
 */
export async function ensureMonthlyCarryForward(params: {
  year: number;
  month: number;
  actorUserId?: string;
  employeeId?: string;
}) {
  if (params.month < 1 || params.month > 12 || params.year < 2000 || params.year > 2100) {
    throw new BadRequestError('Invalid salary month or year');
  }

  const prevPeriod = getPreviousMonthPeriod(params.year, params.month);
  const [curYearStr, curMonthStr] = todayIsoDate().split('-');
  const isCurrentBusinessMonth =
    params.year === Number(curYearStr) && params.month === Number(curMonthStr);

  return db.transaction(async (tx) => {
    let resolvedActorId = params.actorUserId;
    if (!resolvedActorId) {
      const [adminUser] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, ROLES.ADMIN))
        .limit(1);
      resolvedActorId = adminUser?.id;
    }

    if (!resolvedActorId) {
      return { appliedCount: 0 };
    }

    const empConditions = [ne(users.role, ROLES.ADMIN)];
    if (params.employeeId) {
      empConditions.push(eq(employees.id, params.employeeId));
    }

    const empList = await tx
      .select({
        employeeId: employees.id,
        baseSalary: employees.baseSalary,
      })
      .from(employees)
      .innerJoin(users, eq(users.id, employees.userId))
      .where(and(...empConditions));

    const prevRecords = await tx
      .select()
      .from(salaryRecords)
      .where(
        and(eq(salaryRecords.month, prevPeriod.month), eq(salaryRecords.year, prevPeriod.year))
      );

    const existingRecords = await tx
      .select()
      .from(salaryRecords)
      .where(and(eq(salaryRecords.month, params.month), eq(salaryRecords.year, params.year)));

    const prevByEmp = new Map(prevRecords.map((r) => [r.employeeId, r]));
    const existingByEmp = new Map(existingRecords.map((r) => [r.employeeId, r]));

    let appliedCount = 0;

    for (const emp of empList) {
      const prevRec = prevByEmp.get(emp.employeeId);
      const existing = existingByEmp.get(emp.employeeId);

      if (existing?.carryForwardApplied) {
        continue;
      }

      const prevClosingBalance = prevRec
        ? Number((Number(prevRec.previousBalance) + Number(prevRec.currentMonthBalance)).toFixed(2))
        : 0;

      if (existing) {
        // Apply carry-forward once if pre-existing row has not been carried forward yet
        const updatedPreviousBalance =
          Number(existing.previousBalance) === 0 ? prevClosingBalance : Number(existing.previousBalance);

        await tx
          .update(salaryRecords)
          .set({
            previousOpeningBalance: updatedPreviousBalance.toFixed(2),
            previousPaidAmount: '0.00',
            previousBalance: updatedPreviousBalance.toFixed(2),
            carryForwardApplied: true,
            updatedAt: new Date(),
          })
          .where(and(eq(salaryRecords.id, existing.id), eq(salaryRecords.carryForwardApplied, false)));

        appliedCount += 1;
        continue;
      }

      if (!prevRec && !isCurrentBusinessMonth) {
        continue;
      }

      const base = Number(emp.baseSalary ?? 0);
      await tx
        .insert(salaryRecords)
        .values({
          employeeId: emp.employeeId,
          month: params.month,
          year: params.year,
          baseSalary: base.toFixed(2),
          paidAmount: '0.00',
          currentMonthBalance: base.toFixed(2),
          previousOpeningBalance: prevClosingBalance.toFixed(2),
          previousPaidAmount: '0.00',
          previousBalance: prevClosingBalance.toFixed(2),
          carryForwardApplied: true,
          status: computeSalaryStatus(base, 0),
          updatedBy: resolvedActorId,
        })
        .onConflictDoNothing({
          target: [salaryRecords.employeeId, salaryRecords.month, salaryRecords.year],
        });

      appliedCount += 1;
    }

    return { appliedCount };
  });
}

export async function listSalaries(filters: {
  month: number;
  year: number;
  status?: string;
  search?: string;
  employeeId?: string;
  actorUserId?: string;
}) {
  await ensureMonthlyCarryForward({
    year: filters.year,
    month: filters.month,
    actorUserId: filters.actorUserId,
    employeeId: filters.employeeId,
  });

  const empConditions = [ne(users.role, ROLES.ADMIN)];
  if (filters.employeeId) empConditions.push(eq(employees.id, filters.employeeId));
  if (filters.search?.trim()) empConditions.push(ilike(employees.fullName, `%${filters.search.trim()}%`));

  const empList = await db
    .select({
      employeeId: employees.id,
      employeeCode: users.employeeCode,
      employeeName: employees.fullName,
      role: users.role,
      baseSalary: employees.baseSalary,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(...empConditions))
    .orderBy(asc(employees.fullName));

  const existingRecords = await db
    .select()
    .from(salaryRecords)
    .where(and(eq(salaryRecords.month, filters.month), eq(salaryRecords.year, filters.year)));

  const recordByEmp = new Map(existingRecords.map((r) => [r.employeeId, r]));

  let rows = empList.map((emp) => {
    const rec = recordByEmp.get(emp.employeeId);
    const base = Number(rec?.baseSalary ?? emp.baseSalary ?? 0);
    const paid = Number(rec?.paidAmount ?? 0);
    const currentMonthBalance = rec
      ? Number(rec.currentMonthBalance)
      : Number((base - paid).toFixed(2));
    const previousBalance = Number(rec?.previousBalance ?? 0);
    const previousPaidAmount = Number(rec?.previousPaidAmount ?? 0);
    const rawOpening = Number(rec?.previousOpeningBalance ?? 0);
    const previousOpeningBalance =
      rawOpening === 0 && previousPaidAmount === 0 ? previousBalance : rawOpening;
    const status: SalaryStatus = (rec?.status as SalaryStatus) ?? computeSalaryStatus(base, paid);

    return {
      id: rec?.id ?? null,
      employeeId: emp.employeeId,
      employeeCode: emp.employeeCode,
      employeeName: emp.employeeName,
      role: emp.role,
      month: filters.month,
      year: filters.year,
      baseSalary: base,
      paidAmount: paid,
      currentMonthBalance,
      previousOpeningBalance,
      previousPaidAmount,
      previousBalance,
      carryForwardApplied: Boolean(rec?.carryForwardApplied ?? false),
      canEditCurrent: true,
      canEditPrevious: true,
      status,
    };
  });

  if (filters.status && filters.status !== 'ALL') {
    rows = rows.filter((r) => r.status === filters.status);
  }

  const summary = {
    totalEmployees: rows.length,
    paid: rows.filter((r) => r.status === 'Paid').length,
    unpaid: rows.filter((r) => r.status === 'Unpaid').length,
    partial: rows.filter((r) => r.status === 'Partial').length,
  };

  return { summary, rows };
}

export async function getOwnSalaryHistory(employeeId: string) {
  const [curYearStr, curMonthStr] = todayIsoDate().split('-');
  await ensureMonthlyCarryForward({
    year: Number(curYearStr),
    month: Number(curMonthStr),
    employeeId,
  });

  return db
    .select()
    .from(salaryRecords)
    .where(eq(salaryRecords.employeeId, employeeId))
    .orderBy(desc(salaryRecords.year), desc(salaryRecords.month));
}

export async function upsertEmployeeSalaryRecord(
  params: {
    employeeId: string;
    month: number;
    year: number;
    paidAmount?: number;
    previousBalance?: number;
    status?: SalaryStatus;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      baseSalary: employees.baseSalary,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const base = Number(emp.baseSalary ?? 0);

  await ensureMonthlyCarryForward({
    year: params.year,
    month: params.month,
    actorUserId: adminUserId,
    employeeId: params.employeeId,
  });

  const [existing] = await db
    .select()
    .from(salaryRecords)
    .where(
      and(
        eq(salaryRecords.employeeId, params.employeeId),
        eq(salaryRecords.month, params.month),
        eq(salaryRecords.year, params.year)
      )
    )
    .limit(1);

  if (existing && params.paidAmount !== undefined && Number(existing.currentMonthBalance) <= 0) {
    throw new BadRequestError('Current month unpaid balance is zero; editing is locked');
  }
  if (
    existing &&
    params.previousBalance !== undefined &&
    Number(existing.previousBalance) <= 0 &&
    params.previousBalance !== Number(existing.previousBalance)
  ) {
    throw new BadRequestError('Previous month balance is zero; editing is locked');
  }

  let nextPaid = existing ? Number(existing.paidAmount) : 0;
  if (params.paidAmount !== undefined) {
    nextPaid = params.paidAmount;
  } else if (params.status === 'Paid') {
    nextPaid = base;
  } else if (params.status === 'Unpaid') {
    nextPaid = 0;
  }

  if (nextPaid < 0) {
    throw new BadRequestError('Paid amount must be >= 0');
  }

  // Current month balance & Previous balance kept strictly separate; preserve positive & negative balances
  const nextCurrentBalance = Number((base - nextPaid).toFixed(2));
  const nextPreviousBalance =
    params.previousBalance !== undefined
      ? params.previousBalance
      : Number(existing?.previousBalance ?? 0);
  const nextPreviousOpening =
    params.previousBalance !== undefined
      ? Number((params.previousBalance + Number(existing?.previousPaidAmount ?? 0)).toFixed(2))
      : Number(existing?.previousOpeningBalance ?? nextPreviousBalance);
  const nextStatus = params.status ?? computeSalaryStatus(base, nextPaid);

  let saved;
  if (existing) {
    const [updated] = await db
      .update(salaryRecords)
      .set({
        baseSalary: base.toFixed(2),
        paidAmount: nextPaid.toFixed(2),
        currentMonthBalance: nextCurrentBalance.toFixed(2),
        previousOpeningBalance: nextPreviousOpening.toFixed(2),
        previousBalance: nextPreviousBalance.toFixed(2),
        carryForwardApplied: true,
        status: nextStatus,
        updatedBy: adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(salaryRecords.id, existing.id))
      .returning();
    saved = updated;
  } else {
    const [inserted] = await db
      .insert(salaryRecords)
      .values({
        employeeId: params.employeeId,
        month: params.month,
        year: params.year,
        baseSalary: base.toFixed(2),
        paidAmount: nextPaid.toFixed(2),
        currentMonthBalance: nextCurrentBalance.toFixed(2),
        previousOpeningBalance: nextPreviousOpening.toFixed(2),
        previousPaidAmount: '0.00',
        previousBalance: nextPreviousBalance.toFixed(2),
        carryForwardApplied: true,
        status: nextStatus,
        updatedBy: adminUserId,
      })
      .returning();
    saved = inserted;
  }

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'salary',
    entityId: saved.id,
    description: `Updated salary record for ${emp.fullName} (${params.month}/${params.year}) — ${nextStatus}`,
    statusLabel: nextStatus,
  });

  return saved;
}

export async function recordSalaryPayment(
  params: {
    employeeId: string;
    month: number;
    year: number;
    amount: number;
    note?: string;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      baseSalary: employees.baseSalary,
    })
    .from(employees)
    .where(eq(employees.id, params.employeeId))
    .limit(1);

  if (!emp) {
    throw new NotFoundError('Employee not found');
  }

  const base = Number(emp.baseSalary ?? 0);
  await ensureMonthlyCarryForward({
    year: params.year,
    month: params.month,
    actorUserId: adminUserId,
    employeeId: params.employeeId,
  });

  const updated = await db.transaction(async (tx) => {
    let [record] = await tx
      .select()
      .from(salaryRecords)
      .where(
        and(
          eq(salaryRecords.employeeId, params.employeeId),
          eq(salaryRecords.month, params.month),
          eq(salaryRecords.year, params.year)
        )
      )
      .limit(1);

    if (!record) {
      const [created] = await tx
        .insert(salaryRecords)
        .values({
          employeeId: params.employeeId,
          month: params.month,
          year: params.year,
          baseSalary: base.toFixed(2),
          paidAmount: '0.00',
          currentMonthBalance: base.toFixed(2),
          previousBalance: '0.00',
          carryForwardApplied: true,
          status: 'Unpaid',
          updatedBy: adminUserId,
        })
        .returning();
      record = created;
    }

    const prevPaid = Number(record.paidAmount);
    const prevUnpaid = Number(record.currentMonthBalance);
    if (prevUnpaid <= 0) {
      throw new BadRequestError('Current month unpaid balance is zero; editing is locked');
    }

    const newPaid = prevPaid + params.amount;
    if (newPaid > base) {
      throw new BadRequestError(`Additional payment cannot exceed unpaid current month balance (${prevUnpaid})`);
    }
    const newCurrentBal = Number((base - newPaid).toFixed(2));
    const newStatus = computeSalaryStatus(base, newPaid);

    const [savedRecord] = await tx
      .update(salaryRecords)
      .set({
        paidAmount: newPaid.toFixed(2),
        currentMonthBalance: newCurrentBal.toFixed(2),
        status: newStatus,
        updatedBy: adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(salaryRecords.id, record.id))
      .returning();

    await tx.insert(salaryPayments).values({
      salaryRecordId: savedRecord.id,
      actionType: 'ADD',
      previousAmount: prevPaid.toFixed(2),
      amount: params.amount.toFixed(2),
      updatedAmount: newPaid.toFixed(2),
      note: params.note?.trim() ?? '',
      recordedBy: adminUserId,
    });

    return savedRecord;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'salary',
    entityId: updated.id,
    description: `Recorded ₹${params.amount} salary payment for ${emp.fullName} (${params.month}/${params.year})`,
    statusLabel: updated.status,
  });

  return updated;
}

export async function adjustCurrentMonthSalary(
  params: {
    employeeId: string;
    month: number;
    year: number;
    action: 'ADD' | 'DEDUCTION';
    amount: number;
    note?: string;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      baseSalary: employees.baseSalary,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const base = Number(emp.baseSalary ?? 0);
  await ensureMonthlyCarryForward({
    year: params.year,
    month: params.month,
    actorUserId: adminUserId,
    employeeId: params.employeeId,
  });

  const saved = await db.transaction(async (tx) => {
    let [record] = await tx
      .select()
      .from(salaryRecords)
      .where(
        and(
          eq(salaryRecords.employeeId, params.employeeId),
          eq(salaryRecords.month, params.month),
          eq(salaryRecords.year, params.year)
        )
      )
      .limit(1);

    if (!record) {
      const [created] = await tx
        .insert(salaryRecords)
        .values({
          employeeId: params.employeeId,
          month: params.month,
          year: params.year,
          baseSalary: base.toFixed(2),
          paidAmount: '0.00',
          currentMonthBalance: base.toFixed(2),
          previousOpeningBalance: '0.00',
          previousPaidAmount: '0.00',
          previousBalance: '0.00',
          carryForwardApplied: true,
          status: 'Unpaid',
          updatedBy: adminUserId,
        })
        .returning();
      record = created;
    }

    const currentPaid = Number(record.paidAmount);
    const currentUnpaid = Number((base - currentPaid).toFixed(2));

    let newPaid = currentPaid;
    let changedAmount = 0;

    if (params.action === 'DEDUCTION') {
      if (currentPaid <= 0) {
        throw new BadRequestError('Current month paid amount is zero; deduction not applicable');
      }
      if (params.amount <= 0 || params.amount > currentPaid) {
        throw new BadRequestError(
          `Deduction amount must be between 0.01 and already paid amount (${currentPaid})`,
          [
            {
              field: 'amount',
              message: `Deduction amount cannot exceed already paid amount (${currentPaid})`,
            },
          ]
        );
      }
      changedAmount = Number(params.amount.toFixed(2));
      newPaid = Number((currentPaid - changedAmount).toFixed(2));
    } else {
      if (currentUnpaid <= 0) {
        throw new BadRequestError('Current month unpaid balance is zero; cannot add further payment');
      }
      if (params.amount <= 0) {
        throw new BadRequestError('Additional payment amount must be greater than 0');
      }
      if (currentPaid + params.amount > base) {
        throw new BadRequestError(
          `Paid amount cannot exceed basic salary (${base}). Maximum additional payment is ${currentUnpaid}.`
        );
      }
      changedAmount = Number(params.amount.toFixed(2));
      newPaid = Number((currentPaid + params.amount).toFixed(2));
    }

    const newUnpaid = Number((base - newPaid).toFixed(2));
    const newStatus = computeSalaryStatus(base, newPaid);

    const [updated] = await tx
      .update(salaryRecords)
      .set({
        baseSalary: base.toFixed(2),
        paidAmount: newPaid.toFixed(2),
        currentMonthBalance: newUnpaid.toFixed(2),
        status: newStatus,
        updatedBy: adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(salaryRecords.id, record.id))
      .returning();

    await tx.insert(salaryPayments).values({
      salaryRecordId: updated.id,
      actionType: params.action,
      previousAmount: currentPaid.toFixed(2),
      amount: changedAmount.toFixed(2),
      updatedAmount: newPaid.toFixed(2),
      note: params.note?.trim() ?? '',
      recordedBy: adminUserId,
    });

    return updated;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'salary',
    entityId: saved.id,
    description: `${params.action === 'DEDUCTION' ? 'Revised paid amount' : 'Added payment'} for ${emp.fullName} (${params.month}/${params.year})`,
    statusLabel: saved.status,
  });

  return saved;
}

export async function adjustPreviousMonthBalance(
  params: {
    employeeId: string;
    month: number;
    year: number;
    action: 'ADD' | 'DEDUCTION';
    amount: number;
    note?: string;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({
      id: employees.id,
      fullName: employees.fullName,
      baseSalary: employees.baseSalary,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, params.employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const base = Number(emp.baseSalary ?? 0);
  await ensureMonthlyCarryForward({
    year: params.year,
    month: params.month,
    actorUserId: adminUserId,
    employeeId: params.employeeId,
  });

  const saved = await db.transaction(async (tx) => {
    let [record] = await tx
      .select()
      .from(salaryRecords)
      .where(
        and(
          eq(salaryRecords.employeeId, params.employeeId),
          eq(salaryRecords.month, params.month),
          eq(salaryRecords.year, params.year)
        )
      )
      .limit(1);

    if (!record) {
      const [created] = await tx
        .insert(salaryRecords)
        .values({
          employeeId: params.employeeId,
          month: params.month,
          year: params.year,
          baseSalary: base.toFixed(2),
          paidAmount: '0.00',
          currentMonthBalance: base.toFixed(2),
          previousOpeningBalance: '0.00',
          previousPaidAmount: '0.00',
          previousBalance: '0.00',
          carryForwardApplied: true,
          status: 'Unpaid',
          updatedBy: adminUserId,
        })
        .returning();
      record = created;
    }

    const prevRemaining = Number(record.previousBalance);
    const prevAdjusted = Number(record.previousPaidAmount);
    const rawOpening = Number(record.previousOpeningBalance);
    const opening =
      rawOpening === 0 && prevAdjusted === 0 ? prevRemaining : rawOpening;

    let newAdjusted = prevAdjusted;
    let changedAmount = 0;

    if (params.action === 'DEDUCTION') {
      if (opening <= 0) {
        throw new BadRequestError('Previous month opening balance is zero; deduction not applicable');
      }
      if (params.amount < 0 || params.amount > opening || params.amount === prevAdjusted) {
        throw new BadRequestError(
          `Revised adjusted amount must be between 0 and ${opening}, and differ from current adjusted amount (${prevAdjusted})`
        );
      }
      newAdjusted = Number(params.amount.toFixed(2));
      changedAmount = Number(Math.abs(newAdjusted - prevAdjusted).toFixed(2));
    } else {
      if (prevRemaining <= 0) {
        throw new BadRequestError('Remaining previous month balance is zero; additional payment not applicable');
      }
      if (params.amount <= 0) {
        throw new BadRequestError('Additional adjustment amount must be greater than 0');
      }
      if (params.amount > prevRemaining) {
        throw new BadRequestError(
          `Adjustment cannot exceed remaining previous month balance (${prevRemaining})`
        );
      }
      changedAmount = Number(params.amount.toFixed(2));
      newAdjusted = Number((prevAdjusted + params.amount).toFixed(2));
    }

    const newRemaining = Number((opening - newAdjusted).toFixed(2));

    const [updated] = await tx
      .update(salaryRecords)
      .set({
        previousOpeningBalance: opening.toFixed(2),
        previousPaidAmount: newAdjusted.toFixed(2),
        previousBalance: newRemaining.toFixed(2),
        updatedBy: adminUserId,
        updatedAt: new Date(),
      })
      .where(eq(salaryRecords.id, record.id))
      .returning();

    await tx.insert(salaryPreviousBalanceTransactions).values({
      salaryRecordId: updated.id,
      actionType: params.action,
      previousBalance: prevRemaining.toFixed(2),
      previousAdjustedAmount: prevAdjusted.toFixed(2),
      adjustmentAmount: changedAmount.toFixed(2),
      updatedAdjustedAmount: newAdjusted.toFixed(2),
      updatedBalance: newRemaining.toFixed(2),
      note: params.note?.trim() ?? '',
      recordedBy: adminUserId,
    });

    return updated;
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'salary',
    entityId: saved.id,
    description: `${params.action === 'DEDUCTION' ? 'Revised adjusted' : 'Added payment for'} previous balance of ${emp.fullName} (${params.month}/${params.year})`,
    statusLabel: saved.status,
  });

  return saved;
}

export async function listSalaryPayments(salaryRecordId: string) {
  return db
    .select({
      id: salaryPayments.id,
      salaryRecordId: salaryPayments.salaryRecordId,
      actionType: salaryPayments.actionType,
      previousAmount: salaryPayments.previousAmount,
      amount: salaryPayments.amount,
      updatedAmount: salaryPayments.updatedAmount,
      note: salaryPayments.note,
      recordedAt: salaryPayments.recordedAt,
      updatedByEmail: users.email,
      updatedByName: employees.fullName,
    })
    .from(salaryPayments)
    .innerJoin(users, eq(users.id, salaryPayments.recordedBy))
    .leftJoin(employees, eq(employees.userId, users.id))
    .where(eq(salaryPayments.salaryRecordId, salaryRecordId))
    .orderBy(desc(salaryPayments.recordedAt));
}

export async function listPreviousBalanceTransactions(salaryRecordId: string) {
  return db
    .select({
      id: salaryPreviousBalanceTransactions.id,
      salaryRecordId: salaryPreviousBalanceTransactions.salaryRecordId,
      actionType: salaryPreviousBalanceTransactions.actionType,
      previousBalance: salaryPreviousBalanceTransactions.previousBalance,
      previousAdjustedAmount: salaryPreviousBalanceTransactions.previousAdjustedAmount,
      adjustmentAmount: salaryPreviousBalanceTransactions.adjustmentAmount,
      updatedAdjustedAmount: salaryPreviousBalanceTransactions.updatedAdjustedAmount,
      updatedBalance: salaryPreviousBalanceTransactions.updatedBalance,
      note: salaryPreviousBalanceTransactions.note,
      recordedAt: salaryPreviousBalanceTransactions.recordedAt,
      updatedByEmail: users.email,
      updatedByName: employees.fullName,
    })
    .from(salaryPreviousBalanceTransactions)
    .innerJoin(users, eq(users.id, salaryPreviousBalanceTransactions.recordedBy))
    .leftJoin(employees, eq(employees.userId, users.id))
    .where(eq(salaryPreviousBalanceTransactions.salaryRecordId, salaryRecordId))
    .orderBy(desc(salaryPreviousBalanceTransactions.recordedAt));
}
