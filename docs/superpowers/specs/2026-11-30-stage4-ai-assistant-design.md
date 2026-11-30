# 双城约会纪念册 · 第四阶段（双城小邮差 AI 助手 / Agent）设计规范

- **日期**：2026-11-30
- **前置基线**：第三阶段云端同步与 Bark 推送完整版（`a08ec43`）
- **核心架构**：方案 A —— 独立 Supabase Edge Function（`two-city-agent`）+ Postgres 私密对话与额度表 + OpenAI 兼容协议（**默认 DeepSeek `deepseek-chat`，通过 Secrets 一键无缝切换 OpenAI GPT / 中转站**）+ 前端悬浮聊天抽屉与**可编辑动作确认卡片**

---

## 1. 产品定位与核心原则

### 1.1 角色定位：「双城小邮差」
- **人设风格**：温柔默契型——熟悉北京（许金阳·小狗）与连云港（渐姝君·小猪）自 `2026.08.08` 起的双城故事，语气温暖克制、不油腻，既能陪聊、润色来信、规划异地约会行程，也能通过工具调用（Function Calling）切实帮两人记心愿、换心情、发悄悄话、起草火漆时光胶囊。
- **各自私密对话**：严格按认领身份（`beijing` / `lyg`）隔离聊天记录，双方互不可见彼此与 AI 的历史对话，确保准备惊喜、起草时光胶囊、润色情书时零剧透。

### 1.2 三条安全与隐私红线
1. **API Key 永不落前端**：`LLM_API_KEY` 仅存于 Supabase Secrets，GitHub Pages 静态仓库零暴露。
2. **身份强鉴权 + 双重额度保护**：所有 Agent 读写接口均复用现有 `TOKEN_SECRET` 校验 HMAC-SHA256 Bearer Token；未认领访客不可调用模型接口；服务端内置每分钟频率限制与每日额度配额，并在前端清晰展示今日剩余额度与 token 消耗。
3. **时光胶囊严格防剧透**：无论注入 System Context 还是执行只读查询工具，服务端均强制过滤 `unlock_at > now()` 的未到期时光胶囊，**绝不向模型暴露未解锁正文**，防止通过对话套话提前泄密。

---

## 2. 总体架构与模型兼容层

```mermaid
flowchart LR
    subgraph FE["前端 · GitHub Pages (静态 ESM)"]
        FAB["悬浮入口 · 双城小邮差\n(排在黑胶控件上方)"]
        Drawer["玻璃拟态聊天抽屉\njs/modules/assistant.js"]
        Card["可编辑动作确认卡片\n(改完点确认再落库)"]
        Bridge["CloudBridge\njs/cloud.js"]
        FAB --> Drawer
        Drawer --> Card
        Drawer --> Bridge
        Card --> Bridge
    end

    subgraph EF["后端 · Supabase Edge Functions (Deno)"]
        Agent["two-city-agent/index.ts\n1. HMAC 鉴权 & 配额校验\n2. 双源 Context 拼装\n3. Agent Loop (≤3 轮 Tools)\n4. SSE 流式输出 & 用量统计"]
        MainAPI["现有 two-city-api/index.ts\n心愿 / 心情 / 信号 / 胶囊 / Bark"]
    end

    subgraph LLM["OpenAI 兼容大模型网关"]
        Model["默认: DeepSeek (deepseek-chat)\n可切换: OpenAI GPT (gpt-4o-mini 等)"]
    end

    subgraph DB["Supabase Postgres (RLS)"]
        OldTables["现有 5 张业务表"]
        ChatTable["新增 ai_chat_messages\n(含 token 与动作状态)"]
    end

    Bridge -- "Bearer Token + SSE" --> Agent
    Bridge -- "确认卡片后复用现有写接口" --> MainAPI
    Agent -- "读写私密历史 / 查只读业务数据" --> DB
    Agent -- "OpenAI Chat Completions" --> Model
    MainAPI --> OldTables
```

### 2.1 模型可插拔配置（Supabase Secrets）
后端统一调用标准 OpenAI Chat Completions 接口（`POST ${LLM_BASE_URL}/chat/completions`，`stream: true`，`stream_options: { include_usage: true }`）：

