# 双城约会纪念册 · M5.4（iPhone 锁屏快捷指令一键直发）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为「双城信号台」新增可随时重置/吊销的最小权限快捷指令密钥（`tcsk_` 前缀、数据库仅存 SHA-256 哈希）与专为 Apple 快捷指令优化的 `POST /signals/quick` 接口，并在站内提供一键生成密钥、一键复制配置模板与 4 步 iPhone 锁屏小组件配置引导。

**Architecture:** 遵循最小权限与零停机设计：在 `supabase/schema.sql` 新增 `public.shortcut_tokens` 表（RLS 仅授权 `service_role`，绝不落盘明文密钥）；在 `supabase/functions/two-city-api/shortcuts.ts` 沉淀密钥生成、SHA-256 哈希、前缀脱敏、`tcsk_` 格式识别与快捷指令入参归一化纯函数并用 Node v24 `node:test` 覆盖；`two-city-api/index.ts` 新增 Web HMAC 鉴权的 `GET / POST / DELETE /auth/shortcut-token` 管理接口以及支持 Header 或 JSON Body 传参、自动适配深夜护睡（`urgency: 'auto'`）且返回可直接弹窗文案 `message` 的 `POST /signals/quick` 接口（同时 `tcsk_` 密钥严格限定仅可发消息，严禁访问 `/sync`、相册、长信或胶囊）。前端在 `js/utils/stage5-signal-logic.js` 新增快捷指令 JSON 模板构造纯函数，在 `js/modules/shortcut-modal.js` 实现独立设置弹窗并接入 `index.html`、`app.js`、`sw.js`，配套 `docs/stage5-ios-shortcuts-guide.md`。

**Tech Stack:** Native ES Modules, Web Crypto API (SHA-256 + CSPRNG), Supabase Edge Functions (Deno/TypeScript), Supabase Postgres (RLS), Apple iOS Shortcuts (`Get Contents of URL`), Node.js v24 `node:test`.

---

## 文件清单与职责边界

- **Create**: `supabase/functions/two-city-api/shortcuts.ts` — 纯辅助函数：`SHORTCUT_TOKEN_PREFIX = 'tcsk_'`、`isShortcutTokenFormat`、`maskShortcutToken`、`hashShortcutToken`、`generateShortcutToken`、`extractShortcutTokenFromRequest`、`resolveShortcutUrgency`、`formatQuickSendSuccessMessage`。
- **Modify**: `js/utils/stage5-signal-logic.js` — 新增前端纯函数：`buildShortcutQuickEndpoint`、`buildShortcutTemplates`（弹窗输字 / 零输入一键想你 / 紧急呼叫 3 套 JSON 模板）。
- **Modify**: `tests/stage5-signal.test.mjs` — 覆盖 `shortcuts.ts` 哈希一致性、前缀脱敏、深夜自动静默、格式校验及前端模板生成的 TDD 单元测试。
- **Modify**: `supabase/schema.sql` — 新增 `public.shortcut_tokens` 表、RLS 与 `service_role` 授权。
- **Modify**: `supabase/functions/two-city-api/index.ts` — 新增：
  - `GET /auth/shortcut-token`（Web HMAC 鉴权）：返回当前身份密钥状态（`configured`、`prefix`、`createdAt`、`lastUsedAt`）；
  - `POST /auth/shortcut-token`（Web HMAC 鉴权）：签发或旋转新 `tcsk_` 密钥，库内仅存 SHA-256 哈希，响应返回明文一次；
  - `DELETE /auth/shortcut-token`（Web HMAC 鉴权）：立即吊销停用当前身份快捷指令密钥；
  - `POST /signals/quick`（接受 `tcsk_` 快捷密钥或 Web HMAC Token）：支持 Header（`Authorization: Bearer` / `X-Shortcut-Token`）或 JSON Body `token` 字段；支持 `note` 或 `preset`（自动匹配云端自定义暗号或默认 4 暗号）、`urgency: 'auto' | 'quiet' | 'normal' | 'urgent'`（默认 `auto` 在北京时间 23:30–07:30 自动静默）、`isSpoiler`；共用 5s 冷却与 5 分钟紧急冷却，失败校验计入 IP 防爆破限流，成功更新 `last_used_at` 并返回带中文 `message` 的精简 JSON；
  - 兼容在 `POST /signals` 中接受 `tcsk_` Bearer Token（且严格禁止 `tcsk_` 访问其他任何私密读/删/改端点）。
- **Modify**: `js/cloud.js` — 新增 `fetchShortcutTokenStatus()`、`rotateShortcutToken()`、`revokeShortcutToken()`。
- **Create**: `js/modules/shortcut-modal.js` — 独立 `#shortcutSetupModal` 控制器：密钥状态展示、生成/重置、吊销、一键复制 API 地址 / 密钥 / 3 套 JSON 模板、4 步 iOS 快捷指令指引。
- **Modify**: `index.html`、`js/modules/signals.js`、`js/app.js`、`sw.js` — 在双城信号台顶栏与身份认领弹窗增加 `📱 快捷指令` 入口与 `#shortcutSetupModal` 弹窗；`sw.js` 升级至 `two-city-memories-v5-m54-shortcuts-r1` 并缓存 `./js/modules/shortcut-modal.js`。
- **Create**: `docs/stage5-ios-shortcuts-guide.md` — 图文步骤清晰、开箱即用的 iPhone 快捷指令 & 锁屏小组件配置手册。

---

