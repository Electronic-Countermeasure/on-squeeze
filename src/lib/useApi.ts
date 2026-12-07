"use client";

import useSWR from "swr";

type Envelope<T> = { ok: true; data: T; fetchedAt: number } | { ok: false; error: string; fetchedAt: number };

async function fetcher<T>(url: string): Promise<Envelope<T>> {
  // no-store: the browser would otherwise answer from its own copy, one response behind
  // (the server sends s-maxage / stale-while-revalidate). The server cache still protects the upstreams.
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) throw new Error(`Request failed (${res.status})`);
  return res.json();
}

/** Widgets poll on their own cadence; the server-side TTL cache absorbs the load. */
export function useApi<T>(url: string | null, refreshMs = 60_000) {
  const { data, error, isLoading, mutate } = useSWR<Envelope<T>>(url, fetcher, {
    refreshInterval: refreshMs,
    revalidateOnFocus: true,
    keepPreviousData: true,
    errorRetryCount: 2,
  });

  return {
    data: data?.ok ? data.data : undefined,
    error: error ? String(error.message ?? error) : data && !data.ok ? data.error : undefined,
    fetchedAt: data?.fetchedAt,
    isLoading: isLoading && !data,
    refresh: () => mutate(),
  };
}
