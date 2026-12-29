# 嵌入课堂的交互页

已有课堂先读目标和插入位置，保留角色与其余页面。新课堂遵循 stage-design。只增加一个交互页面时不增设角色。课堂内使用 generate_scene 与 verify_scene，按部署的契约生成。页面可由页面模型一次写出，也可由主代理在会话工作区用 `workspace_file`（配合可用的 `local_terminal`、`browser`）写好并验证，再用 `generate_scene` 的 `parts` 或 `project` 提交；结构复杂、需要真实计算或预计多轮修补的 3D 与仿真页优先走工作区路线。沿用主技能的默认交互。只有装配关系才做机械拆装，连续结构提供可拖动分层、剖切或约束下的分解观察，并支持局部放大、返回和复位。

## 工作流

### 1. 读题：先定一个可观察的关系

用一句话写下这个页面要让学生看到什么变化、改变了什么条件。一个页面只服务一个关系；需要多个关系时拆成多个演示段或多个页面。

### 2. 核对真实参照

只要模型对应真实仪器、人体、机械、地形、实验现象或工程结构，建模前先核对真实参照。优先使用中国大陆教师能直接打开的来源：现行教材、国家中小学智慧教育平台、教育部门与高校实验指导、科普中国、仪器厂商公开说明。至少核对组成部件、相对位置、运动方向和操作顺序；条件允许时用两个独立来源交叉确认。记录来源名称、链接和核验日期，并把模型要表现的结构与原理写进设计说明。

只使用当前环境实际提供的搜索能力，不要假设教师或学校电脑有代理、Google、Chrome、付费账号或境外站点访问权限。来源无法在中国大陆直接访问时，改用已安装工具能打开的教材与本地资料，或教师提供的照片、视频与说明。没有可靠参照时，先做明确标注的“教学示意”，不虚构来源、不声称已核实。只有不同仪器版本会明显改变教学结论、关键结构无法判断或安全操作受影响时，才用 `ask_user` 请教师指定版本。

同一个模型的后续小改沿用已经核验的参照记录；只有出现版本差异、新部件、新物理行为或新证据推翻旧判断时才重新查证。搜索得到的证据用来指导结构，不照搬受版权保护的图片、图纸或素材。示意缩放与真实比例要分开标注。

### 3. 先写契约，再写模型

无论页面模型生成还是工作区编写，都先在生成参数或设计说明中写明对象和状态。连续曲面、轨道或截面可按功能区域组织观察对象，观察层的位移不改变模拟坐标。无需另交两张表。

- **零件表**：每个零件一个稳定 ASCII id（`[a-z0-9_-]`，不用中文、不用下标）、中文教学名、一句话作用、装配位置、拆解方向与间距。
- **状态表**：这一页会变化并被学生观察到的量（拆解程度、选中、聚焦、演示播放、电压、电流……），每个量写清单位与取值范围。

页面必须满足渲染模板里的契约 v1（C1–C5）。保留渲染器要求的接口，内部几何、交互设计、视图联动和演示方法按课题选择。`#experiment`、`#stage`、`#labels`、`#toolbar` 这些 id 不要改。契约的要点：

- 整个交互区包在 `<div id="experiment">` 里。
- `#experiment` 内有且只有一个 `<script type="application/json" data-maic-observation>`，内容是 `{"summary": "…", "state": {…}}`；每次语义变化都要重新发布。
- `state` 至少包含 `exploded`（0..1）、`selected`、`focused`（零件 id 或 null）、`playing`（布尔）、`parts[{id, name, moved}]`、`camera{position, target}`。
- `window.__openmaic3d = { version: 1, parts: () => [{id, name}], screenOf: (id) => ({x, y, visible}) }`，坐标是视口 CSS 像素。
- `window.__openmaicWaitForStaticRuntime` 是一个 Promise，第一帧真正画完后 resolve。
- 老师动作只接受 `event.source === window.parent` 的消息，四类动作（`SET_WIDGET_STATE`、`HIGHLIGHT_ELEMENT`、`ANNOTATE_ELEMENT`、`REVEAL_ELEMENT`）都走与界面控件同一个状态入口，不另开第二条渲染路径。

### 4. 把教学设计传给实际写页面的模型

生成器只看本次调用的参数。调用 `generate_scene` 时显式设置 `type: "interactive"` 和 `widgetType: "visualization3d"`。把可观察关系、参照限制和首屏构图写进 `brief`。把零件表、操作顺序和可测结果分别放进 `widgetOutline.parts`、`demoSteps` 和 `controls`，把老师的原始要求放进 `designIdea`。已有课程先读原页，局部修改沿用同一页和零件 id。

沿用 MiniMax Code visual-page 的图表优先和中文排版原则（许可见同目录 LICENSE-MiniMax.txt）：

