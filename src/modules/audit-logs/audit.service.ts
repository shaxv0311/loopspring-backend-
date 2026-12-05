import { desc, eq } from 'drizzle-orm';
import { db } from '../../db';
import { activityLogs, employees, users } from '../../db/schema';

export type AuditModule = 'OFFICE' | 'SALES' | 'PROJECTS' | 'SYSTEM';

export async function recordAuditLog(params: {
  actorId: string;
  module: AuditModule;
  entityType: string;
  entityId: string;
  description: string;
  statusLabel: string;
}) {
  await db.insert(activityLogs).values({
    actorId: params.actorId,
    module: params.module,
    entityType: params.entityType,
    entityId: params.entityId,
    description: params.description,
    statusLabel: params.statusLabel,
  });
}

export async function listRecentAuditLogs(limit = 20, entityFilter?: { entityType: string; entityId: string }) {
  const baseQuery = db
    .select({
      id: activityLogs.id,
      module: activityLogs.module,
      entityType: activityLogs.entityType,
      entityId: activityLogs.entityId,
      description: activityLogs.description,
      statusLabel: activityLogs.statusLabel,
      createdAt: activityLogs.createdAt,
      actorName: employees.fullName,
      actorEmail: users.email,
    })
    .from(activityLogs)
    .leftJoin(users, eq(users.id, activityLogs.actorId))
    .leftJoin(employees, eq(employees.userId, users.id));

  if (entityFilter) {
    return baseQuery
      .where(eq(activityLogs.entityId, entityFilter.entityId))
      .orderBy(desc(activityLogs.createdAt))
      .limit(limit);
  }

  return baseQuery.orderBy(desc(activityLogs.createdAt)).limit(limit);
}
