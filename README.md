# 知序教研 · AI 备课工作台

> 把今天课堂上发现的问题，用到下一次教学里。

知序教研是面向中小学教师与教研组的 AI 教学工作台。它把「和教研 Agent 对话」与「课程、课件、交互实验、学情数据」放进同一个工作区：从一份教材或一个课题出发，完成备课、生成课件、试讲修改、设计交互实验、跨班改课，再把可复用的课例分享给同事。

本项目基于开源项目 [OpenMAIC](https://github.com/THU-MAIC/OpenMAIC)（MIT）定制而来，保留了它成熟的课件生成、课堂运行时与导出能力，并围绕真实教研场景扩展了教师工作台、平行班改课、交互实验工厂、开源学习广场与校本数据看板。

## 主要能力

- **教研工作台**（`/workspace`）：对话式 Agent 与课程、交付物并排显示，支持多标签页、生成过程可见、HTML / Office 文档 / 图片 / 音视频在线预览。
- **课程与课件**：从教学需求或教材材料生成大纲与课件页；支持 PDF、PPT、Word、表格、图片、音视频等材料导入；提供课堂试讲、编辑、交互场景、测验、素材管理与导出（离线 HTML、PPTX 等）。
- **平行班改课**：在已保存的课程中选定一页，填写课堂观察，由 AI 拟题或手写一道检测题，核对原页与插入位置后另存为独立的新课，原课保持不变。
- **交互实验工厂**：内置单摆、打点计时器、一次函数三个本地计算模板，支持设定条件、固定对照组、先预测再揭晓、导出离线单文件实验与实验报告。
- **开源学习广场与资源市场**：教师发布与研习公开课例，按需选用插件、技能与教学资源。
- **校本数据看板**：在授权范围内汇总真实作答与复测结果，辅助教研决策。
- **教研 Agent 运行时**：内置备课、命题、作业批改、学习诊断、课件设计、深度研究等技能；支持工作区文件读写与检索、本地终端、内置浏览器、联网搜索、MCP 工具、记忆、权限审批与长任务执行。
- **内置课堂运行时**：白板演算、聚光、激光笔、讨论、测验、仿真、代码、3D、PBL 等课堂场景。

## 技术栈

- Next.js 16（App Router）、React 19、TypeScript 5、Tailwind CSS 4
- PostgreSQL（课程、会话、素材与学习进度的唯一持久化存储，必需）
- pnpm 10 workspace，内部包位于 `packages/@openmaic/*`（dsl、generation、storage、importer、renderer、editor、exporter 等）
- Node.js >= 22.19（见 `.nvmrc`）

## 快速开始

### 1. 环境准备

- Node.js 22.19 及以上
- pnpm 10.28（`corepack enable` 即可）
- PostgreSQL 16，或本机可用的 Docker（用于 `pnpm db:up` 启动开发数据库）

### 2. 安装依赖

```bash
pnpm install
```

`postinstall` 会自动构建内部包并同步交互资源。

### 3. 启动数据库

```bash
pnpm db:up
```

默认在 `127.0.0.1:5432` 启动 PostgreSQL，数据库、账号与密码均为 `openmaic`（库名 `openmaic`，密码 `openmaic-dev`）。也可以使用已有 PostgreSQL，只需在 `.env.local` 中配置 `DATABASE_URL`。

### 4. 配置环境变量

复制 `.env.example` 为 `.env.local`，至少填写：

```dotenv
# 必需：PostgreSQL 连接串
DATABASE_URL=postgres://openmaic:openmaic-dev@127.0.0.1:5432/openmaic

# 启用教师工作台与 Agent 运行时
NEXT_PUBLIC_WORKBENCH_ENABLED=true
OPENMAIC_AGENT_RUNTIME_ENABLED=true

# 模型密钥（在 openmaic.yml 中以 ${VAR} 引用）
DEEPSEEK_API_KEY=
BEIKE_IMAGE_API_KEY=
```

模型与槽位在仓库根目录的 `openmaic.yml` 中配置（可从 `openmaic.example.yml` 复制）：`providers` 声明模型提供方与可用模型列表，`slots` 指定默认对话模型、图像模型等。密钥只写入 `.env.local`，修改 `openmaic.yml` 后需要重启开发服务器。

示例（本地默认使用 DeepSeek 对话模型与 OpenAI 兼容的图像接口）：

```yaml
providers:
  deepseek:
    preset: deepseek
    apiKey: ${DEEPSEEK_API_KEY}
    baseUrl: https://api.deepseek.com
    models: [deepseek-flash]

  beike-image:
    preset: openai-image
    apiKey: ${BEIKE_IMAGE_API_KEY}
    baseUrl: https://api.qiuqiutoken.net/v1
    models: [gpt-image-2]

slots:
  llm: deepseek:deepseek-flash
  image: beike-image:gpt-image-2
```

### 5. 启动开发服务器

```bash
pnpm dev
```

打开 <http://localhost:3000>，教师工作台位于 `/workspace`。

## 常用命令

| 命令 | 说明 |
| --- | --- |
| `pnpm dev` | 同步资源并启动开发服务器 |
| `pnpm build` / `pnpm start` | 生产构建与启动（standalone 输出） |
| `pnpm db:up` / `pnpm db:down` | 启动 / 停止本地开发数据库 |
| `pnpm test` | 运行 Vitest 单元测试 |
| `pnpm test:e2e` | 运行 Playwright 端到端测试 |
| `pnpm lint` | ESLint 检查 |
| `pnpm check:i18n-keys` | 校验多语言文案键 |
| `pnpm check` / `pnpm format` | Prettier 检查 / 格式化 |
| `pnpm build:packages` | 重新构建 `packages/@openmaic/*` 内部包 |

## 部署

### Docker Compose

```bash
docker compose up -d --build
```

Compose 会同时启动应用与 PostgreSQL，默认只监听 `127.0.0.1:3000` 并启用单用户模式。需要对外提供服务时，请先在 `.env.local` 中设置强随机的 `ACCESS_CODE`（未设置时任何能访问端口的人都可以打开、修改和删除课程库），再通过 `OPENMAIC_PUBLISH_ADDRESS` 指定监听地址。

### Windows 离线安装包

仓库提供 Windows 桌面分发脚本 `scripts/package-windows-experience.mjs`：打包 Next.js standalone 产物、内置 PostgreSQL 与 Python 运行时并生成 NSIS 安装程序（输出到 `output/`）。需要本机已安装 PostgreSQL（可用 `BEIKE_POSTGRES` 指定路径）与 NSIS 工具链。

## 目录结构

```text
app/                  Next.js 页面与 API 路由
  workspace/          教师工作台入口
  classroom/          课堂播放与编辑
  api/                身份、课程、生成、Agent 会话、市场、学校报告等接口
components/           界面组件（workbench、educator、classroom、scene-renderers 等）
lib/                  业务逻辑（agent-runtime、workbench、educator、generation、server、export 等）
packages/@openmaic/   课件 DSL、生成、存储、导入导出、渲染、编辑器等内部包
skills/               内置 Agent 技能（备课、命题、批改、课件设计等）
render-service/       课件与视频渲染服务
scripts/              资源同步、Windows 安装包打包等脚本
tests/ e2e/ eval/     单元测试、端到端测试与模型评测
```

更多设计说明见 [教师 Agent 蓝图](docs/TEACHER_AGENT_BLUEPRINT.md)。

## 数据与安全

- 课程、会话、素材与学习记录全部存储在 PostgreSQL 中，并按所有者（owner）隔离。
- `.env*`、`openmaic.yml`、`key.txt`、`data/`、`output/` 等包含密钥或本地产物的文件已在 `.gitignore` 中忽略，请勿提交。
- 对外部署务必设置 `ACCESS_CODE`；正式使用前请核对部署方的模型日志与数据留存设置。

## 许可证

[MIT](LICENSE)。本项目基于 [THU-MAIC/OpenMAIC](https://github.com/THU-MAIC/OpenMAIC) 定制，原版权声明保留在 `LICENSE` 中。
