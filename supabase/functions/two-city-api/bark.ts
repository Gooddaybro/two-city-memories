export type SignalUrgency = 'quiet' | 'normal' | 'urgent';

export interface BarkPushOptions {
  deviceKey: string;
  siteUrl: string;
  title: string;
  body: string;
  subtitle?: string;
  id?: string;
  sender?: 'beijing' | 'lyg';
  urgency?: SignalUrgency;
  sound?: string;
  group?: string;
  urlPath?: string;
  imageUrl?: string;
  isSpoiler?: boolean;
  copy?: string;
}

export interface BarkPushResult {
  sent: boolean;
  status?: number;
  reason?: string;
}

export const SPOILER_LOCKSCREEN_BODY = '🔒 发来一张神秘刮刮纸条，点开纪念册刮开查看~';

export function buildBarkUrl(siteUrl: string, urlPath = ''): string {
  const cleanBase = String(siteUrl || 'https://gooddaybro.github.io/two-city-memories/').trim();
  const normalizedBase = cleanBase.endsWith('/') ? cleanBase : `${cleanBase}/`;
  const suffix = String(urlPath || '').trim();
  if (!suffix) return normalizedBase;
  if (suffix.startsWith('#') || suffix.startsWith('?')) {
    return `${normalizedBase}${suffix}`;
  }
  return `${normalizedBase}#${suffix}`;
}

export function getPartnerBarkIconUrl(siteUrl: string, sender?: 'beijing' | 'lyg'): string {
  const cleanBase = buildBarkUrl(siteUrl, '');
  if (sender === 'beijing') return `${cleanBase}assets/icons/avatar-dog.png`;
  if (sender === 'lyg') return `${cleanBase}assets/icons/avatar-pig.png`;
  return `${cleanBase}assets/icons/icon-192.png`;
}

export function truncateBarkBody(text: string, maxLen = 240): string {
  const limit = Math.max(16, Number(maxLen) || 240);
  const cleaned = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (cleaned.length <= limit) return cleaned;
  const suffix = '…（点开看全文）';
  return `${cleaned.slice(0, Math.max(0, limit - suffix.length))}${suffix}`;
}

export function extractCopyableFromText(text: string, isSpoiler = false): string {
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

export function buildBarkPushBody(options: BarkPushOptions): Record<string, unknown> {
  const urgency: SignalUrgency =
    options.urgency === 'quiet' || options.urgency === 'urgent' ? options.urgency : 'normal';
  const isSpoiler = Boolean(options.isSpoiler);
  const deepUrl = buildBarkUrl(options.siteUrl, options.urlPath || '');
  const icon = getPartnerBarkIconUrl(options.siteUrl, options.sender);

  let level = 'timeSensitive';
  let sound = String(options.sound || 'bell');
  let call: string | undefined;

  if (urgency === 'quiet') {
    level = 'passive';
    sound = 'silence';
  } else if (urgency === 'urgent') {
    level = 'timeSensitive';
    sound = 'alarm';
    call = '1';
  }

  const payload: Record<string, unknown> = {
    device_key: String(options.deviceKey || '').trim(),
    title: String(options.title || '').slice(0, 64),
    body: isSpoiler ? SPOILER_LOCKSCREEN_BODY : truncateBarkBody(options.body || ''),
    group: String(options.group || '双城秘密基地').slice(0, 32),
    level,
    sound,
    icon,
    url: deepUrl
  };

  if (options.id) {
    payload.id = String(options.id).trim().slice(0, 64);
  }
  if (options.subtitle) {
    const sub = String(options.subtitle).trim().slice(0, 64);
    if (sub) payload.subtitle = sub;
  }
  if (call) {
    payload.call = call;
  }
  if (!isSpoiler && options.imageUrl) {
    const img = String(options.imageUrl).trim();
    if (/^https?:\/\//i.test(img)) {
      payload.image = img;
    }
  }
  if (!isSpoiler && options.copy) {
    const copyVal = String(options.copy).trim().slice(0, 120);
    if (copyVal) payload.copy = copyVal;
  }

  return payload;
}

export function buildBarkRecallBody(deviceKey: string, notificationId: string): Record<string, string> {
  return {
    device_key: String(deviceKey || '').trim(),
    id: String(notificationId || '').trim().slice(0, 64),
    delete: '1'
  };
}

export async function sendBarkPush(options: BarkPushOptions): Promise<BarkPushResult> {
  const deviceKey = String(options.deviceKey || '').trim();
  if (!deviceKey) return { sent: false, reason: 'missing_bark_key' };

  try {
    const resp = await fetch('https://api.day.app/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(buildBarkPushBody(options))
    });
    const resJson = await resp.json().catch(() => ({}));
    const ok = resp.ok && (resJson?.code === 200 || resJson?.code === undefined);
    return {
      sent: ok,
      status: resp.status,
      reason: ok ? undefined : String(resJson?.message || 'bark_rejected')
    };
  } catch {
    return { sent: false, reason: 'network_error' };
  }
}

export async function sendBarkRecall(deviceKey: string, notificationId: string): Promise<BarkPushResult> {
  const key = String(deviceKey || '').trim();
  const id = String(notificationId || '').trim();
  if (!key || !id) return { sent: false, reason: 'missing_key_or_id' };

  try {
    const resp = await fetch('https://api.day.app/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify(buildBarkRecallBody(key, id))
    });
    const resJson = await resp.json().catch(() => ({}));
    const ok = resp.ok && (resJson?.code === 200 || resJson?.code === undefined);
    return {
      sent: ok,
      status: resp.status,
      reason: ok ? undefined : String(resJson?.message || 'bark_rejected')
    };
  } catch {
    return { sent: false, reason: 'network_error' };
  }
}
