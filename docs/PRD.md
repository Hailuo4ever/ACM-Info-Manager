# 天津工业大学 ACM 社团管理系统 — 产品需求与技术架构规格说明书 (PRD & Technical Spec)

> **目标读者**：GPT 6.3 Astra（主开发工程师）与代码审阅 Agent  
> **系统定位**：面向天津工业大学 ACM 算法竞赛社团社长使用的单服务端轻量化社团全生命周期管理系统（涵盖仪表盘总览、社员档案与一对一自助填写外链、队伍编制、赛事与证书归档、参赛队伍简洁外链发票采集与审核、自定义日期区间经费统计、全量配置与文件一键导入导出）。

---

## 1. 技术栈与工程结构约束（强制遵循）

为确保系统在单台云服务器上资源占用极低、部署简单且天然支持“数据库 + 全部附件一键打包导入导出”，必须严格采用以下技术选型，禁止私自引入外部重型中间件（如 PostgreSQL、Redis、MinIO/OSS 等）：

- **仓库结构**：基于 `npm workspaces` 的 Monorepo 结构
  ```text
  ACM_Teams_Manager/
  ├── package.json                # Workspaces: ["shared", "server", "web"]
  ├── Dockerfile                  # 多阶段构建生产镜像
  ├── docker-compose.yml          # 单容器挂载 ./data:/app/data 一键启动
  ├── .env.example                # 环境变量模板
  ├── AGENTS.md                   # 开发协作与阶段停机审阅守则
  ├── docs/                       # 需求文档、UI规范、分阶段开发计划
  ├── ui-design/                  # 高保真静态 HTML/CSS 设计原型与 Design Tokens
  ├── shared/                     # 前后端共享 TypeScript 类型与 Zod 校验 Schema
  ├── server/                     # Node.js 20+ + Fastify + TypeScript + better-sqlite3
  │   ├── migrations/             # 顺序编号的 .sql 迁移脚本 (001_init.sql ...)
  │   └── src/
  └── web/                        # React 18+ + Vite + TypeScript + React Router v6 + lucide-react
      └── src/
          └── styles/tokens.css   # 直接复用 ui-design/tokens.css 设计变量
  ```
- **后端核心依赖**：
  - Web 框架：`fastify`（配合 `@fastify/cookie`、`@fastify/multipart`、`@fastify/static`、`@fastify/cors`）
  - 数据库：`better-sqlite3`（必须开启 `PRAGMA journal_mode = WAL;` 与 `PRAGMA foreign_keys = ON;`）
  - 压缩归档：`archiver`（流式生成 ZIP）+ 安全解压库（严格校验条目路径，防范 Zip Slip 路径穿越攻击）
  - 参数校验：`zod`
- **前端核心依赖**：
  - `react`, `react-dom`, `react-router-dom`, `lucide-react`
  - **样式约束**：必须直接基于 `ui-design/tokens.css` 与 `docs/UI_DESIGN_SPEC.md` 构建组件样式，严禁引入 Ant Design、MUI 等重型 UI 组件库。
- **持久化数据目录规范（`DATA_DIR`）**：
  - 所有有状态数据必须 100% 收敛在环境变量 `DATA_DIR`（本地开发默认 `./data`，Docker 容器内默认 `/app/data`）下：
    ```text
    data/
    ├── db/
    │   └── acm_manager.sqlite          # SQLite 主数据库
    ├── uploads/
    │   ├── contests/<contest_id>/      # 赛事文件（邀请函/手册/选手证书/教练证书/其他）
    │   └── claims/<claim_id>/          # 报销单票据（发票/支付凭证/打车行程单）
    ├── backups/                        # 执行“一键导入”前自动生成的防误操作快照包
    └── tmp/                            # 导出快照 (VACUUM INTO) 与导入预检临时解压区
    ```
  - **金额精度铁律**：数据库、API 传输及统计计算中的所有金额字段，**一律使用整数“分”（`cents`, Integer）** 存储与运算（如 `¥ 128.50` 存为 `12850`），严禁使用 `REAL/FLOAT` 存储金额！仅在前端渲染与 CSV 导出时格式化为两位小数元（`¥ 128.50`）。

---

## 2. 角色、简洁外链规范与安全边界

系统包含**社长管理后台**与**两类免登录简洁外链页**，权限必须严格物理隔离：

