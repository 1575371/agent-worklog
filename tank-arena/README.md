# 像素装甲 · PIXEL ARMOR

模仿《坦克大战》的简易可运行游戏原型：俯视角双坦对决，**玩家用键盘操控「赤焰」**，**「苍蓝」默认由内置程序 AI 自动移动与射击**；同时开放一套完整的 HTTP API，让**外部 AI 程序**可以查询状态、**显式接管**并操控苍蓝坦克（移动 / 停止 / 转向 / 开火 / 交还）。

零第三方依赖 · Node.js 18+ · 服务端权威 60Hz · 浏览器 Canvas 像素风界面 · **无网络也能完整游玩（自动降级 + 本地存档）**。

![游戏界面](docs/screenshot.png)

---

## 快速开始

```bash
cd tank-arena
npm start
# 打开 http://127.0.0.1:3000
```

无需 `npm install`（没有任何依赖）。可用环境变量：

| 变量 | 默认 | 说明 |
|---|---|---|
| `PORT` | `3000` | 服务端口，如 `PORT=3001 npm start` |
| `HOST` | `127.0.0.1` | 监听地址；默认仅本机可访问。设为 `0.0.0.0` 可被局域网访问（原型无鉴权，请自行加保护） |
| `DEEPSEEK_API_KEY` | 空 | 你的 DeepSeek API Key；**不填也能玩**，只是 `/api/ai/chat` 返回 503。也可写在 `config.local.json` |
| `DEEPSEEK_BASE_URL` | `https://api.deepseek.com` | DeepSeek 接口地址（代理 / 兼容网关时可改） |
| `DEEPSEEK_MODEL` | `deepseek-chat` | 调用的模型名，如 `deepseek-reasoner` |

`npm start` 会先执行一次 `npm run build`（生成离线包并与源码比对），再启动服务。

---

## 离线游玩与本地存档

**没有网络、没有服务也能玩**：对局由浏览器内置引擎（与服务端同一份规则代码）运行，不依赖任何在线登录、远程接口或网络资源。

| 场景 | 行为 |
|---|---|
| 打开 `public/offline.html`（双击即可） | 单文件离线版：不需要任何服务或网络，顶部提示「当前打开的是离线单文件版」 |
| 本地服务没启动 / 网络断开 | 启动时探测失败 → 自动切到离线模式，顶部横幅说明原因并提供「重试连接」 |
| 对局进行中掉线 | 用最后一帧状态在浏览器内**无缝续玩**（比分、位置、地图原样保留；苍蓝交还内置程序 AI） |
| 之前访问过页面（http） | Service Worker 缓存了界面外壳，断网后刷新仍能启动 |

**离线时联网功能如何降级**：外部 AI 控制台（`/api/ai/control`、`/api/ai/command`）需要本地服务，离线时按钮禁用并显示明确提示；接口文档弹窗也会标注「当前处于离线模式，HTTP 接口不可用」。核心玩法（移动 / 开火 / 暂停 / 重开 / 换图 / 结算）完全不受影响。

**本地存档**（全部写在浏览器 `localStorage`，不上传任何服务器）：

| 内容 | 说明 |
|---|---|
| 设置 | 音效、屏幕震动、自动存档开关、上次选择的地图、运行模式（自动 / 在线 / 离线） |
| 进度 | 场次、胜 / 负、胜率、当前与最佳连胜、每张地图的场次与最快获胜用时、最近 20 场战绩 |
| 进行中的一局 | 每 5 秒、切后台、关闭页面时自动保存；下次离线启动会询问「继续这一局 / 放弃并新开」 |

「存档与设置」面板可**导出 / 导入** JSON 存档、清除对局存档、清空全部本地数据。localStorage 不可用（隐私模式等）时自动退回内存兜底，并在界面上明确提示「本次进度不会保留」。

---


## 怎么玩

| 按键 | 作用 |
|---|---|
| `W A S D` 或 `↑ ← ↓ →` | 移动玩家坦克（最新按下的方向优先） |
| `空格` / `J` / `K` | 沿当前朝向开火（按住可连发，受冷却与场上 2 发上限限制） |
| `P` | 暂停 / 继续 |
| `R` | 重开对局（沿用当前地图） |

**规则速览**

