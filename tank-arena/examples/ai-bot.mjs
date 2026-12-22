#!/usr/bin/env node
// 外部 AI 自动对战示例（零依赖，Node 18+）
//
// 用法：
//   node examples/ai-bot.mjs                 接管当前对局中的苍蓝坦克并自动对战
//   node examples/ai-bot.mjs --reset         先重开对局，再接管
//   node examples/ai-bot.mjs --max-seconds 30 --url http://127.0.0.1:3000
//
// 只使用公开 HTTP API：GET /api/state、POST /api/ai/control（接管 / 交还）与 POST /api/ai/command。
// 地形：'.' 空地、'G' 草丛可通行；'B' 砖墙 / 'S' 钢墙 / 'W' 水域挡车，其中水域不挡炮弹。
// 策略：BFS 找到能对齐射击的空格 → 在格心用 turn 转向 → 用 move + durationMs 走到下一格 →
//       对齐后朝玩家开火（砖墙会被逐块击穿）。全程不依赖内置 AI 的任何内部状态。
// 按 Ctrl+C 或达到时限时会自动调用 /api/ai/control {"mode":"builtin"} 把控制权交还给内置程序 AI。

const argv = process.argv.slice(2);
const hasFlag = (name) => argv.includes(name);
function getOption(name, fallback) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length && !argv[i + 1].startsWith('--') ? argv[i + 1] : fallback;
}

const BASE = (getOption('--url', process.env.TANK_API_URL || 'http://127.0.0.1:3000')).replace(/\/+$/, '');
const MAX_SECONDS = Math.max(3, Number(getOption('--max-seconds', '45')) || 45);
const DO_RESET = hasFlag('--reset');

const OWNER = 'ai-bot-example';
const DIRS = ['up', 'right', 'down', 'left'];
// 坦克不可通行的地形：砖墙 / 钢墙 / 水域（草丛与空地可通行）
const tankBlocked = (cell) => cell === 'B' || cell === 'S' || cell === 'W';
const ALIGN_TOL = 18;
const MIN_SHOT_DIST = 32.5;
const CENTER_TOL = 3.5;
const TANK_SIZE = 32;

