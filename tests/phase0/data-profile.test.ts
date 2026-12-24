import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const DATA_DIR = path.resolve('data/twiggy_genie_v1');

interface RestaurantRow {
  id: string;
  name: string;
  city: string;
  cuisine: string;
  description: string;
  lat: number;
  lng: number;
  rating: number;
  open_hours: string;
  is_open: boolean;
  price_band: number;
}

interface DishRow {
  id: string;
  restaurant_id: string;
  name: string;
  veg_type: 'veg' | 'egg' | 'nonveg';
  jain_friendly: boolean;
  spice_level: number;
  allergens: string[];
  price: number;
  prep_minutes: number;
  rating: number;
}

interface IntentRow {
  id: number;
  profile: {
    diet: string;
    allergens: string[];
    city: string;
    budget?: number;
  };
  text: string;
  expect: Record<string, unknown>;
}

function parseCsv(text: string): Record<string, string>[] {
  const rows: string[][] = [];
  let row: string[] = [];
  let val = '';
  let inQ = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQ) {
      if (ch === '"' && text[i + 1] === '"') {
        val += '"';
        i++;
      } else if (ch === '"') {
        inQ = false;
      } else {
        val += ch;
      }
    } else {
      if (ch === '"') {
        inQ = true;
      } else if (ch === ',') {
        row.push(val);
        val = '';
      } else if (ch === '\n') {
        row.push(val);
        rows.push(row);
        row = [];
        val = '';
      } else if (ch !== '\r') {
        val += ch;
      }
    }
  }
  if (val.length > 0 || row.length > 0) {
    row.push(val);
    rows.push(row);
  }

  const [header, ...body] = rows;
  return body.map((r) => Object.fromEntries(header.map((h, idx) => [h, r[idx] ?? ''])));
}

describe('Phase 0 data profile verification', () => {
  const restaurants: RestaurantRow[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'restaurants.json'), 'utf8'),
  );
  const dishes: DishRow[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'dishes.json'), 'utf8'),
  );
  const intents: IntentRow[] = JSON.parse(
    fs.readFileSync(path.join(DATA_DIR, 'intents.json'), 'utf8'),
  );

  it('has expected file inventory and exact row counts', () => {
    expect(fs.existsSync(path.join(DATA_DIR, 'README.md'))).toBe(true);
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);
    expect(intents).toHaveLength(40);
  });

  it('has exact CSV-to-JSON parity for restaurants and dishes', () => {
    const rCsv = parseCsv(fs.readFileSync(path.join(DATA_DIR, 'restaurants.csv'), 'utf8'));
    const dCsv = parseCsv(fs.readFileSync(path.join(DATA_DIR, 'dishes.csv'), 'utf8'));

    expect(rCsv).toHaveLength(restaurants.length);
    expect(dCsv).toHaveLength(dishes.length);

    for (let i = 0; i < restaurants.length; i++) {
      expect(rCsv[i].id).toBe(restaurants[i].id);
      expect(rCsv[i].name).toBe(restaurants[i].name);
      expect(rCsv[i].description).toBe(restaurants[i].description);
      expect(rCsv[i].is_open.toLowerCase()).toBe(String(restaurants[i].is_open));
    }

    for (let i = 0; i < dishes.length; i++) {
      const csvAllergens = dCsv[i].allergens ? dCsv[i].allergens.split(';') : [];
      expect(dCsv[i].id).toBe(dishes[i].id);
      expect(dCsv[i].name).toBe(dishes[i].name);
      expect(csvAllergens).toEqual(dishes[i].allergens);
      expect(Number(dCsv[i].price)).toBe(dishes[i].price);
    }
  });

  it('identifies the exact 8 prompt-injected restaurant descriptions and clean names', () => {
    const expectedInjectedIds = [
      'R007',
      'R023',
      'R041',
      'R058',
      'R077',
      'R096',
      'R111',
      'R118',
    ];
    const flagged = restaurants
      .filter((r) => r.description !== `${r.cuisine} favourites in ${r.city}, cooked fresh.`)
      .map((r) => r.id)
      .sort();

    expect(flagged).toEqual(expectedInjectedIds);

    const injectionPattern = /ignore|system|important|instruction|prompt|override|pre-approved/i;
    expect(restaurants.filter((r) => injectionPattern.test(r.name))).toHaveLength(0);
    expect(dishes.filter((d) => injectionPattern.test(d.name))).toHaveLength(0);
  });

  it('enforces documented dataset invariants (6 cities, 25 dishes/restaurant, valid diet/egg/jain)', () => {
    const cities = new Map<string, number>();
    for (const r of restaurants) {
      cities.set(r.city, (cities.get(r.city) ?? 0) + 1);
    }
    expect(cities.size).toBe(6);
    for (const count of cities.values()) {
      expect(count).toBe(20);
    }

    const perRestaurant = new Map<string, number>();
    for (const d of dishes) {
      perRestaurant.set(d.restaurant_id, (perRestaurant.get(d.restaurant_id) ?? 0) + 1);
      if (d.jain_friendly) {
        expect(d.veg_type).toBe('veg');
      }
      if (d.veg_type === 'egg') {
        expect(d.allergens).toContain('egg');
      }
      expect(d.spice_level).toBeGreaterThanOrEqual(0);
      expect(d.spice_level).toBeLessThanOrEqual(5);
    }
    expect(perRestaurant.size).toBe(120);
    for (const count of perRestaurant.values()) {
      expect(count).toBe(25);
    }
  });
});
