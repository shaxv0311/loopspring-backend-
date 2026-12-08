import { createApp } from './app';
import { cache } from './cache/dragonfly';
import { env } from './config/env';
import { sqlClient } from './db';
import { startScheduledJobs } from './jobs/daily-rollover.job';

cache.connect();
const app = createApp();
const jobTimer = startScheduledJobs();

app.listen({ port: env.PORT, hostname: env.HOST }, () => {
  console.log(`LoopSpring Backend API listening on ${env.HOST}:${env.PORT}`);
  if (env.NODE_ENV !== 'production') {
    console.log(`Swagger API Docs available at http://127.0.0.1:${env.PORT}/docs`);
  }
});

let shutdownPromise: Promise<void> | null = null;
async function shutdown(signal: string) {
  if (shutdownPromise) return shutdownPromise;
  console.log(`Received ${signal}; shutting down gracefully.`);
  shutdownPromise = (async () => {
    clearInterval(jobTimer);
    await app.stop();
    await cache.disconnect();
    await sqlClient.end({ timeout: 5 });
  })();
  return shutdownPromise;
}

process.once('SIGINT', () => { void shutdown('SIGINT').catch((error) => { console.error('Shutdown failed:', error); process.exitCode = 1; }); });
process.once('SIGTERM', () => { void shutdown('SIGTERM').catch((error) => { console.error('Shutdown failed:', error); process.exitCode = 1; }); });
