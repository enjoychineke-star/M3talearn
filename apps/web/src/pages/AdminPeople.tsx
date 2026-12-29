import { useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import type { AdminSchool, AdminStudent, AdminSubscription, AdminTeacher, PlanName, SchoolOption } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { AdminField, AdminList, ago, money, shortDate, StateChip } from '../ui/AdminList';
import { ConfirmButton } from '../ui/ConfirmButton';
import { EMAIL } from '../ui/Form';
import { Icon } from '../ui/Icon';
import { useToast } from '../ui/Toasts';

export const PLAN: Readonly<Record<PlanName, string>> = { free: 'Free', pro: 'Student Pro', school: 'School', campus: 'School group' };
const PLANS = Object.entries(PLAN);
const PERSON = [['active', 'Active'], ['suspended', 'Suspended']] as const;
type Errors = Readonly<Record<string, string>>;
const problems = (e: unknown): Errors => (e instanceof ApiError && Object.keys(e.fields).length > 0 ? e.fields : { all: messageOf(e) });

/** Suspending, re-activating, and reading the list again after any change. */
function useChanges(kind: 'schools' | 'teachers' | 'students', onChange: () => void) {
  const toast = useToast();
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const changed = (message: string) => {
    toast(message);
    setVersion((v) => v + 1);
    onChange();
  };
  const toggle = async (row: { id: string; name: string; status: string }) => {
    const status = row.status === 'suspended' ? 'active' : 'suspended';
    setBusy(true);
    try {
      await api('POST', `/admin/${kind}/${row.id}/status`, { status });
      changed(`${row.name} ${status === 'suspended' ? 'suspended' : 're-activated'}.`);
    } catch (e) {
      toast(messageOf(e));
    }
    setBusy(false);
  };
  const button = (row: { id: string; name: string; status: string }) => {
    const verb = row.status === 'suspended' ? 'Re-activate' : 'Suspend';
    return <ConfirmButton key={verb} small label={verb} confirm={`Press again to ${verb.toLowerCase()}`} name={row.name} disabled={busy} onConfirm={() => void toggle(row)} />;
  };
  return { version, changed, button };
}

/* ------------------------------------------------------------------ schools */

function SchoolForm({ school, onDone, onCancel }: { school: AdminSchool | null; onDone: (message: string) => void; onCancel: () => void }) {
  const [form, setForm] = useState({
    name: school?.name ?? '', city: school?.city ?? '', country: school?.country ?? 'Nigeria', plan: school?.plan ?? 'school',
    status: school?.status === 'active' ? 'active' : 'trial', seats: String(school?.seats ?? 0),
  });
  const [wrong, setWrong] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLInputElement>(null);
  useEffect(() => top.current?.focus(), []);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [key]: e.target.value });
    setWrong({});
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const seats = Number(form.seats);
    const bad: Record<string, string> = {};
    if (form.name.trim().length < 2) bad['name'] = 'Use at least 2 characters.';
    if (!form.seats.trim() || !Number.isInteger(seats) || seats < 0) bad['seats'] = 'Use a whole number, 0 or more.';
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    setBusy(true);
    try {
      await api(school ? 'PUT' : 'POST', `/admin/schools${school ? `/${school.id}` : ''}`, { ...form, seats });
      onDone(school ? `${form.name.trim()} saved.` : `${form.name.trim()} added.`);
    } catch (e) {
      setWrong(problems(e));
      setBusy(false);
    }
  };
  return (
    <form className="acard" noValidate aria-labelledby="school-form" onSubmit={(e) => void submit(e)}>
      <header className="acard__head"><h2 id="school-form">{school ? `Edit ${school.name}` : 'Add a school'}</h2></header>
      <div className="compose__grid">
        <AdminField label="School name" wide error={wrong['name']}>{(p) => <input {...p} ref={top} type="text" maxLength={120} autoComplete="off" value={form.name} onChange={set('name')} />}</AdminField>
        <AdminField label="City" error={wrong['city']}>{(p) => <input {...p} type="text" maxLength={80} autoComplete="off" value={form.city} onChange={set('city')} />}</AdminField>
        <AdminField label="Country" error={wrong['country']}>{(p) => <input {...p} type="text" maxLength={80} autoComplete="off" value={form.country} onChange={set('country')} />}</AdminField>
        <AdminField label="Student places" hint="How many students the school has paid for. 0 if not agreed yet." error={wrong['seats']}>{(p) => <input {...p} type="number" min={0} step={1} value={form.seats} onChange={set('seats')} />}</AdminField>
        <AdminField label="Plan">{(p) => <select {...p} value={form.plan} onChange={set('plan')}>{PLANS.filter(([id]) => id !== 'pro' || school?.plan === 'pro').map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}</AdminField>
        {school?.status !== 'suspended' && <AdminField label="Status">{(p) => <select {...p} value={form.status} onChange={set('status')}><option value="trial">Trial</option><option value="active">Active</option></select>}</AdminField>}
      </div>
      <p className="field__error" role="alert">{wrong['all']}</p>
      <div className="compose__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">{school ? 'Save school' : 'Add school'}</span></button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}><span className="btn__label">Cancel</span></button>
      </div>
    </form>
  );
}

