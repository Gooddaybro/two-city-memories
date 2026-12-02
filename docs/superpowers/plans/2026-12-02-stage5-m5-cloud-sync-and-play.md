# 双城约会纪念册 · M5.5（全站上云补齐 + 心愿带图打卡墙 + 每日一问盲答 & 情侣积分券小卖部）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 完成 Stage 5 收官里程碑 M5.5，实现站内最后三块本地数据的 100% 双端云同步（车票足迹 + 检票 Bark 通知、双人档案与生日自动联动提醒、大事记时间轴），将心愿清单升级为「带图打卡墙」（支持选影集照片或现场随手拍 + 完成感想 + 拍立得缩略图放大预览），并新增「双城日常互动」板块整合**每日一问 · 双人盲答**（双方都答完才同步揭晓并推 Bark）与**小狗 & 小猪任务积分券小卖部**（答每日一问 +5 分 / 互派轻任务赚积分 / 兑换见面券并推 Bark 核销）。

**Architecture:** 严守模块边界与零停机升级原则：
- **纯逻辑与 TDD**：后端拆分 `supabase/functions/two-city-api/m55.ts`，前端拆分 `js/utils/stage5-m55-logic.js`，配套 `tests/stage5-m55.test.mjs` 全面覆盖每日一问 64 题确定性选词、严格服务端盲答脱敏、生日格式化联动、心愿附图元信息与双人积分余额纯函数计算；
- **数据库零停机扩展**：`supabase/schema.sql` 新增 `couple_tickets`、`couple_milestones`、`daily_qa_entries`、`couple_tasks`、`couple_coupons`、`couple_redemptions` 6 张表（全部开启 RLS，吊销 `anon`/`authenticated`，仅授权 `service_role`，并预置默认车票/大事记/6 张情侣券），为 `couple_settings` 新增 `profiles jsonb`，为 `wishes_sync` 新增 `photo_id` / `photo_path` / `memory_note`；通过 Supabase MCP 直接应用迁移并跑安全/性能体检；
- **前端模块化接入**：`js/cloud.js` 新增全套 M5.5 云同步方法；`tickets.js`、`couple.js`、`wishlist.js` 升级为乐观更新 + 云端同步 + 离线优雅降级；新建独立交互模块 `js/modules/daily-play.js` 管理 `#daily-play` 双玩法板块；`sw.js` 升级缓存至 `two-city-memories-v5-m55-complete-r1`。

**Tech Stack:** Native ES Modules, Tailwind CSS CDN, Supabase Postgres (RLS + Storage 私有桶), Supabase Edge Functions (Deno/TypeScript), Bark V2 Push, Node.js v24 `node:test`.

---

## 文件清单与职责边界

