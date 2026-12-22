// 应用启动层：环境读取、服务器生命周期、固定步长主循环与 CLI 入口。
// 不处理任何请求细节；装配交给 create-app.js。

import { Game } from '../core/game.js';
import { loadAiConfig } from '../config/ai-model-config.js';
import { SERVICE_NAME, SERVICE_VERSION, TICK_MS } from '../config/constants.js';
import { createApp, DEFAULT_PUBLIC_DIR } from './create-app.js';

export { DEFAULT_PUBLIC_DIR };
export const DEFAULT_HOST = '127.0.0.1';
export const DEFAULT_PORT = 3000;

/**
 * 固定步长主循环：每 8ms 检查一次，按 60Hz 追赶模拟 tick。
 * 暂停 / 对局结束时清空累积时间，恢复后不会“补帧”。
 */
export function startGameLoop(game, onTick, checkMs = 8) {
  let last = performance.now();
  let acc = 0;
  let stopped = false;
  const timer = setInterval(() => {
    if (stopped) return;
    const now = performance.now();
    acc += Math.min(Math.max(0, now - last), 250);
    last = now;
    let steps = 0;
    while (acc >= TICK_MS && steps < 6) {
      if (!game.step()) {
        acc = 0;
        break;
      }
      steps += 1;
      acc -= TICK_MS;
    }
    if (steps >= 6) acc = 0;
    onTick?.();
  }, checkMs);
  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}

export async function startTankServer({
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  publicDir = DEFAULT_PUBLIC_DIR,
  autoLoop = true,
  heartbeatMs = 15000,
  aiConfig = loadAiConfig(),
  game = new Game(),
} = {}) {
  const app = createApp(game, { publicDir, heartbeatMs, aiConfig });
  await new Promise((resolve, reject) => {
    const onError = (err) => {
      app.server.off('listening', onListening);
      reject(err);
    };
    const onListening = () => {
      app.server.off('error', onError);
      resolve();
    };
    app.server.once('error', onError);
    app.server.once('listening', onListening);
    app.server.listen(port, host);
  });

  const actualPort = app.server.address().port;
  const loop = autoLoop ? startGameLoop(game, () => app.broadcast(false)) : null;

  let closed = false;
  async function close() {
    if (closed) return;
    closed = true;
    loop?.stop();
    app.closeSse();
    await new Promise((resolve) => {
      app.server.close(() => resolve());
      app.server.closeAllConnections?.();
    });
  }

  const displayHost = host === '0.0.0.0' || host === '::' ? '127.0.0.1' : host;
  return {
    game,
    app,
    server: app.server,
    host,
    port: actualPort,
    baseUrl: `http://${displayHost}:${actualPort}`,
    aiConfigured: aiConfig.configured,
    close,
  };
}

/** 读取 CLI 环境变量；PORT 非法时抛错，由 runServer 输出既有提示。 */
export function readServerEnv(env = process.env) {
  const host = env.HOST || DEFAULT_HOST;
  const portRaw = env.PORT ?? String(DEFAULT_PORT);
  const port = Number(portRaw);
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    const err = new Error(`无效的 PORT：${portRaw}（应为 0–65535 的整数）`);
    err.code = 'INVALID_PORT';
    err.portRaw = portRaw;
    throw err;
  }
  return { host, port, portRaw };
}

/** CLI 入口：启动、打印提示、注册优雅关闭。由根目录 server.js 调用。 */
export async function runServer(env = process.env) {
  let envConfig;
  try {
    envConfig = readServerEnv(env);
  } catch (err) {
    console.error(err.message);
    process.exit(1);
  }
  const { host, port } = envConfig;

  try {
    const handle = await startTankServer({ host, port });
    const base = handle.baseUrl;

    console.log('');
    console.log(`  ${SERVICE_NAME} v${SERVICE_VERSION}  ·  像素装甲：双坦对决原型`);
    console.log(`  游戏页面   ${base}/`);
    console.log(`  状态查询   GET  ${base}/api/state`);
    console.log(`  外部控制   POST ${base}/api/ai/command`);
    console.log(
      `  DeepSeek   ${
        handle.aiConfigured
          ? `已配置 · POST ${base}/api/ai/chat`
          : '未配置（设置 DEEPSEEK_API_KEY 或在 config.local.json 填写 Key）'
      }`,
    );
    console.log(`  接口索引   GET  ${base}/api`);
    if (host !== '127.0.0.1' && host !== 'localhost') {
      console.log(`  监听地址   ${host}:${handle.port}（对外暴露时请自行增加鉴权）`);
    }
    console.log('  按 Ctrl+C 停止服务');
    console.log('');

    let closing = false;
    const shutdown = async (signal) => {
      if (closing) return;
      closing = true;
      console.log(`\n收到 ${signal}，正在关闭服务…`);
      try {
        await handle.close();
      } catch (err) {
        console.error('关闭服务时出错：', err);
      }
      process.exit(0);
    };
    process.on('SIGINT', () => void shutdown('SIGINT'));
    process.on('SIGTERM', () => void shutdown('SIGTERM'));
  } catch (err) {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用。请换一个端口，例如：PORT=3001 npm start`);
    } else {
      console.error('启动失败：', err);
    }
    process.exit(1);
  }
}
