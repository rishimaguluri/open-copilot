/* global OCHeuristics, OCMarkdown, OCAudio */
'use strict';

const $ = (id) => document.getElementById(id);
const api = window.copilot;

const state = {
  settings: null,
  meta: null,
  lines: [], // { speaker: 'You'|'Them', text, at }
  listening: false,
  captures: [],
  streams: [],
  current: null, // { id, text }
  lastAutoAt: 0,
};

// ---------- helpers ----------
function toast(msg, ms = 4000) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toast._t);
  toast._t = setTimeout(() => t.classList.add('hidden'), ms);
}

function fmtTime(ts) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

function transcriptText() {
  return OCHeuristics.tailTranscript(state.lines.map((l) => `${l.speaker}: ${l.text}`));
}

// ---------- transcript ----------
function renderTranscript() {
  const el = $('transcript');
  if (state.lines.length === 0) {
    el.innerHTML = '<p class="empty">Press <b>Start listening</b> to transcribe the call, or type a question below.</p>';
    return;
  }
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
  el.innerHTML = state.lines.map((l) => `
    <div class="line ${l.speaker === 'You' ? 'you' : 'them'}">
      <span class="who">${l.speaker}</span>
      <span class="text">${OCMarkdown.escapeHtml(l.text)}</span>
      <span class="time">${fmtTime(l.at)}</span>
    </div>`).join('');
  if (atBottom) el.scrollTop = el.scrollHeight;
}

function addLine(speaker, text, at) {
  const clean = OCHeuristics.cleanTranscript(text);
  if (!clean) return;
  const line = { speaker, text: clean, at };
  // Keep lines in the order they were spoken, even if transcripts come back out of order.
  let i = state.lines.length;
  while (i > 0 && state.lines[i - 1].at > at) i--;
  state.lines.splice(i, 0, line);
  renderTranscript();
  maybeAutoSuggest(line);
}

function maybeAutoSuggest(line) {
  if (!state.settings.session.autoSuggest) return;
  if (line.speaker !== 'Them' || !OCHeuristics.looksLikeQuestion(line.text)) return;
  if (state.current) return;
  if (Date.now() - state.lastAutoAt < 8000) return;
  state.lastAutoAt = Date.now();
  const firstAction = state.meta.modes[state.settings.session.mode].actions[0];
  runAsk({ actionId: firstAction.id, label: `${firstAction.label} (auto)` });
}

// ---------- listening ----------
async function startListening() {
  const s = state.settings;
  if (!s.stt.hasKey && !/localhost|127\.0\.0\.1/.test(s.stt.baseUrl || '')) {
    toast('Add a speech-to-text API key in Settings first (or point it at a local Whisper server).');
    openSettings();
    return;
  }
  $('listenStatus').textContent = 'Starting…';
  const setStatus = (msg) => { $('listenStatus').textContent = msg; };
  const onClip = (speaker) => async ({ blob, startedAt, seq }) => {
    try {
      const audio = new Uint8Array(await blob.arrayBuffer());
      const text = await api.transcribe({ audio, mime: blob.type, filename: `${speaker.toLowerCase()}-${seq}.webm` });
      addLine(speaker, text, startedAt);
    } catch (err) {
      setStatus(`Transcription error: ${err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')}`);
    }
  };

  const warnings = [];
  try {
    const mic = await OCAudio.openMic(s.audio.micDeviceId);
    state.streams.push(mic);
    const cap = new OCAudio.SpeakerCapture({
      speaker: 'You', stream: mic, chunkSeconds: s.audio.chunkSeconds,
      onClip: onClip('You'), onLevel: (l) => meter('meterYou', l),
    });
    cap.start();
    state.captures.push(cap);
  } catch (err) {
    warnings.push(`Microphone unavailable: ${err.message}`);
  }
  try {
    const theirs = await OCAudio.openTheirAudio(s.audio.theirSource);
    if (theirs) {
      state.streams.push(theirs);
      const cap = new OCAudio.SpeakerCapture({
        speaker: 'Them', stream: theirs, chunkSeconds: s.audio.chunkSeconds,
        onClip: onClip('Them'), onLevel: (l) => meter('meterThem', l),
        onEnded: () => setStatus('Their audio stopped.'),
      });
      cap.start();
      state.captures.push(cap);
    }
  } catch (err) {
    warnings.push(`Their audio unavailable: ${err.message}`);
  }

  if (state.captures.length === 0) {
    setStatus(warnings.join(' '));
    return;
  }
  state.listening = true;
  $('listenBtn').textContent = '■ Stop listening';
  $('listenBtn').classList.add('recording');
  setStatus(warnings.length ? warnings.join(' ') : `Listening to ${state.captures.map((c) => c.speaker === 'You' ? 'you' : 'them').join(' and ')}.`);
}

