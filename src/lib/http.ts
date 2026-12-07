export const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36";

type CacheEntry = { value: unknown; expires: number; stale: unknown };

const store = new Map<string, CacheEntry>();
const inflight = new Map<string, Promise<unknown>>();

export async function fetchJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    cache: "no-store",
    headers: { "User-Agent": UA, Accept: "application/json", ...(init?.headers ?? {}) },
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} :: ${url}`);
  return (await res.json()) as T;
}

/**
 * Upstream APIs here are unauthenticated and rate-limited (Yahoo 429s aggressively,
 * CoinGecko allows ~10/min). On failure we serve the last good value rather than
 * failing the widget, so a transient 429 never blanks the dashboard.
 */
export async function cached<T>(key: string, ttlSeconds: number, loader: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = store.get(key);
  if (hit && hit.expires > now) return hit.value as T;

  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;

  const task = (async () => {
    try {
      const value = await loader();
      store.set(key, { value, expires: now + ttlSeconds * 1000, stale: value });
      return value;
    } catch (err) {
      if (hit) {
        // Hold the stale value briefly instead of re-running the loader on every
        // request until it succeeds. Some loaders are expensive — the whale board
        // opens 40 accounts, and every widget poll and tab focus would repeat that
        // for as long as the upstream stayed down. Recovery is delayed by seconds.
        // Counted from the failure, not the start: an ECB load can take 45s to fail,
        // which used `now`'s whole 30s before the hold began.
        store.set(key, { ...hit, expires: Date.now() + Math.min(ttlSeconds, 30) * 1000 });
        return hit.stale as T;
      }
      throw err;
    } finally {
      inflight.delete(key);
    }
  })();

  inflight.set(key, task);
  return task;
}

export function ok(data: unknown, ttl = 60) {
  return Response.json(
    { ok: true, data, fetchedAt: Date.now() },
    { headers: { "Cache-Control": `s-maxage=${ttl}, stale-while-revalidate=${ttl * 4}` } },
  );
}

export function fail(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return Response.json({ ok: false, error: message, fetchedAt: Date.now() }, { status: 200 });
}

/** Resolves all promises, dropping rejected ones. Aggregators must tolerate one venue being down. */
export async function settled<T>(promises: Promise<T>[]): Promise<T[]> {
  const out = await Promise.allSettled(promises);
  return out.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
}
