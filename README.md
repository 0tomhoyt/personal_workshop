# 个人网关 · 统一订阅 API 网关（personal_gateway，仓库目录 personal_workshop）

**统一订阅网关**：把**多个订阅服务**（CANNWork、Kimi For Coding、GLM Coding Plan 等）集中接入一个本地网关，
本机所有 Agent（zcode CLI、Claude Code、opencode、任意 OpenAI/Anthropic 客户端）统一从这里调用。
网关按请求里的**模型名**路由到对应订阅，自动注入该订阅的凭证——业务配置里不需要保存任何上游密钥。

**个人工作台**（同一页的左栏第一组，`http://127.0.0.1:8484/#todos`）：跨 agent 的待办事项（人与 agent 经
`/v1/todos` 共用）+ 时间段 AI 工作总结（读本机各 agent 的会话记录，两级总结成给上级的汇报）。

> 2026-11 项目更名 **personal_gateway**：运行时目录 `~/.local/share/personal-gateway/`、
> launchd label `cn.hicann.personal-gateway`、环境变量前缀 `PGW_`。重跑 `./install.sh`
> 自动迁移旧目录 `~/.local/share/cannbot-gateway-proxy/`（数据全保留、旧 label 清理）；
> 旧前缀 `CANNBOT_*` 环境变量仍被兜底识别（lib/env.mjs，PGW_ 优先）。

```
zcode CLI / Claude Code / opencode / curl …（全部 Agent）
        │  Authorization: Bearer <网关token>
        │  OpenAI  /v1/chat/completions    Anthropic  /v1/messages
        ▼
统一网关 127.0.0.1:8484（launchd 常驻）
   ├─ 模型名路由     model → provider（providers.json，热加载）
   ├─ 协议处理       同协议原样直通（字节级）；跨协议双向翻译
   ├─ 凭证注入       per-provider：CANNWork JWT+VK 链 / 静态 token
   ├─ 统计与管理台   流量、TTFT/TPOT/ITL/E2E、provider 维度
   └─ 个人工作台     左栏第一组：待办 /v1/todos（人与 agent 共用）
        │            + AI 时间段总结 /admin/report/*（读 Claude Code /
        │              zcode / opencode / Cursor 本地会话 → 两级总结汇报）
        ├─→ cannbot  https://cannbot.hicann.cn/…        (openai 协议)
        ├─→ kimi     https://api.kimi.com/anthropic      (anthropic 协议)
        └─→ zcode    https://api.z.ai/api/anthropic      (anthropic 协议)
```

**为什么不影响模型输出质量**：网关只做「选上游 + 注入凭证头」，不改写 prompt/messages——模型看到的
输入不变，输出分布就不变。同协议请求走**原样直通**（Anthropic 客户端 → Kimi/Zcode 的 Anthropic 原生
端点是字节级透传）；只有跨协议才走翻译，且翻译以「内容逐字保留、只换结构」为红线。OpenAI 透传路径
唯一 body 修改是补 `stream_options.include_usage`（仅为统计，可用 `streamUsage: false` 关闭）。

> 前身是 CANNBot 单上游代理；2026-10 重构为多上游统一网关。原 cannbot 订阅的接入方式不变
> （凭证链、zcode/claude-code 接入点全部兼容）。

---

## 界面一览

**三套可选皮肤**，左栏单钮循环切换（与深/浅材质轴正交，缺省「琥珀遥测台」不受影响）：

| 琥珀遥测台（缺省） | 刻度 · 纸面 | 遥测 · 电光 |
|---|---|---|
| ![琥珀遥测台](docs/img/home-classic.png) | ![刻度纸面](docs/img/home-scale.png) | ![遥测电光](docs/img/home-fx.png) |

> 首屏 = 待办队列 + 订阅脉搏（额度刻度/等效花费/小时柱）；截图为本机实拍（2026-11）。

## 架构一图

```mermaid
flowchart LR
    subgraph CLI["本机 Agent"]
        Z["zcode CLI"]
        C["Claude Code"]
        O["opencode"]
    end
    subgraph GW["统一网关 127.0.0.1:8484"]
        R["模型名路由<br/>providers.json 热加载"]
        P["协议处理<br/>同协议字节直通 · 跨协议翻译"]
        A["凭证注入<br/>JWT+VK 链 / 静态 token"]
        W["工作台<br/>待办 · 汇报 · 统计 · 管理台"]
    end
    subgraph UP["订阅上游"]
        U1["cannbot CANNWork"]
        U2["Kimi For Coding"]
        U3["GLM Coding Plan"]
        U4["deepseek"]
    end
    Z -- "/v1/chat/completions" --> R
    C -- "/v1/messages" --> R
    O -- "OpenAI / Anthropic" --> R
    R --> P --> A
    A --> U1
    A --> U2
    A --> U3
    A --> U4
    T["电视屏保 / 另一台 Mac"] -. "LAN 只读快照" .-> W
```

> 客户端只认网关一个地址一套 token；上游订阅的凭证全部由网关注入，业务配置里不保存任何密钥。

---

## 目录结构

