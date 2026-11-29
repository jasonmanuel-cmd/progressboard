import { describe, it, expect, beforeEach } from 'vitest';
import { cachedJson, clearHttpCache, cacheSize } from '../src/http-cache.js';

describe('cachedJson', () => {
  beforeEach(() => clearHttpCache());

  it('calls the fetcher only once for the same key', async () => {
    let calls = 0;
    const fetcher = async () => { calls++; return { n: calls }; };
    const a = await cachedJson('k', fetcher);
    const b = await cachedJson('k', fetcher);
    expect(calls).toBe(1);
    expect(a).toEqual({ n: 1 });
    expect(b).toEqual({ n: 1 });
  });

  it('uses separate entries for different keys', async () => {
    const a = await cachedJson('a', async () => 'A');
    const b = await cachedJson('b', async () => 'B');
    expect([a, b]).toEqual(['A', 'B']);
    expect(cacheSize()).toBe(2);
  });

  it('does not cache null failures', async () => {
    let calls = 0;
    const fetcher = async () => { calls++; return calls === 1 ? null : 'ok'; };
    expect(await cachedJson('x', fetcher)).toBeNull();
    expect(await cachedJson('x', fetcher)).toBe('ok');
    expect(calls).toBe(2);
  });

  it('clearHttpCache empties the cache', async () => {
    await cachedJson('k', async () => 1);
    expect(cacheSize()).toBe(1);
    clearHttpCache();
    expect(cacheSize()).toBe(0);
  });
});
