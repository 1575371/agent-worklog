// 配置层：全局通用常量（服务标识、时钟、方向、竞技场尺寸）。
// 所有影响玩法与外部接口契约的常量集中在这里；数值不做“可能有用到”的扩展。

export const SERVICE_NAME = 'tank-arena';
export const SERVICE_VERSION = '1.3.0';

export const TICK_RATE = 60;
export const FIXED_DT = 1 / TICK_RATE;
export const TICK_MS = 1000 / TICK_RATE;

export const DIRECTIONS = Object.freeze(['up', 'right', 'down', 'left']);

export const DIR_VECTORS = Object.freeze({
  up: Object.freeze({ x: 0, y: -1 }),
  right: Object.freeze({ x: 1, y: 0 }),
  down: Object.freeze({ x: 0, y: 1 }),
  left: Object.freeze({ x: -1, y: 0 }),
});

// 左转 / 右转均为原地 90°。
export const TURN_LEFT = Object.freeze({ up: 'left', left: 'down', down: 'right', right: 'up' });
export const TURN_RIGHT = Object.freeze({ up: 'right', right: 'down', down: 'left', left: 'up' });

export const ARENA = Object.freeze({
  width: 800,
  height: 600,
  tileSize: 40,
  cols: 20,
  rows: 15,
});

export const TANK_SIZE = 32;
export const BULLET_SIZE = 8;
