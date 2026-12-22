# 外部 AI 接口文档 · Tank Arena API v1.3.0

服务名：`tank-arena` · 默认地址：`http://127.0.0.1:3000`  
机器可读索引：`GET /api` · OpenAPI 3.0：`docs/openapi.json`

外部 AI 只通过 HTTP 接口与游戏交互：**查询状态**用 `GET /api/state`，**接管 / 交还控制权**用 `POST /api/ai/control`，**操控第二辆坦克（AI · 苍蓝）**用 `POST /api/ai/command`。游戏模拟由服务端以固定 60Hz 运行，外部程序不需要、也不能直接修改游戏内存。

默认对手是**内置程序 AI**（`controlSource: "builtin"`）；外部 AI 先显式接管，再下发指令。控制契约可通过 `GET /api/ai/capabilities` 自发现，本地程序的行为预设可通过 `GET/POST /api/ai/profile` 切换；切换方式、状态输出与扩展指南见 [`docs/CONTROL.md`](./CONTROL.md)。

此外服务端还提供可选的 DeepSeek 模型接口：`GET /api/ai/chat` 查看接入状态，`POST /api/ai/chat` 调用模型；API Key 由服务端配置读取（`DEEPSEEK_API_KEY` 或 `config.local.json`），详见 7.8。

---

## 1. 设计约定

| 项目 | 约定 |
|---|---|
| 坐标系 | 左上角为原点，x 向右，y 向下；单位是逻辑像素，竞技场 `800 × 600` |
| 尺寸 | 坦克 `32 × 32`（`x,y` 为左上角，另提供 `centerX,centerY`）；炮弹 `8 × 8` |
| 方向 | `up`（上，y 减小）、`right`（右，x 增大）、`down`（下，y 增大）、`left`（左，x 减小） |
| 转向 | `turn` 为**原地旋转 90°**：`left` = 逆时针，`right` = 顺时针。转向会停止移动 |
| 移动 | 坦克每次只沿一个方向移动。`move` 会同时设置朝向并开始前进；被墙或另一辆坦克挡住时 `blocked=true`，但 `moving` 仍可为 `true` |
| 控制权 | 初始 `ai.controlSource = "builtin"`（内置程序 AI 托管）。`POST /api/ai/control {"mode":"external"}` 显式接管，`{"mode":"builtin"}` 交还；任意非 `auto` 指令也会隐式接管。外部接管状态会跨复活保持，重开对局后复位为 `builtin`（详见第 5 节） |
| 地形 | `.` 空地、`B` 砖墙（可击毁）、`S` 钢墙（不可击毁）、`W` 水域（挡车不挡弹）、`G` 草丛（可通行，画面上遮蔽坦克）。详见 4.2 与 4.5 |
| 模拟时间 | 固定 `60 tick/s`（`tickMs = 16.67`）。`durationMs` 按模拟时间扣减，暂停 / 对局结束时冻结；服务端以 tick 执行，定时移动精度约为 ±1 tick（±16.7ms） |
| 数据格式 | 请求与响应均为 `application/json; charset=utf-8`（SSE 除外）。错误响应统一为 `{"ok":false,"error":{"code":"...","message":"..."}}` |
| 鉴权 | 本地原型**无鉴权**，默认只监听 `127.0.0.1`。若通过 `HOST=0.0.0.0` 暴露到网络，请自行增加鉴权与限流 |

---

## 2. 快速开始

```bash
# 1) 查询完整状态
curl http://127.0.0.1:3000/api/state

# 2) 显式接管（默认对手是内置程序 AI；接管不会移动坦克）
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"external","owner":"my-bot"}'

# 3) 原地左转 90°
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H "Content-Type: application/json" \
  -d '{"action":"turn","direction":"left"}'

# 4) 向左定时移动 600ms（到期自动停止）
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H "Content-Type: application/json" \
  -d '{"action":"move","direction":"left","durationMs":600}'

# 5) 停止（保持当前朝向）
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H "Content-Type: application/json" \
  -d '{"action":"stop"}'

# 6) 开火
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H "Content-Type: application/json" \
  -d '{"action":"fire"}'

# 7) 把控制权交还给内置程序 AI
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"builtin"}'
```

> Windows PowerShell 中请使用 `Invoke-RestMethod`，或直接运行项目自带的 `node examples/demo-commands.mjs` / `node examples/ai-bot.mjs`。

---

## 3. 接口总览

| 方法 | 路径 | 说明 |
|---|---|---|
| `GET` | `/api` | 接口索引（机器可读，含指令摘要） |
| `GET` | `/api/health` | 健康检查 |
| `GET` | `/api/state` | **查询完整对局状态**（外部 AI 主入口） |
| `GET` | `/api/stream` | SSE 状态流：状态变化时每 tick 推送一帧（约 60Hz） |
| `GET` | `/api/ai/capabilities` | **控制契约自发现**：控制模式、指令参数 schema、状态字段、事件与 AI 预设；在线 / 离线同形 |
| `GET` · `POST` | `/api/ai/profile` | 查询 / 切换内置程序 AI 预设（本地行为参数，离线同样生效） |
| `GET` | `/api/ai/control` | **查询控制权**：`mode` / `owner` / `sinceTick` / `aiProfileId` |
| `POST` | `/api/ai/control` | **接管 / 交还控制权**：`{"mode":"external"|"builtin","owner"?:string,"force"?:boolean}` |
| `POST` | `/api/ai/command` | **控制 AI · 苍蓝**：`move` / `stop` / `turn` / `fire` / `auto` |
| `GET` | `/api/ai/chat` | **查询 DeepSeek 接入状态**：是否已配置 Key（不返回 Key）、模型、Base URL |
| `POST` | `/api/ai/chat` | **调用 DeepSeek 模型**：`{"messages":[...]}` 或 `{"prompt":"..."}`，Key 由服务端配置读取 |
| `GET` | `/api/maps` | 地图列表（`id` / `name` / `description`）、默认地图、当前地图与地形图例 |
| `POST` | `/api/game/reset` | 重开对局（重置地图、比分、位置，并把控制权交回内置程序 AI）；请求体可省略，可选 `{"mapId":"..."}` 切换地图 |
| `POST` | `/api/game/pause` | 暂停 / 继续对局，请求体 `{"paused":true}` 或 `{"paused":false}` |
| `POST` | `/api/player/input` | 浏览器键盘输入（玩家坦克），请求体 `{"keys":[...]}`；**外部 AI 请勿用它操控玩家** |

所有接口支持 CORS（`Access-Control-Allow-Origin: *`）与 `OPTIONS` 预检。

