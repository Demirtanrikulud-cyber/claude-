import { FOOD } from './shared/foods.js';
import * as E from './shared/engine.js';

const $ = (s, r = document) => r.querySelector(s);
const esc = E.esc;
const n0 = (x) => Math.round(x).toLocaleString('en-GB');
const cap = (s) => s[0].toUpperCase() + s.slice(1);

// ---------- Saved state ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(`mealday.${k}`)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(`mealday.${k}`, JSON.stringify(v)); } catch { toast('Your browser is blocking storage, so changes won\'t be saved.'); } };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const S = {
  settings: E.cleanSettings(load('settings', E.DEFAULTS)), ratings: load('ratings', []), favourites: load('favourites', []),
  history: load('history', {}), plan: load('plan', null), ticks: load('ticks', []), chat: load('chat', []),
};
// Foods can change between versions of the app, so drop anything saved that no longer matches.
const known = (m) => m?.items?.every((i) => FOOD[i.id]) && Array.isArray(m.steps);
if (S.plan && !(S.plan.meals?.length && S.plan.meals.every(known))) S.plan = null;
S.favourites = S.favourites.filter(known);
let tab = 'today'; let busy = null; let ai = false; let messages = { notes: [], warnings: [], fail: null }; const open = new Set();

function newDay() {
  if (S.plan && S.plan.date !== today()) { S.plan = null; S.chat = []; S.ticks = []; save('plan', null); save('chat', []); save('ticks', []); messages = { notes: [], warnings: [], fail: null }; return true; }
  return false;
}
function setPlan(plan, extra = {}) {
  S.plan = { ...plan, date: today() }; save('plan', S.plan);
  S.history[today()] = plan.meals.map((m) => ({ name: m.name, recipeId: m.recipeId, items: m.items.map((i) => ({ id: i.id })) }));
  for (const d of Object.keys(S.history).sort().slice(0, -14)) delete S.history[d];
  save('history', S.history);
  const ids = new Set(plan.meals.flatMap((m) => m.items.map((i) => i.id)));
  S.ticks = S.ticks.filter((t) => ids.has(t)); save('ticks', S.ticks);
  messages = { notes: extra.notices ?? [], warnings: extra.warnings ?? [...E.warningsFor(S.settings), ...E.proteinWarning(plan, S.settings)], fail: null };
}
const context = () => ({ recent: E.recentMeals(S.history, today()), eggsRecently: E.eggsRecently(S.history, today()), ratings: S.ratings, favourites: S.favourites, avoid: S.plan?.meals ?? [] });