| Secret 名称 | 默认值 | 说明 |
| :--- | :--- | :--- |
| `LLM_BASE_URL` | `https://api.deepseek.com/v1` | 模型接口根地址；切 GPT 时设为 `https://api.openai.com/v1` 或任意 OpenAI 兼容中转站 |
| `LLM_API_KEY` | *(必填)* | DeepSeek 或 OpenAI API Key |
| `LLM_MODEL` | `deepseek-chat` | 默认模型名；切 GPT 时设为 `gpt-4o-mini` / `gpt-4.1-mini` / `gpt-4o` 等 |
| `AGENT_DAILY_LIMIT` | `80` | 单人每日最大对话次数（按 `Asia/Shanghai` 自然日统计） |
| `AGENT_MINUTE_LIMIT` | `10` | 单人每分钟最大对话次数（防连点/异常刷请求） |
| `TOKEN_SECRET` | *(复用现有)* | 与 `two-city-api` 保持一致的 HMAC 签名密钥 |
| `COUPLE_SECRET` | *(复用现有)* | 兜底推导 `TOKEN_SECRET` 用，与现有逻辑完全一致 |

### 2.2 前端地址配置（`data/cloud-config.js`）
- `CLOUD_CONFIG` 新增可选字段 `agentBaseUrl`：
  - 若配置了 `agentBaseUrl`，直接使用；
  - 若未配置但存在 `apiBaseUrl`，`CloudBridge.getAgentBaseUrl()` 自动将末尾 `/two-city-api` 替换为 `/two-city-agent`，保证开箱即用。

---

## 3. 数据存储与 API 额度统计

### 3.1 新增数据表：`public.ai_chat_messages`（追加至 `supabase/schema.sql`）

```sql
create table if not exists public.ai_chat_messages (
  id text primary key,
  partner_id text not null check (partner_id in ('beijing', 'lyg')),
  role text not null check (role in ('user', 'assistant')),
  content text not null,
  actions jsonb not null default '[]'::jsonb,
  model text not null default '',
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  archived boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_ai_chat_partner_time
  on public.ai_chat_messages (partner_id, created_at desc);

alter table public.ai_chat_messages enable row level security;
grant all on table public.ai_chat_messages to service_role;
```

### 3.2 额度计算与展示策略
- **统计口径**：服务端基于 `ai_chat_messages` 表按 `partner_id` 与 `Asia/Shanghai` 当日零点聚合：
  - `dailyUsed`：当日 `role = 'user'` 的消息数
  - `dailyLimit`：读取 `AGENT_DAILY_LIMIT`（默认 `80`）
  - `remainingToday`：`Math.max(0, dailyLimit - dailyUsed)`
  - `totalTokensToday`：当日 `role = 'assistant'` 的 `prompt_tokens + completion_tokens` 之和
  - `model`：当前配置的 `LLM_MODEL`
  - `resetAt`：次日 `00:00`（`Asia/Shanghai`）
- **超限与余额不足处理**：
  - 触发每分钟限流 → 返回 `429`，文案：`小邮差喘口气中，请稍等几秒再发~`
  - 触发每日额度上限 → 返回 `429`，附带最新 `quota` 对象，文案：`今天和双城小邮差聊满 ${dailyLimit} 次啦，明天零点会自动恢复哦`
  - 上游模型 API 返回余额不足 / 额度耗尽（如 `402` 或上游 `429 insufficient_quota`）→ 后端映射为友好中文提示：`大模型 API 账单余额不足或触发上游限流，请联系管理员检查 DeepSeek / OpenAI 账户额度`
- **前端展示**：聊天抽屉顶部元信息条常驻显示：
  - 当前模型标签（如 `deepseek-chat`）
  - 今日剩余次数进度胶囊（如 `今日剩余 74/80 次`）及当日累计消耗 token（如 `· 12.4k tokens`），剩余 ≤ 10 次时胶囊转为琥珀预警色。

---

## 4. 后端 Agent 网关设计（`supabase/functions/two-city-agent/index.ts`）

### 4.1 路由清单

