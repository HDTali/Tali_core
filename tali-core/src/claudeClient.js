// One place for Tali's calls to Claude (website Tali, 07.12.2026).
// The Telegram path keeps its own call in chartCalc.js and is not touched.
//
// - Key: ANTHROPIC_API_KEY (already set on Render for the bot).
// - Model: claude-sonnet-5-5, as in chartCalc.js.
// - The system prompt (Tali's rules + the task block) is cached, so the same
//   rules sent again within a few minutes cost about a tenth.
// - If Claude's safety check declines a request, the API itself retries it on a
//   suitable fallback model ("fallbacks: default"), so a person is not left
//   without an answer.
// - Usage is logged on every call, to count the real cost per programme.

const AnthropicModule = require('@anthropic-ai/sdk');

const Anthropic = AnthropicModule.default || AnthropicModule;
const MODEL = 'claude-sonnet-5-5';
const FALLBACK_BETA = 'server-side-fallback-2026-07-01';

let client = null;
function getClient() {
  if (!client) client = new Anthropic({ maxRetries: 1, timeout: 300 * 1000 });
  return client;
}

// Daily safety fuse: at most this many Claude calls per day for website Tali.
// Counted in memory (resets on restart), enough to stop a runaway loop or abuse.
const DAILY_LIMIT = Number(process.env.WEB_TALI_DAILY_CLAUDE_LIMIT || 400);
let day = '';
let used = 0;
function overDailyLimit() {
  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    used = 0;
  }
  return used >= DAILY_LIMIT;
}

class ClaudeBusyError extends Error {}

/**
 * system:   the full system prompt text (stable part first)
 * messages: [{ role: 'user'|'assistant', content: string }]
 * think:    true for long writing (sections), false for short answers
 * Returns the answer text.
 */
async function ask({ system, messages, maxTokens = 4000, think = false, label = 'tali', model = MODEL, effort }) {
  if (overDailyLimit()) throw new ClaudeBusyError('daily Claude limit reached');
  used += 1;

  const started = Date.now();
  const res = await getClient().beta.messages.create({
    model,
    max_tokens: maxTokens,
    betas: [FALLBACK_BETA],
    fallbacks: 'default',
    // Short answers: no extended thinking (fast). Sections: adaptive thinking at medium effort.
    // Opus 5.5 always thinks (adaptive); "between_tools" exists only on Sonnet 5.5.
    thinking: think || model !== MODEL ? { type: 'adaptive' } : { type: 'between_tools' },
    output_config: { effort: effort || (think ? 'medium' : 'high') },
    system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }],
    messages,
  });

  const u = res.usage || {};
  console.log(
    `[claude ${label}] ${res.model} ${Date.now() - started}ms stop=${res.stop_reason} in=${u.input_tokens} cache_read=${u.cache_read_input_tokens} cache_write=${u.cache_creation_input_tokens} out=${u.output_tokens}`
  );

  if (res.stop_reason === 'refusal') throw new Error(`Claude declined (${label})`);
  const text = (res.content || [])
    .filter((b) => b.type === 'text')
    .map((b) => b.text)
    .join('')
    .trim();
  if (!text) throw new Error(`Claude returned no text (${label})`);
  return { text, truncated: res.stop_reason === 'max_tokens' };
}

module.exports = { ask, ClaudeBusyError, MODEL };