// ---------- Making and changing plans ----------
function fail(r) { messages = { notes: r.notices ?? [], warnings: r.warnings ?? [], fail: { reasons: r.reasons ?? ['Something went wrong.'], suggestions: r.suggestions ?? [] } }; }
async function ask(mode, extra = {}) {
  const c = context();
  const res = await fetch('/api/ai', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mode, settings: S.settings, plan: S.plan, chat: S.chat.slice(-6), recent: c.recent, eggsRecently: c.eggsRecently, taste: E.tasteSummary(S.ratings, S.favourites), ratings: S.ratings.slice(-200), favourites: S.favourites.slice(-50), ...extra }) });
  const data = await res.json();
  if (!res.ok && !data.reasons) throw new Error('bad response');
  return data;
}
async function work(label, fn) {
  if (busy) return;
  const started = Date.now(); busy = { label, secs: 0 }; render();
  const timer = setInterval(() => { busy.secs = Math.round((Date.now() - started) / 1000); const el = $('#secs'); if (el) el.textContent = `${busy.secs}s`; }, 1000);
  try { await fn(); } catch (e) { console.error(e); fail({ reasons: ['Something went wrong. Your saved plan hasn\'t changed.'] }); } finally { clearInterval(timer); busy = null; render(); }
}
function builtIn(keep = [], notices = []) {
  const r = E.planDay(S.settings, { ...context(), keep });
  if (r.ok) setPlan(r.plan, { ...r, notices }); else fail({ ...r, notices });
}
const OFFLINE = 'The app\'s server can\'t be reached, so I used built-in recipes.';
const curate = () => work('Inventing your meals…', async () => {
  let r; try { r = await ask('curate'); } catch { return builtIn([], [OFFLINE]); }
  if (r.ok) setPlan(r.plan, r); else fail(r);
});
const regenerate = () => (S.plan?.meals.some((m) => m.source === 'ai') && ai ? curate() : (builtIn(), render(), toast('New day ready')));
const swapMeal = (slot) => (ai ? work('Finding a different meal…', async () => {
  let r; try { r = await ask('swap', { slot }); } catch { return builtIn(S.plan.meals.filter((m) => m.slot !== slot), [OFFLINE]); }
  if (r.ok) setPlan(r.plan, r); else fail(r);
}) : (builtIn(S.plan.meals.filter((m) => m.slot !== slot)), render()));
const sendChat = (text) => work('Working on it…', async () => {
  let r;
  try { r = await ask('chat', { message: text }); } catch { r = { ...E.localChat(text, S.plan, S.settings, context()), notices: [OFFLINE] }; if (!r.ok) r = { ...r, ok: true, plan: S.plan }; }
  S.chat.push({ role: 'me', text }, { role: 'you', text: r.ok ? (r.reply || 'Done.') : r.reasons.join(' ') }); S.chat = S.chat.slice(-12); save('chat', S.chat);
  if (!r.ok) return;
  if (r.shares) { S.settings = E.cleanSettings({ ...S.settings, meals: S.settings.meals.map((m, i) => ({ ...m, share: r.shares[i] })) }); save('settings', S.settings); }
  setPlan(r.plan, r);
});
/** After a settings change: keep the meals that still work, resize them, and replace only the rest. */
function applySettings() {
  save('settings', S.settings);
  const stuck = !S.plan && messages.fail; // No plan fitted before, so see if one does now.
  messages = { notes: [], warnings: E.warningsFor(S.settings), fail: null };
  if (stuck) return builtIn();
  if (!S.plan) return;
  const banned = E.excludedFoods(S.settings); const same = S.plan.meals.length === S.settings.meals.length; const slots = E.slotsOf(S.settings);
  const keep = !same ? [] : S.plan.meals.filter((m) => slots[m.slot].kind === m.kind && m.minutes <= S.settings.maxMinutes && !m.items.some((i) => banned.has(i.id)) && !E.bannedWords([m.name, ...m.steps].join(' . ').replace(/\{[^}]*\}/g, ' '), m.items, S.settings).length)
    .flatMap((m) => { const r = E.refitMeals([m], S.settings); return r.ok ? r.meals : []; });
  if (keep.length === S.settings.meals.length) return setPlan({ meals: keep });
  builtIn(keep, ['Your settings changed, so I replaced the meals that no longer fit.']);
  // Never leave a plan on screen that breaks a new allergy or dislike.
  if (messages.fail) { S.plan = null; save('plan', null); }
}

// ---------- Screens ----------
const RATED = (m) => S.ratings.find((r) => E.norm(r.name) === E.norm(m.name))?.vote;
const SAVED = (m) => S.favourites.some((f) => E.norm(f.name) === E.norm(m.name));
const notesHtml = () => [
  messages.fail ? `<div class="note bad" role="alert"><b>I couldn't make that plan</b>${messages.fail.reasons.map((r) => `<p>${esc(r)}</p>`).join('')}${messages.fail.suggestions.length ? `<p><b>Try this:</b> ${messages.fail.suggestions.map(esc).join(' ')}</p>` : ''}</div>` : '',
  ...messages.warnings.map((w) => `<div class="note">${esc(w)}</div>`), ...messages.notes.map((w) => `<div class="note info">${esc(w)}</div>`)].join('');

