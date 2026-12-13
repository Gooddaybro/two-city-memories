// Supabase Edge Function: two-city-routine
// 第 09 章节「双城日课」独立云端网关与 pg_cron 定时调度引擎：
// - 复用 two-city-api 的双人 HMAC-SHA256 身份会话与项目级 Bark / Supabase Secrets
// - 每 5 分钟由 pg_cron 触发 /cron/tick：小狗(09:00/23:15) 与 小猪(10:00/00:00) 差异化早晚安 + 09:00 纪念日 + 到期时光胶囊播报
// - 提供双端实用自律打卡、早晚安定时可视化配置、纸条罐与一键试推接口

import {
  COUPLE_START_DATE,
  DEFAULT_SCHEDULES_DB,
  DEFAULT_TASKS_DB,
  buildDailyPushMessage,
  fetchCityWeatherSafe,
  getBeijingParts,
  getRoutineDateStr,
  isPausedOnDate,
  isTimeInTriggerWindow,
  normalizeHhmm,
  selectPendingGreetingNote,
  shiftYmd,
  type CityWeatherSnapshot,
  type DailySlot,
  type GreetingNoteRow,
  type PartnerId,
  type RoutineScheduleRow
} from './daily-engine.ts';

const ALLOWED_ORIGINS = new Set([
  'https://gooddaybro.github.io',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://127.0.0.1:3000',
  'http://localhost:3000'
]);

const SITE_URL = Deno.env.get('SITE_URL') || 'https://gooddaybro.github.io/two-city-memories/';
const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const COUPLE_SECRET = (Deno.env.get('COUPLE_SECRET') || '').trim();
const TOKEN_SECRET = (Deno.env.get('TOKEN_SECRET') || (COUPLE_SECRET ? `two-city-hmac-v2-${COUPLE_SECRET}` : '')).trim();
const CRON_SECRET = (Deno.env.get('CRON_SECRET') || '').trim();

const PARTNER_NAMES: Record<PartnerId, { name: string; nick: string; emoji: string }> = {
  beijing: { name: '许金阳', nick: '小狗', emoji: '🐶' },
  lyg: { name: '渐姝君', nick: '小猪', emoji: '🐷' }
};

const lastTestPushAt = new Map<string, number>();

function corsHeaders(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://gooddaybro.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function jsonResp(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bytesA = enc.encode(a);
  const bytesB = enc.encode(b);
  const maxLen = Math.max(bytesA.length, bytesB.length);
  let diff = bytesA.length ^ bytesB.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

async function sha256HexStr(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function hmacSign(payload: string, secret: string): Promise<string> {
  if (!secret) throw new Error('Server secret not configured');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(payload));
  return btoa(String.fromCharCode(...new Uint8Array(sig)))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function verifyToken(req: Request): Promise<PartnerId | null> {
  if (!TOKEN_SECRET) return null;
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = await hmacSign(body, TOKEN_SECRET);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(padded));
    if (parsed?.partner !== 'beijing' && parsed?.partner !== 'lyg') return null;
    const exp = Number(parsed?.exp || 0);
    if (exp && Date.now() > exp) return null;
    return parsed.partner;
  } catch {
    return null;
  }
}

