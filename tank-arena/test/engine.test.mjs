import test from 'node:test';
import assert from 'node:assert/strict';

import { Game } from '../src/game.js';
import { ApiError } from '../src/errors.js';
import {
  ARENA,
  DEFAULT_MAP,
  MAPS,
  RULES,
  TANK_SIZE,
  TURN_LEFT,
  TURN_RIGHT,
  isTankBlocked,
  spawnRect,
  tileCenter,
  validateMap,
} from '../src/config.js';

const run = (game, ticks) => {
  for (let i = 0; i < ticks; i++) game.step();
};

const centerOf = (tank) => ({ x: tank.x + tank.width / 2, y: tank.y + tank.height / 2 });

const placeTank = (tank, col, row, direction) => {
  const center = tileCenter(col, row);
  tank.x = center.x - TANK_SIZE / 2;
  tank.y = center.y - TANK_SIZE / 2;
  tank.direction = direction;
  tank.moving = false;
  tank.blocked = false;
};

const expectApiError = (fn, status, code) => {
  assert.throws(fn, (err) => {
    assert.ok(err instanceof ApiError, `应抛出 ApiError，实际：${err}`);
    assert.equal(err.status, status);
    assert.equal(err.code, code);
    return true;
  });
};

// ---------------------------------------------------------------------------

test('初始快照：双坦克、地图、规则与事件符合契约', () => {
  const game = new Game();
  const state = game.snapshot();

  assert.equal(state.service, 'tank-arena');
  assert.equal(state.matchId, 1);
  assert.equal(state.tick, 0);
  assert.equal(state.phase, 'playing');
  assert.equal(state.paused, false);
  assert.equal(state.winner, null);

  assert.deepEqual(
    { width: state.arena.width, height: state.arena.height, tileSize: state.arena.tileSize, cols: state.arena.cols, rows: state.arena.rows },
    { width: 800, height: 600, tileSize: 40, cols: 20, rows: 15 },
  );
  assert.equal(state.grid.length, 15);
  assert.ok(state.grid.every((row) => row.length === 20));
  assert.deepEqual(state.grid, DEFAULT_MAP.template);

  // 地图元数据与地形图例
  assert.equal(state.map.id, DEFAULT_MAP.id);
  assert.equal(state.map.name, DEFAULT_MAP.name);
  assert.deepEqual(
    state.map.terrain.map((t) => t.id),
    ['.', 'B', 'S', 'W', 'G'],
  );
  const water = state.map.terrain.find((t) => t.id === 'W');
  assert.equal(water.tankPassable, false);
  assert.equal(water.bulletPassable, true);

  const playerSpawn = spawnRect('player', DEFAULT_MAP);
  const aiSpawn = spawnRect('ai', DEFAULT_MAP);
  assert.equal(state.tanks.player.x, playerSpawn.x);
  assert.equal(state.tanks.player.y, playerSpawn.y);
  assert.equal(state.tanks.ai.x, aiSpawn.x);
  assert.equal(state.tanks.ai.y, aiSpawn.y);

  assert.equal(state.tanks.player.controlSource, 'keyboard');
  assert.equal(state.tanks.player.alive, true);
  assert.equal(state.tanks.player.hp, RULES.maxHp);
  assert.equal('builtinState' in state.tanks.player, false);

  // 默认对手是内置程序 AI
  assert.equal(state.tanks.ai.controlSource, 'builtin');
  assert.equal(state.tanks.ai.controlOwner, null);
  assert.equal(state.tanks.ai.builtinState, 'chase');
  assert.equal(state.tanks.ai.commandSeq, 0);
  assert.equal(state.tanks.ai.lastCommand, null);
  assert.equal(state.tanks.ai.moveRemainingMs, 0);

  assert.deepEqual(state.bullets, []);
  assert.equal(state.events[0].type, 'match_start');
  assert.equal(state.rules.tickRate, 60);
  assert.equal(state.rules.winsToMatch, 3);
  assert.equal(state.rules.tankSpeed.player, 142);
  assert.equal(state.rules.tankSpeed.ai, 112);
});

