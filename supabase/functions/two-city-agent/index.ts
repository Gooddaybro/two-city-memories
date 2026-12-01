// Supabase Edge Function: two-city-agent
// 第四阶段「双城小邮差」AI 助手网关：
// - 复用双人 0808 HMAC-SHA256 身份校验（小狗 / 小猪各自私密会话）
// - 默认接入 DeepSeek（deepseek-chat），通过 Secrets 一键兼容 OpenAI GPT / 中转站
// - 内置每日/每分钟配额限流与 token 用量统计
// - 双源上下文拼装（严格屏蔽未到期时光胶囊正文与暗号）
// - 最多 3 轮 Tool Calling（2 个只读检索工具 + 4 个前端可编辑确认卡片工具）+ SSE 流式输出

type PartnerId = 'beijing' | 'lyg';

const ALLOWED_ORIGINS = new Set([
  'https://gooddaybro.github.io',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
  'http://127.0.0.1:3000',
  'http://localhost:3000'
]);

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') || '';
const SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
const COUPLE_SECRET = Deno.env.get('COUPLE_SECRET') || '0808';
const TOKEN_SECRET = Deno.env.get('TOKEN_SECRET') || `two-city-hmac-${COUPLE_SECRET}`;

function getLlmConfig() {
  const baseUrl = (Deno.env.get('LLM_BASE_URL') || 'https://api.deepseek.com/v1')
    .trim()
    .replace(/\/+$/, '');
  const apiKey = (Deno.env.get('LLM_API_KEY') || '').trim();
  const model = (Deno.env.get('LLM_MODEL') || 'deepseek-chat').trim() || 'deepseek-chat';
  const dailyLimit = Math.max(1, Number(Deno.env.get('AGENT_DAILY_LIMIT') || 80) || 80);
  const minuteLimit = Math.max(1, Number(Deno.env.get('AGENT_MINUTE_LIMIT') || 10) || 10);
  return { baseUrl, apiKey, model, dailyLimit, minuteLimit };
}

const PARTNER_META: Record<PartnerId, { name: string; nick: string; city: string; emoji: string; other: PartnerId }> = {
  beijing: { name: '许金阳', nick: '小狗', city: '北京', emoji: '🐶', other: 'lyg' },
  lyg: { name: '渐姝君', nick: '小猪', city: '连云港', emoji: '🐷', other: 'beijing' }
};

const VALID_SEALS = new Set(['08·08', '🐶×🐷', '🚄']);

function corsHeaders(origin: string | null, contentType = 'application/json; charset=utf-8') {
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : 'https://gooddaybro.github.io';
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Content-Type': contentType
  };
}

function jsonResp(data: unknown, status = 200, origin: string | null = null) {
  return new Response(JSON.stringify(data), { status, headers: corsHeaders(origin) });
}