function stopListening() {
  state.captures.forEach((c) => c.stop());
  state.streams.forEach((s) => s.getTracks().forEach((t) => t.stop()));
  state.captures = [];
  state.streams = [];
  state.listening = false;
  $('listenBtn').textContent = '● Start listening';
  $('listenBtn').classList.remove('recording');
  $('listenStatus').textContent = '';
  meter('meterYou', 0);
  meter('meterThem', 0);
}

function meter(id, level) {
  const pct = Math.min(100, Math.round(Math.sqrt(level) * 220));
  $(id).style.width = `${pct}%`;
}

// ---------- asking ----------
let askSeq = 0;

async function runAsk({ actionId = 'ask', question = '', withScreen = false, label }) {
  if (state.current) await cancelAsk();
  const id = `q${Date.now()}-${++askSeq}`;
  state.current = { id, text: '' };

  $('answer').classList.remove('hidden');
  $('answerLabel').textContent = label || (question ? `“${question.slice(0, 60)}${question.length > 60 ? '…' : ''}”` : 'Answer');
  $('answerBody').innerHTML = '<p class="thinking">Thinking…</p>';
  $('answerNote').classList.add('hidden');
  $('answerThumb').classList.add('hidden');
  $('stopBtn').classList.remove('hidden');

  let imageBase64;
  if (withScreen) {
    try {
      const shot = await api.captureScreen();
      imageBase64 = shot.png;
      $('answerThumb').src = `data:image/png;base64,${imageBase64}`;
      $('answerThumb').classList.remove('hidden');
    } catch (err) {
      showNote(err.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, ''));
      finishAsk();
      return;
    }
  }

  const res = await api.ask({
    id,
    mode: state.settings.session.mode,
    actionId,
    question,
    transcript: transcriptText(),
    imageBase64,
  });
  if (!state.current || state.current.id !== id) return; // superseded
  if (res.cancelled) {
    showNote('Stopped.');
  } else if (!res.ok) {
    $('answerBody').innerHTML = '';
    showNote(res.error);
  } else {
    if (res.text) $('answerBody').innerHTML = OCMarkdown.render(res.text);
    if (res.notice) showNote(res.notice);
  }
  finishAsk();
}

function finishAsk() {
  state.current = null;
  $('stopBtn').classList.add('hidden');
}

async function cancelAsk() {
  if (!state.current) return;
  const { id } = state.current;
  state.current = null;
  await api.cancel(id);
  finishAsk();
}

function showNote(msg) {
  $('answerNote').textContent = msg;
  $('answerNote').classList.remove('hidden');
}

api.onDelta(({ id, delta }) => {
  if (!state.current || state.current.id !== id) return;
  state.current.text += delta;
  $('answerBody').innerHTML = OCMarkdown.render(state.current.text);
});

// ---------- modes and actions ----------
function renderModes() {
  const sel = $('mode');
  sel.innerHTML = Object.entries(state.meta.modes).map(([id, m]) => `<option value="${id}">${m.label}</option>`).join('');
  sel.value = state.settings.session.mode;
  renderActions();
}

