import type { ReactNode } from 'react';
import { isoDay, parseDay } from '../lib/format';
import type { AssignmentStatus, SetQuiz } from '../lib/types';
import { Icon } from './Icon';
import type { IconName } from './icon-names';

const DAY_MS = 86_400_000;
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

/** "Due today", "Due tomorrow", "Due Fri, 2 Jan", "Was due Mon, 22 Dec". */
export function dueText(iso: string, now = new Date()): string {
  const due = new Date(iso);
  if (due < now) return `Was due ${dayFormat.format(due)}`;
  const days = Math.round((parseDay(isoDay(due)).getTime() - parseDay(isoDay(now)).getTime()) / DAY_MS);
  return days === 0 ? 'Due today' : days === 1 ? 'Due tomorrow' : `Due ${dayFormat.format(due)}`;
}

/** A due date lasts until the end of that day, where the teacher is. */
export function endOfDay(day: string): string {
  const end = parseDay(day);
  end.setHours(23, 59, 59, 0);
  return end.toISOString();
}

const CHIP: Readonly<Record<AssignmentStatus, { text: string; icon: IconName }>> = {
  todo: { text: 'To do', icon: 'i-clock' },
  missing: { text: 'Missing', icon: 'i-alert' },
  late: { text: 'Done late', icon: 'i-check' },
  done: { text: 'Done', icon: 'i-check' },
};

export function StatusChip({ status, score }: Pick<SetQuiz, 'status' | 'score'>) {
  return <span className={`asg__chip asg__chip--${status}`}><Icon name={CHIP[status].icon} />{CHIP[status].text}{score && ` · ${score.correct} of ${score.total}`}</span>;
}

/** What teachers have set for this student. `action` is the button or link on a quiz that is still to do. */
export function SetQuizzes({ quizzes, action }: { quizzes: readonly SetQuiz[]; action: (quiz: SetQuiz) => ReactNode }) {
  return (
    <ul className="asg">
      {quizzes.map((q) => (
        <li key={q.id} className="asg__item">
          <div className="asg__row">
            <div className="asg__info">
              <span className="asg__name">{q.topic}</span>
              <span className="asg__meta">{q.subject} · {q.className} · {q.teacherName}</span>
              <span className="asg__meta">{dueText(q.dueAt)}</span>
              {q.note && <p className="asg__note">{q.note}</p>}
            </div>
            <div className="asg__tools">
              {q.status !== 'todo' && <StatusChip status={q.status} score={q.score} />}
              {q.doneAt === null && (q.ready ? action(q) : <span className="asg__meta">Not available right now. Ask your teacher.</span>)}
            </div>
          </div>
        </li>
      ))}
    </ul>
  );
}
