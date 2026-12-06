# RandSeed SDK Integration and Sandbox Self-Check Prompt

This document provides equivalent English and Simplified Chinese prompt
versions. Use either language; acceptance criteria and evidence requirements
are the same. The AI must inspect the game repository and identify its actual
SDK language and runtime. Do not create separate procedures or assume a
language-specific SDK before inspecting the project.

## Prompt — English

> You are responsible for integrating the current game with the applicable
> RandSeed SDKs and auditing the **version actually deployed to Sandbox**.
> Inspect the game repository to identify its languages, frameworks, SDKs,
> build configuration, and deployment mode. Do not assume a server language or
> infer deployed behavior from source code, old examples, another game, or a
> page that merely looks playable.
>
> You may inspect and change the game repository when asked to integrate it.
> This prompt does not authorize changes to RandSeed platform services,
> creation of diagnostic endpoints, publishing SDK packages, deployment, or
> testing against Public games or real-money flows.

### 1. Establish scope and deployment provenance

- Record the game source commit and inspect the actual lockfile(s), manifests,
  build scripts, and imports to identify the browser Game SDK and any server
  SDK. For a Git-based SDK dependency, record the resolved commit or reviewed
  tag; for a package dependency, record the lockfile-resolved version. Do not
  treat a version range, README, or workspace manifest alone as proof of the
  installed or deployed version.
- Record the relevant Server SDK and Room Host protocol versions, backend
  runtime, server manifest, Sandbox deployment ID, workflow run, and available
  frontend/backend artifact hashes. Verify these against the platform's
  authoritative deployment record and the resources actually loaded by the
  browser. Keep local source, built artifact, and deployed artifact distinct.
  If they cannot be tied together, mark the affected result `UNVERIFIED`.
- State each applicable dimension separately:
  - Game model: single-player, Room, or both.
  - Delivery: Static or Full-stack.
  - Browser capabilities: `RuntimeClient`, `RoomClient`, `AgentGameBridge`,
    or none.
  - Backend: absent or present; if present, identify its language and actual
    Server SDK from the repository.
- These dimensions are not substitutes for one another. Existing Static
  single-player games do not need a Room or backend. Mark non-applicable checks
  `N/A` and explain why.
- Use official documentation and types matching the resolved SDK/protocol
  versions. List conflicts between documentation, types, source, and deployed
  behavior; do not guess fields, silently relax validation, or call a
  development-only capability generally supported.

### 2. Audit the browser Game SDK (when applicable)

- **Static games:** Do not require an SDK when the game does not use RandSeed
  Shell capabilities. Verify only the capabilities the game actually uses.
- **`RuntimeClient`:** Distinguish the host capability handshake from gameplay
  readiness. `connect()` alone does not prove that the game is interactive.
  If the game opts into game readiness, verify that `markReady()` is sent only
  after the first playable screen can accept input. Check Sandbox capability
  availability, including storage, against the deployed contract.
- **`RoomClient`:** Verify that the client receives and validates the first
  authoritative snapshot and that the same SDK snapshot stream drives both
  rendering and actions. Identify any parallel `/state` fetch or other path
  that updates the UI without updating the snapshot used by SDK actions.
- For each critical action, trace **UI → browser SDK → platform gateway/Room
  Host → authoritative result → SDK snapshot/receipt → UI**. Record the
  initial request separately from its final outcome:
  - `sendInput` queue acceptance (`202` / `applied: false`) is not execution
    success and ordinarily has no per-input terminal receipt. Verify the
    expected state transition in a later authoritative snapshot; tick advance
    alone is not proof.
  - For `sendAction`, only the matching player-scoped `applied` receipt
    confirms execution. `rejected`, `unresolved`, a receipt timeout, or a
    network timeout is not success and must not trigger an automatic
    non-idempotent retry.
  - Record whether any retry came from the user, game code, browser SDK, or
    platform. State its trigger, limit, idempotency protection, and outcome.
- **`AgentGameBridge`:** If used, verify that declared Copilot/Autoplay/Follow
  capabilities match implementation. Check that observations contain only
  public state and the current player's own private state; do not expose other
  players' private data.

### 3. Audit the server SDK and Room contract (only when applicable)

- Use the SDK language and runtime discovered in the game repository. Check
  the matching official SDK guide, protocol, types, manifest, and build
  artifact; do not rely on a language-specific assumption or copy another
  game's implementation.
- **Authority and startup:** Verify which component owns HTML/assets, browser
  SDK initialization, room connection, server lifecycle, and the first usable
  snapshot. An iframe or API `200` response is not proof that the game started.
  For a Room game, the server owns canonical rules and mutations; the browser
  submits player intent, not replacement state, identity, score, or results.
