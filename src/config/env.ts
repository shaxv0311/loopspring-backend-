function requiredEnv(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? '0.0.0.0';
const corsOrigins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173,tauri://localhost,http://tauri.localhost')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535');
}
if (!['development', 'test', 'production'].includes(nodeEnv)) {
  throw new Error('NODE_ENV must be development, test, or production');
}

if (nodeEnv === 'production') {
  const accessSecret = requiredEnv('JWT_ACCESS_SECRET');
  const refreshSecret = requiredEnv('JWT_REFRESH_SECRET');
  const encryptionKey = requiredEnv('PASSWORD_ENCRYPTION_KEY');
  requiredEnv('DATABASE_URL');
  requiredEnv('DRAGONFLY_URL');
  requiredEnv('CORS_ORIGIN');

  if (
    accessSecret.length < 32 || refreshSecret.length < 32 || accessSecret === refreshSecret ||
    /change-me|replace-with/i.test(accessSecret) || /change-me|replace-with/i.test(refreshSecret)
  ) {
    throw new Error('Production JWT secrets must be distinct and at least 32 characters');
  }
  if (
    /change-me|replace-with/i.test(encryptionKey) ||
    !(/^[0-9a-fA-F]{64}$/.test(encryptionKey) || Buffer.byteLength(encryptionKey, 'utf8') >= 32)
  ) {
    throw new Error('PASSWORD_ENCRYPTION_KEY must be 64 hex characters or at least 32 bytes');
  }
  if (corsOrigins.includes('*') || corsOrigins.length === 0) {
    throw new Error('Production CORS_ORIGIN must contain explicit trusted origins; wildcard CORS is not allowed');
  }
  for (const origin of corsOrigins) {
    if (origin === 'tauri://localhost' || origin === 'http://tauri.localhost') continue;
    let parsed: URL;
    try {
      parsed = new URL(origin);
    } catch {
      throw new Error(`Invalid CORS origin: ${origin}`);
    }
    if (parsed.protocol !== 'https:' || parsed.origin !== origin) {
      throw new Error('Production web CORS origins must be HTTPS origins without paths');
    }
  }
}

export const env = {
  PORT: port,
  HOST: host,
  NODE_ENV: nodeEnv,
  DATABASE_URL: requiredEnv(
    'DATABASE_URL',
    process.env.NODE_ENV === 'test'
      ? 'postgresql://pg_admin:pg_password@127.0.0.1:5432/pg_management'
      : undefined
  ),
  DRAGONFLY_URL: process.env.DRAGONFLY_URL ?? 'redis://127.0.0.1:6379',
  JWT_ACCESS_SECRET: requiredEnv(
    'JWT_ACCESS_SECRET',
    process.env.NODE_ENV === 'test' ? 'test-access-secret-minimum-32-characters-long' : undefined
  ),
  JWT_REFRESH_SECRET: requiredEnv(
    'JWT_REFRESH_SECRET',
    process.env.NODE_ENV === 'test' ? 'test-refresh-secret-minimum-32-characters-long' : undefined
  ),
  JWT_ACCESS_EXPIRES_IN: process.env.JWT_ACCESS_EXPIRES_IN ?? '15m',
  JWT_REFRESH_EXPIRES_IN: process.env.JWT_REFRESH_EXPIRES_IN ?? '7d',
  CORS_ORIGIN: corsOrigins,
  BUSINESS_TIMEZONE: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata',
  PASSWORD_ENCRYPTION_KEY: requiredEnv(
    'PASSWORD_ENCRYPTION_KEY',
    process.env.NODE_ENV === 'test'
      ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
      : undefined
  ),
};
