// 对手控制机制测试：契约自发现、指令注册表扩展、AI 预设、离线宿主与可插拔驱动。
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';

import { Game } from '../src/game.js';
import { ApiError } from '../src/errors.js';
import { LocalHost } from '../src/local-host.js';
import { serializeGame, restoreGame } from '../src/save.js';
import { AI_PROFILES, DEFAULT_AI_PROFILE_ID } from '../src/ai-profiles.js';
import { CommandRegistry } from '../src/commands.js';
import { ControlClient, LocalPolicy, DeepSeekPolicy, validateCommands } from '../examples/ai-driver.mjs';
import { startTankServer } from '../src/server.js';

let handle;
let base;
const http = async (method, path, body) => {
  const init = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    init.headers['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const res = await fetch(base + path, init);
  return { status: res.status, data: await res.json() };
};

before(async () => {
  handle = await startTankServer({ port: 0, host: '127.0.0.1', autoLoop: false });
  base = handle.baseUrl;
});

after(async () => {
  if (handle) await handle.close();
});

const run = (game, ticks) => {
  for (let i = 0; i < ticks; i++) game.step();
};

function expectApiError(fn, status, code) {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ApiError, `应抛出 ApiError，实际：${err}`);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
}

function fakeFetch(handlers) {
  const calls = [];
  const fn = async (url, init = {}) => {
    const path = String(url).replace(/^https?:\/\/[^/]+/, '');
    calls.push({ path, method: init.method ?? 'GET', body: init.body ? JSON.parse(init.body) : null });
    const handler = handlers[path] || handlers[`${init.method ?? 'GET'} ${path}`];
    if (!handler) throw new Error(`未模拟的请求：${init.method ?? 'GET'} ${path}`);
    const out = typeof handler === 'function' ? handler(calls.at(-1)) : handler;
    return {
      ok: out.status ? out.status < 400 : true,
      status: out.status ?? 200,
      json: async () => out.data ?? out,
    };
  };
  return { fn, calls };
}

// ---------------------------------------------------------------------------

test('HTTP 新接口：capabilities 可自发现，profile 可查询与切换', async () => {
  const caps = await http('GET', '/api/ai/capabilities');
  assert.equal(caps.status, 200);
  assert.ok(caps.data.ok);
  assert.deepEqual(Object.keys(caps.data.commands), ['move', 'stop', 'turn', 'fire', 'auto']);
  assert.equal(caps.data.currentMode, 'builtin');

  const beforeProfile = await http('GET', '/api/ai/profile');
  assert.equal(beforeProfile.data.id, 'balanced');

  const switched = await http('POST', '/api/ai/profile', { profileId: 'aggressive' });
  assert.equal(switched.status, 200);
  assert.equal(switched.data.changed, true);
  assert.equal((await http('GET', '/api/state')).data.aiProfile.id, 'aggressive');

  const bad = await http('POST', '/api/ai/profile', { profileId: 'nope' });
  assert.equal(bad.status, 400);
  assert.equal(bad.data.error.code, 'INVALID_PROFILE');

  const index = await http('GET', '/api');
  assert.ok(index.data.endpoints.some((e) => e.path === '/api/ai/capabilities'));
  assert.equal(index.data.control.capabilitiesPath, '/api/ai/capabilities');
});

test('控制契约自发现：模式、指令 schema、状态字段、事件与 AI 预设', () => {
  const game = new Game();
  const contract = game.describeControl();

  assert.deepEqual(contract.supportedModes, ['external', 'builtin']);
  assert.equal(contract.defaultMode, 'builtin');
  assert.deepEqual(contract.modes.map((m) => m.id), ['builtin', 'external']);
  assert.equal(contract.modes[0].offlineAvailable, true);
  assert.equal(contract.modes[1].offlineAvailable, false);
  assert.deepEqual(Object.keys(contract.commands), ['move', 'stop', 'turn', 'fire', 'auto']);
  assert.deepEqual(contract.commands.move.params.direction.values, ['up', 'right', 'down', 'left']);
  assert.equal(contract.commands.move.params.durationMs.min, 50);
  assert.equal(contract.commands.move.params.durationMs.max, 10000);
  assert.deepEqual(contract.commands.turn.params.direction.values, ['left', 'right']);
  assert.ok(contract.stateFields.includes('controlSource'));
  assert.ok(contract.stateFields.includes('builtinState'));
  assert.ok(contract.events.includes('external_takeover'));
  assert.ok(contract.events.includes('builtin_resume'));
  assert.ok(contract.aiProfiles.includes('cautious'));
  assert.equal(contract.currentProfileId, DEFAULT_AI_PROFILE_ID);
  assert.equal(contract.currentMode, 'builtin');
  assert.match(contract.switching.explicit, /\/api\/ai\/control/);
});

