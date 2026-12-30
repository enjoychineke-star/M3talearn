import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count } from '../lib/format';
import { useUser } from '../lib/session';
import { LEVEL_NAMES, LEVELS, type Author, type Challengeable, type CommunityHome, type Deck, type Feed, type Held, type NoteList, type Post, type PostKind } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import communityCss from '../styles/community.css?url';
import studykitCss from '../styles/studykit.css?url';
import { KIND, KindBadge, nameOf, Rules, since } from '../ui/Community';
import { Icon } from '../ui/Icon';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const KINDS: readonly PostKind[] = ['question', 'note', 'deck', 'challenge'];
const ASK: Readonly<Record<PostKind, string>> = { question: 'Ask a question', note: 'Share a note', deck: 'Share flashcards', challenge: 'Challenge others' };

/** The things of one's own that can be shared, for the pick list. */
function useOwn(kind: PostKind) {
  const { data, error, reload } = useLoad<Partial<NoteList> & { decks?: Deck[]; quizzes?: Challengeable[] }>(kind === 'deck' ? '/flashcards/decks' : kind === 'challenge' ? '/community/challengeable' : '/notes');
  const options = kind === 'deck' ? data?.decks?.map((d) => [d.id, `${d.title} (${count(d.total, 'card')})`] as const)
    : kind === 'challenge' ? data?.quizzes?.map((q) => [q.quizId, `${q.topic}: ${q.correct} of ${q.total}`] as const)
    : data?.notes?.map((n) => [n.id, n.title] as const);
  return { options, error, reload };
}

function PickOwn({ kind, value, onChange, error }: { kind: Exclude<PostKind, 'question'>; value: string; onChange: (id: string) => void; error: string | undefined }) {
  const own = useOwn(kind);
  const [label, none, to, go] = {
    note: ['Which note?', 'You have no notes yet.', '/notes', 'Write one'],
    deck: ['Which deck?', 'You have no flashcards yet.', '/flashcards', 'Make some'],
    challenge: ['Which quiz?', 'Finish a quiz on one topic first. Quizzes from the last two weeks appear here.', '/quiz', 'Take a quiz'],
  }[kind] as [string, string, string, string];
  if (own.error) return <Notice onRetry={() => void own.reload()}>{own.error.message}</Notice>;
  if (own.options?.length === 0) return <p className="empty">{none} <Link to={to}>{go}</Link></p>;
  return (
    <div className="field">
      <label htmlFor="own">{label}</label>
      <select id="own" value={value} disabled={!own.options} aria-invalid={error ? true : undefined} aria-describedby="own-error" onChange={(e) => onChange(e.target.value)}>
        <option value="">{own.options ? 'Choose one' : 'Loading…'}</option>
        {own.options?.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
      </select>
      <p className="field__error" id="own-error" role="alert">{error}</p>
    </div>
  );
}

function Compose({ subjects, onClose }: { subjects: readonly string[]; onClose: () => void }) {
  const go = useNavigate();
  const [kind, setKind] = useState<PostKind>('question');
  const [subject, setSubject] = useState('');
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [own, setOwn] = useState('');
  const [wrong, setWrong] = useState<Readonly<Record<string, string>>>({});
  const [busy, setBusy] = useState(false);
  const [held, setHeld] = useState('');

  const share = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const bad: Record<string, string> = {};
    if (kind !== 'challenge' && !subject) bad['subject'] = 'Choose a subject.';
    if (kind === 'question' && title.trim().length < 5) bad['title'] = 'Write your question (at least 5 characters).';
    if (kind !== 'question' && !own) bad['own'] = 'Choose what to share.';
    setWrong(bad);
    if (Object.keys(bad).length > 0) return;
    setBusy(true);
    try {
      const made = await api<{ id: string } | Held>('POST', '/community/posts',
        kind === 'question' ? { kind, subject, title: title.trim(), body: body.trim() } : kind === 'challenge' ? { kind, quizId: own } : { kind, subject, [`${kind}Id`]: own });
      if ('held' in made) setHeld(made.message);
      else void go(`/community/${made.id}`);
    } catch (error) {
      setWrong(error instanceof ApiError && Object.keys(error.fields).length > 0 ? error.fields : { all: messageOf(error) });
    }
    setBusy(false);
  };
  if (held) return <section className="acard kind-words" role="alert"><Icon name="i-shield" /><p>{held}</p><button type="button" className="btn btn--secondary btn--sm" onClick={onClose}><span className="btn__label">Close</span></button></section>;
  return (
    <form className="acard compose" noValidate aria-label="New post" onSubmit={(e) => void share(e)}>
      <fieldset className="kinds">
        <legend>What do you want to do?</legend>
        {KINDS.map((k) => <label key={k}><input type="radio" name="kind" checked={kind === k} onChange={() => { setKind(k); setOwn(''); setWrong({}); }} /><span><Icon name={KIND[k][1]} />{ASK[k]}</span></label>)}
      </fieldset>
      {kind !== 'challenge' && (
        <div className="field">
          <label htmlFor="subject">Subject</label>
          <select id="subject" value={subject} aria-invalid={wrong['subject'] ? true : undefined} aria-describedby="subject-error" onChange={(e) => { setSubject(e.target.value); setWrong({}); }}><option value="">Choose a subject</option>{subjects.map((s) => <option key={s}>{s}</option>)}</select>
          <p className="field__error" id="subject-error" role="alert">{wrong['subject']}</p>
        </div>
      )}
      {kind === 'question' ? (
        <>
          <div className="field">
            <label htmlFor="ask-title">Your question</label>
            <input id="ask-title" type="text" maxLength={200} autoComplete="off" placeholder="For example: Why does ice float on water?" value={title} aria-invalid={wrong['title'] ? true : undefined} aria-describedby="title-error" onChange={(e) => { setTitle(e.target.value); setWrong({}); }} />
            <p className="field__error" id="title-error" role="alert">{wrong['title']}</p>
          </div>
          <div className="field">
            <label htmlFor="ask-body">More detail (optional)</label>
            <textarea id="ask-body" rows={4} maxLength={3000} placeholder="What have you tried? Where did you get stuck?" value={body} aria-invalid={wrong['body'] ? true : undefined} aria-describedby="body-error" onChange={(e) => { setBody(e.target.value); setWrong({}); }} />
            <p className="field__error" id="body-error" role="alert">{wrong['body']}</p>
          </div>
        </>
      ) : <PickOwn key={kind} kind={kind} value={own} error={wrong['own']} onChange={(id) => { setOwn(id); setWrong({}); }} />}
      {(kind === 'note' || kind === 'deck') && <p className="compose__note">You share a copy as it is now. Changes you make later stay yours.</p>}
      {kind === 'challenge' && <p className="compose__note">Others take a quiz of the same length on the same topic and try to beat your score.</p>}
      <p className="field__error" role="alert">{wrong['all']}</p>
      <div className="actions">
        <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">{ASK[kind]}</span></button>
        <button type="button" className="btn btn--ghost" onClick={onClose}><span className="btn__label">Cancel</span></button>
      </div>
    </form>
  );
}

