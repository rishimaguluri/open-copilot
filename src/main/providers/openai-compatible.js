'use strict';

// Any server that speaks the OpenAI-style /chat/completions API: OpenAI, Groq,
// OpenRouter, a local Ollama (http://localhost:11434/v1) or LM Studio.

/** Parse Server-Sent Events from a fetch Response body, yielding each data payload. */
async function* sseData(body) {
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of body) {
    buf += decoder.decode(chunk, { stream: true });
    let idx;
    while ((idx = buf.indexOf('\n\n')) !== -1) {
      const event = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      for (const line of event.split('\n')) {
        if (line.startsWith('data:')) yield line.slice(5).trim();
      }
    }
  }
}

async function streamReply(cfg, req, onText, signal, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  if (!cfg.baseUrl) throw new Error('Set a base URL for this provider in Settings.');
  if (!cfg.model) throw new Error('Set a model name for this provider in Settings.');

  const userContent = req.imageBase64
    ? [
        { type: 'text', text: req.userText },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${req.imageBase64}` } },
      ]
    : req.userText;

  const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
    method: 'POST',
    signal,
    headers: {
      'content-type': 'application/json',
      ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: cfg.model,
      stream: true,
      messages: [
        { role: 'system', content: req.system },
        { role: 'user', content: userContent },
      ],
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Provider returned ${res.status}: ${detail.slice(0, 300)}`);
  }

  let text = '';
  let stopReason = null;
  for await (const data of sseData(res.body)) {
    if (data === '[DONE]') break;
    let json;
    try { json = JSON.parse(data); } catch { continue; }
    const choice = json.choices && json.choices[0];
    if (!choice) continue;
    const delta = choice.delta && choice.delta.content;
    if (delta) { text += delta; onText(delta); }
    if (choice.finish_reason) stopReason = choice.finish_reason;
  }
  return { text, stopReason, model: cfg.model, notice: stopReason === 'length' ? 'The reply was cut off at the length limit.' : undefined };
}

module.exports = { streamReply, sseData };
