import { buildApp } from './app.js';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { JobRunner } from './platform/jobs.js';
import { migrate } from './platform/migrate.js';

/** The background process: sends e-mail and runs clean-up. Same code, same database, no HTTP port. */
const config = loadConfig();
if (config.env === 'production' && !config.smtpUrl) throw new Error('SMTP_URL is required in production, or no e-mail would ever be sent');
const db = createDatabase(config.databaseUrl, { max: 4 });
await migrate(db);
const { app, registerWorker } = await buildApp({ config, db });
const runner = new JobRunner(db, app.log);
registerWorker(runner);
runner.start();
app.log.info('worker started');

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'worker stopping');
  await runner.stop();
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
