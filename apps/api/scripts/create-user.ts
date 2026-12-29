import { createInterface } from 'node:readline/promises';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { LEVELS } from '../src/platform/levels.js';
import { migrate } from '../src/platform/migrate.js';

/**
 * Creates an account with any role. The web only ever creates students; teachers and admins start here.
 *   npm run user:create -- --role teacher --email ada@school.org --name "Ada Okafor"
 * The password is read from the terminal (or the M3TA_PASSWORD variable) and is never printed.
 */
function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

const role = arg('role');
const email = arg('email');
const name = arg('name');
const wanted = arg('level');
const level = LEVELS.find((l) => l === wanted) ?? null;
if ((role !== 'student' && role !== 'teacher' && role !== 'admin') || !email || !name || (wanted !== undefined && level === null)) {
  console.error('Usage: npm run user:create -- --role student|teacher|admin --email <email> --name "<full name>" [--level jss1|jss2|jss3|ss1|ss2|ss3]');
  process.exit(1);
}

let password = process.env['M3TA_PASSWORD'];
if (!password) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  password = await rl.question('Password (10+ characters): ');
  rl.close();
}

const config = loadConfig();
const db = createDatabase(config.databaseUrl, { max: 2 });
await migrate(db);
const { auth, app } = await buildApp({ config: { ...config, logLevel: 'silent' }, db });
try {
  const user = await auth.createUser({ email, name, role, password, level });
  console.log(`Created ${user.role} ${user.email} (${user.id})`);
} catch (error) {
  // For example "That e-mail already has an account."
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await app.close();
  await db.close();
}
