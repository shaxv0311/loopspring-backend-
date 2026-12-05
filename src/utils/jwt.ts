import { SignJWT, jwtVerify } from 'jose';
import { env } from '../config/env';
import type { Role } from '../constants/roles';

export interface AccessTokenPayload {
  sub: string;
  sessionId: string;
  role: Role;
  employeeId: string | null;
  email: string;
  iat?: number;
}

export interface RefreshTokenPayload {
  sub: string;
  sessionId: string;
  jti: string;
}

const accessKey = new TextEncoder().encode(env.JWT_ACCESS_SECRET);
const refreshKey = new TextEncoder().encode(env.JWT_REFRESH_SECRET);

export async function signAccessToken(payload: AccessTokenPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(env.JWT_ACCESS_EXPIRES_IN)
    .sign(accessKey);
}

export async function verifyAccessToken(token: string): Promise<AccessTokenPayload> {
  const { payload } = await jwtVerify(token, accessKey);
  return {
    sub: String(payload.sub),
    sessionId: String(payload.sessionId),
    role: payload.role as Role,
    employeeId: payload.employeeId ? String(payload.employeeId) : null,
    email: String(payload.email),
    iat: typeof payload.iat === 'number' ? payload.iat : undefined,
  };
}

export async function signRefreshToken(
  payload: RefreshTokenPayload,
  rememberMe = false
): Promise<string> {
  const expiresIn = rememberMe ? '30d' : env.JWT_REFRESH_EXPIRES_IN;
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(refreshKey);
}

export async function verifyRefreshToken(token: string): Promise<RefreshTokenPayload> {
  const { payload } = await jwtVerify(token, refreshKey);
  return {
    sub: String(payload.sub),
    sessionId: String(payload.sessionId),
    jti: String(payload.jti),
  };
}
