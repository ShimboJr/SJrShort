export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge") {
    // Importing env triggers immediate Zod validation so invalid configuration fails fast at boot.
    await import("@/lib/env");
  }
}

