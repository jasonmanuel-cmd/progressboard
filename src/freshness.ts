/** Snapshots older than this are treated as stale evidence. */
export const STALE_AFTER_MS = 30 * 60 * 1000;

export function isStale(
  checkedAt: string | null | undefined,
  nowMs: number = Date.now(),
  maxAgeMs: number = STALE_AFTER_MS,
): boolean {
  if (!checkedAt) return true;
  const t = Date.parse(checkedAt);
  if (!Number.isFinite(t)) return true;
  return nowMs - t > maxAgeMs;
}

export function shouldRefreshStored(args: {
  currentHeadSha: string | null;
  storedHeadSha: string | null;
  checkedAt: string | null | undefined;
  nowMs?: number;
  maxAgeMs?: number;
}): boolean {
  const { currentHeadSha, storedHeadSha, checkedAt } = args;
  const nowMs = args.nowMs ?? Date.now();
  const maxAgeMs = args.maxAgeMs ?? STALE_AFTER_MS;
  if (!storedHeadSha) return true;
  return currentHeadSha !== storedHeadSha || isStale(checkedAt, nowMs, maxAgeMs);
}
