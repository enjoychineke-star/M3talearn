import type { Level } from '../../platform/levels.js';
import type { TopicNotes } from '../curriculum/index.js';
import { LESSONS, TOPIC_NAMES } from './lessons.js';
import { definition, factAsked, levelIn, nameOf, samples, teach as teachNotes, topicChip, type TopicLibrary } from './library.js';
import { LESSON_KINDS, TOPIC_IDS } from './types.js';
import { LIMITS } from './types.js';
import type { ApproachKind, Block, FollowUp, HistoryEntry, LessonKind, MistakeContext, ModelEvent, ModelRequest, TopicId, WrittenTopic, TutorModel } from './types.js';

/** What the student has already seen, worked out from the conversation (the model itself keeps no state). */
interface Progress {
  readonly topic: TopicId | null;
  readonly seen: ReadonlyMap<TopicId, ReadonlySet<LessonKind>>;
  /** How many lessons of each kind have been given, as `topic/kind`. */
  readonly given: ReadonlyMap<string, number>;
}

type Intent =
  | { readonly kind: 'explain'; readonly topic: TopicId }
  | { readonly kind: 'confused' | 'eli5' | 'example' | 'recipe' | 'angle' | 'symbols' | 'idea' | 'practice'; readonly topic: TopicId | null }
  | { readonly kind: 'understood' | 'greeting' | 'menu' | 'unknown' };

interface Answer {
  readonly kind: ApproachKind;
  readonly label: string;
  readonly blocks: readonly Block[];
  readonly followUps: readonly FollowUp[];
  readonly topic: TopicId | null;
}

/** Order in which "I don't understand" moves through new styles before asking what exactly is unclear. */
const CONFUSION_ORDER: readonly LessonKind[] = ['angle', 'worked', 'eli5'];

