export const SIGNAL_NOTE_MAX_LENGTH = 300;
export const SIGNAL_BARK_PREVIEW_MAX_LENGTH = 240;
export const SIGNAL_LOCAL_CACHE_LIMIT = 60;
export const ACTIVE_SYNC_INTERVAL_MS = 10_000;
export const IDLE_SYNC_INTERVAL_MS = 45_000;
export const ACTIVE_SYNC_WINDOW_MS = 3 * 60 * 1000;
export const URGENT_COOLDOWN_MS = 5 * 60 * 1000;
export const SIGNAL_REACTION_EMOJIS = ['🫂', '💓', '🥹', '😂', '🍜', '🔥'];
export const MAX_CUSTOM_PRESETS = 8;
export const MAX_SCHEDULED_DAYS = 30;

export const DEFAULT_CUSTOM_PRESETS = [
  { id: 'miss', icon: '🐾', label: '突然想你', defaultNote: '隔着 740 公里突然很想你！', urgency: 'normal', sound: 'bell' },
  { id: 'eat', icon: '🍜', label: '催你干饭', defaultNote: '再忙也要按时好好吃饭哦！', urgency: 'normal', sound: 'glass' },
  { id: 'hug', icon: '🫂', label: '远程充能', defaultNote: '发来一个跨越山海的大大抱抱！', urgency: 'normal', sound: 'minuet' },
  { id: 'night', icon: '🌙', label: '晚安信号', defaultNote: '早点休息别熬夜，晚安好梦~', urgency: 'quiet', sound: 'silence' }
];

const REACTION_EMOJI_SET = new Set(SIGNAL_REACTION_EMOJIS);
const VALID_SOUNDS = new Set(['bell', 'glass', 'minuet', 'silence', 'alarm']);

export const SIGNAL_URGENCIES = [
  { id: 'quiet', icon: '🌙', label: '轻悄悄', desc: '静默送达不亮屏不响铃' },
  { id: 'normal', icon: '💌', label: '普通', desc: '正常推送，突破通知摘要' },
  { id: 'urgent', icon: '🚨', label: '呼叫TA', desc: '持续响铃 30 秒，5 分钟冷却' }
];

const VALID_URGENCIES = new Set(['quiet', 'normal', 'urgent']);

export function normalizeUrgency(raw) {
  const val = String(raw || '').trim().toLowerCase();
  return VALID_URGENCIES.has(val) ? val : 'normal';
}

