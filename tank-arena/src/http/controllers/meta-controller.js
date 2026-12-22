// 控制器：发现页、健康检查与地图列表。响应体形状与 v1.3.0 基线逐字段一致。

import { SERVICE_NAME, SERVICE_VERSION } from '../../config/constants.js';
import { CONTROL_MODES } from '../../config/rules.js';
import { TERRAIN } from '../../config/terrain.js';
import { DEFAULT_MAP_ID, listMaps } from '../../config/maps.js';
import { listAiProfiles } from '../../config/ai-profiles.js';
import { sendJson } from '../middleware/response.js';

export function apiIndex(aiInfo = null) {
  const index = {
    ok: true,
    service: SERVICE_NAME,
    version: SERVICE_VERSION,
    description:
      '像素装甲：服务端权威的双坦对战原型。默认对手是本地程序 AI（可切换预设）；外部 AI 可通过 /api/ai/control 显式接管，再用 /api/ai/command 操控 ai 坦克。控制契约可通过 /api/ai/capabilities 自发现；另提供可选 DeepSeek 模型接口（/api/ai/chat），密钥由服务端配置读取。',
    docs: 'docs/API.md',
    openapi: 'docs/openapi.json',
    conventions: {
      coordinates: '左上角为原点，x 向右，y 向下，单位逻辑像素（800x600）',
      directions: ['up', 'right', 'down', 'left'],
      turn: { left: '原地逆时针旋转 90°', right: '原地顺时针旋转 90°' },
      contentType: '请求与响应均为 application/json; charset=utf-8（SSE 除外）',
      defaultOpponent: 'builtin（内置程序 AI）；对局重开后一律回到内置程序 AI',
      terrain: Object.values(TERRAIN).map((t) => ({ ...t })),
    },
    endpoints: [
      { method: 'GET', path: '/api/state', summary: '查询完整对局状态（含地图、网格、控制权）' },
      { method: 'GET', path: '/api/stream', summary: 'SSE 状态流（每个模拟 tick 推送一次，约 60Hz）' },
      { method: 'GET', path: '/api/ai/capabilities', summary: '控制契约自发现：模式、指令参数、状态字段、事件与 AI 预设' },
      { method: 'GET', path: '/api/ai/profile', summary: '查询内置程序 AI 当前预设与可选预设' },
      { method: 'POST', path: '/api/ai/profile', summary: '切换内置 AI 预设：{"profileId":"balanced"|"aggressive"|"cautious"}' },
      { method: 'GET', path: '/api/ai/control', summary: '查询苍蓝坦克当前控制权（builtin / external、owner）' },
      {
        method: 'POST',
        path: '/api/ai/control',
        summary: '显式接管 / 交还控制权：{"mode":"external"|"builtin","owner"?:"...","force"?:true}',
      },
      { method: 'POST', path: '/api/ai/command', summary: '控制 ai 坦克：move / stop / turn / fire / auto' },
      { method: 'GET', path: '/api/ai/chat', summary: '查询 DeepSeek 接入状态（是否已配置 Key、模型、Base URL；不返回密钥）' },
      {
        method: 'POST',
        path: '/api/ai/chat',
        summary: '调用 DeepSeek 模型：{"messages":[{"role":"user","content":"..."}]} 或 {"prompt":"..."}',
      },
      { method: 'GET', path: '/api/maps', summary: '可用地图列表（id / 名称 / 说明）' },
      { method: 'POST', path: '/api/game/reset', summary: '重开对局；可选 {"mapId":"..."} 切换地图' },
      { method: 'POST', path: '/api/game/pause', summary: '暂停 / 继续对局，请求体 {"paused":true|false}' },
      { method: 'POST', path: '/api/player/input', summary: '浏览器键盘输入（玩家坦克），请求体 {"keys":[...]}' },
      { method: 'GET', path: '/api/health', summary: '健康检查' },
    ],
    control: {
      modes: [...CONTROL_MODES],
      defaultMode: 'builtin',
      note: '任意非 auto 指令同样会隐式接管；已登记 owner 时，其他 owner 需带 force:true 才能抢占',
      capabilitiesPath: '/api/ai/capabilities',
    },
    aiProfiles: listAiProfiles().map((p) => ({ id: p.id, name: p.name, description: p.description })),
    commands: {
      move: {
        params: {
          direction: 'up | right | down | left',
          durationMs: '可选，50–10000 的整数；缺省表示持续移动直到 stop / 新指令',
        },
        effect: '设置朝向并前进；任意非 auto 指令都会触发外部 AI 接管',
      },
      stop: { params: {}, effect: '立即停止移动，保持当前朝向' },
      turn: { params: { direction: 'left | right' }, effect: '原地旋转 90°，同时停止移动' },
      fire: { params: {}, effect: '沿当前朝向发射一枚炮弹（受冷却与场上炮弹上限限制）' },
      auto: { params: {}, effect: '交还内置程序 AI 托管（等价于 POST /api/ai/control {"mode":"builtin"}）' },
    },
    maps: { default: DEFAULT_MAP_ID, list: listMaps() },
  };
  if (aiInfo) index.ai = aiInfo;
  return index;
}

export function createMetaController({ game, aiConfig, aiInfo, sse, startedAt = Date.now() }) {
  return {
    index: async (req, res) => sendJson(res, 200, apiIndex(aiInfo)),
    health: async (req, res) =>
      sendJson(res, 200, {
        ok: true,
        service: SERVICE_NAME,
        version: SERVICE_VERSION,
        status: 'up',
        time: new Date().toISOString(),
        uptimeSec: Math.round((Date.now() - startedAt) / 1000),
        matchId: game.matchId,
        tick: game.tick,
        phase: game.phase,
        paused: game.paused,
        sseClients: sse.clientCount,
        aiProfileId: game.aiProfileId,
        aiConfigured: aiConfig.configured,
      }),
    maps: async (req, res) =>
      sendJson(res, 200, {
        ok: true,
        defaultMapId: DEFAULT_MAP_ID,
        currentMapId: game.mapId,
        terrain: Object.values(TERRAIN).map((t) => ({ ...t })),
        maps: listMaps(),
      }),
  };
}
