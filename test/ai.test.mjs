import test from 'node:test';
import assert from 'node:assert/strict';
import { FOOD } from '../public/shared/foods.js';
import * as E from '../public/shared/engine.js';
import { runAI, foodTable, SYSTEM } from '../lib/ai.js';
import { AIUnavailable, BadReply } from '../lib/claude.js';
import { createServer } from '../server.js';

const I = (o) => Object.entries(o).map(([id, grams]) => ({ id, grams }));
const lunch = () => ({ slot: 0, name: 'Chilli jam beef rice', minutes: 25, why: 'You love both.', ingredients: I({ beef_mince_10: 200, white_rice: 90, chilli_jam: 30, broccoli: 120, vegetable_oil: 10 }), steps: ['Boil {white_rice} for 12 minutes, then drain.', 'Fry {beef_mince_10} in {vegetable_oil} for 8 minutes until no pink is left.', 'Add {broccoli} and {chilli_jam} and cook for 5 minutes.'] });
const dinner = () => ({ slot: 1, name: 'Garlic chicken pasta', minutes: 30, why: 'Quick.', ingredients: I({ chicken_breast: 220, pasta: 110, passata: 200, olive_oil: 15, garlic: 5, parmesan: 20 }), steps: ['Boil {pasta} for 11 minutes, then drain.', 'Fry {chicken_breast}, diced, in {olive_oil} for 10 minutes until cooked through.', 'Add {garlic} and {passata} and simmer for 8 minutes. Toss with the pasta and {parmesan}.'] });
/** Fake API: returns each reply in turn (the last one repeats) and records what it was sent. */
const fake = (...replies) => {
  const calls = [];
  const f = async ({ messages }) => {
    calls.push(structuredClone(messages)); const r = replies[Math.min(calls.length - 1, replies.length - 1)];
    if (r instanceof Error) throw r;
    const text = typeof r === 'string' ? r : JSON.stringify(r);
    return { text, content: [{ type: 'text', text }] };
  };
  f.calls = calls; return f;
};
const base = { mode: 'curate', settings: E.DEFAULTS, recent: [] };
const valid = (r, target = 2000) => {
  assert.ok(r.ok, JSON.stringify(r)); const t = E.dayTotals(r.plan).kcal;
  assert.ok(Math.abs(t - target) / target <= 0.01, `total ${t}`);
  const banned = E.excludedFoods(E.cleanSettings(base.settings));
  for (const m of r.plan.meals) for (const i of m.items) assert.ok(!banned.has(i.id));
};
/** One bad first reply, then a good one. Returns what the model was told. */
async function rejected(change, settings = E.DEFAULTS, extra = {}) {
  const bad = lunch(); change(bad); const f = fake({ meals: [bad, dinner()] }, { meals: [lunch()] });
  const r = await runAI({ ...base, settings, ...extra }, f);
  assert.equal(f.calls.length, 2, `expected a retry. Log: ${JSON.stringify(r.log)}`);
  assert.equal(f.calls[1].length, 3); assert.deepEqual(f.calls[1][0], f.calls[0][0]);
  return { r, told: f.calls[1][2].content };
}