| 文件/目录 | 作用 |
|---|---|
| `server.mjs` | 入口：HTTP 服务 + 路由分发 + healthz/admin 端点（Node ≥18 零依赖） |
| `lib/` | 服务端模块：config（providers.json）/ models（模型目录与路由）/ upstream（统一上游请求）/ auth/（cannwork、static 凭证链）/ translate/（Anthropic↔OpenAI 双向翻译）/ proxy-openai、proxy-anthropic（两条入站管道）/ stats / log / gwauth / util / todos（工作台待办）/ report（总结管线：四源适配器 + 素材收集 + 生成状态机）/ report-prompts（总结 prompt 与阈值，调质量改这里） |
| `index.html` | 单页应用（`http://127.0.0.1:8484/`）：左栏两级导航，八个视图——首屏 / OpenCode 电视墙 / 待办 / 汇报 / 总览 / 统计 / 诊断 / 配置 |
| `theme.css` | 共享主题：令牌 / 骨架 / 左栏布局契约 / 通用组件（`/theme.css` 提供） |
| `providers.template.json` | providers.json 模板（install.sh 首次安装时生成到运行时目录） |
| `test/mock-upstream.mjs` `test/smoke.mjs` | 端到端冒烟测试：mock 双协议上游 + 三百余项断言（`node test/smoke.mjs`） |
| `install.sh` / `uninstall.sh` / `status.sh` / `plist.template` | launchd 部署与状态 |
| `cannbot-creds.sh` | cannbot 订阅凭证诊断（可选；`--sync-zcode` 重写 zcode 指向网关并写入 token） |
| `打开管理界面.command` | **双击即可**：自动确保网关已启动并打开管理台 |
| `打开管理界面.bat` | Windows 版双击脚本：healthz 探活、未启动则最小化窗口跑 `node server.mjs`，再打开管理台 |

**两个目录的关系**：本文件夹是项目源（source of truth）；`install.sh` 会把 `server.mjs + lib/ + index.html + theme.css`
拷贝到运行时目录 `~/.local/share/personal-gateway/`（providers.json、日志、VK 缓存、stats.json 也
都在那里），launchd 实际运行的是该副本——macOS 对桌面目录有 TCC 保护，launchd 读不到桌面。
**改动代码后需重跑 `./install.sh` 才生效**；改 `providers.json` 不用（网关按 mtime 热加载）。

## 快速开始

```bash
./install.sh                    # 默认端口 8484；冲突时: ./install.sh 8485
# 首次安装会生成 ~/.local/share/personal-gateway/providers.json（0600，含随机网关 token）
#   并在终端打印 token 与两个协议的接入片段
$EDITOR ~/.local/share/personal-gateway/providers.json   # 填入各订阅凭证（见下节）
#   —— 或者直接在管理台网页里「供应商配置」卡添加/编辑，无需手改文件
./status.sh                     # 看各上游凭证体检结果
```

模板里 cannbot（CANNWork）无需凭证配置——JWT 由 CANNWork 扩展登录供给；Kimi/GLM 需要补 token。

### Windows 上跑

核心（网关/路由/翻译/统计/待办/管理台）是纯 Node，跨平台直接可用。前提：**Windows 10 1803+**
（「打开管理界面.bat」的探活用 node fetch 不依赖 curl，但 `chcp 65001` 在 Win7/8 的 cmd 会
直接中断批处理；报告数据源解析需要 sqlite3 进 PATH 或用 `PGW_SQLITE3` 指定）：

```bat
node server.mjs                 # 从仓库目录前台跑；providers.json 等运行时文件落在本目录
```

与 macOS 的差异：launchd 部署脚本（install.sh / status.sh / plist.template）不可用，
常驻改用任务计划程序或 NSSM；显示器切换功能依赖 m1ddc（Apple Silicon 专有），Windows 上
该功能优雅降级、不影响其他部分；汇报功能读会话库需系统有 `sqlite3` CLI（Windows 从
sqlite.org 下 tools 包加入 PATH，或设 `PGW_SQLITE3` 指完整路径）。Claude Code / Cursor /
zcode 的会话目录在 Windows 用户目录下结构相同；opencode 不在默认位置时用 `PGW_OPENCODE_DB` 指过去。
双击 `打开管理界面.bat` 即可探活 + 启动 + 打开管理台。

## providers.json 详解

```jsonc
{
  "gateway": {
    "clientToken": "sk-gw-…",              // 客户端调 /v1/* 需带的 Bearer token；留空则不鉴权（不建议）
    "upstreamHeadersTimeoutMs": 180000     // 上游「发请求→收到响应头」超时；不影响已建立的流
  },
  "providers": [
    {
      "id": "cannbot",                     // 路由前缀标识：cannbot/glm-5.3
      "name": "CANNWork",
      "baseUrl": "https://cannbot.hicann.cn/gateway/compatible-mode",   // 不带尾部 /v1（自动补协议路径）
      "protocol": "openai",                // openai | anthropic —— 默认上游协议（models/报告用）
      // "endpoints": { "openai": "…", "anthropic": "…" }  // 可选；仅当两侧真是对应协议时才配，否则会直通失败
      "auth": { "type": "cannwork-jwt-vk" },                            // JWT+VK 凭证链
      "models": { "source": "api", "exclude": [] }                      // 从上游接口拉模型列表
    },
    {
      "id": "kimi",
      "baseUrl": "https://api.kimi.com/anthropic",
      "protocol": "anthropic",
      "auth": { "type": "static-token", "tokenEnv": "KIMI_API_KEY" },   // 或 token / tokenFile
      "models": { "source": "static", "list": [{ "id": "kimi-k2-thinking" }] }
    },
    {
      "id": "zcode",
      "baseUrl": "https://api.z.ai/api/anthropic",
      "protocol": "anthropic",
      "auth": { "type": "static-token", "tokenEnv": "ZAI_API_KEY" },
      "models": { "source": "api" }        // anthropic 协议也支持标准 GET /v1/models
    }
  ],
  "routing": {
    "defaultProvider": "cannbot",          // 模型名查不到时的兜底上游（请求原样携带 model）
    "aliases": { "k2": "kimi/kimi-k2-thinking" }
  },
  "pricing": {                             // 可选：模型单价覆盖（美元 / 1M tokens），费用统计用
    "glm-5.3": { "input": 1.2, "output": 4.5 },
    "kimi/k3.1-pro": { "input": 2.0, "output": 10.0 }   // pid/模型名 精确覆盖 > 裸模型名 > 内置参考价
  }
}
```

