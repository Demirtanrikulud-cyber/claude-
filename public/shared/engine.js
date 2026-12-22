// The rules engine. Runs in the browser and on the server. Every calorie figure in the app comes from here.
import { FOODS, FOOD } from './foods.js';
import { RECIPES } from './recipes.js';

export const TOLERANCE = 0.01;
const PROTEIN_PULL = 50; // Higher chases the protein goal harder, at the cost of the recipe's balance.
export const LOW_KCAL = 1500;
export const LIMITS = { target: [1000, 6000], protein: [0, 400], meals: [1, 6], minutes: [5, 240] };

export const DEFAULTS = {
  target: 2000, protein: 140,
  meals: [{ time: '12:30', share: 50 }, { time: '18:30', share: 50 }],
  love: ['red meat', 'chicken', 'chicken broth', 'chilli jam', 'chocolate'],
  hate: ['honey', 'jam (except chilli jam)', 'walnuts', 'beans', 'sugary sweets'],
  allergies: [], maxMinutes: 45, eggs: 'occasionally',
};

// ---------- Text helpers ----------
const singular = (w) => {
  if (w === 'chillies') return 'chilli';
  if (w.length <= 3) return w;
  if (/(erries|ovies)$/.test(w)) return w.slice(0, -3) + 'y';
  if (/oes$/.test(w)) return w.slice(0, -2);
  if (/(ches|shes|xes)$/.test(w)) return w.slice(0, -2);
  if (/(ss|us|is)$/.test(w)) return w;
  return w.endsWith('s') ? w.slice(0, -1) : w;
};
const normCache = new Map();
export function norm(s) {
  const key = String(s ?? '');
  let v = normCache.get(key);
  if (v === undefined) {
    v = normalise(key);
    if (normCache.size > 5000) normCache.clear();
    if (key.length < 3000) normCache.set(key, v);
  }
  return v;
}
const normalise = (s) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').map(singular).join(' ');
const has = (text, term) => { const t = norm(term); return !!t && ` ${norm(text)} `.includes(` ${t} `); };
const strip = (text, terms) => {
  let t = ` ${norm(text)} `;
  for (const x of terms.map(norm).filter(Boolean).sort((a, b) => b.length - a.length)) t = t.split(` ${x} `).join(' | ').replace(/\s+/g, ' ');
  return t;
};
export const shortName = (f) => f.aka[0] ?? f.name.toLowerCase();
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- Allergens and dislikes ----------
// key: [label, words people type, words that give it away in recipe text]
export const ALLERGENS = {
  celery: ['Celery', ['celery', 'celeriac'], ['celery', 'celeriac']],
  gluten: ['Gluten', ['gluten', 'wheat', 'coeliac', 'celiac', 'barley', 'rye'], ['gluten', 'wheat', 'barley', 'rye', 'bread', 'breadcrumb', 'pasta', 'spaghetti', 'flour', 'couscous', 'bulgur', 'crouton', 'naan', 'pitta', 'beer', 'soy sauce']],
  crustaceans: ['Crustaceans', ['crustacean', 'shellfish', 'prawn', 'shrimp', 'crab', 'lobster'], ['prawn', 'shrimp', 'crab', 'lobster', 'langoustine', 'crayfish', 'scampi']],
  eggs: ['Eggs', ['egg'], ['egg', 'mayonnaise', 'mayo', 'omelette', 'frittata', 'aioli', 'meringue']],
  fish: ['Fish', ['fish'], ['fish', 'salmon', 'cod', 'haddock', 'tuna', 'mackerel', 'trout', 'anchovy', 'sardine', 'worcestershire']],
  lupin: ['Lupin', ['lupin'], ['lupin']],
  milk: ['Milk', ['milk', 'dairy', 'lactose'], ['milk', 'butter', 'cheese', 'cream', 'yoghurt', 'yogurt', 'cheddar', 'parmesan', 'mozzarella', 'feta', 'halloumi', 'paneer', 'ghee', 'whey', 'creme fraiche', 'buttermilk']],
  molluscs: ['Molluscs', ['mollusc', 'shellfish', 'mussel', 'oyster', 'squid', 'clam'], ['mussel', 'oyster', 'squid', 'clam', 'scallop', 'octopus']],
  mustard: ['Mustard', ['mustard'], ['mustard']],
  nuts: ['Tree nuts', ['nut', 'tree nut', 'almond', 'hazelnut', 'cashew', 'walnut', 'pecan', 'pistachio', 'macadamia', 'brazil nut'], ['nut', 'almond', 'hazelnut', 'cashew', 'walnut', 'pecan', 'pistachio', 'macadamia', 'praline', 'pesto', 'marzipan']],
  peanuts: ['Peanuts', ['nut', 'peanut', 'groundnut'], ['peanut', 'satay', 'groundnut']],
  sesame: ['Sesame', ['sesame'], ['sesame', 'tahini', 'hummus', 'houmous', 'zaatar']],
  soya: ['Soya', ['soya', 'soy'], ['soy', 'soya', 'tofu', 'edamame', 'miso', 'tempeh', 'hoisin', 'teriyaki']],
  sulphites: ['Sulphites', ['sulphite', 'sulfite', 'sulphur dioxide'], ['sulphite', 'wine']],
};
const allergenKeys = (term) => {
  const t = norm(term).replace(/ (allergy|allergie|intolerance|intolerant|free)$/, '');
  return Object.keys(ALLERGENS).filter((k) => k === t || norm(k) === t || ALLERGENS[k][1].some((w) => norm(w) === t));
};
// "butter" shouldn't hit peanut butter, and "milk" shouldn't hit coconut milk.
const COMPOUNDS = { butter: ['peanut butter'], milk: ['coconut milk'], potato: ['sweet potato'], cream: ['cream cheese'], chilli: ['chilli jam'] };
const SYNONYMS = { 'sugary sweet': 'sugary sweets', sweet: 'sugary sweets', candy: 'sugary sweets', legume: 'pulses', pulse: 'pulses', seafood: 'seafood' };
const SWEET_WORDS = ['sweets', 'candy', 'gummy', 'jelly sweets', 'marshmallow', 'haribo', 'toffee', 'fudge', 'boiled sweets'];

