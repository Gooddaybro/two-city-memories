import {
  SCHEMA_VERSION,
  CORE_WISH_TEXT,
  CITY_COORDS,
  DEFAULT_STATE
} from '../data/defaults.js';
import { normalizeHhmm } from './utils/daily-logic.js';
import {
  normalizeSignalNote,
  normalizeUrgency,
  normalizeReactions,
  normalizeReplyPreview,
  normalizeCustomPresets,
  SIGNAL_NOTE_MAX_LENGTH
} from './utils/stage5-signal-logic.js';
import {
  DEFAULT_COUPONS,
  STARTING_COUPON_POINTS
} from './utils/stage5-m55-logic.js';

export { SCHEMA_VERSION, CORE_WISH_TEXT };

function deepClone(value) {
  return JSON.parse(JSON.stringify(value));
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function parseJsonSafe(raw) {
  if (typeof raw !== 'string') return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function inferToCity(route, fallbackCity = '') {
  if (typeof route === 'string' && route.trim()) {
    const parts = route.split(/→|->|⇄|↔/);
    const last = parts[parts.length - 1]?.trim();
    if (last && last !== '下一站') return last;
  }
  return fallbackCity;
}

function inferFromCity(route, fallbackCity = '北京') {
  if (typeof route === 'string' && route.trim()) {
    const parts = route.split(/→|->|⇄|↔/);
    const first = parts[0]?.trim();
    if (first) {
      for (const city of Object.keys(CITY_COORDS)) {
        if (first.includes(city)) return city;
      }
    }
  }
  return fallbackCity;
}

function normalizeStringArray(arr, fallback = []) {
  if (!Array.isArray(arr)) return [...fallback];
  return arr
    .map((item) => String(item ?? '').trim())
    .filter(Boolean);
}

function normalizePartner(input, fallback) {
  const src = isPlainObject(input) ? input : {};
  const coords =
    Array.isArray(src.coords) && src.coords.length === 2
      ? [Number(src.coords[0]) || fallback.coords[0], Number(src.coords[1]) || fallback.coords[1]]
      : [...fallback.coords];

  return {
    id: fallback.id,
    name: typeof src.name === 'string' && src.name.trim() ? src.name.trim() : fallback.name,
    nickname: typeof src.nickname === 'string' && src.nickname.trim() ? src.nickname.trim() : fallback.nickname,
    city: typeof src.city === 'string' && src.city.trim() ? src.city.trim() : fallback.city,
    coords,
    role: typeof src.role === 'string' && src.role.trim() ? src.role.trim() : fallback.role,
    birthday:
      typeof src.birthday === 'string' && src.birthday.trim()
        ? src.birthday.trim()
        : fallback.birthday,
    avatar: typeof src.avatar === 'string' && src.avatar.trim() ? src.avatar.trim() : fallback.avatar,
    tags: normalizeStringArray(src.tags, fallback.tags),
    motto: typeof src.motto === 'string' && src.motto.trim() ? src.motto.trim() : fallback.motto
  };
}

function normalizeTicket(item, idx) {
  const src = isPlainObject(item) ? item : {};
  const route = typeof src.route === 'string' && src.route.trim() ? src.route.trim() : '双城专列';
  const toCity =
    typeof src.toCity === 'string' && src.toCity.trim()
      ? src.toCity.trim()
      : inferToCity(route, '');
  const fromCity =
    typeof src.fromCity === 'string' && src.fromCity.trim()
      ? src.fromCity.trim()
      : inferFromCity(route, '北京');
  const coords =
    Array.isArray(src.coords) && src.coords.length === 2
      ? [Number(src.coords[0]) || 0, Number(src.coords[1]) || 0]
      : CITY_COORDS[toCity]
        ? [...CITY_COORDS[toCity]]
        : null;

  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `t_${idx + 1}`,
    date: typeof src.date === 'string' && src.date.trim() ? src.date.trim() : '待定',
    code: typeof src.code === 'string' && src.code.trim() ? src.code.trim().toUpperCase() : 'MEM',
    trainNo: typeof src.trainNo === 'string' ? src.trainNo.trim().toUpperCase() : '',
    seat: typeof src.seat === 'string' ? src.seat.trim() : '',
    gate: typeof src.gate === 'string' ? src.gate.trim().toUpperCase() : '',
    ticketTheme: src.ticketTheme === 'pink' || src.ticketTheme === 'blue' ? src.ticketTheme : '',
    route,
    fromCity,
    toCity,
    coords,
    distanceKm: Number.isFinite(Number(src.distanceKm)) ? Number(src.distanceKm) : 0,
    subtitle: typeof src.subtitle === 'string' && src.subtitle.trim() ? src.subtitle.trim() : '双城重逢',
    desc: typeof src.desc === 'string' ? src.desc.trim() : '',
    status: src.status === '已检票' ? '已检票' : '待出票',
    tags: normalizeStringArray(src.tags, toCity ? [toCity] : [])
  };
}

function normalizeMilestone(item, idx) {
  const src = isPlainObject(item) ? item : {};
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `m_${idx + 1}`,
    date: typeof src.date === 'string' && src.date.trim() ? src.date.trim() : '未定日期',
    city: typeof src.city === 'string' && src.city.trim() ? src.city.trim() : '双城',
    title: typeof src.title === 'string' && src.title.trim() ? src.title.trim() : '新纪念日',
    note: typeof src.note === 'string' ? src.note.trim() : '',
    tags: normalizeStringArray(src.tags, [])
  };
}

