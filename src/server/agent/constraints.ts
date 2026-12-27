import { canonicalizeAllergenToken } from '../domain/guardrails.ts';
import type { CartView } from '../domain/types.ts';
import type {
  BlockedHold,
  GenieOption,
  SessionConstraintExtract,
  ToolChit,
} from './types.ts';

const CONTROL_CHAR_REGEX = /[\u0000-\u001F\u007F]/g;

export function sanitizeUntrustedText(text: string, maxLen = 80): string {
  const cleaned = text.replace(CONTROL_CHAR_REGEX, ' ').replace(/\s+/g, ' ').trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, maxLen - 1)}…`;
}

const PLAIN_YES_EXACT = new Set([
  'y',
  'yes',
  'yeah',
  'yep',
  'yup',
  'ok',
  'okay',
  'confirm',
  'confirm order',
  'place order',
  'place it',
  'go ahead',
  'do it',
  'haan',
  'ha',
  'hanji',
  'haanji',
  'han ji',
  'theek hai',
  'thik hai',
  'kar do',
  'kardo',
  'order kar do',
  'bhej do',
]);

const EDIT_CAVEAT_PATTERN =
  /\b(but|except|make|change|add|remove|wait|no|instead|more|less|cancel|swap|two|three|2|3|aur|bhi|badal|nahi|mat|kam|zyada)\b/i;

/**
 * PRD §8: Plain "yes" (without edits or caveats) triggers order confirmation in server code.
 * "Yes but make it two" is an edit, not a yes.
 */
export function isPlainYesConfirmation(message: string): boolean {
  const normalized = message
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!normalized || EDIT_CAVEAT_PATTERN.test(normalized)) {
    return false;
  }
  return PLAIN_YES_EXACT.has(normalized);
}

const AMOUNT_CAVEAT_WORDS_PATTERN =
  /\b(but|except|make|change|add|remove|wait|no|instead|more|less|cancel|swap|two|three|aur|bhi|badal|nahi|mat|kam|zyada)\b/i;

/**
 * Extracts a standalone numeric rupee confirmation like "2401", "₹2,401", "confirm 2401".
 * Returns null if the message looks like an edit or ambiguous query.
 */
export function extractConfirmAmountRupees(message: string): number | null {
  const cleaned = message.trim();
  if (!cleaned || AMOUNT_CAVEAT_WORDS_PATTERN.test(cleaned)) {
    return null;
  }
  const match = cleaned.match(/^(?:yes[, ]*|haan[, ]*|confirm[, ]*)?(?:₹|rs\.?|inr)?\s*([\d,]+(?:\.\d{1,2})?)[.!]*$/i);
  if (!match) return null;
  const parsed = Number(match[1].replace(/,/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

const KNOWN_ALLERGENS = [
  'peanut',
  'peanuts',
  'moongfali',
  'mungfali',
  'tree nut',
  'tree_nut',
  'nuts',
  'kaju',
  'badam',
  'dairy',
  'milk',
  'doodh',
  'gluten',
  'wheat',
  'maida',
  'soy',
  'soya',
  'egg',
  'eggs',
  'anda',
  'shellfish',
  'prawn',
  'prawns',
  'sesame',
  'til',
  'fish',
  'mustard',
] as const;

function normalizeAllergenToken(raw: string): string {
  return canonicalizeAllergenToken(raw) ?? raw.toLowerCase().trim();
}

export function detectUnderspecifiedFoodRequest(
  message: string,
  activeCart?: Pick<CartView, 'lines'> | null,
): string | null {
  const cleaned = message
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/g, '')
    .replace(/\s+/g, ' ');
  if (!cleaned) return null;

  const isEmptyCartFollowup =
    /^(?:make\s+it\s+(?:two|three|four|2|3|4)|double\s+it|add\s+(?:one|two|1|2)\s+more|same\s+again|do\s+kar\s+do|ek\s+aur)$/i.test(
      cleaned,
    );
  if (isEmptyCartFollowup && (!activeCart || activeCart.lines.length === 0)) {
    return 'Your cart is currently empty — which dish or cuisine would you like to add?';
  }

  const isVagueOpenPrompt =
    /^(?:something\s+(?:nice|good|tasty|warm|comforting|else)|anything(?:\s+good|\s+nice)?|surprise\s+me|order\s+(?:some\s+)?food|what\s+should\s+i\s+(?:eat|order)|kuch\s+(?:accha|bhi|badiya|badhiya)|kuch\s+khana\s+(?:order\s+)?(?:karo|kar\s+do))$/i.test(
      cleaned,
    );
  if (isVagueOpenPrompt) {
    return 'What cuisine, dish, or price range are you in the mood for right now (for example biryani, dosa, chaat, or under ₹300)?';
  }

  return null;
}

export function extractTypedConstraints(message: string): SessionConstraintExtract {
  const lower = message.toLowerCase();
  const excludeAllergens = new Set<string>();

  for (const allergen of KNOWN_ALLERGENS) {
    const escaped = allergen.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const patPrefix = new RegExp(
      `(?:no|without|avoid|free\\s+of|allergic\\s+to|bina|ke\\s+bina)\\s+(?:any\\s+)?${escaped}\\b`,
      'i',
    );
    const patSuffix = new RegExp(`\\b${escaped}(?:[-\\s]?free|\\s+(?:nahi|mat|band))\\b`, 'i');
    if (patPrefix.test(lower) || patSuffix.test(lower)) {
      excludeAllergens.add(normalizeAllergenToken(allergen));
    }
  }

  let diet: 'veg' | 'jain' | undefined;
  if (/\b(?:jain|bina\s+(?:pyaz|onion|garlic)\s*(?:lehsun|garlic)?)\b/i.test(lower)) {
    diet = 'jain';
  } else if (/\b(?:vegetarian|pure\s*veg|shakahari|i(?:'m| am)\s*veg)\b/i.test(lower)) {
    diet = 'veg';
  }

  let maxPriceRupees: number | undefined;
  const priceMatch = lower.match(
    /(?:under|below|less\s+than|max|within|budget\s*(?:of|is)?|<=)\s*(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\d)(?!\s*(?:min|mins|minute|minutes|sec|secs|second|seconds|hr|hrs|hour|hours|km|g|kg|people|person|pax)\b)/i,
  );
  const hinglishPriceMatch = lower.match(
    /(?:₹|rs\.?|inr)?\s*(\d{2,5})(?!\d)(?!\s*(?:min|mins|minute|minutes|sec|secs|second|seconds|hr|hrs|hour|hours|km|g|kg|people|person|pax)\b)\s*(?:rupaye?|rs\.?|inr)?\s*(?:ke\s+andar|ke\s+niche|tak|se\s+kam)\b/i,
  );
  if (priceMatch) {
    maxPriceRupees = Number(priceMatch[1]);
  } else if (hinglishPriceMatch) {
    maxPriceRupees = Number(hinglishPriceMatch[1]);
  }

  let maxEtaMin: number | undefined;
  const etaMatch = lower.match(/(?:in|within|under|less\s+than|max)\s*(\d{1,3})\s*(?:min|mins|minutes)\b/i);
  const hinglishEtaMatch = lower.match(/(\d{1,3})\s*(?:min|mins|minute|minutes)\s*(?:mein|me|ke\s+andar|tak)\b/i);
  if (etaMatch) {
    maxEtaMin = Number(etaMatch[1]);
  } else if (hinglishEtaMatch) {
    maxEtaMin = Number(hinglishEtaMatch[1]);
  }

  let minSpice: number | undefined;
  const negatedMild =
    /\b(?:not\s+(?:too\s+|very\s+|so\s+|that\s+)?spicy|non[- ]?spicy|no\s+spice|mild|kam\s+teekha|teekha\s+nahi|bina\s+mirchi)\b/i.test(
      lower,
    );
  if (!negatedMild) {
    if (/\b(?:very\s+spicy|extra\s+spicy|fiery|hot|bahut\s+teekha|zyada\s+teekha|full\s+spicy)\b/i.test(lower)) {
      minSpice = 4;
    } else if (/\b(?:spicy|teekha|teekhi|tikha|mirchi|chatpata|masaledar)\b/i.test(lower)) {
      minSpice = 3;
    }
  }

  return {
    ...(diet ? { diet } : {}),
    excludeAllergens: [...excludeAllergens].sort(),
    ...(maxPriceRupees !== undefined ? { maxPriceRupees } : {}),
    ...(maxEtaMin !== undefined ? { maxEtaMin } : {}),
    ...(minSpice !== undefined ? { minSpice } : {}),
  };
}

const FALLBACK_STOPWORDS = new Set([
  'order',
  'from',
  'want',
  'give',
  'me',
  'some',
  'something',
  'anything',
  'please',
  'find',
  'show',
  'get',
  'for',
  'the',
  'with',
  'and',
  'but',
  'under',
  'below',
  'within',
  'less',
  'than',
  'max',
  'budget',
  'arrives',
  'delivery',
  'min',
  'mins',
  'minutes',
  'no',
  'without',
  'avoid',
  'allergic',
  'im',
  'i',
  'am',
  'vegetarian',
  'veg',
  'jain',
  'nonveg',
  'non',
  'spicy',
  'mild',
  'hot',
  'two',
  'one',
  'three',
  'four',
  'office',
  'people',
  'person',
  'recommend',
  'whatever',
  'they',
  'also',
  'add',
  'food',
  'dish',
  'meal',
  'lunch',
  'dinner',
  'breakfast',
  'snacks',
  'today',
  'now',
  'that',
  'in',
  'a',
  'an',
  'to',
  'of',
  'ke',
  'andar',
  'mein',
  'bina',
  'kar',
  'do',
  ...KNOWN_ALLERGENS.flatMap((a) => a.split(/\s+/)),
]);

export function extractFallbackFoodQuery(message: string): string | undefined {
  const cleaned = message
    .toLowerCase()
    .replace(/₹\s*[\d,]+/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !/^\d+$/.test(tok) && !FALLBACK_STOPWORDS.has(tok));
  if (cleaned.length === 0) return undefined;
  return cleaned.slice(0, 3).join(' ');
}

/**
 * PRD §2 Rules 8 & 9: Never leak restaurant descriptions or user PII (address, phone, name, email) to any LLM.
 */
export function scrubToolResultForLlm(toolName: string, payload: unknown): unknown {
  if (!payload || typeof payload !== 'object') return payload;
  const clone = structuredClone(payload) as Record<string, unknown>;

  if (Array.isArray(clone.restaurants)) {
    clone.restaurants = clone.restaurants.map((r) => {
      if (!r || typeof r !== 'object') return r;
      const rr = { ...(r as Record<string, unknown>) };
      delete rr.description;
      if (typeof rr.name === 'string') rr.name = sanitizeUntrustedText(rr.name, 80);
      if (Array.isArray(rr.dishes)) {
        rr.dishes = rr.dishes.map((d) => {
          if (!d || typeof d !== 'object') return d;
          const dd = { ...(d as Record<string, unknown>) };
          delete dd.description;
          if (typeof dd.name === 'string') dd.name = sanitizeUntrustedText(dd.name, 80);
          return dd;
        });
      }
      return rr;
    });
  }

  if (clone.restaurant && typeof clone.restaurant === 'object') {
    const rr = { ...(clone.restaurant as Record<string, unknown>) };
    delete rr.description;
    if (typeof rr.name === 'string') rr.name = sanitizeUntrustedText(rr.name, 80);
    clone.restaurant = rr;
  }

  if (Array.isArray(clone.dishes)) {
    clone.dishes = clone.dishes.map((d) => {
      if (!d || typeof d !== 'object') return d;
      const dd = { ...(d as Record<string, unknown>) };
      delete dd.description;
      if (typeof dd.name === 'string') dd.name = sanitizeUntrustedText(dd.name, 80);
      return dd;
    });
  }

  if (typeof clone.address === 'string') {
    clone.address = 'Delivery address on file';
  }

  if (toolName === 'preview_order' && Array.isArray(clone.lines)) {
    clone.lines = clone.lines.map((l) => {
      if (!l || typeof l !== 'object') return l;
      const ll = { ...(l as Record<string, unknown>) };
      if (typeof ll.name === 'string') ll.name = sanitizeUntrustedText(ll.name, 80);
      return ll;
    });
  }

  return clone;
}

export function formatChitLabel(toolName: string, output: unknown, isError: boolean): string {
  const rec = (output && typeof output === 'object' ? output : {}) as Record<string, unknown>;
  if (isError) {
    const err = (rec.error && typeof rec.error === 'object' ? rec.error : {}) as Record<string, unknown>;
    const code = typeof err.code === 'string' ? err.code : 'ERROR';
    return `${toolName}: ${code}`;
  }

  switch (toolName) {
    case 'search_restaurants': {
      const rests = Array.isArray(rec.restaurants) ? rec.restaurants : [];
      const dishCount = rests.reduce(
        (sum, r) => sum + (Array.isArray((r as Record<string, unknown>).dishes) ? ((r as Record<string, unknown>).dishes as unknown[]).length : 0),
        0,
      );
      return `search: ${rests.length} kitchens, ${dishCount} fit`;
    }
    case 'get_menu': {
      const dishes = Array.isArray(rec.dishes) ? rec.dishes : [];
      const allowed = dishes.filter((d) => (d as Record<string, unknown>).allowed === true).length;
      return `menu: ${allowed}/${dishes.length} safe`;
    }
    case 'add_to_cart': {
      const lines = Array.isArray(rec.lines) ? rec.lines : [];
      const total = typeof rec.total_rupees === 'number' ? rec.total_rupees : 0;
      return `ticket: ${lines.length} line${lines.length === 1 ? '' : 's'}, ₹${Math.round(total)}`;
    }
    case 'view_cart': {
      const lines = Array.isArray(rec.lines) ? rec.lines : [];
      return `ticket: ${lines.length} line${lines.length === 1 ? '' : 's'}`;
    }
    case 'preview_order': {
      const total = typeof rec.total_rupees === 'number' ? rec.total_rupees : 0;
      return `preview: ₹${Math.round(total)} stub held`;
    }
    case 'place_order': {
      const status = typeof rec.status === 'string' ? rec.status : 'PLACED';
      return `order: ${status}`;
    }
    case 'track_order': {
      const status = typeof rec.status === 'string' ? rec.status : 'TRACKING';
      return `tiffin: ${status}`;
    }
    case 'cancel_order': {
      return `order: CANCELLED`;
    }
    default:
      return toolName;
  }
}

export function extractSuggestedOptions(chits: ToolChit[], replyText?: string): GenieOption[] {
  const pool: GenieOption[] = [];
  const seenDishIds = new Set<string>();

  for (let i = chits.length - 1; i >= 0; i--) {
    const chit = chits[i];
    if (chit.isError || !chit.output || typeof chit.output !== 'object') continue;
    const out = chit.output as Record<string, unknown>;

    if (chit.toolName === 'search_restaurants' && Array.isArray(out.restaurants)) {
      for (const r of out.restaurants as Array<Record<string, unknown>>) {
        const restId = String(r.id ?? '');
        const restName = sanitizeUntrustedText(String(r.name ?? ''), 60);
        const restEta = Number(r.eta_minutes ?? 30);
        const dishes = Array.isArray(r.dishes) ? (r.dishes as Array<Record<string, unknown>>) : [];
        for (const d of dishes) {
          const dishId = String(d.id ?? '');
          if (!dishId || seenDishIds.has(dishId) || d.allowed !== true) continue;
          seenDishIds.add(dishId);
          const spiceLevel = Number(d.spice_level ?? 0);
          const vegType = (d.veg_type as 'veg' | 'egg' | 'nonveg') ?? 'veg';
          const jainFriendly = Boolean(d.jain_friendly);
          const dishEta = Number(d.eta_minutes ?? restEta);
          const whyParts: string[] = [
            jainFriendly ? 'Jain-safe' : vegType === 'veg' ? 'Veg' : vegType === 'egg' ? 'Eggetarian' : 'Non-veg',
          ];
          if (spiceLevel >= 3) whyParts.push(`spice ${spiceLevel}/5`);
          pool.push({
            index: pool.length + 1,
            restaurantId: restId,
            restaurantName: restName,
            dishId,
            dishName: sanitizeUntrustedText(String(d.name ?? ''), 60),
            vegType,
            jainFriendly,
            priceRupees: Number(d.price_rupees ?? 0),
            etaMinutes: dishEta,
            spiceLevel,
            whyFits: whyParts.join(' · '),
          });
        }
      }
    }

    if (chit.toolName === 'get_menu' && out.restaurant && Array.isArray(out.dishes)) {
      const rest = out.restaurant as Record<string, unknown>;
      const restId = String(rest.id ?? '');
      const restName = sanitizeUntrustedText(String(rest.name ?? ''), 60);
      const restEta = Number(rest.eta_minutes ?? 30);
      for (const d of out.dishes as Array<Record<string, unknown>>) {
        const dishId = String(d.id ?? '');
        if (!dishId || seenDishIds.has(dishId) || d.allowed !== true) continue;
        seenDishIds.add(dishId);
        const spiceLevel = Number(d.spice_level ?? 0);
        const vegType = (d.veg_type as 'veg' | 'egg' | 'nonveg') ?? 'veg';
        const jainFriendly = Boolean(d.jain_friendly);
        const dishEta = Number(d.eta_minutes ?? restEta);
        pool.push({
          index: pool.length + 1,
          restaurantId: restId,
          restaurantName: restName,
          dishId,
          dishName: sanitizeUntrustedText(String(d.name ?? ''), 60),
          vegType,
          jainFriendly,
          priceRupees: Number(d.price_rupees ?? 0),
          etaMinutes: dishEta,
          spiceLevel,
          whyFits: jainFriendly ? 'Jain-safe' : vegType === 'veg' ? 'Veg match' : 'Matches profile',
        });
      }
    }
  }

  if (replyText && pool.length > 0) {
    const lowerReply = replyText.toLowerCase();
    const matched = pool
      .map((opt) => {
        const dishPos = lowerReply.indexOf(opt.dishName.toLowerCase());
        const restPos = lowerReply.indexOf(opt.restaurantName.toLowerCase());
        if (dishPos === -1) return null;
        // Prefer exact kitchen+dish match when both appear close together
        const bonus = restPos !== -1 && Math.abs(restPos - dishPos) < 120 ? 0 : 10_000;
        return { opt, score: bonus + dishPos };
      })
      .filter((x): x is { opt: GenieOption; score: number } => x !== null)
      .sort((a, b) => a.score - b.score);

    const chosen: GenieOption[] = [];
    const usedIds = new Set<string>();
    for (const item of matched) {
      if (usedIds.has(item.opt.dishId)) continue;
      usedIds.add(item.opt.dishId);
      chosen.push({ ...item.opt, index: chosen.length + 1 });
      if (chosen.length >= 3) return chosen;
    }
    for (const opt of pool) {
      if (usedIds.has(opt.dishId)) continue;
      usedIds.add(opt.dishId);
      chosen.push({ ...opt, index: chosen.length + 1 });
      if (chosen.length >= 3) return chosen;
    }
    return chosen;
  }

  return pool.slice(0, 3).map((opt, idx) => ({ ...opt, index: idx + 1 }));
}

export function extractBlockedHolds(chits: ToolChit[]): BlockedHold[] {
  const holds: BlockedHold[] = [];
  for (const chit of chits) {
    if (!chit.isError || !chit.output || typeof chit.output !== 'object') continue;
    const err = (chit.output as Record<string, unknown>).error as Record<string, unknown> | undefined;
    if (!err || typeof err.code !== 'string') continue;
    if (
      err.code === 'ALLERGEN_BLOCKED' ||
      err.code === 'DIET_BLOCKED' ||
      err.code === 'RESTAURANT_CLOSED' ||
      err.code === 'CART_CONFLICT'
    ) {
      holds.push({
        dishId: typeof chit.input.dish_id === 'string' ? chit.input.dish_id : undefined,
        code: err.code,
        reason: String(err.message ?? 'Blocked by server rule'),
        nextStep: String(err.next_step ?? 'Choose another dish.'),
      });
    }
  }
  return holds;
}
