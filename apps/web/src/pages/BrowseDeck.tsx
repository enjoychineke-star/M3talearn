import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router';
import { count } from '../lib/format';
import type { Card, Deck } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import { Icon } from '../ui/Icon';
import { MathText } from '../ui/MathText';
import { Notice } from '../ui/Notice';
import { Page } from './Flashcards';

function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j] as T, out[i] as T];
  }
  return out;
}

/** Opens the tutor with the card written out. The student sends it. */
const explain = (card: Card): string => `/tutor?ask=${encodeURIComponent(`Explain this flashcard to me. Question: ${card.front} Answer: ${card.back}`)}`;

function Flip({ all }: { all: Card[] }) {
  const [cards, setCards] = useState(all);
  const [at, setAt] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [marks, setMarks] = useState<ReadonlyMap<string, boolean>>(new Map());
  const card = cards[at];
  const go = useCallback((to: number) => {
    setFlipped(false);
    setAt(Math.max(0, Math.min(to, cards.length)));
  }, [cards.length]);
  const mark = useCallback((got: boolean) => {
    if (!card) return;
    setMarks((m) => new Map(m).set(card.id, got));
    go(at + 1);
  }, [card, at, go]);
  const restart = (with_: Card[]) => {
    setCards(with_);
    setMarks(new Map());
    setFlipped(false);
    setAt(0);
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || !card) return;
      if (event.key === 'ArrowRight') go(at + 1);
      if (event.key === 'ArrowLeft') go(at - 1);
      if (event.key === ' ' && !(event.target instanceof HTMLButtonElement || event.target instanceof HTMLAnchorElement)) {
        event.preventDefault();
        setFlipped((f) => !f);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [card, at, go]);

  const got = [...marks.values()].filter(Boolean).length;
  const missed = cards.filter((c) => marks.get(c.id) === false);
  if (!card) {
    return (
      <div className="flipdone">
        <h3 tabIndex={-1} ref={(el) => el?.focus()}>You reached the end</h3>
        <p>{marks.size === 0 ? `You went through ${count(cards.length, 'card')}.` : `Got it: ${got}. Missed: ${missed.length}.`}</p>
        <div className="actions">
          {missed.length > 0 && <button type="button" className="btn btn--primary" onClick={() => restart(missed)}><span className="btn__label">Go over the {missed.length} you missed</span></button>}
          <button type="button" className="btn btn--secondary" onClick={() => restart(all)}><span className="btn__label">Start again</span></button>
        </div>
      </div>
    );
  }
  const percent = Math.round((at / cards.length) * 100);
  return (
    <div>
      <div className="progress">
        <span aria-live="polite">{at + 1} of {cards.length}{marks.size > 0 ? ` · got ${got}, missed ${missed.length}` : ''}</span>
        <div className="bar" role="progressbar" aria-label="Progress through the deck" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}><span style={{ width: `${percent}%` }} /></div>
      </div>
      <button key={card.id} type="button" className={`flip${flipped ? ' is-flipped' : ''}`} aria-label={flipped ? 'Show the question' : 'Show the answer'} aria-describedby="flip-text" onClick={() => setFlipped(!flipped)}>
        <span className="flip__inner" aria-hidden="true">
          <span className="flip__side flip__side--front"><span className="flash__label">Question</span><span className="flash__text"><MathText>{card.front}</MathText></span><span className="flip__hint">Tap to see the answer</span></span>
          <span className="flip__side flip__side--back"><span className="flash__label">Answer</span><span className="flash__text"><MathText>{card.back}</MathText></span><span className="flip__hint">Tap to see the question</span></span>
        </span>
      </button>
      <p id="flip-text" className="sr-only" aria-live="polite"><MathText>{flipped ? `Answer: ${card.back}` : `Question: ${card.front}`}</MathText></p>
      <div className="flipbar">
        <button type="button" className="btn btn--ghost" aria-label="Previous card" disabled={at === 0} onClick={() => go(at - 1)}><Icon name="i-arrow-left" /></button>
        <button type="button" className="btn btn--secondary" onClick={() => mark(false)}><Icon name="i-close" /><span className="btn__label">Missed it</span></button>
        <button type="button" className="btn btn--secondary" onClick={() => mark(true)}><Icon name="i-check" /><span className="btn__label">Got it</span></button>
        <button type="button" className="btn btn--ghost" aria-label="Next card" onClick={() => go(at + 1)}><Icon name="i-arrow-right" /></button>
      </div>
      <div className="flipbar">
        <Link className="btn btn--ghost btn--sm" to={explain(card)}><Icon name="i-tutor" /><span className="btn__label">Explain</span></Link>
        <button type="button" className="btn btn--ghost btn--sm" onClick={() => restart(shuffled(cards))}><Icon name="i-loop" /><span className="btn__label">Shuffle</span></button>
      </div>
      <p className="hint">Keys: Space to flip, arrows to move. Flipping through does not change when cards are due; Study does.</p>
    </div>
  );
}

/** Every card in a deck, one at a time, to flip through freely. */
export function BrowseDeck() {
  const { deckId = '' } = useParams();
  const { data, error, reload } = useLoad<{ deck: Deck; cards: Card[] }>(`/flashcards/decks/${encodeURIComponent(deckId)}`);
  useTitle(data ? `Flip through ${data.deck.title}` : 'Flashcards');
  return (
    <Page>
      <section className="acard study" aria-label="Flip through the cards">
        <div className="back"><Link className="btn btn--ghost btn--sm" to={`/flashcards/${encodeURIComponent(deckId)}`}><span className="btn__label">← Back to deck</span></Link></div>
        {error ? <Notice {...(error.status === 404 ? {} : { onRetry: () => void reload() })}>{error.status === 404 ? 'That deck no longer exists.' : error.message}</Notice>
          : !data ? <p className="status" role="status">Getting your cards…</p>
          : data.cards.length === 0 ? <p className="empty">This deck has no cards yet.</p>
          : <><h2 className="flip__title">{data.deck.title}</h2><Flip all={data.cards} /></>}
      </section>
    </Page>
  );
}
