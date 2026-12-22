// 本地存储：设置、进度（战绩）与「进行中的一局」。
//
// 原则：
//   - 只依赖注入的 storage（浏览器里是 localStorage），不访问任何网络资源；
//   - storage 不可用（隐私模式、被禁用、配额写满）时自动退回内存兜底，并暴露 available / lastError，
//     让界面能明确告诉玩家「本次进度不会保留」；
//   - 读出来的一律当作不可信数据：逐字段清洗，坏数据丢弃而不是把界面搞崩。

import { DEFAULT_MAP_ID, getMap, mapIds } from '../config/maps.js';

export const STORE_KEYS = Object.freeze({
  settings: 'tank-arena:v1:settings',
  progress: 'tank-arena:v1:progress',
  match: 'tank-arena:v1:match',
});

/** 旧版本只存了一个音效开关，迁移到 settings 时读取它。 */
const LEGACY_SOUND_KEY = 'tank-arena-sound';

export const STORE_VERSION = 1;
export const HISTORY_LIMIT = 20;
export const CONNECTION_MODES = Object.freeze(['auto', 'online', 'offline']);

export const DEFAULT_SETTINGS = Object.freeze({
  sound: true,
  shake: true,
  autosave: true,
  mapId: DEFAULT_MAP_ID,
  connection: 'auto',
});

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const int = (v, fallback = 0, lo = 0, hi = 1e9) => (Number.isInteger(v) ? Math.min(hi, Math.max(lo, v)) : fallback);
const bool = (v, fallback) => (typeof v === 'boolean' ? v : fallback);

function defaultProgress() {
  return {
    version: STORE_VERSION,
    totals: { matches: 0, wins: 0, losses: 0, kills: 0, deaths: 0 },
    streak: { current: 0, best: 0 },
    maps: {},
    history: [],
    lastRecordedKey: null,
    updatedAt: null,
  };
}

function probeStorage(storage) {
  if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') return false;
  const probeKey = 'tank-arena:probe';
  try {
    storage.setItem(probeKey, '1');
    storage.removeItem(probeKey);
    return true;
  } catch {
    return false;
  }
}

export class SaveStore {
  /**
   * @param {Storage|null} storage  localStorage 兼容对象；不可用时自动使用内存兜底
   * @param {object} [options]
   * @param {Function} [options.now] 时间源（测试可注入）
   */
  constructor(storage = null, { now = () => Date.now() } = {}) {
    this.storage = storage;
    this.now = now;
    this.available = probeStorage(storage);
    /** 'corrupt' | 'quota' | null —— 最近一次读写异常的类型 */
    this.lastError = null;
    this.memory = new Map();
  }

  // ---------------------------------------------------------------------------
  // 底层读写
  // ---------------------------------------------------------------------------

  /**
   * 读取：本次会话写过的值优先（保证写入失败后仍能读回），
   * 否则读 storage；JSON 损坏时记为 corrupt 并当作没有数据。
   */
  read(key) {
    if (this.memory.has(key)) return this.memory.get(key);
    if (!this.available) return null;
    let raw;
    try {
      raw = this.storage.getItem(key);
    } catch {
      this.lastError = 'corrupt';
      return null;
    }
    if (raw === null || raw === undefined) return null;
    try {
      return JSON.parse(raw);
    } catch {
      this.lastError = 'corrupt';
      return null;
    }
  }

  /** 写入：先写内存（会话内一致），再写 storage；配额写满时返回 false。 */
  write(key, value) {
    this.memory.set(key, value);
    if (!this.available) return false;
    try {
      this.storage.setItem(key, JSON.stringify(value));
      this.lastError = null;
      return true;
    } catch {
      // 配额写满等：内存兜底保证本次会话仍能继续
      this.lastError = 'quota';
      return false;
    }
  }

  remove(key) {
    if (this.available) {
      try {
        this.storage.removeItem(key);
      } catch {
        // ignore
      }
    }
    this.memory.delete(key);
  }

  /** storage 不可用或最近一次写入失败时，本次会话的改动不会持久化。 */
  get persistent() {
    return this.available && this.lastError !== 'quota';
  }

  // ---------------------------------------------------------------------------
  // 设置
  // ---------------------------------------------------------------------------

