'use strict';

const path = require('path');
const fs = require('fs');
const {
  app, BrowserWindow, ipcMain, desktopCapturer, screen, session, safeStorage, globalShortcut, dialog, shell,
} = require('electron');

const { SettingsStore } = require('./settings');
const { buildPrompt, getModes } = require('./prompts');
const { LLM_PRESETS, getProvider } = require('./providers');
const { transcribe, STT_PRESETS } = require('./stt');

// Design rule for this project: the copilot window is always an ordinary, visible
// window. It never calls setContentProtection, never hides from the taskbar or dock,
// and has no "stealth" switch. See README, "What this is for".

if (process.env.OPEN_COPILOT_USER_DATA) app.setPath('userData', process.env.OPEN_COPILOT_USER_DATA);

let win = null;
let store = null;
const inflight = new Map(); // request id -> AbortController

const crypto = {
  isAvailable: async () => {
    try { return await safeStorage.isAsyncEncryptionAvailable(); } catch { return false; }
  },
  encrypt: (s) => safeStorage.encryptStringAsync(s),
  decrypt: async (b) => (await safeStorage.decryptStringAsync(b)).result,
};

function createWindow() {
  const { workArea } = screen.getPrimaryDisplay();
  const width = 440;
  const height = Math.min(720, workArea.height - 40);
  win = new BrowserWindow({
    width,
    height,
    x: workArea.x + workArea.width - width - 20,
    y: workArea.y + 20,
    minWidth: 360,
    minHeight: 420,
    title: 'Open Copilot',
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: false,
    backgroundColor: '#11131a',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });
  win.setAlwaysOnTop(true, 'floating');
  win.setOpacity(store.get().session.opacity);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.on('closed', () => { win = null; });

  // Keep links out of the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

function setupPermissions() {
  const ses = session.defaultSession;
  ses.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'media'));
  ses.setPermissionCheckHandler((_wc, permission) => permission === 'media');

  // Used for "their side" system audio. Electron supports loopback audio on Windows;
  // on other systems the request may come back without an audio track and the
  // window says so.
  ses.setDisplayMediaRequestHandler(async (_req, callback) => {
    try {
      const sources = await desktopCapturer.getSources({ types: ['screen'] });
      callback({ video: sources[0], audio: 'loopback' });
    } catch (err) {
      console.error('display media request failed', err);
      callback({});
    }
  });
}

async function captureScreenPng() {
  const display = screen.getPrimaryDisplay();
  const { width, height } = display.size;
  const scale = Math.min(1, 1568 / Math.max(width, height)); // keep images a sensible size for vision models
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: Math.round(width * scale), height: Math.round(height * scale) },
  });
  const source = sources.find((s) => String(s.display_id) === String(display.id)) || sources[0];
  if (!source || source.thumbnail.isEmpty()) {
    throw new Error('Could not read the screen. On macOS, allow Screen Recording for Open Copilot in System Settings > Privacy & Security.');
  }
  return source.thumbnail.toPNG().toString('base64');
}

function registerIpc() {
  ipcMain.handle('settings:get', () => store.getPublic());
  ipcMain.handle('settings:update', async (_e, patch) => {
    const out = await store.update(patch);
    if (win && patch && patch.session && typeof patch.session.opacity === 'number') {
      win.setOpacity(Math.max(0.6, Math.min(1, patch.session.opacity)));
    }
    return out;
  });
  ipcMain.handle('meta:get', () => ({
    modes: getModes(),
    llmPresets: LLM_PRESETS,
    sttPresets: STT_PRESETS,
    platform: process.platform,
    version: app.getVersion(),
  }));

  ipcMain.handle('screen:capture', async () => {
    const png = await captureScreenPng();
    return { png };
  });

  ipcMain.handle('stt:transcribe', async (_e, clip) => {
    const s = store.get();
    return transcribe(s.stt, { audio: clip.audio, mime: clip.mime, filename: clip.filename });
  });

  ipcMain.handle('llm:cancel', (_e, id) => {
    const c = inflight.get(id);
    if (c) c.abort();
    inflight.delete(id);
  });

  ipcMain.handle('llm:ask', async (event, req) => {
    const s = store.get();
    const { streamReply } = getProvider(s.llm.provider);
    const { system, userText } = buildPrompt({
      mode: req.mode || s.session.mode,
      actionId: req.actionId,
      question: req.question,
      transcript: req.transcript,
      notes: s.session.notes,
    });
    const controller = new AbortController();
    inflight.set(req.id, controller);
    const send = (ch, payload) => { if (!event.sender.isDestroyed()) event.sender.send(ch, payload); };
    try {
      const result = await streamReply(
        s.llm,
        { system, userText, imageBase64: req.imageBase64 },
        (delta) => send('llm:delta', { id: req.id, delta }),
        controller.signal,
      );
      return { ok: true, ...result };
    } catch (err) {
      if (controller.signal.aborted) return { ok: false, cancelled: true };
      return { ok: false, error: friendlyError(err) };
    } finally {
      inflight.delete(req.id);
    }
  });

  ipcMain.handle('transcript:export', async (_e, markdown) => {
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      title: 'Save transcript',
      defaultPath: `open-copilot-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.md`,
      filters: [{ name: 'Markdown', extensions: ['md'] }],
    });
    if (canceled || !filePath) return { saved: false };
    fs.writeFileSync(filePath, markdown, 'utf8');
    return { saved: true, filePath };
  });

  ipcMain.handle('window:minimize', () => win && win.minimize());
  ipcMain.handle('window:close', () => win && win.close());
}

function friendlyError(err) {
  const status = err && (err.status || err.statusCode);
  if (status === 401) return 'The API key was rejected. Check it in Settings.';
  if (status === 429) return 'Rate limited by the provider. Wait a moment and try again.';
  if (err && err.name === 'APIConnectionError') return 'Could not reach the AI provider. Check your connection or the base URL.';
  return (err && err.message) || String(err);
}

function registerShortcuts() {
  const map = {
    'CommandOrControl+Shift+Enter': 'suggest',
    'CommandOrControl+Shift+S': 'screen',
  };
  for (const [accel, action] of Object.entries(map)) {
    globalShortcut.register(accel, () => {
      if (!win) return;
      win.showInactive();
      win.webContents.send('shortcut', action);
    });
  }
}

app.whenReady().then(async () => {
  store = await SettingsStore.open(path.join(app.getPath('userData'), 'settings.json'), crypto);
  setupPermissions();
  registerIpc();
  createWindow();
  registerShortcuts();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});

app.on('will-quit', () => globalShortcut.unregisterAll());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
