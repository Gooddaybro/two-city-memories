import test from 'node:test';
import assert from 'node:assert/strict';

import { createDefaultState, normalizeState } from '../js/schema.js';
import { computeCloudSyncFingerprint, applyCloudSyncDraft } from '../js/utils/stage3-logic.js';
import {
  DEFAULT_ROUTINE_SCHEDULES,
  buildDailyPushMessage,
  computeCheckinStats,
  formatWeatherSentence,
  generateTimeSlotOptions,
  getRoutineDateStr,
  isPausedOnDate,
  isTimeInTriggerWindow,
  isWeekendRoutineDate,
  selectPendingGreetingNote,
  shiftYmd,
  toRoutineOffsetMinutes
} from '../js/utils/daily-logic.js';

test('default routine schedules match 小狗 (09:00/23:15) and 小猪 (10:00/00:00, no checkin summary)', () => {
  const state = createDefaultState();
  assert.equal(state.routine.schedules.beijing.morningTime, '09:00');
  assert.equal(state.routine.schedules.beijing.nightTime, '23:15');
  assert.equal(state.routine.schedules.beijing.includeCheckinSummary, true);

  assert.equal(state.routine.schedules.lyg.morningTime, '10:00');
  assert.equal(state.routine.schedules.lyg.nightTime, '00:00');
  assert.equal(state.routine.schedules.lyg.includeCheckinSummary, false);

  assert.equal(state.routine.tasks.beijing.length, 5);
  assert.equal(state.routine.tasks.lyg.length, 5);

  // normalizeState always enforces includeCheckinSummary=false for 小猪
  const forced = normalizeState({
    routine: {
      schedules: {
        lyg: { includeCheckinSummary: true, morningTime: '10:15', nightTime: '00:00' }
      }
    }
  });
  assert.equal(forced.routine.schedules.lyg.includeCheckinSummary, false);
  assert.equal(forced.routine.schedules.lyg.morningTime, '10:15');
});

test('04:00 Beijing cutoff maps 00:00..03:59 to previous routine day cleanly', () => {
  // Sunday 2026-12-13 23:15 Beijing -> routineDate 2026-12-13 (weekend)
  const sunNight = new Date('2026-12-13T23:15:00+08:00');
  assert.equal(getRoutineDateStr(sunNight), '2026-12-13');
  assert.equal(isWeekendRoutineDate(getRoutineDateStr(sunNight)), true);

  // Monday 2026-12-14 00:00 Beijing -> still Sunday night's routineDate 2026-12-13!
  const monMidnight = new Date('2026-12-14T00:00:00+08:00');
  assert.equal(getRoutineDateStr(monMidnight), '2026-12-13');
  assert.equal(isWeekendRoutineDate(getRoutineDateStr(monMidnight)), true);

  // 03:59 still belongs to previous day; 04:00 flips to Monday 2026-12-14 (weekday)
  assert.equal(getRoutineDateStr(new Date('2026-12-14T03:59:00+08:00')), '2026-12-13');
  assert.equal(getRoutineDateStr(new Date('2026-12-14T04:00:00+08:00')), '2026-12-14');
  assert.equal(isWeekendRoutineDate('2026-12-14'), false);
});

test('isTimeInTriggerWindow matches 09:00, 10:00, 23:15, 00:00 and midnight wrap accurately', () => {
  // 09:00 window [09:00, 09:10)
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T08:55:00+08:00'), '09:00', 10), false);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T09:00:00+08:00'), '09:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T09:05:00+08:00'), '09:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T09:10:00+08:00'), '09:00', 10), false);

  // 10:00 window
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T10:00:00+08:00'), '10:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T10:09:00+08:00'), '10:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T10:10:00+08:00'), '10:00', 10), false);

  // 23:15 window
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T23:10:00+08:00'), '23:15', 10), false);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T23:15:00+08:00'), '23:15', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T23:20:00+08:00'), '23:15', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T23:25:00+08:00'), '23:15', 10), false);

  // 00:00 window (does NOT fire at 23:55; fires at 00:00 and 00:05; stops at 00:10)
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-14T23:55:00+08:00'), '00:00', 10), false);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-15T00:00:00+08:00'), '00:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-15T00:05:00+08:00'), '00:00', 10), true);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-15T00:10:00+08:00'), '00:00', 10), false);

  // Cross-midnight wrap: target 23:55 still matches 00:00 (diff = 5 mins)
  assert.equal(toRoutineOffsetMinutes('23:55'), 1435);
  assert.equal(toRoutineOffsetMinutes('00:00'), 1440);
  assert.equal(isTimeInTriggerWindow(new Date('2026-12-15T00:00:00+08:00'), '23:55', 10), true);
});