let stopping = false;
process.on('SIGINT', () => {
  if (!stopping) console.log('\n[ai-bot] 收到中断信号，准备交还控制权…');
  stopping = true;
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

async function request(method, path, body) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let res;
  try {
    res = await fetch(BASE + path, opts);
  } catch {
    throw new Error(`无法连接 ${BASE}，请先在项目根目录执行 npm start`);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }
  if (!res.ok || (data && data.ok === false)) {
    const err = data && data.error ? data.error : { code: `HTTP_${res.status}`, message: '请求失败' };
    throw new ApiError(res.status, err.code, err.message);
  }
  return data;
}

const getState = () => request('GET', '/api/state');
const command = (body) => request('POST', '/api/ai/command', { owner: OWNER, ...body });
const control = (mode, extra = {}) => request('POST', '/api/ai/control', { mode, owner: OWNER, ...extra });

// 对局中可能因为阵亡 / 暂停 / 结束导致指令被拒；返回 null 让主循环下一轮重试。
async function tryCommand(body) {
  try {
    return await command(body);
  } catch (err) {
    if (err instanceof ApiError) return null;
    throw err;
  }
}

const centerOf = (tank) => ({ x: tank.x + tank.width / 2, y: tank.y + tank.height / 2 });
const tileOf = (point, arena) => ({
  col: Math.max(0, Math.min(arena.cols - 1, Math.floor(point.x / arena.tileSize))),
  row: Math.max(0, Math.min(arena.rows - 1, Math.floor(point.y / arena.tileSize))),
});
const centerOfTile = (col, row, arena) => ({
  x: col * arena.tileSize + arena.tileSize / 2,
  y: row * arena.tileSize + arena.tileSize / 2,
});
const tileKey = (col, row) => `${col},${row}`;
const manhattan = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
const overlapsPoint = (center, target) =>
  Math.abs(center.x - target.x) < TANK_SIZE && Math.abs(center.y - target.y) < TANK_SIZE;

// ---------------------------------------------------------------------------
// 射击线评估（与内置 AI 思路相同，但完全基于 GET /api/state 返回的 grid / arena）
// ---------------------------------------------------------------------------

function evaluateShot(grid, arena, from, target) {
  const T = arena.tileSize;
  const dx = target.x - from.x;
  const dy = target.y - from.y;

  if (Math.abs(dy) <= ALIGN_TOL && Math.abs(dx) >= MIN_SHOT_DIST) {
    const dir = dx > 0 ? 'right' : 'left';
    const row = Math.floor(from.y / T);
    const c0 = Math.floor(from.x / T);
    const c1 = Math.floor(target.x / T);
    let brick = false;
    let steel = false;
    if (row >= 0 && row < arena.rows) {
      if (dir === 'right') {
        for (let c = c0 + 1; c < c1; c++) {
          const cell = grid[row][c];
          if (cell === 'S') { steel = true; break; }
          if (cell === 'B') brick = true;
        }
      } else {
        for (let c = c0 - 1; c > c1; c--) {
          const cell = grid[row][c];
          if (cell === 'S') { steel = true; break; }
          if (cell === 'B') brick = true;
        }
      }
    }
    return { dir, distance: Math.abs(dx), brick, steel };
  }

  if (Math.abs(dx) <= ALIGN_TOL && Math.abs(dy) >= MIN_SHOT_DIST) {
    const dir = dy > 0 ? 'down' : 'up';
    const col = Math.floor(from.x / T);
    const r0 = Math.floor(from.y / T);
    const r1 = Math.floor(target.y / T);
    let brick = false;
    let steel = false;
    if (col >= 0 && col < arena.cols) {
      if (dir === 'down') {
        for (let r = r0 + 1; r < r1; r++) {
          const cell = grid[r][col];
          if (cell === 'S') { steel = true; break; }
          if (cell === 'B') brick = true;
        }
      } else {
        for (let r = r0 - 1; r > r1; r--) {
          const cell = grid[r][col];
          if (cell === 'S') { steel = true; break; }
          if (cell === 'B') brick = true;
        }
      }
    }
    return { dir, distance: Math.abs(dy), brick, steel };
  }

  return null;
}

// ---------------------------------------------------------------------------
// BFS 规划：优先走到“与玩家同排/同列且中间无钢墙”的空格，其次走到离玩家最近的可达空格
// ---------------------------------------------------------------------------

function planPathInner(state, avoid) {
  const { grid, arena } = state;
  const ac = centerOf(state.tanks.ai);
  const pc = centerOf(state.tanks.player);
  const start = tileOf(ac, arena);
  const playerTile = tileOf(pc, arena);
  const avoidActive = avoid && Date.now() <= avoid.until ? avoid : null;

  const blocked = (c, r) => {
    if (c === start.col && r === start.row) return false;
    if (tankBlocked(grid[r][c])) return true;
    if (c === playerTile.col && r === playerTile.row) return true;
    if (avoidActive && avoidActive.col === c && avoidActive.row === r) return true;
    return overlapsPoint(centerOfTile(c, r, arena), pc);
  };

  const dist = new Map();
  const prev = new Map();
  const sk = tileKey(start.col, start.row);
  dist.set(sk, 0);
  prev.set(sk, null);
  const queue = [start];
  let head = 0;
  while (head < queue.length) {
    const cur = queue[head++];
    const ck = tileKey(cur.col, cur.row);
    const d = dist.get(ck);
    const neighbors = [
      [cur.col, cur.row - 1],
      [cur.col + 1, cur.row],
      [cur.col, cur.row + 1],
      [cur.col - 1, cur.row],
    ];
    for (const [nc, nr] of neighbors) {
      if (nc < 0 || nc >= arena.cols || nr < 0 || nr >= arena.rows) continue;
      const k = tileKey(nc, nr);
      if (dist.has(k)) continue;
      if (blocked(nc, nr)) continue;
      dist.set(k, d + 1);
      prev.set(k, ck);
      queue.push({ col: nc, row: nr });
    }
  }

  let best = null;

  // 候选 1：可对齐射击格
  for (let r = 0; r < arena.rows; r++) {
    for (let c = 0; c < arena.cols; c++) {
      const k = tileKey(c, r);
      if (!dist.has(k)) continue;
      if (c === start.col && r === start.row) continue;
      if (avoidActive && avoidActive.col === c && avoidActive.row === r) continue;
      const center = centerOfTile(c, r, arena);
      if (overlapsPoint(center, pc)) continue;
      const shot = evaluateShot(grid, arena, center, pc);
      if (!shot || shot.steel) continue;
      const score = dist.get(k) * 1000 + manhattan(center, pc);
      if (!best || score < best.score) best = { score, goal: { col: c, row: r } };
    }
  }

  // 候选 2（兜底）：离玩家最近的可达空格
  if (!best) {
    for (let r = 0; r < arena.rows; r++) {
      for (let c = 0; c < arena.cols; c++) {
        const k = tileKey(c, r);
        if (!dist.has(k)) continue;
        if (c === start.col && r === start.row) continue;
        if (avoidActive && avoidActive.col === c && avoidActive.row === r) continue;
        const center = centerOfTile(c, r, arena);
        if (overlapsPoint(center, pc)) continue;
        const score = manhattan(center, pc) * 1000 + dist.get(k);
        if (!best || score < best.score) best = { score, goal: { col: c, row: r } };
      }
    }
  }

  if (!best) return null;

  const nodes = [];
  let k = tileKey(best.goal.col, best.goal.row);
  while (k) {
    const [c, r] = k.split(',').map(Number);
    nodes.push({ col: c, row: r });
    const p = prev.get(k);
    if (p === null || p === undefined) break;
    k = p;
  }
  nodes.reverse();
  if (nodes.length && nodes[0].col === start.col && nodes[0].row === start.row) nodes.shift();
  return nodes.length ? { path: nodes, goal: best.goal } : null;
}

function planPath(state, avoid) {
  const first = planPathInner(state, avoid);
  if (!first && avoid) return planPathInner(state, null);
  return first;
}

// ---------------------------------------------------------------------------
// 指令封装：转向 / 定时移动 / 等待到位
// ---------------------------------------------------------------------------

async function faceDirection(ai, targetDir) {
  let dir = ai.direction;
  let guard = 0;
  while (dir !== targetDir && guard++ < 3) {
    const delta = (DIRS.indexOf(targetDir) - DIRS.indexOf(dir) + 4) % 4;
    const relative = delta === 3 ? 'left' : 'right';
    const res = await tryCommand({ action: 'turn', direction: relative });
    if (!res) return false;
    dir = res.tank.direction;
  }
  return dir === targetDir;
}

async function runTimedMove(state, dir, distancePx) {
  const ai = state.tanks.ai;
  const tickMs = state.rules.tickMs;
  const perTick = (ai.speed * tickMs) / 1000;
  const ticks = Math.max(3, Math.round(distancePx / perTick));
  const minMs = state.rules.externalMoveMinMs;
  const maxMs = state.rules.externalMoveMaxMs;
  const durationMs = Math.min(maxMs, Math.max(minMs, Math.round(ticks * tickMs)));

  const res = await tryCommand({ action: 'move', direction: dir, durationMs });
  if (!res) return null;

  // 等待服务端把定时移动跑完（命令在服务端生效，时间从下一个 tick 开始算）
  await sleep(durationMs + 90);
  for (let i = 0; i < 20; i++) {
    const s = await getState();
    if (s.phase !== 'playing' || !s.tanks.ai.alive) return s;
    if (!s.tanks.ai.moving && s.tanks.ai.moveRemainingMs === 0) return s;
    await sleep(25);
  }
  return getState();
}

// ---------------------------------------------------------------------------
// 主循环
// ---------------------------------------------------------------------------

async function main() {
  console.log(`[ai-bot] 连接 ${BASE}（最长运行 ${MAX_SECONDS}s）`);

  let state = await getState();
  console.log(
    `[ai-bot] 当前对局 #${state.matchId}：phase=${state.phase}，比分 ${state.tanks.player.score}:${state.tanks.ai.score}`,
  );

  if (state.phase !== 'playing') {
    if (!DO_RESET) {
      console.error('[ai-bot] 对局已结束。请加 --reset 重开，例如：node examples/ai-bot.mjs --reset');
      process.exitCode = 1;
      return;
    }
    state = await request('POST', '/api/game/reset', {});
    console.log(`[ai-bot] 已重开对局 #${state.matchId}`);
  }

  let lastEventSeq = Math.max(0, ...state.events.map((e) => e.seq));
  let avoid = null;
  let tookOver = false;
  let endedByMatchOver = false;
  let announcedPaused = false;
  let lastMoveLogAt = 0;
  const startedAt = Date.now();

  const printEvents = (s) => {
    for (const ev of s.events) {
      if (ev.seq <= lastEventSeq) continue;
      lastEventSeq = ev.seq;
      if (['tank_hit', 'tank_destroyed', 'tank_respawn', 'match_over'].includes(ev.type)) {
        console.log(`[ai-bot]   · ${ev.message}（t=${(ev.tick / 60).toFixed(1)}s）`);
      }
    }
  };

  try {
    while (!stopping) {
      const elapsed = (Date.now() - startedAt) / 1000;
      if (elapsed > MAX_SECONDS) {
        console.log(`[ai-bot] 已达到 --max-seconds=${MAX_SECONDS}，结束本次演示。`);
        break;
      }

      state = await getState();
      printEvents(state);

      if (state.phase !== 'playing') {
        endedByMatchOver = true;
        const won = state.winner === 'ai';
        console.log(
          `[ai-bot] 对局结束：${won ? '苍蓝（外部 AI）获胜' : '赤焰（玩家）获胜'}，最终比分 ${state.tanks.player.score} : ${state.tanks.ai.score}`,
        );
        break;
      }

      if (state.paused) {
        if (!announcedPaused) {
          console.log('[ai-bot] 对局暂停中，等待恢复…');
          announcedPaused = true;
        }
        await sleep(200);
        continue;
      }
      announcedPaused = false;

      const ai = state.tanks.ai;
      const player = state.tanks.player;

      if (!ai.alive) {
        await sleep(100);
        continue;
      }

      // 首次进入：显式接管（接管只切换控制权，不会移动坦克）
      if (ai.controlSource !== 'external') {
        try {
          const res = await control('external');
          tookOver = true;
          console.log(
            `[ai-bot] 已通过 /api/ai/control 接管苍蓝坦克（owner=${res.owner}，地图「${state.map.name}」）`,
          );
        } catch (err) {
          if (!(err instanceof ApiError)) throw err;
          console.log(`[ai-bot] 接管失败：${err.message}`);
        }
        continue;
      }
      tookOver = true;

      // 玩家阵亡等待复活期间不浪费炮弹，原地待命
      if (!player.alive) {
        if (ai.moving) await tryCommand({ action: 'stop' });
        await sleep(100);
        continue;
      }

      const ac = centerOf(ai);
      const pc = centerOf(player);

      // 1) 已对齐且中间无钢墙 → 转向并开火（砖墙会被逐块打穿）
      const shot = evaluateShot(state.grid, state.arena, ac, pc);
      if (shot && !shot.steel) {
        if (ai.direction !== shot.dir) {
          if (!(await faceDirection(ai, shot.dir))) await sleep(80);
          continue;
        }
        if (ai.fireCooldownMs > 0) {
          await sleep(Math.min(300, Math.max(30, ai.fireCooldownMs + 20)));
          continue;
        }
        if (ai.moving) {
          await tryCommand({ action: 'stop' });
          continue;
        }
        const res = await tryCommand({ action: 'fire' });
        if (!res) {
          await sleep(80);
          continue;
        }
        if (res.result.fired) {
          console.log(
            `[ai-bot] 开火（朝 ${shot.dir}，距目标 ${Math.round(shot.distance)}px${shot.brick ? '，先击穿砖墙' : ''}）`,
          );
          await sleep(100);
        } else if (res.result.reason === 'cooldown') {
          await sleep(Math.max(40, res.result.retryInMs + 20));
        } else {
          await sleep(100);
        }
        continue;
      }

      // 2) 未对齐：先回到当前格心（误差 ≤ 3.5px 时允许直接沿车道出发）
      const start = tileOf(ac, state.arena);
      const sc = centerOfTile(start.col, start.row, state.arena);
      const ex = ac.x - sc.x;
      const ey = ac.y - sc.y;
      if (Math.abs(ex) > CENTER_TOL || Math.abs(ey) > CENTER_TOL) {
        let dir;
        let dist;
        if (Math.abs(ex) >= Math.abs(ey)) {
          dir = ex > 0 ? 'left' : 'right';
          dist = Math.abs(ex);
        } else {
          dir = ey > 0 ? 'up' : 'down';
          dist = Math.abs(ey);
        }
        if (ai.direction !== dir) {
          if (!(await faceDirection(ai, dir))) await sleep(80);
          continue;
        }
        const after = await runTimedMove(state, dir, dist);
        if (after) printEvents(after);
        continue;
      }

      // 3) BFS 规划：找到最近的可对齐射击格，沿路径走一格
      if (avoid && Date.now() > avoid.until) avoid = null;
      const plan = planPath(state, avoid);
      if (!plan) {
        await sleep(120);
        continue;
      }
      const next = plan.path[0];
      const tc = centerOfTile(next.col, next.row, state.arena);
      const dx = tc.x - ac.x;
      const dy = tc.y - ac.y;
      const dir = Math.abs(dx) >= Math.abs(dy) ? (dx > 0 ? 'right' : 'left') : (dy > 0 ? 'down' : 'up');
      const along = dir === 'left' || dir === 'right' ? Math.abs(dx) : Math.abs(dy);
      const perp = dir === 'left' || dir === 'right' ? Math.abs(dy) : Math.abs(dx);

      if (perp > 5) {
        // 理论上不会发生：偏离车道过大时先回格心，下一轮重新规划
        await sleep(60);
        continue;
      }
      if (along < 2) {
        await sleep(45);
        continue;
      }
      if (ai.direction !== dir) {
        if (!(await faceDirection(ai, dir))) await sleep(80);
        continue;
      }

      const after = await runTimedMove(state, dir, along);
      if (!after) {
        await sleep(80);
        continue;
      }
      printEvents(after);
      if (after.phase !== 'playing') continue;

      const c2 = centerOf(after.tanks.ai);
      const remaining = Math.abs(tc.x - c2.x) + Math.abs(tc.y - c2.y);
      if (remaining > 8) {
        avoid = { col: next.col, row: next.row, until: Date.now() + 1500 };
        console.log(`[ai-bot] 前往 (${next.col},${next.row}) 受阻（剩余 ${remaining.toFixed(1)}px），临时绕行`);
        if (after.tanks.ai.moving) await tryCommand({ action: 'stop' });
      } else if (Date.now() - lastMoveLogAt > 4000) {
        lastMoveLogAt = Date.now();
        const t = tileOf(c2, after.arena);
        console.log(`[ai-bot] 机动中：位于格 (${t.col},${t.row})，沿 ${dir} 前进 → 目标格 (${plan.goal.col},${plan.goal.row})`);
      }
    }
  } finally {
    if (!endedByMatchOver) {
      try {
        const s = await getState();
        // 控制权切换不依赖对局是否暂停 / 苍蓝是否阵亡，只要对局未结束即可交还
        if (s.phase === 'playing' && s.tanks.ai.controlSource === 'external') {
          await control('builtin');
          console.log('[ai-bot] 已把控制权交还给内置程序 AI');
        }
      } catch (err) {
        if (err instanceof ApiError) console.log(`[ai-bot] 未能交还控制权：${err.message}`);
        else console.error(`[ai-bot] 交还控制权失败：${err.message}`);
      }
    }
  }
}

main().catch((err) => {
  console.error(`\n[ai-bot] 运行失败：${err.message}`);
  process.exitCode = 1;
});
