import test from 'node:test';
import assert from 'node:assert/strict';

import {
  SIGNAL_NOTE_MAX_LENGTH,
  SIGNAL_BARK_PREVIEW_MAX_LENGTH,
  SIGNAL_LOCAL_CACHE_LIMIT,
  ACTIVE_SYNC_INTERVAL_MS,
  IDLE_SYNC_INTERVAL_MS,
  ACTIVE_SYNC_WINDOW_MS,
  normalizeSignalNote,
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
  mapSignalRow
} from '../supabase/functions/two-city-api/signals.ts';
import {
  buildBarkUrl,
  truncateBarkBody
} from '../supabase/functions/two-city-api/bark.ts';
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
    createdAt: '2026-12-01T12:00:00Z'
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
