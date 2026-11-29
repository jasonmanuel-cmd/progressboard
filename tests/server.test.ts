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

  it('sets a strict session cookie and security headers on the page', async () => {
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    expect(page.statusCode).toBe(200);
    const setCookie = String(page.headers['set-cookie'] ?? '');
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(String(page.headers['cache-control'])).toMatch(/no-store/i);
    expect(String(page.headers['content-security-policy'])).toMatch(/default-src 'self'/);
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


describe('single-project refresh', () => {
  let dataDir: string;
  let app: any;
  let cookieHeader: string;
  let csrf: string;

  beforeEach(async () => {
    vi.resetModules();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pb-projrefresh-'));
    process.env.PB_FIXTURE_MODE = '1';
    process.env.PB_DATA_DIR = dataDir;
    process.env.PB_HOST = '127.0.0.1';
    process.env.PB_PORT = '0';
    const { buildServer } = await import('../src/server.js');
    app = await buildServer();
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    const cookie = page.cookies.find((c: any) => c.name === 'pb_session');
    cookieHeader = `${cookie.name}=${cookie.value}`;
    const m = page.body.match(/name="_csrf" value="([^"]+)"/);
    csrf = m![1];
  });

  afterEach(async () => {
    if (app) await app.close();
    const { closeDb } = await import('../src/db.js');
    closeDb();
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  const post = (url: string, payload: string) => app.inject({
    method: 'POST',
    url,
    headers: { host: '127.0.0.1:4317', cookie: cookieHeader, 'content-type': 'application/x-www-form-urlencoded' },
    payload,
  });

  it('shows stale evidence when snapshots are old', async () => {
    const { getDb } = await import('../src/db.js');
    const old = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
    getDb().prepare('UPDATE snapshots SET checked_at = ?').run(old);
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('Stale evidence');
    expect(page.body).toContain('badge-warn">Stale<');
  });

  it('renders a per-project refresh button on each card', async () => {
    const page = await app.inject({ method: 'GET', url: '/', headers: { host: '127.0.0.1:4317' } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('action="/projects/elite-auto-spa/refresh"');
    expect(page.body).toContain('>Refresh</button>');
  });

  it('refreshes one project and redirects back to the board', async () => {
    const res = await post('/projects/elite-auto-spa/refresh', `_csrf=${encodeURIComponent(csrf)}`);
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/?refreshed=1&project=elite-auto-spa');
  });

  it('rejects a single-project refresh without a valid CSRF token', async () => {
    const res = await post('/projects/elite-auto-spa/refresh', '_csrf=bad');
    expect(res.statusCode).toBe(403);
  });

  it('returns 404 for an unknown project id', async () => {
    const res = await post('/projects/does-not-exist/refresh', `_csrf=${encodeURIComponent(csrf)}`);
    expect(res.statusCode).toBe(404);
  });
});
