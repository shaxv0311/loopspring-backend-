import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { and, eq, inArray } from 'drizzle-orm';
import { createApp } from '../app';
import { ROLES } from '../constants/roles';
import { db } from '../db';
import {
  activityLogs,
  attendanceLogs,
  dailyAssignments,
  employees,
  executiveAddedShops,
  projectDevelopers,
  projects,
  projectTasks,
  projectTransactions,
  quotations,
  salaryRecords,
  sessions,
  shops,
  users,
} from '../db/schema';
import { runDailyAssignmentRollover } from '../modules/sales/assignments.service';
import { generateQuotationPdf } from '../modules/sales/quotations.service';
import { addDaysIsoDate, todayIsoDate, yesterdayIsoDate } from '../utils/dates';
import { signAccessToken } from '../utils/jwt';
import { hashPassword } from '../utils/password';

describe('LoopSpring 10 Improvements — Live DB & RBAC Integration Tests', () => {
  const app = createApp();
  const suffix = Date.now().toString(36);

  let adminUserId = '';
  let adminToken = '';

  let dev1UserId = '';
  let dev1EmpId = '';
  let dev1Token = '';

  let dev2UserId = '';
  let dev2EmpId = '';
  let dev2Token = '';

  let devOutUserId = '';
  let devOutEmpId = '';
  let devOutToken = '';

  let exec1UserId = '';
  let exec1EmpId = '';

  let exec2UserId = '';
  let exec2EmpId = '';

  let testShopId = '';
  let testProjectId = '';
  let testQuotationId = '';
  let testAttendanceLogId = '';
  const extraShopIds: string[] = [];
  const extraProjectIds: string[] = [];
  const extraExecShopIds: string[] = [];

  async function jsonBody<T = any>(res: Response): Promise<T> {
    return (await res.json()) as T;
  }

  async function createSessionToken(userId: string, role: (typeof ROLES)[keyof typeof ROLES], employeeId: string | null, email: string) {
    const [session] = await db
      .insert(sessions)
      .values({
        userId,
        refreshTokenHash: `test-hash-${userId}-${Date.now()}`,
        expiresAt: new Date(Date.now() + 3600 * 1000),
      })
      .returning();

    return signAccessToken({
      sub: userId,
      sessionId: session.id,
      role,
      employeeId,
      email,
    });
  }

  beforeAll(async () => {
    const pwHash = await hashPassword('TestPass#123');

    const [existingAdmin] = await db
      .select()
      .from(users)
      .where(eq(users.role, ROLES.ADMIN))
      .limit(1);

    if (!existingAdmin) {
      throw new Error('Seeded ADMIN user required in PostgreSQL for integration tests');
    }
    adminUserId = existingAdmin.id;
    adminToken = await createSessionToken(existingAdmin.id, ROLES.ADMIN, null, existingAdmin.email);

    const createTestWorker = async (
      codePrefix: string,
      role: (typeof ROLES)[keyof typeof ROLES],
      fullName: string
    ) => {
      const email = `${codePrefix.toLowerCase()}.${suffix}@loopspring.test`;
      const [u] = await db
        .insert(users)
        .values({
          employeeCode: `${codePrefix}-${suffix}`.slice(0, 32),
          email,
          passwordHash: pwHash,
          role,
          isActive: true,
        })
        .returning();
      const [emp] = await db
        .insert(employees)
        .values({
          userId: u.id,
          fullName,
          phone: '9000000000',
          address: 'Test Address',
          joinedDate: todayIsoDate(),
          baseSalary: '20000.00',
        })
        .returning();
      const token = await createSessionToken(u.id, role, emp.id, email);
      return { userId: u.id, empId: emp.id, token };
    };

    const d1 = await createTestWorker('TD1', ROLES.DEVELOPER, `Test Dev One ${suffix}`);
    dev1UserId = d1.userId;
    dev1EmpId = d1.empId;
    dev1Token = d1.token;

    const d2 = await createTestWorker('TD2', ROLES.DEVELOPER, `Test Dev Two ${suffix}`);
    dev2UserId = d2.userId;
    dev2EmpId = d2.empId;
    dev2Token = d2.token;

    const dOut = await createTestWorker('TDO', ROLES.DEVELOPER, `Test Dev Out ${suffix}`);
    devOutUserId = dOut.userId;
    devOutEmpId = dOut.empId;
    devOutToken = dOut.token;

    const e1 = await createTestWorker('TE1', ROLES.SALES_EXECUTIVE, `Test Exec One ${suffix}`);
    exec1UserId = e1.userId;
    exec1EmpId = e1.empId;

    const e2 = await createTestWorker('TE2', ROLES.SALES_EXECUTIVE, `Test Exec Two ${suffix}`);
    exec2UserId = e2.userId;
    exec2EmpId = e2.empId;

    const [shop] = await db
      .insert(shops)
      .values({
        shopName: `Test Shop ${suffix}`,
        projectName: `POS ${suffix}`,
        spokenTo: 'Owner',
        contactNumber: '9876543210',
        address: 'Calicut',
        status: 'Open',
        createdBy: adminUserId,
      })
      .returning();
    testShopId = shop.id;

    const [proj] = await db
      .insert(projects)
      .values({
        name: `Test Project ${suffix}`,
        clientName: `Test Client ${suffix}`,
        description: 'Integration test project',
        status: 'On Development',
        startDate: todayIsoDate(),
        estimatedEndDate: addDaysIsoDate(todayIsoDate(), 14),
        createdBy: adminUserId,
      })
      .returning();
    testProjectId = proj.id;

    await db.insert(projectDevelopers).values([
      { projectId: testProjectId, employeeId: dev1EmpId, assignedBy: adminUserId },
      { projectId: testProjectId, employeeId: dev2EmpId, assignedBy: adminUserId },
    ]);
  });

  afterAll(async () => {
    if (testQuotationId) {
      await db.delete(quotations).where(eq(quotations.id, testQuotationId));
    }
    const allShopIds = [testShopId, ...extraShopIds].filter(Boolean);
    const allProjectIds = [testProjectId, ...extraProjectIds].filter(Boolean);
    if (extraExecShopIds.length > 0) {
      await db.delete(executiveAddedShops).where(inArray(executiveAddedShops.id, extraExecShopIds));
    }
    if (allProjectIds.length > 0) {
      await db.delete(projectTransactions).where(inArray(projectTransactions.projectId, allProjectIds));
      await db.delete(activityLogs).where(inArray(activityLogs.entityId, allProjectIds));
      await db.delete(projects).where(inArray(projects.id, allProjectIds));
    }
    if (allShopIds.length > 0) {
      await db.delete(activityLogs).where(inArray(activityLogs.entityId, allShopIds));
      await db.delete(shops).where(inArray(shops.id, allShopIds));
    }
    const tempEmpIds = [dev1EmpId, dev2EmpId, devOutEmpId, exec1EmpId, exec2EmpId].filter(Boolean);
    if (tempEmpIds.length > 0) {
      await db.delete(attendanceLogs).where(inArray(attendanceLogs.employeeId, tempEmpIds));
      await db.delete(salaryRecords).where(inArray(salaryRecords.employeeId, tempEmpIds));
      await db.delete(dailyAssignments).where(inArray(dailyAssignments.executiveId, tempEmpIds));
      await db.delete(activityLogs).where(inArray(activityLogs.entityId, tempEmpIds));
    }
    if (testProjectId) {
      await db.delete(activityLogs).where(eq(activityLogs.entityId, testProjectId));
    }
    if (testAttendanceLogId) {
      await db.delete(activityLogs).where(eq(activityLogs.entityId, testAttendanceLogId));
    }
    const tempUserIds = [dev1UserId, dev2UserId, devOutUserId, exec1UserId, exec2UserId].filter(Boolean);
    if (tempUserIds.length > 0) {
      await db.delete(activityLogs).where(inArray(activityLogs.actorId, tempUserIds));
      await db.delete(sessions).where(inArray(sessions.userId, tempUserIds));
      await db.delete(users).where(inArray(users.id, tempUserIds));
    }
  });

  it('carries forward previous month closing balance (positive and negative) once without duplication', async () => {
    // Month 1 (2098-01): base 20000, paid 5000, prev 1000 -> currBal 15000, closing 16000
    const putM1 = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev1EmpId}/2098/1`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ paidAmount: 5000, previousBalance: 1000 }),
      })
    );
    expect(putM1.status).toBe(200);

    // Open Month 2 (2098-02) twice -> previousBalance must equal 16000, not doubled on 2nd open
    const getM2First = await app.handle(
      new Request('http://localhost/api/office/salaries?month=2&year=2098', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(getM2First.status).toBe(200);
    const dataM2First = await jsonBody(getM2First);
    const rowFirst = dataM2First.rows.find((r: { employeeId: string }) => r.employeeId === dev1EmpId);
    expect(rowFirst.previousBalance).toBe(16000);
    expect(rowFirst.currentMonthBalance).toBe(20000);

    const getM2Second = await app.handle(
      new Request('http://localhost/api/office/salaries?month=2&year=2098', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const dataM2Second = await jsonBody(getM2Second);
    const rowSecond = dataM2Second.rows.find((r: { employeeId: string }) => r.employeeId === dev1EmpId);
    expect(rowSecond.previousBalance).toBe(16000);
    expect(rowSecond.currentMonthBalance).toBe(20000);

    // Negative closing balance: base 20000, paid 40000, prev 16000 -> currBal -20000, closing -4000
    const putM2Overpay = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev1EmpId}/2098/2`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ paidAmount: 40000 }),
      })
    );
    expect(putM2Overpay.status).toBe(200);
    const savedM2 = await jsonBody(putM2Overpay);
    expect(Number(savedM2.currentMonthBalance)).toBe(-20000);

    const getM3 = await app.handle(
      new Request('http://localhost/api/office/salaries?month=3&year=2098', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(getM3.status).toBe(200);
    const dataM3 = await jsonBody(getM3);
    const rowM3 = dataM3.rows.find((r: { employeeId: string }) => r.employeeId === dev1EmpId);
    expect(rowM3.previousBalance).toBe(-4000);
    expect(rowM3.currentMonthBalance).toBe(20000);

    // Developer cannot view Admin salary endpoint
    const devBlocked = await app.handle(
      new Request('http://localhost/api/office/salaries?month=3&year=2098', {
        headers: { authorization: `Bearer ${dev1Token}` },
      })
    );
    expect(devBlocked.status).toBe(403);
  });

  it('persists quotation items without GST and generates downloadable PDF', async () => {
    const res = await app.handle(
      new Request('http://localhost/api/sales/quotations', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          clientName: 'Acme Traders',
          clientContact: '+91 9876543210',
          projectDescription: 'POS + Billing Setup',
          quotedAmount: 0,
          workingDays: 10,
          items: [
            { description: 'Core POS License', quantity: 2, unitPrice: 12000 },
            { description: 'Onsite Training', quantity: 1, unitPrice: 3500 },
          ],
        }),
      })
    );
    expect(res.status).toBe(200);
    const created = await jsonBody(res);
    testQuotationId = created.id;
    expect(Number(created.quotedAmount)).toBe(27500);
    expect(created.validityDays).toBe(15);
    expect(Array.isArray(created.items)).toBe(true);
    expect(created.items.length).toBe(2);

    const pdf = await generateQuotationPdf(created.id);
    expect(pdf.bytes.length).toBeGreaterThan(500);
  });

  it('enforces date rules, executive isolation, and non-duplicating carry-over in Daily Assignments', async () => {
    const today = todayIsoDate();
    const yesterday = yesterdayIsoDate();

    // Past date assignment rejected with 400
    const pastAssign = await app.handle(
      new Request('http://localhost/api/sales/assignments/sync', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          executiveId: exec1EmpId,
          assignedDate: yesterday,
          shopIds: [testShopId],
        }),
      })
    );
    expect(pastAssign.status).toBe(400);

    // Seed yesterday unvisited assignment for exec1 and run rollover to today
    await db.insert(dailyAssignments).values({
      shopId: testShopId,
      executiveId: exec1EmpId,
      assignedBy: adminUserId,
      assignedDate: yesterday,
      originalAssignedDate: yesterday,
      status: 'Pending',
      isCarriedOver: false,
      rolledOver: false,
    });

    const firstRollover = await runDailyAssignmentRollover(today);
    expect(firstRollover.carriedOver).toBeGreaterThanOrEqual(1);

    const exec1Res = await app.handle(
      new Request(`http://localhost/api/sales/assignments?date=${today}&executiveId=${exec1EmpId}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const exec1Data = await jsonBody(exec1Res);
    expect(exec1Data.items.length).toBe(1);
    expect(exec1Data.items[0].isCarriedOver).toBe(true);
    expect(exec1Data.items[0].originalAssignedDate).toBe(yesterday);

    // Executive 2 has 0 assignments
    const exec2Res = await app.handle(
      new Request(`http://localhost/api/sales/assignments?date=${today}&executiveId=${exec2EmpId}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const exec2Data = await jsonBody(exec2Res);
    expect(exec2Data.items.length).toBe(0);

    // Unchecking carried-over shop via sync removes today's assignment and refresh does not resurrect it
    const syncUncheck = await app.handle(
      new Request('http://localhost/api/sales/assignments/sync', {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          executiveId: exec1EmpId,
          assignedDate: today,
          shopIds: [],
        }),
      })
    );
    expect(syncUncheck.status).toBe(200);

    await runDailyAssignmentRollover(today);
    const afterRefreshRes = await app.handle(
      new Request(`http://localhost/api/sales/assignments?date=${today}&executiveId=${exec1EmpId}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const afterRefreshData = await jsonBody(afterRefreshRes);
    expect(afterRefreshData.items.length).toBe(0);
  });

  it('supports task editing/deletion by Admin, public visibility, atomic concurrent booking (409), and outsider protection (403)', async () => {
    // 1. Admin creates Unassigned (Public) task
    const createRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          section: 'Backend',
          title: 'Build Webhook Handler',
          description: 'Handle incoming payment events',
          priority: 'High',
          dueDate: addDaysIsoDate(todayIsoDate(), 4),
          assignedTo: null,
        }),
      })
    );
    expect(createRes.status).toBe(200);
    const task = await jsonBody(createRes);
    expect(task.status).toBe('Public');
    expect(task.assignedTo).toBeNull();
    expect(task.priority).toBe('High');

    // 2. Developer cannot edit or delete task (403)
    const devEdit = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${dev1Token}`,
        },
        body: JSON.stringify({ title: 'Hacked' }),
      })
    );
    expect(devEdit.status).toBe(403);

    const devDelete = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${dev1Token}` },
      })
    );
    expect(devDelete.status).toBe(403);

    // 3. Admin edits task
    const adminEdit = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ title: 'Build Stripe Webhook Handler', priority: 'Medium' }),
      })
    );
    expect(adminEdit.status).toBe(200);
    const edited = await jsonBody(adminEdit);
    expect(edited.title).toBe('Build Stripe Webhook Handler');
    expect(edited.priority).toBe('Medium');

    // Unclaimed public task cannot have workflow status changed before booking/assignment
    const blockedStatusOnPublic = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'In Process' }),
      })
    );
    expect(blockedStatusOnPublic.status).toBe(400);

    // 4. Both assigned developers see Public task in project details; outsider gets 403
    const [d1Proj, dOutProj] = await Promise.all([
      app.handle(
        new Request(`http://localhost/api/projects/${testProjectId}`, {
          headers: { authorization: `Bearer ${dev1Token}` },
        })
      ),
      app.handle(
        new Request(`http://localhost/api/projects/${testProjectId}`, {
          headers: { authorization: `Bearer ${devOutToken}` },
        })
      ),
    ]);
    expect(d1Proj.status).toBe(200);
    expect(dOutProj.status).toBe(403);

    // Outsider cannot book task
    const outsiderBook = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}/book`, {
        method: 'POST',
        headers: { authorization: `Bearer ${devOutToken}` },
      })
    );
    expect(outsiderBook.status).toBe(403);

    // 5. Concurrent booking race: dev1 and dev2 click Book Task simultaneously
    const [r1, r2] = await Promise.all([
      app.handle(
        new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}/book`, {
          method: 'POST',
          headers: { authorization: `Bearer ${dev1Token}` },
        })
      ),
      app.handle(
        new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}/book`, {
          method: 'POST',
          headers: { authorization: `Bearer ${dev2Token}` },
        })
      ),
    ]);

    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 409]);

    const loserRes = r1.status === 409 ? r1 : r2;
    const loserBody = await jsonBody(loserRes);
    expect(loserBody.error.message).toBe('This task has already been booked by another developer.');

    // Both developers see who booked it
    const dev2ViewAfterBook = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}`, {
        headers: { authorization: `Bearer ${dev2Token}` },
      })
    );
    const dev2ViewJson = await jsonBody(dev2ViewAfterBook);
    const bookedRow = dev2ViewJson.tasks.find((t: { id: string }) => t.id === task.id);
    expect(bookedRow.status).toBe('In Process');
    expect(bookedRow.assignedToName).toContain('Test Dev');

    // 6. Admin deletes task; project remains On Development
    const delRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${task.id}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(delRes.status).toBe(200);

    const [remainingProj] = await db
      .select()
      .from(projects)
      .where(and(eq(projects.id, testProjectId), eq(projects.status, 'On Development')));
    expect(remainingProj).toBeDefined();
  });

  it('implements current-month Deduction/Add, previous-balance separate ledger, zero-balance lock, and employee password reset security', async () => {
    // Prepare dev2EmpId with Basic Salary = 15000 for exact spec verification
    await db
      .update(employees)
      .set({ baseSalary: '15000.00' })
      .where(eq(employees.id, dev2EmpId));

    // Seed month (2099-01) with Previous Opening = 5000, Paid = 10000
    const initRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ paidAmount: 10000, previousBalance: 5000 }),
      })
    );
    expect(initRes.status).toBe(200);
    const initRec = await jsonBody(initRes);

    // 1. Current month Deduction example: paid 10000 -> revised 5000 -> new unpaid 10000
    const dedRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'DEDUCTION', amount: 5000, note: 'Advance reversal' }),
      })
    );
    expect(dedRes.status).toBe(200);
    const dedRec = await jsonBody(dedRes);
    expect(Number(dedRec.paidAmount)).toBe(5000);
    expect(Number(dedRec.currentMonthBalance)).toBe(10000);

    // 2. Current month Add exceeding basic salary (5000 + 12000 > 15000) blocked with 400
    const overAddRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 12000 }),
      })
    );
    expect(overAddRes.status).toBe(400);

    // 3. Current month Add 5000 (to 10000), then Add 5000 (to 15000 -> unpaid = 0)
    const add1 = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 5000, note: 'Mid-month payout' }),
      })
    );
    expect(add1.status).toBe(200);

    const add2 = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 5000, note: 'Final payout' }),
      })
    );
    expect(add2.status).toBe(200);
    const fullyPaidRec = await jsonBody(add2);
    expect(Number(fullyPaidRec.paidAmount)).toBe(15000);
    expect(Number(fullyPaidRec.currentMonthBalance)).toBe(0);

    // Once unpaid = 0: ADD is blocked (prevents exceeding baseSalary/negative unpaid), whereas DEDUCTION is allowed to revise Paid down
    const blockedOverpayCurrentRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 100 }),
      })
    );
    expect(blockedOverpayCurrentRes.status).toBe(400);

    const deductWhenFullyPaid = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'DEDUCTION', amount: 5000, note: 'Subtract 5000 from 15000' }),
      })
    );
    expect(deductWhenFullyPaid.status).toBe(200);
    const revPaidRec = await jsonBody(deductWhenFullyPaid);
    expect(Number(revPaidRec.paidAmount)).toBe(10000);
    expect(Number(revPaidRec.currentMonthBalance)).toBe(5000);

    // Exact spec check: Already Paid ₹10,000 -> Deduction ₹1,000 -> Updated Paid ₹9,000
    const deduct1k = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-current`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'DEDUCTION', amount: 1000, note: 'Deduction calculation fix' }),
      })
    );
    expect(deduct1k.status).toBe(200);
    const recAfter1k = await jsonBody(deduct1k);
    expect(Number(recAfter1k.paidAmount)).toBe(9000);
    expect(Number(recAfter1k.currentMonthBalance)).toBe(6000);

    // Transaction history preserved (5 immutable rows)
    const curHistRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/records/${initRec.id}/payments`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const curHist = await jsonBody(curHistRes);
    expect(curHist.items.length).toBe(5);

    // 4. Previous month balance Add 1000 -> adjusted 1000, remaining 4000; then Deduction (revise to 2000) -> remaining 3000
    const prevAdd1 = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-previous`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 1000, note: 'Partial prev settlement' }),
      })
    );
    expect(prevAdd1.status).toBe(200);
    const p1Rec = await jsonBody(prevAdd1);
    expect(Number(p1Rec.previousPaidAmount)).toBe(1000);
    expect(Number(p1Rec.previousBalance)).toBe(4000);

    const prevDed1 = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-previous`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'DEDUCTION', amount: 2000, note: 'Revised prev adjusted' }),
      })
    );
    expect(prevDed1.status).toBe(200);
    const p2Rec = await jsonBody(prevDed1);
    expect(Number(p2Rec.previousPaidAmount)).toBe(2000);
    expect(Number(p2Rec.previousBalance)).toBe(3000);

    // Separate previous-balance ledger has 2 rows (and current-month payments ledger stays untouched at 3 rows)
    const prevHistRes = await app.handle(
      new Request(
        `http://localhost/api/office/salaries/records/${initRec.id}/previous-transactions`,
        { headers: { authorization: `Bearer ${adminToken}` } }
      )
    );
    const prevHist = await jsonBody(prevHistRes);
    expect(prevHist.items.length).toBe(2);

    // Settle remaining 3000 -> previousBalance = 0 -> ADD is blocked (prevents negative balance), while DEDUCTION can still revise
    const prevSettle = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-previous`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 3000 }),
      })
    );
    expect(prevSettle.status).toBe(200);

    const lockedPrevRes = await app.handle(
      new Request(`http://localhost/api/office/salaries/${dev2EmpId}/2099/1/adjust-previous`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'ADD', amount: 100 }),
      })
    );
    expect(lockedPrevRes.status).toBe(400);

    // Also test setting a custom temporary password via Admin reset-password
    const customResetRes = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev2EmpId}/reset-password`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ temporaryPassword: 'CustomTemp#99' }),
      })
    );
    expect(customResetRes.status).toBe(200);
    const customResetBody = await jsonBody(customResetRes);
    expect(customResetBody.temporaryPassword).toBe('CustomTemp#99');
    expect(customResetBody.mustChangePassword).toBe(true);

    // 5. Employee Password Status & Admin Reset Security (#7)
    const empListRes = await app.handle(
      new Request('http://localhost/api/office/employees', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(empListRes.status).toBe(200);
    const empListData = await jsonBody(empListRes);
    const firstEmp = empListData.items[0];
    expect(typeof firstEmp.mustChangePassword).toBe('boolean');
    expect(firstEmp.passwordHash).toBeUndefined();
    expect(firstEmp.passwordEncrypted).toBeUndefined();
    expect(firstEmp.password).toBeUndefined();

    // Non-admin & unauthenticated blocked from password-visibility (401 / 403); legacy pre-AES account returns available: false
    const unauthVis = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev1EmpId}/password-visibility`)
    );
    expect(unauthVis.status).toBe(401);

    const devVisBlocked = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev1EmpId}/password-visibility`, {
        headers: { authorization: `Bearer ${dev1Token}` },
      })
    );
    expect(devVisBlocked.status).toBe(403);

    const legacyVisRes = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev1EmpId}/password-visibility`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(legacyVisRes.status).toBe(200);
    const legacyVisBody = await jsonBody(legacyVisRes);
    expect(legacyVisBody.available).toBe(false);
    expect(legacyVisBody.password).toBeUndefined();
    expect(legacyVisBody.passwordHash).toBeUndefined();

    // Legacy user without passwordEncrypted continues logging in normally via Argon2id
    const legacyLoginRes = await app.handle(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `td1.${suffix}@loopspring.test`,
          password: 'TestPass#123',
        }),
      })
    );
    expect(legacyLoginRes.status).toBe(200);

    // Custom reset on dev2 encrypted with AES-256-GCM -> Admin eye reveal returns actual password 'CustomTemp#99'
    const dev2VisBeforeChange = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev2EmpId}/password-visibility`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(dev2VisBeforeChange.status).toBe(200);
    const dev2Vis1 = await jsonBody(dev2VisBeforeChange);
    expect(dev2Vis1.available).toBe(true);
    expect(dev2Vis1.password).toBe('CustomTemp#99');

    // Verify stored ciphertext in DB is encrypted (not plaintext) and employee can log in & change password
    const [dev2DbRow] = await db
      .select({ passwordEncrypted: users.passwordEncrypted })
      .from(users)
      .where(eq(users.id, dev2UserId));
    expect(dev2DbRow.passwordEncrypted).toBeTruthy();
    expect(dev2DbRow.passwordEncrypted).not.toContain('CustomTemp#99');

    const dev2LoginRes = await app.handle(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: `td2.${suffix}@loopspring.test`,
          password: 'CustomTemp#99',
        }),
      })
    );
    expect(dev2LoginRes.status).toBe(200);
    const dev2LoginBody = await jsonBody(dev2LoginRes);

    const dev2ChangeRes = await app.handle(
      new Request('http://localhost/api/auth/force-change-password', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${dev2LoginBody.accessToken}`,
        },
        body: JSON.stringify({
          currentPassword: 'CustomTemp#99',
          newPassword: 'Dev2NewPass#88',
        }),
      })
    );
    expect(dev2ChangeRes.status).toBe(200);

    const dev2VisAfterChange = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev2EmpId}/password-visibility`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(dev2VisAfterChange.status).toBe(200);
    const dev2Vis2 = await jsonBody(dev2VisAfterChange);
    expect(dev2Vis2.available).toBe(true);
    expect(dev2Vis2.password).toBe('Dev2NewPass#88');

    // Non-admin blocked from password reset (403)
    const devResetBlocked = await app.handle(
      new Request(`http://localhost/api/office/employees/${devOutEmpId}/reset-password`, {
        method: 'POST',
        headers: { authorization: `Bearer ${dev1Token}` },
      })
    );
    expect(devResetBlocked.status).toBe(403);

    // Admin resets devOut password -> returns temp password once & revokes devOutToken session
    const adminResetRes = await app.handle(
      new Request(`http://localhost/api/office/employees/${devOutEmpId}/reset-password`, {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(adminResetRes.status).toBe(200);
    const resetBody = await jsonBody(adminResetRes);
    expect(typeof resetBody.temporaryPassword).toBe('string');
    expect(resetBody.temporaryPassword.length).toBe(12);
    expect(resetBody.mustChangePassword).toBe(true);

    // Revoked session is immediately rejected (401)
    const oldSessionRes = await app.handle(
      new Request('http://localhost/api/projects', {
        headers: { authorization: `Bearer ${devOutToken}` },
      })
    );
    expect(oldSessionRes.status).toBe(401);
  }, 15_000);

  it('returns structured fieldErrors on validation failure and accepts null dob/territory on employee update', async () => {
    const badLogin = await app.handle(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: '' }),
      })
    );
    expect(badLogin.status).toBe(400);
    const badBody = await jsonBody(badLogin);
    expect(badBody.error?.code).toBe('VALIDATION_ERROR');
    expect(badBody.error?.message).not.toBe('Request validation failed');
    expect(badBody.error?.fieldErrors).toBeDefined();
    expect(Object.keys(badBody.error.fieldErrors).length).toBeGreaterThan(0);

    const nullPatch = await app.handle(
      new Request(`http://localhost/api/office/employees/${dev1EmpId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ dob: null, territory: null, fullName: `Dev One Updated ${suffix}` }),
      })
    );
    expect(nullPatch.status).toBe(200);
    const updatedEmp = await jsonBody(nullPatch);
    expect(updatedEmp.employee?.dob).toBeNull();
    expect(updatedEmp.employee?.territory).toBeNull();
  });

  it('supports manual attendance times without auto-fill, out>in validation, Absent clearing, and Admin removal with audit', async () => {
    const testDate = '2097-05-14';

    // 1. Present with empty times does NOT auto-fill default 09:30/18:30
    const presentBlankRes = await app.handle(
      new Request('http://localhost/api/office/attendance', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          employeeId: dev1EmpId,
          workDate: testDate,
          status: 'Present',
          officeInTime: null,
          officeOutTime: null,
        }),
      })
    );
    expect(presentBlankRes.status).toBe(200);
    const blankRow = await jsonBody(presentBlankRes);
    expect(blankRow.officeInTime).toBeNull();
    expect(blankRow.officeOutTime).toBeNull();

    // 2. Invalid officeOutTime <= officeInTime returns 400 with fieldErrors.officeOutTime
    const invalidTimeRes = await app.handle(
      new Request('http://localhost/api/office/attendance', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          employeeId: dev1EmpId,
          workDate: testDate,
          status: 'Present',
          officeInTime: '18:00',
          officeOutTime: '09:30',
        }),
      })
    );
    expect(invalidTimeRes.status).toBe(400);
    const invalidTimeBody = await jsonBody(invalidTimeRes);
    expect(invalidTimeBody.error?.fieldErrors?.officeOutTime).toBeDefined();

    // 3. Valid times saved & Absent clears them
    const validTimeRes = await app.handle(
      new Request('http://localhost/api/office/attendance', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          employeeId: dev1EmpId,
          workDate: testDate,
          status: 'Present',
          officeInTime: '10:15',
          officeOutTime: '19:00',
        }),
      })
    );
    expect(validTimeRes.status).toBe(200);
    const validRow = await jsonBody(validTimeRes);
    expect(validRow.officeInTime).toBe('10:15');
    expect(validRow.officeOutTime).toBe('19:00');

    // 3b. Submitting 12-hour AM/PM strings normalizes storage consistently and CSV export renders 12-hour AM/PM
    const amPmSaveRes = await app.handle(
      new Request('http://localhost/api/office/attendance', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          employeeId: dev1EmpId,
          workDate: testDate,
          status: 'Present',
          officeInTime: '09:30 AM',
          officeOutTime: '06:30 PM',
        }),
      })
    );
    expect(amPmSaveRes.status).toBe(200);
    const amPmSavedRow = await jsonBody(amPmSaveRes);
    expect(amPmSavedRow.officeInTime).toBe('09:30');
    expect(amPmSavedRow.officeOutTime).toBe('18:30');

    const csvExportRes = await app.handle(
      new Request(`http://localhost/api/office/attendance/export?mode=daily&date=${testDate}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(csvExportRes.status).toBe(200);
    const csvText = await csvExportRes.text();
    expect(csvText).toContain('09:30 AM');
    expect(csvText).toContain('06:30 PM');

    const absentRes = await app.handle(
      new Request('http://localhost/api/office/attendance', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          employeeId: dev1EmpId,
          workDate: testDate,
          status: 'Absent',
        }),
      })
    );
    expect(absentRes.status).toBe(200);
    const absentRow = await jsonBody(absentRes);
    testAttendanceLogId = absentRow.id;
    expect(absentRow.officeInTime).toBeNull();
    expect(absentRow.officeOutTime).toBeNull();

    // 4. Non-admin blocked from deleting attendance (403)
    const devRemoveBlocked = await app.handle(
      new Request(`http://localhost/api/office/attendance/${dev1EmpId}/${testDate}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${dev1Token}` },
      })
    );
    expect(devRemoveBlocked.status).toBe(403);

    // 5. Admin removes attendance -> clears row, updates monthly report, records audit log
    const removeRes = await app.handle(
      new Request(
        `http://localhost/api/office/attendance/${dev1EmpId}/${testDate}?reason=Wrong%20entry`,
        {
          method: 'DELETE',
          headers: { authorization: `Bearer ${adminToken}` },
        }
      )
    );
    expect(removeRes.status).toBe(200);
    const removeBody = await jsonBody(removeRes);
    expect(removeBody.removed).toBe(true);
    expect(removeBody.previousStatus).toBe('Absent');

    const dailyAfter = await app.handle(
      new Request(`http://localhost/api/office/attendance/daily?date=${testDate}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const dailyJson = await jsonBody(dailyAfter);
    const empDaily = dailyJson.rows.find((r: { employeeId: string }) => r.employeeId === dev1EmpId);
    expect(empDaily.status).toBeNull();
    expect(empDaily.officeInTime).toBeNull();

    const monthlyAfter = await app.handle(
      new Request('http://localhost/api/office/attendance/monthly?month=5&year=2097', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const monthlyJson = await jsonBody(monthlyAfter);
    const empMonthly = monthlyJson.items.find((r: { employeeId: string }) => r.employeeId === dev1EmpId);
    expect(empMonthly.presentDays).toBe(0);
    expect(empMonthly.absentDays).toBe(0);

    const audits = await db
      .select()
      .from(activityLogs)
      .where(
        and(
          eq(activityLogs.entityId, testAttendanceLogId),
          eq(activityLogs.entityType, 'attendance'),
          eq(activityLogs.statusLabel, 'Removed')
        )
      );
    expect(audits.length).toBe(1);
  });

  it('manages project team members cleanly and unassigns In Process tasks back to Public on removal', async () => {
    // Re-issue active devOut session since earlier test reset devOut password
    const freshDevOutToken = await createSessionToken(
      devOutUserId,
      ROLES.DEVELOPER,
      devOutEmpId,
      `devout-${suffix}@loopspring.test`
    );

    // 1. Add devOut to testProject via PUT /projects/:id/developers
    const syncRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/developers`, {
        method: 'PUT',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ developerIds: [dev1EmpId, dev2EmpId, devOutEmpId, devOutEmpId] }),
      })
    );
    expect(syncRes.status).toBe(200);
    const syncData = await jsonBody(syncRes);
    expect(syncData.totalMembers).toBe(3);

    // 2. Assign an In Process task and a Completed task to devOut, plus a Public task
    const tInProcRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'DevOut Active Work',
          section: 'Testing',
          priority: 'Medium',
          assignedTo: devOutEmpId,
        }),
      })
    );
    expect(tInProcRes.status).toBe(200);
    const tInProc = await jsonBody(tInProcRes);

    const tDoneRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'DevOut Done Work',
          section: 'Testing',
          priority: 'Low',
          assignedTo: devOutEmpId,
        }),
      })
    );
    expect(tDoneRes.status).toBe(200);
    const tDone = await jsonBody(tDoneRes);

    await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${tDone.id}/status`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'Completed' }),
      })
    );

    const tPubRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          title: 'Team Only Public Task',
          section: 'Designing',
          priority: 'High',
          assignedTo: null,
        }),
      })
    );
    expect(tPubRes.status).toBe(200);
    const tPub = await jsonBody(tPubRes);

    // 3. Remove devOut via DELETE /projects/:id/developers/:employeeId
    const removeMemberRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/developers/${devOutEmpId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(removeMemberRes.status).toBe(200);
    const remData = await jsonBody(removeMemberRes);
    expect(remData.removed).toBe(true);

    // 4. Removed developer loses project access (403) and Public booking (403)
    const lostView = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}`, {
        headers: { authorization: `Bearer ${freshDevOutToken}` },
      })
    );
    expect(lostView.status).toBe(403);

    const lostBook = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}/tasks/${tPub.id}/book`, {
        method: 'POST',
        headers: { authorization: `Bearer ${freshDevOutToken}` },
      })
    );
    expect(lostBook.status).toBe(403);

    // 5. In Process task returned to Public; Completed task history preserved
    const projRes = await app.handle(
      new Request(`http://localhost/api/projects/${testProjectId}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const projJson = await jsonBody(projRes);
    const inProcAfter = projJson.tasks.find((t: { id: string }) => t.id === tInProc.id);
    const doneAfter = projJson.tasks.find((t: { id: string }) => t.id === tDone.id);
    expect(inProcAfter.assignedTo).toBeNull();
    expect(inProcAfter.status).toBe('Public');
    expect(doneAfter.assignedTo).toBe(devOutEmpId);
    expect(doneAfter.status).toBe('Completed');
  });

  it('enforces Sales Person radio/executive attribution, dynamic shop counts, Closed exclusion, and Executive Shop edit', async () => {
    const execToken = await createSessionToken(
      exec1UserId,
      ROLES.SALES_EXECUTIVE,
      exec1EmpId,
      `te1.${suffix}@loopspring.test`
    );

    // 1. Create shop with Other missing name -> 400 validation error
    const missingOtherRes = await app.handle(
      new Request('http://localhost/api/sales/shops', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          shopName: `Other Missing ${suffix}`,
          projectName: 'Billing App',
          spokenTo: 'Manager',
          contactNumber: '9876543210',
          status: 'Open',
          salesPersonType: 'OTHER',
          salesPersonName: '',
        }),
      })
    );
    expect(missingOtherRes.status).toBe(400);

    // 2. Reject creating a shop with removed status 'Closed' -> 400
    const closedRejectedRes = await app.handle(
      new Request('http://localhost/api/sales/shops', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          shopName: `ClosedShop ${suffix}`,
          projectName: 'ERP',
          spokenTo: 'Owner',
          contactNumber: '9876543211',
          status: 'Closed',
        }),
      })
    );
    expect(closedRejectedRes.status).toBe(400);

    // 3. Create shop with Other + valid Sales Person Name
    const otherShopRes = await app.handle(
      new Request('http://localhost/api/sales/shops', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          shopName: `CustomRep Shop ${suffix}`,
          projectName: 'CRM Suite',
          spokenTo: 'Asha',
          contactNumber: '9876543212',
          status: 'Discussed',
          salesPersonType: 'OTHER',
          salesPersonName: 'Priya Patel',
        }),
      })
    );
    expect(otherShopRes.status).toBe(200);
    const otherShop = await jsonBody(otherShopRes);
    extraShopIds.push(otherShop.id);

    // 4. Submit executive shop -> Edit via PATCH -> Move to main list -> preserves Sales Executive attribution
    const execSubRes = await app.handle(
      new Request('http://localhost/api/sales/executive-shops', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${execToken}`,
        },
        body: JSON.stringify({
          shopName: `ExecField Shop ${suffix}`,
          projectName: 'Inventory SaaS',
          spokenTo: 'Babu',
          contactNumber: '9876543213',
          address: 'Kochi',
          initialRemark: 'Initial field lead',
        }),
      })
    );
    expect(execSubRes.status).toBe(200);
    const execSub = await jsonBody(execSubRes);
    extraExecShopIds.push(execSub.id);

    const execEditRes = await app.handle(
      new Request(`http://localhost/api/sales/executive-shops/${execSub.id}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          shopName: `ExecField Shop Edited ${suffix}`,
          projectName: 'Inventory SaaS Pro',
          spokenTo: 'Babu Nair',
          contactNumber: '9876543214',
          address: 'Edappally, Kochi',
          initialRemark: 'Corrected address and phone',
        }),
      })
    );
    expect(execEditRes.status).toBe(200);
    const editedSub = await jsonBody(execEditRes);
    expect(editedSub.addedBy).toBe(exec1EmpId);
    expect(editedSub.shopName).toBe(`ExecField Shop Edited ${suffix}`);

    const execReviewRes = await app.handle(
      new Request(`http://localhost/api/sales/executive-shops/${execSub.id}/review`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ action: 'Move to main list' }),
      })
    );
    expect(execReviewRes.status).toBe(200);
    const reviewedSub = await jsonBody(execReviewRes);
    expect(reviewedSub.linkedShopId).toBeTruthy();
    extraShopIds.push(reviewedSub.linkedShopId);

    // Update moved shop status without touching salesPerson -> preserves Sales Executive attribution
    const updateMovedRes = await app.handle(
      new Request(`http://localhost/api/sales/shops/${reviewedSub.linkedShopId}`, {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({ status: 'In Future' }),
      })
    );
    expect(updateMovedRes.status).toBe(200);

    // 5. Verify listShops returns live statusCounts matching filter and preserves Sales Person attribution
    const listShopsRes = await app.handle(
      new Request(`http://localhost/api/sales/shops?search=${encodeURIComponent(suffix)}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(listShopsRes.status).toBe(200);
    const listPayload = await jsonBody(listShopsRes);
    expect(listPayload.statusCounts).toBeDefined();
    expect(listPayload.statusCounts.ALL).toBe(3); // testShopId(Open) + otherShop(Discussed) + execSub(In Future)
    expect(listPayload.statusCounts.Open).toBe(1);
    expect(listPayload.statusCounts.Discussed).toBe(1);
    expect(listPayload.statusCounts['In Future']).toBe(1);
    expect(listPayload.statusCounts.Closed).toBeUndefined();
    expect(listPayload.statusCounts.Lost).toBeUndefined();
    expect(listPayload.statusCounts.Completed).toBeUndefined();

    const fetchedExecShop = listPayload.items.find(
      (s: { id: string }) => s.id === reviewedSub.linkedShopId
    );
    expect(fetchedExecShop.salesPersonType).toBe('SALES_EXECUTIVE');
    expect(fetchedExecShop.salesPersonEmployeeId).toBe(exec1EmpId);
    expect(fetchedExecShop.salesPersonLabel).toContain('Sales Executive');
    expect(fetchedExecShop.salesPersonLabel).toContain(`Test Exec One ${suffix}`);
  });

  it('manages On Hold Project Amount, Project Transactions, Completed but Unpaid -> Fully Paid, Restore Extra Amount, and Shop Payment aggregation', async () => {
    // 1. Create On Hold project linked to testShopId
    const [onHoldProj] = await db
      .insert(projects)
      .values({
        name: `Financial Project ${suffix}`,
        clientName: `Test Shop ${suffix}`,
        description: 'End-to-end payment flow',
        source: 'SALES_MANAGER',
        sourceShopId: testShopId,
        status: 'On Hold',
        createdBy: adminUserId,
      })
      .returning();
    extraProjectIds.push(onHoldProj.id);

    // Move to Development with Project Amount = 10000
    const moveRes = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/move-to-development`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          startDate: todayIsoDate(),
          estimatedEndDate: addDaysIsoDate(todayIsoDate(), 10),
          developerIds: [dev1EmpId],
          projectAmount: 10000,
        }),
      })
    );
    expect(moveRes.status).toBe(200);
    const moved = await jsonBody(moveRes);
    expect(moved.projectAmount).toBe(10000);
    expect(moved.paidAmount).toBe(0);
    expect(moved.unpaidAmount).toBe(10000);
    expect(moved.paymentStatus).toBe('Unpaid');

    // 2. Developer cannot record project transaction (403)
    const devTxBlocked = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/transactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${dev1Token}`,
        },
        body: JSON.stringify({
          transactionType: 'Payment',
          transactionDate: todayIsoDate(),
          amount: 2000,
          paymentMode: 'UPI',
        }),
      })
    );
    expect(devTxBlocked.status).toBe(403);

    // 3. Record Payment 4000, then Deduction 1000 -> Paid 3000, Unpaid 7000, Partially Paid
    const pay1Res = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/transactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          transactionType: 'Payment',
          transactionDate: todayIsoDate(),
          amount: 4000,
          paymentMode: 'Bank Transfer',
          referenceNumber: 'UTR-101',
          description: 'Advance installment',
        }),
      })
    );
    expect(pay1Res.status).toBe(200);
    const pay1 = await jsonBody(pay1Res);
    expect(pay1.project.paidAmount).toBe(4000);
    expect(pay1.project.unpaidAmount).toBe(6000);
    expect(pay1.project.paymentStatus).toBe('Partially Paid');

    const dedRes = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/transactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          transactionType: 'Deduction',
          transactionDate: todayIsoDate(),
          amount: 1000,
          paymentMode: 'Adjustment',
          description: 'Reversal correction',
        }),
      })
    );
    expect(dedRes.status).toBe(200);
    const ded = await jsonBody(dedRes);
    expect(ded.project.paidAmount).toBe(3000);
    expect(ded.project.unpaidAmount).toBe(7000);

    // Over-payment > unpaid blocked (400)
    const overPay = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/transactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          transactionType: 'Payment',
          transactionDate: todayIsoDate(),
          amount: 9000,
          paymentMode: 'Cash',
        }),
      })
    );
    expect(overPay.status).toBe(400);

    // Verify Shop Profiles payment aggregation matches without double-counting
    const shopListRes = await app.handle(
      new Request(`http://localhost/api/sales/shops?search=${encodeURIComponent(suffix)}`, {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const shopList = await jsonBody(shopListRes);
    const linkedShopRow = shopList.items.find((s: { id: string }) => s.id === testShopId);
    expect(linkedShopRow.projectTotalAmount).toBe(10000);
    expect(linkedShopRow.projectPaidAmount).toBe(3000);
    expect(linkedShopRow.projectUnpaidAmount).toBe(7000);

    // 4. Complete project while unpaid -> appears in 'Completed but Unpaid', NOT in 'On Development'
    const completeRes = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/complete`, {
        method: 'POST',
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    expect(completeRes.status).toBe(200);

    const activeListRes = await app.handle(
      new Request('http://localhost/api/projects?status=On%20Development', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const activeList = await jsonBody(activeListRes);
    expect(activeList.items.some((p: { id: string }) => p.id === onHoldProj.id)).toBe(false);

    const unpaidCompletedRes = await app.handle(
      new Request('http://localhost/api/projects?status=Completed%20but%20Unpaid', {
        headers: { authorization: `Bearer ${adminToken}` },
      })
    );
    const unpaidCompleted = await jsonBody(unpaidCompletedRes);
    expect(unpaidCompleted.items.some((p: { id: string }) => p.id === onHoldProj.id)).toBe(true);

    // 5. Pay remaining ₹7,000 -> Payment Status becomes Fully Paid, stays Completed (not in Unpaid)
    const payFinalRes = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/transactions`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          transactionType: 'Payment',
          transactionDate: todayIsoDate(),
          amount: 7000,
          paymentMode: 'UPI',
          referenceNumber: 'UPI-999',
        }),
      })
    );
    expect(payFinalRes.status).toBe(200);
    const payFinal = await jsonBody(payFinalRes);
    expect(payFinal.project.status).toBe('Completed');
    expect(payFinal.project.paidAmount).toBe(10000);
    expect(payFinal.project.unpaidAmount).toBe(0);
    expect(payFinal.project.paymentStatus).toBe('Fully Paid');

    const unpaidCompletedAfter = await jsonBody(
      await app.handle(
        new Request('http://localhost/api/projects?status=Completed%20but%20Unpaid', {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      )
    );
    expect(unpaidCompletedAfter.items.some((p: { id: string }) => p.id === onHoldProj.id)).toBe(
      false
    );

    // 6. Restore with Extra Amount ₹2,500 -> New Total ₹12,500, Preserved Paid ₹10,000, Unpaid ₹2,500
    const restoreRes = await app.handle(
      new Request(`http://localhost/api/projects/${onHoldProj.id}/restore`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          startDate: todayIsoDate(),
          estimatedEndDate: addDaysIsoDate(todayIsoDate(), 7),
          extraAmount: 2500,
          extraAmountNote: 'Phase 2 add-on',
        }),
      })
    );
    expect(restoreRes.status).toBe(200);
    const restored = await jsonBody(restoreRes);
    expect(restored.status).toBe('On Development');
    expect(restored.projectAmount).toBe(12500);
    expect(restored.paidAmount).toBe(10000);
    expect(restored.unpaidAmount).toBe(2500);

    const detailsAfterRestore = await jsonBody(
      await app.handle(
        new Request(`http://localhost/api/projects/${onHoldProj.id}`, {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      )
    );
    const txTypes = detailsAfterRestore.transactions.map(
      (t: { transactionType: string }) => t.transactionType
    );
    expect(txTypes).toContain('Initial Amount');
    expect(txTypes).toContain('Payment');
    expect(txTypes).toContain('Deduction');
    expect(txTypes).toContain('Extra Amount');
  });

  it('paginates server-side table endpoints at default pageSize=10 with metadata and bounds safety', async () => {
    const pageTag = `PG_${suffix}`;
    const createdPageShops: string[] = [];
    for (let i = 1; i <= 12; i++) {
      const [s] = await db
        .insert(shops)
        .values({
          shopName: `${pageTag} Shop ${String(i).padStart(2, '0')}`,
          projectName: `POS ${i}`,
          spokenTo: 'Owner',
          contactNumber: `98000000${String(i).padStart(2, '0')}`,
          address: 'Main Street',
          status: 'Open',
          createdBy: adminUserId,
        })
        .returning();
      createdPageShops.push(s.id);
      extraShopIds.push(s.id);
    }

    const page1Res = await app.handle(
      new Request(
        `http://localhost/api/sales/shops?search=${encodeURIComponent(pageTag)}&page=1&pageSize=10`,
        { headers: { authorization: `Bearer ${adminToken}` } }
      )
    );
    expect(page1Res.status).toBe(200);
    const p1 = await jsonBody(page1Res);
    expect(p1.items.length).toBe(10);
    expect(p1.page).toBe(1);
    expect(p1.pageSize).toBe(10);
    expect(p1.totalRecords).toBe(12);
    expect(p1.totalPages).toBe(2);

    const page2Res = await app.handle(
      new Request(
        `http://localhost/api/sales/shops?search=${encodeURIComponent(pageTag)}&page=2&pageSize=10`,
        { headers: { authorization: `Bearer ${adminToken}` } }
      )
    );
    expect(page2Res.status).toBe(200);
    const p2 = await jsonBody(page2Res);
    expect(p2.items.length).toBe(2);
    expect(p2.page).toBe(2);
    expect(p2.totalPages).toBe(2);

    // Out-of-bounds page clamps cleanly to last valid page
    const clampRes = await app.handle(
      new Request(
        `http://localhost/api/sales/shops?search=${encodeURIComponent(pageTag)}&page=99&pageSize=10`,
        { headers: { authorization: `Bearer ${adminToken}` } }
      )
    );
    const clamped = await jsonBody(clampRes);
    expect(clamped.page).toBe(2);
    expect(clamped.items.length).toBe(2);

    // Check employees, projects & audit-logs pagination metadata
    const empPaged = await jsonBody(
      await app.handle(
        new Request('http://localhost/api/office/employees?page=1&pageSize=10', {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      )
    );
    expect(empPaged.page).toBe(1);
    expect(empPaged.pageSize).toBe(10);
    expect(empPaged.items.length).toBeLessThanOrEqual(10);
    expect(empPaged.totalPages).toBeGreaterThanOrEqual(1);

    const projPaged = await jsonBody(
      await app.handle(
        new Request('http://localhost/api/projects?page=1&pageSize=10', {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      )
    );
    expect(projPaged.page).toBe(1);
    expect(projPaged.pageSize).toBe(10);
    expect(projPaged.items.length).toBeLessThanOrEqual(10);

    const auditPaged = await jsonBody(
      await app.handle(
        new Request('http://localhost/api/reports/audit-logs?page=1&pageSize=10', {
          headers: { authorization: `Bearer ${adminToken}` },
        })
      )
    );
    expect(auditPaged.page).toBe(1);
    expect(auditPaged.pageSize).toBe(10);
    expect(auditPaged.items.length).toBeLessThanOrEqual(10);
  });
});
