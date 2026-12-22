// 离线能力测试：存档往返、断线降级恢复、本地引擎宿主、本地存储与打包产物。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

import { Game } from '../src/game.js';
import { ApiError } from '../src/errors.js';
import { SERVICE_VERSION, TICK_RATE } from '../src/config.js';
import { SAVE_VERSION, restoreGame, serializeGame } from '../src/save.js';
import { LocalHost } from '../src/local-host.js';
import { DEFAULT_SETTINGS, SaveStore, STORE_KEYS } from '../src/save-store.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function stripVolatile(snapshot) {
  const copy = { ...snapshot };
  delete copy.serverTime;
  return copy;
}

function memoryStorage() {
  const mem = new Map();
  return {
    mem,
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
}

function fakeClock() {
  let t = 0;
  let nextId = 1;
  const timers = new Map();
  return {
    now: () => t,
    setTimer: (fn) => {
      const id = nextId++;
      timers.set(id, fn);
      return id;
    },
    clearTimer: (id) => {
      timers.delete(id);
    },
    advance(ms, step = 8) {
      for (let i = 0; i < ms; i += step) {
        t += step;
        for (const fn of [...timers.values()]) fn();
      }
    },
    get timerCount() {
      return timers.size;
    },
  };
}

// ---------------------------------------------------------------------------
// 存档
// ---------------------------------------------------------------------------

test('存档往返：serialize → JSON → restore 后除 AI 决策状态外完全一致', () => {
  const game = new Game({ mapId: 'crossing' });
  game.setPlayerInput(['right', 'fire']);
  for (let i = 0; i < 240; i++) game.step();

  const save = JSON.parse(JSON.stringify(serializeGame(game)));
  assert.equal(save.saveVersion, SAVE_VERSION);
  assert.equal(save.mapId, 'crossing');

  const restored = new Game();
  restoreGame(restored, save);

  assert.equal(restored.tick, game.tick);
  assert.equal(restored.mapId, 'crossing');
  assert.equal(restored.phase, game.phase);
  assert.deepEqual(restored.grid, game.grid);
  assert.deepEqual(restored.bullets, game.bullets);
  assert.equal(restored.tanks.player.x, game.tanks.player.x);
  assert.equal(restored.tanks.ai.score, game.tanks.ai.score);

  // 唯一允许的差异：内置 AI 重新决策（builtinState 可能不同）
  const a = stripVolatile(game.snapshot());
  const b = stripVolatile(restored.snapshot());
  a.tanks.ai.builtinState = null;
  b.tanks.ai.builtinState = null;
  assert.deepEqual(b, a);
});

test('断线降级：用 /api/state 快照恢复，外部接管自动交还内置程序 AI', () => {
  const online = new Game();
  online.executeAiCommand({ action: 'move', direction: 'left', owner: 'bot-x' });
  for (let i = 0; i < 45; i++) online.step();
  assert.equal(online.tanks.ai.controlSource, 'external');

  const snapshot = JSON.parse(JSON.stringify(online.snapshot()));
  const offline = new Game();
  restoreGame(offline, snapshot, { handOverToBuiltin: true });

  assert.equal(offline.tick, 45);
  assert.equal(offline.tanks.ai.controlSource, 'builtin');
  assert.equal(offline.tanks.ai.controlOwner, null);
  assert.equal(offline.tanks.ai.moveRemainingMs, 0);
  // 快照坐标经过 round2，恢复后允许亚像素误差
  assert.ok(Math.abs(offline.tanks.ai.x - online.tanks.ai.x) < 0.01);
  assert.ok(offline.events.some((e) => e.type === 'builtin_resume'));

  // 交还后内置 AI 会继续行动
  const before = offline.tanks.ai.x;
  for (let i = 0; i < 60; i++) offline.step();
  assert.notEqual(offline.tanks.ai.x, before);
});

test('非法存档一律返回 400 INVALID_SAVE，且不修改引擎', () => {
  const good = serializeGame(new Game());
  const cases = [
    ['null', null],
    ['数字', 42],
    ['空对象', {}],
    ['未知地图', { ...good, mapId: 'nope' }],
    ['存档版本不符', { ...good, saveVersion: 99 }],
    ['网格行数错误', { ...good, grid: good.grid.slice(0, 5) }],
    ['网格含未知地形', { ...good, grid: ['x'.repeat(20), ...good.grid.slice(1)] }],
    ['phase 非法', { ...good, phase: 'paused' }],
    ['缺坦克', { ...good, tanks: { player: good.tanks.player } }],
    ['坐标非法', { ...good, tanks: { ...good.tanks, player: { ...good.tanks.player, x: 'NaN' } } }],
    ['朝向非法', { ...good, tanks: { ...good.tanks, ai: { ...good.tanks.ai, direction: 'north' } } }],
    ['炮弹方向非法', { ...good, bullets: [{ id: 1, owner: 'ai', x: 10, y: 10, direction: 'up-left', ttlMs: 100 }] }],
    ['炮弹 owner 非法', { ...good, bullets: [{ id: 1, owner: 'ghost', x: 10, y: 10, direction: 'up', ttlMs: 100 }] }],
  ];

  for (const [label, data] of cases) {
    const game = new Game();
    const before = JSON.stringify(stripVolatile(game.snapshot()));
    assert.throws(
      () => restoreGame(game, data),
      (err) => err instanceof ApiError && err.status === 400 && err.code === 'INVALID_SAVE',
      `应拒绝：${label}`,
    );
    assert.equal(JSON.stringify(stripVolatile(game.snapshot())), before, `引擎不应被修改：${label}`);
  }
});

test('脏存档被修正：出生点被堵、坦克重叠、0 血存活', () => {
  // 1) 出生点被堵 + 两辆存活坦克重叠
  const save = serializeGame(new Game());
  const spawn = { col: 2, row: 7 };
  const row = save.grid[spawn.row].split('');
  row[spawn.col] = 'B';
  save.grid[spawn.row] = row.join('');
  save.tanks.ai.x = save.tanks.player.x;
  save.tanks.ai.y = save.tanks.player.y;

  const game = new Game();
  restoreGame(game, save);
  assert.equal(game.grid[spawn.row][spawn.col], '.', '出生点应恢复为可通行');
  const p = game.tanks.player;
  const a = game.tanks.ai;
  const overlap = p.x < a.x + 32 && p.x + 32 > a.x && p.y < a.y + 32 && p.y + 32 > a.y;
  assert.equal(overlap, false, '重叠的坦克应被分开');
  assert.equal(p.alive, true);

  // 2) 0 血却标记为存活 → 归一为阵亡态
  const save2 = serializeGame(new Game());
  save2.tanks.player.hp = 0;
  save2.tanks.player.alive = true;
  const game2 = new Game();
  restoreGame(game2, save2);
  assert.equal(game2.tanks.player.alive, false);
  assert.equal(game2.tanks.player.hp, 0);
  assert.ok(game2.tanks.player.respawnMs > 0);
});

// ---------------------------------------------------------------------------
// 本地引擎宿主
// ---------------------------------------------------------------------------

test('本地宿主：固定步长主循环、状态帧订阅与接口形状', async () => {
  const clock = fakeClock();
  const host = new LocalHost({
    game: new Game({ mapId: 'maze' }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });

  const frames = [];
  const off = host.subscribe((frame) => frames.push(frame));
  host.start();
  assert.equal(frames.length, 1, '启动后立即推送一帧');

  clock.advance(1000);
  assert.ok(Math.abs(host.game.tick - TICK_RATE) <= 2, `1 秒应推进约 60 tick，实际 ${host.game.tick}`);
  assert.ok(frames.length > 30);
  assert.equal(frames.at(-1).mode, 'local');
  assert.equal(frames.at(-1).ok, true);

  const state = await host.getState();
  assert.equal(state.mode, 'local');
  assert.equal(state.map.id, 'maze');

  const maps = await host.getMaps();
  assert.equal(maps.maps.length, 3);
  assert.equal(maps.currentMapId, 'maze');

  const paused = await host.pause({ paused: true });
  assert.equal(paused.paused, true);
  const tickWhilePaused = host.game.tick;
  clock.advance(500);
  assert.equal(host.game.tick, tickWhilePaused, '暂停时不应推进');

  await assert.rejects(() => host.pause({}), (err) => err.code === 'INVALID_PAUSED');
  await assert.rejects(() => host.setInput({}), (err) => err.code === 'INVALID_KEYS');
  await assert.rejects(() => host.setInput({ keys: ['jump'] }), (err) => err.code === 'INVALID_KEYS');

  const input = await host.setInput({ keys: ['up', 'fire'] });
  assert.equal(input.direction, 'up');
  assert.equal(input.fire, true);

  await host.pause({ paused: false });
  const turn = await host.command({ action: 'turn', direction: 'left' });
  assert.equal(turn.accepted, true);
  assert.equal(turn.controlSource, 'external');

  const control = await host.control({ mode: 'builtin' });
  assert.equal(control.mode, 'builtin');

  const reset = await host.reset({ mapId: 'crossing' });
  assert.equal(reset.reset, true);
  assert.equal(reset.map.id, 'crossing');
  assert.equal(reset.tanks.ai.controlSource, 'builtin');

  await assert.rejects(() => host.reset({ mapId: 'nope' }), (err) => err.code === 'INVALID_MAP');

  off();
  host.stop();
  assert.equal(host.running, false);
  const tickAfterStop = host.game.tick;
  clock.advance(300);
  assert.equal(host.game.tick, tickAfterStop, '停止后不再推进');
});

test('本地宿主：默认定时器必须包一层（浏览器里直接以 this 调用原生 setInterval 会抛 Illegal invocation）', () => {
  const host = new LocalHost();
  assert.notEqual(host.setTimer, setInterval);
  assert.notEqual(host.clearTimer, clearInterval);
  host.start();
  assert.equal(host.running, true);
  host.stop();
  assert.equal(host.running, false);
});

test('本地宿主：导出 / 恢复存档', () => {
  const clock = fakeClock();
  const host = new LocalHost({
    game: new Game(),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  host.start();
  clock.advance(700);

  const save = JSON.parse(JSON.stringify(host.exportSave()));
  assert.equal(save.saveVersion, SAVE_VERSION);
  assert.ok(save.tick > 30);

  const other = new LocalHost({
    game: new Game(),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
  });
  other.restoreSave(save);
  assert.equal(other.game.tick, save.tick);
  assert.throws(() => other.restoreSave({ nope: true }), (err) => err.code === 'INVALID_SAVE');
});

// ---------------------------------------------------------------------------
// 本地存储
// ---------------------------------------------------------------------------

test('本地存储：设置清洗、持久化与旧版音效开关迁移', () => {
  const storage = memoryStorage();
  const store = new SaveStore(storage);
  assert.equal(store.available, true);
  assert.equal(store.persistent, true);
  assert.deepEqual(store.loadSettings(), { ...DEFAULT_SETTINGS });

  store.saveSettings({ sound: false, connection: 'offline', mapId: 'maze' });
  assert.deepEqual(new SaveStore(storage).loadSettings(), {
    ...DEFAULT_SETTINGS,
    sound: false,
    connection: 'offline',
    mapId: 'maze',
  });

  // 非法值被丢弃，保留默认值
  store.saveSettings({ mapId: 'atlantis', connection: 'satellite', sound: 'yes' });
  const cleaned = store.loadSettings();
  assert.equal(cleaned.mapId, 'maze');
  assert.equal(cleaned.connection, 'offline');
  assert.equal(cleaned.sound, false);

  // 旧版只有 tank-arena-sound 时迁移
  const legacy = memoryStorage();
  legacy.setItem('tank-arena-sound', 'off');
  assert.equal(new SaveStore(legacy).loadSettings().sound, false);
});

test('本地存储：战绩累计、同一场去重、每图最快获胜与历史', () => {
  const storage = memoryStorage();
  let now = 1_700_000_000_000;
  const store = new SaveStore(storage, { now: () => (now += 1000) });

  const first = store.recordMatch({
    matchKey: 'm1',
    mapId: 'fortress',
    winner: 'player',
    playerScore: 3,
    aiScore: 1,
    durationMs: 42_000,
    mode: 'offline',
  });
  assert.equal(first.recorded, true);
  const dup = store.recordMatch({
    matchKey: 'm1',
    mapId: 'fortress',
    winner: 'player',
    playerScore: 3,
    aiScore: 1,
    durationMs: 42_000,
    mode: 'offline',
  });
  assert.equal(dup.recorded, false, '同一场不重复计数');

  store.recordMatch({
    matchKey: 'm2',
    mapId: 'fortress',
    winner: 'player',
    playerScore: 3,
    aiScore: 0,
    durationMs: 30_000,
    mode: 'online',
  });
  store.recordMatch({
    matchKey: 'm3',
    mapId: 'maze',
    winner: 'ai',
    playerScore: 0,
    aiScore: 3,
    durationMs: 25_000,
    mode: 'offline',
  });

  const p = new SaveStore(storage).loadProgress();
  assert.deepEqual(p.totals, { matches: 3, wins: 2, losses: 1, kills: 6, deaths: 4 });
  assert.deepEqual(p.streak, { current: 0, best: 2 });
  assert.deepEqual(p.maps.fortress, { matches: 2, wins: 2, bestWinMs: 30_000 });
  assert.deepEqual(p.maps.maze, { matches: 1, wins: 0, bestWinMs: null });
  assert.equal(p.history.length, 3);
  assert.equal(p.history[0].result, 'lose');
  assert.equal(p.history[0].mode, 'offline');

  store.resetProgress();
  assert.equal(store.loadProgress().totals.matches, 0);
});

test('本地存储：对局存档读写、清除与导入导出', () => {
  const storage = memoryStorage();
  const store = new SaveStore(storage, { now: () => 1_700_000_000_000 });
  const save = serializeGame(new Game());

  assert.equal(store.loadMatch(), null);
  store.saveMatch(save, { mapName: '河谷要塞', score: '1:0' });
  const loaded = store.loadMatch();
  assert.equal(loaded.save.tick, save.tick);
  assert.equal(loaded.meta.mapName, '河谷要塞');
  assert.equal(loaded.savedAt, 1_700_000_000_000);

  store.clearMatch();
  assert.equal(store.loadMatch(), null);

  store.saveSettings({ sound: false });
  store.recordMatch({ matchKey: 'x', mapId: 'maze', winner: 'player', playerScore: 3, aiScore: 2, durationMs: 1000 });
  store.saveMatch(save);
  const exported = store.exportAll();
  assert.match(exported, /"app": "tank-arena"/);

  const target = new SaveStore(memoryStorage());
  const imported = target.importAll(exported);
  assert.equal(imported.ok, true);
  assert.equal(imported.hasMatch, true);
  assert.equal(target.loadSettings().sound, false);
  assert.equal(target.loadProgress().totals.wins, 1);
  assert.equal(target.loadMatch().save.tick, save.tick);

  assert.equal(target.importAll('not json').ok, false);
  assert.equal(target.importAll('{"app":"other"}').ok, false);
  assert.equal(target.importAll('{"app":"tank-arena","version":99}').ok, false);
  assert.equal(target.loadProgress().totals.wins, 1, '导入失败不应覆盖现有数据');

  target.clearAll();
  assert.equal(target.loadProgress().totals.matches, 0);
  assert.equal(target.loadMatch(), null);
});

test('本地存储：storage 不可用或数据损坏时退回内存兜底', () => {
  const denied = new SaveStore({
    getItem() {
      throw new Error('denied');
    },
    setItem() {
      throw new Error('denied');
    },
    removeItem() {},
  });
  assert.equal(denied.available, false);
  assert.equal(denied.persistent, false);
  denied.saveSettings({ sound: false });
  assert.equal(denied.loadSettings().sound, false, '内存兜底仍可读写');

  const corrupt = memoryStorage();
  corrupt.setItem(STORE_KEYS.settings, '{oops');
  corrupt.setItem(STORE_KEYS.progress, '[]');
  const store = new SaveStore(corrupt);
  assert.deepEqual(store.loadSettings(), { ...DEFAULT_SETTINGS });
  assert.equal(store.lastError, 'corrupt');
  assert.equal(store.loadProgress().totals.matches, 0);

  // 探测时可用、运行中配额写满：本次会话仍可读写，但提示不会持久化
  let failWrites = false;
  const quota = new SaveStore({
    getItem: () => null,
    setItem() {
      if (failWrites) throw new Error('QuotaExceededError');
    },
    removeItem() {},
  });
  assert.equal(quota.available, true);
  failWrites = true;
  quota.saveSettings({ sound: false });
  assert.equal(quota.lastError, 'quota');
  assert.equal(quota.persistent, false);
  assert.equal(quota.loadSettings().sound, false, '写入失败后仍能从内存读回');
});

// ---------------------------------------------------------------------------
// 打包产物
// ---------------------------------------------------------------------------

test('打包产物：engine.bundle.js 可独立执行且与源码引擎一致', async () => {
  const code = await fs.readFile(path.join(ROOT, 'public', 'engine.bundle.js'), 'utf8');
  assert.match(code, new RegExp(`'${SERVICE_VERSION.replace(/\./g, '\\.')}'`), '打包产物应包含当前版本号（否则请重新 npm run build）');

  const sandbox = { window: {}, console, setTimeout, clearTimeout, setInterval, clearInterval, performance };
  vm.createContext(sandbox);
  vm.runInContext(code, sandbox, { filename: 'engine.bundle.js' });
  const api = sandbox.window.TankArenaEngine;
  assert.ok(api && typeof api.Game === 'function');

  const bundled = new api.Game({ mapId: 'crossing' });
  const source = new Game({ mapId: 'crossing' });
  for (const g of [bundled, source]) g.setPlayerInput(['right', 'fire']);
  for (let i = 0; i < 200; i++) {
    bundled.step();
    source.step();
  }
  // 打包引擎运行在 vm 沙箱里，跨 realm 对象不能用 deepStrictEqual 比较，这里比 JSON
  assert.equal(JSON.stringify(stripVolatile(bundled.snapshot())), JSON.stringify(stripVolatile(source.snapshot())));
});

test('打包产物：offline.html 自包含、不引用外部资源', async () => {
  const html = await fs.readFile(path.join(ROOT, 'public', 'offline.html'), 'utf8');
  assert.match(html, /window\.__TANK_OFFLINE_FILE__ = true/);
  assert.match(html, /<style>/);
  assert.match(html, /<script type="module">/);
  assert.match(html, /TankArenaEngine/);
  assert.doesNotMatch(html, /src="\//, '不应引用站内绝对路径脚本');
  assert.doesNotMatch(html, /href="\//, '不应引用站内绝对路径样式或图标');
  assert.doesNotMatch(html, /<link[^>]+rel="stylesheet"/, '样式应已内联');
});

test('Service Worker：只缓存静态外壳，不缓存 API', async () => {
  const sw = await fs.readFile(path.join(ROOT, 'public', 'sw.js'), 'utf8');
  assert.match(sw, /startsWith\('\/api\/'\)/);
  assert.match(sw, /engine\.bundle\.js/);
  assert.match(sw, /network-first|fetch\(req\)/);
});
