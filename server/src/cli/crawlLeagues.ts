#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { assertProductionSafety, config } from "../config";
import { close, connect } from "../db";
import { impersonationAvailable } from "../scraper/http";
import {
  ALL_SOURCES,
  BROWSER_FREE_SOURCES,
  type SourceName,
} from "../scraper/sources";
import {
  applyToMongo,
  crawl,
  fromSnapshot,
  report,
  toSnapshot,
  type LeagueSnapshot,
} from "../scraper/engine";

const DEFAULT_SNAPSHOT = resolve(__dirname, "..", "..", "data", "leagues.json");

interface Args {
  sources: SourceName[];
  countries: string[];
  limit?: number;
  noTeams: boolean;
  minSources: number;
  apply: boolean;
  seed?: string;
  out: string;
  writeSnapshot: boolean;
  replaceTeams: boolean;
  verbose: boolean;
  help: boolean;
}

function usage(): string {
  return `
League + team-alias discovery crawler.

  npm run crawl:leagues -- [options]

Options
  --sources <a,b>        subset of: ${ALL_SOURCES.join(",")}
  --country <slug>        restrict to a country (repeatable)
  --limit <n>             only harvest team lists for the first N leagues
  --min-sources <n>       drop leagues fewer than N sources know about
  --no-teams              skip the standings crawl (much faster)
  --apply                 write to MongoDB
  --seed <path>           skip discovery, load a snapshot and apply it
  --out <path>            snapshot destination
  --no-snapshot           do not write a snapshot
  --replace-teams         delete teams no longer listed (destructive)
  -v, --verbose
  -h, --help

Notes
  ${BROWSER_FREE_SOURCES.join(", ")} work with a plain HTTP client, so they run
  anywhere including Vercel. wincomparator and betimate sit behind Cloudflare and
  need the wreq-js TLS impersonation client; without it they report as
  unavailable rather than stalling the run.

Examples
  npm run crawl:leagues -- --no-teams -v
  npm run crawl:leagues -- --sources footystats,sportsgambler --apply
  npm run crawl:leagues -- --seed server/data/leagues.json --apply
`;
}

function parseArgs(argv: string[]): Args {
  const args: Args = {
    sources: [...ALL_SOURCES],
    countries: [],
    noTeams: false,
    minSources: 1,
    apply: false,
    out: DEFAULT_SNAPSHOT,
    writeSnapshot: true,
    replaceTeams: false,
    verbose: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const next = () => argv[++i];
    switch (arg) {
      case "--sources": {
        const requested = String(next()).split(",").map((s) => s.trim()).filter(Boolean);
        const unknown = requested.filter((s) => !ALL_SOURCES.includes(s as SourceName));
        if (unknown.length) {
          console.error(`Bilinmeyen menbe: ${unknown.join(", ")}`);
          console.error(`Olan: ${ALL_SOURCES.join(", ")}`);
          process.exit(2);
        }
        args.sources = requested as SourceName[];
        break;
      }
      case "--country": args.countries.push(String(next())); break;
      case "--limit": args.limit = Number.parseInt(String(next()), 10); break;
      case "--min-sources": args.minSources = Number.parseInt(String(next()), 10); break;
      case "--no-teams": args.noTeams = true; break;
      case "--apply": args.apply = true; break;
      case "--seed": args.seed = String(next()); break;
      case "--out": args.out = resolve(String(next())); break;
      case "--no-snapshot": args.writeSnapshot = false; break;
      case "--replace-teams": args.replaceTeams = true; break;
      case "-v": case "--verbose": args.verbose = true; break;
      case "-h": case "--help": args.help = true; break;
      default:
        console.error(`Bilinmeyen argument: ${arg}`);
        console.error(usage());
        process.exit(2);
    }
  }
  return args;
}

async function main(): Promise<number> {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(usage());
    return 0;
  }
  assertProductionSafety();

  const needsImpersonation = args.sources.filter(
    (s) => s === "betimate" || s === "wincomparator",
  );
  if (needsImpersonation.length && !(await impersonationAvailable())) {
    console.log(
      `\nQeyd: ${needsImpersonation.join(", ")} Cloudflare arkasindadir ve wreq-js ` +
        "native binding yuklenmedi. Bu menbeler bu run-da bos qalacaq.\n",
    );
  }

  await connect();

  try {
    let leagues;

    if (args.seed) {
      const path = resolve(args.seed);
      console.log(`[seed] ${path} oxunur...`);
      const snapshot = JSON.parse(readFileSync(path, "utf-8")) as LeagueSnapshot;
      leagues = fromSnapshot(snapshot);
      console.log(`[seed] ${leagues.length} liga yuklendi`);
    } else {
      const result = await crawl({
        sources: args.sources,
        countries: args.countries,
        noTeams: args.noTeams,
        limit: args.limit,
        minSources: args.minSources,
      });
      leagues = result.leagues;
    }

    if (args.writeSnapshot && !args.seed) {
      mkdirSync(dirname(args.out), { recursive: true });
      writeFileSync(args.out, JSON.stringify(toSnapshot(leagues), null, 2), "utf-8");
      console.log(`\n[snapshot] yazildi: ${args.out}`);
    }

    if (args.apply) {
      const stats = await applyToMongo(leagues, args.replaceTeams);
      console.log(`\n[mongo] ${JSON.stringify(stats)}`);
      console.log(`[mongo] db: ${config.mongoUrl.replace(/\/\/[^@]*@/, "//***@")}/${config.dbName}`);
    } else {
      console.log("\n[dry-run] MongoDB-ya yazilmadi. --apply ile tetikleyin.");
    }

    report(leagues, args.verbose);
    return 0;
  } finally {
    await close();
  }
}

main().then(
  (code) => process.exit(code),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