function normalizePhoto(item, idx) {
  const src = isPlainObject(item) ? item : {};
  const city = typeof src.city === 'string' && src.city.trim() ? src.city.trim() : '双城';
  const title = typeof src.title === 'string' && src.title.trim() ? src.title.trim() : `回忆片段 #${idx + 1}`;
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `p_${idx + 1}`,
    city,
    date: typeof src.date === 'string' && src.date.trim() ? src.date.trim() : '',
    title,
    path: typeof src.path === 'string' ? src.path.trim() : '',
    storagePath: typeof src.storagePath === 'string' ? src.storagePath.trim() : '',
    uploadedBy: src.uploadedBy === 'lyg' ? 'lyg' : src.uploadedBy === 'beijing' ? 'beijing' : '',
    createdAt: typeof src.createdAt === 'string' ? src.createdAt.trim() : '',
    isCloud: Boolean(src.isCloud),
    caption: typeof src.caption === 'string' && src.caption.trim() ? src.caption.trim() : title,
    tags: normalizeStringArray(src.tags, [city]),
    gradient:
      typeof src.gradient === 'string' && src.gradient.trim()
        ? src.gradient.trim()
        : 'linear-gradient(135deg, #1f2937, #111827)',
    presetMeta:
      typeof src.presetMeta === 'string' && src.presetMeta.trim()
        ? src.presetMeta.trim()
        : `35mm · Archive · ${city}`
  };
}

function normalizeWish(item, idx) {
  const src = isPlainObject(item) ? item : {};
  const text = typeof src.text === 'string' ? src.text.trim() : '';
  const isCore = text === CORE_WISH_TEXT;
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `w_${idx + 1}`,
    text,
    done: Boolean(src.done),
    pinned: Boolean(src.pinned) || isCore,
    author: typeof src.author === 'string' && src.author.trim() ? src.author.trim() : 'both',
    createdAt: typeof src.createdAt === 'string' && src.createdAt.trim() ? src.createdAt.trim() : '',
    doneAt: typeof src.doneAt === 'string' && src.doneAt.trim() ? src.doneAt.trim() : null,
    tags: normalizeStringArray(src.tags, isCore ? ['核心心愿', '未来'] : []),
    photoId: typeof src.photoId === 'string' ? src.photoId.trim() : '',
    photoPath: typeof src.photoPath === 'string' ? src.photoPath.trim() : '',
    photoUrl: typeof src.photoUrl === 'string' ? src.photoUrl.trim() : '',
    memoryNote: typeof src.memoryNote === 'string' ? src.memoryNote.trim().slice(0, 140) : ''
  };
}

function normalizeReceipt(input) {
  if (!isPlainObject(input) || !input.label) return null;
  return {
    icon: typeof input.icon === 'string' && input.icon.trim() ? input.icon.trim() : '💓',
    label: String(input.label).trim(),
    note: typeof input.note === 'string' ? input.note.trim().slice(0, 60) : '',
    by: input.by === 'lyg' ? 'lyg' : 'beijing',
    at: typeof input.at === 'string' && input.at.trim() ? input.at.trim() : new Date().toISOString()
  };
}

