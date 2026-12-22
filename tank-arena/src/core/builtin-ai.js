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

import { ARENA, TANK_SIZE, TICK_MS } from '../config/constants.js';
import { isTankBlocked } from '../config/terrain.js';
import { tileCenter } from '../config/maps.js';
import { rectsOverlap, rectHitsSolid } from './geometry.js';
import { DEFAULT_AI_PROFILE_ID, getAiProfile } from '../config/ai-profiles.js';

const { cols: COLS, rows: ROWS, tileSize: TILE } = ARENA;
const HALF = TANK_SIZE / 2;

const MIN_SHOT_DIST = TANK_SIZE - 0.5; // 两车贴合（中心距 32px）时也允许开火
const SNAP_TOL = 3; // 到达格心的判定阈值（px）

// 巡逻点在每张地图中单独定义（均为坦克可通行且连通的格子），在玩家复活等待期使用。

function tileKey(col, row) {
  return `${col},${row}`;
}

export class BuiltinAI {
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
