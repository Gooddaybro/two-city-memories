-- 双城约会纪念册 · 第三阶段 Supabase Postgres 建表脚本
-- 在 Supabase Dashboard -> SQL Editor 中整段粘贴运行即可。

-- 1. 今日心情状态贴纸
create table if not exists public.couple_moods (
  partner_id text primary key check (partner_id in ('beijing', 'lyg')),
  icon text not null default '✨',
  label text not null,
  note text not null default '',
  updated_at timestamptz not null default now()
);

-- 2. 双向同步研途心愿清单
create table if not exists public.wishes_sync (
  id text primary key,
  text text not null,
  done boolean not null default false,
  pinned boolean not null default false,
  author text not null default 'both',
  created_at text not null default '',
  done_at text,
  tags jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. 时光胶囊定时信箱（未到期正文由 Edge Function 服务端严格屏蔽）
create table if not exists public.capsule_letters (
  id text primary key,
  from_partner text not null check (from_partner in ('beijing', 'lyg')),
  to_partner text not null check (to_partner in ('beijing', 'lyg')),
  title text not null,
  seal_style text not null default '08·08',
  teaser_hint text not null default '',
  unlock_at timestamptz not null,
  body text not null,
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  receipt jsonb
);

-- 4. 双城信号心跳墙（戳一戳 + 一键回抱 + M5.2 打扰分级/附图/隐私盲盒/撤回 + M5.3 引用回复/多表情/已读）
create table if not exists public.love_signals (
  id text primary key,
  from_partner text not null check (from_partner in ('beijing', 'lyg')),
  preset_id text not null default 'miss',
  icon text not null default '🐾',
  label text not null default '突然想你',
  note text not null default '',
  hugged_back boolean not null default false,
  urgency text not null default 'normal' check (urgency in ('quiet', 'normal', 'urgent')),
  image_path text,
  is_spoiler boolean not null default false,
  reply_to_id text references public.love_signals(id) on delete set null,
  reply_preview jsonb,
  reactions jsonb not null default '[]'::jsonb,
  read_at timestamptz,
  deleted_at timestamptz,
  created_at timestamptz not null default now()
);

-- M5.2 & M5.3 存量表增量升级（可重复安全执行）
alter table public.love_signals
  add column if not exists urgency text not null default 'normal' check (urgency in ('quiet', 'normal', 'urgent')),
  add column if not exists image_path text,
  add column if not exists is_spoiler boolean not null default false,
  add column if not exists reply_to_id text references public.love_signals(id) on delete set null,
  add column if not exists reply_preview jsonb,
  add column if not exists reactions jsonb not null default '[]'::jsonb,
  add column if not exists read_at timestamptz,
  add column if not exists deleted_at timestamptz;

create index if not exists idx_love_signals_created_at
  on public.love_signals (created_at desc);

create index if not exists idx_love_signals_active_created_at
  on public.love_signals (created_at desc)
  where deleted_at is null;

-- 5. 双城长信同步（含贴纸盖章回执）
create table if not exists public.dual_letters (
  author_id text primary key check (author_id in ('beijing', 'lyg')),
  text text not null,
  updated_at text not null default '',
  receipt jsonb
);

-- 6. 双城共享配置（下一次见面日 + 双方生日 + M5.3 自定义快捷暗号）
create table if not exists public.couple_settings (
  id text primary key default 'default',
  next_meet_date text not null default '2026-12-25',
  next_meet_city text not null default '淄博 / 待定',
  next_meet_note text not null default '冬日约会计划中',
  beijing_birthday text not null default '07-31',
  lyg_birthday text not null default '04-09',
  custom_presets jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.couple_settings
  add column if not exists custom_presets jsonb;

-- 7. 纪念日定时推送去重日志（防止同一天重复推送）
create table if not exists public.reminder_logs (
  reminder_key text primary key,
  sent_date text not null,
  reminder_type text not null,
  target_partner text not null check (target_partner in ('beijing', 'lyg')),
  title text not null,
  sent_at timestamptz not null default now()
);

-- 8. 双城云端相册元数据（对应私有 Storage Bucket: couple-photos，由 Edge Function 签发 1 小时临时访问链接）
create table if not exists public.couple_photos (
  id text primary key,
  storage_path text not null unique,
  city text not null default '双城',
  photo_date text not null default '',
  title text not null,
  caption text not null default '',
  uploaded_by text not null check (uploaded_by in ('beijing', 'lyg')),
  created_at timestamptz not null default now()
);

-- 创建私密相册 Storage Bucket（private = false 表示非公开，外人无法直链访问；单文件上限 5MB）
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'couple-photos',
  'couple-photos',
  false,
  5242880,
  array['image/webp', 'image/jpeg', 'image/png']
)
on conflict (id) do nothing;

-- 全部启用 RLS 且不开放 anon 写权限（仅通过 Edge Function Service Role 访问）
alter table public.couple_moods enable row level security;
alter table public.wishes_sync enable row level security;
alter table public.capsule_letters enable row level security;
alter table public.love_signals enable row level security;
alter table public.dual_letters enable row level security;
alter table public.couple_settings enable row level security;
alter table public.reminder_logs enable row level security;
alter table public.couple_photos enable row level security;

grant usage on schema public to service_role;
grant all on table public.couple_moods, public.wishes_sync, public.capsule_letters, public.love_signals, public.dual_letters, public.couple_settings, public.reminder_logs, public.couple_photos to service_role;

-- 初始化默认心情、核心置顶心愿与共享配置
insert into public.couple_moods (partner_id, icon, label, note)
values
  ('beijing', '🔬', '实验室搬砖', '写完这组数据就来找小猪聊天'),
  ('lyg', '🌊', '看海吹风', '今天连云港的天很蓝，想小狗了')
on conflict (partner_id) do nothing;

insert into public.wishes_sync (id, text, done, pinned, author, created_at, tags)
values
  ('w0', '希望有一天能不在异地 并且我们越来越好', false, true, 'both', '2026-08-08', '["核心心愿","未来"]'::jsonb)
on conflict (id) do nothing;

insert into public.couple_settings (id, next_meet_date, next_meet_city, next_meet_note, beijing_birthday, lyg_birthday)
values
  ('default', '2026-12-25', '淄博 / 待定', '冬日约会计划中', '07-31', '04-09')
on conflict (id) do nothing;

-- =====================================================================
-- 9. 双城小邮差 AI 助手私密对话与每日额度统计表
-- =====================================================================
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

-- =====================================================================
-- 10. M5.3 轻量定时小纸条表（发件人未到期前私有可见，到点原子投递入 love_signals + Bark）
-- =====================================================================
create table if not exists public.scheduled_signals (
  id text primary key,
  from_partner text not null check (from_partner in ('beijing', 'lyg')),
  preset_id text not null default 'custom',
  icon text not null default '⏰',
  label text not null default '定时纸条',
  note text not null default '',
  urgency text not null default 'normal' check (urgency in ('quiet', 'normal', 'urgent')),
  image_path text,
  is_spoiler boolean not null default false,
  deliver_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending', 'sent', 'cancelled')),
  delivered_signal_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create index if not exists idx_scheduled_signals_due
  on public.scheduled_signals (deliver_at asc)
  where status = 'pending';

create index if not exists idx_scheduled_signals_partner
  on public.scheduled_signals (from_partner, deliver_at asc)
  where status = 'pending';

alter table public.scheduled_signals enable row level security;
grant all on table public.scheduled_signals to service_role;

-- =====================================================================
-- 11. M5.4 iPhone 快捷指令独立可吊销密钥表（仅存 SHA-256 哈希，永不落盘明文）
-- =====================================================================
create table if not exists public.shortcut_tokens (
  partner_id text primary key check (partner_id in ('beijing', 'lyg')),
  token_hash text not null,
  token_prefix text not null default '',
  created_at timestamptz not null default now(),
  last_used_at timestamptz
);

alter table public.shortcut_tokens enable row level security;
grant all on table public.shortcut_tokens to service_role;

-- 可选（如需 5 分钟级更精准投递，可在 Supabase 启用 pg_cron + pg_net 后执行）：
-- select cron.schedule(
--   'two-city-scheduled-signals',
--   '*/5 * * * *',
--   $$ select net.http_post(
--        url := 'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/two-city-api/cron/scheduled-signals',
--        headers := jsonb_build_object('Content-Type', 'application/json', 'X-Cron-Secret', '<YOUR_CRON_SECRET>'),
--        body := '{}'::jsonb
--      ); $$
-- );
