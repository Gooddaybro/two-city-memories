import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SIGNAL_NOTE_MAX_LENGTH,
  SIGNAL_BARK_PREVIEW_MAX_LENGTH,
  SIGNAL_LOCAL_CACHE_LIMIT,
  ACTIVE_SYNC_INTERVAL_MS,
  IDLE_SYNC_INTERVAL_MS,
  ACTIVE_SYNC_WINDOW_MS,
  SIGNAL_URGENCIES,
  URGENT_COOLDOWN_MS,
  SIGNAL_REACTION_EMOJIS,
  MAX_CUSTOM_PRESETS,
  normalizeSignalNote,
  normalizeUrgency,
  isBeijingQuietHours,
  resolveDefaultUrgency,
  extractCopyableSnippet,
  normalizeReactions,
  toggleReactionList,
  normalizeReplyPreview,
  normalizeCustomPresets,
  computeSchedulePresetTime,
  validateDeliverAt,
  buildShortcutQuickEndpoint,
  buildShortcutTemplates,
  formatBarkPreviewBody,
  buildBarkDeepLink,
  parseSignalDeepLink,
  mergeSyncedSignals,
  mergePaginatedSignals,
  resolveSignalStats,
  computeAdaptivePollInterval,
  trimSignalsForStorage
} from '../js/utils/stage5-signal-logic.js';
import {
  SIGNAL_PAGE_DEFAULT_LIMIT,
  SIGNAL_PAGE_MAX_LIMIT,
  SIGNAL_NOTE_MAX_LEN,
  parseContentRangeTotal,
  sanitizePostgrestSearch,
  buildSignalsQueryPath,
  buildSignalsCountPath,
  isMissingColumnError,
  isMissingRelationError,
  toggleReactionRows,
  sanitizeCustomPresets,
  mapSignalRow
} from '../supabase/functions/two-city-api/signals.ts';
import {
  buildBarkUrl,
  truncateBarkBody,
  buildBarkPushBody,
  buildBarkRecallBody,
  getPartnerBarkIconUrl
} from '../supabase/functions/two-city-api/bark.ts';
import {
  SHORTCUT_TOKEN_PREFIX,
  isShortcutTokenFormat,
  maskShortcutToken,
  hashShortcutToken,
  generateShortcutToken,
  resolveShortcutUrgency,
  formatQuickSendSuccessMessage
} from '../supabase/functions/two-city-api/shortcuts.ts';
import { createDefaultState, normalizeState } from '../js/schema.js';
import { STORAGE_KEY_V2, MemoryStore } from '../js/store.js';
import { applyCloudSyncDraft, computeCloudSyncFingerprint } from '../js/utils/stage3-logic.js';

test('M5.1 constants define expected limits and polling intervals', () => {
  assert.equal(SIGNAL_NOTE_MAX_LENGTH, 300);
  assert.equal(SIGNAL_BARK_PREVIEW_MAX_LENGTH, 240);
  assert.equal(SIGNAL_LOCAL_CACHE_LIMIT, 60);
  assert.equal(ACTIVE_SYNC_INTERVAL_MS, 10_000);
  assert.equal(IDLE_SYNC_INTERVAL_MS, 45_000);
  assert.equal(ACTIVE_SYNC_WINDOW_MS, 180_000);
});

test('normalizeSignalNote preserves newlines, normalizes CRLF, and caps at 300 chars', () => {
  assert.equal(normalizeSignalNote('  第一行\r\n第二行\r第三行  '), '第一行\n第二行\n第三行');

  const longText = '想'.repeat(350);
  const normalized = normalizeSignalNote(longText);
  assert.equal(normalized.length, 300);
  assert.equal(normalized, '想'.repeat(300));
});

test('formatBarkPreviewBody keeps short text intact and truncates >240 chars cleanly', () => {
  assert.equal(formatBarkPreviewBody('今天北京下雪了\n\n\n记得多穿衣服'), '今天北京下雪了\n\n记得多穿衣服');

  const longNote = '跨'.repeat(280);
  const preview = formatBarkPreviewBody(longNote);
  assert.ok(preview.length <= 240);
  assert.ok(preview.endsWith('…（点开看全文）'));
});