**版本化别名（v1.3.0-refactor 新增）**：上表每个端点都有等价的 `/api/v1/*` 别名（如 `/api/v1/state`、`/api/v1/ai/command`），指向同一处理器、返回完全相同的响应；引入新版本时可在路由表中增量迁移而不破坏旧路径。`GET /api` 的 `endpoints` 列表仍只列出原路径（保持既有契约）。未知 `/api` 路径依旧返回 `404 NOT_FOUND`。

**统一化处理（实现说明，不改变线上契约）**：路由集中在 `src/http/router.js` 的命名路由表；请求体读取（16KB 上限、空体、非法 JSON、非对象）与必填字段校验集中在 `validate` 中间件；JSON 响应由 `response` 中间件统一发送；`ApiError` / 405 `Allow` / 500 兜底由 `error-handler` 统一处理。游戏语义校验仍只由引擎裁决，因此在线与离线行为一致。

---

## 4. 查询状态 · `GET /api/state`

返回当前完整快照，HTTP 200。每次请求都会读取服务端最新状态。

### 4.1 响应示例（字段有删减）

```json
{
  "ok": true,
  "service": "tank-arena",
  "version": "1.3.0",
  "serverTime": 1797420000000,
  "matchId": 3,
  "tick": 1284,
  "simTimeMs": 21400,
  "phase": "playing",
  "paused": false,
  "winner": null,
  "arena": {
    "width": 800,
    "height": 600,
    "tileSize": 40,
    "cols": 20,
    "rows": 15,
    "spawns": {
      "player": { "col": 2, "row": 7, "centerX": 100, "centerY": 300, "direction": "right" },
      "ai": { "col": 17, "row": 7, "centerX": 700, "centerY": 300, "direction": "left" }
    }
  },
  "rules": {
    "tickRate": 60,
    "tickMs": 16.67,
    "maxHp": 3,
    "winsToMatch": 3,
    "tankSize": 32,
    "bulletSize": 8,
    "tankSpeed": { "player": 142, "ai": 112 },
    "fireCooldownMs": { "player": 420, "ai": 850 },
    "maxBullets": { "player": 2, "ai": 2 },
    "bulletSpeed": 430,
    "bulletTtlMs": 3000,
    "respawnDelayMs": 1600,
    "spawnInvulnerableMs": 1800,
    "hitInvulnerableMs": 500,
    "externalMoveMinMs": 50,
    "externalMoveMaxMs": 10000,
    "playerInputStaleMs": 1500
  },
  "map": {
    "id": "fortress",
    "name": "河谷要塞",
    "description": "中央纵向河流把战场一分为二：坦克只能走四座桥，炮弹却能隔河对射。",
    "terrain": [
      { "id": ".", "name": "空地", "tankPassable": true, "bulletPassable": true, "destructible": false, "conceals": false },
      { "id": "B", "name": "砖墙", "tankPassable": false, "bulletPassable": false, "destructible": true, "conceals": false },
      { "id": "S", "name": "钢墙", "tankPassable": false, "bulletPassable": false, "destructible": false, "conceals": false },
      { "id": "W", "name": "水域", "tankPassable": false, "bulletPassable": true, "destructible": false, "conceals": false },
      { "id": "G", "name": "草丛", "tankPassable": true, "bulletPassable": true, "destructible": false, "conceals": true }
    ]
  },
  "grid": [
    "..BB.....WW.....BB..",
    "..BB.....WW.....BB..",
    "....SS..G..G..SS....",
    "........WWWW........",
    ".BB.....WWWW.....BB.",
    ".BB..G..WWWW..G..BB.",
    "......G......G......",
    ".......B.SS.B.......",
    "......G......G......",
    ".BB..G..WWWW..G..BB.",
    ".BB.....WWWW.....BB.",
    "........WWWW........",
    "....SS..G..G..SS....",
    "..BB.....WW.....BB..",
    "..BB.....WW.....BB.."
  ],
  "tanks": {
    "player": {
      "id": "player", "name": "赤焰",
      "x": 84, "y": 284, "width": 32, "height": 32, "centerX": 100, "centerY": 300,
      "direction": "right", "moving": false, "blocked": false, "speed": 142,
      "hp": 3, "maxHp": 3, "alive": true, "score": 0,
      "fireCooldownMs": 0, "invulnerableMs": 0, "respawnMs": 0,
      "lastHitBy": null, "controlSource": "keyboard"
    },
    "ai": {
      "id": "ai", "name": "苍蓝",
      "x": 616.8, "y": 259.7, "width": 32, "height": 32, "centerX": 632.8, "centerY": 275.7,
      "direction": "left", "moving": false, "blocked": false, "speed": 112,
      "hp": 3, "maxHp": 3, "alive": true, "score": 0,
      "fireCooldownMs": 0, "invulnerableMs": 0, "respawnMs": 0,
      "lastHitBy": null, "controlSource": "external",
      "builtinState": null,
      "commandSeq": 4,
      "lastCommand": { "seq": 4, "action": "move", "direction": "left", "durationMs": 600, "tick": 1210 },
      "moveRemainingMs": 0,
      "controlOwner": "my-bot",
      "controlSinceTick": 1180
    }
  },
  "bullets": [
    {
      "id": 7, "owner": "ai", "x": 590, "y": 271.7, "width": 8, "height": 8,
      "centerX": 594, "centerY": 275.7, "direction": "left", "speed": 430, "ttlMs": 2850
    }
  ],
  "events": [
    { "seq": 41, "tick": 1210, "type": "brick_destroyed", "message": "砖墙被击毁", "owner": "ai", "x": 420, "y": 260, "col": 10, "row": 6 }
  ]
}
```