要点：
- **baseUrl 统一填不含尾部 `/v1` 的地址**（粘贴带 `/v1` 的会被自动去掉）。openai 上游代码补
  `/v1/chat/completions`，anthropic 上游补 `/v1/messages`，与各家「Claude Code/OpenAI 兼容端点」文档一致。
- **endpoints（可选）**：同一上游若**真有**对应协议的入口，可写
  `{ "openai": "…", "anthropic": "…" }`。入站 `/v1/chat/completions` 绑 `endpoints.openai`，
  `/v1/messages` 绑 `endpoints.anthropic`，同协议直通、不翻译；缺省入口仍走默认
  `protocol` + `baseUrl`（含跨协议翻译）。models 列表与报告生成仍用默认 baseUrl。
  注意：名称含 anthropic 不等于 Anthropic Messages 协议——例如 cannbot 的
  `/gateway/anthropic` 实际仍是 OpenAI 兼容口，不要配进 `endpoints.anthropic`，否则会直通失败。
- **静态 token 三种来源**（按优先级）：`token` 内联 / `tokenEnv` 环境变量 / `tokenFile`（可选
  `tokenJsonPath` 用 `a.b.c` 取字段，可直接复用其他工具已登录的凭证文件）。每次请求现读，外部工具
  刷新 token 后立即生效。
  ⚠️ launchd 环境里 shell 的 env 不生效——用 `token`/`tokenFile` 最稳（tokenEnv 需要
  把变量写进 plist 的 `EnvironmentVariables`，而重跑 `./install.sh` 会重新生成 plist、
  手工加的环境变量会丢——所以要沿用 tokenEnv 就每次重装后补回去，或干脆换 tokenFile）。
- **费用统计单价**：`pricing` 节可覆盖任意模型单价（键 `模型名` 或 `pid/模型名`，美元 / 1M tokens）；
  未覆盖的模型用内置参考价（`lib/pricing.mjs`，参考 OpenRouter 公开牌价与各家官方定价量级估算）。
  费用是**按牌价折算的等效成本**——订阅制上游（Kimi Code / GLM Coding Plan / CANNWork）实际是
  固定月费，金额仅供横向比较用量价值；缓存 token 未单独计量，按普通输入计。费用在记账时点按当时
  生效单价入账（账本语义），改单价不回溯历史。
- anthropic 协议上游自动带 `x-api-key` + `Authorization: Bearer` + `anthropic-version`，兼容
  Kimi / Z.ai 等不同实现。
- 文件含全部订阅凭证：0600 权限、绝不入版本库（.gitignore 已排除）。

## 模型路由规则

`/v1/models` 聚合所有已启用订阅的目录（`owned_by` = provider id）。请求按 `model` 字段路由：

| 请求里的 model | 路由到 |
|---|---|
| `kimi/kimi-k2-thinking` | 显式前缀：kimi 订阅，上游模型名剥前缀 |
| 裸名且全局唯一（如 `glm-5.3`） | 其唯一所属订阅 |
| 裸名重名（多个订阅都有 `shared-model`） | 列表里自动消歧为 `pid/model`，裸名不再命中 |
| `routing.aliases` 里的别名 | 别名指向的目标 |
| 查不到（如上游新模型） | `defaultProvider` 原样携带，天然自愈 |

## 协议矩阵（质量说明）

| 客户端 \ 上游 | openai 订阅（cannbot…） | anthropic 订阅（kimi、zcode…） |
|---|---|---|
| **OpenAI 客户端** | 原样透传（逐字节，仅可选补 include_usage） | 双向翻译：openai→anth 请求 + anthropic SSE→openai chunk 状态机 |
| **Anthropic 客户端** | 双向翻译（anth→openai 请求 + openai SSE→anth 事件流） | **原样直通**（换凭证头与 model 名，SSE 字节级透传，零翻译损耗） |

翻译层覆盖：system（字符串/块数组）、文本、base64/url 图片、tools + tool_choice、tool_use/tool_result
多轮闭环、stop/temperature/top_p/top_k、流式完整事件序列、thinking↔reasoning_content。
已知取舍：跨协议路径上 `document`（PDF）块与 `metadata` 无对应被忽略——同协议直通不受影响。

## Agent 接入

### OpenAI 兼容客户端（zcode、openai SDK、curl）

```
Base URL : http://127.0.0.1:8484/v1
API Key  : providers.json 里的 gateway.clientToken
模型列表 : GET /v1/models（全部订阅聚合，owned_by 标注来源）
```

```bash
curl http://127.0.0.1:8484/v1/chat/completions \
  -H 'content-type: application/json' -H "authorization: Bearer $TOKEN" \
  -d '{"model":"kimi/kimi-k2-thinking","messages":[{"role":"user","content":"你好"}],"stream":true}'
```

### Anthropic 协议客户端（claude-code、anthropic SDK）

```
Base URL : http://127.0.0.1:8484        （SDK 自动拼 /v1/messages；多写 /v1 也能容错）
API Key  : ANTHROPIC_AUTH_TOKEN = 网关 token
```

**claude-code 接入**（`~/.claude/settings.json` 的 `env` 块）：

```json
{
  "env": {
    "ANTHROPIC_AUTH_TOKEN": "<网关token>",
    "ANTHROPIC_BASE_URL": "http://127.0.0.1:8484",
    "ANTHROPIC_DEFAULT_OPUS_MODEL": "glm-5.3",
    "ANTHROPIC_DEFAULT_SONNET_MODEL": "kimi/kimi-k2-thinking",
    "ANTHROPIC_DEFAULT_HAIKU_MODEL": "glm-5.3-flash",
    "ANTHROPIC_SMALL_FAST_MODEL": "glm-5.3-flash",
    "API_TIMEOUT_MS": "3000000",
    "CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC": "1"
  },
  "model": "opus"
}
```

