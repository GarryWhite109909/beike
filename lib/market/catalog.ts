/**
 * The catalog that ships with the product. Skills are not listed here: they
 * are generated from the installed skill directories (see `./skill-items`),
 * so the skill tab can never disagree with what the loader can actually read.
 *
 * Plugins group existing skills and name the tools they work with. A plugin
 * does not register tools by itself: the runner still gates every tool on a
 * real capability, and a plugin may only make its skills available and add
 * its guidance to the system prompt.
 */
import type { MarketItem } from './types';

export const MARKET_PLUGINS: readonly MarketItem[] = [
  {
    id: 'plugin:zhixu-ppt',
    type: 'plugin',
    name: 'zhixu-ppt',
    title: 'PPT 课件插件',
    summary: '把资料和提纲变成可编辑课件：逐页改写、版式检查、导出可编辑 PPTX。',
    description:
      '根据课件目标选择制作流程。新建或整体改版时，按页组合排版、配图、数据、图解和课堂节奏。导入与局部修改保留原版式，默认保持可编辑。',
    version: '1.0.0',
    author: '知序',
    license: 'MIT',
    tags: ['PPTX', '逐页编辑', '课件'],
    stages: ['小学', '初中', '高中', '大学', '职业教育'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '课件制作'],
    properties: ['可编辑', '可下载'],
    defaultInstalled: true,
    defaultEnabled: true,
    availability: 'ready',
    provides: {
      skills: [
        'ppt-workflow',
        'slide-dsl',
        'slide-craft',
        'pptx-import',
        'presentation-design',
        'slide-typography',
        'slide-art-direction',
        'slide-evidence',
        'slide-diagram',
        'slide-sequence',
      ],
      tools: ['import_pptx', 'edit_deck', 'audit_slide_layout'],
      promptBlock:
        'For slide decks, follow ppt-workflow end to end: read presentation-design for a new visual direction, choose relevant specialists per page, check the saved page with audit_slide_layout and a real render, then repair. Preserve an uploaded deck with pptx-import. For local repairs use pro-editing and consult slide-craft or slide-dsl as needed. Keep text and evidence editable unless the user requests images.',
    },
  },
  {
    id: 'plugin:zhixu-interactive-lab',
    type: 'plugin',
    name: 'zhixu-interactive-lab',
    title: '3D 互动实验插件',
    summary: '生成可拆解、可调参的 three.js 实验页面，并用 verify_scene 做页面验收。',
    description:
      '面向物理、化学、生物的演示实验：先读 interactive-lab 的工作流与页面契约，再生成页面，最后用 verify_scene 清零错误结论。',
    version: '1.0.0',
    author: '知序',
    license: 'MIT',
    tags: ['Three.js', '可拆解', '实验'],
    stages: ['初中', '高中'],
    subjects: ['物理', '化学', '生物'],
    uses: ['实验演示', '课堂互动', '科普视频'],
    properties: ['可互动', '可录制'],
    defaultInstalled: false,
    defaultEnabled: true,
    availability: 'ready',
    provides: {
      skills: ['interactive-lab', 'deep-interactive'],
      tools: ['generate_scene', 'verify_scene', 'render_scene_preview'],
      promptBlock:
        'The 3D interactive lab plugin is installed: for an interactive or 3D experiment page, read the interactive-lab skill first and finish with verify_scene before reporting the page as done.',
    },
    requires: [
      {
        kind: 'capability',
        label: '渲染服务的页面验收能力',
        note: 'verify_scene 需要 render-service 的 /interactive-verify',
      },
    ],
  },
];

/**
 * Connectors bind an external service. None of them can be installed yet:
 * the runtime has no MCP client and no connector credential store, so each
 * entry states what it would need. They are listed so the gap is visible in
 * the product instead of only in the roadmap.
 */
export const MARKET_CONNECTORS: readonly MarketItem[] = [
  {
    id: 'connector:lazymind',
    type: 'connector',
    name: 'lazymind',
    title: 'LazyMind PPT 工作流',
    summary:
      '外部 AI Skill Runtime：检索取材 → 大纲确认 → 生成幻灯片 → 自然语言局部修改 → 导出可编辑 PPTX。',
    version: '0.5.1',
    author: 'LazyAGI',
    license: 'Apache-2.0',
    homepage: 'https://github.com/LazyAGI/LazyMind',
    tags: ['PPTX', '工作流', '外部服务'],
    stages: ['初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '课件制作'],
    properties: ['开源', '可编辑'],
    defaultInstalled: false,
    defaultEnabled: false,
    availability: 'reserved',
    unavailableReason:
      'LazyMind 通过 MCP 把 PPT 工作流暴露给外部 agent，知序还没有 MCP 客户端；接入后本条目才会变为可安装。',
    provides: { skills: [], tools: [] },
    requires: [
      {
        kind: 'mcp',
        label: 'LazyMind MCP 服务',
        note: '桌面版或 Docker 部署，前端默认 http://localhost:8090',
      },
    ],
  },
  {
    id: 'connector:feishu',
    type: 'connector',
    name: 'feishu',
    title: '飞书',
    summary: '把课件、教案和课堂链接发到飞书群与云文档。',
    version: '0.0.0',
    author: '知序',
    tags: ['家校', '分发', '外部服务'],
    stages: ['小学', '初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '资料检索', '课堂互动'],
    properties: [],
    defaultInstalled: false,
    defaultEnabled: false,
    availability: 'reserved',
    unavailableReason:
      '飞书连接器还没有接入：目前可以把课件导出为 PPTX 或独立网页，再手动发到飞书群与云文档。',
    provides: { skills: [], tools: [] },
    requires: [
      { kind: 'service', label: '飞书应用凭据', note: '需要自建应用的 app id / secret 与群授权' },
    ],
  },
  {
    id: 'connector:tencent-docs',
    type: 'connector',
    name: 'tencent-docs',
    title: '腾讯文档',
    summary: '把课件与题单导出成在线文档或幻灯片，便于教研组协同修改。',
    version: '0.0.0',
    author: '知序',
    tags: ['在线文档', '协同', '外部服务'],
    stages: ['小学', '初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '课件制作'],
    properties: ['可编辑'],
    defaultInstalled: false,
    defaultEnabled: false,
    availability: 'reserved',
    unavailableReason: '尚未实现腾讯文档连接器；导出仍走本地 PPTX 与独立 HTML。',
    provides: { skills: [], tools: [] },
    requires: [{ kind: 'service', label: '腾讯文档授权' }],
  },
  {
    id: 'connector:kdocs',
    type: 'connector',
    name: 'kdocs',
    title: '金山文档（WPS）',
    summary: '与 WPS 云文档互通：导出课件、读取教研组已有模板。',
    version: '0.0.0',
    author: '知序',
    tags: ['WPS', '模板', '外部服务'],
    stages: ['小学', '初中', '高中'],
    subjects: ['语文', '数学', '英语', '物理', '化学', '生物', '地理', '跨学科'],
    uses: ['备课', '课件制作'],
    properties: ['可编辑'],
    defaultInstalled: false,
    defaultEnabled: false,
    availability: 'reserved',
    unavailableReason: '尚未实现金山文档连接器。',
    provides: { skills: [], tools: [] },
    requires: [{ kind: 'service', label: '金山文档授权' }],
  },
];

/** Every statically declared item, in tab order. */
export const MARKET_ITEMS: readonly MarketItem[] = [...MARKET_PLUGINS, ...MARKET_CONNECTORS];
