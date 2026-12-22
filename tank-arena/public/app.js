/* ==========================================================================
   像素装甲 · PIXEL ARMOR — 客户端
   - 在线：SSE (/api/stream) 接收服务端权威快照，键盘输入经 /api/player/input 上报
   - 离线：浏览器内置引擎（TankArenaEngine）本地运行同一套规则，不依赖任何网络
   - 启动时探测本地服务，失败或断线自动降级为离线模式并明确提示
   - 设置、战绩与「进行中的一局」保存在本机 localStorage，可导出 / 导入
   ========================================================================== */

const W = 800;
const H = 600;
const TILE = 40;
const COLS = 20;
const ROWS = 15;
const TANK_SIZE = 32;
const DPR = 2;

const DIR_VEC = {
  up: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  down: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
const DIR_ARROW = { up: '↑', right: '→', down: '↓', left: '←' };
const DIR_LABEL = { up: '上', right: '右', down: '下', left: '左' };
const ANGLE = { up: 0, right: Math.PI / 2, down: Math.PI, left: -Math.PI / 2 };
const AI_STATE_LABEL = { patrol: '巡逻', chase: '追击', attack: '攻击' };

const PAL = {
  player: { body: '#ff6a3d', light: '#ffc07a', dark: '#9c3218', glow: 'rgba(255,106,61,0.7)' },
  ai: { body: '#35c9ec', light: '#a8f1ff', dark: '#126a85', glow: 'rgba(53,201,236,0.7)' },
};

const BULLET_PAL = {
  player: {
    core: '#fff3c4',
    trail: 'rgba(255,207,92,0.85)',
    trailFade: 'rgba(255,207,92,0)',
    glowStrong: 'rgba(255,228,156,0.9)',
    glowSoft: 'rgba(255,181,46,0.32)',
  },
  ai: {
    core: '#e2fdff',
    trail: 'rgba(110,233,255,0.85)',
    trailFade: 'rgba(110,233,255,0)',
    glowStrong: 'rgba(196,248,255,0.9)',
    glowSoft: 'rgba(53,201,236,0.3)',
  },
};

const DEFAULT_FEEDBACK = '默认对手是内置程序 AI；点击「外部 AI 接管」后再下发指令。';
const OFFLINE_FEEDBACK = '离线模式：外部 AI 接口需要本地服务，当前不可用；苍蓝由内置程序 AI 托管。';
const CONSOLE_OWNER = 'web-console';

// ---------------------------------------------------------------------------
// DOM 引用
// ---------------------------------------------------------------------------

const $ = (id) => document.getElementById(id);

const canvas = $('game-canvas');
const ctx = canvas.getContext('2d');
const loadingOverlay = $('loading-overlay');
const loadingTitle = $('loading-title');
const loadingSub = $('loading-sub');
const pauseOverlay = $('pause-overlay');
const gameoverOverlay = $('gameover-overlay');
const gameoverKicker = $('gameover-kicker');
const gameoverTitle = $('gameover-title');
const gameoverSub = $('gameover-sub');
const flashEl = $('flash');
const connPill = $('conn-pill');
const connText = $('conn-text');
const roundLabel = $('round-label');
const topScorePlayer = $('top-score-player');
const topScoreAi = $('top-score-ai');
const playerHpEl = $('player-hp');
const aiHpEl = $('ai-hp');
const playerStatusEl = $('player-status');
const aiStatusEl = $('ai-status');
const playerScoreEl = $('player-score');
const aiScoreEl = $('ai-score');
const playerSourceEl = $('player-source');
const aiSourceEl = $('ai-source');
const consoleModeEl = $('console-mode');
const consoleModeText = $('console-mode-text');
const consoleLastEl = $('console-last');
const consoleFeedbackEl = $('console-feedback');
const logList = $('log-list');
const tickReadout = $('tick-readout');
const pauseBtn = $('pause-btn');
const resetBtn = $('reset-btn');
const resumeOverlayBtn = $('resume-overlay-btn');
const restartOverlayBtn = $('restart-overlay-btn');
const soundBtn = $('sound-btn');
const docsBtn = $('docs-btn');
const docsModal = $('docs-modal');
const docsCloseBtn = $('docs-close-btn');
const toastEl = $('toast');
const mapSelect = $('map-select');
const mapDescEl = $('map-desc');
const netBanner = $('net-banner');
const netBannerTitle = $('net-banner-title');
const netBannerText = $('net-banner-text');
const netRetryBtn = $('net-retry-btn');
const resumeOverlay = $('resume-overlay');
const resumeSub = $('resume-sub');
const resumeContinueBtn = $('resume-continue-btn');
const resumeDiscardBtn = $('resume-discard-btn');
const consoleOfflineNote = $('console-offline-note');
const settingsBtn = $('settings-btn');
const settingsModal = $('settings-modal');
const settingsCloseBtn = $('settings-close-btn');
const setSound = $('set-sound');
const setShake = $('set-shake');
const setAutosave = $('set-autosave');
const setConnectionSelect = $('set-connection');
const setAiProfile = $('set-ai-profile');
const connectionHint = $('connection-hint');
const storageStatus = $('storage-status');
const statsGrid = $('stats-grid');
const statsMapBody = $('stats-map-body');
const statsHistory = $('stats-history');
const saveExportBtn = $('save-export-btn');
const saveImportBtn = $('save-import-btn');
const saveImportInput = $('save-import-input');
const saveClearMatchBtn = $('save-clear-match-btn');
const saveResetBtn = $('save-reset-btn');
const docsOfflineNote = $('docs-offline-note');

// ---------------------------------------------------------------------------
// 离线引擎 / 本地存储 / 设置
// ---------------------------------------------------------------------------

/** 离线引擎由 engine.bundle.js 提供（经典脚本，file:// 下也能加载）。 */
const Engine = window.TankArenaEngine || null;
const IS_FILE_MODE = window.__TANK_OFFLINE_FILE__ === true || window.location.protocol === 'file:';

function safeStorage() {
  try {
    const s = window.localStorage;
    const probe = '__tank_arena_probe__';
    s.setItem(probe, '1');
    s.removeItem(probe);
    return s;
  } catch {
    return null;
  }
}

const store = Engine ? new Engine.SaveStore(safeStorage()) : null;
const settings = store
  ? store.loadSettings()
  : { sound: true, shake: true, autosave: true, mapId: 'fortress', connection: 'auto' };

function persistSettings(partial) {
  if (!store) return;
  Object.assign(settings, store.saveSettings(partial));
}

// ---------------------------------------------------------------------------
// 客户端状态
// ---------------------------------------------------------------------------

let state = null;
let lastEventSeq = 0;
let knownBullets = new Set();
let uiKey = '';
let loadingHidden = false;
let connected = false;
let pausePending = false;
let resetPending = false;
let docsOpen = false;
let heldKeys = [];
let inputInFlight = false;
let inputQueued = false;
let toastTimer = null;

// 运行模式：'online'（本地服务权威）| 'offline'（浏览器内置引擎）
let backend = null;
let stopStream = null;
let mode = 'starting';
let offlineReason = '';
let switchPending = false;
let suppressFxOnce = false; // 恢复存档后的第一帧不播放特效与音效
let lastAutosaveTick = 0;
let recordedKey = null;
let resumePending = null;
let storageWarned = false;
let resetArmed = false;
let resetArmTimer = null;

let particles = [];
let rings = [];
let shake = { time: 0, duration: 0, magnitude: 0 };

// ---------------------------------------------------------------------------
// 音效（WebAudio 合成，无外部资源）
// ---------------------------------------------------------------------------

class SoundKit {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.lastFireAt = 0;
  }

  unlock() {
    if (this.muted) return;
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      try {
        this.ctx = new AC();
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
  }

  setMuted(muted) {
    this.muted = muted;
  }

  tone({ freq = 440, to = freq, dur = 0.08, type = 'square', gain = 0.03, delay = 0 }) {
    if (this.muted || !this.ctx) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(20, freq), t0);
      if (to !== freq) osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain), t0 + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g).connect(this.ctx.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.03);
    } catch {
      // 音效失败不影响游戏
    }
  }

  noise({ dur = 0.1, gain = 0.04, cutoff = 1200, delay = 0 }) {
    if (this.muted || !this.ctx) return;
    try {
      const t0 = this.ctx.currentTime + delay;
      const len = Math.max(1, Math.floor(this.ctx.sampleRate * dur));
      const buffer = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < len; i++) {
        data[i] = (Math.random() * 2 - 1) * (1 - i / len);
      }
      const src = this.ctx.createBufferSource();
      src.buffer = buffer;
      const filter = this.ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(cutoff, t0);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(gain, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter).connect(g).connect(this.ctx.destination);
      src.start(t0);
    } catch {
      // ignore
    }
  }

  play(name) {
    if (this.muted || !this.ctx) return;
    const now = performance.now();
    switch (name) {
      case 'fire':
        if (now - this.lastFireAt < 45) return;
        this.lastFireAt = now;
        this.tone({ freq: 620, to: 230, dur: 0.06, type: 'square', gain: 0.022 });
        this.noise({ dur: 0.035, gain: 0.018, cutoff: 1800 });
        break;
      case 'brick':
        this.noise({ dur: 0.09, gain: 0.04, cutoff: 900 });
        this.tone({ freq: 180, to: 90, dur: 0.07, type: 'triangle', gain: 0.022 });
        break;
      case 'steel':
        this.tone({ freq: 1600, to: 1100, dur: 0.045, type: 'square', gain: 0.016 });
        this.tone({ freq: 2400, to: 1800, dur: 0.03, type: 'square', gain: 0.008, delay: 0.012 });
        break;
      case 'hit':
        this.noise({ dur: 0.12, gain: 0.06, cutoff: 1500 });
        this.tone({ freq: 140, to: 60, dur: 0.12, type: 'sawtooth', gain: 0.04 });
        break;
      case 'explosion':
        this.noise({ dur: 0.42, gain: 0.1, cutoff: 700 });
        this.noise({ dur: 0.18, gain: 0.05, cutoff: 2400, delay: 0.02 });
        this.tone({ freq: 95, to: 34, dur: 0.4, type: 'triangle', gain: 0.07 });
        break;
      case 'shield':
        this.tone({ freq: 880, to: 1320, dur: 0.08, type: 'sine', gain: 0.025 });
        break;
      case 'respawn':
        this.tone({ freq: 320, to: 720, dur: 0.18, type: 'sine', gain: 0.03 });
        this.tone({ freq: 480, to: 960, dur: 0.18, type: 'sine', gain: 0.015, delay: 0.08 });
        break;
      case 'matchWin':
        [523, 659, 784, 1047].forEach((f, i) =>
          this.tone({ freq: f, dur: 0.2, type: 'square', gain: 0.024, delay: i * 0.11 }),
        );
        break;
      case 'matchLose':
        [392, 330, 262, 196].forEach((f, i) =>
          this.tone({ freq: f, dur: 0.24, type: 'triangle', gain: 0.035, delay: i * 0.13 }),
        );
        break;
      case 'takeover':
        this.tone({ freq: 660, to: 880, dur: 0.07, type: 'triangle', gain: 0.026 });
        break;
      case 'resume':
        this.tone({ freq: 880, to: 660, dur: 0.07, type: 'triangle', gain: 0.026 });
        break;
      case 'pause':
        this.tone({ freq: 440, to: 320, dur: 0.07, type: 'triangle', gain: 0.026 });
        break;
      case 'click':
        this.tone({ freq: 520, dur: 0.03, type: 'square', gain: 0.012 });
        break;
      default:
        break;
    }
  }
}

