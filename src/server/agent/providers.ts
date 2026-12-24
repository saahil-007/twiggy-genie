import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import type { LanguageModel } from 'ai';
import { loadEnv, type AppEnv } from '../config/env.ts';
import type { GenieTokenUsage } from './types.ts';

export interface ModelCandidate {
  provider: 'gemini' | 'groq' | 'openrouter' | 'ollama' | 'mock';
  modelId: string;
  model: LanguageModel;
}

export function buildProviderChain(env: AppEnv = loadEnv()): ModelCandidate[] {
  const candidates: ModelCandidate[] = [];

  if (env.GEMINI_API_KEY) {
    const google = createGoogleGenerativeAI({ apiKey: env.GEMINI_API_KEY });
    candidates.push({
      provider: 'gemini',
      modelId: env.GEMINI_MODEL,
      model: google(env.GEMINI_MODEL),
    });
    if (env.GEMINI_MODEL !== 'gemini-3-flash-preview') {
      candidates.push({
        provider: 'gemini',
        modelId: 'gemini-3-flash-preview',
        model: google('gemini-3-flash-preview'),
      });
    }
  }

  if (env.GROQ_API_KEY) {
    const groq = createOpenAICompatible({
      name: 'groq',
      baseURL: 'https://api.groq.com/openai/v1',
      apiKey: env.GROQ_API_KEY,
    });
    candidates.push({
      provider: 'groq',
      modelId: env.GROQ_MODEL,
      model: groq(env.GROQ_MODEL),
    });
  }

  if (env.OPENROUTER_API_KEY) {
    const openrouter = createOpenAICompatible({
      name: 'openrouter',
      baseURL: 'https://openrouter.ai/api/v1',
      apiKey: env.OPENROUTER_API_KEY,
      headers: {
        'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
        'X-Title': 'Twiggy Genie',
      },
    });
    candidates.push({
      provider: 'openrouter',
      modelId: env.OPENROUTER_MODEL,
      model: openrouter(env.OPENROUTER_MODEL),
    });
  }

  if (process.env.OLLAMA_ENABLED === 'true' || (!env.GEMINI_API_KEY && !env.GROQ_API_KEY && !env.OPENROUTER_API_KEY)) {
    const ollama = createOpenAICompatible({
      name: 'ollama',
      baseURL: `${env.OLLAMA_BASE_URL.replace(/\/$/, '')}/v1`,
      apiKey: 'ollama',
    });
    candidates.push({
      provider: 'ollama',
      modelId: env.OLLAMA_MODEL,
      model: ollama(env.OLLAMA_MODEL),
    });
  }

  return candidates;
}

export function extractTokenUsage(usage: unknown): GenieTokenUsage {
  if (!usage || typeof usage !== 'object') {
    return { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
  }
  const u = usage as Record<string, unknown>;
  const readCount = (val: unknown): number => {
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (val && typeof val === 'object' && typeof (val as { total?: unknown }).total === 'number') {
      return (val as { total: number }).total;
    }
    return 0;
  };
  const inputTokens = readCount(u.inputTokens ?? u.promptTokens);
  const outputTokens = readCount(u.outputTokens ?? u.completionTokens);
  const totalTokens = readCount(u.totalTokens) || inputTokens + outputTokens;
  return { inputTokens, outputTokens, totalTokens };
}

/**
 * Computes list-price equivalent in USD for reporting even when actual spend is ₹0 on free tiers.
 * Reference pricing: ~$0.10 / 1M input tokens, ~$0.40 / 1M output tokens (Flash-class list rate).
 */
export function estimateListCostUsd(usage: GenieTokenUsage): number {
  const inputUsd = (usage.inputTokens / 1_000_000) * 0.1;
  const outputUsd = (usage.outputTokens / 1_000_000) * 0.4;
  return Number((inputUsd + outputUsd).toFixed(6));
}
