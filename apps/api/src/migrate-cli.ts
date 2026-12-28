import { loadConfig } from './platform/config.js';
import { createDatabase } from './platform/db.js';
import { migrate } from './platform/migrate.js';

const db = createDatabase(loadConfig().databaseUrl, { max: 1 });
const ran = await migrate(db);
console.log(ran.length > 0 ? `Applied:\n  ${ran.join('\n  ')}` : 'Database is up to date.');
await db.close();
