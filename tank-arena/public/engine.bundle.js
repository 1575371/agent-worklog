/* 自动生成：npm run build —— 请勿手改，源码在 src/ */
(function () {
  'use strict';
  var __modules = {};
  var __cache = {};
  function __require(id) {
    if (!__cache[id]) {
      if (!__modules[id]) throw new Error('缺少模块：' + id);
      var exports = {};
      __cache[id] = exports;
      __modules[id](exports, __require);
    }
    return __cache[id];
  }

__modules['constants.js'] = function (__exports, __require) {
// 配置层：全局通用常量（服务标识、时钟、方向、竞技场尺寸）。
// 所有影响玩法与外部接口契约的常量集中在这里；数值不做“可能有用到”的扩展。

const SERVICE_NAME = 'tank-arena';
const SERVICE_VERSION = '1.3.0';

const TICK_RATE = 60;
const FIXED_DT = 1 / TICK_RATE;
const TICK_MS = 1000 / TICK_RATE;

const DIRECTIONS = Object.freeze(['up', 'right', 'down', 'left']);

const DIR_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  right: Object.freeze({ x: 1, y: 0 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
});

// 左转 / 右转均为原地 90°。
const TURN_LEFT = Object.freeze({ up: 'left', left: 'down', down: 'right', right: 'up' });
const TURN_RIGHT = Object.freeze({ up: 'right', right: 'down', down: 'left', left: 'up' });

const ARENA = Object.freeze({
  width: 800,
  height: 600,
  tileSize: 40,
  cols: 20,
  rows: 15,
});

const TANK_SIZE = 32;
const BULLET_SIZE = 8;

  __exports.SERVICE_NAME = SERVICE_NAME;
  __exports.SERVICE_VERSION = SERVICE_VERSION;
  __exports.TICK_RATE = TICK_RATE;
  __exports.FIXED_DT = FIXED_DT;
  __exports.TICK_MS = TICK_MS;
  __exports.DIRECTIONS = DIRECTIONS;
  __exports.DIR_VECTORS = DIR_VECTORS;
  __exports.TURN_LEFT = TURN_LEFT;
  __exports.TURN_RIGHT = TURN_RIGHT;
  __exports.ARENA = ARENA;
  __exports.TANK_SIZE = TANK_SIZE;
  __exports.BULLET_SIZE = BULLET_SIZE;
};

__modules['terrain.js'] = function (__exports, __require) {
// 配置层：地形语义。核心域与数据访问共用，保证在线/离线判定一致。
//
// tankPassable  ：坦克能否驶入
// bulletPassable：炮弹能否飞越（不可击毁的墙体才会弹开炮弹）
// destructible  ：是否会被炮弹击毁
// conceals      ：是否在视觉上遮挡坦克（仅影响画面，不影响 /api/state 的完整信息）

const TERRAIN = Object.freeze({
  '.': Object.freeze({ id: '.', name: '空地', tankPassable: true, bulletPassable: true, destructible: false, conceals: false }),
  B: Object.freeze({ id: 'B', name: '砖墙', tankPassable: false, bulletPassable: false, destructible: true, conceals: false }),
  S: Object.freeze({ id: 'S', name: '钢墙', tankPassable: false, bulletPassable: false, destructible: false, conceals: false }),
  W: Object.freeze({ id: 'W', name: '水域', tankPassable: false, bulletPassable: true, destructible: false, conceals: false }),
  G: Object.freeze({ id: 'G', name: '草丛', tankPassable: true, bulletPassable: true, destructible: false, conceals: true }),
});

const TERRAIN_CODES = Object.freeze(Object.keys(TERRAIN));

/** 坦克不可通行的地形（砖墙 / 钢墙 / 水域）。 */
function isTankBlocked(cell) {
  return cell === 'B' || cell === 'S' || cell === 'W';
}

/** 炮弹会被挡住的地形（砖墙会被击毁，钢墙会弹开炮弹）。 */
function isBulletBlocked(cell) {
  return cell === 'B' || cell === 'S';
}

  __exports.TERRAIN = TERRAIN;
  __exports.TERRAIN_CODES = TERRAIN_CODES;
  __exports.isTankBlocked = isTankBlocked;
  __exports.isBulletBlocked = isBulletBlocked;
};

__modules['maps.js'] = function (__exports, __require) {
// 配置层：地图定义与静态校验。
// 约定：20 列 × 15 行；左右镜像对称；出生点格必须是坦克可通行地形。
// patrolPoints 是内置 AI 在玩家阵亡等待复活时的巡逻目标（苍蓝一侧）。

const { ARENA, TANK_SIZE } = __require('constants.js');
const { TERRAIN, isTankBlocked } = __require('terrain.js');

const RAW_MAPS = [
  {
    id: 'fortress',
    name: '河谷要塞',
    description: '中央纵向河流把战场一分为二：坦克只能走四座桥，炮弹却能隔河对射。',
    template: [
      '..BB.....WW.....BB..',
      '..BB.....WW.....BB..',
      '....SS..G..G..SS....',
      '........WWWW........',
      '.BB.....WWWW.....BB.',
      '.BB..G..WWWW..G..BB.',
      '......G......G......',
      '.......B.SS.B.......',
      '......G......G......',
      '.BB..G..WWWW..G..BB.',
      '.BB.....WWWW.....BB.',
      '........WWWW........',
      '....SS..G..G..SS....',
      '..BB.....WW.....BB..',
      '..BB.....WW.....BB..',
    ],
    spawns: {
      player: { col: 2, row: 7, direction: 'right' },
      ai: { col: 17, row: 7, direction: 'left' },
    },
    patrolPoints: [
      { col: 17, row: 7 },
      { col: 13, row: 6 },
      { col: 16, row: 3 },
      { col: 18, row: 1 },
      { col: 18, row: 13 },
      { col: 16, row: 11 },
      { col: 12, row: 8 },
      { col: 14, row: 7 },
    ],
  },
  {
    id: 'maze',
    name: '钢铁迷宫',
    description: '大量钢墙与砖墙构成狭窄走廊，适合近距离缠斗与打穿掩体。',
    template: [
      '....................',
      '..BB..SS....SS..BB..',
      '..BB..SS....SS..BB..',
      '......BB....BB......',
      '.SSS..G......G..SSS.',
      '.SSS............SSS.',
      '....BB........BB....',
      '.......SSSSSS.......',
      '....BB........BB....',
      '.SSS............SSS.',
      '.SSS..G......G..SSS.',
      '......BB....BB......',
      '..BB..SS....SS..BB..',
      '..BB..SS....SS..BB..',
      '....................',
    ],
    spawns: {
      player: { col: 2, row: 7, direction: 'right' },
      ai: { col: 17, row: 7, direction: 'left' },
    },
    patrolPoints: [
      { col: 17, row: 7 },
      { col: 13, row: 6 },
      { col: 16, row: 3 },
      { col: 18, row: 1 },
      { col: 18, row: 13 },
      { col: 16, row: 11 },
      { col: 12, row: 8 },
      { col: 14, row: 7 },
    ],
  },
  {
    id: 'crossing',
    name: '渡口',
    description: '宽阔水域占据中央，只有上下两路与中路桥可通行，草丛适合伏击。',
    template: [
      '....G..........G....',
      '..BB............BB..',
      '......SSWWWWSS......',
      '........WWWW........',
      '.BB.....WWWW.....BB.',
      '.BB.....WWWW.....BB.',
      '....GG........GG....',
      '.......B.SS.B.......',
      '....GG........GG....',
      '.BB.....WWWW.....BB.',
      '.BB.....WWWW.....BB.',
      '........WWWW........',
      '......SSWWWWSS......',
      '..BB............BB..',
      '....G..........G....',
    ],
    spawns: {
      player: { col: 2, row: 7, direction: 'right' },
      ai: { col: 17, row: 7, direction: 'left' },
    },
    patrolPoints: [
      { col: 17, row: 7 },
      { col: 13, row: 6 },
      { col: 16, row: 3 },
      { col: 18, row: 1 },
      { col: 18, row: 13 },
      { col: 16, row: 11 },
      { col: 12, row: 8 },
      { col: 14, row: 7 },
    ],
  },
];

const DEFAULT_MAP_ID = 'fortress';

function freezeMap(map) {
  return Object.freeze({
    id: map.id,
    name: map.name,
    description: map.description,
    template: Object.freeze([...map.template]),
    spawns: Object.freeze({
      player: Object.freeze({ ...map.spawns.player }),
      ai: Object.freeze({ ...map.spawns.ai }),
    }),
    patrolPoints: Object.freeze(map.patrolPoints.map((p) => Object.freeze({ ...p }))),
  });
}

const MAPS = Object.freeze(RAW_MAPS.map(freezeMap));

const MAP_BY_ID = new Map(MAPS.map((m) => [m.id, m]));

const DEFAULT_MAP = MAP_BY_ID.get(DEFAULT_MAP_ID);

/** 向后兼容：默认地图模板。 */
const MAP_TEMPLATE = DEFAULT_MAP.template;
const SPAWNS = DEFAULT_MAP.spawns;

/** 地图静态校验，返回问题列表（空数组表示合法）。 */
function validateMap(map) {
  const problems = [];
  if (!map || typeof map !== 'object') return ['地图必须是对象'];
  if (!Array.isArray(map.template) || map.template.length !== ARENA.rows) {
    problems.push(`地图需要 ${ARENA.rows} 行`);
    return problems;
  }
  map.template.forEach((row, r) => {
    if (typeof row !== 'string' || row.length !== ARENA.cols) {
      problems.push(`第 ${r} 行长度应为 ${ARENA.cols}`);
      return;
    }
    for (const ch of row) {
      if (!TERRAIN[ch]) problems.push(`第 ${r} 行含未知地形字符：${ch}`);
    }
  });
  for (const id of ['player', 'ai']) {
    const s = map.spawns?.[id];
    if (!s || !Number.isInteger(s.col) || !Number.isInteger(s.row)) {
      problems.push(`缺少 ${id} 出生点`);
      continue;
    }
    const cell = map.template[s.row]?.[s.col];
    if (cell === undefined) problems.push(`${id} 出生点越界`);
    else if (isTankBlocked(cell)) problems.push(`${id} 出生点位于不可通行地形 ${cell}`);
  }
  return problems;
}

function listMaps() {
  return MAPS.map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    cols: ARENA.cols,
    rows: ARENA.rows,
  }));
}

/** 取地图；未知 id 返回 null。 */
function getMap(id) {
  if (typeof id !== 'string') return null;
  return MAP_BY_ID.get(id) ?? null;
}

function mapIds() {
  return MAPS.map((m) => m.id);
}

function spawnRect(tankId, map = DEFAULT_MAP) {
  const spawn = map.spawns[tankId];
  if (!spawn) throw new Error(`Unknown tank id: ${tankId}`);
  return {
    x: spawn.col * ARENA.tileSize + ARENA.tileSize / 2 - TANK_SIZE / 2,
    y: spawn.row * ARENA.tileSize + ARENA.tileSize / 2 - TANK_SIZE / 2,
  };
}

function tileCenter(col, row) {
  return {
    x: col * ARENA.tileSize + ARENA.tileSize / 2,
    y: row * ARENA.tileSize + ARENA.tileSize / 2,
  };
}

  __exports.DEFAULT_MAP_ID = DEFAULT_MAP_ID;
  __exports.MAPS = MAPS;
  __exports.DEFAULT_MAP = DEFAULT_MAP;
  __exports.MAP_TEMPLATE = MAP_TEMPLATE;
  __exports.SPAWNS = SPAWNS;
  __exports.validateMap = validateMap;
  __exports.listMaps = listMaps;
  __exports.getMap = getMap;
  __exports.mapIds = mapIds;
  __exports.spawnRect = spawnRect;
  __exports.tileCenter = tileCenter;
};

__modules['rules.js'] = function (__exports, __require) {
// 配置层：对局规则参数与控制契约常量。参数外置，改数值无需动引擎代码。

const TANK_NAMES = Object.freeze({ player: '赤焰', ai: '苍蓝' });

const RULES = Object.freeze({
  maxHp: 3,
  winsToMatch: 3,
  tankSpeed: Object.freeze({ player: 142, ai: 112 }),
  fireCooldownMs: Object.freeze({ player: 420, ai: 850 }),
  maxBullets: Object.freeze({ player: 2, ai: 2 }),
  bulletSpeed: 430,
  bulletTtlMs: 3000,
  respawnDelayMs: 1600,
  spawnInvulnerableMs: 1800,
  hitInvulnerableMs: 500,
  externalMoveMinMs: 50,
  externalMoveMaxMs: 10000,
  playerInputStaleMs: 1500,
  controlOwnerMaxLength: 32,
});

const AI_COMMANDS = Object.freeze(['move', 'stop', 'turn', 'fire', 'auto']);

const CONTROL_MODES = Object.freeze(['external', 'builtin']);

  __exports.TANK_NAMES = TANK_NAMES;
  __exports.RULES = RULES;
  __exports.AI_COMMANDS = AI_COMMANDS;
  __exports.CONTROL_MODES = CONTROL_MODES;
};

