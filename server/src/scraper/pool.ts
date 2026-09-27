import { config } from "../config";
import { sleep } from "./http";

/**
 * Bounded-concurrency map.
 *
 * The Python pipeline ran one league at a time and slept 10-15 seconds per
 * page, so a 30-league run took 8+ minutes of pure waiting. This keeps the
 * request rate identical per host (http.ts throttles per host) while
 * overlapping the network round trips, which is where all the time went.
 */
export async function pool<T, R>(
  items: readonly T[],
  worker: (item: T, index: number) => Promise<R>,
  options: { concurrency?: number; onProgress?: (done: number, total: number) => void } = {},
): Promise<R[]> {
  const concurrency = Math.max(1, options.concurrency ?? config.crawl.concurrency);
  const results = new Array<R>(items.length);
  let cursor = 0;
  let done = 0;

  async function runner(): Promise<void> {
    for (;;) {
      const index = cursor;
      cursor += 1;
      if (index >= items.length) return;
      results[index] = await worker(items[index], index);
      done += 1;
      options.onProgress?.(done, items.length);
    }
  }

  const runners = Array.from({ length: Math.min(concurrency, items.length) }, () => runner());
  await Promise.all(runners);
  return results;
}

/**
 * Retry with exponential backoff. Used where a source is known to be flaky
 * rather than blocked.
 */
export async function withRetry<T>(
  fn: () => Promise<T>,
  attempts = 3,
  baseMs = 400,
): Promise<T> {
  let lastError: unknown;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await fn();
    } catch (error) {
      lastError = error;
      if (i < attempts - 1) await sleep(baseMs * 2 ** i);
    }
  }
  throw lastError;
}