test('buildBarkDeepLink appends precise hash routes for each notification target', () => {
  const base = 'https://gooddaybro.github.io/two-city-memories';
  assert.equal(
    buildBarkDeepLink(base, 'signal', { sid: 'sig_123' }),
    'https://gooddaybro.github.io/two-city-memories/#signal?sid=sig_123'
  );
  assert.equal(
    buildBarkDeepLink(`${base}/`, 'signal'),
    'https://gooddaybro.github.io/two-city-memories/#signal'
  );
  assert.equal(
    buildBarkDeepLink(base, 'gallery'),
    'https://gooddaybro.github.io/two-city-memories/#gallery'
  );
  assert.equal(
    buildBarkDeepLink(base, 'letters'),
    'https://gooddaybro.github.io/two-city-memories/#letters'
  );
  assert.equal(
    buildBarkDeepLink(base, 'checklist'),
    'https://gooddaybro.github.io/two-city-memories/#checklist'
  );
  assert.equal(
    buildBarkDeepLink(base, 'about'),
    'https://gooddaybro.github.io/two-city-memories/#about'
  );
  assert.equal(
    buildBarkDeepLink(base, 'hero'),
    'https://gooddaybro.github.io/two-city-memories/#hero'
  );
});

test('parseSignalDeepLink extracts signal route and optional sid accurately', () => {
  assert.deepEqual(parseSignalDeepLink('#signal?sid=sig_987'), {
    isSignalLink: true,
    sid: 'sig_987'
  });
  assert.deepEqual(parseSignalDeepLink('#signal&sid=sig_456'), {
    isSignalLink: true,
    sid: 'sig_456'
  });
  assert.deepEqual(parseSignalDeepLink('#signal'), {
    isSignalLink: true,
    sid: null
  });
  assert.deepEqual(parseSignalDeepLink('#gallery'), {
    isSignalLink: false,
    sid: null
  });
  assert.deepEqual(parseSignalDeepLink(''), {
    isSignalLink: false,
    sid: null
  });
});

test('mergeSyncedSignals preserves older paginated history while updating latest window and clearing demo items', () => {
  // Case 1: initial sync replaces local demo defaults cleanly
  const demoExisting = [
    { id: 'sig_init_1', createdAt: '2026-11-25T09:00:00Z', huggedBack: false },
    { id: 'sig_init_2', createdAt: '2026-11-25T09:20:00Z', huggedBack: false }
  ];
  const firstIncoming = [
    { id: 'sig_200', createdAt: '2026-12-01T12:00:00Z', huggedBack: false },
    { id: 'sig_199', createdAt: '2026-12-01T11:00:00Z', huggedBack: true }
  ];
  assert.deepEqual(
    mergeSyncedSignals(demoExisting, firstIncoming, { preserveOlder: false }).map((s) => s.id),
    ['sig_200', 'sig_199']
  );

  // Case 2: paginated older cloud records are preserved during background /sync while latest mutations update
  const existingWithHistory = [
    { id: 'sig_200', createdAt: '2026-12-01T12:00:00Z', huggedBack: false },
    { id: 'sig_199', createdAt: '2026-12-01T11:00:00Z', huggedBack: false },
    { id: 'sig_150', createdAt: '2026-11-28T10:00:00Z', huggedBack: true },
    { id: 'sig_100', createdAt: '2026-11-26T08:00:00Z', huggedBack: false }
  ];
  const refreshedLatest = [
    { id: 'sig_201', createdAt: '2026-12-01T13:00:00Z', huggedBack: false },
    { id: 'sig_200', createdAt: '2026-12-01T12:00:00Z', huggedBack: true },
    { id: 'sig_199', createdAt: '2026-12-01T11:00:00Z', huggedBack: false }
  ];
  const merged = mergeSyncedSignals(existingWithHistory, refreshedLatest, {
    preserveOlder: true,
    signalStats: { total: 40, weekly: 10, hasMore: true }
  });
  assert.deepEqual(
    merged.map((s) => s.id),
    ['sig_201', 'sig_200', 'sig_199', 'sig_150', 'sig_100']
  );
  assert.equal(merged.find((s) => s.id === 'sig_200').huggedBack, true);

  // Case 3: empty incoming clears local list
  assert.deepEqual(mergeSyncedSignals(existingWithHistory, [], { preserveOlder: true }), []);

  // Case 4: when cloud total <= incoming length, older stale items are dropped
  const trimmedToExact = mergeSyncedSignals(existingWithHistory, refreshedLatest, {
    preserveOlder: true,
    signalStats: { total: 3, weekly: 3, hasMore: false }
  });
  assert.deepEqual(
    trimmedToExact.map((s) => s.id),
    ['sig_201', 'sig_200', 'sig_199']
  );
});