test('边界处理：四个方向都被夹紧在竞技场内并标记 blocked', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' }); // 接管 AI，避免干扰
  const player = game.tanks.player;

  // 左边界
  player.x = 3;
  player.y = 300;
  game.setPlayerInput(['left']);
  run(game, 5);
  assert.equal(player.x, 0);
  assert.equal(player.blocked, true);

  // 上边界
  player.x = 300;
  player.y = 3;
  game.setPlayerInput(['up']);
  run(game, 5);
  assert.equal(player.y, 0);
  assert.equal(player.blocked, true);

  // 右边界
  player.x = ARENA.width - TANK_SIZE - 3;
  player.y = 20;
  game.setPlayerInput(['right']);
  run(game, 5);
  assert.equal(player.x, ARENA.width - TANK_SIZE);
  assert.equal(player.blocked, true);

  // 下边界
  player.x = 300;
  player.y = ARENA.height - TANK_SIZE - 3;
  game.setPlayerInput(['down']);
  run(game, 5);
  assert.equal(player.y, ARENA.height - TANK_SIZE);
  assert.equal(player.blocked, true);

  // 松键后 blocked 复位
  game.setPlayerInput([]);
  run(game, 1);
  assert.equal(player.moving, false);
  assert.equal(player.blocked, false);
});

test('障碍碰撞：钢墙挡车挡弹，砖墙挡车但可被击毁', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const player = game.tanks.player;

  // 玩家出生点 (2,7) 向上：第 6 行是空地，第 5 行 (2,5) 是砖墙 → 车顶停在 y=240
  game.setPlayerInput(['up']);
  run(game, 75);
  assert.equal(player.y, 240);
  assert.equal(player.x, 84);
  assert.equal(player.blocked, true);
  assert.equal(game.grid[5][2], 'B'); // 撞击不会破坏砖墙

  // 钢墙挡弹：站在 (8,7) 向右开火，紧邻的 (9,7) 是钢墙 → 炮弹出膛即被弹开
  const g2 = new Game();
  g2.executeAiCommand({ action: 'stop' });
  placeTank(g2.tanks.player, 8, 7, 'right');
  g2.setPlayerInput(['fire']);
  run(g2, 1);
  g2.setPlayerInput([]);
  assert.ok(g2.tanks.player.fireCooldownMs > 0, '应已开火');
  assert.equal(g2.bullets.length, 0);
  assert.equal(g2.grid[7][9], 'S');
  assert.ok(g2.events.some((e) => e.type === 'steel_impact'));
  assert.equal(g2.tanks.ai.hp, RULES.maxHp);

  // 砖墙可击毁：站在 (1,6) 向上开火，砖墙在 (1,5)
  const g3 = new Game();
  g3.executeAiCommand({ action: 'stop' });
  placeTank(g3.tanks.player, 1, 6, 'up');
  g3.setPlayerInput(['fire']);
  run(g3, 1);
  g3.setPlayerInput([]);
  run(g3, 20);
  assert.equal(g3.grid[5][1], '.');
  assert.equal(g3.grid[5][2], 'B');
  const brickEvent = g3.events.find((e) => e.type === 'brick_destroyed');
  assert.ok(brickEvent);
  assert.equal(brickEvent.col, 1);
  assert.equal(brickEvent.row, 5);
  assert.equal(g3.bullets.length, 0);
});