  /**
   * 清洗设置：非法字段回退到 base（读取时 base 是默认值，保存时 base 是当前设置，
   * 这样一次错误的写入不会把已有设置冲掉）。
   */
  sanitizeSettings(raw, base = DEFAULT_SETTINGS) {
    const out = { ...base };
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
    out.sound = bool(raw.sound, out.sound);
    out.shake = bool(raw.shake, out.shake);
    out.autosave = bool(raw.autosave, out.autosave);
    if (typeof raw.mapId === 'string' && mapIds().includes(raw.mapId)) out.mapId = raw.mapId;
    if (CONNECTION_MODES.includes(raw.connection)) out.connection = raw.connection;
    return out;
  }

  loadSettings() {
    const raw = this.read(STORE_KEYS.settings);
    if (raw === null && this.available) {
      // 迁移旧版音效开关
      try {
        if (this.storage.getItem(LEGACY_SOUND_KEY) === 'off') {
          return { ...DEFAULT_SETTINGS, sound: false };
        }
      } catch {
        // ignore
      }
    }
    return this.sanitizeSettings(raw);
  }

  saveSettings(partial = {}) {
    const merged = this.sanitizeSettings(partial, this.loadSettings());
    this.write(STORE_KEYS.settings, merged);
    return merged;
  }

  // ---------------------------------------------------------------------------
  // 进度（战绩）
  // ---------------------------------------------------------------------------

  sanitizeProgress(raw) {
    const out = defaultProgress();
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;

    const t = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
    out.totals = {
      matches: int(t.matches),
      wins: int(t.wins),
      losses: int(t.losses),
      kills: int(t.kills),
      deaths: int(t.deaths),
    };

    const s = raw.streak && typeof raw.streak === 'object' ? raw.streak : {};
    out.streak = { current: int(s.current), best: int(s.best) };

    if (raw.maps && typeof raw.maps === 'object' && !Array.isArray(raw.maps)) {
      for (const [id, m] of Object.entries(raw.maps)) {
        if (!getMap(id) || !m || typeof m !== 'object') continue;
        out.maps[id] = {
          matches: int(m.matches),
          wins: int(m.wins),
          bestWinMs: isNum(m.bestWinMs) && m.bestWinMs > 0 ? Math.round(m.bestWinMs) : null,
        };
      }
    }

    if (Array.isArray(raw.history)) {
      out.history = raw.history
        .filter((h) => h && typeof h === 'object')
        .slice(0, HISTORY_LIMIT)
        .map((h) => ({
          at: isNum(h.at) ? Math.round(h.at) : 0,
          mapId: typeof h.mapId === 'string' ? h.mapId : 'unknown',
          result: h.result === 'win' ? 'win' : 'lose',
          score: typeof h.score === 'string' && /^\d{1,2}:\d{1,2}$/.test(h.score) ? h.score : '0:0',
          durationMs: isNum(h.durationMs) && h.durationMs >= 0 ? Math.round(h.durationMs) : 0,
          mode: h.mode === 'online' ? 'online' : 'offline',
        }));
    }

    out.lastRecordedKey = typeof raw.lastRecordedKey === 'string' ? raw.lastRecordedKey.slice(0, 64) : null;
    out.updatedAt = isNum(raw.updatedAt) ? Math.round(raw.updatedAt) : null;
    return out;
  }

  loadProgress() {
    return this.sanitizeProgress(this.read(STORE_KEYS.progress));
  }

  /**
   * 记录一场打完的对局。同一场（matchKey 相同）重复调用不会重复计数。
   * @returns {{progress: object, recorded: boolean}}
   */
  recordMatch(entry = {}) {
    const progress = this.loadProgress();
    const matchKey = typeof entry.matchKey === 'string' && entry.matchKey ? entry.matchKey.slice(0, 64) : null;
    if (matchKey && progress.lastRecordedKey === matchKey) return { progress, recorded: false };

    const win = entry.winner === 'player';
    const playerScore = int(entry.playerScore);
    const aiScore = int(entry.aiScore);
    const durationMs = isNum(entry.durationMs) && entry.durationMs >= 0 ? Math.round(entry.durationMs) : 0;
    const mapId = typeof entry.mapId === 'string' && getMap(entry.mapId) ? entry.mapId : null;
    const mode = entry.mode === 'online' ? 'online' : 'offline';

    progress.totals.matches += 1;
    progress.totals.kills += playerScore;
    progress.totals.deaths += aiScore;
    if (win) progress.totals.wins += 1;
    else progress.totals.losses += 1;

    progress.streak.current = win ? progress.streak.current + 1 : 0;
    progress.streak.best = Math.max(progress.streak.best, progress.streak.current);

    if (mapId) {
      const m = progress.maps[mapId] ?? { matches: 0, wins: 0, bestWinMs: null };
      m.matches += 1;
      if (win) {
        m.wins += 1;
        m.bestWinMs = m.bestWinMs === null ? durationMs : Math.min(m.bestWinMs, durationMs);
      }
      progress.maps[mapId] = m;
    }

    progress.history.unshift({
      at: this.now(),
      mapId: mapId ?? 'unknown',
      result: win ? 'win' : 'lose',
      score: `${playerScore}:${aiScore}`,
      durationMs,
      mode,
    });
    progress.history = progress.history.slice(0, HISTORY_LIMIT);

    progress.lastRecordedKey = matchKey;
    progress.updatedAt = this.now();
    this.write(STORE_KEYS.progress, progress);
    return { progress, recorded: true };
  }

