import { config as loadEnv } from "dotenv";

// Load .env.local first (Next.js convention), then .env, before importing modules that validate env.
loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

async function seed() {
  const [{ eq }, { serverEnv }, { closeDb, db, domains, users }, { ensureClickEventsPartitions }] =
    await Promise.all([
      import("drizzle-orm"),
      import("@/lib/env"),
      import("./index"),
      import("./partitions"),
    ]);

  try {
    if (serverEnv.NODE_ENV === "production") {
      throw new Error("Refusing to run local dev seed script in production.");
    }

    const defaultHostname = new URL(serverEnv.BASE_URL).hostname.toLowerCase();

    // 1. Seed default domain from BASE_URL host (idempotent).
    const existingDomain = await db
      .select()
      .from(domains)
      .where(eq(domains.hostname, defaultHostname))
      .limit(1);

    if (existingDomain.length === 0) {
      await db.insert(domains).values({
        hostname: defaultHostname,
        isDefault: true,
        verifiedAt: new Date(),
      });
      console.log(`[seed] Created default domain: ${defaultHostname}`);
    } else {
      console.log(`[seed] Default domain already exists: ${defaultHostname}`);
    }

    // 2. Optionally seed first admin user from ADMIN_EMAILS for local dev.
    const firstAdminEmail = serverEnv.ADMIN_EMAILS[0];
    if (firstAdminEmail) {
      await db
        .insert(users)
        .values({
          email: firstAdminEmail,
          name: "Local Admin",
          role: "admin",
          status: "active",
          emailVerified: new Date(),
        })
        .onConflictDoNothing({ target: users.email });
      console.log(`[seed] Ensured local admin user: ${firstAdminEmail}`);
    }

    // 3. Ensure click_events monthly partitions exist for current + next 2 months.
    const partitions = await ensureClickEventsPartitions(2);
    console.log(
      `[seed] Ensured click_events partitions: ${partitions.join(", ")}`,
    );
  } finally {
    await closeDb();
  }
}

seed()
  .then(() => {
    console.log("[seed] Done.");
  })
  .catch((err) => {
    console.error("[seed] Failed:", err);
    process.exit(1);
  });