### 4.2 顶层字段

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | boolean | 恒为 `true`（HTTP 层成功标记） |
| `service` / `version` | string | `tank-arena` / `1.3.0` |
| `serverTime` | number | 服务器当前 Unix 时间戳（毫秒） |
| `matchId` | integer | 对局编号；服务器启动后第一局为 `1`，每次 `reset` 递增。外部 AI 可用它检测重开 |
| `tick` | integer | 当前对局已执行的模拟步数；重开归零；暂停与对局结束时停止增长 |
| `simTimeMs` | integer | 当前对局模拟时间，约等于 `tick × 1000 / 60` |
| `phase` | string | `playing`（进行中）或 `gameover`（已分胜负） |
| `paused` | boolean | 是否暂停 |
| `winner` | string \| null | `null`、`"player"` 或 `"ai"` |
| `aiProfile` | object | 当前内置程序 AI 预设：`{ id, name, description, params }`。`params` 含 `thinkMs`、`alignTolPx`、`blockedReplanMs`、`avoidTtlMs`、`shootThroughBrick`；完全本地，不依赖外部服务 |
| `arena` | object | `width, height, tileSize, cols, rows, spawns`。`spawns.player` / `spawns.ai` 给出 `col,row,centerX,centerY,direction` |
| `rules` | object | 本局规则与数值参数（见上例；外部 AI 可据此做提前量/冷却计算） |
| `map` | object | 当前地图：`id` / `name` / `description`，以及地形图例 `terrain[]`（每个地形含 `id, name, tankPassable, bulletPassable, destructible, conceals`） |
| `grid` | string[] | 15 行 × 20 列字符地图：`.` 空地、`B` 砖墙（可被炮弹击毁）、`S` 钢墙（不可击毁）、`W` 水域（挡车不挡弹）、`G` 草丛（可通行，仅画面遮蔽坦克）。砖墙被毁后对应字符变为 `.`；水域与草丛不会被击毁 |
| `tanks` | object | `{ player, ai }`，字段见下表 |
| `bullets` | object[] | 当前在场炮弹，字段见下表 |
| `events` | object[] | 最近 14 条事件（按发生顺序），字段见下表 |

### 4.3 坦克字段（`tanks.player` / `tanks.ai`）

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` / `name` | string | `player` / `赤焰`，`ai` / `苍蓝` |
| `x`, `y` | number | 左上角坐标（逻辑像素，保留两位小数） |
| `width`, `height` | number | 固定 `32, 32` |
| `centerX`, `centerY` | number | 中心点坐标，等于 `x + 16, y + 16` |
| `direction` | string | 当前朝向：`up / right / down / left` |
| `moving` | boolean | 是否处于移动意图中；被阻挡时仍可能为 `true` |
| `blocked` | boolean | 最近一次移动是否撞到边界、障碍或另一辆坦克；停下后为 `false` |
| `speed` | number | 基础速度（px/s）：玩家 `142`，AI `112` |
| `hp` / `maxHp` | integer | 当前生命 / 最大生命（3） |
| `alive` | boolean | 是否存活；阵亡后等待复活 |
| `score` | integer | 已击毁对方次数；先达到 `rules.winsToMatch`（3）者获胜 |
| `fireCooldownMs` | integer | 开火冷却剩余毫秒（向上取整） |
| `invulnerableMs` | integer | 无敌护盾剩余毫秒。开局/复活自带 `spawnInvulnerableMs`，非致命受击后获得 `hitInvulnerableMs`；护盾期间炮弹被吸收且不掉血 |
| `respawnMs` | integer | 阵亡时剩余复活毫秒；存活时为 `0` |
| `lastHitBy` | string \| null | 最近命中自己的坦克 id；复活后清空 |
| `controlSource` | string | 玩家恒为 `keyboard`；AI 为 `builtin`（内置 AI 托管）或 `external`（外部接管） |

**仅 `tanks.ai` 额外包含：**

| 字段 | 类型 | 说明 |
|---|---|---|
| `builtinState` | string \| null | 内置 AI 当前状态：`patrol`（巡逻）/ `chase`（追击）/ `attack`（攻击）。外部接管、阵亡或对局结束时为 `null` |
| `commandSeq` | integer | 已接受的外部指令序号（从 1 递增）。`auto` 以及因冷却/炮弹上限而未实际开火的 `fire` 也会占用序号；被 400/409 拒绝的请求不占用 |
| `lastCommand` | object \| null | 最近一条被接受的外部指令：`{ seq, action, direction, durationMs, tick }`。`direction` 对 `move` 是移动方向，对 `turn` 是相对转向 `left/right`，其他指令为 `null`；`durationMs` 仅定时移动有值；`tick` 为指令被接受时的对局 tick |
| `moveRemainingMs` | integer | 当前定时移动剩余毫秒；没有定时移动时为 `0` |
| `controlOwner` | string \| null | 外部控制者名称（通过 `/api/ai/control` 或指令的 `owner` 登记）；内置托管时为 `null` |
| `controlSinceTick` | integer | 当前控制权生效时的对局 tick |

### 4.4 炮弹与事件

**`bullets[]` 字段：**

| 字段 | 说明 |
|---|---|
| `id` | 本局内递增的炮弹编号 |
| `owner` | 发射者：`player` / `ai` |
| `x, y, width, height, centerX, centerY` | 位置与尺寸（8×8） |
| `direction` | 飞行方向 |
| `speed` | 飞行速度（px/s，`430`） |
| `ttlMs` | 剩余存活时间（毫秒；撞墙/命中/出界会提前移除） |

**`events[]` 字段：**

| 字段 | 说明 |
|---|---|
| `seq` | 全局递增事件序号（重开对局也不归零），适合做增量消费 |
| `tick` | 事件发生时的对局 tick |
| `type` | `match_start` / `external_takeover` / `builtin_resume` / `tank_hit` / `tank_destroyed` / `tank_respawn` / `brick_destroyed` / `steel_impact` / `wall_impact` / `shield_block` / `match_over` / `game_paused` / `game_resumed` |
| `message` | 中文可读描述（用于界面与日志） |
| 其他 | 随类型附带：`owner`（发射者/得分者）、`target`（受击/复活者）、`x,y`（效果坐标）、`col,row`（被毁砖墙格）、`controlOwner`（`external_takeover` 事件的控制者）、`winner`、`hp`、比分等 |

### 4.5 规则与碰撞补充

- 坦克移动为单轴 AABB 碰撞：先夹紧到竞技场边界，再沿运动轴夹紧到**坦克不可通行地形**（砖墙 / 钢墙 / 水域）边缘，最后与另一辆存活坦克做 AABB 阻挡；不会重叠。草丛与空地不阻挡坦克。
- 炮弹先判定是否出界，再判定是否进入**炮弹不可飞越的地形**（砖墙 / 钢墙）：砖墙被击毁并变为 `.`，钢墙只产生火花；**水域与草丛不挡炮弹**，可以隔河对射、穿过草丛。最后判定是否命中对方坦克。**紧贴砖墙后方的坦克不会被隔墙命中**。
- 草丛只在画面上遮蔽坦克（`conceals: true`）；`/api/state` 始终返回完整坐标，外部 AI 不受战争迷雾影响。
- 玩家与 AI 的炮弹都不会伤害自己；双方炮弹在空中不互相抵消。
- 炮弹命中护盾中的坦克时被吸收，产生 `shield_block` 事件，不扣血。
- 击毁对方 +1 分；达到 3 分后进入 `gameover`，场上炮弹清空、双方停下，此后所有控制指令返回 `409 GAME_OVER`，直到调用 `POST /api/game/reset`。
- 阵亡后 `respawnDelayMs`（1600ms）复活于出生点，获得 1800ms 护盾。外部接管状态跨复活保持；复活瞬间 `moving=false`，需要外部 AI 重新发送 `move`。若出生点被对方坦克占住，会以 150ms 为间隔重试。

---

## 5. 控制权 · `GET /api/ai/control` · `POST /api/ai/control`

**默认对手是内置程序 AI**：对局开始时苍蓝由内置程序 AI 托管（`controlSource: "builtin"`）。外部 AI 需要先**接管**，才能用 `POST /api/ai/command` 操控它。

### 5.1 查询当前控制权 · `GET /api/ai/control`

```json
{
  "ok": true,
  "mode": "builtin",
  "controlSource": "builtin",
  "owner": null,
  "sinceTick": 0,
  "changed": null,
  "builtinState": "chase",
  "alive": true,
  "phase": "playing",
  "paused": false,
  "tick": 1284,
  "matchId": 3,
  "tank": { "id": "ai", "...": "字段同 GET /api/state 的 tanks.ai" }
}
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `mode` / `controlSource` | string | `builtin`（内置程序 AI）或 `external`（外部 AI）；两个字段含义相同，便于不同习惯的客户端 |
| `owner` | string \| null | 外部控制者名称（未登记时为 `null`）；内置托管时恒为 `null` |
| `sinceTick` | integer | 当前控制权生效时的对局 tick |
| `changed` | boolean \| null | 仅 `POST` 返回：本次请求是否改变了控制权归属（来源或 `owner`）；`GET` 恒为 `null` |
| `builtinState` | string \| null | 内置 AI 状态：`patrol` / `chase` / `attack`；外部接管、阵亡或对局结束时为 `null` |
| `alive` / `phase` / `paused` / `tick` / `matchId` | — | 便于外部 AI 不必再查一次 `/api/state` |
| `tank` | object | 苍蓝坦克即时快照 |