test('水域与草丛：水域挡车不挡弹，草丛可通行且不挡弹', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const player = game.tanks.player;

  // 水域挡车：(7,3) 向右，(8,3)~(11,3) 是水 → 车右边缘停在 x=320
  assert.equal(game.grid[3][8], 'W');
  placeTank(player, 7, 3, 'right');
  game.setPlayerInput(['right']);
  run(game, 40);
  assert.equal(player.x + TANK_SIZE, 320);
  assert.equal(player.blocked, true);
  assert.equal(game.grid[3][8], 'W', '坦克不能破坏水域');

  // 炮弹飞越水域：同一位置向右开火，炮弹应穿过 (8..11,3) 的水面
  game.setPlayerInput([]);
  run(game, 1);
  const fired = game.tryFire(player);
  assert.equal(fired.fired, true);
  let crossedWater = false;
  let destroyedByWater = false;
  for (let i = 0; i < 30; i++) {
    game.step();
    for (const b of game.bullets) {
      const cx = b.x + b.width / 2;
      if (cx > 330 && cx < 470) crossedWater = true;
    }
    if (game.events.some((e) => e.type === 'brick_destroyed' || e.type === 'steel_impact')) {
      destroyedByWater = true;
    }
  }
  assert.equal(crossedWater, true, '炮弹应能飞越水域');
  assert.equal(destroyedByWater, false, '水域不应被击毁或弹开炮弹');

  // 草丛可通行：(6,6) 是草丛，从 (4,6) 向右可直接驶入并穿过
  assert.equal(game.grid[6][6], 'G');
  placeTank(player, 4, 6, 'right');
  game.setPlayerInput(['right']);
  run(game, 30);
  const cx = player.x + TANK_SIZE / 2;
  assert.ok(cx > 6 * ARENA.tileSize, '坦克应能驶入草丛格');
  assert.equal(player.blocked, false);
});

test('地图：全部地图合法、对称、连通，可切换且非法 mapId 返回 400', () => {
  for (const map of MAPS) {
    assert.deepEqual(validateMap(map), [], `地图 ${map.id} 应通过校验`);
    // 左右镜像对称
    for (const row of map.template) {
      for (let c = 0; c < ARENA.cols / 2; c++) {
        assert.equal(row[c], row[ARENA.cols - 1 - c], `地图 ${map.id} 第 ${c} 列不对称`);
      }
    }
    // 所有坦克可通行格连通（含两个出生点）
    const seen = new Set([`${map.spawns.player.col},${map.spawns.player.row}`]);
    const queue = [{ ...map.spawns.player }];
    while (queue.length > 0) {
      const cur = queue.shift();
      for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nc = cur.col + dc;
        const nr = cur.row + dr;
        if (nc < 0 || nc >= ARENA.cols || nr < 0 || nr >= ARENA.rows) continue;
        const key = `${nc},${nr}`;
        if (seen.has(key) || isTankBlocked(map.template[nr][nc])) continue;
        seen.add(key);
        queue.push({ col: nc, row: nr });
      }
    }
    assert.ok(seen.has(`${map.spawns.ai.col},${map.spawns.ai.row}`), `地图 ${map.id} 苍蓝出生点应与玩家连通`);
    for (const p of map.patrolPoints) {
      assert.ok(seen.has(`${p.col},${p.row}`), `地图 ${map.id} 巡逻点 (${p.col},${p.row}) 应可达`);
    }
  }

  // 切换地图
  const game = new Game();
  assert.equal(game.mapId, DEFAULT_MAP.id);
  game.reset({ mapId: 'maze' });
  assert.equal(game.mapId, 'maze');
  assert.deepEqual(game.snapshot().grid, MAPS.find((m) => m.id === 'maze').template);

  // 缺省 mapId：沿用当前地图
  game.reset();
  assert.equal(game.mapId, 'maze');

  // 非法 mapId
  expectApiError(() => game.reset({ mapId: 'nope' }), 400, 'INVALID_MAP');
  expectApiError(() => game.reset({ mapId: 42 }), 400, 'INVALID_MAP');
});

test('坦克碰撞：移动方被另一辆坦克的 AABB 挡住，不发生重叠', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const player = game.tanks.player;
  const ai = game.tanks.ai;

  // 把两车放到第 6 行（整行可通行，草丛也不挡车）：AI 在 (8,6)，玩家在 (3,6) 向右开
  placeTank(ai, 8, 6, 'left');
  placeTank(player, 3, 6, 'right');

  game.setPlayerInput(['right']);
  run(game, 80);

  assert.equal(player.x + TANK_SIZE, ai.x);
  assert.equal(player.x, ai.x - TANK_SIZE);
  assert.equal(player.blocked, true);
  assert.equal(ai.x, tileCenter(8, 6).x - TANK_SIZE / 2);
});

