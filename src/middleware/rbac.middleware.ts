import type { Role } from '../constants/roles';
import { ForbiddenError } from '../utils/errors';
import {
  authenticateRequest,
  requirePasswordChanged,
  requireRoles,
  type AuthContextUser,
} from './auth.middleware';

export async function authorize(
  headers: Record<string, string | undefined>,
  allowedRoles?: readonly Role[],
  options: { allowDuringPasswordReset?: boolean } = {}
): Promise<AuthContextUser> {
  const user = await authenticateRequest(headers.authorization ?? headers.Authorization);
  if (!options.allowDuringPasswordReset) {
    requirePasswordChanged(user);
  }
  if (allowedRoles && allowedRoles.length > 0) {
    requireRoles(user, allowedRoles);
  }
  return user;
}

export function assertOwnership(condition: boolean, message = 'Access denied to this record'): void {
  if (!condition) {
    throw new ForbiddenError(message);
  }
}