  resetProgress() {
    const fresh = defaultProgress();
    this.write(STORE_KEYS.progress, fresh);
    return fresh;
  }

  // ---------------------------------------------------------------------------
  // 进行中的一局
  // ---------------------------------------------------------------------------

  loadMatch() {
    const raw = this.read(STORE_KEYS.match);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (raw.version !== STORE_VERSION) return null;
    if (!raw.save || typeof raw.save !== 'object' || Array.isArray(raw.save)) return null;
    return {
      savedAt: isNum(raw.savedAt) ? Math.round(raw.savedAt) : 0,
      save: raw.save,
      meta: raw.meta && typeof raw.meta === 'object' ? raw.meta : null,
    };
  }

  saveMatch(save, meta = null) {
    if (!save || typeof save !== 'object') return false;
    const cleanMeta =
      meta && typeof meta === 'object'
        ? {
            mapName: typeof meta.mapName === 'string' ? meta.mapName.slice(0, 40) : '',
            score: typeof meta.score === 'string' ? meta.score.slice(0, 16) : '',
          }
        : null;
    return this.write(STORE_KEYS.match, { version: STORE_VERSION, savedAt: this.now(), save, meta: cleanMeta });
  }

  clearMatch() {
    this.remove(STORE_KEYS.match);
  }

  // ---------------------------------------------------------------------------
  // 导入 / 导出（用于备份与迁移）
  // ---------------------------------------------------------------------------

  exportAll() {
    return JSON.stringify(
      {
        app: 'tank-arena',
        version: STORE_VERSION,
        exportedAt: this.now(),
        settings: this.loadSettings(),
        progress: this.loadProgress(),
        match: this.loadMatch(),
      },
      null,
      2,
    );
  }

  /**
   * 导入导出文件。格式不对时整体拒绝，不覆盖现有数据。
   * @returns {{ok: boolean, errors: string[], settings?: object, progress?: object, hasMatch?: boolean}}
   */
  importAll(json) {
    let data;
    try {
      data = typeof json === 'string' ? JSON.parse(json) : json;
    } catch {
      return { ok: false, errors: ['不是合法的 JSON 文件'] };
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      return { ok: false, errors: ['文件内容不是对象'] };
    }
    if (data.app !== 'tank-arena') {
      return { ok: false, errors: ['这不是像素装甲的存档文件（缺少 app: "tank-arena"）'] };
    }
    if (data.version !== STORE_VERSION) {
      return { ok: false, errors: [`不支持的存档版本：${String(data.version)}`] };
    }

    const settings = this.sanitizeSettings(data.settings);
    const progress = this.sanitizeProgress(data.progress);
    this.write(STORE_KEYS.settings, settings);
    this.write(STORE_KEYS.progress, progress);

    let hasMatch = false;
    if (data.match && typeof data.match === 'object' && data.match.save && typeof data.match.save === 'object') {
      this.write(STORE_KEYS.match, {
        version: STORE_VERSION,
        savedAt: isNum(data.match.savedAt) ? Math.round(data.match.savedAt) : this.now(),
        save: data.match.save,
        meta: data.match.meta && typeof data.match.meta === 'object' ? data.match.meta : null,
      });
      hasMatch = true;
    } else {
      this.remove(STORE_KEYS.match);
    }

    return { ok: true, errors: [], settings, progress, hasMatch };
  }

  /** 清空全部本地数据（设置、进度、对局存档）。 */
  clearAll() {
    this.remove(STORE_KEYS.settings);
    this.remove(STORE_KEYS.progress);
    this.remove(STORE_KEYS.match);
  }
}
