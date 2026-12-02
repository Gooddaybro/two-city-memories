import test from 'node:test';
import assert from 'node:assert/strict';

import {
  DAILY_QA_QUESTIONS,
  STARTING_COUPON_POINTS,
  QA_REWARD_POINTS,
  getBeijingDateKey,
  pickDailyQuestion,
  formatDailyQaForPartner,
  normalizeBirthdayToMonthDay,
  computePartnerWallet,
  sanitizeTicketPayload,
  sanitizeMilestonePayload,
  sanitizeProfilePatch
} from '../supabase/functions/two-city-api/m55.ts';

import {
  DEFAULT_COUPONS,
  TASK_PRESETS,
  resolveWishPhotoPreview,
  computePartnerWallet as computeClientWallet,
  pickDailyQuestion as pickClientDailyQuestion
} from '../js/utils/stage5-m55-logic.js';

import { createDefaultState, normalizeState } from '../js/schema.js';
import { applyCloudSyncDraft, computeCloudSyncFingerprint } from '../js/utils/stage3-logic.js';

test('M5.5 backend daily Q&A bank, Beijing date key, and strict blind-answer masking', () => {
  assert.ok(DAILY_QA_QUESTIONS.length >= 60);
  const ids = new Set(DAILY_QA_QUESTIONS.map((q) => q.id));
  assert.equal(ids.size, DAILY_QA_QUESTIONS.length);

  assert.equal(getBeijingDateKey(new Date('2026-12-01T15:30:00Z')), '2026-12-01');
  assert.equal(getBeijingDateKey(new Date('2026-12-01T16:30:00Z')), '2026-12-02');

  const q1 = pickDailyQuestion('2026-12-02');
  const q1Again = pickDailyQuestion('2026-12-02');
  const q2 = pickDailyQuestion('2026-12-03');
  assert.deepEqual(q1, q1Again);
  assert.notEqual(q1.id, q2.id);
  assert.equal(pickClientDailyQuestion('2026-12-02').id, q1.id);

  // Only beijing answered -> lyg MUST NOT see beijingAnswer
  const partialRow = {
    date_key: '2026-12-02',
    question_id: q1.id,
    question_text: q1.text,
    category: q1.category,
    beijing_answer: '偷偷想去海边看日落',
    beijing_answered_at: '2026-12-02T01:00:00Z',
    lyg_answer: null,
    lyg_answered_at: null,
    unlocked_at: null
  };

  const viewForLyg = formatDailyQaForPartner(partialRow, 'lyg');
  assert.equal(viewForLyg.unlocked, false);
  assert.equal(viewForLyg.beijingAnswered, true);
  assert.equal(viewForLyg.lygAnswered, false);
  assert.equal(viewForLyg.beijingAnswer, null);
  assert.equal(viewForLyg.lygAnswer, null);

  const viewForBeijing = formatDailyQaForPartner(partialRow, 'beijing');
  assert.equal(viewForBeijing.unlocked, false);
  assert.equal(viewForBeijing.beijingAnswer, '偷偷想去海边看日落');
  assert.equal(viewForBeijing.lygAnswer, null);

  // Both answered -> unlocked and visible to both
  const unlockedRow = {
    ...partialRow,
    lyg_answer: '想和小狗吃热腾腾的烧烤',
    lyg_answered_at: '2026-12-02T02:00:00Z',
    unlocked_at: '2026-12-02T02:00:00Z'
  };
  const bothView = formatDailyQaForPartner(unlockedRow, 'lyg');
  assert.equal(bothView.unlocked, true);
  assert.equal(bothView.beijingAnswer, '偷偷想去海边看日落');
  assert.equal(bothView.lygAnswer, '想和小狗吃热腾腾的烧烤');
});

test('M5.5 birthday normalization, sanitizers, and wallet calculation', () => {
  assert.equal(normalizeBirthdayToMonthDay('07月31日'), '07-31');
  assert.equal(normalizeBirthdayToMonthDay('2001.4.9'), '04-09');
  assert.equal(normalizeBirthdayToMonthDay('1999-12-05'), '12-05');
  assert.equal(normalizeBirthdayToMonthDay('08/08'), '08-08');
  assert.equal(normalizeBirthdayToMonthDay('invalid'), null);

  const wallet = computePartnerWallet({
    partner: 'beijing',
    tasks: [
      { assigned_to: 'beijing', status: 'done', points: 20 },
      { assigned_to: 'beijing', status: 'open', points: 50 },
      { assigned_to: 'lyg', status: 'done', points: 30 }
    ],
    redemptions: [
      { redeemed_by: 'beijing', cost: 30 },
      { redeemed_by: 'lyg', cost: 25 }
    ],
    qaAnsweredCount: 3
  });
  // 50 starter + 20 task + 15 qa - 30 spent = 55
  assert.equal(wallet.balance, STARTING_COUPON_POINTS + 20 + 3 * QA_REWARD_POINTS - 30);
  assert.equal(wallet.earned, 20 + 3 * QA_REWARD_POINTS);
  assert.equal(wallet.spent, 30);

  const clientWallet = computeClientWallet({
    partner: 'beijing',
    tasks: [{ assignedTo: 'beijing', status: 'done', points: 20 }],
    redemptions: [{ redeemedBy: 'beijing', cost: 30 }],
    qaAnsweredCount: 3
  });
  assert.equal(clientWallet.balance, wallet.balance);

  const cleanTicket = sanitizeTicketPayload({
    id: 't_new',
    route: '北京 → 淄博',
    code: 'zbo',
    trainNo: 'g105',
    distanceKm: 470,
    ticketTheme: 'pink',
    date: '2026.12.25',
    subtitle: '冬日烧烤',
    desc: '一起去海岱楼',
    status: '已检票'
  });
  assert.equal(cleanTicket.code, 'ZBO');
  assert.equal(cleanTicket.train_no, 'G105');
  assert.equal(cleanTicket.to_city, '淄博');
  assert.equal(cleanTicket.status, '已检票');

  const cleanMilestone = sanitizeMilestonePayload({
    date: '2026.12.25',
    city: '淄博',
    title: '冬日重逢',
    note: '吃热乎烧烤'
  });
  assert.equal(cleanMilestone.title, '冬日重逢');

  const cleanProfile = sanitizeProfilePatch({
    name: '许金阳',
    nickname: '小狗',
    role: '在读研究生',
    birthday: '07月31日',
    tags: ['北京', '实验室'],
    motto: '奔赴连云港'
  });
  assert.equal(cleanProfile.birthdayMonthDay, '07-31');
  assert.deepEqual(cleanProfile.tags, ['北京', '实验室']);
});

