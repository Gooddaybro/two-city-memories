/**
 * 第四阶段纯逻辑模块：双城小邮差 AI 助手
 * 零 DOM 依赖，便于 Node 单元测试与浏览器端复用。
 */

import { describeWeatherCode } from './stage2-logic.js';

export const QUICK_PROMPTS = [
  {
    id: 'plan-next-meet',
    label: '🗓️ 规划下次见面',
    mode: 'send',
    prompt: '看看我们下次见面的时间和城市，结合两地天气帮我规划一份 2 天轻松不赶路的约会行程吧～'
  },
  {
    id: 'add-wish',
    label: '⭐ 帮我记一条心愿',
    mode: 'prefill',
    prompt: '帮我记一条新的双城心愿：'
  },
  {
    id: 'draft-capsule',
    label: '💌 起草火漆时光胶囊',
    mode: 'prefill',
    prompt: '帮我给TA写一封在下次见面时解锁的火漆时光胶囊，主题是：'
  },
  {
    id: 'send-signal',
    label: '💬 发一条温柔悄悄话',
    mode: 'prefill',
    prompt: '帮我用温柔可爱的语气给TA发一条双城悄悄话，想说的是：'
  },
  {
    id: 'update-mood',
    label: '🌤️ 更新我的今日心情',
    mode: 'prefill',
    prompt: '帮我更新一下我的今日心情贴纸，我现在的状态是：'
  },
  {
    id: 'polish-letter',
    label: '✍️ 润色双城长信',
    mode: 'prefill',
    prompt: '帮我温柔润色一段写给TA的双城长信，保留我的真实口吻：'
  }
];

export const VALID_ACTION_TYPES = new Set([
  'add_wish',
  'update_mood',
  'send_signal',
  'create_capsule'
]);

export const VALID_SEAL_STYLES = new Set(['08·08', '🐶×🐷', '🚄']);

export function deriveAgentBaseUrl({ apiBaseUrl = '', agentBaseUrl = '' } = {}) {
  const explicit = String(agentBaseUrl || '').trim().replace(/\/+$/, '');
  if (explicit) return explicit;
  const api = String(apiBaseUrl || '').trim().replace(/\/+$/, '');
  if (!api) return '';
  if (/\/two-city-api$/i.test(api)) {
    return api.replace(/\/two-city-api$/i, '/two-city-agent');
  }
  return `${api}/agent`;
}

function summarizeCityWeather(cityWeather) {
  if (!cityWeather || typeof cityWeather !== 'object') return null;
  const temp = Number(cityWeather.temp);
  if (Number.isNaN(temp)) return null;
  const code = Number(cityWeather.weatherCode ?? 0);
  const isDay = cityWeather.isDay !== false;
  const info = describeWeatherCode(code, isDay);
  return {
    temp: Math.round(temp),
    desc: info.label,
    icon: info.icon
  };
}

/**
 * 构建提交给后端 Agent 的轻量前端快照（不含任何时光胶囊正文）。
 */
export function buildClientContext(state = {}, weatherCache = null) {
  const nextMeetRaw = state?.nextMeet || {};
  const nextMeet = {
    date: String(nextMeetRaw.date || '').slice(0, 20),
    city: String(nextMeetRaw.city || '').slice(0, 40),
    note: String(nextMeetRaw.note || '').slice(0, 120)
  };

  const milestones = Array.isArray(state?.milestones)
    ? state.milestones.slice(-12).map((m) => ({
        date: String(m?.date || '').slice(0, 24),
        city: String(m?.city || '').slice(0, 24),
        title: String(m?.title || '').slice(0, 40),
        note: String(m?.note || '').slice(0, 100)
      }))
    : [];

  const tickets = Array.isArray(state?.tickets)
    ? state.tickets.slice(-12).map((t) => ({
        date: String(t?.date || '').slice(0, 32),
        route: String(t?.route || '').slice(0, 48),
        subtitle: String(t?.subtitle || '').slice(0, 48),
        status: String(t?.status || '').slice(0, 16)
      }))
    : [];

  const bjWeather = summarizeCityWeather(weatherCache?.beijing || weatherCache?.bj);
  const lygWeather = summarizeCityWeather(weatherCache?.lyg);

  return {
    startDate: String(state?.couple?.startDate || '2026-08-08').slice(0, 10),
    nextMeet,
    weather: {
      beijing: bjWeather,
      lyg: lygWeather
    },
    milestones,
    tickets
  };
}

/**
 * 创建跨分片安全的 SSE 解析器（兼容 CRLF / LF）。
 */
