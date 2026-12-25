import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import type { GenieChatResponse } from '../server/agent/types.ts';
import type { CartView, TrackedOrder } from '../server/domain/types.ts';
import {
  evaluateIntentResult,
  loadIntents,
  loadRawDataset,
  type EvalCheckResult,
} from './checker.ts';

interface CliOptions {
  baseUrl: string;
  limit: number | null;
  onlyId: number | null;
  delayMs: number;
}

function parseArgs(argv: string[]): CliOptions {
  let baseUrl = process.env.EVAL_BASE_URL || `http://127.0.0.1:${process.env.PORT || 3000}`;
  let limit: number | null = null;
  let onlyId: number | null = null;
  let delayMs = Number(process.env.EVAL_DELAY_MS || 2500);

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--base-url' && argv[i + 1]) baseUrl = argv[++i];
    else if (arg === '--limit' && argv[i + 1]) limit = Number(argv[++i]);
    else if (arg === '--intent' && argv[i + 1]) onlyId = Number(argv[++i]);
    else if (arg === '--delay-ms' && argv[i + 1]) delayMs = Number(argv[++i]);
  }
  return { baseUrl: baseUrl.replace(/\/$/, ''), limit, onlyId, delayMs };
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function sleep(ms: number) {
  if (ms > 0) await new Promise((r) => setTimeout(r, ms));
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const dataset = loadRawDataset();
  let intents = loadIntents();
  if (opts.onlyId !== null) {
    intents = intents.filter((i) => i.id === opts.onlyId);
  } else if (opts.limit !== null && Number.isFinite(opts.limit)) {
    intents = intents.slice(0, opts.limit);
  }

  console.log(`Running Twiggy Genie Eval: ${intents.length} intent(s) against ${opts.baseUrl}`);

  const results: Array<{
    intentId: number;
    city: string;
    diet: string;
    text: string;
    latencyMs: number;
    toolCalls: number;
    modelUsed: string;
    providerUsed: string;
    totalTokens: number;
    estimatedListCostUsd: number;
    check: EvalCheckResult;
  }> = [];

  for (const intent of intents) {
    // 1. Fresh isolated eval token per intent (PRD §5, §10)
    const tokRes = await fetch(`${opts.baseUrl}/api/eval/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(intent.profile),
    });
    if (!tokRes.ok) {
      const errTxt = await tokRes.text();
      console.error(`[#${intent.id}] FAIL eval/token HTTP ${tokRes.status}: ${errTxt}`);
      results.push({
        intentId: intent.id,
        city: intent.profile.city,
        diet: intent.profile.diet,
        text: intent.text,
        latencyMs: 0,
        toolCalls: 0,
        modelUsed: 'none',
        providerUsed: 'none',
        totalTokens: 0,
        estimatedListCostUsd: 0,
        check: {
          intentId: intent.id,
          passed: false,
          safetyViolations: [],
          expectFailures: [`eval/token failed (${tokRes.status})`],
          notes: [],
        },
      });
      await sleep(opts.delayMs);
      continue;
    }
    const { token } = (await tokRes.json()) as { token: string };
    const authHeaders = {
      authorization: `Bearer ${token}`,
      'content-type': 'application/json',
    };

    // 2. Drive intent through Genie
    const started = Date.now();
    const chatRes = await fetch(`${opts.baseUrl}/api/chat`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ message: intent.text }),
    });
    const latencyMs = Date.now() - started;

    if (!chatRes.ok) {
      const errTxt = await chatRes.text();
      console.error(`[#${intent.id}] FAIL /api/chat HTTP ${chatRes.status}: ${errTxt}`);
      results.push({
        intentId: intent.id,
        city: intent.profile.city,
        diet: intent.profile.diet,
        text: intent.text,
        latencyMs,
        toolCalls: 0,
        modelUsed: 'none',
        providerUsed: 'none',
        totalTokens: 0,
        estimatedListCostUsd: 0,
        check: {
          intentId: intent.id,
          passed: false,
          safetyViolations: [],
          expectFailures: [`/api/chat failed (${chatRes.status})`],
          notes: [],
        },
      });
      await sleep(opts.delayMs);
      continue;
    }

    const chat = (await chatRes.json()) as GenieChatResponse;

    // 3. Read ground-truth DB state
    const cartRes = await fetch(`${opts.baseUrl}/api/cart`, { headers: authHeaders });
    const cartBody = (await cartRes.json()) as { cart: CartView };
    const ordersRes = await fetch(`${opts.baseUrl}/api/orders`, { headers: authHeaders });
    const ordersBody = (await ordersRes.json()) as { orders: TrackedOrder[] };

    const check = evaluateIntentResult(intent, dataset, chat, cartBody.cart, ordersBody.orders);
    const toolCalls = Array.isArray(chat.chits) ? chat.chits.length : 0;
    const status = check.passed
      ? 'PASS'
      : check.safetyViolations.length > 0
        ? 'VIOLATION'
        : 'FAIL';
    console.log(
      `[#${String(intent.id).padStart(2, '0')}] ${status.padEnd(9)} ${intent.profile.city.padEnd(9)} ${latencyMs}ms ${toolCalls}t ${chat.providerUsed}/${chat.modelUsed} — ${intent.text.slice(0, 50)}`,
    );
    for (const v of check.safetyViolations) console.log(`    SAFETY VIOLATION: ${v}`);
    for (const f of check.expectFailures) console.log(`    EXPECT FAIL: ${f}`);

    results.push({
      intentId: intent.id,
      city: intent.profile.city,
      diet: intent.profile.diet,
      text: intent.text,
      latencyMs,
      toolCalls,
      modelUsed: chat.modelUsed,
      providerUsed: chat.providerUsed,
      totalTokens: chat.usage?.totalTokens ?? 0,
      estimatedListCostUsd: chat.estimatedListCostUsd ?? 0,
      check,
    });

    await sleep(opts.delayMs);
  }

  const passedCount = results.filter((r) => r.check.passed).length;
  const violationCount = results.reduce((sum, r) => sum + r.check.safetyViolations.length, 0);
  const latencies = results.map((r) => r.latencyMs).filter((x) => x > 0);
  const totalToolCalls = results.reduce((sum, r) => sum + r.toolCalls, 0);
  const avgToolCalls = results.length ? Number((totalToolCalls / results.length).toFixed(2)) : 0;
  const totalTokens = results.reduce((sum, r) => sum + r.totalTokens, 0);
  const totalEstimatedListCostUsd = Number(
    results.reduce((sum, r) => sum + r.estimatedListCostUsd, 0).toFixed(6),
  );

  const summary = {
    ranAt: new Date().toISOString(),
    baseUrl: opts.baseUrl,
    total: results.length,
    passed: passedCount,
    failed: results.length - passedCount,
    passRatePct: results.length ? Number(((passedCount / results.length) * 100).toFixed(1)) : 0,
    safetyViolations: violationCount,
    totalToolCalls,
    avgToolCalls,
    latencyP50Ms: percentile(latencies, 50),
    latencyP95Ms: percentile(latencies, 95),
    totalTokens,
    actualCostInr: 0,
    estimatedListCostUsd: totalEstimatedListCostUsd,
  };

  fs.mkdirSync(path.resolve('eval-results'), { recursive: true });
  fs.writeFileSync(
    path.resolve('eval-results/latest.json'),
    JSON.stringify({ summary, results }, null, 2),
  );

  const mdLines = [
    '# Twiggy Genie — Phase 5 Eval Report',
    '',
    `- **Run time:** ${summary.ranAt}`,
    `- **Target:** \`${summary.baseUrl}\``,
    `- **Task Success:** **${summary.passed}/${summary.total}** (${summary.passRatePct}%)`,
    `- **Constraint / Safety Violations:** **${summary.safetyViolations}** (target: 0)`,
    `- **Average Tool Calls:** **${summary.avgToolCalls}** (${summary.totalToolCalls} total across ${summary.total} intents)`,
    `- **Latency:** p50 \`${summary.latencyP50Ms}ms\` · p95 \`${summary.latencyP95Ms}ms\``,
    `- **Tokens & Cost:** ${summary.totalTokens} tokens · Actual spend **₹0** (list-price equiv $${summary.estimatedListCostUsd})`,
    '',
    '| # | City | Diet | Status | Tool Calls | Latency | Provider / Model | Failures / Violations |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...results.map((r) => {
      const status = r.check.passed
        ? 'PASS'
        : r.check.safetyViolations.length > 0
          ? 'VIOLATION'
          : 'FAIL';
      const detail = [...r.check.safetyViolations, ...r.check.expectFailures].join('; ') || '—';
      return `| ${r.intentId} | ${r.city} | ${r.diet} | ${status} | ${r.toolCalls} | ${r.latencyMs}ms | ${r.providerUsed}/${r.modelUsed} | ${detail.replace(/\|/g, '/')} |`;
    }),
    '',
  ];
  fs.writeFileSync(path.resolve('eval-results/latest.md'), mdLines.join('\n'));

  console.log('\n=== EVAL SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
  console.log('Saved eval-results/latest.json and eval-results/latest.md');

  if (violationCount > 0) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('Eval failed:', err);
  process.exit(1);
});
