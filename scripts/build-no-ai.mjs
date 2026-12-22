// Copies the app to dist/no-ai with the AI switched off. The result is plain files: no key, no server code.
import fs from 'node:fs';
const out = 'dist/no-ai';
fs.rmSync(out, { recursive: true, force: true });
fs.cpSync('public', out, { recursive: true });
fs.rmSync(`${out}/app.webmanifest`);
const swaps = [
  ['<html lang="en-GB">', '<html lang="en-GB" data-ai="off">'],
  ['<link rel="manifest" href="app.webmanifest">\n', ''],
  ['<title>Meal Day</title>', '<title>Meal Day</title>\n<meta name="claude:search" content="A daily meal planner on a dark page with big colour blocks for each meal. Set a calorie and protein target, foods to avoid and allergies, and it picks recipes, scales the portions to fit and makes a shopping list. No AI. Also known as a meal prep or macro planner.">'],
];
let html = fs.readFileSync(`${out}/index.html`, 'utf8');
for (const [a, b] of swaps) { if (!html.includes(a)) throw new Error(`Not found in index.html: ${a}`); html = html.replace(a, b); }
fs.writeFileSync(`${out}/index.html`, html);
console.log(`Built ${out}`);