test('玩家输入：最新按下的方向优先，超时未续期自动松键', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const player = game.tanks.player;
  placeTank(player, 4, 6, 'right'); // 第 6 行全空，5 tick 内不会撞墙

  // keys 数组中第一个方向键生效；客户端会把最新按下的键放在最前
  game.setPlayerInput(['right', 'up']);
  run(game, 5);
  assert.equal(player.direction, 'right');
  assert.ok(player.x > tileCenter(4, 6).x - TANK_SIZE / 2);

  // 模拟心跳超时
  game.playerInput.updatedAt = Date.now() - RULES.playerInputStaleMs - 100;
  run(game, 1);
  assert.deepEqual(game.playerInput.keys, []);
  assert.equal(player.moving, false);
});

test('外部指令：turn / move / stop / fire / auto 完整闭环', () => {
  const game = new Game();

  // turn left：接管 + 原地左转 90°
  const turnLeft = game.executeAiCommand({ action: 'turn', direction: 'left' });
  assert.equal(turnLeft.ok, true);
  assert.equal(turnLeft.accepted, true);
  assert.equal(turnLeft.commandSeq, 1);
  assert.equal(turnLeft.action, 'turn');
  assert.equal(turnLeft.controlSource, 'external');
  assert.deepEqual(turnLeft.result, { relative: 'left', from: 'left', to: TURN_LEFT.left });
  assert.equal(turnLeft.tank.direction, 'down');
  assert.equal(turnLeft.tank.moving, false);
  assert.equal(turnLeft.tank.builtinState, null);
  assert.deepEqual(turnLeft.tank.lastCommand, {
    seq: 1,
    action: 'turn',
    direction: 'left',
    durationMs: null,
    tick: 0,
  });
  assert.ok(game.events.some((e) => e.type === 'external_takeover'));

  // turn right：再右转 90° 回到原朝向
  const turnRight = game.executeAiCommand({ action: 'turn', direction: 'right' });
  assert.equal(turnRight.commandSeq, 2);
  assert.deepEqual(turnRight.result, { relative: 'right', from: 'down', to: TURN_RIGHT.down });
  assert.equal(turnRight.tank.direction, 'left');
  assert.equal(turnRight.tank.moving, false);

  // move（持续）：设朝向并前进，直到 stop
  const startX = turnRight.tank.x;
  const move = game.executeAiCommand({ action: 'move', direction: 'left' });
  assert.equal(move.commandSeq, 3);
  assert.deepEqual(move.result, { direction: 'left', durationMs: null, persistent: true });
  assert.equal(move.tank.moving, true);
  assert.equal(move.tank.direction, 'left');
  assert.equal(move.tank.moveRemainingMs, 0);
  run(game, 10);
  assert.ok(Math.abs(game.tanks.ai.x - (startX - 112 * (10 / 60))) < 1e-6);
  assert.equal(game.tanks.ai.moving, true);

  // stop：立即停止并保持朝向
  const xAfterMove = game.tanks.ai.x;
  const stop = game.executeAiCommand({ action: 'stop' });
  assert.equal(stop.commandSeq, 4);
  assert.deepEqual(stop.result, { direction: 'left' });
  assert.equal(stop.tank.moving, false);
  assert.equal(stop.tank.direction, 'left');
  run(game, 5);
  assert.equal(game.tanks.ai.x, xAfterMove);

  // move + durationMs：定时 200ms（12 tick）后自动停止，位移 = 112 * 0.2 = 22.4
  const timedStartX = game.tanks.ai.x;
  const timed = game.executeAiCommand({ action: 'move', direction: 'left', durationMs: 200 });
  assert.equal(timed.commandSeq, 5);
  assert.deepEqual(timed.result, { direction: 'left', durationMs: 200, persistent: false });
  assert.equal(timed.tank.moveRemainingMs, 200);
  run(game, 11);
  assert.equal(game.tanks.ai.moving, true);
  assert.ok(game.tanks.ai.moveRemainingMs > 0);
  run(game, 1);
  assert.equal(game.tanks.ai.moving, false);
  assert.equal(game.tanks.ai.moveRemainingMs, 0);
  assert.ok(Math.abs(timedStartX - game.tanks.ai.x - 112 * 0.2) < 1e-6);

  // fire：成功 + 冷却中拒绝再次开火
  const fire1 = game.executeAiCommand({ action: 'fire' });
  assert.equal(fire1.commandSeq, 6);
  assert.equal(fire1.result.fired, true);
  assert.equal(typeof fire1.result.bulletId, 'number');
  assert.equal(game.bullets.length, 1);
  assert.equal(fire1.tank.fireCooldownMs, RULES.fireCooldownMs.ai);

  const fire2 = game.executeAiCommand({ action: 'fire' });
  assert.equal(fire2.commandSeq, 7);
  assert.equal(fire2.accepted, true);
  assert.equal(fire2.result.fired, false);
  assert.equal(fire2.result.reason, 'cooldown');
  assert.ok(fire2.result.retryInMs > 0 && fire2.result.retryInMs <= RULES.fireCooldownMs.ai);
  assert.equal(game.bullets.length, 1);

  // auto：交还内置 AI，立即重新决策并开始移动
  const auto = game.executeAiCommand({ action: 'auto' });
  assert.equal(auto.commandSeq, 8);
  assert.equal(auto.controlSource, 'builtin');
  assert.equal(auto.result.alreadyBuiltin, false);
  assert.equal(auto.result.builtinState, 'chase');
  assert.equal(auto.tank.controlSource, 'builtin');
  assert.equal(auto.tank.builtinState, 'chase');
  assert.equal(auto.tank.moving, false);
  assert.ok(game.events.some((e) => e.type === 'builtin_resume'));
  run(game, 5);
  assert.equal(game.tanks.ai.controlSource, 'builtin');
  assert.ok(game.tanks.ai.builtinState === 'chase' || game.tanks.ai.builtinState === 'attack');

  // 重复 auto 也接受，但标记 alreadyBuiltin
  const auto2 = game.executeAiCommand({ action: 'auto' });
  assert.equal(auto2.commandSeq, 9);
  assert.equal(auto2.result.alreadyBuiltin, true);
});