- 20×15 对称竞技场，**默认对手是内置程序 AI**；双方各 3 点生命，先击毁对方 3 次者获胜；阵亡 1.6 秒后在出生点复活并获得短暂护盾。
- 内置 AI 状态机：**巡逻 → 追击 → 攻击**。它会用 BFS 绕到能对齐射击的位置，停车转向后开火；隔着砖墙时会把砖墙逐块打穿，隔着水域则直接对射。
- 画面右上角可**切换地图**（切换会立即重开一局）。

**地形**

| 字符 | 地形 | 坦克 | 炮弹 | 备注 |
|---|---|---|---|---|
| `.` | 空地 | 可通行 | 可飞越 | — |
| `B` | 砖墙 | 阻挡 | 阻挡 | 可被炮弹击毁 |
| `S` | 钢墙 | 阻挡 | 弹开 | 不可击毁 |
| `W` | 水域 | 阻挡 | **可飞越** | 可以隔河对射 |
| `G` | 草丛 | 可通行 | 可飞越 | 画面上遮蔽坦克（仅视觉，不影响 `/api/state`） |

**地图**（`GET /api/maps`，`POST /api/game/reset {"mapId":...}` 切换）

| `mapId` | 名称 | 特点 |
|---|---|---|
| `fortress`（默认） | 河谷要塞 | 中央纵向河流一分为二，只有四座桥可过，炮弹可隔河对射 |
| `maze` | 钢铁迷宫 | 大量钢墙 / 砖墙构成狭窄走廊，适合近距离缠斗 |
| `crossing` | 渡口 | 宽阔水域占据中央，上下两路与中路桥通行，草丛适合伏击 |

---

## 外部 AI 接入

所有接口都在 `http://127.0.0.1:3000` 下，完整字段、返回值与错误码见 **[`docs/API.md`](docs/API.md)**；对手控制机制的切换、状态输出与扩展方式见 **[`docs/CONTROL.md`](docs/CONTROL.md)**；机器可读描述见 [`docs/openapi.json`](docs/openapi.json) 或直接 `GET /api`。

![外部 AI 控制台接管演示](docs/screenshot-api.png)

*右侧「外部 AI 控制台」的每次点击都会真实调用 `POST /api/ai/control` 与 `POST /api/ai/command`：上图为接管后左转、开火、持续左移、再次开火的外部控制状态（`controlSource: "external"`）。*

### 核心接口

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api/state` | 查询完整状态：双方坦克、炮弹、`grid` 地图、`map` 元数据、规则、比分、事件 |
| `GET` | `/api/ai/capabilities` | **控制契约自发现**：模式、五条指令的参数 schema、状态字段、事件与 AI 预设 |
| `GET` · `POST` | `/api/ai/profile` | 查询 / 切换内置程序 AI 预设：`{"profileId":"balanced"\|"aggressive"\|"cautious"}` |
| `GET` | `/api/ai/control` | 查询苍蓝当前控制权：`mode` / `owner` / `sinceTick` / `aiProfileId` |
| `POST` | `/api/ai/control` | **显式接管 / 交还**：`{"mode":"external"\|"builtin","owner"?:"...","force"?:true}` |
| `POST` | `/api/ai/command` | 控制苍蓝：`move` / `stop` / `turn` / `fire` / `auto` |
| `GET` | `/api/maps` | 地图列表、默认地图、当前地图与地形图例 |
| `GET` | `/api/stream` | SSE 状态流（约 60Hz，界面实时渲染用） |
| `POST` | `/api/game/reset` | 重开对局；可选 `{"mapId":"maze"}` 切换地图；重开后控制权回到内置程序 AI |
| `POST` | `/api/game/pause` | 暂停 / 继续对局 `{"paused":true\|false}` |
| `GET` | `/api` · `/api/health` | 接口索引 / 健康检查 |

### 控制权：默认程序 AI，按需接管

对局一开始，苍蓝由**内置程序 AI** 托管（`controlSource: "builtin"`）。外部 AI 接入分两步：

```bash
# 1) 显式接管：内置 AI 立即挂起，坦克原地停下等待指令（不产生任何移动 / 开火）
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"external","owner":"my-bot"}'

# 2) 下发指令
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H "Content-Type: application/json" \
  -d '{"action":"move","direction":"left","durationMs":600}'