| 方法 | 路由 | 鉴权 | 功能 |
| :--- | :--- | :--- | :--- |
| `GET` | `/health` | 公开 | 返回 `{ ok, service: 'two-city-agent', llmConfigured, model, dailyLimit }`（不含 Key） |
| `GET` | `/history` | HMAC | 返回当前身份最近 40 条未归档（`archived = false`）对话及当前 `quota` 状态 |
| `DELETE` | `/history` | HMAC | 将当前身份的历史消息标记为 `archived = true`（「开启新对话」）；当日额度统计仍计入全部当日记录，防止反复清空绕过限流 |
| `POST` | `/chat` | HMAC | 接收 `{ message, clientContext }`，执行限流与 Agent Loop，通过 **SSE** 流式输出回复、动作卡片与最新 `quota` |
| `POST` | `/history/action-status` | HMAC | 接收 `{ messageId, actionId, status: 'confirmed' \| 'dismissed', finalPayload? }`，持久化卡片状态并校验归属当前 `partner_id` |

### 4.2 双源上下文拼装（Context Builder）
每次 `POST /chat` 组装轻量系统上下文：
1. **身份与时间**：当前对话者（`许金阳/小狗/北京` 或 `渐姝君/小猪/连云港`）、当前北京时间（精确到日期与时段）、相恋起始日 `2026-08-08` 与已相恋天数。
2. **前端传入的 `clientContext`**（严格做字段白名单与长度截断防注入）：
   - `nextMeet`：下次见面日期、城市、备注
   - `weather`：北京与连云港当前气温与天气描述（读取前端 `sessionStorage` 缓存）
   - `milestones`：最近 12 条大事记（日期、城市、标题、简短备注）
   - `tickets`：最近 12 张车票（日期、路线、副标题、状态）
3. **服务端直读 Postgres 摘要**（按需或通过只读工具拉取）：
   - 双方当前心情（`couple_moods`）
   - 最近 10 条心跳墙信号（`love_signals`）
   - 全部心愿清单（`wishes_sync`）
   - 双城长信摘要（`dual_letters`）
   - **仅已解锁**时光胶囊标题与时间（`capsule_letters` 中 `unlock_at <= now()` 的记录；未到期胶囊仅统计“还有 N 封未解锁胶囊”，**严禁注入 `body` 或 `teaser_hint`**）

### 4.3 Tool Calling 清单与 Agent Loop（最多 3 轮）

1. **只读查询工具（后端自动执行，向前端推送 `status` 事件提示）**
   - `get_two_city_overview()`：返回双方今日心情、最近互动信号、两地实时天气、下次见面倒计时、已相恋天数。
   - `query_memories(category, keyword?)`：`category` 支持 `'wishes' | 'milestones' | 'tickets' | 'letters' | 'unlocked_capsules' | 'all'`，按关键词检索双城数据（强制排除未解锁胶囊正文）。
2. **代办提案工具（后端校验归一化后封装为 `action` 卡片返回前端，不直接写库）**
   - `propose_add_wish({ text, pinned?, tags? })`
   - `propose_update_mood({ icon, label, note? })`
   - `propose_send_signal({ note, label?, icon? })`
   - `propose_create_capsule({ title, sealStyle?, teaserHint?, unlockAt, body })`

当 LLM 触发提案工具时，工具返回结果明确告知模型：“已生成可编辑确认卡片展示给用户，请在回复中简短温柔地提醒用户可以在卡片里直接修改并点确认”。

### 4.4 SSE 事件协议（`Content-Type: text/event-stream; charset=utf-8`）
- `event: status` → `{"text":"正在翻阅你们的双城心愿与足迹..."}`
- `event: delta` → `{"content":"..."}`
- `event: action` → `{"id":"act_xxx","type":"add_wish","title":"新增一条双城心愿","status":"pending","payload":{...}}`
- `event: done` → `{"messageId":"msg_xxx","model":"deepseek-chat","quota":{...}}`
- `event: error` → `{"message":"...","code":"RATE_LIMIT | DAILY_QUOTA | UPSTREAM_QUOTA | LLM_ERROR","quota":{...}}`

---

## 5. 前端交互设计

