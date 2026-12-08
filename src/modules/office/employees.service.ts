import { and, asc, desc, eq, ilike, ne, or, sql } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES, type Role } from '../../constants/roles';
import { db } from '../../db';
import {
  attendanceLogs,
  employees,
  leaveRequests,
  salaryRecords,
  users,
} from '../../db/schema';
import { BadRequestError, ConflictError, NotFoundError } from '../../utils/errors';
import { parsePaginationQuery, type PaginationQuery } from '../../utils/pagination';
import {
  decryptPasswordForAdminView,
  encryptPasswordForAdminView,
  generateTemporaryPassword,
  hashPassword,
} from '../../utils/password';
import { recordAuditLog } from '../audit-logs/audit.service';
import { logoutAllSessions } from '../auth/auth.service';

async function generateNextEmployeeCode(): Promise<string> {
  const rows = await db
    .select({ employeeCode: users.employeeCode })
    .from(users)
    .where(ilike(users.employeeCode, 'LS-%'));
  let maxNum = 1000;
  for (const r of rows) {
    const parsed = Number.parseInt(r.employeeCode.replace(/^LS-/i, ''), 10);
    if (!Number.isNaN(parsed) && parsed > maxNum) {
      maxNum = parsed;
    }
  }
  return `LS-${maxNum + 1}`;
}

