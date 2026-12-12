# 天津工业大学 ACM 社团管理系统 — GPT 6.3 Astra 分阶段开发计划与审阅门禁

> **协作流程说明**：
> 1. 全项目拆分为 **6 个独立闭环阶段 (Stage 1 ~ Stage 6)**。
> 2. **GPT 6.3 Astra** 每次只开发当前标记为 `NEXT` 的**一个阶段**，完成代码与自动化验证后将状态更新为 `READY_FOR_REVIEW` 并**立即停下**。
> 3. **审阅者 (Gemini)** 对代码质量、边界条件、安全隔离及 UI 还原度进行逐项审查：若发现问题则打回修复；审查通过后标记为 `APPROVED`，再交由 Astra 进入下一阶段。

---

## 阶段总览状态表

| 阶段 | 阶段名称 | 当前状态 | 核心交付物摘要 |
| :--- | :--- | :--- | :--- |
| **Stage 1** | 工程脚手架、SQLite 底座、鉴权、仪表盘与全局 UI 外壳 | `NEXT` | Monorepo、全量 SQL 迁移、社长登录鉴权、天工大品牌侧边栏外壳、Dashboard 仪表盘首页 |
| **Stage 2** | 社员管理、单一社员填报外链与队伍编制模块 | `LOCKED` | 社员档案 CRUD（含性别/邮箱/4大OJ链接）、`/m/:slug` 一对一填报外链、一人多队、历史获奖补录 |
| **Stage 3** | 比赛管理与赛事文件归档中心（无额度上限） | `LOCKED` | 国家级/省部级比赛 CRUD、参赛队名单快照、奖项联动社员履历、5类赛事文件上传预览与打包 |
| **Stage 4** | 发票报销管理、简洁队长外链与社长审核归档流 | `LOCKED` | `/claim/:slug` 简洁自定义外链、四类选填费用+打车行程单强校验、分栏审核台、规范财务包导出 |
| **Stage 5** | 自定义日期范围金额统计看板（按比赛 & 按社员） | `LOCKED` | 任意起止日期区间统计（唯一正式核定口径）、按比赛汇总、按社员精准到分分摊与溯源、CSV 导出 |
| **Stage 6** | 一键全量导入导出、Docker 容器化与端到端收官 | `LOCKED` | `VACUUM INTO` 全量 ZIP 导出、两阶段 SHA-256 校验导入+自动前置备份、Docker 一键部署 |

---

## Stage 1：工程脚手架、SQLite 底座、鉴权、仪表盘与全局 UI 外壳

### 1.1 开发目标与范围
1. **初始化 Monorepo 工作区**：
   - 根 `package.json` 配置 `workspaces: ["shared", "server", "web"]` 及统一脚本：`npm run dev`、`npm run build`、`npm run typecheck`、`npm test`。
   - 创建 `.gitignore`（忽略 `node_modules`、`dist`、`data`、`.env`）与 `.env.example`（含 `PORT=3000`、`DATA_DIR=./data`、`ADMIN_USERNAME=admin`、`ADMIN_PASSWORD=acm123456`、`SESSION_SECRET=...`）。
2. **`shared/` 共享包**：
   - 实现无浮点误差的定点字符串金额转换函数（`yuanToCents`、`centsToYuan`，确保 `"19.99" -> 1999`）。
   - 定义简洁外链 `slug` 校验规则（`^[a-z0-9]+(?:-[a-z0-9]+)*$`，3~80 字符）与基础枚举、系统设置 Zod Schema。
3. **`server/` 后端底座**：
   - 基于 Fastify + TypeScript + `better-sqlite3` 封装支持安全关闭与重开的数据库管理器（预留 `closeDb()` / `reopenDb()` 供 Stage 6 备份恢复使用）。
   - 编写 `server/migrations/001_init.sql`（严格按 `docs/PRD.md` 第四章完整建立全部 12 张表，注意**无任何报销额度上限字段**，开启 `WAL` 与 `foreign_keys = ON`）及初始管理员账号种子逻辑。
   - 实现鉴权接口：`POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`、`PUT /api/auth/password`。
   - 实现仪表盘统计接口 `GET /api/admin/dashboard`（从已建好的空表/实表实时查询在役社员数、总赛事数、金银铜统计、待审报销单列表、本年度已报销总额与近期赛事）及基础设置接口 `GET/PUT /api/admin/settings`。
