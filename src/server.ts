import Fastify from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyCookie from '@fastify/cookie';
import fastifyFormbody from '@fastify/formbody';
import crypto from 'node:crypto';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config, ensureDataDir } from './config.js';
import { buildAllCards, refreshAll, refreshProject } from './cards.js';
import { renderPage } from './render.js';
import { getProject, seedFixtureProjects, setOwnerFields } from './db.js';
import { getOutboundLog } from './http-allowlist.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

type Session = { csrfToken: string; createdAt: number };
const sessions = new Map<string, Session>();
const SESSION_TTL_MS = 1000 * 60 * 60 * 12;

function getOrCreateSession(sessionId: string | undefined): { id: string; session: Session; isNew: boolean } {
  const now = Date.now();
  if (sessionId && sessions.has(sessionId)) {
    const s = sessions.get(sessionId)!;
    if (now - s.createdAt < SESSION_TTL_MS) return { id: sessionId, session: s, isNew: false };
  }
  const id = crypto.randomBytes(24).toString('hex');
  const session = { csrfToken: crypto.randomBytes(24).toString('hex'), createdAt: now };
  sessions.set(id, session);
  return { id, session, isNew: true };
}

function isAllowedHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const h = hostHeader.trim().toLowerCase();
  const match = h.match(/^(127\.0\.0\.1|localhost)(?::(\d{1,5}))?$/);
  if (!match) return false;
  if (match[2] && (Number(match[2]) < 1 || Number(match[2]) > 65535)) return false;
  return true;
}

function pruneSessions(): void {
  const now = Date.now();
  for (const [id, s] of sessions) {
    if (now - s.createdAt > SESSION_TTL_MS) sessions.delete(id);
  }
}

export async function buildServer() {
  ensureDataDir();
  if (config.fixtureMode) {
    seedFixtureProjects(config.dataDir);
  }

  const app = Fastify({ logger: false, trustProxy: false });

  await app.register(fastifyCookie);
  await app.register(fastifyFormbody);
  await app.register(fastifyStatic, {
    root: publicDir,
    prefix: '/',
    decorateReply: false,
  });

  app.addHook('onRequest', async (req, reply) => {
    if (!isAllowedHost(req.headers.host)) {
      reply.code(403).type('text/plain').send('Forbidden: Host header not allowed. Bind/use 127.0.0.1 or localhost.');
      return;
    }
  });

  app.get('/healthz', async () => ({ ok: true, mode: config.fixtureMode ? 'fixture' : 'live' }));

  app.get('/api/outbound-log', async (_req, reply) => {
    // Local debug endpoint; no tokens exposed. Still only reachable on loopback due to host guard.
    reply.type('application/json').send({ calls: getOutboundLog() });
  });

  app.get('/', async (req, reply) => {
    pruneSessions();
    const sid = req.cookies[config.sessionCookieName];
    const { id, session, isNew } = getOrCreateSession(sid);
    if (isNew || sid !== id) {
      reply.setCookie(config.sessionCookieName, id, {
        httpOnly: true,
        sameSite: 'strict',
        path: '/',
        secure: false, // loopback only
      });
    }
    reply.header('Cache-Control', 'no-store');
    reply.header('Content-Security-Policy', "default-src 'self'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'");
    const cards = buildAllCards();
    const refreshedAt = newestCheckedAt(cards);
    const notice = (req.query as any)?.saved === '1' ? 'Owner fields saved.' : (req.query as any)?.refreshed === '1' ? 'Refresh complete.' : undefined;
    reply.type('text/html; charset=utf-8').send(renderPage(cards, session.csrfToken, {
      fixtureMode: config.fixtureMode,
      refreshedAt,
      notice,
    }));
  });

  app.post('/refresh', async (req, reply) => {
    const sid = req.cookies[config.sessionCookieName];
    const { session } = getOrCreateSession(sid);
    const body = req.body as any;
    if (!body || body._csrf !== session.csrfToken) {
      reply.code(403).type('text/plain').send('Forbidden: invalid CSRF token');
      return;
    }
    await refreshAll();
    reply.redirect('/?refreshed=1');
  });

  app.post('/projects/:id/refresh', async (req, reply) => {
    const sid = req.cookies[config.sessionCookieName];
    const { session } = getOrCreateSession(sid);
    const body = req.body as any;
    if (!body || body._csrf !== session.csrfToken) {
      reply.code(403).type('text/plain').send('Forbidden: invalid CSRF token');
      return;
    }
    const { id } = req.params as any;
    const project = getProject(id);
    if (!project) {
      reply.code(404).type('text/plain').send('Project not found');
      return;
    }
    await refreshProject(project, { force: true });
    reply.redirect(`/?refreshed=1&project=${encodeURIComponent(id)}`);
  });

  app.post('/projects/:id/owner', async (req, reply) => {
    const sid = req.cookies[config.sessionCookieName];
    const { session } = getOrCreateSession(sid);
    const body = req.body as any;
    if (!body || body._csrf !== session.csrfToken) {
      reply.code(403).type('text/plain').send('Forbidden: invalid CSRF token');
      return;
    }
    const { id } = req.params as any;
    const project = getProject(id);
    if (!project) {
      reply.code(404).type('text/plain').send('Project not found');
      return;
    }
    setOwnerFields(id, {
      blocker: String(body.blocker || '').slice(0, 2000),
      nextAction: String(body.next_action || '').slice(0, 2000),
      proofNeeded: String(body.proof_needed || '').slice(0, 2000),
    });
    reply.redirect('/?saved=1');
  });

  return app;
}

function newestCheckedAt(cards: ReturnType<typeof buildAllCards>): string | undefined {
  let newest = 0;
  for (const c of cards) {
    for (const k of [c.local, c.github, c.vercel]) {
      const t = new Date(k.checkedAt).getTime();
      if (Number.isFinite(t) && t > newest) newest = t;
    }
  }
  return newest > 0 ? new Date(newest).toISOString() : undefined;
}

export async function startServer() {
  const app = await buildServer();
  await app.listen({ host: config.host, port: config.port });
  console.log(`Progress Board v1 running at http://${config.host}:${config.port}`);
  console.log(`Mode: ${config.fixtureMode ? 'fixture (no live outbound calls)' : 'live (GET-only allowlist)'}`);
  console.log(`Data: ${config.dataDir}`);
  return app;
}

// Direct run
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startServer().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
