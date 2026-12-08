import { Elysia } from 'elysia';
import { ROLE_VALUES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { getAvailableYears } from './years.service';

export const metadataRoutes = new Elysia({ prefix: '/metadata' }).get('/years', async ({ headers }) => {
  await authorize(headers, [...ROLE_VALUES]);
  return getAvailableYears();
});
