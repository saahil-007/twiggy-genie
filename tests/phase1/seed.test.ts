import { describe, expect, it } from 'vitest';
import { loadDatasetRecords } from '../../src/server/db/seed.ts';

describe('Phase 1 dataset seeder loader', () => {
  it('loads 120 restaurants and 3000 dishes with integer paise prices and valid ranges', () => {
    const { restaurants, dishes } = loadDatasetRecords();
    expect(restaurants).toHaveLength(120);
    expect(dishes).toHaveLength(3000);

    expect(restaurants[0].id).toBe('R001');
    expect(dishes[0].id).toBe('D0001');
    // D0001 is 343 rupees -> 34300 paise
    expect(dishes[0].pricePaise).toBe(34300);

    for (const d of dishes) {
      expect(Number.isInteger(d.pricePaise)).toBe(true);
      expect(d.pricePaise % 100).toBe(0);
      expect(d.spiceLevel).toBeGreaterThanOrEqual(0);
      expect(d.spiceLevel).toBeLessThanOrEqual(5);
    }

    for (const r of restaurants) {
      expect(r.priceBand).toBeGreaterThanOrEqual(1);
      expect(r.priceBand).toBeLessThanOrEqual(4);
    }
  });
});
