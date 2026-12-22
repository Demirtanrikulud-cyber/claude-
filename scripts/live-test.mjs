// Makes 3 real Claude requests: curate a day, swap a meal, and a chat edit. Costs a few pence at most.
import { MODEL, apiKey } from '../config.js';
import { callClaude } from '../lib/claude.js';
import { runAI } from '../lib/ai.js';
import { FOOD } from '../public/shared/foods.js';
import * as E from '../public/shared/engine.js';

if (!apiKey()) { console.error('No API key found. Add ANTHROPIC_API_KEY to .env first (see README).'); process.exit(1); }
let used = 0; let failed = 0;
const call = async (x) => { const t = Date.now(); const r = await callClaude(x); used++; console.log(`  request ${used}: ${((Date.now() - t) / 1000).toFixed(1)}s, ${r.usage.input_tokens + (r.usage.cache_creation_input_tokens ?? 0) + (r.usage.cache_read_input_tokens ?? 0)} tokens in, ${r.usage.output_tokens} out`); return r; };
const settings = E.cleanSettings();
async function run(label, body, check) {
  console.log(`\n${label}`);
  const r = await runAI({ settings, recent: [], ...body }, call);
  for (const l of r.log ?? []) if (l.errors.length) console.log(`  attempt ${l.attempt + 1} sent back: ${l.errors.join(' ')}`);
  const problems = [];
  if (!r.ok) problems.push(...r.reasons);
  else {
    const t = E.dayTotals(r.plan); const banned = E.excludedFoods(settings);
    if (Math.abs(t.kcal - settings.target) / settings.target > 0.01) problems.push(`total is ${t.kcal}`);
    if (r.plan.meals.some((m) => m.items.some((i) => banned.has(i.id)))) problems.push('contains an excluded food');
    if (r.notices.length) problems.push(...r.notices);
    if (check && !check(r)) problems.push('didn\'t do what was asked');
    for (const m of r.plan.meals) console.log(`  ${m.time} ${m.name} [${m.source}]: ${Math.round(E.totals(m.items).kcal)} kcal, ${Math.round(E.totals(m.items).protein)}g protein\n    ${m.items.map((i) => `${E.amount(i)} ${E.shortName(FOOD[i.id])}`).join(', ')}`);
    console.log(`  Day: ${Math.round(t.kcal)} kcal, ${Math.round(t.protein)}g protein${r.reply ? `\n  Reply: ${r.reply}` : ''}`);
  }
  console.log(problems.length ? `  FAIL: ${problems.join('; ')}` : '  PASS'); failed += problems.length ? 1 : 0;
  return r;
}
console.log(`Live test with ${MODEL}`);
const a = await run('1. Curate my day', { mode: 'curate' }, (r) => r.plan.meals.every((m) => m.source === 'ai'));
if (!a.ok) process.exit(1);
await run('2. Swap dinner', { mode: 'swap', slot: 1, plan: a.plan }, (r) => r.plan.meals[0].name === a.plan.meals[0].name && r.plan.meals[1].name !== a.plan.meals[1].name);
await run('3. Chat: "make lunch bigger"', { mode: 'chat', plan: a.plan, message: 'make lunch bigger' }, (r) => E.totals(r.plan.meals[0].items).kcal > 1030);
console.log(`\n${3 - failed}/3 passed, ${used} requests made.`); process.exit(failed ? 1 : 0);