4. **`web/` 前端外壳、仪表盘与登录/设置页**：
   - 原样复制 `ui-design/tokens.css` 至 `web/src/styles/tokens.css`，严格对齐 `ui-design/prototype.html` 视觉样式。
   - 左上角品牌抬头固定为 **`天津工业大学ACM社团管理`**，左侧边栏底部角落展示 **`Developed By Hailuo`** 并超链接至 `https://github.com/Hailuo4ever`（新标签页打开）。
   - 实现社长登录页 (`/login`)、默认首页 **`仪表盘` (`/`)**（包含顶部 4 张概览指标卡、通往 `社员与队伍` / `比赛与文件` / `发票审核` / `金额统计` 的 4 张可点击快捷导航卡片、待审报销单与近期赛事卡片），以及 **`系统设置` (`/settings`)** 中的密码修改与基础设置（备份导出导入卡片先放置 UI 容器，在 Stage 6 接入后端流接口）。

### 1.2 自测与停机门禁 (Astra 完成后必须执行)
- `npm run typecheck` 与 `npm run build` 全部通过。
- 编写并运行自动化测试：验证 12 张表迁移成功、未登录拦截 `401`、登录与改密闭环、`GET /api/admin/dashboard` 返回结构正确、`yuanToCents` 零精度误差、`slug` 正则校验。
- **完成后立即将 Stage 1 标记为 `READY_FOR_REVIEW` 并停止！禁止提前写 Stage 2 业务代码！**

---

## Stage 2：社员管理、单一社员填报外链与队伍编制模块

### 2.1 开发目标与范围
1. **后端接口 (`server`)**：
   - 社员 CRUD（包含 `gender`、`email`、`codeforces_url`、`atcoder_url`、`qoj_url`、`nowcoder_url`、`shirt_size`、`id_card_no`、`extra_fields_json` 等全部字段）、多条件搜索筛选与在役队服尺码汇总统计、批量在役/退役状态切换、手动补录获奖增删。
   - **单一社员专属填报外链管理与公开接口**：
     - `POST /api/admin/members/:id/share-link`：为该名社员启用/停用外链，支持自定义编辑简洁 `profileSlug`（默认推荐如姓名拼音或学号组合，保存时校验全局唯一性）。
     - `GET /api/public/member/:slug`：公开读取该社员待完善资料；**若已有身份证号，仅返回脱敏掩码 `idCardMasked` 与 `hasIdCard: true`，严禁返回身份证号明文**！
     - `PUT /api/public/member/:slug`：该社员免登录提交更新个人性别、年级、班级、手机号、邮箱、衣服尺码、身份证号（留空则保留原值，填新值则校验 18 位并覆盖）及四大 OJ 主页链接，记录 `profile_submitted_at`。
   - 队伍 CRUD：`GET/POST/PUT/DELETE /api/admin/teams`（校验唯一队长 `CAPTAIN`，支持一人多队）。
2. **前端页面 (`web`)**：
   - `/members` 社员名册与队伍编制双视图（严格对齐 `ui-design/prototype.html`，**表头与标签严禁出现无用括号解释**）：展示性别、邮箱、`CF` / `AT` / `QOJ` / `牛客` 可点击小徽章、身份证脱敏显隐与复制、多队伍标签、获奖徽章、队服尺码汇总、右侧社员详情抽屉、以及操作列的 **`外链`** 配置弹窗。
   - `/m/:slug` 单一社员免登录信息填写页（无后台侧边栏，含基础个人信息 + 四大竞赛平台个人主页表单，页脚带 `Developed By Hailuo · GitHub` 署名）。

### 2.2 自测与停机门禁
- `npm run typecheck`、`npm run build`、`npm test` 全部通过。
- 新增自动化测试覆盖：单一社员简洁外链自定义 `slug` 唯一性校验、公开 `GET /api/public/member/:slug` 响应中**绝对不包含完整身份证号明文**、社员通过外链更新邮箱/性别/四大 OJ 链接与身份证号成功、外链停用后访问返回 `403`、一人多队关联正常。
- **完成后更新状态为 `READY_FOR_REVIEW` 并立即停止！**

