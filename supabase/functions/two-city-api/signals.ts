export const SIGNAL_PAGE_DEFAULT_LIMIT = 30;
export const SIGNAL_PAGE_MAX_LIMIT = 50;
export const SIGNAL_NOTE_MAX_LEN = 300;
export const SIGNAL_URGENT_COOLDOWN_MS = 5 * 60 * 1000;
export const SIGNAL_REACTION_EMOJIS = ['🫂', '💓', '🥹', '😂', '🍜', '🔥'] as const;
export const MAX_CUSTOM_PRESETS = 8;
export const MAX_PENDING_SCHEDULED = 10;

export type SignalUrgency = 'quiet' | 'normal' | 'urgent';

export interface SignalReactionDto {
  emoji: string;
  by: 'beijing' | 'lyg';
  at: string;
}

export interface ReplyPreviewDto {
  id: string;
  from: 'beijing' | 'lyg';
  label: string;
  note: string;
}

export interface CustomPresetDto {
  id: string;
  icon: string;
  label: string;
  defaultNote: string;
  urgency: SignalUrgency;
  sound: string;
}

export interface ScheduledSignalDto {
  id: string;
  from: 'beijing' | 'lyg';
  presetId: string;
  icon: string;
  label: string;
  note: string;
  urgency: SignalUrgency;
  imagePath: string;
  imageUrl: string;
  isSpoiler: boolean;
  deliverAt: string;
  status: 'pending' | 'sent' | 'cancelled';
  createdAt: string;
}

export interface SignalDto {
  id: string;
  from: 'beijing' | 'lyg';
  presetId: string;
  icon: string;
  label: string;
  note: string;
  huggedBack: boolean;
  createdAt: string;
  urgency: SignalUrgency;
  imagePath: string;
  imageUrl: string;
  isSpoiler: boolean;
  replyToId: string | null;
  replyPreview: ReplyPreviewDto | null;
  reactions: SignalReactionDto[];
  readAt: string | null;
}

export interface SignalsQueryParams {
  before?: string;
  limit?: number;
  from?: string;
  q?: string;
  sid?: string;
  includeDeletedFilter?: boolean;
}

const ALLOWED_REACTION_SET = new Set<string>(SIGNAL_REACTION_EMOJIS);
const ALLOWED_SOUNDS = new Set(['bell', 'glass', 'minuet', 'silence', 'alarm']);

export function normalizeUrgencyValue(raw?: unknown): SignalUrgency {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'quiet' || val === 'urgent') return val;
  return 'normal';
}

export function clampSignalsLimit(rawLimit?: number): number {
  const n = Math.floor(Number(rawLimit) || SIGNAL_PAGE_DEFAULT_LIMIT);
  if (n < 1) return 1;
  if (n > SIGNAL_PAGE_MAX_LIMIT) return SIGNAL_PAGE_MAX_LIMIT;
  return n;
}

export function parseContentRangeTotal(contentRange: string | null): number | null {
  if (!contentRange) return null;
  const match = String(contentRange).trim().match(/\/(\d+)$/);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isFinite(count) ? count : null;
}

export function sanitizePostgrestSearch(raw: string): string {
  return String(raw ?? '')
    .replace(/[\r\n\t,()*%"'\\]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 30);
}

export function isMissingColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.includes('42703') || /column .* does not exist/i.test(msg);
}

export function isMissingRelationError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  return msg.includes('42P01') || /relation .* does not exist/i.test(msg) || msg.includes('PGRST205');
}

