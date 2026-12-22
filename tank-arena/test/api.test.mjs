import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { startTankServer } from '../src/server.js';
import { DEFAULT_MAP, MAPS, RULES, TURN_LEFT } from '../src/config.js';

let handle;
let base;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function api(method, path, body) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(base + path, opts);
  let data = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }
  return { status: res.status, headers: res.headers, data };
}

async function rawPost(path, rawBody, contentType = 'application/json') {
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'Content-Type': contentType },
    body: rawBody,
  });
  return { status: res.status, headers: res.headers, data: await res.json() };
}

async function getState() {
  return (await api('GET', '/api/state')).data;
}

async function waitFor(fn, { timeout = 2500, interval = 25, message = '条件未在预期时间内满足' } = {}) {
  const start = Date.now();
  let last;
  while (Date.now() - start < timeout) {
    last = await fn();
    if (last) return last;
    await sleep(interval);
  }
  throw new Error(`${message}（last=${JSON.stringify(last)}）`);
}

before(async () => {
  handle = await startTankServer({ port: 0, host: '127.0.0.1' });
  base = handle.baseUrl;
});

after(async () => {
  if (handle) await handle.close();
});

// ---------------------------------------------------------------------------

test('发现与状态接口：/api、/api/health、/api/state', async () => {
  const index = await api('GET', '/api');
  assert.equal(index.status, 200);
  assert.equal(index.data.ok, true);
  assert.equal(index.data.service, 'tank-arena');
  assert.deepEqual(Object.keys(index.data.commands).sort(), ['auto', 'fire', 'move', 'stop', 'turn']);
  assert.ok(index.data.endpoints.some((e) => e.method === 'GET' && e.path === '/api/state'));
  assert.ok(index.data.endpoints.some((e) => e.method === 'POST' && e.path === '/api/ai/command'));
  assert.ok(index.data.endpoints.some((e) => e.method === 'POST' && e.path === '/api/ai/control'));
  assert.ok(index.data.endpoints.some((e) => e.method === 'GET' && e.path === '/api/maps'));
  assert.equal(index.data.control.defaultMode, 'builtin');
  assert.equal(index.data.maps.default, DEFAULT_MAP.id);

  const health = await api('GET', '/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.status, 'up');
  assert.equal(health.data.version, '1.3.0');

  const st = await api('GET', '/api/state');
  assert.equal(st.status, 200);
  assert.match(st.headers.get('content-type'), /application\/json/);
  assert.equal(st.headers.get('access-control-allow-origin'), '*');
  assert.equal(st.data.ok, true);
  assert.equal(st.data.service, 'tank-arena');
  assert.equal(st.data.arena.width, 800);
  assert.equal(st.data.arena.cols, 20);
  assert.equal(st.data.grid.length, 15);
  assert.ok(st.data.grid.every((row) => row.length === 20));
  assert.equal(st.data.map.id, DEFAULT_MAP.id);
  assert.ok(Array.isArray(st.data.map.terrain));
  assert.equal(st.data.rules.winsToMatch, 3);
  assert.equal(st.data.tanks.player.id, 'player');
  assert.equal(st.data.tanks.ai.id, 'ai');
  assert.ok(['builtin', 'external'].includes(st.data.tanks.ai.controlSource));
  assert.ok(Array.isArray(st.data.bullets));
  assert.ok(Array.isArray(st.data.events));
  assert.equal(typeof st.data.tick, 'number');
  assert.equal(typeof st.data.matchId, 'number');
});

test('地图列表与地图切换：GET /api/maps、POST /api/game/reset {"mapId"}', async () => {
  const maps = await api('GET', '/api/maps');
  assert.equal(maps.status, 200);
  assert.equal(maps.data.ok, true);
  assert.equal(maps.data.defaultMapId, DEFAULT_MAP.id);
  assert.deepEqual(
    maps.data.maps.map((m) => m.id),
    MAPS.map((m) => m.id),
  );
  assert.deepEqual(
    maps.data.terrain.map((t) => t.id),
    ['.', 'B', 'S', 'W', 'G'],
  );

  const switched = await api('POST', '/api/game/reset', { mapId: 'crossing' });
  assert.equal(switched.status, 200);
  assert.equal(switched.data.map.id, 'crossing');
  assert.equal(switched.data.map.name, '渡口');
  assert.deepEqual(switched.data.grid, MAPS.find((m) => m.id === 'crossing').template);
  assert.equal(switched.data.tanks.ai.controlSource, 'builtin', '重开后默认对手回到内置程序 AI');

  const current = (await api('GET', '/api/maps')).data.currentMapId;
  assert.equal(current, 'crossing');

  const bad = await api('POST', '/api/game/reset', { mapId: 'atlantis' });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.code, 'INVALID_MAP');
  assert.ok(Array.isArray(bad.data.error.details.allowed));

  // 恢复默认地图，避免影响后续用例
  await api('POST', '/api/game/reset', { mapId: DEFAULT_MAP.id });
});