/** "jam (except chilli jam)" or "jam (chilli jam is fine)" -> { term: 'jam', except: ['chilli jam'] } */
export function parseDislike(raw) {
  const m = String(raw).match(/^(.*?)[\s,(]+(?:except|but not|not including)\s+(.*?)\)?$/i)
    || String(raw).match(/^(.*?)\s*\((.*?)\s+(?:is|are)\s+(?:fine|ok|okay|allowed)\)$/i);
  const term = (m ? m[1] : String(raw)).replace(/[()]/g, '').trim();
  const except = m ? m[2].replace(/[()]/g, '').split(/,|\band\b/).map((x) => x.trim()).filter(Boolean) : [];
  return { raw: String(raw).trim(), term, except };
}
function foodMatches(f, term, except = []) {
  if (except.some((e) => foodMatches(f, e))) return false;
  const t = norm(term);
  if (!t) return false;
  if (SYNONYMS[t]) return f.tags.some((x) => norm(x) === norm(SYNONYMS[t]) || norm(x) === t);
  return [f.name, ...f.tags, ...f.aka, ...f.has].some((s) => {
    const cleaned = COMPOUNDS[t] ? strip(s, COMPOUNDS[t]) : ` ${norm(s)} `;
    return cleaned.includes(` ${t} `);
  });
}

/** Map of food id -> why it's excluded. Hard rule: these foods can never appear. */
let lastExcluded = { key: null, map: null };
export function excludedFoods(settings) {
  const key = JSON.stringify([settings.hate, settings.allergies, settings.eggs]);
  if (lastExcluded.key !== key) lastExcluded = { key, map: findExcluded(settings) };
  return lastExcluded.map;
}
function findExcluded(settings) {
  const out = new Map();
  const hates = settings.hate.map(parseDislike);
  for (const f of FOODS) {
    for (const a of settings.allergies) {
      const hit = allergenKeys(a).find((k) => f.allergens.includes(k));
      if (hit) out.set(f.id, `contains ${ALLERGENS[hit][0].toLowerCase()} (allergy)`);
      else if (foodMatches(f, a)) out.set(f.id, `matches your allergy "${a}"`);
      if (out.has(f.id)) break;
    }
    if (out.has(f.id)) continue;
    const h = hates.find((x) => foodMatches(f, x.term, x.except));
    if (h) out.set(f.id, `you dislike ${h.term}`);
    else if (settings.eggs === 'never' && f.id === 'eggs') out.set(f.id, 'eggs are set to never');
  }
  return out;
}
/** Terms typed by the user that match nothing in the database. They're still blocked in recipe text. */
export const unmatchedTerms = (terms) => terms.filter((t) => {
  const { term } = parseDislike(t);
  return !allergenKeys(term).length && !FOODS.some((f) => foodMatches(f, term));
});

const listedWords = (items) => items.flatMap((i) => {
  const f = FOOD[i.id];
  return f ? [f.name, ...f.aka, ...f.tags, ...f.name.split(/[ ,]+/).filter((w) => w.length > 3)] : [];
});
/** Finds hated foods or allergens mentioned in a name or steps, even when they're missing from the ingredients. */
export function bannedWords(text, items, settings) {
  const own = items.flatMap((i) => (FOOD[i.id] ? [FOOD[i.id].name, ...FOOD[i.id].aka] : []));
  const found = new Set();
  for (const raw of settings.hate) {
    const { term, except } = parseDislike(raw);
    const words = SYNONYMS[norm(term)] === 'sugary sweets' ? SWEET_WORDS : [term, ...FOODS.filter((f) => foodMatches(f, term, except)).flatMap((f) => f.aka)];
    const t = strip(text, [...except, ...own]);
    for (const w of words) if (t.includes(` ${norm(w)} `)) found.add(term);
  }
  for (const a of settings.allergies) {
    const keys = allergenKeys(a);
    const words = keys.length ? keys.flatMap((k) => ALLERGENS[k][2]) : [a];
    const t = strip(text, [...own, 'coconut milk', 'gluten free', 'dairy free']);
    for (const w of words) if (t.includes(` ${norm(w)} `)) found.add(w);
  }
  return [...found];
}
const NOT_IN_DATABASE = ['fish sauce', 'oyster sauce', 'teriyaki', 'wine', 'beer', 'cider', 'maple syrup', 'golden syrup', 'syrup', 'tofu', 'mint', 'dill', 'halloumi', 'paneer', 'double cream', 'creme fraiche', 'ghee', 'lard', 'tahini', 'vinegar', 'mirin', 'miso', 'gochujang', 'harissa', 'turmeric', 'garam masala', 'cinnamon', 'nutmeg', 'pistachio', 'hazelnut', 'pecan', 'pine nut', 'raisin', 'sultana', 'mango', 'pineapple', 'pear', 'caper', 'gherkin', 'pickle', 'radish', 'beetroot', 'turnip', 'swede', 'artichoke', 'edamame', 'beansprout', 'crisp', 'ice cream', 'custard', 'granola', 'duck', 'venison', 'mackerel', 'crab', 'squid', 'mussel', 'anchovy', 'haddock', 'trout', 'olives', 'relish', 'chutney', 'marmalade'];
/** Foods used in the steps that aren't in the ingredient list, so their calories would be missed. */
export function unlistedFoods(steps, items) {
  // "crisp" as a verb/adjective is common, so only the plural snack counts.
  const text = steps.join(' . ').replace(/\{[a-z_0-9]+(:name)?\}/g, ' ').replace(/\bcrisp\b/gi, ' ').replace(/\bolive oil\b/gi, items.some((i) => i.id === 'olive_oil') ? ' ' : 'olive oil');
  const t = strip(text, listedWords(items));
  const found = new Set();
  for (const f of FOODS) if (!items.some((i) => i.id === f.id)) for (const w of f.aka) if (t.includes(` ${norm(w)} `)) found.add(w);
  for (const w of NOT_IN_DATABASE) if (t.includes(` ${norm(w)} `)) found.add(w);
  return [...found];
}

