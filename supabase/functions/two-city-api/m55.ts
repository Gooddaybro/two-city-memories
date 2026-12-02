export type PartnerId = 'beijing' | 'lyg';

export interface DailyQuestion {
  id: string;
  category: string;
  text: string;
}

export const STARTING_COUPON_POINTS = 50;
export const QA_REWARD_POINTS = 5;

export const DAILY_QA_QUESTIONS: DailyQuestion[] = [
  { id: 'q01', category: '默契', text: '如果现在能瞬移到对方身边 3 小时，你最想一起做哪件小事？' },
  { id: 'q02', category: '回忆', text: '从枣庄初遇到现在，哪个瞬间让你突然觉得“就是 TA 了”？' },
  { id: 'q03', category: '日常', text: '今天发生了一件什么小事，让你第一反应想拍下来发给对方？' },
  { id: 'q04', category: '美食', text: '下一次见面，落地后的第一顿饭你想和对方吃什么？' },
  { id: 'q05', category: '默契', text: '对方做过的哪一个无意小动作，其实偷偷戳中了你很多次？' },
  { id: 'q06', category: '未来', text: '结束异地后的第一个周末早晨，你脑海里是什么样的画面？' },
  { id: 'q07', category: '研途', text: '最近读研/实验/论文最让你头大的一件事是什么？想要哪种安慰？' },
  { id: 'q08', category: '回忆', text: '迄今为止一起走过的城市里，哪一帧画面最像电影镜头？' },
  { id: 'q09', category: '脑洞', text: '如果给小狗和小猪组一个乐队，歌名和专辑封面应该长什么样？' },
  { id: 'q10', category: '日常', text: '如果今晚可以彻底不看手机工作消息，最想和对方连麦做什么？' },
  { id: 'q11', category: '默契', text: '猜一猜对方现在手机相册里，最喜欢你们的哪一张合影？' },
  { id: 'q12', category: '未来', text: '如果有 7 天不用看返程票的假期，你最想带对方去哪座城市？' },
  { id: 'q13', category: '甜言', text: '用三个关键词形容一下这周的对方吧！' },
  { id: 'q14', category: '回忆', text: '还记得上次见面分别前，你心里没说出口的一句话是什么吗？' },
  { id: 'q15', category: '日常', text: '你觉得自己最近哪一天最想念对方？当时正在做什么？' },
  { id: 'q16', category: '脑洞', text: '如果能互换身份在北京和连云港生活一天，你最想替对方干嘛？' },
  { id: 'q17', category: '美食', text: '想给对方安利一道自己城市里藏着的宝藏小吃或夜宵！' },
  { id: 'q18', category: '默契', text: '对方开心到飞起和有点累想求抱抱时，分别会有什么小信号？' },
  { id: 'q19', category: '未来', text: '想象一下以后我们一起布置小家，屋里一定要摆哪件东西？' },
  { id: 'q20', category: '甜言', text: '最近对方说过哪句话，让你反复回味了很久？' },
  { id: 'q21', category: '研途', text: '给正在努力搞科研/写论文的对方写一句今天专属的打气口号吧！' },
  { id: 'q22', category: '回忆', text: '在连云港吹海风或在济南逛老街时，最难忘的一个小细节是？' },
  { id: 'q23', category: '日常', text: '如果此刻有一杯热饮能送到对方桌上，你会帮 TA 点什么口味？' },
  { id: 'q24', category: '脑洞', text: '假如我们一起开一家只营业到凌晨的小店，你会卖什么？' },
  { id: 'q25', category: '默契', text: '你们俩在性格上最互补的一个地方是什么？' },
  { id: 'q26', category: '未来', text: '列一件你今年冬天最想和对方一起解锁的仪式感小事！' },
  { id: 'q27', category: '甜言', text: '你觉得对方身上最可爱、最让人没辙的一个小习惯是什么？' },
  { id: 'q28', category: '回忆', text: '翻看双城心跳墙时，哪一类消息最容易让你嘴角上扬？' },
  { id: 'q29', category: '日常', text: '今天从 1 到 10 分，你的电量剩几格？怎么充最快满电？' },
  { id: 'q30', category: '脑洞', text: '如果能给我们的关系设定一首专属主题曲，你会选哪一首？' },
  { id: 'q31', category: '美食', text: '下次一起逛夜市，你负责挑哪两样，对方肯定抢着吃？' },
  { id: 'q32', category: '默契', text: '坐高铁奔赴对方城市的路上，你最喜欢在车厢里做什么？' },
  { id: 'q33', category: '未来', text: '以后养一只宠物的话，你站真小狗、真小猫还是继续只有咱俩？' },
  { id: 'q34', category: '甜言', text: '如果今天要给对方颁一个“双城最佳男友/女友奖”，颁奖词怎么写？' },
  { id: 'q35', category: '研途', text: '等毕业答辩结束那天，第一件想和对方一起庆祝的事是什么？' },
  { id: 'q36', category: '回忆', text: '第一次牵手或第一次拥抱时，你当时脑子里在想什么？' },
  { id: 'q37', category: '日常', text: '你最喜欢在一天里的哪个时间点收到对方的 Bark 弹窗？' },
  { id: 'q38', category: '脑洞', text: '如果时光机能带你回到 2026.08.08 那天，你想对当时的自己说什么？' },
  { id: 'q39', category: '默契', text: '吵架或有小情绪时，哪一招能最快把你哄好？' },
  { id: 'q40', category: '未来', text: '如果以后每年固定去海边拍一张合照，你想摆什么固定姿势？' },
  { id: 'q41', category: '美食', text: '如果彼此要给对方亲手做一道拿手菜，你准备端出什么硬菜？' },
  { id: 'q42', category: '甜言', text: '对方做过什么事，让你觉得“异地好像也没那么远”？' },
  { id: 'q43', category: '日常', text: '睡前脑海里闪过对方时，通常是哪种画风？' },
  { id: 'q44', category: '回忆', text: '在徐州重逢的那次，有没有哪个瞬间至今还记得很清楚？' },
  { id: 'q45', category: '脑洞', text: '如果下一次约会预算无限但只能玩 24 小时，怎么安排最爽？' },
  { id: 'q46', category: '默契', text: '猜猜对方手机里给你的备注或者聊天置顶背景是什么感觉？' },
  { id: 'q47', category: '研途', text: '最近有什么让你很有成就感的小进展，快拿来求夸夸！' },
  { id: 'q48', category: '未来', text: '等到相爱一周年那天，你想怎么过？' },
  { id: 'q49', category: '甜言', text: '如果必须向陌生人用一句话介绍对方，你会怎么炫耀？' },
  { id: 'q50', category: '日常', text: '分享一首你最近单曲循环、想塞进对方耳机里的歌！' },
  { id: 'q51', category: '回忆', text: '有没有一张还没拍、但你早就构图好了的双人合影场景？' },
  { id: 'q52', category: '脑洞', text: '如果双城之间修了一条 10 分钟直达的任意门，今晚谁先串门？' },
  { id: 'q53', category: '美食', text: '冬天降温的时候，最想和对方窝在一起吃什么热乎的？' },
  { id: 'q54', category: '默契', text: '你觉得你们俩在哪件事上最容易不谋而合？' },
  { id: 'q55', category: '未来', text: '想和对方一起解锁的一项新技能或小爱好是什么？' },
  { id: 'q56', category: '甜言', text: '今天想偷偷谢谢对方的一件小事是什么？' },
  { id: 'q57', category: '日常', text: '如果现在立刻放假半天，你最想把这半天浪费在哪里？' },
  { id: 'q58', category: '回忆', text: '对方送过你或者为你做过的哪件小事，你一直偷偷留着？' },
  { id: 'q59', category: '脑洞', text: '如果把我们的故事拍成一部 90 分钟电影，片名你想叫什么？' },
  { id: 'q60', category: '默契', text: '在火车站出站口一眼看见对方时，你第一动作通常是什么？' },
  { id: 'q61', category: '研途', text: '互相约定一个本周肯定能做到的小小早睡或运动目标吧！' },
  { id: 'q62', category: '未来', text: '等退休变成老小狗和老小猪时，想住海边还是住安静小院？' },
  { id: 'q63', category: '甜言', text: '此刻隔着 740 公里，最想对对方说的一句悄悄话是？' },
  { id: 'q64', category: '日常', text: '如果明天太阳升起前能许一个立刻生效的小愿望，你许什么？' }
];

