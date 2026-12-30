import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { messageOf } from '../lib/api';
import { reducedMotion } from '../lib/format';
import { PhotoError, photoUrl, pictureIn, preparePhoto, type Photo } from '../lib/photo';
import { useUser } from '../lib/session';
import { canListen, canSpeak, listen, sayBlocks, speak } from '../lib/speech';
import { localStore, tabStore } from '../lib/store';
import { askTutor, MAX_MESSAGE, newConversation, newId, parseMistake, parseStored, topicQuestion, toStored, type ApproachKind, type Block, type ChatMessage, type MistakeRef, type TutorMessage, type UserMessage } from '../lib/tutor';
import { LEVEL_NAMES, type Syllabus } from '../lib/types';
import { useLoad } from '../lib/useLoad';
import { useTitle } from '../lib/useTitle';
import mathCss from '../styles/math.css?url';
import tutorCss from '../styles/tutor.css?url';
import { Icon } from '../ui/Icon';
import type { IconName } from '../ui/icon-names';
import { MathBlock, MathText } from '../ui/MathText';
import { ReportAnswer } from '../ui/ReportAnswer';
import { PageStyles } from '../ui/PageStyles';
import { LogoScene } from '../ui/Scene';
import { Main } from '../ui/Shell';
import { useToast } from '../ui/Toasts';
import { allTopics, useTopicPicker } from '../ui/TopicPicker';

const STORE = 'm3ta.tutor.v2';
const VOICE_OK = 'm3ta.voice.ok';
const PHOTO_QUESTION = 'Help me with the question in this photo.';
const JUNIOR = ['Explain how to add fractions', "Explain photosynthesis like I'm five", 'What is a noun?', 'Give me a fractions practice problem'];
const SENIOR = ['Explain quadratic equations', "Explain osmosis like I'm five", 'Teach me about inflation', 'Give me a practice problem on projectile motion'];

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

/** The whole syllabus, to start a lesson from: search it, or narrow it down by subject and class. */
function TopicBrowser({ syllabus, onTeach }: { syllabus: Syllabus; onTeach: (topic: string) => void }) {
  const [find, setFind] = useState('');
  const { picked, fields } = useTopicPicker(syllabus);
  const all = allTopics(syllabus);
  const words = find.trim().toLowerCase();
  const found = words.length > 1 ? all.filter((t) => t.topic.name.toLowerCase().includes(words)) : [];
  return (
    <details className="browser">
      <summary>Browse all {all.length} topics in {syllabus.subjects.length} subjects</summary>
      <div className="browser__body">
        <div className="field"><label htmlFor="find-topic">Search for a topic</label><input id="find-topic" type="text" autoComplete="off" value={find} onChange={(e) => setFind(e.target.value)} /></div>
        {words.length > 1 ? (
          <ul className="browser__found">
            {found.slice(0, 12).map((t) => <li key={t.topic.id}><button type="button" onClick={() => onTeach(t.topic.name)}><strong>{t.topic.name}</strong><span>{t.subject}, {LEVEL_NAMES[t.level]}</span></button></li>)}
            {found.length === 0 && <li className="browser__none">Nothing on the syllabus matches “{find.trim()}”. You can still ask about it below.</li>}
            {found.length > 12 && <li className="browser__none">{found.length - 12} more. Type a little more to narrow it down.</li>}
          </ul>
        ) : (
          <>
            <div className="browser__menus">{fields}</div>
            <button type="button" className="btn btn--primary btn--sm" disabled={!picked} onClick={() => picked && onTeach(picked.topic.name)}><span className="btn__label">Teach me this</span></button>
          </>
        )}
      </div>
    </details>
  );
}

function Question({ msg }: { msg: UserMessage }) {
  return (
    <li className="msg msg--user">
      <div className="msg__bubble">
        <span className="sr-only">You said: </span>
        {msg.photo && <img className="msg__photo" src={photoUrl(msg.photo)} alt="The photo you sent" />}
        {msg.photo === null && <span className="msg__gone"><Icon name="i-image" />Photo sent</span>}
        {msg.text}
      </div>
    </li>
  );
}