// ---------- Settings ----------
const clamp = (n, [lo, hi], d) => (n === '' || n === null || !Number.isFinite(+n) ? d : Math.min(hi, Math.max(lo, Math.round(+n))));
const cleanList = (l, d) => (Array.isArray(l) ? [...new Set(l.map((x) => String(x).replace(/[\r\n<>{}]/g, ' ').trim().slice(0, 60)).filter(Boolean))].slice(0, 40) : d);
export function cleanSettings(s = {}) {
  s = s && typeof s === 'object' ? s : {};
  let meals = (Array.isArray(s.meals) && s.meals.length ? s.meals : DEFAULTS.meals).slice(0, LIMITS.meals[1])
    .map((m, i) => ({ time: /^([01]\d|2[0-3]):[0-5]\d$/.test(m?.time) ? m.time : ['12:30', '18:30', '20:30', '15:30', '10:45', '21:30'][i], share: Math.max(1, +m?.share || 1) }));
  meals.sort((a, b) => a.time.localeCompare(b.time));
  const sum = meals.reduce((t, m) => t + m.share, 0);
  meals = meals.map((m) => ({ ...m, share: (m.share / sum) * 100 }));
  return {
    target: clamp(s.target, LIMITS.target, DEFAULTS.target),
    protein: s.protein === null || s.protein === '' ? 0 : clamp(s.protein, LIMITS.protein, DEFAULTS.protein),
    meals, love: cleanList(s.love, DEFAULTS.love), hate: cleanList(s.hate, DEFAULTS.hate), allergies: cleanList(s.allergies, []),
    maxMinutes: clamp(s.maxMinutes, LIMITS.minutes, DEFAULTS.maxMinutes),
    eggs: ['never', 'occasionally', 'any'].includes(s.eggs) ? s.eggs : DEFAULTS.eggs,
  };
}
export const kindOf = (time) => (time < '10:30' ? 'breakfast' : time < '16:00' ? 'lunch' : 'dinner');
export const slotsOf = (settings) => settings.meals.map((m, slot) => ({ slot, time: m.time, kind: kindOf(m.time), share: m.share, kcalTarget: (settings.target * m.share) / 100, proteinTarget: (settings.protein * m.share) / 100 }));
export function warningsFor(settings) {
  return settings.target < LOW_KCAL
    ? [`${settings.target} kcal a day is low. Most adults need more than ${LOW_KCAL} kcal, so please speak to a GP or dietitian before eating this little.`] : [];
}

// ---------- Nutrition and scaling ----------
export const itemKcal = (i) => (FOOD[i.id].kcal * i.grams) / 100;
export function totals(items) {
  const t = { kcal: 0, protein: 0, carbs: 0, fat: 0 };
  for (const i of items) for (const k in t) t[k] += (FOOD[i.id][k] * i.grams) / 100;
  return t;
}
export const dayTotals = (plan) => totals(plan.meals.flatMap((m) => m.items));
const snapIn = (g, i) => {
  const s = FOOD[i.id].step;
  const lo = Math.ceil(i.min / s) * s; const hi = Math.floor(i.max / s) * s;
  return Math.min(hi, Math.max(lo, Math.round(g / s) * s));
};
/**
 * Finds sensible amounts (5g/10g steps, whole eggs, whole slices) that hit the calorie target.
 * Priorities: calories within tolerance, then protein, then staying close to the recipe's proportions.
 */
export function scaleItems(items, target, proteinTarget = 0) {
  const at = (key) => items.reduce((t, i) => t + (FOOD[i.id].kcal * snapIn(i[key], i)) / 100, 0);
  const range = [at('min'), at('max')];
  if (target < range[0] * (1 - TOLERANCE) || target > range[1] * (1 + TOLERANCE)) return { ok: false, range };
  let lo = 0.05; let hi = 20;
  const sized = (f) => items.map((i) => snapIn(i.grams * f, i));
  const kcalAt = (g) => g.reduce((t, x, n) => t + (FOOD[items[n].id].kcal * x) / 100, 0);
  for (let n = 0; n < 40; n++) { const mid = Math.sqrt(lo * hi); if (kcalAt(sized(mid)) < target) lo = mid; else hi = mid; }
  const factor = hi;
  const g = sized(factor);
  const food = items.map((i) => FOOD[i.id]);
  const ideal = items.map((i) => Math.min(i.max, Math.max(i.min, i.grams * factor)));
  // Scored incrementally: each trial move only touches one or two foods, which keeps this fast on a phone.
  const per = food.map((f) => ({ k: f.kcal / 100, p: f.protein / 100 }));
  const drift = (n, v) => Math.log(v / ideal[n]) ** 2;
  const cost = (k, p, dev) => {
    const e = Math.abs(k - target) / target;
    return e * 150 + (e > TOLERANCE * 0.8 ? 1000 * e : 0) + (proteinTarget ? Math.max(0, 1 - p / proteinTarget) ** 2 * PROTEIN_PULL : 0) + dev;
  };
  let k = 0; let p = 0; let dev = 0;
  g.forEach((v, n) => { k += per[n].k * v; p += per[n].p * v; dev += drift(n, v); });
  const STEPS = [-4, -2, -1, 1, 2, 4];
  const moves = (n) => STEPS.map((d) => g[n] + d * food[n].step).filter((v) => v >= items[n].min && v <= items[n].max)
    .map((v) => ({ n, v, k: per[n].k * (v - g[n]), p: per[n].p * (v - g[n]), dev: drift(n, v) - drift(n, g[n]) }));
  let best = cost(k, p, dev);
  for (let round = 0; round < 80; round++) {
    let pick = null; const all = g.map((_, n) => moves(n));
    const consider = (list, dk, dp, dd) => { const c = cost(k + dk, p + dp, dev + dd); if (c < best - 1e-6) { best = c; pick = { list, dk, dp, dd }; } };
    for (let a = 0; a < g.length; a++) for (const x of all[a]) {
      consider([x], x.k, x.p, x.dev);
      for (let b = a + 1; b < g.length; b++) for (const y of all[b]) consider([x, y], x.k + y.k, x.p + y.p, x.dev + y.dev);
    }
    if (!pick) break;
    for (const x of pick.list) g[x.n] = x.v;
    k += pick.dk; p += pick.dp; dev += pick.dd;
  }
  const out = items.map((i, n) => ({ ...i, base: i.base ?? i.grams, grams: g[n] }));
  const kcal = totals(out).kcal;
  return { ok: Math.abs(kcal - target) / target <= TOLERANCE, items: out, range };
}