test('mergePaginatedSignals deduplicates and sorts descending by createdAt then id', () => {
  const existing = [
    { id: 'sig_3', createdAt: '2026-12-01T10:00:00Z', note: '最新' },
    { id: 'sig_2', createdAt: '2026-12-01T09:00:00Z', note: '第二条' }
  ];
  const nextPage = [
    { id: 'sig_2', createdAt: '2026-12-01T09:00:00Z', note: '第二条' },
    { id: 'sig_1b', createdAt: '2026-11-30T08:00:00Z', note: '同秒B' },
    { id: 'sig_1a', createdAt: '2026-11-30T08:00:00Z', note: '同秒A' }
  ];
  const merged = mergePaginatedSignals(existing, nextPage);
  assert.deepEqual(
    merged.map((s) => s.id),
    ['sig_3', 'sig_2', 'sig_1b', 'sig_1a']
  );
});

test('resolveSignalStats prefers server exact counts and falls back to local computation offline', () => {
  const now = new Date('2026-12-01T12:00:00+08:00');
  const loaded = [
    { id: 's1', createdAt: '2026-12-01T10:00:00+08:00' },
    { id: 's2', createdAt: '2026-11-10T10:00:00+08:00' }
  ];

  assert.deepEqual(resolveSignalStats(loaded, { total: 88, weekly: 31, hasMore: true }, now), {
    total: 88,
    weekly: 31,
    hasMore: true
  });

  assert.deepEqual(resolveSignalStats(loaded, null, now), {
    total: 2,
    weekly: 1,
    hasMore: false
  });
});

test('computeAdaptivePollInterval switches between 10s active window and 45s idle interval', () => {
  const base = 1_000_000;
  assert.equal(computeAdaptivePollInterval({ nowMs: base + 5_000, lastActivityAtMs: base }), 10_000);
  assert.equal(computeAdaptivePollInterval({ nowMs: base + 179_999, lastActivityAtMs: base }), 10_000);
  assert.equal(computeAdaptivePollInterval({ nowMs: base + 180_000, lastActivityAtMs: base }), 45_000);
  assert.equal(computeAdaptivePollInterval({ nowMs: base, lastActivityAtMs: 0 }), 45_000);
});

test('trimSignalsForStorage keeps only newest 60 records without mutating input', () => {
  const many = Array.from({ length: 85 }, (_, i) => ({ id: `sig_${i}` }));
  const trimmed = trimSignalsForStorage(many);
  assert.equal(trimmed.length, 60);
  assert.equal(trimmed[0].id, 'sig_0');
  assert.equal(trimmed[59].id, 'sig_59');
  assert.equal(many.length, 85);
});

test('backend signals helpers parse Content-Range, sanitize search, build query paths, and map rows', () => {
  assert.equal(SIGNAL_PAGE_DEFAULT_LIMIT, 30);
  assert.equal(SIGNAL_PAGE_MAX_LIMIT, 50);
  assert.equal(SIGNAL_NOTE_MAX_LEN, 300);

  assert.equal(parseContentRangeTotal('0-0/142'), 142);
  assert.equal(parseContentRangeTotal('*/0'), 0);
  assert.equal(parseContentRangeTotal('0-29/120'), 120);
  assert.equal(parseContentRangeTotal(null), null);
  assert.equal(parseContentRangeTotal('invalid'), null);

  assert.equal(sanitizePostgrestSearch('  想你,*()%\n  '), '想你');
  assert.equal(sanitizePostgrestSearch('A'.repeat(40)).length, 30);

  const pagedPath = buildSignalsQueryPath({
    before: '2026-12-01T10:00:00.000Z',
    limit: 30,
    from: 'lyg',
    q: '小狗'
  });
  assert.ok(pagedPath.includes('order=created_at.desc,id.desc'));
  assert.ok(pagedPath.includes('limit=31'));
  assert.ok(pagedPath.includes('created_at=lt.2026-12-01T10%3A00%3A00.000Z'));
  assert.ok(pagedPath.includes('from_partner=eq.lyg'));
  assert.ok(pagedPath.includes('or=(note.ilike.*'));

  const sidPath = buildSignalsQueryPath({ sid: 'sig_999' });
  assert.equal(sidPath, 'love_signals?select=*&id=eq.sig_999&limit=1');

  const mapped = mapSignalRow({
    id: 'sig_1',
    from_partner: 'beijing',
    preset_id: 'custom',
    icon: '💬',
    label: '悄悄话',
    note: '很长的一段思念',
    hugged_back: true,
    created_at: '2026-12-01T12:00:00Z'
  });
  assert.deepEqual(mapped, {
    id: 'sig_1',
    from: 'beijing',
    presetId: 'custom',
    icon: '💬',
    label: '悄悄话',
    note: '很长的一段思念',
    huggedBack: true,
    createdAt: '2026-12-01T12:00:00Z',
    urgency: 'normal',
    imagePath: '',
    imageUrl: '',
    isSpoiler: false,
    replyToId: null,
    replyPreview: null,
    reactions: [],
    readAt: null
  });
});

