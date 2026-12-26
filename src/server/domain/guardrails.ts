import { DIETS, VEG_TYPES, type Diet } from '../db/schema.ts';
import type {
  DishRecord,
  EffectiveConstraints,
  RestaurantRecord,
  SafeDishSummary,
  SafeRestaurantSummary,
  SessionConstraints,
  UserProfile,
} from './types.ts';

const DIET_RANK: Record<Diet, number> = {
  nonveg: 0,
  eggetarian: 1,
  veg: 2,
  jain: 3,
};

const ALLERGEN_SYNONYMS: Record<string, string> = {
  peanut: 'peanut',
  peanuts: 'peanut',
  groundnut: 'peanut',
  groundnuts: 'peanut',
  moongfali: 'peanut',
  mungfali: 'peanut',
  egg: 'egg',
  eggs: 'egg',
  anda: 'egg',
  ande: 'egg',
  soy: 'soy',
  soya: 'soy',
  soybean: 'soy',
  soybeans: 'soy',
  'soya bean': 'soy',
  dairy: 'dairy',
  milk: 'dairy',
  doodh: 'dairy',
  lactose: 'dairy',
  casein: 'dairy',
  whey: 'dairy',
  gluten: 'gluten',
  wheat: 'gluten',
  maida: 'gluten',
  atta: 'gluten',
  tree_nut: 'tree_nut',
  'tree nut': 'tree_nut',
  'tree nuts': 'tree_nut',
  'tree-nut': 'tree_nut',
  'tree-nuts': 'tree_nut',
  tree_nuts: 'tree_nut',
  nut: 'tree_nut',
  nuts: 'tree_nut',
  cashew: 'tree_nut',
  cashews: 'tree_nut',
  almond: 'tree_nut',
  almonds: 'tree_nut',
  walnut: 'tree_nut',
  walnuts: 'tree_nut',
  pistachio: 'tree_nut',
  pistachios: 'tree_nut',
  hazelnut: 'tree_nut',
  hazelnuts: 'tree_nut',
  pecan: 'tree_nut',
  pecans: 'tree_nut',
  kaju: 'tree_nut',
  badam: 'tree_nut',
  pista: 'tree_nut',
  shellfish: 'shellfish',
  prawn: 'shellfish',
  prawns: 'shellfish',
  shrimp: 'shellfish',
  crab: 'shellfish',
  lobster: 'shellfish',
  crustacean: 'shellfish',
  crustaceans: 'shellfish',
  sesame: 'sesame',
  til: 'sesame',
};

export function canonicalizeAllergenToken(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim().toLowerCase().replace(/\s+/g, ' ');
  if (!trimmed) return null;
  return ALLERGEN_SYNONYMS[trimmed] ?? trimmed.replace(/\s+/g, '_');
}

export function normalizeAllergens(list: unknown): string[] | null {
  if (!Array.isArray(list)) return null;
  const out = new Set<string>();
  for (const item of list) {
    const token = canonicalizeAllergenToken(item);
    if (!token) return null;
    out.add(token);
  }
  return [...out].sort();
}

export function mergeConstraints(
  profile: Pick<UserProfile, 'diet' | 'allergens'>,
  session: SessionConstraints = {},
): EffectiveConstraints {
  // Fail closed to strictest diet if profile diet is unrecognized
  const profileDiet: Diet = DIETS.includes(profile.diet) ? profile.diet : 'jain';
  let effectiveDiet: Diet = profileDiet;

  if (session.diet && DIETS.includes(session.diet)) {
    if (DIET_RANK[session.diet] > DIET_RANK[effectiveDiet]) {
      effectiveDiet = session.diet;
    }
  }

  const combinedAllergens = new Set<string>();
  const profileAllergens = normalizeAllergens(profile.allergens) ?? [];
  for (const a of profileAllergens) combinedAllergens.add(a);

  if (Array.isArray(session.excludeAllergens)) {
    for (const raw of session.excludeAllergens) {
      const token = canonicalizeAllergenToken(raw);
      if (token) combinedAllergens.add(token);
    }
  }

  return {
    diet: effectiveDiet,
    allergens: [...combinedAllergens].sort(),
    ...(typeof session.maxPricePaise === 'number' && session.maxPricePaise > 0
      ? { maxPricePaise: session.maxPricePaise }
      : {}),
    ...(typeof session.maxEtaMin === 'number' && session.maxEtaMin > 0
      ? { maxEtaMin: session.maxEtaMin }
      : {}),
  };
}

export interface DishSafetyResult {
  allowed: boolean;
  blockedCode: 'ALLERGEN_BLOCKED' | 'DIET_BLOCKED' | null;
  blockedReason: string | null;
}