const RX = {
  eli5: /like (i'?m|i am|im) (5|five|a kid|a child|a baby)|\beli5\b|in (plain|simple) (words|english|terms)|simpler (words|terms)|for (a )?(kid|child|beginner)s?|baby steps/,
  symbols: /\b(symbols?|notation|squiggl\w*)\b/,
  idea: /idea (behind|of)|what('?s| is) (it|this) (for|used for)|why (does|do|is) (it|this) matter|real[- ]world|where (is|do) (it|we|you) use/,
  practice: /\bquiz\b|practi[sc]e|test me|(give|ask) me (a |another |one )?(more )?(problem|question|exercise)s?|another (one|question|problem)|can'?t do one|do one (myself|on my own)|try (one|it) (myself|on my own)/,
  confused: /(don'?t|do not|dont|didn'?t|can'?t|cannot)\s+(really\s+|quite\s+)?(understand|get (it|this|that)|follow)|\bconfus|i'?m lost|\blost\b|makes? no sense|doesn'?t make sense|too (hard|complicated|difficult)|what do you mean|^huh|^what$|unclear|still stuck|no idea/,
  recipe: /step[- ]by[- ]step|break(ing)? (it )?down|breakdown|walk me through|recipe/,
  example: /example|show me (one|with|how)|with (real )?numbers|\bworked\b|try one/,
  angle: /analogy|another way|different(ly| way| angle| explanation)|explain (it )?(differently|again)|everyday|real[- ]life|say it (another|differently)/,
  understood: /\b(i (get|understand|see) (it|now|this|that)|got it|makes sense|that (helps|makes sense)|clear now|thank(s| you)|thx|perfect|awesome)\b|^(oh )?(ok|okay|i see)$/,
  menu: /(different|another|other|new) topic|something else|what else/,
  explain: /\b(explain|teach|tell me about|what is|what's|help me with|go over)\b/,
  greeting: /^(hi|hello|hey|yo|good (morning|afternoon|evening))\b/,
} as const;

const TOPIC_PATTERNS: ReadonlyArray<readonly [WrittenTopic, RegExp]> = [
  ['chain-rule', /chain\s*rule/],
  ['integration', /integrat|integral|antiderivative|∫/],
  ['differential-equations', /differential|\bodes?\b|separable/],
  ['matrices', /matri(x|ces)/],
];

const normalize = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, ' ')
    .replace(/[.!?]+$/, '')
    .trim();

/** Asking for a style ("like I'm five", "a practice problem on…") says nothing about the topic, and would drown it out in a search. */
const STYLE = new RegExp(`${RX.eli5.source}|(give|show|set|ask) me|\\b(a|an|another|some|more|one)\\b|\\bpracti[sc]e( (problem|question|exercise)s?)?\\b|\\b(problem|question|exercise)s? (on|about|in|for)\\b|step[- ]by[- ]step|real[- ]life|in detail`, 'gi');
const withoutStyle = (message: string): string => message.replace(/[’‘]/g, "'").replace(STYLE, ' ');

const detectTopic = (t: string): WrittenTopic | null => TOPIC_PATTERNS.find(([, rx]) => rx.test(t))?.[0] ?? null;

const isWritten = (value: string | null): value is WrittenTopic => TOPIC_IDS.some((id) => id === value);

const isLessonKind = (value: string | null): value is LessonKind => LESSON_KINDS.some((k) => k === value);

function progressOf(history: readonly HistoryEntry[], isTopic: (value: string | null) => value is TopicId): Progress {
  const seen = new Map<TopicId, Set<LessonKind>>();
  const given = new Map<string, number>();
  let topic: TopicId | null = null;
  for (const entry of history) {
    if (entry.role !== 'tutor') continue;
    // A reply that offered the topic list (no topic) starts the choice again.
    if (isTopic(entry.topic)) topic = entry.topic;
    else if (entry.kind === 'info') topic = null;
    if (isTopic(entry.topic) && isLessonKind(entry.kind)) {
      const kinds = seen.get(entry.topic) ?? new Set<LessonKind>();
      kinds.add(entry.kind);
      seen.set(entry.topic, kinds);
      const key = `${entry.topic}/${entry.kind}`;
      given.set(key, (given.get(key) ?? 0) + 1);
    }
  }
  return { topic, seen, given };
}

function classify(message: string, progress: Progress, named: TopicId | null): Intent {
  const t = normalize(message);
  const current = named ?? progress.topic;
  if (RX.eli5.test(t)) return { kind: 'eli5', topic: current };
  // "Explain chemical symbols" is a topic; "explain the symbols" is about the topic on the table.
  if (RX.symbols.test(t) && !(named && named.includes('symbol'))) return { kind: 'symbols', topic: current };
  if (RX.idea.test(t)) return { kind: 'idea', topic: current };
  if (RX.practice.test(t) && !(named && RX.explain.test(t) && !/quiz|test me/.test(t))) return { kind: 'practice', topic: current };
  if (RX.confused.test(t)) return { kind: 'confused', topic: current };
  if (RX.recipe.test(t)) return { kind: 'recipe', topic: current };
  if (RX.example.test(t)) return { kind: 'example', topic: current };
  if (RX.angle.test(t)) return { kind: 'angle', topic: current };
  if (RX.menu.test(t)) return { kind: 'menu' };
  if (named) return { kind: 'explain', topic: named };
  if (RX.understood.test(t)) return { kind: 'understood' };
  if (RX.explain.test(t) && progress.topic) return { kind: 'explain', topic: progress.topic };
  if (RX.greeting.test(t)) return { kind: 'greeting' };
  return { kind: 'unknown' };
}

const text = (value: string): Block => ({ type: 'text', text: value });

const topicChips = (): FollowUp[] => TOPIC_IDS.map((id) => ({ label: TOPIC_NAMES[id], prompt: `Explain ${TOPIC_NAMES[id]}` }));

/** Every topic name the tutor can offer when it does not know what to teach. */
type Menu = (intro: string) => Answer;
const writtenMenu: Menu = (intro) => ({ kind: 'info', label: 'Pick a topic', blocks: [text(intro)], followUps: topicChips(), topic: null });

function nextApproach(seen: ReadonlySet<LessonKind>): LessonKind | 'diagnose' {
  return CONFUSION_ORDER.find((kind) => !seen.has(kind)) ?? 'diagnose';
}

function diagnose(topic: WrittenTopic): Answer {
  return {
    kind: 'diagnose',
    label: 'Finding the sticking point',
    blocks: [
      text(`We've tried a few different ways on ${TOPIC_NAMES[topic]}, so let's find exactly where it gets fuzzy.`),
      text('Which of these sounds closest to you?'),
      {
        type: 'steps',
        title: 'Where does it go wrong?',
        items: ["I don't get the **idea**: what is it for?", 'I get the idea, but the **symbols** confuse me.', "I understand it, but I **can't do one** on my own."],
      },
      text("Pick one, and I'll zoom in on that part."),
    ],
    followUps: [
      { label: 'What is it for?', prompt: 'What is the idea behind it?' },
      { label: 'Explain the symbols', prompt: 'Explain the symbols' },
      { label: "I can't do one myself", prompt: "I can't do one on my own" },
    ],
    topic,
  };
}

function lesson(topic: WrittenTopic, kind: LessonKind, seen: ReadonlySet<LessonKind>): Answer {
  const found = LESSONS[topic][kind];
  const blocks = kind === 'eli5' && seen.has('eli5')
    ? [text("Here's the five-year-old version again. If it still isn't landing, tell me which part feels fuzzy."), ...found.blocks]
    : found.blocks;
  return { kind, label: found.label, blocks, followUps: found.followUps, topic };
}

function practiceNotice(topic: TopicId | null, topicName: string | null, menu: Menu, example: { prompt: string; explanation: string; answer: string } | null = null): Answer {
  const name = topicName ?? 'any topic';
  return {
    kind: 'info',
    label: 'Practice',
    blocks: [
      text(`For graded practice on ${name}, open **Quizzes**: questions there are marked and feed your progress. I can't mark answers myself.`),
      ...(example
        ? [
            text('Here is one to try now. Work it out on paper before you read on.'),
            { type: 'callout' as const, label: 'Try this one', text: example.prompt },
            text(`**Working:** ${example.explanation}`),
            { type: 'callout' as const, label: 'Answer', text: example.answer },
          ]
        : [text('I can walk through a worked example, or break the method into steps, so the quiz feels easier.')]),
    ],
    followUps: topic
      ? [
          { label: 'Show a worked example', prompt: `Show me an example of ${name}` },
          { label: 'Step-by-step breakdown', prompt: `Give me a step-by-step breakdown of ${name}` },
        ]
      : menu('').followUps,
    topic,
  };
}

const clip = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);

/** Walks through a missed quiz question: what was asked, what the student chose, and the working that was written for it. */
function mistakeAnswer(mistake: MistakeContext, library?: TopicLibrary): Answer {
  const notes = mistake.topicId ? (library?.notes(mistake.topicId) ?? null) : null;
  const written = notes ? null : detectTopic(normalize(mistake.topic));
  const topic: TopicId | null = notes?.id ?? written;
  const name = notes ? nameOf(notes) : written ? TOPIC_NAMES[written] : null;
  return {
    kind: 'diagnose',
    label: 'Why that answer was wrong',
    blocks: [
      text("Let's go through the question you missed. Getting one wrong is useful: it shows exactly where to look."),
      { type: 'callout', label: 'The question', text: clip(mistake.prompt, LIMITS.calloutText) },
      { type: 'callout', label: 'You chose', text: clip(mistake.yourAnswer, LIMITS.calloutText) },
      { type: 'callout', label: 'Correct answer', text: clip(mistake.correctAnswer, LIMITS.calloutText) },
      text('Here is the working behind the correct answer:'),
      text(clip(mistake.explanation, LIMITS.text)),
      text('Put your answer next to that working. Find the first step where they stop matching: that step is what to practise.'),
    ],
    followUps: name
      ? [
          { label: 'Explain it another way', prompt: `Explain ${name} another way` },
          { label: 'Show a worked example', prompt: `Show me an example of ${name}` },
          { label: 'Step-by-step recipe', prompt: `Give me a step-by-step breakdown of ${name}` },
        ]
      : [{ label: 'Quiz me', prompt: 'Quiz me' }],
    topic,
  };
}

/** Choosing a stream, a course or JAMB subjects has its own page, which knows the student's scores. */
const PATH_RX = /\b(which|what|choose|pick|select|best)\b.{0,40}\b(course|department|career|stream|subject combination)s?\b|\b(science|arts?|commercial)\b.{0,12}\bor\b.{0,12}\b(science|arts?|commercial)\b|\b(choose|pick|decide|between|switch)\b.{0,30}\b(science|arts?|commercial)\b.{0,14}\b(and|or)\b.{0,14}\b(science|arts?|commercial)\b|\bjamb\b|\b(study|read)\b.{0,30}\b(in|at) (the )?university\b/;

const pathAnswer = (menu: Menu): Answer => ({
  kind: 'info',
  label: 'Your path',
  blocks: [
    text('That is a big choice, so use everything you know about yourself. Open **My path**: it puts your quiz results next to what you enjoy and shows which stream, or which university courses, fit you, with the JAMB subjects each one needs.'),
    { type: 'steps', title: 'Three questions to ask yourself', items: ['Which subjects do I score well in **without** being pushed?', 'Which subjects do I enjoy even when they are hard?', 'What kind of work would I be happy doing, and which subjects does it need?'] },
    text('Then talk it over with a parent and your school counsellor. For timed JAMB practice in SS 3, open **JAMB practice**.'),
  ],
  followUps: menu('').followUps,
  topic: null,
});

/** The curriculum files the topics written by hand under their own ids. */
const WRITTEN_FOR: Readonly<Record<string, WrittenTopic>> = {
  'mathematics.ss3.chain-rule': 'chain-rule',
  'mathematics.ss3.integration': 'integration',
  'mathematics.ss2.matrices-and-determinants': 'matrices',
};

/** A match this strong, covering this much of the question, is taken to be what the student means. */
const SURE_SCORE = 9;
const SURE_COVERAGE = 0.6;
/** While a topic is on the table, a stray word must not change it: the match has to be this strong, or name a key idea. */
const SWITCH_SCORE = 16;

/**
 * The tutor that answers when no AI provider is configured. It matches what the student asks to written lessons,
 * changes style when they say they are lost, and costs nothing. It is also the reference for how a model-backed
 * tutor should behave: same events, same limits.
 */
export class OfflineModel implements TutorModel {
  readonly name = 'offline';
  readonly metered = false;
  readonly seesPhotos = false;

  /** Without a library it teaches only the topics written by hand. */
  constructor(private readonly library?: TopicLibrary) {}

  estimateInputTokens(): number {
    return 0;
  }

  async *reply(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    if (signal.aborted) return;
    const answer = request.mistake ? mistakeAnswer(request.mistake, this.library) : await this.respond(request);
    yield { type: 'start', approach: { kind: answer.kind, label: answer.label } };
    for (const block of answer.blocks) yield { type: 'block', block };
    if (answer.followUps.length > 0) yield { type: 'followups', items: [...answer.followUps] };
    yield { type: 'meta', topic: answer.topic, kind: answer.kind };
  }

  private readonly isTopic = (value: string | null): value is TopicId => value !== null && (isWritten(value) || Boolean(this.library?.notes(value)));

  /** The topic a message is about, or the closest ones when that is not certain. */
  private locate(message: string, progress: Progress, level: Level | null): { topic: TopicId | null; notes: TopicNotes | null; close: readonly TopicNotes[] } {
    const written = detectTopic(normalize(message));
    if (!this.library) return { topic: written, notes: null, close: [] };
    const pick = (t: TopicNotes): { topic: TopicId; notes: TopicNotes | null; close: readonly TopicNotes[] } => (WRITTEN_FOR[t.id] ? { topic: WRITTEN_FOR[t.id] ?? t.id, notes: null, close: [] } : { topic: t.id, notes: t, close: [] });
    // The tutor's own buttons name a topic in full.
    const exact = this.library.all().find((t) => message.includes(nameOf(t)));
    if (exact) return pick(exact);
    const named = levelIn(message);
    // In the middle of a topic, "the second step" is a place in the lesson and not the Second World War.
    const plain = withoutStyle(message);
    const asked = progress.topic ? plain.replace(/\b(first|second|third|fourth|last|next)\s+(step|line|part|one|point|example|idea)s?\b/gi, ' ') : plain;
    let found = this.library.search(asked, named ?? level, 6);
    // "(Mathematics, SS 1)" picks between topics of the same name.
    const best = found[0];
    if (named && best) found = [...found].sort((x, y) => Number(y.notes.level === named && y.score > best.score * 0.6) - Number(x.notes.level === named && x.score > best.score * 0.6));
    const top = found[0];
    const sure = top !== undefined && top.coverage >= SURE_COVERAGE && (top.score >= SWITCH_SCORE || (top.score >= SURE_SCORE && (!progress.topic || factAsked(this.library, top.notes, asked) !== null)));
    // Naming an idea inside the topic on the table stays on that topic.
    const current = progress.topic ? this.library.notes(progress.topic) : null;
    if (current && factAsked(this.library, current, message) && !(sure && top.notes.name.length > 0 && this.library.terms(top.notes.name).join(' ') === this.library.terms(message).join(' '))) return { topic: current.id, notes: current, close: [] };
    if (sure) return pick(top.notes);
    if (written && !(top && top.score >= SURE_SCORE && top.coverage >= 0.4 && !/differential/.test(normalize(message)))) return { topic: written, notes: null, close: [] };
    return { topic: null, notes: null, close: found.filter((m) => m.score >= 6).map((m) => m.notes) };
  }

  private async respond(request: ModelRequest): Promise<Answer> {
    const { message } = request;
    const level = request.level ?? null;
    const library = this.library;
    const progress = progressOf(request.history, this.isTopic);
    const menu: Menu = library ? (intro) => ({ kind: 'info', label: 'Pick a topic', blocks: [text(intro)], followUps: samples(library, level), topic: null }) : writtenMenu;
    if (library && PATH_RX.test(normalize(message))) return pathAnswer(menu);

    const found = this.locate(message, progress, level);
    const intent = classify(message, progress, found.topic);
    const seenFor = (topic: TopicId): ReadonlySet<LessonKind> => progress.seen.get(topic) ?? new Set<LessonKind>();
    const teach = async (topic: TopicId, kind: LessonKind | 'diagnose'): Promise<Answer> => {
      if (isWritten(topic)) return kind === 'diagnose' ? diagnose(topic) : lesson(topic, kind, seenFor(topic));
      const notes = library?.notes(topic);
      if (!library || !notes) return menu('Which topic would you like me to explain?');
      return { ...teachNotes(library, notes, kind, await library.examples(topic), progress.given.get(`${topic}/${kind}`) ?? 0), topic };
    };
    const nameFor = (topic: TopicId | null): string | null => {
      if (!topic) return null;
      if (isWritten(topic)) return TOPIC_NAMES[topic];
      const notes = library?.notes(topic);
      return notes ? nameOf(notes) : null;
    };

    switch (intent.kind) {
      case 'explain': {
        // "What is osmosis?" gets a straight answer first, not the whole topic.
        const fact = library && found.notes ? factAsked(library, found.notes, message) : null;
        if (library && found.notes && fact) return { ...definition(found.notes, fact), topic: found.notes.id };
        return teach(intent.topic, seenFor(intent.topic).has('standard') ? nextApproach(seenFor(intent.topic)) : 'standard');
      }
      case 'confused':
        if (!intent.topic) return menu('No problem. Which topic is giving you trouble? Type its name, or pick one, and I\'ll explain it from the start.');
        return teach(intent.topic, seenFor(intent.topic).size === 0 ? 'angle' : nextApproach(seenFor(intent.topic)));
      case 'angle':
        if (!intent.topic) return menu('Happy to explain it another way. Which topic?');
        return teach(intent.topic, nextApproach(seenFor(intent.topic)));
      case 'eli5':
      case 'example':
      case 'recipe':
      case 'symbols':
      case 'idea':
        if (!intent.topic) return menu('Sure! Which topic would you like me to explain?');
        return teach(intent.topic, intent.kind === 'example' ? 'worked' : intent.kind);
      case 'practice':
        return practiceNotice(intent.topic, nameFor(intent.topic), menu, library && found.notes ? ((await library.examples(found.notes.id))[0] ?? null) : null);
      case 'understood':
        return progress.topic
          ? { kind: 'info', label: 'Nice', blocks: [text("Love that. Want to try another topic, or have a go at the Quizzes page?")], followUps: menu('').followUps, topic: progress.topic }
          : menu('Great! What would you like to learn next?');
      case 'greeting':
        return menu("Hi! I'm your AI tutor. Tell me what you're stuck on, in any subject. If an explanation doesn't click, say so and I'll try a different way.");
      case 'menu':
        return menu('Sure! Which topic next?');
      case 'unknown':
        if (found.close.length > 0) return { kind: 'info', label: 'Is it one of these?', blocks: [text('I want to be sure I teach you the right thing. Is it one of these? If not, type the name of the topic, the way your teacher says it.')], followUps: found.close.map(topicChip), topic: progress.topic };
        return menu(library
          ? `I could not match that to a topic. I teach from notes on all ${library.all().length} topics in the JSS 1 to SS 3 syllabus, so type the name of a topic, or a word from it, such as "photosynthesis" or "simultaneous equations".`
          : `I only have lessons on these topics: ${TOPIC_IDS.map((id) => TOPIC_NAMES[id]).join(', ')}. Pick one below.`);
    }
  }
}
