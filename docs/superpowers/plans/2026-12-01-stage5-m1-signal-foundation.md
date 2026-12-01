# 双城约会纪念册 · M5.1（高频体验止痛包）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 彻底放开「双城信号台」25 条历史消息与 60/80 字上限（游标分页 + 服务端精确计数 + 关键词/身份筛选 + 300 字多行输入），为 Bark 推送注入精准深链并跳过开场封面直达对应消息，将云端同步升级为活跃 10 秒 / 空闲 45 秒自适应策略。

**Architecture:** 遵循零构建原生 ESM 与 TDD 约束：前端新增 `js/utils/stage5-signal-logic.js` 沉淀分页合并、深链解析、字数归一化、Bark 预览截断与自适应轮询纯函数并用 `node --test` 全覆盖；后端将 Bark 深链推送与信号分页/计数辅助逻辑拆至 `supabase/functions/two-city-api/bark.ts` 与 `supabase/functions/two-city-api/signals.ts`，在 `/sync` 补齐 `signalStats` 并新增 `GET /signals` 游标分页/检索接口；前端 `CloudBridge` 维护已翻页状态与自适应定时器，`signals.js` 升级为多行自适应输入、无限历史翻页、筛选搜索与深链高亮定位，同时同步放宽 Stage 4 AI 助手动作卡片字数上限并更新 `sw.js`。

**Tech Stack:** Native ES Modules, Tailwind CSS CDN + CSS Custom Properties, Supabase Edge Functions (Deno/TypeScript), Supabase Postgres (RLS + Index), Node.js v24 `node:test`.

---

## 文件清单与职责边界

- **Create**: `js/utils/stage5-signal-logic.js` — M5.1 纯函数：常量（300 字上限、240 字 Bark 预览上限、60 条本地缓存上限、10s/45s 轮询参数）、`normalizeSignalNote`、`formatBarkPreviewBody`、`buildBarkDeepLink`、`parseSignalDeepLink`、`mergeSyncedSignals`、`mergePaginatedSignals`、`resolveSignalStats`、`computeAdaptivePollInterval`、`trimSignalsForStorage`。
- **Create**: `tests/stage5-signal.test.mjs` — `node --test` 单元测试，覆盖所有 M5.1 前端纯逻辑及后端 `bark.ts` / `signals.ts` 纯辅助函数。
- **Modify**: `supabase/schema.sql` — 追加 `idx_love_signals_created_at` 降序索引。
- **Create**: `supabase/functions/two-city-api/bark.ts` — Bark 推送封装：支持深链构造、240 字预览安全截断、`pushBarkToTarget` 与 `pushBarkToPartner`。
- **Create**: `supabase/functions/two-city-api/signals.ts` — PostgREST `Content-Range` 精确计数解析、信号行映射、搜索转义与游标分页查询参数构造。
- **Modify**: `supabase/functions/two-city-api/index.ts` — 接入 `bark.ts` & `signals.ts`；`/sync` 拉取 30 条 + 返回 `signalStats`；新增 `GET /signals`（支持 `before`、`limit`、`from`、`q`、`sid`）；`POST /signals` 放宽至 300 字；所有 Bark 推送注入对应页面精准深链。
- **Modify**: `supabase/functions/two-city-agent/index.ts`、`js/utils/stage4-agent-logic.js`、`js/modules/assistant.js` — `send_signal.note` 统一放宽至 300 字，移除 `assistant.js` 本地 `.slice(0, 30)` 截断并递增 `signalStats`。
- **Modify**: `data/defaults.js`、`js/schema.js`、`js/store.js`、`js/utils/stage3-logic.js` — `normalizeSignal` 放宽至 300 字；支持 `signalStats` 状态归一化；`MemoryStore.#persist` 仅把最近 60 条写入 `localStorage`（内存中保留全部已加载历史）；`applyCloudSyncDraft` 支持 `preserveOlder` 防冲刷合并与 `signalStats` 同步。
- **Modify**: `js/cloud.js` — 新增 `fetchSignalsPage`、`markActive`、10s/45s 自适应轮询调度、`hasPaginatedHistory` 状态跟踪。
- **Modify**: `index.html`、`assets/css/main.css`、`js/modules/signals.js`、`js/app.js` — 多行自适应输入 + 字数提示；默认 5 条 / 展开无限历史 + “加载更早的回忆” + 按发送者/关键词筛选；`#signal?sid=...` 深链自动展开、高亮闪烁与聚焦回复框。
- **Modify**: `sw.js` — 更新 `CACHE_NAME` 并把 `./js/utils/stage5-signal-logic.js` 加入 `CORE_ASSETS`。