export function isBeijingQuietHours(now = new Date()) {
  const ts = now instanceof Date ? now.getTime() : Number(now);
  const safeTs = Number.isFinite(ts) ? ts : Date.now();
  const bj = new Date(safeTs + 8 * 60 * 60 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 23 * 60 + 30 || mins < 7 * 60 + 30;
}

export function resolveDefaultUrgency(now = new Date()) {
  return isBeijingQuietHours(now) ? 'quiet' : 'normal';
}

export function extractCopyableSnippet(text, { isSpoiler = false } = {}) {
  if (isSpoiler) return '';
  const src = String(text || '').trim();
  if (!src) return '';

  const codeMatch = src.match(
    /(?:取餐码|取件码|核销码|兑换码|提货码|验证码|快递单号|口令)[\s:：#]*([A-Za-z0-9][A-Za-z0-9-]{2,19})/
  );
  if (codeMatch?.[1]) return codeMatch[1];

  const trainMatch = src.match(/(?<![A-Za-z0-9])([GDZTKCY]\d{1,4})(?![A-Za-z0-9])/i);
  if (trainMatch?.[1]) return trainMatch[1].toUpperCase();

  const urlMatch = src.match(/https?:\/\/[^\s，。！？；、）】》"']+/i);
  if (urlMatch?.[0]) return urlMatch[0];

  return '';
}

const ALLOWED_DEEP_LINK_TARGETS = new Set([
  'signal',
  'gallery',
  'letters',
  'checklist',
  'about',
  'hero'
]);

function parseTimestampMs(iso) {
  const ts = Date.parse(String(iso || ''));
  return Number.isNaN(ts) ? 0 : ts;
}

function sortSignalsDesc(list) {
  return [...list].sort((a, b) => {
    const diff = parseTimestampMs(b?.createdAt) - parseTimestampMs(a?.createdAt);
    if (diff !== 0) return diff;
    return String(b?.id || '').localeCompare(String(a?.id || ''));
  });
}

export function normalizeSignalNote(raw, maxLen = SIGNAL_NOTE_MAX_LENGTH) {
  const limit = Math.max(1, Number(maxLen) || SIGNAL_NOTE_MAX_LENGTH);
  return String(raw ?? '')
    .replace(/\r\n?/g, '\n')
    .trim()
    .slice(0, limit);
}

export function formatBarkPreviewBody(text, maxLen = SIGNAL_BARK_PREVIEW_MAX_LENGTH) {
  const limit = Math.max(16, Number(maxLen) || SIGNAL_BARK_PREVIEW_MAX_LENGTH);
  const cleaned = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length <= limit) return cleaned;
  const suffix = '…（点开看全文）';
  return `${cleaned.slice(0, Math.max(0, limit - suffix.length))}${suffix}`;
}

export function buildBarkDeepLink(siteUrl, target = '', params = {}) {
  const rawBase = String(siteUrl || 'https://gooddaybro.github.io/two-city-memories/').trim();
  const cleanUrl = rawBase.endsWith('/') ? rawBase : `${rawBase}/`;
  const cleanTarget = String(target || '').trim().toLowerCase();
  if (!ALLOWED_DEEP_LINK_TARGETS.has(cleanTarget)) {
    return cleanUrl;
  }
  if (cleanTarget === 'signal' && params?.sid) {
    return `${cleanUrl}#signal?sid=${encodeURIComponent(String(params.sid).trim())}`;
  }
  return `${cleanUrl}#${cleanTarget}`;
}

export function parseSignalDeepLink(hashStr) {
  const raw = String(hashStr || '').trim().replace(/^#/, '');
  const match = raw.match(/^signal(?:[?&](.*))?$/i);
  if (!match) {
    return { isSignalLink: false, sid: null };
  }
  const query = match[1] || '';
  if (!query) {
    return { isSignalLink: true, sid: null };
  }
  const params = new URLSearchParams(query);
  const sid = (params.get('sid') || '').trim() || null;
  return { isSignalLink: true, sid };
}

export function mergeSyncedSignals(
  existingSignals,
  incomingLatestSignals,
  { preserveOlder = false, signalStats = null } = {}
) {
  const incoming = Array.isArray(incomingLatestSignals) ? incomingLatestSignals : [];
  if (incoming.length === 0) return [];

  if (!preserveOlder) {
    return sortSignalsDesc(incoming);
  }

  const totalFromServer = Number(signalStats?.total);
  if (Number.isFinite(totalFromServer) && totalFromServer <= incoming.length) {
    return sortSignalsDesc(incoming);
  }

  const existing = Array.isArray(existingSignals) ? existingSignals : [];
  const incomingIds = new Set(incoming.map((s) => String(s?.id || '')));
  let windowFloorMs = Infinity;
  for (const s of incoming) {
    const ts = parseTimestampMs(s?.createdAt);
    if (ts < windowFloorMs) windowFloorMs = ts;
  }

  const olderKept = existing.filter((s) => {
    const id = String(s?.id || '');
    if (!id || incomingIds.has(id) || id.startsWith('sig_init_')) return false;
    return parseTimestampMs(s?.createdAt) <= windowFloorMs;
  });

  return sortSignalsDesc([...incoming, ...olderKept]);
}

export function mergePaginatedSignals(existingSignals, olderPageSignals) {
  const map = new Map();
  for (const item of Array.isArray(olderPageSignals) ? olderPageSignals : []) {
    if (item?.id) map.set(String(item.id), item);
  }
  for (const item of Array.isArray(existingSignals) ? existingSignals : []) {
    if (item?.id) map.set(String(item.id), item);
  }
  return sortSignalsDesc(Array.from(map.values()));
}

export function resolveSignalStats(signals, cloudStats = null, now = new Date()) {
  const list = Array.isArray(signals) ? signals : [];
  if (
    cloudStats &&
    Number.isFinite(Number(cloudStats.total)) &&
    Number.isFinite(Number(cloudStats.weekly))
  ) {
    const total = Math.max(0, Math.floor(Number(cloudStats.total)), list.length);
    const weekly = Math.max(0, Math.floor(Number(cloudStats.weekly)));
    const hasMore = Boolean(cloudStats.hasMore) && total > list.length;
    return { total, weekly, hasMore };
  }

  const weekCutoff = now.getTime() - 7 * 24 * 60 * 60 * 1000;
  let weekly = 0;
  for (const s of list) {
    const ts = parseTimestampMs(s?.createdAt);
    if (ts > 0 && ts >= weekCutoff) {
      weekly += 1;
    }
  }
  return {
    total: list.length,
    weekly,
    hasMore: false
  };
}

export function computeAdaptivePollInterval({
  nowMs = Date.now(),
  lastActivityAtMs = 0,
  activeIntervalMs = ACTIVE_SYNC_INTERVAL_MS,
  idleIntervalMs = IDLE_SYNC_INTERVAL_MS,
  activeWindowMs = ACTIVE_SYNC_WINDOW_MS
} = {}) {
  if (lastActivityAtMs > 0 && nowMs >= lastActivityAtMs && nowMs - lastActivityAtMs < activeWindowMs) {
    return activeIntervalMs;
  }
  return idleIntervalMs;
}

export function trimSignalsForStorage(signals, maxCount = SIGNAL_LOCAL_CACHE_LIMIT) {
  if (!Array.isArray(signals)) return [];
  const limit = Math.max(1, Number(maxCount) || SIGNAL_LOCAL_CACHE_LIMIT);
  return signals.slice(0, limit);
}

export function normalizeReactions(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    if (!item || typeof item !== 'object') continue;
    const emoji = String(item.emoji || '').trim();
    const by = item.by === 'lyg' ? 'lyg' : item.by === 'beijing' ? 'beijing' : '';
    if (!REACTION_EMOJI_SET.has(emoji) || !by) continue;
    const key = `${emoji}:${by}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      emoji,
      by,
      at: typeof item.at === 'string' && item.at.trim() ? item.at.trim() : new Date().toISOString()
    });
  }
  return out;
}

export function toggleReactionList(list, emoji, partner, nowIso = new Date().toISOString()) {
  const cleanEmoji = String(emoji || '').trim();
  const by = partner === 'lyg' ? 'lyg' : partner === 'beijing' ? 'beijing' : '';
  const current = normalizeReactions(list);
  if (!REACTION_EMOJI_SET.has(cleanEmoji) || !by) {
    return { added: false, reactions: current };
  }
  const existsIdx = current.findIndex((r) => r.emoji === cleanEmoji && r.by === by);
  if (existsIdx >= 0) {
    const next = [...current];
    next.splice(existsIdx, 1);
    return { added: false, reactions: next };
  }
  return {
    added: true,
    reactions: [...current, { emoji: cleanEmoji, by, at: nowIso }]
  };
}

export function normalizeReplyPreview(input) {
  if (!input || typeof input !== 'object') return null;
  const id = typeof input.id === 'string' ? input.id.trim() : '';
  if (!id) return null;
  return {
    id,
    from: input.from === 'lyg' ? 'lyg' : 'beijing',
    label: typeof input.label === 'string' && input.label.trim() ? input.label.trim().slice(0, 20) : '悄悄话',
    note: typeof input.note === 'string' ? input.note.replace(/\r\n?/g, ' ').trim().slice(0, 60) : ''
  };
}

export function normalizeCustomPresets(list, fallback = DEFAULT_CUSTOM_PRESETS) {
  if (!Array.isArray(list)) return fallback.map((p) => ({ ...p }));
  const out = [];
  const usedIds = new Set();
  for (let i = 0; i < list.length && out.length < MAX_CUSTOM_PRESETS; i++) {
    const item = list[i];
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label || '').trim().slice(0, 12);
    if (!label) continue;
    const icon = String(item.icon || '✨').trim().slice(0, 8) || '✨';
    const defaultNote = String(item.defaultNote || label).trim().slice(0, 100) || label;
    const urgency = normalizeUrgency(item.urgency);
    const rawSound = String(item.sound || '').trim();
    const sound = VALID_SOUNDS.has(rawSound)
      ? rawSound
      : urgency === 'quiet'
        ? 'silence'
        : urgency === 'urgent'
          ? 'alarm'
          : 'bell';
    let id = String(item.id || `preset_${i + 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24);
    if (!id || usedIds.has(id)) id = `preset_${i + 1}`;
    usedIds.add(id);
    out.push({ id, icon, label, defaultNote, urgency, sound });
  }
  return out.length ? out : fallback.map((p) => ({ ...p }));
}

export function computeSchedulePresetTime(presetKey, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const baseMs = Number.isFinite(nowMs) ? nowMs : Date.now();
  const BJ_OFFSET_MS = 8 * 60 * 60 * 1000;

  if (presetKey === '30m') {
    return new Date(baseMs + 30 * 60 * 1000).toISOString();
  }
  if (presetKey === '1h') {
    return new Date(baseMs + 60 * 60 * 1000).toISOString();
  }

  const bjNow = new Date(baseMs + BJ_OFFSET_MS);
  const y = bjNow.getUTCFullYear();
  const m = bjNow.getUTCMonth();
  const d = bjNow.getUTCDate();

  if (presetKey === 'tonight23') {
    let targetUtcMs = Date.UTC(y, m, d, 23, 0, 0) - BJ_OFFSET_MS;
    if (targetUtcMs <= baseMs + 60_000) {
      targetUtcMs += 24 * 60 * 60 * 1000;
    }
    return new Date(targetUtcMs).toISOString();
  }

  if (presetKey === 'tomorrow08') {
    let targetUtcMs = Date.UTC(y, m, d, 8, 0, 0) - BJ_OFFSET_MS;
    if (targetUtcMs <= baseMs + 60_000) {
      targetUtcMs += 24 * 60 * 60 * 1000;
    }
    return new Date(targetUtcMs).toISOString();
  }

  return new Date(baseMs + 30 * 60 * 1000).toISOString();
}

export function validateDeliverAt(isoStr, now = new Date()) {
  const ms = Date.parse(String(isoStr || '').trim());
  if (Number.isNaN(ms)) {
    return { ok: false, error: '请选择有效的定时投递时间' };
  }
  const nowMs = now instanceof Date ? now.getTime() : Date.now();
  if (ms < nowMs + 60_000) {
    return { ok: false, error: '定时投递时间至少需要在 1 分钟以后哦~' };
  }
  const maxMs = nowMs + MAX_SCHEDULED_DAYS * 24 * 60 * 60 * 1000;
  if (ms > maxMs) {
    return { ok: false, error: `定时小纸条最长支持提前 ${MAX_SCHEDULED_DAYS} 天（更远的请用火漆时光胶囊）` };
  }
  return { ok: true, iso: new Date(ms).toISOString() };
}

export function buildShortcutQuickEndpoint(apiBaseUrl) {
  const clean = String(apiBaseUrl || '').trim().replace(/\/+$/, '');
  return clean ? `${clean}/signals/quick` : '';
}

export function buildShortcutTemplates({ token = '<先点击上方生成专属密钥>', partnerNick = 'TA' } = {}) {
  const safeToken = String(token || '<先点击上方生成专属密钥>').trim();
  return [
    {
      id: 'prompt_note',
      title: `💬 弹窗输字给${partnerNick}发纸条`,
      desc: '配合 iOS「请求输入」动作，锁屏点一下弹窗打句话直达对方手机（深夜自动静默）',
      json: JSON.stringify(
        {
          token: safeToken,
          note: '（在快捷指令里替换为「提供的输入」变量）',
          urgency: 'auto'
        },
        null,
        2
      )
    },
    {
      id: 'one_tap_miss',
      title: `🐾 零输入一键「想${partnerNick}了」`,
      desc: '不用打字，锁屏点一下直接发送预设暗号并写入心跳墙',
      json: JSON.stringify(
        {
          token: safeToken,
          preset: 'miss',
          urgency: 'auto'
        },
        null,
        2
      )
    },
    {
      id: 'urgent_call',
      title: `🚨 紧急呼叫${partnerNick}（响铃 30 秒）`,
      desc: '有急事找人时一键触发连续响铃（5 分钟冷却保护）',
      json: JSON.stringify(
        {
          token: safeToken,
          note: '快看手机！有急事找你~',
          urgency: 'urgent'
        },
        null,
        2
      )
    }
  ];
}
