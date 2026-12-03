import { Agent, fetch as undiciFetch, type Dispatcher } from "undici";
import { createHash } from "node:crypto";
import { config } from "../config";
import { collections } from "../db";

/**
 * Browser-free HTTP layer.
 *
 * Replaces the Python stack of `httpx` + `undetected_chromedriver` + one
 * `driver.get()` + `time.sleep(10)` per page. The concrete wins:
 *
 *   1. Keep-alive connections. The Python code opened a new TCP + TLS
 *      handshake for every page; a 300-page crawl paid 300 handshakes.
 *   2. Brotli is decoded by undici itself. Python needed `pip install brotli`;
 *      without it every `content-encoding: br` page arrived as binary garbage
 *      and the parsers silently matched nothing.
 *   3. Concurrency instead of sleeping. `time.sleep(10)` per league is the
 *      single biggest cost in the old pipeline.
 *   4. Conditional requests. A re-crawl sends If-None-Match and gets a 304,
 *      so unchanged pages cost almost nothing.
 *   5. Cheerio instead of BeautifulSoup, which is roughly 3-5x faster and
 *      needs no lxml.
 */

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

const BASE_HEADERS: Record<string, string> = {
  "User-Agent": UA,
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8",
  "Accept-Language": "en-US,en;q=0.9",
  "Sec-Ch-Ua": '"Chromium";v="140", "Not=A?Brand";v="24"',
  "Sec-Ch-Ua-Mobile": "?0",
  "Sec-Ch-Ua-Platform": '"Windows"',
  "Sec-Fetch-Dest": "document",
  "Sec-Fetch-Mode": "navigate",
  "Sec-Fetch-Site": "none",
  "Sec-Fetch-User": "?1",
  "Upgrade-Insecure-Requests": "1",
};

let agent: Dispatcher | null = null;

function getAgent(): Dispatcher {
  if (!agent) {
    agent = new Agent({
      connections: Math.max(8, config.crawl.concurrency * 2),
      keepAliveTimeout: 30_000,
      keepAliveMaxTimeout: 120_000,
      headersTimeout: config.crawl.timeoutMs,
      bodyTimeout: config.crawl.timeoutMs,
      connectTimeout: 15_000,
    });
  }
  return agent;
}

export interface FetchOptions {
  /** Serve a cached copy if it is younger than CRAWL_CACHE_MINUTES. */
  cache?: boolean;
  /** Extra headers, merged over the browser-like defaults. */
  headers?: Record<string, string>;
  /** POST body. */
  body?: string;
  method?: string;
  /** Send If-None-Match / If-Modified-Since. Defaults to true when caching. */
  revalidate?: boolean;
  timeoutMs?: number;
}

export interface FetchResult {
  ok: boolean;
  status: number;
  url: string;
  html: string;
  /** True when the page came from cache or a 304. */
  cached: boolean;
  /** Set when the site is behind Cloudflare and no proxy is configured. */
  blocked?: "cloudflare" | "status";
  error?: string;
  fromCacheStore?: boolean;
}

/* ------------------------------------------------------------------ *
 * Per-host politeness
 * ------------------------------------------------------------------ */

const lastRequestAt = new Map<string, number>();

/**
 * Hosts that answered "too many requests" and how long to stay off them.
 *
 * FootyStats in particular starts answering 429 after a burst of requests. The
 * configured per-host delay alone does not stop that, so a 429 sets a penalty
 * that every later request to the same host waits out, not just the one that
 * triggered it.
 */
const hostPenaltyUntil = new Map<string, number>();

