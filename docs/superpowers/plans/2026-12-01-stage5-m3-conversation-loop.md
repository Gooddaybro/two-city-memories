# 双城约会纪念册 · M5.3（心跳墙进化为轻量双向对话闭环）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将双城信号台从单向留言墙升级为轻量双向对话闭环——新增引用回复、卡片/双人左右气泡双视图切换、6 款 Tapback 多表情轻回应、自动已读回执、云端双端同步的自定义快捷暗号，以及支持 30 分钟/1 小时/今夜 23:00/明早 08:00/自定义时间的定时小纸条投递。

**Architecture:** 延续零构建原生 ESM + TDD + `42703`/`42P01` 零停机降级架构：前端在 `js/utils/stage5-signal-logic.js` 沉淀 M5.3 纯函数（多表情归一化与切换、引用摘要截断、自定义暗号校验、定时投递预设时间计算），新增独立弹窗模块 `js/modules/signal-presets-modal.js` 避免 `signals.js` 膨胀。后端在 `supabase/schema.sql` 扩展 `love_signals`（`reply_to_id`、`reply_preview`、`reactions`、`read_at`）、`couple_settings.custom_presets` 与新表 `scheduled_signals`（RLS 私有隔离），在 `two-city-api` 新增 `/signals/react`、`/signals/read`、`/settings/signal-presets`、`/signals/schedule`、`DELETE /signals/schedule/:id` 及幂等防重发的 `POST /cron/scheduled-signals`，并配套 GitHub Actions 15 分钟定时巡检 workflow（免费开箱即用，同时在 `schema.sql` 备注可选 5 分钟 `pg_cron` 方案）。

**Tech Stack:** Native ES Modules, Tailwind CSS CDN + CSS Custom Properties, Supabase Edge Functions (Deno/TypeScript), Supabase Postgres (RLS), GitHub Actions Cron, Bark V2 API, Node.js v24 `node:test`.

---

## 文件清单与职责边界

- **Modify**: `js/utils/stage5-signal-logic.js` — 新增常量与纯函数：`SIGNAL_REACTION_EMOJIS`、`MAX_CUSTOM_PRESETS`、`normalizeReactions`、`toggleReactionList`、`normalizeReplyPreview`、`normalizeCustomPresets`、`computeSchedulePresetTime`、`validateDeliverAt`。
- **Modify**: `supabase/functions/two-city-api/signals.ts` — 同步扩展 `SignalDto`（`replyToId`、`replyPreview`、`reactions`、`readAt`）、`ScheduledSignalDto`、`CustomPresetDto`，新增 `toggleReactionRows`、`sanitizeCustomPresets`、`isMissingRelationError`（`42P01`）。
- **Modify**: `supabase/schema.sql` — 增量扩展 `love_signals`（`reply_to_id`、`reply_preview`、`reactions`、`read_at`）、`couple_settings`（`custom_presets`），新建 `public.scheduled_signals` 表、索引与 RLS 授权，并附可选 `pg_cron` 5 分钟调度示例注释。
- **Modify**: `supabase/functions/two-city-api/index.ts` — 新增并升级路由：
  - `GET /sync`：额外返回 `customPresets` 与当前身份自己的待投递 `scheduledSignals`（严格防对方提前剧透）；
  - `POST /signals`：支持 `replyToId`，服务端查库生成可信 `reply_preview`（自动屏蔽盲盒正文），并将引用摘要注入 Bark `subtitle`；
  - `POST /signals/react`：切换 6 款轻回应表情并同步 `hugged_back`，新增回应时温和推 Bark（`🫂` 正常轻音，其余静默 `passive`）；
  - `POST /signals/hug`：兼容旧入口并同步写入 `🫂` reaction；
  - `POST /signals/read`：批量标记对方未读消息 `read_at = now()`；
  - `POST /settings/signal-presets`：校验并持久化 1–8 个自定义快捷暗号；
  - `POST /signals/schedule` & `DELETE /signals/schedule/:id`：创建（每人最多 10 条待投递，1 分钟~30 天）与取消定时小纸条；
  - `POST /cron/scheduled-signals`（及 `/cron/reminders` 附带触发）：通过 `PATCH ...&status=eq.pending` + `Prefer: return=representation` 原子抢占到期纸条，零重复投递并触发完整 Bark V2 推送。
