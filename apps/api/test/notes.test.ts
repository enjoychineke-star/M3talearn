import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

interface Note { id: string; title: string; body: string }
interface Summary { id: string; title: string; preview: string; chars: number }

describe('notes', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  it('is for students only', async () => {
    const teacher = await signedIn(w, 'teacher');
    assert.equal((await teacher.client.get('/api/notes')).status, 403);
    assert.equal((await teacher.client.post('/api/notes', { title: 'a', body: 'b' })).status, 403);
    assert.equal((await new Client(w.app).get('/api/notes')).status, 401);
  });

  it('creates, reads, updates, lists and deletes a note', async () => {
    const { client } = await signedIn(w, 'student');
    const made = await client.post('/api/notes', { title: '  Cells  ', body: '  Cells are the units of life.\n\nThey have a membrane.  ' });
    assert.equal(made.status, 201);
    const note = made.body as unknown as Note;
    assert.equal(note.title, 'Cells');
    assert.equal(note.body, 'Cells are the units of life.\n\nThey have a membrane.');

    const read = await client.get(`/api/notes/${note.id}`);
    assert.equal(read.status, 200);
    assert.equal((read.body as unknown as Note).title, 'Cells');

    const edited = await client.put(`/api/notes/${note.id}`, { title: 'Cell biology', body: 'New text.' });
    assert.equal(edited.status, 200);
    assert.equal((edited.body as unknown as Note).body, 'New text.');

    const listed = await client.get('/api/notes');
    assert.equal(listed.body['limit'], 200);
    const list = listed.body['notes'] as Summary[];
    assert.equal(list.length, 1);
    assert.equal(list[0]?.preview, 'New text.');
    assert.equal(list[0]?.chars, 9);

    assert.equal((await client.delete(`/api/notes/${note.id}`)).status, 200);
    assert.equal((await client.get(`/api/notes/${note.id}`)).status, 404);
    assert.equal((await client.delete(`/api/notes/${note.id}`)).status, 404);
  });

  it('keeps one student’s notes away from another', async () => {
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    const note = (await a.client.post('/api/notes', { title: 'Private', body: 'Only for me.' })).body as unknown as Note;
    assert.equal(((await b.client.get('/api/notes')).body['notes'] as unknown[]).length, 0);
    assert.equal((await b.client.get(`/api/notes/${note.id}`)).status, 404);
    assert.equal((await b.client.put(`/api/notes/${note.id}`, { title: 'x', body: 'y' })).status, 404);
    assert.equal((await b.client.delete(`/api/notes/${note.id}`)).status, 404);
    assert.equal((await a.client.get(`/api/notes/${note.id}`)).status, 200);
    assert.equal((await a.client.get('/api/notes/not-an-id')).status, 404);
  });

  it('stores text as text, whatever it contains', async () => {
    const { client } = await signedIn(w, 'student');
    const body = '<script>alert(1)</script> \' OR 1=1 -- ${x} {{y}}';
    const made = (await client.post('/api/notes', { title: '<b>x</b>', body })).body as unknown as Note;
    const read = (await client.get(`/api/notes/${made.id}`)).body as unknown as Note;
    assert.equal(read.body, body);
    assert.equal(read.title, '<b>x</b>');
  });

  it('refuses bad input', async () => {
    const { client } = await signedIn(w, 'student');
    for (const body of [{}, { title: '', body: 'x' }, { title: '   ', body: 'x' }, { title: 'a' }, { body: 'x' }, { title: 'a'.repeat(121), body: 'x' }, { title: 'a', body: 'x'.repeat(20_001) }, { title: 'a\u0000b', body: 'x' }, { title: 'a', body: 'x\u0000' }, { title: 'a', body: 'x', extra: 1 }, { title: 1, body: 'x' }]) {
      assert.equal((await client.post('/api/notes', body)).status, 422, JSON.stringify(body).slice(0, 60));
    }
    assert.equal((await client.post('/api/notes', { title: 'a', body: 'x'.repeat(20_000) })).status, 201, 'exactly the limit is fine');
  });

  it('allows an empty body, so a note can be started with just a title', async () => {
    const { client } = await signedIn(w, 'student');
    assert.equal((await client.post('/api/notes', { title: 'Later', body: '' })).status, 201);
  });

  it('stops at 200 notes, even when saves arrive together', async () => {
    const { client, id } = await signedIn(w, 'student');
    const now = new Date();
    await w.db.query(`INSERT INTO notes (user_id, title, body, created_at, updated_at) SELECT $1, 'Note ' || g, 'x', $2, $2 FROM generate_series(1, 199) g`, [id, now]);
    const results = await Promise.all([client.post('/api/notes', { title: 'A', body: 'x' }), client.post('/api/notes', { title: 'B', body: 'x' }), client.post('/api/notes', { title: 'C', body: 'x' })]);
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409]);
    const count = await w.db.first<{ n: number }>('SELECT count(*) AS n FROM notes WHERE user_id = $1', [id]);
    assert.equal(Number(count?.n), 200);
  });

  it('lets other modules read a student’s own notes only', async () => {
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    const note = (await a.client.post('/api/notes', { title: 'Mine', body: 'Text of the note.' })).body as unknown as Note;
    assert.equal((await w.platform.notes.get(a.id, note.id)).title, 'Mine');
    await assert.rejects(w.platform.notes.get(b.id, note.id), /No such note/);
    assert.equal((await w.platform.notes.titles(a.id, [note.id, 'junk'])).get(note.id), 'Mine');
    assert.equal((await w.platform.notes.titles(b.id, [note.id])).size, 0);
  });
});