test('good reply: accepted first time, totals calculated by code', async () => {
  const f = fake({ meals: [lunch(), dinner()] }); const r = await runAI(base, f);
  valid(r); assert.equal(f.calls.length, 1); assert.ok(r.plan.meals.every((m) => m.source === 'ai')); assert.deepEqual(r.notices, []);
  for (const m of r.plan.meals) { const s = E.renderSteps(m).join(' '); for (const i of m.items) assert.ok(s.includes(`${i.grams}g ${E.shortName(FOOD[i.id])}`)); }
});
test('invalid JSON: retried twice, then built-in recipes', async () => {
  const f = fake('Sure! Here is your plan: {oops'); const r = await runAI(base, f);
  valid(r); assert.equal(f.calls.length, 3); assert.ok(r.plan.meals.every((m) => m.source === 'builtin')); assert.match(r.notices[0], /built-in/);
});
test('invalid JSON once, then good', async () => { const f = fake('nope', { meals: [lunch(), dinner()] }); const r = await runAI(base, f); valid(r); assert.equal(f.calls.length, 2); assert.equal(r.plan.meals[0].source, 'ai'); });
test('unknown food: rejected, substitute requested', async () => { const { r, told } = await rejected((m) => { m.ingredients[0] = { id: 'wagyu_beef', grams: 200 }; }); valid(r); assert.match(told, /"wagyu_beef" isn't in the food database\. Use a substitute/); assert.match(told, /only slot 0/); });
test('object-prototype names are not foods', async () => { const { told } = await rejected((m) => { m.ingredients.push({ id: 'constructor', grams: 50 }); }); assert.match(told, /isn't in the food database/); });
test('hated food: rejected', async () => { const { r, told } = await rejected((m) => { m.ingredients.push({ id: 'honey', grams: 10 }); m.steps[2] += ' Add {honey}.'; }); valid(r); assert.match(told, /honey.*not allowed/); });
test('hated food only in the steps: rejected', async () => { const { told } = await rejected((m) => { m.steps[2] += ' Finish with a drizzle of honey.'; }); assert.match(told, /mention honey/); });
test('chilli jam is allowed but plain jam in the steps is not', async () => { const { told } = await rejected((m) => { m.steps[2] += ' Add a little strawberry jam.'; }); assert.match(told, /mention jam/); });
test('allergen inside stock: rejected', async () => { const { told } = await rejected((m) => { m.ingredients.push({ id: 'chicken_broth', grams: 100 }); m.steps[0] = 'Boil {white_rice} in {chicken_broth} for 12 minutes.'; }, { ...E.DEFAULTS, allergies: ['celery'] }); assert.match(told, /chicken_broth.*celery/); });
test('allergen only in the steps: rejected', async () => { const { told } = await rejected((m) => { m.steps[2] += ' Scatter over peanuts.'; }, { ...E.DEFAULTS, allergies: ['peanuts'] }); assert.match(told, /peanut/); });
test('wrong portions: rejected', async () => {
  for (const g of [2000, 0, -50, 5, '200', null]) { const { r, told } = await rejected((m) => { m.ingredients[0].grams = g; }); valid(r); assert.match(told, /outside the allowed 80-350g/); }
  const { told } = await rejected((m) => { m.ingredients = I({ chicken_breast: 100, broccoli: 100 }); m.steps = ['Fry {chicken_breast} for 15 minutes until cooked through. Add {broccoli}.']; }); assert.match(told, /too small|filling/);
});
test('amounts typed into steps, or steps that skip or invent ingredients: rejected', async () => {
  let x = await rejected((m) => { m.steps[1] = 'Fry 250g {beef_mince_10} in {vegetable_oil} for 8 minutes.'; }); assert.match(x.told, /typed amount/);
  x = await rejected((m) => { m.steps[2] = 'Add {chilli_jam}.'; }); assert.match(x.told, /never use \{broccoli\}/);
  x = await rejected((m) => { m.steps[2] += ' Stir in {butter}.'; }); assert.match(x.told, /isn't in the ingredient list/);
  x = await rejected((m) => { m.steps[2] += ' Top with grated cheddar.'; }); assert.match(x.told, /cheddar/);
});
test('unsafe or unsuitable meals: rejected', async () => {
  let x = await rejected((m) => { m.steps[1] = 'Fry {beef_mince_10} in {vegetable_oil}, leaving it medium-rare.'; }); assert.match(x.told, /never rare/);
  x = await rejected((m) => { m.minutes = 5; }); assert.match(x.told, /too short/);
  x = await rejected((m) => { m.minutes = 90; }); assert.match(x.told, /limit is 45/);
  x = await rejected((m) => { m.name = 'Beef breakfast bowl'; }); assert.match(x.told, /breakfast/);
  x = await rejected((m) => { m.steps[0] += ' This is 900 kcal.'; }); assert.match(x.told, /calories/);
});
test('a recent meal is never repeated, even if the AI insists', async () => { const f = fake({ meals: [lunch(), dinner()] }); const r = await runAI({ ...base, recent: [{ name: 'Chilli Jam Beef Rice!', items: [] }] }, f); valid(r); assert.equal(r.plan.meals[0].source, 'builtin'); assert.equal(r.plan.meals[1].source, 'ai'); });
test('always failing: good meals are kept and only the bad one is replaced', async () => { const bad = lunch(); bad.ingredients[0].id = 'unicorn'; const f = fake({ meals: [bad, dinner()] }, { meals: [bad] }); const r = await runAI(base, f); valid(r); assert.equal(f.calls.length, 3); assert.deepEqual(r.plan.meals.map((m) => m.source), ['builtin', 'ai']); });
test('API down: straight to built-in recipes, no pointless retries', async () => { const f = fake(new AIUnavailable('Couldn\'t reach the AI.')); const r = await runAI(base, f); valid(r); assert.equal(f.calls.length, 1); assert.match(r.notices[0], /Couldn't reach the AI.*built-in/); });
test('unexpected crash in the API client is handled', async () => { const r = await runAI(base, fake(new TypeError('boom'))); valid(r); assert.ok(!JSON.stringify(r).includes('boom')); });
test('reply cut short: same request is sent again', async () => { const f = fake(new BadReply('max_tokens'), { meals: [lunch(), dinner()] }); const r = await runAI(base, f); valid(r); assert.equal(f.calls[1].length, 1); });
test('swap changes one meal only', async () => { const p = (await runAI(base, fake({ meals: [lunch(), dinner()] }))).plan; const d = { ...dinner(), name: 'Salmon rice bowl', ingredients: I({ salmon: 180, white_rice: 90, broccoli: 100, sesame_oil: 5 }), steps: ['Boil {white_rice} for 12 minutes.', 'Bake {salmon} at 200°C for 14 minutes until opaque. Steam {broccoli} for 4 minutes and dress with {sesame_oil}.'] }; const r = await runAI({ ...base, mode: 'swap', slot: 1, plan: p }, fake({ meals: [d] })); valid(r); assert.equal(r.plan.meals[0].uid, p.meals[0].uid); assert.equal(r.plan.meals[1].name, 'Salmon rice bowl'); });
test('chat: "make lunch bigger" keeps the food and moves the split', async () => { const p = (await runAI(base, fake({ meals: [lunch(), dinner()] }))).plan; const r = await runAI({ ...base, mode: 'chat', plan: p, message: 'make lunch bigger' }, fake({ meals: [], split: [60, 40], reply: 'Lunch is bigger.' })); valid(r); assert.deepEqual(r.plan.meals.map((m) => m.name), p.meals.map((m) => m.name)); assert.ok(Math.abs(E.totals(r.plan.meals[0].items).kcal - 1200) <= 12); assert.deepEqual(r.shares.map(Math.round), [60, 40]); });
test('chat: a request to break a rule still fails the check', async () => { const p = (await runAI(base, fake({ meals: [lunch(), dinner()] }))).plan; const b = { ...lunch(), name: 'Honey beef' }; b.ingredients.push({ id: 'honey', grams: 10 }); b.steps[2] += ' Add {honey}.'; const f = fake({ meals: [b], split: null, reply: 'Added honey!' }); const r = await runAI({ ...base, mode: 'chat', plan: p, message: 'add honey to lunch' }, f); valid(r); assert.equal(f.calls.length, 3); assert.notEqual(r.reply, 'Added honey!'); });
test('chat with the API down uses simple edits', async () => { const p = (await runAI(base, fake({ meals: [lunch(), dinner()] }))).plan; const r = await runAI({ ...base, mode: 'chat', plan: p, message: 'something spicy for dinner' }, fake(new AIUnavailable('Down.'))); valid(r); assert.equal(r.plan.meals[0].uid, p.meals[0].uid); assert.equal(r.plan.meals[1].source, 'builtin'); });
test('low protein is retried, then accepted with a warning', async () => { const low = { ...dinner(), name: 'Tomato pasta', ingredients: I({ pasta: 180, passata: 250, olive_oil: 25 }), steps: ['Boil {pasta} for 12 minutes. Warm {passata} with {olive_oil} and mix.'] }; const f = fake({ meals: [lunch(), low] }, { meals: [low] }); const r = await runAI(base, f); valid(r); assert.equal(f.calls.length, 3); assert.equal(r.plan.meals[1].name, 'Tomato pasta'); assert.match(r.warnings.join(), /Protein is/); });
test('the prompt never offers excluded foods', () => { const t = foodTable(E.cleanSettings({ ...E.DEFAULTS, allergies: ['milk'] })); assert.ok(!/^(honey|walnuts|butter|kidney_beans|naan) /m.test(t)); assert.match(t, /^chilli_jam /m); assert.ok(SYSTEM.length > 500); });

test('server: serves the app, hides files, blocks other sites and survives bad input', async () => {
  const s = createServer({ call: fake({ meals: [lunch(), dinner()] }), aiReady: () => true }); await new Promise((r) => s.listen(0, r)); const u = `http://localhost:${s.address().port}`;
  const post = (body, h = {}) => fetch(`${u}/api/ai`, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body });
  try {
    assert.equal((await fetch(`${u}/shared/foods.js`)).status, 200);
    for (const p of ['/.env', '/../.env', '/%2e%2e/.env', '/..%2f.env', '/..%2fconfig.js', '/server.js']) assert.equal((await fetch(u + p)).status, 404, p);
    assert.equal((await post(JSON.stringify(base), { Origin: 'https://evil.example' })).status, 403);
    assert.equal((await post('{bad')).status, 400); assert.equal((await post('null')).status, 200);
    assert.equal((await (await post(JSON.stringify({ mode: 'chat', message: 'hi', plan: { meals: [{ slot: 0 }] } }))).json()).ok, false);
    valid(await (await post(JSON.stringify(base))).json());
    assert.deepEqual(await (await fetch(`${u}/api/status`)).json(), { ai: true });
  } finally { s.close(); }
});