- **Create**: `.github/workflows/scheduled-signals.yml` — 每 15 分钟自动触发 `/cron/scheduled-signals`（支持手动 `workflow_dispatch` 测试）。
- **Modify**: `data/defaults.js`、`js/schema.js`、`js/store.js`、`js/utils/stage3-logic.js`、`js/cloud.js` — 状态归一化与同步补齐 `customPresets`、`scheduledSignals`、`replyToId`、`replyPreview`、`reactions`、`readAt`；`CloudBridge` 新增 `reactToSignal`、`markSignalsRead`、`saveSignalPresets`、`scheduleSignal`、`cancelScheduledSignal`。
- **Create**: `js/modules/signal-presets-modal.js` — 自定义常用快捷暗号弹窗控制器（增删改、选默认打扰强度、恢复默认 4 项）。
- **Modify**: `index.html`、`assets/css/main.css`、`js/modules/signals.js`、`js/app.js`、`sw.js` — 完整接入引用回复条、卡片/气泡视图切换、多表情 Tapback 浮层、👀 已读时间展示、自定义暗号入口、⏰ 定时投递条与待投递纸条列表，更新 `sw.js` 缓存至 `two-city-memories-v5-m53-chat-r1`。
- **Modify**: `tests/stage5-signal.test.mjs` — 覆盖全部 M5.3 前后端纯逻辑与 Schema/Sync 合并单测。

---

### Task 1: M5.3 前后端纯逻辑与 Schema 扩展（TDD）

**Files:**
- Modify: `tests/stage5-signal.test.mjs`
- Modify: `js/utils/stage5-signal-logic.js`
- Modify: `supabase/functions/two-city-api/signals.ts`
- Modify: `data/defaults.js`
- Modify: `js/schema.js`
- Modify: `js/store.js`
- Modify: `js/utils/stage3-logic.js`

- [ ] **Step 1: 在 `tests/stage5-signal.test.mjs` 编写 M5.3 失败单元测试**
  覆盖：
  1. `toggleReactionList` 新增/取消本人某表情、允许双方各自贴同款表情、互不覆盖；
  2. `normalizeCustomPresets` 校验 1–8 条加密裁剪、空列表回退默认 4 项、非法打扰级别归一为 `normal`；
  3. `computeSchedulePresetTime`（`30m` / `1h` / `tonight23` / `tomorrow08`）按北京时间准确推算目标 ISO 时间，`validateDeliverAt` 拒绝过去或超过 30 天的时间；
  4. `signals.ts` 的 `toggleReactionRows`、`sanitizeCustomPresets`、`isMissingRelationError`（`42P01`）与 `mapSignalRow` 映射 `replyToId`/`replyPreview`/`reactions`/`readAt`；
  5. `normalizeState` 与 `applyCloudSyncDraft` 完整保留 `customPresets`、`scheduledSignals`、`replyPreview`、`reactions`、`readAt` 并体现在 `computeCloudSyncFingerprint`。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL

- [ ] **Step 3: 实现纯逻辑与 Schema/Sync 扩展**