__modules['ai-profiles.js'] = function (__exports, __require) {
// 内置程序 AI 的「预设逻辑」：全部参数本地存放，运行时不查询任何网络或 AI 服务。
//
// 新增一档难度只需在 AI_PROFILES 里加一项：引擎、接口与前端下拉框会自动列出它。
// 参数是行为参数，不改变碰撞/伤害规则，因此不会影响 /api/state 的字段契约。

const { ApiError } = __require('errors.js');

const DEFAULT_AI_PROFILE_ID = 'balanced';

const AI_PROFILES = Object.freeze({
  balanced: Object.freeze({
    id: 'balanced',
    name: '标准',
    description: '巡逻 → 追击 → 对齐射击，决策 100ms：默认对手，节奏均衡。',
    params: Object.freeze({
      thinkMs: 100,
      alignTolPx: 18,
      blockedReplanMs: 320,
      avoidTtlMs: 900,
      shootThroughBrick: true,
    }),
  }),
  aggressive: Object.freeze({
    id: 'aggressive',
    name: '激进',
    description: '决策更快、对齐更严、卡住后迅速绕路；愿意打穿砖墙抢攻。',
    params: Object.freeze({
      thinkMs: 60,
      alignTolPx: 12,
      blockedReplanMs: 220,
      avoidTtlMs: 650,
      shootThroughBrick: true,
    }),
  }),
  cautious: Object.freeze({
    id: 'cautious',
    name: '稳健',
    description: '决策较慢但不浪费炮弹：只打没有砖墙阻挡的射击线，绕路更耐心。',
    params: Object.freeze({
      thinkMs: 180,
      alignTolPx: 24,
      blockedReplanMs: 480,
      avoidTtlMs: 1400,
      shootThroughBrick: false,
    }),
  }),
});

const AI_PROFILE_IDS = Object.freeze(Object.keys(AI_PROFILES));

/** 给外部查询的轻量列表（不包含内部参数以外的额外状态）。 */
function listAiProfiles() {
  return AI_PROFILE_IDS.map((id) => ({ ...AI_PROFILES[id] }));
}

function getAiProfile(id) {
  if (typeof id !== 'string') return null;
  return AI_PROFILES[id] ?? null;
}

/** 严格校验；非法 id 返回 400，不静默回退。 */
function normalizeAiProfileId(raw) {
  if (typeof raw !== 'string' || !AI_PROFILES[raw]) {
    throw new ApiError(400, 'INVALID_PROFILE', `未知的内置 AI 预设：${String(raw)}；可选：${AI_PROFILE_IDS.join(' / ')}`, {
      received: raw ?? null,
      allowed: [...AI_PROFILE_IDS],
    });
  }
  return raw;
}

/** 存档清洗用：脏数据一律回退到默认预设，不让坏存档破坏引擎。 */
function safeAiProfileId(raw) {
  return typeof raw === 'string' && AI_PROFILES[raw] ? raw : DEFAULT_AI_PROFILE_ID;
}

  __exports.DEFAULT_AI_PROFILE_ID = DEFAULT_AI_PROFILE_ID;
  __exports.AI_PROFILES = AI_PROFILES;
  __exports.AI_PROFILE_IDS = AI_PROFILE_IDS;
  __exports.listAiProfiles = listAiProfiles;
  __exports.getAiProfile = getAiProfile;
  __exports.normalizeAiProfileId = normalizeAiProfileId;
  __exports.safeAiProfileId = safeAiProfileId;
};

__modules['errors.js'] = function (__exports, __require) {
// 统一的 API 错误类型：HTTP 层根据 status / code / message / details 输出稳定错误结构。

class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  toJSON() {
    const error = { code: this.code, message: this.message };
    if (this.details !== null && this.details !== undefined) {
      error.details = this.details;
    }
    return { ok: false, error };
  }
}

  __exports.ApiError = ApiError;
};

__modules['geometry.js'] = function (__exports, __require) {
// 纯几何辅助：引擎与内置 AI 共用，避免碰撞逻辑分叉。

const { isTankBlocked } = __require('terrain.js');

function aabbOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/** 矩形是否压到坦克不可通行的地形（砖墙 / 钢墙 / 水域）。 */
function rectHitsSolid(grid, x, y, width, height, tileSize) {
  const rows = grid.length;
  const cols = grid[0]?.length ?? 0;
  const c0 = Math.floor(x / tileSize);
  const c1 = Math.floor((x + width - 1e-6) / tileSize);
  const r0 = Math.floor(y / tileSize);
  const r1 = Math.floor((y + height - 1e-6) / tileSize);
  for (let r = r0; r <= r1; r++) {
    if (r < 0 || r >= rows) continue;
    for (let c = c0; c <= c1; c++) {
      if (c < 0 || c >= cols) continue;
      if (isTankBlocked(grid[r][c])) return true;
    }
  }
  return false;
}

function round2(value) {
  return Math.round(value * 100) / 100;
}

  __exports.aabbOverlap = aabbOverlap;
  __exports.rectsOverlap = rectsOverlap;
  __exports.rectHitsSolid = rectHitsSolid;
  __exports.round2 = round2;
};

__modules['control-schema.js'] = function (__exports, __require) {
// 对手坦克控制机制的「契约单一事实源」。
//
// 这份描述同时被三处使用：
//   1. GET /api/ai/capabilities（在线）与 LocalHost.capabilities()（离线）的自发现响应；
//   2. 指令注册表的默认指令声明；
//   3. 文档与示例中的字段说明。
// 新增指令时，只要在注册表里登记处理器并在此处补一段 schema，
// 客户端就能通过 capabilities 自动发现，无需改动前端硬编码列表。

const { AI_PROFILE_IDS } = __require('ai-profiles.js');
const { DIRECTIONS, TURN_LEFT, TURN_RIGHT } = __require('constants.js');
const { CONTROL_MODES, RULES } = __require('rules.js');

const CONTROL_MODE_INFO = Object.freeze([
  Object.freeze({
    id: 'builtin',
    name: '内置程序 AI',
    description: '默认模式。由本地有限状态机 + BFS 寻路驱动，离线时完全可用，不请求任何外部服务。',
    offlineAvailable: true,
  }),
  Object.freeze({
    id: 'external',
    name: '外部 AI 接管',
    description: '外部控制器持有控制权；坦克停下等待指令，直到交还 builtin。需要能访问游戏服务。',
    offlineAvailable: false,
  }),
]);

const COMMAND_SCHEMAS = Object.freeze({
  move: Object.freeze({
    action: 'move',
    summary: '设置朝向并开始移动',
    params: Object.freeze({
      direction: Object.freeze({ type: 'enum', required: true, values: [...DIRECTIONS] }),
      durationMs: Object.freeze({
        type: 'integer',
        required: false,
        min: RULES.externalMoveMinMs,
        max: RULES.externalMoveMaxMs,
        default: null,
        note: '缺省表示持续移动，直到 stop / turn / 下一条 move',
      }),
    }),
    effect: '任意非 auto 指令会隐式接管控制权',
  }),
  stop: Object.freeze({
    action: 'stop',
    summary: '立即停止移动，保持当前朝向',
    params: Object.freeze({}),
    effect: '只停止移动，不改变控制权',
  }),
  turn: Object.freeze({
    action: 'turn',
    summary: '原地旋转 90° 并停止移动',
    params: Object.freeze({ direction: Object.freeze({ type: 'enum', required: true, values: ['left', 'right'] }) }),
    effect: Object.freeze({ left: TURN_LEFT, right: TURN_RIGHT }),
  }),
  fire: Object.freeze({
    action: 'fire',
    summary: '沿当前朝向开火',
    params: Object.freeze({}),
    effect: '受冷却与场上炮弹上限约束；被拒绝时返回 fired=false 与原因',
  }),
  auto: Object.freeze({
    action: 'auto',
    summary: '交还内置程序 AI（等价于 POST /api/ai/control {"mode":"builtin"}）',
    params: Object.freeze({}),
    effect: '清空 owner，内置 AI 立即重新决策',
  }),
});

/** 坦克状态输出中与控制机制直接相关的字段（完整字段见 /api/state 与 docs/API.md）。 */
const CONTROL_STATE_FIELDS = Object.freeze([
  'id',
  'name',
  'centerX',
  'centerY',
  'direction',
  'moving',
  'blocked',
  'speed',
  'hp',
  'alive',
  'score',
  'fireCooldownMs',
  'invulnerableMs',
  'respawnMs',
  'controlSource',
  'builtinState',
  'commandSeq',
  'lastCommand',
  'moveRemainingMs',
  'controlOwner',
  'controlSinceTick',
]);

const CONTROL_EVENT_TYPES = Object.freeze([
  'external_takeover',
  'builtin_resume',
  'ai_profile_changed',
  'tank_hit',
  'tank_destroyed',
  'tank_respawn',
  'match_over',
]);

/** GET /api/ai/capabilities 的响应主体。 */
function describeControlContract() {
  return {
    modes: [...CONTROL_MODE_INFO],
    supportedModes: [...CONTROL_MODES],
    defaultMode: 'builtin',
    commands: Object.fromEntries(Object.entries(COMMAND_SCHEMAS).map(([k, v]) => [k, { ...v }])),
    stateFields: [...CONTROL_STATE_FIELDS],
    events: [...CONTROL_EVENT_TYPES],
    aiProfiles: AI_PROFILE_IDS,
    switching: {
      explicit: 'POST /api/ai/control {"mode":"external"|"builtin","owner"?,"force"?}',
      implicit: '任意非 auto 指令触发接管；auto 指令交还内置 AI',
      ownerLock: `已登记 owner 时其他 owner 需 force:true；长度上限 ${RULES.controlOwnerMaxLength}`,
      offline: '离线模式下只有 builtin 可用；external 需在线，由浏览器给出明确提示',
    },
    endpoints: {
      state: 'GET /api/state',
      stream: 'GET /api/stream',
      control: 'GET|POST /api/ai/control',
      command: 'POST /api/ai/command',
      capabilities: 'GET /api/ai/capabilities',
      profile: 'GET|POST /api/ai/profile',
    },
  };
}

  __exports.CONTROL_MODE_INFO = CONTROL_MODE_INFO;
  __exports.COMMAND_SCHEMAS = COMMAND_SCHEMAS;
  __exports.CONTROL_STATE_FIELDS = CONTROL_STATE_FIELDS;
  __exports.CONTROL_EVENT_TYPES = CONTROL_EVENT_TYPES;
  __exports.describeControlContract = describeControlContract;
};

