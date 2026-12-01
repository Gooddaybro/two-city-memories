export interface BarkPushOptions {
  deviceKey: string;
  siteUrl: string;
  title: string;
  body: string;
  sound?: string;
  group?: string;
  urlPath?: string;
}

export interface BarkPushResult {
  sent: boolean;
  status?: number;
  reason?: string;
}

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

export async function sendBarkPush(options: BarkPushOptions): Promise<BarkPushResult> {
  const deviceKey = String(options.deviceKey || '').trim();
  if (!deviceKey) return { sent: false, reason: 'missing_bark_key' };

  const cleanBase = buildBarkUrl(options.siteUrl, '');
  const deepUrl = buildBarkUrl(options.siteUrl, options.urlPath || '');

  try {
    const resp = await fetch('https://api.day.app/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json; charset=utf-8' },
      body: JSON.stringify({
        device_key: deviceKey,
        title: String(options.title || '').slice(0, 64),
        body: truncateBarkBody(options.body || ''),
        group: String(options.group || '双城秘密基地').slice(0, 32),
        sound: String(options.sound || 'bell'),
        icon: `${cleanBase}assets/icons/icon-192.png`,
        url: deepUrl
      })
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
