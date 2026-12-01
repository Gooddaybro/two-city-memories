import type { SignalUrgency } from './signals.ts';

export const SHORTCUT_TOKEN_PREFIX = 'tcsk_';

export function isShortcutTokenFormat(raw: string): boolean {
  return /^tcsk_[a-f0-9]{32}$/i.test(String(raw || '').trim());
}

export function generateShortcutToken(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `${SHORTCUT_TOKEN_PREFIX}${hex}`;
}

export function maskShortcutToken(token: string): string {
  const clean = String(token || '').trim();
  if (clean.length < 14) return clean ? `${SHORTCUT_TOKEN_PREFIX}••••` : '';
  return `${clean.slice(0, 9)}••••${clean.slice(-4)}`;
}

export async function hashShortcutToken(token: string): Promise<string> {
  const enc = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(token || '').trim()));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function extractShortcutTokenFromRequest(
  req: Request,
  bodyObj?: Record<string, unknown>
): string {
  const headerToken = (req.headers.get('X-Shortcut-Token') || '').trim();
  if (headerToken) return headerToken;

  const auth = (req.headers.get('Authorization') || '').trim();
  const bearer = auth.replace(/^Bearer\s+/i, '').trim();
  if (isShortcutTokenFormat(bearer)) return bearer;

  const bodyToken = String(bodyObj?.token || '').trim();
  if (bodyToken) return bodyToken;

  return '';
}

export function isBeijingQuietNow(now = new Date()): boolean {
  const bj = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const mins = bj.getUTCHours() * 60 + bj.getUTCMinutes();
  return mins >= 23 * 60 + 30 || mins < 7 * 60 + 30;
}

export function resolveShortcutUrgency(raw?: unknown, now = new Date()): SignalUrgency {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'quiet' || val === 'normal' || val === 'urgent') return val;
  return isBeijingQuietNow(now) ? 'quiet' : 'normal';
}

export function formatQuickSendSuccessMessage(params: {
  targetName: string;
  targetNick: string;
  urgency: SignalUrgency;
  barkSent: boolean;
}): string {
  const who = `${params.targetName}（${params.targetNick}）`;
  if (!params.barkSent) {
    return `✅ 已写入双城心跳墙（${who} 的 Bark 推送未送达，请检查 Bark Key）`;
  }
  if (params.urgency === 'quiet') {
    return `🌙 已静默送达给${who}，不亮屏不吵醒 TA`;
  }
  if (params.urgency === 'urgent') {
    return `🚨 紧急呼叫已发出！${who} 的手机即将持续响铃 30 秒`;
  }
  return `✅ 已发送给${who}，对方 iPhone 锁屏即将响起 Bark 提醒！`;
}
