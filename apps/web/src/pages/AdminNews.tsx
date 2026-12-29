import { useState, type FormEvent } from 'react';
import { api, ApiError, messageOf } from '../lib/api';
import { count } from '../lib/format';
import type { AdminAnnouncement, SchoolOption } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { AdminField, shortDate, StateChip } from '../ui/AdminList';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { useToast } from '../ui/Toasts';

const EMPTY = { title: '', body: '', audience: 'everyone', schoolId: '', level: 'info' };

/** Writing announcements, and taking them down again. */
export function News({ onChange }: { onChange: () => void }) {
  const toast = useToast();
  const { data, error, reload } = useLoad<{ announcements: AdminAnnouncement[] }>('/admin/announcements');
  const { data: options } = useLoad<{ schools: SchoolOption[] }>('/admin/school-options');
  const [form, setForm] = useState(EMPTY);
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) => {
    setForm({ ...form, [key]: e.target.value });
    setWrong({});
  };
  const publish = async (event: FormEvent) => {
    event.preventDefault();
    const bad: Record<string, string> = {};
    if (form.title.trim().length < 3) bad['title'] = 'Give it a title of at least 3 characters.';
    if (form.body.trim().length < 10) bad['body'] = 'Write at least 10 characters so people know what to do.';
    if (form.audience === 'school' && !form.schoolId) bad['schoolId'] = 'Choose which school should see it.';
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    setBusy(true);
    try {
      const { schoolId, ...rest } = form;
      const made = await api<AdminAnnouncement>('POST', '/admin/announcements', { ...rest, title: form.title.trim(), body: form.body.trim(), ...(form.audience === 'school' ? { schoolId } : {}) });
      setForm(EMPTY);
      toast(`Published to ${made.audienceLabel}.`);
      onChange();
      await reload();
    } catch (e) {
      setWrong(e instanceof ApiError && Object.keys(e.fields).length > 0 ? e.fields : { all: messageOf(e) });
    }
    setBusy(false);
  };
  const withdraw = async (a: AdminAnnouncement) => {
    try {
      await api('POST', `/admin/announcements/${a.id}/withdraw`);
      toast('Announcement withdrawn. People stop seeing it.');
      onChange();
    } catch (e) {
      toast(messageOf(e));
    }
    await reload();
  };
  const list = data?.announcements;
  const live = list?.filter((a) => a.status === 'live').length ?? 0;
  return (
    <>
      <form className="acard" noValidate aria-labelledby="news-form" onSubmit={(e) => void publish(e)}>
        <header className="acard__head"><div><h2 id="news-form">New announcement</h2><p className="acard__sub">It appears at the top of people’s pages until they dismiss it or you withdraw it.</p></div></header>
        <div className="compose__grid">
          <AdminField label="Title" wide error={wrong['title']}>{(p) => <input {...p} type="text" maxLength={80} autoComplete="off" placeholder="Mock exam week starts Monday" value={form.title} onChange={set('title')} />}</AdminField>
          <AdminField label="Message" wide hint={`${form.body.length} / 600`} error={wrong['body']}>{(p) => <textarea {...p} rows={4} maxLength={600} placeholder="What do people need to know, and what should they do?" value={form.body} onChange={set('body')} />}</AdminField>
          <AdminField label="Send to">{(p) => <select {...p} value={form.audience} onChange={set('audience')}><option value="everyone">Everyone</option><option value="teachers">All teachers</option><option value="students">All students</option><option value="school">One school</option></select>}</AdminField>
          {form.audience === 'school' && <AdminField label="School" error={wrong['schoolId']}>{(p) => <select {...p} value={form.schoolId} onChange={set('schoolId')}><option value="">Choose a school</option>{options?.schools.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}</AdminField>}
          <fieldset className="field level">
            <legend>Importance</legend>
            {[['info', 'Information'], ['important', 'Important']].map(([value, label]) => <label key={value} className="radio"><input type="radio" name="level" value={value} checked={form.level === value} onChange={set('level')} /><span>{label}</span></label>)}
          </fieldset>
        </div>
        <p className="field__error" role="alert">{wrong['all']}</p>
        <div className="compose__actions"><button type="submit" className="btn btn--primary" disabled={busy}><Icon name="i-megaphone" /><span className="btn__label">Publish announcement</span></button></div>
      </form>
      {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
      {list && (
        <section className="acard" aria-labelledby="news-title">
          <header className="acard__head"><div><h2 id="news-title">Announcements</h2>{list.length > 0 && <p className="acard__sub">{live} live, {list.length - live} withdrawn</p>}</div></header>
          {list.length === 0 ? <p className="empty">You have not published any announcements yet.</p> : (
            <ul className="anns">
              {list.map((a) => (
                <li key={a.id} className={`ann ann--${a.level}${a.status === 'withdrawn' ? ' ann--withdrawn' : ''}`}>
                  <div className="ann__top"><h3 className="ann__title">{a.title}</h3><div className="ann__chips"><span className={`chip chip--${a.level}`}><Icon name={a.level === 'important' ? 'i-alert' : 'i-spark'} />{a.level === 'important' ? 'Important' : 'Information'}</span><StateChip state={a.status} /></div></div>
                  <p className="ann__body">{a.body}</p>
                  <div className="ann__meta"><span>To: {a.audienceLabel}</span><span>{count(a.reach, 'person', 'people')}</span><span>Published {shortDate(a.createdAt)} by {a.createdBy}</span></div>
                  {a.status === 'live' && <div><ConfirmButton small label="Withdraw" confirm="Press again to withdraw" name={a.title} onConfirm={() => void withdraw(a)} /></div>}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
