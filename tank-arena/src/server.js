// 兼容层：旧路径 `./server.js` 继续导出 v1.3.0 的启动/装配 API。
// 实现已拆到 app/bootstrap.js、app/create-app.js 与 http/controllers/meta-controller.js。
// 测试、示例、基线脚本与打包器均可继续使用此路径。

export { DEFAULT_PUBLIC_DIR, DEFAULT_HOST, DEFAULT_PORT, startGameLoop, startTankServer, readServerEnv, runServer } from './app/bootstrap.js';
export { createApp } from './app/create-app.js';
export { apiIndex } from './http/controllers/meta-controller.js';