### 2.1 社长管理端（Admin Console）
- **初始化账号**：服务首次启动若 `admin_users` 表为空，从环境变量 `ADMIN_USERNAME`（默认 `admin`）和 `ADMIN_PASSWORD`（默认 `acm123456`）创建初始社长账号（密码使用 Node 原生 `crypto.scrypt` 加盐哈希存储）。
- **会话机制**：登录后下发 `HttpOnly`、`SameSite=Lax` 的签名 Session Cookie，支持在“系统设置”中修改登录密码与用户名。
- **敏感信息保护**：社员**身份证号 (`id_card_no`)** 在社员列表默认显示脱敏掩码（如 `1201**********291X`），支持单行一键显隐切换与一键复制完整号码。

### 2.2 简洁语义化外链设计规范（Custom Readable Slugs）
个人信息填报外链与比赛发票填报外链**均采用简洁可读的语义化别名 (`slug`)**，让接收者一眼即可从链接名称看出用途：
- **Slug 命名规则**：
  - 正则约束：`^[a-z0-9]+(?:-[a-z0-9]+)*$`，长度 `3 ~ 80` 字符（全小写字母、数字与连字符 `-`）。
  - 支持系统自动生成推荐默认别名，且**允许社长在后台直接编辑自定义别名**（保存时校验唯一性）。
- **两类公开免登录外链路由**：
  1. **单一社员信息自助填写外链**：前端路径 `/m/:slug`（例如 `/m/2023310108-chenyuxuan` 或 `/m/tiangong-zhangsan`）
  2. **参赛队伍发票报销填报外链**：前端路径 `/claim/:slug`（例如 `/claim/51st-icpc-shanghai-reg` 或 `/claim/50th-icpc-shanghai-dawn`）
- **严格越权与隐私防护（安全红线）**：
  - 由于外链采用人类可读的简洁名称，公开接口**绝对禁止泄露已有敏感隐私明文**：
    - 在 `/api/public/member/:slug`（社员自助填写接口）中：GET 接口仅返回该社员的非敏感基础信息及 `idCardMasked`（如已填过则显示 `1201**********291X`，未填过为空），**绝不返回已有身份证号明文**！社员提交表单时，若身份证输入框保持未修改掩码态则保留原值，输入新 18 位身份证号则覆盖更新。
    - 在 `/api/public/claim/:slug`（队长发票填报接口）中：仅允许读写该 `slug` 绑定的唯一一张报销单，返回的本队队员列表**仅允许包含 `{ id, name, studentNo, role }`**，**绝对禁止返回任何社员的身份证号、手机号、邮箱等隐私字段**！
  - 外链启停与状态控制：
    - 社长可随时一键开启/关闭任意一条外链，或修改其 `slug` 使其旧链接立即失效。
    - 报销单归档 (`ARCHIVED`) 后，外链页面自动进入**只读归档态**，后端拒绝一切写入、上传与删除请求；报销单处于 `SUBMITTED` 或 `APPROVED` 时同样为只读查看态，仅在 `DRAFT` 或社长驳回 (`REJECTED`) 时允许队长编辑提交。

---

## 3. 核心业务模块详细需求

### 模块零：仪表盘总览 (`Dashboard`，默认首页 `/`)
1. **顶部核心指标概览**：
   - 在役社员总数（附总社员数与活跃队伍数）
   - 累计登记赛事数（国家级 / 省部级场次与金银铜获奖总数）
   - 待审核发票报销单数量（有待审单据时醒目高亮提醒）
   - 本年度已核定报销总支出
2. **四大业务模块快捷导航区**：
   - 提供清晰直观的四张导航入口卡片，点击分别直达 **社员与队伍**、**比赛与文件**、**发票审核**、**金额统计**，每张卡片展示对应模块的实时摘要信息与快捷操作入口。
3. **待办与近期动态**：
   - 左栏：最新提交待审核的报销单快捷列表（点击一键跳转对应审核页）。
   - 右栏：近期赛事及文件归档状态速览。
4. **品牌抬头与开发者署名**：
   - 左上角全局侧边栏品牌名称固定为 **`天津工业大学ACM社团管理`**（支持在系统设置中微调副标题）。
   - 左侧边栏底部及公开外链页页脚标注 **`Developed By Hailuo`**，点击在新标签页打开 GitHub 主页：**https://github.com/Hailuo4ever**。