// ---------- Display helpers ----------
export function amount(i) {
  const f = FOOD[i.id];
  if (!f.unit) return `${i.grams}g`;
  const n = i.grams / f.step;
  return `${n} ${f.unit}${n === 1 ? '' : 's'} (${i.grams}g)`;
}
const inStep = (i) => {
  const f = FOOD[i.id];
  if (!f.unit) return `${i.grams}g ${shortName(f)}`;
  const n = i.grams / f.step; const s = n === 1 ? '' : 's';
  if (shortName(f).includes(f.unit)) return `${n} ${shortName(f)}${s}`;
  return f.unit.startsWith('half') ? `${n} ${f.unit}${s}` : `${n} ${f.unit}${s} of ${shortName(f)}`;
};
/** Fills amounts into the steps. The amount is shown once; later mentions use the name, so nothing looks doubled. */
export function renderSteps(meal) {
  const seen = new Set();
  return meal.steps.map((s) => s.replace(/\{([a-z_0-9]+)(:name)?\}/g, (_, id, nameOnly) => {
    const i = meal.items.find((x) => x.id === id);
    if (!i) return FOOD[id] ? shortName(FOOD[id]) : id;
    if (nameOnly || seen.has(id)) return shortName(FOOD[id]);
    seen.add(id);
    return inStep(i);
  }));
}
const SAFETY = {
  poultry: 'Chicken and turkey: cook until steaming hot all the way through, with no pink meat and clear juices (75°C in the thickest part). Don\'t wash raw poultry.',
  mince: 'Mince, burgers and sausages: cook until steaming hot right through with no pink left (75°C in the middle).',
  pork: 'Pork and bacon: cook right through until no pink is left and the juices run clear (75°C in the middle).',
  beef: 'Beef: sear every outside surface. Whole steaks can be served pink inside. Diced beef should be cooked right through.',
  lamb: 'Lamb: sear every outside surface. Whole steaks can be served pink inside. Diced lamb should be cooked right through.',
  fish: 'Fish: cook until it\'s opaque all the way through and flakes easily.',
  shellfish: 'Prawns: cook until pink, firm and opaque all the way through.',
  egg: 'Eggs: cook until set, unless they\'re British Lion stamped.',
};
export function safetyNotes(meal) {
  const notes = [...new Set(meal.items.map((i) => FOOD[i.id].meat).filter(Boolean))].map((m) => SAFETY[m]);
  if (meal.items.some((i) => FOOD[i.id].meat && FOOD[i.id].state === 'raw' && FOOD[i.id].meat !== 'egg')) notes.push('Wash your hands, knife and board after touching raw meat or fish, before you prepare anything else.');
  if (meal.items.some((i) => FOOD[i.id].group === 'rice')) notes.push('Leftover rice: cool it within 1 hour, keep it in the fridge and eat it within 24 hours.');
  return notes;
}
const AISLE = [[/^(poultry|mince|steak|stew|pork|sausage|bacon|chorizo|coldmeat)/, 'Meat'], [/^(fish|prawns)/, 'Fish'], [/^(hardcheese|softcheese|creamy|milk|egg)$/, 'Dairy and eggs'], [/^(onion|aromatic|softveg|saladveg|leaf|greens|rootveg|smallveg|avocado|herb|fruit|potato|chips)$/, 'Fruit and veg'], [/^(bread|roll|bun|flatbread)$/, 'Bakery']];
export function shoppingList(plan) {
  const map = new Map();
  for (const i of plan.meals.flatMap((m) => m.items)) map.set(i.id, (map.get(i.id) ?? 0) + i.grams);
  return [...map].map(([id, grams]) => ({ id, grams, name: FOOD[id].name, amount: amount({ id, grams }), aisle: id === 'butter' ? 'Dairy and eggs' : (AISLE.find(([re]) => re.test(FOOD[id].group))?.[1] ?? 'Cupboard') }))
    .sort((a, b) => a.aisle.localeCompare(b.aisle) || a.name.localeCompare(b.name));
}

// ---------- Repeats, eggs, taste ----------
const MINOR = new Set(['spice', 'aromatic', 'herb', 'citrus', 'fat', 'puree', 'flour', 'stock', 'vinegar']);
const mains = (m) => new Set(m.items.map((i) => i.id).filter((id) => FOOD[id] && !MINOR.has(FOOD[id].group)));
export function sameDish(meal, others) {
  return others.some((o) => (meal.recipeId && meal.recipeId === o.recipeId) || norm(meal.name) === norm(o.name));
}
export function isRepeat(meal, others) {
  return others.some((o) => {
    if ((meal.recipeId && meal.recipeId === o.recipeId) || norm(meal.name) === norm(o.name)) return true;
    const a = mains(meal); const b = mains(o);
    const both = [...a].filter((x) => b.has(x)).length;
    return both / (a.size + b.size - both || 1) >= 0.8;
  });
}
const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
/** Meals from the 3 days before `today`. history: { 'YYYY-MM-DD': [{name, recipeId, items}] } */
export const recentMeals = (history, today, days = 3) => Object.entries(history ?? {}).filter(([d]) => { const n = dayDiff(d, today); return n >= 1 && n <= days; }).flatMap(([, m]) => m);
export const eggsRecently = (history, today) => recentMeals(history, today, 2).some((m) => m.items.some((i) => i.id === 'eggs'));

export function tasteSummary(ratings = [], favourites = []) {
  const score = {};
  for (const r of ratings) for (const id of r.ids ?? []) if (FOOD[id] && !MINOR.has(FOOD[id].group)) score[id] = (score[id] ?? 0) + (r.vote > 0 ? 1 : -1);
  const top = (sign) => Object.entries(score).filter(([, v]) => v * sign > 0).sort((a, b) => (b[1] - a[1]) * sign).slice(0, 6).map(([id]) => shortName(FOOD[id]));
  const names = (v) => ratings.filter((r) => r.vote === v).slice(-5).map((r) => String(r.name).slice(0, 60));
  const parts = [];
  if (names(1).length) parts.push(`Liked meals: ${names(1).join('; ')}`);
  if (names(-1).length) parts.push(`Disliked meals: ${names(-1).join('; ')}`);
  if (top(1).length) parts.push(`Foods in liked meals: ${top(1).join(', ')}`);
  if (top(-1).length) parts.push(`Foods in disliked meals: ${top(-1).join(', ')}`);
  if (favourites.length) parts.push(`Saved favourites: ${favourites.slice(-4).map((f) => String(f.name).slice(0, 60)).join('; ')}`);
  return parts.join('. ').slice(0, 900);
}
function preference(rec, settings, ctx) {
  const foods = rec.items.map((i) => FOOD[i.id]);
  let s = Math.min(3, settings.love.filter((l) => foods.some((f) => foodMatches(f, l))).length);
  const votes = (ctx.ratings ?? []);
  const own = votes.filter((r) => norm(r.name) === norm(rec.name)).at(-1);
  if (own) s += own.vote > 0 ? 2 : -8;
  let ing = 0;
  for (const r of votes) for (const id of r.ids ?? []) if (!MINOR.has(FOOD[id]?.group) && rec.items.some((i) => i.id === id)) ing += r.vote > 0 ? 0.15 : -0.15;
  s += Math.max(-2, Math.min(2, ing));
  if ((ctx.favourites ?? []).some((f) => norm(f.name) === norm(rec.name))) s += 1;
  return s;
}

