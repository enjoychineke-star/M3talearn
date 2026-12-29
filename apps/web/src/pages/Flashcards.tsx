import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, ApiError, messageOf } from '../lib/api';
import { count, when } from '../lib/format';
import type { Card, Deck, Made, NoteList, StudyCard, Suggestion, Syllabus } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import flashcardsCss from '../styles/flashcards.css?url';
import mathCss from '../styles/math.css?url';
import studykitCss from '../styles/studykit.css?url';
import { ConfirmButton } from '../ui/ConfirmButton';
import { MathText } from '../ui/MathText';
import { Notice } from '../ui/Notice';
import { PageStyles } from '../ui/PageStyles';
import { Main } from '../ui/Shell';
import { useTopicPicker } from '../ui/TopicPicker';

const RATINGS = [['again', 'Again'], ['hard', 'Hard'], ['good', 'Good'], ['easy', 'Easy']] as const;
type Rating = (typeof RATINGS)[number][0];
const ORIGIN: Readonly<Record<Card['origin'], string>> = { ai: 'Made by AI', basic: 'Made from your sentences', you: 'Written by you', topic: 'From the syllabus', mistake: 'From your quiz' };
const DIFFICULTIES = [['easy', 'Easy'], ['medium', 'Medium'], ['hard', 'Hard']] as const;
type Source = 'note' | 'topic' | 'mistakes';
const sourceOf = (deck: Deck | null): Source => (deck?.fromMistakes ? 'mistakes' : deck?.topicId ? 'topic' : 'note');
/** Writing cards with a model can take a while. */
const MAKE_TIMEOUT_MS = 70_000;
const deckPath = (id: string): string => `/flashcards/decks/${encodeURIComponent(id)}`;
const deckLink = (id: string): string => `/flashcards/${encodeURIComponent(id)}`;

export function Page({ children }: { children: ReactNode }) {
  return (
    <PageStyles sheets={[mathCss, studykitCss, flashcardsCss]}>
      <Main className="fc" labelledBy="fc-title">
        <div className="fc__head">
          <h1 id="fc-title" tabIndex={-1}>Flashcards</h1>
          <p className="fc__sub">Make cards from any topic, your own notes or the questions you got wrong. Cards you find hard come back sooner.</p>
        </div>
        <div className="content">{children}</div>
      </Main>
    </PageStyles>
  );
}

/** What happened when cards were made, in plain words. */
export function describeMade(made: Made, from: Source = sourceOf(made.deck)): string {
  if (from !== 'note') {
    const source = from === 'topic' ? 'this topic' : 'your quiz mistakes';
    const said = [made.created.length > 0 ? `Made ${count(made.created.length, 'card')} from ${source}.` : `There are no new cards to make from ${source} right now.`];
    if (made.created.length > 0 && from === 'topic') said.push(made.mode === 'ai' ? 'Written by AI, so check anything that looks wrong.' : 'They come from the built-in syllabus notes.');
    if (made.duplicates > 0) said.push(`${count(made.duplicates, 'card was', 'cards were')} already in the deck.`);
    return said.join(' ');
  }
  const parts = [made.created.length > 0 ? `Made ${count(made.created.length, 'card')} from your note.` : 'No new cards were made.'];
  if (made.created.length > 0) parts.push(made.mode === 'ai' ? 'Written by AI, and each one was checked against your note.' : "The questions come straight from your note's own sentences.");
  if (made.dropped > 0) parts.push(`${count(made.dropped, 'suggestion was', 'suggestions were')} left out for not matching your note.`);
  if (made.duplicates > 0) parts.push(`${count(made.duplicates, 'question was', 'questions were')} already in the deck.`);
  if (made.created.length === 0 && made.duplicates === 0) parts.push('Try a longer note with full sentences, such as definitions.');
  return parts.join(' ');
}

/* ------------------------------------------------------------------ all decks */