const sfx = new SoundKit();

// ---------------------------------------------------------------------------
// API 与提示
// ---------------------------------------------------------------------------

class ApiClientError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
  }
}

/** 引擎抛出的 ApiError 统一转成客户端错误，界面只需要关心 code / message。 */
function toClientError(err) {
  if (err instanceof ApiClientError) return err;
  if (err && typeof err.code === 'string' && typeof err.message === 'string') {
    return new ApiClientError(err.code, err.message);
  }
  return new ApiClientError('ERROR', String((err && err.message) || err));
}

async function apiRequest(method, path, body, timeoutMs = 0) {
  const opts = { method, headers: { Accept: 'application/json' } };
  if (body !== undefined) {
    opts.headers['Content-Type'] = 'application/json';
    opts.body = JSON.stringify(body);
  }
  let controller = null;
  let timer = null;
  if (timeoutMs > 0 && 'AbortController' in window) {
    controller = new AbortController();
    opts.signal = controller.signal;
    timer = setTimeout(() => controller.abort(), timeoutMs);
  }
  let res;
  try {
    res = await fetch(path, opts);
  } catch {
    throw new ApiClientError('NETWORK_ERROR', '网络错误：无法连接游戏服务器');
  } finally {
    if (timer) clearTimeout(timer);
  }
  let data = null;
  try {
    data = await res.json();
  } catch {
    // ignore
  }
  if (!res.ok || (data && data.ok === false)) {
    const err = data && data.error ? data.error : { code: `HTTP_${res.status}`, message: `请求失败（HTTP ${res.status}）` };
    throw new ApiClientError(err.code, err.message);
  }
  return data;
}

// ---------------------------------------------------------------------------
// 后端：在线（HTTP + SSE）与离线（浏览器内置引擎），接口形状完全一致
// ---------------------------------------------------------------------------

class RemoteBackend {
  constructor() {
    this.kind = 'remote';
    this.label = '在线 · 本地服务';
  }

  async probe() {
    try {
      const health = await apiRequest('GET', '/api/health', undefined, 1500);
      return Boolean(health && health.status === 'up');
    } catch {
      return false;
    }
  }

  getMaps() {
    return apiRequest('GET', '/api/maps');
  }

  getState() {
    return apiRequest('GET', '/api/state');
  }

  command(body) {
    return apiRequest('POST', '/api/ai/command', body);
  }

  control(body) {
    return apiRequest('POST', '/api/ai/control', body);
  }

  capabilities() {
    return apiRequest('GET', '/api/ai/capabilities');
  }

  getProfile() {
    return apiRequest('GET', '/api/ai/profile');
  }

  profile(body) {
    return apiRequest('POST', '/api/ai/profile', body);
  }

  reset(body) {
    return apiRequest('POST', '/api/game/reset', body || {});
  }

  pause(body) {
    return apiRequest('POST', '/api/game/pause', body);
  }

  /** 键盘输入是「尽力而为」的高频上报，失败不打断游戏。 */
  setInput(keys) {
    return fetch('/api/player/input', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ keys }),
    })
      .then(() => {})
      .catch(() => {});
  }

  /** 订阅状态流；连续失败 3 次判定为断线并回调 onStatus('lost')。 */
  subscribe(onSnapshot, onStatus) {
    let closed = false;
    let sse = null;
    let pollTimer = null;
    let failures = 0;

    const finish = (status) => {
      if (closed) return;
      closed = true;
      try {
        if (sse) sse.close();
      } catch {
        // ignore
      }
      if (pollTimer) clearTimeout(pollTimer);
      onStatus(status);
    };

    if ('EventSource' in window) {
      sse = new EventSource('/api/stream');
      sse.onopen = () => onStatus('open');
      sse.onmessage = (ev) => {
        let data;
        try {
          data = JSON.parse(ev.data);
        } catch {
          return;
        }
        if (!data || data.ok !== true) return;
        failures = 0;
        onStatus('open');
        onSnapshot(data);
      };
      sse.onerror = () => {
        failures += 1;
        if (failures >= 3) finish('lost');
        else onStatus('reconnecting');
      };
    } else {
      const poll = async () => {
        if (closed) return;
        try {
          const data = await apiRequest('GET', '/api/state', undefined, 1500);
          failures = 0;
          onStatus('open');
          onSnapshot(data);
        } catch {
          failures += 1;
          if (failures >= 3) {
            finish('lost');
            return;
          }
          onStatus('reconnecting');
        }
        pollTimer = setTimeout(poll, 50);
      };
      void poll();
    }

    return () => {
      if (closed) return;
      closed = true;
      try {
        if (sse) sse.close();
      } catch {
        // ignore
      }
      if (pollTimer) clearTimeout(pollTimer);
    };
  }
}

class LocalBackend {
  constructor(mapId) {
    this.kind = 'local';
    this.label = '离线模式 · 本地引擎';
    this.host = new Engine.LocalHost({ game: new Engine.Game({ mapId }) });
  }

  async probe() {
    return true;
  }

  async getMaps() {
    return this.host.getMaps();
  }

  async getState() {
    return this.host.getState();
  }

  async command(body) {
    try {
      return await this.host.command(body);
    } catch (err) {
      throw toClientError(err);
    }
  }

  async control(body) {
    try {
      return await this.host.control(body);
    } catch (err) {
      throw toClientError(err);
    }
  }

  async capabilities() {
    return { ok: true, ...this.host.game.describeControl() };
  }

  async getProfile() {
    return this.host.getProfile();
  }

  async profile(body) {
    try {
      return await this.host.profile(body);
    } catch (err) {
      throw toClientError(err);
    }
  }

  async reset(body) {
    try {
      return await this.host.reset(body || {});
    } catch (err) {
      throw toClientError(err);
    }
  }

  async pause(body) {
    try {
      return await this.host.pause(body);
    } catch (err) {
      throw toClientError(err);
    }
  }

  async setInput(keys) {
    try {
      await this.host.setInput({ keys });
    } catch {
      // ignore
    }
  }

  subscribe(onSnapshot, onStatus) {
    const off = this.host.subscribe((frame) => onSnapshot(frame));
    this.host.start();
    onStatus('local');
    return () => {
      off();
      this.host.stop();
    };
  }
}

// ---------------------------------------------------------------------------
// 模式切换与降级提示
// ---------------------------------------------------------------------------

function offlineReasonText(reason) {
  const noNet = navigator.onLine === false ? '（系统当前报告无网络连接）' : '';
  switch (reason) {
    case 'file':
      return `当前打开的是离线单文件版：不需要任何服务或网络，对局在浏览器内运行。${noNet}`;
    case 'lost':
      return `与本地游戏服务的连接已断开，对局已无缝切换到浏览器内置引擎继续。${noNet}`;
    case 'preference':
      return `已按设置固定为离线模式：不需要任何服务或网络。${noNet}`;
    case 'manual':
      return `已手动切换到离线模式，对局在浏览器内运行。${noNet}`;
    default:
      return `无法连接本地游戏服务（可能未启动或网络已断开），已改用浏览器内置引擎继续游戏。${noNet}`;
  }
}

function applyMode(kind, reason = '') {
  mode = kind;
  offlineReason = kind === 'offline' ? reason : '';
  const online = kind === 'online';

  connPill.classList.toggle('offline', !online);
  connText.textContent = online ? '在线 · 60Hz' : '离线模式';
  connected = online;

  netBanner.classList.toggle('hidden', online);
  if (!online) {
    netBannerTitle.textContent = '离线模式';
    netBannerText.textContent = offlineReasonText(reason);
  }
  netRetryBtn.classList.toggle('hidden', online || reason === 'file');

  updateConsoleAvailability();
  if (docsOfflineNote) docsOfflineNote.classList.toggle('hidden', online);
  if (settingsOpen) renderSettings();
  if (state) updateUi();
}

/** 联网功能（外部 AI 控制台）在离线时禁用并给出明确提示。 */
function updateConsoleAvailability() {
  const online = mode === 'online';
  document.querySelectorAll('[data-cmd],[data-control]').forEach((btn) => {
    btn.disabled = !online;
  });
  consoleOfflineNote.classList.toggle('hidden', online);
  if (!online) setConsoleFeedback(OFFLINE_FEEDBACK, '');
}

async function activateBackend(kind, { reason = '', restore = null, announce = false } = {}) {
  if (switchPending || !Engine) return false;
  switchPending = true;
  try {
    if (resumePending) {
      resumePending = null;
      resumeOverlay.classList.add('hidden');
    }
    if (stopStream) {
      stopStream();
      stopStream = null;
    }

    let next;
    if (kind === 'online') {
      next = new RemoteBackend();
      const reachable = await next.probe();
      if (!reachable) {
        switchPending = false;
        return activateBackend('offline', { reason: reason || 'unreachable', restore });
      }
    } else {
      const mapId = (state && state.map && state.map.id) || settings.mapId || Engine.DEFAULT_MAP_ID;
      next = new LocalBackend(mapId);
      if (restore) {
        // 现场状态优先于本机旧存档
        if (store) store.clearMatch();
        try {
          suppressFxOnce = true;
          next.host.restoreSave(restore, { handOverToBuiltin: true });
        } catch (err) {
          suppressFxOnce = false;
          console.warn('[tank-arena] 断线前的对局无法恢复：', err);
          showToast('断线前的对局无法恢复，已开始新对局', 'error');
        }
      }
    }

    backend = next;
    stopStream = backend.subscribe(handleSnapshot, onBackendStatus);
    applyMode(backend.kind === 'remote' ? 'online' : 'offline', reason);
    // 离线启动后立刻检查本机存档：有未完成的对局就先停下询问，避免覆盖它
    if (backend.kind === 'local') maybeOfferResume();

    if (announce) {
      showToast(
        backend.kind === 'remote' ? '已连接本地服务，对局由服务端接管' : '已切换到离线模式',
        'ok',
      );
    }
    return true;
  } finally {
    switchPending = false;
  }
}

