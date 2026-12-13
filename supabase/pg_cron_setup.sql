-- ============================================================================
-- 双城日课 · Supabase 原生 pg_cron + pg_net 每 5 分钟准点调度安装脚本
-- 使用前请先在 Supabase Dashboard -> Database -> Extensions 启用:
--   1) pg_cron
--   2) pg_net
-- 然后把下方 <你的CRON_SECRET> 替换为真实值（与第 6 步配置的 CRON_SECRET 一致），在 SQL Editor 运行一次即可。
-- ============================================================================

create extension if not exists pg_cron with schema extensions;
create extension if not exists pg_net with schema extensions;

-- 将 Project URL 与 CRON_SECRET 安全存入 Supabase Vault（重复运行会自动先清旧值）
do $$
begin
  delete from vault.secrets where name in ('two_city_api_url', 'two_city_cron_secret');
  perform vault.create_secret(
    'https://uumegiamqvikmvbmmujd.supabase.co/functions/v1/two-city-api',
    'two_city_api_url',
    'Two-City Memories Edge Function base URL'
  );
  perform vault.create_secret(
    '<你的CRON_SECRET>',
    'two_city_cron_secret',
    'Shared X-Cron-Secret matching Supabase Edge Function secret'
  );
end $$;

-- 清理同名旧定时任务（保证脚本幂等）
select cron.unschedule(jobid)
from cron.job
where jobname = 'two-city-routine-tick';

-- 每 5 分钟触发一次 /cron/tick（内部自动按北京时间 04:00 逻辑日、双方各自时间窗、去重日志精准推送）
select cron.schedule(
  'two-city-routine-tick',
  '*/5 * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'two_city_api_url' limit 1) || '/cron/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'two_city_cron_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  );
  $$
);

-- 查看已注册任务（验证输出中出现 two-city-routine-tick 即生效）
select jobid, jobname, schedule, active from cron.job where jobname = 'two-city-routine-tick';