test('参数校验：非法 action / direction / duration 返回 400 且不消耗 commandSeq', () => {
  const game = new Game();

  expectApiError(() => game.executeAiCommand(null), 400, 'INVALID_BODY');
  expectApiError(() => game.executeAiCommand([]), 400, 'INVALID_BODY');
  expectApiError(() => game.executeAiCommand({}), 400, 'INVALID_ACTION');
  expectApiError(() => game.executeAiCommand({ action: 'dash' }), 400, 'INVALID_ACTION');
  expectApiError(() => game.executeAiCommand({ action: 'move' }), 400, 'INVALID_DIRECTION');
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'north' }), 400, 'INVALID_DIRECTION');
  expectApiError(() => game.executeAiCommand({ action: 'turn' }), 400, 'INVALID_DIRECTION');
  expectApiError(() => game.executeAiCommand({ action: 'turn', direction: 'up' }), 400, 'INVALID_DIRECTION');
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left', durationMs: 49 }), 400, 'INVALID_DURATION');
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left', durationMs: 10001 }), 400, 'INVALID_DURATION');
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left', durationMs: 100.5 }), 400, 'INVALID_DURATION');
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left', durationMs: '500' }), 400, 'INVALID_DURATION');

  assert.equal(game.tanks.ai.commandSeq, 0);
  assert.equal(game.tanks.ai.controlSource, 'builtin');
});

test('开火限制：冷却与场上炮弹上限', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const player = game.tanks.player;
  placeTank(player, 6, 0, 'right'); // 第 0 行右侧是水域：挡车但不挡弹

  const first = game.tryFire(player);
  assert.equal(first.fired, true);
  const cooling = game.tryFire(player);
  assert.equal(cooling.fired, false);
  assert.equal(cooling.reason, 'cooldown');

  player.fireCooldownMs = 0;
  const second = game.tryFire(player);
  assert.equal(second.fired, true);
  assert.equal(game.bullets.length, 2);

  player.fireCooldownMs = 0;
  const capped = game.tryFire(player);
  assert.equal(capped.fired, false);
  assert.equal(capped.reason, 'max_bullets');
  assert.equal(capped.retryInMs, null);
  assert.equal(game.bullets.length, 2);
});