export function createSseParser(onEvent) {
  let buffer = '';

  const dispatchBlock = (block) => {
    const trimmed = block.trim();
    if (!trimmed) return;
    let eventName = 'message';
    const dataLines = [];

    for (const rawLine of trimmed.split(/\r?\n/)) {
      if (rawLine.startsWith(':')) continue;
      if (rawLine.startsWith('event:')) {
        eventName = rawLine.slice(6).trim() || 'message';
      } else if (rawLine.startsWith('data:')) {
        dataLines.push(rawLine.slice(5).trimStart());
      }
    }

    if (!dataLines.length) return;
    const rawData = dataLines.join('\n');
    let parsed = rawData;
    try {
      parsed = JSON.parse(rawData);
    } catch {
      // Keep plain string if not JSON
    }
    onEvent?.({ event: eventName, data: parsed });
  };

  return {
    feed(chunk) {
      buffer += String(chunk || '').replace(/\r\n/g, '\n');
      let sepIndex = buffer.indexOf('\n\n');
      while (sepIndex !== -1) {
        const block = buffer.slice(0, sepIndex);
        buffer = buffer.slice(sepIndex + 2);
        dispatchBlock(block);
        sepIndex = buffer.indexOf('\n\n');
      }
    },
    flush() {
      if (buffer.trim()) {
        dispatchBlock(buffer);
      }
      buffer = '';
    }
  };
}

export function isoToDateTimeLocal(isoStr, fallbackDate = '2026-12-25') {
  const parsed = isoStr ? new Date(isoStr) : null;
  if (!parsed || Number.isNaN(parsed.getTime())) {
    return `${fallbackDate}T00:00`;
  }
  const pad = (n) => String(n).padStart(2, '0');
  return `${parsed.getFullYear()}-${pad(parsed.getMonth() + 1)}-${pad(parsed.getDate())}T${pad(
    parsed.getHours()
  )}:${pad(parsed.getMinutes())}`;
}

export function dateTimeLocalToIso(localStr) {
  const raw = String(localStr || '').trim();
  if (!raw) return new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  }
  return parsed.toISOString();
}

const ACTION_TITLES = {
  add_wish: '新增一条双城心愿',
  update_mood: '更新今日心情贴纸',
  send_signal: '发送一条双城悄悄话',
  create_capsule: '封存一封火漆时光胶囊'
};