test('小猪 (lyg) pushes always carry ritual signature, never mention check-ins, and stay strictly leisure on weekends', () => {
  const workTerms = ['开工', '搬砖', '课题', '实验室', '收工'];
  const startDate = '2026-12-14'; // Monday

  for (let offset = 0; offset < 14; offset += 1) {
    const ymd = shiftYmd(startDate, offset);
    const weekend = isWeekendRoutineDate(ymd);

    for (const slot of ['morning', 'night']) {
      // Even if includeCheckinSummary is erroneously passed true, 小猪 must NEVER get check-in stats
      const msg = buildDailyPushMessage({
        partnerId: 'lyg',
        slot,
        routineDateStr: ymd,
        includeWeather: slot === 'morning',
        weather: { temp: 4, weatherCode: 2, windSpeed: 15, label: '多云' },
        checkinSummary: { completed: 3, total: 5 },
        includeCheckinSummary: true
      });

      assert.ok(msg.title.includes('小狗'), `Expected ritual signature in title on ${ymd} ${slot}: ${msg.title}`);
      assert.ok(msg.title.includes('第 ') && msg.title.includes(' 天'), `Expected days count in title: ${msg.title}`);
      assert.equal(msg.body.includes('打卡'), false, `小猪 body must never mention 打卡: ${msg.body}`);
      assert.equal(msg.body.includes('自律'), false, `小猪 body must never mention 自律: ${msg.body}`);

      if (weekend) {
        for (const term of workTerms) {
          assert.equal(
            msg.title.includes(term) || msg.body.includes(term),
            false,
            `Weekend message for 小猪 on ${ymd} ${slot} must not include "${term}": ${msg.title} / ${msg.body}`
          );
        }
      }
    }
  }
});

test('小狗 (beijing) pushes stay concise without ritual prefix, support checkin summary, and use leisure tone on weekends', () => {
  const workTerms = ['实验室', '开工', '搬砖', '收工'];
  const weekdayMon = '2026-12-14';
  const weekendSat = '2026-12-19';

  const bjMorningWeekday = buildDailyPushMessage({
    partnerId: 'beijing',
    slot: 'morning',
    routineDateStr: weekdayMon,
    includeCheckinSummary: true
  });
  assert.equal(bjMorningWeekday.title.includes('小猪给你发来的'), false);
  assert.equal(bjMorningWeekday.title.includes('第 '), false);
  assert.ok(bjMorningWeekday.body.includes('今日打卡已开启'));

  const bjNightWeekday = buildDailyPushMessage({
    partnerId: 'beijing',
    slot: 'night',
    routineDateStr: weekdayMon,
    checkinSummary: { completed: 4, total: 5 },
    includeCheckinSummary: true,
    nightSilent: true
  });
  assert.ok(bjNightWeekday.body.includes('4/5 项打卡'));
  assert.equal(bjNightWeekday.level, 'passive');
  assert.equal(bjNightWeekday.sound, 'silence');

  for (let offset = 0; offset < 2; offset += 1) {
    const ymd = shiftYmd(weekendSat, offset);
    for (const slot of ['morning', 'night']) {
      const msg = buildDailyPushMessage({
        partnerId: 'beijing',
        slot,
        routineDateStr: ymd,
        includeCheckinSummary: false
      });
      for (const term of workTerms) {
        assert.equal(
          msg.title.includes(term) || msg.body.includes(term),
          false,
          `Weekend message for 小狗 on ${ymd} ${slot} must not include "${term}": ${msg.body}`
        );
      }
    }
  }
});