// ---------- Built-in planner ----------
const uid = () => Math.random().toString(36).slice(2, 10);
export function buildMeal(rec, slot, extra = {}) {
  const res = scaleItems(rec.items, slot.kcalTarget, slot.proteinTarget);
  if (!res.ok) return { ok: false, range: res.range };
  return { ok: true, meal: { uid: uid(), slot: slot.slot, time: slot.time, kind: slot.kind, kcalTarget: slot.kcalTarget, proteinTarget: slot.proteinTarget, name: rec.name, source: 'builtin', recipeId: rec.id, minutes: rec.minutes, tags: rec.tags ?? [], items: res.items, steps: rec.steps, ...extra } };
}
let lastAllowed = { banned: null, ids: null };
/** Recipes free of excluded foods, in both the ingredients and the wording. Cached until the exclusions change. */
function allowedRecipes(settings) {
  const banned = excludedFoods(settings);
  if (lastAllowed.banned !== banned) {
    lastAllowed = { banned, ids: new Set(RECIPES.filter((x) => !x.items.some((i) => banned.has(i.id))
      && !bannedWords([x.name, ...x.steps].join(' . ').replace(/\{[^}]*\}/g, ' '), x.items, settings).length).map((x) => x.id)) };
  }
  return lastAllowed.ids;
}
/** All built-in recipes that satisfy every rule for one slot, plus counts that explain an empty result. */
export function candidatesFor(slot, settings, ctx = {}) {
  const banned = excludedFoods(settings);
  let pool = RECIPES.filter((x) => x.slots.includes(slot.kind));
  const count = { all: pool.length };
  pool = pool.filter((x) => allowedRecipes(settings).has(x.id)); count.allowed = pool.length;
  const fastest = Math.min(...pool.map((x) => x.minutes));
  pool = pool.filter((x) => x.minutes <= settings.maxMinutes); count.inTime = pool.length;
  if (ctx.filter) pool = pool.filter(ctx.filter);
  if (ctx.noEggs) pool = pool.filter((x) => !x.items.some((i) => i.id === 'eggs'));
  count.filtered = pool.length;
  let min = Infinity; let max = 0;
  const built = [];
  for (const x of pool) {
    const b = buildMeal(x, slot);
    if (b.ok) built.push({ meal: b.meal, pref: preference(x, settings, ctx) });
    else { min = Math.min(min, b.range[0]); max = Math.max(max, b.range[1]); }
  }
  count.fits = built.length;
  const fresh = built.filter((c) => !isRepeat(c.meal, ctx.recent ?? []));
  return { list: fresh, repeats: built, count, fastest, range: [min, max], banned };
}
export function explain(slot, c, settings) {
  const label = `your ${slot.time} meal (${Math.round(slot.kcalTarget)} kcal)`;
  if (!c.count.allowed) {
    const why = [...new Set(c.banned.values())].slice(0, 4).join('; ');
    return { reason: `Every built-in ${slot.kind} recipe contains something you exclude (${why}).`, suggest: 'Remove one dislike you can live with, or ask the AI for an idea. Never remove a real allergy.' };
  }
  if (!c.count.inTime) return { reason: `Nothing that suits you can be cooked in ${settings.maxMinutes} minutes for ${label}.`, suggest: `Raise the maximum cooking time to at least ${c.fastest} minutes.` };
  if (!c.count.filtered) return { reason: `No built-in recipe matches that request for ${label}.`, suggest: 'Try a broader request.' };
  if (!c.count.fits) {
    const big = slot.kcalTarget > c.range[1];
    return { reason: `${label[0].toUpperCase()}${label.slice(1)} is too ${big ? 'large' : 'small'} for sensible portions (the closest recipe ${big ? 'tops out at' : 'starts at'} ${Math.round(big ? c.range[1] : c.range[0])} kcal).`, suggest: big ? 'Add another meal, lower the daily target, or give this meal a smaller share.' : 'Use fewer meals, raise the daily target, or give this meal a bigger share.' };
  }
  return null;
}
/** Plans the given slots (default: all) around meals that are being kept. */
export function planDay(settings, ctx = {}) {
  const rng = ctx.rng ?? Math.random;
  const keep = ctx.keep ?? [];
  const slots = slotsOf(settings).filter((s) => !keep.some((m) => m.slot === s.slot));
  const noEggs = settings.eggs !== 'any' && (settings.eggs === 'never' || ctx.eggsRecently || keep.some((m) => m.items.some((i) => i.id === 'eggs')));
  const warnings = [...warningsFor(settings)]; const reasons = []; const suggestions = [];
  const options = slots.map((s) => {
    let c = candidatesFor(s, settings, { ...ctx, noEggs });
    if (s.kind === 'breakfast' && !c.count.fits) { const alt = candidatesFor({ ...s, kind: 'lunch' }, settings, { ...ctx, noEggs }); if (alt.count.fits) c = alt; }
    let list = c.list.filter((x) => !isRepeat(x.meal, [...keep, ...(ctx.avoid ?? [])]));
    if (!list.length) list = c.list.filter((x) => !isRepeat(x.meal, keep));
    if (!list.length && c.repeats.length) {
      list = c.repeats.filter((x) => !isRepeat(x.meal, keep));
      if (list.length && !ctx.limited) warnings.push(`The only recipes that fit ${s.time} were eaten in the last 3 days, so this one repeats. More cooking time or fewer exclusions would give more choice.`);
    }
    // "I only have chicken and rice" beats variety: allow a similar dish, but never the same one twice in a day.
    if (!list.length && ctx.limited) list = [...c.list, ...c.repeats].filter((x) => !sameDish(x.meal, keep));
    if (!list.length) { const e = explain(s, c, settings) ?? { reason: `There aren't enough different recipes for ${s.time}.`, suggest: 'Relax an exclusion or allow more cooking time.' }; reasons.push(e.reason); suggestions.push(e.suggest); }
    return list;
  });
  if (reasons.length) return { ok: false, reasons: [...new Set(reasons)], suggestions: [...new Set(suggestions)], warnings };
  const keptProtein = totals(keep.flatMap((m) => m.items)).protein;
  const lead = (m) => m.items.map((i) => FOOD[i.id]).find((f) => f.meat)?.tags[0];
  let best = null;
  for (let n = 0; n < 80; n++) {
    const meals = []; let score = 0;
    for (const list of options) {
      const c = list[Math.floor(rng() * list.length)];
      if (isRepeat(c.meal, meals)) score -= 1000;
      if (settings.eggs === 'occasionally' && c.meal.items.some((i) => i.id === 'eggs')) score -= meals.some((m) => m.items.some((i) => i.id === 'eggs')) ? 1000 : 1;
      if (lead(c.meal) && meals.some((m) => lead(m) === lead(c.meal))) score -= 1;
      meals.push(c.meal); score += c.pref + rng() * 3;
    }
    if (settings.protein) score -= Math.max(0, 1 - (keptProtein + totals(meals.flatMap((m) => m.items)).protein) / settings.protein) * 40;
    if (!best || score > best.score) best = { score, meals };
  }
  if (best.score < -500) return { ok: false, reasons: ['There aren\'t enough different recipes to fill every meal without repeating.'], suggestions: ['Use fewer meals, relax an exclusion or allow more cooking time.'], warnings };
  const plan = { meals: [...keep, ...best.meals.map((m) => ({ ...m, uid: uid() }))].sort((a, b) => a.slot - b.slot) };
  return { ok: true, plan, warnings: [...warnings, ...proteinWarning(plan, settings)] };
}
export function proteinWarning(plan, settings) {
  const p = dayTotals(plan).protein;
  return settings.protein && p < settings.protein * 0.95 ? [`Protein is ${Math.round(p)}g, below your ${settings.protein}g target. Leaner meat, or a higher calorie target, would close the gap.`] : [];
}
/** Re-fits existing meals to new settings (target, split or times) without changing the recipes. */
export function refit(plan, settings) {
  if (settings.meals.length !== plan.meals.length) return { ok: false, reason: 'The number of meals changed.' };
  const r = refitMeals(plan.meals, settings);
  return r.ok ? { ok: true, plan: { ...plan, meals: r.meals } } : r;
}
/** Resizes some meals to match new settings, leaving the others out. */
export function refitMeals(meals, settings) {
  const slots = slotsOf(settings); const out = [];
  for (const m of meals) {
    const s = slots[m.slot];
    const res = s && scaleItems(m.items.map((i) => ({ ...i, grams: i.base ?? i.grams })), s.kcalTarget, s.proteinTarget);
    if (!res?.ok) return { ok: false, slot: m.slot, reason: res ? `${m.name} can only be scaled between ${Math.ceil(res.range[0])} and ${Math.floor(res.range[1])} kcal, and it would need ${Math.round(s.kcalTarget)}.` : 'That meal no longer exists.' };
    out.push({ ...m, time: s.time, kind: s.kind, kcalTarget: s.kcalTarget, proteinTarget: s.proteinTarget, items: res.items });
  }
  return { ok: true, meals: out };
}