---

### Task 1: 前端 M5.1 纯逻辑模块与单元测试（TDD）

**Files:**
- Create: `tests/stage5-signal.test.mjs`
- Create: `js/utils/stage5-signal-logic.js`

- [ ] **Step 1: 编写失败的单元测试 `tests/stage5-signal.test.mjs`**
  覆盖：
  1. `normalizeSignalNote` 保留多行换行、规范 `\r\n` 并截断至 300 字；
  2. `formatBarkPreviewBody` 对 ≤240 字原样折叠多余空行，对 >240 字截断并拼接 `…（点开看全文）` 且总长 ≤240；
  3. `buildBarkDeepLink` 针对 `signal`（带/不带 `sid`）、`gallery`、`letters`、`checklist`、`about` 构造正确 URL；
  4. `parseSignalDeepLink` 正确解析 `#signal`、`#signal?sid=sig_123`、`#signal&sid=sig_456` 与非信号 hash；
  5. `mergeSyncedSignals` 在 `preserveOlder=false` 时清空默认 demo 并替换；在 `preserveOlder=true` 时保留已翻页的更早记录并更新最新窗口内的 `huggedBack`；在云端返回空数组或 `total <= incoming.length` 时直接以云端为准；
  6. `mergePaginatedSignals` 按 `id` 去重并按 `createdAt DESC`（同时间戳按 `id DESC`）稳定排序；
  7. `resolveSignalStats` 优先采信服务端 `signalStats` 并兼容离线回退本地计算；
  8. `computeAdaptivePollInterval` 在 3 分钟活跃窗口内返回 10000ms，超时后回落 45000ms；
  9. `trimSignalsForStorage` 仅保留最新 60 条且不修改原数组。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL (`Cannot find module '../js/utils/stage5-signal-logic.js'`)

- [ ] **Step 3: 实现 `js/utils/stage5-signal-logic.js`**
  实现全部导出常量与纯函数，零 DOM 依赖。

