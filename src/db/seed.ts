import { eq } from "drizzle-orm";
import { db, sqlClient } from "./index";
import {
  activityLogs,
  attendanceLogs,
  dailyAssignments,
  employees,
  executiveAddedShops,
  leaveRequests,
  projectDevelopers,
  projects,
  projectTasks,
  quotations,
  salaryRecords,
  shops,
  shopStatusHistory,
  users,
} from "./schema";
import { todayIsoDate } from "../utils/dates";
import { hashPassword } from "../utils/password";

async function ensureUserWithEmployee(params: {
  employeeCode: string;
  email: string;
  password: string;
  role: "ADMIN" | "SALES_MANAGER" | "SALES_EXECUTIVE" | "DEVELOPER";
  fullName: string;
  gender: string;
  phone: string;
  address: string;
  joinedDate: string;
  baseSalary: string | null;
  territory?: string | null;
}) {
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, params.email))
    .limit(1);

  if (existing) {
    const [emp] = await db
      .select()
      .from(employees)
      .where(eq(employees.userId, existing.id))
      .limit(1);
    return { userId: existing.id, employeeId: emp?.id ?? null };
  }

  const passwordHash = await hashPassword(params.password);
  const [user] = await db
    .insert(users)
    .values({
      employeeCode: params.employeeCode,
      email: params.email,
      passwordHash,
      role: params.role,
      isActive: true,
    })
    .returning();

  const [emp] = await db
    .insert(employees)
    .values({
      userId: user.id,
      fullName: params.fullName,
      gender: params.gender,
      phone: params.phone,
      address: params.address,
      joinedDate: params.joinedDate,
      baseSalary: params.baseSalary,
      territory: params.territory ?? null,
    })
    .returning();

  return { userId: user.id, employeeId: emp.id };
}

async function seed() {
  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Database seeding is disabled in production. Provision production accounts through the approved admin workflow.",
    );
  }
  console.log("Seeding LoopSpring Enterprise Management System...");
  const today = todayIsoDate();
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  // 1. Seed 4 Role Accounts + extra team members
  const admin = await ensureUserWithEmployee({
    employeeCode: "EMP-001",
    email: "admin@loopspring.in",
    password: "Admin@1234",
    role: "ADMIN",
    fullName: "Abijith",
    gender: "Male",
    phone: "+91 8438264512",
    address: "",
    joinedDate: "",
    baseSalary: null,
  });
}

seed()
  .catch((err) => {
    console.error("Seed failed:", err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end({ timeout: 5 });
  });