function normalizeLetter(input, fallback) {
  const src = isPlainObject(input) ? input : {};
  return {
    authorId: fallback.authorId,
    authorName:
      typeof src.authorName === 'string' && src.authorName.trim()
        ? src.authorName.trim()
        : fallback.authorName,
    nickname:
      typeof src.nickname === 'string' && src.nickname.trim()
        ? src.nickname.trim()
        : fallback.nickname,
    title: typeof src.title === 'string' && src.title.trim() ? src.title.trim() : fallback.title,
    meta: typeof src.meta === 'string' && src.meta.trim() ? src.meta.trim() : fallback.meta,
    text: typeof src.text === 'string' && src.text.trim() ? src.text : fallback.text,
    updatedAt:
      typeof src.updatedAt === 'string' && src.updatedAt.trim()
        ? src.updatedAt.trim()
        : fallback.updatedAt,
    unlockAt: typeof src.unlockAt === 'string' && src.unlockAt.trim() ? src.unlockAt.trim() : null,
    receipt: normalizeReceipt(src.receipt)
  };
}

function normalizeMood(input, fallback) {
  const src = isPlainObject(input) ? input : {};
  return {
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim() : fallback.icon,
    label: typeof src.label === 'string' && src.label.trim() ? src.label.trim() : fallback.label,
    note: typeof src.note === 'string' ? src.note.trim().slice(0, 40) : fallback.note,
    updatedAt:
      typeof src.updatedAt === 'string' && src.updatedAt.trim()
        ? src.updatedAt.trim()
        : fallback.updatedAt
  };
}

function normalizeSignal(item, idx) {
  const src = isPlainObject(item) ? item : {};
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `sig_${idx + 1}`,
    from: src.from === 'lyg' ? 'lyg' : 'beijing',
    presetId: typeof src.presetId === 'string' && src.presetId.trim() ? src.presetId.trim() : 'miss',
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim() : '🐾',
    label: typeof src.label === 'string' && src.label.trim() ? src.label.trim() : '突然想你',
    note: typeof src.note === 'string' ? normalizeSignalNote(src.note, SIGNAL_NOTE_MAX_LENGTH) : '',
    createdAt:
      typeof src.createdAt === 'string' && src.createdAt.trim()
        ? src.createdAt.trim()
        : new Date().toISOString(),
    huggedBack: Boolean(src.huggedBack),
    urgency: normalizeUrgency(src.urgency),
    imagePath: typeof src.imagePath === 'string' ? src.imagePath.trim() : '',
    imageUrl: typeof src.imageUrl === 'string' ? src.imageUrl.trim() : '',
    isSpoiler: Boolean(src.isSpoiler),
    replyToId: typeof src.replyToId === 'string' && src.replyToId.trim() ? src.replyToId.trim() : null,
    replyPreview: normalizeReplyPreview(src.replyPreview),
    reactions: normalizeReactions(src.reactions),
    readAt: typeof src.readAt === 'string' && src.readAt.trim() ? src.readAt.trim() : null
  };
}

function normalizeScheduledSignal(item, idx) {
  const src = isPlainObject(item) ? item : {};
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `sch_${idx + 1}`,
    from: src.from === 'lyg' ? 'lyg' : 'beijing',
    presetId: typeof src.presetId === 'string' && src.presetId.trim() ? src.presetId.trim() : 'custom',
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim() : '⏰',
    label: typeof src.label === 'string' && src.label.trim() ? src.label.trim() : '定时纸条',
    note: typeof src.note === 'string' ? normalizeSignalNote(src.note, SIGNAL_NOTE_MAX_LENGTH) : '',
    urgency: normalizeUrgency(src.urgency),
    imagePath: typeof src.imagePath === 'string' ? src.imagePath.trim() : '',
    imageUrl: typeof src.imageUrl === 'string' ? src.imageUrl.trim() : '',
    isSpoiler: Boolean(src.isSpoiler),
    deliverAt: typeof src.deliverAt === 'string' && src.deliverAt.trim() ? src.deliverAt.trim() : '',
    status: src.status === 'sent' || src.status === 'cancelled' ? src.status : 'pending',
    createdAt:
      typeof src.createdAt === 'string' && src.createdAt.trim()
        ? src.createdAt.trim()
        : new Date().toISOString()
  };
}

