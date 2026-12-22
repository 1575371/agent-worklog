#!/usr/bin/env node
// 外部 AI 指令演示（零依赖，Node 18+）
// 用法：
//   1) 先在项目根目录启动游戏：npm start
//   2) 另开终端运行：node examples/demo-commands.mjs
// 可用环境变量 TANK_API_URL 指向其他地址（默认 http://127.0.0.1:3000）。
//
// 默认对手是内置程序 AI；本脚本先用 POST /api/ai/control 显式接管，
// 再演示 move / stop / turn / fire，最后把控制权交还给程序 AI。

const BASE = (process.env.TANK_API_URL || 'http://127.0.0.1:3000').replace(/\/+$/, '');
const OWNER = 'demo-commands';
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
    const e = new Error(`${err.code}: ${err.message}`);
    e.code = err.code;
    throw e;
  }
  return data;
}

const cmd = (action, extra = {}) => request('POST', '/api/ai/command', { action, owner: OWNER, ...extra });
const control = (mode, extra = {}) => request('POST', '/api/ai/control', { mode, owner: OWNER, ...extra });
const getState = () => request('GET', '/api/state');
const tankLine = (t) =>
  `x=${t.x.toFixed(1)} y=${t.y.toFixed(1)} 朝向=${t.direction} moving=${t.moving} blocked=${t.blocked}`;

function section(title) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(4, 56 - title.length))}`);
}

async function main() {
  console.log(`[demo] 目标服务：${BASE}`);

  section('0. 地图与默认对手 GET /api/maps · GET /api/ai/control');
  const maps = await request('GET', '/api/maps');
  console.log(`默认地图：${maps.defaultMapId}；可选：${maps.maps.map((m) => `${m.id}（${m.name}）`).join(' / ')}`);
  console.log(`地形：${maps.terrain.map((t) => `${t.id}=${t.name}`).join('，')}`);
  const initialControl = await request('GET', '/api/ai/control');
  console.log(`当前控制权：mode=${initialControl.mode} owner=${initialControl.owner}`);

  section('1. 查询状态 GET /api/state');
  let state = await getState();
  if (state.phase !== 'playing') {
    console.log(`[demo] 对局已结束（phase=${state.phase}），先调用 POST /api/game/reset 重开`);
    state = await request('POST', '/api/game/reset', {});
  }
  console.log(
    `matchId=${state.matchId} tick=${state.tick} phase=${state.phase} 地图=${state.map.name} 比分=${state.tanks.player.score}:${state.tanks.ai.score}`,
  );
  console.log(`苍蓝控制权：${state.tanks.ai.controlSource}（builtin=内置程序 AI，external=外部 AI）`);
  console.log(`苍蓝初始状态：${tankLine(state.tanks.ai)}`);

  section('2. 显式接管 POST /api/ai/control {"mode":"external"}');
  const taken = await control('external');
  console.log(`mode=${taken.mode} owner=${taken.owner} changed=${taken.changed} builtinState=${taken.builtinState}`);
  if (taken.mode !== 'external') throw new Error('接管失败');
  state = await getState();
  console.log(`接管后：${tankLine(state.tanks.ai)}（内置程序 AI 已挂起，等待指令）`);
  const baseDirection = state.tanks.ai.direction;

  section('3. turn left / turn right —— 原地旋转 90°');
  const left = await cmd('turn', { direction: 'left' });
  console.log(`turn left : ${left.result.from} → ${left.result.to}（tank.direction=${left.tank.direction}）`);
  if (left.result.to !== left.tank.direction) throw new Error('turn left 语义校验失败');
  const right = await cmd('turn', { direction: 'right' });
  console.log(`turn right: ${right.result.from} → ${right.result.to}（tank.direction=${right.tank.direction}）`);
  if (right.tank.direction !== baseDirection) throw new Error('turn left + right 应回到原朝向');
  section('4. move + durationMs —— 定时移动 600ms');
  const beforeMove = await getState();
  const x0 = beforeMove.tanks.ai.x;
  const move = await cmd('move', { direction: 'left', durationMs: 600 });
  console.log(`已接受：${JSON.stringify(move.result)}，tank.moving=${move.tank.moving}`);
  await sleep(850);
  state = await getState();
  const dx = x0 - state.tanks.ai.x;
  console.log(`移动后：${tankLine(state.tanks.ai)}，位移=${dx.toFixed(1)}px（预期约 ${(112 * 0.6).toFixed(1)}px）`);
  if (state.tanks.ai.moving) throw new Error('定时移动应在 600ms 后自动停止');
  if (dx <= 0) throw new Error('苍蓝坦克没有向左移动（可能被障碍物挡住）');

  section('5. move（持续）+ stop —— 持续移动直到 stop');
  const up = await cmd('move', { direction: 'up' });
  console.log(`持续移动：${JSON.stringify(up.result)}`);
  await sleep(260);
  const stop2 = await cmd('stop');
  console.log(`stop 后：${tankLine(stop2.tank)}（保持朝向 ${stop2.result.direction}）`);

  section('6. fire —— 开火与冷却');
  const fire1 = await cmd('fire');
  console.log(`第一次 fire：${JSON.stringify(fire1.result)}`);
  const fire2 = await cmd('fire');
  console.log(`立即再次 fire：${JSON.stringify(fire2.result)}（HTTP 仍为 200，accepted=true，但 fired=false）`);

  section('7. 交还控制权 POST /api/ai/control {"mode":"builtin"}');
  const released = await control('builtin');
  console.log(`mode=${released.mode} owner=${released.owner} changed=${released.changed} builtinState=${released.builtinState}`);
  if (released.mode !== 'builtin') throw new Error('交还失败');
  await sleep(400);
  state = await getState();
  console.log(`苍蓝恢复托管后：${tankLine(state.tanks.ai)}，builtinState=${state.tanks.ai.builtinState}`);

  console.log(
    '\n[demo] 完成：已演示 /api/maps、/api/ai/control（接管 / 交还）与 move / stop / turn / fire 全部指令。',
  );
}

main().catch((err) => {
  console.error(`\n[demo] 失败：${err.message}`);
  process.exitCode = 1;
});
