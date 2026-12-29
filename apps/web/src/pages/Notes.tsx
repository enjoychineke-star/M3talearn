import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import { useUser } from '../lib/session';
import { tabStore } from '../lib/store';
import type { Note, NoteList, NoteSummary } from '../lib/types';
import { useTitle } from '../lib/useTitle';
import notesCss from '../styles/notes.css?url';
import studykitCss from '../styles/studykit.css?url';
import { ConfirmButton } from '../ui/ConfirmButton';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';

/** Enough text for flashcards: the server asks for the same. */
const MIN_FOR_CARDS = 80;
const MAX_BODY = 20_000;
const DRAFT = 'm3ta.notes.draft';
const DISCARD = 'You have changes that are not saved. Discard them?';

/** Unsaved work, kept in this tab so that opening another page does not lose it. */
interface Draft { userId: string; note: Note | null; title: string; body: string }
function savedDraft(userId: string): Draft | null {
  try {
    const d = JSON.parse(tabStore.get(DRAFT) ?? 'null') as Draft | null;
    return d && d.userId === userId && typeof d.title === 'string' && typeof d.body === 'string' ? d : null;
  } catch {
    return null;
  }
}

const summaryOf = (n: Note): NoteSummary => ({ id: n.id, title: n.title, preview: n.body.replace(/\s+/g, ' ').slice(0, 140), chars: n.body.length, updatedAt: n.updatedAt });