function normalizeSignalStats(input) {
  if (!isPlainObject(input)) return null;
  const total = Number(input.total);
  const weekly = Number(input.weekly);
  if (!Number.isFinite(total) || !Number.isFinite(weekly)) return null;
  return {
    total: Math.max(0, Math.floor(total)),
    weekly: Math.max(0, Math.floor(weekly)),
    hasMore: Boolean(input.hasMore)
  };
}

function normalizeCapsule(item, idx) {
  const src = isPlainObject(item) ? item : {};
  const from = src.from === 'lyg' ? 'lyg' : 'beijing';
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `cap_${idx + 1}`,
    from,
    to: src.to === 'beijing' || src.to === 'lyg' ? src.to : from === 'beijing' ? 'lyg' : 'beijing',
    title: typeof src.title === 'string' && src.title.trim() ? src.title.trim() : '一封双城时光胶囊',
    sealStyle: typeof src.sealStyle === 'string' && src.sealStyle.trim() ? src.sealStyle.trim() : '08·08',
    teaserHint:
      typeof src.teaserHint === 'string' && src.teaserHint.trim()
        ? src.teaserHint.trim()
        : '寄件人留了一点神秘感，到期就能揭晓~',
    unlockAt:
      typeof src.unlockAt === 'string' && src.unlockAt.trim()
        ? src.unlockAt.trim()
        : new Date().toISOString(),
    body: typeof src.body === 'string' ? src.body : '',
    createdAt:
      typeof src.createdAt === 'string' && src.createdAt.trim()
        ? src.createdAt.trim()
        : new Date().toISOString(),
    openedAt: typeof src.openedAt === 'string' && src.openedAt.trim() ? src.openedAt.trim() : null,
    receipt: normalizeReceipt(src.receipt)
  };
}

function normalizeDailyQaEntry(input) {
  if (!isPlainObject(input)) return null;
  const dateKey = typeof input.dateKey === 'string' ? input.dateKey.trim() : '';
  if (!dateKey) return null;
  return {
    dateKey,
    questionId: typeof input.questionId === 'string' && input.questionId.trim() ? input.questionId.trim() : 'q01',
    questionText: typeof input.questionText === 'string' ? input.questionText.trim() : '',
    category: typeof input.category === 'string' && input.category.trim() ? input.category.trim() : '日常',
    beijingAnswered: Boolean(input.beijingAnswered || (typeof input.beijingAnswer === 'string' && input.beijingAnswer.trim())),
    lygAnswered: Boolean(input.lygAnswered || (typeof input.lygAnswer === 'string' && input.lygAnswer.trim())),
    beijingAnswer: typeof input.beijingAnswer === 'string' && input.beijingAnswer.trim() ? input.beijingAnswer.trim() : null,
    lygAnswer: typeof input.lygAnswer === 'string' && input.lygAnswer.trim() ? input.lygAnswer.trim() : null,
    beijingAnsweredAt: typeof input.beijingAnsweredAt === 'string' ? input.beijingAnsweredAt.trim() : null,
    lygAnsweredAt: typeof input.lygAnsweredAt === 'string' ? input.lygAnsweredAt.trim() : null,
    unlocked: Boolean(input.unlocked),
    unlockedAt: typeof input.unlockedAt === 'string' ? input.unlockedAt.trim() : null
  };
}

function normalizeDailyQa(input) {
  const src = isPlainObject(input) ? input : {};
  const today = normalizeDailyQaEntry(src.today);
  const history = Array.isArray(src.history)
    ? src.history.map(normalizeDailyQaEntry).filter(Boolean).slice(0, 20)
    : [];
  return { today, history };
}

function normalizeWallet(input) {
  const src = isPlainObject(input) ? input : {};
  const balance = Number(src.balance);
  const earned = Number(src.earned);
  const spent = Number(src.spent);
  return {
    balance: Number.isFinite(balance) ? Math.max(0, Math.floor(balance)) : STARTING_COUPON_POINTS,
    earned: Number.isFinite(earned) ? Math.max(0, Math.floor(earned)) : 0,
    spent: Number.isFinite(spent) ? Math.max(0, Math.floor(spent)) : 0
  };
}