// ---------- Swap one ingredient ----------
const SWAPS = { poultry_skin: ['poultry'], sausage: ['mince'], greens: ['softveg'], softveg: ['greens'], leaf: ['greens'], rice: ['quickgrain'], quickgrain: ['rice'], bread: ['roll', 'flatbread'], roll: ['bread', 'flatbread'], flatbread: ['bread', 'roll'], bun: ['bread', 'roll'], hotsauce: ['sweetsauce'], sweetsauce: ['hotsauce', 'savourysauce'], savourysauce: ['sweetsauce'], coconut: ['creamy'], dip: ['creamy', 'salsa'], nutbutter: ['nut'], prawns: ['fish'], tinfish: ['fish'], pesto: ['creamy'], salsa: ['saladveg'], smallveg: ['greens'], rootveg: ['softveg', 'smallveg'], avocado: ['softcheese', 'dip'], puree: ['tomatosauce'], coldmeat: ['bacon'], bacon: ['coldmeat', 'chorizo'], chorizo: ['bacon'], chips: ['potato'] };
export function swapOptions(meal, id, settings) {
  const banned = excludedFoods(settings); const old = FOOD[id];
  return FOODS.filter((f) => f.id !== id && (f.group === old.group || SWAPS[old.group]?.includes(f.group)) && !banned.has(f.id)
    && !meal.items.some((i) => i.id === f.id) && (f.cook ?? 0) <= settings.maxMinutes)
    .sort((a, b) => (b.group === old.group) - (a.group === old.group) || Math.abs(a.kcal - old.kcal) - Math.abs(b.kcal - old.kcal));
}
const MEAT_WORDS = ['chicken', 'turkey', 'beef', 'lamb', 'pork', 'steak', 'salmon', 'cod', 'tuna', 'prawn'];
export function swapIngredient(meal, id, newId, settings) {
  const old = meal.items.find((i) => i.id === id); const f = FOOD[newId]; const o = FOOD[id];
  if (!old || !swapOptions(meal, id, settings).some((x) => x.id === newId)) return { ok: false, reason: 'That swap isn\'t allowed.' };
  const same = f.group === o.group;
  const next = { id: newId, grams: Math.min(f.max, Math.max(f.min, old.grams)), min: Math.max(f.min, same ? Math.min(old.min, f.max) : f.min), max: f.max };
  if (next.min > next.max) next.min = f.min;
  const res = scaleItems(meal.items.map((i) => (i.id === id ? next : i)), meal.kcalTarget, meal.proteinTarget);
  if (!res.ok) return { ok: false, reason: `With ${shortName(f)}, this meal can only reach ${Math.floor(res.range[1])} kcal in sensible portions, and it needs ${Math.round(meal.kcalTarget)}. Try a different swap.` };
  const others = meal.items.filter((i) => i.id !== id).flatMap((i) => FOOD[i.id].tags);
  const words = [...o.aka, ...o.aka.map(norm), ...o.tags.filter((t) => MEAT_WORDS.includes(t) && !others.includes(t))].sort((a, b) => b.length - a.length);
  const newWord = f.tags.find((t) => MEAT_WORDS.includes(t)) ?? shortName(f);
  const rename = (s) => s.split(/(\{[^}]*\})/).map((part) => (part.startsWith('{') ? part.replace(`{${id}`, `{${newId}`)
    : part.replace(new RegExp(`\\b(${words.map((w) => w.replace(/[^\w ]/g, '')).join('|')})(e?s)?\\b`, 'gi'), (m) => (m[0] === m[0].toUpperCase() ? newWord[0].toUpperCase() + newWord.slice(1) : newWord)))).join('');
  let name = rename(meal.name);
  if (name === meal.name && !MINOR.has(o.group)) name = `${meal.name.replace(/ \(with .*\)$/, '')} (with ${shortName(f)})`;
  const steps = meal.steps.map(rename);
  if ((f.cook ?? 0) > (o.cook ?? 0) || !same) steps.push(`Swap note: this recipe was written for ${shortName(o)}. Follow the pack for ${shortName(f)}${f.cook ? `, and allow at least ${f.cook} minutes including cooking` : ''}.`);
  return { ok: true, meal: { ...meal, name, items: res.items, steps, minutes: Math.max(meal.minutes, f.cook ?? 0), edited: true } };
}

