// 控制器：重开、暂停/继续与玩家键盘输入。字段缺失错误码沿用既有契约。

import { readJsonBody, requireField } from '../middleware/validate.js';
import { sendJson } from '../middleware/response.js';

export function createGameController({ gameService, sse }) {
  return {
    reset: {
      post: async (req, res) => {
        const body = await readJsonBody(req, { allowEmpty: true });
        gameService.reset({ mapId: body.mapId });
        sse.broadcast(true);
        sendJson(res, 200, { ok: true, reset: true, ...gameService.snapshot() });
      },
    },
    pause: {
      post: async (req, res) => {
        const body = await readJsonBody(req);
        requireField(body, 'paused', 'INVALID_PAUSED', '请求体需要 paused 字段（true 或 false）');
        const result = gameService.setPaused(body.paused);
        sse.broadcast(true);
        sendJson(res, 200, {
          ok: true,
          ...result,
          tick: gameService.tick,
          matchId: gameService.matchId,
        });
      },
    },
    input: {
      post: async (req, res) => {
        const body = await readJsonBody(req);
        requireField(body, 'keys', 'INVALID_KEYS', '请求体需要 keys 字段，例如 {"keys":["up","fire"]}');
        const result = gameService.setPlayerInput(body.keys);
        sendJson(res, 200, { ok: true, ...result });
      },
    },
  };
}