### 5.2 接管 / 交还 · `POST /api/ai/control`

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `mode` | string | 是 | `external` = 接管；`builtin` = 交还内置程序 AI。非法值返回 `400 INVALID_MODE` |
| `owner` | string | 否 | 控制者名称，1–32 个非空字符（首尾空白会被去掉）。登记后写入 `tanks.ai.controlOwner` 与 `external_takeover` 事件 |
| `force` | boolean | 否 | 已登记 `owner` 时，其他 `owner` 必须带 `force: true` 才能抢占控制权，否则返回 `409 CONTROL_HELD` |

```bash
# 接管（推荐先做这一步）：内置 AI 立即挂起，坦克原地停下等待指令
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"external","owner":"my-bot"}'

# 交还
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H "Content-Type: application/json" \
  -d '{"mode":"builtin"}'
```

**语义说明**

- **接管（`external`）**：内置程序 AI 立即挂起（`builtinState` 变为 `null`），苍蓝原地停下并清除定时移动；**不产生任何移动或开火**。响应 `changed` 在来源由 `builtin` 变为 `external`、或 `owner` 发生变化时为 `true`。
- **交还（`builtin`）**：内置程序 AI 重新托管并立即决策（下一 tick 开始移动）。重复交还返回 `changed: false`。
- **无模拟副作用**：控制权切换不依赖对局是否暂停、苍蓝是否阵亡——这两种情况下都可以切换；只有对局结束（`phase = "gameover"`）时返回 `409 GAME_OVER`。
- **owner 锁**：若当前控制者登记了 `owner`，则
  - 携带**相同** `owner` 的请求正常通过；
  - 携带**不同** `owner` 的请求（接管、交还、`/api/ai/command` 均适用）必须带 `force: true`，否则 `409 CONTROL_HELD`，`details.owner` 给出当前持有者；
  - **不带** `owner` 的请求（兼容旧客户端）不触发锁。
- **隐式接管**：任意非 `auto` 的 `/api/ai/command` 指令仍会自动接管（并登记请求里的 `owner`，如有），因此旧客户端无需改动。
- **重开对局**：`POST /api/game/reset` 会把控制权交回内置程序 AI 并清空 `owner`。
- **`auto` 指令**：`{"action":"auto"}` 等价于 `{"mode":"builtin"}`，保留用于向后兼容。
- **不设自动超时**：外部接管后不会自动切回内置 AI；外部程序退出前请显式交还，避免苍蓝停在“外部控制但无人操作”的状态。

**错误码**

| HTTP | `error.code` | 触发条件 |
|---|---|---|
| 400 | `INVALID_JSON` | 请求体为空或不是合法 JSON |
| 400 | `INVALID_BODY` | JSON 不是对象 |
| 400 | `INVALID_MODE` | 缺少 `mode` 或不是 `external` / `builtin` |
| 400 | `INVALID_OWNER` | `owner` 不是非空字符串或超过 32 个字符 |
| 400 | `INVALID_FORCE` | `force` 不是布尔值 |
| 409 | `CONTROL_HELD` | 控制权由其他 `owner` 持有且未带 `force: true`；`details.owner` 为持有者 |
| 409 | `GAME_OVER` | 对局已结束 |

---

## 6. 控制指令 · `POST /api/ai/command`

### 6.1 请求格式

- Header：`Content-Type: application/json`
- Body：JSON 对象，必须包含 `action`。请求体上限 16KB。

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `action` | string | 是 | `move` / `stop` / `turn` / `fire` / `auto` |
| `direction` | string | 视指令 | `move` 时必填：`up` / `right` / `down` / `left`；`turn` 时必填：`left` / `right`；其他指令忽略 |
| `durationMs` | integer | 否 | 仅 `move` 使用：`50–10000` 的整数（毫秒）。缺省或 `null` 表示**持续移动**，直到 `stop`、新的移动/转向指令或 `auto`。非法值返回 `400 INVALID_DURATION` |
| `owner` | string | 否 | 控制者名称（1–32 字符）。隐式接管时登记为 `tanks.ai.controlOwner`；若控制权已由其他 `owner` 持有且未带 `force`，返回 `409 CONTROL_HELD` |
| `force` | boolean | 否 | 为 `true` 时允许从其他 `owner` 手中抢占控制权 |

### 6.2 `move` —— 移动（可定时或持续）

```json
{ "action": "move", "direction": "left", "durationMs": 600 }
```

