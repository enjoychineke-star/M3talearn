import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/platform/config.js';
import { createDatabase } from '../src/platform/db.js';
import { migrate } from '../src/platform/migrate.js';

/**
 * Operator tool for schools and plans, until a signup flow and a payment provider exist.
 *
 *   npm run school -- create --name "Greenfield College" --city Lagos --country Nigeria --plan school --status active --seats 200
 *   npm run school -- add --school "Greenfield College" --email ada@school.org [--grade "Grade 10"]
 *   npm run school -- subscribe --school "Greenfield College" --plan school --seats 200 --amount 80000     (amount: cents per month)
 *   npm run school -- subscribe --student-email amara@school.org --plan pro --amount 800
 *   npm run school -- cancel --subscription <id>
 */
const args = process.argv.slice(2);
const command = args[0];
const flag = (name: string): string | undefined => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const need = (name: string): string => {
  const v = flag(name);
  if (!v) {
    console.error(`Missing --${name}. See the usage at the top of scripts/school.ts.`);
    process.exit(1);
  }
  return v;
};
const whole = (name: string, fallback?: number): number => {
  const raw = flag(name);
  if (raw === undefined && fallback !== undefined) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0) {
    console.error(`--${name} must be a whole number, 0 or more.`);
    process.exit(1);
  }
  return n;
};
const plan = (): 'pro' | 'school' | 'campus' => {
  const p = need('plan');
  if (p !== 'pro' && p !== 'school' && p !== 'campus') {
    console.error('--plan must be pro, school or campus.');
    process.exit(1);
  }
  return p;
};

const config = loadConfig();
const db = createDatabase(config.databaseUrl, { max: 2 });
await migrate(db);
const { admin, auth, app } = await buildApp({ config: { ...config, logLevel: 'silent' }, db });
try {
  if (command === 'create') {
    const status = flag('status') === 'active' ? 'active' : 'trial';
    const planFlag = flag('plan');
    const chosen = planFlag === 'free' || planFlag === 'pro' || planFlag === 'school' || planFlag === 'campus' ? planFlag : 'school';
    const school = await admin.createSchool({ name: need('name'), ...(flag('city') ? { city: need('city') } : {}), ...(flag('country') ? { country: need('country') } : {}), plan: chosen, status, seats: whole('seats', 0) });
    console.log(`Created school ${school.name} (${school.id})`);
  } else if (command === 'add') {
    const school = await admin.findSchool(need('school'));
    if (!school) throw new Error('No such school.');
    const user = await auth.findByEmail(need('email'));
    if (!user) throw new Error('No account with that e-mail.');
    if (user.role !== 'teacher' && user.role !== 'student') throw new Error('Only teachers and students can belong to a school.');
    await admin.assignMember({ userId: user.id, role: user.role, schoolId: school.id, ...(flag('grade') ? { grade: need('grade') } : {}) });
    console.log(`Added ${user.name} (${user.role}) to ${school.name}`);
  } else if (command === 'subscribe') {
    const schoolName = flag('school');
    const studentEmail = flag('student-email');
    if (!schoolName === !studentEmail) throw new Error('Give either --school or --student-email.');
    let subscriberId: string;
    if (schoolName) {
      const school = await admin.findSchool(schoolName);
      if (!school) throw new Error('No such school.');
      subscriberId = school.id;
    } else {
      const user = await auth.findByEmail(studentEmail ?? '');
      if (!user || user.role !== 'student') throw new Error('No student with that e-mail.');
      subscriberId = user.id;
    }
    const made = await admin.createSubscription({ subscriberType: schoolName ? 'school' : 'student', subscriberId, plan: plan(), seats: whole('seats', 1), amountCents: whole('amount') });
    console.log(`Created subscription ${made.id}`);
  } else if (command === 'cancel') {
    await admin.cancelSubscription(need('subscription'));
    console.log('Canceled.');
  } else {
    console.error('Commands: create | add | subscribe | cancel. See the usage at the top of scripts/school.ts.');
    process.exitCode = 1;
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await app.close();
  await db.close();
}