---

### 模块一：社员管理、一对一自助外链与队伍管理

#### 3.1 社员档案 (`members`)
1. **核心字段**：
   - `name`：姓名（必填）
   - `gender`：性别（枚举：`MALE` 男 | `FEMALE` 女 | `""` 未填）
   - `student_no`：学号（必填，全局唯一）
   - `grade`：年级（如 `2023级`、`2024级`；社长刚新建空白档案准备发外链让社员自己填时允许暂空）
   - `class_name`：专业班级（如 `计算机2301`）
   - `is_active`：是否在役（布尔值：在役 / 已退役，默认在役；支持列表筛选与批量换届设为退役）
   - `id_card_no`：身份证号（选填，填则校验 18 位中国二代身份证格式；后台列表默认脱敏 + 一键显隐与复制）
   - `phone`：手机号（选填）
   - `email`：电子邮箱（选填，校验基本邮箱格式）
   - `shirt_size`：衣服尺码（枚举：`XS` | `S` | `M` | `L` | `XL` | `2XL` | `3XL` | `4XL` | `""`）
   - **四大算法竞赛平台个人主页链接**（选填，存储完整 URL 或用户名自动补全跳转链接，详情与列表中以精简平台徽章链接展示）：
     - `codeforces_url`：Codeforces 个人主页链接
     - `atcoder_url`：AtCoder 个人主页链接
     - `qoj_url`：QOJ 个人主页链接
     - `nowcoder_url`：牛客竞赛个人主页链接
   - `extra_fields_json`：自定义扩展键值对数组 `Array<{ key: string; value: string }>`（满足“包括但不限于”的任意扩展需求，如收款银行卡号、护照号等）
   - `notes`：备注
2. **针对单一社员的信息填写外链**：
   - 社长既可在后台直接录入完整社员信息，也可**快速创建社员基础条目（如仅填姓名+学号）后，为该名社员单独生成简洁填报外链 `/m/:slug`**（默认推荐如 `2023310108-chenyuxuan` 或 `tiangong-2023310108`，社长可自由改成任意简洁名称）。
   - 社员打开该链接即可自行填写/补全自己的性别、年级、班级、身份证号、手机号、邮箱、衣服尺码以及 Codeforces / AtCoder / QOJ / 牛客个人主页链接。
   - 提交后自动更新该社员档案并记录 `profile_submitted_at`，社长也可随时在后台一键开启或关闭该社员的外链。
3. **所在队伍关联与参赛获奖履历**：
   - 支持一名社员同时加入多支队伍，列表直观展示全部队伍标签（队长带 `★` 标识）。
   - 社员详情抽屉的“参赛与获奖记录”自动聚合其参与过的所有系统赛事及奖项，并支持手动补录历史赛事或个人赛获奖记录 (`member_manual_awards`)。
4. **查询与快捷统计**：
   - 支持按姓名/学号/队伍名/邮箱搜索，按在役状态、性别、年级、衣服尺码过滤，并提供在役社员衣服尺码件数快速汇总浮层。

#### 3.2 队伍管理 (`teams` & `team_members`)
- 字段：`name`（队名，必填）、`name_en`（英文队名，选填）、`coach_name`（指导教练，选填）、`is_active`（活跃/归档）、`notes`。
- 成员构成：关联 1~10 名社员（常规 ICPC 默认 3 人席位），其中必须指定 1 名队长 (`CAPTAIN`)，其余为队员 (`MEMBER`)。

---

### 模块二：比赛管理与赛事文件归档

#### 3.3 比赛基础信息 (`contests`)
1. **核心字段**：
   - `name`：比赛名称（必填）
   - `level`：比赛级别（必填枚举：`'NATIONAL'` 国家级 | `'PROVINCIAL'` 省部级）
   - `start_date`：比赛开始日期（`YYYY-MM-DD`，必填，作为自定义日期区间统计的基准日期）
   - `end_date`：比赛结束日期（选填）
   - `location`：举办地点（选填）
   - `organizer`：主办/承办单位（选填）
   - `status`：状态（`'UPCOMING'` 筹备中 | `'REIMBURSING'` 报销中 | `'ARCHIVED'` 已归档）
   - `reimbursement_notice`：本场报销须知（展示在队长填报外链顶部）
   - `notes`：赛事备注
