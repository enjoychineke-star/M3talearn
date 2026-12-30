import { LEVEL_NAMES, LEVELS, type Level } from '../../platform/levels.js';
import type { TopicMatch, TopicNotes } from '../curriculum/index.js';
import type { WorkedExample } from '../quizzes/index.js';
import { LIMITS, type ApproachKind, type Block, type FollowUp, type LessonKind } from './types.js';

/** What the built-in tutor teaches from: the notes of every topic in the syllabus, and number problems with their working. */
export interface TopicLibrary {
  search(text: string, level: Level | null, limit: number): readonly TopicMatch[];
  terms(text: string): readonly string[];
  notes(topicId: string): TopicNotes | null;
  all(): readonly TopicNotes[];
  examples(topicId: string): Promise<readonly WorkedExample[]>;
}

export interface Lesson {
  readonly kind: ApproachKind;
  readonly label: string;
  readonly blocks: readonly Block[];
  readonly followUps: readonly FollowUp[];
}

type Fact = TopicNotes['facts'][number];

const clip = (value: string, max: number): string => (value.length <= max ? value : `${value.slice(0, max - 1)}…`);
const text = (value: string): Block => ({ type: 'text', text: clip(value, LIMITS.text) });
const callout = (label: string, value: string): Block => ({ type: 'callout', label: clip(label, LIMITS.calloutLabel), text: clip(value, LIMITS.calloutText) });
const steps = (title: string, items: readonly string[]): Block => ({ type: 'steps', title: clip(title, LIMITS.stepsTitle), items: items.slice(0, LIMITS.stepItems).map((i) => clip(i, LIMITS.stepItem)) });
const chip = (label: string, prompt: string): FollowUp => ({ label: clip(label, LIMITS.followUpLabel), prompt: clip(prompt, LIMITS.message) });
const sentence = (s: string): string => `${/^[a-z]/.test(s) ? s.charAt(0).toUpperCase() + s.slice(1) : s}${/[.!?]$/.test(s) ? '' : '.'}`;
/** Bold does not mix with maths or stars inside the words. */
const bold = (s: string): string => (/[$*]/.test(s) ? s : `**${s}**`);
const idea = (f: Fact): string => `${bold(f.term)}: ${f.meaning}`;

/** The class a message names, such as "SS 2" or "jss1". */
export function levelIn(message: string): Level | null {
  const m = /\b(jss|ss)\s*([123])\b/i.exec(message);
  return LEVELS.find((l) => l === `${(m?.[1] ?? '').toLowerCase()}${m?.[2] ?? ''}`) ?? null;
}

/** A name that finds exactly this topic again when the student taps the button. */
export const nameOf = (t: TopicNotes): string => `${t.name} (${t.subjectName}, ${LEVEL_NAMES[t.level]})`;
export const topicChip = (t: TopicNotes): FollowUp => chip(`${t.name} · ${t.subjectName}`, `Explain ${nameOf(t)}`);

/** One topic from each of a few subjects at the student's class: somewhere to start. */
export function samples(library: TopicLibrary, level: Level | null): FollowUp[] {
  const wanted = ['Mathematics', 'English Language', 'Basic Science', 'Social Studies', 'Business Studies', 'Biology', 'Physics', 'Government', 'Economics', 'Chemistry', 'Literature in English'];
  const at = library.all().filter((t) => t.level === (level ?? 'ss1'));
  return wanted.flatMap((s) => at.find((t) => t.subjectName === s) ?? []).slice(0, LIMITS.followUps).map(topicChip);
}

