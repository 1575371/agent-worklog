// 内置程序 AI 的「预设逻辑」：全部参数本地存放，运行时不查询任何网络或 AI 服务。
//
// 新增一档难度只需在 AI_PROFILES 里加一项：引擎、接口与前端下拉框会自动列出它。
// 参数是行为参数，不改变碰撞/伤害规则，因此不会影响 /api/state 的字段契约。

import { ApiError } from '../core/errors.js';

export const DEFAULT_AI_PROFILE_ID = 'balanced';

export const AI_PROFILES = Object.freeze({
  balanced: Object.freeze({
    id: 'balanced',
    name: '标准',
    description: '巡逻 → 追击 → 对齐射击，决策 100ms：默认对手，节奏均衡。',
    params: Object.freeze({
      thinkMs: 100,
      alignTolPx: 18,
      blockedReplanMs: 320,
      avoidTtlMs: 900,
      shootThroughBrick: true,
    }),
  }),
  aggressive: Object.freeze({
    id: 'aggressive',
    name: '激进',
    description: '决策更快、对齐更严、卡住后迅速绕路；愿意打穿砖墙抢攻。',
    params: Object.freeze({
      thinkMs: 60,
      alignTolPx: 12,
      blockedReplanMs: 220,
      avoidTtlMs: 650,
      shootThroughBrick: true,
    }),
  }),
  cautious: Object.freeze({
    id: 'cautious',
    name: '稳健',
    description: '决策较慢但不浪费炮弹：只打没有砖墙阻挡的射击线，绕路更耐心。',
    params: Object.freeze({
      thinkMs: 180,
      alignTolPx: 24,
      blockedReplanMs: 480,
      avoidTtlMs: 1400,
      shootThroughBrick: false,
    }),
  }),
});

export const AI_PROFILE_IDS = Object.freeze(Object.keys(AI_PROFILES));

/** 给外部查询的轻量列表（不包含内部参数以外的额外状态）。 */
export function listAiProfiles() {
  return AI_PROFILE_IDS.map((id) => ({ ...AI_PROFILES[id] }));
}

export function getAiProfile(id) {
  if (typeof id !== 'string') return null;
  return AI_PROFILES[id] ?? null;
}

/** 严格校验；非法 id 返回 400，不静默回退。 */
export function normalizeAiProfileId(raw) {
  if (typeof raw !== 'string' || !AI_PROFILES[raw]) {
    throw new ApiError(400, 'INVALID_PROFILE', `未知的内置 AI 预设：${String(raw)}；可选：${AI_PROFILE_IDS.join(' / ')}`, {
      received: raw ?? null,
      allowed: [...AI_PROFILE_IDS],
    });
  }
  return raw;
}

/** 存档清洗用：脏数据一律回退到默认预设，不让坏存档破坏引擎。 */
export function safeAiProfileId(raw) {
  return typeof raw === 'string' && AI_PROFILES[raw] ? raw : DEFAULT_AI_PROFILE_ID;
}
