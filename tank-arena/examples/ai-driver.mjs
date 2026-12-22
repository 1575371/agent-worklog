// 可插拔 AI 驱动示例：把任意决策逻辑接到「苍蓝」坦克的公开控制 API 上。
//
// 运行（先 npm start，另开终端）：
//   node examples/ai-driver.mjs --driver=local --duration=20000
//   node examples/ai-driver.mjs --driver=deepseek --duration=20000   # 需服务端配置 DeepSeek Key
//
// 设计要点：
//   - 控制器只依赖公开 HTTP 接口，与游戏引擎零耦合，可换成任意语言实现；
//   - 默认 local 策略只在「本机游戏服务」与决策代码之间通信，不依赖任何外部 AI 服务；
//   - deepseek 策略经服务端 /api/ai/chat 间接调用模型，未配置或调用失败时自动降级为 local 并提示；
//   - 指令表从 /api/ai/capabilities 动态读取，不硬编码；新增指令后策略和校验会自动适配。

import { pathToFileURL } from 'node:url';

const DEFAULT_BASE_URL = 'http://127.0.0.1:3000';
const DEFAULT_OWNER = 'ai-driver';
const DIRECTIONS = ['up', 'right', 'down', 'left'];
const TILE = 40;

function parseArgs(argv) {
  const args = { base: DEFAULT_BASE_URL, driver: 'local', duration: 15000, interval: 120, owner: DEFAULT_OWNER, profile: null };
  for (const arg of argv) {
    const [key, value] = arg.replace(/^--/, '').split('=');
    if (key === 'base') args.base = value;
    else if (key === 'driver') args.driver = value;
    else if (key === 'duration') args.duration = Number(value);
    else if (key === 'interval') args.interval = Number(value);
    else if (key === 'owner') args.owner = value;
    else if (key === 'profile') args.profile = value;
    else if (key === 'help' || key === 'h') {
      console.log('用法: node examples/ai-driver.mjs [--base=http://127.0.0.1:3000] [--driver=local|deepseek] [--duration=15000] [--interval=120] [--owner=ai-driver] [--profile=balanced|aggressive|cautious]');
      process.exit(0);
    }
  }
  if (!['local', 'deepseek'].includes(args.driver)) throw new Error(`未知 driver：${args.driver}（可选 local / deepseek）`);
  if (!Number.isFinite(args.duration) || args.duration < 0) throw new Error('duration 必须是非负毫秒数');
  if (!Number.isFinite(args.interval) || args.interval < 40) throw new Error('interval 至少 40ms');
  return args;
}

/** 公开 HTTP API 的薄封装；仅用 Node 18+ 内置 fetch。 */
export class ControlClient {
  constructor({ baseUrl = DEFAULT_BASE_URL, owner = DEFAULT_OWNER, fetchImpl = fetch } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.owner = owner;
    this.fetchImpl = fetchImpl;
    this.contract = null;
  }

  async request(method, path, body) {
    const init = { method, headers: { Accept: 'application/json' } };
    if (body !== undefined) {
      init.method = 'POST';
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const res = await this.fetchImpl(`${this.baseUrl}${path}`, init);
    let data = null;
    try {
      data = await res.json();
    } catch {
      throw new Error(`${path} 返回了非 JSON 响应（HTTP ${res.status}）`);
    }
    if (!res.ok || data.ok === false) {
      const err = data?.error ?? {};
      const error = new Error(err.message || `${path} 调用失败（HTTP ${res.status}）`);
      error.code = err.code ?? null;
      error.status = res.status;
      error.details = err.details ?? null;
      throw error;
    }
    return data;
  }

  async capabilities() {
    this.contract = await this.request('GET', '/api/ai/capabilities');
    return this.contract;
  }

  state() {
    return this.request('GET', '/api/state');
  }

  control(mode) {
    return this.request('POST', '/api/ai/control', { mode, owner: this.owner, force: true });
  }

  command(action, params = {}) {
    return this.request('POST', '/api/ai/command', { action, ...params, owner: this.owner, force: true });
  }

  setProfile(profileId) {
    return this.request('POST', '/api/ai/profile', { profileId });
  }

  chat(messages) {
    return this.request('POST', '/api/ai/chat', { messages, maxTokens: 256, temperature: 0 });
  }
}

/** 根据 capabilities 校验模型给出的指令，拒绝未知 action / 越界参数。 */
export function validateCommands(rawCommands, contract) {
  const schemas = contract?.commands ?? {};
  if (!Array.isArray(rawCommands) || rawCommands.length === 0 || rawCommands.length > 4) {
    throw new Error('模型应答需要 commands 数组（1–4 条）');
  }
  return rawCommands.map((cmd, i) => {
    if (!cmd || typeof cmd !== 'object' || Array.isArray(cmd)) throw new Error(`commands[${i}] 必须是对象`);
    const schema = schemas[cmd.action];
    if (!schema) throw new Error(`commands[${i}].action 未知：${String(cmd.action)}`);
    const out = { action: cmd.action };
    for (const [name, def] of Object.entries(schema.params ?? {})) {
      const value = cmd[name];
      if (value === undefined || value === null) {
        if (def.required) throw new Error(`commands[${i}] 缺少 ${name}`);
        continue;
      }
      if (def.type === 'enum') {
        if (!def.values.includes(value)) throw new Error(`commands[${i}].${name} 必须是 ${def.values.join('/')}`);
      } else if (def.type === 'integer') {
        if (!Number.isInteger(value) || value < def.min || value > def.max) {
          throw new Error(`commands[${i}].${name} 需在 ${def.min}–${def.max} 之间`);
        }
      }
      out[name] = value;
    }
    return out;
  });
}

/** 本地启发式策略：只读 /api/state，只写本机游戏服务；不调用任何外部 AI。 */
export class LocalPolicy {
  constructor() {
    this.lastDecisionTick = -1;
    this.facingPending = false;
  }

