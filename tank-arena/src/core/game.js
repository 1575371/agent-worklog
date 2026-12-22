// 服务端权威游戏引擎（与 HTTP 无关，可单独实例化做确定性测试）。
//
// 坐标系：左上角为原点，x 向右，y 向下，单位为逻辑像素（800x600）。
// 固定步长 60Hz；所有时间相关逻辑使用 tick 或固定 dt，外部 AI 的 durationMs 也按模拟时间扣减。

import {
  ARENA,
  BULLET_SIZE,
  DIRECTIONS,
  DIR_VECTORS,
  FIXED_DT,
  SERVICE_NAME,
  SERVICE_VERSION,
  TANK_SIZE,
  TICK_MS,
  TICK_RATE,
} from '../config/constants.js';
import { CONTROL_MODES, RULES, TANK_NAMES } from '../config/rules.js';
import { TERRAIN, isTankBlocked } from '../config/terrain.js';
import { DEFAULT_MAP, getMap, mapIds, spawnRect, tileCenter } from '../config/maps.js';
import { ApiError } from './errors.js';
import { aabbOverlap, rectsOverlap, round2 } from './geometry.js';
import { BuiltinAI } from './builtin-ai.js';
import { createCommandRegistry } from './commands.js';
import {
  DEFAULT_AI_PROFILE_ID,
  getAiProfile,
  normalizeAiProfileId,
  safeAiProfileId,
  listAiProfiles,
} from '../config/ai-profiles.js';
import { describeControlContract } from './control-schema.js';

const TILE = ARENA.tileSize;

export class Game {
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
