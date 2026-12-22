// The only file that talks to the Claude API. The key stays in this process: it's never logged or sent to the browser.
import Anthropic from '@anthropic-ai/sdk';
import { MODEL, EFFORT, MAX_TOKENS, TIMEOUT_MS, apiKey } from '../config.js';

/** The API can't be used right now. `message` is safe to show the user. */
export class AIUnavailable extends Error {}
/** The API answered, but with nothing usable. Worth another attempt. */
export class BadReply extends Error {}

let client;
export async function callClaude({ system, messages, schema }) {
  if (!apiKey()) throw new AIUnavailable('No API key has been added yet.');
  client ??= new Anthropic({ apiKey: apiKey(), timeout: TIMEOUT_MS, maxRetries: 1 });
  let res;
  try {
    res = await client.messages.create({
      model: MODEL, max_tokens: MAX_TOKENS, system, messages,
      cache_control: { type: 'ephemeral' },
      output_config: { effort: EFFORT, format: { type: 'json_schema', schema } },
    });
  } catch (e) {
    console.error(`Claude API error: ${e?.constructor?.name ?? 'Error'}${e?.status ? ` (HTTP ${e.status})` : ''}`);
    if (e instanceof Anthropic.AuthenticationError || e instanceof Anthropic.PermissionDeniedError) throw new AIUnavailable('The API key was rejected. Check ANTHROPIC_API_KEY in your .env file.');
    if (e instanceof Anthropic.RateLimitError) throw new AIUnavailable('The AI is rate limited. Try again in a minute.');
    if (e instanceof Anthropic.BadRequestError) throw new AIUnavailable('The API refused the request. Check that your Claude Console account has credit.');
    if (e instanceof Anthropic.APIConnectionError) throw new AIUnavailable('Couldn\'t reach the AI. Check your internet connection.');
    throw new AIUnavailable('The AI is having problems right now.');
  }
  if (res.stop_reason === 'refusal') throw new AIUnavailable('The AI declined that request.');
  if (res.stop_reason !== 'end_turn') throw new BadReply(`The reply stopped early (${res.stop_reason}).`);
  // Newer models can return several blocks. The JSON is in the last text block.
  const text = res.content.filter((b) => b.type === 'text').at(-1)?.text;
  if (!text) throw new BadReply('The reply was empty.');
  return { text, content: res.content, usage: res.usage };
}
