import { and, desc, eq, isNull } from 'drizzle-orm';
import { cache } from '../../cache/dragonfly';
import { CacheKeys } from '../../cache/keys';
import { ROLES } from '../../constants/roles';
import type { ProjectSection, TaskPriority, TaskStatus } from '../../constants/statuses';
import { db } from '../../db';
import { employees, projectDevelopers, projects, projectTasks } from '../../db/schema';
import { BadRequestError, ConflictError, ForbiddenError, NotFoundError } from '../../utils/errors';
import { recordAuditLog } from '../audit-logs/audit.service';

export async function createProjectTask(
  projectId: string,
  input: {
    section: ProjectSection;
    title: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    assignedTo?: string | null;
  },
  adminUserId: string
) {
  const [proj] = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status !== 'On Development') {
    throw new BadRequestError('Tasks can only be created in On Development projects');
  }

  let initialStatus: TaskStatus = 'Public';
  let assignedAt: Date | null = null;

  if (input.assignedTo) {
    const [assignedDev] = await db
      .select({ employeeId: projectDevelopers.employeeId })
      .from(projectDevelopers)
      .where(
        and(
          eq(projectDevelopers.projectId, projectId),
          eq(projectDevelopers.employeeId, input.assignedTo)
        )
      )
      .limit(1);

    if (!assignedDev) {
      throw new BadRequestError('Task can only be assigned to a developer assigned to this project');
    }
    initialStatus = 'In Process';
    assignedAt = new Date();
  }

  const [created] = await db
    .insert(projectTasks)
    .values({
      projectId,
      section: input.section,
      title: input.title.trim(),
      description: input.description?.trim() ?? '',
      priority: input.priority ?? 'Medium',
      dueDate: input.dueDate ?? null,
      status: initialStatus,
      assignedTo: input.assignedTo ?? null,
      assignedAt,
      createdBy: adminUserId,
    })
    .returning();

  await recordAuditLog({
    actorId: adminUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: projectId,
    description: `Created ${input.section} task "${created.title}" in ${proj.name}`,
    statusLabel: initialStatus,
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return created;
}

export async function listDeveloperAssignedTasks(employeeId: string) {
  return db
    .select({
      id: projectTasks.id,
      projectId: projectTasks.projectId,
      projectName: projects.name,
      clientName: projects.clientName,
      section: projectTasks.section,
      title: projectTasks.title,
      description: projectTasks.description,
      priority: projectTasks.priority,
      dueDate: projectTasks.dueDate,
      status: projectTasks.status,
      assignedAt: projectTasks.assignedAt,
      completedAt: projectTasks.completedAt,
      createdAt: projectTasks.createdAt,
    })
    .from(projectTasks)
    .innerJoin(projects, eq(projects.id, projectTasks.projectId))
    .innerJoin(
      projectDevelopers,
      and(
        eq(projectDevelopers.projectId, projects.id),
        eq(projectDevelopers.employeeId, employeeId)
      )
    )
    .where(
      and(
        eq(projects.status, 'On Development'),
        eq(projectTasks.assignedTo, employeeId)
      )
    )
    .orderBy(desc(projectTasks.updatedAt));
}

export async function updateTaskStatus(params: {
  projectId: string;
  taskId: string;
  status: TaskStatus;
  assignedTo?: string | null;
  actorUserId: string;
  actorRole: string;
  actorEmployeeId: string | null;
}) {
  const [task] = await db
    .select({
      id: projectTasks.id,
      projectId: projectTasks.projectId,
      title: projectTasks.title,
      section: projectTasks.section,
      status: projectTasks.status,
      assignedTo: projectTasks.assignedTo,
      projectStatus: projects.status,
      projectName: projects.name,
    })
    .from(projectTasks)
    .innerJoin(projects, eq(projects.id, projectTasks.projectId))
    .where(
      and(
        eq(projectTasks.id, params.taskId),
        eq(projectTasks.projectId, params.projectId)
      )
    )
    .limit(1);

  if (!task) throw new NotFoundError('Task not found');
  if (task.projectStatus !== 'On Development') {
    throw new BadRequestError('Tasks can only be updated while project is On Development');
  }
  if (!task.assignedTo || task.status === 'Public') {
    throw new BadRequestError(
      'Unclaimed public tasks must be booked or assigned to a developer before changing workflow status'
    );
  }

  if (params.actorRole === ROLES.DEVELOPER) {
    if (!params.actorEmployeeId || task.assignedTo !== params.actorEmployeeId) {
      throw new ForbiddenError('Developers can only update tasks assigned to them');
    }
    if (params.status === 'Public' || params.assignedTo !== undefined) {
      throw new ForbiddenError('Developers cannot unassign or reassign tasks');
    }
  } else if (params.actorRole !== ROLES.ADMIN) {
    throw new ForbiddenError('Role not permitted to update project tasks');
  }

  let nextAssignedTo: string | null = task.assignedTo;
  if (params.actorRole === ROLES.ADMIN && params.assignedTo !== undefined) {
    if (params.assignedTo) {
      const [isMember] = await db
        .select({ employeeId: projectDevelopers.employeeId })
        .from(projectDevelopers)
        .where(
          and(
            eq(projectDevelopers.projectId, params.projectId),
            eq(projectDevelopers.employeeId, params.assignedTo)
          )
        )
        .limit(1);
      if (!isMember) {
        throw new BadRequestError('Developer must be assigned to this project first');
      }
    }
    nextAssignedTo = params.assignedTo;
  }

  if (params.status === 'Public') {
    nextAssignedTo = null;
  }

  const [updated] = await db
    .update(projectTasks)
    .set({
      status: params.status,
      assignedTo: nextAssignedTo,
      assignedAt: nextAssignedTo && !task.assignedTo ? new Date() : undefined,
      completedBy:
        params.status === 'Completed'
          ? (params.actorEmployeeId ?? nextAssignedTo)
          : null,
      completedAt: params.status === 'Completed' ? new Date() : null,
      updatedAt: new Date(),
    })
    .where(eq(projectTasks.id, params.taskId))
    .returning();

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: params.projectId,
    description: `Updated ${task.section} task "${task.title}" -> ${params.status}`,
    statusLabel: params.status,
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function editProjectTask(params: {
  projectId: string;
  taskId: string;
  section?: ProjectSection;
  title?: string;
  description?: string;
  priority?: TaskPriority;
  dueDate?: string | null;
  assignedTo?: string | null;
  status?: TaskStatus;
  actorUserId: string;
}) {
  const [task] = await db
    .select({
      id: projectTasks.id,
      projectId: projectTasks.projectId,
      section: projectTasks.section,
      title: projectTasks.title,
      description: projectTasks.description,
      priority: projectTasks.priority,
      dueDate: projectTasks.dueDate,
      status: projectTasks.status,
      assignedTo: projectTasks.assignedTo,
      assignedAt: projectTasks.assignedAt,
      completedBy: projectTasks.completedBy,
      completedAt: projectTasks.completedAt,
      projectStatus: projects.status,
      projectName: projects.name,
    })
    .from(projectTasks)
    .innerJoin(projects, eq(projects.id, projectTasks.projectId))
    .where(
      and(eq(projectTasks.id, params.taskId), eq(projectTasks.projectId, params.projectId))
    )
    .limit(1);

  if (!task) throw new NotFoundError('Task not found');
  if (task.projectStatus !== 'On Development') {
    throw new BadRequestError('Tasks can only be edited in On Development projects');
  }

  let nextAssignedTo =
    params.assignedTo !== undefined ? params.assignedTo : task.assignedTo;

  if (nextAssignedTo) {
    const [isMember] = await db
      .select({ employeeId: projectDevelopers.employeeId })
      .from(projectDevelopers)
      .where(
        and(
          eq(projectDevelopers.projectId, params.projectId),
          eq(projectDevelopers.employeeId, nextAssignedTo)
        )
      )
      .limit(1);
    if (!isMember) {
      throw new BadRequestError('Task can only be assigned to a developer assigned to this project');
    }
  }

  let nextStatus: TaskStatus = params.status ?? task.status;
  if (params.assignedTo === null) {
    nextStatus = params.status === 'Completed' ? 'Completed' : 'Public';
    nextAssignedTo = null;
  } else if (params.assignedTo && nextStatus === 'Public') {
    nextStatus = 'In Process';
  }
  if (nextStatus === 'Public') {
    nextAssignedTo = null;
  }

  const nextAssignedAt = nextAssignedTo
    ? task.assignedTo === nextAssignedTo && task.assignedAt
      ? task.assignedAt
      : new Date()
    : null;

  const [updated] = await db
    .update(projectTasks)
    .set({
      section: params.section ?? task.section,
      title: params.title !== undefined ? params.title.trim() : task.title,
      description:
        params.description !== undefined ? params.description.trim() : task.description,
      priority: params.priority ?? task.priority,
      dueDate: params.dueDate !== undefined ? params.dueDate : task.dueDate,
      status: nextStatus,
      assignedTo: nextAssignedTo,
      assignedAt: nextAssignedAt,
      completedBy:
        nextStatus === 'Completed' ? (task.completedBy ?? nextAssignedTo) : null,
      completedAt: nextStatus === 'Completed' ? (task.completedAt ?? new Date()) : null,
      updatedAt: new Date(),
    })
    .where(eq(projectTasks.id, params.taskId))
    .returning();

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: params.projectId,
    description: `Edited task "${updated.title}" (${updated.section}) in ${task.projectName}`,
    statusLabel: updated.status,
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return updated;
}

export async function deleteProjectTask(params: {
  projectId: string;
  taskId: string;
  actorUserId: string;
}) {
  const [task] = await db
    .select({
      id: projectTasks.id,
      title: projectTasks.title,
      section: projectTasks.section,
      projectStatus: projects.status,
      projectName: projects.name,
    })
    .from(projectTasks)
    .innerJoin(projects, eq(projects.id, projectTasks.projectId))
    .where(
      and(eq(projectTasks.id, params.taskId), eq(projectTasks.projectId, params.projectId))
    )
    .limit(1);

  if (!task) throw new NotFoundError('Task not found');
  if (task.projectStatus !== 'On Development') {
    throw new BadRequestError('Tasks can only be deleted in On Development projects');
  }

  await db
    .delete(projectTasks)
    .where(and(eq(projectTasks.id, params.taskId), eq(projectTasks.projectId, params.projectId)));

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: params.projectId,
    description: `Deleted ${task.section} task "${task.title}" from ${task.projectName}`,
    statusLabel: 'Task Deleted',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return { deleted: true, taskId: params.taskId };
}

export async function bookPublicTask(params: {
  projectId: string;
  taskId: string;
  actorUserId: string;
  actorEmployeeId: string;
}) {
  const [proj] = await db
    .select({ id: projects.id, name: projects.name, status: projects.status })
    .from(projects)
    .where(eq(projects.id, params.projectId))
    .limit(1);

  if (!proj) throw new NotFoundError('Project not found');
  if (proj.status !== 'On Development') {
    throw new BadRequestError('Tasks can only be booked in On Development projects');
  }

  const [isMember] = await db
    .select({ employeeId: projectDevelopers.employeeId })
    .from(projectDevelopers)
    .where(
      and(
        eq(projectDevelopers.projectId, params.projectId),
        eq(projectDevelopers.employeeId, params.actorEmployeeId)
      )
    )
    .limit(1);

  if (!isMember) {
    throw new ForbiddenError('You can only book tasks in projects assigned to you');
  }

  const [existingTask] = await db
    .select({ id: projectTasks.id, status: projectTasks.status, assignedTo: projectTasks.assignedTo })
    .from(projectTasks)
    .where(
      and(eq(projectTasks.id, params.taskId), eq(projectTasks.projectId, params.projectId))
    )
    .limit(1);

  if (!existingTask) throw new NotFoundError('Task not found');

  const [booked] = await db
    .update(projectTasks)
    .set({
      assignedTo: params.actorEmployeeId,
      assignedAt: new Date(),
      status: 'In Process',
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(projectTasks.id, params.taskId),
        eq(projectTasks.projectId, params.projectId),
        eq(projectTasks.status, 'Public'),
        isNull(projectTasks.assignedTo)
      )
    )
    .returning();

  if (!booked) {
    throw new ConflictError('This task has already been booked by another developer.');
  }

  const [emp] = await db
    .select({ fullName: employees.fullName })
    .from(employees)
    .where(eq(employees.id, params.actorEmployeeId))
    .limit(1);

  await recordAuditLog({
    actorId: params.actorUserId,
    module: 'PROJECTS',
    entityType: 'project',
    entityId: params.projectId,
    description: `${emp?.fullName ?? 'Developer'} booked public task "${booked.title}" in ${proj.name}`,
    statusLabel: 'In Process',
  });
  await cache.del(CacheKeys.dashboardAdmin());
  await cache.delByPrefix('kpi:dev:');

  return booked;
}
