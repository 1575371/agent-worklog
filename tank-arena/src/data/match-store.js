// 对局存档：序列化 / 校验 / 恢复。
//
// 设计目标：
//   1. 离线模式把「进行中的一局」完整写入本地存储，下次启动可以继续；
//   2. 在线模式断线时，用最后一帧 /api/state 快照在浏览器内无缝续玩；
//   3. 本地存储与网络快照都按「不可信输入」处理：恢复前逐字段校验，非法即整体拒绝，
//      绝不把脏数据写进引擎（否则可能出现卡在墙里、坐标 NaN 等不可恢复状态）。
//
// 恢复同时接受两种形状：
//   - serializeGame() 的存档（saveVersion / mapId / 内部字段）；
//   - Game#snapshot() 的对外快照（map.id / 快照字段，数值经过 round2 / ceil）。

import { ARENA, BULLET_SIZE, DIRECTIONS, TANK_SIZE } from '../config/constants.js';
import { RULES, TANK_NAMES } from '../config/rules.js';
import { TERRAIN } from '../config/terrain.js';
import { getMap, spawnRect } from '../config/maps.js';
import { ApiError } from '../core/errors.js';
import { rectsOverlap } from '../core/geometry.js';

export const SAVE_VERSION = 1;

const MAX_BULLETS = 16;
const MAX_EVENTS = 14;
const TANK_IDS = ['player', 'ai'];
const CONTROL_SOURCES = ['builtin', 'external'];
const EVENT_EXTRA_KEYS = [
  'owner',
  'target',
  'x',
  'y',
  'col',
  'row',
  'hp',
  'winner',
  'playerScore',
  'aiScore',
  'controlOwner',
];

function invalid(message, details = null) {
  return new ApiError(400, 'INVALID_SAVE', message, details);
}

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const bool = (v, fallback = false) => (typeof v === 'boolean' ? v : fallback);
const num = (v, fallback, lo, hi) => (isNum(v) ? clamp(v, lo, hi) : fallback);
const int = (v, fallback, lo = 0, hi = 1e9) => (Number.isInteger(v) ? clamp(v, lo, hi) : fallback);

/** 导出可 JSON 序列化的完整对局状态。 */
export function serializeGame(game) {
  const cloneTank = (t) => ({
    id: t.id,
    x: t.x,
    y: t.y,
    direction: t.direction,
    moving: t.moving,
    blocked: t.blocked,
    hp: t.hp,
    alive: t.alive,
    score: t.score,
    fireCooldownMs: t.fireCooldownMs,
    invulnerableMs: t.invulnerableMs,
    respawnMs: t.respawnMs,
    lastHitBy: t.lastHitBy,
    controlSource: t.controlSource,
    builtinState: t.builtinState,
    commandSeq: t.commandSeq,
    lastCommand: t.lastCommand ? { ...t.lastCommand } : null,
    moveRemainingMs: t.moveRemainingMs,
    controlOwner: t.controlOwner,
    controlSinceTick: t.controlSinceTick,
  });

  return {
    saveVersion: SAVE_VERSION,
    savedAt: Date.now(),
    mapId: game.mapId,
    aiProfileId: game.aiProfileId,
    matchId: game.matchId,
    tick: game.tick,
    phase: game.phase,
    paused: game.paused,
    winner: game.winner,
    eventSeq: game.eventSeq,
    nextBulletId: game.nextBulletId,
    grid: game.grid.map((row) => row.join('')),
    tanks: {
      player: cloneTank(game.tanks.player),
      ai: cloneTank(game.tanks.ai),
    },
    bullets: game.bullets.map((b) => ({
      id: b.id,
      owner: b.owner,
      x: b.x,
      y: b.y,
      direction: b.direction,
      ttlMs: b.ttlMs,
    })),
    events: game.events.map((e) => ({ ...e })),
  };
}

