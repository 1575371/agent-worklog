// 控制器：对局状态查询与 SSE 状态流。

import { sendJson } from '../middleware/response.js';

export function createStateController({ gameService, sse }) {
  return {
    get: async (req, res) => sendJson(res, 200, { ok: true, ...gameService.snapshot() }),
    stream: async (req, res) => sse.handleStream(req, res),
  };
}
