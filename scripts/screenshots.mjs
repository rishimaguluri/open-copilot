// Drives the real app against the local mock server and saves screenshots.
// Linux:  Xvfb :99 -screen 0 1440x900x24 &  DISPLAY=:99 node scripts/screenshots.mjs
// Uses Chromium's fake microphone, so no real audio or API keys are involved.

import { _electron as electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { startMockServer } = require('../test/mock-server.js');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'docs', 'screenshots');
fs.mkdirSync(outDir, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mock = await startMockServer({ delayMs: 35 });
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'oc-shots-'));
fs.writeFileSync(path.join(userData, 'settings.json'), JSON.stringify({
  llm: { provider: 'anthropic', model: 'claude-opus-5-5', baseUrl: mock.url, apiKey: 'demo-key', effort: 'low' },
  stt: { provider: 'custom', baseUrl: `${mock.url}/v1`, model: 'whisper-1', apiKey: 'demo-key', language: 'en' },
  audio: { micDeviceId: 'default', theirSource: 'none', chunkSeconds: 3 },
  session: { mode: 'practice', autoSuggest: false, opacity: 1, notes: 'Practicing for consulting interviews.' },
  firstRunAcknowledged: false,
}));

const app = await electron.launch({
  args: ['--no-sandbox', '--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', root],
  env: { ...process.env, OPEN_COPILOT_USER_DATA: userData, ANTHROPIC_BASE_URL: '' },
});

// A stand-in "other app" on screen so Read screen has something to read.
await app.evaluate(({ BrowserWindow }) => {
  const w = new BrowserWindow({ x: 40, y: 40, width: 900, height: 620, title: 'Pricing - Acme' });
  const html = `<body style="font-family:sans-serif;background:#f6f7fb;margin:0;padding:40px">
    <h1 style="margin:0 0 6px">Acme pricing</h1><p style="color:#666">Simple plans for every team</p>
    <div style="display:flex;gap:20px;margin-top:30px">
    ${[['Starter', '$19'], ['Team', '$49', 1], ['Business', '$99']].map(([n, p, pop]) => `
      <div style="flex:1;background:white;border-radius:12px;padding:24px;${pop ? 'outline:3px solid #5b7cf0' : ''}">
      ${pop ? '<div style="color:#5b7cf0;font-weight:700">Most popular</div>' : ''}
      <h2>${n}</h2><div style="font-size:34px;font-weight:700">${p}<span style="font-size:14px;color:#888">/seat/mo</span></div></div>`).join('')}
    </div></body>`;
  w.loadURL('data:text/html,' + encodeURIComponent(html));
});

let page = app.windows().find((w) => w.url().includes('renderer/index.html'));
while (!page) {
  page = await app.waitForEvent('window');
  if (!page.url().includes('renderer/index.html')) page = null;
}
await page.waitForSelector('#notice:not(.hidden)');
await sleep(500);
await page.screenshot({ path: path.join(outDir, '01-first-run-notice.png') });
await page.click('#noticeOk');

// Chromium's fake capture device only feeds one stream at a time, so the "their"
// side gets a synthetic tone source in this test rig. The app's own capture,
// clipping and transcription code still runs unchanged.
await page.addInitScript(() => {
  const orig = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    if (c && c.audio && c.audio.deviceId && c.audio.deviceId.exact === 'demo-them') {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      const dest = ctx.createMediaStreamDestination();
      osc.frequency.value = 180;
      osc.connect(gain).connect(dest);
      osc.start();
      let on = false;
      setInterval(() => { on = !on; gain.gain.value = on ? 0.4 : 0; }, 900);
      return dest.stream;
    }
    return orig(c);
  };
});
await page.evaluate(() => window.copilot.updateSettings({ audio: { theirSource: 'demo-them' } }));
await page.reload();
await page.waitForFunction(() => document.querySelectorAll('#mode option').length > 0);
const theirId = 'demo-them';

await page.click('#listenBtn');
await page.waitForFunction(() => document.querySelectorAll('#transcript .line.them').length >= 2 && document.querySelectorAll('#transcript .line.you').length >= 2, null, { timeout: 60000 });
await page.click('#listenBtn'); // stop
await page.click('#actions button:nth-child(2)'); // Grade my answer
await page.waitForFunction(() => document.querySelector('#answerBody').innerText.includes('Try') && document.querySelector('#stopBtn').classList.contains('hidden'), null, { timeout: 20000 });
await sleep(300);
await page.screenshot({ path: path.join(outDir, '02-practice-feedback.png') });

// Read screen in sales mode.
await page.selectOption('#mode', 'sales');
await page.click('#screenBtn');
await page.waitForFunction(() => document.querySelector('#answerBody').innerText.includes('$49') && document.querySelector('#stopBtn').classList.contains('hidden'), null, { timeout: 20000 });
await sleep(300);
await page.screenshot({ path: path.join(outDir, '03-read-screen.png') });

await page.click('#settingsBtn');
await sleep(400);
await page.screenshot({ path: path.join(outDir, '04-settings.png') });
await page.click('#settingsClose');

if (process.env.FULL_SCREEN_SHOT) {
  const { execSync } = await import('node:child_process');
  execSync(`ffmpeg -y -loglevel error -f x11grab -video_size 1440x900 -i ${process.env.DISPLAY} -frames:v 1 ${path.join(outDir, '00-desktop.png')}`);
}

const llmCalls = mock.requests.filter((r) => r.url === '/v1/messages').length;
const sttCalls = mock.requests.filter((r) => r.url === '/v1/audio/transcriptions').length;
console.log(JSON.stringify({ llmCalls, sttCalls, lines: await page.locator('#transcript .line').count() }));
await app.close();
await mock.close();
