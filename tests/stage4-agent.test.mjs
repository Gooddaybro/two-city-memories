import test from 'node:test';
import assert from 'node:assert/strict';

import {
  QUICK_PROMPTS,
  deriveAgentBaseUrl,
  buildClientContext,
  createSseParser,
  normalizeActionCard,
  validateEditableActionPayload,
  isoToDateTimeLocal,
  dateTimeLocalToIso,
  formatQuotaBadge,
  getAssistantGreeting
} from '../js/utils/stage4-agent-logic.js';

test('QUICK_PROMPTS includes 6 curated couple prompts with valid modes', () => {
  assert.equal(QUICK_PROMPTS.length, 6);
  const modes = new Set(QUICK_PROMPTS.map((item) => item.mode));
  assert.ok(modes.has('send'));
  assert.ok(modes.has('prefill'));
  for (const item of QUICK_PROMPTS) {
    assert.ok(item.id && item.label && item.prompt);
    assert.ok(item.mode === 'send' || item.mode === 'prefill');
  }
});

test('deriveAgentBaseUrl prefers explicit override and derives from two-city-api cleanly', () => {
  assert.equal(
    deriveAgentBaseUrl({
      apiBaseUrl: 'https://demo.supabase.co/functions/v1/two-city-api/',
      agentBaseUrl: ''
    }),
    'https://demo.supabase.co/functions/v1/two-city-agent'
  );
  assert.equal(
    deriveAgentBaseUrl({
      apiBaseUrl: 'https://demo.supabase.co/functions/v1/two-city-api',
      agentBaseUrl: 'https://custom.example.com/agent/'
    }),
    'https://custom.example.com/agent'
  );
  assert.equal(deriveAgentBaseUrl({ apiBaseUrl: '', agentBaseUrl: '' }), '');
});

test('buildClientContext extracts nextMeet, weather, milestones, tickets and excludes capsule bodies', () => {
  const mockState = {
    couple: {
      startDate: '2026-08-08T00:00:00',
      partners: {
        beijing: { name: '许金阳', nickname: '小狗', city: '北京' },
        lyg: { name: '渐姝君', nickname: '小猪', city: '连云港' }
      }
    },
    nextMeet: { date: '2026-12-25', city: '淄博', note: '圣诞约会' },
    milestones: Array.from({ length: 15 }, (_, idx) => ({
      date: `2026.08.${idx + 1}`,
      city: '枣庄',
      title: `里程碑 ${idx + 1}`,
      note: '一段很美好的回忆'
    })),
    tickets: Array.from({ length: 14 }, (_, idx) => ({
      date: `2026.09.${idx + 1}`,
      route: '北京 → 连云港',
      subtitle: `旅程 ${idx + 1}`,
      status: '已检票'
    })),
    capsules: [
      { id: 'secret1', title: '绝密胶囊', body: '千万不能泄露的正文', isLocked: true }
    ]
  };
  const mockWeather = {
    beijing: { temp: 4, weatherCode: 0, isDay: true },
    lyg: { temp: 11, weatherCode: 2, isDay: true }
  };

  const ctx = buildClientContext(mockState, mockWeather);
  assert.equal(ctx.nextMeet.city, '淄博');
  assert.equal(ctx.milestones.length, 12);
  assert.equal(ctx.tickets.length, 12);
  assert.equal(ctx.weather.beijing.temp, 4);
  assert.equal(ctx.weather.lyg.temp, 11);
  assert.equal('capsules' in ctx, false);
  assert.equal(JSON.stringify(ctx).includes('千万不能泄露'), false);
});

test('createSseParser handles split chunks and batched events accurately', () => {
  const received = [];
  const parser = createSseParser((evt) => received.push(evt));

  parser.feed('event: status\ndata: {"text":"正在翻阅心愿"}\n\nevent: del');
  parser.feed('ta\ndata: {"content":"你好"}\n\n');
  parser.feed('event: action\ndata: {"id":"a1","type":"add_wish","payload":{"text":"去看日出"}}\n\nevent: done\ndata: {"messageId":"m1"}\n\n');
  parser.flush();

  assert.equal(received.length, 4);
  assert.equal(received[0].event, 'status');
  assert.equal(received[0].data.text, '正在翻阅心愿');
  assert.equal(received[1].event, 'delta');
  assert.equal(received[1].data.content, '你好');
  assert.equal(received[2].event, 'action');
  assert.equal(received[2].data.type, 'add_wish');
  assert.equal(received[3].event, 'done');
  assert.equal(received[3].data.messageId, 'm1');
});