test('控制权接口：GET /api/ai/control 查询；POST 接管 / 交还 / 抢占 / 校验', async () => {
  await api('POST', '/api/game/reset');

  const initial = await api('GET', '/api/ai/control');
  assert.equal(initial.status, 200);
  assert.equal(initial.data.mode, 'builtin');
  assert.equal(initial.data.owner, null);

  const taken = await api('POST', '/api/ai/control', { mode: 'external', owner: 'bot-a' });
  assert.equal(taken.status, 200);
  assert.equal(taken.data.mode, 'external');
  assert.equal(taken.data.controlSource, 'external');
  assert.equal(taken.data.owner, 'bot-a');
  assert.equal(taken.data.changed, true);
  assert.equal(taken.data.tank.moving, false);
  assert.equal(taken.data.tank.builtinState, null);

  const state = await getState();
  assert.equal(state.tanks.ai.controlSource, 'external');
  assert.equal(state.tanks.ai.controlOwner, 'bot-a');
  assert.ok(state.events.some((e) => e.type === 'external_takeover'));

  // 其他 owner 抢占被拒绝
  const conflict = await api('POST', '/api/ai/control', { mode: 'external', owner: 'bot-b' });
  assert.equal(conflict.status, 409);
  assert.equal(conflict.data.error.code, 'CONTROL_HELD');
  assert.equal(conflict.data.error.details.owner, 'bot-a');

  const conflictCmd = await api('POST', '/api/ai/command', { action: 'stop', owner: 'bot-b' });
  assert.equal(conflictCmd.status, 409);
  assert.equal(conflictCmd.data.error.code, 'CONTROL_HELD');

  const forced = await api('POST', '/api/ai/control', { mode: 'external', owner: 'bot-b', force: true });
  assert.equal(forced.status, 200);
  assert.equal(forced.data.owner, 'bot-b');

  const released = await api('POST', '/api/ai/control', { mode: 'builtin', force: true });
  assert.equal(released.status, 200);
  assert.equal(released.data.mode, 'builtin');
  assert.equal(released.data.owner, null);
  assert.ok(['chase', 'patrol', 'attack'].includes(released.data.builtinState));

  // 参数校验
  const badMode = await api('POST', '/api/ai/control', { mode: 'ai' });
  assert.equal(badMode.status, 400);
  assert.equal(badMode.data.error.code, 'INVALID_MODE');

  const missingMode = await api('POST', '/api/ai/control', {});
  assert.equal(missingMode.status, 400);
  assert.equal(missingMode.data.error.code, 'INVALID_MODE');

  const badOwner = await api('POST', '/api/ai/control', { mode: 'external', owner: '' });
  assert.equal(badOwner.status, 400);
  assert.equal(badOwner.data.error.code, 'INVALID_OWNER');

  const badForce = await api('POST', '/api/ai/control', { mode: 'external', force: 'yes' });
  assert.equal(badForce.status, 400);
  assert.equal(badForce.data.error.code, 'INVALID_FORCE');

  const empty = await fetch(base + '/api/ai/control', { method: 'POST' });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error.code, 'INVALID_JSON');

  const wrongMethod = await fetch(base + '/api/ai/control', { method: 'DELETE' });
  assert.equal(wrongMethod.status, 405);
});