// ---------- Checking AI meals ----------
const TYPED_AMOUNT = /\b(\d+([.,/]\d+)?|a|an|one|two|three|four|half a)\s*(g|kg|ml|cl|l|oz|lb|lbs|grams?|kilos?|litres?|ounces?|pounds?|tbsps?|tsps?|tablespoons?|teaspoons?|cups?|handfuls?|cloves?|slices?|eggs?|tins?|cans?)\b/i;
const COOKED = /\b(fry|fried|grill|roast|bake|boil|simmer|poach|sear|brown|cook|stew|braise|steam|stir-?fry|griddle|barbecue|air-?fry)/i;
const UNDERCOOKED = /\b(medium[- ]rare|rare|blue|slightly pink|still pink|pink in the (middle|centre)|blush|raw in)\b/i;
const NOT_LUNCH = /\b(porridge|granola|muesli|cereal|pancakes?|waffles?|breakfast|brunch|fry[- ]?up|scrambled eggs?|french toast|eggy bread|smoothie|overnight oats)\b/i;
const closest = (id) => { const w = norm(String(id).replace(/_/g, ' ')).split(' '); return FOODS.map((f) => [f.id, w.filter((x) => has([f.name, ...f.tags, ...f.aka].join(' . '), x)).length]).filter((x) => x[1]).sort((a, b) => b[1] - a[1]).slice(0, 3).map((x) => x[0]); };

/**
 * Checks one AI meal against every rule, then scales it.
 * ctx: { recent, others, eggsRecently }. Returns { meal, errors, soft }. Soft issues are worth a retry but not a rejection.
 */
export function checkMeal(raw, slot, settings, ctx = {}) {
  const errors = []; const soft = []; const where = `Meal ${slot.slot} (${slot.kind})`;
  const err = (m) => errors.push(`${where}: ${m}`);
  if (!raw || typeof raw !== 'object' || typeof raw.name !== 'string' || !raw.name.trim() || !Array.isArray(raw.ingredients) || !raw.ingredients.length || !Array.isArray(raw.steps) || !raw.steps.length || !raw.steps.every((s) => typeof s === 'string' && s.trim())) {
    err('missing a name, ingredients or steps.'); return { errors, soft };
  }
  if (raw.ingredients.length > 20 || raw.steps.length > 12) { err('too long. Use at most 20 ingredients and 12 steps.'); return { errors, soft }; }
  const banned = excludedFoods(settings);
  const items = [];
  for (const g of raw.ingredients) {
    const f = Object.hasOwn(FOOD, g?.id) ? FOOD[g.id] : null; const grams = g?.grams;
    if (!f) { const c = closest(g?.id).filter((x) => !banned.has(x)); err(`"${String(g?.id).slice(0, 40)}" isn't in the food database. Use a substitute from the list${c.length ? `, such as ${c.join(' or ')}` : ''}.`); continue; }
    if (banned.has(f.id)) { err(`"${f.id}" is not allowed: ${banned.get(f.id)}. Replace it.`); continue; }
    if (typeof grams !== 'number' || !Number.isFinite(grams) || grams < f.min || grams > f.max) { err(`${f.id} portion of ${String(grams).slice(0, 12)}g is outside the allowed ${f.min}-${f.max}g.`); continue; }
    if (items.some((i) => i.id === f.id)) { err(`${f.id} is listed twice. List it once.`); continue; }
    const snap = (x) => Math.round(x / f.step) * f.step;
    items.push({ id: f.id, grams: snap(grams), base: snap(grams), min: Math.max(f.min, snap(grams * 0.5)), max: Math.min(f.max, snap(grams * 1.7) || f.step) });
  }
  if (errors.length) return { errors, soft };
  const minutes = Math.round(+raw.minutes);
  const text = [raw.name, raw.why ?? '', ...raw.steps].join(' . ').replace(/\{[^}]*\}/g, ' ');
  const bad = bannedWords(text, items, settings);
  if (bad.length) err(`the name or steps mention ${bad.join(', ')}, which I can't eat.`);
  const refs = raw.steps.join(' ').match(/\{[^}]*\}/g) ?? [];
  const ids = refs.map((x) => x.slice(1, -1).replace(/:name$/, ''));
  const wrong = ids.filter((x) => !items.some((i) => i.id === x));
  if (wrong.length) err(`steps use {${[...new Set(wrong)].join('}, {')}}, which isn't in the ingredient list.`);
  const unused = items.filter((i) => !refs.includes(`{${i.id}}`));
  if (unused.length) err(`steps never use {${unused.map((i) => i.id).join('}, {')}}. Every ingredient needs its placeholder in a step.`);
  const plain = raw.steps.map((s) => s.replace(/\{[^}]*\}/g, ' '));
  if (plain.some((s) => TYPED_AMOUNT.test(s))) err('steps contain a typed amount. Write only {food_id} and the app will fill in the grams.');
  const extra = unlistedFoods(raw.steps, items);
  if (extra.length) err(`steps mention ${extra.join(', ')}, which isn't in the ingredient list. Add it by ID or remove it.`);
  if (/\b(k?cals?|calories?|kj)\b/i.test(text)) err('don\'t mention calories.');
  if (!Number.isFinite(minutes) || minutes < 1) err('minutes must be a positive number.');
  else {
    if (minutes > settings.maxMinutes) err(`takes ${minutes} minutes, but the limit is ${settings.maxMinutes}.`);
    const slow = items.map((i) => FOOD[i.id]).filter((f) => (f.cook ?? 0) > minutes);
    if (slow.length) err(`${minutes} minutes is too short: ${slow.map((f) => `${f.id} needs at least ${f.cook}`).join(', ')}. Change the time or the ingredient.`);
  }
  const meats = items.map((i) => FOOD[i.id]).filter((f) => f.meat && f.state === 'raw');
  if (meats.length && !COOKED.test(plain.join(' '))) err('the steps never cook the raw meat, fish or eggs.');
  if (meats.some((f) => ['poultry', 'mince', 'pork'].includes(f.meat)) && UNDERCOOKED.test(plain.join(' ').replace(/\b(no|not|without)\s+(any\s+|longer\s+)?(pink|rare|raw)[^.,;]*/gi, ' '))) err('poultry, pork and mince must be cooked right through, never rare or pink.');
  if (/\b(wash|rinse)\b[^.]*\b(chicken|turkey|poultry)\b/i.test(plain.join('. '))) err('never wash raw poultry.');
  if (slot.kind !== 'breakfast') {
    if (NOT_LUNCH.test(text) || items.some((i) => i.id === 'oats')) err(`${slot.kind} must not be breakfast food.`);
    const t = totals(items); const weight = items.reduce((n, i) => n + (MINOR.has(FOOD[i.id].group) ? 0 : i.grams), 0);
    if (slot.kind === 'lunch' && (t.protein < Math.min(25, slot.kcalTarget * 0.035) || weight < Math.min(300, slot.kcalTarget * 0.4))) err('lunch isn\'t filling enough. Add protein and a bigger base of carbs or veg.');
  }
  if (items.some((i) => i.id === 'eggs') && settings.eggs === 'occasionally') {
    if (ctx.eggsRecently) err('I had eggs in the last two days. Use a different protein.');
    else if ((ctx.others ?? []).some((m) => m.items.some((i) => i.id === 'eggs'))) err('only one meal a day can use eggs.');
  }
  // With only a few foods in the house, a similar meal is fine, but not the same dish.
  const repeat = ctx.limited ? sameDish : isRepeat;
  if (!ctx.limited && isRepeat({ name: raw.name, items }, ctx.recent ?? [])) err('too similar to a meal from the last 3 days. Suggest something different.');
  if (repeat({ name: raw.name, items }, ctx.others ?? [])) err('too similar to another meal today.');
  const res = scaleItems(items, slot.kcalTarget, slot.proteinTarget);
  if (!res.ok) err(slot.kcalTarget > res.range[1] ? 'portions are too small to reach the meal\'s energy target, even scaled up. Add or increase energy-dense ingredients.' : slot.kcalTarget < res.range[0] ? 'portions are too big for the meal\'s energy target, even scaled down. Remove or reduce ingredients.' : 'the portions can\'t be balanced. Add one more flexible ingredient, such as oil or rice.');
  if (errors.length) return { errors, soft };
  if (slot.proteinTarget && totals(res.items).protein < slot.proteinTarget * 0.85) soft.push(`${where}: protein is ${Math.round(totals(res.items).protein)}g and the goal is ${Math.round(slot.proteinTarget)}g. Use more lean meat, fish or another protein.`);
  return { errors, soft, meal: { uid: uid(), slot: slot.slot, time: slot.time, kind: slot.kind, kcalTarget: slot.kcalTarget, proteinTarget: slot.proteinTarget, name: raw.name.trim().slice(0, 90), source: 'ai', minutes, tags: [], why: typeof raw.why === 'string' ? raw.why.slice(0, 200) : '', items: res.items, steps: raw.steps.map((s) => s.trim().replace(/^(step\s*)?\d+[.):]\s*/i, '').slice(0, 500)) } };
}