### Task 1: M5.4 密钥与模板纯逻辑（TDD）

**Files:**
- Modify: `tests/stage5-signal.test.mjs`
- Create: `supabase/functions/two-city-api/shortcuts.ts`
- Modify: `js/utils/stage5-signal-logic.js`

- [ ] **Step 1: 在 `tests/stage5-signal.test.mjs` 编写 M5.4 失败单元测试**
  覆盖：
  1. `generateShortcutToken` 生成 `tcsk_` + 32 位十六进制随机密钥，`isShortcutTokenFormat` 正确区分合法与非法密钥；
  2. `hashShortcutToken` 返回稳定 64 位 SHA-256 十六进制摘要且不同密钥哈希不同，`maskShortcutToken` 生成 `tcsk_xxxx••••xxxx`；
  3. `resolveShortcutUrgency` 在 `'auto'` 或留空时按北京时间 `23:30–07:30` 返回 `'quiet'`、白天返回 `'normal'`，显式传入 `'urgent'` / `'quiet'` / `'normal'` 时严格遵从；
  4. `buildShortcutQuickEndpoint` 与 `buildShortcutTemplates` 生成准确的 API 地址与 3 套可直接复制到 iOS 快捷指令的模板。

- [ ] **Step 2: 运行测试确认 RED**
  Run: `node --test tests/stage5-signal.test.mjs`
  Expected: FAIL

- [ ] **Step 3: 实现 `supabase/functions/two-city-api/shortcuts.ts` 与 `js/utils/stage5-signal-logic.js` 新增导出**

- [ ] **Step 4: 运行全量单测确认 GREEN**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  ```bash
  git add supabase/functions/two-city-api/shortcuts.ts js/utils/stage5-signal-logic.js tests/stage5-signal.test.mjs
  git commit -m "feat: add M5.4 shortcut token crypto helpers and iOS Shortcuts template builders with TDD"
  ```

---

### Task 2: 数据库 `shortcut_tokens` 表与后端 `two-city-api` 快捷直发接口

**Files:**
- Modify: `supabase/schema.sql`
- Modify: `supabase/functions/two-city-api/index.ts`

- [ ] **Step 1: 在 `supabase/schema.sql` 追加 `public.shortcut_tokens` 表与 RLS 授权**
- [ ] **Step 2: 在 `supabase/functions/two-city-api/index.ts` 实现：**
  - `verifyShortcutToken(rawToken)`（SHA-256 哈希比对 + `timingSafeEqualStr` + 异步更新 `last_used_at` + `42P01` 友好提示）；
  - `POST /signals/quick`（免 Web 登录态，支持 `tcsk_` 或 Web Token，支持 `note` / `preset` / `urgency: 'auto'|...` / `isSpoiler`，复用 5s 与 5min 限流、心情副标题与 Bark V2 推送，返回带 `message` 字段的 JSON）；
  - Web HMAC 鉴权的 `GET / POST / DELETE /auth/shortcut-token` 管理路由；
  - `POST /signals` 额外兼容 `tcsk_` Bearer Token（且不开放其他任何端点）。
- [ ] **Step 3: TS 语法剥离校验 + 全量单测 + 提交**
  ```bash
  git add supabase/schema.sql supabase/functions/two-city-api/index.ts
  git commit -m "feat: add revocable shortcut_tokens schema and POST /signals/quick iOS Shortcuts endpoint"
  ```

---

### Task 3: CloudBridge 密钥接口、前端配置弹窗与 iPhone 配置手册

**Files:**
- Modify: `js/cloud.js`
- Create: `js/modules/shortcut-modal.js`
- Modify: `index.html`
- Modify: `js/modules/signals.js`
- Modify: `js/app.js`
- Modify: `sw.js`
- Create: `docs/stage5-ios-shortcuts-guide.md`

- [ ] **Step 1: 在 `js/cloud.js` 新增 `fetchShortcutTokenStatus`、`rotateShortcutToken`、`revokeShortcutToken`**
- [ ] **Step 2: 新建 `js/modules/shortcut-modal.js` 与 `index.html` 的 `#shortcutSetupModal`**
  - 在信号台标题栏增加 `📱 快捷指令` 轻入口，在认领弹窗内已认领态提供快捷直达按钮；
  - 支持生成/重置、一键复制密钥与接口地址、3 套场景 JSON 切换复制、4 步图文配置指引与一键停用。
- [ ] **Step 3: 接入 `js/app.js`（含 `Esc` 关闭）与更新 `sw.js`（`two-city-memories-v5-m54-shortcuts-r1`）**
- [ ] **Step 4: 新建 `docs/stage5-ios-shortcuts-guide.md`**
- [ ] **Step 5: 语法校验 + 全量单测 + 提交**
  ```bash
  git add js/cloud.js js/modules/shortcut-modal.js index.html js/modules/signals.js js/app.js sw.js docs/stage5-ios-shortcuts-guide.md
  git commit -m "feat: add iPhone Shortcuts setup modal, CloudBridge token APIs, and setup guide"
  ```

---

### Task 4: 全量回归验证（单测 + TS/JS 校验 + 浏览器实测）

- [ ] **Step 1: 运行全量单测与全文件语法/TS 校验**
- [ ] **Step 2: 本地浏览器端到端实测 `#shortcutSetupModal`**
  验证点击 `📱 快捷指令` 弹窗正常打开、3 套 JSON 模板切换、一键复制按钮、API 地址展示与 0 控制台报错。
