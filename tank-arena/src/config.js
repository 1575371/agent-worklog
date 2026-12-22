// 兼容层：旧路径 `./config.js` 继续可用，真实实现已拆到 src/config/ 分层目录。
// 新代码请直接从 config/constants.js、config/terrain.js、config/maps.js、config/rules.js 导入。

export * from './config/constants.js';
export * from './config/terrain.js';
export * from './config/maps.js';
export * from './config/rules.js';
