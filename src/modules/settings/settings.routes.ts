import { Elysia, t } from 'elysia';
import { ROLES } from '../../constants/roles';
import { authorize } from '../../middleware/rbac.middleware';
import { paginateArray } from '../../utils/pagination';
import {
  UpdateCompanyDetailsBodySchema,
  ChangePasswordBodySchema,
  ResolveResetBodySchema,
  UpdatePreferencesBodySchema,
  UpdateProfileBodySchema,
} from './settings.schema';
import {
  changeOwnPassword,
  updateOwnPreferences,
  updateOwnProfile,
} from './settings.service';
import { getCompanyDetails, updateCompanyDetails } from './company-details.service';
import {
  dismissPasswordResetRequest,
  listPasswordResetRequests,
  resolvePasswordResetRequest,
} from './password-resets.service';

export const settingsRoutes = new Elysia({ prefix: '/settings' })
  .get('/company-details', async ({ headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return getCompanyDetails();
  })
  .patch(
    '/company-details',
    async ({ body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return updateCompanyDetails(body, user.userId);
    },
    { body: UpdateCompanyDetailsBodySchema }
  )
  .patch(
    '/profile',
    async ({ body, headers }) => {
      const user = await authorize(headers);
      return updateOwnProfile(user.userId, body.fullName, body.phone);
    },
    { body: UpdateProfileBodySchema }
  )
  .patch(
    '/preferences',
    async ({ body, headers }) => {
      const user = await authorize(headers);
      return updateOwnPreferences(user.userId, body);
    },
    { body: UpdatePreferencesBodySchema }
  )
  .post(
    '/change-password',
    async ({ body, headers }) => {
      const user = await authorize(headers);
      return changeOwnPassword(user.userId, body.currentPassword, body.newPassword);
    },
    { body: ChangePasswordBodySchema }
  );

export const passwordResetAdminRoutes = new Elysia({ prefix: '/admin/password-resets' })
  .get('/', async ({ query, headers }) => {
    await authorize(headers, [ROLES.ADMIN]);
    return paginateArray(await listPasswordResetRequests(), query);
  })
  .post(
    '/:id/resolve',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return resolvePasswordResetRequest(params.id, user.userId, body?.note);
    },
    { body: tOptionalResolveBody() }
  )
  .post(
    '/:id/dismiss',
    async ({ params, body, headers }) => {
      const user = await authorize(headers, [ROLES.ADMIN]);
      return dismissPasswordResetRequest(params.id, user.userId, body?.note);
    },
    { body: tOptionalResolveBody() }
  );

function tOptionalResolveBody() {
  return t.Optional(ResolveResetBodySchema);
}
