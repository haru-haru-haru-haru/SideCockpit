interface CacheEntry<T> {
  data: T;
  fetchedAt: number;
}

const cache = new Map<string, CacheEntry<unknown>>();
const inFlight = new Map<string, Promise<unknown>>();

/**
 * Shared single-flight + short-TTL JSON fetcher for Game Hub endpoints.
 * Prevents duplicate burst requests when multiple widgets mount simultaneously
 * and enforces a client-side timeout so widgets never hang on "読み込み中...".
 */
export async function fetchGameHubJson<T>(
  url: string,
  options?: { ttlMs?: number; force?: boolean; timeoutMs?: number }
): Promise<T> {
  const ttlMs = options?.ttlMs ?? 4000;
  const force = options?.force ?? false;
  const timeoutMs = options?.timeoutMs ?? 14000;

  if (!force) {
    const hit = cache.get(url);
    if (hit && Date.now() - hit.fetchedAt < ttlMs) {
      return hit.data as T;
    }
    const pending = inFlight.get(url);
    if (pending) {
      return pending as Promise<T>;
    }
  }

  const promise = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { signal: controller.signal });
      const data = (await res.json()) as T;
      cache.set(url, { data, fetchedAt: Date.now() });
      return data;
    } finally {
      window.clearTimeout(timer);
      inFlight.delete(url);
    }
  })();

  inFlight.set(url, promise);
  return promise;
}

export function invalidateGameHubCache(urlPrefix?: string): void {
  if (!urlPrefix) {
    cache.clear();
    return;
  }
  for (const key of cache.keys()) {
    if (key.startsWith(urlPrefix)) {
      cache.delete(key);
    }
  }
}