- **Create**: `supabase/functions/two-city-api/m55.ts` — M5.5 后端纯函数：64 题双城每日一问题库、`getBeijingDateKey`、`pickDailyQuestion`、`formatDailyQaForPartner`（严格服务端盲答隐藏）、`normalizeBirthdayToMonthDay`、`sanitizeTicketPayload`、`sanitizeMilestonePayload`、`sanitizeProfilePatch`、`computePartnerWallet`、`DEFAULT_COUPONS_SEED`。
- **Create**: `js/utils/stage5-m55-logic.js` — M5.5 前端纯函数：题库与日期键、默认券与任务快捷模板、`computePartnerWallet`、`resolveWishPhotoPreview`、`formatPointsDelta`。
- **Create**: `tests/stage5-m55.test.mjs` — M5.5 TDD 单测集（前后端纯函数 + schema/sync 合并与指纹校验）。
- **Modify**: `data/defaults.js`、`js/schema.js`、`js/utils/stage3-logic.js` — 扩展 `wishes`（`photoId` / `photoPath` / `photoUrl` / `memoryNote`）、`dailyQa`、`shop`，升级 `computeCloudSyncFingerprint`（忽略轮换签名 URL）与 `applyCloudSyncDraft`（全站同步 `tickets`、`milestones`、`profiles`、`wishes`、`dailyQa`、`shop`）。
- **Modify**: `supabase/schema.sql` — 追加 M5.5 全部表、字段、索引、RLS、授权与种子数据。
- **Modify**: `supabase/functions/two-city-api/index.ts` — 扩展 `GET /sync` 与新增 `/tickets*`、`/settings/profile`、`/milestones*`、`/wishes/upload-url`、升级 `/wishes/toggle`、新增 `/daily-qa/answer`、`/shop/tasks*`、`/shop/coupons*`、`/shop/redeem`、`/shop/redemptions/use`。
- **Modify**: `js/cloud.js` — 新增车票、档案、大事记、心愿附图、每日一问与积分券小卖部 API 方法。
- **Modify**: `js/modules/tickets.js`、`js/modules/couple.js`、`js/modules/wishlist.js` — 全面接入云同步与 Bark 反馈，心愿打卡支持选影集照或随手拍 + 完成感想 + Lightbox 预览。
- **Create**: `js/modules/daily-play.js` — `#daily-play` 控制器：每日一问双人盲答卡片（含历史揭晓抽屉）+ 积分钱包 + 任务/小卖部/核销单 3 标签页 + 自定义任务/兑换券弹窗。
- **Modify**: `index.html`、`js/app.js`、`sw.js` — 新增 `#daily-play` 板块、`#wishCheckinModal` 打卡弹窗、`#dailyPlay` 导航入口，接入 `app.js` 并在 `sw.js` 递增缓存版本。

---

### Task 1: M5.5 纯逻辑、Schema 与 Sync 合并（TDD）
- [ ] Step 1: 编写 `tests/stage5-m55.test.mjs` 失败单测（RED）
- [ ] Step 2: 实现 `supabase/functions/two-city-api/m55.ts`、`js/utils/stage5-m55-logic.js`，扩展 `data/defaults.js`、`js/schema.js`、`js/utils/stage3-logic.js`
- [ ] Step 3: 运行 `node --test tests/*.test.mjs` 确认全绿（GREEN）并提交

### Task 2: 数据库 Schema 与后端 `two-city-api` 路由
- [ ] Step 1: 更新 `supabase/schema.sql`
- [ ] Step 2: 扩展 `supabase/functions/two-city-api/index.ts`（`GET /sync` + 车票/档案/大事记/心愿打卡/每日一问/小卖部全部接口，含缺表零停机降级）
- [ ] Step 3: TS 剥离校验 + 全量单测 + 提交

### Task 3: CloudBridge + 车票/档案/大事记云同步 + 心愿带图打卡墙
- [ ] Step 1: 在 `js/cloud.js` 新增 M5.5 全部 API 调用方法
- [ ] Step 2: 升级 `js/modules/tickets.js`、`js/modules/couple.js`、`js/modules/wishlist.js` 与 `index.html`（`#wishCheckinModal`）
- [ ] Step 3: 语法校验 + 单测 + 提交

### Task 4: 「双城日常互动」板块（每日一问双人盲答 + 积分券小卖部）
- [ ] Step 1: 新建 `js/modules/daily-play.js`
- [ ] Step 2: 在 `index.html` 新增 `#daily-play` 板块与导航优化，接入 `js/app.js` 与 `sw.js`
- [ ] Step 3: 语法校验 + 单测 + 提交

### Task 5: 全量回归验证 + Supabase 实库迁移 + 浏览器实测
- [ ] Step 1: 运行全量单测、全文件 JS `node --check` 与后端 TS 剥离校验
- [ ] Step 2: 本地预览浏览器端到端实测车票/档案/心愿打卡弹窗/每日一问/积分券小卖部（0 控制台报错 + 截图验收）
- [ ] Step 3: 通过 Supabase MCP 应用 M5.5 数据库迁移，校验种子数据与 `get_issues` 全绿
