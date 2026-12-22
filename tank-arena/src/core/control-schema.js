// 对手坦克控制机制的「契约单一事实源」。
//
// 这份描述同时被三处使用：
//   1. GET /api/ai/capabilities（在线）与 LocalHost.capabilities()（离线）的自发现响应；
//   2. 指令注册表的默认指令声明；
//   3. 文档与示例中的字段说明。
// 新增指令时，只要在注册表里登记处理器并在此处补一段 schema，
// 客户端就能通过 capabilities 自动发现，无需改动前端硬编码列表。

import { AI_PROFILE_IDS } from '../config/ai-profiles.js';
import { DIRECTIONS, TURN_LEFT, TURN_RIGHT } from '../config/constants.js';
import { CONTROL_MODES, RULES } from '../config/rules.js';

export const CONTROL_MODE_INFO = Object.freeze([
  Object.freeze({
    id: 'builtin',
    name: '内置程序 AI',
    description: '默认模式。由本地有限状态机 + BFS 寻路驱动，离线时完全可用，不请求任何外部服务。',
    offlineAvailable: true,
  }),
  Object.freeze({
    id: 'external',
    name: '外部 AI 接管',
    description: '外部控制器持有控制权；坦克停下等待指令，直到交还 builtin。需要能访问游戏服务。',
    offlineAvailable: false,
  }),
]);

export const COMMAND_SCHEMAS = Object.freeze({
  move: Object.freeze({
    action: 'move',
    summary: '设置朝向并开始移动',
    params: Object.freeze({
      direction: Object.freeze({ type: 'enum', required: true, values: [...DIRECTIONS] }),
      durationMs: Object.freeze({
        type: 'integer',
        required: false,
        min: RULES.externalMoveMinMs,
        max: RULES.externalMoveMaxMs,
        default: null,
        note: '缺省表示持续移动，直到 stop / turn / 下一条 move',
      }),
    }),
    effect: '任意非 auto 指令会隐式接管控制权',
  }),
  stop: Object.freeze({
    action: 'stop',
    summary: '立即停止移动，保持当前朝向',
    params: Object.freeze({}),
    effect: '只停止移动，不改变控制权',
  }),
  turn: Object.freeze({
    action: 'turn',
    summary: '原地旋转 90° 并停止移动',
    params: Object.freeze({ direction: Object.freeze({ type: 'enum', required: true, values: ['left', 'right'] }) }),
    effect: Object.freeze({ left: TURN_LEFT, right: TURN_RIGHT }),
  }),
  fire: Object.freeze({
    action: 'fire',
    summary: '沿当前朝向开火',
    params: Object.freeze({}),
    effect: '受冷却与场上炮弹上限约束；被拒绝时返回 fired=false 与原因',
  }),
  auto: Object.freeze({
    action: 'auto',
    summary: '交还内置程序 AI（等价于 POST /api/ai/control {"mode":"builtin"}）',
    params: Object.freeze({}),
    effect: '清空 owner，内置 AI 立即重新决策',
  }),
});

/** 坦克状态输出中与控制机制直接相关的字段（完整字段见 /api/state 与 docs/API.md）。 */
export const CONTROL_STATE_FIELDS = Object.freeze([
  'id',
  'name',
  'centerX',
  'centerY',
  'direction',
  'moving',
  'blocked',
  'speed',
  'hp',
  'alive',
  'score',
  'fireCooldownMs',
  'invulnerableMs',
  'respawnMs',
  'controlSource',
  'builtinState',
  'commandSeq',
  'lastCommand',
  'moveRemainingMs',
  'controlOwner',
  'controlSinceTick',
]);

export const CONTROL_EVENT_TYPES = Object.freeze([
  'external_takeover',
  'builtin_resume',
  'ai_profile_changed',
  'tank_hit',
  'tank_destroyed',
  'tank_respawn',
  'match_over',
]);

/** GET /api/ai/capabilities 的响应主体。 */
export function describeControlContract() {
  return {
    modes: [...CONTROL_MODE_INFO],
    supportedModes: [...CONTROL_MODES],
    defaultMode: 'builtin',
    commands: Object.fromEntries(Object.entries(COMMAND_SCHEMAS).map(([k, v]) => [k, { ...v }])),
    stateFields: [...CONTROL_STATE_FIELDS],
    events: [...CONTROL_EVENT_TYPES],
    aiProfiles: AI_PROFILE_IDS,
    switching: {
      explicit: 'POST /api/ai/control {"mode":"external"|"builtin","owner"?,"force"?}',
      implicit: '任意非 auto 指令触发接管；auto 指令交还内置 AI',
      ownerLock: `已登记 owner 时其他 owner 需 force:true；长度上限 ${RULES.controlOwnerMaxLength}`,
      offline: '离线模式下只有 builtin 可用；external 需在线，由浏览器给出明确提示',
    },
    endpoints: {
      state: 'GET /api/state',
      stream: 'GET /api/stream',
      control: 'GET|POST /api/ai/control',
      command: 'POST /api/ai/command',
      capabilities: 'GET /api/ai/capabilities',
      profile: 'GET|POST /api/ai/profile',
    },
  };
}
