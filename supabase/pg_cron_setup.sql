-- ============================================================================
-- 双城日课 · Supabase 原生 pg_cron + pg_net 每 5 分钟准点调度安装脚本（零手填密钥版）
-- 自动在数据库内生成随机令牌存入加密 Vault，并在 routine_cron_auth 存入 SHA-256 哈希。
-- 可重复运行（完全幂等）。
-- ============================================================================

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

do $$
declare
  v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
  v_hash text := encode(sha256(convert_to(v_token, 'UTF8')), 'hex');
begin
  delete from vault.secrets where name in ('two_city_routine_url', 'two_city_api_url', 'two_city_cron_secret');
  perform vault.create_secret(
    'https://uumegiamqvikmvbmmujd.supabase.co/functions/v1/two-city-routine',
    'two_city_routine_url',
    'Two-City Routine Edge Function base URL'
  );
  perform vault.create_secret(
    v_token,
    'two_city_cron_secret',
    'Auto-generated token for pg_cron -> /cron/tick'
  );

  insert into public.routine_cron_auth (id, token_hash, updated_at)
  values ('pg_cron', v_hash, now())
  on conflict (id) do update
    set token_hash = excluded.token_hash,
        updated_at = now();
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
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'two_city_routine_url' limit 1) || '/cron/tick',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Cron-Secret', (select decrypted_secret from vault.decrypted_secrets where name = 'two_city_cron_secret' limit 1)
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 10000
  ) as request_id;
  $$
);

-- 验证任务已注册并处于 active 状态
select jobid, jobname, schedule, active from cron.job where jobname = 'two-city-routine-tick';