__modules['commands.js'] = function (__exports, __require) {
// 对手坦克指令注册表。
//
// 每条指令 = 一份 schema（用于自发现）+ 可选参数校验 + 一个 apply 处理器。
// 内置五条指令都通过同一注册表登记；后续接入新的 AI 控制协议时，
// 调用 game.commands.register(name, {...}) 即可扩展，无需修改 game.js 的分支。

const { ApiError } = __require('errors.js');
const { COMMAND_SCHEMAS } = __require('control-schema.js');
const { DIRECTIONS, DIR_VECTORS, TURN_LEFT, TURN_RIGHT } = __require('constants.js');
const { RULES } = __require('rules.js');

class CommandRegistry {
  constructor(game) {
    this.game = game;
    this.handlers = new Map();
  }

  /** 登记一条指令。重复名称会覆盖，便于插件升级自己的指令。 */
  register(name, definition = {}) {
    if (typeof name !== 'string' || name.trim() === '') {
      throw new Error('command name 必须是非空字符串');
    }
    if (typeof definition.apply !== 'function') {
      throw new Error(`指令 ${name} 需要提供 apply(ctx) 处理器`);
    }
    if (definition.validate !== undefined && definition.validate !== null && typeof definition.validate !== 'function') {
      throw new Error(`指令 ${name} 的 validate 必须是函数`);
    }
    this.handlers.set(name, {
      name,
      schema: definition.schema ?? null,
      validate: definition.validate ?? null,
      apply: definition.apply,
      summary: definition.summary ?? null,
    });
    return this;
  }

  has(name) {
    return this.handlers.has(name);
  }

  get(name) {
    return this.handlers.get(name) ?? null;
  }

  names() {
    return [...this.handlers.keys()];
  }

  /** 与 /api/ai/capabilities 兼容的描述；未单独声明 schema 的指令使用默认表。 */
  describe() {
    return Object.fromEntries(
      this.names().map((name) => {
        const h = this.handlers.get(name);
        return [name, h.schema ?? COMMAND_SCHEMAS[name] ?? { action: name, params: {} }];
      }),
    );
  }
}

function validateDirection(raw) {
  if (typeof raw.direction !== 'string' || !(raw.direction in DIR_VECTORS)) {
    throw new ApiError(400, 'INVALID_DIRECTION', 'move 需要 direction：up / right / down / left', {
      received: raw.direction ?? null,
      allowed: [...DIRECTIONS],
    });
  }
  return raw.direction;
}

function validateDuration(raw) {
  if (raw.durationMs === undefined || raw.durationMs === null) return null;
  const n = raw.durationMs;
  if (
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < RULES.externalMoveMinMs ||
    n > RULES.externalMoveMaxMs
  ) {
    throw new ApiError(
      400,
      'INVALID_DURATION',
      `durationMs 必须是 ${RULES.externalMoveMinMs}–${RULES.externalMoveMaxMs} 之间的整数（毫秒）`,
      {
        received: n,
        min: RULES.externalMoveMinMs,
        max: RULES.externalMoveMaxMs,
      },
    );
  }
  return n;
}

/** 登记默认五条指令（move / stop / turn / fire / auto）。 */
function createCommandRegistry(game) {
  const registry = new CommandRegistry(game);

  registry.register('move', {
    schema: COMMAND_SCHEMAS.move,
    validate(raw) {
      const direction = validateDirection(raw);
      return { direction, durationMs: validateDuration(raw) };
    },
    apply({ tank, direction, durationMs }) {
      tank.direction = direction;
      tank.moving = true;
      tank.blocked = false;
      tank.moveRemainingMs = durationMs ?? 0;
      return { direction, durationMs, persistent: durationMs === null };
    },
  });

  registry.register('stop', {
    schema: COMMAND_SCHEMAS.stop,
    apply({ tank }) {
      tank.moving = false;
      tank.blocked = false;
      tank.moveRemainingMs = 0;
      return { direction: tank.direction };
    },
  });

  registry.register('turn', {
    schema: COMMAND_SCHEMAS.turn,
    validate(raw) {
      if (raw.direction !== 'left' && raw.direction !== 'right') {
        throw new ApiError(400, 'INVALID_DIRECTION', 'turn 需要 direction：left / right', {
          received: raw.direction ?? null,
          allowed: ['left', 'right'],
        });
      }
      return { direction: raw.direction };
    },
    apply({ tank, direction }) {
      const from = tank.direction;
      const to = direction === 'left' ? TURN_LEFT[from] : TURN_RIGHT[from];
      tank.direction = to;
      tank.moving = false;
      tank.blocked = false;
      tank.moveRemainingMs = 0;
      return { relative: direction, from, to };
    },
  });

  registry.register('fire', {
    schema: COMMAND_SCHEMAS.fire,
    apply({ game, tank }) {
      return game.tryFire(tank);
    },
  });

  registry.register('auto', {
    schema: COMMAND_SCHEMAS.auto,
    apply({ game, tank }) {
      const alreadyBuiltin = !game.releaseToBuiltin();
      return {
        builtinState: tank.controlSource === 'builtin' && tank.alive ? tank.builtinState : null,
        alreadyBuiltin,
      };
    },
  });

  return registry;
}

  __exports.CommandRegistry = CommandRegistry;
  __exports.createCommandRegistry = createCommandRegistry;
};

__modules['builtin-ai.js'] = function (__exports, __require) {
// 内置 AI：有限状态机（巡逻 / 追击 / 攻击）+ 网格 BFS 寻路 + 对齐射击。
//
// 行为优先级：
//   1. 目标存活且与自身处于同一射击线（中间无钢墙）→ attack：停车、转向、持续开火
//      是否愿意打穿砖墙由 AI 预设（ai-profiles.js）决定
//   2. 目标存活但未对齐 → chase：用 BFS 找到最近的可射击格，沿格心路径移动
//   3. 目标阵亡（等待复活）→ patrol：在预设巡逻点之间巡游
//
// 所有移动/开火都走与外部 AI 相同的底层规则（tryFire / moveTank），没有额外特权。
// 决策参数全部来自本地预设，离线与在线行为一致，不访问任何外部服务。

const { ARENA, TANK_SIZE, TICK_MS } = __require('constants.js');
const { isTankBlocked } = __require('terrain.js');
const { tileCenter } = __require('maps.js');
const { rectsOverlap, rectHitsSolid } = __require('geometry.js');
const { DEFAULT_AI_PROFILE_ID, getAiProfile } = __require('ai-profiles.js');

const { cols: COLS, rows: ROWS, tileSize: TILE } = ARENA;
const HALF = TANK_SIZE / 2;

const MIN_SHOT_DIST = TANK_SIZE - 0.5; // 两车贴合（中心距 32px）时也允许开火
const SNAP_TOL = 3; // 到达格心的判定阈值（px）

// 巡逻点在每张地图中单独定义（均为坦克可通行且连通的格子），在玩家复活等待期使用。

function tileKey(col, row) {
  return `${col},${row}`;
}

class BuiltinAI {
  constructor(game) {
    this.game = game;
    this.profile = getAiProfile(DEFAULT_AI_PROFILE_ID);
    this.mode = null; // 'patrol' | 'chase' | 'attack' | null
    this.path = null; // [{col,row}]，首项为起始格，便于先回到格心再沿通道前进
    this.pathIndex = 0;
    this.pathGoal = null; // 'chase' | 'patrol' | null
    this.thinkTimerMs = 0;
    this.blockedMs = 0;
    this.attackDir = null;
    this.patrolCursor = 0;
    this.avoid = null; // { col, row, untilMs }
    this.forceThink = true;
  }

  /** 切换本地行为预设并立刻按新参数重新决策。 */
  setProfile(profile) {
    if (profile && profile.params) this.profile = profile;
    this.reset();
  }

  get params() {
    return this.profile.params;
  }

  get tank() {
    return this.game.tanks.ai;
  }

  get player() {
    return this.game.tanks.player;
  }

  /** 重新开始/交还托管/复活时调用：立刻进入可决策状态。 */
  reset() {
    const tank = this.tank;
    const player = this.player;
    this.mode = player && player.alive ? 'chase' : 'patrol';
    this.path = null;
    this.pathIndex = 0;
    this.pathGoal = null;
    this.thinkTimerMs = 0;
    this.blockedMs = 0;
    this.attackDir = null;
    this.patrolCursor = 0;
    this.avoid = null;
    this.forceThink = true;
    if (tank) {
      tank.moving = false;
      tank.blocked = false;
      tank.builtinState = tank.controlSource === 'builtin' && tank.alive ? this.mode : null;
    }
  }

  /** 外部 AI 接管 / 对局结束时暂停大脑。 */
  suspend() {
    this.mode = null;
    this.path = null;
    this.pathIndex = 0;
    this.pathGoal = null;
    this.attackDir = null;
    this.blockedMs = 0;
    if (this.tank) {
      this.tank.moving = false;
      this.tank.blocked = false;
      this.tank.builtinState = null;
    }
  }

  onTankDestroyed() {
    this.suspend();
  }

  onRespawn() {
    this.reset();
  }

  update(dtMs) {
    const tank = this.tank;
    const player = this.player;
    if (!tank || tank.controlSource !== 'builtin') return;

    if (!tank.alive || this.game.phase !== 'playing') {
      tank.moving = false;
      tank.builtinState = null;
      return;
    }

    const simNow = this.game.tick * TICK_MS;
    if (this.avoid && simNow > this.avoid.untilMs) this.avoid = null;

    // 连续被挡（通常是玩家坦克堵住下一格）→ 临时绕开该格并重规划
    if (tank.moving && tank.blocked) {
      this.blockedMs += dtMs;
      if (this.blockedMs >= this.params.blockedReplanMs && this.path && this.pathIndex < this.path.length) {
        const node = this.path[this.pathIndex];
        this.avoid = { col: node.col, row: node.row, untilMs: simNow + this.params.avoidTtlMs };
        this.blockedMs = 0;
        tank.moving = false;
        this.forceThink = true;
        this.thinkTimerMs = 0;
      }
    } else {
      this.blockedMs = 0;
    }

    this.thinkTimerMs -= dtMs;
    if (this.forceThink || this.thinkTimerMs <= 0) {
      this.forceThink = false;
      this.think(player);
      this.thinkTimerMs = this.params.thinkMs;
    }

    if (!tank.alive || tank.controlSource !== 'builtin') return;

    if (this.mode === 'attack') {
      tank.moving = false;
      if (this.attackDir) tank.direction = this.attackDir;
      // 每 tick 尝试开火：冷却结束或场上炮弹消失后会自动补射。
      this.game.tryFire(tank);
    } else if (this.mode === 'chase' || this.mode === 'patrol') {
      this.followPath();
    } else {
      tank.moving = false;
    }
  }

  think(player) {
    const tank = this.tank;
    if (!tank.alive) {
      this.mode = null;
      tank.builtinState = null;
      tank.moving = false;
      return;
    }

    if (!player.alive) {
      this.mode = 'patrol';
      this.attackDir = null;
      tank.builtinState = 'patrol';
      if (this.pathGoal !== 'patrol' || !this.path) this.planPatrol();
      return;
    }

    const acx = tank.x + HALF;
    const acy = tank.y + HALF;
    const pcx = player.x + HALF;
    const pcy = player.y + HALF;
    const shot = this.evaluateShot(acx, acy, pcx, pcy);

    // 对齐且中间没有钢墙 → 攻击；砖墙是否值得打穿由预设决定（稳健档会绕行而不是浪费炮弹）
    if (shot && !shot.steel && (!shot.brick || this.params.shootThroughBrick)) {
      this.mode = 'attack';
      this.attackDir = shot.dir;
      this.path = null;
      this.pathIndex = 0;
      this.pathGoal = null;
      tank.builtinState = 'attack';
      tank.moving = false;
      tank.direction = shot.dir;
      return;
    }

    this.mode = 'chase';
    this.attackDir = null;
    tank.builtinState = 'chase';
    this.planChase(player);
  }

  // ---------------------------------------------------------------------------
  // 射击线评估
  // ---------------------------------------------------------------------------

  /**
   * 判断从 (cx, cy) 沿坦克朝向的射击线是否能打到目标。
   * 只考虑轴对齐（横/纵），返回 { axis, dir, distance, brick, steel, blockedBy } 或 null。
   */
  evaluateShot(cx, cy, pcx, pcy) {
    const dx = pcx - cx;
    const dy = pcy - cy;

    if (Math.abs(dy) <= this.params.alignTolPx && Math.abs(dx) >= MIN_SHOT_DIST) {
      const dir = dx > 0 ? 'right' : 'left';
      const row = Math.floor(cy / TILE);
      const c0 = Math.floor(cx / TILE);
      const c1 = Math.floor(pcx / TILE);
      let brick = false;
      let steel = false;
      if (row >= 0 && row < ROWS) {
        if (dir === 'right') {
          for (let c = c0 + 1; c < c1; c++) {
            const cell = this.game.grid[row][c];
            if (cell === 'S') { steel = true; break; }
            if (cell === 'B') brick = true;
          }
        } else {
          for (let c = c0 - 1; c > c1; c--) {
            const cell = this.game.grid[row][c];
            if (cell === 'S') { steel = true; break; }
            if (cell === 'B') brick = true;
          }
        }
      }
      return {
        axis: 'horizontal',
        dir,
        distance: Math.abs(dx),
        brick,
        steel,
        blockedBy: steel ? 'steel' : brick ? 'brick' : null,
      };
    }

    if (Math.abs(dx) <= this.params.alignTolPx && Math.abs(dy) >= MIN_SHOT_DIST) {
      const dir = dy > 0 ? 'down' : 'up';
      const col = Math.floor(cx / TILE);
      const r0 = Math.floor(cy / TILE);
      const r1 = Math.floor(pcy / TILE);
      let brick = false;
      let steel = false;
      if (col >= 0 && col < COLS) {
        if (dir === 'down') {
          for (let r = r0 + 1; r < r1; r++) {
            const cell = this.game.grid[r][col];
            if (cell === 'S') { steel = true; break; }
            if (cell === 'B') brick = true;
          }
        } else {
          for (let r = r0 - 1; r > r1; r--) {
            const cell = this.game.grid[r][col];
            if (cell === 'S') { steel = true; break; }
            if (cell === 'B') brick = true;
          }
        }
      }
      return {
        axis: 'vertical',
        dir,
        distance: Math.abs(dy),
        brick,
        steel,
        blockedBy: steel ? 'steel' : brick ? 'brick' : null,
      };
    }

    return null;
  }

  // ---------------------------------------------------------------------------
  // 追击 / 巡逻规划
  // ---------------------------------------------------------------------------

  tileOfCenter(cx, cy) {
    return {
      col: Math.max(0, Math.min(COLS - 1, Math.floor(cx / TILE))),
      row: Math.max(0, Math.min(ROWS - 1, Math.floor(cy / TILE))),
    };
  }

  overlapsPlayerAt(cx, cy, player) {
    return rectsOverlap(
      cx - HALF, cy - HALF, TANK_SIZE, TANK_SIZE,
      player.x, player.y, TANK_SIZE, TANK_SIZE,
    );
  }

  bfs(start, isBlocked) {
    const dist = new Map();
    const prev = new Map();
    const startKey = tileKey(start.col, start.row);
    dist.set(startKey, 0);
    prev.set(startKey, null);
    const queue = [start];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      const curKey = tileKey(cur.col, cur.row);
      const d = dist.get(curKey);
      const neighbors = [
        [cur.col, cur.row - 1],
        [cur.col + 1, cur.row],
        [cur.col, cur.row + 1],
        [cur.col - 1, cur.row],
      ];
      for (const [nc, nr] of neighbors) {
        if (nc < 0 || nc >= COLS || nr < 0 || nr >= ROWS) continue;
        const k = tileKey(nc, nr);
        if (dist.has(k)) continue;
        if (isBlocked(nc, nr)) continue;
        dist.set(k, d + 1);
        prev.set(k, curKey);
        queue.push({ col: nc, row: nr });
      }
    }
    return { dist, prev };
  }

  reconstructPath(bfs, goal) {
    const path = [];
    let k = tileKey(goal.col, goal.row);
    while (k) {
      const [c, r] = k.split(',').map(Number);
      path.push({ col: c, row: r });
      const p = bfs.prev.get(k);
      if (p === null || p === undefined) break;
      k = p;
    }
    path.reverse();
    return path;
  }

  /**
   * 路径首项是当前格心。若坦克已经在通往下一格的同一条车道上，
   * 可以跳过“回格心”这一步，直接沿车道继续走；否则必须先回格心再转向。
   */
  canSkipStartNode(tank, start, next) {
    const startCenter = tileCenter(start.col, start.row);
    const cx = tank.x + HALF;
    const cy = tank.y + HALF;
    if (next.col === start.col && Math.abs(cx - startCenter.x) <= 0.75) return true;
    if (next.row === start.row && Math.abs(cy - startCenter.y) <= 0.75) return true;
    return false;
  }

  buildPath(bfs, goal) {
    let path = this.reconstructPath(bfs, goal);
    if (path.length >= 2 && this.canSkipStartNode(this.tank, path[0], path[1])) {
      path = path.slice(1);
    }
    return path;
  }

  planChase(player) {
    const tank = this.tank;
    const start = this.tileOfCenter(tank.x + HALF, tank.y + HALF);
    const avoidKey = this.avoid ? tileKey(this.avoid.col, this.avoid.row) : null;
    const pcx = player.x + HALF;
    const pcy = player.y + HALF;
    const playerTile = this.tileOfCenter(pcx, pcy);

    const blocked = (c, r) => {
      if (isTankBlocked(this.game.grid[r][c])) return true;
      if (c === playerTile.col && r === playerTile.row) return true;
      if (avoidKey && tileKey(c, r) === avoidKey) return true;
      const center = tileCenter(c, r);
      if (this.overlapsPlayerAt(center.x, center.y, player)) return true;
      return false;
    };

    // BFS 起点始终允许（即便玩家坦克紧贴同一格）。
    const bfs = this.bfs(start, (c, r) => {
      if (c === start.col && r === start.row) return false;
      return blocked(c, r);
    });

    let best = null;

    // 候选目标 1：能直接对齐射击的空格（按 BFS 步数优先，其次离目标更近）
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        if (c === start.col && r === start.row) continue;
        if (isTankBlocked(this.game.grid[r][c])) continue;
        const k = tileKey(c, r);
        if (!bfs.dist.has(k)) continue;
        if (avoidKey && k === avoidKey) continue;
        const center = tileCenter(c, r);
        if (this.overlapsPlayerAt(center.x, center.y, player)) continue;
        const shot = this.evaluateShot(center.x, center.y, pcx, pcy);
        if (!shot || shot.steel || (shot.brick && !this.params.shootThroughBrick)) continue;
        const dTarget = Math.abs(center.x - pcx) + Math.abs(center.y - pcy);
        const score = bfs.dist.get(k) * 1000 + dTarget;
        if (!best || score < best.score) best = { score, goal: { col: c, row: r } };
      }
    }

    // 候选目标 2（兜底）：无法对齐时，走到离玩家最近的可达空格
    if (!best) {
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          const k = tileKey(c, r);
          if (!bfs.dist.has(k)) continue;
          if (avoidKey && k === avoidKey) continue;
          if (c === start.col && r === start.row) continue;
          const center = tileCenter(c, r);
          if (this.overlapsPlayerAt(center.x, center.y, player)) continue;
          const dTarget = Math.abs(center.x - pcx) + Math.abs(center.y - pcy);
          const score = dTarget * 1000 + bfs.dist.get(k);
          if (!best || score < best.score) best = { score, goal: { col: c, row: r } };
        }
      }
    }

    if (!best) {
      if (avoidKey) {
        // 绕路也走不通：放弃临时避让，下一轮按原路重算
        this.avoid = null;
        this.planChase(player);
        return;
      }
      this.path = null;
      this.pathIndex = 0;
      this.pathGoal = 'chase';
      return;
    }

    this.path = this.buildPath(bfs, best.goal);
    this.pathIndex = 0;
    this.pathGoal = 'chase';
    this.attackDir = null;
  }

  planPatrol() {
    const tank = this.tank;
    const patrolPoints = this.game.map.patrolPoints;
    const start = this.tileOfCenter(tank.x + HALF, tank.y + HALF);
    const bfs = this.bfs(start, (c, r) => isTankBlocked(this.game.grid[r][c]));

    const pick = (candidates) => {
      for (const p of candidates) {
        if (p.col === start.col && p.row === start.row) continue;
        if (isTankBlocked(this.game.grid[p.row]?.[p.col] ?? 'S')) continue;
        if (!bfs.dist.has(tileKey(p.col, p.row))) continue;
        return p;
      }
      return null;
    };

    const ordered = [];
    for (let i = 0; i < patrolPoints.length; i++) {
      ordered.push(patrolPoints[(this.patrolCursor + i) % patrolPoints.length]);
    }
    let goal = pick(ordered);
    let chosenIndex = goal ? ordered.indexOf(goal) : -1;

    if (!goal) {
      // 巡逻点全被砖墙/玩家占住时，退化为任意可达空格
      const all = [];
      for (let r = 0; r < ROWS; r++) {
        for (let c = 0; c < COLS; c++) {
          if (bfs.dist.has(tileKey(c, r))) all.push({ col: c, row: r });
        }
      }
      goal = pick(all);
    }

    if (!goal) {
      this.path = null;
      this.pathIndex = 0;
      this.pathGoal = 'patrol';
      return;
    }

    if (chosenIndex >= 0) {
      this.patrolCursor = (this.patrolCursor + chosenIndex + 1) % patrolPoints.length;
    }
    this.path = this.buildPath(bfs, goal);
    this.pathIndex = 0;
    this.pathGoal = 'patrol';
  }

  // ---------------------------------------------------------------------------
  // 路径跟随：每 tick 调用，保证转向发生在格心
  // ---------------------------------------------------------------------------

  canOccupy(tank, x, y) {
    if (x < 0 || y < 0 || x + TANK_SIZE > ARENA.width || y + TANK_SIZE > ARENA.height) return false;
    if (rectHitsSolid(this.game.grid, x, y, TANK_SIZE, TANK_SIZE, TILE)) return false;
    const other = this.player;
    if (other && other.alive && rectsOverlap(x, y, TANK_SIZE, TANK_SIZE, other.x, other.y, TANK_SIZE, TANK_SIZE)) {
      return false;
    }
    return true;
  }

  followPath() {
    const tank = this.tank;
    if (!this.path) {
      tank.moving = false;
      return;
    }

    let guard = 0;
    while (guard++ < 4) {
      if (this.pathIndex >= this.path.length) {
        this.finishPath();
        return;
      }
      const node = this.path[this.pathIndex];
      const target = tileCenter(node.col, node.row);
      const cx = tank.x + HALF;
      const cy = tank.y + HALF;
      const dx = target.x - cx;
      const dy = target.y - cy;

      if (Math.abs(dx) <= SNAP_TOL && Math.abs(dy) <= SNAP_TOL) {
        const nx = target.x - HALF;
        const ny = target.y - HALF;
        if (this.canOccupy(tank, nx, ny)) {
          // 吸附到格心（最多 3px），保证沿通道行驶时不会蹭墙。
          tank.x = nx;
          tank.y = ny;
          this.pathIndex++;
          continue;
        }
        // 格心被挡住（例如玩家坦克压上来）：停下等待，由 blocked 计时触发绕路。
        tank.moving = false;
        tank.blocked = true;
        return;
      }

      if (Math.abs(dx) >= Math.abs(dy)) {
        tank.direction = dx > 0 ? 'right' : 'left';
      } else {
        tank.direction = dy > 0 ? 'down' : 'up';
      }
      tank.moving = true;
      return;
    }
  }

  finishPath() {
    const tank = this.tank;
    tank.moving = false;
    tank.blocked = false;
    this.path = null;
    this.pathIndex = 0;
    this.pathGoal = null;
    this.forceThink = true;
    this.thinkTimerMs = 0;
  }
}

  __exports.BuiltinAI = BuiltinAI;
};