// ---------- Chat without AI ----------
const STAPLES = new Set(['fat', 'spice', 'aromatic', 'stock', 'citrus', 'herb', 'flour', 'vinegar', 'puree', 'savourysauce']);
export function whichSlots(msg, meals) {
  const m = msg.toLowerCase();
  const hit = meals.filter((x) => m.includes(x.kind) || m.includes(x.time) || (/\b(first|1st)\b/.test(m) && x.slot === 0) || (/\b(second|2nd)\b/.test(m) && x.slot === 1));
  return hit.map((x) => x.slot);
}
/** Handles simple chat requests with built-in recipes. Edits the current plan; never starts again. */
export const ONLY_HAVE = /\bonly (?:have|got)\s+(.+)/i;
export function localChat(msg, plan, settings, ctx = {}) {
  const m = msg.toLowerCase(); const named = whichSlots(msg, plan.meals);
  const size = /\b(bigger|larger|more filling|increase)\b/.test(m) ? 1 : /\b(smaller|lighter|less|reduce)\b/.test(m) ? -1 : 0;
  if (size && named.length && plan.meals.length > 1) {
    const step = 10 * size; const others = plan.meals.length - named.length;
    if (others) {
      const meals = settings.meals.map((x, i) => ({ ...x, share: Math.max(5, named.includes(i) ? x.share + step / named.length : x.share - step / others) }));
      const next = cleanSettings({ ...settings, meals });
      const r = refit(plan, next);
      return r.ok ? { ok: true, plan: r.plan, shares: next.meals.map((x) => x.share), reply: `Done. ${plan.meals[named[0]].kind[0].toUpperCase()}${plan.meals[named[0]].kind.slice(1)} is now ${Math.round(next.meals[named[0]].share)}% of your day, and the total is unchanged.` } : { ok: false, reply: r.reason };
    }
  }
  let filter; let label; let slots = named;
  const only = m.match(ONLY_HAVE);
  if (only) {
    const have = only[1].split(/,|\band\b|&|\+/).map((x) => x.replace(/[^a-z ]/g, '').trim()).filter(Boolean);
    filter = (r) => r.items.every((i) => STAPLES.has(FOOD[i.id].group) || have.some((h) => foodMatches(FOOD[i.id], h))) && have.some((h) => r.items.some((i) => foodMatches(FOOD[i.id], h)));
    label = `${have.join(' and ')} (plus basics such as oil and stock)`; slots = named.length ? named : [plan.meals.at(-1).slot];
  } else {
    const tags = [...new Set(RECIPES.flatMap((r) => r.tags))].filter((t) => has(m, t));
    const foods = FOODS.filter((f) => f.aka.some((a) => has(m, a)));
    if (!tags.length && !foods.length) return { ok: false, reply: 'The AI isn\'t available, so I can only handle simple requests such as "something spicy", "make lunch bigger" or "I only have chicken and rice".' };
    filter = (r) => tags.every((t) => r.tags.includes(t)) && (!foods.length || r.items.some((i) => foods.some((f) => f.id === i.id)));
    label = [...tags, ...new Set(foods.map((f) => f.aka.at(-1)))].join(', '); if (!slots.length) slots = [plan.meals.at(-1).slot];
  }
  const keep = plan.meals.filter((x) => !slots.includes(x.slot));
  const res = planDay(settings, { ...ctx, keep, filter, limited: !!only, avoid: plan.meals });
  const already = only && keep.find((x) => filter(x));
  if (!res.ok && already) return { ok: false, reply: `Your ${already.kind} already uses only ${label}, and I don't have another built-in recipe that does.` };
  if (!res.ok) return { ok: false, reply: `I couldn't find a built-in recipe for ${label}. ${res.suggestions[0] ?? ''}`.trim() };
  return { ok: true, plan: res.plan, warnings: res.warnings, reply: `Changed ${slots.map((s) => plan.meals.find((x) => x.slot === s).kind).join(' and ')} to match: ${label}.` };
}