### 5.1 悬浮入口与玻璃拟态聊天抽屉
- **入口位置**：固定在黑胶唱片控件正上方（`fixed bottom-[8.5rem] md:bottom-[5.25rem] right-4 z-[62]`），鎏金流光圆角徽章按钮（`✉️ 小邮差` / 圆形图标），不遮挡移动端底部导航栏和黑胶面板。
- **桌面端 / 移动端自适应抽屉**：
  - 桌面端：右下角 `420px × min(640px, 78vh)` 悬浮玻璃面板；
  - 移动端：底部全宽圆角抽屉（`max-h-[85vh]`），适配安全区与键盘弹起；
  - 支持按 `Esc` 或点击关闭按钮收起。
- **顶栏信息区**：
  - 标题：`✉️ 双城小邮差` + 身份私密角标（`🐶 小狗私密会话` / `🐷 小猪私密会话`）
  - 额度状态条：`deepseek-chat · 今日剩余 78/80 次 · 1.2k tokens`
  - 操作按钮：「新对话」（清空当前会话视图，带二次确认）与「关闭」。
- **未认领身份兜底**：未认领时展示小邮差欢迎卡片 + 按钮「🔑 认领小狗 / 小猪身份开始对话」，点击直接复用现有 `signals.requireIdentity` 弹窗，认领完成后自动拉取个人历史记录与额度。

### 5.2 推荐快捷指令文案（开箱内置）
在空对话欢迎页与输入框上方横向可滚动胶囊条中提供 **6 条精选快捷指令**，点击后按类型执行（`send` 直接发送，`prefill` 预填到输入框并聚焦让用户补一句）：

| 胶囊文案 | 模式 | 预设提问 / 预填文本 | 触发的典型能力 |
| :--- | :--- | :--- | :--- |
| `🗓️ 规划下次见面` | 直接发送 | `看看我们下次见面的时间和城市，结合两地天气帮我规划一份 2 天轻松不赶路的约会行程吧～` | 自动查 `nextMeet` + 天气 + 行程规划 |
| `⭐ 帮我记一条心愿` | 预填聚焦 | `帮我记一条新的双城心愿：` | 生成可编辑「新增心愿」卡片 |
| `💌 起草火漆时光胶囊` | 预填聚焦 | `帮我给TA写一封在下次见面时解锁的火漆时光胶囊，主题是：` | 生成可编辑「封存时光胶囊」卡片 |
| `💬 发一条温柔悄悄话` | 预填聚焦 | `帮我用温柔可爱的语气给TA发一条双城悄悄话，想说的是：` | 生成可编辑「发送悄悄话 + Bark」卡片 |
| `🌤️ 更新我的今日心情` | 预填聚焦 | `帮我更新一下我的今日心情贴纸，我现在的状态是：` | 生成可编辑「更新心情 + Bark」卡片 |
| `✍️ 润色双城长信` | 预填聚焦 | `帮我温柔润色一段写给TA的双城长信，保留我的真实口吻：` | 读取来信背景并润色文案 |

> 空对话状态还会动态展示一条贴合当前身份的欢迎语，例如对小狗显示：“嗨许金阳，北京今天还顺心吗？想查双城记忆、规划下次见面，还是偷偷给小猪准备一封时光胶囊，都可以直接告诉我 ✉️”。

### 5.3 可编辑动作确认卡片（Inline Editable Action Cards）
每张动作卡片位于对应 AI 回复气泡下方，采用精致的暗金描边表单卡片样式，包含 **「可直接编辑的字段」+「确认执行」+「忽略」** 按钮：

1. **新增心愿卡片（`add_wish`）**
   - 可编辑字段：心愿内容输入框（≤ 120 字）、标签输入（逗号分隔）、是否置顶勾选。
   - 点击「⭐ 确认添加」→ 乐观更新 `store.wishes` + 调用 `cloud.pushWishAdd`（自动推 Bark）+ 回写卡片状态为 `confirmed`（显示「✓ 已加入双城心愿单」并锁定输入框）。
2. **更新心情卡片（`update_mood`）**
   - 可编辑字段：表情 Emoji（≤ 8 字符）、心情标签（≤ 20 字）、一句短状态（≤ 40 字）。
   - 点击「✨ 确认更新心情」→ 乐观更新 `store.moods[partner]` + 调用 `cloud.pushMood`（自动推 Bark）+ 锁定为 `confirmed`。