async function hmacSign(payload: string): Promise<string> {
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

async function verifyToken(req: Request): Promise<PartnerId | null> {
  const auth = req.headers.get('Authorization') || '';
  const token = auth.replace(/^Bearer\s+/i, '').trim();
  const [body, sig] = token.split('.');
  if (!body || !sig) return null;
  const expected = await hmacSign(body);
  if (sig !== expected) return null;
  try {
    const padded = body.replace(/-/g, '+').replace(/_/g, '/');
    const parsed = JSON.parse(atob(padded));
    return parsed?.partner === 'beijing' || parsed?.partner === 'lyg' ? parsed.partner : null;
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

function getBeijingDayRange() {
  const offsetMs = 8 * 3600 * 1000;
  const nowBj = new Date(Date.now() + offsetMs);
  const yyyy = nowBj.getUTCFullYear();
  const mm = String(nowBj.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(nowBj.getUTCDate()).padStart(2, '0');
  const hh = String(nowBj.getUTCHours()).padStart(2, '0');
  const min = String(nowBj.getUTCMinutes()).padStart(2, '0');

  const startIso = new Date(`${yyyy}-${mm}-${dd}T00:00:00+08:00`).toISOString();
  const nextMidnightIso = new Date(Date.parse(startIso) + 24 * 3600 * 1000).toISOString();
  return {
    dateLabel: `${yyyy}-${mm}-${dd} ${hh}:${min} (北京时间)`,
    startIso,
    resetAt: nextMidnightIso
  };
}

async function computeQuota(partner: PartnerId) {
  const cfg = getLlmConfig();
  const { startIso, resetAt } = getBeijingDayRange();
  const rows =
    (await dbFetch(
      `ai_chat_messages?select=role,prompt_tokens,completion_tokens,created_at&partner_id=eq.${partner}&created_at=gte.${encodeURIComponent(startIso)}`
    )) || [];

  const nowMs = Date.now();
  let dailyUsed = 0;
  let minuteUsed = 0;
  let totalTokensToday = 0;

  for (const row of rows) {
    if (row.role === 'user') {
      dailyUsed += 1;
      const ts = Date.parse(String(row.created_at || ''));
      if (!Number.isNaN(ts) && nowMs - ts < 60_000) {
        minuteUsed += 1;
      }
    } else if (row.role === 'assistant') {
      totalTokensToday += Number(row.prompt_tokens || 0) + Number(row.completion_tokens || 0);
    }
  }

  return {
    dailyUsed,
    dailyLimit: cfg.dailyLimit,
    remainingToday: Math.max(0, cfg.dailyLimit - dailyUsed),
    minuteUsed,
    minuteLimit: cfg.minuteLimit,
    totalTokensToday,
    model: cfg.model,
    resetAt
  };
}

function sanitizeClientContext(raw: Record<string, unknown> | null | undefined) {
  if (!raw || typeof raw !== 'object') {
    return { startDate: '2026-08-08', nextMeet: {}, weather: {}, milestones: [], tickets: [] };
  }
  const nextMeetRaw = (raw.nextMeet && typeof raw.nextMeet === 'object' ? raw.nextMeet : {}) as Record<string, unknown>;
  const weatherRaw = (raw.weather && typeof raw.weather === 'object' ? raw.weather : {}) as Record<string, unknown>;
  const milestones = Array.isArray(raw.milestones)
    ? raw.milestones.slice(-12).map((m: Record<string, unknown>) => ({
        date: String(m?.date || '').slice(0, 24),
        city: String(m?.city || '').slice(0, 24),
        title: String(m?.title || '').slice(0, 40),
        note: String(m?.note || '').slice(0, 100)
      }))
    : [];
  const tickets = Array.isArray(raw.tickets)
    ? raw.tickets.slice(-12).map((t: Record<string, unknown>) => ({
        date: String(t?.date || '').slice(0, 32),
        route: String(t?.route || '').slice(0, 48),
        subtitle: String(t?.subtitle || '').slice(0, 48),
        status: String(t?.status || '').slice(0, 16)
      }))
    : [];

  return {
    startDate: String(raw.startDate || '2026-08-08').slice(0, 10),
    nextMeet: {
      date: String(nextMeetRaw.date || '').slice(0, 20),
      city: String(nextMeetRaw.city || '').slice(0, 40),
      note: String(nextMeetRaw.note || '').slice(0, 120)
    },
    weather: weatherRaw,
    milestones,
    tickets
  };
}

function buildSystemPrompt(partner: PartnerId, clientCtx: ReturnType<typeof sanitizeClientContext>) {
  const me = PARTNER_META[partner];
  const other = PARTNER_META[me.other];
  const { dateLabel } = getBeijingDayRange();
  const startMs = Date.parse(`${clientCtx.startDate || '2026-08-08'}T00:00:00+08:00`);
  const daysTogether = Number.isNaN(startMs)
    ? 0
    : Math.max(1, Math.floor((Date.now() - startMs) / (24 * 3600 * 1000)) + 1);

  return [
    '你是「双城小邮差」，许金阳（北京·小狗）与渐姝君（连云港·小猪）专属「双城约会纪念册」里的温柔默契 AI 助手。',
    `当前正在与你私密对话的是：${me.name}（昵称「${me.nick}」，所在城市：${me.city}）；TA 的另一半是：${other.name}（昵称「${other.nick}」，所在城市：${other.city}）。`,
    `当前时间：${dateLabel}。两人相恋起始日：${clientCtx.startDate}（已相恋第 ${daysTogether} 天）。`,
    '',
    '【性格与语气】',
    '- 像一位懂你们故事、温暖克制的浪漫老朋友：自然、真诚、简练，不要油腻或过度煽情，也不要像冰冷机器人。',
    '- 这是个人私密对话，另一半看不到聊天记录，适合陪聊、做异地约会攻略、润色长信或偷偷准备惊喜。',
    '',
    '【工具使用准则】',
    '1. 涉及查询两地心情、最近信号、心愿单、车票、大事记、双城来信或已解锁时光胶囊时，优先调用 `get_two_city_overview` 或 `query_memories` 获取最新真实数据，不要编造。',
    '2. 当用户想「新增心愿 / 更新今日心情 / 给另一半发悄悄话 / 起草并封存火漆时光胶囊」时，务必调用对应的 `propose_*` 工具生成可编辑确认卡片，并在文字回复中温柔提醒用户“可以在下方卡片直接修改内容，确认无误再点按钮提交”。',
    '3. 绝对严禁猜测或编造未到期时光胶囊的内容。',
    '4. 下次见面参考信息（来自前端）：' + JSON.stringify(clientCtx.nextMeet)
  ].join('\n');
}

const AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'get_two_city_overview',
      description: '获取北京与连云港双方最新心情贴纸、最近互动信号、两地实时天气、下次见面倒计时与相恋天数。',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'query_memories',
      description: '检索双城心愿单、大事记里程碑、高铁车票足迹、双城长信摘要及已到期解锁的时光胶囊（自动排除未解锁胶囊）。',
      parameters: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['all', 'wishes', 'milestones', 'tickets', 'letters', 'unlocked_capsules'],
            description: '要查询的记忆分类'
          },
          keyword: {
            type: 'string',
            description: '可选筛选关键词，例如城市名或心愿关键词'
          }
        },
        required: ['category']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_add_wish',
      description: '向用户展示一张可编辑的「新增双城心愿」确认卡片，用户确认后再真正写入心愿单并推送给另一半。',
      parameters: {
        type: 'object',
        properties: {
          text: { type: 'string', description: '心愿内容，不超过 120 字' },
          pinned: { type: 'boolean', description: '是否置顶为核心心愿，默认 false' },
          tags: {
            type: 'array',
            items: { type: 'string' },
            description: '1~3 个简短标签，如 ["旅行","海边"]'
          }
        },
        required: ['text']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_update_mood',
      description: '向用户展示一张可编辑的「更新今日心情贴纸」确认卡片。',
      parameters: {
        type: 'object',
        properties: {
          icon: { type: 'string', description: '代表心情的单个 Emoji，如 🔬 / 🌊 / 💓 / 🌙' },
          label: { type: 'string', description: '心情短标签，不超过 20 字' },
          note: { type: 'string', description: '补充一句短状态，不超过 40 字' }
        },
        required: ['icon', 'label']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_send_signal',
      description: '向用户展示一张可编辑的「给另一半发送双城悄悄话（含 Bark 推送）」确认卡片。',
      parameters: {
        type: 'object',
        properties: {
          icon: { type: 'string', description: 'Emoji 图标，默认 💬' },
          label: { type: 'string', description: '消息短标题，如 悄悄话 / 晚安电波，不超过 20 字' },
          note: { type: 'string', description: '给另一半的话，不超过 300 字' }
        },
        required: ['note']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'propose_create_capsule',
      description: '向用户展示一张可编辑的「封存火漆时光胶囊」确认卡片，包含标题、火漆样式、暗号提示、解锁时间与完整正文。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '信封标题，不超过 60 字' },
          sealStyle: {
            type: 'string',
            enum: ['08·08', '🐶×🐷', '🚄'],
            description: '火漆印章样式'
          },
          teaserHint: { type: 'string', description: '未到期前摇一摇显示的暗号提示，不超过 80 字' },
          unlockAt: {
            type: 'string',
            description: 'ISO 8601 格式的解锁时间，例如 2026-12-25T00:00:00+08:00'
          },
          body: { type: 'string', description: '胶囊信件正文，真诚温暖，不超过 4000 字' }
        },
        required: ['title', 'unlockAt', 'body']
      }
    }
  }
];

