import { Elysia } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { BadRequestError } from '../../utils/errors';
import { paginateArray } from '../../utils/pagination';
import {
  CreateProjectBodySchema,
  CreateProjectTransactionBodySchema,
  CreateTaskBodySchema,
  MoveToDevelopmentBodySchema,
  RestoreProjectBodySchema,
  SyncProjectDevelopersBodySchema,
  UpdateProjectStatusBodySchema,
  UpdateProjectBodySchema,
  UpdateProjectTransactionBodySchema,
  UpdateTaskBodySchema,
  UpdateTaskStatusBodySchema,
} from './projects.schema';
import {
  completeProject,
  createOnHoldProject,
  createProjectTransaction,
  getProjectDetailsForRole,
  listProjectsForRole,
  moveProjectToDevelopment,
  removeProjectDeveloper,
  restoreProject,
  syncProjectDevelopers,
  updateProjectStatus,
  updateProject,
  updateProjectTransaction,
  deleteProjectTransaction,
} from './projects.service';
import {
  bookPublicTask,
  createProjectTask,
  deleteProjectTask,
  editProjectTask,
  listDeveloperAssignedTasks,
  updateTaskStatus,
} from './tasks.service';

export const projectsRoutes = new Elysia({ prefix: '/projects' })
  .get('/', async ({ query, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN, ROLES.DEVELOPER]);
    return listProjectsForRole({
      role: user.role,
      employeeId: user.employeeId,
      status: query.status,
      search: query.search,
      year: query.year ? Number(query.year) : undefined,
      page: query.page,
      pageSize: query.pageSize,
    });
  })
  .get('/my-tasks', async ({ query, headers }) => {
    const user = await authorize(headers, [ROLES.DEVELOPER]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return paginateArray(await listDeveloperAssignedTasks(user.employeeId), query);
  })
  .post(
    '/',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return createOnHoldProject(body, user.userId);
    },
    { body: CreateProjectBodySchema }
  )
  .get('/:id', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN, ROLES.DEVELOPER]);
    return getProjectDetailsForRole({
      projectId: params.id,
      role: user.role,
      employeeId: user.employeeId,
    });
  })
  .patch('/:id', async ({ params, body, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return updateProject(params.id, body, user.userId);
  }, { body: UpdateProjectBodySchema })
  .post(
    '/:id/move-to-development',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return moveProjectToDevelopment(params.id, body, user.userId);
    },
    { body: MoveToDevelopmentBodySchema }
  )
  .post('/:id/complete', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return completeProject(params.id, user.userId);
  })
  .post(
    '/:id/restore',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return restoreProject(params.id, body, user.userId);
    },
    { body: RestoreProjectBodySchema }
  )
  .patch(
    '/:id/status',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return updateProjectStatus(params.id, body.status, user.userId);
    },
    { body: UpdateProjectStatusBodySchema }
  )
  .put(
    '/:id/developers',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return syncProjectDevelopers(params.id, body.developerIds, user.userId);
    },
    { body: SyncProjectDevelopersBodySchema }
  )
  .delete('/:id/developers/:employeeId', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return removeProjectDeveloper(params.id, params.employeeId, user.userId);
  })
  // Only Admin can create, edit, or delete project tasks; Developers get HTTP 403
  .post(
    '/:id/tasks',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return createProjectTask(params.id, body, user.userId);
    },
    { body: CreateTaskBodySchema }
  )
  .patch(
    '/:id/tasks/:taskId',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return editProjectTask({
        projectId: params.id,
        taskId: params.taskId,
        ...body,
        actorUserId: user.userId,
      });
    },
    { body: UpdateTaskBodySchema }
  )
  .delete('/:id/tasks/:taskId', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return deleteProjectTask({
      projectId: params.id,
      taskId: params.taskId,
      actorUserId: user.userId,
    });
  })
  // Atomic booking of a Public task by a Developer assigned to that active project
  .post('/:id/tasks/:taskId/book', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.DEVELOPER]);
    if (!user.employeeId) throw new BadRequestError('Employee profile missing');
    return bookPublicTask({
      projectId: params.id,
      taskId: params.taskId,
      actorUserId: user.userId,
      actorEmployeeId: user.employeeId,
    });
  })
  .patch(
    '/:id/tasks/:taskId/status',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN, ROLES.DEVELOPER]);
      return updateTaskStatus({
        projectId: params.id,
        taskId: params.taskId,
        status: body.status,
        assignedTo: body.assignedTo,
        actorUserId: user.userId,
        actorRole: user.role,
        actorEmployeeId: user.employeeId,
      });
    },
    { body: UpdateTaskStatusBodySchema }
  )
  .post(
    '/:id/transactions',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return createProjectTransaction(params.id, body, user.userId);
    },
    { body: CreateProjectTransactionBodySchema }
  )
  .patch('/:id/transactions/:transactionId', async ({ params, body, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return updateProjectTransaction(params.id, params.transactionId, body, user.userId);
  }, { body: UpdateProjectTransactionBodySchema })
  .delete('/:id/transactions/:transactionId', async ({ params, headers }) => {
    const user = await authorize(headers, [ROLES.ADMIN]);
    return deleteProjectTransaction(params.id, params.transactionId, user.userId);
  });
