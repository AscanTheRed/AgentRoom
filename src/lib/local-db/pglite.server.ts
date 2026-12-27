// Embedded PostgreSQL (PGlite) singleton persisted to ./data/pglite.
// Applies all SQL migrations from drizzle/migrations/ (skipping cloud-only pg_cron)
// and ensures the local owner profile and local app_settings table exist on first startup.
import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { LOCAL_USER_DEFAULT_NAME, LOCAL_USER_EMAIL, LOCAL_USER_ID } from "./constants";

const SKIP_MIGRATIONS = new Set([
  // Enables cloud pg_cron/pg_net scheduled HTTP jobs; local Node runs its own in-process scheduler.
  "0004_enable_scheduled_jobs.sql",
]);

let dbPromise: Promise<PGlite> | undefined;

export function getDataRoot(): string {
  const configured = process.env["AGENTROOM_DATA_DIR"];
  if (configured) return path.resolve(configured);
  return path.resolve(process.cwd(), "data");
}

function findMigrationsDir(): string {
  const candidates = [
    path.resolve(process.cwd(), "drizzle/migrations"),
    path.resolve(process.cwd(), "../drizzle/migrations"),
  ];
  for (const dir of candidates) {
    if (fs.existsSync(dir)) return dir;
  }
  throw new Error("Could not find drizzle/migrations directory for local PGlite bootstrap.");
}

async function initPglite(): Promise<PGlite> {
  const dataDir = process.env["AGENTROOM_PGLITE_DIR"] ?? path.join(getDataRoot(), "pglite");
  const isMemory = dataDir === ":memory:";
  if (!isMemory) {
    fs.mkdirSync(dataDir, { recursive: true });
  }

  const db = isMemory ? new PGlite() : new PGlite(dataDir);
  await db.waitReady;

  // Bootstrap minimal PostgreSQL roles, schemas, and functions so existing SQL migrations run natively.
  await db.exec(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
        CREATE ROLE anon NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
        CREATE ROLE authenticated NOLOGIN;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'service_role') THEN
        CREATE ROLE service_role NOLOGIN;
      END IF;
    END
    $$;

    CREATE SCHEMA IF NOT EXISTS auth;
    CREATE TABLE IF NOT EXISTS auth.users (
      id uuid PRIMARY KEY,
      email text,
      raw_user_meta_data jsonb DEFAULT '{}'::jsonb,
      created_at timestamptz DEFAULT now()
    );
    CREATE OR REPLACE FUNCTION auth.uid() RETURNS uuid LANGUAGE sql STABLE AS $$
      SELECT '${LOCAL_USER_ID}'::uuid;
    $$;
    CREATE OR REPLACE FUNCTION auth.role() RETURNS text LANGUAGE sql STABLE AS $$
      SELECT 'authenticated'::text;
    $$;

    CREATE SCHEMA IF NOT EXISTS storage;
    CREATE TABLE IF NOT EXISTS storage.buckets (
      id text PRIMARY KEY,
      name text NOT NULL,
      public boolean DEFAULT false,
      file_size_limit bigint,
      allowed_mime_types text[]
    );
    CREATE TABLE IF NOT EXISTS storage.objects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      bucket_id text REFERENCES storage.buckets(id),
      name text,
      owner uuid,
      created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now(),
      metadata jsonb
    );
    CREATE OR REPLACE FUNCTION storage.foldername(name text) RETURNS text[] LANGUAGE sql IMMUTABLE AS $$
      SELECT string_to_array(regexp_replace(name, '/[^/]+$', ''), '/');
    $$;

    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        CREATE PUBLICATION supabase_realtime;
      END IF;
    END
    $$;

    CREATE TABLE IF NOT EXISTS public._local_migrations (
      filename text PRIMARY KEY,
      applied_at timestamptz NOT NULL DEFAULT now()
    );

    CREATE TABLE IF NOT EXISTS public.app_settings (
      key text PRIMARY KEY,
      value text NOT NULL DEFAULT '',
      updated_at timestamptz NOT NULL DEFAULT now()
    );
  `);

  const appliedRes = await db.query<{ filename: string }>("SELECT filename FROM public._local_migrations");
  const applied = new Set(appliedRes.rows.map((r) => r.filename));

  const migrationsDir = findMigrationsDir();
  const files = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();

  for (const filename of files) {
    if (SKIP_MIGRATIONS.has(filename) || applied.has(filename)) continue;
    const sql = fs.readFileSync(path.join(migrationsDir, filename), "utf8");
    await db.exec(sql);
    await db.query("INSERT INTO public._local_migrations (filename) VALUES ($1) ON CONFLICT DO NOTHING", [filename]);
  }

  // Ensure the local owner profile exists. On fresh start owner_name_set is 'false' so the UI asks the user's name.
  const envName = (process.env["AGENTROOM_USER_NAME"] ?? "").trim().slice(0, 60);
  const displayName = envName || LOCAL_USER_DEFAULT_NAME;
  await db.query(
    `INSERT INTO auth.users (id, email, raw_user_meta_data)
     VALUES ($1::uuid, $2, $3::jsonb)
     ON CONFLICT (id) DO NOTHING`,
    [LOCAL_USER_ID, LOCAL_USER_EMAIL, JSON.stringify({ display_name: displayName })],
  );
  await db.query(
    `INSERT INTO public.profiles (id, display_name, beta_disclaimer_accepted_at)
     VALUES ($1::uuid, $2, now())
     ON CONFLICT (id) DO NOTHING`,
    [LOCAL_USER_ID, displayName],
  );

  await db.query(
    `INSERT INTO public.app_settings (key, value)
     VALUES ('owner_name_set', $1)
     ON CONFLICT (key) DO NOTHING`,
    [envName ? "true" : "false"],
  );

  return db;
}

export function getLocalDb(): Promise<PGlite> {
  if (!dbPromise) {
    dbPromise = initPglite().catch((err) => {
      dbPromise = undefined;
      throw err;
    });
  }
  return dbPromise;
}
