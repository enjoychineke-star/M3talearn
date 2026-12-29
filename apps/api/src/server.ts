import { buildApp } from './app.js';
import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { migrate } from './platform/migrate.js';

const config = loadConfig();
const db = createDatabase(config.databaseUrl);

const ran = await migrate(db);
const { app, loadQuestionBank } = await buildApp({ config, db });
const bank = await loadQuestionBank();
if (bank.changed) app.log.info({ questions: bank.questions }, 'loaded the question bank');
if (ran.length > 0) app.log.info({ migrations: ran }, 'applied migrations');

if (config.env === 'production' && !config.smtpUrl) app.log.warn('SMTP_URL is empty: password-reset e-mails will not reach anyone');

const shutdown = async (signal: string): Promise<void> => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.close();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ port: config.port, host: '0.0.0.0' });
