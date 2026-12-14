'use strict';

const Anthropic = require('@anthropic-ai/sdk');

const DEFAULT_MODEL = 'claude-opus-5-5';

/**
 * Stream a reply from Claude.
 * @param {object} cfg { apiKey, model, effort, baseUrl }
 * @param {object} req { system, userText, imageBase64 (PNG, optional) }
 * @param {(text: string) => void} onText called with each new piece of text
 * @param {AbortSignal} [signal]
 * @returns {Promise<{text: string, stopReason: string, model: string, notice?: string}>}
 */
async function streamReply(cfg, req, onText, signal, deps = {}) {
  const Client = deps.Anthropic || Anthropic;
  const client = new Client({
    apiKey: cfg.apiKey || undefined,
    baseURL: cfg.baseUrl || undefined,
  });

  const content = [];
  if (req.imageBase64) {
    content.push({ type: 'image', source: { type: 'base64', media_type: 'image/png', data: req.imageBase64 } });
  }
  content.push({ type: 'text', text: req.userText });

  const stream = client.beta.messages.stream(
    {
      model: cfg.model || DEFAULT_MODEL,
      max_tokens: 16000,
      system: req.system,
      messages: [{ role: 'user', content }],
      // Live suggestions need to be quick: low effort by default, adjustable in Settings.
      output_config: { effort: cfg.effort || 'low' },
      // If the model declines for a policy reason, let the API retry on its default fallback model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
    },
    { signal },
  );

  stream.on('text', (delta) => onText(delta));
  const message = await stream.finalMessage();

  const text = message.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  let notice;
  if (message.stop_reason === 'refusal') {
    notice = 'The model declined this request.';
  } else if (message.stop_reason === 'max_tokens') {
    notice = 'The reply was cut off at the length limit.';
  }
  return { text, stopReason: message.stop_reason, model: message.model, notice };
}

module.exports = { streamReply, DEFAULT_MODEL };