test('selectPendingGreetingNote prioritizes exact targetDate over FIFO queue and ignores sent notes', () => {
  const notes = [
    { id: 'n_sent', toPartner: 'lyg', slot: 'morning', content: '已发过', targetDate: null, sentAt: '2026-12-10T02:00:00Z', createdAt: '2026-12-09T00:00:00Z' },
    { id: 'n_q2', toPartner: 'lyg', slot: 'morning', content: '排队第二条', targetDate: null, sentAt: null, createdAt: '2026-12-12T00:00:00Z' },
    { id: 'n_q1', toPartner: 'lyg', slot: 'morning', content: '排队第一条', targetDate: null, sentAt: null, createdAt: '2026-12-11T00:00:00Z' },
    { id: 'n_exact', toPartner: 'lyg', slot: 'morning', content: '圣诞节专属早安', targetDate: '2026-12-25', sentAt: null, createdAt: '2026-12-13T00:00:00Z' }
  ];

  const dec25 = selectPendingGreetingNote(notes, 'lyg', 'morning', '2026-12-25');
  assert.equal(dec25?.id, 'n_exact');

  const dec15 = selectPendingGreetingNote(notes, 'lyg', 'morning', '2026-12-15');
  assert.equal(dec15?.id, 'n_q1');

  // Custom note for 小猪 still preserves ritual title
  const msg = buildDailyPushMessage({
    partnerId: 'lyg',
    slot: 'morning',
    routineDateStr: '2026-12-25',
    customNote: dec25,
    includeWeather: false
  });
  assert.ok(msg.title.includes('小狗'));
  assert.equal(msg.body, '圣诞节专属早安');
  assert.equal(msg.usedCustomNoteId, 'n_exact');
});

test('pause mode, weather tip, time slot options, checkin streak and cloud sync fingerprint work accurately', () => {
  assert.equal(isPausedOnDate('2026-12-27', '2026-12-25'), true);
  assert.equal(isPausedOnDate('2026-12-27', '2026-12-27'), true);
  assert.equal(isPausedOnDate('2026-12-27', '2026-12-28'), false);
  assert.equal(isPausedOnDate(null, '2026-12-25'), false);

  assert.ok(formatWeatherSentence('lyg', { temp: 3, weatherCode: 2, windSpeed: 10, label: '多云' }).includes('海风冷'));
  assert.ok(formatWeatherSentence('beijing', { temp: 12, weatherCode: 61, windSpeed: 8, label: '降雨' }).includes('带伞'));

  const morningOpts = generateTimeSlotOptions('morning');
  const nightOpts = generateTimeSlotOptions('night');
  assert.ok(morningOpts.includes('09:00') && morningOpts.includes('10:00'));
  assert.ok(nightOpts.includes('23:15') && nightOpts.includes('00:00'));

  // Streak calculation keeps streak alive before today's first check-in
  const state = createDefaultState();
  const tasks = state.routine.tasks.beijing;
  const logs = {
    '2026-12-11:beijing': { routineDate: '2026-12-11', partnerId: 'beijing', completedMap: { rt_bj_breakfast: '09:05' } },
    '2026-12-12:beijing': { routineDate: '2026-12-12', partnerId: 'beijing', completedMap: { rt_bj_breakfast: '09:10', rt_bj_water: '11:00' } }
  };
  const beforeCheckin = computeCheckinStats(tasks, logs, 'beijing', '2026-12-13');
  assert.equal(beforeCheckin.completed, 0);
  assert.equal(beforeCheckin.streak, 2);
  assert.equal(beforeCheckin.recent7.length, 7);

  logs['2026-12-13:beijing'] = { routineDate: '2026-12-13', partnerId: 'beijing', completedMap: { rt_bj_breakfast: '09:02' } };
  const afterCheckin = computeCheckinStats(tasks, logs, 'beijing', '2026-12-13');
  assert.equal(afterCheckin.completed, 1);
  assert.equal(afterCheckin.streak, 3);

  // Cloud sync fingerprint & draft update detect routine changes
  const s1 = createDefaultState();
  const s2 = createDefaultState();
  assert.equal(computeCloudSyncFingerprint(s1), computeCloudSyncFingerprint(s2));
  applyCloudSyncDraft(s2, {
    routine: {
      schedules: {
        ...DEFAULT_ROUTINE_SCHEDULES,
        beijing: { ...DEFAULT_ROUTINE_SCHEDULES.beijing, morningTime: '08:45' }
      },
      incomingPendingCount: 2
    }
  });
  assert.notEqual(computeCloudSyncFingerprint(s1), computeCloudSyncFingerprint(s2));
  assert.equal(s2.routine.schedules.beijing.morningTime, '08:45');
  assert.equal(s2.routine.incomingPendingCount, 2);
});
