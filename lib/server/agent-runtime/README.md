# 知序的编程底座与教学交付

## 统一执行结果

本机终端、项目沙箱和后续 Docker、SSH、WSL 执行器共享
[execution-contract.ts](./execution-contract.ts) 定义的 provider-neutral 执行边界。现有工具保持原有模型可见输出，并在 `details.execution` 附加统一回执，包含执行路线、操作 ID、生命周期状态、退出码、超时、取消状态、网络策略和资源限制。评测与任务恢复可以读取这份回执，而不需要识别底层执行器。本机前台执行默认限制 120 秒和 24,000 字符，后台进程默认限制 6 小时并在超时后回收进程树；本机网络策略回执为 `unknown`，因为当前确认流程没有提供 OS 级网络隔离。限制可由桌面部署环境变量收紧或放宽。项目沙箱回执标记为 isolated process tree。

教师说“让学生看懂样本量为什么会改变通过率”，知序应当能读数据、写程序、运行、发现错误、改正，再交付一份教室断网也能用的作品。编程能力由所有任务共用。教学能力体现在选择什么例子、让学生操作什么、用什么证据证明结论成立。

## 当前实现

| 环节 | 代码入口 | 可依赖的行为 |
| --- | --- | --- |
| 选择执行环境 | [runner.ts](./runner.ts)、[local-terminal.ts](./local-terminal.ts)、[executor-registry.ts](./executor-registry.ts) | 已配置且可用的会话云沙箱优先。执行器注册层统一描述 local、sandbox、Docker、WSL、SSH 和 cloud 的网络策略、隔离等级、后台能力与取消能力；`runtime_capabilities` 会探测当前机器上的前置条件，但不会安装、启动或自动连接外部环境。未注册沙箱工具时，满足单用户、回环地址和安装文件条件的 Windows 桌面端才提供本机执行。普通 Web 部署不开放宿主终端。本机后台进程的任务索引写入会话目录，重启后的 runner 可以继续查看日志并在进程仍存活时停止它。 |
| 了解能力 | [runtime-capabilities.ts](./runtime-capabilities.ts) | 桌面端可用 `runtime_capabilities` 查看本地包、浏览器资源入口、执行器和场景建议。支持 `focus` 查询。安装清单只说明软件条件，真实输入、授权和成功运行需要另外确认。 |
| 编辑与计算 | [workspace-fs.ts](./workspace-fs.ts)、[workspace-language.ts](./workspace-language.ts)、[workspace-git.ts](./workspace-git.ts)、[local-terminal.ts](./local-terminal.ts)、[agent-fs-tools.ts](../sandbox/agent-fs-tools.ts) | 会话目录内的文本编辑要求先读，写入前核对内容哈希；`fs_read` 可输出每行短哈希，`fs_edit_hashline` 用行号和哈希做并发安全的范围编辑；`code_symbols`、`code_definition`、`code_references` 用 TypeScript Language Service 做跨文件语义定位；`git_status`、`git_diff` 提供只读的仓库状态和差异审查。本地 `fs_read` 对视觉模型返回 PNG/JPEG/GIF/WebP 图片观察，并对 PDF 返回提取文本；两端的 `fs_read` 都把 `.ipynb` 渲染为带输出的单元格，`fs_grep` 默认字面量匹配，`regex: true` 时按 JavaScript 正则匹配；`fs_grep`/`fs_glob` 遵守工作区根与子目录的 `.gitignore`（支持目录规则、锚定与否定规则），并继续跳过凭据文件与常见依赖/构建目录。只读文件工具 `fs_list`/`fs_read`/`fs_grep`/`fs_glob` 可并行执行，`fs_write`/`fs_edit`/`fs_edit_hashline` 仍保持串行并由同一路径写队列保护。主任务和子任务共用同一路径的写入队列，各自维护读取版本。本机 Python、Node、PowerShell 脚本沿用原生确认，确认窗可显式选择「本会话内自动运行」——该信任只属于当前对话和当前服务进程，重启或新对话恢复逐条确认；失败返回错误和可用的缺包诊断。前台输出超过 24000 字符时保留预览，并把完整 stdout/stderr 另存为会话目录的 `.terminal/exec-*.log` 供 `fs_read` 读取。桌面端另有 `local_repl` 持久内核（[local-kernel.ts](./local-kernel.ts)）：同一会话与引擎的 Python/Node 变量、导入、函数和已加载模型跨调用保留；它与 `local_terminal` 共用原生确认与会话信任，`action: reset`、30 分钟空闲、超时/中止或重启会丢弃状态。显式授权的项目沙箱会话获得同名的 `fs_list`/`fs_read`/`fs_grep`/`fs_glob` 工具；有写入授权时追加 `fs_write`/`fs_edit`（沙箱内 `/home/user/project`，读取版本加服务端哈希校验），有命令授权时追加 `sandbox_run`/`sandbox_command_status`/`sandbox_cancel_command`。 |
| 编排工具 | [build-agent.ts](../../agent/runtime/build-agent.ts)、[nested-tools.ts](../../agent/runtime/nested-tools.ts)、[ptc-tools.ts](./ptc-tools.ts) | `run_code` 内部调用也经过工具授权、参数校验、超时、取消、执行记录和循环检查。允许并发的工具可重叠执行，独占工具按顺序执行。`run_code` 还提供受限的 `store`/`load`，把中间结果以原子 JSON 文件保存在当前工作区的 `.zhixu/ptc-store.json`，单值 64 KiB、总量 512 KiB、最多 128 个键。 |
| 分工 | [task-tools.ts](./task-tools.ts) | 桌面端和项目沙箱会话都提供 `task`，默认同步；后台任务在同一 runner 进程内跨轮存活。调研和复核角色只读，仅 worker 可以编辑（沙箱里同样受授权与哈希校验约束）。子任务拿到独立简报和按角色筛选的工具；worker 额外获得本机执行（`local_terminal`/进程工具）与 `browser`。项目沙箱的浏览器调用使用 `sandboxPort` 和可选 `sandboxPath`，服务端为当前 owner/session 签发短期预览票据，浏览器只访问该票据对应的隔离预览。只读角色不收执行工具。 |
| 外部扩展 | [mcp-tools.ts](./mcp-tools.ts) | MCP 支持 stdio、Streamable HTTP 和 SSE。远程地址连接前经过 URL 安全校验，工具数量或描述体积过大时只暴露 `mcp_search` 与 `mcp_call`，避免把整个目录塞进每次上下文。 |
| 检查与交付 | [browser-tool.ts](./browser-tool.ts)、[browser-script-runner.cjs](../../../scripts/windows-experience/browser-script-runner.cjs)、[artifact-verify.ts](./artifact-verify.ts)、[terminal-files.ts](./terminal-files.ts)、[work-file-checks.ts](./work-file-checks.ts) | `browser` 的短检查使用 `steps`，声明式检查使用 `program`，真正的交互验收使用 `script`：脚本在受 Node 权限模型限制的子进程中运行，通过 `page.evaluate`、`click`、`fill`、`drag`、`waitForFunction`、`viewport`、`screenshot` 等接口驱动真实浏览器，可循环、分支并调用页面暴露的 `window.__...` 函数；默认 300 秒、最长 600 秒，截图保存到工作区 `.zhixu/qa/` 并最多回传 `maxScreenshots` 张。还可用 `file` 打开工作区内已构建的大型 HTML 成品。`verify_artifact` 只读检查本机会话文件。下载列表只收录会话根目录下符合条件的文件。通过 `publish_file` 或 `workspace_file` 交付的页面有各自的检查结果。 |

