/**
 * Small in-process cache for immutable provider responses.
 * Keyed by SHA / deployment id, so an entry never goes stale: the same pair of
 * SHAs always describes the same comparison, and a deployment id is immutable.
 * Stores in-flight promises too, so two concurrent readers share one request.
 */
const entries = new Map<string, Promise<unknown>>();
const MAX_ENTRIES = 500;

export async function cachedJson<T>(key: string, fetcher: () => Promise<T>): Promise<T> {
  const hit = entries.get(key);
  if (hit) return await hit as T;

  const pending = (async () => {
    const value = await fetcher();
    // null/undefined represents a failed or unavailable response; never cache it.
    if (value === null || value === undefined) {
      entries.delete(key);
      return value;
    }
    if (entries.size >= MAX_ENTRIES) {
      const oldest = entries.keys().next().value;
      if (oldest !== undefined) entries.delete(oldest);
    }
    return value;
  })();

  entries.set(key, pending);
  return await pending as T;
}

export function clearHttpCache(): void {
  entries.clear();
}

export function cacheSize(): number {
  return entries.size;
}