  decide(snap) {
    const ai = snap.tanks.ai;
    const player = snap.tanks.player;
    if (!ai.alive || !player.alive || snap.phase !== 'playing' || snap.paused) return [];
    // 决策节流：约每 150ms 一次，避免刷屏式请求。
    if (this.lastDecisionTick >= 0 && snap.tick - this.lastDecisionTick < 9) return [];
    this.lastDecisionTick = snap.tick;

    const dx = player.centerX - ai.centerX;
    const dy = player.centerY - ai.centerY;
    const alignedX = Math.abs(dy) <= 18 && Math.abs(dx) > 32;
    const alignedY = Math.abs(dx) <= 18 && Math.abs(dy) > 32;

    if (alignedX || alignedY) {
      const want = alignedX ? (dx > 0 ? 'right' : 'left') : dy > 0 ? 'down' : 'up';
      if (ai.direction !== want || !this.facingPending) {
        this.facingPending = true;
        // move 的 durationMs 会先设定朝向再短暂前进，随后立即开火。
        return [{ action: 'move', direction: want, durationMs: 50 }, { action: 'fire' }];
      }
      this.facingPending = false;
      return [{ action: 'fire' }];
    }

    // 未对齐：优先沿位移较大的轴靠近；被挡住时换另一轴。
    const primary = Math.abs(dx) >= Math.abs(dy)
      ? dx > 0 ? 'right' : 'left'
      : dy > 0 ? 'down' : 'up'
    const direction = ai.blocked && primary.length === 1
      ? (primary === 'left' || primary === 'right' ? (dy > 0 ? 'down' : 'up') : (dx > 0 ? 'right' : 'left'))
      : primary;
    const safe = DIRECTIONS.includes(direction) ? direction : 'right';
    return [{ action: 'move', direction: safe, durationMs: 220 }];
  }
}

/** 可选 DeepSeek 策略：经 /api/ai/chat 让模型产出指令；失败自动回退本地策略。 */
export class DeepSeekPolicy {
  constructor(client, fallback = new LocalPolicy()) {
    this.client = client;
    this.fallback = fallback;
    this.degraded = false;
    this.degradeReason = null;
    this.lastDecisionTick = -1;
  }