### 宿主环境前置条件

执行器清单只做探测，不会替用户安装软件、启动服务或连接远程主机。当前 Windows 机器的探测结果是：Docker CLI 未发现；WSL 启动器存在，但没有可用的 Linux 发行版；OpenSSH 客户端已存在，但没有配置知序可使用的目标主机。

- 想启用 Docker 路线，需要手动安装 Docker Desktop，启动 Docker Engine，并确认当前用户可以执行 `docker info`。还需要设置固定的 `ZHIXU_DOCKER_IMAGE`，避免执行器隐式拉取未知镜像。
- 想启用 WSL 路线，需要手动安装并初始化一个 WSL2 发行版。安装过程可能需要网络和重启，知序不会自动触发。
- 想启用 SSH 路线，不需要再安装 SSH 客户端。需要准备明确授权的目标主机、密钥或代理、`known_hosts`，再通过部署配置设置 `ZHIXU_SSH_TARGET`。当前代码只探测这些条件，真正的 SSH 执行适配器仍待接入。
- Docker、WSL 和 SSH 的真实执行适配器仍待接入。当前不安装这些组件也不影响本机终端和已授权项目沙箱的使用。

### 统一工具契约、权限与隔离

- **ToolContract**（[tool-contract.ts](../../agent/runtime/tool-contract.ts)）：每个工具在 `name`/`description`/`parameters`/`execute` 之外声明（或由安全默认归一化）input/output schema、`readOnly`、`destructive`、`sideEffectScope`、风险等级、是否需要审批、超时/取消、结果预算和 trace 策略。高风险工具（本机终端、持久内核、文件读写、沙箱命令、MCP、记忆、子任务、`run_code`、LSP 写入与 Git）显式声明契约；`buildAgent` 在调用前统一检查。
- **执行边界**（[execution-profile.ts](../../agent/runtime/execution-profile.ts)）：`review` 拒绝所有非只读工具；`teaching`/`coding-sandbox` 等不允许本机进程的模式拒绝 `system` 作用域工具；沙箱内命令属于 `sandbox` 作用域，与宿主进程分离。`ExecutionProfile` 规则是纯函数，broker 与运行时共用。
- **Permission Broker**（[permission-broker.ts](../../agent/runtime/permission-broker.ts)）：所有工具调用（包括 `run_code`/嵌套编排和子 Agent 继承的 broker）经过同一个决策点。规则支持 `allow` / `ask` / `deny`、工具名 glob/正则、作用域和最低风险过滤，优先级 deny > ask > allow；支持会话授权、`onRequest` 审批回调、工具自带原生确认的兼容模式，以及 `onDecision` 审计记录。生产 runner 目前使用兼容模式：本机终端/内核仍由原生确认窗口负责，其余调用经过 profile 约束与规则检查。
- **Agent Run Summary 与审批协议**（[tool-observer.ts](../../agent/runtime/tool-observer.ts)、[build-agent.ts](../../agent/runtime/build-agent.ts)、[permission-requests.ts](./permission-requests.ts)）：每个 agent cycle 聚合 run、model step、tool 成功/失败/阻断/取消、模型重试、长度续写、耗时和 token usage，写入 `agent_run_summary` 生命周期事件。统一 broker 的请求与最终决定分别写入 `permission_request` 和 `permission_decision`，请求带有稳定的工具调用标识、契约和有界输入摘要。需要人工确认的契约会等待当前 runner 的审批桥，`GET/POST /api/agent/sessions/:id/permissions` 按会话 owner 读取和回应待处理请求，回应先写入 `permission_response` 再唤醒等待者。请求和回应同时进入 durable event log，runner 重启后旧请求仍可审计，但不会被另一个请求误消费。生产 runner 仍保留本机终端和内核的原生确认兼容路径。
- **结果预算与 Artifact Store**（[tool-result-budget.ts](../../agent/runtime/tool-result-budget.ts)）：超出 `maxModelBytes` 的文本按字节安全截断；`strategy: 'artifact'` 且工作区可用时，完整输出另存到 `<会话工作区>/.zhixu/artifacts/<traceId>-<tool>.txt`（默认单文件 8 MiB、保留最近 100 个），模型只收到有界预览和 `fs_read` 可读的相对路径。`traceId` 同时挂在工具结果、artifact 文件名与异步 trace 上下文上。
- **多作用域记忆**（[memory-tools.ts](./memory-tools.ts)）：沿用 owner 目录下的 user 记忆，同时为工作区和会话提供 project、session 作用域。搜索结果带作用域前缀，读写删除默认保持 user 作用域，旧 Markdown 文件无需迁移。
- **代码智能与评审**（[workspace-language.ts](./workspace-language.ts)、[workspace-git.ts](./workspace-git.ts)）：除符号/定义/引用外，提供 `code_diagnostics`（语法/类型/建议诊断）、`code_actions`（只读列出 quick fix）、`code_apply_fix`（校验路径与重叠编辑后应用）和 `code_rename`（默认预览，`apply: true` 原子写入跨文件重命名）；`git_review` 把 diff 解析为带稳定 hunk id、增删统计、未跟踪文件和风险提示的结构化结果。
- **子 Agent 隔离**（[workspace-worktree.ts](./workspace-worktree.ts)、[task-tools.ts](./task-tools.ts)） 桌面端 worker 在 Git 仓库根目录下创建 `.zhixu/worktrees/<taskId>` 和 `zhixu/<taskId>` 分支。临时索引记录启动时的工作文件，包括已暂存、未暂存、删除和未被忽略的新文件。快照排除 `.agent`、`.zhixu` 和文件工具标记的敏感路径。子工作树中继承的改动处于暂存状态。回写只比较子任务启动前后的差异，保留父工作区的暂存状态。冲突时保留子工作树供检查。Git 仓库缺少 HEAD、工作区是仓库子目录或隔离失败时，worker 返回 `worktree_setup_failed`。普通非 Git 目录仍共享工作区。工作树只隔离文件改动，终端的操作系统权限由执行环境决定。