test('静态资源、CORS 预检、错误方法与路径穿越防护', async () => {
  const html = await fetch(base + '/');
  assert.equal(html.status, 200);
  assert.match(html.headers.get('content-type'), /text\/html/);
  const htmlText = await html.text();
  assert.match(htmlText, /像素装甲/);
  assert.match(htmlText, /\/app\.js/);
  assert.match(htmlText, /\/engine\.bundle\.js/);

  const bundle = await fetch(base + '/engine.bundle.js');
  assert.equal(bundle.status, 200);
  assert.match(bundle.headers.get('content-type'), /javascript/);
  assert.match(await bundle.text(), /TankArenaEngine/);

  const offline = await fetch(base + '/offline.html');
  assert.equal(offline.status, 200);
  assert.match(offline.headers.get('content-type'), /text\/html/);
  const offlineText = await offline.text();
  assert.match(offlineText, /__TANK_OFFLINE_FILE__/);
  assert.doesNotMatch(offlineText, /src="\//);
  assert.doesNotMatch(offlineText, /href="\//);

  const sw = await fetch(base + '/sw.js');
  assert.equal(sw.status, 200);
  assert.match(await sw.text(), /startsWith\('\/api\/'\)/);

  const manifest = await fetch(base + '/manifest.webmanifest');
  assert.equal(manifest.status, 200);
  assert.match(manifest.headers.get('content-type'), /manifest\+json/);

  const js = await fetch(base + '/app.js');
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);

  const css = await fetch(base + '/styles.css');
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);

  const preflight = await fetch(base + '/api/ai/command', { method: 'OPTIONS' });
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), '*');
  assert.match(preflight.headers.get('access-control-allow-methods'), /POST/);

  const wrongMethod = await fetch(base + '/api/state', { method: 'POST' });
  assert.equal(wrongMethod.status, 405);
  assert.match(wrongMethod.headers.get('allow'), /GET/);
  const wrongBody = await wrongMethod.json();
  assert.equal(wrongBody.ok, false);
  assert.equal(wrongBody.error.code, 'METHOD_NOT_ALLOWED');

  const missing = await api('GET', '/api/not-exist');
  assert.equal(missing.status, 404);
  assert.equal(missing.data.ok, false);
  assert.equal(missing.data.error.code, 'NOT_FOUND');

  const traversal = await fetch(base + '/..%2fpackage.json');
  assert.ok([403, 404].includes(traversal.status), `路径穿越应被拒绝，实际 HTTP ${traversal.status}`);
});