export const DEFAULT_COUPONS_SEED = [
  {
    id: 'cpn_massage',
    title: '见面捏肩按摩 20 分钟券',
    icon: '💆',
    desc_text: '科研搬砖辛苦啦，下次见面专属肩颈放松服务，不准偷工减料',
    cost: 30,
    for_partner: 'both',
    created_by: 'both',
    active: true
  },
  {
    id: 'cpn_feast',
    title: '指定下顿见面大餐券',
    icon: '🍜',
    desc_text: '火锅、烤肉、海鲜还是烧烤，这一顿由持券人全权拍板！',
    cost: 50,
    for_partner: 'both',
    created_by: 'both',
    active: true
  },
  {
    id: 'cpn_forgive',
    title: '无条件和好一次券',
    icon: '🕊️',
    desc_text: '有小别扭时亮出此券，立刻进入先抱抱再讲道理模式',
    cost: 80,
    for_partner: 'both',
    created_by: 'both',
    active: true
  },
  {
    id: 'cpn_photo',
    title: '专属胶片跟拍半天券',
    icon: '📸',
    desc_text: '全程当专职摄影师，耐心找角度拍满一卷出片照',
    cost: 40,
    for_partner: 'both',
    created_by: 'both',
    active: true
  },
  {
    id: 'cpn_voice',
    title: '睡前连麦唱歌/讲故事券',
    icon: '🎤',
    desc_text: '哄睡专属频道，点播一首歌或听一段温柔晚安故事',
    cost: 25,
    for_partner: 'both',
    created_by: 'both',
    active: true
  },
  {
    id: 'cpn_milktea',
    title: '远程点一杯奶茶外卖券',
    icon: '🧋',
    desc_text: '跨城投喂！立刻给对方点一杯自选甜度和加料的快乐水',
    cost: 35,
    for_partner: 'both',
    created_by: 'both',
    active: true
  }
];

