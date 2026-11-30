# 双城小邮差 AI 助手（第四阶段）实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 为「双城约会纪念册」新增「双城小邮差」私密 AI 助手，默认调用 DeepSeek（并一键兼容 OpenAI GPT），具备双城上下文检索、今日 API 额度与 token 展示、6 条内置快捷指令以及 4 类可编辑动作确认卡片。

**Architecture:** 前端采用零构建原生 ESM，在 `js/utils/stage4-agent-logic.js` 沉淀纯逻辑并用 `node --test` 覆盖，在 `js/modules/assistant.js` 实现悬浮入口、玻璃拟态抽屉、SSE 流式对话与可编辑动作卡片；所有写操作经用户确认后复用现有 `CloudBridge` + `two-city-api` 落库并触发 Bark 推送。后端新增独立 Supabase Edge Function `supabase/functions/two-city-agent/index.ts`，复用 HMAC-SHA256 身份校验与 `ai_chat_messages` 表实现私密历史隔离、额度限流、未解锁时光胶囊防剧透、最多 3 轮 Tool Calling 与 SSE 流式响应。

**Tech Stack:** Native ES Modules, Tailwind CSS CDN + CSS Custom Properties, Supabase Edge Functions (Deno/TypeScript), Supabase Postgres (RLS), OpenAI-compatible Chat Completions API (DeepSeek / OpenAI GPT), Node.js `node:test`.

---

## 文件清单与职责边界

- **Create**: `js/utils/stage4-agent-logic.js` — 纯函数：6 条快捷指令、Agent URL 推导、安全 `clientContext` 组装、SSE 分片解析器、4 类可编辑动作卡片归一化/校验、`datetime-local` 与 ISO 转换、额度文案格式化、欢迎语生成。
- **Create**: `tests/stage4-agent.test.mjs` — `node --test` 单元测试，完整覆盖第四阶段纯逻辑与边界条件。
- **Modify**: `supabase/schema.sql` — 追加 `public.ai_chat_messages` 表、索引、RLS 策略与 `service_role` 授权。
- **Create**: `supabase/functions/two-city-agent/index.ts` — 独立 Edge Function：HMAC 鉴权、每日/每分钟额度限流、私密历史查询/软归档、卡片状态持久化、防剧透 Context Builder、3 轮 Tool Calling Loop、SSE 流式输出与用量统计。
- **Modify**: `data/cloud-config.js` — 增加 `agentBaseUrl` 公开配置项。
- **Modify**: `js/cloud.js` — 新增 `getAgentBaseUrl`、`fetchAgentHistory`、`clearAgentHistory`、`updateAgentActionStatus`、`streamAgentChat`。
- **Modify**: `index.html` — 新增悬浮入口 `#assistantWidget` 与抽屉容器 `#assistantDrawer`。
- **Modify**: `assets/css/main.css` — 新增双主题兼容的悬浮按钮、抽屉、气泡、流式光标、额度胶囊、快捷指令条与可编辑动作卡片样式。
- **Create**: `js/modules/assistant.js` — 聊天抽屉完整交互控制器与 4 类可编辑动作卡片执行闭环。
- **Modify**: `js/app.js` — 挂载 `initAssistantModule` 并接入 `Esc` 关闭。
- **Modify**: `sw.js` — 缓存列表加入新 JS 文件并更新 `CACHE_NAME`。
- **Create**: `docs/stage4-agent-setup.md` — Supabase 建表、配置 DeepSeek / GPT Secrets、部署函数与排查指南。

---

### Task 1: 纯逻辑模块与单元测试（TDD）

**Files:**
- Create: `tests/stage4-agent.test.mjs`
- Create: `js/utils/stage4-agent-logic.js`

- [ ] **Step 1: 编写失败的单元测试 `tests/stage4-agent.test.mjs`**
  覆盖：
  1. `QUICK_PROMPTS` 包含 6 条推荐指令且 `mode` 仅限 `'send' | 'prefill'`；
  2. `deriveAgentBaseUrl` 正确从 `two-city-api` 推导出 `two-city-agent`，并优先采用显式配置；
  3. `buildClientContext` 裁剪 `milestones`/`tickets`/`nextMeet`/`weather`，绝不透出胶囊正文；
  4. `createSseParser` 正确处理跨 chunk 拆分、多事件粘包与 `status`/`delta`/`action`/`done`/`error` 事件；
  5. `normalizeActionCard` 与 `validateEditableActionPayload` 校验 `add_wish`、`update_mood`、`send_signal`、`create_capsule` 4 类卡片字段及 `datetime-local` 转换；
  6. `formatQuotaBadge` 正常额度、低额度（≤10）预警、满额耗尽及 token 缩写（如 `1.2k`）。

