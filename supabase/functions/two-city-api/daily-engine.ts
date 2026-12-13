// Daily Routine Engine for Supabase Edge Function (two-city-api)
// Mirrors js/utils/daily-logic.js with Asia/Shanghai 04:00 routine-day boundary,
// weekday vs weekend human-tone copy pools, and Open-Meteo live weather helper.

export type PartnerId = 'beijing' | 'lyg';
export type DailySlot = 'morning' | 'night';

export const ROUTINE_DAY_CUTOFF_HOUR = 4;
export const COUPLE_START_DATE = '2026-08-08';

export interface RoutineScheduleRow {
  partner_id: PartnerId;
  morning_enabled: boolean;
  morning_time: string;
  night_enabled: boolean;
  night_time: string;
  include_weather: boolean;
  include_checkin_summary: boolean;
  night_silent: boolean;
  pause_until: string | null;
  updated_at?: string;
}

export interface GreetingNoteRow {
  id: string;
  from_partner: PartnerId;
  to_partner: PartnerId;
  slot: DailySlot;
  content: string;
  target_date: string | null;
  sent_at: string | null;
  created_at: string;
}

export interface CityWeatherSnapshot {
  temp: number;
  weatherCode: number;
  windSpeed: number;
  label: string;
}

export const DEFAULT_SCHEDULES_DB: Record<PartnerId, RoutineScheduleRow> = {
  beijing: {
    partner_id: 'beijing',
    morning_enabled: true,
    morning_time: '09:00',
    night_enabled: true,
    night_time: '23:15',
    include_weather: true,
    include_checkin_summary: true,
    night_silent: false,
    pause_until: null
  },
  lyg: {
    partner_id: 'lyg',
    morning_enabled: true,
    morning_time: '10:00',
    night_enabled: true,
    night_time: '00:00',
    include_weather: true,
    include_checkin_summary: false,
    night_silent: false,
    pause_until: null
  }
};

export const DEFAULT_TASKS_DB: Record<
  PartnerId,
  Array<{ id: string; partner_id: PartnerId; icon: string; title: string; sort_order: number; active: boolean }>