function onBackendStatus(status) {
  if (!backend || backend.kind !== 'remote') return;
  if (status === 'open') {
    setConnection(true, '在线 · 60Hz');
  } else if (status === 'reconnecting') {
    setConnection(false, '重连中…');
  } else if (status === 'lost') {
    void handleRemoteLost();
  }
}

/** 在线断线：用最后一帧快照在浏览器内无缝续玩（苍蓝交还内置程序 AI）。 */
async function handleRemoteLost() {
  if (!backend || backend.kind !== 'remote' || switchPending) return;
  const restore = state ? JSON.parse(JSON.stringify(state)) : null;
  await activateBackend('offline', { reason: 'lost', restore });
}

async function retryConnection() {
  if (switchPending) return;
  netRetryBtn.disabled = true;
  let ok = false;
  try {
    ok = await new RemoteBackend().probe();
  } finally {
    netRetryBtn.disabled = false;
  }
  if (ok) await activateBackend('online', { announce: true });
  else showToast('仍然无法连接本地服务，继续离线模式', 'error');
}


function showToast(message, kind = 'error') {
  toastEl.textContent = message;
  toastEl.className = `toast show ${kind}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toastEl.className = 'toast';
  }, 2400);
}

function setConsoleFeedback(text, kind = '') {
  consoleFeedbackEl.textContent = text;
  consoleFeedbackEl.className = `console-feedback${kind ? ` ${kind}` : ''}`;
}

function describeCommandResult(res) {
  const r = res.result || {};
  switch (res.action) {
    case 'move':
      return `#${res.commandSeq} move ${DIR_LABEL[r.direction] || r.direction} ${DIR_ARROW[r.direction] || ''} · ${
        r.persistent ? '持续移动（直到 stop / 新指令）' : `定时 ${r.durationMs}ms`
      } · 外部接管`;
    case 'stop':
      return `#${res.commandSeq} stop · 已停止，保持朝向 ${DIR_LABEL[r.direction] || r.direction}`;
    case 'turn':
      return `#${res.commandSeq} turn ${r.relative} · 朝向 ${DIR_LABEL[r.from] || r.from} → ${DIR_LABEL[r.to] || r.to}`;
    case 'fire':
      if (r.fired) return `#${res.commandSeq} fire · 已开火`;
      if (r.reason === 'cooldown') return `#${res.commandSeq} fire · 冷却中，${r.retryInMs}ms 后可再开火`;
      if (r.reason === 'max_bullets') return `#${res.commandSeq} fire · 场上炮弹已达上限`;
      return `#${res.commandSeq} fire · 未开火（${r.reason || '未知原因'}）`;
    case 'auto':
      return `#${res.commandSeq} auto · ${r.alreadyBuiltin ? '本就由内置 AI 托管' : '已交还内置 AI'}`;
    default:
      return `#${res.commandSeq} ${res.action} 已接受`;
  }
}

async function sendAiCommand(action, direction) {
  if (!backend) return;
  if (mode !== 'online') {
    setConsoleFeedback('离线模式：外部 AI 接口不可用（需要本地服务）。', 'error');
    return;
  }
  const body = { action, owner: CONSOLE_OWNER };
  if (direction) body.direction = direction;
  try {
    const res = await backend.command(body);
    setConsoleFeedback(describeCommandResult(res), 'ok');
    sfx.play('click');
  } catch (err) {
    setConsoleFeedback(`指令被拒绝：${err.message}`, 'error');
    showToast(err.message, 'error');
  }
}

async function sendControl(controlMode) {
  if (!backend) return;
  if (mode !== 'online') {
    setConsoleFeedback('离线模式：外部 AI 接口不可用（需要本地服务）。', 'error');
    return;
  }
  try {
    const res = await backend.control({ mode: controlMode, owner: CONSOLE_OWNER, force: true });
    const text =
      controlMode === 'external'
        ? `已接管苍蓝坦克（owner=${res.owner}）· 内置程序 AI 已挂起，等待指令`
        : `已交还内置程序 AI（changed=${res.changed}）· 苍蓝恢复自动行动`;
    setConsoleFeedback(text, 'ok');
    sfx.play(controlMode === 'external' ? 'takeover' : 'resume');
  } catch (err) {
    setConsoleFeedback(`控制权切换失败：${err.message}`, 'error');
    showToast(err.message, 'error');
  }
}

async function loadMaps() {
  let data = null;
  try {
    if (backend) data = await backend.getMaps();
  } catch {
    data = null;
  }
  if (!data && Engine) {
    // 兜底：直接用内置地图表（离线引擎始终可用）
    data = {
      defaultMapId: Engine.DEFAULT_MAP_ID,
      currentMapId: state && state.map ? state.map.id : settings.mapId,
      maps: Engine.MAPS.map((m) => ({ id: m.id, name: m.name, description: m.description })),
    };
  }
  if (!data) {
    mapDescEl.textContent = '地图列表不可用';
    return;
  }
  mapSelect.innerHTML = '';
  for (const map of data.maps) {
    const opt = document.createElement('option');
    opt.value = map.id;
    opt.textContent = map.name;
    mapSelect.appendChild(opt);
  }
  if (state && state.map) mapSelect.value = state.map.id;
  else mapSelect.value = data.currentMapId || data.defaultMapId;
}

async function togglePause() {
  if (!state || state.phase !== 'playing' || pausePending || !backend || resumePending) return;
  pausePending = true;
  try {
    const res = await backend.pause({ paused: !state.paused });
    if (state) {
      state.paused = res.paused;
      updateUi();
    }
    autosave(true);
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    pausePending = false;
  }
}

async function resetMatch(mapId) {
  if (resetPending || !backend || resumePending) return;
  resetPending = true;
  try {
    const body = mapId ? { mapId } : {};
    const res = await backend.reset(body);
    if (mapId) persistSettings({ mapId });
    if (store) store.clearMatch();
    lastAutosaveTick = 0;
    handleSnapshot(res);
    setConsoleFeedback(mode === 'online' ? DEFAULT_FEEDBACK : OFFLINE_FEEDBACK, '');
  } catch (err) {
    showToast(err.message, 'error');
    if (state && state.map) mapSelect.value = state.map.id;
  } finally {
    resetPending = false;
  }
}

// ---------------------------------------------------------------------------
// 本地存档：自动保存进行中的一局 + 记录战绩
// ---------------------------------------------------------------------------

function autosave(force = false) {
  if (!store || !autosaveOn || !backend || backend.kind !== 'local' || !state) return;
  if (resumePending) return; // 等待「继续 / 放弃」选择期间绝不覆盖存档
  if (state.phase !== 'playing') return;
  if (state.tick <= 0) return; // 刚开局还没有值得保存的进度
  if (!force && state.tick - lastAutosaveTick < 300) return;
  try {
    const ok = store.saveMatch(backend.host.exportSave(), {
      mapName: state.map ? state.map.name : '',
      score: `${state.tanks.player.score}:${state.tanks.ai.score}`,
    });
    lastAutosaveTick = state.tick;
    if (!ok && !storageWarned) {
      storageWarned = true;
      showToast('本地存储不可用：对局进度不会保留', 'error');
    }
  } catch {
    // 存档失败不影响游戏
  }
}

function recordMatchResult(snap) {
  if (!store) return;
  const key = `${snap.matchId}:${snap.tick}:${snap.map ? snap.map.id : ''}`;
  if (recordedKey === key) return;
  recordedKey = key;
  try {
    const { recorded } = store.recordMatch({
      matchKey: key,
      mapId: snap.map ? snap.map.id : null,
      winner: snap.winner,
      playerScore: snap.tanks.player.score,
      aiScore: snap.tanks.ai.score,
      durationMs: snap.simTimeMs,
      mode: backend && backend.kind === 'remote' ? 'online' : 'offline',
    });
    if (recorded) {
      store.clearMatch();
      if (settingsOpen) renderSettings();
      showToast(
        store.persistent ? '战绩已保存到本机' : '战绩已记录（本地存储不可用，仅本次会话有效）',
        'ok',
      );
    }
  } catch {
    // ignore
  }
}


// ---------------------------------------------------------------------------
// 玩家输入（键盘）
// ---------------------------------------------------------------------------

const KEY_TO_ACTION = {
  ArrowUp: 'up',
  KeyW: 'up',
  ArrowDown: 'down',
  KeyS: 'down',
  ArrowLeft: 'left',
  KeyA: 'left',
  ArrowRight: 'right',
  KeyD: 'right',
  Space: 'fire',
  KeyJ: 'fire',
  KeyK: 'fire',
};

function queueInput() {
  if (!backend) return;
  if (inputInFlight) {
    inputQueued = true;
    return;
  }
  inputInFlight = true;
  (async () => {
    try {
      do {
        inputQueued = false;
        await backend.setInput([...heldKeys]);
      } while (inputQueued);
    } finally {
      inputInFlight = false;
    }
  })();
}

function clearHeldKeys() {
  if (heldKeys.length === 0) return;
  heldKeys = [];
  queueInput();
}

window.addEventListener('keydown', (e) => {
  if (docsOpen || settingsOpen) {
    if (e.code === 'Escape') {
      e.preventDefault();
      if (docsOpen) closeDocs();
      else closeSettings();
    }
    return;
  }
  if (resumePending) return; // 正在等待「继续 / 放弃」选择，暂不接受操作
  const target = e.target;
  if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;

  if (e.code === 'KeyP') {
    e.preventDefault();
    if (!e.repeat) void togglePause();
    return;
  }
  if (e.code === 'KeyR') {
    e.preventDefault();
    if (!e.repeat) void resetMatch();
    return;
  }

  const action = KEY_TO_ACTION[e.code];
  if (!action) return;
  e.preventDefault();
  if (e.repeat) return;
  sfx.unlock();
  if (!heldKeys.includes(action)) {
    heldKeys.unshift(action);
    queueInput();
  }
});

