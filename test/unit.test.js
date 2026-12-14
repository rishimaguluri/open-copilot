'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const H = require('../src/shared/heuristics');
const MD = require('../src/shared/markdown');
const { buildPrompt, getModes } = require('../src/main/prompts');
const { SettingsStore } = require('../src/main/settings');
const { getProvider, LLM_PRESETS } = require('../src/main/providers');

test('looksLikeQuestion', () => {
  assert.equal(H.looksLikeQuestion('What is your biggest weakness?'), true);
  assert.equal(H.looksLikeQuestion('tell me about a time you failed'), true);
  assert.equal(H.looksLikeQuestion('Great. Walk me through your resume'), true);
  assert.equal(H.looksLikeQuestion('That sounds good to me.'), false);
  assert.equal(H.looksLikeQuestion('ok'), false);
});

test('chunkHasSpeech and rms', () => {
  assert.equal(H.chunkHasSpeech([0.001, 0.002, 0.001]), false);
  assert.equal(H.chunkHasSpeech([0.001, 0.05, 0.06, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001, 0.001]), true);
  assert.ok(Math.abs(H.rms([1, -1, 1, -1]) - 1) < 1e-9);
  assert.equal(H.rms([]), 0);
});

test('cleanTranscript drops whisper silence hallucinations', () => {
  assert.equal(H.cleanTranscript('  Thank you. '), '');
  assert.equal(H.cleanTranscript('you'), '');
  assert.equal(H.cleanTranscript('We  should ship\nFriday.'), 'We should ship Friday.');
});

test('tailTranscript keeps the newest lines under the limit', () => {
  const lines = Array.from({ length: 100 }, (_, i) => `Them: line ${i}`);
  const out = H.tailTranscript(lines, 60);
  assert.ok(out.length <= 60);
  assert.ok(out.endsWith('line 99'));
});

test('markdown renderer escapes HTML', () => {
  const html = MD.render('**Hi** <script>alert(1)</script>\n- one\n- two');
  assert.ok(!html.includes('<script>'));
  assert.ok(html.includes('<strong>Hi</strong>'));
  assert.ok(html.includes('<ul><li>one</li><li>two</li></ul>'));
});

test('buildPrompt includes transcript, task and notes', () => {
  const { system, userText } = buildPrompt({ mode: 'practice', actionId: 'feedback', transcript: 'Them: Tell me about yourself\nYou: I am a student', notes: 'Applying for consulting' });
  assert.match(system, /PRACTICING/);
  assert.match(system, /Applying for consulting/);
  assert.match(userText, /Grade the user's most recent answer/);
  assert.match(userText, /You: I am a student/);
});

test('buildPrompt free question with no action', () => {
  const { userText } = buildPrompt({ mode: 'meeting', actionId: 'ask', question: 'What did they say about budget?' });
  assert.match(userText, /The user asks: What did they say about budget\?/);
});

test('every mode exposes actions', () => {
  const modes = getModes();
  assert.deepEqual(Object.keys(modes).sort(), ['meeting', 'practice', 'sales']);
  for (const m of Object.values(modes)) assert.ok(m.actions.length >= 3);
});

test('provider registry', () => {
  assert.equal(LLM_PRESETS.anthropic.model, 'claude-opus-5-5');
  assert.equal(typeof getProvider('anthropic').streamReply, 'function');
  assert.equal(typeof getProvider('ollama').streamReply, 'function');
  assert.throws(() => getProvider('nope'));
});

test('settings store encrypts keys and never exposes them publicly', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-'));
  const file = path.join(dir, 'settings.json');
  const fakeCrypto = {
    isAvailable: async () => true,
    encrypt: async (s) => Buffer.from(s.split('').reverse().join('')),
    decrypt: async (b) => b.toString().split('').reverse().join(''),
  };
  const store = await SettingsStore.open(file, fakeCrypto, {});
  const pub = await store.update({ llm: { apiKey: 'sk-secret-123' }, session: { mode: 'sales' } });
  assert.equal(pub.llm.hasKey, true);
  assert.equal(pub.llm.apiKey, undefined);
  assert.equal(pub.session.mode, 'sales');
  const onDisk = fs.readFileSync(file, 'utf8');
  assert.ok(!onDisk.includes('sk-secret-123'));
  assert.ok(onDisk.includes('enc:'));

  // An empty key in an update keeps the saved one.
  await store.update({ llm: { apiKey: '' } });
  const reopened = await SettingsStore.open(file, fakeCrypto, {});
  assert.equal(reopened.get().llm.apiKey, 'sk-secret-123');

  // clearKey removes it.
  await reopened.update({ llm: { clearKey: true } });
  assert.equal(reopened.get().llm.apiKey, '');
});

test('settings store falls back to ANTHROPIC_API_KEY from the environment', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-'));
  const store = await SettingsStore.open(path.join(dir, 's.json'), null, { ANTHROPIC_API_KEY: 'env-key' });
  assert.equal(store.get().llm.apiKey, 'env-key');
  assert.equal(store.getPublic().llm.hasKey, true);
});

// The copilot must stay visible. Fail the build if anyone adds code that hides the
// window from screen capture, the taskbar or the dock.
test('no code hides the window from capture or the taskbar', () => {
  const files = [];
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) walk(p); else if (/\.(js|html)$/.test(e.name)) files.push(p);
  });
  walk(path.join(__dirname, '..', 'src'));
  const banned = [/\.setContentProtection\s*\(/, /skipTaskbar\s*:\s*true/, /\.setSkipTaskbar\s*\(\s*true/, /app\.dock\.hide\s*\(/, /setVisibleOnAllWorkspaces\([^)]*visibleOnFullScreen/];
  for (const f of files) {
    const src = fs.readFileSync(f, 'utf8');
    for (const re of banned) assert.ok(!re.test(src), `${path.basename(f)} matches ${re}`);
  }
});