function renderActions() {
  const mode = state.meta.modes[state.settings.session.mode];
  $('actions').innerHTML = mode.actions.map((a) => `<button class="chip" data-action="${a.id}">${a.label}</button>`).join('');
}

$('mode').addEventListener('change', async (e) => {
  state.settings = await api.updateSettings({ session: { mode: e.target.value } });
  renderActions();
});

$('actions').addEventListener('click', (e) => {
  const btn = e.target.closest('button[data-action]');
  if (!btn) return;
  runAsk({ actionId: btn.dataset.action, label: btn.textContent });
});

$('screenBtn').addEventListener('click', () => {
  const q = $('askInput').value.trim();
  $('askInput').value = '';
  runAsk({ actionId: 'screen', question: q, withScreen: true, label: q ? `Screen: “${q.slice(0, 50)}”` : 'Read screen' });
});

$('askForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const q = $('askInput').value.trim();
  if (!q) return;
  $('askInput').value = '';
  runAsk({ actionId: 'ask', question: q });
});
$('askInput').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('askForm').requestSubmit(); }
});

$('stopBtn').addEventListener('click', cancelAsk);
$('copyBtn').addEventListener('click', () => {
  navigator.clipboard.writeText($('answerBody').innerText).then(() => toast('Copied.'), () => toast('Could not copy.'));
});

$('listenBtn').addEventListener('click', () => (state.listening ? stopListening() : startListening()));

$('autoSuggest').addEventListener('change', async (e) => {
  state.settings = await api.updateSettings({ session: { autoSuggest: e.target.checked } });
});

$('exportBtn').addEventListener('click', async () => {
  if (state.lines.length === 0) { toast('Nothing to save yet.'); return; }
  const md = [`# Transcript, ${new Date().toLocaleString()}`, '', ...state.lines.map((l) => `**${l.speaker}** (${fmtTime(l.at)}): ${l.text}  `)].join('\n');
  const r = await api.exportTranscript(md);
  if (r.saved) toast(`Saved to ${r.filePath}`);
});
$('clearBtn').addEventListener('click', () => { state.lines = []; renderTranscript(); });

$('minBtn').addEventListener('click', () => api.minimize());
$('closeBtn').addEventListener('click', () => api.close());

api.onShortcut((action) => {
  if (action === 'screen') $('screenBtn').click();
  else {
    const a = state.meta.modes[state.settings.session.mode].actions[0];
    runAsk({ actionId: a.id, label: a.label });
  }
});

// ---------- settings ----------
function fillSelect(sel, entries, value) {
  sel.innerHTML = entries.map(([v, label]) => `<option value="${OCMarkdown.escapeHtml(v)}">${OCMarkdown.escapeHtml(label)}</option>`).join('');
  if (value !== undefined) sel.value = value;
}

async function openSettings() {
  const s = state.settings;
  const m = state.meta;
  fillSelect($('llmProvider'), Object.entries(m.llmPresets).map(([k, p]) => [k, p.label]), s.llm.provider);
  $('llmModel').value = s.llm.model || '';
  $('llmEffort').value = s.llm.effort || 'low';
  $('llmBaseUrl').value = s.llm.baseUrl || '';
  $('llmKey').value = '';
  $('llmKeyHint').textContent = keyHint(s.llm.hasKey, s.keysEncrypted, s.llm.provider === 'anthropic' ? 'Get a key at console.anthropic.com, or set ANTHROPIC_API_KEY before launching.' : 'Local servers like Ollama need no key.');
  toggleEffort();

  fillSelect($('sttProvider'), Object.entries(m.sttPresets).map(([k, p]) => [k, p.label]), s.stt.provider);
  $('sttBaseUrl').value = s.stt.baseUrl || '';
  $('sttModel').value = s.stt.model || '';
  $('sttLanguage').value = s.stt.language || '';
  $('sttKey').value = '';
  $('sttKeyHint').textContent = keyHint(s.stt.hasKey, s.keysEncrypted, 'A local Whisper server needs no key.');

  let devices = [];
  try { devices = await OCAudio.listInputDevices(); } catch { /* no permission yet */ }
  const devEntries = devices.map((d, i) => [d.deviceId, d.label || `Input ${i + 1}`]);
  fillSelect($('micDevice'), [['default', 'System default'], ...devEntries.filter(([id]) => id !== 'default')], s.audio.micDeviceId);
  fillSelect($('theirSource'), [['system', 'System audio (Windows)'], ['none', 'None (mic only)'], ...devEntries.filter(([id]) => id !== 'default')], s.audio.theirSource);
  $('chunkSeconds').value = s.audio.chunkSeconds;
  $('notes').value = s.session.notes || '';
  $('opacity').value = s.session.opacity;
  $('settings').classList.remove('hidden');
}