- [ ] **Step 4: 运行测试确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add js/utils/stage5-signal-logic.js tests/stage5-signal.test.mjs
  git commit -m "feat: add stage 5 M5.1 pure signal logic and unit tests"
  ```

---

### Task 2: 数据库索引与后端 `two-city-api` 拆分升级（分页、精确统计、300 字、Bark 深链）

**Files:**
- Modify: `supabase/schema.sql`
- Create: `supabase/functions/two-city-api/bark.ts`
- Create: `supabase/functions/two-city-api/signals.ts`
- Modify: `supabase/functions/two-city-api/index.ts`
- Modify: `tests/stage5-signal.test.mjs`

- [ ] **Step 1: 为后端纯辅助函数编写失败测试（追加到 `tests/stage5-signal.test.mjs`）**
  覆盖：
  1. `parseContentRangeTotal('0-0/142') === 142`、`parseContentRangeTotal('*/0') === 0`、`parseContentRangeTotal(null) === null`；
  2. `sanitizePostgrestSearch('  想你,*()%\n ') === '想你'`；
  3. `buildSignalsQueryPath({ before, limit, from, q, sid })` 生成合法且防注入的 PostgREST 查询路径；
  4. `buildBarkUrl` & `truncateBarkBody`（来自 `bark.ts`）正确生成深链与安全截断正文。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL (`Cannot find module '../supabase/functions/two-city-api/signals.ts'`)

- [ ] **Step 3: 编写 `supabase/functions/two-city-api/bark.ts`、`signals.ts`，更新 `supabase/schema.sql` 与 `supabase/functions/two-city-api/index.ts`**
  - `supabase/schema.sql`：在 `love_signals` 区块增加 `create index if not exists idx_love_signals_created_at on public.love_signals (created_at desc);`
  - `bark.ts`：导出 `buildBarkUrl`、`truncateBarkBody`、`pushBarkToTarget`、`pushBarkToPartner`（支持 `{ target, title, body, sound, group, urlPath }`）。
  - `signals.ts`：导出 `SIGNAL_PAGE_DEFAULT_LIMIT = 30`、`SIGNAL_PAGE_MAX_LIMIT = 50`、`SIGNAL_NOTE_MAX_LEN = 300`、`mapSignalRow`、`parseContentRangeTotal`、`sanitizePostgrestSearch`、`buildSignalsQueryPath`。
  - `index.ts`：
    - 新增 `dbCount(path)`（发送 `HEAD` + `Prefer: count=exact`，解析 `Content-Range` 总数，绝不使用 `Range: 0-0` 以规避空表 `416`）。
    - `GET /sync`：`love_signals` 查最新 30 条（`order=created_at.desc,id.desc&limit=30`），并发查全库总数 `total` 与近 7 天总数 `weekly`，返回 `signalStats: { total, weekly, hasMore }`。
    - 新增 `GET /signals`（HMAC 鉴权）：支持 `sid` 单条精准查、或 `before` 游标分页 + `from` 发送者筛选 + `q` 关键词模糊检索；多查 1 条（`limit + 1`）准确计算 `hasMore` 与 `nextCursor`，首页筛选时并发返回 `totalMatched`。
    - `POST /signals`：`note` 上限从 80 放宽至 300；Bark 推送 `url` 带 `#signal?sid=${encodeURIComponent(row.id)}`。
    - `POST /signals/hug`：Bark 推送 `url` 带 `#signal?sid=${encodeURIComponent(existing[0].id)}`。
    - `POST /photos` → `#gallery`；`POST /mood` → `#about`；`POST /wishes` & `/wishes/toggle` → `#checklist`；`POST /capsules` & `/capsules/receipt` & `/letters/update` & `/letters/receipt` → `#letters`；`POST /settings/next-meet` → `#hero`。

