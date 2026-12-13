// Supabase Edge Function: two-city-api
// 统一网关：双人口令认领与防爆破、鉴权云端同步、心愿/心情/来信/心跳墙双向同步、分页历史、时光胶囊服务端防偷看、双 iPhone Bark V2 推送与撤回
import {
  extractCopyableFromText,
  sendBarkPush,
  sendBarkRecall,
  type SignalUrgency
} from './bark.ts';
import {
  MAX_PENDING_SCHEDULED,
  SIGNAL_NOTE_MAX_LEN,
  SIGNAL_PAGE_DEFAULT_LIMIT,
  SIGNAL_REACTION_EMOJIS,
  SIGNAL_URGENT_COOLDOWN_MS,
  buildSignalsCountPath,
  buildSignalsQueryPath,
  clampSignalsLimit,
  isMissingColumnError,
  isMissingRelationError,
  mapScheduledSignalRow,
  mapSignalRow,
  normalizeUrgencyValue,
  parseContentRangeTotal,
  sanitizeCustomPresets,
  toggleReactionRows
} from './signals.ts';
import {
  extractShortcutTokenFromRequest,
  formatQuickSendSuccessMessage,
  generateShortcutToken,
  hashShortcutToken,
  isShortcutTokenFormat,
  maskShortcutToken,
  resolveShortcutUrgency
} from './shortcuts.ts';
import {
  DEFAULT_COUPONS_SEED,
  computePartnerWallet,
  formatDailyQaForPartner,
  getBeijingDateKey,
  mapCouponRow,
  mapMilestoneRow,
  mapRedemptionRow,
  mapTaskRow,
  mapTicketRow,
  pickDailyQuestion,
  sanitizeMilestonePayload,
  sanitizeProfilePatch,
  sanitizeTicketPayload
} from './m55.ts';
import {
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
const COUPLE_START_DATE = '2026-08-08';
const PHOTO_BUCKET = 'couple-photos';
const PHOTO_SIGNED_TTL_SEC = 3600; // 1 hour signed view URLs
const SIGNAL_IMAGE_BARK_TTL_SEC = 86400; // 24 hour signed image URLs for Bark rich notifications

const TOKEN_TTL_MS = 90 * 24 * 60 * 60 * 1000; // 90 days
const TOKEN_REFRESH_THRESHOLD_MS = 30 * 24 * 60 * 60 * 1000; // Silent refresh within last 30 days
const MAX_AUTH_FAILURES = 5;
const AUTH_LOCK_WINDOW_MS = 5 * 60 * 1000; // 5 minutes lock after 5 failed attempts

interface AuthAttemptRecord {
  count: number;
  firstFailedAt: number;
  lockedUntil: number;
}

const authFailures = new Map<string, AuthAttemptRecord>();
const lastTestPushAt = new Map<string, number>();

function getClientKey(req: Request): string {
  const forwarded = req.headers.get('x-forwarded-for') || '';
  const firstIp = forwarded.split(',')[0]?.trim();
  return (
    req.headers.get('cf-connecting-ip')?.trim() ||
    firstIp ||
    req.headers.get('x-real-ip')?.trim() ||
    'unknown'
  );
}

function checkAuthRateLimit(clientKey: string): { allowed: boolean; retryAfterSec?: number } {
  const now = Date.now();
  const record = authFailures.get(clientKey);
  if (!record) return { allowed: true };

  if (record.lockedUntil > now) {
    return { allowed: false, retryAfterSec: Math.ceil((record.lockedUntil - now) / 1000) };
  }
  if (now - record.firstFailedAt > AUTH_LOCK_WINDOW_MS) {
    authFailures.delete(clientKey);
  }
  return { allowed: true };
}

function recordAuthFailure(clientKey: string) {
  const now = Date.now();
  const existing = authFailures.get(clientKey);
  if (!existing || now - existing.firstFailedAt > AUTH_LOCK_WINDOW_MS) {
    authFailures.set(clientKey, { count: 1, firstFailedAt: now, lockedUntil: 0 });
    return;
  }
  existing.count += 1;
  if (existing.count >= MAX_AUTH_FAILURES) {
    existing.lockedUntil = now + AUTH_LOCK_WINDOW_MS;
  }
  authFailures.set(clientKey, existing);
}

function clearAuthFailures(clientKey: string) {
  authFailures.delete(clientKey);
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

function getBarkKeys(): Record<string, string> {
  return {
    beijing: (Deno.env.get('BARK_KEY_XJY') || '').trim(),
    lyg: (Deno.env.get('BARK_KEY_JSJ') || '').trim()
  };
}

const PARTNER_NAMES: Record<string, { name: string; nick: string; emoji: string; city: string }> = {
  beijing: { name: '许金阳', nick: '小狗', emoji: '🐶', city: '北京' },
  lyg: { name: '渐姝君', nick: '小猪', emoji: '🐷', city: '连云港' }
};

function corsHeaders(origin: string | null) {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://gooddaybro.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Shortcut-Token',
    'Content-Type': 'application/json; charset=utf-8'
  };
}

function jsonResp(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

async function hmacSign(payload: string): Promise<string> {
  if (!TOKEN_SECRET) throw new Error('Server secret not configured');
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(TOKEN_SECRET),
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

async function createToken(partner: 'beijing' | 'lyg'): Promise<string> {
  const now = Date.now();
  const body = btoa(JSON.stringify({ partner, iat: now, exp: now + TOKEN_TTL_MS }))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  const sig = await hmacSign(body);
  return `${body}.${sig}`;
}

interface VerifiedAuth {
  partner: 'beijing' | 'lyg';
  shouldRefresh: boolean;
}

async function verifyToken(req: Request): Promise<VerifiedAuth | null> {
  if (!TOKEN_SECRET) return null;
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = await hmacSign(body);
  if (!timingSafeEqualStr(sig, expected)) return null;
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(padded));
    if (parsed?.partner !== 'beijing' && parsed?.partner !== 'lyg') return null;
    const now = Date.now();
    const exp = Number(parsed?.exp || 0);
    if (exp && now > exp) return null;
    const shouldRefresh = !exp || exp - now < TOKEN_REFRESH_THRESHOLD_MS;
    return { partner: parsed.partner, shouldRefresh };
  } catch {
    return null;
  }
}

const DEFAULT_QUICK_PRESETS: Record<
  string,
  { icon: string; label: string; defaultNote: string; sound: string }
> = {
  miss: { icon: '🐾', label: '突然想你', defaultNote: '隔着 740 公里突然很想你！', sound: 'bell' },
  eat: { icon: '🍜', label: '催你干饭', defaultNote: '再忙也要按时好好吃饭哦！', sound: 'glass' },
  hug: { icon: '🫂', label: '远程充能', defaultNote: '发来一个跨越山海的大大抱抱！', sound: 'minuet' },
  night: { icon: '🌙', label: '晚安信号', defaultNote: '早点休息别熬夜，晚安好梦~', sound: 'silence' }
};

async function verifyShortcutToken(
  rawToken: string
): Promise<{ partner: 'beijing' | 'lyg' } | { error: string; status: number } | null> {
  const clean = String(rawToken || '').trim();
  if (!isShortcutTokenFormat(clean)) return null;

  const incomingHash = await hashShortcutToken(clean);
  let rows: Array<Record<string, unknown>> = [];
  try {
    const res = await dbFetch('shortcut_tokens?select=partner_id,token_hash');
    rows = Array.isArray(res) ? res : [];
  } catch (err) {
    if (isMissingRelationError(err)) {
      return {
        error: '数据库尚未执行 M5.4 建表 SQL（缺少 shortcut_tokens 表），请先在 Supabase 执行建表脚本',
        status: 503
      };
    }
    throw err;
  }

  for (const row of rows) {
    const partnerId = row.partner_id === 'lyg' ? 'lyg' : row.partner_id === 'beijing' ? 'beijing' : null;
    const storedHash = String(row.token_hash || '').trim();
    if (partnerId && storedHash && timingSafeEqualStr(incomingHash, storedHash)) {
      // Best-effort update last_used_at asynchronously
      dbFetch(`shortcut_tokens?partner_id=eq.${partnerId}`, {
        method: 'PATCH',
        body: JSON.stringify({ last_used_at: new Date().toISOString() })
      }).catch(() => null);
      return { partner: partnerId };
    }
  }
  return null;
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

async function dbCount(path: string): Promise<number | null> {
  const headers = new Headers({
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    Prefer: 'count=exact'
  });
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { method: 'HEAD', headers });
  if (!resp.ok) return null;
  return parseContentRangeTotal(resp.headers.get('content-range'));
}

async function dbFetchSignals(buildPath: (includeDeletedFilter: boolean) => string) {
  try {
    return await dbFetch(buildPath(true));
  } catch (err) {
    if (isMissingColumnError(err)) {
      return await dbFetch(buildPath(false));
    }
    throw err;
  }
}

async function dbCountSignals(
  pathWithDeleted: string,
  pathFallback: string
): Promise<number | null> {
  const headers = new Headers({
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    Prefer: 'count=exact'
  });
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/${pathWithDeleted}`, { method: 'HEAD', headers });
  if (resp.ok) {
    return parseContentRangeTotal(resp.headers.get('content-range'));
  }
  if (resp.status === 400) {
    return dbCount(pathFallback);
  }
  return null;
}

async function storageFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('apikey', SERVICE_ROLE_KEY);
  headers.set('Authorization', `Bearer ${SERVICE_ROLE_KEY}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }
  const resp = await fetch(`${SUPABASE_URL}/storage/v1/${path}`, { ...init, headers });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Storage ${resp.status}: ${txt}`);
  }
  const text = await resp.text();
  return text ? JSON.parse(text) : null;
}

function toFullStorageUrl(relativeOrAbs: string): string {
  const raw = String(relativeOrAbs || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw;
  const cleanBase = SUPABASE_URL.replace(/\/+$/, '');
  if (raw.startsWith('/storage/v1/')) return `${cleanBase}${raw}`;
  if (raw.startsWith('/')) return `${cleanBase}/storage/v1${raw}`;
  return `${cleanBase}/storage/v1/${raw}`;
}

async function batchSignPhotoUrls(
  paths: string[],
  expiresIn = PHOTO_SIGNED_TTL_SEC
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  const cleanPaths = Array.from(
    new Set(paths.filter((p) => typeof p === 'string' && p.trim().length > 0))
  );
  if (!cleanPaths.length) return map;

  const signedList = await storageFetch(`object/sign/${PHOTO_BUCKET}`, {
    method: 'POST',
    body: JSON.stringify({ expiresIn, paths: cleanPaths })
  }).catch(() => []);

  if (Array.isArray(signedList)) {
    for (let i = 0; i < signedList.length; i++) {
      const item = signedList[i];
      const key = String(item?.path || cleanPaths[i] || '');
      const url = toFullStorageUrl(item?.signedURL || item?.signedUrl || '');
      if (key && url) map.set(key, url);
    }
  }
  return map;
}

function isPrivateBucketPhotoPath(rawPath: string): boolean {
  const p = String(rawPath || '').trim();
  if (!p || p.includes('..')) return false;
  return /^(?:wishes|signals|beijing|lyg|photos)\//i.test(p);
}

async function computeWalletsFromDb() {
  const [taskRows, redemptionRows, qaRows] = await Promise.all([
    dbFetch('couple_tasks?select=assigned_to,status,points&status=eq.done').catch(() => null),
    dbFetch('couple_redemptions?select=redeemed_by,cost,status').catch(() => null),
    dbFetch('daily_qa_entries?select=beijing_answered_at,lyg_answered_at').catch(() => null)
  ]);
  const tasks = Array.isArray(taskRows) ? taskRows : [];
  const redemptions = Array.isArray(redemptionRows) ? redemptionRows : [];
  const qaList = Array.isArray(qaRows) ? qaRows : [];
  const bjQaCount = qaList.filter((r: Record<string, unknown>) => Boolean(r.beijing_answered_at)).length;
  const lygQaCount = qaList.filter((r: Record<string, unknown>) => Boolean(r.lyg_answered_at)).length;

  return {
    beijing: computePartnerWallet({ partner: 'beijing', tasks, redemptions, qaAnsweredCount: bjQaCount }),
    lyg: computePartnerWallet({ partner: 'lyg', tasks, redemptions, qaAnsweredCount: lygQaCount })
  };
}

interface PartnerPushExtras {
  sound?: string;
  urlPath?: string;
  group?: string;
  subtitle?: string;
  id?: string;
  urgency?: SignalUrgency;
  imageUrl?: string;
  isSpoiler?: boolean;
  copy?: string;
}

async function pushBarkToTarget(
  target: 'beijing' | 'lyg',
  title: string,
  body: string,
  extras: PartnerPushExtras & { sender?: 'beijing' | 'lyg' } = {}
) {
  const deviceKey = getBarkKeys()[target];
  return sendBarkPush({
    deviceKey,
    siteUrl: SITE_URL,
    title,
    body,
    subtitle: extras.subtitle,
    id: extras.id,
    sender: extras.sender,
    urgency: extras.urgency || 'normal',
    sound: extras.sound || 'bell',
    group: extras.group || '双城秘密基地',
    urlPath: extras.urlPath || '',
    imageUrl: extras.imageUrl,
    isSpoiler: extras.isSpoiler,
    copy: extras.copy
  });
}

async function pushBarkToPartner(
  sender: 'beijing' | 'lyg',
  title: string,
  body: string,
  extras: PartnerPushExtras = {}
) {
  const target: 'beijing' | 'lyg' = sender === 'beijing' ? 'lyg' : 'beijing';
  return pushBarkToTarget(target, title, body, { ...extras, sender });
}

async function flushDueScheduledSignals() {
  const nowIso = new Date().toISOString();
  let dueRows: Array<Record<string, unknown>> = [];
  try {
    const fetched = await dbFetch(
      `scheduled_signals?status=eq.pending&deliver_at=lte.${encodeURIComponent(nowIso)}&order=deliver_at.asc&limit=20`
    );
    dueRows = Array.isArray(fetched) ? fetched : [];
  } catch (err) {
    if (isMissingRelationError(err)) {
      return { ok: true, evaluated: 0, delivered: 0, skipped: 0, schemaMigrated: false, items: [] };
    }
    throw err;
  }

  let delivered = 0;
  let skipped = 0;
  const items: Array<Record<string, unknown>> = [];

  for (const row of dueRows) {
    const rawId = String(row.id || '').trim();
    if (!rawId) continue;

    // Atomically claim pending row so concurrent cron runs never double-deliver
    const claimed = await dbFetch(
      `scheduled_signals?id=eq.${encodeURIComponent(rawId)}&status=eq.pending`,
      {
        method: 'PATCH',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({ status: 'sent', sent_at: nowIso })
      }
    ).catch(() => []);
    if (!Array.isArray(claimed) || !claimed.length) {
      skipped += 1;
      continue;
    }

    const fromPartner: 'beijing' | 'lyg' = row.from_partner === 'lyg' ? 'lyg' : 'beijing';
    const sender = PARTNER_NAMES[fromPartner];
    const urgency = normalizeUrgencyValue(row.urgency);
    const isSpoiler = Boolean(row.is_spoiler);
    const imagePath = String(row.image_path || '').trim();
    const note = String(row.note || '').slice(0, SIGNAL_NOTE_MAX_LEN);

    const randBytes = new Uint8Array(3);
    crypto.getRandomValues(randBytes);
    const randHex = Array.from(randBytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    const signalId = `sig_${Date.now()}_${randHex}`;

    const baseRow = {
      id: signalId,
      from_partner: fromPartner,
      preset_id: String(row.preset_id || 'custom'),
      icon: String(row.icon || '⏰').slice(0, 8),
      label: String(row.label || '定时纸条').slice(0, 20),
      note,
      hugged_back: false,
      created_at: nowIso
    };
    const fullRow = {
      ...baseRow,
      urgency,
      image_path: imagePath || null,
      is_spoiler: isSpoiler
    };

    try {
      await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(fullRow) });
    } catch (err) {
      if (isMissingColumnError(err)) {
        await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(baseRow) });
      } else {
        throw err;
      }
    }

    const barkImgUrl =
      imagePath && !isSpoiler
        ? (await batchSignPhotoUrls([imagePath], SIGNAL_IMAGE_BARK_TTL_SEC)).get(imagePath) || ''
        : '';
    const copySnippet = extractCopyableFromText(note, isSpoiler);
    const pushRes = await pushBarkToPartner(
      fromPartner,
      `⏰ ${sender.emoji} ${sender.name}（${sender.nick}）的定时纸条送达啦`,
      note || (imagePath ? '定时送来了一张随手拍，下拉查看图片 📷' : '点开双城纪念册看看 TA 提前写给你的话~'),
      {
        id: signalId,
        subtitle: `${sender.city} · ⏰ 定时投递准时送达`,
        urgency,
        sound: urgency === 'quiet' ? 'silence' : 'bell',
        group: '双城悄悄话',
        urlPath: `#signal?sid=${encodeURIComponent(signalId)}`,
        imageUrl: barkImgUrl || undefined,
        isSpoiler,
        copy: copySnippet || undefined
      }
    );

    await dbFetch(`scheduled_signals?id=eq.${encodeURIComponent(rawId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ delivered_signal_id: signalId })
    }).catch(() => null);

    delivered += 1;
    items.push({ scheduleId: rawId, signalId, from: fromPartner, push: pushRes });
  }

  return { ok: true, evaluated: dueRows.length, delivered, skipped, schemaMigrated: true, items };
}

function getBeijingTodayStr(now = new Date()): string {
  const bjMs = now.getTime() + 8 * 60 * 60 * 1000;
  return new Date(bjMs).toISOString().slice(0, 10);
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

interface ReminderTask {
  key: string;
  type: string;
  target: 'beijing' | 'lyg';
  title: string;
  body: string;
  sound: string;
}

function computeDueReminders(params: {
  todayStr: string;
  birthdays: { beijing: string; lyg: string };
  nextMeet: { date: string; city: string } | null;
}): ReminderTask[] {
  const today = parseYmdUtc(params.todayStr);
  const start = parseYmdUtc(COUPLE_START_DATE);
  if (!today || !start) return [];

  const dayMs = 24 * 60 * 60 * 1000;
  const tasks: ReminderTask[] = [];
  const daysTogether = Math.floor((today.utcMs - start.utcMs) / dayMs) + 1;

  // 1. Monthly 8th anniversary & yearly anniversary
  if (today.utcMs > start.utcMs && today.day === start.day) {
    const monthsTogether = (today.year - start.year) * 12 + (today.month - start.month);
    if (monthsTogether > 0 && monthsTogether % 12 === 0) {
      const years = monthsTogether / 12;
      for (const target of ['beijing', 'lyg'] as const) {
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
      for (const target of ['beijing', 'lyg'] as const) {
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

  // 2. Partner birthdays (day-of + 3-day advance notice for partner)
  const pad = (n: number) => String(n).padStart(2, '0');
  for (const partnerId of ['beijing', 'lyg'] as const) {
    const parsed = parseMonthDay(params.birthdays[partnerId]);
    if (!parsed) continue;
    let nextUtc = Date.UTC(today.year, parsed.month - 1, parsed.day);
    if (nextUtc < today.utcMs) {
      nextUtc = Date.UTC(today.year + 1, parsed.month - 1, parsed.day);
    }
    const daysUntil = Math.round((nextUtc - today.utcMs) / dayMs);
    const owner = PARTNER_NAMES[partnerId];
    const otherId: 'beijing' | 'lyg' = partnerId === 'beijing' ? 'lyg' : 'beijing';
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

  // 3. Next reunion countdown (3 days before & day of)
  const meet = params.nextMeet?.date ? parseYmdUtc(params.nextMeet.date) : null;
  if (meet) {
    const diffDays = Math.round((meet.utcMs - today.utcMs) / dayMs);
    const cityLabel = String(params.nextMeet?.city || '下一站').trim();
    if (diffDays === 3) {
      for (const target of ['beijing', 'lyg'] as const) {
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
      for (const target of ['beijing', 'lyg'] as const) {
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
  // Support both /two-city-api/<route> and /<route>
  const route = url.pathname.replace(/^\/(functions\/v1\/)?two-city-api/, '') || '/';

  try {
    if (req.method === 'GET' && route === '/health') {
      const keys = getBarkKeys();
      return jsonResp(
        {
          ok: true,
          service: 'two-city-api',
          authRequiredForSync: true,
          secretConfigured: Boolean(COUPLE_SECRET),
          barkConfigured: Boolean(keys.beijing && keys.lyg),
          bark: { beijing: Boolean(keys.beijing), lyg: Boolean(keys.lyg) }
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && (route === '/auth/claim' || route === '/auth/verify')) {
      if (!COUPLE_SECRET) {
        return jsonResp({ error: '服务端尚未配置 COUPLE_SECRET 环境变量' }, 503, origin);
      }

      const clientKey = getClientKey(req);
      const rate = checkAuthRateLimit(clientKey);
      if (!rate.allowed) {
        return jsonResp(
          { error: `密码尝试次数过多，请 ${Math.max(1, Math.ceil((rate.retryAfterSec || 60) / 60))} 分钟后再试` },
          429,
          origin
        );
      }

      const body = await req.json().catch(() => ({}));
      const inputCode = String(body?.passcode ?? '').trim();

      if (route === '/auth/claim') {
        const partner = body?.partner;
        if (partner !== 'beijing' && partner !== 'lyg') {
          return jsonResp({ error: '无效的身份选项' }, 400, origin);
        }
        if (!inputCode || !timingSafeEqualStr(inputCode, COUPLE_SECRET)) {
          recordAuthFailure(clientKey);
          return jsonResp({ error: '密码不对哦，请重试' }, 401, origin);
        }
        clearAuthFailures(clientKey);
        const token = await createToken(partner);
        return jsonResp({ ok: true, partner, token }, 200, origin);
      }

      // POST /auth/verify (used by lock screen)
      if (!inputCode || !timingSafeEqualStr(inputCode, COUPLE_SECRET)) {
        recordAuthFailure(clientKey);
        return jsonResp({ error: '密码错误，请重试' }, 401, origin);
      }
      clearAuthFailures(clientKey);
      return jsonResp({ ok: true }, 200, origin);
    }

    // Scheduled daily anniversary / birthday / reunion reminders (called by GitHub Actions Cron)
    if (req.method === 'POST' && route === '/cron/reminders') {
      if (!CRON_SECRET) {
        return jsonResp({ error: '服务端尚未配置 CRON_SECRET 环境变量' }, 503, origin);
      }
      const headerSecret =
        req.headers.get('X-Cron-Secret')?.trim() ||
        (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!headerSecret || !timingSafeEqualStr(headerSecret, CRON_SECRET)) {
        return jsonResp({ error: 'Cron 密钥无效' }, 401, origin);
      }

      const body = await req.json().catch(() => ({}));
      const todayStr =
        typeof body?.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date.trim())
          ? body.date.trim()
          : getBeijingTodayStr();
      const dryRun = Boolean(body?.dryRun);

      const settingsRows = await dbFetch('couple_settings?id=eq.default&limit=1').catch(() => []);
      const cfg = settingsRows?.[0] || {};
      const birthdays = {
        beijing: String(cfg.beijing_birthday || '07-31'),
        lyg: String(cfg.lyg_birthday || '04-09')
      };
      const nextMeet = cfg.next_meet_date
        ? { date: String(cfg.next_meet_date), city: String(cfg.next_meet_city || '下一站') }
        : { date: '2026-12-25', city: '淄博 / 待定' };

      const tasks = computeDueReminders({ todayStr, birthdays, nextMeet });
      if (!tasks.length) {
        return jsonResp({ ok: true, today: todayStr, dryRun, evaluated: 0, sent: 0, skipped: 0, items: [] }, 200, origin);
      }

      const existingLogs = await dbFetch(
        `reminder_logs?sent_date=eq.${encodeURIComponent(todayStr)}&select=reminder_key`
      ).catch(() => []);
      const sentSet = new Set((existingLogs || []).map((r: Record<string, unknown>) => String(r.reminder_key)));

      let sent = 0;
      let skipped = 0;
      const items: Array<Record<string, unknown>> = [];

      for (const task of tasks) {
        if (sentSet.has(task.key)) {
          skipped += 1;
          items.push({ key: task.key, target: task.target, status: 'skipped_duplicate' });
          continue;
        }
        if (dryRun) {
          items.push({ key: task.key, target: task.target, title: task.title, body: task.body, status: 'dry_run' });
          continue;
        }

        const reminderUrlPath = task.type.startsWith('birthday_') ? '#about' : '#hero';
        const pushRes = await pushBarkToTarget(task.target, task.title, task.body, {
          sound: task.sound,
          urlPath: reminderUrlPath,
          group: '双城纪念日'
        });
        if (pushRes.sent) {
          sent += 1;
          await dbFetch('reminder_logs?on_conflict=reminder_key', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify({
              reminder_key: task.key,
              sent_date: todayStr,
              reminder_type: task.type,
              target_partner: task.target,
              title: task.title
            })
          }).catch(() => null);
        }
        items.push({ key: task.key, target: task.target, title: task.title, push: pushRes });
      }

      return jsonResp(
        { ok: true, today: todayStr, dryRun, evaluated: tasks.length, sent, skipped, items },
        200,
        origin
      );
    }

    // Deliver due scheduled signal notes (called by GitHub Actions 15-min Cron or Supabase pg_cron)
    if (req.method === 'POST' && route === '/cron/scheduled-signals') {
      if (!CRON_SECRET) {
        return jsonResp({ error: '服务端尚未配置 CRON_SECRET 环境变量' }, 503, origin);
      }
      const headerSecret =
        req.headers.get('X-Cron-Secret')?.trim() ||
        (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!headerSecret || !timingSafeEqualStr(headerSecret, CRON_SECRET)) {
        return jsonResp({ error: 'Cron 密钥无效' }, 401, origin);
      }

      const result = await flushDueScheduledSignals();
      return jsonResp(result, 200, origin);
    }

    // Unified 5-minute pg_cron tick: Daily Morning/Night Care + Scheduled Signals + 09:00 Special Days + Unlocked Capsules
    if (req.method === 'POST' && route === '/cron/tick') {
      if (!CRON_SECRET) {
        return jsonResp({ error: '服务端尚未配置 CRON_SECRET 环境变量' }, 503, origin);
      }
      const headerSecret =
        req.headers.get('X-Cron-Secret')?.trim() ||
        (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '').trim();
      if (!headerSecret || !timingSafeEqualStr(headerSecret, CRON_SECRET)) {
        return jsonResp({ error: 'Cron 密钥无效' }, 401, origin);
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
        if (isPausedOnDate(sched.pause_until, routineDateStr)) {
          continue;
        }

        const dueSlots: DailySlot[] = [];
        if (sched.morning_enabled && isTimeInTriggerWindow(now, sched.morning_time, 10)) {
          dueSlots.push('morning');
        }
        if (sched.night_enabled && isTimeInTriggerWindow(now, sched.night_time, 10)) {
          dueSlots.push('night');
        }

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
            urgency: msg.level === 'passive' ? 'quiet' : 'normal',
            sound: msg.sound,
            group: '双城日课',
            urlPath: '#daily'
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

      // B. Deliver due scheduled signal notes (5-min precision alongside GitHub Actions fallback)
      const scheduledSignalsResult = dryRun ? { dryRun: true } : await flushDueScheduledSignals().catch(() => null);

      // C. Special Day Reminders (Anniversary / Birthdays / Next Meet) at 09:00 Beijing window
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
            urlPath: '#hero'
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

      // D. Newly-Unlocked Time Capsules Auto-Notification (within last 24h & unopened)
      const since24h = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
      const capsuleRows = await dbFetch(
        `capsule_letters?opened_at=is.null&unlock_at=lte.${encodeURIComponent(now.toISOString())}&unlock_at=gte.${encodeURIComponent(since24h)}&select=id,from_partner,to_partner,title,teaser_hint,unlock_at&limit=10`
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
          urlPath: '#letters'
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
        {
          ok: true,
          nowBeijing: `${bj.ymd} ${bj.hhmm}`,
          routineDate: routineDateStr,
          dryRun,
          sent,
          skipped,
          scheduledSignals: scheduledSignalsResult,
          items
        },
        200,
        origin
      );
    }

    // M5.4 Dedicated iOS Shortcuts quick-send endpoint (least-privilege shortcut token OR web HMAC token)
    if (req.method === 'POST' && route === '/signals/quick') {
      const clientKey = getClientKey(req);
      const rate = checkAuthRateLimit(clientKey);
      if (!rate.allowed) {
        return jsonResp(
          {
            ok: false,
            error: `验证失败次数过多，请 ${Math.max(1, Math.ceil((rate.retryAfterSec || 60) / 60))} 分钟后再试`
          },
          429,
          origin
        );
      }

      const body = await req.json().catch(() => ({}));
      let quickPartner: 'beijing' | 'lyg' | null = null;
      const shortcutRaw = extractShortcutTokenFromRequest(req, body);

      if (shortcutRaw) {
        const verified = await verifyShortcutToken(shortcutRaw);
        if (verified && 'error' in verified) {
          return jsonResp({ ok: false, error: verified.error }, verified.status, origin);
        }
        if (verified && 'partner' in verified) {
          quickPartner = verified.partner;
        }
      } else {
        const webAuth = await verifyToken(req);
        if (webAuth) quickPartner = webAuth.partner;
      }

      if (!quickPartner) {
        recordAuthFailure(clientKey);
        return jsonResp(
          { ok: false, error: '快捷指令密钥无效或已停用，请在双城纪念册中重新生成并更新快捷指令' },
          401,
          origin
        );
      }
      clearAuthFailures(clientKey);

      // Cooldown check (5s standard)
      const latest = await dbFetchSignals((inc) =>
        `love_signals?from_partner=eq.${quickPartner}&order=created_at.desc&limit=1${inc ? '&deleted_at=is.null' : ''}`
      );
      if (latest?.[0]?.created_at && Date.now() - Date.parse(latest[0].created_at) < 5_000) {
        return jsonResp({ ok: false, error: '电波发射太快啦，休息 5 秒再发~' }, 429, origin);
      }

      const rawPresetKey = String(body?.preset || body?.presetId || '').trim();
      let matchedPreset: { id: string; icon: string; label: string; defaultNote: string; sound: string; urgency?: string } | null = null;

      if (rawPresetKey && rawPresetKey !== 'custom') {
        const settingsRows = await dbFetch('couple_settings?id=eq.default&limit=1').catch(() => []);
        const customList = Array.isArray(settingsRows?.[0]?.custom_presets)
          ? sanitizeCustomPresets(settingsRows[0].custom_presets)
          : [];
        const fromCustom = customList.find((p) => p.id === rawPresetKey || p.label === rawPresetKey);
        if (fromCustom) {
          matchedPreset = fromCustom;
        } else if (DEFAULT_QUICK_PRESETS[rawPresetKey]) {
          matchedPreset = { id: rawPresetKey, ...DEFAULT_QUICK_PRESETS[rawPresetKey] };
        }
      }

      const rawNote = String(body?.note ?? '')
        .replace(/\r\n?/g, '\n')
        .trim()
        .slice(0, SIGNAL_NOTE_MAX_LEN);
      const noteText = rawNote || matchedPreset?.defaultNote || '';
      if (!noteText) {
        return jsonResp({ ok: false, error: '消息内容不能为空哦（请传 note 或 preset 参数）' }, 400, origin);
      }

      const urgency = resolveShortcutUrgency(body?.urgency || matchedPreset?.urgency || 'auto');
      const isSpoiler = Boolean(body?.isSpoiler);

      if (urgency === 'urgent') {
        const latestUrgent = await dbFetch(
          `love_signals?from_partner=eq.${quickPartner}&urgency=eq.urgent&deleted_at=is.null&order=created_at.desc&limit=1`
        ).catch((err) => (isMissingColumnError(err) ? [] : Promise.reject(err)));
        if (
          latestUrgent?.[0]?.created_at &&
          Date.now() - Date.parse(latestUrgent[0].created_at) < SIGNAL_URGENT_COOLDOWN_MS
        ) {
          const remainMin = Math.max(
            1,
            Math.ceil((SIGNAL_URGENT_COOLDOWN_MS - (Date.now() - Date.parse(latestUrgent[0].created_at))) / 60_000)
          );
          return jsonResp(
            { ok: false, error: `紧急呼叫冷却中，约 ${remainMin} 分钟后再试` },
            429,
            origin
          );
        }
      }

      const quickSender = PARTNER_NAMES[quickPartner];
      const quickTarget = PARTNER_NAMES[quickPartner === 'beijing' ? 'lyg' : 'beijing'];
      const signalId = `sig_${Date.now()}`;
      const createdAt = new Date().toISOString();
      const baseRow = {
        id: signalId,
        from_partner: quickPartner,
        preset_id: matchedPreset ? matchedPreset.id : 'custom',
        icon: String(body?.icon || matchedPreset?.icon || '📱').slice(0, 8),
        label: String(body?.label || matchedPreset?.label || '快捷纸条').slice(0, 20),
        note: noteText,
        hugged_back: false,
        created_at: createdAt
      };
      const fullRow = {
        ...baseRow,
        urgency,
        image_path: null,
        is_spoiler: isSpoiler
      };

      try {
        await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(fullRow) });
      } catch (err) {
        if (isMissingColumnError(err)) {
          await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(baseRow) });
        } else {
          throw err;
        }
      }

      const moodRows = await dbFetch(`couple_moods?partner_id=eq.${quickPartner}&select=icon,label&limit=1`).catch(() => []);
      const moodRow = moodRows?.[0];
      const subtitle = moodRow?.label
        ? `${quickSender.city} · ${moodRow.icon || '✨'} ${moodRow.label}`
        : `${quickSender.city} · 锁屏快捷纸条`;
      const urgencyPrefix = urgency === 'urgent' ? '🚨 ' : urgency === 'quiet' ? '🌙 ' : '';
      const pushTitle = matchedPreset
        ? `${urgencyPrefix}${baseRow.icon} ${quickSender.name}（${quickSender.nick}）发来「${baseRow.label}」`
        : `${urgencyPrefix}${quickSender.emoji} ${quickSender.name}（${quickSender.nick}）发来一条消息`;
      const copySnippet = extractCopyableFromText(noteText, isSpoiler);

      const push = await pushBarkToPartner(quickPartner, pushTitle, noteText, {
        id: signalId,
        subtitle,
        urgency,
        sound: String(body?.sound || matchedPreset?.sound || 'bell'),
        group: '双城悄悄话',
        urlPath: `#signal?sid=${encodeURIComponent(signalId)}`,
        isSpoiler,
        copy: copySnippet || undefined
      });

      const message = formatQuickSendSuccessMessage({
        targetName: quickTarget.name,
        targetNick: quickTarget.nick,
        urgency,
        barkSent: Boolean(push.sent)
      });

      return jsonResp(
        {
          ok: true,
          id: signalId,
          from: quickPartner,
          deliveredTo: quickTarget.name,
          urgency,
          barkSent: Boolean(push.sent),
          message
        },
        200,
        origin
      );
    }

    // All private read (/sync) and write endpoints require a valid Web HMAC identity token
    const auth = await verifyToken(req);
    if (!auth) {
      return jsonResp({ error: '请先输入口令认领你的身份（小狗 / 小猪）' }, 401, origin);
    }
    const partner = auth.partner;
    const sender = PARTNER_NAMES[partner];

    if (req.method === 'GET' && route === '/auth/shortcut-token') {
      try {
        const rows = await dbFetch(
          `shortcut_tokens?partner_id=eq.${partner}&select=token_prefix,created_at,last_used_at&limit=1`
        );
        const row = rows?.[0];
        return jsonResp(
          {
            ok: true,
            configured: Boolean(row),
            prefix: row ? String(row.token_prefix || '') : '',
            createdAt: row?.created_at || null,
            lastUsedAt: row?.last_used_at || null,
            schemaMigrated: true
          },
          200,
          origin
        );
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp(
            { ok: true, configured: false, prefix: '', createdAt: null, lastUsedAt: null, schemaMigrated: false },
            200,
            origin
          );
        }
        throw err;
      }
    }

    if (req.method === 'POST' && route === '/auth/shortcut-token') {
      const token = generateShortcutToken();
      const tokenHash = await hashShortcutToken(token);
      const tokenPrefix = maskShortcutToken(token);
      const createdAt = new Date().toISOString();
      try {
        await dbFetch('shortcut_tokens?on_conflict=partner_id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({
            partner_id: partner,
            token_hash: tokenHash,
            token_prefix: tokenPrefix,
            created_at: createdAt,
            last_used_at: null
          })
        });
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp(
            { error: '数据库尚未执行 M5.4 建表 SQL（缺少 shortcut_tokens 表），请先在 Supabase SQL Editor 执行建表脚本' },
            503,
            origin
          );
        }
        throw err;
      }
      return jsonResp(
        { ok: true, token, prefix: tokenPrefix, createdAt },
        200,
        origin
      );
    }

    if (req.method === 'DELETE' && route === '/auth/shortcut-token') {
      try {
        await dbFetch(`shortcut_tokens?partner_id=eq.${partner}`, { method: 'DELETE' });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'GET' && route === '/sync') {
      const weekCutoffIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
      const currentRoutineDate = getRoutineDateStr(new Date());
      const sinceRoutineDate = shiftYmd(currentRoutineDate, -14);
      const [
        moodRows,
        wishRows,
        signalRows,
        signalTotalCount,
        signalWeeklyCount,
        capsuleRows,
        letterRows,
        settingsRows,
        photoRows,
        scheduledRows,
        ticketRows,
        milestoneRows,
        dailyQaRows,
        taskRows,
        couponRows,
        redemptionRows,
        routineSchedRows,
        routineTaskRows,
        routineLogRows,
        myNoteRows,
        incomingNoteRows
      ] = await Promise.all([
        dbFetch('couple_moods?select=*'),
        dbFetch('wishes_sync?select=*&order=pinned.desc,updated_at.asc'),
        dbFetchSignals((inc) =>
          `love_signals?select=*&order=created_at.desc,id.desc&limit=${SIGNAL_PAGE_DEFAULT_LIMIT}${inc ? '&deleted_at=is.null' : ''}`
        ),
        dbCountSignals('love_signals?select=id&deleted_at=is.null', 'love_signals?select=id').catch(() => null),
        dbCountSignals(
          `love_signals?select=id&deleted_at=is.null&created_at=gte.${encodeURIComponent(weekCutoffIso)}`,
          `love_signals?select=id&created_at=gte.${encodeURIComponent(weekCutoffIso)}`
        ).catch(() => null),
        dbFetch('capsule_letters?select=*&order=created_at.desc&limit=30'),
        dbFetch('dual_letters?select=*'),
        dbFetch('couple_settings?id=eq.default&limit=1').catch(() => []),
        dbFetch('couple_photos?select=*&order=created_at.desc&limit=60').catch(() => []),
        dbFetch(
          `scheduled_signals?from_partner=eq.${partner}&status=eq.pending&order=deliver_at.asc&limit=15`
        ).catch(() => []),
        dbFetch('couple_tickets?select=*&order=sort_order.asc,created_at.asc').catch(() => null),
        dbFetch('couple_milestones?select=*&order=sort_order.asc,date.asc,created_at.asc').catch(() => null),
        dbFetch('daily_qa_entries?select=*&order=date_key.desc&limit=60').catch(() => null),
        dbFetch('couple_tasks?select=*&status=neq.cancelled&order=created_at.desc&limit=60').catch(() => null),
        dbFetch('couple_coupons?select=*&active=eq.true&order=cost.asc,created_at.asc').catch(() => null),
        dbFetch('couple_redemptions?select=*&order=created_at.desc&limit=60').catch(() => null),
        dbFetch('routine_schedules?select=*').catch(() => []),
        dbFetch('routine_tasks?active=eq.true&select=*&order=sort_order.asc,created_at.asc').catch(() => []),
        dbFetch(`routine_logs?routine_date=gte.${encodeURIComponent(sinceRoutineDate)}&select=*`).catch(() => []),
        dbFetch(`greeting_notes?from_partner=eq.${partner}&select=*&order=created_at.desc&limit=30`).catch(() => []),
        dbFetch(`greeting_notes?to_partner=eq.${partner}&sent_at=is.null&select=id`).catch(() => [])
      ]);

      const nowMs = Date.now();
      const moods: Record<string, unknown> = {};
      for (const row of moodRows || []) {
        moods[row.partner_id] = {
          icon: row.icon,
          label: row.label,
          note: row.note,
          updatedAt: row.updated_at
        };
      }

      const capsules = (capsuleRows || []).map((row: Record<string, unknown>) => {
        const unlockMs = Date.parse(String(row.unlock_at || ''));
        const unlocked = Number.isNaN(unlockMs) || nowMs >= unlockMs;
        return {
          id: row.id,
          from: row.from_partner,
          to: row.to_partner,
          title: row.title,
          sealStyle: row.seal_style,
          teaserHint: row.teaser_hint,
          unlockAt: row.unlock_at,
          body: unlocked ? row.body : '',
          isLocked: !unlocked,
          createdAt: row.created_at,
          openedAt: row.opened_at,
          receipt: row.receipt
        };
      });

      const rawSignals = Array.isArray(signalRows) ? signalRows : [];
      const signalImagePaths = rawSignals
        .map((r: Record<string, unknown>) => String(r.image_path || '').trim())
        .filter(Boolean);
      const signalImageMap = await batchSignPhotoUrls(signalImagePaths);
      const signals = rawSignals.map((row: Record<string, unknown>) => mapSignalRow(row, signalImageMap));
      const fallbackWeekly = signals.filter((s) => {
        const ts = Date.parse(s.createdAt);
        return !Number.isNaN(ts) && ts >= nowMs - 7 * 24 * 60 * 60 * 1000;
      }).length;
      const totalSignals = signalTotalCount !== null ? Math.max(signalTotalCount, signals.length) : signals.length;
      const weeklySignals = signalWeeklyCount !== null ? signalWeeklyCount : fallbackWeekly;
      const signalStats = {
        total: totalSignals,
        weekly: weeklySignals,
        hasMore: totalSignals > signals.length
      };

      const letters: Record<string, unknown> = {};
      for (const row of letterRows || []) {
        letters[row.author_id] = {
          text: row.text,
          updatedAt: row.updated_at,
          receipt: row.receipt
        };
      }

      const cfg = settingsRows?.[0];
      const nextMeet = cfg?.next_meet_date
        ? {
            date: String(cfg.next_meet_date),
            city: String(cfg.next_meet_city || '下一站待定'),
            note: String(cfg.next_meet_note || '')
          }
        : undefined;
      const customPresetsRaw = Array.isArray(cfg?.custom_presets)
        ? sanitizeCustomPresets(cfg.custom_presets)
        : [];
      const customPresets = customPresetsRaw.length ? customPresetsRaw : null;

      let profiles: Record<string, unknown> | undefined;
      if (cfg && (cfg.profiles || cfg.beijing_birthday || cfg.lyg_birthday)) {
        const rawProfiles = cfg.profiles && typeof cfg.profiles === 'object' ? cfg.profiles : {};
        profiles = {
          beijing: {
            ...(rawProfiles.beijing && typeof rawProfiles.beijing === 'object' ? rawProfiles.beijing : {}),
            ...(cfg.beijing_birthday && !rawProfiles.beijing?.birthday ? { birthday: String(cfg.beijing_birthday) } : {})
          },
          lyg: {
            ...(rawProfiles.lyg && typeof rawProfiles.lyg === 'object' ? rawProfiles.lyg : {}),
            ...(cfg.lyg_birthday && !rawProfiles.lyg?.birthday ? { birthday: String(cfg.lyg_birthday) } : {})
          }
        };
      }

      const rawScheduled = Array.isArray(scheduledRows) ? scheduledRows : [];
      const scheduledImgMap = await batchSignPhotoUrls(
        rawScheduled.map((r: Record<string, unknown>) => String(r.image_path || '').trim()).filter(Boolean)
      );
      const scheduledSignals = rawScheduled.map((row: Record<string, unknown>) =>
        mapScheduledSignalRow(row, scheduledImgMap)
      );

      const rawWishes = Array.isArray(wishRows) ? wishRows : [];
      const wishPhotoPaths = rawWishes
        .map((r: Record<string, unknown>) => String(r.photo_path || '').trim())
        .filter((p) => isPrivateBucketPhotoPath(p));
      const wishPhotoMap = await batchSignPhotoUrls(wishPhotoPaths);
      const wishes = rawWishes.map((row: Record<string, unknown>) => {
        const photoPath = String(row.photo_path || '').trim();
        const photoUrl = isPrivateBucketPhotoPath(photoPath)
          ? wishPhotoMap.get(photoPath) || ''
          : photoPath.startsWith('./images/') || /^https?:\/\//i.test(photoPath)
            ? photoPath
            : '';
        return {
          id: String(row.id || ''),
          text: String(row.text || ''),
          done: Boolean(row.done),
          pinned: Boolean(row.pinned),
          author: String(row.author || 'both'),
          createdAt: String(row.created_at || ''),
          doneAt: row.done_at ? String(row.done_at) : null,
          tags: Array.isArray(row.tags) ? row.tags : [],
          photoId: String(row.photo_id || ''),
          photoPath,
          photoUrl,
          memoryNote: String(row.memory_note || '')
        };
      });

      const rawPhotos = Array.isArray(photoRows) ? photoRows : [];
      const signedMap = await batchSignPhotoUrls(
        rawPhotos.map((r: Record<string, unknown>) => String(r.storage_path || ''))
      );
      const cloudPhotos = rawPhotos
        .map((row: Record<string, unknown>) => {
          const storagePath = String(row.storage_path || '');
          const signedUrl = signedMap.get(storagePath) || '';
          const city = String(row.city || '双城');
          return {
            id: String(row.id),
            storagePath,
            city,
            date: String(row.photo_date || ''),
            title: String(row.title || '双城合影'),
            caption: String(row.caption || row.title || ''),
            uploadedBy: row.uploaded_by === 'lyg' ? 'lyg' : 'beijing',
            createdAt: String(row.created_at || ''),
            path: signedUrl,
            isCloud: true,
            tags: [city]
          };
        })
        .filter((p) => Boolean(p.path));

      const tickets = Array.isArray(ticketRows)
        ? ticketRows.map((row: Record<string, unknown>) => mapTicketRow(row))
        : undefined;

      const milestones = Array.isArray(milestoneRows)
        ? milestoneRows.map((row: Record<string, unknown>) => mapMilestoneRow(row))
        : undefined;

      const todayKey = getBeijingDateKey();
      let dailyQa: Record<string, unknown> | undefined;
      let bjQaCount = 0;
      let lygQaCount = 0;
      if (Array.isArray(dailyQaRows)) {
        const todayRow =
          dailyQaRows.find((r: Record<string, unknown>) => String(r.date_key) === todayKey) || null;
        bjQaCount = dailyQaRows.filter((r: Record<string, unknown>) => Boolean(r.beijing_answered_at)).length;
        lygQaCount = dailyQaRows.filter((r: Record<string, unknown>) => Boolean(r.lyg_answered_at)).length;
        const history = dailyQaRows
          .filter((r: Record<string, unknown>) => String(r.date_key) !== todayKey && r.beijing_answer && r.lyg_answer)
          .slice(0, 15)
          .map((r: Record<string, unknown>) => formatDailyQaForPartner(r, partner));
        dailyQa = {
          today: formatDailyQaForPartner(todayRow, partner, todayKey),
          history
        };
      }

      let shop: Record<string, unknown> | undefined;
      if (Array.isArray(taskRows) || Array.isArray(couponRows) || Array.isArray(redemptionRows)) {
        const rawTasks = Array.isArray(taskRows) ? taskRows : [];
        const rawCoupons = Array.isArray(couponRows) && couponRows.length ? couponRows : DEFAULT_COUPONS_SEED;
        const rawRedemptions = Array.isArray(redemptionRows) ? redemptionRows : [];
        shop = {
          wallets: {
            beijing: computePartnerWallet({
              partner: 'beijing',
              tasks: rawTasks,
              redemptions: rawRedemptions,
              qaAnsweredCount: bjQaCount
            }),
            lyg: computePartnerWallet({
              partner: 'lyg',
              tasks: rawTasks,
              redemptions: rawRedemptions,
              qaAnsweredCount: lygQaCount
            })
          },
          tasks: rawTasks.map((r: Record<string, unknown>) => mapTaskRow(r)),
          coupons: rawCoupons.map((r: Record<string, unknown>) => mapCouponRow(r)),
          redemptions: rawRedemptions.map((r: Record<string, unknown>) => mapRedemptionRow(r))
        };
      }

      const routineSchedules = {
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
      for (const row of routineSchedRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        routineSchedules[pid] = {
          partnerId: pid,
          morningEnabled: row.morning_enabled !== false,
          morningTime: normalizeHhmm(row.morning_time, routineSchedules[pid].morningTime),
          nightEnabled: row.night_enabled !== false,
          nightTime: normalizeHhmm(row.night_time, routineSchedules[pid].nightTime),
          includeWeather: row.include_weather !== false,
          includeCheckinSummary: pid === 'lyg' ? false : Boolean(row.include_checkin_summary),
          nightSilent: Boolean(row.night_silent),
          pauseUntil: row.pause_until ? String(row.pause_until) : null,
          updatedAt: String(row.updated_at || '')
        };
      }

      const routineTasksByPartner: Record<PartnerId, Array<Record<string, unknown>>> = { beijing: [], lyg: [] };
      for (const row of routineTaskRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        routineTasksByPartner[pid].push({
          id: String(row.id),
          partnerId: pid,
          icon: String(row.icon || '✅'),
          title: String(row.title || ''),
          sortOrder: Number(row.sort_order ?? 0),
          active: row.active !== false
        });
      }
      if (!routineTasksByPartner.beijing.length) {
        routineTasksByPartner.beijing = DEFAULT_TASKS_DB.beijing.map((t) => ({
          id: t.id,
          partnerId: t.partner_id,
          icon: t.icon,
          title: t.title,
          sortOrder: t.sort_order,
          active: t.active
        }));
      }
      if (!routineTasksByPartner.lyg.length) {
        routineTasksByPartner.lyg = DEFAULT_TASKS_DB.lyg.map((t) => ({
          id: t.id,
          partnerId: t.partner_id,
          icon: t.icon,
          title: t.title,
          sortOrder: t.sort_order,
          active: t.active
        }));
      }

      const routineLogsMap: Record<string, unknown> = {};
      for (const row of routineLogRows || []) {
        const pid: PartnerId = row.partner_id === 'lyg' ? 'lyg' : 'beijing';
        const rDate = String(row.routine_date || '');
        if (!rDate) continue;
        routineLogsMap[`${rDate}:${pid}`] = {
          routineDate: rDate,
          partnerId: pid,
          completedMap: row.completed_map && typeof row.completed_map === 'object' ? row.completed_map : {},
          dailyFocus: String(row.daily_focus || ''),
          updatedAt: String(row.updated_at || '')
        };
      }

      const myRoutineNotes = (myNoteRows || []).map((row: Record<string, unknown>) => ({
        id: String(row.id),
        fromPartner: row.from_partner === 'lyg' ? 'lyg' : 'beijing',
        toPartner: row.to_partner === 'lyg' ? 'lyg' : 'beijing',
        slot: row.slot === 'night' ? 'night' : 'morning',
        content: String(row.content || ''),
        targetDate: row.target_date ? String(row.target_date) : null,
        sentAt: row.sent_at ? String(row.sent_at) : null,
        createdAt: String(row.created_at || '')
      }));

      const routine = {
        routineDate: currentRoutineDate,
        schedules: routineSchedules,
        tasks: routineTasksByPartner,
        logs: routineLogsMap,
        myNotes: myRoutineNotes,
        incomingPendingCount: Array.isArray(incomingNoteRows) ? incomingNoteRows.length : 0
      };

      const refreshedToken = auth.shouldRefresh ? await createToken(partner) : undefined;
      return jsonResp(
        {
          ok: true,
          partner,
          refreshedToken,
          nextMeet,
          profiles,
          tickets,
          milestones,
          moods,
          wishes,
          signals,
          signalStats,
          customPresets,
          scheduledSignals,
          capsules,
          letters,
          cloudPhotos,
          dailyQa,
          shop,
          routine
        },
        200,
        origin
      );
    }

    if (req.method === 'GET' && route === '/signals') {
      const sid = (url.searchParams.get('sid') || '').trim();
      if (sid) {
        const rows = await dbFetchSignals((inc) =>
          buildSignalsQueryPath({ sid, includeDeletedFilter: inc })
        );
        const rawList = Array.isArray(rows) ? rows : [];
        const imgMap = await batchSignPhotoUrls(
          rawList.map((r: Record<string, unknown>) => String(r.image_path || '').trim()).filter(Boolean)
        );
        const signals = rawList.map((row: Record<string, unknown>) => mapSignalRow(row, imgMap));
        return jsonResp(
          {
            ok: true,
            signals,
            hasMore: false,
            nextCursor: null
          },
          200,
          origin
        );
      }

      const before = (url.searchParams.get('before') || '').trim();
      const limit = clampSignalsLimit(Number(url.searchParams.get('limit') || SIGNAL_PAGE_DEFAULT_LIMIT));
      const fromParam = (url.searchParams.get('from') || '').trim();
      const from = fromParam === 'beijing' || fromParam === 'lyg' ? fromParam : '';
      const q = (url.searchParams.get('q') || '').trim();

      const needTotalMatched = !before && Boolean(from || q);
      const [rows, totalMatched] = await Promise.all([
        dbFetchSignals((inc) =>
          buildSignalsQueryPath({ before, limit, from, q, includeDeletedFilter: inc })
        ),
        needTotalMatched
          ? dbCountSignals(
              buildSignalsCountPath({ from, q, includeDeletedFilter: true }),
              buildSignalsCountPath({ from, q, includeDeletedFilter: false })
            ).catch(() => null)
          : Promise.resolve(null)
      ]);

      const rawList = Array.isArray(rows) ? rows : [];
      const hasMore = rawList.length > limit;
      const sliced = hasMore ? rawList.slice(0, limit) : rawList;
      const imgMap = await batchSignPhotoUrls(
        sliced.map((r: Record<string, unknown>) => String(r.image_path || '').trim()).filter(Boolean)
      );
      const signals = sliced.map((row: Record<string, unknown>) => mapSignalRow(row, imgMap));
      const nextCursor = hasMore && signals.length > 0 ? signals[signals.length - 1].createdAt : null;

      return jsonResp(
        {
          ok: true,
          signals,
          hasMore,
          nextCursor,
          ...(totalMatched !== null ? { totalMatched } : {})
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/signals/upload-url') {
      const body = await req.json().catch(() => ({}));
      const mimeType = String(body?.mimeType || 'image/jpeg').toLowerCase();
      const allowedExt: Record<string, string> = {
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
      };
      const ext = allowedExt[mimeType];
      if (!ext) {
        return jsonResp({ error: '仅支持 JPG / PNG / WebP 格式图片' }, 400, origin);
      }

      const randBytes = new Uint8Array(4);
      crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const id = `sigimg_${Date.now()}_${randHex}`;
      const storagePath = `signals/${partner}/${id}.${ext}`;

      const signed = await storageFetch(`object/upload/sign/${PHOTO_BUCKET}/${storagePath}`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const uploadUrl = toFullStorageUrl(signed?.url || '');
      if (!uploadUrl) {
        return jsonResp({ error: '签发信号附图上传地址失败，请确认已建好 couple-photos 私有桶' }, 500, origin);
      }

      return jsonResp(
        {
          ok: true,
          id,
          storagePath,
          uploadUrl,
          token: signed?.token || '',
          contentType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/photos/upload-url') {
      const body = await req.json().catch(() => ({}));
      const mimeType = String(body?.mimeType || 'image/webp').toLowerCase();
      const allowedExt: Record<string, string> = {
        'image/webp': 'webp',
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/png': 'png'
      };
      const ext = allowedExt[mimeType];
      if (!ext) {
        return jsonResp({ error: '仅支持 WebP / JPG / PNG 格式图片' }, 400, origin);
      }

      const randBytes = new Uint8Array(4);
      crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const id = `cp_${Date.now()}_${randHex}`;
      const storagePath = `${partner}/${id}.${ext}`;

      const signed = await storageFetch(`object/upload/sign/${PHOTO_BUCKET}/${storagePath}`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const uploadUrl = toFullStorageUrl(signed?.url || '');
      if (!uploadUrl) {
        return jsonResp({ error: '签发云端上传地址失败，请确认已建好 couple-photos 私有桶' }, 500, origin);
      }

      return jsonResp(
        {
          ok: true,
          id,
          storagePath,
          uploadUrl,
          token: signed?.token || '',
          contentType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/photos') {
      const { id, storagePath, city, date, title, caption } = await req.json();
      const cleanPath = String(storagePath || '').trim();
      if (!cleanPath || cleanPath.includes('..') || !cleanPath.startsWith(`${partner}/`)) {
        return jsonResp({ error: '无效的照片存储路径' }, 400, origin);
      }
      const cleanTitle = String(title || '').trim().slice(0, 40) || '双城新合影';
      const cleanCity = String(city || '双城').trim().slice(0, 16) || '双城';
      const cleanDate = String(date || new Date().toISOString().slice(0, 10).replace(/-/g, '.')).trim().slice(0, 20);
      const cleanCaption = String(caption || cleanTitle).trim().slice(0, 140);
      const cleanId = String(id || `cp_${Date.now()}`).trim().slice(0, 48);

      const row = {
        id: cleanId,
        storage_path: cleanPath,
        city: cleanCity,
        photo_date: cleanDate,
        title: cleanTitle,
        caption: cleanCaption,
        uploaded_by: partner,
        created_at: new Date().toISOString()
      };

      await dbFetch('couple_photos?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row)
      });

      const signedMap = await batchSignPhotoUrls([cleanPath]);
      const signedUrl = signedMap.get(cleanPath) || '';

      const barkGalleryImg = !cleanPath.endsWith('.webp')
        ? (await batchSignPhotoUrls([cleanPath], SIGNAL_IMAGE_BARK_TTL_SEC)).get(cleanPath) || ''
        : '';
      await pushBarkToPartner(
        partner,
        `📸 ${sender.emoji} ${sender.name}上传了一张新合影`,
        `${cleanCity} · 《${cleanTitle}》${cleanCaption && cleanCaption !== cleanTitle ? ` · ${cleanCaption}` : ''}`,
        {
          sound: 'minuet',
          urlPath: '#gallery',
          group: '双城影集',
          subtitle: `${sender.city} · 新增云端回忆`,
          imageUrl: barkGalleryImg || undefined
        }
      );

      return jsonResp(
        {
          ok: true,
          photo: {
            id: row.id,
            storagePath: row.storage_path,
            city: row.city,
            date: row.photo_date,
            title: row.title,
            caption: row.caption,
            uploadedBy: row.uploaded_by,
            createdAt: row.created_at,
            path: signedUrl,
            isCloud: true,
            tags: [row.city]
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'DELETE' && route.startsWith('/photos/')) {
      const id = decodeURIComponent(route.replace('/photos/', ''));
      const targetId = encodeURIComponent(id);
      const rows = await dbFetch(`couple_photos?id=eq.${targetId}&select=id,storage_path&limit=1`);
      const row = rows?.[0];
      if (!row) {
        return jsonResp({ error: '未找到该张云端照片' }, 404, origin);
      }
      if (row.storage_path) {
        await storageFetch(`object/${PHOTO_BUCKET}`, {
          method: 'DELETE',
          body: JSON.stringify({ prefixes: [String(row.storage_path)] })
        }).catch(() => null);
      }
      await dbFetch(`couple_photos?id=eq.${targetId}`, { method: 'DELETE' });
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/settings/next-meet') {
      const { date, city, note } = await req.json();
      const cleanDate = String(date || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDate)) {
        return jsonResp({ error: '请选择有效的见面日期 (YYYY-MM-DD)' }, 400, origin);
      }
      const cleanCity = String(city || '下一站待定').trim().slice(0, 40);
      const cleanNote = String(note || '').trim().slice(0, 80);

      await dbFetch('couple_settings?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          id: 'default',
          next_meet_date: cleanDate,
          next_meet_city: cleanCity,
          next_meet_note: cleanNote,
          updated_by: partner,
          updated_at: new Date().toISOString()
        })
      });
      await pushBarkToPartner(
        partner,
        `🗓️ ${sender.emoji} ${sender.name}更新了下一次见面计划`,
        `${cleanDate} · 下一站「${cleanCity}」，期待重逢 🚄`,
        {
          sound: 'minuet',
          urlPath: '#hero',
          group: '双城动态',
          subtitle: `${sender.city} · 重逢倒计时已同步`
        }
      );
      return jsonResp({ ok: true, nextMeet: { date: cleanDate, city: cleanCity, note: cleanNote } }, 200, origin);
    }

    if (req.method === 'POST' && route === '/mood') {
      const { icon, label, note } = await req.json();
      await dbFetch('couple_moods?on_conflict=partner_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          partner_id: partner,
          icon: String(icon || '✨').slice(0, 8),
          label: String(label || '心情不错').slice(0, 20),
          note: String(note || '').slice(0, 40),
          updated_at: new Date().toISOString()
        })
      });
      await pushBarkToPartner(
        partner,
        `${sender.emoji} ${sender.name}更新了今日心情`,
        `${icon || '✨'} ${label}${note ? ` · ${note}` : ''}`,
        {
          sound: 'minuet',
          urlPath: '#about',
          group: '双城动态',
          subtitle: `${sender.city} · 实时状态贴纸`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/signals') {
      // 5s cooldown check (aligned with frontend)
      const latest = await dbFetchSignals((inc) =>
        `love_signals?from_partner=eq.${partner}&order=created_at.desc&limit=1${inc ? '&deleted_at=is.null' : ''}`
      );
      if (latest?.[0]?.created_at && Date.now() - Date.parse(latest[0].created_at) < 5_000) {
        return jsonResp({ error: '电波发射太快啦，休息 5 秒再戳~' }, 429, origin);
      }

      const payload = await req.json();
      const { id, presetId, icon, label, note, sound } = payload;
      const urgency = normalizeUrgencyValue(payload?.urgency);
      const isSpoiler = Boolean(payload?.isSpoiler);
      const rawImagePath = String(payload?.imagePath || '').trim();
      const rawReplyToId = String(payload?.replyToId || '').trim();
      if (rawImagePath && (rawImagePath.includes('..') || !rawImagePath.startsWith(`signals/${partner}/`))) {
        return jsonResp({ error: '无效的信号附图路径' }, 400, origin);
      }

      // Independent 5-minute cooldown for urgent ring calls
      if (urgency === 'urgent') {
        const latestUrgent = await dbFetch(
          `love_signals?from_partner=eq.${partner}&urgency=eq.urgent&deleted_at=is.null&order=created_at.desc&limit=1`
        ).catch((err) => (isMissingColumnError(err) ? [] : Promise.reject(err)));
        if (
          latestUrgent?.[0]?.created_at &&
          Date.now() - Date.parse(latestUrgent[0].created_at) < SIGNAL_URGENT_COOLDOWN_MS
        ) {
          const remainMin = Math.max(
            1,
            Math.ceil((SIGNAL_URGENT_COOLDOWN_MS - (Date.now() - Date.parse(latestUrgent[0].created_at))) / 60_000)
          );
          return jsonResp(
            { error: `紧急呼叫冷却中，约 ${remainMin} 分钟后再试（可先切「普通」模式发送）` },
            429,
            origin
          );
        }
      }

      // Server-side verified reply preview (never exposes spoiler text)
      let replyPreview: { id: string; from: 'beijing' | 'lyg'; label: string; note: string } | null = null;
      if (rawReplyToId) {
        const refRows = await dbFetchSignals((inc) =>
          `love_signals?id=eq.${encodeURIComponent(rawReplyToId)}&select=id,from_partner,label,note${inc ? ',is_spoiler&deleted_at=is.null' : ''}&limit=1`
        ).catch(() => []);
        const ref = refRows?.[0];
        if (ref?.id) {
          replyPreview = {
            id: String(ref.id),
            from: ref.from_partner === 'lyg' ? 'lyg' : 'beijing',
            label: String(ref.label || '悄悄话').slice(0, 20),
            note: ref.is_spoiler
              ? '🔒 隐私盲盒纸条'
              : String(ref.note || '').replace(/\r\n?/g, ' ').trim().slice(0, 60)
          };
        }
      }

      const isCustom = String(presetId || '') === 'custom';
      const normalizedNote = String(note || '')
        .replace(/\r\n?/g, '\n')
        .trim()
        .slice(0, SIGNAL_NOTE_MAX_LEN);
      const createdAt = new Date().toISOString();
      const baseRow = {
        id: String(id || `sig_${Date.now()}`),
        from_partner: partner,
        preset_id: String(presetId || 'miss'),
        icon: String(icon || (isCustom ? '💬' : '🐾')).slice(0, 8),
        label: String(label || (isCustom ? '悄悄话' : '突然想你')).slice(0, 20),
        note: normalizedNote,
        hugged_back: false,
        created_at: createdAt
      };
      const m52Row = {
        ...baseRow,
        urgency,
        image_path: rawImagePath || null,
        is_spoiler: isSpoiler
      };
      const fullRow = {
        ...m52Row,
        reply_to_id: replyPreview ? replyPreview.id : null,
        reply_preview: replyPreview
      };

      let schemaMigrated = true;
      try {
        await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(fullRow) });
      } catch (err) {
        if (isMissingColumnError(err)) {
          schemaMigrated = false;
          try {
            await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(m52Row) });
          } catch (err2) {
            if (isMissingColumnError(err2)) {
              await dbFetch('love_signals', { method: 'POST', body: JSON.stringify(baseRow) });
            } else {
              throw err2;
            }
          }
        } else {
          throw err;
        }
      }

      // Fetch sender's current mood for rich Bark subtitle + sign image URLs in parallel
      const [moodRows, clientImgMap, barkImgMap] = await Promise.all([
        dbFetch(`couple_moods?partner_id=eq.${partner}&select=icon,label&limit=1`).catch(() => []),
        rawImagePath ? batchSignPhotoUrls([rawImagePath], PHOTO_SIGNED_TTL_SEC) : Promise.resolve(new Map<string, string>()),
        rawImagePath && !isSpoiler
          ? batchSignPhotoUrls([rawImagePath], SIGNAL_IMAGE_BARK_TTL_SEC)
          : Promise.resolve(new Map<string, string>())
      ]);

      const moodRow = moodRows?.[0];
      const replySnippet = replyPreview ? (replyPreview.note || replyPreview.label).slice(0, 24) : '';
      const subtitle = replyPreview
        ? `回复：${replySnippet}`
        : moodRow?.label
          ? `${sender.city} · ${moodRow.icon || '✨'} ${moodRow.label}`
          : `来自${sender.city}的双城电波`;
      const clientImageUrl = rawImagePath ? clientImgMap.get(rawImagePath) || '' : '';
      const barkImageUrl = rawImagePath && !isSpoiler ? barkImgMap.get(rawImagePath) || '' : '';

      const urgencyPrefix = urgency === 'urgent' ? '🚨 ' : urgency === 'quiet' ? '🌙 ' : '';
      const pushTitle = replyPreview
        ? `${urgencyPrefix}${sender.emoji} ${sender.name}（${sender.nick}）回复了你`
        : isCustom
          ? `${urgencyPrefix}${sender.emoji} ${sender.name}（${sender.nick}）发来一条消息`
          : `${urgencyPrefix}${baseRow.icon} ${sender.name}（${sender.nick}）发来「${baseRow.label}」`;
      const copySnippet = extractCopyableFromText(baseRow.note, isSpoiler);

      const push = await pushBarkToPartner(
        partner,
        pushTitle,
        baseRow.note || (rawImagePath ? '发来了一张随手拍，下拉查看图片 📷' : '点开双城纪念册给 TA 回一个抱抱吧~'),
        {
          id: baseRow.id,
          subtitle,
          urgency,
          sound: String(sound || 'bell'),
          group: '双城悄悄话',
          urlPath: `#signal?sid=${encodeURIComponent(baseRow.id)}`,
          imageUrl: barkImageUrl || undefined,
          isSpoiler,
          copy: copySnippet || undefined
        }
      );

      return jsonResp(
        {
          ok: true,
          push,
          schemaMigrated,
          signal: mapSignalRow(fullRow, new Map(rawImagePath && clientImageUrl ? [[rawImagePath, clientImageUrl]] : []))
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/signals/react') {
      const { id, emoji } = await req.json();
      const rawId = String(id || '').trim();
      const cleanEmoji = String(emoji || '').trim();
      if (!rawId || !(SIGNAL_REACTION_EMOJIS as readonly string[]).includes(cleanEmoji)) {
        return jsonResp({ error: '无效的消息或表情回应' }, 400, origin);
      }
      const targetId = encodeURIComponent(rawId);

      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = await dbFetch(
          `love_signals?id=eq.${targetId}&select=id,from_partner,note,is_spoiler,hugged_back,reactions&limit=1`
        );
      } catch (err) {
        if (isMissingColumnError(err)) {
          return jsonResp(
            { error: '数据库尚未执行 M5.3 增量 SQL（缺少 reactions 列），执行后即可使用多表情回应' },
            503,
            origin
          );
        }
        throw err;
      }

      const row = rows?.[0];
      if (!row) {
        return jsonResp({ error: '未找到对应的悄悄话' }, 404, origin);
      }

      const toggled = toggleReactionRows(row.reactions, cleanEmoji, partner);
      const hasPartnerHug = toggled.reactions.some(
        (r) => r.emoji === '🫂' && r.by !== row.from_partner
      );
      const nextHuggedBack = Boolean(row.hugged_back) || hasPartnerHug;

      await dbFetch(`love_signals?id=eq.${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          reactions: toggled.reactions,
          hugged_back: nextHuggedBack
        })
      });

      if (toggled.added && row.from_partner !== partner) {
        const preview = row.is_spoiler
          ? '你的神秘刮刮纸条'
          : `「${String(row.note || '双城悄悄话').replace(/\r\n?/g, ' ').slice(0, 28)}」`;
        await pushBarkToPartner(
          partner,
          `${cleanEmoji} ${sender.name}（${sender.nick}）贴了一个 ${cleanEmoji}`,
          `回应了${preview}`,
          {
            urgency: cleanEmoji === '🫂' ? 'normal' : 'quiet',
            sound: cleanEmoji === '🫂' ? 'glass' : 'silence',
            group: '双城悄悄话',
            subtitle: `${sender.city} · 轻量表情回应`,
            urlPath: `#signal?sid=${encodeURIComponent(String(row.id))}`
          }
        );
      }

      return jsonResp(
        {
          ok: true,
          id: String(row.id),
          added: toggled.added,
          reactions: toggled.reactions,
          huggedBack: nextHuggedBack
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/signals/read') {
      const body = await req.json().catch(() => ({}));
      const otherPartner: 'beijing' | 'lyg' = partner === 'beijing' ? 'lyg' : 'beijing';
      const nowIso = new Date().toISOString();
      const upToRaw = String(body?.upTo || '').trim();
      const upToClause =
        upToRaw && !Number.isNaN(Date.parse(upToRaw))
          ? `&created_at=lte.${encodeURIComponent(new Date(upToRaw).toISOString())}`
          : '';
      try {
        const updatedRows = await dbFetch(
          `love_signals?from_partner=eq.${otherPartner}&read_at=is.null&deleted_at=is.null${upToClause}`,
          {
            method: 'PATCH',
            headers: { Prefer: 'return=representation' },
            body: JSON.stringify({ read_at: nowIso })
          }
        );
        return jsonResp(
          {
            ok: true,
            readAt: nowIso,
            updated: Array.isArray(updatedRows) ? updatedRows.length : 0,
            schemaMigrated: true
          },
          200,
          origin
        );
      } catch (err) {
        if (isMissingColumnError(err)) {
          return jsonResp({ ok: true, readAt: nowIso, updated: 0, schemaMigrated: false }, 200, origin);
        }
        throw err;
      }
    }

    if (req.method === 'POST' && route === '/settings/signal-presets') {
      const body = await req.json().catch(() => ({}));
      const cleaned = sanitizeCustomPresets(body?.presets);
      if (!cleaned.length) {
        return jsonResp({ error: '至少需要保留 1 个快捷暗号哦~' }, 400, origin);
      }
      try {
        await dbFetch('couple_settings?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify({
            id: 'default',
            custom_presets: cleaned,
            updated_by: partner,
            updated_at: new Date().toISOString()
          })
        });
      } catch (err) {
        if (isMissingColumnError(err)) {
          return jsonResp(
            { error: '数据库尚未执行 M5.3 增量 SQL（couple_settings 缺少 custom_presets 列），执行后即可云端同步暗号' },
            503,
            origin
          );
        }
        throw err;
      }

      await pushBarkToPartner(
        partner,
        `✨ ${sender.emoji} ${sender.name}更新了双城快捷暗号`,
        `现在共有 ${cleaned.length} 个专属快捷暗号，打开纪念册试试看~`,
        {
          urgency: 'quiet',
          sound: 'silence',
          group: '双城动态',
          urlPath: '#signal'
        }
      );

      return jsonResp({ ok: true, customPresets: cleaned }, 200, origin);
    }

    if (req.method === 'POST' && route === '/signals/schedule') {
      const payload = await req.json().catch(() => ({}));
      const deliverMs = Date.parse(String(payload?.deliverAt || '').trim());
      const nowMs = Date.now();
      if (Number.isNaN(deliverMs) || deliverMs < nowMs + 60_000) {
        return jsonResp({ error: '定时投递时间至少需要在 1 分钟以后哦~' }, 400, origin);
      }
      if (deliverMs > nowMs + 30 * 24 * 60 * 60 * 1000) {
        return jsonResp({ error: '定时小纸条最长支持提前 30 天（更远的请用火漆时光胶囊）' }, 400, origin);
      }

      const rawImagePath = String(payload?.imagePath || '').trim();
      if (rawImagePath && (rawImagePath.includes('..') || !rawImagePath.startsWith(`signals/${partner}/`))) {
        return jsonResp({ error: '无效的信号附图路径' }, 400, origin);
      }

      const normalizedNote = String(payload?.note || '')
        .replace(/\r\n?/g, '\n')
        .trim()
        .slice(0, SIGNAL_NOTE_MAX_LEN);
      if (!normalizedNote && !rawImagePath) {
        return jsonResp({ error: '请先写下定时纸条内容或附一张图片~' }, 400, origin);
      }

      try {
        const pendingRows = await dbFetch(
          `scheduled_signals?from_partner=eq.${partner}&status=eq.pending&select=id`
        );
        if (Array.isArray(pendingRows) && pendingRows.length >= MAX_PENDING_SCHEDULED) {
          return jsonResp({ error: `每人最多同时排队 ${MAX_PENDING_SCHEDULED} 条待投递定时纸条哦~` }, 400, origin);
        }

        const row = {
          id: String(payload?.id || `sch_${Date.now()}`),
          from_partner: partner,
          preset_id: String(payload?.presetId || 'custom'),
          icon: String(payload?.icon || '⏰').slice(0, 8),
          label: String(payload?.label || '定时纸条').slice(0, 20),
          note: normalizedNote,
          urgency: normalizeUrgencyValue(payload?.urgency),
          image_path: rawImagePath || null,
          is_spoiler: Boolean(payload?.isSpoiler),
          deliver_at: new Date(deliverMs).toISOString(),
          status: 'pending',
          created_at: new Date().toISOString()
        };

        await dbFetch('scheduled_signals', { method: 'POST', body: JSON.stringify(row) });
        const imgMap = rawImagePath ? await batchSignPhotoUrls([rawImagePath]) : new Map<string, string>();
        return jsonResp({ ok: true, scheduled: mapScheduledSignalRow(row, imgMap) }, 200, origin);
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp(
            { error: '数据库尚未执行 M5.3 建表 SQL（缺少 scheduled_signals 表），执行后即可使用定时小纸条' },
            503,
            origin
          );
        }
        throw err;
      }
    }

    if (req.method === 'DELETE' && route.startsWith('/signals/schedule/')) {
      const rawId = decodeURIComponent(route.replace('/signals/schedule/', '')).trim();
      if (!rawId) return jsonResp({ error: '缺少定时纸条 ID' }, 400, origin);
      const targetId = encodeURIComponent(rawId);

      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = await dbFetch(
          `scheduled_signals?id=eq.${targetId}&select=id,from_partner,status,image_path&limit=1`
        );
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未建立 scheduled_signals 表' }, 503, origin);
        }
        throw err;
      }

      const row = rows?.[0];
      if (!row) return jsonResp({ error: '未找到该条定时纸条' }, 404, origin);
      if (row.from_partner !== partner) return jsonResp({ error: '只能取消自己设定的定时纸条哦~' }, 403, origin);
      if (row.status !== 'pending') return jsonResp({ error: '该条定时纸条已投递或已取消' }, 409, origin);

      await dbFetch(`scheduled_signals?id=eq.${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'cancelled' })
      });
      if (row.image_path) {
        await storageFetch(`object/${PHOTO_BUCKET}`, {
          method: 'DELETE',
          body: JSON.stringify({ prefixes: [String(row.image_path)] })
        }).catch(() => null);
      }

      return jsonResp({ ok: true, id: String(row.id) }, 200, origin);
    }

    if (req.method === 'POST' && route === '/signals/recall') {
      const { id } = await req.json();
      const rawId = String(id || '').trim();
      if (!rawId) {
        return jsonResp({ error: '缺少待撤回的消息 ID' }, 400, origin);
      }
      const targetId = encodeURIComponent(rawId);

      let existing: Array<Record<string, unknown>> = [];
      try {
        existing = await dbFetch(
          `love_signals?id=eq.${targetId}&select=id,from_partner,image_path,deleted_at&limit=1`
        );
      } catch (err) {
        if (isMissingColumnError(err)) {
          return jsonResp(
            { error: '数据库尚未执行 M5.2 增量 SQL（缺少 deleted_at 列），执行后即可使用撤回功能' },
            503,
            origin
          );
        }
        throw err;
      }

      const row = existing?.[0];
      if (!row || row.deleted_at) {
        return jsonResp({ error: '该条消息不存在或已被撤回' }, 404, origin);
      }
      if (row.from_partner !== partner) {
        return jsonResp({ error: '只能撤回自己发出的悄悄话哦~' }, 403, origin);
      }

      await dbFetch(`love_signals?id=eq.${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ deleted_at: new Date().toISOString() })
      });

      if (row.image_path) {
        await storageFetch(`object/${PHOTO_BUCKET}`, {
          method: 'DELETE',
          body: JSON.stringify({ prefixes: [String(row.image_path)] })
        }).catch(() => null);
      }

      const targetPartner: 'beijing' | 'lyg' = partner === 'beijing' ? 'lyg' : 'beijing';
      const recallPush = await sendBarkRecall(getBarkKeys()[targetPartner], String(row.id));
      return jsonResp({ ok: true, id: String(row.id), recallPush }, 200, origin);
    }

    if (req.method === 'POST' && route === '/signals/hug') {
      const { id } = await req.json();
      const targetId = encodeURIComponent(String(id || ''));
      const existing = await dbFetch(`love_signals?id=eq.${targetId}&select=id,from_partner,hugged_back&limit=1`);
      if (!existing?.[0]) {
        return jsonResp({ error: '未找到对应的心动电波' }, 404, origin);
      }
      if (existing[0].from_partner === partner) {
        return jsonResp({ error: '不能回抱自己发出的消息哦~' }, 400, origin);
      }
      // Sync '🫂' reaction when M5.3 column exists; otherwise keep pure hugged_back patch
      const withReactions = await dbFetch(`love_signals?id=eq.${targetId}&select=reactions&limit=1`).catch(() => null);
      if (withReactions?.[0] && Array.isArray(withReactions[0].reactions)) {
        const currentReactions = withReactions[0].reactions;
        const alreadyHugged = currentReactions.some(
          (r: Record<string, unknown>) => r?.emoji === '🫂' && r?.by === partner
        );
        const nextReactions = alreadyHugged
          ? currentReactions
          : [...currentReactions, { emoji: '🫂', by: partner, at: new Date().toISOString() }];
        await dbFetch(`love_signals?id=eq.${targetId}`, {
          method: 'PATCH',
          body: JSON.stringify({ hugged_back: true, reactions: nextReactions })
        });
      } else {
        await dbFetch(`love_signals?id=eq.${targetId}`, {
          method: 'PATCH',
          body: JSON.stringify({ hugged_back: true })
        });
      }
      await pushBarkToPartner(
        partner,
        `🫂 ${sender.name}（${sender.nick}）回抱了你！`,
        '跨越 740 公里的双向奔赴已送达 💓',
        {
          sound: 'glass',
          group: '双城悄悄话',
          subtitle: `${sender.city} · 已收到你的思念`,
          urlPath: `#signal?sid=${encodeURIComponent(String(existing[0].id))}`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/wishes') {
      const { id, text, pinned, tags } = await req.json();
      const row = {
        id: String(id || `w_${Date.now()}`),
        text: String(text || '').trim().slice(0, 120),
        done: false,
        pinned: Boolean(pinned),
        author: partner,
        created_at: new Date().toISOString().slice(0, 10),
        done_at: null,
        tags: Array.isArray(tags) ? tags : ['心愿'],
        updated_at: new Date().toISOString()
      };
      await dbFetch('wishes_sync?on_conflict=id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(row)
      });
      await pushBarkToPartner(
        partner,
        `⭐ ${sender.emoji} ${sender.name}许下了一个新心愿`,
        row.text,
        {
          sound: 'bell',
          urlPath: '#checklist',
          group: '双城动态',
          subtitle: `${sender.city} · 双城研途清单`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/wishes/upload-url') {
      const body = await req.json().catch(() => ({}));
      const mimeType = String(body?.mimeType || 'image/jpeg').toLowerCase();
      const allowedExt: Record<string, string> = {
        'image/jpeg': 'jpg',
        'image/jpg': 'jpg',
        'image/png': 'png',
        'image/webp': 'webp'
      };
      const ext = allowedExt[mimeType];
      if (!ext) {
        return jsonResp({ error: '仅支持 JPG / PNG / WebP 格式图片' }, 400, origin);
      }
      const randBytes = new Uint8Array(4);
      crypto.getRandomValues(randBytes);
      const randHex = Array.from(randBytes)
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
      const id = `wp_${Date.now()}_${randHex}`;
      const storagePath = `wishes/${partner}/${id}.${ext}`;
      const signed = await storageFetch(`object/upload/sign/${PHOTO_BUCKET}/${storagePath}`, {
        method: 'POST',
        body: JSON.stringify({})
      });
      const uploadUrl = toFullStorageUrl(signed?.url || '');
      if (!uploadUrl) {
        return jsonResp({ error: '签发心愿打卡照片上传地址失败' }, 500, origin);
      }
      return jsonResp(
        {
          ok: true,
          id,
          storagePath,
          uploadUrl,
          contentType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/wishes/toggle') {
      const body = await req.json();
      const { id, done, text } = body;
      const hasPhotoUpdate =
        body.photoId !== undefined || body.photoPath !== undefined || body.memoryNote !== undefined;
      const photoId = String(body.photoId || '').trim().slice(0, 64);
      const photoPath = String(body.photoPath || '').trim().slice(0, 240);
      if (
        photoPath &&
        (photoPath.includes('..') ||
          (!photoPath.startsWith('./images/') && !isPrivateBucketPhotoPath(photoPath)))
      ) {
        return jsonResp({ error: '无效的心愿打卡照片路径' }, 400, origin);
      }
      const memoryNote = String(body.memoryNote || '').trim().slice(0, 140);
      const basePatch = {
        done: Boolean(done),
        done_at: done ? String(body.doneAt || new Date().toISOString().slice(0, 10)).slice(0, 16) : null,
        updated_at: new Date().toISOString()
      };
      const richPatch = hasPhotoUpdate
        ? {
            ...basePatch,
            photo_id: photoId || null,
            photo_path: photoPath || null,
            memory_note: memoryNote
          }
        : basePatch;

      try {
        await dbFetch(`wishes_sync?id=eq.${encodeURIComponent(String(id))}`, {
          method: 'PATCH',
          body: JSON.stringify(richPatch)
        });
      } catch (err) {
        if (hasPhotoUpdate && isMissingColumnError(err)) {
          await dbFetch(`wishes_sync?id=eq.${encodeURIComponent(String(id))}`, {
            method: 'PATCH',
            body: JSON.stringify(basePatch)
          });
        } else {
          throw err;
        }
      }

      const clientPhotoUrl = isPrivateBucketPhotoPath(photoPath)
        ? (await batchSignPhotoUrls([photoPath], PHOTO_SIGNED_TTL_SEC)).get(photoPath) || ''
        : photoPath;

      if (done && !body.silent) {
        const barkWishImg =
          isPrivateBucketPhotoPath(photoPath) && !photoPath.endsWith('.webp')
            ? (await batchSignPhotoUrls([photoPath], SIGNAL_IMAGE_BARK_TTL_SEC)).get(photoPath) || ''
            : '';
        const pushBody = memoryNote
          ? `「${String(text || '双城心愿')}」\n${memoryNote}`
          : String(text || '快打开纪念册看看我们的新进度~');
        await pushBarkToPartner(
          partner,
          `✨ ${sender.emoji} ${sender.name}点亮了一个双城心愿！`,
          pushBody,
          {
            sound: 'glass',
            urlPath: '#checklist',
            group: '双城动态',
            subtitle: `${sender.city} · 心愿打卡墙 +1`,
            imageUrl: barkWishImg || undefined
          }
        );
      }
      return jsonResp({ ok: true, photoUrl: clientPhotoUrl || '' }, 200, origin);
    }

    if (req.method === 'DELETE' && route.startsWith('/wishes/')) {
      const id = decodeURIComponent(route.replace('/wishes/', ''));
      await dbFetch(`wishes_sync?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/capsules') {
      const { id, title, sealStyle, teaserHint, unlockAt, body } = await req.json();
      const target = partner === 'beijing' ? 'lyg' : 'beijing';
      const row = {
        id: String(id || `cap_${Date.now()}`),
        from_partner: partner,
        to_partner: target,
        title: String(title || '一封时光胶囊').slice(0, 60),
        seal_style: String(sealStyle || '08·08').slice(0, 12),
        teaser_hint: String(teaserHint || '').slice(0, 80),
        unlock_at: unlockAt || new Date().toISOString(),
        body: String(body || '').slice(0, 4000),
        created_at: new Date().toISOString()
      };
      await dbFetch('capsule_letters', { method: 'POST', body: JSON.stringify(row) });
      await pushBarkToPartner(
        partner,
        `💌 ${sender.emoji} ${sender.name}寄来一封火漆时光胶囊`,
        `《${row.title}》 · 暗号：${row.teaser_hint || '到期揭晓'}`,
        {
          sound: 'minuet',
          urlPath: '#letters',
          group: '双城信箱',
          subtitle: `${sender.city} · 火漆时光胶囊`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/capsules/open') {
      const { id } = await req.json();
      const targetId = encodeURIComponent(String(id || ''));
      const rows = await dbFetch(`capsule_letters?id=eq.${targetId}&select=*&limit=1`);
      const row = rows?.[0];
      if (!row) {
        return jsonResp({ error: '未找到这封时光胶囊' }, 404, origin);
      }
      const unlockMs = Date.parse(String(row.unlock_at || ''));
      if (!Number.isNaN(unlockMs) && Date.now() < unlockMs) {
        return jsonResp({ error: '还没到拆封时间哦，再耐心等等吧~' }, 403, origin);
      }
      const openedAt = row.opened_at || new Date().toISOString();
      if (!row.opened_at) {
        await dbFetch(`capsule_letters?id=eq.${targetId}`, {
          method: 'PATCH',
          body: JSON.stringify({ opened_at: openedAt })
        });
      }
      return jsonResp({ ok: true, id: row.id, openedAt, body: row.body || '' }, 200, origin);
    }

    if (req.method === 'POST' && route === '/capsules/receipt') {
      const { id, icon, label, note, title } = await req.json();
      const receipt = {
        icon: String(icon || '💓'),
        label: String(label || '已读心动'),
        note: String(note || '').slice(0, 60),
        by: partner,
        at: new Date().toISOString()
      };
      await dbFetch(`capsule_letters?id=eq.${encodeURIComponent(String(id))}`, {
        method: 'PATCH',
        body: JSON.stringify({ receipt })
      });
      await pushBarkToPartner(
        partner,
        `${receipt.icon} ${sender.name}给你的胶囊盖了「${receipt.label}」`,
        receipt.note || `已拆阅《${title || '时光胶囊'}》`,
        {
          sound: 'glass',
          urlPath: '#letters',
          group: '双城信箱',
          subtitle: `${sender.city} · 胶囊拆阅回执`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    if (req.method === 'POST' && route === '/letters/update') {
      const { text } = await req.json();
      // Always bind letter authorship to the authenticated partner to prevent accidental overwrites
      const authorId = partner;
      await dbFetch('dual_letters?on_conflict=author_id', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify({
          author_id: authorId,
          text: String(text || '').slice(0, 5000),
          updated_at: new Date().toISOString().slice(0, 10)
        })
      });
      await pushBarkToPartner(
        partner,
        `✍️ ${sender.emoji} ${sender.name}更新了双城来信`,
        '快打开纪念册读一读最新回信吧~',
        {
          sound: 'minuet',
          urlPath: '#letters',
          group: '双城信箱',
          subtitle: `${sender.city} · 双城长信`
        }
      );
      return jsonResp({ ok: true, author: authorId }, 200, origin);
    }

    if (req.method === 'POST' && route === '/letters/receipt') {
      const { author, icon, label, note } = await req.json();
      const authorId = author === 'lyg' ? 'lyg' : 'beijing';
      const receipt = {
        icon: String(icon || '💓'),
        label: String(label || '已读心动'),
        note: String(note || '').slice(0, 60),
        by: partner,
        at: new Date().toISOString()
      };
      await dbFetch(`dual_letters?author_id=eq.${authorId}`, {
        method: 'PATCH',
        body: JSON.stringify({ receipt })
      });
      await pushBarkToPartner(
        partner,
        `${receipt.icon} ${sender.name}给你的长信盖了「${receipt.label}」`,
        receipt.note || '信件已被温柔珍藏 💌',
        {
          sound: 'glass',
          urlPath: '#letters',
          group: '双城信箱',
          subtitle: `${sender.city} · 长信盖章回执`
        }
      );
      return jsonResp({ ok: true }, 200, origin);
    }

    // ==================== M5.5 ROUTES ====================
    if (req.method === 'POST' && route === '/tickets') {
      const payload = await req.json().catch(() => ({}));
      const row = sanitizeTicketPayload(payload, partner);
      try {
        await dbFetch('couple_tickets?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(row)
        });
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_tickets 表）' }, 503, origin);
        }
        throw err;
      }

      await pushBarkToPartner(
        partner,
        `🎫 ${sender.emoji} ${sender.name}新增了一张双城车票`,
        `${row.route} · ${row.date}${row.subtitle ? `（${row.subtitle}）` : ''}`,
        {
          urgency: 'quiet',
          sound: 'silence',
          group: '双城足迹',
          subtitle: `${sender.city} · 双城车票已云同步`,
          urlPath: '#footprints'
        }
      );
      return jsonResp({ ok: true, ticket: mapTicketRow(row) }, 200, origin);
    }

    if (req.method === 'POST' && route === '/tickets/toggle') {
      const body = await req.json().catch(() => ({}));
      const rawId = String(body?.id || '').trim();
      if (!rawId) return jsonResp({ error: '缺少车票 ID' }, 400, origin);
      const nextStatus = body?.status === '已检票' ? '已检票' : '待出票';
      try {
        const existing = await dbFetch(
          `couple_tickets?id=eq.${encodeURIComponent(rawId)}&select=*&limit=1`
        );
        if (existing?.[0]) {
          await dbFetch(`couple_tickets?id=eq.${encodeURIComponent(rawId)}`, {
            method: 'PATCH',
            body: JSON.stringify({
              status: nextStatus,
              updated_by: partner,
              updated_at: new Date().toISOString()
            })
          });
        } else {
          // Upsert fallback if user toggled a ticket that was originally only on client
          const row = sanitizeTicketPayload({ ...body, id: rawId, status: nextStatus }, partner);
          await dbFetch('couple_tickets?on_conflict=id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify(row)
          });
        }
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_tickets 表）' }, 503, origin);
        }
        throw err;
      }

      if (nextStatus === '已检票') {
        const trainLabel = String(body?.trainNo || '').trim().toUpperCase() || '复兴号双城专列';
        const destLabel = String(body?.toCity || body?.route || '你的城市').trim();
        await pushBarkToPartner(
          partner,
          `🚄 ${sender.emoji} ${sender.name}检票登上了 ${trainLabel}！`,
          `正在奔赴「${destLabel}」，跨越山海来见你啦 🫂`,
          {
            sound: 'bell',
            group: '双城足迹',
            subtitle: `${sender.city} · 车票已检票盖章`,
            urlPath: '#footprints'
          }
        );
      }
      return jsonResp({ ok: true, id: rawId, status: nextStatus }, 200, origin);
    }

    if (req.method === 'DELETE' && route.startsWith('/tickets/')) {
      const id = decodeURIComponent(route.replace('/tickets/', '')).trim();
      if (!id) return jsonResp({ error: '缺少车票 ID' }, 400, origin);
      try {
        await dbFetch(`couple_tickets?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/settings/profile') {
      const body = await req.json().catch(() => ({}));
      const targetPartner: 'beijing' | 'lyg' = body?.partnerId === 'lyg' ? 'lyg' : 'beijing';
      const patch = sanitizeProfilePatch(body);

      const settingsRows = await dbFetch('couple_settings?id=eq.default&limit=1').catch(() => []);
      const existingCfg = settingsRows?.[0] || {};
      const existingProfiles =
        existingCfg?.profiles && typeof existingCfg.profiles === 'object' ? existingCfg.profiles : {};
      const nextProfiles = {
        ...existingProfiles,
        [targetPartner]: {
          ...(existingProfiles[targetPartner] && typeof existingProfiles[targetPartner] === 'object'
            ? existingProfiles[targetPartner]
            : {}),
          name: patch.name ?? existingProfiles[targetPartner]?.name,
          nickname: patch.nickname ?? existingProfiles[targetPartner]?.nickname,
          role: patch.role ?? existingProfiles[targetPartner]?.role,
          birthday: patch.birthday,
          tags: patch.tags ?? existingProfiles[targetPartner]?.tags,
          motto: patch.motto ?? existingProfiles[targetPartner]?.motto
        }
      };

      const upsertPayload: Record<string, unknown> = {
        id: 'default',
        profiles: nextProfiles,
        updated_by: partner,
        updated_at: new Date().toISOString()
      };
      if (patch.birthdayMonthDay) {
        if (targetPartner === 'beijing') {
          upsertPayload.beijing_birthday = patch.birthdayMonthDay;
        } else {
          upsertPayload.lyg_birthday = patch.birthdayMonthDay;
        }
      }

      try {
        await dbFetch('couple_settings?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(upsertPayload)
        });
      } catch (err) {
        if (isMissingColumnError(err)) {
          // Even before M5.5 profiles column exists, still sync birthday columns if present
          const bdayOnly: Record<string, unknown> = {
            id: 'default',
            updated_by: partner,
            updated_at: new Date().toISOString()
          };
          if (patch.birthdayMonthDay) {
            if (targetPartner === 'beijing') bdayOnly.beijing_birthday = patch.birthdayMonthDay;
            else bdayOnly.lyg_birthday = patch.birthdayMonthDay;
          }
          await dbFetch('couple_settings?on_conflict=id', {
            method: 'POST',
            headers: { Prefer: 'resolution=merge-duplicates' },
            body: JSON.stringify(bdayOnly)
          });
          return jsonResp(
            { ok: true, profiles: nextProfiles, birthdaySynced: Boolean(patch.birthdayMonthDay), schemaMigrated: false },
            200,
            origin
          );
        }
        throw err;
      }

      await pushBarkToPartner(
        partner,
        `✏️ ${sender.emoji} ${sender.name}更新了双城档案`,
        patch.birthdayMonthDay
          ? `资料已双端同步，生日提醒日已联动为 ${patch.birthdayMonthDay}`
          : '双人档案与签名已双端云同步 ✨',
        {
          urgency: 'quiet',
          sound: 'silence',
          group: '双城动态',
          urlPath: '#about'
        }
      );

      return jsonResp(
        {
          ok: true,
          profiles: nextProfiles,
          birthdaySynced: Boolean(patch.birthdayMonthDay),
          birthdayMonthDay: patch.birthdayMonthDay
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/milestones') {
      const payload = await req.json().catch(() => ({}));
      const row = sanitizeMilestonePayload(payload, partner);
      if (!row.title) {
        return jsonResp({ error: '请填写大事记标题' }, 400, origin);
      }
      try {
        await dbFetch('couple_milestones?on_conflict=id', {
          method: 'POST',
          headers: { Prefer: 'resolution=merge-duplicates' },
          body: JSON.stringify(row)
        });
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_milestones 表）' }, 503, origin);
        }
        throw err;
      }

      await pushBarkToPartner(
        partner,
        `✨ ${sender.emoji} ${sender.name}记录了新大事记`,
        `${row.date} · ${row.city} · 《${row.title}》`,
        {
          urgency: 'quiet',
          sound: 'silence',
          group: '双城动态',
          urlPath: '#about'
        }
      );
      return jsonResp({ ok: true, milestone: mapMilestoneRow(row) }, 200, origin);
    }

    if (req.method === 'DELETE' && route.startsWith('/milestones/')) {
      const id = decodeURIComponent(route.replace('/milestones/', '')).trim();
      if (!id) return jsonResp({ error: '缺少大事记 ID' }, 400, origin);
      try {
        await dbFetch(`couple_milestones?id=eq.${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/daily-qa/answer') {
      const body = await req.json().catch(() => ({}));
      const answerText = String(body?.answer || '')
        .replace(/\r\n?/g, '\n')
        .trim()
        .slice(0, 300);
      if (!answerText) {
        return jsonResp({ error: '请先写下你的回答哦~' }, 400, origin);
      }

      const todayKey = getBeijingDateKey();
      const question = pickDailyQuestion(todayKey);
      const nowIso = new Date().toISOString();

      let existing: Record<string, unknown> | null = null;
      try {
        const rows = await dbFetch(
          `daily_qa_entries?date_key=eq.${encodeURIComponent(todayKey)}&select=*&limit=1`
        );
        existing = rows?.[0] || null;
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 daily_qa_entries 表）' }, 503, origin);
        }
        throw err;
      }

      const alreadyAnsweredByMe = Boolean(
        partner === 'beijing' ? existing?.beijing_answered_at : existing?.lyg_answered_at
      );
      const otherAlreadyAnswered = Boolean(
        partner === 'beijing' ? existing?.lyg_answer : existing?.beijing_answer
      );
      const wasUnlocked = Boolean(existing?.unlocked_at);
      const nowUnlocked = otherAlreadyAnswered;

      const rowPayload: Record<string, unknown> = {
        date_key: todayKey,
        question_id: String(existing?.question_id || question.id),
        question_text: String(existing?.question_text || question.text),
        category: String(existing?.category || question.category),
        beijing_answer: partner === 'beijing' ? answerText : existing?.beijing_answer ?? null,
        beijing_answered_at: partner === 'beijing' ? nowIso : existing?.beijing_answered_at ?? null,
        lyg_answer: partner === 'lyg' ? answerText : existing?.lyg_answer ?? null,
        lyg_answered_at: partner === 'lyg' ? nowIso : existing?.lyg_answered_at ?? null,
        unlocked_at: nowUnlocked ? existing?.unlocked_at || nowIso : null,
        updated_at: nowIso
      };

      await dbFetch('daily_qa_entries?on_conflict=date_key', {
        method: 'POST',
        headers: { Prefer: 'resolution=merge-duplicates' },
        body: JSON.stringify(rowPayload)
      });

      if (nowUnlocked && !wasUnlocked) {
        await pushBarkToPartner(
          partner,
          `🔓 今日一问双人答案已揭晓！`,
          `小狗和小猪都写完啦，快点开看看${sender.nick}的回答 💓`,
          {
            sound: 'bell',
            group: '双城互动',
            subtitle: `${question.category} · 每日一问`,
            urlPath: '#daily-play'
          }
        );
      } else if (!alreadyAnsweredByMe && !nowUnlocked) {
        const previewQ = String(rowPayload.question_text || '').slice(0, 24);
        await pushBarkToPartner(
          partner,
          `💭 ${sender.emoji} ${sender.name}已写好今日一问`,
          `等你回答完「${previewQ}…」后同步揭晓双方答案！`,
          {
            sound: 'glass',
            group: '双城互动',
            subtitle: `${sender.city} · 双人盲答等你揭晓`,
            urlPath: '#daily-play'
          }
        );
      }

      const wallets = await computeWalletsFromDb().catch(() => null);
      return jsonResp(
        {
          ok: true,
          entry: formatDailyQaForPartner(rowPayload, partner, todayKey),
          unlocked: nowUnlocked,
          firstTimeAwarded: !alreadyAnsweredByMe,
          ...(wallets ? { wallets } : {})
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/shop/tasks') {
      const body = await req.json().catch(() => ({}));
      const title = String(body?.title || '').trim().slice(0, 60);
      if (!title) return jsonResp({ error: '请填写任务内容~' }, 400, origin);
      const points = Math.max(1, Math.min(200, Math.floor(Number(body?.points) || 10)));
      const assignedTo: 'beijing' | 'lyg' =
        body?.assignedTo === 'beijing' || body?.assignedTo === 'lyg'
          ? body.assignedTo
          : partner === 'beijing'
            ? 'lyg'
            : 'beijing';
      const note = String(body?.note || '').trim().slice(0, 120);
      const row = {
        id: String(body?.id || `tsk_${Date.now()}`).slice(0, 48),
        title,
        points,
        assigned_to: assignedTo,
        created_by: partner,
        status: 'open',
        note,
        created_at: new Date().toISOString()
      };

      try {
        await dbFetch('couple_tasks', { method: 'POST', body: JSON.stringify(row) });
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_tasks 表）' }, 503, origin);
        }
        throw err;
      }

      if (assignedTo !== partner) {
        await pushBarkToPartner(
          partner,
          `🎯 ${sender.emoji} ${sender.name}派来一个心愿任务 (+${points}分)`,
          `${title}${note ? `\n${note}` : ''}`,
          {
            sound: 'glass',
            group: '双城互动',
            subtitle: `${sender.city} · 双城积分任务`,
            urlPath: '#daily-play'
          }
        );
      }
      return jsonResp({ ok: true, task: mapTaskRow(row) }, 200, origin);
    }

    if (req.method === 'POST' && route === '/shop/tasks/complete') {
      const body = await req.json().catch(() => ({}));
      const rawId = String(body?.id || '').trim();
      if (!rawId) return jsonResp({ error: '缺少任务 ID' }, 400, origin);
      const targetId = encodeURIComponent(rawId);

      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = await dbFetch(`couple_tasks?id=eq.${targetId}&select=*&limit=1`);
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未建立 couple_tasks 表' }, 503, origin);
        }
        throw err;
      }

      const row = rows?.[0];
      if (!row) return jsonResp({ error: '未找到该条任务' }, 404, origin);
      if (row.status === 'done') {
        const wallets = await computeWalletsFromDb().catch(() => null);
        return jsonResp({ ok: true, alreadyDone: true, task: mapTaskRow(row), ...(wallets ? { wallets } : {}) }, 200, origin);
      }

      const nowIso = new Date().toISOString();
      await dbFetch(`couple_tasks?id=eq.${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'done', completed_at: nowIso })
      });

      const assigneeName = row.assigned_to === 'lyg' ? '渐姝君（小猪）' : '许金阳（小狗）';
      await pushBarkToPartner(
        partner,
        `🎉 任务达成！${assigneeName} +${row.points} 积分`,
        `已完成「${row.title}」，快去双城小卖部攒券兑换吧 ✨`,
        {
          sound: 'glass',
          group: '双城互动',
          subtitle: `${sender.city} · 任务奖励入账`,
          urlPath: '#daily-play'
        }
      );

      const wallets = await computeWalletsFromDb().catch(() => null);
      return jsonResp(
        {
          ok: true,
          task: mapTaskRow({ ...row, status: 'done', completed_at: nowIso }),
          ...(wallets ? { wallets } : {})
        },
        200,
        origin
      );
    }

    if (req.method === 'DELETE' && route.startsWith('/shop/tasks/')) {
      const id = decodeURIComponent(route.replace('/shop/tasks/', '')).trim();
      if (!id) return jsonResp({ error: '缺少任务 ID' }, 400, origin);
      try {
        await dbFetch(`couple_tasks?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ status: 'cancelled' })
        });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }
      const wallets = await computeWalletsFromDb().catch(() => null);
      return jsonResp({ ok: true, id, ...(wallets ? { wallets } : {}) }, 200, origin);
    }

    if (req.method === 'POST' && route === '/shop/coupons') {
      const body = await req.json().catch(() => ({}));
      const title = String(body?.title || '').trim().slice(0, 40);
      if (!title) return jsonResp({ error: '请填写兑换券名称' }, 400, origin);
      const icon = String(body?.icon || '🎟️').trim().slice(0, 8) || '🎟️';
      const descText = String(body?.desc || '').trim().slice(0, 100);
      const cost = Math.max(1, Math.min(500, Math.floor(Number(body?.cost) || 30)));
      const forPartner =
        body?.forPartner === 'beijing' || body?.forPartner === 'lyg' ? body.forPartner : 'both';

      const row = {
        id: String(body?.id || `cpn_${Date.now()}`).slice(0, 48),
        title,
        icon,
        desc_text: descText,
        cost,
        for_partner: forPartner,
        created_by: partner,
        active: true,
        created_at: new Date().toISOString()
      };
      try {
        await dbFetch('couple_coupons', { method: 'POST', body: JSON.stringify(row) });
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_coupons 表）' }, 503, origin);
        }
        throw err;
      }

      await pushBarkToPartner(
        partner,
        `🛍️ ${sender.emoji} ${sender.name}上架了新兑换券`,
        `${icon} ${title}（${cost} 积分）`,
        {
          urgency: 'quiet',
          sound: 'silence',
          group: '双城互动',
          urlPath: '#daily-play'
        }
      );
      return jsonResp({ ok: true, coupon: mapCouponRow(row) }, 200, origin);
    }

    if (req.method === 'DELETE' && route.startsWith('/shop/coupons/')) {
      const id = decodeURIComponent(route.replace('/shop/coupons/', '')).trim();
      if (!id) return jsonResp({ error: '缺少兑换券 ID' }, 400, origin);
      try {
        await dbFetch(`couple_coupons?id=eq.${encodeURIComponent(id)}`, {
          method: 'PATCH',
          body: JSON.stringify({ active: false })
        });
      } catch (err) {
        if (!isMissingRelationError(err)) throw err;
      }
      return jsonResp({ ok: true, id }, 200, origin);
    }

    if (req.method === 'POST' && route === '/shop/redeem') {
      const body = await req.json().catch(() => ({}));
      const couponId = String(body?.couponId || '').trim();
      if (!couponId) return jsonResp({ error: '请选择要兑换的券~' }, 400, origin);
      const note = String(body?.note || '').trim().slice(0, 100);

      let couponRow: Record<string, unknown> | null = null;
      try {
        const found = await dbFetch(
          `couple_coupons?id=eq.${encodeURIComponent(couponId)}&active=eq.true&select=*&limit=1`
        );
        couponRow = found?.[0] || DEFAULT_COUPONS_SEED.find((c) => c.id === couponId) || null;
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未执行 M5.5 建表 SQL（缺少 couple_coupons 表）' }, 503, origin);
        }
        throw err;
      }

      if (!couponRow) {
        return jsonResp({ error: '这张兑换券已下架或不存在~' }, 404, origin);
      }

      const cost = Math.max(1, Math.floor(Number(couponRow.cost) || 30));
      const walletsBefore = await computeWalletsFromDb();
      const myBalance = walletsBefore[partner].balance;
      if (myBalance < cost) {
        return jsonResp(
          { error: `当前积分 ${myBalance} 分，还差 ${cost - myBalance} 分哦~ 答每日一问或做任务攒攒吧！` },
          400,
          origin
        );
      }

      const otherPartner: 'beijing' | 'lyg' = partner === 'beijing' ? 'lyg' : 'beijing';
      const redemptionRow = {
        id: `red_${Date.now()}`,
        coupon_id: String(couponRow.id),
        coupon_title: String(couponRow.title),
        coupon_icon: String(couponRow.icon || '🎟️'),
        cost,
        redeemed_by: partner,
        for_partner: otherPartner,
        status: 'pending',
        note,
        created_at: new Date().toISOString()
      };

      await dbFetch('couple_redemptions', { method: 'POST', body: JSON.stringify(redemptionRow) });

      await pushBarkToPartner(
        partner,
        `🎟️ ${sender.emoji} ${sender.name}兑换了「${redemptionRow.coupon_title}」`,
        `消耗 ${cost} 积分${note ? ` · 留言：${note}` : ' · 等你兑现核销哦~'}`,
        {
          sound: 'bell',
          group: '双城互动',
          subtitle: `${sender.city} · 双城小卖部新订单`,
          urlPath: '#daily-play'
        }
      );

      const wallets = await computeWalletsFromDb().catch(() => null);
      return jsonResp(
        {
          ok: true,
          redemption: mapRedemptionRow(redemptionRow),
          ...(wallets ? { wallets } : {})
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/shop/redemptions/use') {
      const body = await req.json().catch(() => ({}));
      const rawId = String(body?.id || '').trim();
      if (!rawId) return jsonResp({ error: '缺少兑换单 ID' }, 400, origin);
      const targetId = encodeURIComponent(rawId);

      let rows: Array<Record<string, unknown>> = [];
      try {
        rows = await dbFetch(`couple_redemptions?id=eq.${targetId}&select=*&limit=1`);
      } catch (err) {
        if (isMissingRelationError(err)) {
          return jsonResp({ error: '数据库尚未建立 couple_redemptions 表' }, 503, origin);
        }
        throw err;
      }

      const row = rows?.[0];
      if (!row) return jsonResp({ error: '未找到该张兑换券订单' }, 404, origin);
      const nowIso = new Date().toISOString();
      await dbFetch(`couple_redemptions?id=eq.${targetId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'used', used_at: nowIso })
      });

      await pushBarkToPartner(
        partner,
        `✅ 「${row.coupon_title}」已核销兑现！`,
        `${sender.emoji} ${sender.name}刚刚盖章核销了这张专属兑换券 💛`,
        {
          sound: 'glass',
          group: '双城互动',
          subtitle: `${sender.city} · 双城小卖部核销`,
          urlPath: '#daily-play'
        }
      );

      return jsonResp({ ok: true, id: String(row.id), usedAt: nowIso }, 200, origin);
    }

    // =========================================================================
    // SECTION 09: DAILY ROUTINE, CHECK-INS, SCHEDULE CONFIG & GREETING NOTES
    // =========================================================================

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
      if (!title) {
        return jsonResp({ error: '请输入打卡项名称' }, 400, origin);
      }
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
      const logId = `${routineDate}:${partner}`;

      const row = {
        id: logId,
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
        {
          ok: true,
          log: {
            routineDate,
            partnerId: partner,
            completedMap,
            dailyFocus,
            updatedAt: row.updated_at
          }
        },
        200,
        origin
      );
    }

    if (req.method === 'POST' && route === '/routine/notes') {
      const body = await req.json().catch(() => ({}));
      const content = String(body?.content || '').trim().slice(0, 160);
      if (!content) {
        return jsonResp({ error: '写一句话再放进纸条罐吧~' }, 400, origin);
      }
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

      await dbFetch('greeting_notes', {
        method: 'POST',
        body: JSON.stringify(row)
      });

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
        urgency: msg.level === 'passive' ? 'quiet' : 'normal',
        sound: msg.sound,
        group: '双城日课',
        urlPath: '#daily'
      });

      return jsonResp({ ok: true, preview: msg, push }, 200, origin);
    }

    return jsonResp({ error: 'Not Found' }, 404, origin);
  } catch (err) {
    return jsonResp({ error: err instanceof Error ? err.message : 'Internal Error' }, 500, origin);
  }
});
