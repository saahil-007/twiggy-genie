import type { Diet } from '../db/schema.ts';
import { CITY_CENTERS } from './eta.ts';
import { getMinutesInKolkata } from './guardrails.ts';
import type { ContextualSuggestionResponse } from './types.ts';

export type MealSlot = ContextualSuggestionResponse['mealSlot'];
export type WeatherInfo = ContextualSuggestionResponse['weather'];

interface CachedWeather {
  weather: WeatherInfo;
  fetchedAtMs: number;
}

const WEATHER_TTL_MS = 30 * 60 * 1000;
const weatherCache = new Map<string, CachedWeather>();

const istClockFormatter = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
});

export function getMealSlotInIst(now: Date): { mealSlot: MealSlot; istTimeLabel: string } {
  const mins = getMinutesInKolkata(now);
  const istTimeLabel = `${istClockFormatter.format(now)} IST`;
  if (mins >= 6 * 60 && mins < 11 * 60) {
    return { mealSlot: 'Breakfast', istTimeLabel };
  }
  if (mins >= 11 * 60 && mins < 15 * 60 + 30) {
    return { mealSlot: 'Lunch', istTimeLabel };
  }
  if (mins >= 15 * 60 + 30 && mins < 18 * 60 + 30) {
    return { mealSlot: 'Evening snacks', istTimeLabel };
  }
  if (mins >= 18 * 60 + 30 && mins < 23 * 60) {
    return { mealSlot: 'Dinner', istTimeLabel };
  }
  return { mealSlot: 'Late-night', istTimeLabel };
}

function classifyWmoWeather(code: number | null, tempC: number | null): WeatherInfo {
  const roundedTemp = typeof tempC === 'number' && Number.isFinite(tempC) ? Math.round(tempC) : null;
  if (code !== null && ((code >= 51 && code <= 67) || (code >= 80 && code <= 99))) {
    return {
      condition: 'rainy',
      tempC: roundedTemp,
      summary: roundedTemp !== null ? `Rainy · ${roundedTemp}°C` : 'Rainy outside',
    };
  }
  if (roundedTemp !== null && roundedTemp >= 33) {
    return {
      condition: 'hot',
      tempC: roundedTemp,
      summary: `Warm & sunny · ${roundedTemp}°C`,
    };
  }
  if (roundedTemp !== null && roundedTemp <= 19) {
    return {
      condition: 'cool',
      tempC: roundedTemp,
      summary: `Cool breeze · ${roundedTemp}°C`,
    };
  }
  return {
    condition: 'pleasant',
    tempC: roundedTemp,
    summary: roundedTemp !== null ? `Pleasant · ${roundedTemp}°C` : 'Pleasant weather',
  };
}

export async function getCityWeather(
  city: string,
  opts: { now?: Date; fetchImpl?: typeof fetch; disableNetwork?: boolean } = {},
): Promise<WeatherInfo> {
  const nowMs = (opts.now ?? new Date()).getTime();
  const key = city.trim().toLowerCase();
  const cached = weatherCache.get(key);
  if (cached && nowMs - cached.fetchedAtMs < WEATHER_TTL_MS) {
    return cached.weather;
  }

  if (opts.disableNetwork || process.env.VITEST === 'true' || process.env.NODE_ENV === 'test') {
    if (!opts.fetchImpl) {
      return { condition: 'pleasant', tempC: null, summary: 'Pleasant weather' };
    }
  }

  const center = CITY_CENTERS[city] ?? CITY_CENTERS.Bengaluru;
  const fetcher = opts.fetchImpl ?? fetch;

  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${center.lat}&longitude=${center.lng}&current=temperature_2m,weather_code`;
    const res = await fetcher(url, {
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const json = (await res.json()) as {
      current?: { temperature_2m?: number; weather_code?: number };
    };
    const weather = classifyWmoWeather(
      typeof json.current?.weather_code === 'number' ? json.current.weather_code : null,
      typeof json.current?.temperature_2m === 'number' ? json.current.temperature_2m : null,
    );
    if (weatherCache.size > 24) {
      weatherCache.clear();
    }
    weatherCache.set(key, { weather, fetchedAtMs: nowMs });
    return weather;
  } catch {
    return { condition: 'pleasant', tempC: null, summary: 'Pleasant weather' };
  }
}

export function buildContextualPrompts(input: {
  mealSlot: MealSlot;
  weather: WeatherInfo;
  diet: Diet;
  allergens: string[];
  city: string;
}): string[] {
  const prompts: string[] = [];
  const allergenSuffix = input.allergens.length > 0 ? `, no ${input.allergens[0]}` : '';
  const dietWord = input.diet === 'jain' ? 'jain ' : input.diet === 'veg' ? 'veg ' : '';

  if (input.mealSlot === 'Breakfast') {
    prompts.push(`Hot ${dietWord}idli or masala dosa under ₹250${allergenSuffix}`);
  } else if (input.mealSlot === 'Lunch') {
    prompts.push(`Quick ${dietWord}lunch under ₹300 in 30 mins${allergenSuffix}`);
  } else if (input.mealSlot === 'Evening snacks') {
    prompts.push(`Crispy ${dietWord}evening snacks under ₹250${allergenSuffix}`);
  } else if (input.mealSlot === 'Dinner') {
    prompts.push(`Spicy ${dietWord}dinner under ₹350${allergenSuffix}`);
  } else {
    prompts.push(`Show open late-night kitchens near me in ${input.city}`);
  }

  if (input.weather.condition === 'rainy') {
    prompts.push(`Garama-garam soup or spicy ${dietWord}comfort bowl for rain under ₹300`);
  } else if (input.weather.condition === 'hot') {
    prompts.push(`Light & refreshing ${dietWord}meal under ₹300${allergenSuffix}`);
  } else if (input.weather.condition === 'cool') {
    prompts.push(`Warm spiced ${dietWord}biryani or curry under ₹350`);
  } else {
    prompts.push(`Top rated ${dietWord}kitchens under ₹300${allergenSuffix}`);
  }

  prompts.push(
    input.diet === 'jain'
      ? 'Show strictly Jain dishes open now'
      : `Kuch teekha ${dietWord}300 ke andar${allergenSuffix ? ` bina ${input.allergens[0]}` : ''}`,
  );
  prompts.push('Show open kitchens near me');

  return prompts.slice(0, 4);
}
