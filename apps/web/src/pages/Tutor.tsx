import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { messageOf } from '../lib/api';
import { reducedMotion } from '../lib/format';
import { useUser } from '../lib/session';
import { tabStore } from '../lib/store';
import { askTutor, MAX_MESSAGE, newConversation, newId, parseMistake, parseStored, topicQuestion, toStored, type ApproachKind, type Block, type ChatMessage, type MistakeRef, type TutorMessage } from '../lib/tutor';
import { useTitle } from '../lib/useTitle';
import mathCss from '../styles/math.css?url';
import tutorCss from '../styles/tutor.css?url';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { MathBlock, MathText } from '../ui/MathText';
import { PageStyles } from '../ui/PageStyles';
import { LogoScene } from '../ui/Scene';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';

const STORE = 'm3ta.tutor.v2';
const JUNIOR = ['Explain how to add fractions', "Explain probability like I'm five", 'Give me a fractions practice problem'];
const SENIOR = ['Explain Chain Rule', "Explain Chain Rule like I'm five", 'Give me a Chain Rule practice problem'];

const APPROACH_ICONS: Readonly<Record<ApproachKind, IconName>> = {
  standard: 'i-tutor', angle: 'i-spark', worked: 'i-analytics', recipe: 'i-list', eli5: 'i-star',
  diagnose: 'i-quiz', practice: 'i-quiz', symbols: 'i-sigma', idea: 'i-bulb', info: 'i-alert',
};

function BlockView({ block }: { block: Block }) {
  switch (block.type) {
    case 'text':
      return <p className="blk-text"><MathText>{block.text}</MathText></p>;
    case 'math':
      return <MathBlock tex={block.tex} {...(block.alt === undefined ? {} : { alt: block.alt })} />;
    case 'steps':
      return (
        <div>
          {block.title && <p className="blk-steps__title">{block.title}</p>}
          <ol className="blk-steps">{block.items.map((item, i) => <li key={i}><MathText>{item}</MathText></li>)}</ol>
        </div>
      );
    case 'callout':
      return <aside className="blk-callout"><Icon name="i-bulb" /><div><span className="blk-callout__label">{block.label}</span><p><MathText>{block.text}</MathText></p></div></aside>;
  }
}

function Answer({ msg, latest, busy, onAsk, onRetry }: { msg: TutorMessage; latest: boolean; busy: boolean; onAsk: (text: string) => void; onRetry: () => void }) {
  const kind = msg.approach?.kind;
  return (
    <li className={`msg msg--tutor${kind === 'eli5' ? ' msg--eli5' : ''}${msg.state === 'error' ? ' msg--error' : ''}`} data-approach={kind}>
      <div className="msg__avatar" aria-hidden="true"><svg viewBox="0 0 100 67"><use href="/icons.svg#m3-mark" /></svg></div>
      <div className="msg__body">
        {msg.approach && <p className="approach"><Icon name={APPROACH_ICONS[msg.approach.kind]} /><span>{msg.approach.label}</span></p>}
        <span className="sr-only">Tutor: </span>
        <div className="blocks">{msg.blocks.map((block, i) => <BlockView key={i} block={block} />)}</div>
        <div className="msg__tail">
          {msg.state === 'streaming' && <div className="typing" role="status" aria-label="Tutor is typing"><span /><span /><span /></div>}
          {msg.state === 'stopped' && <p className="msg__stopped">{msg.blocks.length ? "Stopped. Ask again whenever you're ready." : 'Stopped before I could answer.'}</p>}
          {msg.state === 'error' && <><p className="blk-text">{msg.errorMessage}</p><div className="msg__actions"><button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={onRetry}>Try again</button></div></>}
          {msg.state === 'done' && latest && msg.followUps.length > 0 && (
            <div className="chips" role="group" aria-label="Suggested replies">
              {msg.followUps.map((f) => <button key={f.label} type="button" className="chip" disabled={busy} onClick={() => onAsk(f.prompt)}>{f.label}</button>)}
            </div>
          )}
        </div>
      </div>
    </li>
  );
}

/** The conversation: what has been said, and asking the next thing. Kept for this browser tab only. */
function useChat(userId: string) {
  const [saved] = useState(() => parseStored(tabStore.get(STORE), userId));
  const [messages, setMessages] = useState<ChatMessage[]>(saved?.messages ?? []);
  const conversation = useRef(saved?.conversationId ?? newConversation());
  const active = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!busy) tabStore.set(STORE, toStored(userId, conversation.current, messages));
  }, [busy, messages, userId]);
  useEffect(() => () => active.current?.abort(), []);

  const ask = useCallback(async (text: string, mistake?: MistakeRef) => {
    const message = text.trim();
    if (active.current || !message || message.length > MAX_MESSAGE) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    const answer: TutorMessage = { id: newId(), role: 'tutor', approach: null, blocks: [], followUps: [], state: 'streaming', errorMessage: '' };
    const update = (change: (m: TutorMessage) => Partial<TutorMessage>) => setMessages((all) => all.map((m) => (m.id === answer.id && m.role === 'tutor' ? { ...m, ...change(m) } : m)));
    setMessages((all) => [...all, { id: newId(), role: 'user', text: message, ...(mistake ? { mistake } : {}) }, answer]);
    try {
      await askTutor({ conversationId: conversation.current, message, ...(mistake ? { mistake } : {}) }, ctl.signal, (event) => {
        if (event.type === 'start') update(() => ({ approach: event.approach }));
        if (event.type === 'block') update((m) => ({ blocks: [...m.blocks, event.block] }));
        if (event.type === 'followups') update(() => ({ followUps: event.items }));
      });
      update(() => ({ state: ctl.signal.aborted ? 'stopped' : 'done' }));
    } catch (error) {
      update(() => ({ state: 'error', errorMessage: messageOf(error) }));
    }
    if (active.current === ctl) {
      active.current = null;
      setBusy(false);
    }
  }, []);

  const stop = useCallback(() => active.current?.abort(), []);
  const reset = useCallback(() => {
    active.current?.abort();
    active.current = null;
    conversation.current = newConversation();
    setMessages([]);
    setBusy(false);
  }, []);
  /** Drops a failed answer and its question, then asks again. */
  const retry = (tutorId: string) => {
    const at = messages.findIndex((m) => m.id === tutorId);
    const question = messages[at - 1];
    if (busy || question?.role !== 'user') return;
    setMessages(messages.filter((_, i) => i !== at && i !== at - 1));
    void ask(question.text, question.mistake);
  };
  return { messages, busy, ask, stop, reset, retry };
}