test('状态闸门：暂停 / 阵亡 / 对局结束与重开', () => {
  const game = new Game();

  // 暂停
  assert.deepEqual(game.setPaused(true), { paused: true, unchanged: false });
  expectApiError(() => game.executeAiCommand({ action: 'stop' }), 409, 'GAME_PAUSED');
  assert.equal(game.step(), false);
  assert.equal(game.tick, 0);
  assert.deepEqual(game.setPaused(false), { paused: false, unchanged: false });
  assert.equal(game.step(), true);
  assert.equal(game.tick, 1);
  expectApiError(() => game.setPaused('yes'), 400, 'INVALID_PAUSED');

  // 阵亡：非 auto 指令被拒绝，auto 仍可交还托管
  game.executeAiCommand({ action: 'stop' });
  game.tanks.ai.hp = 1;
  game.damageTank(game.tanks.ai, 'player', 700, 300);
  assert.equal(game.tanks.ai.alive, false);
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left' }), 409, 'TANK_DESTROYED');
  const autoWhileDead = game.executeAiCommand({ action: 'auto' });
  assert.equal(autoWhileDead.accepted, true);
  assert.equal(autoWhileDead.controlSource, 'builtin');
  assert.equal(autoWhileDead.tank.builtinState, null);

  // 对局结束：先拿 3 分者获胜，结束后拒绝指令与暂停
  const g2 = new Game();
  g2.tanks.player.score = RULES.winsToMatch - 1;
  g2.tanks.ai.hp = 1;
  g2.damageTank(g2.tanks.ai, 'player', 700, 300);
  assert.equal(g2.phase, 'gameover');
  assert.equal(g2.winner, 'player');
  assert.equal(g2.tanks.player.score, RULES.winsToMatch);
  assert.equal(g2.tanks.ai.builtinState, null);
  assert.equal(g2.step(), false);
  expectApiError(() => g2.executeAiCommand({ action: 'auto' }), 409, 'GAME_OVER');
  expectApiError(() => g2.setPaused(true), 409, 'GAME_OVER');
  const overEvent = g2.events.find((e) => e.type === 'match_over');
  assert.ok(overEvent);
  assert.equal(overEvent.winner, 'player');

  // 重开：matchId 递增，比分 / 地图 / 控制权 / 暂停全部复位
  const oldMatchId = g2.matchId;
  const oldEventSeq = g2.eventSeq;
  g2.reset();
  const s = g2.snapshot();
  assert.equal(s.matchId, oldMatchId + 1);
  assert.equal(s.tick, 0);
  assert.equal(s.phase, 'playing');
  assert.equal(s.paused, false);
  assert.equal(s.winner, null);
  assert.deepEqual(s.grid, DEFAULT_MAP.template);
  assert.equal(s.tanks.player.score, 0);
  assert.equal(s.tanks.ai.score, 0);
  assert.equal(s.tanks.ai.controlSource, 'builtin');
  assert.equal(s.tanks.ai.builtinState, 'chase');
  assert.equal(s.tanks.ai.commandSeq, 0);
  assert.equal(s.tanks.ai.lastCommand, null);
  assert.deepEqual(s.bullets, []);
  assert.equal(s.events.length, 1);
  assert.equal(s.events[0].type, 'match_start');
  assert.ok(s.events[0].seq > oldEventSeq, '事件序号应保持全局递增');
});

