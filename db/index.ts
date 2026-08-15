import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

let database: ReturnType<typeof createDatabase> | null = null;
let pool: Pool | null = null;

function readDatabaseUrl(): string {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error(
      "DATABASE_URL is not configured. Connect a Postgres database to the Vercel project or add DATABASE_URL to .env.local.",
    );
  }
  if (
    (!databaseUrl.startsWith("postgres://") &&
      !databaseUrl.startsWith("postgresql://")) ||
    databaseUrl.includes("\r") ||
    databaseUrl.includes("\n")
  ) {
    throw new Error("DATABASE_URL must be a valid Postgres connection string.");
  }
  return databaseUrl;
}

function createDatabase() {
  pool ??= new Pool({
    connectionString: readDatabaseUrl(),
    max: 5,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
    allowExitOnIdle: true,
  });
  return drizzle(pool, { schema });
}

export function getDb() {
  database ??= createDatabase();
  return database;
}