export function Tutor() {
  useTitle('AI Tutor');
  const user = useUser();
  const toast = useToast();
  const { messages, busy, ask, stop, reset, retry } = useChat(user.id);
  const [text, setText] = useState('');
  const [params, setParams] = useSearchParams();
  const [away, setAway] = useState(false);
  const thread = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  // The dashboard and quiz pages link here with something to ask. Ask it once, then clean the address.
  // Waiting a tick means a page that is set up twice (React does this while developing) still asks only once.
  useEffect(() => {
    if (params.size === 0) return;
    const timer = window.setTimeout(() => {
      const mistake = parseMistake(params.get('mistake'));
      const question = topicQuestion(params.get('topic'));
      setParams({}, { replace: true });
      if (!mistake && !question) return;
      reset();
      void ask(mistake ? 'Why was my answer wrong?' : (question ?? ''), mistake ?? undefined);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [params, setParams, reset, ask]);

  // Follow the answer down the page unless the student has scrolled up to read.
  useLayoutEffect(() => {
    const el = thread.current;
    if (el && !away) el.scrollTop = el.scrollHeight;
  }, [messages, away]);
  useLayoutEffect(() => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') stop();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [stop]);

  const send = (message: string) => {
    if (busy || !message.trim()) return;
    setAway(false);
    setText('');
    void ask(message);
    input.current?.focus();
  };
  const lastTutor = messages.findLast((m) => m.role === 'tutor')?.id;
  const starters = user.level?.startsWith('jss') ? JUNIOR : SENIOR;

  return (
    <PageStyles sheets={[mathCss, tutorCss]}>
      <Main className="tutor" labelledBy="tutor-title">
        <div className="tutor__head">
          <div>
            <div className="tutor__title"><h1 id="tutor-title" tabIndex={-1}>AI Tutor</h1><span className="powered"><Icon name="i-spark" />Powered by AI</span></div>
            <p className="tutor__sub">Ask for any explanation. If it doesn't click, just say so and I'll try a different way.</p>
          </div>
          <div className="tutor__tools">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { reset(); toast('Started a new chat.'); input.current?.focus(); }}><Icon name="i-plus" /><span>New chat</span></button>
          </div>
        </div>
        <div className="thread-wrap">
          <div className="thread" ref={thread} tabIndex={-1} onScroll={(e) => { const el = e.currentTarget; setAway(el.scrollHeight - el.scrollTop - el.clientHeight >= 140); }}>
            {messages.length === 0 && (
              <section className="empty" aria-labelledby="empty-title">
                <LogoScene className="empty__scene" compact />
                <h2 id="empty-title">What are we learning today?</h2>
                <p>Try one of these, or type your own question.</p>
                <ul className="starters">{starters.map((s) => <li key={s}><button type="button" className="chip" onClick={() => send(s)}>{s}</button></li>)}</ul>
              </section>
            )}
            <ol className="messages" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation with your AI tutor">
              {messages.map((m) => m.role === 'user'
                ? <li key={m.id} className="msg msg--user"><div className="msg__bubble"><span className="sr-only">You said: </span>{m.text}</div></li>
                : <Answer key={m.id} msg={m} latest={m.id === lastTutor} busy={busy} onAsk={send} onRetry={() => retry(m.id)} />)}
            </ol>
          </div>
          <button type="button" className="jump" hidden={!away || messages.length === 0} onClick={() => thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' })}><Icon name="i-arrow-down" /><span>Latest</span></button>
        </div>
        <form className="composer" autoComplete="off" onSubmit={(e: FormEvent) => { e.preventDefault(); send(text); }}>
          <label className="sr-only" htmlFor="composer-input">Message your AI tutor</label>
          <textarea
            id="composer-input" ref={input} rows={1} maxLength={MAX_MESSAGE} placeholder="Ask a question…" enterKeyHint="send" value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }}
          />
          {busy
            ? <button type="button" className="send send--stop" aria-label="Stop answering" onClick={stop}><Icon name="i-stop" /></button>
            : <button type="submit" className="send" aria-label="Send message" disabled={!text.trim()}><Icon name="i-send" /></button>}
        </form>
        <p className="tutor__foot">Enter to send · Shift+Enter for a new line · Esc to stop. AI can make mistakes, so check important answers.</p>
      </Main>
    </PageStyles>
  );
}