  async decide(snap, contract) {
    if (this.degraded) return this.fallback.decide(snap);
    if (this.lastDecisionTick >= 0 && snap.tick - this.lastDecisionTick < 18) return [];
    this.lastDecisionTick = snap.tick;

    const grid = snap.grid.map((row) => row.replace(/[.]|G/g, '·')).slice(4, 11);
    const brief = {
      tick: snap.tick,
      map: snap.map.id,
      you: { x: Math.round(snap.tanks.ai.centerX / TILE), y: Math.round(snap.tanks.ai.centerY / TILE), hp: snap.tanks.ai.hp, alive: snap.tanks.ai.alive, direction: snap.tanks.ai.direction },
      target: { x: Math.round(snap.tanks.player.centerX / TILE), y: Math.round(snap.tanks.player.centerY / TILE), hp: snap.tanks.player.hp, alive: snap.tanks.player.alive },
      grid: grid,
    };
    const messages = [
      {
        role: 'system',
        content:
          '你在控制一款 20×15 网格的双坦对战游戏。坐标是格号（x 向右，y 向下）。' +
          '只输出一个 JSON 对象：{"commands":[{"action":"move","direction":"left","durationMs":200}]}。' +
          '可用 action 与参数：' + JSON.stringify(contract.commands) + '。' +
          '不要输出任何解释文字、Markdown 或命令以外的内容。',
      },
      { role: 'user', content: JSON.stringify(brief) },
    ];

    try {
      const reply = await this.client.chat(messages);
      const text = typeof reply.reply === 'string' ? reply.reply : '';
      const match = text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('模型应答中没有 JSON 对象');
      const parsed = JSON.parse(match[0]);
      return validateCommands(parsed.commands, contract);
    } catch (err) {
      this.degraded = true;
      this.degradeReason = err.code === 'AI_NOT_CONFIGURED'
        ? '服务端未配置 DeepSeek Key，已自动降级为本地策略'
        : `AI 调用失败（${err.code ?? err.message}），已自动降级为本地策略`;
      return this.fallback.decide(snap);
    }
  }
}

/** 驱动循环：接管 → 读状态 → 决策 → 下发指令 → 交还。 */
export class AiDriver {
  constructor(client, policy, { owner = DEFAULT_OWNER, intervalMs = 120, onStatus = () => {} } = {}) {
    this.client = client;
    this.policy = policy;
    this.owner = owner;
    this.intervalMs = intervalMs;
    this.onStatus = onStatus;
    this.running = false;
    this.failures = 0;
    this.contract = null;
  }

  async start() {
    this.contract = await this.client.capabilities();
    if (!this.contract.modes.some((m) => m.id === 'external')) throw new Error('服务端未开放 external 控制模式');
    const info = await this.client.control('external');
    this.running = true;
    this.onStatus({ kind: 'takeover', owner: this.owner, tick: info.tick });
    return this;
  }

  async tickOnce() {
    const snap = await this.client.state();
    if (snap.phase !== 'playing') {
      this.onStatus({ kind: 'gameover', winner: snap.winner });
      this.running = false;
      return;
    }
    const commands = await this.policy.decide(snap, this.contract);
    for (const cmd of commands) {
      await this.client.command(cmd.action, cmd);
      this.failures = 0;
    }
  }

  async run(durationMs) {
    const deadline = Date.now() + durationMs;
    while (this.running && Date.now() < deadline) {
      try {
        await this.tickOnce();
      } catch (err) {
        this.failures += 1;
        this.onStatus({ kind: 'error', code: err.code ?? null, message: err.message, failures: this.failures });
        // 连续失败说明连接或服务不可用：交还内置 AI，避免坦克僵在原地。
        if (this.failures >= 3) {
          this.running = false;
          await this.client.control('builtin').catch(() => {});
          this.onStatus({ kind: 'fallback', reason: '连续 3 次调用失败，控制权已交还内置程序 AI' });
          return;
        }
      }
      await new Promise((resolve) => setTimeout(resolve, this.intervalMs));
    }
    await this.release();
  }

  async release() {
    if (!this.running) return;
    this.running = false;
    const info = await this.client.control('builtin').catch(() => null);
    this.onStatus({ kind: 'release', tick: info?.tick ?? null });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const client = new ControlClient({ baseUrl: args.base, owner: args.owner });
  const onStatus = (s) => {
    if (s.kind === 'error' && s.failures < 3) return; // 偶发抖动不刷屏
    console.log(`[ai-driver] ${s.kind}: ${s.message ?? s.reason ?? JSON.stringify(s)}`);
  };

  console.log(`[ai-driver] 连接 ${args.base} · 策略 ${args.driver} · 运行 ${args.duration}ms`);
  if (args.profile) {
    const p = await client.setProfile(args.profile);
    console.log(`[ai-driver] 内置预设已设为 ${p.name}（驱动结束后交还时生效）`);
  }

  const policy = args.driver === 'deepseek' ? new DeepSeekPolicy(client) : new LocalPolicy();
  const driver = new AiDriver(client, policy, { owner: args.owner, intervalMs: args.interval, onStatus });
  await driver.start();
  await driver.run(args.duration);

  if (policy instanceof DeepSeekPolicy && policy.degraded) {
    console.log(`[ai-driver] 提示：${policy.degradeReason}`);
  }
  console.log('[ai-driver] 结束，控制权已交还内置程序 AI。');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(`[ai-driver] 启动失败：${err.message}`);
    process.exitCode = 1;
  });
}