**zcode CLI**：`./cannbot-creds.sh --sync-zcode` 会把 `~/.zcode/cli/config.json` 的 `provider.cannbot`
指向网关并写入 token（模型清单优先取网关聚合目录）；`~/.zcode/v2/provider_config.json` 里个人 provider
的 baseUrl 改为 `http://127.0.0.1:8484/v1`、apiKey 改为网关 token 即可。

**鉴权边界（如实说明）**：网关 token 挡的是「盲扫 127.0.0.1:8484 的无凭证请求」与端口误暴露后的外部
扫探。单用户 Mac 上其他进程与网关同 uid，理论上能读到 providers.json（或经仅回环可读的 /admin/config
取 token）——真正的多用户隔离需要另做，不在本工具定位内。

## 个人工作台（待办 + AI 工作总结）

浏览器打开 `http://127.0.0.1:8484/`（首屏就是待办，左栏第一组「工作台」）：

![待办页：快速添加 / 筛选搜索 / 子项与详情 / 行内操作](docs/img/todos.png)

- **待办事项**：标题 + 紧急程度（紧急/普通/不急）+ 可选项目标签 + **子项清单（checklist）+
  可编辑详情（note）**；进行中 → 待办 → 已完成（折叠）分组；紧急排前。点标题可就地编辑
  （标题/紧急度/项目标签，走 `PATCH /v1/todos/:id`）。有子项或详情的行出现展开钮：**收起行只扫
  父标题**（长标题 2 行钳制，「子项 k/j」徽标显示进度，详情长文默认折叠不显），展开后勾子项
  （每勾一条即时保存、父状态由服务端派生）、回车加子项、✕ 删子项，详情可查看全文与编辑
  （textarea，agent 来源上限 300 字、用户 2000）。**全部子项勾完 → 父待办自动完成**（自动
  status=done 并盖 completed_at；再取消任一子项 → 父回到「进行中」并撤章——规则见下文 REST 明细）。
  列表上方可按项目标签、来源（user / agent）与紧急度筛选，也可按标题关键字搜索（纯前端，与筛选叠加），
  筛选状态记在浏览器 localStorage；`/` 快捷键聚焦搜索、Esc 清空；一键「清理已完成」（全量口径，
  编辑中的跳过）。键盘可达：主区首部有视觉隐藏的 skip link「跳到报告区」，大量待办下 Tab 一次即到
  报告区。数据在 `todos.json`（运行时目录），人与 agent 共用同一份。
- **时间段工作总结**：预设区间（今日/昨天/本周/上周/近7天/近30天）或自定义起止 → 点「生成报告」。
  网关读取 **Claude Code / zcode / opencode / Cursor 四个 agent 的本地会话记录**（只读各自的
  数据文件，互相独立、单源故障只降级不失败），按项目归并压缩、脱敏（密钥样式 → `[REDACTED]`），
  并纳入**该窗口内新增/完成的待办**（标题短列表，新增行带子项进度（k/j）；详情长文不进 prompt）。
  经两级总结（逐项目小结 → 汇总成稿）产出**给上级看的中文 Markdown 汇报**——按项目分节、
  突出做了什么/推进到哪/产出什么，文末附待办进展与模型用量数据附注。一键复制、下载 .md（按报告时间窗命名）、历史存档可回看并按原时间段一键重跑。任一级总结失败或空响应会自动重试一次（间隔可用
  `PGW_REPORT_RETRY_DELAY_MS` 调）。窗口内即使没有会话素材、只要待办有变动也照常出稿
  （不会把「只有待办进展的时段」写成无记录）。
- **报告用什么模型**：providers.json 的 `workbench` 节（`reportProvider` / `reportModel`，改完热
  生效）；不配则自动用默认上游的第一个可用模型。**总结质量的调优入口集中在
  `lib/report-prompts.mjs`**（prompt 文案、截断阈值、脱敏模式都在这一个文件）。

![汇报页：预设区间 / 远程项目 / 历史存档回看重跑](docs/img/report.png)

### 让 agent 读写待办

**推荐方式：装上 `skills/workbench-todos/` 这个 skill。** 它把端点、字段、长度上限和写作纪律
都写在 `SKILL.md` 里，agent 只在需要时加载，不占常驻上下文：

```bash
mkdir -p ~/.claude/skills && ln -sfn "$PWD/skills/workbench-todos" ~/.claude/skills/workbench-todos
```

装好后对 agent 说「记一下这个」「我还有什么没做」「这条标成完成」就会自动走它。
skill 里明确了三件事，都是踩过的坑：token 从回环 `/admin/config` **现取、绝不写死**；
`source` 必须填自己的名字（它决定 note 是 300 还是 2000 字上限）；**先查再写**，别灌重复条目。

不想用 skill 的话，也可以把下面这段贴进 `~/.claude/CLAUDE.md`（或其他 agent 的全局指引）——
代价是它常驻每个会话的上下文：