function normalizeShop(input) {
  const src = isPlainObject(input) ? input : {};
  const walletsSrc = isPlainObject(src.wallets) ? src.wallets : {};
  const tasks = Array.isArray(src.tasks)
    ? src.tasks
        .filter((t) => isPlainObject(t) && typeof t.title === 'string' && t.title.trim())
        .map((t, idx) => ({
          id: typeof t.id === 'string' && t.id.trim() ? t.id.trim() : `tsk_${idx + 1}`,
          title: t.title.trim().slice(0, 60),
          points: Math.max(1, Math.min(200, Math.floor(Number(t.points) || 10))),
          assignedTo: t.assignedTo === 'lyg' ? 'lyg' : 'beijing',
          createdBy: t.createdBy === 'lyg' ? 'lyg' : 'beijing',
          status: t.status === 'done' || t.status === 'cancelled' ? t.status : 'open',
          note: typeof t.note === 'string' ? t.note.trim().slice(0, 120) : '',
          completedAt: typeof t.completedAt === 'string' ? t.completedAt.trim() : null,
          createdAt: typeof t.createdAt === 'string' ? t.createdAt.trim() : ''
        }))
    : [];
  const rawCoupons = Array.isArray(src.coupons) && src.coupons.length ? src.coupons : DEFAULT_COUPONS;
  const coupons = rawCoupons
    .filter((c) => isPlainObject(c) && typeof c.title === 'string' && c.title.trim())
    .map((c, idx) => ({
      id: typeof c.id === 'string' && c.id.trim() ? c.id.trim() : `cpn_${idx + 1}`,
      title: c.title.trim().slice(0, 40),
      icon: typeof c.icon === 'string' && c.icon.trim() ? c.icon.trim().slice(0, 8) : '🎟️',
      desc: typeof c.desc === 'string' ? c.desc.trim().slice(0, 100) : '',
      cost: Math.max(1, Math.min(500, Math.floor(Number(c.cost) || 30))),
      forPartner: c.forPartner === 'beijing' || c.forPartner === 'lyg' ? c.forPartner : 'both',
      createdBy: typeof c.createdBy === 'string' && c.createdBy.trim() ? c.createdBy.trim() : 'both',
      active: c.active !== false
    }));
  const redemptions = Array.isArray(src.redemptions)
    ? src.redemptions
        .filter((r) => isPlainObject(r))
        .map((r, idx) => ({
          id: typeof r.id === 'string' && r.id.trim() ? r.id.trim() : `red_${idx + 1}`,
          couponId: typeof r.couponId === 'string' ? r.couponId.trim() : '',
          couponTitle: typeof r.couponTitle === 'string' ? r.couponTitle.trim() : '双城兑换券',
          couponIcon: typeof r.couponIcon === 'string' && r.couponIcon.trim() ? r.couponIcon.trim() : '🎟️',
          cost: Math.max(0, Math.floor(Number(r.cost) || 0)),
          redeemedBy: r.redeemedBy === 'lyg' ? 'lyg' : 'beijing',
          forPartner: r.forPartner === 'lyg' ? 'lyg' : 'beijing',
          status: r.status === 'used' ? 'used' : 'pending',
          note: typeof r.note === 'string' ? r.note.trim().slice(0, 100) : '',
          createdAt: typeof r.createdAt === 'string' ? r.createdAt.trim() : '',
          usedAt: typeof r.usedAt === 'string' ? r.usedAt.trim() : null
        }))
    : [];

  return {
    wallets: {
      beijing: normalizeWallet(walletsSrc.beijing),
      lyg: normalizeWallet(walletsSrc.lyg)
    },
    tasks,
    coupons,
    redemptions
  };
}

function normalizeRoutineSchedule(input, fallback) {
  const src = isPlainObject(input) ? input : {};
  const pauseRaw = typeof src.pauseUntil === 'string' ? src.pauseUntil.trim() : '';
  return {
    partnerId: fallback.partnerId,
    morningEnabled: src.morningEnabled === undefined ? fallback.morningEnabled : Boolean(src.morningEnabled),
    morningTime: normalizeHhmm(src.morningTime, fallback.morningTime),
    nightEnabled: src.nightEnabled === undefined ? fallback.nightEnabled : Boolean(src.nightEnabled),
    nightTime: normalizeHhmm(src.nightTime, fallback.nightTime),
    includeWeather: src.includeWeather === undefined ? fallback.includeWeather : Boolean(src.includeWeather),
    includeCheckinSummary:
      fallback.partnerId === 'lyg'
        ? false
        : src.includeCheckinSummary === undefined
          ? fallback.includeCheckinSummary
          : Boolean(src.includeCheckinSummary),
    nightSilent: src.nightSilent === undefined ? fallback.nightSilent : Boolean(src.nightSilent),
    pauseUntil: /^\d{4}-\d{2}-\d{2}$/.test(pauseRaw) ? pauseRaw : null,
    updatedAt: typeof src.updatedAt === 'string' ? src.updatedAt.trim() : ''
  };
}