export function Notes() {
  useTitle('Notes');
  const user = useUser();
  const [params, setParams] = useSearchParams();
  const [draft] = useState(() => savedDraft(user.id));
  const [list, setList] = useState<NoteList | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  /** The saved note being edited, or null for a new one. */
  const [note, setNote] = useState<Note | null>(draft?.note ?? null);
  const [title, setTitle] = useState(draft?.title ?? '');
  const [body, setBody] = useState(draft?.body ?? '');
  const [problem, setProblem] = useState<{ on?: 'title' | 'body'; text: string } | null>(null);
  const [said, setSaid] = useState(draft ? 'Your unsaved changes are back.' : '');
  const [busy, setBusy] = useState(false);
  const titleBox = useRef<HTMLInputElement>(null);
  const bodyBox = useRef<HTMLTextAreaElement>(null);
  const wanted = useRef(draft ? null : params.get('id'));

  const dirty = note ? title !== note.title || body !== note.body : title !== '' || body !== '';

  const fill = (next: Note | null) => {
    setNote(next);
    setTitle(next?.title ?? '');
    setBody(next?.body ?? '');
    setProblem(null);
    setSaid('');
    setParams(next ? { id: next.id } : {}, { replace: true });
  };

  useEffect(() => {
    let live = true;
    const start = async () => {
      setFailed(null);
      try {
        const notes = await api<NoteList>('GET', '/notes');
        if (!live) return;
        setList(notes);
        const id = wanted.current;
        if (!id) return;
        const found = await api<Note>('GET', `/notes/${encodeURIComponent(id)}`).catch((error: unknown) => {
          if (error instanceof ApiError && error.status === 404) return null;
          throw error;
        });
        if (!live) return;
        wanted.current = null;
        fill(found);
        if (!found) setSaid('That note no longer exists.');
      } catch (error) {
        if (live) setFailed(messageOf(error));
      }
    };
    void start();
    return () => {
      live = false;
    };
    // Runs on opening the page and on "Try again" only.
  }, [attempt]);

  useEffect(() => {
    tabStore.set(DRAFT, dirty ? JSON.stringify({ userId: user.id, note, title, body } satisfies Draft) : null);
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty, note, title, body, user.id]);

  const open = async (id: string) => {
    if (busy || note?.id === id || (dirty && !window.confirm(DISCARD))) return;
    setBusy(true);
    setFailed(null);
    try {
      fill(await api<Note>('GET', `/notes/${encodeURIComponent(id)}`));
      titleBox.current?.focus();
    } catch (error) {
      setProblem({ text: messageOf(error) });
    }
    setBusy(false);
  };

  const startNew = () => {
    if (dirty && !window.confirm(DISCARD)) return;
    fill(null);
    titleBox.current?.focus();
  };

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!title.trim()) {
      setProblem({ on: 'title', text: 'Give your note a title.' });
      return titleBox.current?.focus();
    }
    if (!body.trim()) {
      setProblem({ on: 'body', text: 'Write something in the note first.' });
      return bodyBox.current?.focus();
    }
    setProblem(null);
    setBusy(true);
    try {
      const saved = note
        ? await api<Note>('PUT', `/notes/${encodeURIComponent(note.id)}`, { title: title.trim(), body })
        : await api<Note>('POST', '/notes', { title: title.trim(), body });
      setList((l) => l && { ...l, notes: [summaryOf(saved), ...l.notes.filter((n) => n.id !== saved.id)] });
      fill(saved);
      setSaid('Saved.');
    } catch (error) {
      setProblem({ text: messageOf(error) });
    }
    setBusy(false);
  };

  const remove = async () => {
    if (!note || busy) return;
    setBusy(true);
    try {
      await api('DELETE', `/notes/${encodeURIComponent(note.id)}`);
      setList((l) => l && { ...l, notes: l.notes.filter((n) => n.id !== note.id) });
      fill(null);
      setSaid('Note deleted. Flashcards made from it are kept.');
    } catch (error) {
      setProblem({ text: messageOf(error) });
    }
    setBusy(false);
  };

  return (
    <PageStyles sheets={[studykitCss, notesCss]}>
      <Main className="nt" labelledBy="nt-title">
        <div className="nt__head">
          <h1 id="nt-title" tabIndex={-1}>Notes</h1>
          <p className="nt__sub">Write down what you are learning, in your own words. Then make flashcards from a note: every card quotes your note, so you only study what you wrote.</p>
        </div>
        {failed && <Notice onRetry={() => setAttempt(attempt + 1)}>{failed}</Notice>}
        {!list && !failed && <p className="status" role="status">Loading your notes…</p>}
        {list && (
          <div className="layout">
            <section className="acard list" aria-labelledby="list-title">
              <div className="acard__head">
                <div><h2 id="list-title">Your notes</h2><p className="acard__sub">{list.notes.length} of {list.limit} notes</p></div>
                <button type="button" className="btn btn--primary btn--sm" disabled={busy} onClick={startNew}><span className="btn__label">New note</span></button>
              </div>
              {list.notes.length === 0 ? <p className="empty">No notes yet. Give your first one a title and start writing.</p> : (
                <ul className="notes">
                  {list.notes.map((n) => (
                    <li key={n.id}>
                      <button type="button" className="note-item" aria-current={n.id === note?.id ? true : undefined} onClick={() => void open(n.id)}>
                        <span className="note-item__title">{n.title}</span>
                        {n.preview && <span className="note-item__preview">{n.preview}</span>}
                        <span className="note-item__meta">{count(n.chars, 'character')} · {when(n.updatedAt)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="acard editor" aria-label={note ? `Editing ${note.title}` : 'New note'}>
              <form noValidate onSubmit={(e) => void save(e)}>
                <div className="field">
                  <label htmlFor="title">Title</label>
                  <input ref={titleBox} id="title" type="text" maxLength={120} autoComplete="off" placeholder="For example: Photosynthesis" value={title} aria-invalid={problem?.on === 'title' || undefined} aria-describedby="note-problem" onChange={(e) => { setTitle(e.target.value); setSaid(''); setProblem(null); }} />
                </div>
                <div className="field">
                  <label htmlFor="body">Note</label>
                  <textarea ref={bodyBox} id="body" maxLength={MAX_BODY} rows={16} placeholder={'Write or paste your notes here. Full sentences work best: "Chlorophyll is the green pigment that absorbs sunlight."'} value={body} aria-invalid={problem?.on === 'body' || undefined} aria-describedby="note-problem chars" onChange={(e) => { setBody(e.target.value); setSaid(''); setProblem(null); }} />
                  <p className="field__hint" id="chars">{body.length.toLocaleString()} / {MAX_BODY.toLocaleString()}</p>
                </div>
                <p className="field__error" id="note-problem" role="alert">{problem?.text}</p>
                <div className="actions">
                  <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">Save note</span></button>
                  {note && !dirty && note.body.length >= MIN_FOR_CARDS && <Link className="btn btn--secondary" to={`/flashcards?note=${encodeURIComponent(note.id)}`}><span className="btn__label">Make flashcards</span></Link>}
                  {note && <ConfirmButton key={note.id} label="Delete" disabled={busy} onConfirm={() => void remove()} />}
                  <span className="saved" role="status">{said}</span>
                </div>
              </form>
            </section>
          </div>
        )}
      </Main>
    </PageStyles>
  );
}
