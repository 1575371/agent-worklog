#!/usr/bin/env node
// 构建离线产物（零依赖）：
//
//   1) public/engine.bundle.js
//      把 src/ 下的引擎模块打成一个经典脚本（IIFE），暴露 window.TankArenaEngine。
//      之所以不用原生 ES module：浏览器在 file:// 下会以 CORS 拦截外部模块脚本，
//      单文件离线版必须能在双击打开时正常加载引擎。
//
//   2) public/offline.html
//      单文件离线版：内联 CSS、引擎包与 app.js，不引用任何外部资源。
//
// 构建后会在 vm 沙箱里执行一次打包结果，并与 ESM 源码逐字段比对快照，
// 两条代码路径（在线服务端 / 离线浏览器）规则不一致时直接构建失败。

import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const PUBLIC = path.join(ROOT, 'public');

/** 依赖顺序无关紧要（__require 按需解析），这里只是固定输出顺序便于 diff。 */
// 分层重构后源码移到 src/{config,core,data}/ 子目录；这里登记真实文件路径。
const MODULES = [
  'config/constants.js',
  'config/terrain.js',
  'config/maps.js',
  'config/rules.js',
  'config/ai-profiles.js',
  'core/errors.js',
  'core/geometry.js',
  'core/control-schema.js',
  'core/commands.js',
  'core/builtin-ai.js',
  'core/game.js',
  'data/match-store.js',
  'core/local-host.js',
  'data/browser-store.js',
];

// 包内模块 id 沿用历史约定（文件名）；跨目录文件名必须唯一，main() 会校验。
const moduleId = (file) => path.posix.basename(file);
const MODULE_IDS = new Set(MODULES.map(moduleId));

function resolveImportId(fromFile, spec) {
  const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), spec));
  const id = path.posix.basename(resolved);
  if (!MODULE_IDS.has(id)) throw new Error(`${fromFile}: 无法解析 import '${spec}'（模块 id：${id}）`);
  return id;
}

function transformModule(filename, code) {
  const exported = [];
  let out = code;

  // import { a, b as c } from './x.js'  →  const { a, b: c } = __require('x.js');
  out = out.replace(/import\s*\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"];?/g, (_m, names, from) => {
    const id = resolveImportId(filename, from);
    const list = names
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map((s) => s.replace(/\s+as\s+/, ': '));
    return `const { ${list.join(', ')} } = __require('${id}');`;
  });

  // export const X / export function f / export class C  →  去掉 export 并登记导出名
  out = out.replace(/export\s+(const|let|var|function|class)\s+([A-Za-z0-9_$]+)/g, (_m, kind, name) => {
    exported.push(name);
    return `${kind} ${name}`;
  });

  // export { a, b }
  out = out.replace(/export\s*\{([\s\S]*?)\};?/g, (_m, names) => {
    names
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((n) => exported.push(n));
    return '';
  });

  if (/^\s*(import|export)\s/m.test(out)) {
    throw new Error(`${filename}: 存在未处理的 import / export 语法`);
  }

  const tail = exported.map((n) => `  __exports.${n} = ${n};`).join('\n');
  return `__modules['${moduleId(filename)}'] = function (__exports, __require) {\n${out}\n${tail}\n};`;
}

function buildBundle(sources) {
  const body = MODULES.map((f) => transformModule(f, sources[f])).join('\n\n');
  const assign = MODULES.map((f) => `  Object.assign(api, __require('${moduleId(f)}'));`).join('\n');
  return `/* 自动生成：npm run build —— 请勿手改，源码在 src/ */
(function () {
  'use strict';
  var __modules = {};
  var __cache = {};
  function __require(id) {
    if (!__cache[id]) {
      if (!__modules[id]) throw new Error('缺少模块：' + id);
      var exports = {};
      __cache[id] = exports;
      __modules[id](exports, __require);
    }
    return __cache[id];
  }

${body}

  var api = {};
${assign}
  var g = typeof window !== 'undefined' ? window : globalThis;
  g.TankArenaEngine = api;
})();
`;
}