- 设置朝向为 `direction` 并开始前进；首次非 `auto` 指令会触发外部接管（`controlSource: "external"`）。
- 带 `durationMs`：服务端按模拟时间扣减，到期自动 `moving=false`（同时 `moveRemainingMs=0`）。期间被墙/坦克挡住不会中止计时，`blocked` 会反映阻挡。
- 不带 `durationMs`（或为 `null`）：持续移动，直到收到 `stop`、`turn`、新的 `move` 或 `auto`。
- 若当前正在移动，`move` 会直接改朝向并继续移动（可理解为即时换向）。
- 响应 `result`：`{ "direction": "left", "durationMs": 600, "persistent": false }`；未指定时长时 `durationMs` 为 `null`、`persistent` 为 `true`。

```json
{
  "ok": true,
  "accepted": true,
  "commandSeq": 4,
  "action": "move",
  "controlSource": "external",
  "result": { "direction": "left", "durationMs": 600, "persistent": false },
  "tank": {
    "id": "ai", "x": 616.8, "y": 259.7, "centerX": 632.8, "centerY": 275.7,
    "direction": "left", "moving": true, "blocked": false,
    "controlSource": "external", "builtinState": null,
    "commandSeq": 4, "moveRemainingMs": 600,
    "lastCommand": { "seq": 4, "action": "move", "direction": "left", "durationMs": 600, "tick": 1210 }
  },
  "tick": 1210,
  "matchId": 3
}
```

> 响应中的 `tank` 是**指令被接受瞬间**的快照；实际位移与定时结束以之后查询的 `/api/state` 为准。

### 6.3 `stop` —— 停止

```json
{ "action": "stop" }
```

- 立即停止移动，保持当前朝向，清除定时移动。
- 若苍蓝原本由内置 AI 托管，`stop` 也会触发外部接管（但不会移动坦克），常用于“安静接管”。
- 响应 `result`：`{ "direction": "left" }`（当前朝向）。

### 6.4 `turn` —— 原地转向 90°

```json
{ "action": "turn", "direction": "left" }
```

- `left` = 逆时针旋转 90°，`right` = 顺时针旋转 90°；**同时停止移动**并清除定时移动。
- 旋转对照：

| 当前朝向 | `turn left` 结果 | `turn right` 结果 |
|---|---|---|
| `up` | `left` | `right` |
| `right` | `up` | `down` |
| `down` | `right` | `left` |
| `left` | `down` | `up` |

- 响应 `result`：`{ "relative": "left", "from": "left", "to": "down" }`；`tank.direction` 同步为新朝向。
- 需要掉头（180°）时发送两次 `turn`（同方向两次或左右各一次均可）。

### 6.5 `fire` —— 开火

```json
{ "action": "fire" }
```

- 沿当前朝向发射一枚炮弹（不影响当前移动状态）。
- 限制：冷却 `fireCooldownMs.ai = 850ms`；场上属于苍蓝的炮弹最多 `maxBullets.ai = 2` 枚。
- 指令总是返回 HTTP 200 且 `accepted: true`；是否真的发射看 `result.fired`：

| 情况 | `result` |
|---|---|
| 成功 | `{ "fired": true, "bulletId": 12 }` |
| 冷却中 | `{ "fired": false, "reason": "cooldown", "retryInMs": 734 }`（`retryInMs` 为建议等待毫秒） |
| 场上炮弹已达上限 | `{ "fired": false, "reason": "max_bullets", "retryInMs": null }` |

- 无论是否实际发射，该请求都占用一个 `commandSeq` 并更新 `lastCommand`。
- 若苍蓝阵亡，`fire` 返回 `409 TANK_DESTROYED`（不是 200）。

### 6.6 `auto` —— 交还内置 AI 托管

```json
{ "action": "auto" }
```

- 将 `controlSource` 切回 `"builtin"`，停止外部移动，立即恢复内置 AI（下一 tick 重新决策并开始移动）。
- 若本来就是内置托管，也返回成功：`result.alreadyBuiltin = true`，不产生 `builtin_resume` 事件。
- 苍蓝阵亡期间也允许发送 `auto`（`builtinState` 为 `null`，复活后自动恢复内置 AI）。
- 响应 `result`：`{ "builtinState": "chase", "alreadyBuiltin": false }`。

### 6.7 命令响应通用结构

| 字段 | 类型 | 说明 |
|---|---|---|
| `ok` | boolean | 成功为 `true` |
| `accepted` | boolean | 指令被接受为 `true` |
| `commandSeq` | integer | 本条指令的序号（等于 `tank.commandSeq`） |
| `action` | string | 指令名 |
| `controlSource` | string | 指令执行后的控制权：`external` 或 `builtin` |
| `result` | object | 指令专属结果（见各指令） |
| `tank` | object | 苍蓝坦克的即时快照（字段同 `/api/state` 的 `tanks.ai`） |
| `tick` | integer | 指令被接受时的对局 tick |
| `matchId` | integer | 当前对局编号 |

### 6.8 指令校验与状态闸门

检查顺序固定：**400 参数错误 → 409 对局结束 → 409 暂停 → 409 苍蓝阵亡 → 409 控制权被其他 owner 持有**。

| HTTP | `error.code` | 触发条件 |
|---|---|---|
| 400 | `INVALID_JSON` | 请求体为空或不是合法 JSON |
| 400 | `INVALID_BODY` | JSON 不是对象（数组、字符串、数字等） |
| 400 | `INVALID_ACTION` | 缺少 `action` 或不是允许的指令 |
| 400 | `INVALID_DIRECTION` | `move` 缺少/非法 `direction`，或 `turn` 的 `direction` 不是 `left/right` |
| 400 | `INVALID_DURATION` | `durationMs` 不是 50–10000 的整数（字符串、小数、超界都拒绝） |
| 400 | `INVALID_OWNER` | `owner` 不是非空字符串或超过 32 个字符 |
| 400 | `INVALID_FORCE` | `force` 不是布尔值 |
| 409 | `GAME_OVER` | `phase = "gameover"`；需先 `POST /api/game/reset` |
| 409 | `GAME_PAUSED` | 对局暂停中；需先 `POST /api/game/pause {"paused":false}` |
| 409 | `TANK_DESTROYED` | 苍蓝阵亡等待复活（`auto` 除外）；`details.respawnMs` 给出剩余毫秒 |
| 409 | `CONTROL_HELD` | 控制权由其他 `owner` 持有且请求未带 `force: true`；`details.owner` 为持有者 |

错误响应示例：

