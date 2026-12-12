# 知序教研教师 Agent 蓝图

## 当前可交付能力

- 教材、PDF、PPT、Word、表格、图片、音视频材料的导入与检索
- 需求到课程大纲、课件页、互动场景和课堂动作的生成
- 白板演算、聚光、激光笔、讨论、测验、仿真、代码、3D、PBL 等课堂运行时
- `SKILL.md` 渐进式加载和按 owner 保存的个人 Skill
- 事实核查、联网检索、材料引用、离线 HTML/PPTX/资源包导出
- 教师工作台入口和高校教案、授课方式、学习诊断三个专用 Skill

## 内置提示词与机制

生成管线由 requirements-to-outlines、slide-content、quiz-content、interactive 和 actions 模板组成。模板支持 `{{snippet:name}}`、条件块、变量插值和 JSON Schema 约束。课堂运行时由 Director 调度 Child agent，通过事件流、会话落库、租约/心跳、续跑和 steering 支持长任务。Skill 采用 front-matter 元数据，模型先看名称与描述，需要时再读取正文。

## 题目与考试边界

AI 适合做题目整理、相似真题检索、参数化变式、答案讲解和分步辅导。压轴题、开放题和正式考试的最终答案必须经过教师审核。题库优先采用教师上传的校本卷、授权 API 或开放资源，不批量抓取商业题库。

建议的数据闭环是录入试卷、OCR/结构化、教师确认、下发、成绩/作答导入、知识点与错因诊断、分层练习。难度冷启动使用相对分档与真题锚点，学生样本积累后再用 IRT 标定。

## 下一阶段工程边界

新增 `school / teacher / class / student / paper / paper_item / question / knowledge_point / attempt / response / score / diagnosis` 数据模型。正式组卷使用知识点 × 认知层级 × 题型 × 难度的双向细目表，生成题目走检索、变式、独立校验和人工复核队列。主观题评分采用 rubric、低置信度转人工和复核记录，不能沿用单次 LLM 评分作为正式成绩。
