'use strict';

const fs = require('fs');
const path = require('path');

const DEFAULTS = {
  llm: {
    provider: 'anthropic',
    model: 'claude-opus-5-5',
    baseUrl: '',
    effort: 'low',
    apiKey: '',
  },
  stt: {
    provider: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    model: 'whisper-1',
    language: 'en',
    apiKey: '',
  },
  audio: {
    micDeviceId: 'default',
    // 'system' = capture what your computer plays (Windows; some macOS versions),
    // a device id = an input such as BlackHole or VB-Cable, 'none' = mic only.
    theirSource: 'system',
    chunkSeconds: 6,
  },
  session: {
    mode: 'meeting',
    notes: '',
    autoSuggest: true,
    opacity: 0.96,
  },
  firstRunAcknowledged: false,
};

const SECRET_FIELDS = [['llm', 'apiKey'], ['stt', 'apiKey']];
const ENC_PREFIX = 'enc:';

function deepMerge(base, extra) {
  const out = Array.isArray(base) ? [...base] : { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && base[k] && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], v);
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  return out;
}

/**
 * Settings saved as JSON in the app's data folder. API keys are encrypted with the
 * operating system's keychain (Electron safeStorage) whenever it is available.
 * `crypto` is an async adapter: { isAvailable(), encrypt(string) -> Buffer, decrypt(Buffer) -> string }.
 * Create with `await SettingsStore.open(file, crypto)`.
 */
class SettingsStore {
  constructor(file, crypto, env, data, encrypted) {
    this.file = file;
    this.crypto = crypto;
    this.env = env;
    this.data = data;
    this.encrypted = encrypted;
  }

  static async open(file, crypto, env = process.env) {
    const encrypted = Boolean(crypto && (await crypto.isAvailable()));
    let raw = {};
    try {
      raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      raw = {};
    }
    const data = deepMerge(DEFAULTS, raw);
    for (const [group, field] of SECRET_FIELDS) {
      const value = data[group][field];
      if (value && String(value).startsWith(ENC_PREFIX)) {
        try {
          data[group][field] = await crypto.decrypt(Buffer.from(String(value).slice(ENC_PREFIX.length), 'base64'));
        } catch {
          data[group][field] = '';
        }
      }
    }
    return new SettingsStore(file, crypto, env, data, encrypted);
  }

  /** Full settings including secrets. Main process only. */
  get() {
    const s = JSON.parse(JSON.stringify(this.data));
    if (!s.llm.apiKey && s.llm.provider === 'anthropic' && this.env.ANTHROPIC_API_KEY) s.llm.apiKey = this.env.ANTHROPIC_API_KEY;
    return s;
  }

  /** Settings safe to hand to the window: keys replaced by a flag. */
  getPublic() {
    const s = this.get();
    for (const [group, field] of SECRET_FIELDS) {
      s[group].hasKey = Boolean(s[group][field]);
      delete s[group][field];
    }
    s.keysEncrypted = this.encrypted;
    return s;
  }

  /** Merge a partial update. An empty or missing apiKey leaves the saved key alone. */
  async update(patch) {
    const p = JSON.parse(JSON.stringify(patch || {}));
    for (const [group, field] of SECRET_FIELDS) {
      if (!p[group]) continue;
      if (p[group][field] === undefined || p[group][field] === '') delete p[group][field];
      if (p[group].clearKey) p[group][field] = '';
      delete p[group].clearKey;
      delete p[group].hasKey;
    }
    delete p.keysEncrypted;
    this.data = deepMerge(this.data, p);
    await this._save();
    return this.getPublic();
  }

  async _save() {
    const out = JSON.parse(JSON.stringify(this.data));
    for (const [group, field] of SECRET_FIELDS) {
      const value = out[group][field];
      if (value && this.encrypted) out[group][field] = ENC_PREFIX + (await this.crypto.encrypt(value)).toString('base64');
    }
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(out, null, 2), { mode: 0o600 });
  }
}

module.exports = { SettingsStore, DEFAULTS, deepMerge };