test('外部 AI 全流程：接管 → turn → 定时 move → stop → fire → auto', async () => {
  const reset = await api('POST', '/api/game/reset');
  assert.equal(reset.status, 200);
  assert.equal(reset.data.reset, true);
  assert.equal(reset.data.phase, 'playing');

  // stop 触发接管并停下（内置 AI 可能已走了 0~1 个 tick）
  const stop = await api('POST', '/api/ai/command', { action: 'stop' });
  assert.equal(stop.status, 200);
  assert.equal(stop.data.ok, true);
  assert.equal(stop.data.accepted, true);
  assert.equal(stop.data.action, 'stop');
  assert.equal(stop.data.controlSource, 'external');
  assert.equal(stop.data.tank.controlSource, 'external');
  assert.equal(stop.data.tank.moving, false);
  assert.equal(stop.data.tank.builtinState, null);
  assert.ok(stop.data.commandSeq >= 1);
  const baseDir = stop.data.result.direction;
  assert.ok(['up', 'right', 'down', 'left'].includes(baseDir));

  // turn left：原地逆时针 90°
  const left = await api('POST', '/api/ai/command', { action: 'turn', direction: 'left' });
  assert.equal(left.status, 200);
  assert.equal(left.data.commandSeq, stop.data.commandSeq + 1);
  assert.deepEqual(left.data.result, { relative: 'left', from: baseDir, to: TURN_LEFT[baseDir] });
  assert.equal(left.data.tank.direction, TURN_LEFT[baseDir]);
  assert.equal(left.data.tank.moving, false);
  assert.deepEqual(left.data.tank.lastCommand, {
    seq: left.data.commandSeq,
    action: 'turn',
    direction: 'left',
    durationMs: null,
    tick: left.data.tick,
  });

  // turn right：转回原朝向
  const right = await api('POST', '/api/ai/command', { action: 'turn', direction: 'right' });
  assert.equal(right.data.tank.direction, baseDir);
  assert.equal(right.data.result.from, TURN_LEFT[baseDir]);

  // 状态查询应同步反映外部接管与最近指令
  let st = await getState();
  assert.equal(st.tanks.ai.controlSource, 'external');
  assert.equal(st.tanks.ai.builtinState, null);
  assert.equal(st.tanks.ai.commandSeq, right.data.commandSeq);
  assert.equal(st.tanks.ai.lastCommand.action, 'turn');
  assert.ok(st.events.some((e) => e.type === 'external_takeover'));

  // 定时 move left 300ms：应前进约 33.6px 后自动停下
  const beforeX = st.tanks.ai.x;
  const move = await api('POST', '/api/ai/command', { action: 'move', direction: 'left', durationMs: 300 });
  assert.equal(move.status, 200);
  assert.deepEqual(move.data.result, { direction: 'left', durationMs: 300, persistent: false });
  assert.equal(move.data.tank.moving, true);
  assert.equal(move.data.tank.direction, 'left');
  assert.ok(move.data.tank.moveRemainingMs > 0);

  const afterMove = await waitFor(
    async () => {
      const s = await getState();
      return !s.tanks.ai.moving && s.tanks.ai.x < beforeX - 15 ? s : null;
    },
    { timeout: 2500, message: '定时移动未在预期时间内自动停止' },
  );
  const dx = beforeX - afterMove.tanks.ai.x;
  assert.ok(dx > 24 && dx < 44, `300ms 位移应约为 33.6px，实际 ${dx}`);
  assert.equal(afterMove.tanks.ai.direction, 'left');
  assert.equal(afterMove.tanks.ai.moveRemainingMs, 0);
  assert.equal(afterMove.tanks.ai.controlSource, 'external');

  // fire：首次成功，冷却内再次请求返回 fired:false
  const fire1 = await api('POST', '/api/ai/command', { action: 'fire' });
  assert.equal(fire1.status, 200);
  assert.equal(fire1.data.accepted, true);
  assert.equal(fire1.data.result.fired, true);
  assert.equal(typeof fire1.data.result.bulletId, 'number');
  assert.ok(fire1.data.tank.fireCooldownMs > 0);

  const fire2 = await api('POST', '/api/ai/command', { action: 'fire' });
  assert.equal(fire2.status, 200);
  assert.equal(fire2.data.accepted, true);
  assert.equal(fire2.data.result.fired, false);
  assert.equal(fire2.data.result.reason, 'cooldown');
  assert.ok(fire2.data.result.retryInMs > 0);

  // auto：交还内置 AI，之后应恢复自动移动
  const auto = await api('POST', '/api/ai/command', { action: 'auto' });
  assert.equal(auto.status, 200);
  assert.equal(auto.data.controlSource, 'builtin');
  assert.equal(auto.data.result.alreadyBuiltin, false);
  assert.equal(auto.data.tank.controlSource, 'builtin');
  assert.ok(['chase', 'patrol'].includes(auto.data.result.builtinState));

  const pos = { x: auto.data.tank.x, y: auto.data.tank.y };
  const resumed = await waitFor(
    async () => {
      const s = await getState();
      const a = s.tanks.ai;
      return a.controlSource === 'builtin' && (a.x !== pos.x || a.y !== pos.y) ? a : null;
    },
    { timeout: 2500, message: '交还内置 AI 后未恢复自动移动' },
  );
  assert.equal(resumed.controlSource, 'builtin');
  assert.ok(resumed.builtinState === 'chase' || resumed.builtinState === 'attack' || resumed.builtinState === 'patrol');
});