function normalizeTank(raw, id) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw invalid(`缺少 ${id} 坦克数据`);
  }
  if (!isNum(raw.x) || !isNum(raw.y)) throw invalid(`${id} 坦克坐标非法`);
  if (!DIRECTIONS.includes(raw.direction)) throw invalid(`${id} 坦克朝向非法`, { received: raw.direction });

  let alive = bool(raw.alive, true);
  const hp = int(raw.hp, alive ? RULES.maxHp : 0, 0, RULES.maxHp);
  if (hp === 0) alive = false; // 生命为 0 必然是阵亡态，避免出现「0 血仍存活」的不一致

  const controlSource =
    id === 'ai' ? (CONTROL_SOURCES.includes(raw.controlSource) ? raw.controlSource : 'builtin') : 'keyboard';

  let controlOwner = null;
  if (
    id === 'ai' &&
    controlSource === 'external' &&
    typeof raw.controlOwner === 'string' &&
    raw.controlOwner.trim().length > 0
  ) {
    controlOwner = raw.controlOwner.trim().slice(0, RULES.controlOwnerMaxLength);
  }

  let lastCommand = null;
  if (raw.lastCommand && typeof raw.lastCommand === 'object' && !Array.isArray(raw.lastCommand)) {
    const c = raw.lastCommand;
    lastCommand = {
      seq: int(c.seq, 0),
      action: typeof c.action === 'string' ? c.action : 'unknown',
      direction: typeof c.direction === 'string' ? c.direction : null,
      durationMs: Number.isInteger(c.durationMs) ? c.durationMs : null,
      tick: int(c.tick, 0),
    };
  }

  return {
    x: clamp(raw.x, 0, ARENA.width - TANK_SIZE),
    y: clamp(raw.y, 0, ARENA.height - TANK_SIZE),
    direction: raw.direction,
    moving: bool(raw.moving),
    blocked: bool(raw.blocked),
    hp: alive ? hp : 0,
    alive,
    score: int(raw.score, 0, 0, 99),
    fireCooldownMs: num(raw.fireCooldownMs, 0, 0, 10000),
    invulnerableMs: alive ? num(raw.invulnerableMs, 0, 0, 10000) : 0,
    respawnMs: alive ? 0 : num(raw.respawnMs, RULES.respawnDelayMs, 1, RULES.respawnDelayMs),
    lastHitBy: raw.lastHitBy === 'player' || raw.lastHitBy === 'ai' ? raw.lastHitBy : null,
    controlSource,
    commandSeq: id === 'ai' ? int(raw.commandSeq, 0) : 0,
    lastCommand: id === 'ai' ? lastCommand : null,
    moveRemainingMs:
      id === 'ai' && controlSource === 'external' && alive
        ? num(raw.moveRemainingMs, 0, 0, RULES.externalMoveMaxMs)
        : 0,
    controlOwner,
    controlSinceTick: id === 'ai' ? int(raw.controlSinceTick, 0) : 0,
  };
}

function buildTank(id, n) {
  return {
    id,
    name: TANK_NAMES[id],
    x: n.x,
    y: n.y,
    width: TANK_SIZE,
    height: TANK_SIZE,
    direction: n.direction,
    moving: n.moving,
    blocked: n.blocked,
    speed: RULES.tankSpeed[id],
    hp: n.hp,
    maxHp: RULES.maxHp,
    alive: n.alive,
    score: n.score,
    fireCooldownMs: n.fireCooldownMs,
    invulnerableMs: n.invulnerableMs,
    respawnMs: n.respawnMs,
    lastHitBy: n.lastHitBy,
    controlSource: n.controlSource,
    builtinState: null,
    commandSeq: n.commandSeq,
    lastCommand: n.lastCommand,
    moveRemainingMs: n.moveRemainingMs,
    controlOwner: n.controlOwner,
    controlSinceTick: n.controlSinceTick,
  };
}

function normalizeGrid(raw) {
  if (!Array.isArray(raw) || raw.length !== ARENA.rows) throw invalid('地图网格行数非法');
  const grid = raw.map((row, r) => {
    if (typeof row !== 'string' || row.length !== ARENA.cols) throw invalid(`地图第 ${r} 行长度非法`);
    for (const ch of row) {
      if (!TERRAIN[ch]) throw invalid(`地图第 ${r} 行含未知地形：${ch}`, { row: r, cell: ch });
    }
    return row.split('');
  });
  return grid;
}

function normalizeBullets(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalid('bullets 必须是数组');
  if (raw.length > MAX_BULLETS) throw invalid('bullets 数量过多', { max: MAX_BULLETS });
  return raw.map((b, i) => {
    if (!b || typeof b !== 'object' || Array.isArray(b)) throw invalid('炮弹数据非法');
    if (b.owner !== 'player' && b.owner !== 'ai') throw invalid('炮弹 owner 非法', { received: b.owner });
    if (!DIRECTIONS.includes(b.direction)) throw invalid('炮弹方向非法', { received: b.direction });
    if (!isNum(b.x) || !isNum(b.y)) throw invalid('炮弹坐标非法');
    return {
      id: int(b.id, i + 1, 1),
      owner: b.owner,
      x: clamp(b.x, -BULLET_SIZE, ARENA.width),
      y: clamp(b.y, -BULLET_SIZE, ARENA.height),
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      direction: b.direction,
      speed: RULES.bulletSpeed,
      ttlMs: num(b.ttlMs, RULES.bulletTtlMs, 1, RULES.bulletTtlMs),
    };
  });
}

function normalizeEvents(raw) {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw)) throw invalid('events 必须是数组');
  const events = [];
  // 战报只用于展示：坏事件直接丢弃，不因此拒绝整份存档。
  for (const e of raw.slice(-MAX_EVENTS)) {
    if (!e || typeof e !== 'object' || Array.isArray(e)) continue;
    if (typeof e.type !== 'string' || typeof e.message !== 'string') continue;
    const event = {
      seq: int(e.seq, 0),
      tick: int(e.tick, 0),
      type: e.type,
      message: e.message.slice(0, 200),
    };
    for (const key of EVENT_EXTRA_KEYS) {
      if (e[key] !== undefined && e[key] !== null) event[key] = e[key];
    }
    events.push(event);
  }
  return events;
}

