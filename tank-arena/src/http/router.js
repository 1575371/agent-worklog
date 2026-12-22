// HTTP 路由层：集中式命名路由表 + 分发 + 405/404 + OPTIONS 别名。
// 规范名称形如 ROUTES.state.get / ROUTES.ai.command.post；路径字符串与 v1.3.0 保持一致。
// 可选 /api/v1/* 别名指向同一处理器，旧的未知 /api 路径仍返回 404。

import { ApiError } from '../core/errors.js';
import { sendMethodNotAllowed } from './middleware/error-handler.js';

const route = (method, path, handler) => Object.freeze({ method, path, handler });

/** 生成带规范名称的路由表（handler 由装配层注入）。 */
export function createRoutes(controllers) {
  return {
    meta: {
      index: { get: route('GET', '/api', controllers.meta.index) },
      health: { get: route('GET', '/api/health', controllers.meta.health) },
      maps: { get: route('GET', '/api/maps', controllers.meta.maps) },
    },
    state: {
      get: route('GET', '/api/state', controllers.state.get),
      stream: { get: route('GET', '/api/stream', controllers.state.stream) },
    },
    ai: {
      capabilities: { get: route('GET', '/api/ai/capabilities', controllers.ai.capabilities.get) },
      profile: {
        get: route('GET', '/api/ai/profile', controllers.ai.profile.get),
        post: route('POST', '/api/ai/profile', controllers.ai.profile.post),
      },
      control: {
        get: route('GET', '/api/ai/control', controllers.ai.control.get),
        post: route('POST', '/api/ai/control', controllers.ai.control.post),
      },
      command: { post: route('POST', '/api/ai/command', controllers.ai.command.post) },
      chat: {
        get: route('GET', '/api/ai/chat', controllers.ai.chat.get),
        post: route('POST', '/api/ai/chat', controllers.ai.chat.post),
      },
    },
    game: {
      reset: { post: route('POST', '/api/game/reset', controllers.game.reset.post) },
      pause: { post: route('POST', '/api/game/pause', controllers.game.pause.post) },
    },
    player: {
      input: { post: route('POST', '/api/player/input', controllers.game.input.post) },
    },
  };
}

/** 便于检查/扩展：列出全部规范路由名称与方法路径。 */
export function listRoutes(routes) {
  const out = [];
  for (const [group, node] of Object.entries(routes)) {
    for (const [name, value] of Object.entries(node)) {
      if (typeof value.path === 'string') {
        out.push({ name: `${group}.${name}`, method: value.method, path: value.path });
        continue;
      }
      // 同一端点含多个方法时，名称带上方法键：ai.command.post / ai.profile.get ...
      for (const [methodKey, entry] of Object.entries(value)) {
        out.push({ name: `${group}.${name}.${methodKey}`, method: entry.method, path: entry.path });
      }
    }
  }
  return out;
}

export function createRouter(routes, { serveStatic, enableAliases = true } = {}) {
  const byPath = new Map();
  const register = (path, value) => {
    const entries = typeof value.path === 'string' ? [value] : Object.values(value);
    const methods = byPath.get(path) ?? {};
    for (const entry of entries) methods[entry.method] = entry.handler;
    byPath.set(path, methods);
  };

  for (const group of Object.values(routes)) {
    for (const node of Object.values(group)) {
      if (typeof node.path === 'string') register(node.path, node);
      else for (const entry of Object.values(node)) register(entry.path, entry);
    }
  }

  if (enableAliases) {
    for (const canonical of [...byPath.keys()]) {
      const alias = canonical === '/api' ? '/api/v1' : `/api/v1${canonical.slice('/api'.length)}`;
      byPath.set(alias, byPath.get(canonical));
    }
  }

  return async function dispatch(req, res, pathname) {
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      const methods = byPath.get(pathname);
      if (!methods) {
        throw new ApiError(404, 'NOT_FOUND', `未找到接口：${pathname}；可用接口见 GET /api`);
      }
      const handler = methods[req.method];
      if (!handler) {
        const allow = [...Object.keys(methods), 'OPTIONS'].join(', ');
        sendMethodNotAllowed(res, `${pathname} 不支持 ${req.method}，允许：${allow}`, allow);
        return;
      }
      await handler(req, res);
      return;
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendMethodNotAllowed(res, '静态资源只支持 GET / HEAD', 'GET, HEAD, OPTIONS');
      return;
    }
    return serveStatic(req, res, pathname);
  };
}