2. **无报销额度上限设定**：
   - **所有比赛默认申报额度无上限**，不设单队或整场报销封顶限制。`国家级` 与 `省部级` 仅作为赛事等级分类标识及经费统计分组维度。

#### 3.4 参赛队伍登记与获奖录入 (`contest_teams`)
- 从队伍库选择参赛队伍（支持快捷新建），保存本场实际出场队员快照 (`member_ids_json` 与 `captain_member_id`)，并自动初始化对应的 `DRAFT` 报销单。
- 支持登记每支参赛队的获奖情况：`GOLD`（金奖）、`SILVER`（银奖）、`BRONZE`（铜奖）、`HONORABLE`（优胜奖）、`NONE`（未获奖/待定）及排名备注。

#### 3.5 比赛文件分类存储 (`contest_files`)
- 支持 5 类赛事文件上传归档：`INVITATION`（邀请函）、`MANUAL`（参赛手册）、`CONTESTANT_CERT`（选手证书，可选关联参赛队或社员）、`COACH_CERT`（教练证书）、`OTHER`（其他文件）。
- 支持多文件拖拽上传、PDF/图片在线弹窗预览、单文件下载/删除，以及一键打包下载本场全部赛事文件 (`.zip`)。

---

### 模块三：发票管理、简洁队长外链与社长审核归档

#### 3.6 费用结构与选填/行程单校验规则
每张报销单（对应“某场比赛 × 某支参赛队伍”）包含四大费用类别，**所有四大费用类别本身均为选填（无上限）**：

1. **报名费 (`REGISTRATION`)**：0~N 条；含金额、说明、发票 (`INVOICE`)、支付凭证 (`PAYMENT_PROOF`)。
2. **车票费 (`TRAIN_TICKET`)**：按本队实际出场队员（如 3 名队员各自独立分组）展示，每人名下可添加 0~N 程车票；含乘车队员 `rider_member_id`、行程说明、金额、车票/电子客票发票 (`INVOICE`)、支付凭证 (`PAYMENT_PROOF`)。
3. **住宿费 (`ACCOMMODATION`)**：0~N 条；含金额、酒店说明、分摊队员勾选（默认全队参赛队员均摊）、住宿发票 (`INVOICE`)、支付凭证 (`PAYMENT_PROOF`)。
4. **打车费 (`TAXI`)**：0~N 条；含金额、行程说明、分摊队员勾选（默认全队均摊）、打车发票 (`INVOICE`)、支付凭证 (`PAYMENT_PROOF`)、**网约车行程单 (`ITINERARY`)**。

> **校验规则（前后端 `shared/` Zod Schema 同步强校验）**：
> - **保存草稿**：允许随时保存部分填写的草稿，不强制要求票据齐全。
> - **提交审核**：
>   1. 允许任意大类留空（0 条记录）。
>   2. 任何已添加的费用记录金额必须 `> 0`，且需上传发票 (`INVOICE`) 与支付凭证 (`PAYMENT_PROOF`)（社长后台代录可勾选无票据豁免）。
>   3. **打车费强制行程单**：只要存在 `type === 'TAXI'` 的费用条目，该条目下**必须上传至少 1 份行程单 (`ITINERARY`)**，否则前端醒目拦截且后端拒绝提交。

#### 3.7 简洁外链配置与审核归档流转
- **自定义简洁外链**：社长在报销单上可开启外链并设置简洁直观的 `share_slug`（如 `51st-icpc-shanghai-reg` 或 `51st-icpc-shanghai-dawn`，系统默认根据赛事与队名推荐初始英文/拼音简写别名，社长可随意修改），生成形如 `<origin>/claim/51st-icpc-shanghai-reg` 的清爽链接发给队长。
- **状态流转**：`DRAFT`（草稿） → `SUBMITTED`（待审核） → 社长可 `REJECTED`（驳回补正，附原因，队长在同一外链修改重提）或 `APPROVED`（审核通过，确认核定报销金额，默认预填等于申报总额，允许社长手动调整） → `ARCHIVED`（归档锁定，外链永久只读）。
- **规范化票据包导出**：支持按单支队伍或整场比赛一键导出整理好中文目录与文件名的财务报销压缩包 (`.zip`)。

---

### 模块四：金额统计（支持自定义日期范围）