---

## Stage 3：比赛管理与赛事文件归档中心（无额度上限）

### 3.1 开发目标与范围
1. **后端接口 (`server`)**：
   - 比赛 CRUD（`NATIONAL` 国家级 / `PROVINCIAL` 省部级，起止日期，地点，状态，报销须知；**无任何额度上限字段**）。
   - 参赛队伍与奖项管理：`POST/PUT/DELETE /api/admin/contests/:id/teams`（保存本场出场队员快照 `member_ids_json` 与 `captain_member_id`，并在同一事务内自动创建对应的 `DRAFT` 报销单，同时自动根据赛事与队名生成可读的初始候选 `share_slug`）。
   - 打通社员详情参赛获奖自动聚合：社员参与过的 `contest_teams` 及金银铜奖项实时体现在社员列表、社员详情抽屉以及仪表盘统计中。
   - 赛事文件仓库：支持 `INVITATION` / `MANUAL` / `CONTESTANT_CERT` / `COACH_CERT` / `OTHER` 五类文件上传、在线预览/下载、删除物理文件清理及整场赛事文件 `.zip` 打包下载。
2. **前端页面 (`web` -> `/contests` & `/contests/:id`)**：
   - 比赛列表与比赛详情工作区（严格对齐 `ui-design/prototype.html` 视图 B，文案干净克制，无任何限额模块）：左栏 5 分类文件拖拽上传与在线预览，右栏参赛队伍名单快照与金银铜奖项管理。

### 3.2 自测与停机门禁
- `npm run typecheck`、`npm run build`、`npm test` 全部通过。
- 新增自动化测试覆盖：参赛队伍快照独立性、奖项自动聚合至社员履历、五类赛事文件上传预览删除与整包 ZIP 下载。
- **完成后更新状态为 `READY_FOR_REVIEW` 并立即停止！**

---

## Stage 4：发票报销管理、简洁队长外链与社长审核归档流

### 4.1 开发目标与范围
1. **前后端共享校验 (`shared`)**：
   - 报名费、车票费、住宿费、打车费四大类均为选填，且申报总额无上限。
   - 草稿保存不限票据完整性；提交审核 (`submit`) 时校验每条已填费用 `amountCents > 0`、具备发票与支付凭证（社长后台可豁免），且**凡存在 `type === 'TAXI'` 的条目必须上传至少 1 份 `ITINERARY`（行程单）**。
2. **简洁队长免登录外链端 (`/api/public/claim/:slug/*` & `/claim/:slug`)**：
   - 支持社长自定义可读的简洁 `share_slug`（例如 `51st-icpc-shanghai-reg`）。
   - 公开接口严格作用域隔离：绝不返回任何社员的身份证号、手机号、邮箱或其他队伍数据；在 `SUBMITTED` / `APPROVED` / `ARCHIVED` 状态下锁定只读。
   - 前端 `/claim/:slug` 独立填报页（对齐 `ui-design/prototype.html`，标题干净无冗余括号，含按出场队员分列的车票上传区、打车费三槽位上传与行程单缺失高亮拦截、吸底实时金额汇总栏及页脚 `Developed By Hailuo` 署名）。
3. **社长后台发票审核中心 (`/api/admin/claims/*` & `/claims`)**：
   - 左右分栏审核工作台：顶部直接内联编辑并保存简洁外链 `slug`、一键复制外链、查看四大类费用与同屏/弹窗高清预览 PDF/图片票据。
   - 审核动作：核定报销金额默认预填等于申报总额（允许社长手动修改）、`驳回修改`（附原因 -> `REJECTED`）、`审核通过`（-> `APPROVED`）、`归档锁定`（-> `ARCHIVED`）、以及按中文规范目录重命名导出的财务报销票据包 (`.zip`)。

