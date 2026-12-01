export const SIGNAL_PAGE_DEFAULT_LIMIT = 30;
export const SIGNAL_PAGE_MAX_LIMIT = 50;
export const SIGNAL_NOTE_MAX_LEN = 300;
export const SIGNAL_URGENT_COOLDOWN_MS = 5 * 60 * 1000;

export type SignalUrgency = 'quiet' | 'normal' | 'urgent';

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
}

export interface SignalsQueryParams {
  before?: string;
  limit?: number;
  from?: string;
  q?: string;
  sid?: string;
  includeDeletedFilter?: boolean;
}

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
    isSpoiler: Boolean(row.is_spoiler)
  };
}