- [ ] **Step 2: 运行测试确认失败**
  Run: `node --test tests/stage4-agent.test.mjs`
  Expected: FAIL (`Cannot find module '../js/utils/stage4-agent-logic.js'`)

- [ ] **Step 3: 实现 `js/utils/stage4-agent-logic.js`**
  实现所有导出函数与常量，保持零 DOM 依赖。

- [ ] **Step 4: 运行测试确认全绿**
  Run: `node --test tests/*.test.mjs`
  Expected: ALL PASS

- [ ] **Step 5: 提交**
  `git add js/utils/stage4-agent-logic.js tests/stage4-agent.test.mjs && git commit -m "feat: add stage 4 AI assistant pure logic and unit tests"`

---

### Task 2: 数据库 Schema 扩展与 `two-city-agent` Edge Function

**Files:**
- Modify: `supabase/schema.sql`
- Create: `supabase/functions/two-city-agent/index.ts`

- [ ] **Step 1: 在 `supabase/schema.sql` 追加 `public.ai_chat_messages` 建表、索引、RLS 与权限**
  字段包含 `id`、`partner_id`、`role`、`content`、`actions`、`model`、`prompt_tokens`、`completion_tokens`、`archived`、`created_at`。

- [ ] **Step 2: 创建 `supabase/functions/two-city-agent/index.ts`**
  完整实现：
  - CORS 白名单与 `OPTIONS` 预检（与 `two-city-api` 一致）；
  - HMAC-SHA256 `verifyToken`（复用 `TOKEN_SECRET` / `COUPLE_SECRET`）；
  - LLM 配置读取（默认 `LLM_BASE_URL=https://api.deepseek.com/v1`，`LLM_MODEL=deepseek-chat`，`AGENT_DAILY_LIMIT=80`，`AGENT_MINUTE_LIMIT=10`）；
  - `computeQuota(partner)` 按 `Asia/Shanghai` 自然日统计 `dailyUsed`、`dailyLimit`、`remainingToday`、`totalTokensToday`、`resetAt` 及最近 60 秒频次；
  - `GET /health`、`GET /history`、`DELETE /history`（软归档 `archived = true`）、`POST /history/action-status`、`POST /chat`（SSE）；
  - 安全 Context Builder + 2 个只读工具（`get_two_city_overview`、`query_memories`，严禁透出未解锁胶囊正文/暗号）+ 4 个提案工具（`propose_add_wish`、`propose_update_mood`、`propose_send_signal`、`propose_create_capsule`）；
  - 最多 3 轮 Agent Loop，支持 OpenAI/DeepSeek 标准流式 `delta.content`、`delta.tool_calls` 与 `usage` 采集；
  - 上游错误分类映射（401 / 402 / 429 / 超时）并安全写入 `ai_chat_messages`。

- [ ] **Step 3: 校验语法与现有测试**
  Run: `node --test tests/*.test.mjs`

- [ ] **Step 4: 提交**
  `git add supabase/schema.sql supabase/functions/two-city-agent/index.ts && git commit -m "feat: add two-city-agent Supabase Edge Function and chat quota schema"`

---

### Task 3: 扩展 `data/cloud-config.js` 与 `js/cloud.js`

**Files:**
- Modify: `data/cloud-config.js`
- Modify: `js/cloud.js`
- Modify: `tests/stage4-agent.test.mjs`

- [ ] **Step 1: 更新 `data/cloud-config.js`**
  添加 `agentBaseUrl: 'https://uumegiamqvikmvbmmujd.supabase.co/functions/v1/two-city-agent'`。

- [ ] **Step 2: 扩展 `js/cloud.js`**
  新增方法：
  - `getAgentBaseUrl()`（复用 `deriveAgentBaseUrl`）
  - `isAgentConfigured()`
  - `fetchAgentHealth()`
  - `fetchAgentHistory()`
  - `clearAgentHistory()`
  - `updateAgentActionStatus(payload)`
  - `streamAgentChat({ message, clientContext, onEvent, signal })`（使用 `fetch` + `ReadableStream` + `createSseParser`，遇非 2xx JSON 错误抛出带 `code` 和 `quota` 的错误对象）

- [ ] **Step 3: 运行测试确认通过**
  Run: `node --test tests/*.test.mjs`