test('backend bark helpers build deep links and safely truncate >240-char bodies', () => {
  assert.equal(
    buildBarkUrl('https://gooddaybro.github.io/two-city-memories', '#signal?sid=sig_42'),
    'https://gooddaybro.github.io/two-city-memories/#signal?sid=sig_42'
  );
  assert.equal(
    buildBarkUrl('https://gooddaybro.github.io/two-city-memories/', ''),
    'https://gooddaybro.github.io/two-city-memories/'
  );

  const longBody = '思'.repeat(280);
  const preview = truncateBarkBody(longBody);
  assert.ok(preview.length <= 240);
  assert.ok(preview.endsWith('…（点开看全文）'));
});

test('normalizeState preserves 250-char multi-line signal notes and normalizes signalStats', () => {
  const longMultiline = `${'想'.repeat(120)}\r\n${'你'.repeat(129)}`;
  const normalized = normalizeState({
    signals: [{ id: 'sig_long', from: 'lyg', note: longMultiline, createdAt: '2026-12-01T14:00:00Z' }],
    signalStats: { total: 68, weekly: 29, hasMore: true }
  });

  assert.equal(normalized.signals[0].note.length, 250);
  assert.ok(normalized.signals[0].note.includes('\n'));
  assert.deepEqual(normalized.signalStats, { total: 68, weekly: 29, hasMore: true });
});

test('MemoryStore keeps all 85 paginated signals in memory while persisting only newest 60 to storage', () => {
  const backing = new Map();
  const fakeStorage = {
    getItem: (k) => (backing.has(k) ? backing.get(k) : null),
    setItem: (k, v) => backing.set(k, String(v)),
    removeItem: (k) => backing.delete(k)
  };
  const store = new MemoryStore(fakeStorage);
  const manySignals = Array.from({ length: 85 }, (_, idx) => ({
    id: `sig_${idx}`,
    from: idx % 2 === 0 ? 'beijing' : 'lyg',
    note: `第 ${idx} 条回忆`,
    createdAt: new Date(Date.UTC(2026, 11, 1, 12, 0, 0) - idx * 60_000).toISOString()
  }));

  store.update((draft) => {
    draft.signals = manySignals;
    draft.signalStats = { total: 120, weekly: 40, hasMore: true };
  });

  assert.equal(store.getState().signals.length, 85);
  const persisted = JSON.parse(fakeStorage.getItem(STORAGE_KEY_V2));
  assert.equal(persisted.signals.length, 60);
  assert.equal(persisted.signals[0].id, 'sig_0');
  assert.equal(persisted.signalStats.total, 120);
});

test('applyCloudSyncDraft preserves older paginated signals when preserveOlder is true and tracks signalStats in fingerprint', () => {
  const draft = createDefaultState();
  draft.signals = [
    { id: 'sig_30', from: 'beijing', note: '最新', huggedBack: false, createdAt: '2026-12-01T12:00:00Z' },
    { id: 'sig_10', from: 'lyg', note: '较早历史页', huggedBack: true, createdAt: '2026-11-20T09:00:00Z' }
  ];

  const fpBefore = computeCloudSyncFingerprint(draft);
  applyCloudSyncDraft(
    draft,
    {
      signals: [
        { id: 'sig_31', from: 'lyg', note: '刚发的', huggedBack: false, createdAt: '2026-12-01T13:00:00Z' },
        { id: 'sig_30', from: 'beijing', note: '最新', huggedBack: true, createdAt: '2026-12-01T12:00:00Z' }
      ],
      signalStats: { total: 42, weekly: 16, hasMore: true }
    },
    { preserveOlder: true }
  );

  assert.deepEqual(
    draft.signals.map((s) => s.id),
    ['sig_31', 'sig_30', 'sig_10']
  );
  assert.equal(draft.signals.find((s) => s.id === 'sig_30').huggedBack, true);
  assert.deepEqual(draft.signalStats, { total: 42, weekly: 16, hasMore: true });
  assert.notEqual(computeCloudSyncFingerprint(draft), fpBefore);
});