test('外部接管跨复活保持：阵亡期间拒绝指令，复活后恢复控制且不自动移动', () => {
  const game = new Game();
  game.executeAiCommand({ action: 'stop' });
  const ai = game.tanks.ai;
  ai.hp = 1;
  game.damageTank(ai, 'player', ai.x + 16, ai.y + 16);
  assert.equal(ai.alive, false);
  assert.equal(ai.controlSource, 'external');
  assert.equal(ai.builtinState, null);
  expectApiError(() => game.executeAiCommand({ action: 'move', direction: 'left' }), 409, 'TANK_DESTROYED');

  // 复活延迟 1600ms = 96 tick
  run(game, 95);
  assert.equal(ai.alive, false);
  run(game, 1);
  assert.equal(ai.alive, true);
  assert.equal(ai.controlSource, 'external');
  assert.equal(ai.builtinState, null);
  assert.equal(ai.moving, false);
  assert.equal(ai.x, spawnRect('ai', DEFAULT_MAP).x);
  assert.equal(ai.y, spawnRect('ai', DEFAULT_MAP).y);
  assert.equal(ai.direction, 'left');
  assert.equal(ai.invulnerableMs, RULES.spawnInvulnerableMs);
  assert.ok(game.events.some((e) => e.type === 'tank_respawn' && e.target === 'ai'));

  const before = ai.x;
  const moved = game.executeAiCommand({ action: 'move', direction: 'left' });
  assert.equal(moved.accepted, true);
  run(game, 5);
  assert.ok(ai.x < before);
});

test('内置 AI：每张地图上都能自动移动、对齐攻击、击毁玩家并在复活期巡逻', () => {
  for (const map of MAPS) {
    const game = new Game({ mapId: map.id });
    const ai = game.tanks.ai;
    const start = centerOf(ai);

    let maxTravel = 0;
    let sawAttack = false;
    let sawPatrolWhilePlayerDead = false;

    for (let i = 0; i < 600; i++) {
      game.step();
      const c = centerOf(ai);
      maxTravel = Math.max(maxTravel, Math.hypot(c.x - start.x, c.y - start.y));
      if (ai.builtinState === 'attack') sawAttack = true;
      if (!game.tanks.player.alive && ai.builtinState === 'patrol') sawPatrolWhilePlayerDead = true;
    }

    const label = `地图 ${map.id}`;
    assert.equal(ai.controlSource, 'builtin', label);
    assert.ok(maxTravel > 150, `${label}：内置 AI 应自动移动，实际最大位移 ${maxTravel}`);
    assert.ok(sawAttack, `${label}：内置 AI 应进入 attack 状态`);
    assert.ok(sawPatrolWhilePlayerDead, `${label}：玩家阵亡等待复活时内置 AI 应进入 patrol 状态`);
    assert.ok(ai.score >= 1, `${label}：静止不动的玩家应至少被内置 AI 击毁一次`);
    assert.ok(game.events.some((e) => e.type === 'tank_destroyed' && e.owner === 'ai'), label);
  }
});

