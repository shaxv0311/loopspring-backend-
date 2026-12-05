import { eq } from 'drizzle-orm';
import { db } from '../../db';
import { employees, users } from '../../db/schema';
import { BadRequestError } from '../../utils/errors';
import { encryptPasswordForAdminView, hashPassword, verifyPassword } from '../../utils/password';
import { recordAuditLog } from '../audit-logs/audit.service';

export async function updateOwnProfile(userId: string, fullName: string, phone: string) {
  await db.transaction(async (tx) => {
    const [existingEmp] = await tx
      .select({ id: employees.id })
      .from(employees)
      .where(eq(employees.userId, userId))
      .limit(1);

    if (existingEmp) {
      await tx
        .update(employees)
        .set({
          fullName: fullName.trim(),
          phone: phone.trim(),
          updatedAt: new Date(),
        })
        .where(eq(employees.id, existingEmp.id));
    }
    await tx
      .update(users)
      .set({ updatedAt: new Date() })
      .where(eq(users.id, userId));
  });

  return { success: true };
}

export async function updateOwnPreferences(
  userId: string,
  prefs: { themePref?: 'light' | 'dark'; notificationsEnabled?: boolean }
) {
  const updates: Partial<{ themePref: string; notificationsEnabled: boolean; updatedAt: Date }> = {
    updatedAt: new Date(),
  };
  if (prefs.themePref !== undefined) updates.themePref = prefs.themePref;
  if (prefs.notificationsEnabled !== undefined) {
    updates.notificationsEnabled = prefs.notificationsEnabled;
  }

  await db.update(users).set(updates).where(eq(users.id, userId));
  return { success: true };
}

export async function changeOwnPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
) {
  if (currentPassword === newPassword) {
    throw new BadRequestError('New password must be different from current password');
  }

  const [user] = await db
    .select({ id: users.id, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    throw new BadRequestError('Current password is incorrect');
  }

  const passwordHash = await hashPassword(newPassword);
  const passwordEncrypted = encryptPasswordForAdminView(newPassword);
  await db
    .update(users)
    .set({
      passwordHash,
      passwordEncrypted,
      mustChangePassword: false,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId));

  await recordAuditLog({
    actorId: userId,
    module: 'SYSTEM',
    entityType: 'user',
    entityId: userId,
    description: 'Updated account password',
    statusLabel: 'Password Changed',
  });

  return { success: true };
}