test('指令注册表可扩展：新指令自动出现在 capabilities，参数校验与副作用生效', () => {
  const game = new Game();
  assert.ok(game.commands instanceof CommandRegistry);

  game.commands.register('hold', {
    schema: { action: 'hold', summary: '原地待命指定 tick', params: { ticks: { type: 'integer', required: true, min: 1, max: 10 } } },
    validate(raw) {
      if (!Number.isInteger(raw.ticks) || raw.ticks < 1 || raw.ticks > 10) {
        throw new ApiError(400, 'INVALID_TICKS', 'ticks 需在 1–10 之间');
      }
      return { ticks: raw.ticks };
    },
    apply({ tank, raw }) {
      tank.moving = false;
      return { ticks: raw.ticks };
    },
  });

  assert.ok(game.describeControl().commands.hold);
  const accepted = game.executeAiCommand({ action: 'hold', ticks: 3, owner: 'plugin' });
  assert.equal(accepted.commandSeq, 1);
  assert.equal(accepted.result.ticks, 3);
  assert.equal(accepted.controlSource, 'external');
  assert.equal(accepted.tank.controlOwner, 'plugin');
  assert.equal(game.tanks.ai.moving, false);

  expectApiError(() => game.executeAiCommand({ action: 'hold', ticks: 99 }), 400, 'INVALID_TICKS');
  expectApiError(() => game.executeAiCommand({ action: 'flip' }), 400, 'INVALID_ACTION');
});

test('内置 AI 预设：切换改变行为参数，非法值 400，重开后保留', () => {
  const game = new Game();
  assert.equal(game.aiProfileId, 'balanced');
  assert.equal(game.snapshot().aiProfile.id, 'balanced');
  assert.equal(game.getAiProfileInfo().params.thinkMs, 100);

  const changed = game.setAiProfile({ profileId: 'aggressive' });
  assert.equal(changed.changed, true);
  assert.equal(changed.id, 'aggressive');
  assert.equal(changed.params.thinkMs, AI_PROFILES.aggressive.params.thinkMs);
  assert.equal(game.aiBrain.params.alignTolPx, 12);
  assert.equal(game.snapshot().aiProfile.name, '激进');
  assert.equal(game.getAiControl().aiProfileId, 'aggressive');
  assert.ok(game.events.some((e) => e.type === 'ai_profile_changed'));

  const same = game.setAiProfile({ profileId: 'aggressive' });
  assert.equal(same.changed, false);

  game.reset();
  assert.equal(game.aiProfileId, 'aggressive', '预设是设置项，不应被重开对局重置');

  expectApiError(() => game.setAiProfile({ profileId: 'unknown' }), 400, 'INVALID_PROFILE');
  expectApiError(() => game.setAiProfile({}), 400, 'INVALID_PROFILE');
});

test('稳健预设不会打穿砖墙：对齐射击线含砖墙时转为追击', () => {
  const game = new Game();
  game.setAiProfile({ profileId: 'cautious' });
  // 手工摆成同一行、中间隔一堵砖墙
  game.aiBrain.thinkTimerMs = 9999;
  game.aiBrain.forceThink = true;
  game.grid[7][9] = 'B';
  game.grid[7][10] = 'B';
  game.tanks.ai.x = 8 * 40 + 4;
  game.tanks.ai.y = 7 * 40 + 4;
  game.tanks.player.x = 11 * 40 + 4;
  game.tanks.player.y = 7 * 40 + 4;
  game.aiBrain.think(game.tanks.player);
  assert.equal(game.aiBrain.mode, 'chase');
  assert.equal(game.tanks.ai.builtinState, 'chase');

  game.setAiProfile({ profileId: 'balanced' });
  game.aiBrain.think(game.tanks.player);
  assert.equal(game.aiBrain.mode, 'attack');
});

test('存档携带 AI 预设；脏值回退默认且不影响对局恢复', () => {
  const game = new Game();
  game.setAiProfile({ profileId: 'cautious' });
  run(game, 10);
  const save = serializeGame(game);
  assert.equal(save.aiProfileId, 'cautious');

  const other = new Game();
  restoreGame(other, save);
  assert.equal(other.aiProfileId, 'cautious');
  assert.equal(other.aiBrain.params.shootThroughBrick, false);

  const dirty = { ...save, aiProfileId: 'hacker-profile' };
  const third = new Game();
  restoreGame(third, dirty);
  assert.equal(third.aiProfileId, DEFAULT_AI_PROFILE_ID);
  assert.equal(third.tick, save.tick);
});