- 首屏只讲一个结论。先让学生看见装置、关键运动与主控件。用贴近对象的短标签，避免并排的一排等宽说明卡。不要让标题、装饰或介绍挤走实验。
- 用统一强调色连接操作、运动部件和读数。用轮廓或符号辅助辨认。中文短句紧凑排版，在窄屏将说明移到模型下方，保持操作目标至少 44px。
- 两组量对比用对齐的刻度和单位。连续变化用与模型共享时间轴的曲线或轨迹。只在学生需要精确读数时加表格。用本地 SVG 或画布，不加载远程字体。
- 把这些选择落实到具体课题：首屏应能直接看到与目标关系相关的关键部件、运动和主控件；播放或操作后要让学生能比较、测量或核对预期变化；缩放与视角变化不应改变科学读数的意义。

### 4b. 工作区路线：自己写、自己验、再提交课堂

页面较大、需要数值计算或脚本生成素材、或预计要反复看结果修补时，不走单次生成的页面模型，改在主代理里完成：

1. **在工作区写页面。** 用 `workspace_file` 的 `save` 分段保存 HTML、CSS、JS，`edit` 修订，`checkpoint` 固定一组版本；需要计算或构建时可配合 `local_terminal`（如可用），需要看真实画面时用 `browser`（如可用）打开草稿或运行检查脚本。页面仍须满足第 3 节的契约 v1 与 `verify_scene` 的 model3d 检查。
2. **草稿先验一次。** 可用 `workspace_file` 的 `verify` 做草稿的离线浏览器检查（`checks` 至少含一条可见文本断言）；课堂契约的三维交互验收由提交后的 `verify_scene` 负责，不使用独立作品的 `modelCheck` 替代。按回执修到无 error。
3. **提交到课堂。** 用 `generate_scene` 提交：`type: "interactive"`、`title`、`brief`、`widgetType: "visualization3d"`（或对应类型），并传有序的 `parts` 或 `project` 检查点。该调用跳过页面模型，按原样提交组装后的 HTML，仍会补全托管的 Three.js import map、改写托管库并跑浏览器检查；**不会**自动重写你的页面。
4. **提交后验收。** 照常运行 `verify_scene`；有 finding 时在 `workspace_file` 里改对应版本后重新 `generate_scene`（同一 order 覆盖该页）或小改用 `patch_stage`，再复验。
5. 工作区路线只使用本轮实际注册的工具；无法验证时如实说明未测项，不假设未注册的运行时，也不编造检查结论。

### 5. 建模与实现

- 把关键对象做成真实空间关系清楚的 3D 结构：零件之间有接触、对齐与遮挡关系，不是几何体堆叠。保留配色、材质、柔和光照与留白。
- 一个状态对象、一个 `drawFrame()`、一个 `render()`（画帧 + 同步界面 + 发布状态）、一个 `applyState()`；初始化、每个控件、每个老师动作、复位都走 `render()`。
- 每个控件明确对应一个物理量或可观测条件，显示单位、当前值与重置。动态与数据按物理公式计算并标明初始条件；不编造真实实验数据。随机实验固定随机种子。
- 演示按“提出问题 → 预测 → 观察 → 解释 → 复测”组织；播放中用路径、标记、图表或数据表让变化可见，讲解不能遮住模型。
- 拖动零件期间关闭相机控制（`controls.enabled = false`），否则镜头会跟着零件一起转。
- 双击聚焦自己做防抖（记录上一次点击的时间与零件），不要依赖 `dblclick` 事件一定到达。
- 学生向内容用初高中数学符号与术语；关键设置有屏幕阅读器标签；色彩不是唯一信息通道。

### 6. 自检：先结构，后验收

写完先自己过一遍结构关，再交给工具：契约字段是否齐全、每个控件是否都接了监听、选中零件时是否真的写了名称、复位是否覆盖全部状态、有没有外部请求。

工具可用时运行 `verify_scene`（1280×720、model3d、acceptance，附加 viewports 检查 390×844 和 768×1024）。它把页面放进真实 Chromium，用**真实的鼠标与键盘事件**驱动，并逐步比对已发布状态、可见文字与像素。它不做的事：不会调用 `element.click()` 替你点按钮，不会读你页面里的内部变量来判断“应该没问题”。

有工具时在同次验收中附带 `viewports: [{"width":390,"height":844}]` 检查窄屏布局。附加视口只检查布局，不代表触屏交互通过。检查首屏截图是否清楚呈现目标关系。没有验收工具时，回读保存的页面，核对资源、操作和状态绑定，报告浏览器实测缺失。

### 7. 按 findings 修复并复跑

用 `patch_stage` 修页面（工作区路线则在 `workspace_file` 改版本后重新 `generate_scene`，小改也可直接 `patch_stage`），再跑一次 `verify_scene`。报告末尾的 gap fingerprint 是当前 error 集合的指纹：**同一个指纹连续两次出现，说明上一次修改没有解决它**，要换方法而不是重复同一处改动。

### 8. 交付与如实汇报

使用工具实际返回的 [下载独立 HTML] 链接，同时给出已保存的课堂链接和一句可复现的操作与预期现象。下载链接始终指向同一页的最新保存版本。资源内联失败先修复，不能编造链接。区分课堂内可用、导出文件已生成和断网实测通过。只有实际生成且断网重新打开验证过的文件才能声称可离线使用。