- **Room state and lifecycle:** Check deterministic transitions, server-side
  validation against the authenticated roster and game rules, join/reconnect/
  leave behavior, recovery, and state migration where applicable. Do not
  introduce a separate authoritative timer, process-global match state, or
  unrecorded nondeterministic input.
- **Actions, conflict, and retry:** List each critical action and its expected
  terminal evidence. Distinguish a confirmed rejection, ordinary conflict,
  uncertain network outcome, queued request, and business rejection. Never
  treat a tick advance, HTTP `202`, generic `409`, or timeout as proof that a
  non-idempotent action did not execute.
- **Guarded actions (only if the deployed official contract defines them):**
  record the manifest declaration, exact request action name, and the
  authoritative source of the guard value. If that contract uses
  `data.actionGuard`, verify its documented format (including the 1–128 byte
  ASCII limit and allowed characters `A–Z`, `a–z`, `0–9`, `._:-`) and verify
  that the server atomically checks the required seat, turn, stage, or other
  preconditions before mutation. Test stale/changed guards for rejection with
  no side effect. If the deployed contract does not define this capability,
  mark it `N/A` and cite the contract; do not assume the field exists.
- Do not expose container lifecycle endpoints or internal streams to the
  browser. Do not add a diagnostic endpoint, polling loop, Worker binding, or
  platform behavior as part of this audit. Use only existing, documented, and
  authorized interfaces.

### 4. Verify the actual Sandbox experience and collect evidence

- Use an approved browser session or browser automation to exercise the actual
  Sandbox URL and deployed build. Browser evidence is required for the visible
  user path; API-only tests or mocked browser tests cannot establish that the
  deployed game works.
- Use an existing platform API only when it is documented and authorized for
  the current owner and Sandbox deployment. Use it for facts it can authoritatively
  prove, such as deployment/runtime status or a durable action receipt. Browser
  evidence proves what loaded and what the user saw; it does not prove hidden
  server work. API evidence does not replace browser interaction.
- Correlate browser and platform evidence with the same test-run identifier
  where one is available. Record timestamp, evidence source, deployed artifact
  identity, action name, request outcome, and final receipt/state evidence.
  If the platform provides no authorized source for a fact, mark it
  `UNVERIFIED`; do not invent an endpoint or infer a cause from a later symptom.
- Run only in an isolated Sandbox/test context. Do not test purchases, real
  money, or irreversible Public-game actions. Never include tokens, cookies,
  credentials, raw private snapshots, or another player's private data in
  reports.

| Scenario | Required evidence |
| --- | --- |
| First open, refresh, reconnect | HTML and entry JS load; actual browser SDK initialization; the applicable readiness signal or Room connection; first usable authoritative snapshot. A `200` alone is insufficient. |
| Each critical action (for example Sit or Deal) | Click once; capture the first request result, any retry and its initiator, the final receipt or authoritative state transition, and the visible UI result. Confirm the number of authoritative mutations. |
| Action after multiple ticks | Record the snapshot/condition used, submitted tick where applicable, first request result, and final outcome. Do not equate tick advance with action success. |
| Double click, disconnect, delayed receipt | Confirm immediate UI throttling and no duplicate side effect. An unknown outcome must not be shown as success or blindly resent. |
| Expired guard or changed business state | Only when the deployed contract defines guards: verify rejection and absence of side effects without weakening real conflict checks. |
| Multiple players / reconnect | Respect Sandbox's account and room limitations. Do not claim multiplayer acceptance from a single-owner Sandbox run; use an authorized multi-account Preview/test setup when required. |

### 5. Produce the acceptance report

- For each check, report only `PASS`, `FAIL`, `UNVERIFIED`, or `N/A`, with
  source location, command or browser evidence, timestamp, and deployment/
  artifact identity. No actual evidence means no `PASS`.
- For failures, include the game commit, SDK/protocol versions, Sandbox
  deployment ID, scenario, failure stage, action name, HTTP status/error code,
  expected tick when applicable, retry initiator/count, final receipt, and
  Cloudflare Ray ID if available. Do not include secrets or private state.
- Report separately:
  1. Whether a user can complete the action with one click.
  2. Whether the first request failed, or background retries/conflicts occurred.
- Attribute each issue to the game, platform, or missing evidence only when
  the collected evidence supports that attribution. A successful retry or
  recent deployment does not by itself prove the first request succeeded or
  identify the cause.
- Do not declare integration acceptance complete while a critical check is
  `FAIL` or `UNVERIFIED`.

## Prompt — 中文