- [ ] **Step 4: 提交**
  `git add data/cloud-config.js js/cloud.js && git commit -m "feat: extend CloudBridge with two-city-agent SSE and history methods"`

---

### Task 4: 前端悬浮入口、抽屉结构与双主题样式

**Files:**
- Modify: `index.html`
- Modify: `assets/css/main.css`

- [ ] **Step 1: 更新 `index.html`**
  在 `#vinylWidget` 上方添加 `#assistantWidget`（鎏金「小邮差」悬浮按钮），以及 `#assistantDrawer`（玻璃拟态聊天抽屉：顶栏含身份角标/额度条/新对话/关闭按钮、未认领兜底面板、消息滚动区、快捷指令胶囊栏、底部输入框与发送/停止按钮）。

- [ ] **Step 2: 更新 `assets/css/main.css`**
  添加 `.assistant-fab`、`.assistant-drawer`、`.assistant-msg-user`、`.assistant-msg-ai`、`.assistant-action-card`、`.assistant-chip`、`.assistant-quota-pill`、`.assistant-cursor` 及暗夜星轨 / 暖纸明调双主题适配。

- [ ] **Step 3: 提交**
  `git add index.html assets/css/main.css && git commit -m "feat: add AI assistant floating button, drawer layout, and dual-theme styles"`

---

### Task 5: 实现 `js/modules/assistant.js` 并集成到 `app.js` 和 `sw.js`

**Files:**
- Create: `js/modules/assistant.js`
- Modify: `js/app.js`
- Modify: `sw.js`

- [ ] **Step 1: 创建 `js/modules/assistant.js`**
  实现：
  - 开关抽屉、`Esc` 关闭、自动聚焦；
  - 监听 `cloud.onStatusChange`，切换认领身份时自动切换私有会话、拉取对应历史与额度；
  - 6 条快捷指令点击行为（`send` 直接发，`prefill` 填入并聚焦）；
  - 流式发送（带 `AbortController` 停止按钮、实时 `status` 提示、安全转义后的轻量 Markdown 渲染、错误重试）；
  - 4 类可编辑动作卡片（`add_wish`、`update_mood`、`send_signal`、`create_capsule`）：输入框直接可改、点确认走现有 `store.update` + `cloud.push*`（含 Bark 与撒花/Toast 反馈），随后调用 `cloud.updateAgentActionStatus` 持久化 `confirmed` / `dismissed`；
  - 「开启新对话」清空视图并刷新额度条。

- [ ] **Step 2: 更新 `js/app.js` 与 `sw.js`**
  - `js/app.js` 初始化 `assistant = initAssistantModule(store, cloud, { requireIdentity: signals.requireIdentity })`，接入 `Esc` 键关闭；
  - `sw.js` 将 `./js/utils/stage4-agent-logic.js` 与 `./js/modules/assistant.js` 加入 `CORE_ASSETS`，升级 `CACHE_NAME`。

- [ ] **Step 3: 运行测试确认通过**
  Run: `node --test tests/*.test.mjs`

- [ ] **Step 4: 提交**
  `git add js/modules/assistant.js js/app.js sw.js && git commit -m "feat: implement Two-City Postman AI assistant module with editable action cards"`

---

### Task 6: 部署与模型切换文档

**Files:**
- Create: `docs/stage4-agent-setup.md`

- [ ] **Step 1: 编写 `docs/stage4-agent-setup.md`**
  覆盖：
  1. 在 Supabase SQL Editor 执行新增建表 SQL；
  2. 设置 Secrets（默认 DeepSeek 一键命令 + 切换 OpenAI GPT / 中转站命令 + 调整每日/每分钟额度）；
  3. 部署命令 `supabase functions deploy two-city-agent --no-verify-jwt`；
  4. `GET /health` 健康检查验证；
  5. 常见问题排查（401、402 余额不足、CORS、iPhone 缓存刷新）。

- [ ] **Step 2: 提交**
  `git add docs/stage4-agent-setup.md && git commit -m "docs: add stage 4 AI assistant deployment and model switching guide"`

---

### Task 7: 全量验证与回归测试

- [ ] **Step 1: 运行全部单元测试**
  Run: `node --test tests/*.test.mjs`
  Expected: 所有测试 100% PASS。

- [ ] **Step 2: 检查 Edge Function 代码语法与结构完整性**
  验证 `supabase/functions/two-city-agent/index.ts` 无语法错误、`index.html` 与 `assistant.js` DOM ID 完全一致。

- [ ] **Step 3: 检查 `git status` 与提交记录**
  确保工作区干净，所有更改已规范提交。
