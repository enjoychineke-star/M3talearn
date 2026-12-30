import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fit } from '../lib/photo';
import { pickVoice, pieces, sayBlocks, sayMath } from '../lib/speech';
import { newConversation, parseStored, toStored } from '../lib/tutor';
import { ADA, open, type Answer } from './open';

const answer = (...blocks: object[]): string => [{ type: 'start', approach: { kind: 'worked', label: 'Worked answer' } }, ...blocks.map((block) => ({ type: 'block', block })), { type: 'done', answer: '41' }].map((l) => JSON.stringify(l)).join('\n');
const routes = (photos: boolean): Record<string, Answer> => ({
  'GET /api/me': [200, ADA],
  'GET /api/tutor': [200, { photos }],
  'POST /api/tutor/messages': [200, answer({ type: 'text', text: 'The question says: solve $x^{2} = 9$.' })],
});
afterEach(cleanup);

/** Browser features to pretend, put back one by one: the ones every test shares must stay. */
const pretend = (features: Record<string, unknown>) => Object.assign(window, features);
const forget = (...names: string[]) => names.forEach((name) => Reflect.deleteProperty(window, name));
const picture = () => new File(['x'], 'page.png', { type: 'image/png' });

describe('an answer that is not right', () => {
  it('can be reported, and says what the team will see', async () => {
    const sent = open('/tutor', { ...routes(false), 'POST /api/tutor/report': [200, { ok: true }] });
    const box = await screen.findByLabelText('Message your AI tutor');
    expect(screen.getByText(/You are talking to an AI, not a person/)).toBeTruthy();
    fireEvent.change(box, { target: { value: 'Solve it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Report' }));
    expect(screen.getByText(/not the rest of your chat/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(screen.getByText('Choose what is wrong.')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('I think it is wrong'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await screen.findByText('You reported this answer.');
    expect(sent.find((s) => s.key === 'POST /api/tutor/report')?.body).toEqual({ answer: '41', reason: 'wrong', detail: '' });
  });
});

describe('saying an answer', () => {
  it('reads formulas as words', () => {
    expect(sayMath('x^{2} + 3x = 10')).toBe('x squared plus 3x equals 10');
    expect(sayMath('\\frac{1}{2}bh')).toBe('1 over 2 bh');
    expect(sayMath('x = \\frac{-b \\pm \\sqrt{b^{2} - 4ac}}{2a}')).toBe('x equals minus b plus or minus the square root of b squared minus 4ac over 2a');
    expect(sayMath('90^\\circ \\le \\theta')).toBe('90 degrees is at most theta');
    expect(sayMath('x^{n}')).toBe('x to the power n');
  });
  it('reads every kind of block', () => {
    expect(sayBlocks([
      { type: 'text', text: 'Find **x** when $x^2=4$' },
      { type: 'math', tex: 'x', alt: 'x equals two' },
      { type: 'steps', title: 'Steps', items: ['Take the root.', 'Check'] },
      { type: 'callout', label: 'Tip', text: 'Two answers!' },
    ])).toBe('Find x when x squared equals 4. x equals two. Steps. Step 1. Take the root. Step 2. Check. Tip. Two answers!');
  });
  it('cuts a long answer into short pieces without losing a word', () => {
    const text = 'This is a sentence. '.repeat(60).trim();
    const parts = pieces(text);
    expect(parts.join(' ')).toBe(text);
    expect(Math.max(...parts.map((p) => p.length))).toBeLessThanOrEqual(180);
  });
  it('prefers a Nigerian voice', () => {
    const v = (lang: string) => ({ lang }) as SpeechSynthesisVoice;
    expect(pickVoice([v('fr-FR'), v('en-US'), v('en_NG')])?.lang).toBe('en_NG');
    expect(pickVoice([v('en-US'), v('en-GB')])?.lang).toBe('en-GB');
    expect(pickVoice([v('fr-FR')])).toBeNull();
  });
});

describe('photos', () => {
  beforeEach(() => {
    pretend({ createImageBitmap: async () => ({ width: 4000, height: 3000, close: () => undefined }) });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ fillRect: () => undefined, drawImage: () => undefined } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/jpeg;base64,SMALL');
  });
  afterEach(() => { vi.restoreAllMocks(); forget('createImageBitmap'); });

  it('are shrunk, never stretched', () => {
    expect(fit(4000, 3000)).toEqual({ width: 1568, height: 1176 });
    expect(fit(300, 200)).toEqual({ width: 300, height: 200 });
    expect(fit(20000, 2)).toEqual({ width: 1568, height: 1 });
  });

  it('cannot be added when the tutor cannot see them', async () => {
    open('/tutor', routes(false));
    await screen.findByLabelText('Message your AI tutor');
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(screen.queryByRole('button', { name: 'Add a photo' })).toBeNull();
  });

  it('go with the question, and one can be sent without typing', async () => {
    const sent = open('/tutor', routes(true));
    await screen.findByRole('button', { name: 'Add a photo' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [picture()] } });
    await screen.findByAltText('The photo you are about to send');
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    await screen.findByText(/The question says/);
    expect(sent.find((s) => s.key === 'POST /api/tutor/messages')?.body).toMatchObject({ message: 'Help me with the question in this photo.', photo: { type: 'image/jpeg', data: 'SMALL' } });
    expect(screen.getByAltText('The photo you sent')).toBeTruthy();
    expect(screen.queryByAltText('The photo you are about to send')).toBeNull();
    expect(sessionStorage.getItem('m3ta.tutor.v2')).not.toContain('SMALL');
  });

  it('can be taken off again, and say why when they will not open', async () => {
    open('/tutor', routes(true));
    await screen.findByRole('button', { name: 'Add a photo' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [picture()] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Remove photo' }));
    expect((screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement).disabled).toBe(true);
    pretend({ createImageBitmap: async () => { throw new Error('no'); } });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [picture()] } });
    expect((await screen.findByRole('alert')).textContent).toMatch(/can't open that picture/);
  });

  it('are remembered as sent, but not kept', () => {
    const saved = toStored('ada', newConversation(), [{ id: '1', role: 'user', text: 'hi', photo: { type: 'image/jpeg', data: 'SMALL' } }, { id: '2', role: 'user', text: 'no photo' }]);
    expect(saved).not.toContain('SMALL');
    const back = parseStored(saved, 'ada')?.messages;
    expect(back?.[0]).toMatchObject({ photo: null });
    expect(back?.[1]).not.toHaveProperty('photo');
  });
});

describe('voice', () => {
  class Ear {
    static last: Ear;
    lang = '';
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    started = false;
    aborted = false;
    constructor() { Ear.last = this; }
    start() { this.started = true; }
    stop() { this.onend?.(); }
    abort() { this.aborted = true; this.onend?.(); }
    hear(...parts: string[]) { act(() => this.onresult?.({ results: parts.map((transcript) => [{ transcript }]) })); }
  }
  const said: string[] = [];
  let utterance: { onend: (() => void) | null } | null = null;
  const cancel = vi.fn();
  beforeEach(() => {
    said.length = 0;
    cancel.mockClear();
    pretend({ webkitSpeechRecognition: Ear, SpeechSynthesisUtterance: class { onend = null; constructor(readonly text: string) {} } });
    pretend({ speechSynthesis: { getVoices: () => [], cancel, speak: (u: { text: string; onend: (() => void) | null }) => { said.push(u.text); utterance = u; } } });
  });
  afterEach(() => { cleanup(); forget('webkitSpeechRecognition', 'SpeechSynthesisUtterance', 'speechSynthesis'); });

  it('explains the microphone once, then writes what it hears for the student to check', async () => {
    const sent = open('/tutor', routes(false));
    const box = (await screen.findByLabelText('Message your AI tutor')) as HTMLTextAreaElement;
    fireEvent.change(box, { target: { value: 'Please' } });
    fireEvent.click(screen.getByRole('button', { name: 'Ask with your voice' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Use my voice' }));
    expect(Ear.last.started).toBe(true);
    expect(Ear.last.lang).toBe('en-NG');
    Ear.last.hear('explain', ' photosynthesis');
    expect(box.value).toBe('Please explain photosynthesis');
    fireEvent.click(screen.getByRole('button', { name: 'Stop listening' }));
    expect(sent.some((s) => s.key.startsWith('POST'))).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Ask with your voice' }));
    expect(screen.queryByRole('button', { name: 'Use my voice' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Stop listening' })).toBeTruthy();
  });

  it('stops listening when the question is sent, so late words do not land in the next one', async () => {
    localStorage.setItem('m3ta.voice.ok', '1');
    open('/tutor', routes(false));
    const box = (await screen.findByLabelText('Message your AI tutor')) as HTMLTextAreaElement;
    fireEvent.click(screen.getByRole('button', { name: 'Ask with your voice' }));
    Ear.last.hear('what is a verb');
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    expect(Ear.last.aborted).toBe(true);
    Ear.last.hear('what is a verb please');
    expect(box.value).toBe('');
    await screen.findByText(/The question says/);
  });

  it('says what went wrong with the microphone', async () => {
    localStorage.setItem('m3ta.voice.ok', '1');
    open('/tutor', routes(false));
    fireEvent.click(await screen.findByRole('button', { name: 'Ask with your voice' }));
    act(() => { Ear.last.onerror?.({ error: 'not-allowed' }); Ear.last.onend?.(); });
    expect(screen.getByRole('alert').textContent).toMatch(/microphone is blocked/);
    expect(screen.getByRole('button', { name: 'Ask with your voice' })).toBeTruthy();
  });

  it('reads an answer aloud and can be stopped', async () => {
    open('/tutor', routes(false));
    fireEvent.change(await screen.findByLabelText('Message your AI tutor'), { target: { value: 'Solve it' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }));
    const log = screen.getByRole('log');
    fireEvent.click(await within(log).findByRole('button', { name: 'Read aloud' }));
    expect(said).toEqual(['The question says: solve x squared equals 9.']);
    fireEvent.click(within(log).getByRole('button', { name: 'Stop reading' }));
    expect(cancel).toHaveBeenCalled();
    fireEvent.click(within(log).getByRole('button', { name: 'Read aloud' }));
    act(() => utterance?.onend?.());
    await waitFor(() => expect(within(log).getByRole('button', { name: 'Read aloud' })).toBeTruthy());
  });

  it('hides what the browser cannot do', async () => {
    forget('webkitSpeechRecognition');
    open('/tutor', routes(false));
    await screen.findByLabelText('Message your AI tutor');
    expect(screen.queryByRole('button', { name: 'Ask with your voice' })).toBeNull();
  });
});