```markdown
## 待办事项（跨会话持久）

用户让你「加待办 / 看待办 / 完成某条待办」时，用 curl 调本地网关（token 见
providers.json 的 gateway.clientToken，或先 GET http://127.0.0.1:8484/admin/config）：

- 列出：curl -s http://127.0.0.1:8484/v1/todos -H "Authorization: Bearer <token>"
- 新增：curl -s -X POST http://127.0.0.1:8484/v1/todos -H "Authorization: Bearer <token>" \
    -H 'content-type: application/json' \
    -d '{"title":"一句话说清","urgency":"urgent|normal|someday","project":"可选标签","source":"agent:claude-code","items":[{"title":"第一步"},{"title":"第二步"}]}'
- 勾子项：curl -s -X PATCH http://127.0.0.1:8484/v1/todos/<id>/items/<itemId> -H "Authorization: Bearer <token>" \
    -H 'content-type: application/json' -d '{"done":true}'
- 完成：curl -s -X PUT http://127.0.0.1:8484/v1/todos/<id> -H "Authorization: Bearer <token>" \
    -H 'content-type: application/json' -d '{"status":"done"}'

加待办时始终带上 "source":"agent:<你的名字>"（note 分级上限按 source 申报值执行，
谎报 "user" 可绕过 300 限——这是自觉约定，不是权限边界）。
写作纪律（可读性优先）：标题一行可扫（如「适配 unigemm SME 内核」，不要贴长文/堆链接）；
note（详情）≤ 300 码位（超了网关直接 400），长上下文自己另存别处，只留一句话索引；
子项每条 ≤ 200 码位、每条待办最多 50 条。子项全部勾完时父待办会自动完成，不用再手动 PUT status。
```

REST 明细：`GET /v1/todos`（`?status=` 过滤，子项随父返回）· `POST /v1/todos`（可带
`items:[{title,done?}]` 初始清单）· `PUT|PATCH /v1/todos/:id`（部分字段；可带 `items` 整组
替换——子项对象带 `id` 则保留原 id；status=done 自动盖 completed_at）· `DELETE /v1/todos/:id` ·
`POST /v1/todos/:id/items`（加子项）· `PATCH|PUT /v1/todos/:id/items/:itemId`（勾选/改名）·
`DELETE /v1/todos/:id/items/:itemId`。

**子项自动完成规则**：子项非空且全部 done → 父待办自动 `done`（completed_at 原为空才盖，不重盖）；
此后任一子项取消完成 → 父回到 `in_progress` 并清 completed_at；清单为空/无清单 → 父状态纯手动
（显式 PATCH status 永远生效；同一次 PATCH 同时带 status 与 items 时，items 的派生结果优先）。
报告 API（仅回环）：`POST /admin/report/generate` `{startMs,endMs}` → `{jobId}` ·
`GET /admin/report/job` 进度 · `GET /admin/report/list` · `GET|DELETE /admin/report/:id`。

## 管理台 / 统计

浏览器打开 `http://127.0.0.1:8484/`（或双击「打开管理界面.command」），每 3 秒自动刷新。
左栏主题按钮旁的循环钮可切换**可选皮肤**：琥珀遥测台（缺省）→ 刻度 · 纸面（仪器美学：
hairline 平面节 + 信号橙 + 刻度尺额度）→ 遥测 · 电光（青柠遥测带 + 粒子背景 + 斜切燃料条），
深/浅材质各自适配：

| 总览（订阅体检 + 模型目录 + 显示器） | 统计（流量/费用/性能） | 配置（providers 增删改热生效） |
|---|---|---|
| ![总览](docs/img/overview.png) | ![统计](docs/img/traffic.png) | ![配置](docs/img/providers.png) |

- **订阅上游卡**：每个 provider 一块——协议、凭证状态（CANNWork JWT 倒计时 + VK 来源/配额；
  静态 token 来源）、模型目录数量；异常时顶部 banner 给出对应修复动作
- **供应商配置卡**：在网页上直接增删改 providers.json——添加/编辑供应商（id、协议、端点、
  凭证、静态模型列表每行一个 `id | 标题`）、启用/停用、删除、一键测试（现拉一次模型目录，
  顺带验证端点与凭证）。token 只显示掩码、编辑时留空即沿用；保存即热生效，无需重启
- **流量与费用**：今日/近 7 天/近 30 天区间汇总、趋势图（请求/Tokens/费用三种指标切换，
  **鼠标移到任意柱子上即时显示那一格的时刻与具体量**，空柱也能读；键盘可用方向键逐格读）、
  分供应商费用汇总块、分上游×模型用量与费用表（含费用占比条）、单价表（内置参考价 /
  自定义 / 未计价）——费用为按牌价折算的等效成本（参考 cc-switch 用量页口径）
- **模型性能**（只统计流式响应，口径对齐 vLLM benchmark / MLPerf）：TTFT / TPOT / ITL / E2E
  中位与 P99、解码速度、速度分排行，按输入档（短/中/长）分桶，同一区间内跨订阅对比
- 模型 chips 带 provider 徽标（点击填入测试）、一键测试/对比全部模型、实时日志、重启/停止

程序化读取：`GET /admin/stats` 返回 today/week/models/hours + `days` 逐日数组（`models` 以
`provider:model` 为 key 展平）+ `latEdges`。`GET /healthz` 返回 `providers[]` 数组（各上游凭证状态）。
`GET /admin/config`（仅回环）返回网关 token，管理台测试按钮用。

供应商管理 API（均仅回环 Host；写操作另要求 `application/json`，跨站表单伪造不出）：
`GET /admin/providers`（脱敏视图）· `POST /admin/providers` 新增 · `PUT /admin/providers/:id`
修改（部分字段即可，token 留空=沿用）· `DELETE /admin/providers/:id`（最后一个拒绝删）·
`POST /admin/providers/:id/check` 测试。写入前整体校验（含 baseUrl 防指向网关自身），
原子落盘保持 0600，网关按 mtime 热加载即时生效。

## 显示器输入源切换

通用功能：网关只认硬件事实（屏 = System UUID、输入 = DDC VCP60 值），**不写死任何方向 /
主机 / 输入值语义**——名字全部由用户在管理台自填（输入源名、屏名，留空显示编号）。单屏、
多屏、两台 Mac 共接一台显示器等拓扑都适用。