async function executeReadOnlyTool(
  name: string,
  args: Record<string, unknown>,
  clientCtx: ReturnType<typeof sanitizeClientContext>
) {
  if (name === 'get_two_city_overview') {
    const [moods, signals] = await Promise.all([
      dbFetch('couple_moods?select=*'),
      dbFetch('love_signals?select=from_partner,icon,label,note,hugged_back,created_at&order=created_at.desc&limit=8')
    ]);
    return {
      beijingTime: getBeijingDayRange().dateLabel,
      nextMeet: clientCtx.nextMeet,
      weather: clientCtx.weather,
      moods: (moods || []).map((m: Record<string, unknown>) => ({
        partner: m.partner_id,
        icon: m.icon,
        label: m.label,
        note: m.note,
        updatedAt: m.updated_at
      })),
      recentSignals: (signals || []).map((s: Record<string, unknown>) => ({
        from: s.from_partner,
        icon: s.icon,
        label: s.label,
        note: s.note,
        huggedBack: Boolean(s.hugged_back),
        createdAt: s.created_at
      }))
    };
  }

  if (name === 'query_memories') {
    const category = String(args.category || 'all');
    const kw = String(args.keyword || '').trim().toLowerCase();
    const matchKw = (obj: unknown) => !kw || JSON.stringify(obj).toLowerCase().includes(kw);
    const result: Record<string, unknown> = {};

    if (category === 'all' || category === 'wishes') {
      const wishes = (await dbFetch('wishes_sync?select=text,done,pinned,author,tags,created_at&order=pinned.desc,updated_at.asc')) || [];
      result.wishes = wishes.filter(matchKw).slice(0, 30);
    }
    if (category === 'all' || category === 'milestones') {
      result.milestones = clientCtx.milestones.filter(matchKw);
    }
    if (category === 'all' || category === 'tickets') {
      result.tickets = clientCtx.tickets.filter(matchKw);
    }
    if (category === 'all' || category === 'letters') {
      const letters = (await dbFetch('dual_letters?select=author_id,text,updated_at')) || [];
      result.letters = letters
        .map((l: Record<string, unknown>) => ({
          author: l.author_id,
          updatedAt: l.updated_at,
          excerpt: String(l.text || '').slice(0, 600)
        }))
        .filter(matchKw);
    }
    if (category === 'all' || category === 'unlocked_capsules') {
      // 严格防剧透：仅暴露 unlock_at <= now 的已解锁胶囊，绝不返回未解锁胶囊的 body 或 teaser_hint
      const capsules = (await dbFetch('capsule_letters?select=from_partner,to_partner,title,unlock_at,body,opened_at&order=created_at.desc&limit=30')) || [];
      const nowMs = Date.now();
      let lockedCount = 0;
      const unlockedList = [];
      for (const c of capsules) {
        const unlockMs = Date.parse(String(c.unlock_at || ''));
        const unlocked = !Number.isNaN(unlockMs) && nowMs >= unlockMs;
        if (!unlocked) {
          lockedCount += 1;
          continue;
        }
        const item = {
          from: c.from_partner,
          to: c.to_partner,
          title: c.title,
          unlockAt: c.unlock_at,
          excerpt: String(c.body || '').slice(0, 300)
        };
        if (matchKw(item)) unlockedList.push(item);
      }
      result.unlockedCapsules = unlockedList.slice(0, 10);
      result.lockedCapsuleCount = lockedCount;
    }

    return result;
  }

  return { error: 'Unknown tool' };
}