# 3) 交还给内置程序 AI
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"builtin"}'
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `mode` | `"external"` \| `"builtin"` | 必填。`external` 接管，`builtin` 交还内置程序 AI |
| `owner` | 字符串（1–32 字符） | 可选。登记控制者名称，出现在状态、事件与战报中 |
| `force` | 布尔 | 可选。已登记 `owner` 时，其他 `owner` 必须带 `force:true` 才能抢占，否则返回 `409 CONTROL_HELD` |

**控制权规则**

- 接管 / 交还**只切换控制权**，没有模拟副作用：暂停期间、苍蓝阵亡等待复活期间都可以切换；只有对局结束后拒绝（`409 GAME_OVER`）。
- 任意非 `auto` 指令仍会**隐式接管**（兼容旧客户端），接管状态跨复活保持。
- `POST /api/ai/command` 与控制接口同样接受可选的 `owner` / `force`，用于校验控制者身份。
- `auto` 指令等价于 `{"mode":"builtin"}`。
- 重开对局（`POST /api/game/reset`）会把控制权交回内置程序 AI 并清空 `owner`。
- 不设自动超时：外部接管后不会自动切回内置 AI，避免外部 AI 发送 `stop` 后被内置 AI “抢控”；退出时请显式交还（示例脚本已处理）。

### 五条控制指令

| 指令 | 请求体示例 | 行为 | `result` 返回 |
|---|---|---|---|
| `move` | `{"action":"move","direction":"left","durationMs":600}` | 设朝向并前进。`direction` 必填（`up/right/down/left`）；`durationMs` 可选（50–10000 整数，缺省表示持续移动直到 `stop`） | `{direction, durationMs, persistent}` |
| `stop` | `{"action":"stop"}` | 立即停止，保持朝向 | `{direction}` |
| `turn` | `{"action":"turn","direction":"left"}` | 原地转 90°（`left` 逆时针 / `right` 顺时针），同时停止移动 | `{relative, from, to}` |
| `fire` | `{"action":"fire"}` | 沿当前朝向开火；冷却 850ms，场上最多 2 发 | `{fired:true, bulletId}` 或 `{fired:false, reason:"cooldown"\|"max_bullets", retryInMs}` |
| `auto` | `{"action":"auto"}` | 交还内置程序 AI 托管 | `{builtinState, alreadyBuiltin}` |

**命令响应结构**：

```json
{
  "ok": true,
  "accepted": true,
  "commandSeq": 3,
  "action": "move",
  "controlSource": "external",
  "result": { "direction": "left", "durationMs": 600, "persistent": false },
  "tank": { "id": "ai", "x": 616.8, "y": 259.7, "direction": "left", "moving": true, "blocked": false, "controlOwner": "my-bot", "...": "..." },
  "tick": 1284,
  "matchId": 3
}
```

**错误结构**（统一）：`{"ok":false,"error":{"code":"TANK_DESTROYED","message":"...","details":{...}}}`  
参数错误返回 `400`；对局结束 / 暂停 / 苍蓝阵亡等待复活 / 控制权被其他 owner 持有返回 `409`。详细错误码表见 [`docs/API.md`](docs/API.md)。

### 对手预设与可插拔驱动

内置程序不再只有一套固定参数：`balanced`（标准，默认）、`aggressive`（激进）、`cautious`（稳健）三档预设都是**本地数据**，离线也生效。前端「存档与设置 → 对手预设」可直接切换；预设属于设置项，重开对局会保留并写入存档。

```bash
curl -X POST http://127.0.0.1:3000/api/ai/profile \
  -H "Content-Type: application/json" -d '{"profileId":"cautious"}'
```

接入自己的 AI 时，`examples/ai-driver.mjs` 演示了完整生命周期：发现能力 → 接管 → 读状态 → 决策 → 下发指令 → 交还。它的本地策略只读 `/api/state`、只写本机服务，不调用任何外部 AI；可选模型策略经 `/api/ai/chat` 调用 DeepSeek，未配置或调用失败会**自动降级为本地策略并给出提示**。指令表从 `capabilities` 动态读取，新增指令无需改客户端。细节见 [`docs/CONTROL.md`](docs/CONTROL.md)。

