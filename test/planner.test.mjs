import test from 'node:test';
import assert from 'node:assert/strict';
import { FOODS, FOOD } from '../public/shared/foods.js';
import { RECIPES } from '../public/shared/recipes.js';
import * as E from '../public/shared/engine.js';

// Seeded so a failure can be reproduced.
const rng = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const kcal = (items) => items.reduce((t, i) => t + (FOODS.find((f) => f.id === i.id).kcal * i.grams) / 100, 0);
// Written out by hand, so it doesn't rely on the engine's own matching.
const MY_BANNED = ['honey', 'strawberry_jam', 'walnuts', 'kidney_beans', 'black_beans', 'green_beans', 'jelly_sweets'];

function checkDay(plan, settings, banned) {
  const total = kcal(plan.meals.flatMap((m) => m.items));
  assert.ok(Math.abs(total - settings.target) / settings.target <= 0.01, `total ${total} vs ${settings.target}`);
  for (const m of plan.meals) {
    assert.ok(Math.abs(kcal(m.items) - m.kcalTarget) / m.kcalTarget <= 0.01, `${m.name} misses its share`);
    const rec = RECIPES.find((r) => r.id === m.recipeId);
    for (const i of m.items) {
      const f = FOOD[i.id]; const r = rec.items.find((x) => x.id === i.id);
      assert.ok(!banned.includes(i.id), `${m.name} contains ${i.id}`);
      assert.ok(i.grams >= r.min && i.grams <= r.max && i.grams >= f.min && i.grams <= f.max, `${m.name}: ${i.id} ${i.grams}g outside ${r.min}-${r.max}`);
      assert.equal(i.grams % f.step, 0, `${i.id} ${i.grams}g isn't a multiple of ${f.step}`);
      assert.equal(i.grams % 5, 0);
    }
    // Every amount printed in the steps must be an ingredient amount.
    const steps = E.renderSteps(m).join(' ');
    for (const [, g] of steps.matchAll(/(\d+)g /g)) assert.ok(m.items.some((i) => i.grams === +g), `${m.name}: step says ${g}g`);
    for (const i of m.items) if (!FOOD[i.id].unit) assert.ok(steps.includes(`${i.grams}g ${E.shortName(FOOD[i.id])}`), `${m.name}: ${i.id} amount missing from steps`);
    assert.ok(!steps.includes('{'), 'unfilled placeholder');
    if (m.items.some((i) => FOOD[i.id].meat)) assert.ok(E.safetyNotes(m).length, `${m.name} has no safety note`);
  }
  assert.equal(new Set(plan.meals.map((m) => m.recipeId)).size, plan.meals.length, 'same recipe twice in one day');
}

test('200 random days, 1800-3000 kcal, my default tastes', () => {
  const R = rng(42); let worst = 0; let sum = 0; let low = 0; const used = new Set();
  for (let n = 0; n < 200; n++) {
    const share = 40 + Math.round(R() * 20);
    const s = E.cleanSettings({ ...E.DEFAULTS, target: 1800 + Math.round(R() * 1200), maxMinutes: [30, 45, 60, 150][Math.floor(R() * 4)], meals: [{ time: '12:30', share }, { time: '18:30', share: 100 - share }] });
    const r = E.planDay(s, { rng: R });
    assert.ok(r.ok, `day ${n}: ${JSON.stringify(r.reasons)}`);
    checkDay(r.plan, s, MY_BANNED);
    for (const m of r.plan.meals) { assert.ok(RECIPES.find((x) => x.id === m.recipeId).minutes <= s.maxMinutes); used.add(m.recipeId); }
    const d = Math.abs(kcal(r.plan.meals.flatMap((m) => m.items)) - s.target) / s.target * 100; worst = Math.max(worst, d); sum += d;
    if (E.dayTotals(r.plan).protein < 133) low++;
  }
  console.log(`  200/200 days valid. Calories off by ${(sum / 200).toFixed(2)}% on average, ${worst.toFixed(2)}% at worst. ${used.size} different recipes used. ${low} days under 95% of 140g protein.`);
});