function normalizeRoutineTask(item, partnerId, idx) {
  const src = isPlainObject(item) ? item : {};
  const title = typeof src.title === 'string' ? src.title.trim().slice(0, 32) : '';
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `rt_${partnerId}_${idx + 1}`,
    partnerId: partnerId === 'lyg' ? 'lyg' : 'beijing',
    icon: typeof src.icon === 'string' && src.icon.trim() ? src.icon.trim().slice(0, 8) : '✅',
    title,
    sortOrder: Number.isFinite(Number(src.sortOrder)) ? Number(src.sortOrder) : idx + 1,
    active: src.active === undefined ? true : Boolean(src.active)
  };
}

function normalizeRoutineLogs(input) {
  const out = {};
  if (!isPlainObject(input)) return out;
  for (const [key, val] of Object.entries(input)) {
    if (!isPlainObject(val)) continue;
    const partnerId = val.partnerId === 'lyg' ? 'lyg' : 'beijing';
    const routineDate = typeof val.routineDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.routineDate.trim())
      ? val.routineDate.trim()
      : String(key).split(':')[0] || '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(routineDate)) continue;
    const rawMap = isPlainObject(val.completedMap) ? val.completedMap : {};
    const completedMap = {};
    for (const [taskId, ts] of Object.entries(rawMap)) {
      if (ts) completedMap[String(taskId)] = typeof ts === 'string' ? ts.slice(0, 16) : true;
    }
    out[`${routineDate}:${partnerId}`] = {
      routineDate,
      partnerId,
      completedMap,
      dailyFocus: typeof val.dailyFocus === 'string' ? val.dailyFocus.trim().slice(0, 60) : '',
      updatedAt: typeof val.updatedAt === 'string' ? val.updatedAt.trim() : ''
    };
  }
  return out;
}

function normalizeGreetingNote(item, idx) {
  const src = isPlainObject(item) ? item : {};
  const fromPartner = src.fromPartner === 'lyg' ? 'lyg' : 'beijing';
  const toPartner = src.toPartner === 'beijing' || src.toPartner === 'lyg'
    ? src.toPartner
    : fromPartner === 'beijing'
      ? 'lyg'
      : 'beijing';
  const targetRaw = typeof src.targetDate === 'string' ? src.targetDate.trim() : '';
  return {
    id: typeof src.id === 'string' && src.id.trim() ? src.id.trim() : `gn_${idx + 1}`,
    fromPartner,
    toPartner,
    slot: src.slot === 'night' ? 'night' : 'morning',
    content: typeof src.content === 'string' ? src.content.trim().slice(0, 160) : '',
    targetDate: /^\d{4}-\d{2}-\d{2}$/.test(targetRaw) ? targetRaw : null,
    sentAt: typeof src.sentAt === 'string' && src.sentAt.trim() ? src.sentAt.trim() : null,
    createdAt:
      typeof src.createdAt === 'string' && src.createdAt.trim()
        ? src.createdAt.trim()
        : new Date().toISOString()
  };
}

function normalizeRoutine(input, fallback) {
  const src = isPlainObject(input) ? input : {};
  const schedSrc = isPlainObject(src.schedules) ? src.schedules : {};
  const tasksSrc = isPlainObject(src.tasks) ? src.tasks : {};
  return {
    schedules: {
      beijing: normalizeRoutineSchedule(schedSrc.beijing, fallback.schedules.beijing),
      lyg: normalizeRoutineSchedule(schedSrc.lyg, fallback.schedules.lyg)
    },
    tasks: {
      beijing: Array.isArray(tasksSrc.beijing)
        ? tasksSrc.beijing
            .map((t, idx) => normalizeRoutineTask(t, 'beijing', idx))
            .filter((t) => t.title.length > 0)
            .sort((a, b) => a.sortOrder - b.sortOrder)
        : deepClone(fallback.tasks.beijing),
      lyg: Array.isArray(tasksSrc.lyg)
        ? tasksSrc.lyg
            .map((t, idx) => normalizeRoutineTask(t, 'lyg', idx))
            .filter((t) => t.title.length > 0)
            .sort((a, b) => a.sortOrder - b.sortOrder)
        : deepClone(fallback.tasks.lyg)
    },
    logs: normalizeRoutineLogs(src.logs),
    myNotes: Array.isArray(src.myNotes)
      ? src.myNotes.map(normalizeGreetingNote).filter((n) => n.content.length > 0)
      : [],
    incomingPendingCount: Number.isFinite(Number(src.incomingPendingCount))
      ? Math.max(0, Number(src.incomingPendingCount))
      : 0
  };
}