__modules['game.js'] = function (__exports, __require) {
// 服务端权威游戏引擎（与 HTTP 无关，可单独实例化做确定性测试）。
//
// 坐标系：左上角为原点，x 向右，y 向下，单位为逻辑像素（800x600）。
// 固定步长 60Hz；所有时间相关逻辑使用 tick 或固定 dt，外部 AI 的 durationMs 也按模拟时间扣减。

const { ARENA, BULLET_SIZE, DIRECTIONS, DIR_VECTORS, FIXED_DT, SERVICE_NAME, SERVICE_VERSION, TANK_SIZE, TICK_MS, TICK_RATE } = __require('constants.js');
const { CONTROL_MODES, RULES, TANK_NAMES } = __require('rules.js');
const { TERRAIN, isTankBlocked } = __require('terrain.js');
const { DEFAULT_MAP, getMap, mapIds, spawnRect, tileCenter } = __require('maps.js');
const { ApiError } = __require('errors.js');
const { aabbOverlap, rectsOverlap, round2 } = __require('geometry.js');
const { BuiltinAI } = __require('builtin-ai.js');
const { createCommandRegistry } = __require('commands.js');
const { DEFAULT_AI_PROFILE_ID, getAiProfile, normalizeAiProfileId, safeAiProfileId, listAiProfiles } = __require('ai-profiles.js');
const { describeControlContract } = __require('control-schema.js');

const TILE = ARENA.tileSize;

class Game {
  constructor(options = {}) {
    this.matchId = 0;
    this.eventSeq = 0;
    this.events = [];
    this.playerInput = { keys: [], updatedAt: 0 };
    this.bullets = [];
    this.nextBulletId = 1;
    this.tick = 0;
    this.phase = 'playing';
    this.paused = false;
    this.winner = null;
    this.grid = [];
    this.tanks = {};
    this.mapId = DEFAULT_MAP.id;
    this.map = DEFAULT_MAP;
    // AI 预设属于「设置」而非对局进度：重开对局与恢复存档都不会把它重置为标准档。
    this.aiProfileId = DEFAULT_AI_PROFILE_ID;
    this.aiBrain = new BuiltinAI(this);
    // 指令处理器注册表：新增控制指令只需 register，无需改动 executeAiCommand。
    this.commands = createCommandRegistry(this);
    this.reset(options);
  }

  // ---------------------------------------------------------------------------
  // 对局生命周期
  // ---------------------------------------------------------------------------

  /**
   * 重开对局。默认沿用当前地图；传入 mapId 则切换地图。
   * 重开后苍蓝坦克一律回到「内置程序 AI」托管（默认对手是程序）。
   */
  reset(options = {}) {
    const { mapId } = options ?? {};
    if (mapId !== undefined && mapId !== null) {
      const map = getMap(mapId);
      if (!map) {
        throw new ApiError(400, 'INVALID_MAP', `未知地图：${String(mapId)}；可选：${mapIds().join(' / ')}`, {
          received: mapId,
          allowed: mapIds(),
        });
      }
      this.map = map;
      this.mapId = map.id;
    }

    this.matchId += 1;
    this.tick = 0;
    this.phase = 'playing';
    this.paused = false;
    this.winner = null;
    this.bullets = [];
    this.nextBulletId = 1;
    this.grid = this.map.template.map((row) => row.split(''));
    this.events = [];
    this.playerInput.keys = [];
    this.playerInput.updatedAt = 0;
    this.tanks = {
      player: this.createTank('player', 'keyboard'),
      ai: this.createTank('ai', 'builtin'),
    };
    this.aiBrain.reset();
    this.addEvent('match_start', `新对局开始 · 地图「${this.map.name}」· 先取 ${RULES.winsToMatch} 分获胜`);
    return this;
  }

  createTank(id, controlSource) {
    const spawn = spawnRect(id, this.map);
    return {
      id,
      name: TANK_NAMES[id],
      x: spawn.x,
      y: spawn.y,
      width: TANK_SIZE,
      height: TANK_SIZE,
      direction: this.map.spawns[id].direction,
      moving: false,
      blocked: false,
      speed: RULES.tankSpeed[id],
      hp: RULES.maxHp,
      maxHp: RULES.maxHp,
      alive: true,
      score: 0,
      fireCooldownMs: 0,
      invulnerableMs: RULES.spawnInvulnerableMs,
      respawnMs: 0,
      lastHitBy: null,
      controlSource,
      // 以下字段仅 AI 坦克在快照中暴露
      builtinState: null,
      commandSeq: 0,
      lastCommand: null,
      moveRemainingMs: 0,
      controlOwner: null,
      controlSinceTick: 0,
    };
  }

  addEvent(type, message, extra = {}) {
    const event = { ...extra, seq: ++this.eventSeq, tick: this.tick, type, message };
    this.events.push(event);
    if (this.events.length > 14) this.events.splice(0, this.events.length - 14);
    return event;
  }

  // ---------------------------------------------------------------------------
  // 固定步长更新
  // ---------------------------------------------------------------------------

  /** 推进一个模拟 tick（1/60 秒）。暂停或对局结束时返回 false。 */
  step() {
    if (this.paused || this.phase !== 'playing') return false;

    const dt = FIXED_DT;
    const dtMs = TICK_MS;
    this.tick += 1;
    const { player, ai } = this.tanks;

    // 1) 玩家输入心跳超时（浏览器失焦/断开时自动松键）
    if (
      this.playerInput.keys.length > 0 &&
      Date.now() - this.playerInput.updatedAt > RULES.playerInputStaleMs
    ) {
      this.playerInput.keys = [];
    }

    // 2) 冷却与无敌计时
    for (const tank of [player, ai]) {
      if (tank.fireCooldownMs > 0) tank.fireCooldownMs = Math.max(0, tank.fireCooldownMs - dtMs);
      if (tank.invulnerableMs > 0) tank.invulnerableMs = Math.max(0, tank.invulnerableMs - dtMs);
    }

    // 3) 复活倒计时（出生点被对方占住时稍后重试，避免重叠）
    for (const tank of [player, ai]) {
      if (tank.alive) continue;
      tank.respawnMs -= dtMs;
      if (tank.respawnMs <= 0) {
        if (this.isSpawnBlocked(tank)) tank.respawnMs = 150;
        else this.respawnTank(tank);
      }
    }

    // 4) 玩家输入（键盘）
    this.applyPlayerInput(player);

    // 5) 内置 AI（外部 AI 接管期间跳过）
    if (ai.controlSource === 'builtin') {
      this.aiBrain.update(dtMs);
    } else {
      ai.builtinState = null;
    }

    // 6) 移动
    this.moveTank(player, dt);
    this.moveTank(ai, dt);

    // 7) 外部 AI 定时移动倒计时（本 tick 先移动再扣时；epsilon 吸收浮点误差）
    if (ai.controlSource === 'external' && ai.alive && ai.moveRemainingMs > 0) {
      ai.moveRemainingMs -= dtMs;
      if (ai.moveRemainingMs <= 1e-6) {
        ai.moveRemainingMs = 0;
        ai.moving = false;
        ai.blocked = false;
      }
    }

    // 8) 炮弹
    this.updateBullets(dt, dtMs);

    // 9) 对局结束：冻结并清空在场炮弹
    if (this.phase !== 'playing') {
      player.moving = false;
      ai.moving = false;
      ai.moveRemainingMs = 0;
      this.bullets = [];
    }

    return true;
  }

  applyPlayerInput(player) {
    if (!player.alive) {
      player.moving = false;
      return;
    }
    const keys = this.playerInput.keys;
    let direction = null;
    for (const key of keys) {
      if (key in DIR_VECTORS) {
        direction = key;
        break;
      }
    }
    if (direction) {
      player.direction = direction;
      player.moving = true;
    } else {
      player.moving = false;
    }
    if (keys.includes('fire')) this.tryFire(player);
  }

  // ---------------------------------------------------------------------------
  // 移动与碰撞
  // ---------------------------------------------------------------------------

  moveTank(tank, dt) {
    tank.blocked = false;
    if (!tank.alive || !tank.moving) return;

    const vec = DIR_VECTORS[tank.direction];
    if (!vec) return;

    const dist = tank.speed * dt;
    const W = ARENA.width;
    const H = ARENA.height;
    let nx = tank.x + vec.x * dist;
    let ny = tank.y + vec.y * dist;

    // 竞技场边界
    if (nx < 0) { nx = 0; tank.blocked = true; }
    if (nx > W - tank.width) { nx = W - tank.width; tank.blocked = true; }
    if (ny < 0) { ny = 0; tank.blocked = true; }
    if (ny > H - tank.height) { ny = H - tank.height; tank.blocked = true; }

    // 障碍物：沿运动轴夹紧到障碍边缘
    if (vec.x !== 0) {
      const r0 = Math.floor(tank.y / TILE);
      const r1 = Math.floor((tank.y + tank.height - 1e-6) / TILE);
      if (vec.x > 0) {
        const c0 = Math.floor((tank.x + tank.width - 1e-6) / TILE);
        const c1 = Math.floor((nx + tank.width - 1e-6) / TILE);
        for (let c = c0; c <= c1; c++) {
          if (c < 0 || c >= ARENA.cols) continue;
          for (let r = r0; r <= r1; r++) {
            if (r < 0 || r >= ARENA.rows) continue;
            if (isTankBlocked(this.grid[r][c])) {
              const limit = c * TILE - tank.width;
              if (limit < nx) { nx = limit; tank.blocked = true; }
            }
          }
        }
      } else {
        const c0 = Math.floor(tank.x / TILE);
        const c1 = Math.floor(nx / TILE);
        for (let c = c0; c >= c1; c--) {
          if (c < 0 || c >= ARENA.cols) continue;
          for (let r = r0; r <= r1; r++) {
            if (r < 0 || r >= ARENA.rows) continue;
            if (isTankBlocked(this.grid[r][c])) {
              const limit = (c + 1) * TILE;
              if (limit > nx) { nx = limit; tank.blocked = true; }
            }
          }
        }
      }
    } else if (vec.y !== 0) {
      const c0 = Math.floor(tank.x / TILE);
      const c1 = Math.floor((tank.x + tank.width - 1e-6) / TILE);
      if (vec.y > 0) {
        const r0 = Math.floor((tank.y + tank.height - 1e-6) / TILE);
        const r1 = Math.floor((ny + tank.height - 1e-6) / TILE);
        for (let r = r0; r <= r1; r++) {
          if (r < 0 || r >= ARENA.rows) continue;
          for (let c = c0; c <= c1; c++) {
            if (c < 0 || c >= ARENA.cols) continue;
            if (isTankBlocked(this.grid[r][c])) {
              const limit = r * TILE - tank.height;
              if (limit < ny) { ny = limit; tank.blocked = true; }
            }
          }
        }
      } else {
        const r0 = Math.floor(tank.y / TILE);
        const r1 = Math.floor(ny / TILE);
        for (let r = r0; r >= r1; r--) {
          if (r < 0 || r >= ARENA.rows) continue;
          for (let c = c0; c <= c1; c++) {
            if (c < 0 || c >= ARENA.cols) continue;
            if (isTankBlocked(this.grid[r][c])) {
              const limit = (r + 1) * TILE;
              if (limit > ny) { ny = limit; tank.blocked = true; }
            }
          }
        }
      }
    }

    // 另一辆坦克
    const other = tank.id === 'player' ? this.tanks.ai : this.tanks.player;
    if (
      other &&
      other.alive &&
      rectsOverlap(nx, ny, tank.width, tank.height, other.x, other.y, other.width, other.height)
    ) {
      if (vec.x > 0) nx = Math.min(nx, other.x - tank.width);
      else if (vec.x < 0) nx = Math.max(nx, other.x + other.width);
      else if (vec.y > 0) ny = Math.min(ny, other.y - tank.height);
      else if (vec.y < 0) ny = Math.max(ny, other.y + other.height);
      tank.blocked = true;
    }

    // 最终安全夹紧
    nx = Math.max(0, Math.min(W - tank.width, nx));
    ny = Math.max(0, Math.min(H - tank.height, ny));
    tank.x = nx;
    tank.y = ny;
  }

  isSpawnBlocked(tank) {
    const rect = spawnRect(tank.id, this.map);
    const other = tank.id === 'player' ? this.tanks.ai : this.tanks.player;
    return (
      other.alive &&
      rectsOverlap(rect.x, rect.y, TANK_SIZE, TANK_SIZE, other.x, other.y, other.width, other.height)
    );
  }

  respawnTank(tank) {
    const rect = spawnRect(tank.id, this.map);
    tank.x = rect.x;
    tank.y = rect.y;
    tank.direction = this.map.spawns[tank.id].direction;
    tank.alive = true;
    tank.hp = tank.maxHp;
    tank.respawnMs = 0;
    tank.fireCooldownMs = 0;
    tank.invulnerableMs = RULES.spawnInvulnerableMs;
    tank.moving = false;
    tank.blocked = false;
    tank.lastHitBy = null;
    tank.moveRemainingMs = 0;
    if (tank.id === 'ai') {
      if (tank.controlSource === 'builtin') {
        this.aiBrain.onRespawn();
      } else {
        tank.builtinState = null;
      }
    }
    const center = tileCenter(this.map.spawns[tank.id].col, this.map.spawns[tank.id].row);
    this.addEvent('tank_respawn', `${tank.name} 重返战场`, {
      target: tank.id,
      x: center.x,
      y: center.y,
    });
  }

  // ---------------------------------------------------------------------------
  // 开火与炮弹
  // ---------------------------------------------------------------------------

  tryFire(tank) {
    if (!tank || !tank.alive) {
      return { fired: false, reason: 'destroyed', retryInMs: null };
    }
    if (tank.fireCooldownMs > 0) {
      return {
        fired: false,
        reason: 'cooldown',
        retryInMs: Math.max(1, Math.ceil(tank.fireCooldownMs)),
      };
    }
    const active = this.bullets.reduce((n, b) => n + (b.owner === tank.id ? 1 : 0), 0);
    if (active >= RULES.maxBullets[tank.id]) {
      return { fired: false, reason: 'max_bullets', retryInMs: null };
    }

    const vec = DIR_VECTORS[tank.direction];
    const cx = tank.x + tank.width / 2 + vec.x * (tank.width / 2 + BULLET_SIZE / 2 + 1);
    const cy = tank.y + tank.height / 2 + vec.y * (tank.height / 2 + BULLET_SIZE / 2 + 1);
    const bullet = {
      id: this.nextBulletId++,
      owner: tank.id,
      x: cx - BULLET_SIZE / 2,
      y: cy - BULLET_SIZE / 2,
      width: BULLET_SIZE,
      height: BULLET_SIZE,
      direction: tank.direction,
      speed: RULES.bulletSpeed,
      ttlMs: RULES.bulletTtlMs,
    };
    this.bullets.push(bullet);
    tank.fireCooldownMs = RULES.fireCooldownMs[tank.id];
    return { fired: true, bulletId: bullet.id };
  }

  updateBullets(dt, dtMs) {
    if (this.bullets.length === 0) return;
    const W = ARENA.width;
    const H = ARENA.height;
    const surviving = [];

    for (const bullet of this.bullets) {
      bullet.ttlMs -= dtMs;
      if (bullet.ttlMs <= 0) continue;

      const vec = DIR_VECTORS[bullet.direction];
      bullet.x += vec.x * bullet.speed * dt;
      bullet.y += vec.y * bullet.speed * dt;
      const cx = bullet.x + bullet.width / 2;
      const cy = bullet.y + bullet.height / 2;

      // 边界
      if (cx < 0 || cx > W || cy < 0 || cy > H) {
        this.addEvent('wall_impact', '炮弹飞出边界', {
          owner: bullet.owner,
          x: Math.max(0, Math.min(W, cx)),
          y: Math.max(0, Math.min(H, cy)),
        });
        continue;
      }

      // 先判定障碍，避免紧贴砖墙后方的坦克被“隔墙命中”
      const col = Math.floor(cx / TILE);
      const row = Math.floor(cy / TILE);
      if (col >= 0 && col < ARENA.cols && row >= 0 && row < ARENA.rows) {
        const cell = this.grid[row][col];
        if (cell === 'B') {
          this.grid[row][col] = '.';
          const center = tileCenter(col, row);
          this.addEvent('brick_destroyed', '砖墙被击毁', {
            owner: bullet.owner,
            x: center.x,
            y: center.y,
            col,
            row,
          });
          continue;
        }
        if (cell === 'S') {
          this.addEvent('steel_impact', '钢墙弹开了炮弹', {
            owner: bullet.owner,
            x: cx,
            y: cy,
          });
          continue;
        }
      }

      // 再判定坦克
      const targetId = bullet.owner === 'player' ? 'ai' : 'player';
      const target = this.tanks[targetId];
      if (target.alive && aabbOverlap(bullet, target)) {
        if (target.invulnerableMs > 0) {
          this.addEvent('shield_block', `${target.name} 的护盾挡下炮弹`, {
            owner: bullet.owner,
            target: target.id,
            x: cx,
            y: cy,
          });
        } else {
          this.damageTank(target, bullet.owner, cx, cy);
        }
        if (this.phase !== 'playing') break;
        continue;
      }

      surviving.push(bullet);
    }

    if (this.phase !== 'playing') {
      this.bullets = [];
    } else {
      this.bullets = surviving;
    }
  }

  damageTank(target, ownerId, x, y) {
    if (!target.alive) return;
    const owner = this.tanks[ownerId];
    target.hp = Math.max(0, target.hp - 1);
    target.lastHitBy = ownerId;

    if (target.hp > 0) {
      target.invulnerableMs = RULES.hitInvulnerableMs;
      this.addEvent('tank_hit', `${target.name} 被命中 · 剩余 ${target.hp}/${target.maxHp}`, {
        owner: ownerId,
        target: target.id,
        x,
        y,
        hp: target.hp,
      });
      return;
    }

    // 击毁
    target.alive = false;
    target.hp = 0;
    target.moving = false;
    target.blocked = false;
    target.invulnerableMs = 0;
    target.respawnMs = RULES.respawnDelayMs;
    target.moveRemainingMs = 0;
    if (target.id === 'ai') this.aiBrain.onTankDestroyed();

    owner.score += 1;
    this.addEvent('tank_destroyed', `${target.name} 被击毁`, {
      owner: ownerId,
      target: target.id,
      x,
      y,
      playerScore: this.tanks.player.score,
      aiScore: this.tanks.ai.score,
    });

    if (owner.score >= RULES.winsToMatch) this.endMatch(ownerId);
  }

  endMatch(winnerId) {
    this.phase = 'gameover';
    this.winner = winnerId;
    this.bullets = [];
    for (const tank of Object.values(this.tanks)) {
      tank.moving = false;
      tank.blocked = false;
    }
    this.tanks.ai.moveRemainingMs = 0;
    if (this.tanks.ai.controlSource === 'builtin') this.aiBrain.suspend();
    else this.tanks.ai.builtinState = null;
    const winner = this.tanks[winnerId];
    this.addEvent('match_over', `${winner.name} 获胜 · ${this.tanks.player.score} : ${this.tanks.ai.score}`, {
      owner: winnerId,
      winner: winnerId,
    });
  }

  // ---------------------------------------------------------------------------
  // 外部控制接口（游戏引擎层，HTTP 层只做解析与转发）
  // ---------------------------------------------------------------------------

  executeAiCommand(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'INVALID_BODY', '请求体必须是 JSON 对象');
    }

    const action = raw.action;
    const handler = typeof action === 'string' ? this.commands.get(action) : null;
    if (!handler) {
      const allowed = this.commands.names();
      throw new ApiError(400, 'INVALID_ACTION', `action 必须是 ${allowed.join(' / ')} 之一`, {
        received: action ?? null,
        allowed,
      });
    }

    // 先校验参数，再校验对局状态，保证同样的错误输入总是返回 400
    const parsed = handler.validate ? handler.validate(raw, this) : {};
    const direction = parsed.direction ?? null;
    const durationMs = parsed.durationMs ?? null;

    const owner = this.parseOwner(raw.owner);
    const force = this.parseForce(raw.force);

    const ai = this.tanks.ai;
    if (this.phase !== 'playing') {
      throw new ApiError(409, 'GAME_OVER', '对局已结束，请先调用 POST /api/game/reset 重开对局');
    }
    if (this.paused) {
      throw new ApiError(409, 'GAME_PAUSED', '对局已暂停，请先恢复对局（POST /api/game/pause，{"paused":false}）');
    }
    if (action !== 'auto' && !ai.alive) {
      throw new ApiError(
        409,
        'TANK_DESTROYED',
        `苍蓝坦克正在复活（剩余 ${Math.ceil(Math.max(0, ai.respawnMs))} ms），请等待 alive=true 后再发送指令`,
        { respawnMs: Math.ceil(Math.max(0, ai.respawnMs)) },
      );
    }
    this.assertControlOwner(owner, force);

    const seq = ++ai.commandSeq;

    // 任意非 auto 指令都会触发接管（若尚未接管）
    if (action !== 'auto') this.takeOver(owner);

    const result = handler.apply({ game: this, tank: ai, direction, durationMs, raw, seq });

    ai.lastCommand = {
      seq,
      action,
      direction,
      durationMs,
      tick: this.tick,
    };

    return {
      ok: true,
      accepted: true,
      commandSeq: seq,
      action,
      controlSource: ai.controlSource,
      result,
      tank: this.snapshotTank(ai),
      tick: this.tick,
      matchId: this.matchId,
    };
  }

  /**
   * 自描述的控制契约。新增指令后，capabilities 会自动列出它，
   * 客户端无需硬编码指令列表即可发现能力。
   */
  describeControl() {
    const contract = describeControlContract();
    return {
      ...contract,
      commands: this.commands.describe(),
      aiProfiles: listAiProfiles().map((p) => p.id),
      currentProfileId: this.aiProfileId,
      currentMode: this.tanks.ai.controlSource,
    };
  }

  /** GET /api/ai/profile */
  getAiProfileInfo() {
    const profile = getAiProfile(this.aiProfileId);
    return {
      ok: true,
      id: profile.id,
      name: profile.name,
      description: profile.description,
      params: { ...profile.params },
      available: listAiProfiles(),
      tick: this.tick,
      matchId: this.matchId,
    };
  }

  /**
   * POST /api/ai/profile  {"profileId":"balanced"|"aggressive"|"cautious"}
   * 只切换内置程序的行为预设；外部接管中也可切换，下次交还时生效。
   */
  setAiProfile(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'INVALID_BODY', '请求体必须是 JSON 对象');
    }
    const profileId = normalizeAiProfileId(raw.profileId ?? raw.id);
    const changed = profileId !== this.aiProfileId;
    if (changed) {
      this.aiProfileId = profileId;
      this.aiBrain.setProfile(getAiProfile(profileId));
      this.addEvent('ai_profile_changed', `内置 AI 切换为「${getAiProfile(profileId).name}」预设`, {
        profileId,
        owner: 'ai',
      });
    }
    return { ...this.getAiProfileInfo(), changed };
  }

  /** 存档恢复时的清洗入口：脏值回退默认预设，不抛错。 */
  applySavedAiProfile(raw) {
    this.aiProfileId = safeAiProfileId(raw);
    this.aiBrain.setProfile(getAiProfile(this.aiProfileId));
  }

  // ---------------------------------------------------------------------------
  // 控制权：默认由内置程序 AI 托管；外部 AI 可显式接管 / 交还
  // ---------------------------------------------------------------------------

  parseOwner(value) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || value.trim().length === 0 || value.trim().length > RULES.controlOwnerMaxLength) {
      throw new ApiError(
        400,
        'INVALID_OWNER',
        `owner 必须是非空字符串，长度不超过 ${RULES.controlOwnerMaxLength} 个字符`,
        { received: value },
      );
    }
    return value.trim();
  }

  parseForce(value) {
    if (value === undefined || value === null) return false;
    if (typeof value !== 'boolean') {
      throw new ApiError(400, 'INVALID_FORCE', 'force 必须是布尔值 true 或 false', { received: value });
    }
    return value;
  }

  /** 已登记 owner 时，其他 owner 必须显式 force 才能抢走控制权。 */
  assertControlOwner(owner, force) {
    const ai = this.tanks.ai;
    if (ai.controlSource !== 'external' || !ai.controlOwner) return;
    if (!owner || owner === ai.controlOwner || force) return;
    throw new ApiError(
      409,
      'CONTROL_HELD',
      `苍蓝坦克正由外部 AI「${ai.controlOwner}」控制；如需抢走控制权请带 force:true`,
      { owner: ai.controlOwner, sinceTick: ai.controlSinceTick },
    );
  }

  /** 接管：内置 AI 立即挂起，坦克原地停下，等待外部指令。返回控制权归属是否发生变化。 */
  takeOver(owner = null) {
    const ai = this.tanks.ai;
    const sourceChanged = ai.controlSource !== 'external';
    const changed = sourceChanged || (owner !== null && owner !== ai.controlOwner);
    if (sourceChanged) {
      ai.controlSource = 'external';
      ai.moving = false;
      ai.blocked = false;
      ai.moveRemainingMs = 0;
      ai.controlSinceTick = this.tick;
      this.aiBrain.suspend();
      this.addEvent(
        'external_takeover',
        owner ? `外部 AI「${owner}」接管苍蓝坦克` : '外部 AI 接管苍蓝坦克',
        { owner: 'ai', controlOwner: owner ?? null },
      );
    }
    if (owner) ai.controlOwner = owner;
    return changed;
  }

  /** 交还：内置程序 AI 重新托管并立即决策。返回是否发生状态切换。 */
  releaseToBuiltin() {
    const ai = this.tanks.ai;
    const changed = ai.controlSource !== 'builtin';
    if (changed) {
      ai.controlSource = 'builtin';
      ai.moving = false;
      ai.blocked = false;
      ai.moveRemainingMs = 0;
      ai.controlOwner = null;
      ai.controlSinceTick = this.tick;
      this.aiBrain.reset();
      this.addEvent('builtin_resume', '苍蓝坦克交还内置程序 AI 托管', { owner: 'ai' });
    }
    return changed;
  }

  controlInfo(changed = null) {
    const ai = this.tanks.ai;
    const snapshot = this.snapshotTank(ai);
    return {
      ok: true,
      mode: ai.controlSource === 'external' ? 'external' : 'builtin',
      controlSource: ai.controlSource,
      owner: ai.controlSource === 'external' ? ai.controlOwner : null,
      sinceTick: ai.controlSinceTick,
      changed,
      builtinState: snapshot.builtinState,
      aiProfileId: this.aiProfileId,
      alive: ai.alive,
      phase: this.phase,
      paused: this.paused,
      tick: this.tick,
      matchId: this.matchId,
      tank: snapshot,
    };
  }

  /** GET /api/ai/control */
  getAiControl() {
    return this.controlInfo(null);
  }

  /**
   * POST /api/ai/control
   * body: { mode: 'external' | 'builtin', owner?: string, force?: boolean }
   * 只切换控制权，不产生任何移动 / 开火副作用；暂停与复活等待期间同样可用。
   */
  setAiControl(raw) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new ApiError(400, 'INVALID_BODY', '请求体必须是 JSON 对象');
    }
    const mode = raw.mode;
    if (typeof mode !== 'string' || !CONTROL_MODES.includes(mode)) {
      throw new ApiError(400, 'INVALID_MODE', `mode 必须是 ${CONTROL_MODES.join(' / ')} 之一`, {
        received: mode ?? null,
        allowed: [...CONTROL_MODES],
      });
    }
    const owner = this.parseOwner(raw.owner);
    const force = this.parseForce(raw.force);

    if (this.phase !== 'playing') {
      throw new ApiError(409, 'GAME_OVER', '对局已结束，请先调用 POST /api/game/reset 重开对局');
    }
    this.assertControlOwner(owner, force);

    const changed = mode === 'external' ? this.takeOver(owner) : this.releaseToBuiltin();
    return this.controlInfo(changed);
  }

  setPaused(paused) {
    if (typeof paused !== 'boolean') {
      throw new ApiError(400, 'INVALID_PAUSED', 'paused 必须是布尔值 true 或 false');
    }
    if (this.phase !== 'playing') {
      throw new ApiError(409, 'GAME_OVER', '对局已结束，无法暂停；请先重开对局');
    }
    if (this.paused === paused) {
      return { paused, unchanged: true };
    }
    this.paused = paused;
    this.addEvent(
      paused ? 'game_paused' : 'game_resumed',
      paused ? '对局已暂停' : '对局继续',
    );
    return { paused, unchanged: false };
  }

  setPlayerInput(rawKeys) {
    if (!Array.isArray(rawKeys)) {
      throw new ApiError(400, 'INVALID_KEYS', 'keys 必须是字符串数组，可选值：up / down / left / right / fire');
    }
    if (rawKeys.length > 8) {
      throw new ApiError(400, 'INVALID_KEYS', 'keys 数组过长（最多 8 项）');
    }
    const allowed = new Set([...DIRECTIONS, 'fire']);
    const keys = [];
    for (const key of rawKeys) {
      if (typeof key !== 'string' || !allowed.has(key)) {
        throw new ApiError(
          400,
          'INVALID_KEYS',
          `不支持的按键：${String(key)}；可选值：up / down / left / right / fire`,
          { received: key, allowed: [...allowed] },
        );
      }
      if (!keys.includes(key)) keys.push(key);
    }
    this.playerInput.keys = keys;
    this.playerInput.updatedAt = Date.now();
    const direction = keys.find((k) => k in DIR_VECTORS) ?? null;
    return {
      keys: [...keys],
      direction,
      fire: keys.includes('fire'),
      staleAfterMs: RULES.playerInputStaleMs,
    };
  }

  // ---------------------------------------------------------------------------
  // 快照
  // ---------------------------------------------------------------------------

  snapshotTank(tank) {
    const base = {
      id: tank.id,
      name: tank.name,
      x: round2(tank.x),
      y: round2(tank.y),
      width: tank.width,
      height: tank.height,
      centerX: round2(tank.x + tank.width / 2),
      centerY: round2(tank.y + tank.height / 2),
      direction: tank.direction,
      moving: tank.moving,
      blocked: tank.blocked,
      speed: tank.speed,
      hp: tank.hp,
      maxHp: tank.maxHp,
      alive: tank.alive,
      score: tank.score,
      fireCooldownMs: Math.ceil(Math.max(0, tank.fireCooldownMs)),
      invulnerableMs: Math.ceil(Math.max(0, tank.invulnerableMs)),
      respawnMs: tank.alive ? 0 : Math.ceil(Math.max(0, tank.respawnMs)),
      lastHitBy: tank.lastHitBy,
      controlSource: tank.controlSource,
    };
    if (tank.id === 'ai') {
      base.builtinState =
        tank.controlSource === 'builtin' && tank.alive && this.phase === 'playing'
          ? tank.builtinState
          : null;
      base.commandSeq = tank.commandSeq;
      base.lastCommand = tank.lastCommand ? { ...tank.lastCommand } : null;
      base.moveRemainingMs = Math.ceil(Math.max(0, tank.moveRemainingMs));
      base.controlOwner = tank.controlSource === 'external' ? tank.controlOwner : null;
      base.controlSinceTick = tank.controlSinceTick;
    }
    return base;
  }

  snapshot() {
    const spawns = {};
    for (const id of ['player', 'ai']) {
      const s = this.map.spawns[id];
      const center = tileCenter(s.col, s.row);
      spawns[id] = {
        col: s.col,
        row: s.row,
        centerX: center.x,
        centerY: center.y,
        direction: s.direction,
      };
    }
    return {
      service: SERVICE_NAME,
      version: SERVICE_VERSION,
      serverTime: Date.now(),
      matchId: this.matchId,
      tick: this.tick,
      simTimeMs: Math.round(this.tick * TICK_MS),
      phase: this.phase,
      paused: this.paused,
      winner: this.winner,
      aiProfile: (() => {
        const p = getAiProfile(this.aiProfileId);
        return { id: p.id, name: p.name, description: p.description, params: { ...p.params } };
      })(),
      arena: { ...ARENA, spawns },
      map: {
        id: this.map.id,
        name: this.map.name,
        description: this.map.description,
        terrain: Object.values(TERRAIN).map((t) => ({ ...t })),
      },
      rules: {
        tickRate: TICK_RATE,
        tickMs: round2(TICK_MS),
        maxHp: RULES.maxHp,
        winsToMatch: RULES.winsToMatch,
        tankSize: TANK_SIZE,
        bulletSize: BULLET_SIZE,
        tankSpeed: { ...RULES.tankSpeed },
        fireCooldownMs: { ...RULES.fireCooldownMs },
        maxBullets: { ...RULES.maxBullets },
        bulletSpeed: RULES.bulletSpeed,
        bulletTtlMs: RULES.bulletTtlMs,
        respawnDelayMs: RULES.respawnDelayMs,
        spawnInvulnerableMs: RULES.spawnInvulnerableMs,
        hitInvulnerableMs: RULES.hitInvulnerableMs,
        externalMoveMinMs: RULES.externalMoveMinMs,
        externalMoveMaxMs: RULES.externalMoveMaxMs,
        playerInputStaleMs: RULES.playerInputStaleMs,
      },
      grid: this.grid.map((row) => row.join('')),
      tanks: {
        player: this.snapshotTank(this.tanks.player),
        ai: this.snapshotTank(this.tanks.ai),
      },
      bullets: this.bullets.map((b) => ({
        id: b.id,
        owner: b.owner,
        x: round2(b.x),
        y: round2(b.y),
        width: b.width,
        height: b.height,
        centerX: round2(b.x + b.width / 2),
        centerY: round2(b.y + b.height / 2),
        direction: b.direction,
        speed: b.speed,
        ttlMs: Math.ceil(Math.max(0, b.ttlMs)),
      })),
      events: this.events.map((e) => ({ ...e })),
    };
  }
}

  __exports.Game = Game;
};