- 切换 API：`POST /admin/monitors/switch`（仅回环）——`{"input":VCP值}` 整机同切、
  `{"target":"输入源名"}` 按名字切，加 `"display":"屏名或UUID"` 单切一台。
- 界面：左栏底部**一台屏一个按钮**，点一下就把那台屏切到它的下一个输入源（有两路输入时
  就是两路来回，三路时点三下转一圈），另一台屏不受影响；按钮左边是屏名、右边是它当前在
  哪一路。总览页的状态卡里每屏另有一个「⇄ 下一输入源」轮换按钮，与左栏同一语义。
- 显示器配置（`monitors.inputs` / `monitors.list`）在 providers.json 的 `monitors` 节，管理台
  「显示器输入源」卡可改名（热生效）；`monitors.inputs` 换成任何机器自己的 VCP 值都照常工作。
  （旧版的系统热键 / 一键切换 toggle 功能已于 2026-10-28 移除；曾装过热键 LaunchAgent 的
  机器重跑 `./install.sh` 或 `./uninstall.sh` 会自动清掉遗留。）

## 电视工作台（Aerial 屏保，只读，默认关闭）

Aerial（`0tomhoyt/aerial-tv`）的 `Workbench` 屏保在客厅电视上显示一页大字待办 + 今日用量。
管理台 `#opencode` 页与电视同源，右下「⛶ 大屏监控」展开 rich 档全屏面板（工具时间线 /
计划任务 / 最近会话）：

![OpenCode 大屏监控：当前会话 + 工具时间线 + 计划任务 + 最近会话卡](docs/img/opencode-board.png)
数据由网关**同进程**再开一个只挂白名单的 LAN 监听提供——`8484` 的绑定与鉴权**一行不动**，
`/admin/*`、`/v1/*` 不会因为开这个功能而暴露到局域网。

```jsonc
"gateway": {
  "clientToken": "sk-gw-…",
  "tv": {
    "enabled": false,                              // 默认关闭；true 且 tokens 非空才监听
    "port": 8490,
    "bind": "0.0.0.0",                             // 只走局域网；别填 127.0.0.1
    "tokens": [{ "name": "客厅", "token": "<随机长串>" }],  // 每台电视一枚，自己生成
    "allowedCidrs": ["192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "127.0.0.1/32", "::1/128"],
    "cacheSeconds": 5,
    "maxPerMinute": 30
  }
}
```

- **只认三个路由**：`GET /tv/v1/snapshot`、`GET /tv/v1/opencode`（2–6 KB 聚合快照，ETag + `If-None-Match` → 304）、
  `GET /tv/v1/health`。其余一切路径（含 `/admin/*`、`/v1/*`、`/`）一律 **404**。
- OpenCode 多源（枢纽汇聚）：`gateway.tv.opencodeSource` = `local`|`auto`|`spoke:<deviceId>`；spoke 经 `PUT /sync/v1/opencode` 投稿（`gateway.syncClient.publishOpenCode` 默认 false）；出口 JSON 带 `source`。管理台首屏「电视 OpenCode 源」小卡可切换。
- **管理台大屏监控**：`#opencode` 页预览卡右下「⛶ 大屏监控」按钮 → 全屏暗色面板（Esc 退出），
  与电视同源（`GET /admin/tv-opencode?preview=1&rich=1`，仅回环）。rich 档放宽提取上限
  （tools 24 / sessions 8 / tasks 20 / title 160，出口 32KB 兜底），面板展示工具时间线、
  计划任务进度条、最近会话卡；小卡仍按瘦帧（电视 6KB 契约不变）。spoke 也会额外投一帧
  rich（`PUT /sync/v1/opencode?rich=1`，32KB 上限，旧 hub 拒收不影响瘦帧上墙）。
- **四道门，顺序固定**：Host 必须是 IP 字面量或 `.local`（挡 DNS rebinding，外部域名 403）→
  来源必须命中 `allowedCidrs`（非私网 403）→ 路由白名单（其余 404）→ `X-Aerial-Token`
  （`timingSafeEqual`，缺/错 401）→ 每 token 每分钟 30 次（超限 429）；失败尝试另按来源 IP 限速，
  token 不能被无限猜。与 `clientToken` 相同的 token 会在加载配置时被丢弃并记一条警告。
- **TV token 与 `clientToken` 完全独立**，电视拿不到网关全权凭证；每台电视一枚，吊销 =
  从 `tokens` 里删掉那一项（热生效，下一请求即 401）。日志只记 token 名/前缀 + 来源 IP + 状态码。
- **监听开关要重启**（`enabled` / `port` / `bind` 启动时读取）：运行期把 `enabled` 改成 false 不会关掉已经起来的监听；`tokens` / `allowedCidrs` / `maxPerMinute` 热生效。
  `allowedCidrs` 一旦填了就**完全按它匹配**（不是叠加默认值）：想保留下面那条本机 curl 自检，
  记得把 `127.0.0.1/32`（IPv6 再加 `::1/128`）一起写上。
- **威胁模型（如实说明）**：家庭 LAN 上是**明文 HTTP**，同网段设备可嗅探到 TV token——它能读到的
  只有待办标题/项目/紧急度/备注前 80 字与今日用量，不能调用模型、改配置或读凭证。要更强隔离就用
  独立 VLAN / 自签 HTTPS（v1 未做）。**不要**把 `bind` 改成公网可达地址。
- **怎么关**：`gateway.tv.enabled` 改回 `false` 并重启；或 `tokens` 清空（同样不监听）；
  或直接从 `providers.json` 删掉 `tv` 节。删掉后电视屏保显示「离线 · 显示 HH:MM 的数据」。
- 快照由 `lib/tv-snapshot.mjs` 从 `listTodos()` + `statsSnapshot()` 现算：不下发 `spans` /
  `perf` / `days[]` / `prices`，`runningMs`、`doneToday` 由 Mac 算好，电视不做时间戳推导。