/**
 * 把存档 / 快照恢复到 game。非法输入抛 ApiError(400, 'INVALID_SAVE')，且不会修改 game。
 *
 * @param {object} options
 * @param {boolean} options.handOverToBuiltin 外部接管中的苍蓝强制交还内置程序 AI
 *   （在线断线降级时使用：外部 AI 进程已经连不上了）。
 */
export function restoreGame(game, data, options = {}) {
  const { handOverToBuiltin = false } = options;

  if (!data || typeof data !== 'object' || Array.isArray(data)) throw invalid('存档必须是对象');
  if (data.saveVersion !== undefined && data.saveVersion !== SAVE_VERSION) {
    throw invalid(`不支持的存档版本：${String(data.saveVersion)}`, { expected: SAVE_VERSION });
  }

  const mapId = data.mapId ?? (data.map && data.map.id);
  const map = getMap(mapId);
  if (!map) throw invalid(`未知地图：${String(mapId)}`);

  const grid = normalizeGrid(data.grid);
  // 出生点必须可通行，否则复活后会卡在墙里
  for (const id of TANK_IDS) {
    const s = map.spawns[id];
    if (!TERRAIN[grid[s.row][s.col]].tankPassable) grid[s.row][s.col] = '.';
  }

  const phase = data.phase === 'gameover' || data.phase === 'playing' ? data.phase : null;
  if (!phase) throw invalid('phase 必须是 playing 或 gameover', { received: data.phase });

  const tanks = {
    player: normalizeTank(data.tanks && data.tanks.player, 'player'),
    ai: normalizeTank(data.tanks && data.tanks.ai, 'ai'),
  };

  let winner = data.winner === 'player' || data.winner === 'ai' ? data.winner : null;
  if (phase === 'gameover' && !winner) {
    winner = tanks.player.score >= tanks.ai.score ? 'player' : 'ai';
  }
  if (phase === 'playing') winner = null;

  // 两辆存活坦克重叠（脏存档）时把苍蓝挪回出生点，保证后续碰撞可解
  if (
    tanks.player.alive &&
    tanks.ai.alive &&
    rectsOverlap(tanks.player.x, tanks.player.y, TANK_SIZE, TANK_SIZE, tanks.ai.x, tanks.ai.y, TANK_SIZE, TANK_SIZE)
  ) {
    tanks.player.moving = false;
    tanks.ai.moving = false;
    const aiSpawn = spawnRect('ai', map);
    const playerSpawn = spawnRect('player', map);
    if (!rectsOverlap(aiSpawn.x, aiSpawn.y, TANK_SIZE, TANK_SIZE, tanks.player.x, tanks.player.y, TANK_SIZE, TANK_SIZE)) {
      tanks.ai.x = aiSpawn.x;
      tanks.ai.y = aiSpawn.y;
    } else if (
      !rectsOverlap(playerSpawn.x, playerSpawn.y, TANK_SIZE, TANK_SIZE, tanks.ai.x, tanks.ai.y, TANK_SIZE, TANK_SIZE)
    ) {
      tanks.player.x = playerSpawn.x;
      tanks.player.y = playerSpawn.y;
    }
  }

  const bullets = normalizeBullets(data.bullets);
  const events = normalizeEvents(data.events);
  const maxEventSeq = events.reduce((m, e) => Math.max(m, e.seq), 0);
  const maxBulletId = bullets.reduce((m, b) => Math.max(m, b.id), 0);

  // —— 校验全部通过，开始写入 ——
  game.map = map;
  game.mapId = map.id;
  // AI 预设是设置项：存档中缺失或脏值一律回退默认，不破坏对局本身。
  game.applySavedAiProfile(data.aiProfileId);
  game.matchId = int(data.matchId, game.matchId, 1) || game.matchId;
  game.tick = int(data.tick, 0);
  game.phase = phase;
  game.paused = phase === 'playing' && bool(data.paused);
  game.winner = winner;
  game.grid = grid;
  game.bullets = bullets;
  game.nextBulletId = Math.max(int(data.nextBulletId, 0), maxBulletId + 1, 1);
  game.events = events;
  game.eventSeq = Math.max(int(data.eventSeq, 0), maxEventSeq);
  game.playerInput = { keys: [], updatedAt: 0 };
  game.tanks = {
    player: buildTank('player', tanks.player),
    ai: buildTank('ai', tanks.ai),
  };

  if (game.tanks.ai.controlSource === 'builtin' && phase === 'playing') game.aiBrain.reset();
  else game.aiBrain.suspend();

  if (handOverToBuiltin && game.tanks.ai.controlSource === 'external') {
    if (phase === 'playing') {
      game.releaseToBuiltin(); // 会写入 builtin_resume 事件，客户端能看到「已交还程序 AI」
    } else {
      game.tanks.ai.controlSource = 'builtin';
      game.tanks.ai.controlOwner = null;
      game.tanks.ai.moveRemainingMs = 0;
      game.tanks.ai.moving = false;
    }
  }

  return game;
}