/** 在沙箱里跑一遍打包结果，确认与源码引擎行为一致。 */
async function verifyBundle(bundleCode) {
  const sandbox = {
    window: {},
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    performance,
  };
  vm.createContext(sandbox);
  vm.runInContext(bundleCode, sandbox, { filename: 'engine.bundle.js' });

  const api = sandbox.window.TankArenaEngine;
  if (!api || typeof api.Game !== 'function') throw new Error('打包结果未暴露 TankArenaEngine.Game');
  for (const name of ['LocalHost', 'SaveStore', 'serializeGame', 'restoreGame', 'MAPS', 'DEFAULT_MAP_ID']) {
    if (api[name] === undefined) throw new Error(`打包结果缺少导出：${name}`);
  }

  const { Game } = await import(pathToFileURL(path.join(SRC, 'game.js')).href);
  const bundled = new api.Game({ mapId: 'crossing' });
  const source = new Game({ mapId: 'crossing' });
  for (const g of [bundled, source]) g.setPlayerInput(['right', 'fire']);
  for (let i = 0; i < 300; i++) {
    bundled.step();
    source.step();
  }
  const a = bundled.snapshot();
  const b = source.snapshot();
  delete a.serverTime;
  delete b.serverTime;
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error('打包引擎与源码引擎的模拟结果不一致');
  }

  // 存档往返：打包版本同样可用
  const save = api.serializeGame(bundled);
  const restored = new api.Game();
  api.restoreGame(restored, JSON.parse(JSON.stringify(save)));
  if (restored.tick !== bundled.tick || restored.mapId !== bundled.mapId) {
    throw new Error('打包引擎的存档往返失败');
  }

  // 本地存储：用一个内存 storage 走一遍
  const mem = new Map();
  const storage = {
    getItem: (k) => (mem.has(k) ? mem.get(k) : null),
    setItem: (k, v) => mem.set(k, String(v)),
    removeItem: (k) => mem.delete(k),
  };
  const store = new api.SaveStore(storage);
  store.saveSettings({ sound: false, connection: 'offline' });
  const recorded = store.recordMatch({
    matchKey: 'verify',
    mapId: 'crossing',
    winner: 'player',
    playerScore: 3,
    aiScore: 1,
    durationMs: 40000,
    mode: 'offline',
  });
  if (!recorded.recorded || store.loadSettings().sound !== false) {
    throw new Error('打包版本的本地存储行为异常');
  }
}

function escapeInlineScript(code) {
  return code.replace(/<\/script/gi, '<\\/script');
}

async function buildOfflineHtml(bundleCode) {
  const [html, css, app, favicon] = await Promise.all([
    fs.readFile(path.join(PUBLIC, 'index.html'), 'utf8'),
    fs.readFile(path.join(PUBLIC, 'styles.css'), 'utf8'),
    fs.readFile(path.join(PUBLIC, 'app.js'), 'utf8'),
    fs.readFile(path.join(PUBLIC, 'favicon.svg'), 'utf8'),
  ]);

  const markers = {
    icon: '<link rel="icon" href="/favicon.svg" type="image/svg+xml" />',
    manifest: '<link rel="manifest" href="/manifest.webmanifest" />',
    styles: '<link rel="stylesheet" href="/styles.css" />',
    engine: '<script src="/engine.bundle.js"></script>',
    app: '<script type="module" src="/app.js"></script>',
  };
  for (const [key, marker] of Object.entries(markers)) {
    if (!html.includes(marker)) throw new Error(`index.html 缺少构建标记（${key}）：${marker}`);
  }

  const faviconData = `data:image/svg+xml;base64,${Buffer.from(favicon, 'utf8').toString('base64')}`;
  const banner = '<!-- 自动生成：npm run build —— 单文件离线版，源码见 public/index.html、public/app.js、public/styles.css 与 src/ -->';

  // 注意：替换内容里含 $（模板字符串），必须用函数形式避免被当作替换模式解析
  return (
    html
      .replace('<!DOCTYPE html>', () => `<!DOCTYPE html>\n${banner}`)
      .replace(markers.icon, () => `<link rel="icon" href="${faviconData}" type="image/svg+xml" />`)
      .replace(markers.manifest, () => '')
      .replace(markers.styles, () => `<style>\n${css}\n</style>`)
      .replace(
        markers.engine,
        () =>
          `<script>window.__TANK_OFFLINE_FILE__ = true;</script>\n  <script>\n${escapeInlineScript(bundleCode)}\n</script>`,
      )
      .replace(
        markers.app,
        () => {
          // 单文件版在静态托管子目录下不应注册站点根路径的 Service Worker。
          const offlineApp = app.replace(
            /if \(\s*'serviceWorker' in navigator &&[\s\S]*?\n\}/,
            () => `if (false) { /* 单文件离线版不注册 Service Worker */ }`,
          );
          return `<script type="module">\n${escapeInlineScript(offlineApp)}\n</script>`;
        },
      )
  );
}

async function main() {
  const ids = MODULES.map(moduleId);
  if (new Set(ids).size !== ids.length) throw new Error('打包模块 id（文件名）重复，请调整模块划分');
  const sources = {};
  for (const file of MODULES) {
    sources[file] = await fs.readFile(path.join(SRC, file), 'utf8');
  }

  const bundleCode = buildBundle(sources);
  await verifyBundle(bundleCode);
  const offlineHtml = await buildOfflineHtml(bundleCode);

  if (/https?:\/\/(?!127\.0\.0\.1|localhost)[^\s"'<>)]+\.(?:js|css|png|jpg|svg|woff2?)/i.test(offlineHtml)) {
    throw new Error('离线单文件版引用了外部资源');
  }

  await fs.writeFile(path.join(PUBLIC, 'engine.bundle.js'), bundleCode, 'utf8');
  await fs.writeFile(path.join(PUBLIC, 'offline.html'), offlineHtml, 'utf8');

  const kb = (n) => `${(Buffer.byteLength(n, 'utf8') / 1024).toFixed(1)} KB`;
  console.log(`[build] engine.bundle.js  ${kb(bundleCode)}（${MODULES.length} 个模块，已与源码比对一致）`);
  console.log(`[build] offline.html       ${kb(offlineHtml)}（单文件离线版）`);
}

main().catch((err) => {
  console.error('[build] 失败：', err.message);
  process.exitCode = 1;
});