- 自检（Mac 本机，回环在默认白名单里）：
  ```bash
  curl -s -H "X-Aerial-Token: <token>" http://127.0.0.1:8490/tv/v1/snapshot | head -c 600
  curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:8490/admin/stats   # 期望 404
  ```

## Mac↔Mac 同步（`gateway.sync`，默认关闭）

枢纽机（建议常开的 Mac mini）同进程再开一个只挂 `/sync/v1/*` 的监听（默认端口 **8491**），
另一台 Mac 当客户端拉快照 / 写待办。**不依赖同一 Wi‑Fi**：LAN 测通即可；跨网再上 Tailscale
（默认 `allowedCidrs` 已含 `100.64.0.0/10`）。`8484` admin 与 `/v1` 代理**不会**挂到此口。

```jsonc
"gateway": {
  "clientToken": "sk-gw-…",
  "sync": {
    "enabled": false,                              // 默认关闭；true 且 tokens 非空才监听
    "port": 8491,
    "bind": "0.0.0.0",                             // 枢纽对外；别只绑 127.0.0.1
    "tokens": [{ "name": "macbook", "token": "<随机长串>" }],
    "allowedCidrs": ["192.168.0.0/16", "10.0.0.0/8", "172.16.0.0/12", "100.64.0.0/10", "127.0.0.1/32", "::1/128"],
    "maxPerMinute": 120
  }
}
```

- **白名单路由**：`GET /sync/v1/health`、`GET /sync/v1/snapshot?since=`、`POST /sync/v1/todos`、
  `PATCH|PUT /sync/v1/todos/:id`、`DELETE /sync/v1/todos/:id`、`GET|PUT /sync/v1/config`、
  `GET|POST /sync/v1/stats`、`GET /sync/v1/opencode`（spoke 列表）、`PUT /sync/v1/opencode[?rich=1]`
  （spoke 投稿）。其余（含 `/admin/*`、`/v1/*`）**404**。
- **鉴权**：`Authorization: Bearer <token>` 或 `X-Workshop-Token`（`timingSafeEqual`）；与 `clientToken` /
  TV token 不得相同（配置加载时丢弃并告警）。
- **快照**：`rev` 暂等于 `updated_at`；`?since=` 只回此后有变更的待办。冲突：PATCH 带过期 `rev` → **409**。
- **同步什么、不同步什么**：`providers` / `routing` / `pricing` / `workbench` 会同步
（`gateway.sync` / `gateway.syncClient` / `gateway.tv` 是本机角色键，永不被覆盖）；
  **`monitors`（显示器拓扑）永不同步**——它描述的是这台机器接了哪块屏、走哪个 VCP 值，
  两台机器通常完全不同。把枢纽的屏 UUID 搬到另一台会让那台的 m1ddc 全部失败；反过来
  没配 `monitors` 的机器会把对方的配置覆盖成空、回落到内置示例 UUID。
- **怎么开（枢纽，不动现网 8484 时可先换端口测）**：在运行时 `providers.json` 填好 `gateway.sync`，
  `enabled: true`，放一枚长随机 token，然后重启该网关进程（或 `./install.sh` 装到运行时目录后再启）。
- **LAN 自检（无需 Tailscale）**：
  ```bash
  curl -s -H "Authorization: Bearer <token>" http://127.0.0.1:8491/sync/v1/health
  curl -s -H "X-Workshop-Token: <token>" http://<枢纽局域网IP>:8491/sync/v1/snapshot | head -c 600
  curl -s -o /dev/null -w '%{http_code}\n' -H "Authorization: Bearer <token>" http://127.0.0.1:8491/admin/stats  # 期望 404
  ```
- **Host**：IP 字面量、`localhost`、`*.local`，以及 Tailscale MagicDNS（`*.ts.net`）。
- **客户机（spoke，`gateway.syncClient`，默认关闭）**：同进程轮询枢纽，不另起监听。
  ```jsonc
  "gateway": {
    "syncClient": {
      "enabled": false,
      "url": "http://100.100.115.66:8491",   // 或 http://tomhoytmac-mini.tail….ts.net:8491
      "token": "<与枢纽 tokens 中本机那枚相同>",
      "intervalSec": 15
    }
  }
  ```
  合并规则：按 id，远端 `rev`（= `updated_at`）严格更新才覆盖；删除走墓碑——本机删除
  推 DELETE、拉取方向按墓碑删本机副本（30 天 TTL）；改 enabled/url 需重启。
- **测试**：`node test/sync-unit.mjs`（纯函数）、`node test/sync.mjs`（临时目录起网关，不碰 8484）。
- **桌面 iCloud**：两台 Mac 若同步 Desktop，源码 worktree / 枢纽数据不要放在会互踩的桌面路径。

## 刷新凭证（通常无事可做）

| 场景 | 你需要做的 |
|---|---|
| **CANNWork JWT 过期**（每 24h） | 打开 VSCode 的 CANNWork 扩展**重新登录**。网关每次请求现读 session.json，登录即生效，无需重启。过期返回带指引的 502（`jwt_expired`）。 |
| **VK 失效/换账号** | 无需操作。VK 链路：`auth.json` → `/cannbot/api/ai-keys/vk/my`（JWT 换取，权威来源）→ 遗留接口兜底，缓存 `vk-cache.json`；上游 401 跳过缓存重取并重试一次（403 是账号权限问题，不重试）。 |
| **静态 token 失效/更换** | 管理台「供应商配置」卡编辑粘贴新 token（或改 providers.json / 刷新 tokenFile 指向的文件），保存即热加载，无需重启。 |
| **不确定状态** | `./status.sh` 看各上游体检；或管理台订阅上游卡。 |

