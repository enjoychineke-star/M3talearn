import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startWorld, type TestWorld } from './helpers.js';

describe('serving the website', () => {
  let w: TestWorld;
  const dir = mkdtempSync(join(tmpdir(), 'm3ta-web-'));
  const get = (url: string) => w.app.inject({ method: 'GET', url });

  before(async () => {
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>app</title>');
    writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'export {};');
    writeFileSync(join(dir, '.secret'), 'no');
    w = await startWorld({ FRONTEND_DIR: dir });
  });
  after(async () => {
    await w.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('opens the app at any page address, with a strict policy and no stale copy', async () => {
    for (const url of ['/', '/dashboard', '/tutor?topic=Sets', '/apiary']) {
      const res = await get(url);
      assert.equal(res.statusCode, 200, url);
      assert.match(res.body, /<title>app/);
      assert.match(String(res.headers['content-security-policy']), /script-src 'self';/);
      assert.match(String(res.headers['permissions-policy']), /microphone=\(self\)/);
      assert.equal(res.headers['cache-control'], 'no-cache');
    }
  });

  it('caches built files for good', async () => {
    assert.match(String((await get('/assets/index-abc123.js')).headers['cache-control']), /immutable/);
  });

  it('never answers a missing file or API address with the app', async () => {
    for (const url of ['/assets/gone.js', '/.secret', '/api/nope', '/api', '/../package.json']) {
      const res = await get(url);
      assert.ok(res.statusCode >= 400, url);
      assert.doesNotMatch(res.body, /<title>app/, url);
    }
    assert.equal((await w.app.inject({ method: 'POST', url: '/dashboard' })).statusCode, 404);
    assert.equal((await w.app.inject({ method: 'HEAD', url: '/dashboard' })).statusCode, 200, 'uptime checks use HEAD');
  });
});
