// 浏览器内游戏宿主：把与 HTTP 服务端完全相同的权威引擎跑在页面里，实现「无网络也能玩」。
//
// 与服务端的关系：
//   - 引擎（Game / BuiltinAI / 存档）同一份代码，只是驱动方式从 node:http 换成 setInterval；
//   - 每个方法对应一个 HTTP 接口，返回结构与状态码语义保持一致（错误仍是 ApiError），
//     因此前端可以用同一套调用代码在「在线 / 离线」之间切换。
//
// 离线模式下没有 HTTP 服务，外部 AI 无法接入——这是联网功能，客户端会明确提示并禁用。

import { Game } from './game.js';
import { ApiError } from './errors.js';
import { TICK_MS } from '../config/constants.js';
import { TERRAIN } from '../config/terrain.js';
import { DEFAULT_MAP_ID, listMaps } from '../config/maps.js';
import { restoreGame, serializeGame } from '../data/match-store.js';

const hasOwn = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);

export class LocalHost {
  /**
   * @param {object} options
   * @param {Game} [options.game]        复用的引擎实例（默认新建）
   * @param {number} [options.checkMs]   主循环检查间隔
   * @param {Function} [options.now]     单调时钟（默认 performance.now）
   * @param {Function} [options.setTimer] / [options.clearTimer] 定时器注入（测试用）
   */
  constructor(options = {}) {
    const {
      game = new Game(),
      checkMs = 8,
      // 注意：必须包一层箭头函数。若直接把 setInterval 存成属性再以 this.setTimer() 调用，
      // 浏览器会因 this 不是 window 而抛 "Illegal invocation"。
      now = () => performance.now(),
      setTimer = (fn, ms) => setInterval(fn, ms),
      clearTimer = (id) => clearInterval(id),
    } = options;

    this.game = game;
    this.checkMs = checkMs;
    this.now = now;
    this.setTimer = setTimer;
    this.clearTimer = clearTimer;
    this.listeners = new Set();
    this.timer = null;
    this.last = 0;
    this.acc = 0;
    this.lastKey = '';
  }

  get kind() {
    return 'local';
  }

  // ---------------------------------------------------------------------------
  // 主循环（与服务端 startGameLoop 相同的固定步长 + 追赶策略）
  // ---------------------------------------------------------------------------

  start() {
    if (this.timer !== null) return this;
    this.last = this.now();
    this.acc = 0;
    this.timer = this.setTimer(() => this._pump(), this.checkMs);
    this._emit(true);
    return this;
  }

  stop() {
    if (this.timer === null) return this;
    this.clearTimer(this.timer);
    this.timer = null;
    return this;
  }

  get running() {
    return this.timer !== null;
  }

  _pump() {
    const now = this.now();
    this.acc += Math.min(Math.max(0, now - this.last), 250);
    this.last = now;
    let steps = 0;
    while (this.acc >= TICK_MS && steps < 6) {
      if (!this.game.step()) {
        this.acc = 0;
        break;
      }
      steps += 1;
      this.acc -= TICK_MS;
    }
    if (steps >= 6) this.acc = 0;
    this._emit(false);
  }

  stateKey() {
    const ai = this.game.tanks.ai;
    return [
      this.game.matchId,
      this.game.tick,
      this.game.paused ? 1 : 0,
      this.game.phase,
      this.game.mapId,
      ai.commandSeq,
      ai.controlSource,
      ai.controlOwner ?? '-',
      this.game.eventSeq,
    ].join(':');
  }

  _emit(force) {
    const key = this.stateKey();
    if (!force && key === this.lastKey) return;
    this.lastKey = key;
    const frame = { ok: true, mode: 'local', ...this.game.snapshot() };
    for (const fn of this.listeners) {
      try {
        fn(frame);
      } catch {
        // 订阅者异常不影响引擎
      }
    }
  }

  /** 订阅状态帧（每个模拟 tick 至多一帧）。返回取消订阅函数。 */
  subscribe(fn) {
    if (typeof fn !== 'function') throw new TypeError('subscribe 需要函数');
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---------------------------------------------------------------------------
  // 与 HTTP 接口一一对应的方法
  // ---------------------------------------------------------------------------

  /** GET /api/state */
  async getState() {
    return { ok: true, mode: 'local', ...this.game.snapshot() };
  }

  /** GET /api/maps */
  async getMaps() {
    return {
      ok: true,
      defaultMapId: DEFAULT_MAP_ID,
      currentMapId: this.game.mapId,
      terrain: Object.values(TERRAIN).map((t) => ({ ...t })),
      maps: listMaps(),
    };
  }

  /** GET /api/ai/control */
  async getControl() {
    return this.game.getAiControl();
  }

  /** GET /api/ai/capabilities */
  async capabilities() {
    return { ok: true, mode: 'local', ...this.game.describeControl() };
  }

  /** GET /api/ai/profile */
  async getProfile() {
    return this.game.getAiProfileInfo();
  }

  /** POST /api/ai/profile */
  async profile(body) {
    const result = this.game.setAiProfile(body);
    this._emit(true);
    return result;
  }

  /** POST /api/ai/command */
  async command(body) {
    const result = this.game.executeAiCommand(body);
    this._emit(true);
    return result;
  }

  /** POST /api/ai/control */
  async control(body) {
    const result = this.game.setAiControl(body);
    this._emit(true);
    return result;
  }

  /** POST /api/game/reset */
  async reset(body = {}) {
    this.game.reset({ mapId: body && body.mapId !== undefined ? body.mapId : undefined });
    this._emit(true);
    return { ok: true, reset: true, mode: 'local', ...this.game.snapshot() };
  }

  /** POST /api/game/pause */
  async pause(body) {
    if (!body || typeof body !== 'object' || !hasOwn(body, 'paused')) {
      throw new ApiError(400, 'INVALID_PAUSED', '请求体需要 paused 字段（true 或 false）');
    }
    const result = this.game.setPaused(body.paused);
    this._emit(true);
    return { ok: true, ...result, tick: this.game.tick, matchId: this.game.matchId };
  }

  /** POST /api/player/input */
  async setInput(body) {
    if (!body || typeof body !== 'object' || !hasOwn(body, 'keys')) {
      throw new ApiError(400, 'INVALID_KEYS', '请求体需要 keys 字段，例如 {"keys":["up","fire"]}');
    }
    const result = this.game.setPlayerInput(body.keys);
    return { ok: true, ...result };
  }

  // ---------------------------------------------------------------------------
  // 存档
  // ---------------------------------------------------------------------------

  /** 导出当前对局（可 JSON 序列化）。 */
  exportSave() {
    return serializeGame(this.game);
  }

  /** 恢复对局；非法存档抛 ApiError(400, 'INVALID_SAVE')，引擎保持原状。 */
  restoreSave(data, options = {}) {
    restoreGame(this.game, data, options);
    this._emit(true);
    return this.game;
  }
}