__modules['match-store.js'] = function (__exports, __require) {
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

const { ARENA, BULLET_SIZE, DIRECTIONS, TANK_SIZE } = __require('constants.js');
const { RULES, TANK_NAMES } = __require('rules.js');
const { TERRAIN } = __require('terrain.js');
const { getMap, spawnRect } = __require('maps.js');
const { ApiError } = __require('errors.js');
const { rectsOverlap } = __require('geometry.js');

const SAVE_VERSION = 1;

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
function serializeGame(game) {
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
function restoreGame(game, data, options = {}) {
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

  __exports.SAVE_VERSION = SAVE_VERSION;
  __exports.serializeGame = serializeGame;
  __exports.restoreGame = restoreGame;
};

__modules['local-host.js'] = function (__exports, __require) {
// 浏览器内游戏宿主：把与 HTTP 服务端完全相同的权威引擎跑在页面里，实现「无网络也能玩」。
//
// 与服务端的关系：
//   - 引擎（Game / BuiltinAI / 存档）同一份代码，只是驱动方式从 node:http 换成 setInterval；
//   - 每个方法对应一个 HTTP 接口，返回结构与状态码语义保持一致（错误仍是 ApiError），
//     因此前端可以用同一套调用代码在「在线 / 离线」之间切换。
//
// 离线模式下没有 HTTP 服务，外部 AI 无法接入——这是联网功能，客户端会明确提示并禁用。

const { Game } = __require('game.js');
const { ApiError } = __require('errors.js');
const { TICK_MS } = __require('constants.js');
const { TERRAIN } = __require('terrain.js');
const { DEFAULT_MAP_ID, listMaps } = __require('maps.js');
const { restoreGame, serializeGame } = __require('match-store.js');

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

class LocalHost {
  /**
   * @param {object} options
   * @param {Game} [options.game]        复用的引擎实例（默认新建）
   * @param {number} [options.checkMs]   主循环检查间隔
   * @param {Function} [options.now]     单调时钟（默认 performance.now）
   * @param {Function} [options.setTimer] / [options.clearTimer] 定时器注入（测试用）
   */
  constructor(options = {}) {
    const {
      game = new Game(),
      checkMs = 8,
      // 注意：必须包一层箭头函数。若直接把 setInterval 存成属性再以 this.setTimer() 调用，
      // 浏览器会因 this 不是 window 而抛 "Illegal invocation"。
      now = () => performance.now(),
      setTimer = (fn, ms) => setInterval(fn, ms),
      clearTimer = (id) => clearInterval(id),
    } = options;

    this.game = game;
    this.checkMs = checkMs;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.listeners = new Set();
    this.timer = null;
    this.last = 0;
    this.acc = 0;
    this.lastKey = '';
  }

  get kind() {
    return 'local';
  }

  // ---------------------------------------------------------------------------
  // 主循环（与服务端 startGameLoop 相同的固定步长 + 追赶策略）
  // ---------------------------------------------------------------------------

  start() {
    if (this.timer !== null) return this;
    this.last = this.now();
    this.acc = 0;
    this.timer = this.setTimer(() => this._pump(), this.checkMs);
    this._emit(true);
    return this;
  }

  stop() {
    if (this.timer === null) return this;
    this.clearTimer(this.timer);
    this.timer = null;
    return this;
  }

  get running() {
    return this.timer !== null;
  }

  _pump() {
    const now = this.now();
    this.acc += Math.min(Math.max(0, now - this.last), 250);
    this.last = now;
    let steps = 0;
    while (this.acc >= TICK_MS && steps < 6) {
      if (!this.game.step()) {
        this.acc = 0;
        break;
      }
      steps += 1;
      this.acc -= TICK_MS;
    }
    if (steps >= 6) this.acc = 0;
    this._emit(false);
  }

  stateKey() {
    const ai = this.game.tanks.ai;
    return [
      this.game.matchId,
      this.game.tick,
      this.game.paused ? 1 : 0,
      this.game.phase,
      this.game.mapId,
      ai.commandSeq,
      ai.controlSource,
      ai.controlOwner ?? '-',
      this.game.eventSeq,
    ].join(':');
  }

  _emit(force) {
    const key = this.stateKey();
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const frame = { ok: true, mode: 'local', ...this.game.snapshot() };
    for (const fn of this.listeners) {
      try {
        fn(frame);
      } catch {
        // 订阅者异常不影响引擎
      }
    }
  }

  /** 订阅状态帧（每个模拟 tick 至多一帧）。返回取消订阅函数。 */
  subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe 需要函数');
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---------------------------------------------------------------------------
  // 与 HTTP 接口一一对应的方法
  // ---------------------------------------------------------------------------

  /** GET /api/state */
  async getState() {
    return { ok: true, mode: 'local', ...this.game.snapshot() };
  }

  /** GET /api/maps */
  async getMaps() {
    return {
      ok: true,
      defaultMapId: DEFAULT_MAP_ID,
      currentMapId: this.game.mapId,
      terrain: Object.values(TERRAIN).map((t) => ({ ...t })),
      maps: listMaps(),
    };
  }

  /** GET /api/ai/control */
  async getControl() {
    return this.game.getAiControl();
  }

  /** GET /api/ai/capabilities */
  async capabilities() {
    return { ok: true, mode: 'local', ...this.game.describeControl() };
  }

  /** GET /api/ai/profile */
  async getProfile() {
    return this.game.getAiProfileInfo();
  }

  /** POST /api/ai/profile */
  async profile(body) {
    const result = this.game.setAiProfile(body);
    this._emit(true);
    return result;
  }

  /** POST /api/ai/command */
  async command(body) {
    const result = this.game.executeAiCommand(body);
    this._emit(true);
    return result;
  }

  /** POST /api/ai/control */
  async control(body) {
    const result = this.game.setAiControl(body);
    this._emit(true);
    return result;
  }

  /** POST /api/game/reset */
  async reset(body = {}) {
    this.game.reset({ mapId: body && body.mapId !== undefined ? body.mapId : undefined });
    this._emit(true);
    return { ok: true, reset: true, mode: 'local', ...this.game.snapshot() };
  }

  /** POST /api/game/pause */
  async pause(body) {
    if (!body || typeof body !== 'object' || !hasOwn(body, 'paused')) {
      throw new ApiError(400, 'INVALID_PAUSED', '请求体需要 paused 字段（true 或 false）');
    }
    const result = this.game.setPaused(body.paused);
    this._emit(true);
    return { ok: true, ...result, tick: this.game.tick, matchId: this.game.matchId };
  }

  /** POST /api/player/input */
  async setInput(body) {
    if (!body || typeof body !== 'object' || !hasOwn(body, 'keys')) {
      throw new ApiError(400, 'INVALID_KEYS', '请求体需要 keys 字段，例如 {"keys":["up","fire"]}');
    }
    const result = this.game.setPlayerInput(body.keys);
    return { ok: true, ...result };
  }

  // ---------------------------------------------------------------------------
  // 存档
  // ---------------------------------------------------------------------------

  /** 导出当前对局（可 JSON 序列化）。 */
  exportSave() {
    return serializeGame(this.game);
  }

  /** 恢复对局；非法存档抛 ApiError(400, 'INVALID_SAVE')，引擎保持原状。 */
  restoreSave(data, options = {}) {
    restoreGame(this.game, data, options);
    this._emit(true);
    return this.game;
  }
}

  __exports.LocalHost = LocalHost;
};

__modules['browser-store.js'] = function (__exports, __require) {
// 本地存储：设置、进度（战绩）与「进行中的一局」。
//
// 原则：
//   - 只依赖注入的 storage（浏览器里是 localStorage），不访问任何网络资源；
//   - storage 不可用（隐私模式、被禁用、配额写满）时自动退回内存兜底，并暴露 available / lastError，
//     让界面能明确告诉玩家「本次进度不会保留」；
//   - 读出来的一律当作不可信数据：逐字段清洗，坏数据丢弃而不是把界面搞崩。

const { DEFAULT_MAP_ID, getMap, mapIds } = __require('maps.js');

const STORE_KEYS = Object.freeze({
  settings: 'tank-arena:v1:settings',
  progress: 'tank-arena:v1:progress',
  match: 'tank-arena:v1:match',
});

/** 旧版本只存了一个音效开关，迁移到 settings 时读取它。 */
const LEGACY_SOUND_KEY = 'tank-arena-sound';

const STORE_VERSION = 1;
const HISTORY_LIMIT = 20;
const CONNECTION_MODES = Object.freeze(['auto', 'online', 'offline']);

const DEFAULT_SETTINGS = Object.freeze({
  sound: true,
  shake: true,
  autosave: true,
  mapId: DEFAULT_MAP_ID,
  connection: 'auto',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const int = (v, fallback = 0, lo = 0, hi = 1e9) => (Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

function defaultProgress() {
  return {
    version: STORE_VERSION,
    totals: { matches: 0, wins: 0, losses: 0, kills: 0, deaths: 0 },
    streak: { current: 0, best: 0 },
    maps: {},
    history: [],
    lastRecordedKey: null,
    updatedAt: null,
  };
}

function probeStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
  const probeKey = 'tank-arena:probe';
  try {
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

class SaveStore {
  /**
   * @param {Storage|null} storage  localStorage 兼容对象；不可用时自动使用内存兜底
   * @param {object} [options]
   * @param {Function} [options.now] 时间源（测试可注入）
   */
  constructor(storage = null, { now = () => Date.now() } = {}) {
    this.storage = storage;
    this.now = now;
    this.available = probeStorage(storage);
    /** 'corrupt' | 'quota' | null —— 最近一次读写异常的类型 */
    this.lastError = null;
    this.memory = new Map();
  }

  // ---------------------------------------------------------------------------
  // 底层读写
  // ---------------------------------------------------------------------------

  /**
   * 读取：本次会话写过的值优先（保证写入失败后仍能读回），
   * 否则读 storage；JSON 损坏时记为 corrupt 并当作没有数据。
   */
  read(key) {
    if (this.memory.has(key)) return this.memory.get(key);
    if (!this.available) return null;
    let raw;
    try {
      raw = this.storage.getItem(key);
    } catch {
      this.lastError = 'corrupt';
      return null;
    }
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw);
    } catch {
      this.lastError = 'corrupt';
      return null;
    }
  }

  /** 写入：先写内存（会话内一致），再写 storage；配额写满时返回 false。 */
  write(key, value) {
    this.memory.set(key, value);
    if (!this.available) return false;
    try {
      this.storage.setItem(key, JSON.stringify(value));
      this.lastError = null;
      return true;
    } catch {
      // 配额写满等：内存兜底保证本次会话仍能继续
      this.lastError = 'quota';
      return false;
    }
  }

  remove(key) {
    if (this.available) {
      try {
        this.storage.removeItem(key);
      } catch {
        // ignore
      }
    }
    this.memory.delete(key);
  }

  /** storage 不可用或最近一次写入失败时，本次会话的改动不会持久化。 */
  get persistent() {
    return this.available && this.lastError !== 'quota';
  }

  // ---------------------------------------------------------------------------
  // 设置
  // ---------------------------------------------------------------------------

  /**
   * 清洗设置：非法字段回退到 base（读取时 base 是默认值，保存时 base 是当前设置，
   * 这样一次错误的写入不会把已有设置冲掉）。
   */
  sanitizeSettings(raw, base = DEFAULT_SETTINGS) {
    const out = { ...base };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    out.sound = bool(raw.sound, out.sound);
    out.shake = bool(raw.shake, out.shake);
    out.autosave = bool(raw.autosave, out.autosave);
    if (typeof raw.mapId === 'string' && mapIds().includes(raw.mapId)) out.mapId = raw.mapId;
    if (CONNECTION_MODES.includes(raw.connection)) out.connection = raw.connection;
    return out;
  }

  loadSettings() {
    const raw = this.read(STORE_KEYS.settings);
    if (raw === null && this.available) {
      // 迁移旧版音效开关
      try {
        if (this.storage.getItem(LEGACY_SOUND_KEY) === 'off') {
          return { ...DEFAULT_SETTINGS, sound: false };
        }
      } catch {
        // ignore
      }
    }
    return this.sanitizeSettings(raw);
  }

  saveSettings(partial = {}) {
    const merged = this.sanitizeSettings(partial, this.loadSettings());
    this.write(STORE_KEYS.settings, merged);
    return merged;
  }

  // ---------------------------------------------------------------------------
  // 进度（战绩）
  // ---------------------------------------------------------------------------

  sanitizeProgress(raw) {
    const out = defaultProgress();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

    const t = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
    out.totals = {
      matches: int(t.matches),
      wins: int(t.wins),
      losses: int(t.losses),
      kills: int(t.kills),
      deaths: int(t.deaths),
    };

    const s = raw.streak && typeof raw.streak === 'object' ? raw.streak : {};
    out.streak = { current: int(s.current), best: int(s.best) };

    if (raw.maps && typeof raw.maps === 'object' && !Array.isArray(raw.maps)) {
      for (const [id, m] of Object.entries(raw.maps)) {
        if (!getMap(id) || !m || typeof m !== 'object') continue;
        out.maps[id] = {
          matches: int(m.matches),
          wins: int(m.wins),
          bestWinMs: isNum(m.bestWinMs) && m.bestWinMs > 0 ? Math.round(m.bestWinMs) : null,
        };
      }
    }

    if (Array.isArray(raw.history)) {
      out.history = raw.history
        .filter((h) => h && typeof h === 'object')
        .slice(0, HISTORY_LIMIT)
        .map((h) => ({
          at: isNum(h.at) ? Math.round(h.at) : 0,
          mapId: typeof h.mapId === 'string' ? h.mapId : 'unknown',
          result: h.result === 'win' ? 'win' : 'lose',
          score: typeof h.score === 'string' && /^\d{1,2}:\d{1,2}$/.test(h.score) ? h.score : '0:0',
          durationMs: isNum(h.durationMs) && h.durationMs >= 0 ? Math.round(h.durationMs) : 0,
          mode: h.mode === 'online' ? 'online' : 'offline',
        }));
    }

    out.lastRecordedKey = typeof raw.lastRecordedKey === 'string' ? raw.lastRecordedKey.slice(0, 64) : null;
    out.updatedAt = isNum(raw.updatedAt) ? Math.round(raw.updatedAt) : null;
    return out;
  }

  loadProgress() {
    return this.sanitizeProgress(this.read(STORE_KEYS.progress));
  }

  /**
   * 记录一场打完的对局。同一场（matchKey 相同）重复调用不会重复计数。
   * @returns {{progress: object, recorded: boolean}}
   */
  recordMatch(entry = {}) {
    const progress = this.loadProgress();
    const matchKey = typeof entry.matchKey === 'string' && entry.matchKey ? entry.matchKey.slice(0, 64) : null;
    if (matchKey && progress.lastRecordedKey === matchKey) return { progress, recorded: false };

    const win = entry.winner === 'player';
    const playerScore = int(entry.playerScore);
    const aiScore = int(entry.aiScore);
    const durationMs = isNum(entry.durationMs) && entry.durationMs >= 0 ? Math.round(entry.durationMs) : 0;
    const mapId = typeof entry.mapId === 'string' && getMap(entry.mapId) ? entry.mapId : null;
    const mode = entry.mode === 'online' ? 'online' : 'offline';

    progress.totals.matches += 1;
    progress.totals.kills += playerScore;
    progress.totals.deaths += aiScore;
    if (win) progress.totals.wins += 1;
    else progress.totals.losses += 1;

    progress.streak.current = win ? progress.streak.current + 1 : 0;
    progress.streak.best = Math.max(progress.streak.best, progress.streak.current);

    if (mapId) {
      const m = progress.maps[mapId] ?? { matches: 0, wins: 0, bestWinMs: null };
      m.matches += 1;
      if (win) {
        m.wins += 1;
        m.bestWinMs = m.bestWinMs === null ? durationMs : Math.min(m.bestWinMs, durationMs);
      }
      progress.maps[mapId] = m;
    }

    progress.history.unshift({
      at: this.now(),
      mapId: mapId ?? 'unknown',
      result: win ? 'win' : 'lose',
      score: `${playerScore}:${aiScore}`,
      durationMs,
      mode,
    });
    progress.history = progress.history.slice(0, HISTORY_LIMIT);

    progress.lastRecordedKey = matchKey;
    progress.updatedAt = this.now();
    this.write(STORE_KEYS.progress, progress);
    return { progress, recorded: true };
  }

  resetProgress() {
    const fresh = defaultProgress();
    this.write(STORE_KEYS.progress, fresh);
    return fresh;
  }

  // ---------------------------------------------------------------------------
  // 进行中的一局
  // ---------------------------------------------------------------------------

  loadMatch() {
    const raw = this.read(STORE_KEYS.match);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.version !== STORE_VERSION) return null;
    if (!raw.save || typeof raw.save !== 'object' || Array.isArray(raw.save)) return null;
    return {
      savedAt: isNum(raw.savedAt) ? Math.round(raw.savedAt) : 0,
      save: raw.save,
      meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : null,
    };
  }

  saveMatch(save, meta = null) {
    if (!save || typeof save !== 'object') return false;
    const cleanMeta =
      meta && typeof meta === 'object'
        ? {
            mapName: typeof meta.mapName === 'string' ? meta.mapName.slice(0, 40) : '',
            score: typeof meta.score === 'string' ? meta.score.slice(0, 16) : '',
          }
        : null;
    return this.write(STORE_KEYS.match, { version: STORE_VERSION, savedAt: this.now(), save, meta: cleanMeta });
  }

  clearMatch() {
    this.remove(STORE_KEYS.match);
  }

  // ---------------------------------------------------------------------------
  // 导入 / 导出（用于备份与迁移）
  // ---------------------------------------------------------------------------

  exportAll() {
    return JSON.stringify(
      {
        app: 'tank-arena',
        version: STORE_VERSION,
        exportedAt: this.now(),
        settings: this.loadSettings(),
        progress: this.loadProgress(),
        match: this.loadMatch(),
      },
      null,
      2,
    );
  }

  /**
   * 导入导出文件。格式不对时整体拒绝，不覆盖现有数据。
   * @returns {{ok: boolean, errors: string[], settings?: object, progress?: object, hasMatch?: boolean}}
   */
  importAll(json) {
    let data;
    try {
      data = typeof json === 'string' ? JSON.parse(json) : json;
    } catch {
      return { ok: false, errors: ['不是合法的 JSON 文件'] };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, errors: ['文件内容不是对象'] };
    }
    if (data.app !== 'tank-arena') {
      return { ok: false, errors: ['这不是像素装甲的存档文件（缺少 app: "tank-arena"）'] };
    }
    if (data.version !== STORE_VERSION) {
      return { ok: false, errors: [`不支持的存档版本：${String(data.version)}`] };
    }

    const settings = this.sanitizeSettings(data.settings);
    const progress = this.sanitizeProgress(data.progress);
    this.write(STORE_KEYS.settings, settings);
    this.write(STORE_KEYS.progress, progress);

    let hasMatch = false;
    if (data.match && typeof data.match === 'object' && data.match.save && typeof data.match.save === 'object') {
      this.write(STORE_KEYS.match, {
        version: STORE_VERSION,
        savedAt: isNum(data.match.savedAt) ? Math.round(data.match.savedAt) : this.now(),
        save: data.match.save,
        meta: data.match.meta && typeof data.match.meta === 'object' ? data.match.meta : null,
      });
      hasMatch = true;
    } else {
      this.remove(STORE_KEYS.match);
    }

    return { ok: true, errors: [], settings, progress, hasMatch };
  }

  /** 清空全部本地数据（设置、进度、对局存档）。 */
  clearAll() {
    this.remove(STORE_KEYS.settings);
    this.remove(STORE_KEYS.progress);
    this.remove(STORE_KEYS.match);
  }
}

  __exports.STORE_KEYS = STORE_KEYS;
  __exports.STORE_VERSION = STORE_VERSION;
  __exports.HISTORY_LIMIT = HISTORY_LIMIT;
  __exports.CONNECTION_MODES = CONNECTION_MODES;
  __exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
  __exports.SaveStore = SaveStore;
};

  var api = {};
  Object.assign(api, __require('constants.js'));
  Object.assign(api, __require('terrain.js'));
  Object.assign(api, __require('maps.js'));
  Object.assign(api, __require('rules.js'));
  Object.assign(api, __require('ai-profiles.js'));
  Object.assign(api, __require('errors.js'));
  Object.assign(api, __require('geometry.js'));
  Object.assign(api, __require('control-schema.js'));
  Object.assign(api, __require('commands.js'));
  Object.assign(api, __require('builtin-ai.js'));
  Object.assign(api, __require('game.js'));
  Object.assign(api, __require('match-store.js'));
  Object.assign(api, __require('local-host.js'));
  Object.assign(api, __require('browser-store.js'));
  var g = typeof window !== 'undefined' ? window : globalThis;
  g.TankArenaEngine = api;
})();
