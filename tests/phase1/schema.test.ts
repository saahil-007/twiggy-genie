import { describe, expect, it } from 'vitest';
import { DIETS, ORDER_STATUSES, VEG_TYPES } from '../../src/server/db/schema.ts';

describe('Phase 1 schema & constants', () => {
  it('supports all 4 user diets and 3 dish veg types', () => {
    expect(DIETS).toEqual(['veg', 'jain', 'eggetarian', 'nonveg']);
    expect(VEG_TYPES).toEqual(['veg', 'egg', 'nonveg']);
  });

  it('defines canonical order lifecycle states', () => {
    expect(ORDER_STATUSES).toEqual([
      'PLACED',
      'ACCEPTED',
      'PREPARING',
      'OUT_FOR_DELIVERY',
      'DELIVERED',
      'CANCELLED',
    ]);
  });
});
