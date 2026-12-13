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

-- 2. 双向同步研途心愿清单（含 M5.5 带图打卡与完成感想）
create table if not exists public.wishes_sync (
  id text primary key,
  text text not null,
  done boolean not null default false,
  pinned boolean not null default false,
  author text not null default 'both',
  created_at text not null default '',
  done_at text,
  tags jsonb not null default '[]'::jsonb,
  photo_id text,
  photo_path text,
  memory_note text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.wishes_sync
  add column if not exists photo_id text,
  add column if not exists photo_path text,
  add column if not exists memory_note text not null default '';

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

-- 6. 双城共享配置（下一次见面日 + 双方生日 + M5.3 自定义快捷暗号 + M5.5 双人档案）
create table if not exists public.couple_settings (
  id text primary key default 'default',
  next_meet_date text not null default '2026-12-25',
  next_meet_city text not null default '淄博 / 待定',
  next_meet_note text not null default '冬日约会计划中',
  beijing_birthday text not null default '07-31',
  lyg_birthday text not null default '04-09',
  custom_presets jsonb,
  profiles jsonb,
  updated_by text,
  updated_at timestamptz not null default now()
);

alter table public.couple_settings
  add column if not exists custom_presets jsonb,
  add column if not exists profiles jsonb;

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
revoke all on table public.shortcut_tokens from anon, authenticated;
grant all on table public.shortcut_tokens to service_role;

-- =====================================================================
-- 12. M5.5 双城车票足迹云端表
-- =====================================================================
create table if not exists public.couple_tickets (
  id text primary key,
  date text not null default '待定',
  code text not null default 'MEM',
  train_no text not null default '',
  seat text not null default '',
  gate text not null default '',
  ticket_theme text not null default '',
  route text not null default '北京 → 连云港',
  from_city text not null default '北京',
  to_city text not null default '',
  coords jsonb,
  distance_km integer not null default 0,
  subtitle text not null default '双城重逢',
  "desc" text not null default '',
  status text not null default '待出票' check (status in ('已检票', '待出票')),
  tags jsonb not null default '[]'::jsonb,
  sort_order integer not null default 100,
  updated_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.couple_tickets enable row level security;
revoke all on table public.couple_tickets from anon, authenticated;
grant all on table public.couple_tickets to service_role;

insert into public.couple_tickets (id, date, code, route, from_city, to_city, coords, distance_km, subtitle, "desc", status, tags, sort_order)
values
  ('t1', '2026.08.08 – 08.09', 'ZZG', '北京 / 连云港 → 枣庄', '北京', '枣庄', '[117.3237,34.8105]'::jsonb, 620, '初遇 · 去了小猪家那边', '第一次奔赴，夏末的风吹过枣庄，小狗和小猪所有的故事从这一张车票开始。', '已检票', '["初遇","枣庄"]'::jsonb, 1),
  ('t2', '2026.09', 'TNA', '双城专列 → 济南', '北京', '济南', '[117.1201,36.6512]'::jsonb, 410, '泉城重逢', '初秋的济南，在泉水与老街巷里慢慢走，把想念折进晚风里。', '已检票', '["重逢","济南"]'::jsonb, 2),
  ('t3', '2026.10', 'LYG', '北京 → 连云港', '北京', '连云港', '[119.2216,34.5967]'::jsonb, 745, '奔赴山海', '来到小猪读书的城市，吹了她日常吹过的海风，走了她每天走过的路。', '已检票', '["山海","连云港"]'::jsonb, 3),
  ('t4', '2026.11.01', 'XUZ', '京沪 / 徐连 → 徐州', '北京', '徐州', '[117.2841,34.2058]'::jsonb, 690, '彭城交汇', '在京沪与徐连的交汇点重逢，看晚秋日落，吃热气腾腾的烟火味道。', '已检票', '["交汇","徐州"]'::jsonb, 4),
  ('t5', '2026.12', 'TBD', '双城 → 下一站', '北京', '淄博', '[118.0549,36.8135]'::jsonb, 470, '冬日筹备中', '也许是淄博的琉璃夜色，或是任何有你的地方——只要目的地写着你的名字。', '待出票', '["计划中","冬日"]'::jsonb, 5)
on conflict (id) do nothing;

-- =====================================================================
-- 13. M5.5 纪念日大事记云端表
-- =====================================================================
create table if not exists public.couple_milestones (
  id text primary key,
  date text not null default '',
  city text not null default '双城',
  title text not null,
  note text not null default '',
  tags jsonb not null default '[]'::jsonb,
  sort_order integer not null default 100,
  created_by text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.couple_milestones enable row level security;
revoke all on table public.couple_milestones from anon, authenticated;
grant all on table public.couple_milestones to service_role;

insert into public.couple_milestones (id, date, city, title, note, tags, sort_order)
values
  ('m1', '2026.08.08', '枣庄', '夏末初遇', '小狗和小猪第一次在枣庄相聚，双城故事从这一天正式写下第一行。', '["初遇","纪念日"]'::jsonb, 1),
  ('m2', '2026.09', '济南', '泉城重逢', '初秋在泉水与老街巷里慢慢散步，把攒了整月的想念折进晚风里。', '["重逢","济南"]'::jsonb, 2),
  ('m3', '2026.10', '连云港', '奔赴山海', '许金阳来到渐姝君读书的城市，吹了她日常吹过的海风，走了她走过的路。', '["海风","连云港"]'::jsonb, 3),
  ('m4', '2026.11.01', '徐州', '彭城交汇', '在京沪线与徐连线的交汇点重逢，看晚秋日落，吃热气腾腾的烟火味道。', '["晚秋","徐州"]'::jsonb, 4)
on conflict (id) do nothing;

-- =====================================================================
-- 14. M5.5 每日一问 · 双人盲答表（双方答完前由服务端严格脱敏）
-- =====================================================================
create table if not exists public.daily_qa_entries (
  date_key text primary key,
  question_id text not null,
  question_text text not null,
  category text not null default '日常',
  beijing_answer text,
  beijing_answered_at timestamptz,
  lyg_answer text,
  lyg_answered_at timestamptz,
  unlocked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.daily_qa_entries enable row level security;
revoke all on table public.daily_qa_entries from anon, authenticated;
grant all on table public.daily_qa_entries to service_role;

-- =====================================================================
-- 15. M5.5 小狗 & 小猪心愿任务与积分兑换券小卖部
-- =====================================================================
create table if not exists public.couple_tasks (
  id text primary key,
  title text not null,
  points integer not null default 10 check (points between 1 and 200),
  assigned_to text not null check (assigned_to in ('beijing', 'lyg')),
  created_by text not null check (created_by in ('beijing', 'lyg')),
  status text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  note text not null default '',
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_couple_tasks_status_created
  on public.couple_tasks (status, created_at desc);

alter table public.couple_tasks enable row level security;
revoke all on table public.couple_tasks from anon, authenticated;
grant all on table public.couple_tasks to service_role;

create table if not exists public.couple_coupons (
  id text primary key,
  title text not null,
  icon text not null default '🎟️',
  desc_text text not null default '',
  cost integer not null default 30 check (cost between 1 and 500),
  for_partner text not null default 'both' check (for_partner in ('both', 'beijing', 'lyg')),
  created_by text not null default 'both',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.couple_coupons enable row level security;
revoke all on table public.couple_coupons from anon, authenticated;
grant all on table public.couple_coupons to service_role;

insert into public.couple_coupons (id, title, icon, desc_text, cost, for_partner, created_by, active)
values
  ('cpn_massage', '见面捏肩按摩 20 分钟券', '💆', '科研搬砖辛苦啦，下次见面专属肩颈放松服务，不准偷工减料', 30, 'both', 'both', true),
  ('cpn_feast', '指定下顿见面大餐券', '🍜', '火锅、烤肉、海鲜还是烧烤，这一顿由持券人全权拍板！', 50, 'both', 'both', true),
  ('cpn_forgive', '无条件和好一次券', '🕊️', '有小别扭时亮出此券，立刻进入先抱抱再讲道理模式', 80, 'both', 'both', true),
  ('cpn_photo', '专属胶片跟拍半天券', '📸', '全程当专职摄影师，耐心找角度拍满一卷出片照', 40, 'both', 'both', true),
  ('cpn_voice', '睡前连麦唱歌/讲故事券', '🎤', '哄睡专属频道，点播一首歌或听一段温柔晚安故事', 25, 'both', 'both', true),
  ('cpn_milktea', '远程点一杯奶茶外卖券', '🧋', '跨城投喂！立刻给对方点一杯自选甜度和加料的快乐水', 35, 'both', 'both', true)
on conflict (id) do nothing;

create table if not exists public.couple_redemptions (
  id text primary key,
  coupon_id text not null,
  coupon_title text not null,
  coupon_icon text not null default '🎟️',
  cost integer not null default 0 check (cost >= 0),
  redeemed_by text not null check (redeemed_by in ('beijing', 'lyg')),
  for_partner text not null check (for_partner in ('beijing', 'lyg')),
  status text not null default 'pending' check (status in ('pending', 'used')),
  note text not null default '',
  created_at timestamptz not null default now(),
  used_at timestamptz
);

create index if not exists idx_couple_redemptions_created
  on public.couple_redemptions (created_at desc);

alter table public.couple_redemptions enable row level security;
revoke all on table public.couple_redemptions from anon, authenticated;
grant all on table public.couple_redemptions to service_role;

-- =====================================================================
-- 16. 双城日课 · 双人早晚安定时配置、实用自律打卡与纸条罐
-- =====================================================================
create table if not exists public.routine_schedules (
  partner_id text primary key check (partner_id in ('beijing', 'lyg')),
  morning_enabled boolean not null default true,
  morning_time text not null default '09:00',
  night_enabled boolean not null default true,
  night_time text not null default '23:15',
  include_weather boolean not null default true,
  include_checkin_summary boolean not null default false,
  night_silent boolean not null default false,
  pause_until text,
  updated_at timestamptz not null default now()
);

alter table public.routine_schedules enable row level security;
revoke all on table public.routine_schedules from anon, authenticated;
grant all on table public.routine_schedules to service_role;

insert into public.routine_schedules (partner_id, morning_enabled, morning_time, night_enabled, night_time, include_weather, include_checkin_summary, night_silent)
values
  ('beijing', true, '09:00', true, '23:15', true, true, false),
  ('lyg', true, '10:00', true, '00:00', true, false, false)
on conflict (partner_id) do nothing;

create table if not exists public.routine_tasks (
  id text primary key,
  partner_id text not null check (partner_id in ('beijing', 'lyg')),
  icon text not null default '✅',
  title text not null,
  sort_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.routine_tasks enable row level security;
revoke all on table public.routine_tasks from anon, authenticated;
grant all on table public.routine_tasks to service_role;

insert into public.routine_tasks (id, partner_id, icon, title, sort_order, active)
values
  ('rt_bj_breakfast', 'beijing', '🥐', '按时吃早饭', 1, true),
  ('rt_bj_water', 'beijing', '💧', '喝够温水', 2, true),
  ('rt_bj_study', 'beijing', '📚', '完成今日科研/学习任务', 3, true),
  ('rt_bj_walk', 'beijing', '🏃', '离开工位活动/散步', 4, true),
  ('rt_bj_sleep', 'beijing', '🌙', '不熬夜按时睡觉', 5, true),
  ('rt_lyg_breakfast', 'lyg', '🥐', '按时吃早饭', 1, true),
  ('rt_lyg_water', 'lyg', '💧', '喝够温水', 2, true),
  ('rt_lyg_study', 'lyg', '📚', '完成今日学习/课题任务', 3, true),
  ('rt_lyg_walk', 'lyg', '🏃', '出去活动/散散步', 4, true),
  ('rt_lyg_sleep', 'lyg', '🌙', '不熬夜按时睡觉', 5, true)
on conflict (id) do nothing;

create table if not exists public.routine_logs (
  id text primary key,
  routine_date text not null,
  partner_id text not null check (partner_id in ('beijing', 'lyg')),
  completed_map jsonb not null default '{}'::jsonb,
  daily_focus text not null default '',
  updated_at timestamptz not null default now()
);

create index if not exists idx_routine_logs_date
  on public.routine_logs (routine_date desc);

alter table public.routine_logs enable row level security;
revoke all on table public.routine_logs from anon, authenticated;
grant all on table public.routine_logs to service_role;

create table if not exists public.greeting_notes (
  id text primary key,
  from_partner text not null check (from_partner in ('beijing', 'lyg')),
  to_partner text not null check (to_partner in ('beijing', 'lyg')),
  slot text not null check (slot in ('morning', 'night')),
  content text not null,
  target_date text,
  sent_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_greeting_notes_pending
  on public.greeting_notes (to_partner, slot, sent_at);

alter table public.greeting_notes enable row level security;
revoke all on table public.greeting_notes from anon, authenticated;
grant all on table public.greeting_notes to service_role;

-- pg_cron 专属内部鉴权哈希表（明文令牌仅存加密 Vault，此处仅存 SHA-256 哈希且锁定仅 service_role 可读）
create table if not exists public.routine_cron_auth (
  id text primary key,
  token_hash text not null,
  updated_at timestamptz not null default now()
);

alter table public.routine_cron_auth enable row level security;
revoke all on table public.routine_cron_auth from anon, authenticated;
grant all on table public.routine_cron_auth to service_role;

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