function Answer({ msg, latest, busy, reading, onAsk, onRetry, onRead }: { msg: TutorMessage; latest: boolean; busy: boolean; reading: boolean; onAsk: (text: string) => void; onRetry: (() => void) | null; onRead: (() => void) | null }) {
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
          {msg.state === 'error' && <><p className="blk-text">{msg.errorMessage}</p>{onRetry ? <div className="msg__actions"><button type="button" className="btn btn--secondary btn--sm" disabled={busy} onClick={onRetry}>Try again</button></div> : <p className="msg__stopped">To try again, add the photo once more.</p>}</>}
          {onRead && (
            <button type="button" className="listen" aria-pressed={reading} onClick={onRead}><Icon name={reading ? 'i-stop' : 'i-speaker'} /><span>{reading ? 'Stop reading' : 'Read aloud'}</span></button>
          )}
          {msg.state === 'done' && msg.answer && <ReportAnswer answer={msg.answer} />}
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

  const ask = useCallback(async (text: string, extra: { mistake?: MistakeRef; photo?: Photo } = {}) => {
    const message = text.trim();
    if (active.current || !message || message.length > MAX_MESSAGE) return;
    const ctl = new AbortController();
    active.current = ctl;
    setBusy(true);
    const answer: TutorMessage = { id: newId(), role: 'tutor', approach: null, blocks: [], followUps: [], state: 'streaming', errorMessage: '' };
    const update = (change: (m: TutorMessage) => Partial<TutorMessage>) => setMessages((all) => all.map((m) => (m.id === answer.id && m.role === 'tutor' ? { ...m, ...change(m) } : m)));
    setMessages((all) => [...all, { id: newId(), role: 'user', text: message, ...extra }, answer]);
    try {
      await askTutor({ conversationId: conversation.current, message, ...extra }, ctl.signal, (event) => {
        if (event.type === 'start') update(() => ({ approach: event.approach }));
        if (event.type === 'block') update((m) => ({ blocks: [...m.blocks, event.block] }));
        if (event.type === 'followups') update(() => ({ followUps: event.items }));
        if (event.type === 'done' && event.answer) update(() => ({ answer: event.answer ?? '' }));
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
    if (busy || question?.role !== 'user' || question.photo === null) return;
    setMessages(messages.filter((_, i) => i !== at && i !== at - 1));
    void ask(question.text, { ...(question.mistake ? { mistake: question.mistake } : {}), ...(question.photo ? { photo: question.photo } : {}) });
  };
  return { messages, busy, ask, stop, reset, retry };
}

/** Phones get two buttons, because many no longer offer the camera when a page asks for a picture. Computers only need the first. */
function PhotoButtons({ disabled, onPick }: { disabled: boolean; onPick: (file: File | undefined) => void }) {
  const library = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const picker = (ref: typeof library, label: string, capture: boolean) => (
    <input
      ref={ref} type="file" accept="image/*" hidden aria-label={label} {...(capture ? { capture: 'environment' as const } : {})}
      onChange={(e) => { onPick(e.target.files?.[0]); e.target.value = ''; }}
    />
  );
  return (
    <>
      {picker(library, 'Photo file', false)}
      {picker(camera, 'Camera photo', true)}
      <button type="button" className="tool tool--camera" aria-label="Take a photo" disabled={disabled} onClick={() => camera.current?.click()}><Icon name="i-camera" /></button>
      <button type="button" className="tool" aria-label="Add a photo" disabled={disabled} onClick={() => library.current?.click()}><Icon name="i-image" /></button>
    </>
  );
}

/** Reads one answer aloud at a time. */
function useReader() {
  const [reading, setReading] = useState<string | null>(null);
  const silence = useRef<(() => void) | null>(null);
  const quiet = useCallback(() => {
    silence.current?.();
    silence.current = null;
    setReading(null);
  }, []);
  const read = (msg: TutorMessage) => {
    quiet();
    if (reading === msg.id) return;
    setReading(msg.id);
    silence.current = speak(sayBlocks(msg.blocks), () => setReading(null));
  };
  useEffect(() => {
    if (canSpeak()) window.speechSynthesis.getVoices(); // browsers load the list only once asked, too late for the first answer
    return () => silence.current?.();
  }, []);
  return { reading, read, quiet };
}

/** Turns speech into text in the message box. The student reads it over and sends it themselves. */
function useVoice(text: string, setText: (text: string) => void, onProblem: (message: string) => void) {
  const [listening, setListening] = useState(false);
  const ear = useRef<ReturnType<typeof listen> | null>(null);
  useEffect(() => () => ear.current?.abort(), []);
  const start = () => {
    const before = text.trim();
    setListening(true);
    ear.current = listen({
      text: (heard) => setText(`${before}${before && heard ? ' ' : ''}${heard}`.slice(0, MAX_MESSAGE)),
      end: (problem) => {
        ear.current = null;
        setListening(false);
        if (problem) onProblem(problem);
      },
    });
  };
  /** Stops at once and ignores anything still being worked out. */
  const cancel = useCallback(() => {
    ear.current?.abort();
    ear.current = null;
    setListening(false);
  }, []);
  return { listening, start, finish: () => ear.current?.stop(), cancel };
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
  const about = useLoad<{ photos: boolean; ai?: boolean }>('/tutor').data;
  const photos = about?.photos === true;
  const syllabus = useLoad<Syllabus>('/curriculum').data;
  const [photo, setPhoto] = useState<Photo | null>(null);
  const [opening, setOpening] = useState(false);
  const [problem, setProblem] = useState('');
  const [asking, setAsking] = useState(false); // explaining the microphone, the first time
  const newestFile = useRef(0);
  const { reading, read, quiet } = useReader();
  const voice = useVoice(text, setText, setProblem);
  const cancelVoice = voice.cancel;

  // The dashboard and quiz pages link here with something to ask. Ask it once, then clean the address.
  // Waiting a tick means a page that is set up twice (React does this while developing) still asks only once.
  useEffect(() => {
    if (params.size === 0) return;
    const timer = window.setTimeout(() => {
      const mistake = parseMistake(params.get('mistake'));
      const question = topicQuestion(params.get('topic'));
      const draft = params.get('ask')?.trim().slice(0, MAX_MESSAGE);
      setParams({}, { replace: true });
      if (draft) {
        // Someone else could have written this link, so the student reads it and sends it themselves.
        setText(draft);
        input.current?.focus();
      }
      if (!mistake && !question) return;
      reset();
      void ask(mistake ? 'Why was my answer wrong?' : (question ?? ''), mistake ? { mistake } : {});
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
      if (event.key !== 'Escape') return;
      stop();
      quiet();
      cancelVoice();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [stop, quiet, cancelVoice]);

  const clearComposer = () => {
    newestFile.current += 1; // a photo still being opened no longer belongs here
    voice.cancel();
    quiet();
    setAway(false);
    setText('');
    setPhoto(null);
    setOpening(false);
    setProblem('');
    setAsking(false);
  };
  const send = (message: string, withPhoto: Photo | null = null) => {
    const words = message.trim() || (withPhoto ? PHOTO_QUESTION : '');
    if (busy || opening || !words) return;
    clearComposer();
    void ask(words, withPhoto ? { photo: withPhoto } : {});
    input.current?.focus();
  };
  const addPhoto = async (file: File | null | undefined) => {
    if (!file) return;
    const mine = ++newestFile.current;
    setProblem('');
    setOpening(true);
    try {
      const ready = await preparePhoto(file);
      if (mine !== newestFile.current) return;
      setPhoto(ready);
      input.current?.focus();
    } catch (error) {
      if (mine === newestFile.current) setProblem(error instanceof PhotoError ? error.message : "We couldn't open that photo. Try another one.");
    } finally {
      if (mine === newestFile.current) setOpening(false);
    }
  };
  const talk = () => {
    setProblem('');
    setAsking(false);
    quiet(); // so it does not hear itself
    voice.start();
  };
  const onMic = () => {
    if (voice.listening) voice.finish();
    else if (localStore.get(VOICE_OK)) talk();
    else setAsking(true);
  };
  const lastTutor = messages.findLast((m) => m.role === 'tutor')?.id;
  const starters = user.level?.startsWith('jss') ? JUNIOR : SENIOR;

  return (
    <PageStyles sheets={[mathCss, tutorCss]}>
      <Main className="tutor" labelledBy="tutor-title">
        <div className="tutor__head">
          <div>
            <div className="tutor__title"><h1 id="tutor-title" tabIndex={-1}>AI Tutor</h1>{about && <span className="powered"><Icon name={about.ai === false ? 'i-list' : 'i-spark'} />{about.ai === false ? 'From the syllabus notes' : 'Powered by AI'}</span>}</div>
            <p className="tutor__sub">{about?.ai === false ? "Ask about any topic on the JSS 1 to SS 3 syllabus. If it doesn't click, just say so and I'll try a different way." : "Ask anything, in any subject. If it doesn't click, just say so and I'll try a different way."}</p>
          </div>
          <div className="tutor__tools">
            <button type="button" className="btn btn--secondary btn--sm" onClick={() => { clearComposer(); reset(); toast('Started a new chat.'); input.current?.focus(); }}><Icon name="i-plus" /><span>New chat</span></button>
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
                {syllabus && <TopicBrowser syllabus={syllabus} onTeach={(topic) => send(topicQuestion(topic) ?? topic)} />}
              </section>
            )}
            <ol className="messages" role="log" aria-live="polite" aria-relevant="additions" aria-label="Conversation with your AI tutor">
              {messages.map((m, i) => {
                if (m.role === 'user') return <Question key={m.id} msg={m} />;
                const asked = messages[i - 1];
                return (
                  <Answer
                    key={m.id} msg={m} latest={m.id === lastTutor} busy={busy} reading={reading === m.id} onAsk={send}
                    onRetry={asked?.role === 'user' && asked.photo === null ? null : () => retry(m.id)}
                    onRead={canSpeak() && m.state !== 'streaming' && m.blocks.length > 0 ? () => read(m) : null}
                  />
                );
              })}
            </ol>
          </div>
          <button type="button" className="jump" hidden={!away || messages.length === 0} onClick={() => thread.current?.scrollTo({ top: thread.current.scrollHeight, behavior: reducedMotion() ? 'auto' : 'smooth' })}><Icon name="i-arrow-down" /><span>Latest</span></button>
        </div>
        {asking && (
          <div className="ask-voice" role="group" aria-labelledby="ask-voice-title">
            <div>
              <p id="ask-voice-title"><strong>Ask with your voice?</strong></p>
              <p>Your browser listens and types what you say. It may use Google's, Apple's or Microsoft's speech service to do it. M3taLearn never records you or keeps the sound.</p>
            </div>
            <div className="ask-voice__actions">
              <button type="button" className="btn btn--secondary btn--sm" onClick={() => { setAsking(false); input.current?.focus(); }}>Not now</button>
              <button type="button" className="btn btn--primary btn--sm" autoFocus onClick={() => { localStore.set(VOICE_OK, '1'); talk(); }}>Use my voice</button>
            </div>
          </div>
        )}
        {(photo || opening) && (
          <div className="attached">
            {photo && <img src={photoUrl(photo)} alt="The photo you are about to send" />}
            <p role="status">{opening ? 'Opening your photo…' : 'Photo ready. Add a question, or just send it. Leave out faces and private details.'}</p>
            {photo && <button type="button" className="tool" aria-label="Remove photo" onClick={() => { setPhoto(null); input.current?.focus(); }}><Icon name="i-close" /></button>}
          </div>
        )}
        {problem && <p className="composer__problem" role="alert">{problem}</p>}
        <form className={`composer${photos || canListen() ? ' composer--tools' : ''}`} autoComplete="off" onSubmit={(e: FormEvent) => { e.preventDefault(); send(text, photo); }}>
          <label className="sr-only" htmlFor="composer-input">Message your AI tutor</label>
          <textarea
            id="composer-input" ref={input} rows={1} maxLength={MAX_MESSAGE} placeholder={voice.listening ? 'Listening…' : photo ? 'What should I help with?' : 'Ask a question…'} enterKeyHint="send" value={text}
            onChange={(e) => { voice.cancel(); setText(e.target.value); }}
            onPaste={(e) => { const picture = photos ? pictureIn(e.clipboardData) : null; if (picture) { e.preventDefault(); void addPhoto(picture); } }}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text, photo); } }}
          />
          {photos && <PhotoButtons disabled={opening} onPick={(file) => void addPhoto(file)} />}
          {canListen() && (
            <button type="button" className={`tool${voice.listening ? ' tool--live' : ''}`} aria-label={voice.listening ? 'Stop listening' : 'Ask with your voice'} aria-pressed={voice.listening} onClick={onMic}><Icon name="i-mic" /></button>
          )}
          {busy
            ? <button type="button" className="send send--stop" aria-label="Stop answering" onClick={stop}><Icon name="i-stop" /></button>
            : <button type="submit" className="send" aria-label="Send message" disabled={opening || (!text.trim() && !photo)}><Icon name="i-send" /></button>}
        </form>
        <p className="tutor__foot">Enter to send · Shift+Enter for a new line · Esc to stop. {about?.ai === false ? 'Check important answers with your teacher or textbook.' : 'You are talking to an AI, not a person. It can make mistakes, so check important answers. Keep your address, phone number and passwords to yourself.'}</p>
      </Main>
    </PageStyles>
  );
}