```bash
node examples/ai-driver.mjs --driver=local --duration=20000
node examples/ai-driver.mjs --driver=deepseek --duration=20000
```

### 可直接运行的示例

```bash
# 终端 A：启动游戏
npm start

# 终端 B：地图查询 → 显式接管 → 逐条演示全部指令 → 交还（约 4 秒）
node examples/demo-commands.mjs

# 终端 B：外部 AI 自动对战（BFS 寻路 + turn + 定时 move + fire，约 18 秒打完一局）
node examples/ai-bot.mjs --reset

# 终端 B：可插拔驱动（本地策略 / 可选 DeepSeek 策略）
node examples/ai-driver.mjs --driver=local --duration=20000
```

`examples/ai-bot.mjs` 只用公开接口（`GET /api/state`、`POST /api/ai/control`、`POST /api/ai/command`），不依赖任何内部状态；`--reset` 先重开一局，`--max-seconds` 限制时长，按 `Ctrl+C` 或超时会自动交还控制权。实测在默认地图上对静止玩家以 3:0 获胜。

---

## DeepSeek 模型接口（可选）

服务端内置一个调用 DeepSeek 模型的接口，**API Key 只从配置项读取，不写死在代码里**，也不会出现在任何响应或日志中。

**1. 填写 Key**（二选一，环境变量优先）

```bash
# 方式 A：环境变量（PowerShell 示例）
$env:DEEPSEEK_API_KEY = "sk-你的Key"
npm start
```

```json
// 方式 B：项目根目录新建 config.local.json（已加入 .gitignore，不会被提交）
{
  "deepseek": {
    "apiKey": "sk-你的Key",
    "model": "deepseek-chat",
    "baseUrl": "https://api.deepseek.com"
  }
}
```

其它可选项：`DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` / `DEEPSEEK_TIMEOUT_MS` / `DEEPSEEK_MAX_TOKENS`，以及用 `TANK_AI_CONFIG` 指定另一个配置文件路径。

**2. 调用模型**

```bash
# 查看接入状态（是否读到 Key、模型、Base URL；永远不返回 Key 本身）
curl http://127.0.0.1:3000/api/ai/chat

# 最小调用：prompt 简写等价于一条 user 消息
curl -X POST http://127.0.0.1:3000/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"prompt":"用一句话形容坦克大战的乐趣"}'

# 完整调用：system + user 消息，可选 temperature / maxTokens
curl -X POST http://127.0.0.1:3000/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"system","content":"你是坦克 AI"},{"role":"user","content":"左转还是开火？"}],"temperature":0.3,"maxTokens":128}'
```

响应：`{"ok":true,"provider":"deepseek","model":"deepseek-chat","reply":"...","finishReason":"stop","usage":{...},"durationMs":823}`。

**错误码**：未配置 Key `503 AI_NOT_CONFIGURED`（响应里附带配置方法）；参数非法 `400 INVALID_MESSAGES / INVALID_TEMPERATURE / INVALID_MAX_TOKENS`；DeepSeek 报错或网络失败 `502 AI_UPSTREAM_ERROR`；超时 `504 AI_TIMEOUT`。

**安全提示**：Key 只在服务端使用；客户端（`public/app.js`）不接触 Key，也不提供填写 Key 的输入框。完全离线模式下没有 HTTP 服务，该接口自然不可用。本地原型无鉴权且允许任意来源 CORS——服务运行期间，浏览器里的网页也能调用该接口并消耗你的 DeepSeek 额度；请不要使用 `HOST=0.0.0.0` 把它暴露到公网。

---

## 已实现的需求对照

