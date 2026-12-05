import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { env } from '../config/env';
import * as schema from './schema';

export const sqlClient = postgres(env.DATABASE_URL, {
  max: 15,
  idle_timeout: 20,
  connect_timeout: 5,
});

export const db = drizzle(sqlClient, { schema });

export async function checkDatabaseHealth(): Promise<boolean> {
  try {
    await sqlClient`SELECT 1`;
    return true;
  } catch {
    return false;
  }
}