async function dbFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('apikey', SERVICE_ROLE_KEY);
  headers.set('Authorization', `Bearer ${SERVICE_ROLE_KEY}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`DB ${resp.status}: ${txt}`);
  }
  const text = await resp.text();
  return text ? JSON.parse(text) : null;
}

async function verifyCronRequest(req: Request): Promise<{ ok: boolean; status?: number; error?: string }> {
  const headerSecret =
    req.headers.get('X-Cron-Secret')?.trim() ||
    (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!headerSecret) {
    return { ok: false, status: 401, error: 'Cron 密钥无效' };
  }
  if (CRON_SECRET && timingSafeEqualStr(headerSecret, CRON_SECRET)) {
    return { ok: true };
  }
  const rows = await dbFetch('routine_cron_auth?id=eq.pg_cron&select=token_hash&limit=1').catch(() => []);
  const storedHash = String(rows?.[0]?.token_hash || '').trim();
  if (storedHash) {
    const incomingHash = await sha256HexStr(headerSecret);
    if (timingSafeEqualStr(incomingHash, storedHash)) {
      return { ok: true };
    }
  }
  if (!CRON_SECRET && !storedHash) {
    return { ok: false, status: 503, error: '服务端尚未配置 Cron 鉴权密钥' };
  }
  return { ok: false, status: 401, error: 'Cron 密钥无效' };
}

function getBarkKeys(): Record<PartnerId, string> {
  return {
    beijing: (Deno.env.get('BARK_KEY_XJY') || '').trim(),
    lyg: (Deno.env.get('BARK_KEY_JSJ') || '').trim()
  };
}

async function pushBarkToTarget(
  target: PartnerId,
  title: string,
  body: string,
  opts: { sender?: PartnerId; sound?: string; level?: string; group?: string; urlHash?: string } = {}
) {
  const deviceKey = getBarkKeys()[target];
  if (!deviceKey) return { sent: false, reason: 'missing_bark_key' };

  const cleanUrl = SITE_URL.endsWith('/') ? SITE_URL : `${SITE_URL}/`;
  const urlHash = opts.urlHash ? (opts.urlHash.startsWith('#') ? opts.urlHash : `#${opts.urlHash}`) : '';
  const icon =
    opts.sender === 'beijing'
      ? `${cleanUrl}assets/icons/avatar-dog.png`
      : opts.sender === 'lyg'
        ? `${cleanUrl}assets/icons/avatar-pig.png`
        : `${cleanUrl}assets/icons/icon-192.png`;

  const isPassive = opts.level === 'passive';
  const payload: Record<string, unknown> = {
    device_key: deviceKey,
    title: title.slice(0, 64),
    body: body.slice(0, 200),
    group: opts.group || '双城日课',
    level: isPassive ? 'passive' : 'timeSensitive',
    sound: isPassive ? 'silence' : opts.sound || 'minuet',
    icon,
    url: `${cleanUrl}${urlHash}`
  };

  try {
    const resp = await fetch('https://api.day.app/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(payload)
    });
    const resJson = await resp.json().catch(() => ({}));
    const ok = resp.ok && (resJson?.code === 200 || resJson?.code === undefined);
    return { sent: ok, status: resp.status, reason: ok ? undefined : String(resJson?.message || 'bark_rejected') };
  } catch {
    return { sent: false, reason: 'network_error' };
  }
}