export function Schools({ onChange }: { onChange: () => void }) {
  const { version, changed, button } = useChanges('schools', onChange);
  const [editing, setEditing] = useState<AdminSchool | 'new' | null>(null);
  return (
    <>
      {editing ? (
        <SchoolForm key={editing === 'new' ? 'new' : editing.id} school={editing === 'new' ? null : editing} onCancel={() => setEditing(null)} onDone={(m) => { setEditing(null); changed(m); }} />
      ) : <div><button type="button" className="btn btn--secondary" onClick={() => setEditing('new')}><Icon name="i-plus" /><span className="btn__label">Add a school</span></button></div>}
      <AdminList<AdminSchool>
        path="/admin/schools" noun="schools" searchFor="Search by school or city" version={version} empty="There are no schools yet. Add the first one above."
        statuses={[...PERSON, ['trial', 'Trial']]} filterLabel="Plan" filters={PLANS as [string, string][]}
        columns={[
          { label: 'School', sort: 'name', cell: (s) => <>{s.name}<span className="sub">{[s.city, s.country].filter(Boolean).join(', ')}</span></> },
          { label: 'Plan', sort: 'plan', cell: (s) => <span className="chip chip--plain">{PLAN[s.plan]}</span> },
          { label: 'Status', sort: 'status', cell: (s) => <StateChip state={s.status} /> },
          { label: 'Teachers', sort: 'teachers', className: 'num', cell: (s) => s.teachers },
          { label: 'Students', sort: 'students', className: 'num', cell: (s) => <>{s.students}{s.seats > 0 && <span className="sub">of {s.seats.toLocaleString()} places</span>}</> },
          { label: 'Average', className: 'num', cell: (s) => (s.avgScore === null ? '–' : `${s.avgScore}%`) },
          { label: 'Added', sort: 'joined', className: 'nowrap', cell: (s) => shortDate(s.createdAt) },
        ]}
        actions={(s) => <><button type="button" className="btn btn--ghost btn--sm" aria-label={`Edit ${s.name}`} onClick={() => setEditing(s)}><span className="btn__label">Edit</span></button>{button(s)}</>}
      />
    </>
  );
}

/* ------------------------------------------------------------------ teachers and students */