export function createDefaultState() {
  return deepClone(DEFAULT_STATE);
}

export function normalizeState(input) {
  const defaults = createDefaultState();
  if (!isPlainObject(input)) {
    return defaults;
  }

  const coupleSrc = isPlainObject(input.couple) ? input.couple : {};
  const partnersSrc = isPlainObject(coupleSrc.partners) ? coupleSrc.partners : {};
  const settingsSrc = isPlainObject(input.settings) ? input.settings : {};
  const nextMeetSrc = isPlainObject(input.nextMeet) ? input.nextMeet : {};
  const lettersSrc = isPlainObject(input.letters) ? input.letters : {};

  const tickets = Array.isArray(input.tickets)
    ? input.tickets.map(normalizeTicket)
    : defaults.tickets;

  const milestones = Array.isArray(input.milestones)
    ? input.milestones.map(normalizeMilestone)
    : defaults.milestones;

  const LEGACY_PLACEHOLDER_PHOTO_PATHS = new Set([
    './images/01_zaozhuang_0808.webp',
    './images/02_jinan_09.webp',
    './images/03_lianyungang_10.webp',
    './images/04_xuzhou_1101.webp'
  ]);

  const rawPhotos = Array.isArray(input.photos)
    ? input.photos.map((item, idx) => {
        const normalized = normalizePhoto(item, idx);
        if (normalized.path === './images/06_xuzhou_night_bridge.webp') {
          return deepClone(DEFAULT_STATE.photos[0]);
        }
        return normalized;
      })
    : defaults.photos;

  const isOnlyLegacyPlaceholders =
    rawPhotos.length > 0 &&
    rawPhotos.every((p) => LEGACY_PLACEHOLDER_PHOTO_PATHS.has(p.path));

  const photos = isOnlyLegacyPlaceholders ? defaults.photos : rawPhotos;

  const wishes = Array.isArray(input.wishes)
    ? input.wishes.map(normalizeWish).filter((w) => w.text.length > 0)
    : defaults.wishes;

  return {
    schemaVersion: SCHEMA_VERSION,
    updatedAt:
      typeof input.updatedAt === 'string' && input.updatedAt.trim()
        ? input.updatedAt.trim()
        : new Date().toISOString(),
    couple: {
      startDate:
        typeof coupleSrc.startDate === 'string' && coupleSrc.startDate.trim()
          ? coupleSrc.startDate.trim()
          : defaults.couple.startDate,
      passcode:
        typeof coupleSrc.passcode === 'string' && coupleSrc.passcode.trim()
          ? coupleSrc.passcode.trim()
          : defaults.couple.passcode,
      partners: {
        beijing: normalizePartner(partnersSrc.beijing, defaults.couple.partners.beijing),
        lyg: normalizePartner(partnersSrc.lyg, defaults.couple.partners.lyg)
      }
    },
    settings: {
      lockOnOpen: Boolean(settingsSrc.lockOnOpen)
    },
    nextMeet: {
      date:
        typeof nextMeetSrc.date === 'string' && nextMeetSrc.date.trim()
          ? nextMeetSrc.date.trim()
          : defaults.nextMeet.date,
      city:
        typeof nextMeetSrc.city === 'string' && nextMeetSrc.city.trim()
          ? nextMeetSrc.city.trim()
          : defaults.nextMeet.city,
      note:
        typeof nextMeetSrc.note === 'string' && nextMeetSrc.note.trim()
          ? nextMeetSrc.note.trim()
          : defaults.nextMeet.note
    },
    milestones,
    tickets,
    photos,
    wishes,
    letters: {
      beijing: normalizeLetter(lettersSrc.beijing, defaults.letters.beijing),
      lyg: normalizeLetter(lettersSrc.lyg, defaults.letters.lyg)
    },
    moods: {
      beijing: normalizeMood(input.moods?.beijing, defaults.moods.beijing),
      lyg: normalizeMood(input.moods?.lyg, defaults.moods.lyg)
    },
    signals: Array.isArray(input.signals)
      ? input.signals.map(normalizeSignal)
      : defaults.signals,
    signalStats: normalizeSignalStats(input.signalStats),
    customPresets: Array.isArray(input.customPresets) && input.customPresets.length
      ? normalizeCustomPresets(input.customPresets)
      : null,
    scheduledSignals: Array.isArray(input.scheduledSignals)
      ? input.scheduledSignals.map(normalizeScheduledSignal).filter((s) => Boolean(s.deliverAt))
      : [],
    capsules: Array.isArray(input.capsules)
      ? input.capsules.map(normalizeCapsule)
      : defaults.capsules,
    cloudPhotos: Array.isArray(input.cloudPhotos)
      ? input.cloudPhotos
          .map((item, idx) => normalizePhoto({ ...item, isCloud: true }, idx))
          .filter((p) => Boolean(p.path))
      : [],
    dailyQa: normalizeDailyQa(input.dailyQa),
    shop: normalizeShop(input.shop),
    routine: normalizeRoutine(input.routine, defaults.routine)
  };
}