const reach = (p: Post): string => (p.kind === 'challenge' ? count(p.answers, 'try', 'tries') : count(p.answers, p.kind === 'question' ? 'answer' : 'comment'));
export const STATUS_WORDS: Readonly<Record<string, string>> = { held: 'Only the M3taLearn team can see this', hidden: 'Hidden while an admin checks it', removed: 'Removed by an admin' };

function PostItem({ post }: { post: Post }) {
  return (
    <li className="post">
      <div className="post__top"><KindBadge kind={post.kind} /><span className="badge">{post.subject}</span>{post.solved && <span className="badge badge--ai"><Icon name="i-check" />Solved</span>}{STATUS_WORDS[post.status] && <span className="badge badge--basic">{STATUS_WORDS[post.status]}</span>}</div>
      <h3><Link to={`/community/${post.id}`}>{post.title}</Link></h3>
      {post.body && <p className="post__body">{post.body}</p>}
      {post.kind === 'deck' && <p className="post__body">{count(post.cardCount, 'card')}</p>}
      {post.kind === 'challenge' && <p className="post__body">Scored {post.correct} of {post.total}. Can you beat it?</p>}
      <p className="post__meta">{nameOf(post.author)} · {since(post.createdAt)} · {reach(post)}{post.helpful > 0 && ` · helped ${post.helpful}`}</p>
    </li>
  );
}

function Blocked() {
  const toast = useToast();
  const { data, reload } = useLoad<{ blocked: (Author & { key: string })[] }>('/community/blocks');
  if (!data || data.blocked.length === 0) return null;
  const undo = async (key: string, name: string) => {
    try {
      await api('DELETE', `/community/blocks/${key}`);
      toast(`You can see ${name} again.`);
    } catch (error) {
      toast(messageOf(error));
    }
    await reload();
  };
  return (
    <section className="acard" aria-labelledby="blocked-title">
      <h2 id="blocked-title">People you blocked</h2>
      <ul className="people">{data.blocked.map((b) => <li key={b.key}><span>{nameOf(b)}</span><button type="button" className="btn btn--ghost btn--sm" aria-label={`Unblock ${b.name}`} onClick={() => void undo(b.key, b.name)}><span className="btn__label">Unblock</span></button></li>)}</ul>
    </section>
  );
}