window.addEventListener('keyup', (e) => {
  const action = KEY_TO_ACTION[e.code];
  if (!action) return;
  const idx = heldKeys.indexOf(action);
  if (idx >= 0) {
    heldKeys.splice(idx, 1);
    queueInput();
  }
  if (!docsOpen && !settingsOpen) e.preventDefault();
});

window.addEventListener('blur', clearHeldKeys);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) clearHeldKeys();
});

// 心跳：按住按键期间持续续期，失焦/断线时服务端会在 1.5s 后自动清空输入
setInterval(() => {
  if (heldKeys.length > 0) queueInput();
}, 350);

// ---------------------------------------------------------------------------
// 状态同步（在线：SSE / 轮询；离线：本地引擎每 tick 推送）
// ---------------------------------------------------------------------------

function setConnection(open, text) {
  connected = open;
  connPill.classList.toggle('offline', !open);
  connText.textContent = text;
  if (state) updateUi();
}

function handleSnapshot(next) {
  const isFirst = state === null;
  const prevPhase = state ? state.phase : null;
  const restored = suppressFxOnce;
  suppressFxOnce = false;
  const matchChanged = state !== null && next.matchId !== state.matchId;

  if (matchChanged || restored) {
    lastEventSeq = 0;
    knownBullets = new Set();
    particles = [];
    rings = [];
    shake = { time: 0, duration: 0, magnitude: 0 };
    logList.innerHTML = '';
    setConsoleFeedback(mode === 'online' ? DEFAULT_FEEDBACK : OFFLINE_FEEDBACK, '');
  }

  state = next;
  hideLoading();

  for (const ev of next.events) {
    if (ev.seq <= lastEventSeq) continue;
    lastEventSeq = ev.seq;
    appendLog(ev);
    if (!isFirst && !restored) {
      triggerEventFx(ev);
      playEventSound(ev);
    }
  }

  const currentBullets = new Set(next.bullets.map((b) => b.id));
  if (isFirst || restored) {
    knownBullets = currentBullets;
  } else {
    for (const b of next.bullets) {
      if (!knownBullets.has(b.id)) {
        spawnMuzzleFx(b);
        sfx.play('fire');
      }
    }
    knownBullets = currentBullets;
  }

  if (isFirst || matchChanged) triggerFlash('FIGHT!');
  else if (restored) triggerFlash('RESUME!');

  if (next.phase === 'gameover' && prevPhase !== 'gameover') recordMatchResult(next);

  updateUi();
}

function hideLoading() {
  if (loadingHidden) return;
  loadingHidden = true;
  loadingOverlay.classList.add('hidden');
  if (logList.children.length === 0) {
    logList.innerHTML = '<div class="log-empty">等待交战…</div>';
  }
}

// ---------------------------------------------------------------------------
// UI 更新
// ---------------------------------------------------------------------------

