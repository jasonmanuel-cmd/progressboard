import { describe, it, expect, beforeEach } from 'vitest';
import { isAllowedOutbound, allowedFetch, getOutboundLog, clearOutboundLog } from '../src/http-allowlist.js';

describe('http allowlist', () => {
  beforeEach(() => clearOutboundLog());

  it('allows only GET to allowlisted GitHub/Vercel paths', () => {
    expect(isAllowedOutbound('GET', 'https://api.github.com/repos/o/r/branches/main').allowed).toBe(true);
    expect(isAllowedOutbound('GET', 'https://api.github.com/repos/o/r/compare/a...b').allowed).toBe(true);
    expect(isAllowedOutbound('GET', 'https://api.vercel.com/v7/deployments?projectId=p&target=production').allowed).toBe(true);
    expect(isAllowedOutbound('GET', 'https://api.vercel.com/v13/deployments/dpl_123?teamId=t').allowed).toBe(true);
  });

  it('blocks non-GET methods', () => {
    const r = isAllowedOutbound('POST', 'https://api.github.com/repos/o/r/branches/main');
    expect(r.allowed).toBe(false);
    expect(r.reason).toMatch(/only GET/i);
  });

  it('blocks non-allowlisted hosts/paths', () => {
    expect(isAllowedOutbound('GET', 'https://example.com/repos/o/r/branches/main').allowed).toBe(false);
    expect(isAllowedOutbound('GET', 'https://api.github.com/repos/o/r/git/refs').allowed).toBe(false);
    expect(isAllowedOutbound('GET', 'https://api.vercel.com/v1/projects').allowed).toBe(false);
    expect(isAllowedOutbound('GET', 'http://api.github.com/repos/o/r/branches/main').allowed).toBe(false);
  });

  it('allowedFetch logs and blocks disallowed calls', async () => {
    await expect(allowedFetch('https://api.github.com/repos/o/r/issues', { method: 'POST' }, async () => {
      throw new Error('should not be called');
    })).rejects.toThrow(/blocked/i);
    const log = getOutboundLog();
    expect(log.length).toBe(1);
    expect(log[0].ok).toBe(false);
    expect(log[0].note).toMatch(/BLOCKED/);
  });

  it('allowedFetch supplies an abort signal so a hung call cannot block refresh', async () => {
    let seenSignal: unknown;
    await allowedFetch('https://api.github.com/repos/o/r/branches/main', {}, async (_url, init) => {
      seenSignal = init?.signal;
      return new Response('{}', { status: 200 });
    });
    expect(seenSignal).toBeInstanceOf(AbortSignal);
  });

  it('allowedFetch logs allowed calls and never logs token header values', async () => {
    const token = 'super-secret-token';
    await allowedFetch('https://api.github.com/repos/o/r/branches/main', {
      headers: { Authorization: `Bearer ${token}` },
    }, async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
    const log = getOutboundLog();
    expect(log.length).toBe(1);
    expect(log[0].status).toBe(200);
    expect(JSON.stringify(log)).not.toContain(token);
  });
});