test('外部指令校验：非法 JSON / 请求体 / action / direction / duration 均返回 400', async () => {
  const beforeSeq = (await getState()).tanks.ai.commandSeq;

  const badJson = await rawPost('/api/ai/command', '{bad json');
  assert.equal(badJson.status, 400);
  assert.equal(badJson.data.ok, false);
  assert.equal(badJson.data.error.code, 'INVALID_JSON');

  const empty = await fetch(base + '/api/ai/command', { method: 'POST' });
  assert.equal(empty.status, 400);
  assert.equal((await empty.json()).error.code, 'INVALID_JSON');

  const arrayBody = await rawPost('/api/ai/command', '[]');
  assert.equal(arrayBody.status, 400);
  assert.equal(arrayBody.data.error.code, 'INVALID_BODY');

  const primitive = await rawPost('/api/ai/command', '"hello"');
  assert.equal(primitive.status, 400);
  assert.equal(primitive.data.error.code, 'INVALID_BODY');

  const cases = [
    [{ action: 'dash' }, 'INVALID_ACTION'],
    [{}, 'INVALID_ACTION'],
    [{ action: 'move' }, 'INVALID_DIRECTION'],
    [{ action: 'move', direction: 'north' }, 'INVALID_DIRECTION'],
    [{ action: 'turn' }, 'INVALID_DIRECTION'],
    [{ action: 'turn', direction: 'up' }, 'INVALID_DIRECTION'],
    [{ action: 'move', direction: 'left', durationMs: 49 }, 'INVALID_DURATION'],
    [{ action: 'move', direction: 'left', durationMs: 10001 }, 'INVALID_DURATION'],
    [{ action: 'move', direction: 'left', durationMs: 120.5 }, 'INVALID_DURATION'],
    [{ action: 'move', direction: 'left', durationMs: '500' }, 'INVALID_DURATION'],
  ];
  for (const [body, code] of cases) {
    const res = await api('POST', '/api/ai/command', body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.data.ok, false);
    assert.equal(res.data.error.code, code, JSON.stringify(body));
    assert.equal(typeof res.data.error.message, 'string');
  }

  const afterSeq = (await getState()).tanks.ai.commandSeq;
  assert.equal(afterSeq, beforeSeq, '被拒绝的请求不应消耗 commandSeq');
});

test('暂停 / 恢复 / 重开：状态闸门与状态复位', async () => {
  const reset1 = await api('POST', '/api/game/reset');
  assert.equal(reset1.status, 200);

  const paused = await api('POST', '/api/game/pause', { paused: true });
  assert.equal(paused.status, 200);
  assert.equal(paused.data.paused, true);
  assert.equal(paused.data.unchanged, false);

  const s1 = await getState();
  assert.equal(s1.paused, true);
  await sleep(160);
  const s2 = await getState();
  assert.equal(s2.tick, s1.tick, '暂停期间 tick 不应推进');

  const blocked = await api('POST', '/api/ai/command', { action: 'stop' });
  assert.equal(blocked.status, 409);
  assert.equal(blocked.data.error.code, 'GAME_PAUSED');

  const invalidPause = await api('POST', '/api/game/pause', { paused: 'yes' });
  assert.equal(invalidPause.status, 400);
  assert.equal(invalidPause.data.error.code, 'INVALID_PAUSED');

  const missingPause = await api('POST', '/api/game/pause', {});
  assert.equal(missingPause.status, 400);
  assert.equal(missingPause.data.error.code, 'INVALID_PAUSED');

  const resumed = await api('POST', '/api/game/pause', { paused: false });
  assert.equal(resumed.status, 200);
  assert.equal(resumed.data.paused, false);
  const advanced = await waitFor(
    async () => {
      const s = await getState();
      return !s.paused && s.tick > s2.tick ? s : null;
    },
    { timeout: 1500, message: '恢复后 tick 未继续推进' },
  );
  assert.equal(advanced.paused, false);

  // 无请求体重开
  const oldMatchId = advanced.matchId;
  const reset2 = await fetch(base + '/api/game/reset', { method: 'POST' });
  assert.equal(reset2.status, 200);
  const data = await reset2.json();
  assert.equal(data.ok, true);
  assert.equal(data.reset, true);
  assert.equal(data.matchId, oldMatchId + 1);
  assert.equal(data.phase, 'playing');
  assert.equal(data.paused, false);
  assert.equal(data.winner, null);
  assert.deepEqual(data.grid, DEFAULT_MAP.template);
  assert.equal(data.tanks.player.score, 0);
  assert.equal(data.tanks.ai.score, 0);
  assert.equal(data.tanks.ai.controlSource, 'builtin');
  assert.equal(data.tanks.ai.commandSeq, 0);
  assert.equal(data.tanks.ai.lastCommand, null);
  assert.ok(data.tick < 30);
  assert.equal(data.events[0].type, 'match_start');
});

