'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { startMockServer, ANSWERS } = require('./mock-server');
const anthropic = require('../src/main/providers/anthropic');
const openaiCompatible = require('../src/main/providers/openai-compatible');
const { transcribe } = require('../src/main/stt');

test('Claude provider streams text through the real SDK and sends the expected request', async () => {
  const mock = await startMockServer();
  try {
    let streamed = '';
    const out = await anthropic.streamReply(
      { apiKey: 'test-key', baseUrl: mock.url, effort: 'low' },
      { system: 'sys', userText: 'Task: Suggest what the user could say next.', imageBase64: 'iVBORw0KGgo=' },
      (d) => { streamed += d; },
    );
    assert.equal(out.text, ANSWERS.screen);
    assert.equal(streamed, ANSWERS.screen);
    assert.equal(out.stopReason, 'end_turn');

    const req = mock.requests.find((r) => r.url === '/v1/messages');
    assert.equal(req.body.model, 'claude-opus-5-5');
    assert.equal(req.body.stream, true);
    assert.equal(req.body.fallbacks, 'default');
    assert.deepEqual(req.body.output_config, { effort: 'low' });
    assert.match(req.headers['anthropic-beta'], /server-side-fallback-2026-07-01/);
    assert.ok(req.headers['x-api-key'] === 'test-key' || req.headers.authorization === 'Bearer test-key');
    assert.equal(req.body.messages[0].content[0].type, 'image');
    assert.equal(req.body.thinking, undefined);
  } finally {
    await mock.close();
  }
});

test('OpenAI-compatible provider streams text', async () => {
  const mock = await startMockServer();
  try {
    let streamed = '';
    const out = await openaiCompatible.streamReply(
      { apiKey: 'k', baseUrl: `${mock.url}/v1`, model: 'local-model' },
      { system: 'sys', userText: "Task: Grade the user's most recent answer" },
      (d) => { streamed += d; },
    );
    assert.equal(out.text, ANSWERS.feedback);
    assert.equal(streamed, ANSWERS.feedback);
    const req = mock.requests.find((r) => r.url === '/v1/chat/completions');
    assert.equal(req.body.model, 'local-model');
    assert.equal(req.headers.authorization, 'Bearer k');
  } finally {
    await mock.close();
  }
});

test('OpenAI-compatible provider asks for a base URL and model', async () => {
  await assert.rejects(openaiCompatible.streamReply({ model: 'x' }, { system: '', userText: '' }, () => {}), /base URL/);
  await assert.rejects(openaiCompatible.streamReply({ baseUrl: 'http://x' }, { system: '', userText: '' }, () => {}), /model/);
});

test('transcription posts multipart audio and returns text', async () => {
  const mock = await startMockServer();
  try {
    const text = await transcribe(
      { baseUrl: `${mock.url}/v1`, model: 'whisper-1', apiKey: 'k', language: 'en' },
      { audio: new Uint8Array([1, 2, 3]), mime: 'audio/webm', filename: 'them-1.webm' },
    );
    assert.match(text, /Thanks for joining/);
    const req = mock.requests.find((r) => r.url === '/v1/audio/transcriptions');
    assert.equal(req.filename, 'them-1.webm');
    assert.equal(req.model, 'whisper-1');
  } finally {
    await mock.close();
  }
});
