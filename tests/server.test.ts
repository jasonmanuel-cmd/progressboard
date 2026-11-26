import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

describe('server guards', () => {
  let dataDir: string;
  let app: any;

  beforeEach(async () => {
    vi.resetModules();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-data-'));
    process.env.PB_FIXTURE_MODE = '1';
    process.env.PB_DATA_DIR = dataDir;
    process.env.PB_HOST = '127.0.0.1';
    process.env.PB_PORT = '0';
    const { buildServer } = await import('../src/server.js');
    const { seedFixtureProjects } = await import('../src/db.js');
    const { config } = await import('../src/config.js');
    seedFixtureProjects(config.dataDir);
    app = await buildServer();
  });

  afterEach(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db.js');
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  it('rejects requests with disallowed Host header', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: 'evil.example.com' } });
    expect(res.statusCode).toBe(403);
    expect(res.body).toMatch(/Host header not allowed/);
  });

  it('allows requests with localhost host', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    expect(res.statusCode).toBe(200);
    expect(res.body).toContain('Progress Board v1');
  });

  it('rejects a malformed localhost port instead of accepting any suffix', async () => {
    const res = await app.inject({ method: 'GET', url: '/', headers: { host: 'localhost:notaport' } });
    expect(res.statusCode).toBe(403);
  });

  it('rejects owner save without valid CSRF token', async () => {
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    const cookie = page.cookies.find((c: any) => c.name === 'pb_session');
    expect(cookie).toBeTruthy();
    const res = await app.inject({
      method: 'POST',
      url: '/projects/elite-auto-spa/owner',
      headers: { host: '127.0.0.1:4317', cookie: `pb_session=${cookie.value}`, 'content-type': 'application/x-www-form-urlencoded' },
      payload: '_csrf=bad&blocker=x&next_action=y&proof_needed=z',
    });
    expect(res.statusCode).toBe(403);
  });

  it('accepts owner save with valid CSRF token and same-origin session', async () => {
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    const cookie = page.cookies.find((c: any) => c.name === 'pb_session');
    const m = page.body.match(/name="_csrf" value="([^"]+)"/);
    expect(m).toBeTruthy();
    const csrf = m![1];
    const res = await app.inject({
      method: 'POST',
      url: '/projects/elite-auto-spa/owner',
      headers: { host: '127.0.0.1:4317', cookie: `pb_session=${cookie.value}`, 'content-type': 'application/x-www-form-urlencoded' },
      payload: `_csrf=${encodeURIComponent(csrf)}&blocker=${encodeURIComponent('B')}&next_action=${encodeURIComponent('N')}&proof_needed=${encodeURIComponent('P')}`,
    });
    expect(res.statusCode).toBe(302);
    const page2 = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317', cookie: `pb_session=${cookie.value}` } });
    expect(page2.body).toContain('>B</textarea>');
  });
});
