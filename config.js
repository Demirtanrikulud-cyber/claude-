import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.dirname(fileURLToPath(import.meta.url));
try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env yet: the app runs on built-in recipes */ }

export const MODEL = 'claude-sonnet-5-6';   // The only place the model is set.
export const EFFORT = 'medium';             // 'low' is faster and cheaper; 'high' thinks for longer.
export const MAX_TOKENS = 16000;            // Includes the model's thinking.
export const MAX_RETRIES = 2;               // Extra attempts after a meal fails its checks.
export const TIMEOUT_MS = 120_000;
export const PORT = Number(process.env.PORT) || 3000;
export const apiKey = () => (process.env.ANTHROPIC_API_KEY ?? '').trim();
