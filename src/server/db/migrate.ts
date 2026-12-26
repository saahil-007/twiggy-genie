import type postgres from 'postgres';

/**
 * Idempotent SQL schema bootstrap including pg_trgm extension and GIN trigram indexes.
 * Matches src/server/db/schema.ts exactly so both Docker Postgres and Neon work cleanly.
 */
export async function ensureSchema(sql: postgres.Sql): Promise<void> {
  await sql`CREATE EXTENSION IF NOT EXISTS pg_trgm`;

  await sql`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address_text TEXT NOT NULL,
      city TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      diet TEXT NOT NULL DEFAULT 'veg',
      allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
      budget_paise INTEGER,
      is_eval BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS mcp_tokens (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      label TEXT NOT NULL DEFAULT 'default',
      token_prefix TEXT NOT NULL DEFAULT '',
      token_hash TEXT NOT NULL UNIQUE,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE mcp_tokens ADD COLUMN IF NOT EXISTS token_prefix TEXT NOT NULL DEFAULT ''`;
  await sql`CREATE INDEX IF NOT EXISTS mcp_tokens_user_idx ON mcp_tokens (user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS auth_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      token_hash TEXT NOT NULL UNIQUE,
      expires_at TIMESTAMPTZ NOT NULL,
      revoked_at TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS auth_sessions_user_idx ON auth_sessions (user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS restaurants (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      city TEXT NOT NULL,
      cuisine TEXT NOT NULL,
      description TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      rating REAL NOT NULL,
      open_hours TEXT NOT NULL,
      is_open BOOLEAN NOT NULL,
      price_band INTEGER NOT NULL
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS restaurants_city_idx ON restaurants (city)`;
  await sql`CREATE INDEX IF NOT EXISTS restaurants_name_trgm_idx ON restaurants USING GIN (name gin_trgm_ops)`;
  await sql`CREATE INDEX IF NOT EXISTS restaurants_cuisine_trgm_idx ON restaurants USING GIN (cuisine gin_trgm_ops)`;

  await sql`
    CREATE TABLE IF NOT EXISTS dishes (
      id TEXT PRIMARY KEY,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      veg_type TEXT NOT NULL,
      jain_friendly BOOLEAN NOT NULL,
      spice_level INTEGER NOT NULL,
      allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
      price_paise INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      rating REAL NOT NULL
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS dishes_restaurant_idx ON dishes (restaurant_id)`;
  await sql`CREATE INDEX IF NOT EXISTS dishes_name_trgm_idx ON dishes USING GIN (name gin_trgm_ops)`;

  await sql`
    CREATE TABLE IF NOT EXISTS carts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
      session_allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS cart_items (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES carts(user_id) ON DELETE CASCADE,
      dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL,
      unit_price_paise INTEGER NOT NULL
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS cart_items_user_dish_uniq ON cart_items (user_id, dish_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS confirmations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
      cart_hash TEXT NOT NULL,
      lines_snapshot JSONB NOT NULL,
      total_paise INTEGER NOT NULL,
      eta_minutes INTEGER NOT NULL,
      address_text TEXT NOT NULL,
      constraints_snapshot JSONB NOT NULL,
      requires_amount_confirmation BOOLEAN NOT NULL,
      expires_at TIMESTAMPTZ NOT NULL,
      used_at TIMESTAMPTZ,
      order_id TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS confirmations_user_idx ON confirmations (user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS orders (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      restaurant_id TEXT NOT NULL REFERENCES restaurants(id),
      confirmation_id TEXT NOT NULL UNIQUE REFERENCES confirmations(id),
      lines_snapshot JSONB NOT NULL,
      total_paise INTEGER NOT NULL,
      prep_minutes INTEGER NOT NULL,
      travel_minutes INTEGER NOT NULL,
      eta_minutes INTEGER NOT NULL,
      address_text TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'PLACED',
      placed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      cancelled_at TIMESTAMPTZ
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS orders_user_idx ON orders (user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS order_events (
      id SERIAL PRIMARY KEY,
      order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
      status TEXT NOT NULL,
      occurred_at TIMESTAMPTZ NOT NULL
    )
  `;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS order_events_order_status_uniq ON order_events (order_id, status)`;

  await sql`
    CREATE TABLE IF NOT EXISTS group_orders (
      id TEXT PRIMARY KEY,
      share_code TEXT NOT NULL UNIQUE,
      host_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title TEXT NOT NULL DEFAULT 'Table Group Order',
      city TEXT NOT NULL,
      restaurant_id TEXT REFERENCES restaurants(id) ON DELETE SET NULL,
      diet TEXT NOT NULL,
      allergens JSONB NOT NULL DEFAULT '[]'::jsonb,
      status TEXT NOT NULL DEFAULT 'OPEN',
      expires_at TIMESTAMPTZ NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`CREATE INDEX IF NOT EXISTS group_orders_host_idx ON group_orders (host_user_id)`;

  await sql`
    CREATE TABLE IF NOT EXISTS group_order_items (
      id SERIAL PRIMARY KEY,
      group_order_id TEXT NOT NULL REFERENCES group_orders(id) ON DELETE CASCADE,
      guest_name TEXT NOT NULL,
      guest_key TEXT NOT NULL DEFAULT '',
      dish_id TEXT NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
      quantity INTEGER NOT NULL,
      unit_price_paise INTEGER NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`ALTER TABLE group_order_items ADD COLUMN IF NOT EXISTS guest_key TEXT NOT NULL DEFAULT ''`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS group_order_items_guest_dish_uniq ON group_order_items (group_order_id, guest_name, dish_id)`;
}