const CITY_COORDS_MAP: Record<string, [number, number]> = {
  北京: [116.4074, 39.9042],
  连云港: [119.2216, 34.5967],
  枣庄: [117.3237, 34.8105],
  济南: [117.1201, 36.6512],
  徐州: [117.2841, 34.2058],
  淄博: [118.0549, 36.8135]
};

export function getBeijingDateKey(now: Date = new Date()): string {
  const bjMs = now.getTime() + 8 * 60 * 60 * 1000;
  const d = new Date(bjMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function pickDailyQuestion(dateKey: string): DailyQuestion {
  const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let index = 0;
  if (match) {
    const utcDays = Math.floor(
      Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / (24 * 60 * 60 * 1000)
    );
    index = ((utcDays % DAILY_QA_QUESTIONS.length) + DAILY_QA_QUESTIONS.length) % DAILY_QA_QUESTIONS.length;
  } else {
    let hash = 0;
    for (let i = 0; i < dateKey.length; i++) {
      hash = (hash * 31 + dateKey.charCodeAt(i)) >>> 0;
    }
    index = hash % DAILY_QA_QUESTIONS.length;
  }
  return DAILY_QA_QUESTIONS[index];
}

export interface FormattedDailyQa {
  dateKey: string;
  questionId: string;
  questionText: string;
  category: string;
  beijingAnswered: boolean;
  lygAnswered: boolean;
  beijingAnswer: string | null;
  lygAnswer: string | null;
  beijingAnsweredAt: string | null;
  lygAnsweredAt: string | null;
  unlocked: boolean;
  unlockedAt: string | null;
}

export function formatDailyQaForPartner(
  row: Record<string, unknown> | null,
  viewerPartner: PartnerId,
  fallbackDateKey?: string
): FormattedDailyQa {
  if (!row) {
    const dk = fallbackDateKey || getBeijingDateKey();
    const q = pickDailyQuestion(dk);
    return {
      dateKey: dk,
      questionId: q.id,
      questionText: q.text,
      category: q.category,
      beijingAnswered: false,
      lygAnswered: false,
      beijingAnswer: null,
      lygAnswer: null,
      beijingAnsweredAt: null,
      lygAnsweredAt: null,
      unlocked: false,
      unlockedAt: null
    };
  }

  const bjRaw = typeof row.beijing_answer === 'string' && row.beijing_answer.trim() ? row.beijing_answer.trim() : null;
  const lygRaw = typeof row.lyg_answer === 'string' && row.lyg_answer.trim() ? row.lyg_answer.trim() : null;
  const bjAnswered = Boolean(bjRaw);
  const lygAnswered = Boolean(lygRaw);
  const unlocked = bjAnswered && lygAnswered;

  return {
    dateKey: String(row.date_key || fallbackDateKey || getBeijingDateKey()),
    questionId: String(row.question_id || 'q01'),
    questionText: String(row.question_text || ''),
    category: String(row.category || '日常'),
    beijingAnswered: bjAnswered,
    lygAnswered: lygAnswered,
    // Strict blind masking: partner answer is hidden until BOTH have answered
    beijingAnswer: unlocked || viewerPartner === 'beijing' ? bjRaw : null,
    lygAnswer: unlocked || viewerPartner === 'lyg' ? lygRaw : null,
    beijingAnsweredAt: row.beijing_answered_at ? String(row.beijing_answered_at) : null,
    lygAnsweredAt: row.lyg_answered_at ? String(row.lyg_answered_at) : null,
    unlocked,
    unlockedAt: unlocked ? String(row.unlocked_at || row.updated_at || '') || null : null
  };
}

export function normalizeBirthdayToMonthDay(raw: unknown): string | null {
  const str = String(raw ?? '').trim();
  if (!str) return null;
  const pad = (n: number) => String(n).padStart(2, '0');

  const ymd = str.match(/^(\d{4})[-./年](\d{1,2})[-./月](\d{1,2})日?$/);
  if (ymd) {
    const m = Number(ymd[2]);
    const d = Number(ymd[3]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return `${pad(m)}-${pad(d)}`;
  }

  const md = str.match(/^(\d{1,2})[-./月](\d{1,2})日?$/);
  if (md) {
    const m = Number(md[1]);
    const d = Number(md[2]);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return `${pad(m)}-${pad(d)}`;
  }

  return null;
}

export function computePartnerWallet({
  partner,
  tasks = [],
  redemptions = [],
  qaAnsweredCount = 0,
  startingPoints = STARTING_COUPON_POINTS
}: {
  partner: PartnerId;
  tasks: Array<Record<string, unknown>>;
  redemptions: Array<Record<string, unknown>>;
  qaAnsweredCount?: number;
  startingPoints?: number;
}) {
  let taskEarned = 0;
  for (const t of tasks || []) {
    const assigned = t.assigned_to ?? t.assignedTo;
    if (assigned === partner && t.status === 'done') {
      taskEarned += Math.max(0, Math.floor(Number(t.points) || 0));
    }
  }
  const qaEarned = Math.max(0, Math.floor(Number(qaAnsweredCount) || 0)) * QA_REWARD_POINTS;
  let spent = 0;
  for (const r of redemptions || []) {
    const by = r.redeemed_by ?? r.redeemedBy;
    if (by === partner && r.status !== 'cancelled') {
      spent += Math.max(0, Math.floor(Number(r.cost) || 0));
    }
  }
  const earned = taskEarned + qaEarned;
  const balance = Math.max(0, startingPoints + earned - spent);
  return {
    balance,
    earned,
    spent,
    taskEarned,
    qaEarned
  };
}

export function sanitizeTicketPayload(input: Record<string, unknown> = {}, partner?: PartnerId) {
  const route = String(input.route || '北京 → 连云港').trim().slice(0, 60) || '北京 → 连云港';
  const parts = route.split(/→|->|⇄|↔/).map((s) => s.trim()).filter(Boolean);
  const fromCity = String(input.fromCity || parts[0] || '北京').trim().slice(0, 24) || '北京';
  const toCityRaw = String(input.toCity || (parts.length > 1 ? parts[parts.length - 1] : '') || '').trim().slice(0, 24);
  const toCity = toCityRaw === '下一站' ? '' : toCityRaw;
  const coords =
    Array.isArray(input.coords) && input.coords.length === 2
      ? [Number(input.coords[0]) || 0, Number(input.coords[1]) || 0]
      : CITY_COORDS_MAP[toCity]
        ? [...CITY_COORDS_MAP[toCity]]
        : null;
  const code = String(input.code || 'MEM').trim().toUpperCase().slice(0, 8) || 'MEM';
  const trainNo = String(input.trainNo || '').trim().toUpperCase().slice(0, 16);
  const distanceRaw = Number(input.distanceKm ?? 0);
  const distanceKm = Number.isFinite(distanceRaw) ? Math.max(0, Math.min(99999, Math.round(distanceRaw))) : 0;
  const ticketTheme = input.ticketTheme === 'pink' ? 'pink' : input.ticketTheme === 'blue' ? 'blue' : '';
  const status = input.status === '已检票' ? '已检票' : '待出票';
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t ?? '').trim().slice(0, 16)).filter(Boolean).slice(0, 8)
    : toCity
      ? [toCity]
      : [];

  return {
    id: String(input.id || `t_${Date.now()}`).trim().slice(0, 48),
    date: String(input.date || '待定').trim().slice(0, 32) || '待定',
    code,
    train_no: trainNo,
    seat: String(input.seat || '').trim().slice(0, 24),
    gate: String(input.gate || '').trim().toUpperCase().slice(0, 16),
    ticket_theme: ticketTheme,
    route,
    from_city: fromCity,
    to_city: toCity,
    coords,
    distance_km: distanceKm,
    subtitle: String(input.subtitle || '下一次重逢').trim().slice(0, 48) || '下一次重逢',
    desc: String(input.desc || '').trim().slice(0, 200),
    status,
    tags,
    ...(partner ? { updated_by: partner } : {}),
    updated_at: new Date().toISOString()
  };
}

export function sanitizeMilestonePayload(input: Record<string, unknown> = {}, partner?: PartnerId) {
  const title = String(input.title || '').trim().slice(0, 48);
  const date = String(input.date || new Date().toISOString().slice(0, 10).replace(/-/g, '.')).trim().slice(0, 24);
  const city = String(input.city || '双城').trim().slice(0, 24) || '双城';
  const note = String(input.note || '').trim().slice(0, 240);
  const tags = Array.isArray(input.tags)
    ? input.tags.map((t) => String(t ?? '').trim().slice(0, 16)).filter(Boolean).slice(0, 8)
    : [city];

  return {
    id: String(input.id || `m_${Date.now()}`).trim().slice(0, 48),
    date,
    city,
    title,
    note,
    tags,
    ...(partner ? { created_by: partner } : {}),
    updated_at: new Date().toISOString()
  };
}

export function sanitizeProfilePatch(input: Record<string, unknown> = {}) {
  const name = String(input.name || '').trim().slice(0, 24);
  const nickname = String(input.nickname || '').trim().slice(0, 16);
  const role = String(input.role || '').trim().slice(0, 48);
  const birthday = String(input.birthday || '').trim().slice(0, 24);
  const birthdayMonthDay = normalizeBirthdayToMonthDay(birthday);
  const rawTags = Array.isArray(input.tags)
    ? input.tags
    : String(input.tags || '')
        .split(/[,，、\s]+/)
        .filter(Boolean);
  const tags = rawTags
    .map((t) => String(t ?? '').trim().slice(0, 16))
    .filter(Boolean)
    .slice(0, 8);
  const motto = String(input.motto || '').trim().slice(0, 120);

  return {
    ...(name ? { name } : {}),
    ...(nickname ? { nickname } : {}),
    ...(role ? { role } : {}),
    birthday,
    birthdayMonthDay,
    ...(tags.length ? { tags } : {}),
    ...(motto ? { motto } : {})
  };
}

export function mapTicketRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    date: String(row.date || '待定'),
    code: String(row.code || 'MEM'),
    trainNo: String(row.train_no || ''),
    seat: String(row.seat || ''),
    gate: String(row.gate || ''),
    ticketTheme: row.ticket_theme === 'pink' || row.ticket_theme === 'blue' ? row.ticket_theme : '',
    route: String(row.route || '北京 → 连云港'),
    fromCity: String(row.from_city || '北京'),
    toCity: String(row.to_city || ''),
    coords: Array.isArray(row.coords) && row.coords.length === 2 ? row.coords : null,
    distanceKm: Number(row.distance_km) || 0,
    subtitle: String(row.subtitle || '双城重逢'),
    desc: String(row.desc || ''),
    status: row.status === '已检票' ? '已检票' : '待出票',
    tags: Array.isArray(row.tags) ? row.tags : []
  };
}

