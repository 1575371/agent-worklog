// 应用装配层：把配置、核心域、服务层、控制器与路由组装成 http.Server。
// 这里只做装配；业务规则在 core/，请求/响应细节在 http/，不含任何玩法判定。

import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAiConfig, describeAiConfig } from '../config/ai-model-config.js';
import { createAssetService } from '../services/asset-service.js';
import { GameService } from '../services/game-service.js';
import { SseHub } from '../http/sse-hub.js';
import { createRouter, createRoutes } from '../http/router.js';
import { CORS_HEADERS, sendJson } from '../http/middleware/response.js';
import { handleError } from '../http/middleware/error-handler.js';
import { createMetaController } from '../http/controllers/meta-controller.js';
import { createStateController } from '../http/controllers/state-controller.js';
import { createAiController } from '../http/controllers/ai-controller.js';
import { createGameController } from '../http/controllers/game-controller.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_PUBLIC_DIR = path.resolve(__dirname, '..', '..', 'public');

export function createApp(game, { publicDir = DEFAULT_PUBLIC_DIR, heartbeatMs = 15000, aiConfig = loadAiConfig() } = {}) {
  const startedAt = Date.now();
  const sse = new SseHub(game, { heartbeatMs });
  const gameService = new GameService(game);
  const aiInfo = describeAiConfig(aiConfig);
  const assets = createAssetService(publicDir);

  const controllers = {
    meta: createMetaController({ game, aiConfig, aiInfo, sse, startedAt }),
    state: createStateController({ gameService, sse }),
    ai: createAiController({ gameService, aiConfig, aiInfo, sse }),
    game: createGameController({ gameService, sse }),
  };
  const ROUTES = createRoutes(controllers);
  const router = createRouter(ROUTES, { serveStatic: assets.serve });

  const server = http.createServer(async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');

    let url;
    try {
      url = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendJson(res, 400, {
        ok: false,
        error: { code: 'BAD_REQUEST', message: '非法请求 URL' },
      });
      return;
    }

    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { ...CORS_HEADERS, 'Access-Control-Max-Age': '600' });
        res.end();
        return;
      }
      await router(req, res, url.pathname);
    } catch (err) {
      handleError(err, req, res);
    }
  });

  return {
    server,
    routes: ROUTES,
    broadcast: sse.broadcast.bind(sse),
    closeSse: () => sse.close(),
    sseClients: sse.clients,
    get sseClientCount() {
      return sse.clientCount;
    },
  };
}