function formatTickTime(tick) {
  const total = Math.max(0, Math.floor((tick || 0) / 60));
  const mm = String(Math.floor(total / 60)).padStart(2, '0');
  const ss = String(total % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function eventTone(ev) {
  switch (ev.type) {
    case 'tank_destroyed':
      return ev.owner === 'player' ? 'player' : 'ai';
    case 'match_over':
      return 'alert';
    case 'external_takeover':
    case 'builtin_resume':
      return 'ai';
    case 'tank_hit':
    case 'shield_block':
    case 'tank_respawn':
      return ev.target === 'player' ? 'player' : 'ai';
    case 'brick_destroyed':
    case 'steel_impact':
    case 'wall_impact':
      return ev.owner === 'player' ? 'player' : 'ai';
    default:
      return 'system';
  }
}

function appendLog(ev) {
  const empty = logList.querySelector('.log-empty');
  if (empty) empty.remove();

  const item = document.createElement('div');
  item.className = `log-item ${eventTone(ev)}`;

  const time = document.createElement('span');
  time.className = 'log-time';
  time.textContent = formatTickTime(ev.tick);

  const dot = document.createElement('span');
  dot.className = 'log-dot';

  const msg = document.createElement('span');
  msg.className = 'log-msg';
  msg.textContent = ev.message;

  item.append(time, dot, msg);
  logList.appendChild(item);
  while (logList.children.length > 40) logList.removeChild(logList.firstElementChild);
  logList.scrollTop = logList.scrollHeight;
}

function setHpPips(container, hp) {
  const pips = container.children;
  for (let i = 0; i < pips.length; i++) {
    pips[i].classList.toggle('lost', i >= hp);
  }
}

function statusFor(tank, phase) {
  if (phase === 'gameover') {
    return tank.alive
      ? { text: '对局结束', cls: 'unit-status' }
      : { text: '已击毁', cls: 'unit-status dead' };
  }
  if (!tank.alive) {
    return { text: `复活中 ${(Math.max(0, tank.respawnMs) / 1000).toFixed(1)}s`, cls: 'unit-status dead' };
  }
  if (tank.invulnerableMs > 0) {
    return { text: `护盾 ${(tank.invulnerableMs / 1000).toFixed(1)}s`, cls: 'unit-status shield' };
  }
  if (tank.moving) {
    return { text: tank.blocked ? '被阻挡' : '移动中', cls: 'unit-status' };
  }
  return { text: '待命', cls: 'unit-status' };
}

function updateUi() {
  if (!state) return;
  const p = state.tanks.player;
  const a = state.tanks.ai;

  const key = [
    state.matchId,
    state.phase,
    state.paused ? 1 : 0,
    state.winner || '-',
    p.hp,
    p.alive ? 1 : 0,
    p.score,
    Math.ceil(p.respawnMs / 100),
    p.moving ? 1 : 0,
    p.blocked ? 1 : 0,
    Math.ceil(p.invulnerableMs / 100),
    a.hp,
    a.alive ? 1 : 0,
    a.score,
    a.controlSource,
    a.controlOwner || '-',
    a.builtinState || '-',
    a.commandSeq,
    state.map ? state.map.id : '-',
    Math.ceil(a.respawnMs / 100),
    a.moving ? 1 : 0,
    a.blocked ? 1 : 0,
    Math.ceil(a.invulnerableMs / 100),
    Math.floor(state.tick / 6),
    connected ? 1 : 0,
  ].join('|');
  if (key === uiKey) return;
  uiKey = key;

  roundLabel.textContent = `ROUND ${String(state.matchId).padStart(2, '0')}`;
  topScorePlayer.textContent = String(p.score);
  topScoreAi.textContent = String(a.score);
  playerScoreEl.textContent = String(p.score);
  aiScoreEl.textContent = String(a.score);
  tickReadout.textContent = `TICK ${String(state.tick).padStart(6, '0')}`;

  setHpPips(playerHpEl, p.hp);
  setHpPips(aiHpEl, a.hp);

  const ps = statusFor(p, state.phase);
  playerStatusEl.textContent = ps.text;
  playerStatusEl.className = ps.cls;

  const as = statusFor(a, state.phase);
  aiStatusEl.textContent = as.text;
  aiStatusEl.className = as.cls;

  playerSourceEl.textContent = '键盘控制';
  playerSourceEl.className = 'tag player';

  const external = a.controlSource === 'external';
  const profileName = state.aiProfile ? state.aiProfile.name : '标准';
  if (external) {
    aiSourceEl.textContent = a.controlOwner ? `外部 AI · ${a.controlOwner}` : '外部 AI 接管';
    aiSourceEl.className = 'tag ai external';
  } else {
    aiSourceEl.textContent = `内置程序 AI · ${profileName} · ${AI_STATE_LABEL[a.builtinState] || '待命'}`;
    aiSourceEl.className = 'tag ai';
  }

  consoleModeEl.classList.toggle('external', external);
  consoleModeText.textContent = external
    ? a.controlOwner
      ? `外部 AI 接管中 · ${a.controlOwner}`
      : '外部 AI 接管中'
    : `内置程序 AI 托管中 · ${profileName}`;
  if (a.lastCommand) {
    const c = a.lastCommand;
    const dir = c.direction ? ` ${c.direction}` : '';
    consoleLastEl.textContent = `#${c.seq} · ${c.action}${dir}`;
    consoleLastEl.title = `最近外部指令：${c.action}${dir}（tick ${c.tick}）`;
  } else {
    consoleLastEl.textContent = external ? '已接管 · 等待指令' : '等待外部指令';
    consoleLastEl.title = '';
  }

  if (state.map) {
    mapDescEl.textContent = `地图「${state.map.name}」· ${state.map.description}`;
    if (mapSelect.value !== state.map.id) mapSelect.value = state.map.id;
  }

  const takeoverBtn = document.querySelector('[data-control="external"]');
  const releaseBtn = document.querySelector('[data-control="builtin"]');
  if (takeoverBtn) takeoverBtn.classList.toggle('active', external);
  if (releaseBtn) releaseBtn.classList.toggle('active', !external);

  const paused = state.phase === 'playing' && state.paused;
  pauseOverlay.classList.toggle('hidden', !paused);

  const over = state.phase === 'gameover';
  gameoverOverlay.classList.toggle('hidden', !over);
  if (over) {
    const win = state.winner === 'player';
    gameoverOverlay.classList.toggle('win', win);
    gameoverOverlay.classList.toggle('lose', !win);
    gameoverKicker.textContent = win ? 'VICTORY' : 'DEFEAT';
    gameoverTitle.textContent = win ? '胜利' : '惜败';
    gameoverSub.textContent = `赤焰 ${p.score} : ${a.score} 苍蓝`;
  }

  pauseBtn.textContent = state.paused ? '继续' : '暂停';
  pauseBtn.disabled = state.phase !== 'playing';
}

function triggerFlash(text) {
  flashEl.textContent = text;
  flashEl.classList.remove('show');
  void flashEl.offsetWidth;
  flashEl.classList.add('show');
}

function playEventSound(ev) {
  switch (ev.type) {
    case 'tank_hit':
      sfx.play('hit');
      break;
    case 'tank_destroyed':
      sfx.play('explosion');
      break;
    case 'brick_destroyed':
      sfx.play('brick');
      break;
    case 'steel_impact':
    case 'wall_impact':
      sfx.play('steel');
      break;
    case 'shield_block':
      sfx.play('shield');
      break;
    case 'tank_respawn':
      sfx.play('respawn');
      break;
    case 'match_over':
      sfx.play(ev.winner === 'player' ? 'matchWin' : 'matchLose');
      break;
    case 'external_takeover':
      sfx.play('takeover');
      break;
    case 'builtin_resume':
      sfx.play('resume');
      break;
    case 'game_paused':
      sfx.play('pause');
      break;
    case 'game_resumed':
      sfx.play('resume');
      break;
    default:
      break;
  }
}

// ---------------------------------------------------------------------------
// 粒子 / 爆炸 / 屏幕震动
// ---------------------------------------------------------------------------

function pushParticle(p) {
  const life = p.life ?? 0.4;
  if (particles.length > 420) particles.splice(0, particles.length - 420);
  particles.push({
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    size: 3,
    color: '#fff',
    gravity: 0,
    drag: 0.99,
    shape: 'square',
    rot: 0,
    vr: 0,
    ...p,
    life,
    maxLife: p.maxLife ?? life,
  });
}

function pushRing(r) {
  const life = r.life ?? 0.35;
  if (rings.length > 40) rings.shift();
  rings.push({
    x: 0,
    y: 0,
    color: '#fff',
    r: 4,
    maxR: 40,
    width: 2,
    ...r,
    life,
    maxLife: r.maxLife ?? life,
  });
}

function addShake(magnitude, duration) {
  if (!shakeOn) return;
  if (magnitude * 1 >= shake.magnitude * Math.max(0, shake.time / (shake.duration || 1))) {
    shake = { magnitude, duration, time: duration };
  }
}

function spawnSparks(x, y, count, colors, speedMin = 60, speedMax = 220, life = 0.35, gravity = 0) {
  for (let i = 0; i < count; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = speedMin + Math.random() * (speedMax - speedMin);
    pushParticle({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: life * (0.55 + Math.random() * 0.65),
      size: 1.6 + Math.random() * 1.8,
      color: colors[(Math.random() * colors.length) | 0],
      gravity,
      drag: 0.97,
      shape: Math.random() < 0.45 ? 'spark' : 'square',
    });
  }
}

function spawnMuzzleFx(bullet) {
  const pal = bullet.owner === 'player' ? PAL.player : PAL.ai;
  const vec = DIR_VEC[bullet.direction] || { x: 0, y: -1 };
  const cx = bullet.x + 4;
  const cy = bullet.y + 4;
  const baseAngle = Math.atan2(vec.y, vec.x);
  for (let i = 0; i < 5; i++) {
    const angle = baseAngle + (Math.random() - 0.5) * 1.0;
    const speed = 50 + Math.random() * 120;
    pushParticle({
      x: cx,
      y: cy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.1 + Math.random() * 0.08,
      size: 1.8 + Math.random() * 1.8,
      color: i % 2 === 0 ? '#fff3c4' : pal.light,
      drag: 0.94,
      shape: 'square',
    });
  }
  pushRing({ x: cx, y: cy, color: pal.light, r: 2, maxR: 11, life: 0.12, width: 1.5 });
}

function spawnHitFx(x, y, pal) {
  spawnSparks(x, y, 12, ['#fff6cf', '#ffcf5c', pal.light, '#ff9a54'], 70, 240, 0.36, 40);
  pushRing({ x, y, color: pal.light, r: 4, maxR: 26, life: 0.24, width: 2 });
  for (let i = 0; i < 4; i++) {
    const angle = Math.random() * Math.PI * 2;
    pushParticle({
      x,
      y,
      vx: Math.cos(angle) * 18,
      vy: Math.sin(angle) * 18 - 10,
      life: 0.45 + Math.random() * 0.2,
      size: 5 + Math.random() * 4,
      color: '#3a4252',
      drag: 0.96,
      shape: 'smoke',
    });
  }
}

function spawnBrickFx(x, y) {
  const colors = ['#c76f49', '#a14f34', '#8a3f29', '#e09a6e'];
  for (let i = 0; i < 14; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 30 + Math.random() * 150;
    pushParticle({
      x: x + (Math.random() - 0.5) * 22,
      y: y + (Math.random() - 0.5) * 22,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 40,
      life: 0.45 + Math.random() * 0.35,
      size: 2.5 + Math.random() * 3.5,
      color: colors[(Math.random() * colors.length) | 0],
      gravity: 170,
      drag: 0.985,
      shape: 'square',
    });
  }
  for (let i = 0; i < 4; i++) {
    pushParticle({
      x,
      y,
      vx: (Math.random() - 0.5) * 40,
      vy: -10 - Math.random() * 25,
      life: 0.5 + Math.random() * 0.25,
      size: 6 + Math.random() * 5,
      color: '#5a4438',
      drag: 0.96,
      shape: 'smoke',
    });
  }
}

function spawnExplosionFx(x, y, pal) {
  pushRing({ x, y, color: '#ffd27a', r: 8, maxR: 68, life: 0.42, width: 4 });
  pushRing({ x, y, color: pal.light, r: 4, maxR: 46, life: 0.3, width: 2.5 });
  const colors = ['#fff6cf', '#ffcf5c', '#ff8a3d', pal.light, pal.body, '#ffe9b0'];
  for (let i = 0; i < 34; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 40 + Math.random() * 230;
    pushParticle({
      x,
      y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      life: 0.36 + Math.random() * 0.5,
      size: 2.5 + Math.random() * 4.5,
      color: colors[(Math.random() * colors.length) | 0],
      gravity: 70,
      drag: 0.975,
      shape: Math.random() < 0.35 ? 'spark' : 'square',
    });
  }
  for (let i = 0; i < 9; i++) {
    const angle = Math.random() * Math.PI * 2;
    const speed = 12 + Math.random() * 55;
    pushParticle({
      x: x + (Math.random() - 0.5) * 16,
      y: y + (Math.random() - 0.5) * 16,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 22,
      life: 0.6 + Math.random() * 0.45,
      size: 7 + Math.random() * 7,
      color: i % 3 === 0 ? pal.dark : '#333c4c',
      drag: 0.95,
      shape: 'smoke',
    });
  }
}

function triggerEventFx(ev) {
  const x = Number.isFinite(ev.x) ? ev.x : 400;
  const y = Number.isFinite(ev.y) ? ev.y : 300;
  switch (ev.type) {
    case 'tank_hit':
      spawnHitFx(x, y, ev.target === 'player' ? PAL.player : PAL.ai);
      addShake(2.2, 0.12);
      break;
    case 'tank_destroyed':
      spawnExplosionFx(x, y, ev.target === 'player' ? PAL.player : PAL.ai);
      addShake(5.5, 0.34);
      break;
    case 'brick_destroyed':
      spawnBrickFx(x, y);
      addShake(1.4, 0.08);
      break;
    case 'steel_impact':
    case 'wall_impact':
      spawnSparks(x, y, 8, ['#ffe9b0', '#ffcf5c', '#c7d4e6'], 80, 200, 0.3);
      break;
    case 'shield_block':
      pushRing({ x, y, color: '#bff4ff', r: 5, maxR: 28, life: 0.28, width: 2 });
      spawnSparks(x, y, 5, ['#dffcff', '#6fe9ff'], 50, 150, 0.26);
      break;
    case 'tank_respawn':
      pushRing({
        x,
        y,
        color: ev.target === 'player' ? PAL.player.light : PAL.ai.light,
        r: 10,
        maxR: 50,
        life: 0.46,
        width: 2.5,
      });
      break;
    default:
      break;
  }
}

function updateEffects(dt) {
  if (shake.time > 0) shake.time = Math.max(0, shake.time - dt);

  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) {
      particles.splice(i, 1);
      continue;
    }
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += p.gravity * dt;
    const drag = Math.pow(p.drag, dt * 60);
    p.vx *= drag;
    p.vy *= drag;
  }

  for (let i = rings.length - 1; i >= 0; i--) {
    rings[i].life -= dt;
    if (rings[i].life <= 0) rings.splice(i, 1);
  }
}

// ---------------------------------------------------------------------------
// Canvas 像素渲染
// ---------------------------------------------------------------------------

ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
ctx.imageSmoothingEnabled = false;

const tileSprites = createTileSprites();

function createTileSprites() {
  const make = (draw) => {
    const c = document.createElement('canvas');
    c.width = TILE * DPR;
    c.height = TILE * DPR;
    const g = c.getContext('2d');
    g.scale(DPR, DPR);
    draw(g);
    return c;
  };

  const brick = make((g) => {
    g.fillStyle = '#301712';
    g.fillRect(0, 0, TILE, TILE);
    g.save();
    g.beginPath();
    g.rect(0, 0, TILE, TILE);
    g.clip();
    const shades = ['#a14f34', '#974830', '#ab5638', '#9b4b32'];
    let row = 0;
    for (let y = -8; y < TILE; y += 9, row++) {
      const offset = row % 2 === 0 ? -10 : 0;
      let i = 0;
      for (let x = offset; x < TILE; x += 20, i++) {
        g.fillStyle = shades[(row * 3 + i + 8) % shades.length];
        g.fillRect(x, y, 18, 7);
        g.fillStyle = 'rgba(255, 196, 150, 0.25)';
        g.fillRect(x, y, 18, 1);
        g.fillStyle = 'rgba(24, 8, 6, 0.4)';
        g.fillRect(x, y + 6, 18, 1);
        g.fillStyle = 'rgba(24, 8, 6, 0.24)';
        g.fillRect(x + 17, y, 1, 7);
      }
    }
    g.restore();
    g.strokeStyle = 'rgba(20, 8, 6, 0.5)';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, TILE - 1, TILE - 1);
  });

  const steel = make((g) => {
    g.fillStyle = '#242c3c';
    g.fillRect(0, 0, TILE, TILE);
    g.fillStyle = '#6c7c94';
    g.fillRect(1, 1, TILE - 2, TILE - 2);
    g.fillStyle = '#b9c6da';
    g.fillRect(2, 2, TILE - 4, 2);
    g.fillRect(2, 2, 2, TILE - 4);
    g.fillStyle = '#3a465b';
    g.fillRect(2, TILE - 4, TILE - 4, 2);
    g.fillRect(TILE - 4, 2, 2, TILE - 4);
    g.fillStyle = '#5a6a82';
    g.fillRect(6, 6, TILE - 12, TILE - 12);
    g.fillStyle = '#7f90a8';
    g.fillRect(7, 7, TILE - 14, 2);
    g.fillRect(7, 7, 2, TILE - 14);
    g.fillStyle = '#465369';
    g.fillRect(7, TILE - 9, TILE - 14, 2);
    g.fillRect(TILE - 9, 7, 2, TILE - 14);
    g.fillStyle = '#37445a';
    g.fillRect(18, 10, 4, 20);
    g.fillRect(10, 18, 20, 4);
    g.fillStyle = 'rgba(190, 205, 225, 0.42)';
    g.fillRect(18, 10, 1, 20);
    g.fillRect(10, 18, 20, 1);
    for (const [rx, ry] of [[4, 4], [33, 4], [4, 33], [33, 33]]) {
      g.fillStyle = '#1f2634';
      g.fillRect(rx + 1, ry + 1, 3, 3);
      g.fillStyle = '#d5dfec';
      g.fillRect(rx, ry, 2, 2);
    }
    g.strokeStyle = 'rgba(12, 16, 24, 0.65)';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, TILE - 1, TILE - 1);
  });

  return { brick, steel };
}

