import { config as loadEnv } from "dotenv";
import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";

loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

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

async function runMigrations() {
  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not set. Add your Supabase PostgreSQL connection string to .env or .env.local.",
    );
  }

  // Dedicated single-connection client with prepared statements disabled
  // so migrations run cleanly through Supabase's PgBouncer transaction pooler.
  const migrationClient = postgres(databaseUrl, {
    prepare: false,
    ssl: shouldRequireSsl(databaseUrl) ? "require" : undefined,
    max: 1,
    connect_timeout: 15,
  });

  try {
    const db = drizzle(migrationClient);
    console.log("[db:migrate] Applying migrations from ./drizzle ...");
    await migrate(db, { migrationsFolder: "./drizzle" });
    console.log("[db:migrate] All migrations applied successfully.");
  } finally {
    await migrationClient.end({ timeout: 5 });
  }
}

runMigrations().catch((err) => {
  console.error("[db:migrate] Migration failed:", err);
  process.exit(1);
});
