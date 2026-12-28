import { LESSONS, TOPIC_NAMES } from './lessons.js';
import { LESSON_KINDS, TOPIC_IDS } from './types.js';
import type { ApproachKind, Block, FollowUp, HistoryEntry, LessonKind, ModelEvent, ModelRequest, TopicId, TutorModel } from './types.js';

/** What the student has already seen, worked out from the conversation (the model itself keeps no state). */
interface Progress {
  readonly topic: TopicId | null;
  readonly seen: ReadonlyMap<TopicId, ReadonlySet<LessonKind>>;
}

type Intent =
  | { readonly kind: 'explain'; readonly topic: TopicId }
  | { readonly kind: 'mistake'; readonly topic: TopicId | null }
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

const TOPIC_PATTERNS: ReadonlyArray<readonly [TopicId, RegExp]> = [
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

const detectTopic = (t: string): TopicId | null => TOPIC_PATTERNS.find(([, rx]) => rx.test(t))?.[0] ?? null;

const isTopic = (value: string | null): value is TopicId => TOPIC_IDS.some((id) => id === value);

const isLessonKind = (value: string | null): value is LessonKind => LESSON_KINDS.some((k) => k === value);

function progressOf(history: readonly HistoryEntry[]): Progress {
  const seen = new Map<TopicId, Set<LessonKind>>();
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
    }
  }
  return { topic, seen };
}

function classify(message: string, progress: Progress): Intent {
  const t = normalize(message);
  const named = detectTopic(t);
  const current = named ?? progress.topic;
  if (/made a mistake|mistake on this question|answered incorrectly|needs an explanation/i.test(message)) return { kind: 'mistake', topic: current };
  if (RX.eli5.test(t)) return { kind: 'eli5', topic: current };
  if (RX.symbols.test(t)) return { kind: 'symbols', topic: current };
  if (RX.idea.test(t)) return { kind: 'idea', topic: current };
  if (RX.practice.test(t)) return { kind: 'practice', topic: current };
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

const menu = (intro: string): Answer => ({ kind: 'info', label: 'Pick a topic', blocks: [text(intro)], followUps: topicChips(), topic: null });

function nextApproach(seen: ReadonlySet<LessonKind>): LessonKind | 'diagnose' {
  return CONFUSION_ORDER.find((kind) => !seen.has(kind)) ?? 'diagnose';
}

function diagnose(topic: TopicId): Answer {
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

function lesson(topic: TopicId, kind: LessonKind, seen: ReadonlySet<LessonKind>): Answer {
  const found = LESSONS[topic][kind];
  const blocks = kind === 'eli5' && seen.has('eli5')
    ? [text("Here's the five-year-old version again. If it still isn't landing, tell me which part feels fuzzy."), ...found.blocks]
    : found.blocks;
  return { kind, label: found.label, blocks, followUps: found.followUps, topic };
}

function explainMistakeAnswer(message: string, topic: TopicId | null): Answer {
  const studentMatch = message.match(/Student's Answer:\s*(.+)/i);
  const correctMatch = message.match(/Correct Answer:\s*(.+)/i);
  const chosen = studentMatch ? studentMatch[1]?.trim() : 'your selected option';
  const correct = correctMatch ? correctMatch[1]?.trim() : 'the correct answer';

  return {
    kind: 'recipe',
    label: 'Mistake Explanation',
    blocks: [
      {
        type: 'callout',
        label: 'Why your answer missed the mark',
        text: `You chose "${chosen}". A common mistake here is rushing an intermediate calculation or confusing the operational rules, leading directly to this distractor.`,
      },
      {
        type: 'steps',
        title: 'Step-by-step path to the correct answer',
        items: [
          'Identify the fundamental formula or definition needed for this problem.',
          'Substitute the given terms methodically into each stage of the expression.',
          `Evaluating carefully confirms that "${correct}" is the mathematically correct result.`,
        ],
      },
      text('Tip: Before confirming your answer next time, substitute your result back into the problem to verify!'),
    ],
    followUps: topic
      ? [
          { label: 'Show a worked example', prompt: `Show me an example of ${TOPIC_NAMES[topic]}` },
          { label: 'Step-by-step breakdown', prompt: `Give me a step-by-step breakdown of ${TOPIC_NAMES[topic]}` },
        ]
      : topicChips(),
    topic,
  };
}

function practiceNotice(topic: TopicId | null): Answer {
  const name = topic ? TOPIC_NAMES[topic] : 'any topic';
  return {
    kind: 'info',
    label: 'Practice',
    blocks: [
      text(`For graded practice on ${name}, open **Quizzes**: questions there are marked and feed your progress. I can't mark answers myself.`),
      text('I can walk through a worked example, or break the method into steps, so the quiz feels easier.'),
    ],
    followUps: topic
      ? [
          { label: 'Show a worked example', prompt: `Show me an example of ${TOPIC_NAMES[topic]}` },
          { label: 'Step-by-step breakdown', prompt: `Give me a step-by-step breakdown of ${TOPIC_NAMES[topic]}` },
        ]
      : topicChips(),
    topic,
  };
}

function respond(message: string, progress: Progress): Answer {
  const intent = classify(message, progress);
  const seenFor = (topic: TopicId): ReadonlySet<LessonKind> => progress.seen.get(topic) ?? new Set<LessonKind>();
  const teach = (topic: TopicId, kind: LessonKind | 'diagnose'): Answer => (kind === 'diagnose' ? diagnose(topic) : lesson(topic, kind, seenFor(topic)));
  switch (intent.kind) {
    case 'mistake':
      return explainMistakeAnswer(message, intent.topic);
    case 'explain':
      return teach(intent.topic, seenFor(intent.topic).has('standard') ? nextApproach(seenFor(intent.topic)) : 'standard');
    case 'confused':
      if (!intent.topic) return menu('No problem. Which topic is giving you trouble? Pick one and I\'ll explain it from the start.');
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
      return practiceNotice(intent.topic);
    case 'understood':
      return progress.topic
        ? { kind: 'info', label: 'Nice', blocks: [text("Love that. Want to try another topic, or have a go at the Quizzes page?")], followUps: topicChips(), topic: progress.topic }
        : menu('Great! What would you like to learn next?');
    case 'greeting':
      return menu("Hi! I'm your AI tutor. Tell me what you're stuck on. If an explanation doesn't click, say so and I'll try a different way.");
    case 'menu':
      return menu('Sure! Which topic next?');
    case 'unknown':
      return menu("I'm the built-in tutor, so I only know four topics: Chain Rule, Integration, Differential Equations and Matrices. Pick one below.");
  }
}

/**
 * The tutor that answers when no AI provider is configured. It matches what the student asks to written lessons,
 * changes style when they say they are lost, and costs nothing. It is also the reference for how a model-backed
 * tutor should behave: same events, same limits.
 */
export class OfflineModel implements TutorModel {
  readonly name = 'offline';
  readonly metered = false;

  estimateInputTokens(): number {
    return 0;
  }

  async *reply(request: ModelRequest, signal: AbortSignal): AsyncIterable<ModelEvent> {
    if (signal.aborted) return;
    const answer = respond(request.message, progressOf(request.history));
    yield { type: 'start', approach: { kind: answer.kind, label: answer.label } };
    for (const block of answer.blocks) yield { type: 'block', block };
    if (answer.followUps.length > 0) yield { type: 'followups', items: [...answer.followUps] };
    yield { type: 'meta', topic: answer.topic, kind: answer.kind };
  }
}
