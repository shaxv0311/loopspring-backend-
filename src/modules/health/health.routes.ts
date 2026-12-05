import { Elysia } from 'elysia';
import { cache } from '../../cache/dragonfly';
import { checkDatabaseHealth } from '../../db';

export const healthRoutes = new Elysia({ prefix: '/health' }).get('/', async () => {
  const [dbHealthy, cacheHealthy] = await Promise.all([
    checkDatabaseHealth(),
    cache.ping(),
  ]);

  return {
    status: dbHealthy ? 'ok' : 'degraded',
    api: 'connected',
    database: dbHealthy ? 'connected' : 'disconnected',
    cache: cacheHealthy ? 'connected' : 'disconnected',
    timestamp: new Date().toISOString(),
  };
});
