/**
 * These tests write real rows. Refuse to run them unless Supabase is on this machine.
 */
export function requireLocalDatabase() {
  let host = "";
  try {
    host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").hostname;
  } catch {
    // Missing or malformed address: refused below.
  }
  if (["localhost", "127.0.0.1", "[::1]"].includes(host)) return;
  console.error(
    `Refusing to run: this test writes to the database, and ${host || "the configured one"} is not local.\n` +
      "Point NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY at a local Supabase first.",
  );
  process.exit(1);
}
