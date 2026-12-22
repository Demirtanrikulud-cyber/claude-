# Meal Day

A phone-first web app that plans a day of meals to a calorie target. Claude invents the meals. Code checks every one, works out all the numbers and scales the portions to within 1% of the target.

## Set up

Needs [Node.js](https://nodejs.org) 20.12 or newer.

1. `npm install`
2. `cp .env.example .env` (Windows: `copy .env.example .env`), then paste your key after `ANTHROPIC_API_KEY=`. Create one at https://platform.claude.com/.
3. `npm start`, then open http://localhost:3000.
4. **On your phone:** join the same Wi-Fi and open the "On your phone" address printed in the terminal. If it doesn't load, allow Node through your computer's firewall.

Without a key the app still works, using built-in recipes. Only run it on a network you trust: anyone on the same Wi-Fi can open it and use your API credit (capped at 40 AI requests every 10 minutes).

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

All 142 foods use USDA National Nutrient Database SR28 values. Each entry records its NDB number, USDA description and whether the weight is raw, dry, cooked or ready to eat. The values came from a third-party copy of SR28 (npm `fda-nutrient-database` 1.0.2), and haven't been compared with the USDA website or UK CoFID.

These five use the closest USDA food because there was no true UK match, so they're marked unverified in the app: **pork sausages, back bacon, chorizo, beef gravy granules, chilli jam**. Check the packet.

To rebuild after editing `data/food-spec.txt`: `npm run build:foods -- <folder with ABBREV.txt and FOOD_DES.txt>`.

## Limits

Brands vary, so always read the label if you have an allergy. This is a planning tool, not medical advice.