### 1M 上下文窗口下的上下文设计

- **压缩阈值与保留尾部随窗口缩放**（[compaction-runtime.ts](../../agent/runtime/compaction-runtime.ts)）：≥512k 窗口默认预留 8%（避免接近 100% 才触发），压缩后保留 12.5% 的近期上下文（上限 250k tokens）；实测输出窗口（如 393k）仍按 `max(reserve, outputWindow)` 预留。小于 512k 的窗口保持原 pi 默认值（16k 预留 / 20k 尾部）。
- **稳定前缀，易变状态走尾部**（[runner.ts](./runner.ts)）：系统提示只保留稳定内容；launch 选择、技能提示与 workspace checkpoint 指引改放到对话末尾的 host-state 尾消息（wire-only，不落库），每轮 guidance 变化不再让 1M 级前缀缓存整体失效。
- **大窗口读取**（[workspace-fs.ts](./workspace-fs.ts)）：模型上下文 ≥512k 时 `fs_read` 默认 600 行（原 300）、上限 2000 行（原 1000）、字符预算 80k（原 30k），减少多轮翻页。
- **输出不盲目放大**：`local_terminal` 预览仍限制 24k 字符，超限部分落盘到 `.terminal/exec-*.log`，由模型按需读取。

### 工具目录与延迟发现

