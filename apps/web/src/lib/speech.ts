import type { Block } from './tutor';

/* ---------- Turning an answer into words that can be said ---------- */

const WORDS: Readonly<Record<string, string>> = {
  cdot: 'times', times: 'times', div: 'divided by', pm: 'plus or minus', int: 'the integral of', sum: 'the sum of', infty: 'infinity',
  to: 'to', rightarrow: 'gives', Rightarrow: 'so', Leftrightarrow: 'means the same as', le: 'is at most', leq: 'is at most', ge: 'is at least', geq: 'is at least',
  neq: 'is not equal to', ne: 'is not equal to', approx: 'is about', degree: 'degrees', circ: 'degrees', ldots: 'and so on', dots: 'and so on',
  sin: 'sine', cos: 'cosine', tan: 'tangent', ln: 'natural log', log: 'log', lim: 'the limit', det: 'determinant', exp: 'exponential',
};
const POWERS: Readonly<Record<string, string>> = { '2': 'squared', '3': 'cubed', "'": 'prime', '\\circ': 'degrees', '\\degree': 'degrees' };

/** Reads a formula as words, near enough to follow by ear: `\frac{1}{2}x^{2}` is "1 over 2 x squared". */
export function sayMath(tex: string): string {
  let s = tex.slice(0, 600).replace(/\\begin\{[a-z]*\}|\\end\{[a-z]*\}/g, ' ').replace(/\\\\/g, ', next row, ').replace(/&/g, ', ');
  s = s.replace(/\\(?:left|right)\b|\\[,;:! ]|\\q?quad/g, ' ').replace(/\\(?:text|mathrm|mathbf)\{([^{}]*)\}/g, ' $1 ');
  // Innermost groups first, so a fraction inside a root inside a power all come out.
  for (let i = 0; i < 12; i += 1) {
    const before = s;
    s = s
      .replace(/\\d?frac\{([^{}]*)\}\{([^{}]*)\}/g, ' $1 over $2 ')
      .replace(/\\sqrt\{([^{}]*)\}/g, ' the square root of $1 ')
      .replace(/\^(?:\{([^{}]*)\}|(\\[a-zA-Z]+|[^\s{\\]))/g, (_all, group: string | undefined, one: string | undefined) => {
        const power = (group ?? one ?? '').trim();
        return ` ${POWERS[power] ?? `to the power ${power}`} `;
      })
      .replace(/_(?:\{([^{}]*)\}|([^\s{]))/g, (_all, group: string | undefined, one: string | undefined) => ` ${group ?? one ?? ''} `);
    if (s === before) break;
  }
  return s
    .replace(/\\([a-zA-Z]+)/g, (_all, name: string) => ` ${WORDS[name] ?? name} `)
    .replace(/[{}\\]/g, ' ')
    .replace(/=/g, ' equals ').replace(/\+/g, ' plus ').replace(/[-−]/g, ' minus ').replace(/</g, ' is less than ').replace(/>/g, ' is greater than ')
    .replace(/\*/g, ' times ').replace(/\//g, ' over ').replace(/'/g, ' prime ')
    .replace(/\s+/g, ' ').replace(/ ,/g, ',').trim();
}

const sayText = (text: string): string => text.replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1').replace(/\$([^$]+)\$/g, (_all, tex: string) => ` ${sayMath(tex)} `).replace(/\s+/g, ' ').replace(/ ([.,;:?!])/g, '$1').trim();

const ended = (s: string): string => (/[.!?:]$/.test(s) ? s : `${s}.`);

/** A whole answer as plain sentences. */
export function sayBlocks(blocks: readonly Block[]): string {
  return blocks
    .map((b) => {
      switch (b.type) {
        case 'text':
          return ended(sayText(b.text));
        case 'math':
          return ended(b.alt ?? sayMath(b.tex));
        case 'steps':
          return [...(b.title ? [ended(sayText(b.title))] : []), ...b.items.map((item, i) => `Step ${i + 1}. ${ended(sayText(item))}`)].join(' ');
        case 'callout':
          return `${ended(sayText(b.label))} ${ended(sayText(b.text))}`;
      }
    })
    .join(' ');
}

/** Some browsers go silent part way through a long speech, so it is said a sentence or two at a time. */
export function pieces(text: string, max = 180): string[] {
  const out: string[] = [];
  let line = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (line && (line.length + word.length + 1 > max || (/[.!?]$/.test(line) && line.length > max / 2))) {
      out.push(line);
      line = '';
    }
    line = line ? `${line} ${word}` : word;
  }
  if (line) out.push(line);
  return out;
}

/* ---------- Reading aloud ---------- */

export const canSpeak = (): boolean => 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

/** A Nigerian English voice if the device has one, then British, then any English. */
export function pickVoice(voices: readonly SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const code = (v: SpeechSynthesisVoice) => v.lang.replace('_', '-').toLowerCase();
  return voices.find((v) => code(v) === 'en-ng') ?? voices.find((v) => code(v) === 'en-gb') ?? voices.find((v) => code(v).startsWith('en')) ?? null;
}

/** Reads text aloud with the device's own voice. `onEnd` runs once, when it finishes or cannot go on, but not when it is stopped. */
export function speak(text: string, onEnd: () => void): () => void {
  const synth = window.speechSynthesis;
  synth.cancel();
  const parts = pieces(text);
  const voice = pickVoice(synth.getVoices());
  let live = true;
  let current: SpeechSynthesisUtterance | null = null; // held on to: some browsers drop one nobody refers to, and its events with it
  const finish = () => {
    if (!live) return;
    live = false;
    onEnd();
  };
  const next = () => {
    if (!live) return;
    const part = parts.shift();
    if (part === undefined) return finish();
    current = new SpeechSynthesisUtterance(part);
    current.lang = voice?.lang ?? 'en-GB';
    if (voice) current.voice = voice;
    current.onend = next;
    current.onerror = finish;
    synth.speak(current);
  };
  next();
  return () => {
    live = false;
    current = null;
    synth.cancel();
  };
}

/* ---------- Asking by voice ---------- */

/** The part of the browser's speech recognition used here. TypeScript does not describe it, and Chrome and Safari still prefix it. */
interface Recognition {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
const recognizer = (): (new () => Recognition) | undefined => {
  const w = window as unknown as Record<string, (new () => Recognition) | undefined>;
  return w['SpeechRecognition'] ?? w['webkitSpeechRecognition'];
};
export const canListen = (): boolean => recognizer() !== undefined;

const LISTEN_ERRORS: Readonly<Record<string, string>> = {
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser settings, then try again.',
  'service-not-allowed': 'Speech is switched off in this browser. Type your question instead.',
  'audio-capture': "We couldn't find a microphone.",
  'no-speech': "We didn't hear anything. Tap the microphone and try again.",
  network: 'Turning speech into text needs a connection. Try again, or type your question.',
};

/** Listens until the student stops talking or `stop` is called. `onText` gets everything heard so far each time it changes. */
export function listen(on: { text: (heard: string) => void; end: (problem: string | null) => void }): { stop: () => void; abort: () => void } {
  const Recognizer = recognizer();
  let problem: string | null = null;
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    on.end(problem);
  };
  if (!Recognizer) {
    problem = "This browser can't turn speech into text. Type your question instead.";
    finish();
    return { stop: () => undefined, abort: () => undefined };
  }
  const ear = new Recognizer();
  ear.lang = 'en-NG';
  ear.interimResults = true;
  ear.continuous = false;
  ear.onresult = (event) => {
    if (!over) on.text(Array.from(event.results, (r) => r[0]?.transcript ?? '').join('').replace(/\s+/g, ' ').trim());
  };
  ear.onerror = (event) => {
    if (event.error !== 'aborted') problem = LISTEN_ERRORS[event.error] ?? "We couldn't hear that. Try again, or type your question.";
  };
  ear.onend = finish;
  try {
    ear.start();
  } catch {
    problem = "We couldn't start the microphone. Try again.";
    finish();
  }
  return {
    stop: () => ear.stop(),
    abort: () => {
      over = true;
      ear.abort();
    },
  };
}