export function mapMilestoneRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    date: String(row.date || ''),
    city: String(row.city || '双城'),
    title: String(row.title || ''),
    note: String(row.note || ''),
    tags: Array.isArray(row.tags) ? row.tags : []
  };
}

export function mapTaskRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    title: String(row.title || ''),
    points: Math.max(1, Math.floor(Number(row.points) || 10)),
    assignedTo: row.assigned_to === 'lyg' ? 'lyg' : 'beijing',
    createdBy: row.created_by === 'lyg' ? 'lyg' : 'beijing',
    status: row.status === 'done' || row.status === 'cancelled' ? row.status : 'open',
    note: String(row.note || ''),
    completedAt: row.completed_at ? String(row.completed_at) : null,
    createdAt: row.created_at ? String(row.created_at) : ''
  };
}

export function mapCouponRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    title: String(row.title || ''),
    icon: String(row.icon || '🎟️'),
    desc: String(row.desc_text || row.desc || ''),
    cost: Math.max(1, Math.floor(Number(row.cost) || 30)),
    forPartner: row.for_partner === 'beijing' || row.for_partner === 'lyg' ? row.for_partner : 'both',
    createdBy: String(row.created_by || 'both'),
    active: row.active !== false
  };
}

export function mapRedemptionRow(row: Record<string, unknown>) {
  return {
    id: String(row.id || ''),
    couponId: String(row.coupon_id || ''),
    couponTitle: String(row.coupon_title || ''),
    couponIcon: String(row.coupon_icon || '🎟️'),
    cost: Math.max(0, Math.floor(Number(row.cost) || 0)),
    redeemedBy: row.redeemed_by === 'lyg' ? 'lyg' : 'beijing',
    forPartner: row.for_partner === 'lyg' ? 'lyg' : 'beijing',
    status: row.status === 'used' ? 'used' : 'pending',
    note: String(row.note || ''),
    createdAt: row.created_at ? String(row.created_at) : '',
    usedAt: row.used_at ? String(row.used_at) : null
  };
}