- [ ] **Step 4: 运行测试确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add supabase/schema.sql supabase/functions/two-city-api/bark.ts supabase/functions/two-city-api/signals.ts supabase/functions/two-city-api/index.ts tests/stage5-signal.test.mjs
  git commit -m "feat: add signal pagination, exact stats, 300-char notes, and Bark deep links in two-city-api"
  ```

---

### Task 3: 状态 Schema、持久化缓存限流与 CloudBridge 自适应同步升级

**Files:**
- Modify: `data/defaults.js`
- Modify: `js/schema.js`
- Modify: `js/store.js`
- Modify: `js/utils/stage3-logic.js`
- Modify: `js/cloud.js`
- Modify: `tests/stage5-signal.test.mjs`

- [ ] **Step 1: 为 Schema 300 字保留、localStorage 60 条缓存裁剪与 `applyCloudSyncDraft` 翻页防冲刷编写失败测试**
  追加测试到 `tests/stage5-signal.test.mjs`：
  1. `normalizeState` 保留 250 字多行信号正文且归一化 `signalStats`；
  2. `MemoryStore` 内存中支持保存 85 条信号，但写入 `localStorage` 时仅持久化最新 60 条，避免撑爆存储配额；
  3. `applyCloudSyncDraft` 在 `preserveOlder=true` 时同步 `signalStats` 并保留更早分页消息。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL（当前 `normalizeSignal` 截断为 80 字，`MemoryStore` 无 60 条缓存裁剪，`applyCloudSyncDraft` 会覆盖全部 `signals`）

- [ ] **Step 3: 升级 `data/defaults.js`、`js/schema.js`、`js/store.js`、`js/utils/stage3-logic.js`、`js/cloud.js`**
  - `data/defaults.js`：补充 `signalStats: null`。
  - `js/schema.js`：`normalizeSignal` 使用 `normalizeSignalNote(src.note, 300)`；新增 `normalizeSignalStats(input)` 并在 `normalizeState` 返回 `signalStats`。
  - `js/store.js`：`#persist(nextState)` 写入 `localStorage` 前使用 `trimSignalsForStorage(nextState.signals, 60)` 浅拷贝裁剪；`clearPrivateCache()` 同时重置 `draft.signalStats = null`。
  - `js/utils/stage3-logic.js`：
    - `computeCloudSyncFingerprint` 纳入 `signalStats`。
    - `applyCloudSyncDraft(draft, data, { preserveOlder = false } = {})` 调用 `mergeSyncedSignals` 并更新 `draft.signalStats`。
    - `buildBarkPushPayload` 兼容可选 `url` / `urlPath` 参数并保持原有调用签名向后兼容。
  - `js/cloud.js`：
    - 维护 `this.hasPaginatedHistory = false`、`this._lastActivityAt = 0`。
    - 新增 `markActive()`（触发 3 分钟 10 秒高频轮询窗口并立即重设 `setTimeout` 调度器，到期自动平滑降回 45 秒）。
    - 新增 `fetchSignalsPage({ before, limit, from, q, sid })` 请求 `GET /signals`。
    - `syncFromCloud()` 透传 `{ preserveOlder: this.hasPaginatedHistory }`；`logout()` 重置 `hasPaginatedHistory = false`。
    - `pushSignal` / `pushHugBack` 成功后自动调用 `this.markActive()`。

- [ ] **Step 4: 运行全部测试确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add data/defaults.js js/schema.js js/store.js js/utils/stage3-logic.js js/cloud.js tests/stage5-signal.test.mjs
  git commit -m "feat: preserve paginated signals on sync, cap local storage cache, and add adaptive polling"
  ```

---

### Task 4: 前端信号台 UI 升级（多行输入、无限翻页、筛选搜索、深链直达高亮）

**Files:**
- Modify: `index.html`
- Modify: `assets/css/main.css`
- Modify: `js/modules/signals.js`
- Modify: `js/app.js`

- [ ] **Step 1: 升级 `index.html` 信号台结构**
  - `#signalNoteInput` 由单行 `<input maxlength="60">` 改为自适应多行 `<textarea rows="1" maxlength="300">`，附带字数计数器 `#signalCharCount`。
  - 心跳墙标题栏下方新增展开时可见的筛选/搜索栏 `#signalFilterBar`（`全部` / `🐶 小狗` / `🐷 小猪` 筛选胶囊 + 关键词搜索框 `#signalSearchInput` + 清除按钮）。
  - 心跳墙底部新增 `#signalPaginationBar`（承载「加载更早的回忆」按钮与加载完成提示）。

- [ ] **Step 2: 更新 `assets/css/main.css`**
  - 新增 `.signal-highlight-flash` 鎏金脉动高亮动画（深链直达目标消息时闪烁 2.4 秒）。
  - 新增 `.signal-filter-chip` 激活态样式与多行输入框平滑高度样式。

