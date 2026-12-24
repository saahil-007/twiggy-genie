import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';

export type DbHealth =
  | { status: 'connected' }
  | { status: 'unconfigured' }
  | { status: 'error'; message: string };

let cachedSql: postgres.Sql | null = null;

export function getSql(databaseUrl = process.env.DATABASE_URL): postgres.Sql | null {
  if (!databaseUrl) return null;
  if (!cachedSql) {
    cachedSql = postgres(databaseUrl, {
      max: 5,
      idle_timeout: 20,
      connect_timeout: 5,
    });
  }
  return cachedSql;
}

export function getDb(databaseUrl = process.env.DATABASE_URL) {
  const sql = getSql(databaseUrl);
  return sql ? drizzle(sql) : null;
}

export async function checkDbHealth(databaseUrl = process.env.DATABASE_URL): Promise<DbHealth> {
  if (!databaseUrl) {
    return { status: 'unconfigured' };
  }
  const sql = getSql(databaseUrl);
  if (!sql) {
    return { status: 'unconfigured' };
  }
  try {
    await sql`SELECT 1`;
    return { status: 'connected' };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : 'Database connection failed',
    };
  }
}
