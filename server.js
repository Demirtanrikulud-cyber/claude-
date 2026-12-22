import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ROOT, PORT, MODEL, apiKey } from './config.js';
import { callClaude } from './lib/claude.js';
import { runAI } from './lib/ai.js';

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.woff2': 'font/woff2' };
const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-cache',
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
const json = (res, code, body) => { res.writeHead(code, { ...HEADERS, 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };

// Caps spending if someone else on your Wi-Fi finds the app or a page gets stuck in a loop.
const RATE = { max: 40, windowMs: 10 * 60_000 };
let hits = [];
const allowed = () => { const now = Date.now(); hits = hits.filter((t) => now - t < RATE.windowMs); return hits.length < RATE.max && !!hits.push(now); };

function readBody(req, limit = 400_000) {
  return new Promise((resolve, reject) => {
    let size = 0; const parts = [];
    req.on('data', (c) => { size += c.length; if (size > limit) { reject(new Error('too large')); req.destroy(); } else parts.push(c); });
    req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8'))); } catch { reject(new Error('bad json')); } });
    req.on('error', reject);
  });
}

export function createServer({ call = callClaude, aiReady = () => !!apiKey() } = {}) {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/api/status' && req.method === 'GET') return json(res, 200, { ai: aiReady() });
      if (url.pathname === '/api/ai' && req.method === 'POST') {
        // Only our own page may spend your API credit, not another website open in the same browser.
        const origin = req.headers.origin;
        if ((origin && new URL(origin).host !== req.headers.host) || !/^application\/json/.test(req.headers['content-type'] ?? '')) return json(res, 403, { ok: false, reasons: ['Request blocked.'] });
        if (!allowed()) return json(res, 429, { ok: false, reasons: ['That\'s a lot of AI requests. Wait a few minutes and try again.'] });
        let body;
        try { body = await readBody(req); } catch { return json(res, 400, { ok: false, reasons: ['The request couldn\'t be read.'] }); }
        return json(res, 200, await runAI(body ?? {}, call));
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Method not allowed' });
      const file = path.join(PUBLIC, path.normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)));
      if (!file.startsWith(PUBLIC + path.sep)) return json(res, 404, { error: 'Not found' });
      const data = await fs.readFile(file).catch(() => null);
      if (!data) return json(res, 404, { error: 'Not found' });
      res.writeHead(200, { ...HEADERS, 'Content-Type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8` });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (e) {
      console.error(`Request failed: ${e?.name ?? 'Error'}`);
      if (!res.headersSent) json(res, 500, { ok: false, reasons: ['Something went wrong on the server.'] });
    }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createServer().listen(PORT, '0.0.0.0', () => {
    console.log(`\nMeal planner is running.\n  On this computer:  http://localhost:${PORT}`);
    for (const list of Object.values(os.networkInterfaces())) for (const n of list ?? []) if (n.family === 'IPv4' && !n.internal) console.log(`  On your phone:     http://${n.address}:${PORT}  (same Wi-Fi)`);
    console.log(apiKey() ? `  AI:                on (${MODEL})\n` : '  AI:                off. Add ANTHROPIC_API_KEY to .env, then restart. Built-in recipes work now.\n');
  }).on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Start with a different one: PORT=3001 npm start` : e.message); process.exit(1); });
}