```json
{
  "ok": false,
  "error": {
    "code": "TANK_DESTROYED",
    "message": "苍蓝坦克正在复活（剩余 1320 ms），请等待 alive=true 后再发送指令",
    "details": { "respawnMs": 1320 }
  }
}
```

---

## 7. 其他接口

### 7.1 `GET /api`

接口索引，返回服务信息、端点列表与五条指令的参数/效果摘要，适合外部 AI 启动时自描述。

### 7.2 `GET /api/health`

```json
{
  "ok": true, "service": "tank-arena", "version": "1.3.0", "status": "up",
  "time": "2026-12-16T12:00:00.000Z", "uptimeSec": 128,
  "matchId": 3, "tick": 1284, "phase": "playing", "paused": false, "sseClients": 1,
  "aiConfigured": false
}
```

`aiConfigured` 表示服务端是否已读到 DeepSeek API Key（不返回 Key 本身）。

### 7.3 `GET /api/stream`（SSE）

- 响应头 `Content-Type: text/event-stream; charset=utf-8`。
- 连接后先发送 `retry: 1000`，随后立即推送一帧完整状态；之后每当状态变化（运行中即每个模拟 tick）推送：
  ```
  data: {"ok":true,"service":"tank-arena", ...完整状态，字段同 GET /api/state...}

  ```
- 每 15 秒发送注释帧 `: ping` 保活。
- 适合浏览器界面或需要逐帧跟随的外部程序；如果只需要 5–15Hz 决策，直接轮询 `/api/state` 更简单。

### 7.4 `POST /api/game/reset`

- 请求体可省略（空体、`{}` 均可；非法 JSON 返回 400）。可选 `{"mapId":"maze"}` 切换地图；未知 `mapId` 返回 `400 INVALID_MAP`（`details.allowed` 列出可选值），缺省则沿用当前地图。
- 重置：地图恢复为模板、比分清零、双方回到出生点、炮弹清空、`paused=false`、`phase="playing"`、**控制权回到内置程序 AI 且 `owner` 清空**；`matchId` 递增，`tick` 归零，事件序号 `seq` 保持全局递增。
- 响应：`{ "ok": true, "reset": true, ...新对局完整状态（字段同 GET /api/state） }`。

### 7.5 `GET /api/maps`

```json
{
  "ok": true,
  "defaultMapId": "fortress",
  "currentMapId": "maze",
  "terrain": [ { "id": "W", "name": "水域", "tankPassable": false, "bulletPassable": true, "...": "..." } ],
  "maps": [
    { "id": "fortress", "name": "河谷要塞", "description": "...", "cols": 20, "rows": 15 },
    { "id": "maze", "name": "钢铁迷宫", "description": "...", "cols": 20, "rows": 15 },
    { "id": "crossing", "name": "渡口", "description": "...", "cols": 20, "rows": 15 }
  ]
}
```

- 地图模板本身不通过接口下发；外部 AI 应以 `GET /api/state` 的 `grid` 与 `map.id` 为准。

### 7.6 `POST /api/game/pause`

```json
{ "paused": true }
```

- `paused` 必须是布尔值；缺少或类型错误返回 `400 INVALID_PAUSED`；对局已结束返回 `409 GAME_OVER`。
- 暂停期间：`tick` 与所有计时（冷却、护盾、复活、定时移动）冻结；所有 `/api/ai/command` 返回 `409 GAME_PAUSED`。
- 响应：`{ "ok": true, "paused": true, "unchanged": false, "tick": 1284, "matchId": 3 }`（重复设置同一值 `unchanged=true`）。

### 7.7 `POST /api/player/input`（浏览器玩家输入）

```json
{ "keys": ["up", "fire"] }
```

- 供游戏页面把键盘状态上报给服务端，**不是给外部 AI 操控玩家的入口**。
- `keys` 必须是数组，元素取自 `up / down / left / right / fire`，最多 8 项，自动去重。非法返回 `400 INVALID_KEYS`。
- 方向优先级：`keys` 中**第一个**方向键生效（浏览器把最新按下的方向键排在最前）；`fire` 在数组中即尝试开火。
- 响应：`{ "ok": true, "keys": ["up","fire"], "direction": "up", "fire": true, "staleAfterMs": 1500 }`。
- 防卡键：若 `keys` 非空且超过 `1500ms` 没有再次上报，服务端自动清空输入并让玩家停下。浏览器在按住按键期间每 350ms 续期一次；失焦/切后台时会立即上报空数组。

### 7.8 DeepSeek 模型接口 · `GET /api/ai/chat` · `POST /api/ai/chat`

服务端代理调用 DeepSeek。**API Key 只从配置项读取**，请求方无需、也无法传入 Key；响应与日志都不包含 Key。

**配置来源与优先级**（高 → 低）：

| 配置项 | 环境变量 | `config.local.json` | 默认值 |
|---|---|---|---|
| API Key | `DEEPSEEK_API_KEY` | `deepseek.apiKey` | 无（未配置时接口返回 503） |
| Base URL | `DEEPSEEK_BASE_URL` | `deepseek.baseUrl` | `https://api.deepseek.com` |
| 模型 | `DEEPSEEK_MODEL` | `deepseek.model` | `deepseek-chat` |
| 超时 | `DEEPSEEK_TIMEOUT_MS` | `deepseek.timeoutMs` | `30000` |
| 默认最大输出 | `DEEPSEEK_MAX_TOKENS` | `deepseek.maxTokens` | `512` |
| 配置文件路径 | `TANK_AI_CONFIG` | — | `config.local.json` |

`config.local.json` 放在项目根目录（已被 `.gitignore` 忽略），两种写法都支持：

```json
{ "deepseek": { "apiKey": "sk-...", "model": "deepseek-chat" } }
```

```json
{ "apiKey": "sk-...", "model": "deepseek-chat" }
```

**查询接入状态 · `GET /api/ai/chat`**

```json
{
  "ok": true,
  "provider": "deepseek",
  "configured": true,
  "model": "deepseek-chat",
  "baseUrl": "https://api.deepseek.com",
  "timeoutMs": 30000,
  "maxTokens": 512,
  "apiKeySource": "env:DEEPSEEK_API_KEY",
  "configFile": "config.local.json",
  "hint": "已从 env:DEEPSEEK_API_KEY 读取 DeepSeek API Key；POST /api/ai/chat 即可调用 deepseek-chat"
}
```

未配置时 `configured: false`、`apiKeySource: null`，`hint` 说明如何填写。**响应中没有任何密钥字段。**

**调用模型 · `POST /api/ai/chat`**