#### 3.8 统计规则与个人分摊算法
1. **自定义日期范围筛选 & 唯一正式口径**：
   - 提供 **`开始日期 (startDate)` ~ `结束日期 (endDate)`** 自定义日期区间选择器，并附带快捷区间按钮（`本年度`、`近半年`、`上年全年`、`全部时间`，点击快捷按钮自动填充起止日期，用户也可自由选择任意具体日期范围）。
   - **统计口径唯一且明确**：仅统计状态为**已审核通过或已归档 (`APPROVED` + `ARCHIVED`)** 的正式报销单（不设“待审申报口径”切换器），以比赛的 `start_date` 落在所选起止日期闭区间内为准。
2. **核心指标概览**：
   - 所选时间段内报销总支出（及国家级赛事支出 vs 省部级赛事支出占比）
   - 涉及比赛场次数与报销队伍数
   - 覆盖社员人数与人均报销支出
   - 四类费用构成（报名费 / 车票费 / 住宿费 / 打车费各自总额与比例条）
3. **按比赛统计视图**：
   - 展示区间内每场比赛的名称、级别（国家级/省部级）、比赛日期、报销队伍数、报名费、车票费、住宿费、打车费、以及本场报销总金额。
4. **按社员统计视图（精确到分的零误差分摊算法）**：
   - 单张报销单内的费用归属：
     - `车票费`：100% 归属乘车社员 `rider_member_id`。
     - `报名费 / 住宿费 / 打车费`：按该条目勾选的 `beneficiary_member_ids`（默认该队本场全体出场队员 $k$ 人，按 `member_id` 升序）采用整除 + 前 $(A \bmod k)$ 人补 `1` 分的最大余数法均摊。
     - 若社长在审核通过时手动调整了 `approved_total_cents`（使其与原始明细之和 `submitted_total_cents` 不同），则队内每人最终计入统计的金额按其单内占比等比折算并用最大余数法配平，严格确保**所有社员个人报销额之和 === 所有比赛核定报销总额**！
   - 点击任意社员行，右侧滑出该社员在所选日期区间内的逐笔费用来源明细抽屉。
   - 支持按当前所选日期范围导出 UTF-8 BOM 格式的 CSV 报表（按比赛汇总表 / 按社员汇总及明细表）。

---

### 模块五：系统设置与一键全量导出/导入

#### 3.9 系统设置
- 基础设置：系统显示名称（默认 `天津工业大学ACM社团管理`）、社长账号密码修改。
- **一键全量导出 (`GET /api/admin/backup/export`)**：通过 SQLite `VACUUM INTO` 生成无锁一致性快照，连同 `DATA_DIR/uploads/` 下所有赛事文件与发票凭证以及包含全部 SHA-256 校验和的 `manifest.json`，流式打包为单个 `.zip` 下载。
- **一键安全导入 (`POST /api/admin/backup/inspect` & `POST /api/admin/backup/restore`)**：
  1. 上传 `.zip` 执行预检（防 Zip Slip 路径校验、文件 SHA-256 核对、`PRAGMA integrity_check`），展示内含社员/比赛/报销单/文件数量摘要。
  2. 二次确认后，自动将当前数据备份至 `DATA_DIR/backups/pre_restore_<timestamp>.zip`，随后热关闭并原子替换 SQLite 数据库与 `uploads/` 目录，重新连接并执行向后兼容迁移检查。

---

## 4. 数据库表结构规范 (SQLite Schema 蓝图)

请严格按照以下表结构在 `server/migrations/001_init.sql` 中建模（所有时间戳采用 ISO-8601 字符串，所有金额采用 `INTEGER` 分）：