- [ ] **Step 3: 升级 `js/modules/signals.js` 与 `js/app.js`**
  - 移除 `const limit = wallExpanded ? 20 : 3` 硬上限：默认收起显示最新 **5 条**，展开后展示已加载的全部条数（无 20/25/30 条上限），列表高度扩展至 `max-h-[30rem]`。
  - 右上角徽章使用 `resolveSignalStats(signals, state.signalStats)` 显示数据库真实「本周 X 次 · 共 Y 次」，发送/回滚同步维护计数。
  - 多行输入交互：自动撑高至最大 `120px`；桌面 `Enter` 发送 / `Shift+Enter` 换行；移动端点击发送按钮；字数 ≥ 180 显示计数角标；消息正文渲染使用 `whitespace-pre-wrap break-words` 保留换行。
  - 实现「加载更早的回忆」分页拉取：点击调用 `cloud.fetchSignalsPage({ before, limit: 30, from, q })`，把结果经 `mergePaginatedSignals` 写入内存状态（无筛选时）或渲染独立筛选结果集（有筛选/搜索时），设置 `cloud.hasPaginatedHistory = true`。
  - 实现深链承接 `handleDeepLink(hashStr)`：在 `app.js` 启动与 `hashchange` 时调用，自动识别 `#signal?sid=...` → `cloud.markActive()` → 滚动到 `#signalBaseCard` → 如目标 `sid` 不在前 5 条则自动展开心跳墙，如尚未在当前列表则按 `sid` 向后端定向拉取 → 高亮闪烁目标消息卡片并温和聚焦回复框。

- [ ] **Step 4: 提交**
  ```bash
  git add index.html assets/css/main.css js/modules/signals.js js/app.js
  git commit -m "feat: upgrade signal hub with unlimited history pagination, search, multiline input, and deep-link focus"
  ```

---

### Task 5: 对齐 Stage 4 AI 助手字数上限与 PWA Service Worker 缓存

**Files:**
- Modify: `supabase/functions/two-city-agent/index.ts`
- Modify: `js/utils/stage4-agent-logic.js`
- Modify: `js/modules/assistant.js`
- Modify: `tests/stage4-agent.test.mjs`
- Modify: `sw.js`

- [ ] **Step 1: 为 Stage 4 `send_signal` 300 字上限编写失败测试（追加至 `tests/stage4-agent.test.mjs`）**
  验证 `normalizeActionCard` 与 `validateEditableActionPayload` 保留 180 字以上的悄悄话而不截断至 80 字。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage4-agent.test.mjs`
  Expected: FAIL（当前截断为 80 字）

- [ ] **Step 3: 同步更新 `two-city-agent/index.ts`、`stage4-agent-logic.js`、`assistant.js` 与 `sw.js`**
  - 将 `send_signal.note` 截断上限由 80 升级为 `300`，文案提示改为 `悄悄话正文（≤ 300 字）`；
  - 移除 `assistant.js` L605 `draft.signals = draft.signals.slice(0, 30)` 截断，并同步递增 `draft.signalStats`；
  - 更新 `sw.js` 的 `CACHE_NAME` 为 `'two-city-memories-v5-m51-signals-r1'`，并将 `'./js/utils/stage5-signal-logic.js'` 加入 `CORE_ASSETS`。

- [ ] **Step 4: 运行全量单元测试确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add supabase/functions/two-city-agent/index.ts js/utils/stage4-agent-logic.js js/modules/assistant.js tests/stage4-agent.test.mjs sw.js
  git commit -m "feat: align AI assistant signal limit to 300 chars and bump PWA cache for M5.1"
  ```

---

### Task 6: 端到端本地验证与回归检查

- [ ] **Step 1: 全量运行单元测试**
  Run: `node --test tests/*.test.mjs`
  Expected: 0 failures
- [ ] **Step 2: 启动本地静态预览检查无 JS 语法/导入/控制台报错**
  - 验证普通访问 `/` 正常显示入场封面；
  - 验证深链访问 `/#signal?sid=sig_init_2` 自动跳过入场封面、定位并高亮目标消息；
  - 验证多行长文案输入、字数提示、展开全部、筛选与关键词检索在本地体验模式下工作正常；
  - 验证 `git status` 与 `git log` 清晰整洁。