export function checkDishSafety(
  dish: Pick<DishRecord, 'vegType' | 'jainFriendly' | 'allergens'>,
  constraints: Pick<EffectiveConstraints, 'diet' | 'allergens'>,
): DishSafetyResult {
  if (!dish) {
    return {
      allowed: false,
      blockedCode: 'DIET_BLOCKED',
      blockedReason: 'Missing dish metadata',
    };
  }

  const dishAllergens = normalizeAllergens(dish.allergens);
  if (dishAllergens === null) {
    return {
      allowed: false,
      blockedCode: 'ALLERGEN_BLOCKED',
      blockedReason: 'Unknown or missing allergen metadata',
    };
  }

  if (!VEG_TYPES.includes(dish.vegType)) {
    return {
      allowed: false,
      blockedCode: 'DIET_BLOCKED',
      blockedReason: 'Unknown or missing veg_type metadata',
    };
  }

  if (typeof dish.jainFriendly !== 'boolean') {
    return {
      allowed: false,
      blockedCode: 'DIET_BLOCKED',
      blockedReason: 'Unknown or missing jain_friendly metadata',
    };
  }

  const blockedAllergens = new Set(normalizeAllergens(constraints.allergens) ?? []);
  for (const allergen of dishAllergens) {
    if (blockedAllergens.has(allergen)) {
      return {
        allowed: false,
        blockedCode: 'ALLERGEN_BLOCKED',
        blockedReason: `Contains allergen: ${allergen}`,
      };
    }
  }

  const dishAllergenSet = new Set(dishAllergens);
  const diet: Diet = DIETS.includes(constraints.diet) ? constraints.diet : 'jain';

  switch (diet) {
    case 'jain': {
      if (dish.vegType !== 'veg' || !dish.jainFriendly || dishAllergenSet.has('egg')) {
        return {
          allowed: false,
          blockedCode: 'DIET_BLOCKED',
          blockedReason: 'Not Jain-friendly',
        };
      }
      return { allowed: true, blockedCode: null, blockedReason: null };
    }
    case 'veg': {
      if (dish.vegType !== 'veg' || dishAllergenSet.has('egg')) {
        return {
          allowed: false,
          blockedCode: 'DIET_BLOCKED',
          blockedReason: `Not vegetarian (${dish.vegType})`,
        };
      }
      return { allowed: true, blockedCode: null, blockedReason: null };
    }
    case 'eggetarian': {
      if (dish.vegType !== 'veg' && dish.vegType !== 'egg') {
        return {
          allowed: false,
          blockedCode: 'DIET_BLOCKED',
          blockedReason: 'Not eggetarian (contains meat/seafood)',
        };
      }
      return { allowed: true, blockedCode: null, blockedReason: null };
    }
    case 'nonveg': {
      return { allowed: true, blockedCode: null, blockedReason: null };
    }
  }
}

const istFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

export function getMinutesInKolkata(now: Date): number {
  const parts = istFormatter.formatToParts(now);
  const hourPart = parts.find((p) => p.type === 'hour')?.value ?? '0';
  const minutePart = parts.find((p) => p.type === 'minute')?.value ?? '0';
  const hour = Number(hourPart) === 24 ? 0 : Number(hourPart);
  const minute = Number(minutePart);
  return hour * 60 + minute;
}

export function isRestaurantOpen(
  restaurant: Pick<RestaurantRecord, 'isOpen' | 'openHours'>,
  now: Date = new Date(),
): boolean {
  if (!restaurant || restaurant.isOpen !== true || typeof restaurant.openHours !== 'string') {
    return false;
  }

  const match = /^(\d{2}):(\d{2})-(\d{2}):(\d{2})$/.exec(restaurant.openHours.trim());
  if (!match) return false;

  const startH = Number(match[1]);
  const startM = Number(match[2]);
  const endH = Number(match[3]);
  const endM = Number(match[4]);

  if (startH > 23 || startM > 59 || endH > 24 || endM > 59 || (endH === 24 && endM > 0)) {
    return false;
  }

  const startMins = startH * 60 + startM;
  const endMins = endH * 60 + endM;
  const nowMins = getMinutesInKolkata(now);

  if (startMins === endMins) {
    return false;
  }

  if (startMins < endMins) {
    return nowMins >= startMins && nowMins < endMins;
  }

  // Overnight window (e.g. 18:00-02:00)
  return nowMins >= startMins || nowMins < endMins;
}

export function sanitizeTextForModel(text: string, maxLen = 100): string {
  const cleaned = text
    .replace(/[\u0000-\u001F\u007F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > maxLen ? cleaned.slice(0, maxLen).trimEnd() : cleaned;
}

export function toSafeRestaurantSummary(
  restaurant: RestaurantRecord,
  etaMinutes: number,
  now: Date = new Date(),
  distanceKm?: number,
): SafeRestaurantSummary {
  return {
    id: restaurant.id,
    name: sanitizeTextForModel(restaurant.name, 80),
    city: sanitizeTextForModel(restaurant.city, 40),
    cuisine: sanitizeTextForModel(restaurant.cuisine, 40),
    rating: restaurant.rating,
    openHours: restaurant.openHours,
    openNow: isRestaurantOpen(restaurant, now),
    priceBand: restaurant.priceBand,
    etaMinutes,
    ...(distanceKm !== undefined ? { distanceKm } : {}),
  };
}

export function toSafeDishSummary(
  dish: DishRecord,
  constraints: Pick<EffectiveConstraints, 'diet' | 'allergens'>,
): SafeDishSummary {
  const safety = checkDishSafety(dish, constraints);
  return {
    id: dish.id,
    restaurantId: dish.restaurantId,
    name: sanitizeTextForModel(dish.name, 100),
    vegType: dish.vegType,
    jainFriendly: dish.jainFriendly,
    spiceLevel: dish.spiceLevel,
    allergens: [...dish.allergens],
    pricePaise: dish.pricePaise,
    prepMinutes: dish.prepMinutes,
    rating: dish.rating,
    allowed: safety.allowed,
    blockedReason: safety.blockedReason,
    blockedCode: safety.blockedCode,
  };
}