function createWaterSprite() {
  const c = document.createElement('canvas');
  c.width = TILE * DPR;
  c.height = TILE * DPR;
  const g = c.getContext('2d');
  g.scale(DPR, DPR);
  g.fillStyle = '#0b2a4a';
  g.fillRect(0, 0, TILE, TILE);
  g.fillStyle = '#11406e';
  g.fillRect(0, 0, TILE, TILE);
  // 岸线阴影
  g.fillStyle = 'rgba(4, 14, 28, 0.55)';
  g.fillRect(0, 0, TILE, 2);
  g.fillRect(0, 0, 2, TILE);
  g.fillStyle = 'rgba(120, 200, 255, 0.10)';
  g.fillRect(0, TILE - 2, TILE, 2);
  g.fillRect(TILE - 2, 0, 2, TILE);
  return c;
}

function createGrassSprite() {
  const c = document.createElement('canvas');
  c.width = TILE * DPR;
  c.height = TILE * DPR;
  const g = c.getContext('2d');
  g.scale(DPR, DPR);
  g.clearRect(0, 0, TILE, TILE);
  const greens = ['#1f6b3a', '#2a8a48', '#17552e', '#37a257'];
  // 像素化草叶：固定种子，保证每格图案稳定
  let seed = 1337;
  const rand = () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed / 0x7fffffff;
  };
  for (let y = 0; y < TILE; y += 4) {
    for (let x = 0; x < TILE; x += 4) {
      const v = rand();
      if (v < 0.28) continue;
      g.fillStyle = greens[(rand() * greens.length) | 0];
      g.fillRect(x, y, 4, 4);
      if (v > 0.72) {
        g.fillStyle = 'rgba(160, 240, 170, 0.35)';
        g.fillRect(x, y, 4, 1);
      }
    }
  }
  return c;
}

const waterSprite = createWaterSprite();
const grassSprite = createGrassSprite();

function cornerBracketPath(g, x, y, w, h, len) {
  g.beginPath();
  g.moveTo(x + len, y);
  g.lineTo(x, y);
  g.lineTo(x, y + len);
  g.moveTo(x + w - len, y);
  g.lineTo(x + w, y);
  g.lineTo(x + w, y + len);
  g.moveTo(x + w, y + h - len);
  g.lineTo(x + w, y + h);
  g.lineTo(x + w - len, y + h);
  g.moveTo(x + len, y + h);
  g.lineTo(x, y + h);
  g.lineTo(x, y + h - len);
}

function drawGround(time) {
  ctx.fillStyle = '#0d1521';
  ctx.fillRect(0, 0, W, H);

  for (let r = 0; r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      if ((r + c) % 2 === 0) {
        ctx.fillStyle = 'rgba(255, 255, 255, 0.018)';
        ctx.fillRect(c * TILE, r * TILE, TILE, TILE);
      }
    }
  }

  ctx.strokeStyle = 'rgba(136, 168, 214, 0.06)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += TILE) {
    ctx.moveTo(x + 0.5, 0);
    ctx.lineTo(x + 0.5, H);
  }
  for (let y = 0; y <= H; y += TILE) {
    ctx.moveTo(0, y + 0.5);
    ctx.lineTo(W, y + 0.5);
  }
  ctx.stroke();

  // 中央战术环
  ctx.save();
  ctx.translate(W / 2, H / 2);
  ctx.strokeStyle = 'rgba(150, 182, 224, 0.075)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, 86, 0, Math.PI * 2);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(150, 182, 224, 0.055)';
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 8]);
  ctx.beginPath();
  ctx.arc(0, 0, 128, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.strokeStyle = 'rgba(150, 182, 224, 0.05)';
  ctx.beginPath();
  ctx.moveTo(-184, 0);
  ctx.lineTo(184, 0);
  ctx.moveTo(0, -154);
  ctx.lineTo(0, 154);
  ctx.stroke();
  ctx.restore();

  // 角落刻度
  ctx.strokeStyle = 'rgba(160, 192, 232, 0.16)';
  ctx.lineWidth = 2;
  cornerBracketPath(ctx, 12, 12, W - 24, H - 24, 18);
  ctx.stroke();

  // 缓慢扫过的战术光带
  const scanY = ((time * 36) % (H + 180)) - 90;
  const grad = ctx.createLinearGradient(0, scanY - 70, 0, scanY + 70);
  grad.addColorStop(0, 'rgba(120, 170, 230, 0)');
  grad.addColorStop(0.5, 'rgba(120, 170, 230, 0.03)');
  grad.addColorStop(1, 'rgba(120, 170, 230, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, scanY - 70, W, 140);
}

function drawMap(grid, time) {
  for (let r = 0; r < ROWS; r++) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < COLS; c++) {
      const cell = row[c];
      const x = c * TILE;
      const y = r * TILE;
      if (cell === 'B') {
        ctx.drawImage(tileSprites.brick, x, y, TILE, TILE);
      } else if (cell === 'S') {
        ctx.drawImage(tileSprites.steel, x, y, TILE, TILE);
      } else if (cell === 'W') {
        ctx.drawImage(waterSprite, x, y, TILE, TILE);
        drawWaves(x, y, c, r, time);
      }
    }
  }
}

// 水面波纹：每格 3 条随时间横向漂移的亮线
function drawWaves(x, y, col, row, time) {
  const phase = (col * 7 + row * 13) % 10;
  for (let i = 0; i < 3; i++) {
    const drift = ((time * 14 + phase + i * 13) % 26) - 13;
    const wy = y + 7 + i * 11;
    const wx = x + 20 + drift - 6;
    const half = 5 - (i % 2);
    ctx.fillStyle = i === 1 ? 'rgba(160, 224, 255, 0.42)' : 'rgba(110, 190, 240, 0.28)';
    ctx.fillRect(Math.round(wx - half), wy, half * 2, 1);
    ctx.fillRect(Math.round(wx - half + 3), wy + 2, Math.max(2, half - 1), 1);
  }
}

// 草丛：画在坦克之上，遮蔽坦克（仅影响画面，不影响 /api/state）
function drawCanopy(grid, time) {
  const sway = Math.sin(time * 1.6) * 0.6;
  for (let r = 0; r < ROWS; r++) {
    const row = grid[r];
    if (!row) continue;
    for (let c = 0; c < COLS; c++) {
      if (row[c] !== 'G') continue;
      const x = c * TILE;
      const y = r * TILE;
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.drawImage(grassSprite, x + sway * ((c + r) % 2 === 0 ? 1 : -1), y, TILE, TILE);
      ctx.restore();
    }
  }
}

function drawSpawnMarker(cx, cy, pal, label) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha = 0.4;
  ctx.strokeStyle = pal.body;
  ctx.lineWidth = 2;
  cornerBracketPath(ctx, -26, -26, 52, 52, 10);
  ctx.stroke();
  ctx.globalAlpha = 0.3;
  ctx.setLineDash([4, 5]);
  ctx.beginPath();
  ctx.arc(0, 0, 25, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.55;
  ctx.fillStyle = pal.light;
  ctx.font = '700 8px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 0, 35);
  ctx.restore();
}

function drawRespawnIndicator(cx, cy, tank, pal, time) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = pal.body;
  ctx.globalAlpha = 0.85;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 5]);
  ctx.lineDashOffset = -time * 26;
  ctx.beginPath();
  ctx.arc(0, 0, 23, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(6, 10, 17, 0.82)';
  ctx.fillRect(-27, -11, 54, 22);
  ctx.strokeStyle = 'rgba(190, 214, 244, 0.22)';
  ctx.lineWidth = 1;
  ctx.strokeRect(-26.5, -10.5, 53, 21);
  ctx.fillStyle = pal.light;
  ctx.font = '700 10px "Cascadia Code", Consolas, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`重生 ${(Math.max(0, tank.respawnMs) / 1000).toFixed(1)}s`, 0, 1);
  ctx.restore();
}

function drawSpawnAndRespawn(time) {
  const spawns = state.arena.spawns;
  for (const id of ['player', 'ai']) {
    const spawn = spawns[id];
    const pal = PAL[id];
    drawSpawnMarker(spawn.centerX, spawn.centerY, pal, id === 'player' ? 'P1' : 'AI');
    const tank = state.tanks[id];
    if (!tank.alive) drawRespawnIndicator(spawn.centerX, spawn.centerY, tank, pal, time);
  }
}

function drawShield(cx, cy, pal, time) {
  ctx.save();
  ctx.translate(cx, cy);
  const pulse = 0.65 + 0.25 * Math.sin(time * 7);
  ctx.globalAlpha = pulse;
  ctx.strokeStyle = pal.light;
  ctx.lineWidth = 2;
  ctx.setLineDash([5, 4]);
  ctx.lineDashOffset = -time * 28;
  ctx.beginPath();
  ctx.arc(0, 0, 23, 0, Math.PI * 2);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.28 + 0.12 * Math.sin(time * 7);
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, 26.5, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
}

function drawHpBar(tank, pal) {
  const total = tank.maxHp || 3;
  const pipW = 7;
  const gap = 2;
  const w = total * pipW + (total - 1) * gap;
  const x = Math.round(tank.x + 16 - w / 2);
  const y = tank.y - 9;
  ctx.fillStyle = 'rgba(6, 10, 16, 0.78)';
  ctx.fillRect(x - 2, y - 2, w + 4, 7);
  for (let i = 0; i < total; i++) {
    ctx.fillStyle = i < tank.hp ? pal.light : 'rgba(255, 255, 255, 0.14)';
    ctx.fillRect(x + i * (pipW + gap), y, pipW, 3);
  }
}

