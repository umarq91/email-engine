import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "../env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { __eeSql?: postgres.Sql; __eeDb?: Database };

function create(url: string, max: number) {
  // prepare:false keeps us compatible with Supabase's transaction pooler (port 6543).
  // Hosted poolers (Supabase Supavisor, PgBouncer) need two things:
  //  - max_pipeline 1: postgres.js otherwise sends several queries down one connection back-to-back,
  //    which a transaction-mode pooler cannot demultiplex. Parallel queries then hang forever.
  //  - idle/lifetime limits: poolers silently drop idle sockets, and a dead socket would hang the next query.
  const sql = postgres(url, {
    max,
    max_pipeline: 1,
    prepare: false,
    onnotice: () => {},
    idle_timeout: 120,
    max_lifetime: 60 * 30,
    connect_timeout: 15,
    keep_alive: 30,
  });
  return { sql, db: drizzle(sql, { schema }) };
}

/** Shared connection pool (re-used across Next.js hot reloads). */
export function getDb(): Database {
  if (!globalForDb.__eeDb) {
    const { sql, db } = create(env().DATABASE_URL, Number(process.env.DB_POOL_SIZE ?? 10));
    globalForDb.__eeSql = sql;
    globalForDb.__eeDb = db;
  }
  return globalForDb.__eeDb;
}

export const db = new Proxy({} as Database, {
  get(_t, prop) {
    return Reflect.get(getDb(), prop);
  },
});

/** For tests and scripts that need their own connection. */
export function createDb(url: string, max = 5) {
  return create(url, max);
}

export async function closeDb() {
  await globalForDb.__eeSql?.end({ timeout: 5 });
  globalForDb.__eeSql = undefined;
  globalForDb.__eeDb = undefined;
}

export { schema };