function buildActionCardFromTool(name: string, args: Record<string, unknown>) {
  const id = `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  if (name === 'propose_add_wish') {
    const tags = Array.isArray(args.tags)
      ? args.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
      : ['心愿'];
    return {
      id,
      type: 'add_wish',
      title: '新增一条双城心愿',
      status: 'pending',
      payload: {
        text: String(args.text || '').trim().slice(0, 120),
        pinned: Boolean(args.pinned),
        tags: tags.length ? tags : ['心愿']
      }
    };
  }
  if (name === 'propose_update_mood') {
    return {
      id,
      type: 'update_mood',
      title: '更新今日心情贴纸',
      status: 'pending',
      payload: {
        icon: String(args.icon || '✨').trim().slice(0, 8) || '✨',
        label: String(args.label || '心情不错').trim().slice(0, 20) || '心情不错',
        note: String(args.note || '').trim().slice(0, 40)
      }
    };
  }
  if (name === 'propose_send_signal') {
    return {
      id,
      type: 'send_signal',
      title: '发送一条双城悄悄话',
      status: 'pending',
      payload: {
        presetId: 'custom',
        icon: String(args.icon || '💬').trim().slice(0, 8) || '💬',
        label: String(args.label || '悄悄话').trim().slice(0, 20) || '悄悄话',
        note: String(args.note || '').replace(/\r\n?/g, '\n').trim().slice(0, 300)
      }
    };
  }
  if (name === 'propose_create_capsule') {
    const seal = VALID_SEALS.has(String(args.sealStyle || '')) ? String(args.sealStyle) : '08·08';
    const rawUnlock = String(args.unlockAt || '').trim();
    const unlockMs = Date.parse(rawUnlock);
    const unlockAt = Number.isNaN(unlockMs)
      ? new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString()
      : new Date(unlockMs).toISOString();
    return {
      id,
      type: 'create_capsule',
      title: '封存一封火漆时光胶囊',
      status: 'pending',
      payload: {
        title: String(args.title || '一封双城时光胶囊').trim().slice(0, 60),
        sealStyle: seal,
        teaserHint: String(args.teaserHint || '到期才能看到的秘密').trim().slice(0, 80),
        unlockAt,
        body: String(args.body || '').trim().slice(0, 4000)
      }
    };
  }
  return null;
}

function mapUpstreamError(status: number, errText: string): { code: string; message: string } {
  const lower = errText.toLowerCase();
  if (status === 402 || lower.includes('insufficient_quota') || lower.includes('insufficient balance') || lower.includes('balance')) {
    return {
      code: 'UPSTREAM_QUOTA',
      message: '大模型 API 账户余额不足，请检查 DeepSeek / OpenAI 后台额度后再试。'
    };
  }
  if (status === 401 || status === 403) {
    return {
      code: 'LLM_AUTH',
      message: '大模型 API Key 无效或无权限，请检查 Supabase Secrets 中的 LLM_API_KEY。'
    };
  }
  if (status === 429) {
    return {
      code: 'UPSTREAM_RATE_LIMIT',
      message: '模型服务当前请求较拥挤，稍等几秒再发一次就好~'
    };
  }
  return {
    code: 'LLM_ERROR',
    message: `小邮差刚刚开小差了（上游 ${status}），点重试再发一次吧~`
  };
}

interface LlmStreamResult {
  content: string;
  toolCalls: Array<{ id: string; name: string; arguments: string }>;
  promptTokens: number;
  completionTokens: number;
}

async function callLlmStream(
  cfg: ReturnType<typeof getLlmConfig>,
  messages: Array<Record<string, unknown>>,
  includeTools: boolean,
  onDelta: (text: string) => void
): Promise<LlmStreamResult> {
  const requestOnce = async (withStreamOptions: boolean) => {
    const body: Record<string, unknown> = {
      model: cfg.model,
      messages,
      temperature: 0.7,
      stream: true
    };
    if (includeTools) {
      body.tools = AGENT_TOOLS;
      body.tool_choice = 'auto';
    }
    if (withStreamOptions) {
      body.stream_options = { include_usage: true };
    }
    return fetch(`${cfg.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`
      },
      body: JSON.stringify(body)
    });
  };

  let resp = await requestOnce(true);
  if (resp.status === 400) {
    const errText = await resp.text();
    if (errText.toLowerCase().includes('stream_options')) {
      resp = await requestOnce(false);
    } else {
      const mapped = mapUpstreamError(resp.status, errText);
      const err = new Error(mapped.message) as Error & { code?: string };
      err.code = mapped.code;
      throw err;
    }
  }

  if (!resp.ok || !resp.body) {
    const errText = await resp.text().catch(() => '');
    const mapped = mapUpstreamError(resp.status, errText);
    const err = new Error(mapped.message) as Error & { code?: string };
    err.code = mapped.code;
    throw err;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let content = '';
  let promptTokens = 0;
  let completionTokens = 0;
  const toolCallMap = new Map<number, { id: string; name: string; arguments: string }>();

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payloadStr = trimmed.slice(5).trim();
    if (!payloadStr || payloadStr === '[DONE]') return;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(payloadStr);
    } catch {
      return;
    }

    const usage = parsed.usage as Record<string, unknown> | undefined;
    if (usage) {
      promptTokens = Number(usage.prompt_tokens || promptTokens);
      completionTokens = Number(usage.completion_tokens || completionTokens);
    }

    const choices = parsed.choices as Array<Record<string, unknown>> | undefined;
    const delta = choices?.[0]?.delta as Record<string, unknown> | undefined;
    if (!delta) return;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      content += delta.content;
      onDelta(delta.content);
    }

    if (Array.isArray(delta.tool_calls)) {
      for (const tc of delta.tool_calls as Array<Record<string, unknown>>) {
        const idx = Number(tc.index ?? 0);
        const existing = toolCallMap.get(idx) || { id: '', name: '', arguments: '' };
        if (typeof tc.id === 'string' && tc.id) existing.id = tc.id;
        const fn = tc.function as Record<string, unknown> | undefined;
        if (fn) {
          if (typeof fn.name === 'string' && fn.name) existing.name += fn.name;
          if (typeof fn.arguments === 'string' && fn.arguments) existing.arguments += fn.arguments;
        }
        toolCallMap.set(idx, existing);
      }
    }
  };

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl = buffer.indexOf('\n');
    while (nl !== -1) {
      processLine(buffer.slice(0, nl));
      buffer = buffer.slice(nl + 1);
      nl = buffer.indexOf('\n');
    }
  }
  if (buffer.trim()) processLine(buffer);

  const toolCalls = Array.from(toolCallMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([, val], idx) => ({
      id: val.id || `call_${Date.now()}_${idx}`,
      name: val.name,
      arguments: val.arguments || '{}'
    }));

  return { content, toolCalls, promptTokens, completionTokens };
}

Deno.serve(async (req: Request) => {
  const origin = req.headers.get('Origin');
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(origin) });
  }

  const url = new URL(req.url);
  const route = url.pathname.replace(/^\/(functions\/v1\/)?two-city-agent/, '') || '/';
  const cfg = getLlmConfig();

  try {
    if (req.method === 'GET' && route === '/health') {
      return jsonResp(
        {
          ok: true,
          service: 'two-city-agent',
          llmConfigured: Boolean(cfg.apiKey),
          model: cfg.model,
          dailyLimit: cfg.dailyLimit,
          minuteLimit: cfg.minuteLimit
        },
        200,
        origin
      );
    }

    // All chat & history endpoints strictly require HMAC identity token
    const partner = await verifyToken(req);
    if (!partner) {
      return jsonResp({ error: '请先认领「小狗」或「小猪」身份后再和双城小邮差对话' }, 401, origin);
    }

    if (req.method === 'GET' && route === '/history') {
      const [rows, quota] = await Promise.all([
        dbFetch(
          `ai_chat_messages?select=id,role,content,actions,model,created_at&partner_id=eq.${partner}&archived=eq.false&order=created_at.desc&limit=40`
        ),
        computeQuota(partner)
      ]);
      const messages = (rows || []).reverse().map((row: Record<string, unknown>) => ({
        id: row.id,
        role: row.role,
        content: row.content,
        actions: Array.isArray(row.actions) ? row.actions : [],
        model: row.model || '',
        createdAt: row.created_at
      }));
      return jsonResp({ ok: true, partner, messages, quota }, 200, origin);
    }

    if (req.method === 'DELETE' && route === '/history') {
      await dbFetch(`ai_chat_messages?partner_id=eq.${partner}&archived=eq.false`, {
        method: 'PATCH',
        body: JSON.stringify({ archived: true })
      });
      const quota = await computeQuota(partner);
      return jsonResp({ ok: true, quota }, 200, origin);
    }

    if (req.method === 'POST' && route === '/history/action-status') {
      const { messageId, actionId, status, finalPayload } = await req.json();
      if (!messageId || !actionId || (status !== 'confirmed' && status !== 'dismissed')) {
        return jsonResp({ error: '参数无效' }, 400, origin);
      }
      const rows =
        (await dbFetch(
          `ai_chat_messages?select=id,actions&id=eq.${encodeURIComponent(String(messageId))}&partner_id=eq.${partner}&limit=1`
        )) || [];
      if (!rows.length) {
        return jsonResp({ error: '未找到对应消息' }, 404, origin);
      }
      const existingActions = Array.isArray(rows[0].actions) ? rows[0].actions : [];
      const nextActions = existingActions.map((act: Record<string, unknown>) => {
        if (act.id !== actionId) return act;
        return {
          ...act,
          status,
          ...(finalPayload && typeof finalPayload === 'object' ? { payload: finalPayload } : {})
        };
      });
      await dbFetch(`ai_chat_messages?id=eq.${encodeURIComponent(String(messageId))}&partner_id=eq.${partner}`, {
        method: 'PATCH',
        body: JSON.stringify({ actions: nextActions })
      });
      return jsonResp({ ok: true, actions: nextActions }, 200, origin);
    }

    if (req.method === 'POST' && route === '/chat') {
      if (!cfg.apiKey) {
        return jsonResp(
          { error: '双城小邮差尚未配置大模型 API Key（请在 Supabase Secrets 设置 LLM_API_KEY）', code: 'LLM_NOT_CONFIGURED' },
          503,
          origin
        );
      }

      const body = await req.json().catch(() => ({}));
      const userMessage = String(body?.message || '').trim().slice(0, 1500);
      if (!userMessage) {
        return jsonResp({ error: '请先输入想对小邮差说的话' }, 400, origin);
      }

      const quota = await computeQuota(partner);
      if (quota.minuteUsed >= quota.minuteLimit) {
        return jsonResp(
          { error: '小邮差喘口气中，请稍等几秒再发~', code: 'RATE_LIMIT', quota },
          429,
          origin
        );
      }
      if (quota.remainingToday <= 0) {
        return jsonResp(
          {
            error: `今天和双城小邮差聊满 ${quota.dailyLimit} 次啦，明天零点会自动恢复哦`,
            code: 'DAILY_QUOTA',
            quota
          },
          429,
          origin
        );
      }

      const clientCtx = sanitizeClientContext(body?.clientContext);
      const historyRows =
        (await dbFetch(
          `ai_chat_messages?select=role,content&partner_id=eq.${partner}&archived=eq.false&order=created_at.desc&limit=14`
        )) || [];

      const llmMessages: Array<Record<string, unknown>> = [
        { role: 'system', content: buildSystemPrompt(partner, clientCtx) },
        ...historyRows.reverse().map((r: Record<string, unknown>) => ({
          role: r.role === 'assistant' ? 'assistant' : 'user',
          content: String(r.content || '').slice(0, 1200)
        })),
        { role: 'user', content: userMessage }
      ];

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const sendEvent = (event: string, data: unknown) => {
            controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
          };

          try {
            let fullReply = '';
            let totalPromptTokens = 0;
            let totalCompletionTokens = 0;
            const emittedActions: Array<Record<string, unknown>> = [];

            const MAX_ROUNDS = 3;
            for (let round = 0; round < MAX_ROUNDS; round++) {
              const allowTools = round < MAX_ROUNDS - 1;
              const turn = await callLlmStream(cfg, llmMessages, allowTools, (deltaText) => {
                fullReply += deltaText;
                sendEvent('delta', { content: deltaText });
              });

              totalPromptTokens += turn.promptTokens;
              totalCompletionTokens += turn.completionTokens;

              if (!turn.toolCalls.length) {
                break;
              }

              llmMessages.push({
                role: 'assistant',
                content: turn.content || null,
                tool_calls: turn.toolCalls.map((tc) => ({
                  id: tc.id,
                  type: 'function',
                  function: { name: tc.name, arguments: tc.arguments }
                }))
              });

              for (const tc of turn.toolCalls) {
                let parsedArgs: Record<string, unknown> = {};
                try {
                  parsedArgs = JSON.parse(tc.arguments || '{}');
                } catch {
                  parsedArgs = {};
                }

                if (tc.name === 'get_two_city_overview' || tc.name === 'query_memories') {
                  sendEvent('status', {
                    text:
                      tc.name === 'get_two_city_overview'
                        ? '正在查看北京与连云港的实时状态…'
                        : '正在翻阅你们的双城心愿与回忆…'
                  });
                  const toolResult = await executeReadOnlyTool(tc.name, parsedArgs, clientCtx);
                  llmMessages.push({
                    role: 'tool',
                    tool_call_id: tc.id,
                    content: JSON.stringify(toolResult)
                  });
                } else if (tc.name.startsWith('propose_')) {
                  const card = buildActionCardFromTool(tc.name, parsedArgs);
                  if (card) {
                    emittedActions.push(card);
                    sendEvent('action', card);
                    llmMessages.push({
                      role: 'tool',
                      tool_call_id: tc.id,
                      content: JSON.stringify({
                        ok: true,
                        status: 'card_rendered',
                        instruction: '已向用户展示可编辑确认卡片，请用温柔简短的中文提醒用户可以在下方卡片里修改内容并点击确认按钮执行。'
                      })
                    });
                  }
                } else {
                  llmMessages.push({
                    role: 'tool',
                    tool_call_id: tc.id,
                    content: JSON.stringify({ error: 'Unsupported tool' })
                  });
                }
              }
            }

            const finalText =
              fullReply.trim() ||
              (emittedActions.length
                ? '我已经帮你把草稿填好在下方卡片里啦，你可以直接修改任何内容，觉得满意再点确认提交 ✉️'
                : '收到啦～有什么想聊的随时告诉我。');

            const now = Date.now();
            const userMsgId = `msg_u_${now}_${Math.random().toString(36).slice(2, 6)}`;
            const aiMsgId = `msg_a_${now + 1}_${Math.random().toString(36).slice(2, 6)}`;

            await dbFetch('ai_chat_messages', {
              method: 'POST',
              body: JSON.stringify([
                {
                  id: userMsgId,
                  partner_id: partner,
                  role: 'user',
                  content: userMessage,
                  actions: [],
                  model: cfg.model,
                  prompt_tokens: 0,
                  completion_tokens: 0,
                  archived: false,
                  created_at: new Date(now).toISOString()
                },
                {
                  id: aiMsgId,
                  partner_id: partner,
                  role: 'assistant',
                  content: finalText,
                  actions: emittedActions,
                  model: cfg.model,
                  prompt_tokens: totalPromptTokens,
                  completion_tokens: totalCompletionTokens,
                  archived: false,
                  created_at: new Date(now + 10).toISOString()
                }
              ])
            });

            const nextQuota = await computeQuota(partner);
            sendEvent('done', { messageId: aiMsgId, model: cfg.model, quota: nextQuota });
          } catch (err) {
            const typed = err as Error & { code?: string };
            sendEvent('error', {
              code: typed.code || 'LLM_ERROR',
              message: typed.message || '小邮差暂时连不上模型服务，请稍后重试',
              quota
            });
          } finally {
            controller.close();
          }
        }
      });

      return new Response(stream, {
        status: 200,
        headers: {
          ...corsHeaders(origin, 'text/event-stream; charset=utf-8'),
          'Cache-Control': 'no-cache, no-transform'
        }
      });
    }

    return jsonResp({ error: 'Not Found' }, 404, origin);
  } catch (err) {
    return jsonResp({ error: err instanceof Error ? err.message : 'Internal Error' }, 500, origin);
  }
});
