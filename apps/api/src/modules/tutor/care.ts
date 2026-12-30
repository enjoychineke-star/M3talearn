import { soundsInDanger } from '../../platform/safety.js';
import type { Approach, Block, FollowUp } from './types.js';

/** A student whose words were about a play or a biology topic taps this, and the question goes through as usual. */
export const SCHOOLWORK = "It's for schoolwork: ";

/** Whether this message should get the caring answer below instead of a lesson. */
export const needsCare = (message: string): boolean => !message.startsWith(SCHOOLWORK) && soundsInDanger(message);

/**
 * What a student in danger is told. Written by hand, so it never depends on the AI, on a limit or on a paid plan.
 * Numbers checked on 30 December 2026: 112 on gov.uk's Nigeria page, the others on ceceyara.org and mentallyaware.org.
 * Check them again now and then.
 */
export const CARE: { readonly approach: Approach; readonly blocks: readonly Block[] } = {
  approach: { kind: 'info', label: 'You matter' },
  blocks: [
    { type: 'text', text: "I'm really glad you told me. I'm an AI, so I can't keep you safe myself, but there are people who can, and you don't have to face this alone. **You are not in trouble.**" },
    {
      type: 'steps',
      title: 'Please do one of these now',
      items: [
        'Tell an adult you trust: a parent, an aunt or uncle, a teacher, a school counsellor or a nurse. If the first person does not help, tell another.',
        'If you are in danger or hurt right now, call **112**, the emergency number.',
        'Call the Cece Yara Child Helpline on **0800 800 8001**. It is free, day and night, and it is for children and young people.',
        'If you feel very low or think about hurting yourself, call Mentally Aware Nigeria (MANI) on **0809 111 6264**.',
      ],
    },
    { type: 'text', text: 'If you can, stay near other people until you have spoken to someone. Your lessons will still be here afterwards.' },
  ],
};

export const careFollowUps = (message: string): FollowUp[] => (SCHOOLWORK.length + message.length <= 2000 ? [{ label: 'I was asking for schoolwork', prompt: SCHOOLWORK + message }] : []);