test('M5.5 frontend wish photo resolver, schema normalization, and sync fingerprint/draft', () => {
  assert.ok(DEFAULT_COUPONS.length >= 6);
  assert.ok(TASK_PRESETS.length >= 4);

  const resolvedDirect = resolveWishPhotoPreview(
    { photoPath: './images/02_lianyungang_sea.webp' },
    [],
    []
  );
  assert.equal(resolvedDirect, './images/02_lianyungang_sea.webp');

  const resolvedSigned = resolveWishPhotoPreview(
    { photoPath: 'wishes/beijing/w1.jpg', photoUrl: 'https://cdn.example/signed?token=abc' },
    [],
    []
  );
  assert.equal(resolvedSigned, 'https://cdn.example/signed?token=abc');

  const resolvedById = resolveWishPhotoPreview(
    { photoId: 'p2' },
    [{ id: 'p2', path: './images/02_lianyungang_sea.webp' }],
    []
  );
  assert.equal(resolvedById, './images/02_lianyungang_sea.webp');

  const base = createDefaultState();
  const draft = structuredClone(base);
  applyCloudSyncDraft(draft, {
    tickets: [
      {
        id: 't_cloud_1',
        date: '2026.12.25',
        code: 'ZBO',
        route: '北京 → 淄博',
        fromCity: '北京',
        toCity: '淄博',
        distanceKm: 470,
        subtitle: '冬日赴约',
        desc: '云端同步的车票',
        status: '已检票'
      }
    ],
    milestones: [
      { id: 'm_cloud_1', date: '2026.12.25', city: '淄博', title: '冬日重逢', note: '云端同步' }
    ],
    profiles: {
      beijing: { nickname: '大金毛', birthday: '07-31', motto: '永远奔赴你' }
    },
    wishes: [
      {
        id: 'w0',
        text: '希望有一天能不在异地 并且我们越来越好',
        done: true,
        pinned: true,
        photoId: 'p2',
        photoPath: 'wishes/beijing/w0.jpg',
        photoUrl: 'https://signed.example/token1',
        memoryNote: '终于一起看海啦'
      }
    ],
    dailyQa: {
      today: {
        dateKey: '2026-12-02',
        questionId: 'q01',
        questionText: '测试题目',
        category: '默契',
        beijingAnswered: true,
        lygAnswered: false,
        beijingAnswer: '我的答案',
        lygAnswer: null,
        unlocked: false
      },
      history: []
    },
    shop: {
      wallets: { beijing: { balance: 65, earned: 15, spent: 0 }, lyg: { balance: 50, earned: 0, spent: 0 } },
      tasks: [{ id: 'tsk_1', title: '早睡打卡', points: 10, assignedTo: 'beijing', createdBy: 'lyg', status: 'open' }],
      coupons: DEFAULT_COUPONS,
      redemptions: []
    }
  });

  const normalized = normalizeState(draft);
  assert.equal(normalized.tickets.length, 1);
  assert.equal(normalized.tickets[0].id, 't_cloud_1');
  assert.equal(normalized.milestones.length, 1);
  assert.equal(normalized.couple.partners.beijing.nickname, '大金毛');
  assert.equal(normalized.wishes[0].memoryNote, '终于一起看海啦');
  assert.equal(normalized.wishes[0].photoPath, 'wishes/beijing/w0.jpg');
  assert.equal(normalized.dailyQa.today.beijingAnswered, true);
  assert.equal(normalized.shop.wallets.beijing.balance, 65);

  // Rotating wish.photoUrl must NOT alter cloud sync fingerprint
  const rotated = structuredClone(normalized);
  rotated.wishes[0].photoUrl = 'https://signed.example/token2-fresh';
  assert.equal(computeCloudSyncFingerprint(normalized), computeCloudSyncFingerprint(rotated));

  // Changing wish.memoryNote or shop balance MUST alter fingerprint
  const modified = structuredClone(normalized);
  modified.wishes[0].memoryNote = '更新了感想';
  assert.notEqual(computeCloudSyncFingerprint(normalized), computeCloudSyncFingerprint(modified));
});