test('控制权接口：默认程序 AI 托管；接管 / 交还 / owner 锁 / 抢占 / 参数校验', () => {
  const game = new Game();

  // 默认：内置程序 AI
  const initial = game.getAiControl();
  assert.equal(initial.ok, true);
  assert.equal(initial.mode, 'builtin');
  assert.equal(initial.controlSource, 'builtin');
  assert.equal(initial.owner, null);
  assert.equal(initial.changed, null);

  // 接管：内置 AI 挂起，坦克立即停下
  const taken = game.setAiControl({ mode: 'external', owner: 'bot-a' });
  assert.equal(taken.mode, 'external');
  assert.equal(taken.owner, 'bot-a');
  assert.equal(taken.changed, true);
  assert.equal(taken.builtinState, null);
  assert.equal(taken.tank.moving, false);
  assert.equal(taken.tank.controlOwner, 'bot-a');
  assert.ok(game.events.some((e) => e.type === 'external_takeover' && e.controlOwner === 'bot-a'));

  // 接管后内置 AI 不再驱动坦克
  const pos = { x: game.tanks.ai.x, y: game.tanks.ai.y };
  run(game, 30);
  assert.deepEqual({ x: game.tanks.ai.x, y: game.tanks.ai.y }, pos);

  // 重复接管同一 owner：不算变化
  const again = game.setAiControl({ mode: 'external', owner: 'bot-a' });
  assert.equal(again.changed, false);

  // 其他 owner 必须 force 才能抢占
  expectApiError(() => game.setAiControl({ mode: 'external', owner: 'bot-b' }), 409, 'CONTROL_HELD');
  expectApiError(() => game.executeAiCommand({ action: 'stop', owner: 'bot-b' }), 409, 'CONTROL_HELD');
  expectApiError(() => game.setAiControl({ mode: 'builtin', owner: 'bot-b' }), 409, 'CONTROL_HELD');

  // 指令携带匹配 owner 可正常执行
  const ok = game.executeAiCommand({ action: 'stop', owner: 'bot-a' });
  assert.equal(ok.accepted, true);

  // force 抢占
  const forced = game.setAiControl({ mode: 'external', owner: 'bot-b', force: true });
  assert.equal(forced.owner, 'bot-b');
  assert.equal(forced.changed, true);

  // 未带 owner 的旧式客户端仍可操作（兼容）
  const legacy = game.executeAiCommand({ action: 'stop' });
  assert.equal(legacy.accepted, true);
  assert.equal(game.tanks.ai.controlOwner, 'bot-b');

  // 交还：内置程序 AI 立即重新决策
  const released = game.setAiControl({ mode: 'builtin', force: true });
  assert.equal(released.mode, 'builtin');
  assert.equal(released.owner, null);
  assert.equal(released.changed, true);
  assert.equal(released.tank.controlOwner, null);
  assert.ok(['chase', 'patrol'].includes(released.builtinState));
  assert.ok(game.events.some((e) => e.type === 'builtin_resume'));

  // 重复交还：不算变化
  assert.equal(game.setAiControl({ mode: 'builtin' }).changed, false);

  // 暂停与复活等待期间仍可切换控制权（纯模式切换，无模拟副作用）
  game.setPaused(true);
  assert.equal(game.setAiControl({ mode: 'external' }).mode, 'external');
  assert.equal(game.setAiControl({ mode: 'builtin' }).mode, 'builtin');
  game.setPaused(false);

  // 参数校验
  expectApiError(() => game.setAiControl(null), 400, 'INVALID_BODY');
  expectApiError(() => game.setAiControl([]), 400, 'INVALID_BODY');
  expectApiError(() => game.setAiControl({}), 400, 'INVALID_MODE');
  expectApiError(() => game.setAiControl({ mode: 'ai' }), 400, 'INVALID_MODE');
  expectApiError(() => game.setAiControl({ mode: 'external', owner: '' }), 400, 'INVALID_OWNER');
  expectApiError(() => game.setAiControl({ mode: 'external', owner: 'x'.repeat(33) }), 400, 'INVALID_OWNER');
  expectApiError(() => game.setAiControl({ mode: 'external', force: 'yes' }), 400, 'INVALID_FORCE');
  expectApiError(() => game.executeAiCommand({ action: 'stop', owner: 5 }), 400, 'INVALID_OWNER');
  expectApiError(() => game.executeAiCommand({ action: 'stop', force: 1 }), 400, 'INVALID_FORCE');

  // 对局结束后拒绝切换
  const over = new Game();
  over.tanks.player.score = RULES.winsToMatch - 1;
  over.tanks.ai.hp = 1;
  over.damageTank(over.tanks.ai, 'player', 700, 300);
  assert.equal(over.phase, 'gameover');
  expectApiError(() => over.setAiControl({ mode: 'external' }), 409, 'GAME_OVER');
});

test('重开对局：控制权回到内置程序 AI，owner 清空', () => {
  const game = new Game();
  game.setAiControl({ mode: 'external', owner: 'bot-a' });
  game.executeAiCommand({ action: 'move', direction: 'left' });
  run(game, 10);

  game.reset();
  const s = game.snapshot();
  assert.equal(s.tanks.ai.controlSource, 'builtin');
  assert.equal(s.tanks.ai.controlOwner, null);
  assert.equal(s.tanks.ai.commandSeq, 0);
  assert.equal(s.tanks.ai.lastCommand, null);
  assert.equal(s.tanks.ai.builtinState, 'chase');
});