function mealHtml(m) {
  const t = E.totals(m.items); const vote = RATED(m); const flagged = m.items.map((i) => FOOD[i.id]).filter((f) => f.flag || f.note);
  const isOpen = (k) => (open.has(`${m.uid}${k}`) ? 'open' : '');
  return `<article class="card" data-slot="${m.slot}">
  <p class="dim small" style="margin:0 0 4px">${esc(m.time)} · ${cap(m.kind)} · ${m.source === 'ai' ? 'AI idea' : m.source === 'saved' ? 'Saved' : 'Built-in'}${m.edited ? ', edited' : ''}</p>
  <h2>${esc(m.name)}</h2>
  <p class="meta num"><span><b>${n0(t.kcal)}</b> kcal</span><span><b>${n0(t.protein)}g</b> protein</span><span>${m.minutes} min</span></p>
  ${m.why ? `<p class="dim">${esc(m.why)}</p>` : ''}
  <details data-key="${m.uid}i" ${isOpen('i')}><summary>Ingredients</summary>
    <ul class="list">${m.items.map((i) => `<li><button class="ing" data-act="swap-item" data-id="${i.id}" aria-label="Swap ${esc(FOOD[i.id].name)}"><span>${esc(FOOD[i.id].name)}${FOOD[i.id].flag ? ' *' : ''}<span class="amt num">${esc(E.amount(i))} ${FOOD[i.id].state === 'ready to eat' ? '' : esc(FOOD[i.id].state)}</span></span><span class="num">${n0(E.itemKcal(i))} kcal</span><span class="go">Swap</span></button></li>`).join('')}</ul>
    <p class="sum num"><span>Total</span><span>${n0(t.kcal)} kcal</span></p>
    ${flagged.map((f) => `<p class="dim small">${f.flag ? '* ' : ''}<b>${esc(f.name)}:</b> ${f.flag ? 'unverified value. ' : ''}${esc(f.flag ?? f.note)}.</p>`).join('')}
  </details>
  <details data-key="${m.uid}s" ${isOpen('s')}><summary>Method</summary>
    <ol class="steps">${E.renderSteps(m).map((s) => `<li>${esc(s)}</li>`).join('')}</ol>
    ${E.safetyNotes(m).length ? `<h3>Cook it safely</h3>${E.safetyNotes(m).map((s) => `<p class="small">${esc(s)}</p>`).join('')}` : ''}
  </details>
  <div class="actions">
    <button class="btn ${vote === 1 ? 'on' : ''}" data-act="up" aria-pressed="${vote === 1}">👍 Like</button><button class="btn ${vote === -1 ? 'on' : ''}" data-act="down" aria-pressed="${vote === -1}">👎 Not for me</button>
    <button class="btn" data-act="swap-meal" ${busy ? 'disabled' : ''}>Swap meal</button><button class="btn ${SAVED(m) ? 'on' : ''}" data-act="fav" aria-pressed="${SAVED(m)}">${SAVED(m) ? 'Saved' : 'Save'}</button>
  </div></article>`;
}
const VIEWS = {
  today() {
    const date = new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
    const t = S.plan && E.dayTotals(S.plan);
    const bar = (v, g) => `<div class="bar"><i class="${v < g * 0.95 ? 'low' : ''}" style="width:${Math.min(100, (v / g) * 100)}%"></i></div>`;
    return `<h1>${date}</h1>
    ${t ? `<div class="totals num"><div><div class="big">${n0(t.kcal)}</div><span class="dim">of ${n0(S.settings.target)} kcal</span>${bar(t.kcal, S.settings.target)}</div><div><div class="big">${n0(t.protein)}g</div><span class="dim">${S.settings.protein ? `of ${S.settings.protein}g protein` : 'protein'}</span>${S.settings.protein ? bar(t.protein, S.settings.protein) : ''}</div></div>` : `<p class="dim">${n0(S.settings.target)} kcal over ${S.settings.meals.length} meal${S.settings.meals.length > 1 ? 's' : ''}, made from foods you like.</p>`}
    <div class="row"><button class="btn primary" data-act="curate" ${busy ? 'disabled' : ''}>Curate my day</button><button class="btn" data-act="regen" ${busy ? 'disabled' : ''}>${S.plan ? 'Regenerate day' : 'Quick plan'}</button></div>
    ${busy ? `<div class="note info busy" role="status"><span>${esc(busy.label)} <span id="secs" class="dim num" aria-hidden="true">${busy.secs}s</span></span></div>` : ''}
    ${!ai && !busy && !S.plan ? '<p class="dim small">AI is off until you add an API key, so both buttons use built-in recipes for now.</p>' : ''}
    ${notesHtml()}
    ${S.plan ? S.plan.meals.map(mealHtml).join('') : ''}
    ${S.chat.length ? `<section class="log" aria-label="Chat">${S.chat.map((c) => `<p class="${c.role === 'me' ? 'me' : ''}">${esc(c.text)}</p>`).join('')}</section>` : ''}`;
  },
  shopping() {
    if (!S.plan) return '<h1>Shopping list</h1><p class="dim">Make a plan first and everything you need will be listed here.</p>';
    const list = E.shoppingList(S.plan); const aisles = [...new Set(list.map((i) => i.aisle))];
    return `<div class="top"><h1>Shopping list</h1><button class="btn" data-act="copy">Copy list</button></div><p class="dim num">${S.ticks.length} of ${list.length} ticked</p>
    ${aisles.map((a) => `<h3>${a}</h3><ul class="list">${list.filter((i) => i.aisle === a).map((i) => `<li><label class="tick"><input type="checkbox" data-tick="${i.id}" ${S.ticks.includes(i.id) ? 'checked' : ''}><span>${esc(i.name)}</span><span class="num">${esc(i.amount)}</span></label></li>`).join('')}</ul>`).join('')}`;
  },
  saved() {
    return `<h1>Saved meals</h1>${S.favourites.length ? '' : '<p class="dim">Tap Save on a meal and it will appear here.</p>'}
    ${S.favourites.map((f, n) => `<article class="card"><h2>${esc(f.name)}</h2><p class="meta"><span>${f.minutes} min</span><span>${f.items.slice(0, 4).map((i) => esc(E.shortName(FOOD[i.id]))).join(', ')}</span></p>
    <div class="chips">${S.settings.meals.map((m, slot) => `<button class="btn" data-act="use" data-n="${n}" data-slot="${slot}">Use at ${m.time}</button>`).join('')}<button class="btn" data-act="unsave" data-n="${n}">Remove</button></div></article>`).join('')}`;
  },
  settings() {
    const s = S.settings; const sum = Math.round(s.meals.reduce((t, m) => t + Math.round(m.share), 0));
    const terms = (key, label, hint) => `<div class="lab" id="l-${key}">${label}</div><div class="chips">${s[key].map((x, i) => (key === 'allergies' && Object.values(E.ALLERGENS).some((a) => a[0] === x) ? '' : `<button class="chip" data-act="remove" data-key="${key}" data-i="${i}" aria-label="Remove ${esc(x)}">${esc(x)}<span class="x">✕</span></button>`)).join('')}</div>
      <form class="row" data-add="${key}"><input name="term" maxlength="60" aria-labelledby="l-${key}" placeholder="${hint}" enterkeyhint="done"><button class="btn" style="flex:none">Add</button></form>`;
    const unknown = E.unmatchedTerms([...s.hate, ...s.allergies]);
    return `<h1>Settings</h1>${notesHtml()}
    <div class="two"><label class="field"><span>Calories a day</span><input type="number" inputmode="numeric" data-set="target" min="1000" max="6000" value="${s.target}"></label>
    <label class="field"><span>Protein, g (optional)</span><input type="number" inputmode="numeric" data-set="protein" min="0" max="400" value="${s.protein || ''}" placeholder="No target"></label></div>
    <div class="lab">Meals: time and share of calories (%)</div>
    ${s.meals.map((m, i) => `<div class="mealrow"><input type="time" data-time="${i}" value="${m.time}" aria-label="Meal ${i + 1} time"><input type="number" inputmode="numeric" data-share="${i}" min="5" max="100" value="${Math.round(m.share)}" aria-label="Meal ${i + 1} share, percent"><button class="btn" data-act="del-meal" data-i="${i}" aria-label="Remove meal ${i + 1}" ${s.meals.length === 1 ? 'disabled' : ''}>✕</button></div>`).join('')}
    <div class="row"><button class="btn" data-act="add-meal" ${s.meals.length >= 6 ? 'disabled' : ''}>Add a meal</button><button class="btn" data-act="even">Split evenly</button></div>
    ${s.meals.length > 2 ? `<p class="dim small">The shares are rebalanced to 100% when you change one${sum !== 100 ? ' (rounded here)' : ''}.</p>` : ''}
    <label class="field"><span>Longest cooking time per meal, minutes</span><input type="number" inputmode="numeric" data-set="maxMinutes" min="5" max="240" value="${s.maxMinutes}"></label>
    <label class="field"><span>Eggs</span><select data-set="eggs">${[['never', 'Never'], ['occasionally', 'Occasionally, not every day'], ['any', 'Any time']].map(([v, l]) => `<option value="${v}" ${s.eggs === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <div class="card">${terms('love', 'Foods I love', 'e.g. salmon')}</div>
    <div class="card">${terms('hate', 'Foods I hate', 'e.g. mushrooms')}<p class="dim small">Never used, even inside sauces and stock. For an exception, write “jam (except chilli jam)”.</p></div>
    <div class="card"><div class="lab">Allergies</div><div class="chips">${Object.values(E.ALLERGENS).map(([l]) => `<button class="chip ${s.allergies.includes(l) ? 'on' : ''}" data-act="allergy" data-l="${l}" aria-pressed="${s.allergies.includes(l)}">${l}</button>`).join('')}</div>${terms('allergies', 'Something else', 'e.g. kiwi')}
    <p class="note small">Ingredients vary by brand, so always check the label. This app can't guarantee a meal is free from an allergen.</p></div>
    ${unknown.length ? `<p class="dim small">Not in the food database: ${unknown.map((u) => esc(u)).join(', ')}. The AI is still told to avoid ${unknown.length > 1 ? 'them' : 'it'}, and any recipe mentioning ${unknown.length > 1 ? 'them' : 'it'} is rejected.</p>` : ''}
    <p class="dim small">Calories come from USDA data for raw, dry or ready-to-eat weights, as shown on each ingredient. This is a planning tool, not medical advice.</p>
    <button class="btn" data-act="reset">Reset settings to my defaults</button>`;
  },
};
function render() {
  document.body.classList.toggle('has-chat', tab === 'today' && !!S.plan);
  $('#chat').hidden = !(tab === 'today' && S.plan); $('#chat button').disabled = !!busy;
  $('#view').innerHTML = VIEWS[tab]();
  for (const b of document.querySelectorAll('#tabs button')) b.toggleAttribute('aria-current', b.dataset.tab === tab);
}
let toastTimer;
function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600); }

async function copyText(text) {
  // The clipboard API only works on https or localhost. On a phone over Wi-Fi it's http, so use the older method there.
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
  const ta = document.createElement('textarea'); ta.value = text; ta.style.cssText = 'position:fixed;top:0;opacity:0'; document.body.append(ta); ta.select(); ta.setSelectionRange(0, text.length);
  let ok = false; try { ok = document.execCommand('copy'); } catch { /* not supported */ } ta.remove(); return ok;
}
function swapSheet(meal, id) {
  const options = E.swapOptions(meal, id, S.settings).map((f) => ({ f, r: E.swapIngredient(meal, id, f.id, S.settings) })).filter((x) => x.r.ok).slice(0, 14);
  const d = $('#sheet');
  d.innerHTML = `<div class="top"><h2>Swap ${esc(E.shortName(FOOD[id]))}</h2><button class="btn" data-close>Close</button></div><p class="dim">Portions are rebalanced so the meal stays at ${n0(meal.kcalTarget)} kcal.</p>
  ${options.length ? `<ul class="list">${options.map(({ f, r }) => `<li><button class="ing" data-new="${f.id}"><span>${esc(f.name)}<span class="amt num">${esc(E.amount(r.meal.items.find((i) => i.id === f.id)))}</span></span><span class="num dim">${n0(E.totals(r.meal.items).protein)}g protein</span><span class="go">Use</span></button></li>`).join('')}</ul>` : '<p>Nothing else fits this recipe and your exclusions. Try swapping the whole meal.</p>'}`;
  d.onclick = (e) => {
    if (e.target === d || e.target.closest('[data-close]')) return d.close();
    const b = e.target.closest('[data-new]'); if (!b) return;
    const pick = options.find((x) => x.f.id === b.dataset.new);
    d.close(); setPlan({ meals: S.plan.meals.map((m) => (m.uid === meal.uid ? pick.r.meal : m)) }); render(); toast('Swapped and rebalanced');
  };
  d.showModal();
}
function rate(m, vote) {
  const now = RATED(m); S.ratings = S.ratings.filter((r) => E.norm(r.name) !== E.norm(m.name));
  if (now !== vote) S.ratings.push({ name: m.name, ids: m.items.map((i) => i.id), vote, date: today() });
  S.ratings = S.ratings.slice(-300); save('ratings', S.ratings); render(); toast(now === vote ? 'Rating removed' : vote > 0 ? 'Noted. More like this.' : 'Noted. Less like this.');
}
function useFavourite(f, slot) {
  const bad = f.items.find((i) => E.excludedFoods(S.settings).has(i.id));
  if (bad) return toast(`It contains ${E.shortName(FOOD[bad.id])}, which you now exclude`);
  const r = E.refitMeals([{ ...f, slot, uid: Math.random().toString(36).slice(2), source: 'saved' }], S.settings);
  if (!r.ok) return toast(r.reason);
  const keep = S.plan?.meals.length === S.settings.meals.length ? S.plan.meals.filter((m) => m.slot !== slot) : [];
  if (keep.some((m) => E.norm(m.name) === E.norm(f.name))) return toast('That meal is already in today\'s plan');
  builtIn([...keep, ...r.meals]); tab = 'today'; render(); scrollTo(0, 0);
}
function changeMeals(meals) { S.settings = E.cleanSettings({ ...S.settings, meals }); applySettings(); render(); }

const ACTIONS = {
  curate, regen: regenerate, 'swap-meal': (b, m) => swapMeal(m.slot), 'swap-item': (b, m) => swapSheet(m, b.dataset.id), up: (b, m) => rate(m, 1), down: (b, m) => rate(m, -1),
  fav: (b, m) => { if (SAVED(m)) S.favourites = S.favourites.filter((f) => E.norm(f.name) !== E.norm(m.name)); else S.favourites.push(structuredClone(m)); save('favourites', S.favourites); render(); toast(SAVED(m) ? 'Saved' : 'Removed from saved'); },
  copy: async () => { const list = E.shoppingList(S.plan).filter((i) => !S.ticks.includes(i.id)); toast(await copyText(list.map((i) => `${i.name}: ${i.amount}`).join('\n')) ? 'Copied what\'s left to buy' : 'Copying is blocked in this browser'); },
  use: (b) => useFavourite(S.favourites[b.dataset.n], +b.dataset.slot), unsave: (b) => { S.favourites.splice(b.dataset.n, 1); save('favourites', S.favourites); render(); },
  remove: (b) => { S.settings[b.dataset.key] = S.settings[b.dataset.key].filter((_, i) => i !== +b.dataset.i); applySettings(); render(); },
  allergy: (b) => { const l = b.dataset.l; S.settings.allergies = S.settings.allergies.includes(l) ? S.settings.allergies.filter((x) => x !== l) : [...S.settings.allergies, l]; applySettings(); render(); },
  'add-meal': () => { const m = S.settings.meals; const used = m.map((x) => x.time); const time = ['15:30', '20:30', '10:45', '12:30', '18:30', '21:45', '08:00'].find((t) => !used.includes(t)); const share = 100 / (m.length + 1); changeMeals([...m.map((x) => ({ ...x, share: x.share * (1 - share / 100) })), { time, share }]); },
  'del-meal': (b) => changeMeals(S.settings.meals.filter((_, i) => i !== +b.dataset.i)), even: () => changeMeals(S.settings.meals.map((m) => ({ ...m, share: 1 }))),
  reset: () => { if (confirm('Reset all settings? Ratings and saved meals stay.')) { S.settings = E.cleanSettings(E.DEFAULTS); applySettings(); render(); } },
};
document.addEventListener('click', (e) => {
  const t = e.target.closest('#tabs button'); if (t) { tab = t.dataset.tab; render(); scrollTo(0, 0); return; }
  const b = e.target.closest('#view [data-act]'); if (!b || b.disabled) return;
  if (busy) return toast('Hang on, still working on your plan');
  const card = b.closest('[data-slot]'); ACTIONS[b.dataset.act](b, S.plan?.meals.find((m) => m.slot === +card?.dataset.slot));
});
document.addEventListener('toggle', (e) => { const k = e.target.dataset?.key; if (k) open[e.target.open ? 'add' : 'delete'](k); }, true);
document.addEventListener('change', (e) => {
  const d = e.target.dataset;
  if (d.tick) { S.ticks = e.target.checked ? [...S.ticks, d.tick] : S.ticks.filter((x) => x !== d.tick); save('ticks', S.ticks); $('#view p.num').textContent = `${S.ticks.length} of ${E.shoppingList(S.plan).length} ticked`; return; }
  if (!(d.set || d.time || d.share)) return;
  if (busy) { render(); return toast('Hang on, still working on your plan'); }
  if (d.set) { S.settings = E.cleanSettings({ ...S.settings, [d.set]: e.target.value }); applySettings(); render(); } else if (d.time) changeMeals(S.settings.meals.map((m, i) => (i === +d.time ? { ...m, time: e.target.value || m.time } : m)));
  else if (d.share) {
    const v = Math.min(S.settings.meals.length > 1 ? 95 : 100, Math.max(5, +e.target.value || 5)); const rest = 100 - S.settings.meals[d.share].share;
    changeMeals(S.settings.meals.map((m, i) => ({ ...m, share: i === +d.share ? v : rest ? (m.share / rest) * (100 - v) : 100 })));
  }
});
document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (busy) return toast('Hang on, still working on your plan');
  if (e.target.id === 'chat') { const i = $('#chat-input'); const text = i.value.trim(); if (text && S.plan) { i.value = ''; i.blur(); sendChat(text).then(() => $('.log')?.lastElementChild?.scrollIntoView({ block: 'center' })); } return; }
  const key = e.target.dataset.add; const v = e.target.term.value.trim();
  if (v && !S.settings[key].some((x) => E.norm(x) === E.norm(v))) { S.settings = E.cleanSettings({ ...S.settings, [key]: [...S.settings[key], v] }); applySettings(); render(); $(`[data-add="${key}"] input`)?.focus(); }
});
document.addEventListener('visibilitychange', () => { if (!document.hidden && !busy && newDay()) render(); });

newDay();
if (S.plan) messages.warnings = [...E.warningsFor(S.settings), ...E.proteinWarning(S.plan, S.settings)];
render();
fetch('/api/status').then((r) => r.json()).then((r) => { ai = !!r.ai; if (!busy && tab === 'today') render(); }).catch(() => {});