function drawTank(tank, pal, time) {
  if (!tank.alive) return;
  const cx = tank.x + 16;
  const cy = tank.y + 16;

  // 地面阴影
  ctx.fillStyle = 'rgba(0, 0, 0, 0.32)';
  ctx.fillRect(Math.round(tank.x) + 2, Math.round(tank.y) + 4, 32, 32);

  if (tank.invulnerableMs > 0) drawShield(cx, cy, pal, time);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(ANGLE[tank.direction] || 0);

  const rolling = tank.moving && !tank.blocked;
  const treadOffset = rolling ? Math.floor((time * 34) % 4) : 0;

  // 履带
  ctx.fillStyle = '#0b1018';
  ctx.fillRect(-16, -15, 7, 30);
  ctx.fillRect(9, -15, 7, 30);
  ctx.fillStyle = '#273144';
  ctx.fillRect(-15, -14, 5, 28);
  ctx.fillRect(10, -14, 5, 28);
  ctx.fillStyle = '#4c5c76';
  for (let y = -14 + treadOffset; y < 14; y += 4) {
    ctx.fillRect(-15, y, 5, 1);
    ctx.fillRect(10, y, 5, 1);
  }
  ctx.fillStyle = pal.dark;
  ctx.fillRect(-16, -15, 1, 30);
  ctx.fillRect(15, -15, 1, 30);

  // 车体
  ctx.fillStyle = '#0a0f17';
  ctx.fillRect(-10, -12, 20, 25);
  ctx.fillStyle = pal.body;
  ctx.fillRect(-9, -11, 18, 23);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-9, -14, 18, 3);
  ctx.fillRect(-9, -10, 2, 20);
  ctx.fillStyle = pal.dark;
  ctx.fillRect(7, -10, 2, 20);
  ctx.fillRect(-9, 9, 18, 3);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-4, 8, 8, 1);
  ctx.fillStyle = 'rgba(8, 12, 20, 0.35)';
  ctx.fillRect(-5, 3, 10, 1);

  // 炮塔
  ctx.fillStyle = '#0a0f17';
  ctx.fillRect(-7, -7, 14, 14);
  ctx.fillStyle = pal.body;
  ctx.fillRect(-6, -6, 12, 12);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-6, -6, 12, 2);
  ctx.fillRect(-6, -6, 2, 12);
  ctx.fillStyle = pal.dark;
  ctx.fillRect(-6, 4, 12, 2);
  ctx.fillRect(4, -6, 2, 12);
  ctx.fillStyle = '#0a0f17';
  ctx.fillRect(-2, -2, 4, 4);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-1, -1, 2, 2);

  // 炮管
  ctx.fillStyle = '#0a0f17';
  ctx.fillRect(-4, -19, 8, 13);
  ctx.fillStyle = '#aab7ca';
  ctx.fillRect(-2, -19, 4, 12);
  ctx.fillStyle = '#e8eef7';
  ctx.fillRect(-2, -19, 2, 12);
  ctx.fillStyle = '#0a0f17';
  ctx.fillRect(-5, -21, 10, 4);
  ctx.fillStyle = pal.light;
  ctx.fillRect(-4, -20, 8, 2);

  ctx.restore();

  drawHpBar(tank, pal);
}

function drawTanks(time) {
  drawTank(state.tanks.player, PAL.player, time);
  drawTank(state.tanks.ai, PAL.ai, time);
}

function drawBullets() {
  for (const bullet of state.bullets) {
    const pal = BULLET_PAL[bullet.owner] || BULLET_PAL.player;
    const vec = DIR_VEC[bullet.direction] || { x: 0, y: -1 };
    const cx = bullet.x + bullet.width / 2;
    const cy = bullet.y + bullet.height / 2;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    const trailLen = 16;
    const trail = ctx.createLinearGradient(cx, cy, cx - vec.x * trailLen, cy - vec.y * trailLen);
    trail.addColorStop(0, pal.trail);
    trail.addColorStop(1, pal.trailFade);
    ctx.strokeStyle = trail;
    ctx.lineWidth = 5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx - vec.x * trailLen, cy - vec.y * trailLen);
    ctx.stroke();

    const glow = ctx.createRadialGradient(cx, cy, 0, cx, cy, 13);
    glow.addColorStop(0, pal.glowStrong);
    glow.addColorStop(0.45, pal.glowSoft);
    glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = pal.core;
    ctx.fillRect(Math.round(cx - 2.5), Math.round(cy - 2.5), 5, 5);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(Math.round(cx - 1.5), Math.round(cy - 1.5), 2, 2);
  }
}

function drawEffects() {
  // 光环
  for (const ring of rings) {
    const progress = 1 - ring.life / ring.maxLife;
    const eased = 1 - Math.pow(1 - progress, 3);
    const radius = ring.r + (ring.maxR - ring.r) * eased;
    ctx.save();
    ctx.globalAlpha = Math.max(0, ring.life / ring.maxLife);
    ctx.strokeStyle = ring.color;
    ctx.lineWidth = ring.width;
    ctx.beginPath();
    ctx.arc(ring.x, ring.y, radius, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // 粒子
  for (const p of particles) {
    const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
    ctx.save();
    if (p.shape === 'spark') {
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = p.color;
      ctx.lineWidth = p.size;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x - p.vx * 0.028, p.y - p.vy * 0.028);
      ctx.stroke();
    } else if (p.shape === 'smoke') {
      const size = p.size * (1.6 - 0.55 * alpha);
      ctx.globalAlpha = alpha * 0.34;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - size / 2), Math.round(p.y - size / 2), Math.round(size), Math.round(size));
    } else {
      ctx.globalAlpha = alpha * 0.95;
      ctx.fillStyle = p.color;
      const size = Math.max(1, Math.round(p.size));
      ctx.fillRect(Math.round(p.x - size / 2), Math.round(p.y - size / 2), size, size);
    }
    ctx.restore();
  }
}

function drawVignette() {
  const grad = ctx.createRadialGradient(W / 2, H / 2, 210, W / 2, H / 2, 565);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0.4)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
}

function render(time) {
  ctx.setTransform(DPR, 0, 0, DPR, 0, 0);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = 'source-over';
  ctx.imageSmoothingEnabled = false;

  ctx.fillStyle = '#0a101a';
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  if (shake.time > 0) {
    const k = shake.time / (shake.duration || 1);
    const mag = shake.magnitude * k;
    ctx.translate((Math.random() * 2 - 1) * mag, (Math.random() * 2 - 1) * mag);
  }

  drawGround(time);
  if (state) {
    drawMap(state.grid, time);
    drawSpawnAndRespawn(time);
    drawTanks(time);
    drawCanopy(state.grid, time);
    drawBullets();
    drawEffects();
  }
  ctx.restore();

  drawVignette();
}

let lastFrameTime = performance.now();
function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastFrameTime) / 1000));
  lastFrameTime = now;
  updateEffects(dt);
  render(now / 1000);
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// 存档与设置面板
// ---------------------------------------------------------------------------

let settingsOpen = false;

function formatDuration(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return '—';
  return formatTickTime(Math.round(ms / (1000 / 60)));
}

function syncSettingsToRuntime() {
  soundOn = settings.sound;
  shakeOn = settings.shake;
  autosaveOn = settings.autosave;
  updateSoundBtn();
}

function renderSettings() {
  setSound.checked = settings.sound;
  setShake.checked = settings.shake;
  setAutosave.checked = settings.autosave;
  setConnectionSelect.value = settings.connection;
  setAiProfile.disabled = !backend;
  if (state && state.aiProfile) setAiProfile.value = state.aiProfile.id;

  if (!store) {
    storageStatus.textContent = '⚠ 离线引擎未加载，无法使用本地存档。';
  } else if (store.persistent) {
    storageStatus.textContent = '进度与设置保存在本机浏览器（localStorage），不会上传到任何服务器。';
  } else {
    storageStatus.textContent = '⚠ 本地存储不可用或已写满：本次会话的进度与设置不会保留。';
  }

  connectionHint.textContent =
    mode === 'online'
      ? '当前：在线 —— 由本地服务权威模拟，外部 AI 接口可用。'
      : `当前：离线模式 —— ${offlineReasonText(offlineReason)}`;

  const p = store ? store.loadProgress() : null;
  const t = p ? p.totals : { matches: 0, wins: 0, losses: 0 };
  const rate = t.matches > 0 ? `${Math.round((t.wins / t.matches) * 100)}%` : '—';
  const cards = [
    ['场次', t.matches],
    ['胜', t.wins],
    ['负', t.losses],
    ['胜率', rate],
    ['当前连胜', p ? p.streak.current : 0],
    ['最佳连胜', p ? p.streak.best : 0],
  ];
  statsGrid.innerHTML = '';
  for (const [label, value] of cards) {
    const cell = document.createElement('div');
    cell.className = 'stat';
    const b = document.createElement('b');
    b.textContent = String(value);
    const s = document.createElement('span');
    s.textContent = label;
    cell.append(b, s);
    statsGrid.appendChild(cell);
  }

  statsMapBody.innerHTML = '';
  for (const m of Engine ? Engine.MAPS : []) {
    const row = p && p.maps[m.id] ? p.maps[m.id] : { matches: 0, wins: 0, bestWinMs: null };
    const tr = document.createElement('tr');
    for (const text of [m.name, String(row.matches), String(row.wins), formatDuration(row.bestWinMs)]) {
      const td = document.createElement('td');
      td.textContent = text;
      tr.appendChild(td);
    }
    statsMapBody.appendChild(tr);
  }

  statsHistory.innerHTML = '';
  const history = p ? p.history.slice(0, 5) : [];
  if (history.length === 0) {
    const li = document.createElement('li');
    li.textContent = '还没有打完的对局。';
    statsHistory.appendChild(li);
  } else {
    for (const h of history) {
      const map = Engine ? Engine.getMap(h.mapId) : null;
      const li = document.createElement('li');
      li.textContent = `${h.result === 'win' ? '胜利' : '惜败'} ${h.score} · ${map ? map.name : h.mapId} · ${formatDuration(
        h.durationMs,
      )} · ${h.mode === 'online' ? '在线' : '离线'}`;
      statsHistory.appendChild(li);
    }
  }

  const disabled = !store;
  saveExportBtn.disabled = disabled;
  saveImportBtn.disabled = disabled;
  saveClearMatchBtn.disabled = disabled;
  saveResetBtn.disabled = disabled;
}

