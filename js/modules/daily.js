import { escapeHtml, showToast } from './ui.js';
import { getPartnerMeta } from '../utils/stage3-logic.js';
import {
  TASK_ICON_CHOICES,
  buildDailyPushMessage,
  computeCheckinStats,
  generateTimeSlotOptions,
  getBeijingParts,
  getLogForPartnerDate,
  getRoutineDateStr,
  isPausedOnDate,
  isWeekendRoutineDate,
  shiftYmd
} from '../utils/daily-logic.js';

function formatNoteDateShort(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function populateTimeSelect(selectEl, slot) {
  if (!selectEl || selectEl.dataset.populated === '1') return;
  selectEl.dataset.populated = '1';
  const opts = generateTimeSlotOptions(slot);
  selectEl.innerHTML = opts
    .map((hhmm) => {
      const tag = slot === 'night' && hhmm.startsWith('0') ? `${hhmm}（次日凌晨）` : hhmm;
      return `<option value="${hhmm}">${tag}</option>`;
    })
    .join('');
}

export function initDailyModule(store, cloud, { requireIdentity, onOpenClaimModal } = {}) {
  // Hero quick summary strip
  const heroQuickSummary = document.getElementById('heroDailyQuickSummary');

  // Section 08 main containers
  const scheduleSummaryBar = document.getElementById('dailyScheduleSummaryBar');
  const checkinGrid = document.getElementById('dailyCheckinGrid');
  const notesJarContainer = document.getElementById('dailyNotesJarContainer');
  const openScheduleBtn = document.getElementById('openDailyScheduleBtn');
  const openNoteBtn = document.getElementById('openDailyNoteBtn');

  // Schedule Settings Modal
  const scheduleModal = document.getElementById('dailyScheduleModal');
  const schedTabBj = document.getElementById('schedTabBeijing');
  const schedTabLyg = document.getElementById('schedTabLyg');
  const schedMorningEnabled = document.getElementById('schedMorningEnabled');
  const schedMorningTime = document.getElementById('schedMorningTime');
  const schedNightEnabled = document.getElementById('schedNightEnabled');
  const schedNightTime = document.getElementById('schedNightTime');
  const schedIncludeWeather = document.getElementById('schedIncludeWeather');
  const schedIncludeCheckinWrap = document.getElementById('schedIncludeCheckinWrap');
  const schedIncludeCheckin = document.getElementById('schedIncludeCheckin');
  const schedLygNotice = document.getElementById('schedLygNotice');
  const schedNightSilent = document.getElementById('schedNightSilent');
  const schedPauseUntil = document.getElementById('schedPauseUntil');
  const schedApplyPauseBoth = document.getElementById('schedApplyPauseBoth');
  const schedClearPauseBtn = document.getElementById('schedClearPauseBtn');
  const schedPreviewBox = document.getElementById('schedPreviewBox');
  const schedTestMorningBtn = document.getElementById('schedTestMorningBtn');
  const schedTestNightBtn = document.getElementById('schedTestNightBtn');
  const saveScheduleBtn = document.getElementById('saveDailyScheduleBtn');

  // Manage Tasks Modal
  const tasksModal = document.getElementById('dailyTasksModal');
  const tasksModalList = document.getElementById('dailyTasksModalList');
  const taskIconPicker = document.getElementById('dailyTaskIconPicker');
  const taskTitleInput = document.getElementById('dailyTaskTitleInput');
  const addTaskBtn = document.getElementById('addDailyTaskBtn');

  // Greeting Note Modal
  const noteModal = document.getElementById('dailyNoteModal');
  const noteRecipientLabel = document.getElementById('dailyNoteRecipientLabel');
  const noteSlotMorningBtn = document.getElementById('dailyNoteSlotMorning');
  const noteSlotNightBtn = document.getElementById('dailyNoteSlotNight');
  const noteTargetDateInput = document.getElementById('dailyNoteTargetDate');
  const noteContentInput = document.getElementById('dailyNoteContentInput');
  const saveNoteBtn = document.getElementById('saveDailyNoteBtn');

  let editingSchedulePartner = 'beijing';
  let selectedTaskIcon = TASK_ICON_CHOICES[0];
  let selectedNoteSlot = 'morning';

  populateTimeSelect(schedMorningTime, 'morning');
  populateTimeSelect(schedNightTime, 'night');

  const getRoutineState = () => store.getState().routine;

  const renderSchedulePreview = () => {
    if (!schedPreviewBox) return;
    const routineDateStr = getRoutineDateStr(new Date());
    const includeWeather = Boolean(schedIncludeWeather?.checked);
    const includeCheckin = editingSchedulePartner === 'beijing' && Boolean(schedIncludeCheckin?.checked);
    const nightSilent = Boolean(schedNightSilent?.checked);

    // Pick both a weekday sample and a weekend sample date near today so the user sees both modes
    const isTodayWeekend = isWeekendRoutineDate(routineDateStr);
    const sampleDate = routineDateStr;
    const altDate = isTodayWeekend ? shiftYmd(routineDateStr, 2) : shiftYmd(routineDateStr, 6 - (new Date(`${routineDateStr}T00:00:00Z`).getUTCDay() || 7));

    const sampleWeather =
      editingSchedulePartner === 'lyg'
        ? { temp: 8, weatherCode: 2, windSpeed: 14, label: '多云' }
        : { temp: 2, weatherCode: 0, windSpeed: 10, label: '晴' };

    const morningMsg = buildDailyPushMessage({
      partnerId: editingSchedulePartner,
      slot: 'morning',
      routineDateStr: sampleDate,
      weather: includeWeather ? sampleWeather : null,
      includeWeather,
      includeCheckinSummary: includeCheckin,
      nightSilent
    });
    const nightMsg = buildDailyPushMessage({
      partnerId: editingSchedulePartner,
      slot: 'night',
      routineDateStr: sampleDate,
      checkinSummary: editingSchedulePartner === 'beijing' ? { completed: 4, total: 5 } : null,
      includeCheckinSummary: includeCheckin,
      nightSilent
    });
    const altMorning = buildDailyPushMessage({
      partnerId: editingSchedulePartner,
      slot: 'morning',
      routineDateStr: altDate,
      weather: null,
      includeWeather: false,
      includeCheckinSummary: false
    });

    const todayTag = isTodayWeekend ? '周末休闲模式' : '工作日模式';
    const altTag = isTodayWeekend ? '工作日对比' : '周末休闲对比';

    schedPreviewBox.innerHTML = `
      <div class="space-y-2.5">
        <div class="flex items-center justify-between text-[10px] font-mono text-[var(--text-muted)]">
          <span>实时推送预览 · 今日（${todayTag}）</span>
          <span class="text-[var(--accent-gold)]">${escapeHtml(schedMorningTime?.value || '')} / ${escapeHtml(schedNightTime?.value || '')}</span>
        </div>
        <div class="p-3 rounded-xl bg-black/25 border border-[var(--border-subtle)] space-y-1">
          <div class="text-[11px] font-bold text-[var(--text-primary)]">🌅 ${escapeHtml(morningMsg.title)}</div>
          <p class="text-[11px] text-[var(--text-secondary)] leading-relaxed">${escapeHtml(morningMsg.body)}</p>
        </div>
        <div class="p-3 rounded-xl bg-black/25 border border-[var(--border-subtle)] space-y-1">
          <div class="text-[11px] font-bold text-[var(--text-primary)]">🌙 ${escapeHtml(nightMsg.title)}</div>
          <p class="text-[11px] text-[var(--text-secondary)] leading-relaxed">${escapeHtml(nightMsg.body)}</p>
        </div>
        <div class="p-2.5 rounded-xl bg-white/[0.03] border border-dashed border-[var(--border-subtle)] space-y-0.5">
          <div class="text-[10px] font-mono text-[var(--text-muted)]">${altTag}早安示例 · ${escapeHtml(altMorning.title)}</div>
          <p class="text-[11px] text-[var(--text-secondary)] leading-relaxed">${escapeHtml(altMorning.body)}</p>
        </div>
      </div>
    `;
  };

  const syncScheduleFormToPartner = (partnerId) => {
    editingSchedulePartner = partnerId === 'lyg' ? 'lyg' : 'beijing';
    const sched = getRoutineState().schedules[editingSchedulePartner];

    if (schedTabBj && schedTabLyg) {
      const bjActive = editingSchedulePartner === 'beijing';
      schedTabBj.className = bjActive
        ? 'flex-1 py-2 rounded-xl text-xs font-mono bg-[var(--accent-gold)] text-black font-bold transition'
        : 'flex-1 py-2 rounded-xl text-xs font-mono bg-white/5 text-[var(--text-secondary)] hover:bg-white/10 transition';
      schedTabLyg.className = !bjActive
        ? 'flex-1 py-2 rounded-xl text-xs font-mono bg-[var(--accent-gold)] text-black font-bold transition'
        : 'flex-1 py-2 rounded-xl text-xs font-mono bg-white/5 text-[var(--text-secondary)] hover:bg-white/10 transition';
    }

    if (schedMorningEnabled) schedMorningEnabled.checked = Boolean(sched.morningEnabled);
    if (schedMorningTime) schedMorningTime.value = sched.morningTime || (editingSchedulePartner === 'lyg' ? '10:00' : '09:00');
    if (schedNightEnabled) schedNightEnabled.checked = Boolean(sched.nightEnabled);
    if (schedNightTime) schedNightTime.value = sched.nightTime || (editingSchedulePartner === 'lyg' ? '00:00' : '23:15');
    if (schedIncludeWeather) schedIncludeWeather.checked = Boolean(sched.includeWeather);
    if (schedNightSilent) schedNightSilent.checked = Boolean(sched.nightSilent);
    if (schedPauseUntil) schedPauseUntil.value = sched.pauseUntil || '';

    const isLyg = editingSchedulePartner === 'lyg';
    schedIncludeCheckinWrap?.classList.toggle('hidden', isLyg);
    schedLygNotice?.classList.toggle('hidden', !isLyg);
    if (schedIncludeCheckin) {
      schedIncludeCheckin.checked = !isLyg && Boolean(sched.includeCheckinSummary);
    }

    renderSchedulePreview();
  };

  const openScheduleModal = (initialPartner = null) => {
    requireIdentity?.((myPartner) => {
      syncScheduleFormToPartner(initialPartner || myPartner || 'beijing');
      if (schedApplyPauseBoth) schedApplyPauseBoth.checked = true;
      scheduleModal?.classList.remove('hidden');
    });
  };

  const closeScheduleModal = () => {
    scheduleModal?.classList.add('hidden');
  };

  const renderTaskIconPicker = () => {
    if (!taskIconPicker) return;
    taskIconPicker.innerHTML = TASK_ICON_CHOICES.map((icon) => {
      const active = icon === selectedTaskIcon;
      return `
        <button type="button" data-pick-task-icon="${escapeHtml(icon)}" class="w-9 h-9 rounded-xl border text-base flex items-center justify-center transition ${
          active
            ? 'border-[var(--accent-gold)] bg-amber-500/20'
            : 'border-[var(--border-subtle)] bg-white/5 hover:border-[var(--border-color)]'
        }">${icon}</button>
      `;
    }).join('');
  };

  const renderManageTasksList = (partnerId) => {
    if (!tasksModalList) return;
    const tasks = (getRoutineState().tasks[partnerId] || []).filter((t) => t.active !== false);
    if (!tasks.length) {
      tasksModalList.innerHTML = '<p class="text-xs text-[var(--text-muted)] text-center py-3">还没有打卡项，在下方添加一条吧~</p>';
      return;
    }
    tasksModalList.innerHTML = tasks
      .map(
        (t) => `
        <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white/5 border border-[var(--border-subtle)]">
          <div class="flex items-center gap-2 min-w-0">
            <span>${escapeHtml(t.icon)}</span>
            <span class="text-xs text-[var(--text-primary)] truncate">${escapeHtml(t.title)}</span>
          </div>
          <button type="button" data-delete-routine-task="${escapeHtml(t.id)}" class="text-xs font-mono text-[var(--text-muted)] hover:text-rose-400 px-2 py-1 transition" title="删除这项">✕</button>
        </div>
      `
      )
      .join('');
  };

  const openTasksModal = () => {
    requireIdentity?.((myPartner) => {
      selectedTaskIcon = TASK_ICON_CHOICES[0];
      renderTaskIconPicker();
      renderManageTasksList(myPartner);
      if (taskTitleInput) taskTitleInput.value = '';
      tasksModal?.classList.remove('hidden');
    });
  };

  const closeTasksModal = () => {
    tasksModal?.classList.add('hidden');
  };

  const syncNoteSlotButtons = () => {
    if (!noteSlotMorningBtn || !noteSlotNightBtn) return;
    const isMorning = selectedNoteSlot === 'morning';
    noteSlotMorningBtn.className = isMorning
      ? 'flex-1 py-2 rounded-xl text-xs font-mono bg-[var(--accent-gold)] text-black font-bold transition'
      : 'flex-1 py-2 rounded-xl text-xs font-mono bg-white/5 text-[var(--text-secondary)] hover:bg-white/10 transition';
    noteSlotNightBtn.className = !isMorning
      ? 'flex-1 py-2 rounded-xl text-xs font-mono bg-[var(--accent-gold)] text-black font-bold transition'
      : 'flex-1 py-2 rounded-xl text-xs font-mono bg-white/5 text-[var(--text-secondary)] hover:bg-white/10 transition';
  };

  const openNoteModal = () => {
    requireIdentity?.((myPartner) => {
      const other = getPartnerMeta(myPartner === 'beijing' ? 'lyg' : 'beijing');
      if (noteRecipientLabel) {
        noteRecipientLabel.textContent = `写给 ${other.emoji} ${other.name}（${other.nickname}）`;
      }
      selectedNoteSlot = 'morning';
      syncNoteSlotButtons();
      if (noteTargetDateInput) noteTargetDateInput.value = '';
      if (noteContentInput) {
        noteContentInput.value = '';
        noteContentInput.placeholder =
          myPartner === 'beijing'
            ? '写一句想让小猪在早上 10 点或零点收到的真心话...'
            : '写一句想让小狗在早上 9 点或 11 点 15 收到的话...';
      }
      noteModal?.classList.remove('hidden');
      window.setTimeout(() => noteContentInput?.focus(), 60);
    });
  };

  const closeNoteModal = () => {
    noteModal?.classList.add('hidden');
  };

  const renderPartnerCheckinCard = (partnerId, myPartner, routineDateStr) => {
    const routine = getRoutineState();
    const meta = getPartnerMeta(partnerId);
    const tasks = (routine.tasks[partnerId] || []).filter((t) => t.active !== false);
    const log = getLogForPartnerDate(routine.logs, routineDateStr, partnerId);
    const stats = computeCheckinStats(tasks, routine.logs, partnerId, routineDateStr);
    const sched = routine.schedules[partnerId];
    const isMine = myPartner === partnerId;
    const pct = Math.round(stats.ratio * 100);

    const taskItemsHtml = tasks.length
      ? tasks
          .map((t) => {
            const doneVal = log.completedMap[t.id];
            const isDone = Boolean(doneVal);
            const doneTime = typeof doneVal === 'string' && /^\d{2}:\d{2}/.test(doneVal) ? doneVal : '';
            if (isMine) {
              return `
                <button type="button" data-toggle-checkin="${escapeHtml(t.id)}" class="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border text-left transition active:scale-[0.99] ${
                  isDone
                    ? 'border-[var(--accent-gold)] bg-amber-500/12 text-[var(--text-primary)]'
                    : 'border-[var(--border-subtle)] bg-white/[0.03] hover:border-[var(--border-color)] text-[var(--text-secondary)]'
                }">
                  <div class="flex items-center gap-2.5 min-w-0">
                    <span class="w-5 h-5 rounded-md border flex items-center justify-center text-[11px] shrink-0 transition ${
                      isDone
                        ? 'border-[var(--accent-gold)] bg-[var(--accent-gold)] text-black font-bold'
                        : 'border-[var(--border-color)] text-transparent'
                    }">✓</span>
                    <span class="text-sm shrink-0">${escapeHtml(t.icon)}</span>
                    <span class="text-xs sm:text-sm font-sans truncate ${isDone ? 'line-through opacity-80' : ''}">${escapeHtml(t.title)}</span>
                  </div>
                  ${doneTime ? `<span class="text-[10px] font-mono text-[var(--accent-gold)] shrink-0">${escapeHtml(doneTime)}</span>` : ''}
                </button>
              `;
            }
            return `
              <div class="w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl border ${
                isDone
                  ? 'border-amber-500/30 bg-amber-500/[0.07] text-[var(--text-primary)]'
                  : 'border-[var(--border-subtle)] bg-white/[0.02] text-[var(--text-muted)]'
              }">
                <div class="flex items-center gap-2.5 min-w-0">
                  <span class="w-5 h-5 rounded-md border flex items-center justify-center text-[11px] shrink-0 ${
                    isDone ? 'border-[var(--accent-gold)] bg-amber-500/20 text-[var(--accent-gold)]' : 'border-[var(--border-subtle)] text-transparent'
                  }">✓</span>
                  <span class="text-sm shrink-0">${escapeHtml(t.icon)}</span>
                  <span class="text-xs sm:text-sm font-sans truncate ${isDone ? '' : 'opacity-75'}">${escapeHtml(t.title)}</span>
                </div>
                ${doneTime ? `<span class="text-[10px] font-mono text-[var(--text-muted)] shrink-0">${escapeHtml(doneTime)}</span>` : ''}
              </div>
            `;
          })
          .join('')
      : '<p class="text-xs text-[var(--text-muted)] py-3 text-center">暂无打卡项</p>';

    const recentDotsHtml = stats.recent7
      .map((d) => {
        const dotClass =
          d.total > 0 && d.completed >= d.total
            ? 'bg-[var(--accent-gold)] border-[var(--accent-gold)]'
            : d.completed > 0
              ? 'bg-amber-500/45 border-amber-400/60'
              : 'bg-white/5 border-[var(--border-subtle)]';
        return `
          <div class="flex flex-col items-center gap-1" title="${escapeHtml(d.date)} · ${d.completed}/${d.total}">
            <span class="w-3 h-3 rounded-full border ${dotClass}"></span>
            <span class="text-[9px] font-mono text-[var(--text-muted)]">${escapeHtml(d.shortLabel.slice(3))}</span>
          </div>
        `;
      })
      .join('');

    const focusBlock = isMine
      ? `
        <form data-focus-form="${partnerId}" class="flex items-center gap-2">
          <input type="text" data-focus-input="${partnerId}" maxlength="60" value="${escapeHtml(log.dailyFocus)}" placeholder="写一句今天的重点小目标..." class="app-input flex-grow rounded-xl px-3 py-2 text-xs min-w-0" style="min-height:36px;">
          <button type="submit" class="px-3 py-1.5 rounded-xl text-[11px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/10 transition shrink-0">保存</button>
        </form>
      `
      : log.dailyFocus
        ? `<div class="px-3 py-2 rounded-xl bg-white/[0.03] border border-[var(--border-subtle)] text-xs text-[var(--text-secondary)]">🎯 今日目标：${escapeHtml(log.dailyFocus)}</div>`
        : `<div class="px-3 py-2 rounded-xl bg-white/[0.02] border border-dashed border-[var(--border-subtle)] text-[11px] text-[var(--text-muted)]">🎯 ${escapeHtml(meta.nickname)}今天还没写小目标</div>`;

    return `
      <div class="glass-card rounded-3xl p-5 sm:p-6 flex flex-col justify-between space-y-4 ${isMine ? 'border-[var(--border-color)]' : ''}">
        <div class="space-y-4">
          <div class="flex items-start justify-between gap-2">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="w-10 h-10 rounded-2xl border border-[var(--border-color)] bg-amber-500/10 flex items-center justify-center text-xl shrink-0">${meta.emoji}</span>
              <div class="min-w-0">
                <div class="flex items-center gap-2 flex-wrap">
                  <h3 class="font-serif text-base font-bold text-[var(--text-primary)]">${escapeHtml(meta.name)}（${escapeHtml(meta.nickname)}）</h3>
                  ${isMine ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-[var(--accent-gold)] text-black font-bold">我</span>' : ''}
                </div>
                <div class="text-[10px] font-mono text-[var(--text-muted)] mt-0.5">
                  ⏰ ${sched.morningEnabled ? escapeHtml(sched.morningTime) : '关'} 早安 · ${sched.nightEnabled ? escapeHtml(sched.nightTime) : '关'} 晚安
                </div>
              </div>
            </div>
            <div class="text-right shrink-0">
              <div class="font-mono text-sm font-bold text-[var(--accent-gold)]">${stats.completed} / ${stats.total}</div>
              <div class="text-[10px] font-mono text-[var(--text-muted)]">🔥 连续 ${stats.streak} 天</div>
            </div>
          </div>

          <div class="w-full h-1.5 bg-white/5 rounded-full overflow-hidden border border-[var(--border-subtle)]">
            <div class="h-full bg-gradient-to-r from-amber-500/70 to-[var(--accent-gold)] transition-all duration-500" style="width:${pct}%"></div>
          </div>

          ${focusBlock}

          <div class="space-y-2">
            ${taskItemsHtml}
          </div>
        </div>

        <div class="pt-3 border-t border-[var(--border-subtle)] flex items-center justify-between gap-3">
          <div class="flex items-center gap-2">
            <span class="text-[10px] font-mono text-[var(--text-muted)] shrink-0">近7天</span>
            <div class="flex items-center gap-1.5">${recentDotsHtml}</div>
          </div>
          ${
            isMine
              ? `<button type="button" data-open-manage-tasks="1" class="text-[11px] font-mono text-[var(--accent-gold)] hover:underline shrink-0">+ 管理打卡项</button>`
              : !myPartner
                ? `<button type="button" data-daily-unlock="1" class="text-[11px] font-mono text-[var(--accent-gold)] hover:underline shrink-0">认领后打卡</button>`
                : `<button type="button" data-open-partner-schedule="${partnerId}" class="text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--accent-gold)] transition shrink-0">调提醒</button>`
          }
        </div>
      </div>
    `;
  };

  const renderNotesJar = (myPartner) => {
    if (!notesJarContainer) return;
    const routine = getRoutineState();
    const myNotes = Array.isArray(routine.myNotes) ? routine.myNotes : [];
    const incomingCount = Number(routine.incomingPendingCount || 0);
    const otherMeta = myPartner ? getPartnerMeta(myPartner === 'beijing' ? 'lyg' : 'beijing') : null;

    const pendingList = myNotes.filter((n) => !n.sentAt);
    const sentList = myNotes.filter((n) => Boolean(n.sentAt)).slice(0, 5);

    const rowsHtml = pendingList.length || sentList.length
      ? [...pendingList, ...sentList]
          .map((n) => {
            const slotLabel = n.slot === 'night' ? '🌙 晚安' : '🌅 早安';
            const statusHtml = n.sentAt
              ? `<span class="text-[10px] font-mono text-emerald-300/80">✓ ${formatNoteDateShort(n.sentAt)} 已送达</span>`
              : `<div class="flex items-center gap-2">
                   <span class="text-[10px] font-mono text-[var(--accent-gold)]">${n.targetDate ? `📅 ${escapeHtml(n.targetDate)} 定点发` : '排队待送达'}</span>
                   <button type="button" data-delete-greeting-note="${escapeHtml(n.id)}" class="text-[10px] font-mono text-[var(--text-muted)] hover:text-rose-400 transition">撤回</button>
                 </div>`;
            return `
              <div class="p-3 rounded-xl bg-white/[0.03] border border-[var(--border-subtle)] flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div class="min-w-0 space-y-1">
                  <div class="flex items-center gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                    <span class="px-1.5 py-0.5 rounded bg-white/5 border border-[var(--border-subtle)] text-[var(--text-secondary)]">${slotLabel}</span>
                    <span>→ ${otherMeta ? `${otherMeta.emoji} ${escapeHtml(otherMeta.nickname)}` : 'TA'}</span>
                  </div>
                  <p class="text-xs text-[var(--text-primary)] leading-relaxed break-words">${escapeHtml(n.content)}</p>
                </div>
                <div class="shrink-0">${statusHtml}</div>
              </div>
            `;
          })
          .join('')
      : `<p class="text-xs text-[var(--text-muted)] text-center py-3">还没往纸条罐里塞话呢——提前写几句想对${otherMeta ? escapeHtml(otherMeta.nickname) : '对方'}说的真心话，到点会优先替换内置句子发给 TA 💌</p>`;

    notesJarContainer.innerHTML = `
      <div class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="space-y-0.5">
            <div class="flex items-center gap-2 flex-wrap">
              <h3 class="font-serif text-base font-bold text-[var(--text-primary)]">💌 早晚安专属纸条罐</h3>
              ${
                incomingCount > 0
                  ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 border border-[var(--border-color)] text-[var(--accent-gold)]">🎁 对方为你悄悄存了 ${incomingCount} 条待送达</span>`
                  : ''
              }
            </div>
            <p class="text-[11px] text-[var(--text-muted)]">定时到点时优先发出你亲手写的句子；对方写给你的纸条送达前会严格保密。</p>
          </div>
          <button type="button" data-open-note-inline="1" class="touch-target px-3.5 py-1.5 rounded-full text-xs font-mono border border-[var(--border-color)] bg-amber-500/10 hover:bg-amber-500/20 text-[var(--accent-gold)] transition">
            + 投递一句真心话
          </button>
        </div>
        <div class="space-y-2">
          ${rowsHtml}
        </div>
      </div>
    `;
  };

  const render = () => {
    const privateUnlocked = cloud.isPrivateUnlocked();
    const myPartner = cloud.getIdentity()?.partner || null;
    const routine = getRoutineState();
    const routineDateStr = getRoutineDateStr(new Date());
    const weekend = isWeekendRoutineDate(routineDateStr);
    const bjSched = routine.schedules.beijing;
    const lygSched = routine.schedules.lyg;

    const bjStats = computeCheckinStats(routine.tasks.beijing, routine.logs, 'beijing', routineDateStr);
    const lygStats = computeCheckinStats(routine.tasks.lyg, routine.logs, 'lyg', routineDateStr);

    // 1. Hero compact quick-jump bar
    if (heroQuickSummary) {
      if (!privateUnlocked) {
        heroQuickSummary.innerHTML = `
          <div class="flex items-center justify-between gap-2 text-xs font-mono">
            <span class="text-[var(--text-secondary)]">⏰ 双城日课 · 早晚安定时与实用自律</span>
            <a href="#daily" class="text-[var(--accent-gold)] hover:underline shrink-0">查看 09. 日课 →</a>
          </div>
        `;
      } else {
        const pausedBoth = isPausedOnDate(bjSched.pauseUntil, routineDateStr) && isPausedOnDate(lygSched.pauseUntil, routineDateStr);
        heroQuickSummary.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
            <div class="flex items-center flex-wrap gap-2">
              <span class="text-[var(--text-primary)] font-sans font-medium">⏰ 今日日课</span>
              <span class="px-2 py-0.5 rounded-full bg-white/5 border border-[var(--border-subtle)] text-[11px]">🐶 ${bjStats.completed}/${bjStats.total}</span>
              <span class="px-2 py-0.5 rounded-full bg-white/5 border border-[var(--border-subtle)] text-[11px]">🐷 ${lygStats.completed}/${lygStats.total}</span>
              ${
                pausedBoth
                  ? '<span class="px-2 py-0.5 rounded-full bg-amber-500/15 text-[var(--accent-gold)] text-[10px]">🫂 见面暂停中</span>'
                  : `<span class="hidden sm:inline text-[10px] text-[var(--text-muted)]">${weekend ? '周末休闲口吻' : '工作日口吻'}</span>`
              }
            </div>
            <a href="#daily" class="text-[var(--accent-gold)] hover:underline shrink-0">去打卡 / 调时间 →</a>
          </div>
        `;
      }
    }

    // 2. Schedule summary bar
    if (scheduleSummaryBar) {
      const bjPaused = isPausedOnDate(bjSched.pauseUntil, routineDateStr);
      const lygPaused = isPausedOnDate(lygSched.pauseUntil, routineDateStr);
      scheduleSummaryBar.innerHTML = `
        <div class="glass-card rounded-2xl px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
          <div class="flex flex-wrap items-center gap-x-4 gap-y-1.5">
            <span class="px-2 py-0.5 rounded-full border border-[var(--border-color)] text-[var(--accent-gold)] text-[10px]">
              📅 ${escapeHtml(routineDateStr)} · ${weekend ? '周末休闲句库' : '工作日句库'}
            </span>
            <span class="text-[var(--text-secondary)]">
              🐶 小狗：${bjPaused ? `暂停至 ${escapeHtml(bjSched.pauseUntil)}` : `${bjSched.morningEnabled ? escapeHtml(bjSched.morningTime) : '关'} / ${bjSched.nightEnabled ? escapeHtml(bjSched.nightTime) : '关'}`}
            </span>
            <span class="text-[var(--text-secondary)]">
              🐷 小猪：${lygPaused ? `暂停至 ${escapeHtml(lygSched.pauseUntil)}` : `${lygSched.morningEnabled ? escapeHtml(lygSched.morningTime) : '关'} / ${lygSched.nightEnabled ? escapeHtml(lygSched.nightTime) : '关'}`}
            </span>
          </div>
          <span class="text-[10px] text-[var(--text-muted)]">04:00 跨日结算 · 零点晚安归属当日</span>
        </div>
      `;
    }

    // 3. Privacy gate if cloud-configured guest hasn't claimed identity
    if (!privateUnlocked) {
      if (checkinGrid) {
        checkinGrid.innerHTML = `
          <div class="md:col-span-2 glass-card rounded-3xl p-8 text-center space-y-3">
            <div class="text-2xl">⏰</div>
            <p class="font-serif text-sm text-[var(--text-secondary)]">🔒 双城日课、早晚安定时配置与自律打卡仅对小狗与小猪开放</p>
            <button type="button" data-daily-unlock="1" class="touch-target px-5 py-2 rounded-full text-xs font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 transition">
              🔑 输入口令认领身份解锁
            </button>
          </div>
        `;
      }
      if (notesJarContainer) notesJarContainer.innerHTML = '';
      return;
    }

    // 4. Dual check-in cards (avoid wiping focus input if user is actively typing in it)
    const activeEl = document.activeElement;
    const activeFocusPartner = activeEl?.getAttribute?.('data-focus-input') || null;
    if (checkinGrid && !activeFocusPartner) {
      checkinGrid.innerHTML =
        renderPartnerCheckinCard('beijing', myPartner, routineDateStr) +
        renderPartnerCheckinCard('lyg', myPartner, routineDateStr);
    }

    // 5. Notes jar
    renderNotesJar(myPartner);
  };

  // =========================================================================
  // EVENT HANDLERS
  // =========================================================================

  openScheduleBtn?.addEventListener('click', () => openScheduleModal(null));
  openNoteBtn?.addEventListener('click', () => openNoteModal());

  document.getElementById('closeDailyScheduleBtn')?.addEventListener('click', closeScheduleModal);
  document.getElementById('cancelDailyScheduleBtn')?.addEventListener('click', closeScheduleModal);
  scheduleModal?.addEventListener('click', (e) => {
    if (e.target === scheduleModal) closeScheduleModal();
  });

  schedTabBj?.addEventListener('click', () => syncScheduleFormToPartner('beijing'));
  schedTabLyg?.addEventListener('click', () => syncScheduleFormToPartner('lyg'));

  [schedMorningTime, schedNightTime, schedIncludeWeather, schedIncludeCheckin, schedNightSilent].forEach((el) => {
    el?.addEventListener('change', renderSchedulePreview);
  });

  schedClearPauseBtn?.addEventListener('click', () => {
    if (schedPauseUntil) schedPauseUntil.value = '';
  });

  saveScheduleBtn?.addEventListener('click', async () => {
    const payload = {
      partnerId: editingSchedulePartner,
      morningEnabled: Boolean(schedMorningEnabled?.checked),
      morningTime: schedMorningTime?.value || (editingSchedulePartner === 'lyg' ? '10:00' : '09:00'),
      nightEnabled: Boolean(schedNightEnabled?.checked),
      nightTime: schedNightTime?.value || (editingSchedulePartner === 'lyg' ? '00:00' : '23:15'),
      includeWeather: Boolean(schedIncludeWeather?.checked),
      includeCheckinSummary: editingSchedulePartner === 'lyg' ? false : Boolean(schedIncludeCheckin?.checked),
      nightSilent: Boolean(schedNightSilent?.checked),
      pauseUntil: (schedPauseUntil?.value || '').trim() || null,
      applyPauseBoth: Boolean(schedApplyPauseBoth?.checked)
    };

    store.update((draft) => {
      draft.routine.schedules[editingSchedulePartner] = {
        ...draft.routine.schedules[editingSchedulePartner],
        ...payload,
        updatedAt: new Date().toISOString()
      };
      if (payload.applyPauseBoth) {
        const other = editingSchedulePartner === 'beijing' ? 'lyg' : 'beijing';
        draft.routine.schedules[other].pauseUntil = payload.pauseUntil;
      }
    });

    closeScheduleModal();
    const meta = getPartnerMeta(editingSchedulePartner);
    showToast(`已保存${meta.nickname}的早晚安定时设置`, 'success');

    try {
      await cloud.pushRoutineSchedule(payload);
    } catch (err) {
      showToast(err?.message || '云端保存失败，请稍后重试', 'error');
    }
  });

  const handleTestPush = async (slot) => {
    if (!cloud.isCloudConfigured()) {
      const msg = buildDailyPushMessage({
        partnerId: editingSchedulePartner,
        slot,
        routineDateStr: getRoutineDateStr(new Date()),
        includeWeather: false,
        includeCheckinSummary: editingSchedulePartner === 'beijing' && Boolean(schedIncludeCheckin?.checked)
      });
      showToast(`本地预览：${msg.title} — ${msg.body.slice(0, 36)}...`);
      return;
    }

    const btn = slot === 'morning' ? schedTestMorningBtn : schedTestNightBtn;
    btn?.setAttribute('disabled', 'true');
    try {
      const res = await cloud.pushRoutineTestPush({
        slot,
        previewFor: editingSchedulePartner
      });
      if (res?.push?.sent) {
        showToast(`试推已发到你的手机（预览 ${getPartnerMeta(editingSchedulePartner).nickname}${slot === 'morning' ? '早安' : '晚安'}）`, 'success');
      } else {
        showToast(`预览已生成，但 Bark 推送失败：${res?.push?.reason || '请检查 Bark Key'}`, 'error');
      }
    } catch (err) {
      showToast(err?.message || '试推失败', 'error');
    } finally {
      btn?.removeAttribute('disabled');
    }
  };

  schedTestMorningBtn?.addEventListener('click', () => handleTestPush('morning'));
  schedTestNightBtn?.addEventListener('click', () => handleTestPush('night'));

  // Check-in grid delegated click & focus submit
  checkinGrid?.addEventListener('click', async (e) => {
    const unlockBtn = e.target.closest('[data-daily-unlock]');
    if (unlockBtn) {
      onOpenClaimModal?.();
      return;
    }

    const manageBtn = e.target.closest('[data-open-manage-tasks]');
    if (manageBtn) {
      openTasksModal();
      return;
    }

    const partnerSchedBtn = e.target.closest('[data-open-partner-schedule]');
    if (partnerSchedBtn) {
      openScheduleModal(partnerSchedBtn.getAttribute('data-open-partner-schedule'));
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-checkin]');
    if (!toggleBtn) return;
    const taskId = toggleBtn.getAttribute('data-toggle-checkin');
    if (!taskId) return;

    requireIdentity?.(async (myPartner) => {
      const routineDateStr = getRoutineDateStr(new Date());
      const logKey = `${routineDateStr}:${myPartner}`;
      const existing = getLogForPartnerDate(getRoutineState().logs, routineDateStr, myPartner);
      const nextMap = { ...existing.completedMap };
      const willCheck = !nextMap[taskId];
      if (willCheck) {
        nextMap[taskId] = getBeijingParts(new Date()).hhmm;
      } else {
        delete nextMap[taskId];
      }

      store.update((draft) => {
        draft.routine.logs[logKey] = {
          routineDate: routineDateStr,
          partnerId: myPartner,
          completedMap: nextMap,
          dailyFocus: existing.dailyFocus,
          updatedAt: new Date().toISOString()
        };
      });

      if (willCheck) {
        const tasks = (getRoutineState().tasks[myPartner] || []).filter((t) => t.active !== false);
        const doneCount = tasks.filter((t) => nextMap[t.id]).length;
        if (tasks.length > 0 && doneCount >= tasks.length) {
          showToast('今日实用自律打卡全部完成，真棒！✨', 'success');
        }
      }

      try {
        await cloud.pushRoutineCheckin({
          routineDate: routineDateStr,
          completedMap: nextMap,
          dailyFocus: existing.dailyFocus
        });
      } catch (err) {
        showToast(err?.message || '打卡同步云端失败', 'error');
      }
    });
  });

  checkinGrid?.addEventListener('submit', async (e) => {
    const form = e.target.closest('[data-focus-form]');
    if (!form) return;
    e.preventDefault();
    const input = form.querySelector('[data-focus-input]');
    const focusText = String(input?.value || '').trim().slice(0, 60);

    requireIdentity?.(async (myPartner) => {
      const routineDateStr = getRoutineDateStr(new Date());
      const logKey = `${routineDateStr}:${myPartner}`;
      const existing = getLogForPartnerDate(getRoutineState().logs, routineDateStr, myPartner);
      input?.blur();

      store.update((draft) => {
        draft.routine.logs[logKey] = {
          routineDate: routineDateStr,
          partnerId: myPartner,
          completedMap: existing.completedMap,
          dailyFocus: focusText,
          updatedAt: new Date().toISOString()
        };
      });
      showToast(focusText ? '今日小目标已更新' : '已清空今日小目标', 'success');

      try {
        await cloud.pushRoutineCheckin({
          routineDate: routineDateStr,
          completedMap: existing.completedMap,
          dailyFocus: focusText
        });
      } catch (err) {
        showToast(err?.message || '云端同步失败', 'error');
      }
    });
  });

  // Manage Tasks Modal events
  document.getElementById('closeDailyTasksBtn')?.addEventListener('click', closeTasksModal);
  document.getElementById('doneDailyTasksBtn')?.addEventListener('click', closeTasksModal);
  tasksModal?.addEventListener('click', (e) => {
    if (e.target === tasksModal) closeTasksModal();
  });

  taskIconPicker?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-task-icon]');
    if (!btn) return;
    selectedTaskIcon = btn.getAttribute('data-pick-task-icon') || TASK_ICON_CHOICES[0];
    renderTaskIconPicker();
  });

  addTaskBtn?.addEventListener('click', async () => {
    const title = String(taskTitleInput?.value || '').trim().slice(0, 24);
    if (!title) {
      showToast('先输入打卡项名字吧~', 'error');
      return;
    }
    requireIdentity?.(async (myPartner) => {
      const currentList = (getRoutineState().tasks[myPartner] || []).filter((t) => t.active !== false);
      if (currentList.length >= 8) {
        showToast('最多保留 8 项实用打卡，保持简洁更容易坚持~', 'error');
        return;
      }
      const newTask = {
        id: `rt_${myPartner}_${Date.now()}`,
        partnerId: myPartner,
        icon: selectedTaskIcon,
        title,
        sortOrder: currentList.length + 1,
        active: true
      };

      store.update((draft) => {
        draft.routine.tasks[myPartner].push(newTask);
      });
      if (taskTitleInput) taskTitleInput.value = '';
      renderManageTasksList(myPartner);
      showToast(`已添加「${title}」`, 'success');

      try {
        await cloud.pushRoutineTaskSave(newTask);
      } catch (err) {
        showToast(err?.message || '同步打卡项失败', 'error');
      }
    });
  });

  tasksModalList?.addEventListener('click', async (e) => {
    const delBtn = e.target.closest('[data-delete-routine-task]');
    if (!delBtn) return;
    const id = delBtn.getAttribute('data-delete-routine-task');
    if (!id) return;

    requireIdentity?.(async (myPartner) => {
      store.update((draft) => {
        draft.routine.tasks[myPartner] = (draft.routine.tasks[myPartner] || []).filter((t) => t.id !== id);
      });
      renderManageTasksList(myPartner);
      showToast('已移除该打卡项');

      try {
        await cloud.pushRoutineTaskDelete(id);
      } catch (err) {
        showToast(err?.message || '云端删除失败', 'error');
      }
    });
  });

  // Notes Jar delegated events
  notesJarContainer?.addEventListener('click', async (e) => {
    if (e.target.closest('[data-open-note-inline]')) {
      openNoteModal();
      return;
    }
    const delBtn = e.target.closest('[data-delete-greeting-note]');
    if (!delBtn) return;
    const id = delBtn.getAttribute('data-delete-greeting-note');
    if (!id) return;

    store.update((draft) => {
      draft.routine.myNotes = (draft.routine.myNotes || []).filter((n) => n.id !== id);
    });
    showToast('已撤回该条未送达纸条');
    try {
      await cloud.pushRoutineNoteDelete(id);
    } catch (err) {
      showToast(err?.message || '云端撤回失败', 'error');
    }
  });

  // Greeting Note Modal events
  document.getElementById('closeDailyNoteBtn')?.addEventListener('click', closeNoteModal);
  document.getElementById('cancelDailyNoteBtn')?.addEventListener('click', closeNoteModal);
  noteModal?.addEventListener('click', (e) => {
    if (e.target === noteModal) closeNoteModal();
  });
  noteSlotMorningBtn?.addEventListener('click', () => {
    selectedNoteSlot = 'morning';
    syncNoteSlotButtons();
  });
  noteSlotNightBtn?.addEventListener('click', () => {
    selectedNoteSlot = 'night';
    syncNoteSlotButtons();
  });

  saveNoteBtn?.addEventListener('click', async () => {
    const content = String(noteContentInput?.value || '').trim().slice(0, 160);
    if (!content) {
      showToast('先写一句话再投进纸条罐吧~', 'error');
      return;
    }
    const targetDate = (noteTargetDateInput?.value || '').trim() || null;

    requireIdentity?.(async (myPartner) => {
      const toPartner = myPartner === 'beijing' ? 'lyg' : 'beijing';
      const note = {
        id: `gn_${Date.now()}`,
        fromPartner: myPartner,
        toPartner,
        slot: selectedNoteSlot,
        content,
        targetDate,
        sentAt: null,
        createdAt: new Date().toISOString()
      };

      store.update((draft) => {
        draft.routine.myNotes = [note, ...(draft.routine.myNotes || [])];
      });
      closeNoteModal();
      showToast(`纸条已放进罐子，将在${selectedNoteSlot === 'morning' ? '早安' : '晚安'}准点送达 💌`, 'success');

      try {
        await cloud.pushRoutineNoteCreate(note);
      } catch (err) {
        showToast(err?.message || '云端保存纸条失败', 'error');
      }
    });
  });

  render();

  return {
    render,
    closeModals: () => {
      closeScheduleModal();
      closeTasksModal();
      closeNoteModal();
    }
  };
}
