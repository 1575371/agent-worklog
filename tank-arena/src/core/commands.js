// 对手坦克指令注册表。
//
// 每条指令 = 一份 schema（用于自发现）+ 可选参数校验 + 一个 apply 处理器。
// 内置五条指令都通过同一注册表登记；后续接入新的 AI 控制协议时，
// 调用 game.commands.register(name, {...}) 即可扩展，无需修改 game.js 的分支。

import { ApiError } from './errors.js';
import { COMMAND_SCHEMAS } from './control-schema.js';
import { DIRECTIONS, DIR_VECTORS, TURN_LEFT, TURN_RIGHT } from '../config/constants.js';
import { RULES } from '../config/rules.js';

export class CommandRegistry {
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
export function createCommandRegistry(game) {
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