> 你负责将当前游戏接入适用的 RandSeed SDK，并审计**实际部署到 Sandbox
> 的版本**。先检查游戏仓库，识别实际使用的语言、框架、SDK、构建配置和部署模式。
> 不要预设服务端语言，也不要根据源代码、旧示例、其他游戏或“页面看起来能玩”
> 推断线上行为。
>
> 用户要求接入时，你可以检查和修改游戏仓库。本 Prompt 不授权修改 RandSeed
> 平台服务、新建诊断接口、发布 SDK 包、部署，也不授权在 Public 游戏或真实资金
> 流程中测试。

### 1. 确认范围和部署来源

- 记录游戏源码 commit；检查实际 lockfile、manifest、构建脚本和 imports，
  确认浏览器 Game SDK 与服务端 SDK。Git 依赖记录 lockfile 解析出的 commit
  或已审查 tag；包依赖记录 lockfile 解析的版本。版本范围、README 或
  workspace manifest 本身不能证明实际安装或部署的版本。
- 记录适用的 Server SDK 和 Room Host 协议版本、后端 runtime、服务端
  manifest、Sandbox deployment ID、workflow run，以及可取得的前后端产物
  hash。用平台权威部署记录和浏览器实际加载的资源核对；区分本地源码、
  构建产物和已部署产物。无法建立对应关系的项目标记 `UNVERIFIED`。
- 分别声明以下维度：
  - 游戏模式：单人、Room 或两者都有。
  - 部署方式：Static 或 Full-stack。
  - 浏览器能力：`RuntimeClient`、`RoomClient`、`AgentGameBridge` 或无。
  - 后端：无或有；若存在，按仓库实际情况识别语言和 Server SDK。
- 这些维度不能互相替代。没有使用 RandSeed Shell 能力的现有 Static
  单人游戏不需要 Room 或后端。不适用的检查标记 `N/A` 并说明原因。
- 使用与解析出的 SDK/协议版本对应的官方文档和类型定义。列出文档、类型、
  源码与部署行为之间的冲突；不要猜字段、静默放宽校验，也不要把仅供开发
  使用的能力说成普遍支持。

### 2. 审计浏览器 Game SDK（仅检查适用能力）

- **Static 游戏：**若游戏未使用 RandSeed Shell 能力，不要强制要求接入 SDK；
  只验证游戏实际使用的能力。
- **`RuntimeClient`：**区分宿主能力握手与游戏就绪。`connect()` 本身不证明
  游戏已可交互。若启用 game readiness，确认只有首个可玩界面能够接受输入后
  才调用 `markReady()`。根据已部署契约核实 Sandbox 能力是否可用，包括
  storage。
- **`RoomClient`：**确认客户端收到并验证首个权威快照，并且 UI 渲染和动作
  都使用同一个 SDK 快照来源。检查是否有旁路 `/state` 请求只更新 UI、
  却没有更新 SDK 动作所用快照。
- 对每个关键动作逐一追踪 **UI → 浏览器 SDK → 平台 Gateway/Room Host →
  权威结果 → SDK 快照/回执 → UI**，并分别记录首笔请求和最终结果：
  - `sendInput` 被排队受理（`202` / `applied: false`）不代表执行成功，
    通常也没有该 input 的独立终态回执。应在后续权威快照中验证预期状态变化；
    仅 tick 前进不构成成功证据。
  - `sendAction` 只有匹配的、限定到当前玩家的 `applied` 回执才确认执行。
    `rejected`、`unresolved`、回执超时或网络超时都不代表成功，也不得自动
    重试非幂等动作。
  - 记录重试由用户、游戏代码、浏览器 SDK 还是平台发起，并说明触发条件、
    次数上限、幂等保护和结果。
- **`AgentGameBridge`：**若使用，核实声明的 Copilot/Autoplay/Follow 能力
  与实际实现一致。观察数据只能包含公开状态和当前玩家自己的私有状态，
  不得泄露其他玩家的私有数据。

### 3. 审计 Server SDK 与 Room 契约（仅适用时）

- 使用从游戏仓库识别出的 SDK 语言和 runtime。核对对应的官方 SDK 指南、
  协议、类型、manifest 和构建产物；不要预设语言或照搬其他游戏实现。
- **权威性与启动：**确认 HTML/资源、浏览器 SDK 初始化、房间连接、服务端
  生命周期和首个可用快照分别由谁负责。iframe 或 API 返回 `200` 不代表
  游戏已启动。Room 游戏的服务端拥有权威规则和状态变更；浏览器只提交玩家
  意图，不提交替代状态、身份、分数或结果。
