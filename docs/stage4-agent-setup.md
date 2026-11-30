# 第四阶段部署指南：上线「双城小邮差」AI 助手（默认 DeepSeek / 兼容 OpenAI GPT）

本指南承接 [docs/stage3-cloud-setup.md](./stage3-cloud-setup.md)，只需 **3 步（约 3 分钟）** 即可让线上「双城约会纪念册」具备私密 AI 助手、可编辑代办卡片与每日额度管理能力。

---

## 第一步：在 Supabase 建私密对话表（`ai_chat_messages`）

打开你的 Supabase Dashboard → **SQL Editor**，粘贴运行以下 SQL（与 [supabase/schema.sql](../supabase/schema.sql) 末尾保持一致，可安全重复执行）：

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

---

## 第二步：配置大模型 Secrets 与额度（支持 DeepSeek / GPT 一键切换）

在项目根目录执行以下命令（仅存储在 Supabase 云端，不会暴露到 GitHub Pages 前端）：

### 方式 A：默认使用 DeepSeek（推荐，性价比高）

```bash
supabase secrets set \
  LLM_BASE_URL="https://api.deepseek.com/v1" \
  LLM_API_KEY="你的_DEEPSEEK_API_KEY" \
  LLM_MODEL="deepseek-chat" \
  AGENT_DAILY_LIMIT="80" \
  AGENT_MINUTE_LIMIT="10"
```

### 方式 B：一键切换到 OpenAI GPT（或任意 OpenAI 兼容中转站）

随时重新运行一次 `supabase secrets set` 即可热切换，无需改动任何前后端代码：

```bash
# OpenAI 官方
supabase secrets set \
  LLM_BASE_URL="https://api.openai.com/v1" \
  LLM_API_KEY="你的_OPENAI_API_KEY" \
  LLM_MODEL="gpt-4o-mini"

# 若使用国内中转站，只需把 LLM_BASE_URL 换成中转站的 /v1 地址即可
```

> 说明：`two-city-agent` 自动复用第三阶段已配置好的 `COUPLE_SECRET` 与 `TOKEN_SECRET`，无需重复设置口令。

---

## 第三步：部署 `two-city-agent` Edge Function 并验证

在项目根目录执行：

```bash
supabase functions deploy two-city-agent --no-verify-jwt
```

> 为什么带 `--no-verify-jwt`？因为前端采用项目内置的双人 `0808` HMAC-SHA256 Bearer Token 鉴权（与 `two-city-api` 保持一致），而非 Supabase Auth JWT；未认领身份的请求会在函数内直接返回 `401`。

### 验证健康状态

在浏览器或终端访问：

```bash
curl https://uumegiamqvikmvbmmujd.supabase.co/functions/v1/two-city-agent/health
```

看到如下返回即表示部署成功：

```json
{
  "ok": true,
  "service": "two-city-agent",
  "llmConfigured": true,
  "model": "deepseek-chat",
  "dailyLimit": 80,
  "minuteLimit": 10
}
```

---

## 常见问题排查

1. **打开页面看不到「小邮差」按钮**：因为 PWA Service Worker 缓存了旧版，刷新两次页面或在 iPhone 桌面图标里下拉刷新即可自动更新到 `stage4-agent-r1`。
2. **提示「尚未配置大模型 API Key」**：说明 `LLM_API_KEY` 未设置或为空，重新执行第二步即可（无需重新部署函数）。
3. **提示「大模型 API 账户余额不足」**：说明 DeepSeek / OpenAI 账户欠费或额度用尽，充值后立即可用，历史聊天记录不会被污染。
4. **想调大/调小每人每日额度**：直接修改 `AGENT_DAILY_LIMIT` 和 `AGENT_MINUTE_LIMIT` 两个 Secret，按北京时间每日零点自动重置。
