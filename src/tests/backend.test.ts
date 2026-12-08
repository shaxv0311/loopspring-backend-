import { describe, expect, it } from 'bun:test';
import { createApp } from '../app';
import { ROLES } from '../constants/roles';
import { SHOP_STATUSES } from '../constants/statuses';
import { toCsv } from '../utils/csv';
import { signAccessToken, verifyAccessToken } from '../utils/jwt';
import { generateTemporaryPassword, hashPassword, verifyPassword } from '../utils/password';

describe('LoopSpring Backend Core & Security Tests', () => {
  it('includes the canonical shop statuses and Cancelled', () => {
    expect(SHOP_STATUSES).toEqual([
      'Not Discussed',
      'Discussed',
      'Open',
      'In Future',
      'Not Interested',
      'On Development',
      'Completed',
      'Lost',
      'Closed',
      'Already Exists',
      'Cancelled',
    ]);
  });

  it('hashes and verifies passwords with Argon2id and generates secure temp passwords', async () => {
    const hash = await hashPassword('LoopSpring#2026');
    expect(hash).not.toBe('LoopSpring#2026');
    expect(await verifyPassword('LoopSpring#2026', hash)).toBe(true);
    expect(await verifyPassword('WrongPass', hash)).toBe(false);

    const temp = generateTemporaryPassword(12);
    expect(temp.length).toBe(12);
  });

  it('signs and verifies JWT access tokens with role claims', async () => {
    const token = await signAccessToken({
      sub: '00000000-0000-0000-0000-000000000001',
      sessionId: '00000000-0000-0000-0000-000000000002',
      role: ROLES.DEVELOPER,
      employeeId: '00000000-0000-0000-0000-000000000003',
      email: 'developer@loopspring.in',
    });
    const decoded = await verifyAccessToken(token);
    expect(decoded.role).toBe(ROLES.DEVELOPER);
    expect(decoded.email).toBe('developer@loopspring.in');
  });

  it('formats UTF-8 BOM CSV exports safely', () => {
    const csv = toCsv(['Name', 'Remark'], [['Metro, Pharma', 'He said "OK"']]);
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"Metro, Pharma","He said ""OK"""');
  });

  it('blocks unauthenticated access to protected routes with HTTP 401 and removes self check-in/out routes', async () => {
    const app = createApp();

    const employeesRes = await app.handle(new Request('http://localhost/api/office/employees'));
    expect(employeesRes.status).toBe(401);

    const myAttRes = await app.handle(new Request('http://localhost/api/my/attendance'));
    expect(myAttRes.status).toBe(401);

    const projectsRes = await app.handle(new Request('http://localhost/api/projects'));
    expect(projectsRes.status).toBe(401);

    // Self check-in/out endpoints must not exist
    const checkInRes = await app.handle(
      new Request('http://localhost/api/my/attendance/check-in', { method: 'POST' })
    );
    expect(checkInRes.status).toBe(404);
  });

  it('validates login and visit request payloads strictly', async () => {
    const app = createApp();

    const invalidLogin = await app.handle(
      new Request('http://localhost/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email', password: '' }),
      })
    );
    expect(invalidLogin.status).toBe(400);

    const emptyVisit = await app.handle(
      new Request('http://localhost/api/sales/assignments/00000000-0000-0000-0000-000000000001/visit', {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ status: 'Open', remark: '' }),
      })
    );
    expect(emptyVisit.status).toBe(400);
  });
});
