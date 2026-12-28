import { afterEach, describe, expect, it, vi } from 'vitest';
import { askTutor, newConversation, parseMistake, parseStored, topicQuestion, toStored, type TutorEvent } from '../lib/tutor';

const enc = new TextEncoder();
const reply = (chunks: (string | Uint8Array)[], status = 200) =>
  vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ start(c) { for (const x of chunks) c.enqueue(typeof x === 'string' ? enc.encode(x) : x); c.close(); } }), { status }));
const ask = async () => {
  const events: TutorEvent[] = [];
  await askTutor({ conversationId: newConversation(), message: 'hi' }, new AbortController().signal, (e) => events.push(e));
  return events;
};
const START = '{"type":"start","approach":{"kind":"angle","label":"Another way"}}\n';
const DONE = '{"type":"done"}\n';
afterEach(() => vi.unstubAllGlobals());

describe('the tutor stream', () => {
  it('reads lines however they are cut up, even through a letter', async () => {
    const bytes = enc.encode(`${START}{"type":"block","block":{"type":"text","text":"é ₦"}}\n${DONE}`);
    reply(Array.from(bytes, (b) => Uint8Array.of(b)));
    expect((await ask()).map((e) => e.type)).toEqual(['start', 'block', 'done']);
  });
  it('treats an answer that ends early, a bad line and an error line as failures', async () => {
    reply([START]);
    await expect(ask()).rejects.toMatchObject({ code: 'server' });
    reply([START, '{nope\n']);
    await expect(ask()).rejects.toMatchObject({ code: 'server' });
    reply([START, '{"type":"block","block":{"type":"html","text":"<b>"}}\n']);
    await expect(ask()).rejects.toMatchObject({ code: 'server' });
    reply([START, '{"type":"error","code":"quota"}\n']);
    await expect(ask()).rejects.toMatchObject({ code: 'quota' });
  });
  it('tells a spent daily limit from going too fast', async () => {
    reply(['{"error":{"code":"quota_exceeded","message":"x"}}'], 429);
    await expect(ask()).rejects.toMatchObject({ code: 'quota' });
    reply(['{"error":{"code":"rate_limited","message":"x"}}'], 429);
    await expect(ask()).rejects.toMatchObject({ code: 'rate' });
  });
  it('says the connection failed when it did', async () => {
    vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch'); });
    await expect(ask()).rejects.toMatchObject({ code: 'network' });
  });
});

describe('what the tutor page accepts from outside', () => {
  it('only takes well-formed links', () => {
    expect(parseMistake('0b0c7a4e-1111-4222-8333-444455556666:3')).toEqual({ quizId: '0b0c7a4e-1111-4222-8333-444455556666', position: 3 });
    expect(parseMistake('0b0c7a4e-1111-4222-8333-444455556666:0')).toBeNull();
    expect(parseMistake('hello')).toBeNull();
    expect(topicQuestion('<b>Sets & Venn</b>\n')).toBe('Explain bSets & Venn/b');
    expect(topicQuestion('  ')).toBeNull();
  });
  it('never shows one student the chat of another', () => {
    const saved = toStored('ada', newConversation(), [{ id: '1', role: 'user', text: 'hi' }]);
    expect(parseStored(saved, 'ada')?.messages).toHaveLength(1);
    expect(parseStored(saved, 'bola')).toBeNull();
    expect(parseStored('{broken', 'ada')).toBeNull();
  });
});