/** The key idea a question asks about by name ("what is osmosis"), if this topic has it. */
export function factAsked(library: TopicLibrary, topic: TopicNotes, message: string): Fact | null {
  const asked = new Set(library.terms(message));
  let best: Fact | null = null;
  let size = 0;
  for (const f of topic.facts) {
    const term = [...new Set(library.terms(f.term))];
    if (term.length > size && term.every((w) => asked.has(w))) [best, size] = [f, term.length];
  }
  const name = library.terms(topic.name);
  // "Explain photosynthesis" wants the topic; "what is photosynthesis" wants the short answer.
  if (best && library.terms(best.term).join() === name.join()) return /\b(what|who|define|definition|meaning|mean)\b/i.test(message) ? best : null;
  // The whole topic was named, not one idea inside it.
  return best && (size > name.length || !name.every((w) => asked.has(w))) ? best : null;
}

const nextInSubject = (library: TopicLibrary, topic: TopicNotes): TopicNotes | null => {
  const same = library.all().filter((t) => t.subjectId === topic.subjectId && t.level === topic.level);
  return same[same.findIndex((t) => t.id === topic.id) + 1] ?? null;
};

const again = (t: TopicNotes, kinds: ReadonlyArray<'example' | 'another' | 'simple' | 'steps' | 'quiz'>): FollowUp[] =>
  kinds.map((k) => {
    const name = nameOf(t);
    if (k === 'example') return chip('Show an example', `Show me an example of ${name}`);
    if (k === 'another') return chip('Explain it another way', `Explain ${name} another way`);
    if (k === 'simple') return chip('Make it simpler', `Explain ${name} in simple words`);
    if (k === 'steps') return chip('Take me through it in steps', `Give me a step-by-step breakdown of ${name}`);
    return chip('Quiz me on this', `Quiz me on ${name}`);
  });

export function definition(topic: TopicNotes, fact: Fact): Lesson {
  const near = topic.facts.filter((f) => f !== fact).slice(0, 4);
  return {
    kind: 'idea',
    label: 'The short answer',
    blocks: [
      callout(fact.term, sentence(fact.meaning)),
      text(`This belongs to ${bold(topic.name)} in ${topic.subjectName} (${LEVEL_NAMES[topic.level]}). ${topic.summary}`),
      ...(near.length > 0 ? [steps('Ideas that go with it', near.map(idea))] : []),
    ],
    followUps: [chip(`Teach me ${topic.name}`, `Explain ${nameOf(topic)}`), ...again(topic, ['example', 'quiz'])],
  };
}

