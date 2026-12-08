import { eq } from 'drizzle-orm';
import { db, sqlClient } from './index';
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
} from './schema';
import { todayIsoDate } from '../utils/dates';
import { hashPassword } from '../utils/password';

async function ensureUserWithEmployee(params: {
  employeeCode: string;
  email: string;
  password: string;
  role: 'ADMIN' | 'SALES_MANAGER' | 'SALES_EXECUTIVE' | 'DEVELOPER';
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
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Database seeding is disabled in production. Provision production accounts through the approved admin workflow.');
  }
  console.log('Seeding LoopSpring Enterprise Management System...');
  const today = todayIsoDate();
  const now = new Date();
  const currentMonth = now.getMonth() + 1;
  const currentYear = now.getFullYear();

  // 1. Seed 4 Role Accounts + extra team members
  const admin = await ensureUserWithEmployee({
    employeeCode: 'EMP-001',
    email: 'admin@loopspring.in',
    password: 'Admin@1234',
    role: 'ADMIN',
    fullName: 'Vikram Nair',
    gender: 'Male',
    phone: '+91 98450 11220',
    address: 'LoopSpring HQ, Residency Road, Bengaluru',
    joinedDate: '2022-01-10',
    baseSalary: null,
  });

  const salesMgr = await ensureUserWithEmployee({
    employeeCode: 'LS-1018',
    email: 'sales.manager@loopspring.in',
    password: 'Manager@1234',
    role: 'SALES_MANAGER',
    fullName: 'Priya Menon',
    gender: 'Female',
    phone: '+91 98450 77891',
    address: 'Indiranagar 12th Main, Bengaluru',
    joinedDate: '2023-01-09',
    baseSalary: '75000.00',
  });

  const salesExec = await ensureUserWithEmployee({
    employeeCode: 'LS-1055',
    email: 'sales.exec@loopspring.in',
    password: 'Exec@1234',
    role: 'SALES_EXECUTIVE',
    fullName: 'Arjun Kulkarni',
    gender: 'Male',
    phone: '+91 97652 33410',
    address: 'Koramangala 4th Block, Bengaluru',
    joinedDate: '2025-07-22',
    baseSalary: '36000.00',
    territory: 'Indiranagar & JC Road',
  });

  const dev1 = await ensureUserWithEmployee({
    employeeCode: 'LS-1042',
    email: 'developer@loopspring.in',
    password: 'Dev@1234',
    role: 'DEVELOPER',
    fullName: 'Rohan Deshmukh',
    gender: 'Male',
    phone: '+91 98204 11234',
    address: '304 Lotus Residency, HSR Layout, Bengaluru',
    joinedDate: '2024-03-14',
    baseSalary: '68000.00',
  });

  const dev2 = await ensureUserWithEmployee({
    employeeCode: 'LS-1031',
    email: 'ananya.dev@loopspring.in',
    password: 'Dev@1234',
    role: 'DEVELOPER',
    fullName: 'Ananya Krishnan',
    gender: 'Female',
    phone: '+91 99001 54820',
    address: 'Jayanagar 3rd Block, Bengaluru',
    joinedDate: '2023-11-05',
    baseSalary: '72000.00',
  });

  // 2. Attendance & Salary sample records (if none exist)
  const existingAtt = await db.select().from(attendanceLogs).limit(1);
  if (existingAtt.length === 0 && dev1.employeeId && salesMgr.employeeId && salesExec.employeeId) {
    await db.insert(attendanceLogs).values([
      {
        employeeId: dev1.employeeId,
        workDate: today,
        officeInTime: '09:24 AM',
        officeOutTime: '06:32 PM',
        status: 'Present',
        source: 'ADMIN_MANUAL',
        updatedBy: admin.userId,
      },
      {
        employeeId: salesMgr.employeeId,
        workDate: today,
        officeInTime: '09:10 AM',
        officeOutTime: '06:15 PM',
        status: 'Present',
        source: 'ADMIN_MANUAL',
        updatedBy: admin.userId,
      },
      {
        employeeId: salesExec.employeeId,
        workDate: today,
        officeInTime: '09:30 AM',
        officeOutTime: null,
        status: 'Present',
        source: 'ADMIN_MANUAL',
        updatedBy: admin.userId,
      },
    ]);
  }

  const existingSal = await db.select().from(salaryRecords).limit(1);
  if (existingSal.length === 0 && dev1.employeeId && salesExec.employeeId && salesMgr.employeeId) {
    await db.insert(salaryRecords).values([
      {
        employeeId: dev1.employeeId,
        month: currentMonth,
        year: currentYear,
        baseSalary: '68000.00',
        paidAmount: '68000.00',
        currentMonthBalance: '0.00',
        previousBalance: '0.00',
        status: 'Paid',
        updatedBy: admin.userId,
      },
      {
        employeeId: salesExec.employeeId,
        month: currentMonth,
        year: currentYear,
        baseSalary: '36000.00',
        paidAmount: '20000.00',
        currentMonthBalance: '16000.00',
        previousBalance: '4000.00',
        status: 'Partial',
        updatedBy: admin.userId,
      },
      {
        employeeId: salesMgr.employeeId,
        month: currentMonth,
        year: currentYear,
        baseSalary: '75000.00',
        paidAmount: '0.00',
        currentMonthBalance: '75000.00',
        previousBalance: '0.00',
        status: 'Unpaid',
        updatedBy: admin.userId,
      },
    ]);
  }

  // 3. Seed Shops + Assignments + Executive-Added Shops + Quotation
  const existingShops = await db.select().from(shops).limit(1);
  if (existingShops.length === 0 && salesExec.employeeId) {
    const [shop1, shop2, shop3, shop4] = await db
      .insert(shops)
      .values([
        {
          shopName: 'Metro Pharma Distributors',
          projectName: 'Billing & Batch Inventory',
          spokenTo: 'Suresh Hegde',
          contactNumber: '+91 98451 22019',
          address: '42 Residency Road, Bengaluru 560025',
          status: 'On Development',
          followUpRequired: true,
          followUpDate: today,
          lastEnquiredDate: today,
          clientRemark: 'Approved scope; moved to On Hold queue',
          isArchived: false,
          createdBy: salesMgr.userId,
        },
        {
          shopName: 'Kaveri Textiles & Looms',
          projectName: 'POS & GST Billing',
          spokenTo: 'Meena Sundaram',
          contactNumber: '+91 94430 88210',
          address: '19 Chickpet Main Road, Bengaluru',
          status: 'Open',
          followUpRequired: true,
          followUpDate: today,
          lastEnquiredDate: today,
          clientRemark: 'Requested quotation for 4 terminals',
          isArchived: false,
          createdBy: salesMgr.userId,
        },
        {
          shopName: 'Deccan Hardware & Tools',
          projectName: 'Warehouse Barcode Suite',
          spokenTo: 'Farhan Qureshi',
          contactNumber: '+91 98802 45190',
          address: '88 JC Road, Bengaluru',
          status: 'Discussed',
          followUpRequired: false,
          lastEnquiredDate: today,
          clientRemark: 'Demo scheduled next week',
          isArchived: false,
          createdBy: salesMgr.userId,
        },
        {
          shopName: 'Bharath Cold Storage',
          projectName: 'IoT Temperature Monitor',
          spokenTo: 'Ramesh Gowda',
          contactNumber: '+91 97310 66341',
          address: 'Yeshwanthpur Industrial Suburb, Bengaluru',
          status: 'Completed',
          followUpRequired: false,
          lastEnquiredDate: today,
          clientRemark: 'Delivered and signed off by client',
          isArchived: true,
          archivedAt: new Date(),
          createdBy: salesMgr.userId,
        },
      ])
      .returning();

    await db.insert(shopStatusHistory).values([
      {
        shopId: shop1.id,
        fromStatus: null,
        toStatus: 'On Development',
        remark: 'Approved scope',
        changedBy: salesMgr.userId,
      },
      {
        shopId: shop2.id,
        fromStatus: null,
        toStatus: 'Open',
        remark: 'Requested quotation for 4 terminals',
        changedBy: salesMgr.userId,
      },
    ]);

    await db.insert(dailyAssignments).values([
      {
        shopId: shop2.id,
        executiveId: salesExec.employeeId,
        assignedBy: salesMgr.userId,
        assignedDate: today,
        originalAssignedDate: today,
        status: 'Pending',
        isCarriedOver: false,
      },
      {
        shopId: shop3.id,
        executiveId: salesExec.employeeId,
        assignedBy: salesMgr.userId,
        assignedDate: today,
        originalAssignedDate: today,
        status: 'Carried Over',
        isCarriedOver: true,
      },
    ]);

    await db.insert(executiveAddedShops).values({
      shopName: 'Lakshmi Surgical Depot',
      projectName: 'Medical Billing & Stock',
      spokenTo: 'Dr. Kavitha',
      contactNumber: '+91 98452 11890',
      address: '12 Malleswaram 8th Cross, Bengaluru',
      initialRemark: 'Interested in expiry alert tracking',
      addedBy: salesExec.employeeId,
      addedDate: today,
      reviewStatus: 'Pending',
    });

    await db.insert(quotations).values({
      quotationNumber: `QT-${currentYear}-001`,
      shopId: shop2.id,
      clientName: 'Kaveri Textiles & Looms',
      clientContact: 'Meena Sundaram • +91 94430 88210',
      projectDescription:
        'Custom POS & Billing Suite across 4 retail terminals, including barcode inventory sync and daily closing reports.',
      quotedAmount: '145000.00',
      workingDays: 25,
      validityDays: 15,
      issuedDate: today,
      validUntil: new Date(Date.now() + 15 * 86400000).toISOString().slice(0, 10),
      createdBy: salesMgr.userId,
    });

    // 4. Seed Projects (On Hold from shop1 + On Development + Completed)
    if (dev1.employeeId && dev2.employeeId) {
      await db.insert(projects).values({
        name: shop1.projectName,
        clientName: shop1.shopName,
        description: 'Prefilled from Sales • Approved scope; batch expiry & billing',
        source: 'SALES_MANAGER',
        sourceShopId: shop1.id,
        status: 'On Hold',
        createdBy: admin.userId,
      });

      const [activeProj] = await db
        .insert(projects)
        .values({
          name: 'Apex Logistics ERP',
          clientName: 'Apex Freight Pvt Ltd',
          description: 'Warehouse inventory tracking and fleet dispatch portal.',
          source: 'ADMIN',
          status: 'On Development',
          startDate: today,
          estimatedEndDate: '2027-01-20',
          createdBy: admin.userId,
        })
        .returning();

      await db.insert(projectDevelopers).values([
        { projectId: activeProj.id, employeeId: dev1.employeeId, assignedBy: admin.userId },
        { projectId: activeProj.id, employeeId: dev2.employeeId, assignedBy: admin.userId },
      ]);

      await db.insert(projectTasks).values([
        {
          projectId: activeProj.id,
          section: 'Frontend',
          title: 'Filter Table',
          description: 'Interactive fleet dispatch filter table.',
          status: 'In Process',
          assignedTo: dev2.employeeId,
          assignedAt: new Date(),
          createdBy: admin.userId,
        },
        {
          projectId: activeProj.id,
          section: 'Backend',
          title: 'JWT Middleware',
          description: 'Elysia token validation & RBAC guards.',
          status: 'Completed',
          assignedTo: dev1.employeeId,
          assignedAt: new Date(),
          completedBy: dev1.employeeId,
          completedAt: new Date(),
          createdBy: admin.userId,
        },
        {
          projectId: activeProj.id,
          section: 'Backend',
          title: 'Warehouse Schema',
          description: 'PostgreSQL tables & indexes for stock.',
          status: 'In Process',
          assignedTo: dev1.employeeId,
          assignedAt: new Date(),
          createdBy: admin.userId,
        },
        {
          projectId: activeProj.id,
          section: 'Testing',
          title: 'Role E2E Suite',
          description: 'Verify RBAC routes across 4 roles.',
          status: 'Public',
          createdBy: admin.userId,
        },
      ]);

      await db.insert(projects).values({
        name: 'IoT Temperature Monitor',
        clientName: shop4.shopName,
        description: 'Cold storage telemetry and threshold alert portal.',
        source: 'SALES_MANAGER',
        sourceShopId: shop4.id,
        status: 'Completed',
        startDate: '2026-09-02',
        estimatedEndDate: '2026-11-14',
        completedAt: new Date(),
        createdBy: admin.userId,
      });
    }

    await db.insert(activityLogs).values([
      {
        actorId: salesMgr.userId,
        module: 'SALES',
        entityType: 'shop',
        entityId: shop1.id,
        description: 'Marked Shop "Metro Pharma Distributors" as On Development',
        statusLabel: 'On Hold Created',
      },
      {
        actorId: dev1.userId,
        module: 'PROJECTS',
        entityType: 'project',
        entityId: 'seed',
        description: 'Completed Backend task "JWT Middleware"',
        statusLabel: 'Completed',
      },
    ]);
  }

  console.log('Seed completed successfully.');
  console.log('Test Credentials:');
  console.log('  ADMIN           -> admin@loopspring.in / Admin@1234');
  console.log('  SALES_MANAGER   -> sales.manager@loopspring.in / Manager@1234');
  console.log('  SALES_EXECUTIVE -> sales.exec@loopspring.in / Exec@1234');
  console.log('  DEVELOPER       -> developer@loopspring.in / Dev@1234');
}

seed()
  .catch((err) => {
    console.error('Seed failed:', err);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sqlClient.end({ timeout: 5 });
  });
