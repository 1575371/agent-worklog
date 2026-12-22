# 对手坦克控制机制 · Tank Arena v1.3.0

本文说明「苍蓝」坦克由谁控制、如何切换、外部 AI 如何接入，以及如何继续扩展。接口字段的完整定义见 [API.md](./API.md)，设计取舍见 [DESIGN.md](./DESIGN.md)。

---

## 1. 一页看懂

| 运行形态 | 对手由谁驱动 | 需要网络 / AI 服务吗 | 控制接口 |
|---|---|---|---|
| 离线单文件 `public/offline.html` | **本地程序 AI**（浏览器内同一份引擎） | 否，零网络请求 | 前端控制台可接管；无 HTTP 接口 |
| 服务不可达时自动降级 | **本地程序 AI**（浏览器内 `LocalHost`） | 否；页面横幅明确提示并禁用外部 AI 控制台 | 同上；HTTP 接口不可用 |
| 正常连接本地服务（默认） | **本地程序 AI**（服务端引擎） | 只访问本机服务，不访问外部 AI | HTTP / SSE 全部可用 |
| 外部 AI 接管 | 你的程序 | 需能访问游戏服务；**不要求**外部 AI 服务在线 | `/api/ai/control` + `/api/ai/command` |

**默认永远由本地程序驱动**：不管在线还是离线，启动与重开后 `controlSource` 都是 `builtin`。外部 AI 必须显式接管，交还后立即恢复本地程序。

```
    ┌──────────────┐   POST /api/ai/control {"mode":"external"}   ┌────────────────┐
    │ builtin 本地 │ ───────────────────────────────────────────▶ │ external 外部 │
    │  程序 AI     │ ◀─────────────────────────────────────────── │   AI 接管     │
    └──────────────┘   POST /api/ai/control {"mode":"builtin"}    └────────────────┘
            ▲                          │                                 │
            └──── action:"auto" ───────┘                                 │
            任意非 auto 指令 → 隐式接管 ◀────────────────────────────────┘
```

---

## 2. 控制指令输入

统一入口：`POST /api/ai/command`，请求体为 JSON。所有指令都接受可选 `owner`（最多 32 字符）与 `force`（布尔）。

| action | 参数 | 效果 |
|---|---|---|
| `move` | `direction`: `up`/`right`/`down`/`left`（必填）<br>`durationMs`: 50–10000 整数，可省略 | 设定朝向并移动；省略时长表示持续移动，直到 `stop` / `turn` / 下一条 `move` |
| `stop` | 无 | 立即停下，朝向不变 |
| `turn` | `direction`: `left` / `right` | 原地 90°，并停止移动 |
| `fire` | 无 | 沿当前朝向开火；冷却或炮弹上限会返回 `fired:false` 与原因 |
| `auto` | 无 | 交还本地程序 AI（等价于 `mode:"builtin"`） |

指令表不是硬编码在客户端里的：调用 `GET /api/ai/capabilities` 可拿到每条指令的参数类型、取值范围与效果。离线宿主 `LocalHost.capabilities()` 返回同样结构。

**校验顺序固定**：请求体 → action 与参数 → owner/force → 对局状态。因此同样的错误输入总是返回 400，不会因为对局刚好结束而变成 409。

常见错误：

| HTTP | code | 触发场景 |
|---|---|---|
| 400 | `INVALID_ACTION` / `INVALID_DIRECTION` / `INVALID_DURATION` / `INVALID_OWNER` / `INVALID_FORCE` / `INVALID_PROFILE` | 参数非法 |
| 409 | `GAME_OVER` / `GAME_PAUSED` / `TANK_DESTROYED` | 对局状态不允许执行 |
| 409 | `CONTROL_HELD` | 已有 owner 且本次未带 `force:true` |

---

## 3. 坦克状态输出

| 接口 | 用途 |
|---|---|
| `GET /api/state` | 一次取完整快照：地图网格、双方坦克、炮弹、事件、规则、控制权 |
| `GET /api/stream` | SSE，每个模拟 tick 一帧（约 60Hz），带 15s 心跳 |
| `GET /api/ai/control` | 只看控制权与最近一次指令序号，轮询开销最小 |
| `GET /api/ai/capabilities` | 控制契约自发现 |

`GET /api/state` 中 `tanks.ai` 的**控制相关字段**：

| 字段 | 含义 |
|---|---|
| `controlSource` | `builtin` 或 `external` |
| `controlOwner` | 外部接管者名称（未接管为 `null`） |
| `controlSinceTick` | 当前控制权生效的 tick |
| `builtinState` | 本地程序状态：`patrol` / `chase` / `attack`（接管时为 `null`） |
| `commandSeq` | 已接受的指令序号，客户端可用它判断是否漏帧 |
| `lastCommand` | 最近一条指令 `{seq, action, direction, durationMs, tick}` |
| `moveRemainingMs` | 定时移动的剩余时间；0 表示持续移动或已停止 |
| `centerX` / `centerY` / `direction` / `moving` / `blocked` | 运动学状态（格坐标 ≈ 中心 / 40） |
| `hp` / `alive` / `respawnMs` / `invulnerableMs` / `fireCooldownMs` | 战斗状态 |

顶层 `aiProfile` 描述当前本地程序预设：`{id, name, description, params}`。`GET /api/ai/control` 另附 `aiProfileId`。

响应指令后会回带完整 `tank` 快照与 `commandSeq`，客户端无需再额外请求一次状态。

---

## 4. 本地控制与 AI 控制的切换

### 显式切换