test('离线宿主：内置程序无需外部服务即可驱动，capabilities / profile 同形', async () => {
  const host = new LocalHost();
  const contract = await host.capabilities();
  assert.equal(contract.mode, 'local');
  assert.deepEqual(Object.keys(contract.commands), ['move', 'stop', 'turn', 'fire', 'auto']);

  const profile = await host.profile({ profileId: 'aggressive' });
  assert.equal(profile.id, 'aggressive');
  assert.equal((await host.getProfile()).id, 'aggressive');

  const before = await host.getState();
  host.start();
  await new Promise((resolve) => setTimeout(resolve, 260));
  host.stop();
  const after = await host.getState();
  assert.ok(after.tick > before.tick, '内置 AI 应在本地推进模拟时间');
  assert.equal(after.tanks.ai.controlSource, 'builtin', '离线宿主默认由本地程序托管');

  // 离线模式没有 HTTP 服务，外部 AI 无法接入；但引擎层仍保留显式切换接口供本地脚本使用。
  const taken = await host.control({ mode: 'external', owner: 'local-script' });
  assert.equal(taken.mode, 'external');
  const released = await host.control({ mode: 'builtin' });
  assert.equal(released.mode, 'builtin');
});

test('控制客户端：从 capabilities 发现指令并用 owner 锁接管 / 交还', async () => {
  const contract = (new Game()).describeControl();
  const { fn, calls } = fakeFetch({
    '/api/ai/capabilities': { ok: true, ...contract },
    '/api/state': { ok: true, phase: 'playing', tanks: { ai: { alive: true } } },
    '/api/ai/control': (call) => ({ ok: true, mode: call.body.mode, owner: call.body.owner }),
    '/api/ai/command': (call) => ({ ok: true, action: call.body.action, owner: call.body.owner }),
  });
  const client = new ControlClient({ baseUrl: 'http://127.0.0.1:3000', owner: 'test-bot', fetchImpl: fn });
  const caps = await client.capabilities();
  assert.deepEqual(Object.keys(caps.commands), ['move', 'stop', 'turn', 'fire', 'auto']);
  await client.control('external');
  await client.command('move', { direction: 'left', durationMs: 100 });
  await client.control('builtin');

  assert.deepEqual(calls.map((c) => c.path), [
    '/api/ai/capabilities',
    '/api/ai/control',
    '/api/ai/command',
    '/api/ai/control',
  ]);
  assert.equal(calls[1].body.owner, 'test-bot');
  assert.equal(calls[1].body.force, true);
  assert.equal(calls[2].body.direction, 'left');
});

test('可插拔策略：本地启发式产出合法指令；模型应答按 schema 校验；未配置时降级', async () => {
  const contract = (new Game()).describeControl();
  const snap = {
    tick: 120,
    phase: 'playing',
    paused: false,
    grid: Array(15).fill('....................'),
    map: { id: 'fortress' },
    tanks: {
      ai: { centerX: 300, centerY: 300, alive: true, direction: 'right', blocked: false, hp: 3 },
      player: { centerX: 700, centerY: 300, alive: true, hp: 3 },
    },
  };
  const local = new LocalPolicy();
  const commands = local.decide(snap);
  assert.ok(commands.length >= 1 && commands.length <= 2);
  assert.deepEqual(validateCommands(commands, contract), commands);

  assert.deepEqual(
    validateCommands([{ action: 'move', direction: 'up', durationMs: 200 }, { action: 'fire' }], contract),
    [{ action: 'move', direction: 'up', durationMs: 200 }, { action: 'fire' }],
  );
  assert.throws(() => validateCommands([{ action: 'jump' }], contract), /action 未知/);
  assert.throws(() => validateCommands([{ action: 'move', direction: 'up', durationMs: 1 }], contract), /durationMs/);

  assert.deepEqual(local.decide({ ...snap, tick: 121 }), [], '同一策略的连续决策应被节流');

  const fallbackClient = { chat: async () => { throw Object.assign(new Error('未配置 Key'), { code: 'AI_NOT_CONFIGURED' }); } };
  const deepseek = new DeepSeekPolicy(fallbackClient, new LocalPolicy());
  const degraded = await deepseek.decide(snap, contract);
  assert.equal(deepseek.degraded, true);
  assert.match(deepseek.degradeReason, /自动降级为本地策略/);
  assert.ok(degraded.length > 0, '降级后仍由本地策略产出指令');
});