| 字段 | 类型 | 必填 | 说明 |
|---|---|---|---|
| `messages` | array | 二选一 | `[{role, content}]`，最多 32 条；`role` 为 `system` / `user` / `assistant`；`content` 为非空字符串，最长 8000 字符 |
| `prompt` | string | 二选一 | 单条 user 消息的简写（等价于 `messages:[{"role":"user","content":prompt}]`） |
| `temperature` | number | 否 | `0–2`；缺省不传，沿用 DeepSeek 默认值 |
| `maxTokens` | integer | 否 | `1–8192`；缺省用配置里的 `maxTokens`（默认 512） |

```bash
curl -X POST http://127.0.0.1:3000/api/ai/chat \
  -H "Content-Type: application/json" \
  -d '{"messages":[{"role":"system","content":"你是坦克 AI"},{"role":"user","content":"左转还是开火？"}],"temperature":0.3,"maxTokens":128}'
```

成功响应 HTTP 200：

```json
{
  "ok": true,
  "provider": "deepseek",
  "model": "deepseek-chat",
  "reply": "先左转对齐，再开火。",
  "finishReason": "stop",
  "usage": { "prompt_tokens": 23, "completion_tokens": 12, "total_tokens": 35 },
  "durationMs": 823
}
```

**错误码**

| HTTP | `error.code` | 触发条件 |
|---|---|---|
| 400 | `INVALID_MESSAGES` | 缺少 `messages` / `prompt`，或消息格式、角色、长度非法 |
| 400 | `INVALID_TEMPERATURE` | `temperature` 不是 0–2 的数字 |
| 400 | `INVALID_MAX_TOKENS` | `maxTokens` 不是 1–8192 的整数 |
| 502 | `AI_UPSTREAM_ERROR` | DeepSeek 返回非 2xx（`details.upstreamStatus` 给出状态码）或网络失败 |
| 503 | `AI_NOT_CONFIGURED` | 未配置 API Key；`details.howToConfigure` 给出配置方法 |
| 504 | `AI_TIMEOUT` | 超过配置的 `timeoutMs`（默认 30s） |

**注意**：该接口与游戏模拟解耦——它只调用模型，不会自动操控坦克。若想让模型参与对战，用本接口拿到决策文本后，再调用 `/api/ai/control` 与 `/api/ai/command` 执行。请求体受统一 16KB 上限约束。可运行的桥接示例见 `examples/ai-driver.mjs`。

### 7.9 控制契约自发现 · `GET /api/ai/capabilities`

无需参数。响应中的 `commands` 给出每条指令的参数 schema（类型、必填、枚举值或取值范围），`modes` 说明两种控制模式及离线可用性，`stateFields` / `events` 列出可消费的状态字段与事件，`aiProfiles` 列出预设 id，`switching` 给出切换方式与 owner 锁说明。

```json
{
  "ok": true,
  "supportedModes": ["external", "builtin"],
  "defaultMode": "builtin",
  "commands": {
    "move": { "params": { "direction": { "type": "enum", "required": true, "values": ["up", "right", "down", "left"] }, "durationMs": { "type": "integer", "min": 50, "max": 10000 } } }
  },
  "aiProfiles": ["balanced", "aggressive", "cautious"],
  "currentProfileId": "balanced",
  "currentMode": "builtin"
}
```

新增指令通过 `game.commands.register()` 登记后会自动出现在这里；客户端应据此校验而不是硬编码指令表。离线宿主的 `LocalHost.capabilities()` 返回同形结构。

### 7.10 内置程序 AI 预设 · `GET` / `POST /api/ai/profile`

`GET` 返回当前预设 `{ ok, id, name, description, params, available[], tick, matchId }`。

`POST` 请求体：`{"profileId":"balanced"|"aggressive"|"cautious"}`（也可写 `id`）。响应额外带 `changed` 布尔；成功后写入一条 `ai_profile_changed` 事件。

| 预设 | `thinkMs` | `alignTolPx` | `blockedReplanMs` | `avoidTtlMs` | `shootThroughBrick` |
|---|---:|---:|---:|---:|---|
| `balanced`（默认） | 100 | 18 | 320 | 900 | true |
| `aggressive` | 60 | 12 | 220 | 650 | true |
| `cautious` | 180 | 24 | 480 | 1400 | false |

预设是本地行为参数，不调用任何 AI 服务，离线同样生效；属于设置项，重开对局后保留，并写入本地对局存档的 `aiProfileId`。非法 `profileId` 返回 `400 INVALID_PROFILE`。外部接管期间也可切换，交还后立即生效。

---

## 8. 外部 AI 接入建议

1. **先读 `GET /api/ai/capabilities`** 获取指令表与参数范围，再读 `GET /api/state` 确认 `phase === "playing"`、`!paused`、`tanks.ai.alive === true`，然后发指令。地图以 `map.id` 与 `grid` 为准，地形含义见 `map.terrain`。
2. **接管与归还**：推荐先用 `POST /api/ai/control {"mode":"external","owner":"<你的名字>"}` 显式接管（不会移动坦克），再发指令；结束时用 `{"mode":"builtin"}` 归还内置程序 AI（即使外部进程退出，也不会把 AI 坦克留在“外部控制但无人操作”的状态）。需要与别的程序协作时带上 `owner`，被抢占时用 `force: true`。
3. **频率**：轮询 5–15Hz 足够（`ai` 冷却 850ms、速度 112px/s）；需要逐帧跟随可用 SSE。指令请**串行发送**，避免并发请求导致顺序与预期不一致。
4. **用 `durationMs` 做精确机动**：`durationMs ≈ 距离 / 112 × 1000`，最短 50ms、最长 10000ms；受 60Hz tick 影响约有 ±16.7ms 量化误差，建议在格子中心（40px 整数倍 + 20）附近转向。
5. **处理 `fire` 的软失败**：HTTP 200 不代表已开火，检查 `result.fired` 与 `result.reason`；冷却中可按 `retryInMs` 等待。
6. **对局重开检测**：轮询时比较 `matchId`；变化后清空本地路径/缓存。`tick` 在对局内单调递增，可用于估算命令延迟与炮弹提前量。
7. **阵亡处理**：`ai.alive === false` 时停止发非 `auto` 指令（否则 409）；复活后 `moving=false`，需重新发送 `move`。
8. **暂停/结束处理**：`paused=true` 时等待（此时仍可用 `/api/ai/control` 切换或交还控制权）；`phase="gameover"` 时调用 `/api/game/reset` 开新局（可带 `mapId` 换图），或结束程序。
9. **不要依赖未公开字段**：仅使用本文档列出的字段；`events[].message` 仅供展示，程序判断请用 `type` 与数值字段。