export function normalizeReactionRows(raw: unknown): SignalReactionDto[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: SignalReactionDto[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const emoji = String(obj.emoji || '').trim();
    const by = obj.by === 'lyg' ? 'lyg' : obj.by === 'beijing' ? 'beijing' : null;
    if (!ALLOWED_REACTION_SET.has(emoji) || !by) continue;
    const key = `${emoji}:${by}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      emoji,
      by,
      at: String(obj.at || new Date().toISOString())
    });
  }
  return out;
}

export function toggleReactionRows(
  raw: unknown,
  emoji: string,
  partner: 'beijing' | 'lyg',
  nowIso = new Date().toISOString()
): { added: boolean; reactions: SignalReactionDto[] } {
  const cleanEmoji = String(emoji || '').trim();
  const current = normalizeReactionRows(raw);
  if (!ALLOWED_REACTION_SET.has(cleanEmoji)) {
    return { added: false, reactions: current };
  }
  const idx = current.findIndex((r) => r.emoji === cleanEmoji && r.by === partner);
  if (idx >= 0) {
    const next = [...current];
    next.splice(idx, 1);
    return { added: false, reactions: next };
  }
  return {
    added: true,
    reactions: [...current, { emoji: cleanEmoji, by: partner, at: nowIso }]
  };
}

export function sanitizeCustomPresets(raw: unknown): CustomPresetDto[] {
  if (!Array.isArray(raw)) return [];
  const out: CustomPresetDto[] = [];
  const usedIds = new Set<string>();
  for (let i = 0; i < raw.length && out.length < MAX_CUSTOM_PRESETS; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label || '').trim().slice(0, 12);
    if (!label) continue;
    const icon = String(obj.icon || '✨').trim().slice(0, 8) || '✨';
    const defaultNote = String(obj.defaultNote || label).trim().slice(0, 100) || label;
    const urgency = normalizeUrgencyValue(obj.urgency);
    const rawSound = String(obj.sound || '').trim();
    const sound = ALLOWED_SOUNDS.has(rawSound)
      ? rawSound
      : urgency === 'quiet'
        ? 'silence'
        : urgency === 'urgent'
          ? 'alarm'
          : 'bell';
    let id = String(obj.id || `preset_${i + 1}`)
      .replace(/[^a-zA-Z0-9_-]/g, '')
      .slice(0, 24);
    if (!id || usedIds.has(id)) id = `preset_${i + 1}`;
    usedIds.add(id);
    out.push({ id, icon, label, defaultNote, urgency, sound });
  }
  return out;
}

export function normalizeReplyPreviewRow(raw: unknown): ReplyPreviewDto | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const id = String(obj.id || '').trim();
  if (!id) return null;
  return {
    id,
    from: obj.from === 'lyg' ? 'lyg' : 'beijing',
    label: String(obj.label || '悄悄话').trim().slice(0, 20),
    note: String(obj.note || '').replace(/\r\n?/g, ' ').trim().slice(0, 60)
  };
}

export function buildSignalsFilterClauses(
  params: Pick<SignalsQueryParams, 'from' | 'q' | 'includeDeletedFilter'>
): string[] {
  const clauses: string[] = [];
  if (params.includeDeletedFilter) {
    clauses.push('deleted_at=is.null');
  }
  if (params.from === 'beijing' || params.from === 'lyg') {
    clauses.push(`from_partner=eq.${params.from}`);
  }
  const cleanQ = sanitizePostgrestSearch(params.q || '');
  if (cleanQ) {
    const encoded = encodeURIComponent(cleanQ);
    clauses.push(`or=(note.ilike.*${encoded}*,label.ilike.*${encoded}*)`);
  }
  return clauses;
}

export function buildSignalsQueryPath(params: SignalsQueryParams = {}): string {
  const cleanSid = String(params.sid || '').trim();
  if (cleanSid) {
    const parts = ['select=*', `id=eq.${encodeURIComponent(cleanSid)}`, 'limit=1'];
    if (params.includeDeletedFilter) {
      parts.push('deleted_at=is.null');
    }
    return `love_signals?${parts.join('&')}`;
  }

  const limit = clampSignalsLimit(params.limit);
  const queryParts: string[] = ['select=*', 'order=created_at.desc,id.desc', `limit=${limit + 1}`];

  const cleanBefore = String(params.before || '').trim();
  if (cleanBefore) {
    queryParts.push(`created_at=lt.${encodeURIComponent(cleanBefore)}`);
  }

  queryParts.push(
    ...buildSignalsFilterClauses({
      from: params.from,
      q: params.q,
      includeDeletedFilter: params.includeDeletedFilter
    })
  );
  return `love_signals?${queryParts.join('&')}`;
}

export function buildSignalsCountPath(
  params: Pick<SignalsQueryParams, 'from' | 'q' | 'includeDeletedFilter'> = {}
): string {
  const queryParts: string[] = ['select=id', ...buildSignalsFilterClauses(params)];
  return `love_signals?${queryParts.join('&')}`;
}

export function mapSignalRow(
  row: Record<string, unknown>,
  signedImageMap?: Map<string, string>
): SignalDto {
  const imagePath = String(row.image_path || '').trim();
  const imageUrl = imagePath && signedImageMap ? signedImageMap.get(imagePath) || '' : '';
  return {
    id: String(row.id || ''),
    from: row.from_partner === 'lyg' ? 'lyg' : 'beijing',
    presetId: String(row.preset_id || 'miss'),
    icon: String(row.icon || '🐾'),
    label: String(row.label || '突然想你'),
    note: String(row.note || ''),
    huggedBack: Boolean(row.hugged_back),
    createdAt: String(row.created_at || ''),
    urgency: normalizeUrgencyValue(row.urgency),
    imagePath,
    imageUrl,
    isSpoiler: Boolean(row.is_spoiler),
    replyToId: row.reply_to_id ? String(row.reply_to_id).trim() : null,
    replyPreview: normalizeReplyPreviewRow(row.reply_preview),
    reactions: normalizeReactionRows(row.reactions),
    readAt: row.read_at ? String(row.read_at).trim() : null
  };
}

export function mapScheduledSignalRow(
  row: Record<string, unknown>,
  signedImageMap?: Map<string, string>
): ScheduledSignalDto {
  const imagePath = String(row.image_path || '').trim();
  const imageUrl = imagePath && signedImageMap ? signedImageMap.get(imagePath) || '' : '';
  const statusRaw = String(row.status || 'pending');
  const status: 'pending' | 'sent' | 'cancelled' =
    statusRaw === 'sent' || statusRaw === 'cancelled' ? statusRaw : 'pending';
  return {
    id: String(row.id || ''),
    from: row.from_partner === 'lyg' ? 'lyg' : 'beijing',
    presetId: String(row.preset_id || 'custom'),
    icon: String(row.icon || '⏰'),
    label: String(row.label || '定时纸条'),
    note: String(row.note || ''),
    urgency: normalizeUrgencyValue(row.urgency),
    imagePath,
    imageUrl,
    isSpoiler: Boolean(row.is_spoiler),
    deliverAt: String(row.deliver_at || ''),
    status,
    createdAt: String(row.created_at || '')
  };
}