| 需求 | 实现 |
|---|---|
| 模仿《坦克大战》的简易可运行原型 | 俯视角双坦对射 + 可破坏砖墙 / 钢墙 / 水域 / 草丛 + 炮弹 / 护盾 / 复活 / 先取 3 分；`npm start` 即玩 |
| 两个可移动对象，一个键盘控制，一个内置 AI 自动移动 | 玩家「赤焰」键盘输入；「苍蓝」由内置程序 AI（巡逻 / 追击 / 攻击）+ BFS 寻路自动移动、对齐、开火 |
| 游戏循环 | 服务端固定 60Hz 主循环（`src/server.js` 的 `startGameLoop` + `src/game.js` 的 `step()`），浏览器通过 SSE 实时渲染 |
| 移动控制 | 四向移动、最新按键优先、按住开火、失焦/断线 1.5s 自动松键；外部 `move` 支持持续与定时两种模式 |
| 边界与基础碰撞 | 竞技场四边夹紧；坦克 32×32 与 40px 网格地形 AABB 碰撞；坦克之间 AABB 阻挡；炮弹与边界/砖墙/钢墙/坦克/护盾碰撞（水域与草丛不挡弹）；出生点被占时延迟复活 |
| 供外部 AI 查询状态并操控第二个对象的 API | `GET /api/state` + `POST /api/ai/control`（接管 / 交还）+ `POST /api/ai/command`（`move` / `stop` / `turn` / `fire` / `auto`）；另有地图列表、SSE、reset、pause 与接口索引 |
| 明确接口方法、请求参数、返回值与控制指令 | 见上文速查与 `docs/API.md`；命令响应、错误码、状态闸门、字段表、curl 示例、接入建议均已写明 |
| 离线时由本地程序按预设逻辑驱动，并可接入 AI 控制 | 内置 FSM + BFS 程序 AI，三档本地预设可切换；`GET /api/ai/capabilities` 自发现控制契约，指令注册表可扩展；`GET/POST /api/ai/profile` 调参；`examples/ai-driver.mjs` 提供可插拔驱动与失败自动交还 |
| 地图更丰富 | 5 种地形 + 3 张对称且全连通的地图，可在界面或 API 中切换 |
| 无网络也能启动、进入并完成核心玩法 | 浏览器内置引擎（`src/local-host.js`）与单文件离线版 `public/offline.html`；启动探测失败或对局中掉线自动降级并提示 |
| 本地保存和读取进度与设置 | `localStorage` 保存设置、战绩与进行中的一局；自动存档 + 续玩询问；可导出 / 导入 / 清除 |
| 不强制依赖在线登录、远程接口或网络资源 | 无登录、无远程依赖；联网功能只有「外部 AI 的 HTTP 接口」与可选的 DeepSeek 模型接口，离线时禁用并给出明确提示 |
| 配置里填写 DeepSeek API Key 后即可调用模型 | `GET /api/ai/chat` 查询接入状态，`POST /api/ai/chat` 转发到 DeepSeek；Key 由 `DEEPSEEK_API_KEY` 或 `config.local.json` 提供，不硬编码、不回显 |

---

## 项目结构

```
tank-arena/
├── server.js                 启动入口（PORT / HOST）
├── package.json              零依赖；scripts: build / start / dev / test / demo:ai
├── tools/
│   └── build-offline.mjs       生成 engine.bundle.js 与 offline.html，并用沙箱比对源码
├── src/
│   ├── app/                   应用层：bootstrap.js（环境 / 生命周期）、create-app.js（装配六层）
│   ├── config/                配置层：constants / terrain / maps / rules / ai-profiles / ai-model-config
│   ├── core/                  核心域：game / builtin-ai / geometry / commands / control-schema / errors / local-host
│   ├── data/                  数据访问层：match-store.js（对局存档）、browser-store.js（本地存储）
│   ├── services/              服务层：game-service（对局用例）、ai-model-service（模型调用）、asset-service（静态资源）
│   ├── http/                  路由 / 控制器：router.js（集中命名路由表 + v1 别名）、sse-hub.js
│   │   ├── controllers/       meta / state / ai / game 四组薄控制器
│   │   └── middleware/        validate（统一校验）/ response（统一响应）/ error-handler（统一错误）
│   └── *.js（14 个）           兼容层：旧导入路径纯 re-export 到上述六层，测试 / 示例 / 打包器继续可用
├── public/
│   ├── index.html            界面结构（战场 / 单位 / 控制台 / 战报 / 文档弹窗）
│   ├── styles.css            深色街机风样式与响应式布局
│   ├── app.js                Canvas 渲染、音效、输入、在线/离线双后端、存档与设置面板
│   ├── engine.bundle.js       构建产物：引擎经典脚本（file:// 可加载）
│   ├── offline.html           构建产物：单文件离线版（双击即玩）
│   ├── manifest.webmanifest   PWA 清单
│   ├── sw.js                  Service Worker（network-first，只缓存静态外壳）
│   └── favicon.svg
├── examples/
│   ├── demo-commands.mjs     接管 → 指令演示 → 交还
│   ├── ai-bot.mjs            外部 AI 自动对战示例（仅用公开 API）
│   └── ai-driver.mjs         可插拔驱动（本地启发式 / 可选 DeepSeek，失败自动降级）
├── docs/
│   ├── CONTROL.md            对手控制机制：切换、状态输出、扩展指南
│   ├── API.md                完整接口文档
│   ├── DESIGN.md             设计档案（核心循环、地图、AI、数值、二选一决策、路线图）
│   ├── openapi.json          OpenAPI 3.0 描述
│   ├── screenshot.png        界面截图（在线：键盘对战内置程序 AI）
│   ├── screenshot-api.png     界面截图（外部 AI 控制台接管）
│   ├── screenshot-offline.png 界面截图（离线模式横幅与降级提示）
│   ├── screenshot-save.png    界面截图（存档与设置面板）
│   └── screenshot-control.png 界面截图（对手预设切换、外部接管与交还）
└── test/
    ├── engine.test.mjs       15 项引擎单元测试
    ├── api.test.mjs           9 项接口集成测试
    ├── deepseek.test.mjs      4 项 DeepSeek 配置与调用测试（本地假上游，不消耗真实额度）
    ├── control.test.mjs       9 项控制机制测试（契约 / 注册表 / 预设 / 离线宿主 / 驱动）
    └── offline.test.mjs       14 项离线能力测试（存档 / 本地宿主 / 本地存储 / 打包产物）
```