> = {
  beijing: [
    { id: 'rt_bj_breakfast', partner_id: 'beijing', icon: '🥐', title: '按时吃早饭', sort_order: 1, active: true },
    { id: 'rt_bj_water', partner_id: 'beijing', icon: '💧', title: '喝够温水', sort_order: 2, active: true },
    { id: 'rt_bj_study', partner_id: 'beijing', icon: '📚', title: '完成今日科研/学习任务', sort_order: 3, active: true },
    { id: 'rt_bj_walk', partner_id: 'beijing', icon: '🏃', title: '离开工位活动/散步', sort_order: 4, active: true },
    { id: 'rt_bj_sleep', partner_id: 'beijing', icon: '🌙', title: '不熬夜按时睡觉', sort_order: 5, active: true }
  ],
  lyg: [
    { id: 'rt_lyg_breakfast', partner_id: 'lyg', icon: '🥐', title: '按时吃早饭', sort_order: 1, active: true },
    { id: 'rt_lyg_water', partner_id: 'lyg', icon: '💧', title: '喝够温水', sort_order: 2, active: true },
    { id: 'rt_lyg_study', partner_id: 'lyg', icon: '📚', title: '完成今日学习/课题任务', sort_order: 3, active: true },
    { id: 'rt_lyg_walk', partner_id: 'lyg', icon: '🏃', title: '出去活动/散散步', sort_order: 4, active: true },
    { id: 'rt_lyg_sleep', partner_id: 'lyg', icon: '🌙', title: '不熬夜按时睡觉', sort_order: 5, active: true }
  ]
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function normalizeHhmm(raw: unknown, fallback = '09:00'): string {
  const m = String(raw ?? '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const hh = Number(m[1]);
  const mm = Number(m[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return fallback;
  return `${pad2(hh)}:${pad2(mm)}`;
}

export function getBeijingParts(now = new Date()) {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const year = bj.getUTCFullYear();
  const month = bj.getUTCMonth() + 1;
  const day = bj.getUTCDate();
  const hour = bj.getUTCHours();
  const minute = bj.getUTCMinutes();
  const dayOfWeek = bj.getUTCDay();
  return {
    year,
    month,
    day,
    hour,
    minute,
    dayOfWeek,
    ymd: `${year}-${pad2(month)}-${pad2(day)}`,
    hhmm: `${pad2(hour)}:${pad2(minute)}`
  };
}

export function shiftYmd(ymd: string, deltaDays: number): string {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return ymd;
  const utc = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) + deltaDays * 86_400_000;
  const d = new Date(utc);
  return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function getRoutineDateStr(now = new Date(), cutoffHour = ROUTINE_DAY_CUTOFF_HOUR): string {
  const parts = getBeijingParts(now);
  return parts.hour < cutoffHour ? shiftYmd(parts.ymd, -1) : parts.ymd;
}

export function isWeekendRoutineDate(routineDateStr: string): boolean {
  const m = String(routineDateStr || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const dow = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))).getUTCDay();
  return dow === 0 || dow === 6;
}

export function toRoutineOffsetMinutes(hhmm: string, cutoffHour = ROUTINE_DAY_CUTOFF_HOUR): number {
  const clean = normalizeHhmm(hhmm, '09:00');
  const [hh, mm] = clean.split(':').map(Number);
  const mins = hh * 60 + mm;
  return hh < cutoffHour ? mins + 1440 : mins;
}

export function isTimeInTriggerWindow(
  now: Date,
  targetHhmm: string,
  windowMinutes = 10,
  cutoffHour = ROUTINE_DAY_CUTOFF_HOUR
): boolean {
  const bj = getBeijingParts(now);
  const nowOffset = toRoutineOffsetMinutes(bj.hhmm, cutoffHour);
  const targetOffset = toRoutineOffsetMinutes(targetHhmm, cutoffHour);
  const diff = nowOffset - targetOffset;
  return diff >= 0 && diff < windowMinutes;
}

export function isPausedOnDate(pauseUntil: string | null | undefined, routineDateStr: string): boolean {
  const clean = String(pauseUntil || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
  return routineDateStr <= clean;
}

export function computeDaysTogether(routineDateStr: string, startDate = COUPLE_START_DATE): number {
  const parse = (s: string) => {
    const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  };
  const todayUtc = parse(routineDateStr);
  const startUtc = parse(startDate);
  if (todayUtc === null || startUtc === null) return 1;
  return Math.max(1, Math.floor((todayUtc - startUtc) / 86_400_000) + 1);
}

function describeWmoCode(code: number): string {
  if (code === 0) return '晴';
  if (code === 1 || code === 2) return '多云';
  if (code === 3) return '阴';
  if (code === 45 || code === 48) return '有雾';
  if (code >= 51 && code <= 57) return '细雨';
  if (code >= 61 && code <= 65) return '降雨';
  if (code >= 66 && code <= 67) return '冻雨';
  if (code >= 71 && code <= 77) return '降雪';
  if (code >= 80 && code <= 82) return '阵雨';
  if (code >= 85 && code <= 86) return '阵雪';
  if (code >= 95) return '雷阵雨';
  return '多云';
}

export async function fetchCityWeatherSafe(partnerId: PartnerId): Promise<CityWeatherSnapshot | null> {
  const [lat, lng] = partnerId === 'lyg' ? [34.5967, 119.2216] : [39.9042, 116.4074];
  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}` +
    `&current=temperature_2m,weather_code,wind_speed_10m&timezone=Asia%2FShanghai`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);
  try {
    const resp = await fetch(url, { signal: controller.signal });
    if (!resp.ok) return null;
    const data = await resp.json();
    const cur = data?.current;
    if (!cur || typeof cur.temperature_2m !== 'number') return null;
    const weatherCode = Number(cur.weather_code ?? 0);
    return {
      temp: Math.round(Number(cur.temperature_2m)),
      weatherCode,
      windSpeed: Number(cur.wind_speed_10m ?? 0),
      label: describeWmoCode(weatherCode)
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export function formatWeatherSentence(partnerId: PartnerId, weather: CityWeatherSnapshot | null): string {
  if (!weather || typeof weather.temp !== 'number' || Number.isNaN(weather.temp)) return '';
  const city = partnerId === 'lyg' ? '连云港' : '北京';
  const temp = Math.round(weather.temp);
  const label = String(weather.label || '').trim();
  const code = Number(weather.weatherCode ?? -1);
  const wind = Number(weather.windSpeed ?? 0);

  const isRainOrSnow = (code >= 51 && code <= 67) || (code >= 71 && code <= 86) || code >= 95;
  if (isRainOrSnow) {
    return `${city}今天 ${temp}°C ${label}，出门记得带伞。`;
  }
  if (temp <= 5) {
    return partnerId === 'lyg'
      ? `${city}今天 ${temp}°C ${label}，海风冷记得拉好拉链。`
      : `${city}今天 ${temp}°C ${label}，有点冷出门多穿件厚衣服。`;
  }
  if (wind >= 22) {
    return `${city}今天风有点大（${temp}°C ${label}），出门注意防风保暖。`;
  }
  if (temp >= 32) {
    return `${city}今天 ${temp}°C ${label}挺热的，注意防晒多喝水。`;
  }
  return `${city}今天 ${temp}°C ${label}。`;
}

// ============================================================================
// HUMAN-TONE COPY POOLS (Weekday Mon-Fri vs Weekend Sat-Sun)
// ============================================================================

const BEIJING_MORNING_WEEKDAY = [
  { title: '早呀，起来吃早饭了', body: '九点了，别空着肚子就钻实验室，先吃口热乎的再干活。' },
  { title: '醒了没，记得垫垫肚子', body: '再忙也别把早饭省掉，顺路买口热乎的吃，别又拖到中午。' },
  { title: '早安，先吃早饭', body: '新的一天开始咯，先把肚子填饱再去折腾实验和数据，今天顺顺利利。' },
  { title: '起床咯，喝口热水', body: '醒了就先去吃点热的醒醒神，坐下干活之后记得多喝温水。' },
  { title: '早呀，别空腹忙活', body: '今天手头的事慢慢推进，先吃顿像样的早饭，吃饱了才有力气。' },
  { title: '早安，好好吃饭', body: '到点了，别光顾着看电脑忘了吃早饭，中午也别随便凑合。' },
  { title: '起来了没，吃点热的', body: '今天也要稳稳的，先吃口热乎早饭再出门，照顾好自己。' },
  { title: '早呀，今天顺顺利利', body: '早饭不能省，垫完肚子再开启今天的学习和科研，加油。' }
];

const BEIJING_MORNING_WEEKEND = [
  { title: '周末早呀', body: '难得周末，睡够了就慢慢起来吃顿热乎的早午饭，今天好好歇一歇。' },
  { title: '周末了，记得吃点东西', body: '今天不用赶时间，先吃口顺口的再决定怎么放松，别老盯着屏幕。' },
  { title: '早呀，今天慢一点', body: '周末就该轻轻松松过，睡饱了就起来喝杯水吃点好吃的。' },
  { title: '醒了没，吃顿好的', body: '今天是周末啦，慢慢收拾完去吃顿舒服的早午饭，给自己充个电。' },
  { title: '周末愉快，先垫垫肚子', body: '起得晚也没关系，记得吃口热乎的再出门溜达或者宅着放松。' },
  { title: '周末早安，好好休息', body: '难得清闲，先填饱肚子，今天怎么舒服怎么来。' }
];

const BEIJING_NIGHT_WEEKDAY = [
  { title: '晚安', body: '十一点一刻了，实验和数据明天再弄吧，早点洗漱躺下，晚安。' },
  { title: '早点睡啦', body: '今天辛苦啦，别再刷手机熬夜了，早点睡明天精神好，晚安。' },
  { title: '别熬夜了，晚安', body: '差不多该收工啦，剩下的明天接着干，洗完澡早点闭眼，晚安。' },
  { title: '快去洗漱睡觉', body: '到点了，把电脑和手机放一边吧，好好睡一觉，明天见。' },
  { title: '辛苦啦，晚安', body: '忙了一整天也该歇歇了，盖好被子早点休息，晚安。' },
  { title: '晚安，明天见', body: '别硬撑着熬夜啦，今晚早点睡，养足精神明天顺顺利利，晚安。' },
  { title: '到点睡觉咯', body: '十一点一刻啦，给大脑断个电，乖乖躺下睡觉吧，晚安。' },
  { title: '早点躺下，晚安', body: '今天也认真过完啦，早点关灯休息，晚安好梦。' }
];

const BEIJING_NIGHT_WEEKEND = [
  { title: '晚安', body: '周末也别刷手机刷太晚呀，早点躺下睡个踏实觉，晚安。' },
  { title: '周末也早点睡啦', body: '今天过得轻松吗？到点了，放下手机早点睡吧，晚安。' },
  { title: '别刷太晚，晚安', body: '十一点一刻了，周末好好睡个够本觉才算休息，快去睡吧，晚安。' },
  { title: '早点休息，晚安', body: '别再划拉手机啦，盖好被子舒舒服服睡一觉，晚安。' },
  { title: '睡个好觉，晚安', body: '今天玩累了或者宅够了就早点躺下吧，睡个安稳觉，晚安。' },
  { title: '周末晚安', body: '差不多该关灯睡觉咯，早点休息，晚安好梦。' }
];

const LYG_MORNING_WEEKDAY = [
  {
    titlePrefix: '🐶 小狗给你发来的早安',
    body: '小猪起床啦！小狗在北京已经开工了，你快去吃口热乎早饭别饿着，今天也要乖乖照顾好自己。'
  },
  {
    titlePrefix: '☀️ 来自小狗的十点早安',
    body: '十点整，小狗隔着 740 公里喊小猪吃早饭啦！忙课题归忙课题，别忘了多喝水，想你。'
  },
  {
    titlePrefix: '🐶 小狗准点报到：小猪早安',
    body: '小猪早安！小狗已经起来搬砖咯，记得先垫垫肚子再干正事，不要空着肚子硬扛。'
  },
  {
    titlePrefix: '💛 小狗的专属早安送达',
    body: '小猪醒了没？小狗按时来叫你起床啦，先去吃顿热乎的，今天顺顺利利开开心心。'
  },
  {
    titlePrefix: '🐶 小狗给你发来的早安',
    body: '早安小猪，小狗在北京这边想着你呢。上午别光坐着，吃好早饭喝点热水，忙完随时找我聊天。'
  },
  {
    titlePrefix: '☀️ 来自小狗的十点早安',
    body: '小狗十点准时上线：小猪快起床吃早饭啦！今天也要元气满满的，不许不好好吃饭。'
  },
  {
    titlePrefix: '🐶 小狗准点报到：小猪早安',
    body: '小猪早呀，小狗已经开始今天的事儿啦。你慢慢收拾，记得吃口热的再出门，想你了。'
  },
  {
    titlePrefix: '💛 小狗的专属早安送达',
    body: '来自北京小狗的早安问候：小猪醒了就去吃点好吃的早饭，不管今天忙不忙，我都一直惦记着你。'
  }
];

const LYG_MORNING_WEEKEND = [
  {
    titlePrefix: '🐶 小狗给你发来的周末早安',
    body: '小猪周末早安！今天不用赶时间，睡到自然醒慢慢去吃顿好吃的早午饭，想逛逛还是窝着追剧都开心，小狗想你啦。'
  },
  {
    titlePrefix: '☀️ 来自小狗的周末早安',
    body: '小猪睡饱了没？周末就该舒舒服服的，先吃点好吃的垫垫肚子，今天开开心心放空一下，小狗陪着你。'
  },
  {
    titlePrefix: '🐶 小狗准点报到：小猪周末早安',
    body: '十点整，小狗来给小猪送周末早安啦！今天什么都不用急，慢慢起床吃顿顺口的，好好享受周末。'
  },
  {
    titlePrefix: '💛 小狗的周末专属早安',
    body: '周末早呀小猪！昨晚睡得好不好？今天想去外面溜达还是在寝室躺平都随你，记得吃顿好的就行，想你。'
  },
  {
    titlePrefix: '🐶 小狗给你发来的周末早安',
    body: '小狗准时喊小猪吃早午饭啦！难得周末，别总操心平时那些事儿，今天只管轻松开心。'
  },
  {
    titlePrefix: '☀️ 来自小狗的周末早安',
    body: '小猪周末早安！小狗在北京想你了，快起来喝口温水吃点好吃的，祝我们小猪今天玩得开心。'
  }
];

const LYG_NIGHT_WEEKDAY = [
  {
    titlePrefix: '🌙 小狗给你发来的晚安',
    body: '小猪，十二点啦，今天正式收工！放下手机别熬夜了，盖好被子好好睡觉，小狗在北京陪着你，晚安好梦。'
  },
  {
    titlePrefix: '🐶 来自小狗的零点晚安',
    body: '小猪辛苦一整天啦，现在把事儿和手机都放一边，乖乖闭眼睡觉。明天十点小狗再来叫你，晚安。'
  },
  {
    titlePrefix: '🌙 小狗的零点晚安送达',
    body: '零点到啦小猪！不管今天累不累、顺不顺，现在都翻篇咯，钻进被窝睡个好觉，小狗一直都在，晚安。'
  },
  {
    titlePrefix: '💛 小狗哄小猪睡觉啦',
    body: '小猪，十二点整啦，不许再刷手机咯。快点躺好闭上眼睛，梦里见，小狗在北京想你，晚安。'
  },
  {
    titlePrefix: '🌙 小狗给你发来的晚安',
    body: '今天也辛苦我们小猪啦，现在正式进入睡觉时间，盖好被子别着凉，晚安好梦。'
  },
  {
    titlePrefix: '🐶 来自小狗的零点晚安',
    body: '小狗的零点晚安准时送到：小猪早点放下手机好好休息，明天又是新的一天，晚安。'
  },
  {
    titlePrefix: '🌙 小狗的零点晚安送达',
    body: '十二点了小猪，忙完一整天该彻底放松啦。乖乖睡觉别熬太晚，小狗心里一直挂念着你，晚安。'
  },
  {
    titlePrefix: '💛 小狗哄小猪睡觉啦',
    body: '小猪，零点啦，关灯睡觉咯！把疲惫都留在今天，睡醒又是元气小猪，晚安。'
  }
];

const LYG_NIGHT_WEEKEND = [
  {
    titlePrefix: '🌙 小狗给你发来的周末晚安',
    body: '小猪，十二点啦，今天玩得开心吗？周末也别刷手机刷太晚，钻进被窝舒舒服服睡一觉，小狗在北京想你，晚安好梦。'
  },
  {
    titlePrefix: '🐶 来自小狗的周末零点晚安',
    body: '零点到啦小猪！不管今天是出去溜达了还是宅着追剧，现在都该乖乖睡觉咯，盖好被子，晚安。'
  },
  {
    titlePrefix: '🌙 小狗的周末晚安送达',
    body: '小猪周末晚安！快把手机放下闭眼吧，睡个踏踏实实的好觉，小狗一直在你这边，晚安好梦。'
  },
  {
    titlePrefix: '💛 小狗哄小猪睡觉啦',
    body: '十二点整，小狗准时来哄小猪睡觉啦。周末好好休息才最重要，别熬夜咯，梦里见，晚安。'
  },
  {
    titlePrefix: '🌙 小狗给你发来的周末晚安',
    body: '小猪，今天过得舒不舒服呀？到点了就早点钻被窝休息吧，小狗隔着 740 公里抱抱你，晚安。'
  },
  {
    titlePrefix: '🐶 来自小狗的周末零点晚安',
    body: '周末的零点晚安送达！小猪快关灯睡觉吧，盖好被子别冻着，明天见，晚安。'
  }
];

function hashDateSeed(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i += 1) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return hash;
}

export function selectPendingGreetingNote(
  notes: GreetingNoteRow[],
  toPartner: PartnerId,
  slot: DailySlot,
  routineDateStr: string
): GreetingNoteRow | null {
  const list = (notes || []).filter(
    (n) => n && n.to_partner === toPartner && n.slot === slot && !n.sent_at && String(n.content || '').trim()
  );
  if (!list.length) return null;

  const exact = list
    .filter((n) => n.target_date === routineDateStr)
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  if (exact.length) return exact[0];

  const queue = list
    .filter((n) => !n.target_date)
    .sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')));
  return queue[0] || null;
}

export function buildDailyPushMessage(params: {
  partnerId: PartnerId;
  slot: DailySlot;
  routineDateStr: string;
  weather?: CityWeatherSnapshot | null;
  includeWeather?: boolean;
  checkinSummary?: { completed: number; total: number } | null;
  includeCheckinSummary?: boolean;
  customNote?: GreetingNoteRow | null;
  nightSilent?: boolean;
}) {
  const isLyg = params.partnerId === 'lyg';
  const isMorning = params.slot === 'morning';
  const weekend = isWeekendRoutineDate(params.routineDateStr);
  const days = computeDaysTogether(params.routineDateStr, COUPLE_START_DATE);
  const seed = hashDateSeed(`${params.routineDateStr}:${params.partnerId}:${params.slot}`);

  let title = '';
  let body = '';

  if (isLyg) {
    const pool = isMorning
      ? weekend
        ? LYG_MORNING_WEEKEND
        : LYG_MORNING_WEEKDAY
      : weekend
        ? LYG_NIGHT_WEEKEND
        : LYG_NIGHT_WEEKDAY;
    const picked = pool[seed % pool.length];
    title = `${picked.titlePrefix} · 第 ${days} 天`;
    body = params.customNote?.content ? String(params.customNote.content).trim() : picked.body;
  } else {
    const pool = isMorning
      ? weekend
        ? BEIJING_MORNING_WEEKEND
        : BEIJING_MORNING_WEEKDAY
      : weekend
        ? BEIJING_NIGHT_WEEKEND
        : BEIJING_NIGHT_WEEKDAY;
    const picked = pool[seed % pool.length];
    title = params.customNote?.content
      ? isMorning
        ? weekend
          ? '周末早呀'
          : '早呀'
        : '晚安'
      : picked.title;
    body = params.customNote?.content ? String(params.customNote.content).trim() : picked.body;
  }

  if (isMorning && params.includeWeather && params.weather) {
    const tip = formatWeatherSentence(params.partnerId, params.weather);
    if (tip) body = `${body} ${tip}`;
  }

  // Strictly only for 小狗 (beijing), NEVER for 小猪 (lyg)
  if (!isLyg && params.includeCheckinSummary) {
    if (isMorning) {
      body = `${body} 今日打卡已开启。`;
    } else if (params.checkinSummary && params.checkinSummary.total > 0) {
      if (params.checkinSummary.completed >= params.checkinSummary.total) {
        body = `${body} 今天 ${params.checkinSummary.total}/${params.checkinSummary.total} 项打卡全部完成，真不错。`;
      } else {
        body = `${body} 今天完成了 ${params.checkinSummary.completed}/${params.checkinSummary.total} 项打卡。`;
      }
    }
  }

  const nightSilent = Boolean(params.nightSilent);
  const sound = isMorning ? 'minuet' : nightSilent ? 'silence' : 'calypso';
  const level = !isMorning && nightSilent ? 'passive' : 'active';

  return {
    key: `${params.routineDateStr}:daily_${params.slot}:${params.partnerId}`,
    type: `daily_${params.slot}`,
    target: params.partnerId,
    slot: params.slot,
    routineDate: params.routineDateStr,
    isWeekend: weekend,
    usedCustomNoteId: params.customNote?.id || null,
    title: title.slice(0, 64),
    body: body.slice(0, 200),
    sound,
    level
  };
}