### 4.2 自测与停机门禁
- `npm run typecheck`、`npm run build`、`npm test` 全部通过。
- 新增自动化测试覆盖：自定义简洁 `share_slug` 修改与冲突校验、公开外链响应 JSON 深度扫描零隐私（无身份证号/手机号/邮箱）泄露、跨 slug 文件越权访问拦截、打车费缺行程单提交返回 `400`、完整审核与归档只读状态机闭环。
- **完成后更新状态为 `READY_FOR_REVIEW` 并立即停止！**

---

## Stage 5：自定义日期范围金额统计看板（按比赛 & 按社员）

### 5.1 开发目标与范围
1. **统计后端接口 (`/api/admin/analytics` & `/api/admin/analytics/export-csv`)**：
   - 接收 `startDate` 与 `endDate`（`YYYY-MM-DD` 闭区间，按 `contests.start_date` 过滤；不传时默认当年 `YYYY-01-01` 至 `YYYY-12-31`）。
   - **唯一统计口径**：仅统计状态为 `APPROVED` 或 `ARCHIVED` 的正式报销单（不设“待审申报口径”）。
   - **按比赛汇总**：每场比赛级别、日期、报销队伍数、四类费用分项与报销总额，以及国家级 vs 省部级分类汇总。
   - **按社员精准到分分摊核算**：车票费 100% 计入乘车人 `rider_member_id`，报名/住宿/打车按 `beneficiary_member_ids` 最大余数法均摊（若社长调整过 `approved_total_cents` 则按比例折算并用最大余数法配平尾差，保证 $\sum \text{个人报销额} === \sum \text{比赛核定报销总额}$），同时返回每人逐笔溯源明细。
   - 支持按当前自定义起止日期导出带 `\uFEFF` UTF-8 BOM 的按比赛/按社员 CSV 报表。
2. **前端页面 (`web` -> `/analytics`)**：
   - 对齐 `ui-design/prototype.html` 视图 D：顶部自定义 `起始日期` ~ `结束日期` 选择器 + `本年度 / 近半年 / 全部` 快捷填充按钮（无口径切换器）、4 张统计概览卡、`按比赛统计` / `按社员统计` 干净切换表及点击社员滑出的费用分摊明细抽屉。

### 5.2 自测与停机门禁
- `npm run typecheck`、`npm run build`、`npm test` 全部通过。
- 新增自动化测试验证：不同自定义日期区间边界过滤准确性、除不尽金额（如 `10000` 分 3 人均摊）下全员汇总与比赛汇总严格相等无 1 分钱误差、未审核(`DRAFT`/`SUBMITTED`/`REJECTED`)单据不被混入统计。
- **完成后更新状态为 `READY_FOR_REVIEW` 并立即停止！**

---

## Stage 6：一键全量导入导出、Docker 容器化部署与端到端收官

### 6.1 开发目标与范围
1. **一键全量导出 (`GET /api/admin/backup/export`)**：
   - 使用 SQLite `VACUUM INTO` 生成一致性数据库快照，连同 `DATA_DIR/uploads/` 全部赛事文件与票据原件及 SHA-256 `manifest.json` 流式打包 `.zip` 下载。
2. **两阶段安全导入恢复 (`POST /api/admin/backup/inspect` & `POST /api/admin/backup/restore`)**：
   - `inspect` 校验路径安全（防 Zip Slip）、SHA-256 清单与 `PRAGMA integrity_check`；`restore` 自动备份当前数据至 `DATA_DIR/backups/pre_restore_<timestamp>.zip`，热关闭并替换数据库与 `uploads/` 后重连。
3. **前端系统设置备份恢复面板接入 (`/settings`)** 与 **生产单端口托管 + Docker 收官**：
   - 生产环境 Fastify 托管 `web/dist` 并处理 SPA 路由回退（确保直接访问 `/m/:slug` 与 `/claim/:slug` 刷新不 404）。
   - 交付 `Dockerfile`、`docker-compose.yml`、`README.md` 及可选演示数据脚本。

### 6.2 自测与停机门禁
- `npm run typecheck`、`npm run build`、`npm test` 全部通过。
- 完成备份导出 → 篡改/清空数据与磁盘附件 → 预检与恢复 → 数据库记录与附件 SHA-256 100% 完整还原的端到端自动化测试。
- **完成后更新状态为 `READY_FOR_REVIEW` 并输出最终交付报告！**
