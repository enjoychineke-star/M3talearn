import { attachDatabasePool, waitUntil } from '@vercel/functions';
import { buildApp } from './app.js';
import { createDatabase } from './platform/db.js';
import { vercelConfig } from './platform/vercel-config.js';
import { createHandler, type Handler } from './serverless.js';

/** The server on Vercel. The database was made ready by prepare.ts when this version was built. */
const config = vercelConfig(process.env);
const db = createDatabase(config.databaseUrl, { max: 5, idleMs: 5000, onPool: attachDatabasePool });
const platform = await buildApp({ config, db, prepared: true });

const handler: Handler = createHandler({ platform, db, cronSecret: process.env['CRON_SECRET'], later: waitUntil });
export default handler;
