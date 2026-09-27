import { AnyBulkWriteOperation, Collection, Db, MongoClient, ObjectId } from "mongodb";
import { config } from "./config";

let client: MongoClient | null = null;
let database: Db | null = null;
let connectingPromise: Promise<Db> | null = null;

export async function connect(): Promise<Db> {
  if (database) return database;
  if (!connectingPromise) {
    connectingPromise = (async () => {
      client = new MongoClient(config.mongoUrl, {
        maxPoolSize: 20,
        serverSelectionTimeoutMS: 10_000,
      });
      await client.connect();
      database = client.db(config.dbName);
      await ensureIndexes(database);
      return database;
    })();
  }
  return connectingPromise;
}

export function db(): Db {
  if (!database) throw new Error("Database not connected. Call connect() first.");
  return database;
}

export async function close(): Promise<void> {
  await client?.close();
  client = null;
  database = null;
}

export const collections = {
  get users(): Collection<any> {
    return db().collection("users");
  },
  get leaguesConfig(): Collection<any> {
    return db().collection("leagues_config");
  },
  get teams(): Collection<any> {
    return db().collection("teams");
  },
  get standings(): Collection<any> {
    return db().collection("standings");
  },
  get fixtures(): Collection<any> {
    return db().collection("fixtures");
  },
  get matches(): Collection<any> {
    return db().collection("matches");
  },
  get subscriptions(): Collection<any> {
    return db().collection("subscriptions");
  },
  get footystatsPages(): Collection<any> {
    return db().collection("footystats_pages");
  },
  get footystatsAll(): Collection<any> {
    return db().collection("footystats_all");
  },
  /** Durable pipeline state, so a Vercel invocation can report on a job. */
  get pipelineRuns(): Collection<any> {
    return db().collection("pipeline_runs");
  },
  /** HTTP response cache used by the scraper engine. */
  get httpCache(): Collection<any> {
    return db().collection("http_cache");
  },
};

async function ensureIndexes(target: Db): Promise<void> {
  await Promise.all([
    target.collection("users").createIndex({ nickname: 1 }, { unique: true }),
    target.collection("leagues_config").createIndex({ slug: 1 }),
    target.collection("leagues_config").createIndex({ name: 1 }),
    target.collection("teams").createIndex({ name: 1, league_id: 1 }),
    target.collection("fixtures").createIndex({ league_name: 1, date: 1 }),
    target.collection("standings").createIndex({ league_name: 1, rank: 1 }),
    target.collection("pipeline_runs").createIndex({ started_at: -1 }),
    target
      .collection("http_cache")
      .createIndex({ url: 1 }, { unique: true }),
    target.collection("http_cache").createIndex({ fetched_at: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 7 }),
  ]);
}

/**
 * Runs a large bulkWrite in fixed-size batches.
 *
 * A single Atlas round-trip measured ~300ms from this region, so the crawlers
 * must never issue one `updateOne` per document: 6000 fixtures sequentially
 * is ~30 minutes, the same work in batches of 500 is ~9 seconds. Batches also
 * keep each request far below the driver's 16MB / 100k operation limits.
 */
export async function bulkWriteInBatches(
  collection: Collection<any>,
  ops: AnyBulkWriteOperation<any>[],
  batchSize = 500,
): Promise<void> {
  for (let i = 0; i < ops.length; i += batchSize) {
    await collection.bulkWrite(ops.slice(i, i + batchSize), { ordered: false });
  }
}

/**
 * Mongo ObjectId guard.
 *
 * The Python original called ObjectId(value) unguarded, which raised
 * bson.errors.InvalidId on any non-ObjectId id and turned GET /api/admin/teams
 * into a 500. Returning null lets callers fall back instead of crashing.
 */
export function toObjectId(value: string): ObjectId | null {
  if (!value || !ObjectId.isValid(value)) return null;
  try {
    return new ObjectId(value);
  } catch {
    return null;
  }
}

export function serialize<T extends Record<string, unknown>>(doc: T | null): (T & { _id: string }) | null {
  if (!doc) return null;
  return { ...doc, _id: String(doc._id) } as T & { _id: string };
}
