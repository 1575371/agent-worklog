// 配置层：地形语义。核心域与数据访问共用，保证在线/离线判定一致。
//
// tankPassable  ：坦克能否驶入
// bulletPassable：炮弹能否飞越（不可击毁的墙体才会弹开炮弹）
// destructible  ：是否会被炮弹击毁
// conceals      ：是否在视觉上遮挡坦克（仅影响画面，不影响 /api/state 的完整信息）

export const TERRAIN = Object.freeze({
  '.': Object.freeze({ id: '.', name: '空地', tankPassable: true, bulletPassable: true, destructible: false, conceals: false }),
  B: Object.freeze({ id: 'B', name: '砖墙', tankPassable: false, bulletPassable: false, destructible: true, conceals: false }),
  S: Object.freeze({ id: 'S', name: '钢墙', tankPassable: false, bulletPassable: false, destructible: false, conceals: false }),
  W: Object.freeze({ id: 'W', name: '水域', tankPassable: false, bulletPassable: true, destructible: false, conceals: false }),
  G: Object.freeze({ id: 'G', name: '草丛', tankPassable: true, bulletPassable: true, destructible: false, conceals: true }),
});

export const TERRAIN_CODES = Object.freeze(Object.keys(TERRAIN));

/** 坦克不可通行的地形（砖墙 / 钢墙 / 水域）。 */
export function isTankBlocked(cell) {
  return cell === 'B' || cell === 'S' || cell === 'W';
}

/** 炮弹会被挡住的地形（砖墙会被击毁，钢墙会弹开炮弹）。 */
export function isBulletBlocked(cell) {
  return cell === 'B' || cell === 'S';
}