test('M5.2 quiet-hours detection, default urgency, and urgency normalization work across midnight in Asia/Shanghai', () => {
  assert.equal(URGENT_COOLDOWN_MS, 5 * 60 * 1000);
  assert.equal(SIGNAL_URGENCIES.length, 3);
  assert.equal(normalizeUrgency('quiet'), 'quiet');
  assert.equal(normalizeUrgency('urgent'), 'urgent');
  assert.equal(normalizeUrgency('invalid'), 'normal');

  // Beijing 23:45 (15:45 UTC) -> quiet
  assert.equal(isBeijingQuietHours(new Date('2026-12-01T15:45:00Z')), true);
  assert.equal(resolveDefaultUrgency(new Date('2026-12-01T15:45:00Z')), 'quiet');
  // Beijing 02:10 (18:10 UTC prev day) -> quiet
  assert.equal(isBeijingQuietHours(new Date('2026-11-30T18:10:00Z')), true);
  // Beijing 07:29 -> quiet; 07:30 -> normal
  assert.equal(isBeijingQuietHours(new Date('2026-11-30T23:29:00Z')), true);
  assert.equal(isBeijingQuietHours(new Date('2026-11-30T23:30:00Z')), false);
  assert.equal(resolveDefaultUrgency(new Date('2026-11-30T23:30:00Z')), 'normal');
  // Beijing 23:29 -> normal; 23:30 -> quiet
  assert.equal(isBeijingQuietHours(new Date('2026-12-01T15:29:00Z')), false);
  assert.equal(isBeijingQuietHours(new Date('2026-12-01T15:30:00Z')), true);
});

test('M5.2 extractCopyableSnippet extracts train numbers, pickup codes, and URLs cleanly', () => {
  assert.equal(extractCopyableSnippet('我买了明天的 G108 次高铁票，12点到！'), 'G108');
  assert.equal(extractCopyableSnippet('奶茶帮你点好啦，取餐码：A382'), 'A382');
  assert.equal(extractCopyableSnippet('快递到驿站了 取件码 4-2-1098 记得拿'), '4-2-1098');
  assert.equal(extractCopyableSnippet('看看这家店 https://example.com/menu?id=7 超好吃'), 'https://example.com/menu?id=7');
  assert.equal(extractCopyableSnippet('隔着 740 公里突然很想你'), '');
  assert.equal(extractCopyableSnippet('取餐码 A382', { isSpoiler: true }), '');
});

test('M5.2 backend bark V2 builder maps quiet/normal/urgent, subtitle, avatar icon, image, spoiler, and recall', () => {
  const siteUrl = 'https://gooddaybro.github.io/two-city-memories/';
  assert.equal(
    getPartnerBarkIconUrl(siteUrl, 'beijing'),
    'https://gooddaybro.github.io/two-city-memories/assets/icons/avatar-dog.png'
  );
  assert.equal(
    getPartnerBarkIconUrl(siteUrl, 'lyg'),
    'https://gooddaybro.github.io/two-city-memories/assets/icons/avatar-pig.png'
  );

  const quietPayload = buildBarkPushBody({
    deviceKey: 'dk_1',
    siteUrl,
    id: 'sig_q1',
    sender: 'beijing',
    title: '🐶 许金阳发来一条消息',
    subtitle: '北京 · 🔬 实验室搬砖',
    body: '晚安小猪',
    urgency: 'quiet',
    group: '双城悄悄话',
    urlPath: '#signal?sid=sig_q1'
  });
  assert.equal(quietPayload.level, 'passive');
  assert.equal(quietPayload.sound, 'silence');
  assert.equal(quietPayload.id, 'sig_q1');
  assert.equal(quietPayload.subtitle, '北京 · 🔬 实验室搬砖');
  assert.equal(quietPayload.group, '双城悄悄话');
  assert.equal(quietPayload.call, undefined);
  assert.ok(quietPayload.icon.endsWith('/assets/icons/avatar-dog.png'));

  const urgentPayload = buildBarkPushBody({
    deviceKey: 'dk_1',
    siteUrl,
    id: 'sig_u1',
    sender: 'lyg',
    title: '🚨 渐姝君紧急呼叫',
    body: '快看手机！G108 马上检票啦',
    urgency: 'urgent',
    imageUrl: 'https://signed.example/pic.jpg',
    copy: 'G108',
    group: '双城悄悄话',
    urlPath: '#signal?sid=sig_u1'
  });
  assert.equal(urgentPayload.level, 'timeSensitive');
  assert.equal(urgentPayload.call, '1');
  assert.equal(urgentPayload.sound, 'alarm');
  assert.equal(urgentPayload.image, 'https://signed.example/pic.jpg');
  assert.equal(urgentPayload.copy, 'G108');
  assert.ok(urgentPayload.icon.endsWith('/assets/icons/avatar-pig.png'));

  const spoilerPayload = buildBarkPushBody({
    deviceKey: 'dk_1',
    siteUrl,
    id: 'sig_s1',
    sender: 'beijing',
    title: '🐶 许金阳发来悄悄话',
    body: '超级肉麻的话和秘密照片 G108',
    urgency: 'normal',
    imageUrl: 'https://signed.example/secret.jpg',
    copy: 'G108',
    isSpoiler: true,
    group: '双城悄悄话',
    urlPath: '#signal?sid=sig_s1'
  });
  assert.ok(spoilerPayload.body.includes('神秘刮刮纸条'));
  assert.equal(spoilerPayload.body.includes('肉麻'), false);
  assert.equal(spoilerPayload.image, undefined);
  assert.equal(spoilerPayload.copy, undefined);

  assert.deepEqual(buildBarkRecallBody('dk_1', 'sig_q1'), {
    device_key: 'dk_1',
    id: 'sig_q1',
    delete: '1'
  });
});