export function Community() {
  useTitle('Community');
  const user = useUser();
  const student = user.role === 'student';
  const home = useLoad<CommunityHome>('/community');
  const [filter, setFilter] = useState({ kind: '', subject: '', level: '', mine: '' });
  const feed = useLoad<Feed>(`/community/posts?${new URLSearchParams(filter)}`);
  /** Older posts, for one answer of the feed only: after a new filter they no longer belong. */
  const [older, setOlder] = useState<Feed & { version: number }>({ version: -1, posts: [], next: null });
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const toast = useToast();
  const more = older.version === feed.version ? older : null;
  const next = more ? more.next : (feed.data?.next ?? null);
  const set = (key: keyof typeof filter) => (e: { target: { value: string } }) => setFilter({ ...filter, [key]: e.target.value });
  const showOlder = async () => {
    setBusy(true);
    const { version } = feed;
    try {
      const found = await api<Feed>('GET', `/community/posts?${new URLSearchParams({ ...filter, before: String(next) })}`);
      setOlder({ version, posts: [...(more?.posts ?? []), ...found.posts], next: found.next });
    } catch (error) {
      toast(messageOf(error));
    }
    setBusy(false);
  };
  const h = home.data;
  const posts = feed.data ? [...feed.data.posts, ...(more?.posts ?? [])] : null;
  const narrowed = Object.values(filter).some(Boolean);
  return (
    <PageStyles sheets={[studykitCss, communityCss]}>
      <Main className="community" labelledBy="community-title">
        <div className="community__head">
          <div><h1 id="community-title" tabIndex={-1}>Community</h1><p>{student ? 'Ask when you are stuck, help when you can. Others see only your first name and class.' : 'Help students with their questions. They see your first name and that you are a teacher.'}</p></div>
          {student && h?.agreed && !h.mutedUntil && !writing && <button type="button" className="btn btn--primary" onClick={() => setWriting(true)}><Icon name="i-plus" /><span className="btn__label">New post</span></button>}
        </div>
        {home.error && <Notice onRetry={() => void home.reload()}>{home.error.message}</Notice>}
        <div className="community__grid">
          <div className="community__main">
            {h && !h.agreed && <Rules onAgree={() => void home.reload()} />}
            {h?.mutedUntil && <p className="muted-note" role="note"><Icon name="i-pause" />You cannot post at the moment, because something you wrote broke the rules. You can still read.</p>}
            {writing && h && <Compose subjects={h.subjects} onClose={() => { setWriting(false); void feed.reload(); }} />}
            <section aria-label="Posts">
              <div className="filters">
                <div className="field"><label htmlFor="f-kind">Show</label><select id="f-kind" value={filter.kind} onChange={set('kind')}><option value="">Everything</option>{KINDS.map((k) => <option key={k} value={k}>{KIND[k][0].replace(/s?$/, "s")}</option>)}</select></div>
                <div className="field"><label htmlFor="f-subject">Subject</label><select id="f-subject" value={filter.subject} onChange={set('subject')}><option value="">All subjects</option>{h?.subjects.map((s) => <option key={s}>{s}</option>)}</select></div>
                <div className="field"><label htmlFor="f-level">Class</label><select id="f-level" value={filter.level} onChange={set('level')}><option value="">All classes</option>{LEVELS.map((l) => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}</select></div>
                {student && <label className="pick"><input type="checkbox" checked={filter.mine === '1'} onChange={(e) => setFilter({ ...filter, mine: e.target.checked ? '1' : '' })} /><span>Only mine</span></label>}
              </div>
              {feed.error && <Notice onRetry={() => void feed.reload()}>{feed.error.message}</Notice>}
              {!posts && !feed.error && <p className="status" role="status">Loading posts…</p>}
              {posts?.length === 0 && (narrowed
                ? <div className="acard"><p className="empty">Nothing here matches that.</p><button type="button" className="btn btn--secondary btn--sm" onClick={() => setFilter({ kind: '', subject: '', level: '', mine: '' })}><span className="btn__label">Clear filters</span></button></div>
                : <p className="acard empty">{student ? 'Nobody has posted yet. Be the first to ask something.' : 'Nobody has posted yet.'}</p>)}
              {posts && posts.length > 0 && <ul className="posts">{posts.map((p) => <PostItem key={p.id} post={p} />)}</ul>}
              {posts && posts.length > 0 && next !== null && <button type="button" className="btn btn--secondary" disabled={busy} onClick={() => void showOlder()}><span className="btn__label">Show older posts</span></button>}
            </section>
          </div>
          <div className="community__side">
            {h && (
              <section className="acard" aria-labelledby="helpers-title">
                <h2 id="helpers-title">Helpers this week</h2>
                {h.helpers.length === 0 ? <p className="empty">{student ? 'Answer a question well and your name appears here.' : 'Students who help others the most appear here.'}</p> : <ol className="people">{h.helpers.map((p, i) => <li key={`${p.name}-${i}`}><span>{nameOf(p)}</span><strong>{count(p.points, 'point')}</strong></li>)}</ol>}
              </section>
            )}
            <Blocked />
          </div>
        </div>
      </Main>
    </PageStyles>
  );
}