```sql
-- 1. 管理员表
CREATE TABLE admin_users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 2. 系统配置表
CREATE TABLE system_settings (
  key TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 3. 社员表 (含性别、邮箱、四大OJ主页链接及单一社员简洁填报外链)
CREATE TABLE members (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT '' CHECK (gender IN ('MALE', 'FEMALE', '')),
  student_no TEXT NOT NULL UNIQUE,
  grade TEXT NOT NULL DEFAULT '',
  class_name TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  id_card_no TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  shirt_size TEXT NOT NULL DEFAULT '',
  codeforces_url TEXT NOT NULL DEFAULT '',
  atcoder_url TEXT NOT NULL DEFAULT '',
  qoj_url TEXT NOT NULL DEFAULT '',
  nowcoder_url TEXT NOT NULL DEFAULT '',
  extra_fields_json TEXT NOT NULL DEFAULT '[]',
  notes TEXT NOT NULL DEFAULT '',
  profile_slug TEXT UNIQUE,
  profile_link_enabled INTEGER NOT NULL DEFAULT 0,
  profile_expires_at TEXT,
  profile_submitted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 4. 社员手动补录获奖表
CREATE TABLE member_manual_awards (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  contest_name TEXT NOT NULL,
  contest_level TEXT NOT NULL CHECK (contest_level IN ('NATIONAL', 'PROVINCIAL', 'OTHER')),
  award_level TEXT NOT NULL CHECK (award_level IN ('GOLD', 'SILVER', 'BRONZE', 'HONORABLE', 'OTHER')),
  award_title TEXT NOT NULL DEFAULT '',
  award_date TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 5. 队伍表
CREATE TABLE teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  name_en TEXT NOT NULL DEFAULT '',
  coach_name TEXT NOT NULL DEFAULT '',
  is_active INTEGER NOT NULL DEFAULT 1,
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 6. 队伍成员关联表
CREATE TABLE team_members (
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  member_id INTEGER NOT NULL REFERENCES members(id) ON DELETE RESTRICT,
  role TEXT NOT NULL CHECK (role IN ('CAPTAIN', 'MEMBER')),
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (team_id, member_id)
);

-- 7. 比赛表 (无额度上限字段)
CREATE TABLE contests (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('NATIONAL', 'PROVINCIAL')),
  year INTEGER NOT NULL,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  organizer TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'REIMBURSING' CHECK (status IN ('UPCOMING', 'REIMBURSING', 'ARCHIVED')),
  reimbursement_notice TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 8. 比赛参赛队伍与获奖表 (含出场队员名单快照)
CREATE TABLE contest_teams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  team_id INTEGER NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
  team_name_snapshot TEXT NOT NULL,
  captain_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  member_ids_json TEXT NOT NULL DEFAULT '[]',
  award_level TEXT NOT NULL DEFAULT 'NONE' CHECK (award_level IN ('GOLD', 'SILVER', 'BRONZE', 'HONORABLE', 'NONE')),
  award_remark TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (contest_id, team_id)
);

-- 9. 比赛文件表
CREATE TABLE contest_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('INVITATION', 'MANUAL', 'CONTESTANT_CERT', 'COACH_CERT', 'OTHER')),
  contest_team_id INTEGER REFERENCES contest_teams(id) ON DELETE SET NULL,
  member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  original_name TEXT NOT NULL,
  stored_rel_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

-- 10. 报销单主表 (采用简洁语义化 share_slug，如 51st-icpc-shanghai-reg)
CREATE TABLE reimbursement_claims (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  contest_id INTEGER NOT NULL REFERENCES contests(id) ON DELETE CASCADE,
  contest_team_id INTEGER NOT NULL UNIQUE REFERENCES contest_teams(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'SUBMITTED', 'REJECTED', 'APPROVED', 'ARCHIVED')),
  share_slug TEXT UNIQUE,
  link_enabled INTEGER NOT NULL DEFAULT 0,
  link_expires_at TEXT,
  submitted_total_cents INTEGER NOT NULL DEFAULT 0,
  approved_total_cents INTEGER,
  captain_remark TEXT NOT NULL DEFAULT '',
  reject_reason TEXT NOT NULL DEFAULT '',
  reviewer_remark TEXT NOT NULL DEFAULT '',
  submitted_at TEXT,
  reviewed_at TEXT,
  archived_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 11. 报销费用明细表
CREATE TABLE expense_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  claim_id INTEGER NOT NULL REFERENCES reimbursement_claims(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('REGISTRATION', 'TRAIN_TICKET', 'ACCOMMODATION', 'TAXI')),
  amount_cents INTEGER NOT NULL DEFAULT 0 CHECK (amount_cents >= 0),
  description TEXT NOT NULL DEFAULT '',
  expense_date TEXT NOT NULL DEFAULT '',
  rider_member_id INTEGER REFERENCES members(id) ON DELETE SET NULL,
  beneficiary_member_ids_json TEXT NOT NULL DEFAULT '[]',
  no_receipt_waiver INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- 12. 费用票据附件表
CREATE TABLE expense_files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  expense_item_id INTEGER NOT NULL REFERENCES expense_items(id) ON DELETE CASCADE,
  file_role TEXT NOT NULL CHECK (file_role IN ('INVOICE', 'PAYMENT_PROOF', 'ITINERARY')),
  original_name TEXT NOT NULL,
  stored_rel_path TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  created_at TEXT NOT NULL
);
```