test('200 more days with random allergies, dislikes and 2-4 meals', () => {
  const R = rng(7); let ok = 0; let explained = 0;
  const allergyIds = Object.keys(E.ALLERGENS);
  const dislikes = [['pork', (f) => f.tags.includes('pork')], ['mushrooms', (f) => f.id === 'mushrooms'], ['fish', (f) => f.tags.includes('fish')], ['cheese', (f) => /cheese|cheddar|parmesan|mozzarella|feta|pesto/i.test(f.name)], ['chicken', (f) => /chicken/i.test(f.name)], ['rice', (f) => /rice/i.test(f.name)]];
  for (let n = 0; n < 200; n++) {
    const a = R() < 0.6 ? [allergyIds[Math.floor(R() * allergyIds.length)]] : []; const d = dislikes[Math.floor(R() * dislikes.length)];
    const times = [['12:30', '18:30'], ['12:00', '16:00', '19:30'], ['08:00', '12:30', '16:30', '20:00']][Math.floor(R() * 3)];
    const s = E.cleanSettings({ ...E.DEFAULTS, target: 1800 + Math.round(R() * 1200), allergies: a, hate: [...E.DEFAULTS.hate, d[0]], meals: times.map((time) => ({ time, share: 1 })) });
    const r = E.planDay(s, { rng: R });
    if (!r.ok) { assert.ok(r.reasons.length && r.suggestions.length); explained++; continue; }
    ok++;
    checkDay(r.plan, s, [...MY_BANNED, ...FOODS.filter((f) => f.allergens.includes(a[0]) || d[1](f)).map((f) => f.id)]);
  }
  console.log(`  ${ok} valid days, ${explained} impossible combinations explained.`);
  assert.ok(ok > 150);
});

test('every built-in recipe passes the same checks as an AI meal', () => {
  assert.ok(RECIPES.length >= 25);
  const s = E.cleanSettings({ hate: [], maxMinutes: 240, protein: 0, eggs: 'any' });
  for (const r of RECIPES) {
    const slot = { slot: 0, time: '', kind: r.slots[0], kcalTarget: E.totals(r.items).kcal, proteinTarget: 0 };
    const c = E.checkMeal({ name: r.name, minutes: r.minutes, ingredients: r.items.map((i) => ({ id: i.id, grams: i.grams })), steps: r.steps }, slot, s);
    assert.deepEqual(c.errors, [], r.id);
    for (const i of r.items) assert.ok(i.min >= FOOD[i.id].min && i.max <= FOOD[i.id].max && i.min <= i.grams && i.grams <= i.max, `${r.id}: ${i.id}`);
  }
});

test('food data: sourced, complete and flagged where unverified', () => {
  assert.ok(FOODS.length >= 100);
  for (const f of FOODS) {
    assert.match(f.source, /^(USDA SR Legacy 2018, NDB \d{5}|UK CoFID 2021, code \d{2}-\d+): .+/); assert.ok(f.state);
    assert.ok(f.verified || f.flag);
    for (const k of ['kcal', 'protein', 'carbs', 'fat']) assert.ok(Number.isFinite(f[k]) && f[k] >= 0);
    for (const a of f.allergens) assert.ok(E.ALLERGENS[a], `${f.id}: ${a}`);
  }
});

test('exclusions reach hidden ingredients', () => {
  const out = (o) => E.excludedFoods(E.cleanSettings({ hate: [], ...o }));
  const mine = E.excludedFoods(E.cleanSettings());
  for (const id of MY_BANNED) assert.ok(mine.has(id), id);
  assert.ok(!mine.has('chilli_jam') && !mine.has('dark_chocolate'));
  assert.ok(out({ hate: ['jam (chilli jam is fine)'] }).has('strawberry_jam')); assert.ok(!out({ hate: ['jam (chilli jam is fine)'] }).has('chilli_jam'));
  assert.ok(out({ hate: ['jam'] }).has('chilli_jam'));
  assert.ok(out({ hate: ['chicken'] }).has('chicken_broth'));
  assert.ok(out({ allergies: ['celery'] }).has('chicken_broth'));
  assert.ok(out({ allergies: ['eggs'] }).has('mayonnaise') && out({ allergies: ['eggs'] }).has('egg_noodles'));
  assert.ok(out({ allergies: ['fish'] }).has('worcestershire_sauce'));
  assert.ok(out({ allergies: ['nut allergy'] }).has('pesto') && out({ allergies: ['nut allergy'] }).has('peanut_butter'));
  assert.ok(out({ allergies: ['dairy'] }).has('naan') && !out({ allergies: ['dairy'] }).has('coconut_milk'));
  assert.ok(out({ allergies: ['shellfish'] }).has('prawns')); assert.ok(out({ allergies: ['soy'] }).has('soy_sauce'));
  assert.ok(!out({ hate: ['butter'] }).has('peanut_butter'));
  assert.ok(out({ allergies: ['tomato'] }).has('ketchup'));
});