- **延迟工具目录**（[deferred-tool-search.ts](../../agent/runtime/deferred-tool-search.ts)、[build-agent.ts](../../agent/runtime/build-agent.ts)）：`buildAgent` 接受 `deferredTools.names` / `categories`。这些工具仍在统一 allowlist 与契约校验内，但不进入初始 tool schema；模型通过生成的只读 `tool_search` 工具按任务短语、类别、中文别名或精确工具名搜索并激活，匹配结果返回名称、类别、说明与参数 schema，下一轮由 `prepareNextTurnWithContext` 刷新上下文后即可直接调用。无匹配或空查询只返回分类目录，不激活工具；已存在自定义 `tool_search` 时不注入。已激活的名称通过 `onActivated` 回调记入 runner 进程内的会话级缓存（最多 256 个会话），同一进程的下一轮会作为 `initialActive` 预激活，避免重复搜索；重启进程后重新按需搜索。
- **runner 的分组**：非教学会话把课程/舞台与生成媒体（`dslTools`）、课程目录（`curriculumTools`）、材料与材料库、花名册、语音克隆、个人历史、场景预览/验收标记为延迟工具；工作区、文件、终端、浏览器、交付、搜索、技能、任务、`run_code` 等核心工具保持常驻。基线测试中 45 个注册工具只先暴露 11 个核心工具加 `tool_search`，其余 34 个在需要时加载。
- **提示与缓存**：延迟目录说明通过 wire-only host-state 尾消息追加，不修改稳定的系统提示前缀；搜索结果按大小上限截断，`tool_search` 自身走统一工具契约、超时、观察者与结果预算。

### 模型调用韧性与输出续写

