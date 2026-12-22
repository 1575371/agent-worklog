// 控制器：控制契约、控制权、指令与可选模型接口。
// 请求体只做通用读取；语义校验交给 Game / normalizeChatRequest，保证在线/离线同规则。

import { describeAiConfig } from '../../config/ai-model-config.js';
import { normalizeChatRequest, chatWithDeepSeek } from '../../services/ai-model-service.js';
import { readJsonBody } from '../middleware/validate.js';
import { sendJson } from '../middleware/response.js';

export function createAiController({ gameService, aiConfig, aiInfo, sse }) {
  return {
    capabilities: {
      get: async (req, res) => sendJson(res, 200, { ok: true, ...gameService.describeControl() }),
    },
    profile: {
      get: async (req, res) => sendJson(res, 200, gameService.getAiProfileInfo()),
      post: async (req, res) => {
        const body = await readJsonBody(req);
        const result = gameService.setAiProfile(body);
        sse.broadcast(true);
        sendJson(res, 200, result);
      },
    },
    control: {
      get: async (req, res) => sendJson(res, 200, gameService.getAiControl()),
      post: async (req, res) => {
        const body = await readJsonBody(req);
        const result = gameService.setAiControl(body);
        sse.broadcast(true);
        sendJson(res, 200, result);
      },
    },
    command: {
      post: async (req, res) => {
        const body = await readJsonBody(req);
        const result = gameService.executeAiCommand(body);
        sse.broadcast(true);
        sendJson(res, 200, result);
      },
    },
    chat: {
      get: async (req, res) => sendJson(res, 200, { ok: true, ...(aiInfo ?? describeAiConfig(aiConfig)) }),
      post: async (req, res) => {
        const body = await readJsonBody(req);
        const request = normalizeChatRequest(body, aiConfig);
        const started = Date.now();
        const result = await chatWithDeepSeek(aiConfig, request);
        sendJson(res, 200, {
          ok: true,
          provider: aiConfig.provider,
          model: result.model,
          reply: result.reply,
          finishReason: result.finishReason,
          usage: result.usage,
          durationMs: Date.now() - started,
        });
      },
    },
  };
}