test('M5.2 backend signals query supports deleted_at filtering, fallback toggle, and 42703 detection', () => {
  const activeQuery = buildSignalsQueryPath({ limit: 30, includeDeletedFilter: true });
  assert.ok(activeQuery.includes('deleted_at=is.null'));

  const fallbackQuery = buildSignalsQueryPath({ limit: 30, includeDeletedFilter: false });
  assert.equal(fallbackQuery.includes('deleted_at=is.null'), false);

  const countQuery = buildSignalsCountPath({ from: 'beijing', includeDeletedFilter: true });
  assert.ok(countQuery.includes('deleted_at=is.null'));
  assert.ok(countQuery.includes('from_partner=eq.beijing'));

  assert.equal(isMissingColumnError(new Error('DB 400: {"code":"42703","message":"column love_signals.deleted_at does not exist"}')), true);
  assert.equal(isMissingColumnError(new Error('DB 500: internal')), false);
});

test('M5.2 normalizeState preserves signal M5.2 fields and sync fingerprint ignores rotating imageUrl token', () => {
  const s1 = normalizeState({
    signals: [
      {
        id: 'sig_img_1',
        from: 'beijing',
        note: '北京晚霞',
        urgency: 'quiet',
        imagePath: 'signals/beijing/sigimg_1.jpg',
        imageUrl: 'https://example.supabase.co/storage/v1/object/sign/couple-photos/signals/beijing/sigimg_1.jpg?token=aaa',
        isSpoiler: true,
        createdAt: '2026-12-01T18:00:00Z'
      }
    ]
  });
  const s2 = normalizeState({
    signals: [
      {
        ...s1.signals[0],
        imageUrl: 'https://example.supabase.co/storage/v1/object/sign/couple-photos/signals/beijing/sigimg_1.jpg?token=bbb'
      }
    ]
  });

  assert.equal(s1.signals[0].urgency, 'quiet');
  assert.equal(s1.signals[0].imagePath, 'signals/beijing/sigimg_1.jpg');
  assert.equal(s1.signals[0].isSpoiler, true);
  assert.equal(computeCloudSyncFingerprint(s1), computeCloudSyncFingerprint(s2));

  s2.signals[0].isSpoiler = false;
  assert.notEqual(computeCloudSyncFingerprint(s1), computeCloudSyncFingerprint(s2));
});