/** Makes cards, then opens the deck they went into. */
function useMake() {
  const go = useNavigate();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const make = async (body: object, from: Source) => {
    if (busy) return;
    setBusy(true);
    setProblem('');
    try {
      const made = await api<Made>('POST', '/flashcards/generate', body, MAKE_TIMEOUT_MS);
      if (made.deck) return void go(deckLink(made.deck.id), { state: { banner: describeMade(made, from) } });
      setProblem(describeMade(made, from));
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  return { busy, problem, make };
}

function Suggested({ items }: { items: Suggestion[] }) {
  const { busy, problem, make } = useMake();
  if (items.length === 0) return null;
  return (
    <section className="acard" aria-labelledby="suggested-title">
      <div className="acard__head"><div><h2 id="suggested-title">Suggested for you</h2><p className="acard__sub">Picked from your quizzes, your class and your path. One tap makes the deck.</p></div></div>
      <ul className="suggested">
        {items.map((s) => (
          <li key={s.topicId ?? s.kind}>
            <button type="button" disabled={busy} onClick={() => void make(s.kind === 'mistakes' ? { mistakes: true, count: 20 } : { topicId: s.topicId, count: 10 }, s.kind)}>
              <strong>{s.title}</strong>{s.subject && <span>{s.subject}</span>}<span>{s.why}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="status" role="status">{busy ? 'Making your cards…' : ''}</p>
      <p className="field__error" role="alert">{problem}</p>
    </section>
  );
}

function MakeFromTopic({ syllabus, ai }: { syllabus: Syllabus; ai: boolean }) {
  const { picked, fields } = useTopicPicker(syllabus);
  const { busy, problem, make } = useMake();
  const [howMany, setHowMany] = useState(10);
  const [difficulty, setDifficulty] = useState<(typeof DIFFICULTIES)[number][0]>('medium');
  const [focus, setFocus] = useState('');
  return (
    <section className="acard" aria-labelledby="topic-title">
      <div className="acard__head"><div><h2 id="topic-title">Make cards from a topic</h2><p className="acard__sub">{ai ? 'AI writes them from the syllabus. Any subject, JSS 1 to SS 3.' : 'Made from the built-in syllabus notes. Any subject, JSS 1 to SS 3.'}</p></div></div>
      <form className="make make--topic" noValidate onSubmit={(e) => { e.preventDefault(); if (picked) void make({ topicId: picked.topic.id, count: howMany, difficulty, focus: focus.trim() }, 'topic'); }}>
        {fields}
        <div className="field"><label htmlFor="topic-count">How many cards</label><select id="topic-count" value={howMany} onChange={(e) => setHowMany(Number(e.target.value))}>{[5, 10, 15, 20, 30].map((n) => <option key={n}>{n}</option>)}</select></div>
        <div className="field"><label htmlFor="topic-level">Difficulty</label><select id="topic-level" value={difficulty} onChange={(e) => setDifficulty(DIFFICULTIES.find(([d]) => d === e.target.value)?.[0] ?? 'medium')}>{DIFFICULTIES.map(([d, label]) => <option key={d} value={d}>{label}</option>)}</select></div>
        <div className="field"><label htmlFor="topic-focus">Focus (optional)</label><input id="topic-focus" type="text" maxLength={200} autoComplete="off" placeholder="For example: only the formulas" value={focus} onChange={(e) => setFocus(e.target.value)} /></div>
        <div className="actions"><button type="submit" className="btn btn--primary" disabled={busy || !picked}><span className="btn__label">{busy ? 'Making your cards…' : 'Make cards'}</span></button></div>
        <p className="field__error" role="alert">{problem}</p>
      </form>
    </section>
  );
}

/** Where a deck came from, for the line under its name. */
const deckFrom = (d: Deck): string => (d.fromMistakes ? ' · from questions you got wrong' : d.topicOf ? ` · ${d.topicOf}` : d.noteTitle ? ` · from your note “${d.noteTitle}”` : '');

function MakeFromNote({ notes, wanted }: { notes: NoteList['notes']; wanted: string | null }) {
  const { busy, problem, make } = useMake();
  const [noteId, setNoteId] = useState(() => (notes.find((n) => n.id === wanted) ?? notes[0])?.id ?? '');
  const [howMany, setHowMany] = useState(10);
  const [focus, setFocus] = useState('');
  return (
    <section className="acard" aria-labelledby="make-title">
      <div className="acard__head"><div><h2 id="make-title">Make cards from a note</h2><p className="acard__sub">Pick one of your notes. Only what the note says is used.</p></div></div>
      {notes.length === 0 ? <p className="empty">You have no notes yet. <Link to="/notes">Write a note</Link> first, then come back.</p> : (
        <form className="make" noValidate onSubmit={(e) => { e.preventDefault(); void make({ noteId, count: howMany, focus: focus.trim() }, 'note'); }}>
          <div className="field">
            <label htmlFor="make-note">Note</label>
            <select id="make-note" value={noteId} onChange={(e) => setNoteId(e.target.value)}>{notes.map((n) => <option key={n.id} value={n.id}>{n.title}</option>)}</select>
          </div>
          <div className="field">
            <label htmlFor="make-count">How many cards</label>
            <select id="make-count" value={howMany} onChange={(e) => setHowMany(Number(e.target.value))}>{[5, 10, 15, 20].map((n) => <option key={n}>{n}</option>)}</select>
          </div>
          <div className="field make__focus">
            <label htmlFor="make-focus">Focus (optional)</label>
            <input id="make-focus" type="text" maxLength={200} autoComplete="off" placeholder="For example: stomata and chlorophyll" value={focus} onChange={(e) => setFocus(e.target.value)} />
          </div>
          <div className="actions make__go">
            <button type="submit" className="btn btn--primary" disabled={busy}><span className="btn__label">{busy ? 'Making your cards…' : 'Make flashcards'}</span></button>
          </div>
          <p className="field__error" role="alert">{problem}</p>
        </form>
      )}
    </section>
  );
}

function DeckList({ decks, limit }: { decks: Deck[]; limit: number }) {
  const go = useNavigate();
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLInputElement>(null);

  const add = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!title.trim()) {
      setProblem('Give the deck a name first.');
      return box.current?.focus();
    }
    setBusy(true);
    try {
      return void go(deckLink((await api<Deck>('POST', '/flashcards/decks', { title: title.trim() })).id));
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <section className="acard" aria-labelledby="decks-title">
      <div className="acard__head">
        <div><h2 id="decks-title">Your decks</h2><p className="acard__sub">{decks.length} of {limit} decks</p></div>
        <form className="inline" noValidate onSubmit={(e) => void add(e)}>
          <label className="sr-only" htmlFor="deck-title">New empty deck</label>
          <input ref={box} id="deck-title" type="text" maxLength={120} autoComplete="off" placeholder="New empty deck" className="inline__input" value={title} onChange={(e) => { setTitle(e.target.value); setProblem(''); }} />
          <button type="submit" className="btn btn--secondary btn--sm" disabled={busy}><span className="btn__label">Add deck</span></button>
        </form>
      </div>
      <p className="field__error" role="alert">{problem}</p>
      {decks.length === 0 ? <p className="empty">No decks yet. Make one above, or add an empty one.</p> : (
        <ul className="decks">
          {decks.map((d) => (
            <li key={d.id} className="deck">
              <div className="deck__info">
                <p className="deck__title">{d.title}</p>
                <p className="deck__meta">{count(d.total, 'card')}{deckFrom(d)}</p>
                <div className="deck__counts"><span className="badge">{d.due} due</span><span className="badge">{d.fresh} new</span></div>
              </div>
              <div className="actions">
                {d.due + d.fresh > 0
                  ? <Link className="btn btn--primary btn--sm" to={`${deckLink(d.id)}/study`} aria-label={`Study ${d.title}`}><span className="btn__label">Study</span></Link>
                  : <span className="acard__sub">{d.total === 0 ? 'No cards yet' : 'Nothing due'}</span>}
                <Link className="btn btn--secondary btn--sm" to={deckLink(d.id)} aria-label={`Open ${d.title}`}><span className="btn__label">Open</span></Link>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Flashcards() {
  useTitle('Flashcards');
  const [params] = useSearchParams();
  const decks = useLoad<{ decks: Deck[]; limit: number }>('/flashcards/decks');
  const notes = useLoad<NoteList>('/notes');
  const syllabus = useLoad<Syllabus>('/curriculum').data;
  const suggested = useLoad<{ suggestions: Suggestion[]; ai: boolean }>('/flashcards/suggestions').data;
  const error = decks.error ?? notes.error;
  return (
    <Page>
      {error ? <Notice onRetry={() => { void decks.reload(); void notes.reload(); }}>{error.message}</Notice>
        : !decks.data || !notes.data ? <p className="status" role="status">Loading your decks…</p>
        : (
          <div className="view">
            {suggested && !params.get('note') && <Suggested items={suggested.suggestions} />}
            <DeckList {...decks.data} />
            {params.get('note') && <MakeFromNote notes={notes.data.notes} wanted={params.get('note')} />}
            {syllabus && <MakeFromTopic syllabus={syllabus} ai={suggested?.ai ?? false} />}
            {!params.get('note') && <MakeFromNote notes={notes.data.notes} wanted={null} />}
          </div>
        )}
    </Page>
  );
}

/* ------------------------------------------------------------------ one deck */

/** Question and answer boxes, for adding a card or changing one. */
function CardForm({ card, onSave, onCancel }: { card?: Card; onSave: (front: string, back: string) => Promise<void>; onCancel?: () => void }) {
  const [front, setFront] = useState(card?.front ?? '');
  const [back, setBack] = useState(card?.back ?? '');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const first = useRef<HTMLTextAreaElement>(null);
  const id = card?.id ?? 'new';
  useEffect(() => {
    if (card) first.current?.focus();
  }, [card]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    if (!front.trim() || !back.trim()) return setProblem('Write both a question and an answer.');
    setBusy(true);
    setProblem('');
    try {
      await onSave(front.trim(), back.trim());
      if (!card) {
        setFront('');
        setBack('');
        first.current?.focus();
      }
    } catch (error) {
      setProblem(messageOf(error));
    }
    setBusy(false);
  };
  return (
    <form className="card__edit" noValidate onSubmit={(e) => void submit(e)}>
      <div className="field"><label htmlFor={`front-${id}`}>Question</label><textarea ref={first} id={`front-${id}`} rows={2} maxLength={300} value={front} onChange={(e) => setFront(e.target.value)} /></div>
      <div className="field"><label htmlFor={`back-${id}`}>Answer</label><textarea id={`back-${id}`} rows={2} maxLength={600} value={back} onChange={(e) => setBack(e.target.value)} /></div>
      <p className="field__error" role="alert">{problem}</p>
      <div className="actions">
        <button type="submit" className={`btn ${card ? 'btn--primary btn--sm' : 'btn--secondary'}`} disabled={busy}><span className="btn__label">{card ? 'Save card' : 'Add card'}</span></button>
        {onCancel && <button type="button" className="btn btn--ghost btn--sm" onClick={onCancel}><span className="btn__label">Cancel</span></button>}
      </div>
    </form>
  );
}

const dueText = (dueAt: string | null): string => (dueAt === null ? 'New' : new Date(dueAt).getTime() <= Date.now() ? 'Due now' : `Due ${when(dueAt)}`);

function CardItem({ card, onEdit, onDelete }: { card: Card; onEdit: () => void; onDelete: () => void }) {
  return (
    <>
      <div className="card__row">
        <p className="card__front"><MathText>{card.front}</MathText></p>
        <div className="card__tools">
          <button type="button" className="btn btn--ghost btn--sm" aria-label={`Edit: ${card.front}`} onClick={onEdit}><span className="btn__label">Edit</span></button>
          <ConfirmButton small label="Delete" name={card.front} onConfirm={onDelete} />
        </div>
      </div>
      <p className="card__back"><MathText>{card.back}</MathText></p>
      <div className="card__tags"><span className={`badge badge--${card.origin}`}>{ORIGIN[card.origin]}</span><span className="badge">{dueText(card.dueAt)}</span></div>
      {card.quote && <blockquote className={`card__quote card__quote--${card.origin}`}>{card.quote}</blockquote>}
    </>
  );
}

const Gone = () => <Notice>That deck no longer exists.</Notice>;

export function FlashcardDeck() {
  const { deckId = '' } = useParams();
  const go = useNavigate();
  const passed = (useLocation().state as { banner?: unknown } | null)?.banner;
  const { data, error, reload } = useLoad<{ deck: Deck; cards: Card[] }>(deckPath(deckId));
  const [banner, setBanner] = useState(typeof passed === 'string' ? passed : '');
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState<'' | 'making' | 'other'>('');
  const [editing, setEditing] = useState<string | null>(null);
  const [name, setName] = useState<string | null>(null);
  useTitle(data?.deck.title ?? 'Flashcards');

  /** Runs one change at a time, then shows the deck as the server now has it. */
  const change = async (kind: 'making' | 'other', run: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(kind);
    setProblem('');
    setBanner('');
    try {
      await run();
      await reload();
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy('');
  };
  const back = <div className="back"><Link className="btn btn--ghost btn--sm" to="/flashcards"><span className="btn__label">← All decks</span></Link></div>;
  if (!data) {
    return <Page>{error ? <>{back}{error.status === 404 ? <Gone /> : <Notice onRetry={() => void reload()}>{error.message}</Notice>}</> : <p className="status" role="status">Opening deck…</p>}</Page>;
  }
  const { deck, cards } = data;
  const more = () => change('making', async () => {
    setBanner(describeMade(await api<Made>('POST', '/flashcards/generate', { ...(deck.fromMistakes ? { mistakes: true } : deck.topicId ? { topicId: deck.topicId } : { noteId: deck.noteId }), count: 10, deckId }, MAKE_TIMEOUT_MS), sourceOf(deck)));
  });
  const rename = (event: FormEvent) => {
    event.preventDefault();
    const title = name?.trim();
    if (!title) return setProblem('Give the deck a name first.');
    void change('other', async () => {
      await api('PUT', deckPath(deckId), { title });
      setName(null);
    });
  };
  const removeDeck = async () => {
    setBusy('other');
    try {
      await api('DELETE', deckPath(deckId));
      return void go('/flashcards', { replace: true });
    } catch (failure) {
      setProblem(messageOf(failure));
    }
    setBusy('');
  };

  return (
    <Page>
      <div className="view">
        <section className="acard" aria-labelledby="deck-heading">
          {back}
          <div className="acard__head">
            <div>
              <h2 id="deck-heading">{deck.title}</h2>
              <p className="acard__sub">{count(deck.total, 'card')} · {deck.due} due · {deck.fresh} new{deckFrom(deck)}</p>
            </div>
            <div className="actions">
              {deck.due + deck.fresh > 0 && <Link className="btn btn--primary btn--sm" to={`${deckLink(deckId)}/study`}><span className="btn__label">Study</span></Link>}
              {cards.length > 0 && <Link className="btn btn--secondary btn--sm" to={`${deckLink(deckId)}/browse`}><span className="btn__label">Flip through</span></Link>}
              {((deck.noteId && deck.noteTitle) || deck.topicId || deck.fromMistakes) && <button type="button" className="btn btn--secondary btn--sm" disabled={busy !== ''} onClick={() => void more()}><span className="btn__label">{busy === 'making' ? 'Making cards…' : `Make more from ${{ note: 'note', topic: 'topic', mistakes: 'mistakes' }[sourceOf(deck)]}`}</span></button>}
              <button type="button" className="btn btn--secondary btn--sm" disabled={busy !== ''} onClick={() => setName(deck.title)}><span className="btn__label">Rename</span></button>
              <ConfirmButton small label="Delete deck" disabled={busy !== ''} onConfirm={() => void removeDeck()} />
            </div>
          </div>
          {name !== null && (
            <form className="inline" noValidate onSubmit={rename}>
              <label className="sr-only" htmlFor="rename-title">Deck name</label>
              <input id="rename-title" type="text" autoFocus maxLength={120} autoComplete="off" className="inline__input" value={name} onChange={(e) => setName(e.target.value)} />
              <button type="submit" className="btn btn--primary btn--sm" disabled={busy !== ''}><span className="btn__label">Save name</span></button>
              <button type="button" className="btn btn--ghost btn--sm" onClick={() => setName(null)}><span className="btn__label">Cancel</span></button>
            </form>
          )}
          {problem && <Notice>{problem}</Notice>}
          {error && <Notice onRetry={() => void reload()}>{error.message}</Notice>}
          {banner && <p className="banner" role="status">{banner}</p>}
          {cards.length === 0 ? <p className="empty">This deck has no cards yet. Add one below.</p> : (
            <ul className="cards">
              {cards.map((card) => (
                <li key={card.id} className="card">
                  {editing === card.id
                    ? <CardForm card={card} onCancel={() => setEditing(null)} onSave={async (front, answer) => { await api('PUT', `/flashcards/cards/${encodeURIComponent(card.id)}`, { front, back: answer }); await reload(); setEditing(null); }} />
                    : <CardItem card={card} onEdit={() => setEditing(card.id)} onDelete={() => void change('other', () => api('DELETE', `/flashcards/cards/${encodeURIComponent(card.id)}`))} />}
                </li>
              ))}
            </ul>
          )}
        </section>
        <section className="acard" aria-labelledby="add-title">
          <div className="acard__head"><div><h2 id="add-title">Add a card yourself</h2><p className="acard__sub">For anything the others do not cover.</p></div></div>
          <CardForm onSave={async (front, answer) => { await api('POST', `${deckPath(deckId)}/cards`, { front, back: answer }); await reload(); }} />
        </section>
      </div>
    </Page>
  );
}

/* ------------------------------------------------------------------ studying */

interface Queue { cards: StudyCard[]; remaining: { due: number; fresh: number } }

function Run({ queue, onMore, backTo }: { queue: Queue; onMore: () => void; backTo: string }) {
  const [at, setAt] = useState(0);
  const [shown, setShown] = useState(false);
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState('');
  const [tally, setTally] = useState<Readonly<Record<Rating, number>>>({ again: 0, hard: 0, good: 0, easy: 0 });
  const reveal = useRef<HTMLButtonElement>(null);
  const good = useRef<HTMLButtonElement>(null);
  const finished = useRef<HTMLHeadingElement>(null);
  const card = queue.cards[at];

  useEffect(() => {
    (!card ? finished : shown ? good : reveal).current?.focus();
  }, [card, shown]);

  const rate = useCallback(async (rating: Rating) => {
    if (!card || !shown || sending) return;
    setSending(true);
    setProblem('');
    try {
      await api('POST', `/flashcards/cards/${encodeURIComponent(card.id)}/review`, { rating });
      setTally((t) => ({ ...t, [rating]: t[rating] + 1 }));
    } catch (error) {
      // 409: already answered, for example in another tab. Move on without counting it twice.
      if (!(error instanceof ApiError && error.status === 409)) {
        setProblem(messageOf(error));
        return setSending(false);
      }
    }
    setShown(false);
    setAt((n) => n + 1);
    setSending(false);
  }, [card, shown, sending]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || !card) return;
      if (!shown && event.key === ' ' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
        event.preventDefault();
        setShown(true);
      }
      const rating = RATINGS[Number(event.key) - 1];
      if (shown && rating) void rate(rating[0]);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [card, shown, rate]);

  if (!card) {
    const answered = Object.values(tally).reduce((a, b) => a + b, 0);
    const left = queue.remaining.due + queue.remaining.fresh - queue.cards.length;
    return (
      <div id="study-done">
        <h3 ref={finished} tabIndex={-1} style={{ outline: 'none' }}>{queue.cards.length === 0 ? 'Nothing to study right now' : 'Session finished'}</h3>
        <p>{queue.cards.length === 0 ? 'No cards are due. Come back later, or add more cards to this deck.' : `You answered ${count(answered, 'card')}.${tally.again > 0 ? ' Cards you marked Again come back in 10 minutes.' : ''}`}</p>
        <ul className="tally">{queue.cards.length > 0 && RATINGS.map(([key, label]) => <li key={key}>{label}: {tally[key]}</li>)}</ul>
        <div className="actions">
          {left > 0 && <button type="button" className="btn btn--primary" onClick={onMore}><span className="btn__label">Study {count(left, 'more card', 'more cards')}</span></button>}
          <Link className="btn btn--secondary" to={backTo}><span className="btn__label">Back to deck</span></Link>
        </div>
      </div>
    );
  }
  const percent = Math.round((at / queue.cards.length) * 100);
  return (
    <div>
      <div className="progress">
        <span aria-live="polite">Card {at + 1} of {queue.cards.length} · {card.state === 'new' ? 'new' : 'due for review'}</span>
        <div className="bar" role="progressbar" aria-label="Progress through this session" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${percent}%` }} /></div>
      </div>
      <div className="flash">
        <p className="flash__label">Question</p>
        <div className="flash__text"><MathText>{card.front}</MathText></div>
        {shown && (
          <div className="flash__answer" aria-live="polite">
            <p className="flash__label">Answer</p>
            <div className="flash__text"><MathText>{card.back}</MathText></div>
            {card.quote && <blockquote className="flash__quote">{card.quote}</blockquote>}
          </div>
        )}
      </div>
      <p className="field__error" role="alert">{problem}</p>
      <div className="actions study__actions">
        {!shown ? <button ref={reveal} type="button" className="btn btn--primary" onClick={() => setShown(true)}><span className="btn__label">Show answer</span></button> : (
          <div className="rate" role="group" aria-label="How well did you remember it?">
            {RATINGS.map(([key, label], i) => (
              <button key={key} ref={key === 'good' ? good : undefined} type="button" className="btn btn--secondary rate__btn" disabled={sending} onClick={() => void rate(key)}><span className="btn__label">{label}</span><kbd aria-hidden="true">{i + 1}</kbd></button>
            ))}
          </div>
        )}
      </div>
      <p className="hint">{shown ? 'How well did you remember it? You can also press 1 to 4.' : 'Say the answer to yourself first, then check it.'}</p>
    </div>
  );
}

export function StudyDeck() {
  useTitle('Study flashcards');
  const { deckId = '' } = useParams();
  const { data, error, reload, version } = useLoad<Queue>(`${deckPath(deckId)}/study?limit=20`);
  return (
    <Page>
      <section className="acard study" aria-label="Studying">
        <div className="back"><Link className="btn btn--ghost btn--sm" to={error?.status === 404 ? '/flashcards' : deckLink(deckId)}><span className="btn__label">← {error?.status === 404 ? 'All decks' : 'Back to deck'}</span></Link></div>
        {error ? (error.status === 404 ? <Gone /> : <Notice onRetry={() => void reload()}>{error.message}</Notice>)
          : !data ? <p className="status" role="status">Getting your cards…</p>
          : <Run key={version} queue={data} backTo={deckLink(deckId)} onMore={() => void reload()} />}
      </section>
    </Page>
  );
}