### 架构一览

```
键盘 ──POST /api/player/input──┐
                               ▼
浏览器 ◄──SSE /api/stream── [ Node 服务 · Game 60Hz · BuiltinAI ]
  │                            ▲
  └─ 外部 AI 控制台按钮 ────────┘（与外部 AI 走同一套 /api/ai/control + /api/ai/command）
外部 AI ──GET /api/state · POST /api/ai/control · POST /api/ai/command──► 同一份权威状态
本机程序 ──POST /api/ai/chat──► [ Node 服务 · ai-config + deepseek ] ──Bearer Key──► DeepSeek API
                                                                       Key 来自环境变量 / config.local.json

离线（服务不可达 / 掉线 / 打开 offline.html）：
浏览器 ──► [ LocalHost · Game 60Hz · BuiltinAI ]（同一份引擎代码，无网络）
   └─ localStorage：设置 / 战绩 / 进行中的一局
```

- **服务端权威**：游戏状态只在 Node 服务中运行；浏览器和外部 AI 都是客户端。外部 AI 不需要打开浏览器页面，终端进程即可接管并打完一局。
- **为什么选服务端权威而不是纯前端**：纯前端 + 本地桥接会让外部 AI 依赖浏览器常驻，且难以做确定性测试；服务端权威让 REST 接口成为一等公民。两种方案的完整对比见 [`docs/DESIGN.md`](docs/DESIGN.md)。

### 应用程序式分层（v1.3.0-refactor）

根 `server.js` 只做启动；六层职责单一，依赖方向由外向内：

```
server.js（入口）
  → src/app（装配 / 生命周期）
    → src/http（路由 · 控制器 · 中间件 · SSE） → src/services（用例编排）
      → src/core（纯游戏逻辑，不依赖 HTTP） → src/config（常量 / 地图 / 预设）
      → src/data（存档 / 本地存储访问）
```

- **路由集中命名**：`src/http/router.js` 用 `ROUTES.state.get`、`ROUTES.ai.command.post` 等规范名管理 13 个原端点，新增 `/api/v1/*` 同款别名（原路径与响应完全不变，未知 `/api` 路径仍 404）。
- **统一 API 处理**：`validate` 统一 body 读取（16KB 上限 / 非法 JSON / 非对象）与必填字段，`response` 统一 JSON 输出，`error-handler` 统一 ApiError → 状态码 / 405 Allow / 500 兜底。游戏语义仍只由引擎裁决，在线与离线一致。
- **兼容层**：14 个旧 `src/*.js` 路径是纯 re-export，测试、示例、离线打包器无需改动即可继续工作。

---

## 测试

```bash
npm test
```

