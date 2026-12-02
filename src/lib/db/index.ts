import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres, { type Sql } from "postgres";
import { serverEnv } from "@/lib/env";
import * as schema from "./schema";

export type Database = PostgresJsDatabase<typeof schema>;

const globalForDb = globalThis as unknown as {
  __sjrPgClient?: Sql;
  __sjrDb?: Database;
};

function shouldRequireSsl(databaseUrl: string): boolean {
  try {
    const url = new URL(databaseUrl);
    const sslMode = url.searchParams.get("sslmode");
    if (sslMode === "disable") return false;
    if (
      sslMode === "require" ||
      sslMode === "verify-full" ||
      sslMode === "verify-ca"
    ) {
      return true;
    }
    return (
      url.hostname.endsWith(".supabase.com") ||
      url.hostname.endsWith(".supabase.co")
    );
  } catch {
    return false;
  }
}

function createPgClient(): Sql {
  return postgres(serverEnv.DATABASE_URL, {
    // Prepared statements MUST be disabled for Supabase's PgBouncer transaction pooler.
    prepare: false,
    ssl: shouldRequireSsl(serverEnv.DATABASE_URL) ? "require" : undefined,
    max: serverEnv.NODE_ENV === "production" ? 5 : 10,
    idle_timeout: 20,
    max_lifetime: 60 * 30, // Recycle pooled sockets every 30m
    connect_timeout: 10,
    connection: {
      // Protect serverless functions from hung queries; cron jobs run short batches
      statement_timeout: 15_000,
    },
  });
}

export function getSqlClient(): Sql {
  if (!globalForDb.__sjrPgClient) {
    globalForDb.__sjrPgClient = createPgClient();
  }
  return globalForDb.__sjrPgClient;
}

export function getDb(): Database {
  if (!globalForDb.__sjrDb) {
    globalForDb.__sjrDb = drizzle(getSqlClient(), { schema });
  }
  return globalForDb.__sjrDb;
}

/**
 * Singleton Drizzle client safe for serverless runtimes and Next.js dev HMR.
 * Never import this module from Edge Runtime routes.
 */
export const db: Database = new Proxy({} as Database, {
  get(_target, prop, receiver) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, receiver);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});

export async function closeDb(): Promise<void> {
  if (globalForDb.__sjrPgClient) {
    await globalForDb.__sjrPgClient.end({ timeout: 5 });
    globalForDb.__sjrPgClient = undefined;
    globalForDb.__sjrDb = undefined;
  }
}

export * from "./schema";

