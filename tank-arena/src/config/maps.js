// 配置层：地图定义与静态校验。
// 约定：20 列 × 15 行；左右镜像对称；出生点格必须是坦克可通行地形。
// patrolPoints 是内置 AI 在玩家阵亡等待复活时的巡逻目标（苍蓝一侧）。

import { ARENA, TANK_SIZE } from './constants.js';
import { TERRAIN, isTankBlocked } from './terrain.js';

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

export const DEFAULT_MAP_ID = 'fortress';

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

export const MAPS = Object.freeze(RAW_MAPS.map(freezeMap));

const MAP_BY_ID = new Map(MAPS.map((m) => [m.id, m]));

export const DEFAULT_MAP = MAP_BY_ID.get(DEFAULT_MAP_ID);

/** 向后兼容：默认地图模板。 */
export const MAP_TEMPLATE = DEFAULT_MAP.template;
export const SPAWNS = DEFAULT_MAP.spawns;

/** 地图静态校验，返回问题列表（空数组表示合法）。 */
export function validateMap(map) {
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

export function listMaps() {
  return MAPS.map((m) => ({
    id: m.id,
    name: m.name,
    description: m.description,
    cols: ARENA.cols,
    rows: ARENA.rows,
  }));
}

/** 取地图；未知 id 返回 null。 */
export function getMap(id) {
  if (typeof id !== 'string') return null;
  return MAP_BY_ID.get(id) ?? null;
}

export function mapIds() {
  return MAPS.map((m) => m.id);
}

export function spawnRect(tankId, map = DEFAULT_MAP) {
  const spawn = map.spawns[tankId];
  if (!spawn) throw new Error(`Unknown tank id: ${tankId}`);
  return {
    x: spawn.col * ARENA.tileSize + ARENA.tileSize / 2 - TANK_SIZE / 2,
    y: spawn.row * ARENA.tileSize + ARENA.tileSize / 2 - TANK_SIZE / 2,
  };
}

export function tileCenter(col, row) {
  return {
    x: col * ARENA.tileSize + ARENA.tileSize / 2,
    y: row * ARENA.tileSize + ARENA.tileSize / 2,
  };
}
