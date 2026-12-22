// 启动入口：npm start 或 node server.js
// 可用环境变量：PORT（默认 3000）、HOST（默认 127.0.0.1，仅本机可访问）。
// 这里只做启动；环境读取、生命周期与主循环见 src/app/bootstrap.js。

import { runServer } from './src/app/bootstrap.js';

await runServer();
