'use strict';

const anthropic = require('./anthropic');
const openaiCompatible = require('./openai-compatible');

// Presets fill in sensible defaults; every field stays editable in Settings.
const LLM_PRESETS = {
  anthropic: { label: 'Claude (Anthropic)', kind: 'anthropic', model: anthropic.DEFAULT_MODEL, baseUrl: '' },
  openai: { label: 'OpenAI', kind: 'openai-compatible', model: '', baseUrl: 'https://api.openai.com/v1' },
  openrouter: { label: 'OpenRouter', kind: 'openai-compatible', model: '', baseUrl: 'https://openrouter.ai/api/v1' },
  ollama: { label: 'Ollama (local)', kind: 'openai-compatible', model: '', baseUrl: 'http://localhost:11434/v1' },
  custom: { label: 'Other OpenAI-compatible server', kind: 'openai-compatible', model: '', baseUrl: '' },
};

const IMPLEMENTATIONS = {
  anthropic: anthropic.streamReply,
  'openai-compatible': openaiCompatible.streamReply,
};

function getProvider(providerId) {
  const preset = LLM_PRESETS[providerId];
  if (!preset) throw new Error(`Unknown provider "${providerId}"`);
  return { preset, streamReply: IMPLEMENTATIONS[preset.kind] };
}

/** Register another implementation at runtime (for plugins or tests). */
function registerProvider(id, preset, impl) {
  LLM_PRESETS[id] = preset;
  IMPLEMENTATIONS[preset.kind] = impl;
}

module.exports = { LLM_PRESETS, getProvider, registerProvider };