## 排障

```bash
./status.sh                       # 服务 + 各上游凭证 + 最近请求
tail -f ~/.local/share/personal-gateway/proxy.log
tail -50 ~/.local/share/personal-gateway/logs/proxy.err.log
node test/smoke.mjs               # 端到端回归（不依赖真实订阅）
node test/robustness.mjs          # 稳健性回归（Multi-byte / 断流 / 原型污染 / 跨站 / 并行 tool_use）
```

| 现象 | 原因与处理 |
|---|---|
| 401 `gateway_auth_failed` | 客户端没带/带错网关 token → 用 install.sh 打印的 token |
| 502 `jwt_expired` / `jwt_missing` | CANNWork 未登录/过期 → 重新登录即可 |
| 502 `provider_auth_missing` | 静态 token 未配置 → providers.json 补 auth；注意 launchd 里 env 不生效 |
| 上游 403 "Model not allowed" | 订阅账号无该模型权限，与网关无关 |
| 模型不在 /v1/models | 该订阅 models.source 或列表配置问题；也可显式 `pid/model` 直呼（defaultProvider 兜底） |
| 连接拒绝 | 网关没运行 → `./install.sh`；换过端口则客户端同步改 |
| 改了代码不生效 | 重跑 `./install.sh`（launchd 跑运行时副本）；改 providers.json 则即时生效 |

### 环境变量（写进 launchd plist 或前台导出）

前缀 `PGW_`（2026-11 更名前为 `CANNBOT_`，旧名仍被识别作兜底）：

| 变量 | 缺省 | 说明 |
|---|---|---|
| `PGW_PROXY_PORT` | `8484` | 监听端口（`./install.sh <端口>` 一步到位；providers.json gateway.port 亦可） |
| `PGW_CONFIG_FILE` / `PGW_LOG_FILE` / `PGW_STATS_FILE` / `PGW_TODOS_FILE` / `PGW_REPORTS_FILE` / `PGW_VK_CACHE` / `PGW_STATS_SYNC_FILE`（枢纽聚合落点）/ `PGW_SQLITE3`（Windows/Linux 指定 sqlite3 路径） | 运行时目录 | 各运行时产物位置覆盖（测试用；VK 缓存含活凭证，前台联调务必指到临时目录） |
| `PGW_SESSION_FILE` / `PGW_AUTH_FILE` | opencode 目录 | cannwork 凭证来源（provider auth 里也可配） |
| `PGW_EXCLUDE_MODELS` | 空 | 追加到各 provider models.exclude 的隐藏模型 |
| `PGW_CC_DIR` / `PGW_ZCODE_DB` / `PGW_OPENCODE_DB` / `PGW_CURSOR_DIR` | 各 agent 真实数据目录 | 报告数据源根路径覆盖（测试用） |
| `PGW_M1DDC` | `~/bin/m1ddc` | 显示器切换工具路径（测试用 mock） |
| `PGW_SQLITE3` | macOS `/usr/bin/sqlite3`，其余平台查 PATH | sqlite3 CLI 路径（汇报读会话库用；Windows 装 sqlite.org tools 后可用 PATH） |
| `PGW_MAX_BODY_MB` | `32` | 请求体上限（providers.json gateway.maxBodyMB 亦可） |
| `PGW_REPORT_RETRY_DELAY_MS` | `1500` | 报告两级总结失败重试间隔 |
| `PGW_REPORT_BODY_TIMEOUT_MS` | `120000` | 报告上游响应体读取的整体 deadline |
| `PGW_SKIP_LAUNCHCTL` | 空 | 设 1 跳过 launchctl 步骤（脚本演练；旧名 CGP_SKIP_LAUNCHCTL 也认） |
| `PGW_OPENCODE_TV_DEMO` | 空 | 设 1 强制 OpenCode 电视演示帧（联调用） |

## 回滚（完全撤销）

```bash
./uninstall.sh --revert-configs   # 停服务 + 回滚 zcode 配置（有备份的那份；v2 无备份会显式警告并给手工指引）
rm -rf ~/Desktop/project/personal_workshop
```

卸载会先把 `providers.json` / `todos.json` / `reports.json` 与坏文件自愈的 `*.bad` 现场备份
抢救到 `~/.local/share/personal-gateway.data-backup-<时间戳>/` 再清理运行时目录
（新旧目录都会清理）。
脚本演练/测试时务必带 `PGW_SKIP_LAUNCHCTL=1`（旧名 `CGP_SKIP_LAUNCHCTL` 也认；跳过
launchctl 步骤——launchctl 作用于用户域、与 HOME 无关，沙箱 HOME 下跑也会停掉真实服务）。

## 已知注意事项

- **CANNWork 2.0.2 已适配**：模型列表走 `/cannbot/api/models/list`（遗留 `/models/personal` 兜底），
  VK 存 `~/.local/share/opencode/auth.json`，`/healthz` 的 `auth` 块与订阅上游卡可查来源与配额。
- ZCode.app 在 UI 里改动 provider 时可能重写 `provider_config.json`，把 baseUrl 改回 bigmodel。
  发现 zcode 又报"余额不足"时先 `./status.sh`，再
  `grep -o '127.0.0.1:8484' ~/.zcode/v2/provider_config.json`（无输出即被改回）。
- 原理备忘：zcode CLI 0.16.9 忽略配置里的 `model.main`，实际用个人 provider 存储里第一个 provider
  的第一个模型——这是改接 `glm` provider 而不是新增 provider 的原因。
- **防自我代理环路**：providers 的 baseUrl 必须直连上游官方域名，绝不指向网关自身。
- 详细排查历史见 `~/Desktop/CANNBot网关接入zcode-进度报告.md`。
