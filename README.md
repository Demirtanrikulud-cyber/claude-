# Meal Day

A phone-first web app that plans a day of meals to a calorie target. Claude invents the meals. Code checks every one, works out all the numbers and scales the portions to within 1% of the target.

## Set up

Needs [Node.js](https://nodejs.org) 20.12 or newer.

1. `npm install`
2. `cp .env.example .env` (Windows: `copy .env.example .env`), then paste your key after `ANTHROPIC_API_KEY=`. Create one at https://platform.claude.com/.
3. `npm start`, then open http://localhost:3000.
4. **On your phone:** join the same Wi-Fi and open the "On your phone" address printed in the terminal. If it doesn't load, allow Node through your computer's firewall.

Without a key the app still works, using built-in recipes. Only run it on a network you trust: anyone on the same Wi-Fi can open it and use your API credit (capped at 40 AI requests every 10 minutes).

## Version without AI

`npm run build:no-ai` makes `docs/`: the same app with the AI parts switched off. It needs no key or server, installs to a phone home screen and works offline. GitHub Pages can serve it from the `docs` folder.

## Tests

- `npm test`: 400 random days, 700+ ingredient swaps and mocked AI failures. No key needed.
- `npm run test:live`: 3 checks against the real API (retries can add a few more requests). Needs your key.

## How it fits together

| File | Job |
|---|---|
| `config.js` | Model name (`MODEL`), effort, retries, port |
| `lib/claude.js` | The only file that calls the API |
| `lib/ai.js` | Prompts, checks on replies, retries, fallback |
| `public/shared/engine.js` | Exclusions, scaling, totals, shopping list. Used by the server and the browser |
| `public/shared/recipes.js` | Built-in recipes |
| `public/shared/foods.js` | Food database, generated from `data/food-spec.txt` |

Settings, ratings, favourites and the current plan stay in your browser's localStorage. When you use an AI feature, your settings, plan, recent meals and taste summary are sent to the Claude API.

## Food data

142 foods, per 100g, copied from the official files on 22 December 2026. Each entry records its source, food code and whether the weight is raw, dry, cooked or ready to eat.

- **USDA SR Legacy (April 2018)** for 126 foods. Carbs include fibre.
- **UK CoFID 2021** for 16 foods that differ in the UK: sausages, bacon, chorizo, ham, breads, naan, pitta, wraps, egg noodles, hummus, mayonnaise, ketchup, coconut milk and gravy granules. Carbs exclude fibre.

**Chilli jam is unverified.** Neither source lists it, so it uses USDA's general jam value. Check your jar.

To change a food, edit `data/food-spec.txt` (portions, allergens, tags) or `data/food-values.txt` (nutrition), then run `npm run build:foods`.

The interface uses the Barlow typeface (SIL Open Font License, `public/fonts/LICENSE.txt`).

## Limits

Brands vary, so always read the label if you have an allergy. This is a planning tool, not medical advice.