最小轮询循环（Node 18+）：

```js
const BASE = 'http://127.0.0.1:3000';
const ORDER = ['up', 'right', 'down', 'left'];
const OWNER = 'my-bot';
const post = (path, body) =>
  fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ owner: OWNER, ...body }),
  }).then((r) => r.json());

// 用 turn 把朝向转到 dir（180° 需要两次 90°）
async function face(ai, dir) {
  while (ai.direction !== dir) {
    const delta = (ORDER.indexOf(dir) - ORDER.indexOf(ai.direction) + 4) % 4;
    const res = await post('/api/ai/command', { action: 'turn', direction: delta === 3 ? 'left' : 'right' });
    ai = res.tank;
  }
}

setInterval(async () => {
  const s = await fetch(`${BASE}/api/state`).then((r) => r.json());
  const ai = s.tanks.ai;
  if (s.phase !== 'playing' || s.paused || !ai.alive) return;

  // 默认对手是内置程序 AI：第一次进入时显式接管
  if (ai.controlSource !== 'external') {
    await post('/api/ai/control', { mode: 'external' });
    return;
  }

  const target = s.tanks.player;
  if (!target.alive) return;

  // 仅演示：与目标同排且位于其右侧时，转向左边并开火
  if (Math.abs(ai.centerY - target.centerY) < 18 && ai.centerX > target.centerX) {
    await face(ai, 'left');
    const r = await post('/api/ai/command', { action: 'fire' });
    if (!r.result.fired) console.log('未开火：', r.result.reason);
  }
}, 150);
```

> 上面的片段只演示调用方式，不包含寻路；完整的 BFS 寻路 + 定时移动 + 开火示例见 `examples/ai-bot.mjs`。

---

## 9. 示例与验证

| 文件 | 说明 |
|---|---|
| `examples/demo-commands.mjs` | 依次演示 `GET /api/maps` → `GET /api/ai/control` → 显式接管 → `turn left/right` → `move(600ms)` → `move+stop` → `fire` → 交还控制权，逐条打印请求结果 |
| `examples/ai-bot.mjs` | 完整外部 AI：仅通过公开 API 轮询状态、`/api/ai/control` 接管、BFS 寻路（把水域当作不可通行）、`turn` + 定时 `move` 走格、对齐开火；`--reset` 可先重开，`--max-seconds` 限制时长，退出时自动交还控制权 |
| `docs/openapi.json` | OpenAPI 3.0 描述 |
| `test/api.test.mjs` | 接口集成测试（含控制权接口、地图切换、SSE、错误码、暂停、重置、玩家输入） |
| `test/deepseek.test.mjs` | DeepSeek 配置优先级、未配置 503、转发成功（本地假上游）、上游错误与超时 |
| `test/engine.test.mjs` | 引擎单元测试（边界、地形碰撞、地图、控制权、外部指令、内置 AI 等） |

运行方式：

```bash
npm start                              # 终端 A：启动游戏服务
node examples/demo-commands.mjs        # 终端 B：指令演示
node examples/ai-bot.mjs --reset       # 终端 B：外部 AI 自动对战（先重开）
npm test                               # 运行 42 项自动化测试
```

---

## 10. 离线行为与客户端降级（v1.2.0）

客户端（`public/app.js`）支持两种后端，调用代码完全一致：

| 后端 | 触发条件 | 说明 |
|---|---|---|
| 在线 | 启动时 `GET /api/health` 探测成功 | 服务端权威 + SSE 推送；本文件描述的全部接口可用 |
| 离线 | 探测失败、对局中掉线、打开单文件版 `public/offline.html`、或设置里选了「离线」 | 浏览器内置引擎（`src/local-host.js`）运行同一份规则；**没有任何 HTTP 接口** |

离线时的具体表现：

- **玩法不受影响**：移动、开火、暂停、重开、切换地图、结算与战绩记录都在浏览器内完成。
- **联网功能降级并提示**：外部 AI 控制台（`/api/ai/control`、`/api/ai/command`）按钮禁用，面板显示「离线模式：外部 AI 接口需要本地服务，当前不可用」；接口文档弹窗同步标注。此时外部 AI 进程**无法接入**（没有服务在监听）。
- **DeepSeek 接口同样不可用**：`/api/ai/chat` 需要本地服务转发并联网访问 DeepSeek，离线模式下没有 HTTP 服务，自然不可调用；正常对局不受影响。
- **对局中掉线**：客户端用最后一帧 `GET /api/state` 快照在本地恢复（`restoreGame` 直接接受快照形状），比分、位置、地图与砖墙破坏状态原样保留；苍蓝若处于外部接管，会自动交还内置程序 AI（事件 `builtin_resume`）。
- **恢复连接**：横幅上的「重试连接」探测成功后切回在线模式，此后以服务端状态为准。

客户端本地存档（不涉及接口，仅 `localStorage`）：

| 键 | 内容 |
|---|---|
| `tank-arena:v1:settings` | 音效、屏幕震动、自动存档、地图、运行模式 |
| `tank-arena:v1:progress` | 战绩（场次 / 胜 / 负 / 连胜 / 每图最快获胜）与最近 20 场历史 |
| `tank-arena:v1:match` | 进行中的一局（`serializeGame()` 的结果，每 5 秒与切后台时自动写入） |

服务端不保存任何客户端进度；`POST /api/game/reset` 只重置服务端对局。

---

## 11. 版本与兼容性

- 当前版本 `1.3.0`（分层重构版另记 `v1.3.0-refactor`，`version` 字段不变）。1.1.0 新增地形 `W` / `G`、多地图、`/api/ai/control` 与 `/api/maps`；1.2.0 新增客户端离线降级与本地存档、可选的 DeepSeek 模型接口 `/api/ai/chat`；1.3.0 新增 `/api/ai/capabilities` 与 `/api/ai/profile`、顶层 `aiProfile` 字段与三档本地 AI 预设，并把指令处理改为可注册扩展；`v1.3.0-refactor` 把服务端重构为六层结构并新增 `/api/v1/*` 别名，HTTP 契约与基线逐字段一致。既有接口与字段只增不改；破坏性变更会提升主版本号并在 `GET /api` 的 `version` 中体现。
- 常见 HTTP 状态码：`200` 成功、`204` CORS 预检、`400` 参数错误、`403` 禁止访问、`404` 路径/资源不存在、`405` 方法不允许、`409` 状态冲突、`413` 请求体过大、`500` 内部错误。