test('normalizeActionCard and validateEditableActionPayload cover all 4 editable action types', () => {
  const wishCard = normalizeActionCard({
    id: 'act_1',
    type: 'add_wish',
    payload: { text: '一起去青岛看日出', pinned: false, tags: ['旅行', '海边'] }
  });
  assert.equal(wishCard.type, 'add_wish');
  assert.equal(wishCard.status, 'pending');
  assert.deepEqual(wishCard.payload.tags, ['旅行', '海边']);

  const wishValid = validateEditableActionPayload('add_wish', {
    text: '  一起去威海看雪  ',
    pinned: true,
    tagsText: '旅行，冬日, 浪漫'
  });
  assert.equal(wishValid.ok, true);
  assert.equal(wishValid.payload.text, '一起去威海看雪');
  assert.deepEqual(wishValid.payload.tags, ['旅行', '冬日', '浪漫']);

  assert.equal(validateEditableActionPayload('add_wish', { text: '   ' }).ok, false);

  const moodValid = validateEditableActionPayload('update_mood', {
    icon: '🌙',
    label: '有点想你',
    note: '写完论文就给你打电话'
  });
  assert.equal(moodValid.ok, true);
  assert.equal(moodValid.payload.label, '有点想你');

  const longWhisper = '思'.repeat(210);
  const signalCard = normalizeActionCard({
    id: 'act_sig_long',
    type: 'send_signal',
    payload: { icon: '💌', label: '长悄悄话', note: longWhisper }
  });
  assert.equal(signalCard.payload.note.length, 210);

  const signalValid = validateEditableActionPayload('send_signal', {
    icon: '💌',
    label: '晚安悄悄话',
    note: longWhisper
  });
  assert.equal(signalValid.ok, true);
  assert.equal(signalValid.payload.presetId, 'custom');
  assert.equal(signalValid.payload.note.length, 210);

  const capsuleValid = validateEditableActionPayload('create_capsule', {
    title: '圣诞夜拆开',
    sealStyle: '🐶×🐷',
    teaserHint: '藏着一个冬日秘密',
    unlockAtLocal: '2026-12-25T00:00',
    body: '亲爱的小猪，圣诞快乐！'
  });
  assert.equal(capsuleValid.ok, true);
  assert.equal(capsuleValid.payload.sealStyle, '🐶×🐷');
  assert.ok(capsuleValid.payload.unlockAt.includes('2026-12-2'));

  assert.equal(
    validateEditableActionPayload('create_capsule', {
      title: '空正文',
      unlockAtLocal: '2026-12-25T00:00',
      body: '   '
    }).ok,
    false
  );
});

test('isoToDateTimeLocal and dateTimeLocalToIso convert timestamps cleanly', () => {
  const localVal = isoToDateTimeLocal('2026-12-25T16:30:00+08:00');
  assert.match(localVal, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);
  const iso = dateTimeLocalToIso('2026-12-25T00:00');
  assert.ok(!Number.isNaN(Date.parse(iso)));
});

test('formatQuotaBadge formats normal, low-warning, and exhausted quota states', () => {
  const normal = formatQuotaBadge({
    dailyUsed: 6,
    dailyLimit: 80,
    remainingToday: 74,
    totalTokensToday: 2450,
    model: 'deepseek-chat'
  });
  assert.equal(normal.level, 'normal');
  assert.ok(normal.text.includes('74/80'));
  assert.ok(normal.text.includes('2.5k'));
  assert.equal(normal.modelLabel, 'deepseek-chat');

  const low = formatQuotaBadge({
    dailyUsed: 73,
    dailyLimit: 80,
    remainingToday: 7,
    totalTokensToday: 18500,
    model: 'gpt-4o-mini'
  });
  assert.equal(low.level, 'low');

  const empty = formatQuotaBadge({
    dailyUsed: 80,
    dailyLimit: 80,
    remainingToday: 0,
    totalTokensToday: 50000,
    model: 'deepseek-chat'
  });
  assert.equal(empty.level, 'exhausted');
});

test('getAssistantGreeting personalizes welcome copy per partner', () => {
  const bj = getAssistantGreeting('beijing');
  const lyg = getAssistantGreeting('lyg');
  assert.ok(bj.includes('许金阳') && bj.includes('小猪'));
  assert.ok(lyg.includes('渐姝君') && lyg.includes('小狗'));
});
