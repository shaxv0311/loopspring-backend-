import { createApp } from './app';
import { cache } from './cache/dragonfly';
import { env } from './config/env';
import { sqlClient } from './db';
import { startScheduledJobs } from './jobs/daily-rollover.job';

cache.connect();
const app = createApp();
const jobTimer = startScheduledJobs();

app.listen(env.PORT, () => {
  console.log(`LoopSpring Backend API running on http://127.0.0.1:${env.PORT}`);
  console.log(`Swagger API Docs available at http://127.0.0.1:${env.PORT}/docs`);
});

async function shutdown() {
  clearInterval(jobTimer);
  await cache.disconnect();
  await sqlClient.end({ timeout: 5 });
  process.exit(0);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