- **两层重试各司其职**（[stream-recovery.ts](../../agent/runtime/stream-recovery.ts)、[model-failure.ts](../../agent/runtime/model-failure.ts)）：连接级重试仍由 AI SDK 按 `maxRetries`（默认 2，可用 `OPENMAIC_AGENT_MODEL_TRANSPORT_RETRIES` 调整）与模型回退处理；AI SDK 已耗尽连接重试的错误不会在恢复层再次放大。恢复层负责 SDK 无法重试的情况：空闲超时（`responseIdleTimeoutMs` 现在对所有 agent 请求生效）、流在终态事件之前结束、内容尚未释放时的错误事件，以及空的 stop 回复。
- **只在内容释放前重试**：一旦向前端或 pi 循环转发过 text、thinking 或 tool-call 事件就不再重试，避免重复输出或重复执行工具；一次逻辑调用只转发一次 `start` 事件。
- **共享预算与退避**：主代理与子代理共用同一个运行预算（默认 8 次重试，`OPENMAIC_AGENT_MODEL_RETRY_MAX`），使用指数等抖动退避（基数 2000ms、上限 30000ms，`OPENMAIC_AGENT_MODEL_RETRY_BASE_DELAY_MS` / `..._MAX_DELAY_MS`），单次故障窗口最长 180s（`..._MAX_ELAPSED_MS`）。失败分类识别 429、5xx、529、网络、超时、配额拒绝、鉴权、上下文溢出与内容过滤，并读取 `Retry-After` / `retry-after-ms`（优先于计算退避；超过剩余窗口时直接失败）。空回复最多额外重试 1 次（`OPENMAIC_AGENT_MODEL_EMPTY_REPLY_RETRIES`），同样消耗共享预算。
- **输出预算续写**（[length-continuation.ts](../../agent/runtime/length-continuation.ts)）：纯文本回复因输出上限截断时，以“从截断处继续且不重复”的指令续写并合并为同一条 assistant 消息，默认最多 2 次（`OPENMAIC_AGENT_MODEL_LENGTH_CONTINUATIONS`），用量累加；若被截断回复包含已移除的工具调用（[length-stop.ts](../../agent/runtime/length-stop.ts) 的 provenance），不续写并保持原来的 `length` 失败语义；续写请求失败时保留已生成文本并以 `length` 结束。
- 重试、恢复与预算/窗口耗尽都会写入 `AgentRunner` 日志；`withStreamRecovery` 的 `onEvent` 可供测试与后续会话事件使用。

### 子任务的生命周期

`task` 默认同步；设为 `background: true` 会返回任务 ID。后台子任务在同一个 runner 进程内绑定会话而不是单轮对话：主任务正常结束后仍在运行，下一轮可以用 `task_output` 取结果（单次最多等待 30 秒）、用 `task_append` 追加指令（子任务正在运行且其循环可接收时实时注入，否则等当前一轮成功结束后再处理，沿用简报和有长度限制的报告），或用 `task_stop` 停止并保留已写入的文件。仅当会话被取消、租约丢失或 runner 停止（`runner_shutdown`）时，后台任务才会被取消。

默认同时最多 4 个后台子任务，每个会话累计登记 32 个，超出时先淘汰最早已结束的记录。每个任务默认最多追加 4 次指令，累计限时 1800 秒，最多发起 120 次模型请求。可用 `OPENMAIC_AGENT_SUBAGENT_MAX_CONCURRENT`、`OPENMAIC_AGENT_SUBAGENT_MAX_TASKS`、`OPENMAIC_AGENT_SUBAGENT_MAX_FOLLOW_UPS`、`OPENMAIC_AGENT_SUBAGENT_TIMEOUT_MS` 与 `OPENMAIC_AGENT_SUBAGENT_MAX_TRANSPORTS` 调整。

后台任务在每次请求前记录模型调用次数，在请求、15 秒心跳和本轮结束时记录活跃时长。追加指令和恢复任务共用剩余额度，等待下一次指令或进程接管的时间不计入。任务状态保存到会话事件日志和可用的本地 `.agent/tasks.json`。旧记录缺失的用量按零计算。异常退出只能恢复到最后写入的检查点，无法保证外部命令只执行一次。

后台子任务执行非只读工具或合并工作树前，先保存 `pending` 操作记录。配置了会话事件日志时必须等到日志确认写入，仅使用本地存储时必须成功写入任务索引。工具返回后记录 `returned` 或 `error`。工具返回时后台命令可能仍在运行。记录保留最近 32 项和所有未确认操作，包括可用的工作树标识、沙箱命令 ID 或本机后台进程 ID，不保存调用参数和原始输出。

接管时，有操作记录或事件日志读取不完整的中断任务保持 `orphaned`，通过 `task_output` 查看 `operations`。先核对现有文件和命令状态，再把 `reviewOperationId` 作为 `reviewedOperationId` 传给 `task_resume`。沙箱使用 `sandbox_command_status`，本机后台进程使用 `process_output`。只有没有这些记录的中断任务可自动继续。桌面端在 `.agent/task-claims/` 创建接管凭证，超过 45 分钟后可回收。恢复会启动新一轮子任务，旧进程和旧工作树不会自动恢复。

