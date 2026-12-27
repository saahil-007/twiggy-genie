import fs from 'node:fs';
import path from 'node:path';
import type postgres from 'postgres';
import { z } from 'zod';
import { ensureSchema } from './migrate.ts';
import { VEG_TYPES } from './schema.ts';
import type { DishRecord, RestaurantRecord } from '../domain/types.ts';

const rawRestaurantSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  city: z.string().min(1),
  cuisine: z.string().min(1),
  description: z.string(),
  lat: z.number(),
  lng: z.number(),
  rating: z.number(),
  open_hours: z.string().min(1),
  is_open: z.boolean(),
  price_band: z.number().int().min(1).max(4),
});

const rawDishSchema = z.object({
  id: z.string().min(1),
  restaurant_id: z.string().min(1),
  name: z.string().min(1),
  veg_type: z.enum(VEG_TYPES),
  jain_friendly: z.boolean(),
  spice_level: z.number().int().min(0).max(5),
  allergens: z.array(z.string()),
  price: z.number().int().positive(),
  prep_minutes: z.number().int().positive(),
  rating: z.number(),
});

export interface LoadedDataset {
  restaurants: RestaurantRecord[];
  dishes: DishRecord[];
}

export function loadDatasetRecords(dataDir = process.env.DATA_DIR ?? 'data/twiggy_genie_v1'): LoadedDataset {
  const dir = path.resolve(dataDir);
  const rawRestaurants = JSON.parse(
    fs.readFileSync(path.join(dir, 'restaurants.json'), 'utf8'),
  ) as unknown[];
  const rawDishes = JSON.parse(fs.readFileSync(path.join(dir, 'dishes.json'), 'utf8')) as unknown[];

  const restaurants: RestaurantRecord[] = rawRestaurants.map((row) => {
    const r = rawRestaurantSchema.parse(row);
    return {
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      openHours: r.open_hours,
      isOpen: r.is_open,
      priceBand: r.price_band,
    };
  });

  const dishes: DishRecord[] = rawDishes.map((row) => {
    const d = rawDishSchema.parse(row);
    return {
      id: d.id,
      restaurantId: d.restaurant_id,
      name: d.name,
      vegType: d.veg_type,
      jainFriendly: d.jain_friendly,
      spiceLevel: d.spice_level,
      allergens: d.allergens.map((a) => a.trim().toLowerCase()),
      pricePaise: d.price * 100,
      prepMinutes: d.prep_minutes,
      rating: d.rating,
    };
  });

  return { restaurants, dishes };
}

export async function seedDatabase(
  sql: postgres.Sql,
  dataDir = process.env.DATA_DIR ?? 'data/twiggy_genie_v1',
): Promise<{ restaurants: number; dishes: number }> {
  const { restaurants, dishes } = loadDatasetRecords(dataDir);

  await sql.begin(async (tx) => {
    const q = tx as unknown as postgres.Sql;
    const restaurantRows = restaurants.map((r) => ({
      id: r.id,
      name: r.name,
      city: r.city,
      cuisine: r.cuisine,
      description: r.description,
      lat: r.lat,
      lng: r.lng,
      rating: r.rating,
      open_hours: r.openHours,
      is_open: r.isOpen,
      price_band: r.priceBand,
    }));

    await q`
      INSERT INTO restaurants ${q(restaurantRows)}
      ON CONFLICT (id) DO NOTHING
    `;

    const batchSize = 500;
    for (let i = 0; i < dishes.length; i += batchSize) {
      const batch = dishes.slice(i, i + batchSize).map((d) => ({
        id: d.id,
        restaurant_id: d.restaurantId,
        name: d.name,
        veg_type: d.vegType,
        jain_friendly: d.jainFriendly,
        spice_level: d.spiceLevel,
        allergens: d.allergens,
        price_paise: d.pricePaise,
        prep_minutes: d.prepMinutes,
        rating: d.rating,
      }));
      await q`
        INSERT INTO dishes ${q(batch)}
        ON CONFLICT (id) DO NOTHING
      `;
    }
  });

  return { restaurants: restaurants.length, dishes: dishes.length };
}

export async function seedDemoUsers(sql: postgres.Sql): Promise<void> {
  const { hashPassword } = await import('../domain/auth.ts');
  const passHash = await hashPassword('KitchenPass#2026');
  const demoUsers = [
    {
      id: 'usr_demo_veg_blr',
      email: 'demoveg@twiggy.dev',
      password_hash: passHash,
      name: 'Meera (Veg · No Peanut)',
      phone: '+919876543210',
      address_text: 'Indiranagar 100 Feet Rd, Bengaluru',
      city: 'Bengaluru',
      lat: 12.9716,
      lng: 77.5946,
      diet: 'veg',
      allergens: JSON.stringify(['peanut']),
      budget_paise: 50000,
      is_eval: false,
    },
    {
      id: 'usr_demo_jain_bom',
      email: 'demojain@twiggy.dev',
      password_hash: passHash,
      name: 'Aarav (Jain · No Dairy)',
      phone: '+919876543211',
      address_text: 'Marine Drive, Nariman Point, Mumbai',
      city: 'Mumbai',
      lat: 18.922,
      lng: 72.8258,
      diet: 'jain',
      allergens: JSON.stringify(['dairy']),
      budget_paise: 60000,
      is_eval: false,
    },
    {
      id: 'usr_demo_nonveg_del',
      email: 'demononveg@twiggy.dev',
      password_hash: passHash,
      name: 'Kabir (Non-veg · No Shellfish)',
      phone: '+919876543212',
      address_text: 'Connaught Place, New Delhi',
      city: 'Delhi',
      lat: 28.6304,
      lng: 77.2177,
      diet: 'nonveg',
      allergens: JSON.stringify(['shellfish']),
      budget_paise: 80000,
      is_eval: false,
    },
  ];

  for (const u of demoUsers) {
    await sql`
      INSERT INTO users (
        id, email, password_hash, name, phone, address_text, city, lat, lng, diet, allergens, budget_paise, is_eval
      ) VALUES (
        ${u.id}, ${u.email}, ${u.password_hash}, ${u.name}, ${u.phone}, ${u.address_text}, ${u.city},
        ${u.lat}, ${u.lng}, ${u.diet}, ${u.allergens}::jsonb, ${u.budget_paise}, ${u.is_eval}
      )
      ON CONFLICT (email) DO NOTHING
    `;
    await sql`
      INSERT INTO carts (user_id, restaurant_id, session_allergens)
      VALUES (${u.id}, NULL, '[]'::jsonb)
      ON CONFLICT (user_id) DO NOTHING
    `;
  }
}

export async function ensureBootstrapped(
  sql: postgres.Sql,
  dataDir = process.env.DATA_DIR ?? 'data/twiggy_genie_v1',
): Promise<{ restaurants: number; dishes: number }> {
  await ensureSchema(sql);
  const [{ count: rCount }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM restaurants`;
  const [{ count: dCount }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM dishes`;
  if (Number(rCount) < 120 || Number(dCount) < 3000) {
    await seedDatabase(sql, dataDir);
  }
  await seedDemoUsers(sql).catch((err) => {
    console.error('Warning: seedDemoUsers failed (non-fatal):', err);
  });
  const [{ count: finalR }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM restaurants`;
  const [{ count: finalD }] = await sql<[{ count: string }]>`SELECT COUNT(*)::text AS count FROM dishes`;
  return { restaurants: Number(finalR), dishes: Number(finalD) };
}