test('no repeats from the last 3 days, and eggs only occasionally', () => {
  const s = E.cleanSettings({ maxMinutes: 60 }); const R = rng(3); const history = {}; let eggs = [];
  for (let d = 1; d <= 28; d++) {
    const today = `2026-02-${String(d).padStart(2, '0')}`; const recent = E.recentMeals(history, today);
    const r = E.planDay(s, { rng: R, recent, eggsRecently: E.eggsRecently(history, today) });
    assert.ok(r.ok);
    for (const m of r.plan.meals) assert.ok(!recent.some((x) => x.recipeId === m.recipeId), `${today} repeats ${m.name}`);
    if (r.plan.meals.some((m) => m.items.some((i) => i.id === 'eggs'))) eggs.push(d);
    history[today] = r.plan.meals;
  }
  for (let i = 1; i < eggs.length; i++) assert.ok(eggs[i] - eggs[i - 1] > 2, `eggs on days ${eggs}`);
});

test('swapping one ingredient rebalances the meal and updates the steps', () => {
  const s = E.cleanSettings(); let n = 0;
  for (const rec of RECIPES.filter((r) => r.slots.includes('dinner'))) {
    const slot = { ...E.slotsOf(s)[1] }; const b = E.buildMeal(rec, slot); if (!b.ok) continue;
    for (const i of b.meal.items) for (const o of E.swapOptions(b.meal, i.id, s).slice(0, 4)) {
      const r = E.swapIngredient(b.meal, i.id, o.id, s); if (!r.ok) { assert.ok(r.reason); continue; }
      n++;
      assert.ok(Math.abs(kcal(r.meal.items) - slot.kcalTarget) / slot.kcalTarget <= 0.01);
      const text = E.renderSteps(r.meal).join(' ');
      assert.ok(!r.meal.items.some((x) => x.id === i.id) && !r.meal.steps.join(' ').includes(`{${i.id}}`));
      assert.ok(text.includes(E.shortName(FOOD[o.id])) || text.includes(FOOD[o.id].unit), `${rec.id}: ${i.id}->${o.id}`);
      for (const x of r.meal.items) assert.ok(x.grams >= FOOD[x.id].min && x.grams <= FOOD[x.id].max && x.grams % FOOD[x.id].step === 0);
    }
  }
  assert.ok(n > 500); console.log(`  ${n} swaps checked.`);
});

test('impossible requests explain themselves, and low targets warn', () => {
  const one = E.planDay(E.cleanSettings({ target: 3000, meals: [{ time: '18:30', share: 1 }] }));
  assert.equal(one.ok, false); assert.match(one.reasons[0], /too large/); assert.match(one.suggestions[0], /Add another meal/);
  const fast = E.planDay(E.cleanSettings({ maxMinutes: 5 }));
  assert.equal(fast.ok, false); assert.match(fast.suggestions[0], /at least \d+ minutes/);
  assert.equal(E.warningsFor(E.cleanSettings({ target: 1499 })).length, 1); assert.equal(E.warningsFor(E.cleanSettings({ target: 1500 })).length, 0);
});

test('shopping list adds up across meals', () => {
  const r = E.planDay(E.cleanSettings(), { rng: rng(9) }); const list = E.shoppingList(r.plan);
  const sum = (l) => l.reduce((t, i) => t + i.grams, 0);
  assert.equal(sum(list), sum(r.plan.meals.flatMap((m) => m.items)));
});

test('chat works without AI and edits only what was asked', () => {
  const s = E.cleanSettings(); const p = E.planDay(s, { rng: rng(5) }).plan;
  const big = E.localChat('make lunch bigger', p, s);
  assert.ok(big.ok, big.reply); assert.deepEqual(big.plan.meals.map((m) => m.name), p.meals.map((m) => m.name)); assert.ok(E.totals(big.plan.meals[0].items).kcal > 1150);
  assert.ok(Math.abs(kcal(big.plan.meals.flatMap((m) => m.items)) - 2000) <= 20);
  const spicy = E.localChat('something spicy', p, s, { rng: rng(1) });
  assert.ok(spicy.ok); assert.equal(spicy.plan.meals[0].uid, p.meals[0].uid); assert.ok(spicy.plan.meals[1].tags.includes('spicy'));
  const only = E.localChat('I only have chicken and rice', p, s, { rng: rng(1) });
  assert.ok(only.ok, only.reply); assert.ok(['chicken-rice-simple', 'chicken-crispy-rice'].includes(only.plan.meals[1].recipeId));
  // Used to fail whenever lunch was already a chicken and rice dish.
  for (let i = 0; i < 60; i++) {
    const day = E.planDay(s, { rng: rng(i) }).plan; const r = E.localChat('I only have chicken and rice', day, s, { rng: rng(i) });
    assert.ok(r.ok, `${day.meals.map((m) => m.name)}: ${r.reply}`); assert.notEqual(r.plan.meals[0].name, r.plan.meals[1].name);
  }
});
