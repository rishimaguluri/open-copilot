'use strict';

// A local stand-in for the Anthropic Messages API, an OpenAI-style chat API and an
// OpenAI-style transcription API. Used by the tests and the screenshot script so the
// whole app can run end to end without real keys or network access.

const http = require('http');

const SCRIPT = {
  them: [
    'Thanks for joining. We have about thirty minutes, so let us dive in.',
    'Tell me about a time you had to convince a team to change direction.',
    'Interesting. What would you do differently if you ran that project again?',
    'How do you think about pricing for a product like ours?',
  ],
  you: [
    'Sure, happy to walk through it.',
    'At my last internship our team was building the wrong dashboard and I pushed us to talk to users first.',
    'I would set up the user interviews in week one instead of week three.',
  ],
};

const ANSWERS = {
  screen: '**On your screen:** a pricing page with three tiers ($19, $49, $99 per seat).\n- The middle tier is marked "Most popular".\n- If they ask about pricing, anchor on the $49 tier and ask how many seats they need.',
  suggest: '- "Before I answer, can I ask what pushed you to look at this now?"\n- "Here is how I would think about it: start with what customers already pay for the problem, then price below that."\n- Ask them which part matters most: cost, speed or reliability.',
  feedback: '**Score: 7/10**\n- **Worked:** clear situation and a concrete action (talking to users first).\n- **Fix:** no result. Say what changed, with a number if you have one.\n- **Try:** "After five interviews we cut two features and shipped two weeks early."',
  default: '- Start with the customer\'s problem, then the price.\n- Mention one number you are sure of.\n- End with a question back to them.',
};

function pickAnswer(text, hasImage) {
  if (hasImage) return ANSWERS.screen;
  if (/Grade the user's most recent answer/.test(text)) return ANSWERS.feedback;
  if (/Suggest what the user could say next/.test(text)) return ANSWERS.suggest;
  return ANSWERS.default;
}

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function streamAnthropic(res, body, answer, delayMs) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', 'request-id': 'req_mock' });
  const send = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
  send('message_start', {
    message: {
      id: 'msg_mock', type: 'message', role: 'assistant', model: body.model, content: [],
      stop_reason: null, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 1 },
    },
  });
  send('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
  for (const piece of answer.match(/\S+\s*/g) || []) {
    send('content_block_delta', { index: 0, delta: { type: 'text_delta', text: piece } });
    if (delayMs) await sleep(delayMs);
  }
  send('content_block_stop', { index: 0 });
  send('message_delta', { delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 60 } });
  send('message_stop', {});
  res.end();
}

async function streamOpenAI(res, answer) {
  res.writeHead(200, { 'content-type': 'text/event-stream' });
  for (const piece of answer.match(/\S+\s*/g) || []) {
    res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece }, finish_reason: null }] })}\n\n`);
  }
  res.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`);
  res.write('data: [DONE]\n\n');
  res.end();
}

function startMockServer({ port = 0, delayMs = 0 } = {}) {
  const requests = [];
  const counters = { you: 0, them: 0 };
  const server = http.createServer(async (req, res) => {
    const raw = await readBody(req);
    const entry = { method: req.method, url: req.url, headers: req.headers };
    requests.push(entry);

    if (req.method === 'POST' && req.url === '/v1/messages') {
      const body = JSON.parse(raw.toString('utf8'));
      entry.body = body;
      const content = body.messages[0].content;
      const text = Array.isArray(content) ? content.filter((b) => b.type === 'text').map((b) => b.text).join('\n') : String(content);
      const hasImage = Array.isArray(content) && content.some((b) => b.type === 'image');
      return streamAnthropic(res, body, pickAnswer(text, hasImage), delayMs);
    }
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      const body = JSON.parse(raw.toString('utf8'));
      entry.body = body;
      const user = body.messages.find((m) => m.role === 'user');
      const text = Array.isArray(user.content) ? user.content.map((p) => p.text || '').join('\n') : user.content;
      const hasImage = Array.isArray(user.content) && user.content.some((p) => p.type === 'image_url');
      return streamOpenAI(res, pickAnswer(text, hasImage));
    }
    if (req.method === 'POST' && req.url === '/v1/audio/transcriptions') {
      const asText = raw.toString('latin1');
      const fname = (asText.match(/filename="([^"]+)"/) || [])[1] || 'you-1.webm';
      entry.filename = fname;
      entry.model = (asText.match(/name="model"\r\n\r\n([^\r]+)/) || [])[1];
      const who = fname.startsWith('them') ? 'them' : 'you';
      const lines = SCRIPT[who];
      const text = lines[counters[who]++ % lines.length];
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ text }));
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: 'not found' }));
  });
  return new Promise((resolve) => {
    server.listen(port, '127.0.0.1', () => {
      const { port: p } = server.address();
      resolve({ url: `http://127.0.0.1:${p}`, requests, close: () => new Promise((r) => server.close(r)) });
    });
  });
}

module.exports = { startMockServer, ANSWERS, SCRIPT };

if (require.main === module) {
  const port = Number(process.env.PORT || 8787);
  startMockServer({ port, delayMs: Number(process.env.DELAY_MS || 40) }).then(({ url }) => console.log(`mock server on ${url}`));
}