### 三种不同的验收证据

1. **文件结构**。检查 JSON、GeoJSON、HTML、Office 包、PDF、GLB、STL、WAV、MIDI 和常见图片的部分结构。结果明示 `scope: structure_only`，列出 `checks`、`passed` 和 `unverified`。文件上限为 64 MiB，JSON 另有 8 MiB 上限。通过检查仍可能存在排版、播放或内容错误。
2. **实际行为**。课堂互动页优先交付单文件 HTML。由[浏览器资源清单](../../../packages/@openmaic/generation/src/interactive-libraries.ts)提供固定版本的库，例如 ECharts。先内联资源，再让离线浏览器执行点击和观察断言。缺少浏览器或验证进程时，只报告实际完成的检查。
3. **学科正确性**。用原始资料或独立计算给出预期值，再对照学生能看到的结果。当前提供场景建议和部分样例测试，通用学科评测仍待建设。用生成作品自己的公式再算一次，无法排除同一个公式写错两次。

## 三个任务如何选择工具

| 教师的要求 | 制作和交付 | 应该核对的事实 |
| --- | --- | --- |
| 给样本加 5 个未通过者 | 离线 ECharts 页面，先让学生预测，再点击按钮 | 通过人数保持 3，分母从 5 变成 10。两种窗口宽度都应从 60% 变为 30%。[浏览器回归样例](../../../tests/agent-runtime/offline-chart.test.ts)覆盖这一步。 |
| 画四川盆地真实等高线 | 先检查高程网格的来源、许可、覆盖范围、坐标系和单位。有数据再提取等高线并输出 GeoJSON 和离线页面 | 没有 DEM 时说明缺失，向教师索取数据或提供明确标为模拟的原理示意。真实图要核对已知位置和高程，行政边界无法替代地形。 |
| 逐步讲解 Python 循环 | 对可信短例子用 `sys.settrace` 生成变量轨迹，导出 JSON，由离线页面逐步回放 | 对照手算结果检查第一步、最后一步、空输入和边界值。回放页面不执行学生输入的代码。 |

后两项是推荐工作流。当前没有内置四川盆地 DEM，也没有通用的学生代码在线判题环境。

## 接下来优先建设

1. **隔离本机执行并控制网络访问**。统一 Permission Broker 已提供 `allow/ask/deny` 规则、profile 网络门控、会话授权和 durable 审批回传 API，执行回执现在记录 timeout、output、process tree 等限制。本机仍属于 best-effort 进程树回收，处理不可信学生代码前还需要真正隔离进程树、限制挂载目录、默认限制网络和设置资源配额。学校数据外发要有明确授权。
2. **把可复现评测入口接入实际对照**。已提供 `eval/agent-headless/`（`eval:agent-headless`）：复用 `buildAgent`/`runNativeChild` 与工作区工具，按任务复制独立工作区、固定超时与模型请求上限、执行验证命令并输出 `result.json`/`summary.json`/`report.md`。仍需在同模型、同题、同预算下与 MiniMax Code 等对照，记录人工干预与费用；该入口尚未覆盖生产 runner 的持久会话、压缩、技能与课程层。
3. **按需求分发学科包和数据**。默认保留常用 Python、Node 和浏览器资源。GIS、CAD、OCR、音视频等依赖根据真实任务失败率和体积决定是否独立分发。软件记录版本、平台、校验和及离线自检样例。数据另记来源、授权范围、更新日期、单位、适用地区与生成过程。禁止把缺数据当成缺软件去反复尝试安装。
4. **恢复长任务并控制工具目录大小**。后台子任务跨轮累计预算，并在接管前检查操作记录。数据库级任务图和外部命令的自动状态核对仍待建设。外部 MCP 工具按需发现并经统一 Permission Broker 审计，审批请求可以通过会话权限 API 回传并写入事件日志。

## 怎样判断底座有没有变强

通用编程组覆盖跨文件修复、失败测试定位、并发改写、取消后恢复、依赖缺失和离线构建。教学组覆盖上述三个场景，以及文档可读性、错误答案反馈和模拟数据标注。分别报告两组结果。课堂评测保留教师盲评，考察例子是否适龄、学生能否操作并解释现象。

自动化回归可以证明工具履行了各自的约定。判断整套产品与其他编程 Agent 是否对等，还需要同模型、同预算的端到端任务结果。
