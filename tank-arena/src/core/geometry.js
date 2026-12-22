// 纯几何辅助：引擎与内置 AI 共用，避免碰撞逻辑分叉。

import { isTankBlocked } from '../config/terrain.js';

export function aabbOverlap(a, b) {
  return (
    a.x < b.x + b.width &&
    a.x + a.width > b.x &&
    a.y < b.y + b.height &&
    a.y + a.height > b.y
  );
}

export function rectsOverlap(ax, ay, aw, ah, bx, by, bw, bh) {
  return ax < bx + bw && ax + aw > bx && ay < by + bh && ay + ah > by;
}

/** 矩形是否压到坦克不可通行的地形（砖墙 / 钢墙 / 水域）。 */
export function rectHitsSolid(grid, x, y, width, height, tileSize) {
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

export function round2(value) {
  return Math.round(value * 100) / 100;
}