test('玩家输入接口：键盘移动、开火、松键与参数校验', async () => {
  await api('POST', '/api/game/reset');

  const input = await api('POST', '/api/player/input', { keys: ['up', 'fire'] });
  assert.equal(input.status, 200);
  assert.equal(input.data.ok, true);
  assert.deepEqual(input.data.keys, ['up', 'fire']);
  assert.equal(input.data.direction, 'up');
  assert.equal(input.data.fire, true);
  assert.equal(input.data.staleAfterMs, RULES.playerInputStaleMs);

  const moved = await waitFor(
    async () => {
      const s = await getState();
      return s.tanks.player.y < 272 ? s : null;
    },
    { timeout: 1500, message: '玩家坦克未按输入向上移动' },
  );
  assert.equal(moved.tanks.player.direction, 'up');
  assert.ok(
    moved.tanks.player.fireCooldownMs > 0 ||
      moved.bullets.some((b) => b.owner === 'player') ||
      moved.events.some((e) => e.type === 'brick_destroyed' && e.owner === 'player'),
    '按住 fire 应发射炮弹',
  );

  // 松键
  const release = await api('POST', '/api/player/input', { keys: [] });
  assert.equal(release.status, 200);
  assert.equal(release.data.direction, null);
  assert.equal(release.data.fire, false);
  const stopped = await waitFor(
    async () => {
      const s = await getState();
      return s.tanks.player.moving === false ? s : null;
    },
    { timeout: 800, message: '松键后玩家坦克未停止' },
  );
  assert.equal(stopped.tanks.player.moving, false);

  const badKey = await api('POST', '/api/player/input', { keys: ['jump'] });
  assert.equal(badKey.status, 400);
  assert.equal(badKey.data.error.code, 'INVALID_KEYS');

  const missing = await api('POST', '/api/player/input', {});
  assert.equal(missing.status, 400);
  assert.equal(missing.data.error.code, 'INVALID_KEYS');

  const notArray = await api('POST', '/api/player/input', { keys: 'up' });
  assert.equal(notArray.status, 400);
  assert.equal(notArray.data.error.code, 'INVALID_KEYS');
});

test('SSE 状态流：返回 text/event-stream 与完整状态帧', async () => {
  const ac = new AbortController();
  const res = await fetch(base + '/api/stream', {
    signal: ac.signal,
    headers: { Accept: 'text/event-stream' },
  });
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /text\/event-stream/);
  assert.equal(res.headers.get('access-control-allow-origin'), '*');

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let stateFrame = null;
  const deadline = Date.now() + 2000;
  while (!stateFrame && Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      const line = frame.split('\n').find((l) => l.startsWith('data: '));
      if (line) {
        stateFrame = JSON.parse(line.slice(6));
        break;
      }
    }
  }
  assert.ok(stateFrame, '未在 2 秒内收到 SSE 状态帧');
  assert.equal(stateFrame.ok, true);
  assert.equal(stateFrame.service, 'tank-arena');
  assert.ok(Array.isArray(stateFrame.grid));
  assert.ok(stateFrame.tanks && stateFrame.tanks.ai);
  assert.equal(typeof stateFrame.tick, 'number');

  ac.abort();
  try {
    await reader.cancel();
  } catch {
    // ignore
  }
  await sleep(40);
});