```bash
# 查询
curl http://127.0.0.1:3000/api/ai/control

# 接管（owner 可选，用于防止多控制器互相抢）
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H 'Content-Type: application/json' \
  -d '{"mode":"external","owner":"my-bot"}'

# 控制……
curl -X POST http://127.0.0.1:3000/api/ai/command \
  -H 'Content-Type: application/json' \
  -d '{"action":"move","direction":"left","durationMs":300,"owner":"my-bot"}'

# 交还（auto 指令等价）
curl -X POST http://127.0.0.1:3000/api/ai/control \
  -H 'Content-Type: application/json' \
  -d '{"mode":"builtin"}'
```

- 接管只让坦克**停下并挂起本地程序大脑**，不产生移动或开火副作用；暂停和复活等待期间也能切换。
- 抢占他人 owner 需 `force:true`；同一 owner 可重复发指令。
- 非 `auto` 指令会隐式接管，所以忘记显式接管也能工作。
- `POST /api/game/reset` 会把控制权与 owner 一并清空，回到 `builtin`。

### 离线降级

浏览器启动时探测 `/api/health`（1.5s 超时），SSE 连续 3 次错误或轮询连续 3 次失败即自动切到内置引擎，**当前对局无缝继续**；顶部横幅写明原因并禁用外部 AI 控制台。离线状态下 `external` 模式不可用，因为它的本质是「远程控制器 → 本游戏服务」，服务不存在时没有可连接的对象。

---

## 5. 本地程序 AI 的预设逻辑

三档预设都是**本地数据**，切换不需要网络，也不调用任何模型：

| id | 名称 | 决策间隔 | 对齐容差 | 卡住重规划 | 打穿砖墙 |
|---|---|---:|---:|---:|---|
| `balanced` | 标准（默认） | 100ms | 18px | 320ms | 是 |
| `aggressive` | 激进 | 60ms | 12px | 220ms | 是 |
| `cautious` | 稳健 | 180ms | 24px | 480ms | 否 |

行为骨架是一台 FSM：**巡逻**（玩家阵亡时按地图预设点巡游）→ **追击**（BFS 找可达的对齐射击格）→ **攻击**（停车、转向、按冷却连续开火）。被挡住超过阈值会临时绕开该格并重新规划。

切换方式：

```bash
curl -X POST http://127.0.0.1:3000/api/ai/profile \
  -H 'Content-Type: application/json' -d '{"profileId":"aggressive"}'
```

前端在「存档与设置 → 对手预设」中切换；离线单文件版同样可用。预设属于**设置**而非对局进度：重开对局会保留，并写进本地对局存档（`aiProfileId`）。外部接管期间也可切换，交还后立即生效。

---

## 6. 接入自己的 AI

推荐从 `examples/ai-driver.mjs` 开始。它把公开 API 封装成 `ControlClient`，并提供两个可替换的策略：

```bash
# 本地启发式：只读 /api/state，只写本机服务，不依赖外部 AI
node examples/ai-driver.mjs --driver=local --duration=20000

# 可选模型驱动：经服务端 /api/ai/chat 调用 DeepSeek；未配置或失败自动降级为 local
node examples/ai-driver.mjs --driver=deepseek --duration=20000
```

接入步骤：

1. `GET /api/ai/capabilities` 读取指令表与参数范围（不要硬编码）。
2. `POST /api/ai/control {"mode":"external","owner":"..."}` 取得控制权。
3. 循环 `GET /api/state` → 你的策略产出指令 → `POST /api/ai/command`。
4. 结束或连续失败 3 次时 `POST /api/ai/control {"mode":"builtin"}` 交还，避免坦克僵住。
5. 用 `commandSeq` 做幂等与漏帧检测；阵亡期间不要发非 `auto` 指令（会返回 409）。

策略只需实现 `decide(snapshot, contract) → commands[]`，其余调度由 `AiDriver` 负责。任意语言均可实现同一流程。

---

## 7. 扩展指南

**新增控制指令**：在 `src/commands.js` 调用 `game.commands.register(name, {schema, validate, apply})`。`apply` 收到 `{game, tank, direction, durationMs, raw, seq}`。登记后 `GET /api/ai/capabilities` 自动列出新指令，客户端无需改代码。示例见 `test/control.test.mjs` 中的 `hold` 指令。

**新增 AI 预设**：在 `src/ai-profiles.js` 的 `AI_PROFILES` 增加一项，填 `params`（`thinkMs` / `alignTolPx` / `blockedReplanMs` / `avoidTtlMs` / `shootThroughBrick`）。前端下拉框、接口列表与存档校验都会自动识别。

**新增控制器实现**：实现与 `ControlClient` 同形的方法，或直接在 `LocalHost` 中注册新的本地 controller。控制契约保持在 `src/control-schema.js` 一处维护。

**新增状态字段**：`Game.snapshotTank()` 增加字段，并在 `control-schema.js` 的 `CONTROL_STATE_FIELDS` 登记；离线包需要 `npm run build` 重新生成。

---

## 8. 验收要点

- [x] 无网络时默认对手仍按预设逻辑行动，能打完一整局
- [x] `builtin ⇄ external` 双向切换、owner 锁与 `force` 抢占
- [x] 五条指令的参数校验、错误码、指令序号与状态回带
- [x] `capabilities` 自发现与新增指令的注册表扩展
- [x] 三档 AI 预设切换、存档携带与脏值回退
- [x] 外部 AI 驱动示例在本地策略与可选模型策略下均可运行，失败自动交还