export async function listEmployees(
  filters: { search?: string; role?: string } & PaginationQuery
) {
  const conditions = [ne(users.role, ROLES.ADMIN)];
  if (filters.role && filters.role !== 'ALL') {
    conditions.push(eq(users.role, filters.role as Role));
  }
  if (filters.search?.trim()) {
    const q = `%${filters.search.trim()}%`;
    conditions.push(
      or(
        ilike(employees.fullName, q),
        ilike(users.email, q),
        ilike(users.employeeCode, q),
        ilike(employees.phone, q)
      )!
    );
  }

  const { page, pageSize, hasPagination } = parsePaginationQuery(filters);
  const whereClause = and(...conditions);

  const baseSelect = db
    .select({
      id: employees.id,
      userId: users.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      email: users.email,
      phone: employees.phone,
      gender: employees.gender,
      dob: employees.dob,
      address: employees.address,
      role: users.role,
      joinedDate: employees.joinedDate,
      baseSalary: employees.baseSalary,
      territory: employees.territory,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(whereClause)
    .orderBy(asc(employees.fullName));

  if (!hasPagination) {
    const items = await baseSelect;
    const totalRecords = items.length;
    return {
      items,
      page: 1,
      pageSize,
      totalRecords,
      totalPages: Math.max(1, Math.ceil(totalRecords / pageSize)),
    };
  }

  const [{ count: totalCountRaw }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(whereClause);

  const totalRecords = Number(totalCountRaw ?? 0);
  const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
  const safePage = Math.min(page, totalPages);
  const items = await baseSelect.limit(pageSize).offset((safePage - 1) * pageSize);

  return {
    items,
    page: safePage,
    pageSize,
    totalRecords,
    totalPages,
  };
}

export async function listDevelopersForAssignment() {
  return db
    .select({
      id: employees.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      email: users.email,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(users.role, ROLES.DEVELOPER), eq(users.isActive, true)))
    .orderBy(asc(employees.fullName));
}

export async function listSalesExecutivesDirectory() {
  // Explicitly excludes sensitive HR fields (baseSalary, dob, address)
  return db
    .select({
      id: employees.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      email: users.email,
      phone: employees.phone,
      territory: employees.territory,
      joinedDate: employees.joinedDate,
      isActive: users.isActive,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(users.role, ROLES.SALES_EXECUTIVE))
    .orderBy(asc(employees.fullName));
}

export async function listSalesManagersDirectory() {
  return db
    .select({ id: employees.id, fullName: employees.fullName, isActive: users.isActive })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(and(eq(users.role, ROLES.SALES_MANAGER), eq(users.isActive, true)))
    .orderBy(asc(employees.fullName));
}

export async function createEmployee(
  input: {
    fullName: string;
    gender: string;
    dob?: string | null;
    phone: string;
    address: string;
    email: string;
    password: string;
    role: 'DEVELOPER' | 'SALES_MANAGER' | 'SALES_EXECUTIVE';
    joinedDate: string;
    baseSalary: number;
    territory?: string | null;
  },
  adminUserId: string
) {
  const email = input.email.trim().toLowerCase();
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);

  if (existing) {
    throw new ConflictError(`An account with email ${email} already exists`);
  }

  if (input.baseSalary <= 0) {
    throw new BadRequestError('Base salary is required for non-Admin roles');
  }

  const employeeCode = await generateNextEmployeeCode();
  const passwordHash = await hashPassword(input.password);
  const passwordEncrypted = encryptPasswordForAdminView(input.password);

  const created = await db.transaction(async (tx) => {
    const [newUser] = await tx
      .insert(users)
      .values({
        employeeCode,
        email,
        passwordHash,
        passwordEncrypted,
        role: input.role,
        isActive: true,
      })
      .returning();

    const [newEmp] = await tx
      .insert(employees)
      .values({
        userId: newUser.id,
        fullName: input.fullName.trim(),
        gender: input.gender,
        dob: input.dob ?? null,
        phone: input.phone.trim(),
        address: input.address.trim(),
        joinedDate: input.joinedDate,
        baseSalary: input.baseSalary.toFixed(2),
        territory: input.territory?.trim() ?? null,
      })
      .returning();

    return { user: newUser, employee: newEmp };
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'employee',
    entityId: created.employee.id,
    description: `Created employee ${created.employee.fullName} (${employeeCode}) as ${input.role}`,
    statusLabel: 'Employee Added',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return {
    id: created.employee.id,
    userId: created.user.id,
    employeeCode: created.user.employeeCode,
    fullName: created.employee.fullName,
    email: created.user.email,
    phone: created.employee.phone,
    gender: created.employee.gender,
    dob: created.employee.dob,
    address: created.employee.address,
    role: created.user.role,
    joinedDate: created.employee.joinedDate,
    baseSalary: created.employee.baseSalary,
    territory: created.employee.territory,
    isActive: created.user.isActive,
  };
}

export async function updateEmployee(
  employeeId: string,
  input: {
    fullName?: string;
    gender?: string;
    dob?: string | null;
    phone?: string;
    address?: string;
    role?: 'DEVELOPER' | 'SALES_MANAGER' | 'SALES_EXECUTIVE';
    joinedDate?: string;
    baseSalary?: number;
    territory?: string | null;
    isActive?: boolean;
  },
  adminUserId: string
) {
  const [emp] = await db
    .select({
      id: employees.id,
      userId: employees.userId,
      fullName: employees.fullName,
    })
    .from(employees)
    .where(eq(employees.id, employeeId))
    .limit(1);

  if (!emp) {
    throw new NotFoundError('Employee not found');
  }

  await db.transaction(async (tx) => {
    const empUpdates: Record<string, unknown> = { updatedAt: new Date() };
    if (input.fullName !== undefined) empUpdates.fullName = input.fullName.trim();
    if (input.gender !== undefined) empUpdates.gender = input.gender;
    if (input.dob !== undefined) empUpdates.dob = input.dob;
    if (input.phone !== undefined) empUpdates.phone = input.phone.trim();
    if (input.address !== undefined) empUpdates.address = input.address.trim();
    if (input.joinedDate !== undefined) empUpdates.joinedDate = input.joinedDate;
    if (input.baseSalary !== undefined) empUpdates.baseSalary = input.baseSalary.toFixed(2);
    if (input.territory !== undefined) empUpdates.territory = input.territory ? input.territory.trim() : null;

    await tx.update(employees).set(empUpdates).where(eq(employees.id, employeeId));

    const userUpdates: Record<string, unknown> = { updatedAt: new Date() };
    if (input.role !== undefined) userUpdates.role = input.role;
    if (input.isActive !== undefined) userUpdates.isActive = input.isActive;
    if (Object.keys(userUpdates).length > 1) {
      await tx.update(users).set(userUpdates).where(eq(users.id, emp.userId));
    }
  });

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'employee',
    entityId: employeeId,
    description: `Updated employee record for ${input.fullName ?? emp.fullName}`,
    statusLabel: 'Employee Updated',
  });
  await cache.del(CacheKeys.dashboardAdmin());

  return getEmployeeProfile(employeeId);
}

export async function getEmployeeProfile(
  employeeId: string,
  month?: number,
  year?: number
) {
  const [emp] = await db
    .select({
      id: employees.id,
      userId: users.id,
      employeeCode: users.employeeCode,
      fullName: employees.fullName,
      email: users.email,
      phone: employees.phone,
      gender: employees.gender,
      dob: employees.dob,
      address: employees.address,
      role: users.role,
      joinedDate: employees.joinedDate,
      baseSalary: employees.baseSalary,
      territory: employees.territory,
      isActive: users.isActive,
      mustChangePassword: users.mustChangePassword,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, employeeId))
    .limit(1);

  if (!emp) {
    throw new NotFoundError('Employee not found');
  }

  const now = new Date();
  const targetMonth = month ?? now.getMonth() + 1;
  const targetYear = year ?? now.getFullYear();

  const attConditions = [
    eq(attendanceLogs.employeeId, employeeId),
    sql`EXTRACT(MONTH FROM ${attendanceLogs.workDate}) = ${targetMonth}`,
    sql`EXTRACT(YEAR FROM ${attendanceLogs.workDate}) = ${targetYear}`,
  ];

  const [attendance, leaves, salaries] = await Promise.all([
    db
      .select()
      .from(attendanceLogs)
      .where(and(...attConditions))
      .orderBy(desc(attendanceLogs.workDate)),
    db
      .select()
      .from(leaveRequests)
      .where(eq(leaveRequests.employeeId, employeeId))
      .orderBy(desc(leaveRequests.leaveDate)),
    db
      .select()
      .from(salaryRecords)
      .where(eq(salaryRecords.employeeId, employeeId))
      .orderBy(desc(salaryRecords.year), desc(salaryRecords.month)),
  ]);

  const presentDays = attendance.filter((a) => a.status === 'Present').length;
  const absentDays = attendance.filter((a) => a.status === 'Absent').length;
  const totalDays = presentDays + absentDays;
  const rate = totalDays > 0 ? Number(((presentDays / totalDays) * 100).toFixed(1)) : 0;

  return {
    employee: emp,
    attendanceSummary: { presentDays, absentDays, rate, month: targetMonth, year: targetYear },
    attendance,
    leaves,
    salaries,
  };
}

export async function adminResetEmployeePassword(
  employeeId: string,
  adminUserId: string,
  customTemporaryPassword?: string
) {
  const [emp] = await db
    .select({
      employeeId: employees.id,
      userId: users.id,
      fullName: employees.fullName,
      email: users.email,
      employeeCode: users.employeeCode,
      role: users.role,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  let temporaryPassword: string;
  if (customTemporaryPassword !== undefined) {
    if (customTemporaryPassword.trim().length < 8) {
      throw new BadRequestError('Temporary password must be at least 8 characters');
    }
    temporaryPassword = customTemporaryPassword;
  } else {
    temporaryPassword = generateTemporaryPassword(12);
  }

  const passwordHash = await hashPassword(temporaryPassword);
  const passwordEncrypted = encryptPasswordForAdminView(temporaryPassword);

  await db
    .update(users)
    .set({
      passwordHash,
      passwordEncrypted,
      mustChangePassword: true,
      updatedAt: new Date(),
    })
    .where(eq(users.id, emp.userId));

  // Invalidate all existing sessions immediately
  await logoutAllSessions(emp.userId);

  await recordAuditLog({
    actorId: adminUserId,
    module: 'OFFICE',
    entityType: 'employee',
    entityId: employeeId,
    description: `Reset password for ${emp.fullName} (${emp.employeeCode}) and invalidated active sessions`,
    statusLabel: 'Password Reset',
  });

  // Returned ONCE to Admin, never stored in plaintext in DB
  return {
    employeeId: emp.employeeId,
    fullName: emp.fullName,
    email: emp.email,
    temporaryPassword,
    mustChangePassword: true,
  };
}

export async function getEmployeePasswordVisibility(employeeId: string, adminUserId: string) {
  const [emp] = await db
    .select({
      employeeId: employees.id,
      fullName: employees.fullName,
      employeeCode: users.employeeCode,
      role: users.role,
      passwordEncrypted: users.passwordEncrypted,
    })
    .from(employees)
    .innerJoin(users, eq(users.id, employees.userId))
    .where(eq(employees.id, employeeId))
    .limit(1);

  if (!emp || emp.role === ROLES.ADMIN) {
    throw new NotFoundError('Non-Admin employee not found');
  }

  const decrypted = decryptPasswordForAdminView(emp.passwordEncrypted);
  if (decrypted !== null) {
    await recordAuditLog({
      actorId: adminUserId,
      module: 'OFFICE',
      entityType: 'employee',
      entityId: employeeId,
      description: `Admin viewed password for ${emp.fullName} (${emp.employeeCode})`,
      statusLabel: 'Credential Viewed',
    });

    return {
      employeeId: emp.employeeId,
      available: true,
      password: decrypted,
    };
  }

  // Legacy accounts created prior to AES-256-GCM encryption only have one-way Argon2id hashes
  return {
    employeeId: emp.employeeId,
    available: false,
    message: 'Password set prior to encrypted visibility. Reset once to view.',
  };
}