3. **发送悄悄话卡片（`send_signal`）**
   - 可编辑字段：表情 Emoji（默认 `💬`，≤ 8 字符）、标题标签（默认「悄悄话」，≤ 20 字）、消息正文（≤ 80 字）；提交时固定 `presetId: 'custom'`。
   - 点击「💬 确认发给 TA（含推送）」→ 乐观写入 `store.signals` + 调用 `cloud.pushSignal`（自动推 Bark，遇到 10 秒冷却时友好提示不丢表单）+ 锁定为 `confirmed`。
4. **封存火漆时光胶囊卡片（`create_capsule`）**
   - 可编辑字段：信封标题（≤ 60 字）、火漆样式下拉（`08·08` / `🐶×🐷` / `🚄`）、拆封前暗号提示（≤ 80 字）、解锁时间（`datetime-local`，提交时转为标准 ISO 时间戳）、正文文本域（≤ 4000 字）。
   - 点击「🔥 确认火漆封存」→ 乐观写入 `store.capsules` + 调用 `cloud.pushCapsuleCreate`（自动推 Bark）+ 锁定为 `confirmed`。

---

## 6. 代码组织、边界与测试计划

### 6.1 模块拆分（保持单文件职责清晰）
- **新增后端**：
  - `supabase/functions/two-city-agent/index.ts`：Edge Function 入口、路由、HMAC 校验、额度聚合、Agent Loop、SSE 编码、工具执行。
- **数据库脚本更新**：
  - [supabase/schema.sql](file:///d:/git/two-city-memories/supabase/schema.sql)：追加 `ai_chat_messages` 表与索引及 RLS 授权。
- **新增前端模块**：
  - `js/utils/stage4-agent-logic.js`：纯逻辑模块（无 DOM 依赖）——包含快捷指令定义、`clientContext` 构建与裁剪、SSE 流解析器、4 类动作卡片字段校验与归一化、额度展示格式化、胶囊解锁安全过滤辅助函数。
  - `js/modules/assistant.js`：悬浮入口、抽屉状态、流式渲染、可编辑动作卡片 DOM 与执行闭环。
- **增量改造现有文件**：
  - [data/cloud-config.js](file:///d:/git/two-city-memories/data/cloud-config.js)：补充 `agentBaseUrl` 字段注释与配置。
  - [js/cloud.js](file:///d:/git/two-city-memories/js/cloud.js)：新增 `getAgentBaseUrl()`、`fetchAgentHistory()`、`clearAgentHistory()`、`updateAgentActionStatus()`、`streamAgentChat()`。
  - [js/app.js](file:///d:/git/two-city-memories/js/app.js)：初始化 `assistant` 模块并接入 `Esc` 关闭钩子。
  - [index.html](file:///d:/git/two-city-memories/index.html) & [assets/css/main.css](file:///d:/git/two-city-memories/assets/css/main.css)：添加悬浮按钮、抽屉容器与卡片样式（兼容暗夜星轨 / 暖纸明调双主题）。
  - [sw.js](file:///d:/git/two-city-memories/sw.js)：`CORE_ASSETS` 加入两个新 JS 文件并升级 `CACHE_NAME`。
  - `docs/stage4-agent-setup.md`：部署指南（Supabase 建表 SQL + 设置 DeepSeek / GPT Secrets + 部署 `two-city-agent` 函数 + 切换模型示例）。

### 6.2 自动化测试（`tests/stage4-agent.test.mjs`）
沿用现有 `node --test` 零依赖测试体系，覆盖：
1. `buildClientContext` 正确提取 `nextMeet` / `weather` / `milestones` / `tickets` 并做长度裁剪，且绝不包含未解锁胶囊正文。
2. `parseSseChunk` 正确处理跨分片截断、多事件粘包、`delta` / `status` / `action` / `done` / `error` 解析。
3. `normalizeActionCard` 对 4 类动作卡片的字段长度、默认值、非法字段与可编辑提交值校验。
4. `formatQuotaBadge` 正常与低额度预警状态计算。
5. 回归运行既有全部测试（`tests/schema.test.mjs`、`tests/store.test.mjs`、`tests/stage2.test.mjs`、`tests/stage3.test.mjs`）。
