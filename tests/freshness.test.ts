import { describe, it, expect } from 'vitest';
import { isStale, shouldRefreshStored, STALE_AFTER_MS } from '../src/freshness.js';

const NOW = Date.parse('2026-11-28T12:00:00.000Z');

describe('isStale', () => {
  it('treats a check inside the threshold as fresh', () => {
    expect(isStale(new Date(NOW - 10 * 60_000).toISOString(), NOW)).toBe(false);
  });

  it('treats a check older than the threshold as stale', () => {
    expect(isStale(new Date(NOW - STALE_AFTER_MS - 1).toISOString(), NOW)).toBe(true);
  });

  it('treats a missing check as stale', () => {
    expect(isStale(null, NOW)).toBe(true);
  });

  it('treats an unparseable check as stale', () => {
    expect(isStale('not-a-date', NOW)).toBe(true);
  });
});

describe('shouldRefreshStored', () => {
  const fresh = new Date(NOW - 5 * 60_000).toISOString();

  it('skips a fresh snapshot when the local HEAD is unchanged', () => {
    expect(shouldRefreshStored({ currentHeadSha: 'abc123', storedHeadSha: 'abc123', checkedAt: fresh, nowMs: NOW })).toBe(false);
  });

  it('refreshes when the local HEAD changed', () => {
    expect(shouldRefreshStored({ currentHeadSha: 'newsha', storedHeadSha: 'abc123', checkedAt: fresh, nowMs: NOW })).toBe(true);
  });

  it('refreshes a stale snapshot even when HEAD is unchanged', () => {
    expect(shouldRefreshStored({ currentHeadSha: 'abc123', storedHeadSha: 'abc123', checkedAt: new Date(NOW - STALE_AFTER_MS - 1).toISOString(), nowMs: NOW })).toBe(true);
  });

  it('refreshes when there is no stored snapshot', () => {
    expect(shouldRefreshStored({ currentHeadSha: 'abc123', storedHeadSha: null, checkedAt: null, nowMs: NOW })).toBe(true);
  });

  it('refreshes when the stored HEAD is unknown', () => {
    expect(shouldRefreshStored({ currentHeadSha: 'abc123', storedHeadSha: null, checkedAt: fresh, nowMs: NOW })).toBe(true);
  });
});