- `test/engine.test.mjs`（15 项）：初始快照（含地图元数据与地形图例）、四向边界、钢墙挡弹 / 砖墙可击毁、水域挡车不挡弹与草丛通行、地图合法 / 对称 / 连通 / 切换、坦克碰撞、输入优先级与超时、`move/stop/turn/fire/auto` 完整闭环、参数校验、冷却与炮弹上限、暂停 / 阵亡 / 结束 / 重开、外部接管跨复活、三张地图上的内置 AI 行为、控制权接口（接管 / 交还 / owner 锁 / 抢占 / 校验）、重开后回到程序 AI。
- `test/offline.test.mjs`（14 项）：存档往返与脏数据修正、断线降级恢复、非法存档一律 400 且不污染引擎、本地宿主主循环与接口形状、默认定时器包装（防浏览器 `Illegal invocation`）、本地存储的清洗 / 去重 / 导入导出 / 不可用兜底、打包产物与源码一致性、离线单文件无外部引用、Service Worker 不缓存 API。
- `test/api.test.mjs`（9 项）：`/api` 索引、健康检查、状态结构与 CORS、地图列表与切换、`/api/ai/control` 查询 / 接管 / 抢占 / 校验、静态资源 / 405 / 404 / 路径穿越防护、真实 60Hz 循环下的外部指令全流程、错误码、暂停 / 恢复 / 重开、玩家输入接口、SSE 流。
- `test/deepseek.test.mjs`（4 项）：配置优先级（环境变量 > `config.local.json`）与坏 JSON 报错、未配置 Key 时状态接口不泄露密钥且调用返回 503、配置后转发成功（本地假上游校验请求头 / 模型 / 参数 / 返回结构）、上游 401 映射为 502 与超时映射为 504。

- `test/control.test.mjs`（9 项）：契约自发现、HTTP 新接口、指令注册表扩展、AI 预设切换与存档、稳健档不打穿砖墙、离线宿主同形接口、控制客户端 owner 锁、本地策略 / 模型应答校验 / 未配置降级。
- `test/refactor.test.mjs`（5 项，分层重构新增）：兼容层同一性、命名路由表 13 端点 / 16 条 method+path、v1 别名与未知路径 404、统一 body 校验错误码、统一错误处理与 headersSent 保护。

当前结果：**56 / 56 通过**（约 1.3 秒）。重构前后 27 项 API 契约（状态码 / 响应结构 / 错误码 / CORS / Allow）逐字段一致，由 `.tmp/compare-baseline.mjs` 验证；真实浏览器交互（加载 / 移动 / 暂停 / 恢复 / 重开 / 接管 / 交还）与离线单文件零网络请求均通过。

---

## 已知限制

- 本地原型**没有鉴权与限流**，默认仅监听 `127.0.0.1`；不要直接暴露到公网。`owner` 只是协作标记，不是安全凭证。
- 草丛只影响画面：外部 AI 仍能从 `/api/state` 读到完整坐标（没有战争迷雾）。
- 单人键盘 + AI 对战，不含联机 / 触屏虚拟按键。
- 移动为四向单轴 AABB，不支持斜向或平滑旋转；`turn` 是 90° 瞬时转向（无转身动画）。
- 音效由 WebAudio 合成，需一次用户交互后才能播放（浏览器自动播放策略）。
- 离线引擎由浏览器定时器驱动：标签页切到后台时浏览器会节流定时器，对局会变成慢动作而不是暂停；切回前台自动恢复。
- Service Worker 只在 http(s) 下生效，且需要先在线访问过一次；完全离线的首选是 `public/offline.html`。
- 离线模式下外部 AI 无法接入（没有 HTTP 服务），这是设计上的显式降级。
- DeepSeek 接口需要能访问 `api.deepseek.com`（或你配置的 Base URL）并消耗你自己的额度；离线模式与未配置 Key 时该接口不可用，不影响正常对局。

## 下一步（可选方向）

- **A · 深化玩法**：难度档位、道具（护盾 / 加速 / 双发）、随机地图生成、触屏操作。
- **B · 强化接入**：API Token 鉴权与限流、多房间实例、WebSocket 双向控制、外部 AI 擂台与回放（基于 `events` 重放）。

设计细节、数值理由与复访钩子见 [`docs/DESIGN.md`](docs/DESIGN.md)。
