function requiredEnv(key: string, fallback?: string): string {
  const value = process.env[key] ?? fallback;
  if (!value) {
    throw new Error(`Missing required environment variable: ${key}`);
  }
  return value;
}

export const env = {
  PORT: Number(process.env.PORT ?? 3000),
  NODE_ENV: process.env.NODE_ENV ?? 'development',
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
  CORS_ORIGIN: (process.env.CORS_ORIGIN ?? 'http://localhost:5173,tauri://localhost,http://tauri.localhost')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
  BUSINESS_TIMEZONE: process.env.BUSINESS_TIMEZONE ?? 'Asia/Kolkata',
  PASSWORD_ENCRYPTION_KEY: requiredEnv(
    'PASSWORD_ENCRYPTION_KEY',
    process.env.NODE_ENV === 'test'
      ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90'
      : undefined
  ),
};