function parseYmdUtc(dateStr: string) {
  const m = String(dateStr || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return null;
  return {
    year: Number(m[1]),
    month: Number(m[2]),
    day: Number(m[3]),
    utcMs: Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
  };
}

function parseMonthDay(raw: string) {
  const str = String(raw || '').trim();
  const ymd = str.match(/^(\d{4})[-./](\d{1,2})[-./](\d{1,2})$/);
  if (ymd) return { month: Number(ymd[2]), day: Number(ymd[3]) };
  const md = str.match(/^(\d{1,2})[-./月](\d{1,2})日?$/);
  if (md) return { month: Number(md[1]), day: Number(md[2]) };
  return null;
}

function computeDueReminders(params: {
  todayStr: string;
  birthdays: { beijing: string; lyg: string };
  nextMeet: { date: string; city: string } | null;
}) {
  const today = parseYmdUtc(params.todayStr);
  const start = parseYmdUtc(COUPLE_START_DATE);
  if (!today || !start) return [];

  const dayMs = 86_400_000;
  const tasks: Array<{ key: string; type: string; target: PartnerId; title: string; body: string; sound: string }> = [];
  const daysTogether = Math.floor((today.utcMs - start.utcMs) / dayMs) + 1;

  if (today.utcMs > start.utcMs && today.day === start.day) {
    const monthsTogether = (today.year - start.year) * 12 + (today.month - start.month);
    if (monthsTogether > 0 && monthsTogether % 12 === 0) {
      const years = monthsTogether / 12;
      for (const target of ['beijing', 'lyg'] as PartnerId[]) {
        tasks.push({
          key: `${params.todayStr}:anniversary_${years}y:${target}`,
          type: 'anniversary',
          target,
          title: `💖 许金阳 ⇄ 渐姝君 · 相爱 ${years} 周年快乐！`,
          body: `从 2026.08.08 枣庄初遇至今已携手走过 ${daysTogether} 天，愿山海奔赴终成朝夕相伴 ✨`,
          sound: 'bell'
        });
      }
    } else if (monthsTogether > 0) {
      for (const target of ['beijing', 'lyg'] as PartnerId[]) {
        tasks.push({
          key: `${params.todayStr}:monthly_${monthsTogether}m:${target}`,
          type: 'monthly_anniversary',
          target,
          title: `✨ 8号纪念日 · 小狗与小猪相爱满 ${monthsTogether} 个月啦`,
          body: `在一起的第 ${daysTogether} 天，隔着 740 公里也要记得给对方发一个大抱抱 🐾`,
          sound: 'minuet'
        });
      }
    }
  }

  const pad = (n: number) => String(n).padStart(2, '0');
  for (const partnerId of ['beijing', 'lyg'] as PartnerId[]) {
    const parsed = parseMonthDay(params.birthdays[partnerId]);
    if (!parsed) continue;
    let nextUtc = Date.UTC(today.year, parsed.month - 1, parsed.day);
    if (nextUtc < today.utcMs) nextUtc = Date.UTC(today.year + 1, parsed.month - 1, parsed.day);
    const daysUntil = Math.round((nextUtc - today.utcMs) / dayMs);
    const owner = PARTNER_NAMES[partnerId];
    const otherId: PartnerId = partnerId === 'beijing' ? 'lyg' : 'beijing';
    const other = PARTNER_NAMES[otherId];
    const city = partnerId === 'beijing' ? '连云港' : '北京';

    if (daysUntil === 0) {
      tasks.push({
        key: `${params.todayStr}:birthday_self_${partnerId}:${partnerId}`,
        type: 'birthday_today',
        target: partnerId,
        title: `🎂 ${owner.emoji} ${owner.name}（${owner.nick}），生日快乐！`,
        body: `今天是你的专属日！${other.name}（${other.nick}）在${city}把满屏星光和偏爱都送给你 💛`,
        sound: 'bell'
      });
      tasks.push({
        key: `${params.todayStr}:birthday_partner_${partnerId}:${otherId}`,
        type: 'birthday_today_partner',
        target: otherId,
        title: `🎉 今天是${owner.name}（${owner.nick}）的生日！`,
        body: `快打开双城纪念册给${owner.nick}发一条生日悄悄话或封存胶囊吧 🎂`,
        sound: 'bell'
      });
    } else if (daysUntil === 3) {
      tasks.push({
        key: `${params.todayStr}:birthday_pre3_${partnerId}:${otherId}`,
        type: 'birthday_pre3',
        target: otherId,
        title: `🎁 距离${owner.name}（${owner.nick}）生日还有 3 天`,
        body: `${pad(parsed.month)}月${pad(parsed.day)}日就是${owner.nick}的生日啦，可以悄悄准备小惊喜或写一封定时火漆胶囊 💌`,
        sound: 'minuet'
      });
    }
  }

  const meet = params.nextMeet?.date ? parseYmdUtc(params.nextMeet.date) : null;
  if (meet) {
    const diffDays = Math.round((meet.utcMs - today.utcMs) / dayMs);
    const cityLabel = String(params.nextMeet?.city || '下一站').trim();
    if (diffDays === 3) {
      for (const target of ['beijing', 'lyg'] as PartnerId[]) {
        tasks.push({
          key: `${params.todayStr}:meet_pre3_${params.nextMeet?.date}:${target}`,
          type: 'meet_pre3',
          target,
          title: `🚄 距离「${cityLabel}」重逢还有 3 天！`,
          body: `倒计时进入最后 3 天啦，记得查好双城天气、确认高铁车票和行李清单 ✨`,
          sound: 'glass'
        });
      }
    } else if (diffDays === 0) {
      for (const target of ['beijing', 'lyg'] as PartnerId[]) {
        tasks.push({
          key: `${params.todayStr}:meet_today_${params.nextMeet?.date}:${target}`,
          type: 'meet_today',
          target,
          title: `💓 今天终于要见面啦 · 奔赴「${cityLabel}」！`,
          body: `跨越 740 公里山海，今天不用隔着屏幕想念了，一路顺风，见面先抱一个 🫂`,
          sound: 'bell'
        });
      }
    }
  }

  return tasks;
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/(functions\/v1\/)?two-city-routine/, '') || '/';

  try {
    if (req.method === 'GET' && route === '/health') {
      const keys = getBarkKeys();
      return jsonResp(
        {
          ok: true,
          service: 'two-city-routine',
          barkConfigured: Boolean(keys.beijing && keys.lyg),
          nowBeijing: `${getBeijingParts().ymd} ${getBeijingParts().hhmm}`,
          routineDate: getRoutineDateStr()
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/cron/tick') {
      const cronAuth = await verifyCronRequest(req);
      if (!cronAuth.ok) {
        return jsonResp({ error: cronAuth.error || 'Cron 密钥无效' }, cronAuth.status || 401, origin);
      }

      const body = await req.json().catch(() => ({}));
      const now =
        typeof body?.nowIso === 'string' && !Number.isNaN(Date.parse(body.nowIso))
          ? new Date(body.nowIso)
          : new Date();
      const dryRun = Boolean(body?.dryRun);

      const bj = getBeijingParts(now);
      const routineDateStr = getRoutineDateStr(now);
      const todayYmd = bj.ymd;

      const [schedRows, pendingNoteRows, existingLogs] = await Promise.all([
        dbFetch('routine_schedules?select=*').catch(() => []),
        dbFetch('greeting_notes?sent_at=is.null&select=*&order=created_at.asc').catch(() => []),
        dbFetch(
          `reminder_logs?sent_date=in.(${encodeURIComponent(routineDateStr)},${encodeURIComponent(todayYmd)})&select=reminder_key`
        ).catch(() => [])
      ]);

      const sentSet = new Set((existingLogs || []).map((r: Record<string, unknown>) => String(r.reminder_key)));
      const scheduleMap: Record<PartnerId, RoutineScheduleRow> = {
        beijing: { ...DEFAULT_SCHEDULES_DB.beijing },
        lyg: { ...DEFAULT_SCHEDULES_DB.lyg }
      };
      for (const row of schedRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        scheduleMap[pid] = {
          partner_id: pid,
          morning_enabled: row.morning_enabled !== false,
          morning_time: normalizeHhmm(row.morning_time, scheduleMap[pid].morning_time),
          night_enabled: row.night_enabled !== false,
          night_time: normalizeHhmm(row.night_time, scheduleMap[pid].night_time),
          include_weather: row.include_weather !== false,
          include_checkin_summary: pid === 'lyg' ? false : Boolean(row.include_checkin_summary),
          night_silent: Boolean(row.night_silent),
          pause_until: row.pause_until ? String(row.pause_until) : null
        };
      }

      const weatherCache: Partial<Record<PartnerId, CityWeatherSnapshot | null>> = {};
      const items: Array<Record<string, unknown>> = [];
      let sent = 0;
      let skipped = 0;

      // A. Daily Morning & Night Scheduled Care
      for (const pid of ['beijing', 'lyg'] as PartnerId[]) {
        const sched = scheduleMap[pid];
        if (isPausedOnDate(sched.pause_until, routineDateStr)) continue;

        const dueSlots: DailySlot[] = [];
        if (sched.morning_enabled && isTimeInTriggerWindow(now, sched.morning_time, 10)) dueSlots.push('morning');
        if (sched.night_enabled && isTimeInTriggerWindow(now, sched.night_time, 10)) dueSlots.push('night');

        for (const slot of dueSlots) {
          const dedupeKey = `${routineDateStr}:daily_${slot}:${pid}`;
          if (sentSet.has(dedupeKey)) {
            skipped += 1;
            items.push({ key: dedupeKey, target: pid, slot, status: 'skipped_duplicate' });
            continue;
          }

          let weather: CityWeatherSnapshot | null = null;
          if (slot === 'morning' && sched.include_weather) {
            if (!(pid in weatherCache)) {
              weatherCache[pid] = await fetchCityWeatherSafe(pid);
            }
            weather = weatherCache[pid] ?? null;
          }

          let checkinSummary: { completed: number; total: number } | null = null;
          if (pid === 'beijing' && slot === 'night' && sched.include_checkin_summary) {
            const [rTaskRows, rLogRows] = await Promise.all([
              dbFetch('routine_tasks?partner_id=eq.beijing&active=eq.true&select=id').catch(() => []),
              dbFetch(`routine_logs?id=eq.${encodeURIComponent(`${routineDateStr}:beijing`)}&limit=1`).catch(() => [])
            ]);
            const activeIds = new Set(
              (Array.isArray(rTaskRows) && rTaskRows.length ? rTaskRows : DEFAULT_TASKS_DB.beijing).map(
                (r: Record<string, unknown>) => String(r.id)
              )
            );
            const completedMap = (rLogRows?.[0]?.completed_map || {}) as Record<string, unknown>;
            let completed = 0;
            for (const tid of Object.keys(completedMap)) {
              if (activeIds.has(tid) && completedMap[tid]) completed += 1;
            }
            checkinSummary = { completed, total: activeIds.size };
          }

          const customNote = selectPendingGreetingNote(
            (pendingNoteRows || []) as GreetingNoteRow[],
            pid,
            slot,
            routineDateStr
          );

          const msg = buildDailyPushMessage({
            partnerId: pid,
            slot,
            routineDateStr,
            weather,
            includeWeather: sched.include_weather,
            checkinSummary,
            includeCheckinSummary: pid === 'beijing' ? sched.include_checkin_summary : false,
            customNote,
            nightSilent: sched.night_silent
          });

          if (dryRun) {
            items.push({
              key: msg.key,
              target: msg.target,
              slot,
              title: msg.title,
              body: msg.body,
              sound: msg.sound,
              level: msg.level,
              isWeekend: msg.isWeekend,
              usedCustomNoteId: msg.usedCustomNoteId,
              status: 'dry_run'
            });
            continue;
          }

          const fromPartner: PartnerId = pid === 'beijing' ? 'lyg' : 'beijing';
          const pushRes = await pushBarkToTarget(msg.target, msg.title, msg.body, {
            sender: fromPartner,
            sound: msg.sound,
            level: msg.level,
            group: '双城日课',
            urlHash: '#daily'
          });

          if (pushRes.sent) {
            sent += 1;
            sentSet.add(msg.key);
            await dbFetch('reminder_logs?on_conflict=reminder_key', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates' },
              body: JSON.stringify({
                reminder_key: msg.key,
                sent_date: routineDateStr,
                reminder_type: msg.type,
                target_partner: msg.target,
                title: msg.title
              })
            }).catch(() => null);

            if (msg.usedCustomNoteId) {
              await dbFetch(`greeting_notes?id=eq.${encodeURIComponent(msg.usedCustomNoteId)}`, {
                method: 'PATCH',
                body: JSON.stringify({ sent_at: now.toISOString() })
              }).catch(() => null);
            }
          }
          items.push({ key: msg.key, target: msg.target, slot, title: msg.title, push: pushRes });
        }
      }

      // B. Special Day Reminders (09:00 Beijing window, deduplicated with reminder_logs)
      if (isTimeInTriggerWindow(now, '09:00', 10)) {
        const settingsRows = await dbFetch('couple_settings?id=eq.default&limit=1').catch(() => []);
        const cfg = settingsRows?.[0] || {};
        const birthdays = {
          beijing: String(cfg.beijing_birthday || '07-31'),
          lyg: String(cfg.lyg_birthday || '04-09')
        };
        const nextMeet = cfg.next_meet_date
          ? { date: String(cfg.next_meet_date), city: String(cfg.next_meet_city || '下一站') }
          : { date: '2026-12-25', city: '淄博 / 待定' };

        const specialTasks = computeDueReminders({ todayStr: todayYmd, birthdays, nextMeet });
        for (const task of specialTasks) {
          if (sentSet.has(task.key)) {
            skipped += 1;
            continue;
          }
          if (dryRun) {
            items.push({ key: task.key, target: task.target, title: task.title, body: task.body, status: 'dry_run' });
            continue;
          }
          const pushRes = await pushBarkToTarget(task.target, task.title, task.body, {
            sound: task.sound,
            group: '双城纪念日',
            urlHash: '#hero'
          });
          if (pushRes.sent) {
            sent += 1;
            sentSet.add(task.key);
            await dbFetch('reminder_logs?on_conflict=reminder_key', {
              method: 'POST',
              headers: { Prefer: 'resolution=merge-duplicates' },
              body: JSON.stringify({
                reminder_key: task.key,
                sent_date: todayYmd,
                reminder_type: task.type,
                target_partner: task.target,
                title: task.title
              })
            }).catch(() => null);
          }
          items.push({ key: task.key, target: task.target, title: task.title, push: pushRes });
        }
      }

      // C. Newly-Unlocked Time Capsules (unlocked within last 24h & unopened)
      const since24h = new Date(now.getTime() - 86_400_000).toISOString();
      const capsuleRows = await dbFetch(
        `capsule_letters?opened_at=is.null&unlock_at=lte.${encodeURIComponent(now.toISOString())}&unlock_at=gte.${encodeURIComponent(since24h)}&select=id,from_partner,to_partner,title,unlock_at&limit=10`
      ).catch(() => []);

      for (const cap of capsuleRows || []) {
        const toPartner: PartnerId = cap.to_partner === 'lyg' ? 'lyg' : 'beijing';
        const fromPartner: PartnerId = cap.from_partner === 'lyg' ? 'lyg' : 'beijing';
        const fromMeta = PARTNER_NAMES[fromPartner];
        const capKey = `capsule_unlock:${cap.id}:${toPartner}`;
        const existingCapLog = await dbFetch(
          `reminder_logs?reminder_key=eq.${encodeURIComponent(capKey)}&select=reminder_key&limit=1`
        ).catch(() => []);
        if (existingCapLog?.length) {
          skipped += 1;
          continue;
        }
        const capTitle = `🔥 ${fromMeta.emoji} ${fromMeta.nick}寄给你的时光胶囊可以拆封啦！`;
        const capBody = `《${String(cap.title || '一封时光胶囊')}》已到解锁时刻，快点开火漆印读一读吧 💌`;
        if (dryRun) {
          items.push({ key: capKey, target: toPartner, title: capTitle, body: capBody, status: 'dry_run' });
          continue;
        }
        const pushRes = await pushBarkToTarget(toPartner, capTitle, capBody, {
          sender: fromPartner,
          sound: 'bell',
          group: '双城秘密基地',
          urlHash: '#letters'
        });
        if (pushRes.sent) {
          sent += 1;
          await dbFetch('reminder_logs?on_conflict=reminder_key', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify({
              reminder_key: capKey,
              sent_date: todayYmd,
              reminder_type: 'capsule_unlock',
              target_partner: toPartner,
              title: capTitle
            })
          }).catch(() => null);
        }
        items.push({ key: capKey, target: toPartner, title: capTitle, push: pushRes });
      }

      return jsonResp(
        { ok: true, nowBeijing: `${bj.ymd} ${bj.hhmm}`, routineDate: routineDateStr, dryRun, sent, skipped, items },
        200,
        origin
      );
    }

    // Authenticated endpoints (HMAC Bearer token issued by two-city-api)
    const partner = await verifyToken(req);
    if (!partner) {
      return jsonResp({ error: '请先输入口令认领你的身份（小狗 / 小猪）' }, 401, origin);
    }

    if (req.method === 'GET' && route === '/sync') {
      const currentRoutineDate = getRoutineDateStr(new Date());
      const sinceRoutineDate = shiftYmd(currentRoutineDate, -14);
      const [schedRows, taskRows, logRows, myNoteRows, incomingRows] = await Promise.all([
        dbFetch('routine_schedules?select=*').catch(() => []),
        dbFetch('routine_tasks?active=eq.true&select=*&order=sort_order.asc,created_at.asc').catch(() => []),
        dbFetch(`routine_logs?routine_date=gte.${encodeURIComponent(sinceRoutineDate)}&select=*`).catch(() => []),
        dbFetch(`greeting_notes?from_partner=eq.${partner}&select=*&order=created_at.desc&limit=30`).catch(() => []),
        dbFetch(`greeting_notes?to_partner=eq.${partner}&sent_at=is.null&select=id`).catch(() => [])
      ]);

      const schedules = {
        beijing: {
          partnerId: 'beijing',
          morningEnabled: DEFAULT_SCHEDULES_DB.beijing.morning_enabled,
          morningTime: DEFAULT_SCHEDULES_DB.beijing.morning_time,
          nightEnabled: DEFAULT_SCHEDULES_DB.beijing.night_enabled,
          nightTime: DEFAULT_SCHEDULES_DB.beijing.night_time,
          includeWeather: DEFAULT_SCHEDULES_DB.beijing.include_weather,
          includeCheckinSummary: DEFAULT_SCHEDULES_DB.beijing.include_checkin_summary,
          nightSilent: DEFAULT_SCHEDULES_DB.beijing.night_silent,
          pauseUntil: null as string | null,
          updatedAt: ''
        },
        lyg: {
          partnerId: 'lyg',
          morningEnabled: DEFAULT_SCHEDULES_DB.lyg.morning_enabled,
          morningTime: DEFAULT_SCHEDULES_DB.lyg.morning_time,
          nightEnabled: DEFAULT_SCHEDULES_DB.lyg.night_enabled,
          nightTime: DEFAULT_SCHEDULES_DB.lyg.night_time,
          includeWeather: DEFAULT_SCHEDULES_DB.lyg.include_weather,
          includeCheckinSummary: false,
          nightSilent: DEFAULT_SCHEDULES_DB.lyg.night_silent,
          pauseUntil: null as string | null,
          updatedAt: ''
        }
      };
      for (const row of schedRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        schedules[pid] = {
          partnerId: pid,
          morningEnabled: row.morning_enabled !== false,
          morningTime: normalizeHhmm(row.morning_time, schedules[pid].morningTime),
          nightEnabled: row.night_enabled !== false,
          nightTime: normalizeHhmm(row.night_time, schedules[pid].nightTime),
          includeWeather: row.include_weather !== false,
          includeCheckinSummary: pid === 'lyg' ? false : Boolean(row.include_checkin_summary),
          nightSilent: Boolean(row.night_silent),
          pauseUntil: row.pause_until ? String(row.pause_until) : null,
          updatedAt: String(row.updated_at || '')
        };
      }

      const tasks: Record<PartnerId, Array<Record<string, unknown>>> = { beijing: [], lyg: [] };
      for (const row of taskRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        tasks[pid].push({
          id: String(row.id),
          partnerId: pid,
          icon: String(row.icon || '✅'),
          title: String(row.title || ''),
          sortOrder: Number(row.sort_order ?? 0),
          active: row.active !== false
        });
      }
      if (!tasks.beijing.length) {
        tasks.beijing = DEFAULT_TASKS_DB.beijing.map((t) => ({
          id: t.id,
          partnerId: t.partner_id,
          icon: t.icon,
          title: t.title,
          sortOrder: t.sort_order,
          active: t.active
        }));
      }
      if (!tasks.lyg.length) {
        tasks.lyg = DEFAULT_TASKS_DB.lyg.map((t) => ({
          id: t.id,
          partnerId: t.partner_id,
          icon: t.icon,
          title: t.title,
          sortOrder: t.sort_order,
          active: t.active
        }));
      }

      const logs: Record<string, unknown> = {};
      for (const row of logRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        const rDate = String(row.routine_date || '');
        if (!rDate) continue;
        logs[`${rDate}:${pid}`] = {
          routineDate: rDate,
          partnerId: pid,
          completedMap: row.completed_map && typeof row.completed_map === 'object' ? row.completed_map : {},
          dailyFocus: String(row.daily_focus || ''),
          updatedAt: String(row.updated_at || '')
        };
      }

      const myNotes = (myNoteRows || []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        fromPartner: row.from_partner === 'lyg' ? 'lyg' : 'beijing',
        toPartner: row.to_partner === 'lyg' ? 'lyg' : 'beijing',
        slot: row.slot === 'night' ? 'night' : 'morning',
        content: String(row.content || ''),
        targetDate: row.target_date ? String(row.target_date) : null,
        sentAt: row.sent_at ? String(row.sent_at) : null,
        createdAt: String(row.created_at || '')
      }));

      return jsonResp(
        {
          ok: true,
          routine: {
            routineDate: currentRoutineDate,
            schedules,
            tasks,
            logs,
            myNotes,
            incomingPendingCount: Array.isArray(incomingRows) ? incomingRows.length : 0
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/routine/schedule') {
      const body = await req.json().catch(() => ({}));
      const targetPartner: PartnerId = body?.partnerId === 'lyg' ? 'lyg' : 'beijing';
      const fallback = DEFAULT_SCHEDULES_DB[targetPartner];
      const pauseRaw = typeof body?.pauseUntil === 'string' ? body.pauseUntil.trim() : '';
      const cleanPause = /^\d{4}-\d{2}-\d{2}$/.test(pauseRaw) ? pauseRaw : null;

      const row = {
        partner_id: targetPartner,
        morning_enabled: body?.morningEnabled === undefined ? fallback.morning_enabled : Boolean(body.morningEnabled),
        morning_time: normalizeHhmm(body?.morningTime, fallback.morning_time),
        night_enabled: body?.nightEnabled === undefined ? fallback.night_enabled : Boolean(body.nightEnabled),
        night_time: normalizeHhmm(body?.nightTime, fallback.night_time),
        include_weather: body?.includeWeather === undefined ? fallback.include_weather : Boolean(body.includeWeather),
        include_checkin_summary:
          targetPartner === 'lyg'
            ? false
            : body?.includeCheckinSummary === undefined
              ? fallback.include_checkin_summary
              : Boolean(body.includeCheckinSummary),
        night_silent: Boolean(body?.nightSilent),
        pause_until: cleanPause,
        updated_at: new Date().toISOString()
      };

      await dbFetch('routine_schedules?on_conflict=partner_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row)
      });

      if (body?.applyPauseBoth) {
        const otherPartner: PartnerId = targetPartner === 'beijing' ? 'lyg' : 'beijing';
        await dbFetch(`routine_schedules?partner_id=eq.${otherPartner}`, {
          method: 'PATCH',
          body: JSON.stringify({ pause_until: cleanPause, updated_at: new Date().toISOString() })
        }).catch(() => null);
      }

      return jsonResp(
        {
          ok: true,
          schedule: {
            partnerId: row.partner_id,
            morningEnabled: row.morning_enabled,
            morningTime: row.morning_time,
            nightEnabled: row.night_enabled,
            nightTime: row.night_time,
            includeWeather: row.include_weather,
            includeCheckinSummary: row.include_checkin_summary,
            nightSilent: row.night_silent,
            pauseUntil: row.pause_until,
            updatedAt: row.updated_at
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/routine/tasks') {
      const body = await req.json().catch(() => ({}));
      const title = String(body?.title || '').trim().slice(0, 32);
      if (!title) return jsonResp({ error: '请输入打卡项名称' }, 400, origin);

      const existing = await dbFetch(`routine_tasks?partner_id=eq.${partner}&active=eq.true&select=id,sort_order`).catch(
        () => []
      );
      const id = String(body?.id || `rt_${partner}_${Date.now()}`).trim().slice(0, 48);
      const isUpdate = Array.isArray(existing) && existing.some((r: Record<string, unknown>) => String(r.id) === id);
      if (!isUpdate && Array.isArray(existing) && existing.length >= 8) {
        return jsonResp({ error: '每人最多保留 8 项实用打卡，先精简一项吧~' }, 400, origin);
      }
      const maxOrder = (existing || []).reduce(
        (acc: number, r: Record<string, unknown>) => Math.max(acc, Number(r.sort_order ?? 0)),
        0
      );
      const row = {
        id,
        partner_id: partner,
        icon: String(body?.icon || '✅').trim().slice(0, 8) || '✅',
        title,
        sort_order: Number.isFinite(Number(body?.sortOrder)) ? Number(body.sortOrder) : maxOrder + 1,
        active: true
      };

      await dbFetch('routine_tasks?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row)
      });

      return jsonResp(
        {
          ok: true,
          task: {
            id: row.id,
            partnerId: row.partner_id,
            icon: row.icon,
            title: row.title,
            sortOrder: row.sort_order,
            active: true
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'DELETE' && route.startsWith('/routine/tasks/')) {
      const id = decodeURIComponent(route.replace('/routine/tasks/', ''));
      await dbFetch(`routine_tasks?id=eq.${encodeURIComponent(id)}&partner_id=eq.${partner}`, {
        method: 'PATCH',
        body: JSON.stringify({ active: false })
      });
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/routine/checkin') {
      const body = await req.json().catch(() => ({}));
      const routineDate =
        typeof body?.routineDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.routineDate.trim())
          ? body.routineDate.trim()
          : getRoutineDateStr(new Date());
      const rawMap = body?.completedMap && typeof body.completedMap === 'object' ? body.completedMap : {};
      const completedMap: Record<string, string | boolean> = {};
      for (const [k, v] of Object.entries(rawMap)) {
        if (v) completedMap[String(k).slice(0, 48)] = typeof v === 'string' ? v.slice(0, 16) : true;
      }
      const dailyFocus = String(body?.dailyFocus ?? '').trim().slice(0, 60);
      const row = {
        id: `${routineDate}:${partner}`,
        routine_date: routineDate,
        partner_id: partner,
        completed_map: completedMap,
        daily_focus: dailyFocus,
        updated_at: new Date().toISOString()
      };

      await dbFetch('routine_logs?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row)
      });

      return jsonResp(
        { ok: true, log: { routineDate, partnerId: partner, completedMap, dailyFocus, updatedAt: row.updated_at } },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/routine/notes') {
      const body = await req.json().catch(() => ({}));
      const content = String(body?.content || '').trim().slice(0, 160);
      if (!content) return jsonResp({ error: '写一句话再放进纸条罐吧~' }, 400, origin);

      const slot: DailySlot = body?.slot === 'night' ? 'night' : 'morning';
      const targetRaw = typeof body?.targetDate === 'string' ? body.targetDate.trim() : '';
      const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(targetRaw) ? targetRaw : null;
      const toPartner: PartnerId = partner === 'beijing' ? 'lyg' : 'beijing';
      const id = String(body?.id || `gn_${Date.now()}`).trim().slice(0, 48);

      const row = {
        id,
        from_partner: partner,
        to_partner: toPartner,
        slot,
        content,
        target_date: targetDate,
        sent_at: null,
        created_at: new Date().toISOString()
      };

      await dbFetch('greeting_notes', { method: 'POST', body: JSON.stringify(row) });
      return jsonResp(
        {
          ok: true,
          note: {
            id: row.id,
            fromPartner: row.from_partner,
            toPartner: row.to_partner,
            slot: row.slot,
            content: row.content,
            targetDate: row.target_date,
            sentAt: null,
            createdAt: row.created_at
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'DELETE' && route.startsWith('/routine/notes/')) {
      const id = decodeURIComponent(route.replace('/routine/notes/', ''));
      await dbFetch(`greeting_notes?id=eq.${encodeURIComponent(id)}&from_partner=eq.${partner}&sent_at=is.null`, {
        method: 'DELETE'
      });
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/routine/test-push') {
      const nowMs = Date.now();
      const prev = lastTestPushAt.get(partner) || 0;
      if (nowMs - prev < 10_000) {
        return jsonResp({ error: '试推太快啦，间隔 10 秒再点~' }, 429, origin);
      }
      lastTestPushAt.set(partner, nowMs);

      const body = await req.json().catch(() => ({}));
      const slot: DailySlot = body?.slot === 'night' ? 'night' : 'morning';
      const previewFor: PartnerId = body?.previewFor === 'lyg' ? 'lyg' : body?.previewFor === 'beijing' ? 'beijing' : partner;
      const routineDateStr =
        typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
          ? body.date.trim()
          : getRoutineDateStr(new Date());

      const schedRows = await dbFetch(`routine_schedules?partner_id=eq.${previewFor}&limit=1`).catch(() => []);
      const row = schedRows?.[0];
      const includeWeather = row ? row.include_weather !== false : true;
      const includeCheckinSummary = previewFor === 'lyg' ? false : row ? Boolean(row.include_checkin_summary) : true;
      const nightSilent = Boolean(row?.night_silent);

      const weather = slot === 'morning' && includeWeather ? await fetchCityWeatherSafe(previewFor) : null;
      const msg = buildDailyPushMessage({
        partnerId: previewFor,
        slot,
        routineDateStr,
        weather,
        includeWeather,
        checkinSummary: previewFor === 'beijing' ? { completed: 3, total: 5 } : null,
        includeCheckinSummary,
        customNote: null,
        nightSilent
      });

      const avatarSender: PartnerId = previewFor === 'lyg' ? 'beijing' : 'lyg';
      const push = await pushBarkToTarget(partner, `[试推] ${msg.title}`, msg.body, {
        sender: avatarSender,
        sound: msg.sound,
        level: msg.level,
        group: '双城日课',
        urlHash: '#daily'
      });

      return jsonResp({ ok: true, preview: msg, push }, 200, origin);
    }

    return jsonResp({ error: 'Not Found' }, 404, origin);
  } catch (err) {
    return jsonResp({ error: err instanceof Error ? err.message : 'Internal Error' }, 500, origin);
  }
});