test('M5.3 reactions toggle cleanly per partner and allow both partners to share the same emoji', () => {
  assert.deepEqual(SIGNAL_REACTION_EMOJIS, ['🫂', '💓', '🥹', '😂', '🍜', '🔥']);

  const r1 = toggleReactionList([], '💓', 'lyg', '2026-12-01T12:00:00Z');
  assert.equal(r1.added, true);
  assert.equal(r1.reactions.length, 1);
  assert.deepEqual(r1.reactions[0], { emoji: '💓', by: 'lyg', at: '2026-12-01T12:00:00Z' });

  const r2 = toggleReactionList(r1.reactions, '💓', 'beijing', '2026-12-01T12:01:00Z');
  assert.equal(r2.added, true);
  assert.equal(r2.reactions.length, 2);

  const r3 = toggleReactionList(r2.reactions, '💓', 'lyg', '2026-12-01T12:02:00Z');
  assert.equal(r3.added, false);
  assert.equal(r3.reactions.length, 1);
  assert.equal(r3.reactions[0].by, 'beijing');

  assert.equal(normalizeReactions([{ emoji: 'invalid', by: 'lyg' }, { emoji: '🔥', by: 'beijing' }]).length, 1);
});

test('M5.3 custom presets normalization and schedule time computation handle Beijing timezone and bounds', () => {
  assert.equal(MAX_CUSTOM_PRESETS, 8);
  const cleaned = normalizeCustomPresets([
    { id: 'p1', icon: '🧪', label: '实验救命', defaultNote: '快来安慰我', urgency: 'urgent', sound: 'alarm' },
    { id: 'p2', icon: '', label: '   ', defaultNote: 'ignored' }
  ]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].label, '实验救命');
  assert.equal(cleaned[0].urgency, 'urgent');
  assert.equal(normalizeCustomPresets([]).length, 4);

  // Reference time: 2026-12-01 20:00 Beijing (12:00 UTC)
  const now = new Date('2026-12-01T12:00:00Z');
  const in30m = computeSchedulePresetTime('30m', now);
  assert.equal(Date.parse(in30m) - now.getTime(), 30 * 60 * 1000);

  const tonight23 = computeSchedulePresetTime('tonight23', now);
  assert.equal(tonight23, '2026-12-01T15:00:00.000Z'); // 23:00 BJ = 15:00 UTC

  const tomorrow08 = computeSchedulePresetTime('tomorrow08', now);
  assert.equal(tomorrow08, '2026-12-02T00:00:00.000Z'); // 08:00 BJ next day = 00:00 UTC

  // If already past 23:00 BJ (23:30 BJ = 15:30 UTC), tonight23 wraps to next day 23:00 BJ
  const late = new Date('2026-12-01T15:30:00Z');
  assert.equal(computeSchedulePresetTime('tonight23', late), '2026-12-02T15:00:00.000Z');

  assert.equal(validateDeliverAt(new Date(now.getTime() - 10_000).toISOString(), now).ok, false);
  assert.equal(validateDeliverAt(new Date(now.getTime() + 40 * 24 * 3600 * 1000).toISOString(), now).ok, false);
  assert.equal(validateDeliverAt(in30m, now).ok, true);
});

test('M5.3 backend signals helpers handle reactions, presets sanitization, missing relation errors, and M5.3 row mapping', () => {
  const toggled = toggleReactionRows([], '🫂', 'lyg', '2026-12-01T12:00:00Z');
  assert.equal(toggled.added, true);
  assert.equal(toggled.reactions.length, 1);

  const presets = sanitizeCustomPresets([
    { id: 'c1', icon: '🥟', label: '吃饺子啦', defaultNote: '冬至快乐', urgency: 'quiet', sound: 'silence' }
  ]);
  assert.equal(presets.length, 1);
  assert.equal(presets[0].urgency, 'quiet');

  assert.equal(
    isMissingRelationError(new Error('DB 404: {"code":"42P01","message":"relation public.scheduled_signals does not exist"}')),
    true
  );

  const mapped = mapSignalRow({
    id: 'sig_m53',
    from_partner: 'lyg',
    preset_id: 'custom',
    icon: '💬',
    label: '悄悄话',
    note: '我也想你！',
    hugged_back: true,
    urgency: 'normal',
    image_path: '',
    is_spoiler: false,
    reply_to_id: 'sig_prev',
    reply_preview: { id: 'sig_prev', from: 'beijing', label: '突然想你', note: '想小猪啦' },
    reactions: [{ emoji: '💓', by: 'beijing', at: '2026-12-01T12:05:00Z' }],
    read_at: '2026-12-01T12:06:00Z',
    created_at: '2026-12-01T12:00:00Z'
  });
  assert.equal(mapped.replyToId, 'sig_prev');
  assert.equal(mapped.replyPreview.note, '想小猪啦');
  assert.equal(mapped.reactions.length, 1);
  assert.equal(mapped.readAt, '2026-12-01T12:06:00Z');
});

