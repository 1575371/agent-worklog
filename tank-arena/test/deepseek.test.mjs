import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { startTankServer } from '../src/server.js';
import { loadAiConfig } from '../src/ai-config.js';

// 指向一个不存在的配置文件，确保用例不受开发者本机环境变量 / config.local.json 影响
const NO_CONFIG = path.join(os.tmpdir(), 'tank-arena-no-ai-config.json');

async function request(base, method, pathname, body) {
  const opts = { method, headers: {} };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(base + pathname, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }
  return { status: res.status, data };
}

/** 只监听本机随机端口的假 DeepSeek 上游，记录每次请求，按 mode 返回不同结果。 */
async function startStubUpstream() {
  const calls = [];
  const state = { mode: 'ok' };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      calls.push({ url: req.url, headers: req.headers, body: raw ? JSON.parse(raw) : null });
      if (state.mode === 'hang') {
        setTimeout(() => res.end(), 1000);
        return;
      }
      if (state.mode === 'unauthorized') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'Invalid API key', type: 'authentication_error' } }));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          id: 'chatcmpl-test',
          model: 'deepseek-chat',
          choices: [{ index: 0, message: { role: 'assistant', content: '左转然后开火' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        }),
      );
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    server,
    calls,
    state,
    baseUrl: `http://127.0.0.1:${server.address().port}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

test('DeepSeek 配置：Key 只来自环境变量或配置文件，环境变量优先', async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'tank-ai-'));
  const configFile = path.join(dir, 'config.local.json');
  await fs.writeFile(
    configFile,
    JSON.stringify({ deepseek: { apiKey: 'sk-from-file', model: 'deepseek-reasoner' } }),
    'utf8',
  );

  const fromFile = loadAiConfig({ env: {}, configPath: configFile });
  assert.equal(fromFile.configured, true);
  assert.equal(fromFile.apiKey, 'sk-from-file');
  assert.equal(fromFile.model, 'deepseek-reasoner');
  assert.equal(fromFile.apiKeySource, `config:${configFile}`);
  assert.equal(fromFile.baseUrl, 'https://api.deepseek.com');

  const fromEnv = loadAiConfig({
    env: { DEEPSEEK_API_KEY: 'sk-from-env', DEEPSEEK_MODEL: 'deepseek-chat' },
    configPath: configFile,
  });
  assert.equal(fromEnv.apiKey, 'sk-from-env');
  assert.equal(fromEnv.apiKeySource, 'env:DEEPSEEK_API_KEY');
  assert.equal(fromEnv.model, 'deepseek-chat');

  const none = loadAiConfig({ env: {}, configPath: path.join(dir, 'missing.json') });
  assert.equal(none.configured, false);
  assert.equal(none.apiKey, null);
  assert.equal(none.apiKeySource, null);

  const broken = path.join(dir, 'broken.json');
  await fs.writeFile(broken, '{oops', 'utf8');
  assert.throws(() => loadAiConfig({ env: {}, configPath: broken }), /不是合法 JSON/);

  await fs.rm(dir, { recursive: true, force: true });
});

test('未配置 Key：GET /api/ai/chat 只返回状态，POST 返回 503 且不泄露密钥字段', async () => {
  const handle = await startTankServer({
    port: 0,
    host: '127.0.0.1',
    aiConfig: loadAiConfig({ env: {}, configPath: NO_CONFIG }),
  });
  const base = handle.baseUrl;
  try {
    const status = await request(base, 'GET', '/api/ai/chat');
    assert.equal(status.status, 200);
    assert.equal(status.data.ok, true);
    assert.equal(status.data.provider, 'deepseek');
    assert.equal(status.data.configured, false);
    assert.equal(status.data.model, 'deepseek-chat');
    assert.equal(status.data.apiKey, undefined);
    assert.equal(status.data.apiKeySource, null);
    assert.match(status.data.hint, /DEEPSEEK_API_KEY/);

    const health = await request(base, 'GET', '/api/health');
    assert.equal(health.data.aiConfigured, false);

    const index = await request(base, 'GET', '/api');
    assert.ok(index.data.endpoints.some((e) => e.method === 'GET' && e.path === '/api/ai/chat'));
    assert.ok(index.data.endpoints.some((e) => e.method === 'POST' && e.path === '/api/ai/chat'));
    assert.equal(index.data.ai.configured, false);

    const notConfigured = await request(base, 'POST', '/api/ai/chat', { prompt: '你好' });
    assert.equal(notConfigured.status, 503);
    assert.equal(notConfigured.data.ok, false);
    assert.equal(notConfigured.data.error.code, 'AI_NOT_CONFIGURED');
    assert.ok(Array.isArray(notConfigured.data.error.details.howToConfigure));

    const invalidBodies = [
      [{}, 'INVALID_MESSAGES'],
      [{ messages: [] }, 'INVALID_MESSAGES'],
      [{ messages: 'hi' }, 'INVALID_MESSAGES'],
      [{ messages: [{ role: 'robot', content: 'x' }] }, 'INVALID_MESSAGES'],
      [{ messages: [{ role: 'user', content: '   ' }] }, 'INVALID_MESSAGES'],
      [{ prompt: '' }, 'INVALID_MESSAGES'],
      [{ prompt: 'hi', temperature: 3 }, 'INVALID_TEMPERATURE'],
      [{ prompt: 'hi', temperature: '0.5' }, 'INVALID_TEMPERATURE'],
      [{ prompt: 'hi', maxTokens: 0 }, 'INVALID_MAX_TOKENS'],
      [{ prompt: 'hi', maxTokens: 12.5 }, 'INVALID_MAX_TOKENS'],
    ];
    for (const [body, code] of invalidBodies) {
      const res = await request(base, 'POST', '/api/ai/chat', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.data.error.code, code, JSON.stringify(body));
    }
  } finally {
    await handle.close();
  }
});

test('已配置 Key：POST /api/ai/chat 转发到 DeepSeek 并返回回复', async () => {
  const upstream = await startStubUpstream();
  const handle = await startTankServer({
    port: 0,
    host: '127.0.0.1',
    aiConfig: loadAiConfig({
      env: { DEEPSEEK_API_KEY: 'sk-test-secret', DEEPSEEK_BASE_URL: upstream.baseUrl },
      configPath: NO_CONFIG,
    }),
  });
  const base = handle.baseUrl;
  try {
    const status = await request(base, 'GET', '/api/ai/chat');
    assert.equal(status.data.configured, true);
    assert.equal(status.data.apiKeySource, 'env:DEEPSEEK_API_KEY');
    assert.equal(JSON.stringify(status.data).includes('sk-test-secret'), false, '状态接口不得返回密钥');

    const ok = await request(base, 'POST', '/api/ai/chat', {
      messages: [
        { role: 'system', content: '你是坦克 AI' },
        { role: 'user', content: '往哪走？' },
      ],
      temperature: 0.2,
      maxTokens: 64,
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.ok, true);
    assert.equal(ok.data.provider, 'deepseek');
    assert.equal(ok.data.model, 'deepseek-chat');
    assert.equal(ok.data.reply, '左转然后开火');
    assert.equal(ok.data.finishReason, 'stop');
    assert.equal(ok.data.usage.total_tokens, 15);
    assert.equal(typeof ok.data.durationMs, 'number');

    assert.equal(upstream.calls.length, 1);
    const call = upstream.calls[0];
    assert.equal(call.url, '/chat/completions');
    assert.equal(call.headers.authorization, 'Bearer sk-test-secret');
    assert.equal(call.body.model, 'deepseek-chat');
    assert.equal(call.body.stream, false);
    assert.equal(call.body.max_tokens, 64);
    assert.equal(call.body.temperature, 0.2);
    assert.deepEqual(call.body.messages, [
      { role: 'system', content: '你是坦克 AI' },
      { role: 'user', content: '往哪走？' },
    ]);

    // prompt 简写等价于一条 user 消息；未指定 temperature 时不带该字段
    const shorthand = await request(base, 'POST', '/api/ai/chat', { prompt: '开火' });
    assert.equal(shorthand.status, 200);
    const second = upstream.calls[1];
    assert.deepEqual(second.body.messages, [{ role: 'user', content: '开火' }]);
    assert.equal('temperature' in second.body, false);
    assert.equal(second.body.max_tokens, 512);

    // 上游报错 → 502，且错误信息中不出现密钥
    upstream.state.mode = 'unauthorized';
    const failed = await request(base, 'POST', '/api/ai/chat', { prompt: '再来' });
    assert.equal(failed.status, 502);
    assert.equal(failed.data.error.code, 'AI_UPSTREAM_ERROR');
    assert.equal(failed.data.error.details.upstreamStatus, 401);
    assert.equal(JSON.stringify(failed.data).includes('sk-test-secret'), false);
  } finally {
    await handle.close();
    await upstream.close();
  }
});

test('DeepSeek 超时：上游无响应时返回 504 AI_TIMEOUT', async () => {
  const upstream = await startStubUpstream();
  upstream.state.mode = 'hang';
  const handle = await startTankServer({
    port: 0,
    host: '127.0.0.1',
    aiConfig: loadAiConfig({
      env: {
        DEEPSEEK_API_KEY: 'sk-timeout',
        DEEPSEEK_BASE_URL: upstream.baseUrl,
        DEEPSEEK_TIMEOUT_MS: '120',
      },
      configPath: NO_CONFIG,
    }),
  });
  try {
    const res = await request(handle.baseUrl, 'POST', '/api/ai/chat', { prompt: '你好' });
    assert.equal(res.status, 504);
    assert.equal(res.data.error.code, 'AI_TIMEOUT');
  } finally {
    await handle.close();
    await upstream.close();
  }
});
