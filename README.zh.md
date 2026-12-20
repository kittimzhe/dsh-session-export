# dsh-session-export

[English](https://github.com/kittimzhe/dsh-session-export/blob/main/README.md) | 中文

[![CI](https://github.com/kittimzhe/dsh-session-export/actions/workflows/test.yml/badge.svg)](https://github.com/kittimzhe/dsh-session-export/actions/workflows/test.yml) [![npm version](https://img.shields.io/npm/v/dsh-session-export)](https://www.npmjs.com/package/dsh-session-export) [![npm downloads](https://img.shields.io/npm/dm/dsh-session-export)](https://www.npmjs.com/package/dsh-session-export) [![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://github.com/kittimzhe/dsh-session-export/blob/main/LICENSE)

**如果这个插件帮到了你，点个 ⭐ 能让更多 DSH 用户发现它。**

为 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) 提供**确定性的会话证据报告**：`/transcript` 把会话写成**单文件 HTML 报告**或 Markdown/JSON/JSONL 转录，`/stats` 在终端打印统计卡，`/archive` 把原始会话日志写成逐会话 ZIP——全部落到本机路径，且支持任意持久化后端（JSONL 或 SQLite）。

**通过 `ctx.sessionQuery` 直读会话日志本身——无旁路采集、无驻留内存、无数据漂移。** 装插件之前的历史会话照样能导。

## 安装

**环境要求**：Node.js 20 或 22 · 挂载了 `commands` 与 `sessionQuery` 服务的 DeepSeek Harness profile（官方 `web` / `agent` profile 均满足）。

```sh
dsh plugin --profile web add dsh-session-export
```

## 试一次

在任意会话里：

```text
/transcript --html
```

```text
Exported 23 messages (41 tool calls, 128450 tokens) → /path/to/cwd/dsh-transcripts/transcript-a1b2c3d4-20260929T101530.html
```

一个自包含 HTML 文件——KPI 卡片、轮次时间轴、工具排行、错误高亮、暗/亮主题——离线可开，可打印成 PDF。

## 会话工具链

| 插件 | 层 | 回答的问题 |
|---|---|---|
| **`dsh-session-export`** | **证据层** | **"这个会话到底发生了什么？"** |
| [`dsh-session-recall`](https://www.npmjs.com/package/dsh-session-recall) | 记忆层 | "我以前做过什么，在哪？" |
| [`dsh-session-eval`](https://www.npmjs.com/package/dsh-session-eval) | 评测层 | "刚才的会话好不好？趋势在变好吗？" |

三者都通过同一个受信的 `ctx.sessionQuery` 接缝读取。

## 贡献

- **本地开发**：`npm ci && npm run doctor && npm run typecheck && npm test && npm run bundle`（Node 20/22；`npm run doctor` 自动修复未发布的 peer 依赖，见 [CONTRIBUTING.md](CONTRIBUTING.md) 第零步）。
- **源码入口**：[`src/render/html.ts`](src/render/html.ts)、[`src/render/markdown.ts`](src/render/markdown.ts)、[`src/mask.ts`](src/mask.ts)——完整源码地图见 [CONTRIBUTING.md](CONTRIBUTING.md)。
- **当前缺口**：前三项（#5 diff 块撑破、#6 连接串脱敏、#7 排行条锚点）均已交付——余下工作浏览 [issues](https://github.com/kittimzhe/dsh-session-export/issues) 与 [`good first issue` 标签](https://github.com/kittimzhe/dsh-session-export/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22)。
- **规矩**：行为变更必须带测试；文档必须 `README.md` 与 `README.zh.md` 同步改；版本发布由维护者执行。详见 [CONTRIBUTING.md](CONTRIBUTING.md)。

## 命令契约

| 输入 | 结果 |
|---|---|
| `/transcript` | 导出当前会话 → `<会话 cwd>/dsh-transcripts/transcript-<id8>-<时间戳>.md` |
| `/transcript --html` | **单文件 HTML 报告**：KPI 卡片、轮次时间轴、工具排行、错误高亮、暗/亮主题、打印转 PDF |
| `/transcript --json` / `--md` / `--html` / `--jsonl` | 任意组合输出格式 |
| `/transcript <path>` / `--out <path>` | 写入指定路径（`--out` 后允许空格；遇到下一个 `--flag` 即停止解析路径，因此 flag 可写在 `--out` 之后） |
| `/transcript --id <sessionId>` | 导出另一个会话 |
| `/transcript --query <phrase>` | **检索式导出**：只保留被 session-query 全文检索命中的条目，与其它筛选取交集（需要具备检索能力的后端，如官方 SQLite 后端） |
| `/transcript --jsonl` | **JSONL 证据切片**：一行一个 JSON 对象（`seq`/`time`/`kind`/`role`/`text`，可选 `tool`/`error`/`turn`）——与其余格式同一管线，脱敏同样生效 |
| `/transcript --last 30m` | **部分导出**：最近 30 分钟的条目（`7d`/`12h`/`30m`/`90s`） |
| `/transcript --last-turns 3` | **按轮次导出**：最近 3 轮对话（一轮 = 用户消息 → 下一条用户消息；末尾不完整的轮次也计入） |
| `/transcript --turn 42` / `--turns 40:42` | 导出单轮或闭区间轮次（1 起）；越界上界自动收敛，选不到任何轮时报错并给出实际轮数 |
| `/transcript --errors-only` | **调试视图**：报错的工具结果 ± 两条上下文 |
| `/transcript --mask` | **脱敏**：遮蔽 API key、Bearer token、私钥、邮箱、数据库 URL 凭据等 |
| `/transcript --mask-hash` | **确定性脱敏**：密文变 `#xxxxxxxx` 摘要——同密钥同标记，相等性在脱敏后仍可判 |
| `/transcript --manifest` | **证据清单**：为本次每个导出物写 `.manifest.json` 边车（字节数 + SHA-256） |
| `/transcript --reproducible` | 将报告和清单的生成时间戳固定为零时刻，并使用稳定的默认文件名；相同日志和选项重复导出到相同路径时会覆盖文件，输出字节一致 |
| `/transcript --full` | 附上 log-only 事件附录 + Mermaid 轮次时间轴 |
| `/stats` | **终端统计卡**：消息、轮次、时长、工具调用（含失败）、token、成本、工具排行、sparkline——不写文件 |
| `/bundle` | **一键审查 ZIP**：转录报告 + 原始 JSONL 归档 + sha256 证据清单，为审计/审查流程设计 |
| `/bundle --jsonl` / `--format jsonl` | 把 JSONL 证据切片（`transcript.jsonl`）打进审查 ZIP |
| `/bundle --mask --manifest` | 脱敏转录 + 证据清单 |
| `/bundle --no-archive` | 仅转录报告（不含原始归档） |
| `/archive` | 归档当前会话（含子代理后代）→ 逐会话 ZIP |
| `/archive --all --since 7d` | 批量归档最近 7 天的全部会话 |
| `/diff <id1> <id2>` | **会话对比**：比较两场会话——公共前缀、独有尾部、stats 差量（终端或 `--html` 报告） |

与所有 `ctx.commands` 命令一样，这五条命令都运行在人类命令平面：结果不进模型历史，零 token 消耗。

## 检索式导出（`--query`，v1.12）

`/transcript --query <phrase>` 先检索后渲染：由 session-query 后端的全文检索在**这一个会话内**找出命中查询词的事件集合，导出时只保留 seq 落在命中集合里的可渲染条目，并与 `--last-turns` / `--turn` / `--turns` / `--last` / `--errors-only` 等既有筛选**取交集**。查询词取当前行余下的全部内容，多词短语无需引号（因此 `--query` 要放在最后；与 `--out` 不同，它会吃掉后面所有 token）。报告的 filter note 与 manifest scope 会如实记录查询词、原始命中数，以及有多少命中事件落在渲染表面之外（log-only 事件可能被检索命中，但永远不会被渲染）。

**上游定位、本插件成证据**：`dsh-session-recall` 负责跨会话检索定位，本插件把命中的会话变成磁盘上的证据——`/transcript --id <命中的 sessionId> --query <短语>` 就是跨会话复盘的一行式组合。

- **能力探测**：只有实现了 `searchEvents` 的后端（如官方 `dsh-session-query-sqlite`）支持 `--query`；后端不具备该能力时命令立刻报出明确的降级错误，而不是静默忽略筛选。
- **零命中**会给出提示（"换一个短语，或去掉 `--query` 导出全文"），绝不产出空报告；命中全部落在所选轮次之外时同理。
- 模型侧的 `transcript_export` 工具本版本未动——`--query` 目前是命令面能力。

## JSONL 证据切片（`--jsonl`，v1.12）

`/transcript --jsonl` 新增第四种导出格式：每个可渲染条目一行自包含 JSON 对象，UTF-8，末行换行：

```jsonl
{"seq":2,"time":1700000000002,"kind":"assistant","role":"assistant","text":"on it, reading the css\nbash {\"cmd\":\"grep -rn resume .\"}","tool":"bash","turn":1}
```

每行携带 `seq`、`time`、`kind`（`user` / `assistant` / `tool-result`）、`role`，以及压平后的 `text`（正文原样、工具调用为 `名称 + 参数`、工具结果为其内部文本，截断上限与 Markdown/HTML 相同），另有可选的 `tool`（涉及的工具名）、`error`（结构化错误或带错误标记的结果）与 1 起的 `turn` 轮次号（首条用户消息之前的条目不带）。切片与其余格式走**完全相同的管线**——buildEntries → 脱敏预处理 → 过滤（含 `--query` 交集）——因此脱敏承诺逐行成立，绝不输出未脱敏的原始事件。不写头行、不嵌生成时间戳：同样的输入总是渲染出字节一致的输出（开不开 `--reproducible` 都一样）；范围与脱敏溯源信息放在 manifest 边车和其它格式里。`--out` 扩展名派生与多格式组合沿用既有规则，`/bundle --format jsonl` 会把 `transcript.jsonl` 打进审查 ZIP。

## 项目定位

`dsh-session-export` 是**会话证据层**，不是记忆优化器。

- 核心价值是**可审计**（发生了什么、顺序如何、失败点在哪）。
- 核心价值是**可复现**（稳定输出、可移植文件、确定性渲染）。
- 核心价值是**可运维**（批量归档、落 Host 路径、可打印交付物）。

如果你的主要目标是上下文压缩或语义记忆，优先用记忆框架；如果主要目标是复盘取证、代码评审和事故复盘，优先用本插件。

## 为什么需要它

官方 `@deepseek-ai/dsh-session-log-export` 通过浏览器下载原始 JSONL/zstd ZIP，且仅支持 JSONL 后端；官方 `@deepseek-ai/dsh-session-stats` 提供基础统计投影。两者是毛坯层，本插件是建在其上的证据层——确定性复盘报告、SHA-256 清单、脱敏、策略包、输出契约、`/diff` 与 `/bundle`（见下方对比表）。

转录语义遵循 `@deepseek-ai/dsh-session/surface`：本插件渲染 **append-origin 表面事件**——用户真实看到过的全部内容——而不是模型可见表面（后者的 compaction 替换会抹掉用户已经读过的对话）。

## 设计血统

本插件与 DeepSeek 公开的主动式 agent 研究原型 [deepseek-ai/dsh-superagent-prototype](https://github.com/deepseek-ai/dsh-superagent-prototype)（《Exploring Super-agent Design: Towards a More Autonomous Agent System》）同属一个生态、同一套打包体系：都是经 `cordis.patch.yml` 组装的 DSH bundle。该设计体系的两条原则在这里直接成立：

- **注意力经济学。** 插件新增的每一个界面元素都在消耗人的注意力，价值撑不起成本的就该删。本插件不加常驻 UI——一切经命令触发，交付物是一份按需打开的自包含报告。证据只在被阅读时才花注意力。
- **外部文本是纯数据。** 报告逐字嵌入会话内容，因为转录是证据而不是指令；导出管线的任何环节都不会把转录文本回灌成 prompt。

## 竞品视角

| 能力重心 | 官方 `/export` | 旁路监听型导出 | 记忆框架类插件 | `dsh-session-export` |
|---|---|---|---|---|
| 主要产物 | 原始日志下载 | 可读转录文本 | 记忆/上下文优化结果 | **证据级会话复盘报告** |
| 数据来源 | 原始日志包 | 旁路事件流 | 推导后的记忆结构 | **会话主日志（`sessionQuery`）** |
| 历史覆盖 | 受后端限制 | 无补录常不完整 | 通常按召回策略选取 | **全量历史（含装插件前会话）** |
| 持久化后端 | 仅 JSONL | 监听器见到的 | 框架各异 | **任意后端（JSONL、SQLite…）** |
| 统计 | — | 面板计数器 | 框架各异 | **`/stats` 卡片 + 成本估算 + 工具排行** |
| 谱系 / diff / 时间轴 | — | — | — | **Mermaid 谱系、编辑器 diff、轮次时间轴** |
| 批量 | — | — | — | **`/archive --all --since`** |
| 运维交付 | 浏览器 ZIP | 常见单次导出 | 记忆状态/索引 | **HTML/MD/JSON/JSONL + `/stats` + `/archive`** |

官方生态说明（2026-09）：官方 `@deepseek-ai/dsh-session-log-export`（浏览器下载原始 JSONL/zstd ZIP，仅 JSONL 后端）与 `@deepseek-ai/dsh-session-stats`（基础统计投影）是原始工具层；本插件是其上的证据层——确定性复盘报告、SHA-256 manifest、脱敏、策略包、输出契约、`/diff` 与 `/bundle`。

## 模型可调用工具（v1.3）

设置 `exposeTool: true` 可注册 `transcript_export`——与导出内核相同的类型化工具，模型可直接调用。预期桥接：`dsh-session-recall` 命中返回 `sessionId`，模型交给 `transcript_export`，用户磁盘上就有完整证据报告。每次调用一种格式（默认 `html`，可选 `md` / `json`），可选 `mask` / `manifest` / `last`；文件始终落到标准 `dsh-transcripts` 目录（或 `defaultDir`），带时间戳、不覆盖。该工具默认关闭，因为会把写本机文件的能力交给模型。1.12 的 `--query` 与 `--jsonl` 目前是命令面能力，工具参数未变。

## HTML 报告长什么样

![HTML 报告（亮色主题）](https://github.com/kittimzhe/dsh-session-export/raw/main/docs/samples/report-light.png)
![HTML 报告（中文）](https://github.com/kittimzhe/dsh-session-export/raw/main/docs/samples/report-zh.png)
![HTML 报告（暗色主题）](https://github.com/kittimzhe/dsh-session-export/raw/main/docs/samples/report-dark.png)

`/transcript --html` 写出一个自包含文件——不引外部 CSS/JS，离线可开：

- **KPI 卡片**：消息数、工具调用（失败数标红）、token 进/出、时长、轮次、成本
- **轮次时间轴**：每轮一条彩色横条，按墙钟占比着色
- **工具排行**：横向条形图 + 每工具失败数
- **Token sparkline**：内嵌 SVG，每条 assistant 消息的输出 token 分布
- **错误焦点**：失败的工具结果红边框 + 横幅 + 自动展开；页头一键跳到第一个失败
- **JSON 语法高亮**：工具参数与 JSON 结果按 token 着色（key 蓝/字符串绿/数字琥珀）——不引外部高亮库
- **中英双语**：`lang: zh` 整份报告中文显示，默认英文
- **原生 tooltip**：悬停 KPI 卡、时间轴条、sparkline 柱看明细
- **原生折叠**：工具参数/结果与 reasoning 收进 `<details>`
- **按轮折叠**：转录按轮分组可折叠（时长 · 条数 · ⚠ 旗标）；长报告有粘性工具栏（TOC 芯片 + 实时搜索，`/` 聚焦）
- **复制按钮**：工具参数/结果/diff/推理块一键复制
- **暗/亮主题**：跟随系统 `prefers-color-scheme`，可切换且记忆
- **打印 → PDF**：`@media print` 规则；打印时自动展开全部折叠——Cmd+P 一步归档

Markdown 输出新增 **Mermaid 谱系图**（GitHub/VSCode 原生渲染），`--full` 时附 Mermaid 轮次甘特图。

## 成本估算

配置一次价格表，之后每次导出/统计都显示估算成本：

```yaml
- id: session-export
  name: 'dsh-session-export'
  config:
    pricing:
      inputPerMillion: 0.27   # 每百万输入 token 单价
      outputPerMillion: 1.10  # 每百万输出 token 单价
      currency: '$'           # 货币标签
```

可选设置 `pricing.cacheReadPerMillion`，单独计算缓存读取成本。用量计数互不重叠：`inputTokens` 仅为未缓存输入，`cacheReadTokens` 为额外的缓存输入。配置该单价（包括零）后，终端、Markdown 和 HTML 卡片会分别显示输入、缓存读取、输出成本及其总和。未配置时，原有双单价估算和输出保持不变。

## 完整安装（out-of-tree 插件）

从 npm：

```sh
dsh plugin --profile web add dsh-session-export
```

或从 GitHub：

```sh
dsh plugin --profile web add github:kittimzhe/dsh-session-export
```

然后在 profile 的 `cordis.patch.yml` 加一行（需要 `commands` 与 `sessionQuery` 服务，官方 profile 均已挂载）：

```yaml
- id: session-export
  name: 'dsh-session-export'
```

## 配置

插件行 config（全部可选）：

```yaml
- id: session-export
  name: 'dsh-session-export'
  config:
    preset: compliance                 # 一行策略包：'baseline'（默认）、'compliance'、'full'
    defaultDir: /absolute/output/dir   # 默认：会话 cwd + dsh-transcripts/
    argCharLimit: 512                  # 工具参数渲染上限
    resultCharLimit: 2048              # 工具结果渲染上限
    lang: zh                           # HTML 报告标签语言：默认 'en'，可 'zh'
    mask: true                         # 默认脱敏（--mask 按次开启）
    maskMode: hash                     # 替换模式：'mask'（占位符，默认）或 'hash'（确定性摘要）
    manifest: true                     # 默认写 .manifest.json 边车（--manifest 按次开启）
    maskPatterns: ['OPS-\d+']          # 额外脱敏正则
    pricing: { inputPerMillion: 0.27, outputPerMillion: 1.10, currency: '$' }
    archiveDir: /absolute/output/dir   # 默认：会话 cwd + .dsh-archives/
    includeDescendants: true           # /archive --id 默认含后代
    maxSessionsPerRun: 100             # /archive --all 安全上限
```

## Markdown 里有什么

- 表头：会话 id、项目、创建时间、agent preset、消息/工具调用数（含失败）、token 汇总、时长、成本、生成器
- 谱系：Mermaid 图 + 祖先链与子代理后代树
- 按日志顺序的转录：用户消息、assistant 消息（provider/model 出处、token 用量、可折叠 reasoning）、工具调用（参数截断；`str_replace_editor` 渲染成 ```diff 块）、工具结果（错误感知）
- `--full`：Mermaid 轮次时间轴 + log-only 事件附录

## 当前缺口

已交付的路线图项见 [CHANGELOG](CHANGELOG.md)；未完成的工作一律进 [issues](https://github.com/kittimzhe/dsh-session-export/issues)。原前三项（#5、#6、#7）均已交付。

## 已知限制

- 导出走受信的 `ctx.sessionQuery` 接缝；没有该服务的组合无法挂载本插件。
- `--query` 需要具备全文检索的 session-query 后端（如官方 SQLite 后端）；不具备时命令降级为明确报错，而不是静默忽略该参数。
- JSONL 切片不嵌头部或生成元数据——范围与脱敏溯源信息放在 manifest 边车和其它格式里。
- Token 汇总按 assistant 消息的 `usage` 记录累加；适配器未上报 usage 的步骤计零。
- 成本按配置牌价估算；仅配置 `pricing.cacheReadPerMillion` 时单独计算缓存读取成本，尚未建模缓存写入成本。
- 脱敏基于模式匹配、尽力而为：覆盖常见凭据形态，不保证遮蔽所有可能的秘密。
- Markdown 只对可能破坏代码块的内容做处理：`+`/`-` 开头的 diff 内容行重加前缀空格；含三个反引号开头之行的内容体改用四反引号围栏；其余内容原样输出。
- `/archive` 只出不进：DSH 没有写侧会话接缝，ZIP 是备份不是往返。

## 开发

```bash
npm ci
npm run doctor      # peer 依赖自检——见 CONTRIBUTING.md 第零步
npm run typecheck   # tsc --noEmit
npm test            # vitest run
npm run bundle      # tsdown -> lib/
```

## 许可

MIT

## 支持

如果 `dsh-session-export` 帮到了你，点个 ⭐ 能让更多 DSH 用户发现它，也让我们知道这套工具链值得继续做下去。

## 社区

- [贡献指南](CONTRIBUTING.md) · [安全策略](SECURITY.md) · [行为准则](CODE_OF_CONDUCT.md)
