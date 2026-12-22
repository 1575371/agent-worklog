// 配置层：对局规则参数与控制契约常量。参数外置，改数值无需动引擎代码。

export const TANK_NAMES = Object.freeze({ player: '赤焰', ai: '苍蓝' });

export const RULES = Object.freeze({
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

export const AI_COMMANDS = Object.freeze(['move', 'stop', 'turn', 'fire', 'auto']);

export const CONTROL_MODES = Object.freeze(['external', 'builtin']);
