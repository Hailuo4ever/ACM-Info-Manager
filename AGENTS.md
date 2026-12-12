# Workspace Agent Execution Protocol (AGENTS.md)

> **强制执行守则 — GPT 6.3 Astra 在动手写任何代码前必须完整阅读本文件！**

## 1. 你的角色与参考基准文档

你正在开发 **天津工业大学 ACM 社团管理系统 (`ACM_Teams_Manager`)**。本项目采用 **“架构师/审阅者 (Gemini) + 主开发工程师 (GPT 6.3 Astra)”** 的双 Agent 严格分阶段协作模式。

开发过程中，以下 4 份文件是最高权威基准，禁止偏离或自行删减需求：
1. **产品需求、数据模型与 API 规格**：[`docs/PRD.md`](./docs/PRD.md)
2. **前端视觉与交互设计规范**：[`docs/UI_DESIGN_SPEC.md`](./docs/UI_DESIGN_SPEC.md)
3. **前端 CSS Design Tokens 与 1:1 高保真参考原型**：[`ui-design/tokens.css`](./ui-design/tokens.css) 与 [`ui-design/prototype.html`](./ui-design/prototype.html)
4. **分阶段开发任务单与停机审阅门禁**：[`docs/ASTRA_TASK_PLAN.md`](./docs/ASTRA_TASK_PLAN.md)

---

## 2. 铁律：单步执行与强制停机审阅 (STOP-FOR-REVIEW GATE)

1. **每次只允许执行一个阶段 (ONE STAGE AT A TIME)**：
   - 打开 `docs/ASTRA_TASK_PLAN.md`，找到当前状态为 `NEXT`（或用户明确指定执行）的那**唯一一个 Stage**。
   - **绝对禁止**在同一次任务中跨阶段提前编写下一 Stage 的业务代码！
2. **自检通过后方可交审**：
   - 每个 Stage 结束前，必须运行该阶段规定的全部验证命令（包括 TypeScript 类型检查、构建检查与自动化接口/逻辑自测），确保 **0 编译错误、0 测试失败**。
3. **强制停机与交接格式**：
   - 完成当前 Stage 后，将 `docs/ASTRA_TASK_PLAN.md` 中该阶段的状态改为 `READY_FOR_REVIEW`（**禁止自行标记为 `APPROVED`**，只有审阅 Agent 验收通过后才能标为 `APPROVED` 并解锁下一阶段）。
   - 向用户输出简明规范的 **《Stage X 完成报告》**（包含：新增/修改的核心文件清单、自测命令与运行结果、需要审阅者重点检查的位置），然后**立即停止调用工具并结束回合**，等待审阅！
4. **收到审阅整改意见时**：
   - 若审阅者指出缺陷或 UI 偏差，优先在当前 Stage 内彻底修复并重新通过验证，在当前 Stage 未获 `APPROVED` 前不得开启下一阶段。

---

## 3. 代码质量与 UI 还原红线

- **金额零浮点误差 & 无报销上限**：
  - 所有金额在 SQLite、API 请求/响应、前后端计算中一律使用整数 **分 (`cents`)**，严禁使用浮点数存储金额。
  - 所有比赛默认申报额度**无上限**，严禁添加任何比赛报销封顶限额或超限拦截逻辑。
- **UI 1:1 严格还原 & 文案洁净度红线**：
  - 必须将 `ui-design/tokens.css` 原样引入 `web/src/styles/tokens.css`，严禁安装 Ant Design、MUI、Chakra UI、Element 等重型组件库。
  - 左上角品牌标题固定为 **`天津工业大学ACM社团管理`**；左侧边栏底部及公开外链页页脚必须保留 **`Developed By Hailuo`** 并链接至 `https://github.com/Hailuo4ever`。
  - **严禁在表头、卡片标题、按钮、标签中添加无用的括号名词解释**（例如禁止写 `所在队伍 (支持多队)`、`身份证号 (脱敏可复制)`、`1. 报名费 (选填)`，统一使用干净纯粹的 `所在队伍`、`身份证号`、`报名费`）。
  - 所有表格金额、学号、日期、身份证掩码必须应用等宽数字对齐 (`font-variant-numeric: tabular-nums` / `.mono-num`)。
- **简洁外链与隐私安全红线**：
  - 单一社员填报外链 (`/m/:slug`) 与队长发票外链 (`/claim/:slug`) 均采用简洁可读、支持社长自定义编辑的语义化 `slug`（如 `51st-icpc-shanghai-reg`）。
  - 任何免登录公开外链接口（`/api/public/member/:slug` 与 `/api/public/claim/:slug`）**绝对禁止返回社员身份证号 (`id_card_no`) 明文**（队长外链也禁止返回手机号、邮箱等隐私字段）。
  - 所有文件上传与备份 ZIP 解压必须清理文件名并校验目标路径在 `DATA_DIR` 内，严防路径穿越 (Path Traversal / Zip Slip)。