function openSettings() {
  settingsOpen = true;
  renderSettings();
  settingsModal.classList.remove('hidden');
  settingsCloseBtn.focus();
}

function closeSettings() {
  settingsOpen = false;
  settingsModal.classList.add('hidden');
  settingsBtn.focus();
}

function applySettingsChange(partial) {
  persistSettings(partial);
  syncSettingsToRuntime();
  if (!autosaveOn && store) store.clearMatch();
  renderSettings();
}

function exportSaveFile() {
  if (!store) return;
  const blob = new Blob([store.exportAll()], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const a = document.createElement('a');
  a.href = url;
  a.download = `tank-arena-save-${stamp}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast('存档已导出为 JSON 文件', 'ok');
}

async function importSaveFile(file) {
  if (!store || !file) return;
  let text = '';
  try {
    text = await file.text();
  } catch {
    showToast('读取文件失败', 'error');
    return;
  }
  const res = store.importAll(text);
  if (!res.ok) {
    showToast(`导入失败：${res.errors[0] || '未知错误'}`, 'error');
    return;
  }
  Object.assign(settings, res.settings);
  syncSettingsToRuntime();
  renderSettings();
  showToast('存档已导入', 'ok');
  if (res.hasMatch && backend && backend.kind === 'local') maybeOfferResume();
}

// ---------------------------------------------------------------------------
// 续玩：发现本机保存的「进行中的一局」时询问玩家
// ---------------------------------------------------------------------------

function maybeOfferResume() {
  if (!store || !backend || backend.kind !== 'local' || resumePending) return;
  const saved = store.loadMatch();
  if (!saved || !saved.save || saved.save.phase !== 'playing' || !(saved.save.tick > 0)) return;
  resumePending = saved;
  const map = Engine.getMap(saved.save.mapId);
  const tanks = saved.save.tanks || {};
  const score = `${(tanks.player && tanks.player.score) || 0}:${(tanks.ai && tanks.ai.score) || 0}`;
  resumeSub.textContent = `地图「${map ? map.name : saved.save.mapId}」· 比分 ${score} · 已进行 ${formatTickTime(saved.save.tick)}`;
  resumeOverlay.classList.remove('hidden');
  backend.host.stop(); // 等待选择期间不推进模拟
}

function resolveResume(cont) {
  const saved = resumePending;
  resumePending = null;
  resumeOverlay.classList.add('hidden');
  if (!backend || backend.kind !== 'local') return;
  if (cont && saved && store) {
    try {
      suppressFxOnce = true;
      backend.host.restoreSave(saved.save);
      showToast('已恢复上一局', 'ok');
    } catch (err) {
      suppressFxOnce = false;
      store.clearMatch();
      showToast('存档已损坏，已开始新对局', 'error');
    }
  } else if (store) {
    store.clearMatch();
  }
  lastAutosaveTick = 0;
  backend.host.start();
}

// ---------------------------------------------------------------------------
// 按钮 / 弹窗 / 初始化
// ---------------------------------------------------------------------------

function openDocs() {
  docsOpen = true;
  docsModal.classList.remove('hidden');
  docsCloseBtn.focus();
}

function closeDocs() {
  docsOpen = false;
  docsModal.classList.add('hidden');
  docsBtn.focus();
}

function updateSoundBtn() {
  soundBtn.textContent = soundOn ? '音效 开' : '音效 关';
  sfx.setMuted(!soundOn);
}

let soundOn = settings.sound;
let shakeOn = settings.shake;
let autosaveOn = settings.autosave;

pauseBtn.addEventListener('click', () => {
  pauseBtn.blur();
  void togglePause();
});
resetBtn.addEventListener('click', () => {
  resetBtn.blur();
  void resetMatch();
});
resumeOverlayBtn.addEventListener('click', () => {
  resumeOverlayBtn.blur();
  void togglePause();
});
restartOverlayBtn.addEventListener('click', () => {
  restartOverlayBtn.blur();
  void resetMatch();
});

document.querySelectorAll('[data-cmd]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const action = btn.dataset.cmd;
    const direction = btn.dataset.dir || null;
    btn.blur();
    sfx.unlock();
    void sendAiCommand(action, direction);
  });
});

document.querySelectorAll('[data-control]').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.control;
    btn.blur();
    sfx.unlock();
    void sendControl(mode);
  });
});

mapSelect.addEventListener('change', () => {
  const mapId = mapSelect.value;
  mapSelect.blur();
  sfx.unlock();
  void resetMatch(mapId);
});

soundBtn.addEventListener('click', () => {
  soundOn = !soundOn;
  settings.sound = soundOn;
  persistSettings({ sound: soundOn });
  if (soundOn) sfx.unlock();
  updateSoundBtn();
  if (settingsOpen) renderSettings();
  soundBtn.blur();
});

docsBtn.addEventListener('click', () => {
  docsBtn.blur();
  openDocs();
});
docsCloseBtn.addEventListener('click', closeDocs);
docsModal.addEventListener('click', (e) => {
  if (e.target === docsModal) closeDocs();
});

settingsBtn.addEventListener('click', () => {
  settingsBtn.blur();
  sfx.unlock();
  openSettings();
});
settingsCloseBtn.addEventListener('click', closeSettings);
settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) closeSettings();
});

setSound.addEventListener('change', () => applySettingsChange({ sound: setSound.checked }));
setShake.addEventListener('change', () => applySettingsChange({ shake: setShake.checked }));
setAutosave.addEventListener('change', () => applySettingsChange({ autosave: setAutosave.checked }));

setAiProfile.addEventListener('change', async () => {
  const profileId = setAiProfile.value;
  setAiProfile.blur();
  if (!backend) return;
  try {
    const res = await backend.profile({ profileId });
    if (state && res && res.id) {
      state.aiProfile = { id: res.id, name: res.name, description: res.description, params: res.params };
      updateUi(); // 立即刷新标签，不等下一帧快照
    }
    showToast(`内置对手已切换为「${res.name}」预设`, 'ok');
  } catch (err) {
    showToast(`切换预设失败：${err.message || err}`);
  }
  renderSettings();
});

setConnectionSelect.addEventListener('change', async () => {
  const next = setConnectionSelect.value;
  setConnectionSelect.blur();
  persistSettings({ connection: next });
  if (next === 'offline') {
    // 用最后一帧快照无缝切到本地引擎
    const restore = state ? JSON.parse(JSON.stringify(state)) : null;
    await activateBackend('offline', { reason: 'preference', restore, announce: true });
  } else {
    await activateBackend('online', { reason: 'unreachable', announce: true });
  }
  await loadMaps();
  renderSettings();
});

saveExportBtn.addEventListener('click', exportSaveFile);
saveImportBtn.addEventListener('click', () => saveImportInput.click());
saveImportInput.addEventListener('change', () => {
  const file = saveImportInput.files && saveImportInput.files[0];
  saveImportInput.value = '';
  void importSaveFile(file);
});
saveClearMatchBtn.addEventListener('click', () => {
  if (!store) return;
  store.clearMatch();
  showToast('对局存档已清除', 'ok');
});

saveResetBtn.addEventListener('click', () => {
  if (!store) return;
  if (!resetArmed) {
    // 危险操作：两次点击确认，避免误触
    resetArmed = true;
    saveResetBtn.textContent = '再点一次确认清空';
    resetArmTimer = setTimeout(() => {
      resetArmed = false;
      saveResetBtn.textContent = '清空全部本地数据';
    }, 3000);
    return;
  }
  resetArmed = false;
  clearTimeout(resetArmTimer);
  saveResetBtn.textContent = '清空全部本地数据';
  store.clearAll();
  Object.assign(settings, store.loadSettings());
  syncSettingsToRuntime();
  renderSettings();
  showToast('本地数据已清空', 'ok');
});

resumeContinueBtn.addEventListener('click', () => {
  resumeContinueBtn.blur();
  resolveResume(true);
});
resumeDiscardBtn.addEventListener('click', () => {
  resumeDiscardBtn.blur();
  resolveResume(false);
});

netRetryBtn.addEventListener('click', () => {
  netRetryBtn.blur();
  void retryConnection();
});

window.addEventListener('offline', () => {
  if (mode === 'offline') applyMode('offline', offlineReason);
});
window.addEventListener('online', () => {
  if (mode === 'offline') applyMode('offline', offlineReason);
});

// 自动存档：每 2 秒检查一次（每 5 秒最多写一次），切到后台或关闭页面时立即写
setInterval(() => autosave(false), 2000);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) autosave(true);
});
window.addEventListener('pagehide', () => autosave(true));

window.addEventListener('pointerdown', () => sfx.unlock(), { passive: true });

logList.innerHTML = '<div class="log-empty">等待接入战场…</div>';

async function boot() {
  requestAnimationFrame(frame);

  if (!Engine) {
    loadingTitle.textContent = '离线引擎未加载';
    loadingSub.textContent = '缺少 engine.bundle.js，请执行 npm run build 后刷新页面。';
    return;
  }

  syncSettingsToRuntime();

  let kind = 'online';
  let reason = 'unreachable';
  if (settings.connection === 'offline') {
    kind = 'offline';
    reason = 'preference';
  } else if (IS_FILE_MODE) {
    kind = 'offline';
    reason = 'file';
  }

  if (kind === 'offline') {
    loadingTitle.textContent = '正在启动本地引擎';
    loadingSub.textContent = '不需要网络与游戏服务…';
  }

  await activateBackend(kind, { reason });
  await loadMaps();
}

void boot();

setTimeout(() => {
  if (state) return;
  if (backend && backend.kind === 'remote') {
    void activateBackend('offline', { reason: 'unreachable' });
    return;
  }
  loadingTitle.textContent = '启动失败';
  loadingSub.textContent = '本地引擎没有响应，请刷新页面重试。';
}, 4000);

// Service Worker：仅在 http(s) 下注册，让「访问过一次」的页面在断网后仍能启动
if (
  'serviceWorker' in navigator &&
  !IS_FILE_MODE &&
  (window.location.protocol === 'http:' || window.location.protocol === 'https:')
) {
  // 单文件离线版内联了 __TANK_OFFLINE_FILE__：它不依赖 /sw.js，
  // 在静态托管（如 GitHub Pages 子目录）下不应尝试注册不存在的脚本。
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
