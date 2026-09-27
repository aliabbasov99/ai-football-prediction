import "dotenv/config";
import type { BrowserAlias, BrowserProfile, EmulationOS } from "wreq-js";

function str(key: string, fallback: string): string {
  const value = process.env[key];
  return value === undefined || value === "" ? fallback : value;
}

function int(key: string, fallback: number): number {
  const raw = process.env[key];
  if (raw === undefined || raw === "") return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

export const config = {
  port: int("PORT", 7999),
  mongoUrl: str(
    "MONGODB_URL",
    "mongodb+srv://aliabbasov9282_db_user:s7fa6FCUlDhvECnc@cluster0.cyibvex.mongodb.net/",
  ),
  dbName: str("MONGO_DB", "football_prediction"),

  jwtSecret: str("JWT_SECRET_KEY", "qolqol-secret-key-prod-2026-football-predictions"),
  jwtExpiresIn: str("JWT_EXPIRE_HOURS", "24"),
  botSecret: str("BOT_SECRET", "qolqol-bot-secret-2024"),

  corsOrigin: str("CORS_ORIGIN", "*"),

  crawl: {
    concurrency: int("CRAWL_CONCURRENCY", 6),
    timeoutMs: int("CRAWL_TIMEOUT_MS", 30_000),
    retries: int("CRAWL_RETRIES", 2),
    hostDelayMs: int("CRAWL_HOST_DELAY_MS", 250),
    cacheMinutes: int("CRAWL_CACHE_MINUTES", 30),
  },

  /** Optional scraping proxy for Cloudflare-protected sources (external service). */
  scraperProxyUrl: str("SCRAPER_PROXY_URL", ""),
  scraperProxyTarget: process.env.SCRAPER_PROXY_TARGET || "",

  /**
   * Browser profile used for TLS fingerprint impersonation via wreq-js.
   * `chrome` resolves to the newest Chrome profile the library ships.
   */
  impersonation: {
    browser: str("IMPERSONATE_BROWSER", "chrome") as BrowserProfile | BrowserAlias,
    os: str("IMPERSONATE_OS", "windows") as EmulationOS,
  },
} as const;

/** The published fallback secret must never reach production. */
export function assertProductionSafety(): void {
  if (process.env.VERCEL || process.env.NODE_ENV === "production") {
    if (config.jwtSecret === "qolqol-secret-key-change-in-production") {
      throw new Error(
        "JWT_SECRET_KEY is still the repository default. Set a unique value before deploying.",
      );
    }
  }
}