function keyHint(hasKey, encrypted, extra) {
  const saved = hasKey ? `A key is saved${encrypted ? ' (encrypted with your system keychain)' : ''}. Leave the box empty to keep it.` : 'No key saved.';
  return `${saved} ${extra}`;
}

function toggleEffort() {
  $('effortRow').style.display = $('llmProvider').value === 'anthropic' ? '' : 'none';
}

$('llmProvider').addEventListener('change', () => {
  const p = state.meta.llmPresets[$('llmProvider').value];
  $('llmModel').value = p.model;
  $('llmBaseUrl').value = p.baseUrl;
  toggleEffort();
});
$('sttProvider').addEventListener('change', () => {
  const p = state.meta.sttPresets[$('sttProvider').value];
  $('sttBaseUrl').value = p.baseUrl;
  $('sttModel').value = p.model;
});
$('opacity').addEventListener('input', (e) => api.updateSettings({ session: { opacity: Number(e.target.value) } }));

$('settingsSave').addEventListener('click', async () => {
  state.settings = await api.updateSettings({
    llm: {
      provider: $('llmProvider').value,
      model: $('llmModel').value.trim(),
      effort: $('llmEffort').value,
      baseUrl: $('llmBaseUrl').value.trim(),
      apiKey: $('llmKey').value.trim(),
    },
    stt: {
      provider: $('sttProvider').value,
      baseUrl: $('sttBaseUrl').value.trim(),
      model: $('sttModel').value.trim(),
      language: $('sttLanguage').value.trim(),
      apiKey: $('sttKey').value.trim(),
    },
    audio: {
      micDeviceId: $('micDevice').value,
      theirSource: $('theirSource').value,
      chunkSeconds: Math.max(3, Math.min(20, Number($('chunkSeconds').value) || 6)),
    },
    session: { notes: $('notes').value, opacity: Number($('opacity').value) },
  });
  $('settings').classList.add('hidden');
  toast('Settings saved.');
});
$('settingsBtn').addEventListener('click', openSettings);
$('settingsClose').addEventListener('click', () => $('settings').classList.add('hidden'));

$('noticeOk').addEventListener('click', async () => {
  state.settings = await api.updateSettings({ firstRunAcknowledged: true });
  $('notice').classList.add('hidden');
});

// ---------- boot ----------
(async function boot() {
  [state.settings, state.meta] = await Promise.all([api.getSettings(), api.getMeta()]);
  document.body.classList.add(`platform-${state.meta.platform}`);
  renderModes();
  $('autoSuggest').checked = Boolean(state.settings.session.autoSuggest);
  if (!state.settings.firstRunAcknowledged) $('notice').classList.remove('hidden');
  if (!state.settings.llm.hasKey && state.settings.llm.provider === 'anthropic' && !state.settings.llm.baseUrl) {
    toast('Add your Anthropic API key in Settings to get answers.', 6000);
  }
})();
