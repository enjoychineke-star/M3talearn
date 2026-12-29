import { useState } from 'react';
import { useUser } from '../lib/session';
import { LEVEL_NAMES, type Level, type Syllabus, type SyllabusTopic } from '../lib/types';

export interface PickedTopic { topic: SyllabusTopic; subject: string; level: Level }

/** Everything on the syllabus as a flat list, in the order it is taught. */
export const allTopics = (syllabus: Syllabus): PickedTopic[] =>
  syllabus.subjects.flatMap((s) => s.levels.flatMap((l) => l.topics.map((topic) => ({ topic, subject: s.name, level: l.level }))));

/** Three menus that narrow the syllabus down to one topic: subject, class, topic. Starts in the student's own class. */
export function useTopicPicker(syllabus: Syllabus) {
  const mine = useUser().level;
  const all = allTopics(syllabus);
  const [want, setWant] = useState<{ subject?: string; level?: Level | null; topicId?: string }>({ level: mine });
  const subjects = [...new Set(all.map((t) => t.subject))];
  const subject = want.subject ?? all.find((t) => t.level === mine)?.subject ?? subjects[0] ?? '';
  const inSubject = all.filter((t) => t.subject === subject);
  const levels = [...new Set(inSubject.map((t) => t.level))];
  const level = levels.find((l) => l === want.level) ?? levels[0];
  const topics = inSubject.filter((t) => t.level === level);
  const picked = topics.find((t) => t.topic.id === want.topicId) ?? topics[0];
  const fields = (
    <>
      <div className="field"><label htmlFor="pick-subject">Subject</label><select id="pick-subject" value={subject} onChange={(e) => setWant({ level: level ?? mine, subject: e.target.value })}>{subjects.map((s) => <option key={s}>{s}</option>)}</select></div>
      <div className="field"><label htmlFor="pick-class">Class</label><select id="pick-class" value={level} onChange={(e) => setWant({ subject, level: e.target.value as Level })}>{levels.map((l) => <option key={l} value={l}>{LEVEL_NAMES[l]}</option>)}</select></div>
      <div className="field"><label htmlFor="pick-topic">Topic</label><select id="pick-topic" value={picked?.topic.id} onChange={(e) => setWant({ subject, level: level ?? null, topicId: e.target.value })}>{topics.map((t) => <option key={t.topic.id} value={t.topic.id}>{t.topic.name}</option>)}</select></div>
    </>
  );
  return { picked, fields };
}