---

## 5. RESTful API 契约清单

1. **鉴权、仪表盘与全局设置**
   - `POST /api/auth/login`、`POST /api/auth/logout`、`GET /api/auth/me`、`PUT /api/auth/password`
   - `GET /api/admin/dashboard`（返回仪表盘概览统计、待审报销单列表、近期赛事动态）
   - `GET /api/admin/settings`、`PUT /api/admin/settings`
2. **社员、单一社员填报外链与队伍管理**
   - `GET /api/admin/members`、`GET /api/admin/members/:id`、`POST /api/admin/members`、`PUT /api/admin/members/:id`、`DELETE /api/admin/members/:id`
   - `POST /api/admin/members/batch-status`
   - `POST /api/admin/members/:id/share-link`（配置该社员的简洁 `profileSlug`、启用/停用状态及可选过期时间）
   - `POST /api/admin/members/:id/manual-awards`、`DELETE /api/admin/members/:id/manual-awards/:awardId`
   - `GET /api/admin/teams`、`POST /api/admin/teams`、`PUT /api/admin/teams/:id`、`DELETE /api/admin/teams/:id`
3. **单一社员免登录自助填报公开接口**
   - `GET /api/public/member/:slug`（校验外链开启且未过期；返回非敏感档案字段与脱敏后的 `idCardMasked`，**严禁返回身份证号明文**）
   - `PUT /api/public/member/:slug`（社员提交保存个人资料、性别、邮箱、衣服尺码、身份证号与四大 OJ 主页链接）
4. **比赛与赛事文件管理**
   - `GET /api/admin/contests`、`GET /api/admin/contests/:id`、`POST /api/admin/contests`、`PUT /api/admin/contests/:id`、`DELETE /api/admin/contests/:id`
   - `POST /api/admin/contests/:id/teams`、`PUT /api/admin/contests/:id/teams/:contestTeamId`、`DELETE /api/admin/contests/:id/teams/:contestTeamId`
   - `POST /api/admin/contests/:id/files`、`GET /api/admin/contests/:id/files/:fileId/raw`、`DELETE /api/admin/contests/:id/files/:fileId`、`GET /api/admin/contests/:id/files-archive.zip`
5. **发票报销审核与队长免登录外链**
   - `GET /api/admin/claims`、`GET /api/admin/claims/:claimId`、`PUT /api/admin/claims/:claimId`
   - `POST /api/admin/claims/:claimId/items/:itemId/files`、`DELETE /api/admin/claims/:claimId/files/:fileId`
   - `POST /api/admin/claims/:claimId/share-link`（设置/校验唯一简洁 `shareSlug`，如 `51st-icpc-shanghai-reg`，以及开关与有效期）
   - `POST /api/admin/claims/:claimId/review`（`APPROVE` | `REJECT` | `ARCHIVE` | `REOPEN`）
   - `GET /api/admin/claims/:claimId/export.zip`、`GET /api/admin/contests/:contestId/claims-export.zip`
   - 公开队长外链：`GET /api/public/claim/:slug`、`PUT /api/public/claim/:slug/draft`、`POST /api/public/claim/:slug/items/:itemId/files`、`DELETE /api/public/claim/:slug/files/:fileId`、`GET /api/public/claim/:slug/files/:fileId/raw`、`POST /api/public/claim/:slug/submit`
6. **自定义日期范围金额统计与全量备份恢复**
   - `GET /api/admin/analytics?startDate=2026-01-01&endDate=2026-12-31`（仅统计 `APPROVED` + `ARCHIVED` 正式支出，返回汇总 KPI、按比赛明细、按社员分摊汇总及个人溯源明细）
   - `GET /api/admin/analytics/export-csv?startDate=2026-01-01&endDate=2026-12-31&dimension=contest|member`
   - `GET /api/admin/backup/export`、`POST /api/admin/backup/inspect`、`POST /api/admin/backup/restore`
