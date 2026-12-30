import { buildApp } from './app.js';
import { createDatabase } from './platform/db.js';
import { migrate } from './platform/migrate.js';
import { vercelConfig, vercelDatabaseUrl } from './platform/vercel-config.js';

/**
 * Gets the online database ready for this version: tables, syllabus and question bank. Runs once per deployment, while
 * building. If anything is missing the build stops here, and the version that is already online stays online.
 */
if (!vercelDatabaseUrl(process.env)) throw new Error('No database is connected to this Vercel project. Connect one (Storage tab), then deploy again.');
const config = vercelConfig(process.env);
const db = createDatabase(config.databaseUrl, { max: 2 });
try {
  const ran = await migrate(db);
  const { app, loadQuestionBank } = await buildApp({ config, db });
  const bank = await loadQuestionBank();
  await app.close();
  console.log(`Database ready: ${ran.length} new migrations, ${bank.questions} questions${bank.changed ? ' (updated)' : ''}.`);
} finally {
  await db.close();
}