function ensureCoreWishPinned(wishes) {
  const list = Array.isArray(wishes) ? [...wishes] : [];
  const existingIdx = list.findIndex((w) => w.text === CORE_WISH_TEXT);
  if (existingIdx === -1) {
    list.unshift(deepClone(DEFAULT_STATE.wishes[0]));
  } else {
    const [core] = list.splice(existingIdx, 1);
    core.pinned = true;
    list.unshift(core);
  }
  return list;
}

export function migrateLegacyStorage(rawLegacy) {
  const legacy = isPlainObject(rawLegacy) ? rawLegacy : {};
  const tickets = parseJsonSafe(legacy.bj_lyg_tickets);
  const wishes = parseJsonSafe(legacy.bj_lyg_wishes);
  const letters = parseJsonSafe(legacy.bj_lyg_letters);
  const nextMeet = parseJsonSafe(legacy.bj_lyg_next_meet);

  const partial = {};
  if (Array.isArray(tickets)) partial.tickets = tickets;
  if (Array.isArray(wishes)) partial.wishes = wishes;
  if (isPlainObject(letters)) partial.letters = letters;
  if (isPlainObject(nextMeet)) partial.nextMeet = nextMeet;

  const normalized = normalizeState(partial);
  normalized.wishes = ensureCoreWishPinned(normalized.wishes);
  return normalized;
}

export function migrateBackupPayload(rawPayload) {
  const parsed = parseJsonSafe(rawPayload);
  if (!isPlainObject(parsed)) {
    throw new Error('无效的 JSON 备份文件：内容不是合法对象');
  }

  const hasV2 = parsed.schemaVersion === SCHEMA_VERSION;
  const hasKnownKeys =
    Array.isArray(parsed.tickets) ||
    Array.isArray(parsed.wishes) ||
    isPlainObject(parsed.letters) ||
    isPlainObject(parsed.nextMeet) ||
    isPlainObject(parsed.couple) ||
    Array.isArray(parsed.milestones);

  if (!hasV2 && !hasKnownKeys) {
    throw new Error('无效的 JSON 备份文件：缺少纪念册核心数据字段');
  }

  const normalized = normalizeState(parsed);
  if (!hasV2) {
    normalized.wishes = ensureCoreWishPinned(normalized.wishes);
  }
  return normalized;
}

export function getUnlockedCities(tickets) {
  if (!Array.isArray(tickets)) return [];
  const seen = new Set();
  for (const ticket of tickets) {
    if (!ticket || ticket.status !== '已检票') continue;
    const city =
      typeof ticket.toCity === 'string' && ticket.toCity.trim()
        ? ticket.toCity.trim()
        : inferToCity(ticket.route, '');
    if (city && city !== '下一站' && city !== '待定') {
      seen.add(city);
    }
  }
  return Array.from(seen);
}
