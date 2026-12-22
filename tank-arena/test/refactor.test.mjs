// 分层重构新增测试：验证兼容层、集中路由表、/api/v1 别名与统一中间件。
// 不修改既有 51 项断言；本文件只补充重构引入的验收点。

import test from 'node:test';
import assert from 'node:assert/strict';
import { startTankServer, apiIndex as legacyApiIndex } from '../src/server.js';
import { apiIndex } from '../src/http/controllers/meta-controller.js';
import { Game as LegacyGame } from '../src/game.js';
import { Game } from '../src/core/game.js';
import { ApiError as LegacyApiError } from '../src/errors.js';
import { ApiError } from '../src/core/errors.js';
import { createRoutes, listRoutes } from '../src/http/router.js';
import { readJsonBody } from '../src/http/middleware/validate.js';
import { handleError } from '../src/http/middleware/error-handler.js';

const VOLATILE = new Set([
  'serverTime', 'time', 'uptimeSec', 'tick', 'simTimeMs', 'matchId', 'sinceTick', 'commandSeq', 'seq',
  'x', 'y', 'centerX', 'centerY', 'fireCooldownMs', 'invulnerableMs', 'respawnMs', 'moveRemainingMs', 'durationMs',
]);
function strip(value) {
  if (Array.isArray(value)) return value.map(strip);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) if (!VOLATILE.has(key)) out[key] = strip(value[key]);
    return out;
  }
  return value;
}

test('兼容层：旧导入路径与新分层指向同一实现', () => {
  assert.equal(LegacyGame, Game, 'src/game.js 必须 re-export core/game.js 的同一类');
  assert.equal(LegacyApiError, ApiError, 'src/errors.js 必须 re-export 同一错误类型');
  assert.deepEqual(legacyApiIndex(), apiIndex(), '旧 apiIndex 与控制器输出必须一致');
});

test('命名路由表：13 个端点 / 16 个 method+path 条目，路径与方法唯一', () => {
  const noop = async () => {};
  const controllers = {
    meta: { index: noop, health: noop, maps: noop },
    state: { get: noop, stream: noop },
    ai: {
      capabilities: { get: noop },
      profile: { get: noop, post: noop },
      control: { get: noop, post: noop },
      command: { post: noop },
      chat: { get: noop, post: noop },
    },
    game: { reset: { post: noop }, pause: { post: noop } },
  };
  // createRoutes 只需要这些 handler 形状；input 单独补上。
  controllers.game.input = { post: noop };
  const routes = createRoutes(controllers);
  const flat = listRoutes(routes);
  assert.equal(flat.length, 16);
  assert.ok(flat.some((r) => r.name === 'state.get' && r.method === 'GET' && r.path === '/api/state'));
  assert.ok(flat.some((r) => r.name === 'ai.command.post' && r.method === 'POST' && r.path === '/api/ai/command'));
  const keys = flat.map((r) => `${r.method} ${r.path}`);
  assert.equal(new Set(keys).size, keys.length, '不允许重复 method+path');
  assert.deepEqual(keys.slice().sort(), [
    'GET /api', 'GET /api/health', 'GET /api/state', 'GET /api/stream',
    'GET /api/maps', 'GET /api/ai/control', 'POST /api/ai/control',
    'POST /api/ai/command', 'GET /api/ai/capabilities', 'GET /api/ai/profile',
    'POST /api/ai/profile', 'GET /api/ai/chat', 'POST /api/ai/chat',
    'POST /api/game/reset', 'POST /api/game/pause', 'POST /api/player/input',
  ].sort(), '13 个原端点的方法与路径必须逐一保持');
});

test('路由别名：/api/v1/* 与旧路径同形，未知 /api 路径仍 404', async () => {
  const handle = await startTankServer({ port: 0, host: '127.0.0.1', autoLoop: false });
  try {
    const base = handle.baseUrl;
    for (let i = 0; i < 20; i++) handle.game.step();

    const oldState = await (await fetch(`${base}/api/state`)).json();
    const aliasState = await (await fetch(`${base}/api/v1/state`)).json();
    assert.deepEqual(strip(aliasState), strip(oldState));

    const reset = await fetch(`${base}/api/v1/game/reset`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    });
    assert.equal(reset.status, 200);
    assert.equal((await reset.json()).reset, true);

    const opt = await fetch(`${base}/api/v1/state`, { method: 'OPTIONS' });
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get('access-control-allow-origin'), '*');

    const wrong = await fetch(`${base}/api/v1/state`, { method: 'POST' });
    assert.equal(wrong.status, 405);
    assert.match(wrong.headers.get('allow'), /GET/);

    for (const p of ['/api/nope', '/api/v1/nope']) {
      const res = await fetch(base + p);
      assert.equal(res.status, 404);
      assert.equal((await res.json()).error.code, 'NOT_FOUND');
    }
  } finally {
    await handle.close();
  }
});

test('统一校验：body 读取错误码与必填字段助手保持一致', async () => {
  const req = (text) => ({ async *[Symbol.asyncIterator]() { yield Buffer.from(text, 'utf8'); } });
  await assert.rejects(() => readJsonBody(req('')), (e) => e.status === 400 && e.code === 'INVALID_JSON');
  await assert.rejects(() => readJsonBody(req('{oops')), (e) => e.code === 'INVALID_JSON');
  await assert.rejects(() => readJsonBody(req('[]')), (e) => e.code === 'INVALID_BODY');
  await assert.rejects(() => readJsonBody(req('x'.repeat(16 * 1024 + 1))), (e) => e.status === 413 && e.code === 'PAYLOAD_TOO_LARGE');
  assert.deepEqual(await readJsonBody(req('') , { allowEmpty: true }), {});
});

test('统一错误处理：ApiError、未知异常与 headersSent 保护', () => {
  const fakeRes = (headersSent = false) => ({
    headersSent, head: null, body: null, ended: false,
    writeHead(status, headers) { this.head = { status, headers }; },
    end(chunk) { this.body = chunk; this.ended = true; },
  });

  const apiRes = fakeRes();
  handleError(new ApiError(400, 'INVALID_KEYS', 'bad'), {}, apiRes);
  assert.equal(apiRes.head.status, 400);
  assert.equal(JSON.parse(apiRes.body).error.code, 'INVALID_KEYS');

  const sentRes = fakeRes(true);
  handleError(new Error('late'), {}, sentRes);
  assert.equal(sentRes.head, null, '响应已开始时不得改写状态码');
  assert.equal(sentRes.ended, true);

  const original = console.error;
  console.error = () => {};
  try {
    const errRes = fakeRes();
    handleError(new Error('boom'), {}, errRes);
    assert.equal(errRes.head.status, 500);
    assert.equal(JSON.parse(errRes.body).error.code, 'INTERNAL_ERROR');
  } finally {
    console.error = original;
  }
});