- **Room 状态与生命周期：**检查确定性状态转换、按认证 roster 和游戏规则
  在服务端校验、加入/重连/离开行为、恢复，以及适用时的状态迁移。不要引入
  另一套权威计时器、进程级比赛状态或未记录的非确定性输入。
- **动作、冲突与重试：**逐个列出关键动作和预期终态证据。区分已确认拒绝、
  普通冲突、网络结果不确定、排队受理和业务拒绝。不得把 tick 前进、
  HTTP `202`、普通 `409` 或超时当作非幂等动作肯定未执行的证明。
- **Guarded actions（仅当已部署的官方契约定义此能力时）：**记录 manifest
  声明、请求中的精确动作名，以及 guard 值的权威来源。若该契约使用
  `data.actionGuard`，按其文档验证格式（包括 1–128 字节 ASCII 长度限制，
  允许字符 `A–Z`、`a–z`、`0–9`、`._:-`），并确认服务端在状态变更前原子
  校验座位、回合、阶段或其他前置条件。测试过期/变化的 guard 必须被拒绝且
  无副作用。若已部署契约未定义该能力，引用契约并标 `N/A`；不要假定该字段
  存在。
- 不得让浏览器访问容器生命周期接口或内部 stream。不得在本次审计中新增
  诊断接口、轮询循环、Worker binding 或平台行为。只使用现有、已记录且
  获授权的接口。

### 4. 核验真实 Sandbox 体验并收集证据

- 使用获批准的浏览器会话或浏览器自动化，访问实际 Sandbox URL 和已部署
  产物。验证用户实际路径必须有浏览器证据；仅有 API 测试或 mock 浏览器测试
  不能证明已部署游戏可用。
- 只有当现有平台 API 对当前所有者和 Sandbox deployment 有文档说明且获授权
  时才使用。用它证明其权威职责范围内的事实，例如部署/runtime 状态或持久化
  动作回执。浏览器证据证明实际加载和用户所见，但不能证明隐藏的服务端处理；
  API 证据也不能替代真实浏览器交互。
- 若可用，用同一个 test-run ID 关联浏览器与平台证据。记录时间、证据来源、
  部署产物身份、动作名、请求结果和最终回执/状态证据。平台没有获授权的事实
  来源时标 `UNVERIFIED`；不要臆造接口，也不要从后续症状推断根因。
- 只在隔离的 Sandbox/test 环境运行。不得测试购买、真实资金或 Public 游戏
  中不可逆的动作。报告不得包含 token、Cookie、凭据、原始私有快照或其他玩家
  的私有数据。

| 场景 | 必须提供的证据 |
| --- | --- |
| 首次打开、刷新、重新连接 | HTML 和入口 JS 加载；实际浏览器 SDK 初始化；适用的 readiness 信号或 Room 连接；首个可用权威快照。单独的 `200` 不足以通过。 |
| 每个关键动作（例如 Sit、Deal） | 只点击一次；记录首笔请求结果、是否重试及发起方、最终回执或权威状态变化，以及 UI 结果；确认权威状态变更次数。 |
| 多个 tick 后再操作 | 记录使用的快照/条件、适用时的提交 tick、首笔请求结果和最终结果；不要将 tick 前进等同于动作成功。 |
| 双击、断线、回执延迟 | 确认 UI 立即限流且没有重复副作用。结果未知时不得显示成功或盲目重发。 |
| Guard 过期或业务状态改变 | 仅当已部署契约定义 guard 时验证：动作被拒绝且没有副作用，不得为消除冲突放松真实校验。 |
| 多玩家/重连 | 遵循 Sandbox 账户和房间限制。不能用单一所有者的 Sandbox 运行宣称多人验收通过；需要时在获授权的多账户 Preview/test 环境验证。 |

### 5. 输出验收报告

- 每项只报告 `PASS`、`FAIL`、`UNVERIFIED` 或 `N/A`，并附源码位置、
  命令或浏览器证据、时间和部署/产物身份。没有实际证据不得写 `PASS`。
- 失败时记录游戏 commit、SDK/协议版本、Sandbox deployment ID、场景、
  失败阶段、动作名、HTTP 状态/错误码、适用时的预期 tick、重试发起方和次数、
  最终回执，以及可用的 Cloudflare Ray ID。不要包含秘密或私有状态。
- 分开报告：
  1. 用户是否一次点击即可完成动作。
  2. 首笔请求是否失败，以及后台是否发生重试/冲突。
- 只有证据支持时才能把问题归因于游戏、平台或证据不足。自动重试后成功、
  或刚部署过新版，都不能证明首笔请求成功或说明根因。
- 任何关键检查为 `FAIL` 或 `UNVERIFIED` 时，不得宣称接入验收完成。
