import { defineConfig } from 'drizzle-kit';

export default defineConfig({
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: {
    url: process.env.DATABASE_URL ?? 'postgresql://pg_admin:pg_password@127.0.0.1:5432/pg_management',
  },
  verbose: true,
  strict: true,
});