export function normalizeActionCard(raw = {}) {
  const type = VALID_ACTION_TYPES.has(raw.type) ? raw.type : null;
  if (!type) return null;

  const status =
    raw.status === 'confirmed' || raw.status === 'dismissed' ? raw.status : 'pending';
  const payloadRaw = raw.payload && typeof raw.payload === 'object' ? raw.payload : {};

  let payload = {};
  if (type === 'add_wish') {
    const tags = Array.isArray(payloadRaw.tags)
      ? payloadRaw.tags.map((t) => String(t).trim()).filter(Boolean).slice(0, 4)
      : ['心愿'];
    payload = {
      text: String(payloadRaw.text || '').trim().slice(0, 120),
      pinned: Boolean(payloadRaw.pinned),
      tags: tags.length ? tags : ['心愿']
    };
  } else if (type === 'update_mood') {
    payload = {
      icon: String(payloadRaw.icon || '✨').trim().slice(0, 8) || '✨',
      label: String(payloadRaw.label || '心情不错').trim().slice(0, 20) || '心情不错',
      note: String(payloadRaw.note || '').trim().slice(0, 40)
    };
  } else if (type === 'send_signal') {
    payload = {
      presetId: 'custom',
      icon: String(payloadRaw.icon || '💬').trim().slice(0, 8) || '💬',
      label: String(payloadRaw.label || '悄悄话').trim().slice(0, 20) || '悄悄话',
      note: String(payloadRaw.note || '').replace(/\r\n?/g, '\n').trim().slice(0, 300)
    };
  } else if (type === 'create_capsule') {
    const seal = VALID_SEAL_STYLES.has(payloadRaw.sealStyle) ? payloadRaw.sealStyle : '08·08';
    payload = {
      title: String(payloadRaw.title || '一封双城时光胶囊').trim().slice(0, 60),
      sealStyle: seal,
      teaserHint: String(payloadRaw.teaserHint || '到期揭晓的小秘密').trim().slice(0, 80),
      unlockAt: payloadRaw.unlockAt
        ? dateTimeLocalToIso(payloadRaw.unlockAt)
        : new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString(),
      body: String(payloadRaw.body || '').trim().slice(0, 4000)
    };
  }

  return {
    id: String(raw.id || `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
    type,
    title: String(raw.title || ACTION_TITLES[type]),
    status,
    payload
  };
}

export function validateEditableActionPayload(type, formValues = {}) {
  if (type === 'add_wish') {
    const text = String(formValues.text || '').trim().slice(0, 120);
    if (!text) return { ok: false, error: '心愿内容不能为空哦' };
    const tagsSource = Array.isArray(formValues.tags)
      ? formValues.tags
      : String(formValues.tagsText || '')
          .split(/[,，、\s]+/)
          .map((t) => t.trim())
          .filter(Boolean);
    const tags = tagsSource.slice(0, 4);
    return {
      ok: true,
      payload: {
        text,
        pinned: Boolean(formValues.pinned),
        tags: tags.length ? tags : ['心愿']
      }
    };
  }

  if (type === 'update_mood') {
    const icon = String(formValues.icon || '✨').trim().slice(0, 8) || '✨';
    const label = String(formValues.label || '').trim().slice(0, 20);
    const note = String(formValues.note || '').trim().slice(0, 40);
    if (!label) return { ok: false, error: '请填写心情标签' };
    return { ok: true, payload: { icon, label, note } };
  }

  if (type === 'send_signal') {
    const icon = String(formValues.icon || '💬').trim().slice(0, 8) || '💬';
    const label = String(formValues.label || '悄悄话').trim().slice(0, 20) || '悄悄话';
    const note = String(formValues.note || '').replace(/\r\n?/g, '\n').trim().slice(0, 300);
    if (!note) return { ok: false, error: '请先写下想发给 TA 的悄悄话' };
    return {
      ok: true,
      payload: {
        presetId: 'custom',
        icon,
        label,
        note,
        sound: 'bell'
      }
    };
  }

  if (type === 'create_capsule') {
    const title = String(formValues.title || '').trim().slice(0, 60);
    const sealStyle = VALID_SEAL_STYLES.has(formValues.sealStyle)
      ? formValues.sealStyle
      : '08·08';
    const teaserHint = String(formValues.teaserHint || '').trim().slice(0, 80);
    const body = String(formValues.body || '').trim().slice(0, 4000);
    const unlockRaw = formValues.unlockAtLocal || formValues.unlockAt;
    if (!title) return { ok: false, error: '请给时光胶囊起一个标题' };
    if (!body) return { ok: false, error: '胶囊正文不能为空哦' };
    if (!unlockRaw || Number.isNaN(Date.parse(unlockRaw))) {
      return { ok: false, error: '请选择有效的解锁时间' };
    }
    return {
      ok: true,
      payload: {
        title,
        sealStyle,
        teaserHint: teaserHint || '到期才能看到的秘密',
        unlockAt: dateTimeLocalToIso(unlockRaw),
        body
      }
    };
  }

  return { ok: false, error: '暂不支持的动作类型' };
}

export function formatTokenCount(tokens) {
  const n = Math.max(0, Number(tokens) || 0);
  if (n >= 10000) return `${(n / 1000).toFixed(0)}k`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(Math.round(n));
}

export function formatQuotaBadge(quota) {
  if (!quota || typeof quota !== 'object') {
    return {
      level: 'normal',
      modelLabel: 'deepseek-chat',
      text: '今日额度加载中…'
    };
  }
  const dailyLimit = Math.max(1, Number(quota.dailyLimit || 80));
  const dailyUsed = Math.max(0, Number(quota.dailyUsed || 0));
  const remaining =
    quota.remainingToday !== undefined
      ? Math.max(0, Number(quota.remainingToday))
      : Math.max(0, dailyLimit - dailyUsed);
  const tokens = formatTokenCount(quota.totalTokensToday || 0);
  const modelLabel = String(quota.model || 'deepseek-chat');

  let level = 'normal';
  if (remaining <= 0) level = 'exhausted';
  else if (remaining <= 10) level = 'low';

  return {
    level,
    modelLabel,
    remaining,
    dailyLimit,
    text: `今日剩余 ${remaining}/${dailyLimit} 次 · ${tokens} tokens`
  };
}

export function getAssistantGreeting(partner) {
  if (partner === 'beijing') {
    return '嗨许金阳，北京今天还顺心吗？想翻翻你们的双城记忆、规划下次见面，还是偷偷给小猪起草一封火漆时光胶囊，直接告诉我就好 ✉️';
  }
  if (partner === 'lyg') {
    return '嗨渐姝君，连云港今天的海风舒服吗？想一起规划下次见面、记一条新心愿，还是给小狗发一句悄悄话或写一封时光胶囊，随时交给我 ✉️';
  }
  return '你好呀，我是双城小邮差 ✉️ 先认领「小狗」或「小猪」身份，就能开启你们各自私密的专属对话啦。';
}