- [ ] **Step 4: 运行全量单测确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add js/utils/stage5-signal-logic.js supabase/functions/two-city-api/signals.ts data/defaults.js js/schema.js js/store.js js/utils/stage3-logic.js tests/stage5-signal.test.mjs
  git commit -m "feat: add stage 5 M5.3 reactions, reply preview, custom presets, and scheduling logic with TDD"
  ```

---

### Task 2: 数据库 Schema、后端 M5.3 全部路由与定时巡检 Workflow

**Files:**
- Modify: `supabase/schema.sql`
- Modify: `supabase/functions/two-city-api/index.ts`
- Create: `.github/workflows/scheduled-signals.yml`

- [ ] **Step 1: 更新 `supabase/schema.sql`**
  新增 `love_signals` 列（`reply_to_id`、`reply_preview`、`reactions`、`read_at`）、`couple_settings.custom_presets`、新表 `public.scheduled_signals`（含索引、RLS 与 `service_role` 授权）及可选 5 分钟 `pg_cron` 注释。

- [ ] **Step 2: 升级 `supabase/functions/two-city-api/index.ts`**
  实现 `/sync` 扩展、`POST /signals` 引用回复、`POST /signals/react`、`POST /signals/hug` 兼容同步、`POST /signals/read`、`POST /settings/signal-presets`、`POST /signals/schedule`、`DELETE /signals/schedule/:id`、`POST /cron/scheduled-signals`（原子防重发投递）以及全部 `42703`/`42P01` 自动降级保护。

- [ ] **Step 3: 新建 `.github/workflows/scheduled-signals.yml`**
  配置每 15 分钟自动触发 `/cron/scheduled-signals` 与手动 `workflow_dispatch`。

- [ ] **Step 4: TS 语法剥离校验 + 全量单测 + 提交**
  ```bash
  git add supabase/schema.sql supabase/functions/two-city-api/index.ts .github/workflows/scheduled-signals.yml
  git commit -m "feat: add M5.3 backend endpoints for replies, reactions, read receipts, presets, and scheduled signals"
  ```

---

### Task 3: CloudBridge 扩展与自定义暗号弹窗模块

**Files:**
- Modify: `js/cloud.js`
- Create: `js/modules/signal-presets-modal.js`

- [ ] **Step 1: 升级 `js/cloud.js`**
  新增 `reactToSignal(id, emoji)`、`markSignalsRead(upTo)`、`saveSignalPresets(presets)`、`scheduleSignal(payload)`、`cancelScheduledSignal(id)`。

- [ ] **Step 2: 新建 `js/modules/signal-presets-modal.js`**
  实现 `#signalPresetsModal`：编辑/新增/删除（1–8 个）常用快捷暗号、选默认打扰级别、一键恢复默认 4 项并同步云端。

- [ ] **Step 3: 语法校验并提交**
  ```bash
  git add js/cloud.js js/modules/signal-presets-modal.js
  git commit -m "feat: add CloudBridge M5.3 methods and custom signal presets modal module"
  ```

---

### Task 4: 前端信号台 M5.3 完整 UI 升级与 PWA 缓存更新

**Files:**
- Modify: `index.html`
- Modify: `assets/css/main.css`
- Modify: `js/modules/signals.js`
- Modify: `js/app.js`
- Modify: `sw.js`

- [ ] **Step 1: 更新 `index.html` 与 `assets/css/main.css`**
  - 发送框上方新增引用回复预览条 `#signalReplyBar`（显示被引用人、摘要与 `✕` 取消）；
  - 发送工具栏新增 `⏰ 定时` 开关按钮与展开式定时选择条 `#signalScheduleBar`（`30分钟后` / `1小时后` / `今夜23:00` / `明早08:00` + 自定义 `datetime-local`）；
  - 快捷暗号区新增 `⚙️ 自定义暗号` 小按钮与弹窗 `#signalPresetsModal`；
  - 新增本人待投递定时纸条列表 `#signalScheduledList`；
  - 心跳墙头部新增 `📋 卡片` / `💬 气泡` 视图切换胶囊；
  - 新增双人左右气泡样式（`.signal-bubble-mine` / `.signal-bubble-partner`）、引用块样式、Tapback 表情胶囊与选择器样式。

- [ ] **Step 2: 升级 `js/modules/signals.js`、`js/app.js` 与 `sw.js`**
  - 完整串联引用回复（点击引用块跳回原消息高亮）、卡片/气泡视图切换（本机记忆）、6 款表情轻回应（乐观更新 + 回滚）、进入前台自动上报已读回执、动态渲染自定义暗号栏、定时投递与取消待投递纸条；
  - `sw.js` 升级至 `two-city-memories-v5-m53-chat-r1` 并加入 `./js/modules/signal-presets-modal.js`。

- [ ] **Step 3: 全量单测 + 语法校验 + 提交**
  ```bash
  git add index.html assets/css/main.css js/modules/signals.js js/app.js sw.js
  git commit -m "feat: upgrade signal hub UI with replies, bubble chat view, reactions, read receipts, presets, and scheduling"
  ```

---

### Task 5: 完整回归验证（单测 + TS/JS 校验 + 浏览器端到端实测）

- [ ] **Step 1: 运行全量单元测试与全文件语法校验**
- [ ] **Step 2: 本地浏览器端到端实测 M5.3 交互**
  验证定时选择条、自定义暗号弹窗、卡片/气泡视图切换、零控制台报错与清爽响应式布局。
