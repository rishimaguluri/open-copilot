'use strict';

// Speech-to-text through any server with the OpenAI-style /audio/transcriptions
// endpoint: OpenAI, Groq, or a local Whisper server (for example speaches or
// faster-whisper-server) so audio never leaves your machine.

const STT_PRESETS = {
  openai: { label: 'OpenAI Whisper', baseUrl: 'https://api.openai.com/v1', model: 'whisper-1' },
  groq: { label: 'Groq Whisper', baseUrl: 'https://api.groq.com/openai/v1', model: 'whisper-large-v3' },
  local: { label: 'Local Whisper server', baseUrl: 'http://localhost:8000/v1', model: 'Systran/faster-whisper-small' },
  custom: { label: 'Other compatible server', baseUrl: '', model: '' },
};

/**
 * @param {object} cfg { baseUrl, apiKey, model, language }
 * @param {{audio: ArrayBuffer|Uint8Array, mime: string, filename: string}} clip
 */
async function transcribe(cfg, clip, deps = {}) {
  const fetchImpl = deps.fetch || fetch;
  if (!cfg.baseUrl) throw new Error('Set a speech-to-text server in Settings.');
  const form = new FormData();
  form.append('file', new Blob([clip.audio], { type: clip.mime || 'audio/webm' }), clip.filename || 'clip.webm');
  form.append('model', cfg.model || 'whisper-1');
  form.append('response_format', 'json');
  if (cfg.language) form.append('language', cfg.language);

  const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/audio/transcriptions`, {
    method: 'POST',
    headers: cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {},
    body: form,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Speech-to-text returned ${res.status}: ${detail.slice(0, 300)}`);
  }
  const json = await res.json();
  return String(json.text || '').trim();
}

module.exports = { transcribe, STT_PRESETS };