async function waitForHost(host: string): Promise<void> {
  const delay = config.crawl.hostDelayMs;
  const penaltyUntil = hostPenaltyUntil.get(host) ?? 0;
  const penalty = penaltyUntil - Date.now();
  if (penalty <= 0) hostPenaltyUntil.delete(host);
  if (delay <= 0 && penalty <= 0) return;

  const previous = lastRequestAt.get(host) ?? 0;
  const wait = Math.max(previous + delay - Date.now(), penalty);
  if (wait > 0) await sleep(wait);
  lastRequestAt.set(host, Date.now());
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/* ------------------------------------------------------------------ *
 * Cache store
 * ------------------------------------------------------------------ */

interface CacheRow {
  url: string;
  html: string;
  etag?: string;
  last_modified?: string;
  fetched_at: Date;
  status: number;
}

async function readCache(url: string, maxAgeMinutes: number): Promise<CacheRow | null> {
  try {
    const row = await collections.httpCache.findOne({ url });
    if (!row) return null;
    const ageMin = (Date.now() - new Date(row.fetched_at).getTime()) / 60_000;
    if (ageMin > maxAgeMinutes) return null;
    return row as CacheRow;
  } catch {
    return null;
  }
}

async function writeCache(row: CacheRow): Promise<void> {
  try {
    await collections.httpCache.updateOne(
      { url: row.url },
      { $set: { ...row, fetched_at: new Date() } },
      { upsert: true },
    );
  } catch {
    /* cache is best-effort; never fail a crawl over it */
  }
}

async function invalidateCache(url: string): Promise<void> {
  try {
    await collections.httpCache.deleteOne({ url });
  } catch {
    /* ignore */
  }
}

/* ------------------------------------------------------------------ *
 * Cloudflare detection
 * ------------------------------------------------------------------ */

const CHALLENGE_TITLE = /just a moment|checking your browser|attention required/i;
const CHALLENGE_BODY = /challenges\.cloudflare\.com|cf-browser-verification|__cf_chl/i;

function looksBlocked(status: number, html: string): FetchResult["blocked"] {
  if (status === 403 || status === 503) return "status";
  const head = html.slice(0, 6000);
  if (CHALLENGE_TITLE.test(head) || CHALLENGE_BODY.test(head)) return "cloudflare";
  return undefined;
}

/* ------------------------------------------------------------------ *
 * Proxy
 * ------------------------------------------------------------------ */

function applyProxy(url: string): { target: string; headers: Record<string, string> } {
  if (!config.scraperProxyUrl) return { target: url, headers: {} };
  const sep = config.scraperProxyUrl.includes("?") ? "&" : "?";
  return {
    target: `${config.scraperProxyUrl}${sep}url=${encodeURIComponent(url)}`,
    headers: {},
  };
}

export function proxyConfigured(): boolean {
  return Boolean(config.scraperProxyUrl);
}

/* ------------------------------------------------------------------ *
 * TLS impersonation (wreq-js)
 *
 * Cloudflare fingerprints the TLS ClientHello, so a Node/undici client is
 * rejected no matter how the headers look. wreq-js runs a BoringSSL-based
 * engine in-process with a real Chrome JA3/JA4 profile, which is what makes
 * the Cloudflare-protected sources reachable from a serverless function.
 *
 * The native binding is optional, so it is loaded lazily and any failure
 * degrades to the plain undici path instead of breaking the crawl.
 * ------------------------------------------------------------------ */

type WreqModule = typeof import("wreq-js");

let wreqPromise: Promise<WreqModule | null> | null = null;
let wreqUsable: boolean | null = null;

export function loadWreq(): Promise<WreqModule | null> {
  if (!wreqPromise) {
    wreqPromise = import("wreq-js")
      .then((mod) => mod)
      .catch(() => null);
  }
  return wreqPromise;
}

/** True when the TLS impersonation client is importable in this runtime. */
export async function impersonationAvailable(): Promise<boolean> {
  if (wreqUsable === null) {
    const mod = await loadWreq();
    wreqUsable = Boolean(mod && typeof mod.fetch === "function");
  }
  return wreqUsable;
}

interface ImpersonationResult {
  ok: boolean;
  status: number;
  html: string;
  error?: string;
}

async function fetchImpersonated(
  url: string,
  options: FetchOptions,
): Promise<ImpersonationResult> {
  const wreq = await loadWreq();
  if (!wreq) {
    return { ok: false, status: 0, html: "", error: "wreq-js unavailable" };
  }

  const { method = "GET", headers: extra = {}, body, timeoutMs = config.crawl.timeoutMs } = options;
  // Only the headers the caller set on top; the rest comes from the Chrome
  // profile so the TLS and HTTP/2 fingerprints stay internally consistent.
  const headers: Record<string, string> = { ...extra };

  try {
    const res = await wreq.fetch(url, {
      method,
      headers,
      body,
      browser: config.impersonation.browser,
      os: config.impersonation.os,
      timeout: timeoutMs,
    });
    const html = await res.text();
    return { ok: res.ok, status: res.status, html };
  } catch (error) {
    return {
      ok: false,
      status: 0,
      html: "",
      error: error instanceof Error ? `${error.name}: ${error.message}` : String(error),
    };
  }
}

/**
 * Fetch a page behind Cloudflare by impersonating a real browser's TLS
 * fingerprint. Returns null when impersonation is not available or when the
 * source is protected by more than TLS fingerprinting (Turnstile, IP
 * reputation), in which case the caller should keep the cached snapshot.
 */
export async function fetchWithImpersonation(
  url: string,
  options: FetchOptions = {},
): Promise<FetchResult | null> {
  if (!(await impersonationAvailable())) return null;

  const result = await fetchImpersonated(url, options);
  if (!result.ok) return null;

  const blocked = looksBlocked(result.status, result.html);
  if (blocked) return null;

  if (options.cache !== false && (options.method ?? "GET") === "GET") {
    await writeCache({
      url,
      html: result.html,
      status: result.status,
      fetched_at: new Date(),
    });
  }

  return {
    ok: true,
    status: result.status,
    url,
    html: result.html,
    cached: false,
  };
}

/* ------------------------------------------------------------------ *
 * Core fetch
 * ------------------------------------------------------------------ */

export async function fetchPage(url: string, options: FetchOptions = {}): Promise<FetchResult> {
  const {
    cache = true,
    revalidate = true,
    method = "GET",
    headers: extra = {},
    body,
    timeoutMs = config.crawl.timeoutMs,
  } = options;

  const maxAge = config.crawl.cacheMinutes;
  const cachedRow = cache && method === "GET" ? await readCache(url, maxAge) : null;
  // Captured before the early return: TypeScript narrows `cachedRow` to null
  // after that branch, which would make the revalidation headers unreachable.
  const cachedEtag = cachedRow?.etag;
  const cachedLastModified = cachedRow?.last_modified;
  const cachedHtml = cachedRow?.html;

  if (cachedHtml !== undefined) {
    return {
      ok: true,
      status: 200,
      url,
      html: cachedHtml,
      cached: true,
      fromCacheStore: true,
    };
  }

  const requestHeaders: Record<string, string> = { ...BASE_HEADERS, ...extra };
  if (revalidate && cachedEtag) requestHeaders["If-None-Match"] = cachedEtag;
  if (revalidate && cachedLastModified) {
    requestHeaders["If-Modified-Since"] = cachedLastModified;
  }
  if (body && !requestHeaders["Content-Type"]) {
    requestHeaders["Content-Type"] = "application/json";
  }

  let host = "";
  try {
    host = new URL(url).host;
  } catch {
    return { ok: false, status: 0, url, html: "", cached: false, error: "invalid URL" };
  }

  const { target, headers: proxyHeaders } = applyProxy(url);
  let lastError = "";

  for (let attempt = 0; attempt <= config.crawl.retries; attempt += 1) {
    if (attempt > 0) await sleep(Math.min(4000, 500 * 2 ** (attempt - 1)));
    await waitForHost(host);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await undiciFetch(target, {
        dispatcher: getAgent(),
        method,
        headers: { ...requestHeaders, ...proxyHeaders },
        body,
        signal: controller.signal,
        redirect: "follow",
      });

      if (res.status === 304 && cachedRow) {
        return { ok: true, status: 304, url, html: cachedRow.html, cached: true };
      }
      const html = await res.text();
      const blocked = looksBlocked(res.status, html);

      if (res.ok && !blocked) {
        if (cache && method === "GET") {
          await writeCache({
            url,
            html,
            status: res.status,
            fetched_at: new Date(),
            etag: res.headers.get("etag") ?? undefined,
            last_modified: res.headers.get("last-modified") ?? undefined,
          });
        }
        return { ok: true, status: res.status, url, html, cached: false };
      }

      if (blocked) {
        // A challenge is not a transient failure; retrying just burns quota.
        return {
          ok: false,
          status: res.status,
          url,
          html,
          cached: false,
          blocked,
          error:
            blocked === "cloudflare"
              ? "Cloudflare challenge. Use fetchWithImpersonation for this source."
              : `HTTP ${res.status} (bot protection)`,
        };
      }

      if (res.status >= 500) {
        lastError = `HTTP ${res.status}`;
        continue;
      }

      /* 429 is the one non-5xx worth retrying: it is the site asking for less
       * traffic rather than refusing outright, and the wait it asks for is
       * usually short. `Retry-After` is authoritative when the site sends it. */
      if (res.status === 429) {
        const header = Number(res.headers.get("retry-after"));
        const waitMs =
          Number.isFinite(header) && header > 0
            ? Math.min(header * 1000, 30_000)
            : Math.min(2000 * 2 ** attempt, 20_000);
        hostPenaltyUntil.set(host, Date.now() + waitMs);
        lastError = "HTTP 429";
        continue;
      }

      return {
        ok: false,
        status: res.status,
        url,
        html,
        cached: false,
        blocked: "status",
        error: `HTTP ${res.status}`,
      };
    } catch (error) {
      lastError = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, status: 0, url, html: "", cached: false, error: lastError };
}

export async function fetchCheerio(
  url: string,
  options: FetchOptions = {},
): Promise<{ result: FetchResult; $: import("cheerio").CheerioAPI | null }> {
  const result = await fetchPage(url, options);
  if (!result.ok && !result.html) return { result, $: null };
  if (!result.html) return { result, $: null };

  // Loaded lazily so the API server does not pay for it on requests that
  // never scrape.
  const { load } = await import("cheerio");
  try {
    return { result, $: load(result.html) };
  } catch (error) {
    return {
      result: { ...result, ok: false, error: `parse failed: ${String(error)}` },
      $: null,
    };
  }
}

export function cacheKeyFor(url: string): string {
  return createHash("sha1").update(url).digest("hex");
}

export { invalidateCache };

/** Warm the connection pool so the first real crawl is not the slowest. */
export async function warmup(urls: string[]): Promise<void> {
  await Promise.all(
    urls.slice(0, config.crawl.concurrency).map((url) =>
      fetchPage(url, { cache: true, revalidate: true }).catch(() => undefined),
    ),
  );
}