test('M5.3 normalizeState and applyCloudSyncDraft preserve replyPreview, reactions, readAt, customPresets, and scheduledSignals', () => {
  const draft = createDefaultState();
  const fp1 = computeCloudSyncFingerprint(draft);

  applyCloudSyncDraft(draft, {
    signals: [
      {
        id: 'sig_chat_1',
        from: 'beijing',
        presetId: 'custom',
        icon: '💬',
        label: '悄悄话',
        note: '晚安小猪',
        huggedBack: false,
        replyToId: 'sig_chat_0',
        replyPreview: normalizeReplyPreview({ id: 'sig_chat_0', from: 'lyg', label: '悄悄话', note: '今天好累' }),
        reactions: [{ emoji: '🥹', by: 'lyg', at: '2026-12-01T13:00:00Z' }],
        readAt: '2026-12-01T13:01:00Z',
        createdAt: '2026-12-01T12:55:00Z'
      }
    ],
    customPresets: [
      { id: 'cp1', icon: '🧋', label: '想喝奶茶', defaultNote: '明天一起点奶茶', urgency: 'normal', sound: 'bell' }
    ],
    scheduledSignals: [
      {
        id: 'sch_1',
        from: 'beijing',
        icon: '⏰',
        label: '定时纸条',
        note: '早安宝贝！',
        urgency: 'normal',
        deliverAt: '2026-12-02T00:00:00Z',
        status: 'pending'
      }
    ]
  });

  const normalized = normalizeState(draft);
  assert.equal(normalized.signals[0].replyToId, 'sig_chat_0');
  assert.equal(normalized.signals[0].reactions[0].emoji, '🥹');
  assert.equal(normalized.signals[0].readAt, '2026-12-01T13:01:00Z');
  assert.equal(normalized.customPresets.length, 1);
  assert.equal(normalized.customPresets[0].label, '想喝奶茶');
  assert.equal(normalized.scheduledSignals.length, 1);
  assert.notEqual(computeCloudSyncFingerprint(normalized), fp1);
});

test('M5.4 shortcut token generation, format validation, masking, SHA-256 hashing, and auto quiet-hours urgency', async () => {
  assert.equal(SHORTCUT_TOKEN_PREFIX, 'tcsk_');
  const tok1 = generateShortcutToken();
  const tok2 = generateShortcutToken();
  assert.notEqual(tok1, tok2);
  assert.equal(isShortcutTokenFormat(tok1), true);
  assert.equal(isShortcutTokenFormat('invalid_token'), false);
  assert.equal(isShortcutTokenFormat('tcsk_short'), false);

  const masked = maskShortcutToken(tok1);
  assert.ok(masked.startsWith('tcsk_'));
  assert.ok(masked.includes('••••'));
  assert.equal(masked.length < tok1.length, true);

  const h1 = await hashShortcutToken(tok1);
  const h1Again = await hashShortcutToken(tok1);
  const h2 = await hashShortcutToken(tok2);
  assert.equal(h1.length, 64);
  assert.equal(h1, h1Again);
  assert.notEqual(h1, h2);

  // Auto urgency respects Beijing quiet hours (23:30-07:30)
  assert.equal(resolveShortcutUrgency('auto', new Date('2026-12-01T16:00:00Z')), 'quiet'); // 00:00 BJ
  assert.equal(resolveShortcutUrgency('', new Date('2026-12-01T06:00:00Z')), 'normal'); // 14:00 BJ
  assert.equal(resolveShortcutUrgency('urgent', new Date('2026-12-01T16:00:00Z')), 'urgent');

  const msg = formatQuickSendSuccessMessage({ targetName: '渐姝君', targetNick: '小猪', urgency: 'quiet', barkSent: true });
  assert.ok(msg.includes('渐姝君') && msg.includes('静默'));
});

test('M5.4 frontend shortcut endpoint and 3 iOS Shortcuts JSON templates build cleanly', () => {
  const endpoint = buildShortcutQuickEndpoint('https://demo.supabase.co/functions/v1/two-city-api/');
  assert.equal(endpoint, 'https://demo.supabase.co/functions/v1/two-city-api/signals/quick');

  const templates = buildShortcutTemplates({ token: 'tcsk_demo1234', partnerNick: '小猪' });
  assert.equal(templates.length, 3);
  assert.ok(templates[0].json.includes('"note"'));
  assert.ok(templates[0].json.includes('tcsk_demo1234'));
  assert.ok(templates[1].json.includes('"preset"'));
  assert.ok(templates[2].json.includes('"urgent"'));
});