function InviteTeacher({ schools, onDone, onCancel }: { schools: SchoolOption[]; onDone: (message: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [schoolId, setSchoolId] = useState('');
  const [wrong, setWrong] = useState<Errors>({});
  const [busy, setBusy] = useState(false);
  const top = useRef<HTMLInputElement>(null);
  useEffect(() => top.current?.focus(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const bad: Record<string, string> = {};
    if (name.trim().length < 2) bad['name'] = 'Enter their name.';
    if (!EMAIL.test(email.trim())) bad['email'] = 'Enter a valid email address.';
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    setBusy(true);
    try {
      await api('POST', '/admin/teachers', { name: name.trim(), email: email.trim(), ...(schoolId ? { schoolId } : {}) });
      onDone(`${name.trim()} added. We're emailing them a link to choose a password.`);
    } catch (e) {
      setWrong(problems(e));
      setBusy(false);
    }
  };
  return (
    <form className="acard" noValidate aria-labelledby="invite-form" onSubmit={(e) => void submit(e)}>
      <header className="acard__head"><div><h2 id="invite-form">Add a teacher</h2><p className="acard__sub">They get an email with a link to choose their own password. The link works for 7 days.</p></div></header>
      <div className="compose__grid">
        <AdminField label="Full name" error={wrong['name']}>{(p) => <input {...p} ref={top} type="text" maxLength={80} autoComplete="off" value={name} onChange={(e) => { setName(e.target.value); setWrong({}); }} />}</AdminField>
        <AdminField label="Email" error={wrong['email']}>{(p) => <input {...p} type="email" maxLength={254} autoComplete="off" value={email} onChange={(e) => { setEmail(e.target.value); setWrong({}); }} />}</AdminField>
        <AdminField label="School" error={wrong['schoolId']}>{(p) => <select {...p} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}><option value="">No school</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</AdminField>
      </div>
      <p className="field__error" role="alert">{wrong['all']}</p>
      <div className="compose__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><Icon name="i-mail" /><span className="btn__label">Add and send email</span></button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}><span className="btn__label">Cancel</span></button>
      </div>
    </form>
  );
}

function ChangeSchool({ kind, person, schools, onDone, onCancel }: { kind: 'teachers' | 'students'; person: AdminTeacher | AdminStudent; schools: SchoolOption[]; onDone: (message: string) => void; onCancel: () => void }) {
  const now = schools.find((s) => s.name === person.school)?.id ?? '';
  const [schoolId, setSchoolId] = useState(now);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLSelectElement>(null);
  useEffect(() => box.current?.focus(), []);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (schoolId === now) return onCancel();
    setBusy(true);
    try {
      await api('PUT', `/admin/${kind}/${person.id}/school`, { schoolId: schoolId || null });
      onDone(schoolId ? `${person.name} is now in ${schools.find((s) => s.id === schoolId)?.name ?? 'that school'}.` : `${person.name} is no longer in a school.`);
    } catch (e) {
      setProblem(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <form className="acard" aria-labelledby="move-form" onSubmit={(e) => void submit(e)}>
      <header className="acard__head"><div><h2 id="move-form">Change school for {person.name}</h2><p className="acard__sub">Their classes and results stay as they are.</p></div></header>
      <AdminField label="School" error={problem}>{(p) => <select {...p} ref={box} value={schoolId} onChange={(e) => setSchoolId(e.target.value)}><option value="">No school</option>{schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</AdminField>
      <div className="compose__actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Save school</span></button>
        <button type="button" className="btn btn--ghost" onClick={onCancel}><span className="btn__label">Cancel</span></button>
      </div>
    </form>
  );
}

export function People({ kind, onChange }: { kind: 'teachers' | 'students'; onChange: () => void }) {
  const { version, changed, button } = useChanges(kind, onChange);
  const { data } = useLoad<{ schools: SchoolOption[] }>('/admin/school-options');
  const [moving, setMoving] = useState<AdminTeacher | AdminStudent | null>(null);
  const [inviting, setInviting] = useState(false);
  const schools = data?.schools ?? [];
  const close = () => { setMoving(null); setInviting(false); };
  const done = (message: string) => { close(); changed(message); };
  const shared = {
    noun: kind, searchFor: 'Search by name or school', version, statuses: PERSON, filterLabel: 'School',
    filters: [['none', 'No school'], ...schools.map((s) => [s.id, s.name])] as [string, string][],
    actions: (p: AdminTeacher | AdminStudent) => <><button type="button" className="btn btn--ghost btn--sm" aria-label={`Change school: ${p.name}`} disabled={!data} onClick={() => { setInviting(false); setMoving(p); }}><span className="btn__label">Change school</span></button>{button(p)}</>,
  };
  return (
    <>
      {moving && <ChangeSchool key={moving.id} kind={kind} person={moving} schools={schools} onDone={done} onCancel={close} />}
      {inviting && <InviteTeacher schools={schools} onDone={done} onCancel={close} />}
      {kind === 'teachers' && !inviting && !moving && <div><button type="button" className="btn btn--secondary" onClick={() => setInviting(true)}><Icon name="i-plus" /><span className="btn__label">Add a teacher</span></button></div>}
      {kind === 'teachers' ? (
        <AdminList<AdminTeacher>
          {...shared} path="/admin/teachers" empty="There are no teachers yet. Add the first one above."
          columns={[
            { label: 'Teacher', sort: 'name', cell: (t) => t.name },
            { label: 'School', sort: 'school', cell: (t) => t.school },
            { label: 'Classes', sort: 'classes', className: 'num', cell: (t) => t.classes },
            { label: 'Students', sort: 'students', className: 'num', cell: (t) => t.students },
            { label: 'Last active', sort: 'active', className: 'nowrap', cell: (t) => ago(t.lastActiveDays) },
            { label: 'Status', sort: 'status', cell: (t) => <StateChip state={t.status} /> },
          ]}
        />
      ) : (
        <AdminList<AdminStudent>
          {...shared} path="/admin/students" empty="No student has signed up yet."
          columns={[
            { label: 'Student', sort: 'name', cell: (s) => s.name },
            { label: 'School', sort: 'school', cell: (s) => s.school ?? 'Independent' },
            { label: 'Class', className: 'nowrap', cell: (s) => s.grade },
            { label: 'Average', sort: 'average', className: 'num', cell: (s) => (s.average === null ? '–' : `${s.average}%`) },
            { label: 'Plan', cell: (s) => <span className="chip chip--plain">{PLAN[s.plan]}</span> },
            { label: 'Last active', sort: 'active', className: 'nowrap', cell: (s) => ago(s.lastActiveDays) },
            { label: 'Status', sort: 'status', cell: (s) => <StateChip state={s.status} /> },
          ]}
        />
      )}
    </>
  );
}

/* ------------------------------------------------------------------ subscriptions */

export function Subscriptions({ currency }: { currency: string }) {
  return (
    <AdminList<AdminSubscription>
      path="/admin/subscriptions" noun="subscriptions" searchFor="Search by school or student" empty="There are no subscriptions yet. They appear here once online payments are connected."
      statuses={[['active', 'Active'], ['trialing', 'Trial'], ['past_due', 'Past due'], ['canceled', 'Ended']]} filterLabel="Plan" filters={PLANS.filter(([id]) => id !== 'free') as [string, string][]}
      columns={[
        { label: 'Subscriber', sort: 'subscriber', cell: (s) => <>{s.subscriber}<span className="sub">{s.type === 'school' ? 'School' : 'Student'}</span></> },
        { label: 'Plan', sort: 'plan', cell: (s) => <span className="chip chip--plain">{PLAN[s.plan]}</span> },
        { label: 'Places', className: 'num', cell: (s) => s.seats.toLocaleString() },
        { label: 'Per month', sort: 'amount', className: 'num', cell: (s) => money(s.amountCents, currency, true) },
        { label: 'Status', sort: 'status', cell: (s) => <StateChip state={s.status} /> },
        { label: 'Renews', sort: 'renews', className: 'nowrap', cell: (s) => (s.renewsAt ? shortDate(s.renewsAt) : '–') },
      ]}
    />
  );
}