交付时写清三件事：验收结论（pass / fail / partial）、修了哪些 finding、没有检查什么（其他屏幕尺寸、其他设备、真实触屏）。`partial` 表示环境边界（没有 WebGL、没有 iframe、超时）挡住了某项检查，此时**不得**说页面“已验证”，要说清哪几项没跑。

## 验收标准

### verify_scene 会走的步骤

加载与首屏 → 逐个操作每个可见控件（最多 10 个）→ 拖动旋转 → 滚轮缩放 → 点击选中零件 → 拖动零件 → 双击聚焦 → Esc 退出聚焦 → 拆解 → 演示播放与暂停 → 复位 → Tab 键盘可达 → 老师动作。

### model3d 下必须清零的 error

- 页面与资源：`page-error`、`canvas-missing`、`blank-canvas`、`external-request`、`control-error`、`frame-load-failed`。
- 契约：`no-observation`、`observation-incomplete`、`part-names-missing`。
- 布局与可读性：`horizontal-overflow`、`controls-offscreen`、`text-clipped`（越界 ≥24px）、`overlay-covered`、`small-touch-target`（控件小于 44px）、`keyboard-unreachable`。
- 交互：`orbit-no-effect`、`zoom-no-effect`、`selection-failed`、`part-name-not-shown`、`part-drag-unsupported`、`camera-moved-during-part-drag`、`focus-no-effect`、`explode-no-effect` / `explode-missing`、`demo-no-effect` / `demo-missing`、`reset-incomplete` / `reset-missing`、`teacher-action-ignored` / `teacher-action-error`。

### 只算 warning 的项

`dead-control`（控件点了没反应）、`control-covered`、`vertical-overflow`、`console-error`、`failed-request`。warning 也要看，但不必为零才能交付。

### 三种结论怎么读

- **pass**：跑过的检查全部干净。可以交付，但要写明没检查的部分。
- **fail**：有 finding 证明页面有问题。修完再跑。
- **partial**：没有证明页面有错，但环境边界挡住了必需检查（`webgl-unavailable`、`frame-load-failed`、`verify-incomplete`）。页面**未经验证**，如实说明并换环境或缩小范围重跑。

## 常见失败模式与修法

| 现象 | finding | 常见原因 | 修法 |
|------|---------|----------|------|
| 画布一片纯色 | `blank-canvas` | 初始化后没有真正画一帧；画布被隐藏 | 首帧立刻 `render()`；画布保持可见 |
| 面板或标签被画布盖住 | `overlay-covered` | 画布插在覆盖层之后 | 画布 `prepend` 到容器最前，覆盖层给 z-index |
| 文字跑到舞台外 | `text-clipped` | 绝对定位算错、宽度写死 | 文字留在舞台内，宽度用 `clamp()` |
| 点“拆解”没反应 | `explode-no-effect` | 只改了按钮文字，没改 `state.exploded` | 状态、渲染、发布三处一起改 |
| 点“演示”没反应 | `demo-no-effect` | 监听没接上，或只改了文字 | 接 `setPlaying`，播放时重新发布状态 |
| 双击不聚焦 | `focus-no-effect` | `dblclick` 被相机控制吞掉 | 自己记录上次点击时间与零件做防抖 |
| 复位不干净 | `reset-incomplete` | 只复位了部分状态 | 用初始状态整体覆盖 |
| 观察状态缺字段 | `observation-incomplete` | 少发布 `focused` / `playing` / `camera` | 按契约补齐 |
| 选中后看不到零件名 | `part-name-not-shown` / `part-names-missing` | 面板没写名字；`parts` 里没有 `name` | 选中时写进面板，`parts` 带 `name` |
| 老师动作无效 | `teacher-action-ignored` | 监听器没接，或只移动了相机 | 走与控件同一个 `applyState` |
| 拖零件时镜头跟着转 | `camera-moved-during-part-drag` | 拖拽期间没关相机控制 | 拖拽开始时 `controls.enabled = false` |
| 控件太小、键盘到不了 | `small-touch-target` / `keyboard-unreachable` | 小于 44px；用 `tabindex="-1"` | 最小 44px；保留可聚焦 |
| 页面横向溢出 | `horizontal-overflow` | 写死宽度超过视口 | 用 flex 与 `clamp()` |
| 按钮点了没反应 | `dead-control` | 忘了接监听 | 接上，或删掉这个按钮 |
| 有外部请求 | `external-request` | 引了 CDN、图片或字体 | 内联或改用部署托管的库 |

## 禁止事项

- 不得在还有 error finding 时把页面说成“已验证”或“已通过”。
- 不得用公共 CDN、外部图片或网络请求承载关键资源。
- 不得为了通过验收而只改发布的状态、不改画面：验收会比对像素与文字。
- 不得编造真实实验数据或声称已核实没有核实的来源。
- `verify_scene` 不可用时（渲染服务没开、能力被关闭），如实说明只做了结构检查，没有在浏览器里运行过。