/** Teaches one topic from its notes, in the style asked for. `turn` counts lessons already given in that style. */
export function teach(library: TopicLibrary, topic: TopicNotes, kind: LessonKind | 'diagnose', examples: readonly WorkedExample[], turn = 0): Lesson {
  const { facts, name } = topic;
  const example = examples.length > 0 ? examples[turn % examples.length] : undefined;
  const following = nextInSubject(library, topic);
  switch (kind) {
    case 'standard':
      return {
        kind, label: 'Explanation',
        blocks: [
          text(`${bold(name)} is part of ${topic.subjectName} in ${LEVEL_NAMES[topic.level]}. ${topic.summary}`),
          steps('The key ideas', facts.map(idea)),
          ...(example ? [callout('Try this one', example.prompt), text(`**Working:** ${example.explanation}`), callout('Answer', example.answer)] : []),
          text('Does that make sense? If any part is not clear, tell me which one.'),
        ],
        followUps: [...again(topic, ['example', 'another', 'simple', 'quiz']), ...(following ? [chip(`Next: ${following.name}`, `Explain ${nameOf(following)}`)] : [])],
      };
    case 'worked': {
      if (example) {
        return {
          kind, label: 'Worked example',
          blocks: [
            text(turn > 0 ? `Here is another one on ${bold(name)}. Cover the working and try it yourself first.` : `Let's work through one on ${bold(name)}.`),
            callout('Question', example.prompt),
            text(`**Working:** ${example.explanation}`),
            callout('Answer', example.answer),
          ],
          followUps: [chip('Another example', `Show me another example of ${nameOf(topic)}`), ...again(topic, ['steps', 'quiz'])],
        };
      }
      const shown = [...facts.slice((turn * 3) % facts.length), ...facts].slice(0, 3);
      return {
        kind, label: 'How it is asked',
        blocks: [
          text(`Here is how an exam could ask about ${bold(name)}, and what a good answer says.`),
          ...shown.map((f) => callout(`Explain: ${f.term.replaceAll('$', '')}`, sentence(f.meaning))),
          text('Notice the pattern: name the idea, then say what it is or what it does in one clear sentence. Add an example of your own for the extra mark.'),
        ],
        followUps: [chip('Show more', `Show me another example of ${nameOf(topic)}`), ...again(topic, ['another', 'quiz'])],
      };
    }
    case 'angle':
      return {
        kind, label: 'As questions and answers',
        blocks: [
          text(`Let's look at ${bold(name)} from the other side. Read each description, and say the word before you look at it.`),
          steps('What do we call it?', facts.slice(0, 6).map((f) => `${sentence(f.meaning)} → ${bold(f.term)}`)),
          text('The ones you could not name are the ones to learn. Which were they?'),
        ],
        followUps: again(topic, ['example', 'simple', 'steps']),
      };
    case 'eli5':
      return {
        kind, label: 'In simple words',
        blocks: [
          text(turn > 0 ? `Here is the simple version of ${bold(name)} again. If it still isn't landing, tell me which word is the problem.` : `Forget the big words for a minute. ${topic.summary}`),
          steps('Start with only these three', facts.slice(0, 3).map(idea)),
          text('Say each one in your own words, as if you were telling a younger brother or sister. When these three feel easy, ask me for the rest.'),
        ],
        followUps: [chip('Give me the rest', `Explain ${nameOf(topic)}`), ...again(topic, ['example', 'steps'])],
      };
    case 'recipe':
      return {
        kind, label: 'One step at a time',
        blocks: [
          text(`Here is ${bold(name)} one small step at a time.`),
          steps('Build it up', facts.map((f, i) => `${i === 0 ? 'Begin with' : i === facts.length - 1 ? 'Finish with' : 'Then'} ${bold(f.term)}: ${f.meaning}`)),
          ...(example ? [callout('Now use it', example.prompt), text(`**Working:** ${example.explanation}`), callout('Answer', example.answer)] : [text('Stop after each step and say it without looking. Go on only when you can.')]),
        ],
        followUps: again(topic, ['example', 'simple', 'quiz']),
      };
    case 'symbols': {
      const maths = facts.filter((f) => /\$/.test(f.term + f.meaning));
      return {
        kind, label: maths.length > 0 ? 'The symbols' : 'The key words',
        blocks: [
          text(maths.length > 0 ? `These are the symbols and formulas you need for ${bold(name)}.` : `${bold(name)} has words to learn rather than symbols. These are the ones that matter.`),
          steps('What each one says', (maths.length > 0 ? maths : facts).map(idea)),
        ],
        followUps: again(topic, ['example', 'simple', 'steps']),
      };
    }
    case 'idea':
      return {
        kind, label: 'The big idea',
        blocks: [
          callout('The big idea', topic.summary),
          text(`Everything in ${bold(name)} hangs on that. The first thing to hold on to is ${idea(facts[0] ?? { term: name, meaning: topic.summary })}.`),
          ...(following ? [text(`You will need it again soon: the next topic in ${topic.subjectName} is ${bold(following.name)}.`)] : []),
        ],
        followUps: again(topic, ['example', 'steps', 'quiz']),
      };
    case 'diagnose':
      return {
        kind, label: 'Finding the sticking point',
        blocks: [
          text(`We've tried a few different ways on ${bold(name)}, so let's find exactly where it gets unclear.`),
          steps('Which of these is the problem?', facts.map((f) => bold(f.term))),
          text("Tap one, or type its name, and I'll explain only that part."),
        ],
        followUps: facts.slice(0, LIMITS.followUps).map((f) => chip(f.term.replaceAll('$', ''), `What is ${f.term}? It is part of ${nameOf(topic)}.`)),
      };
  }
}
