import { escapeHtml, showToast } from './ui.js';
import { getPartnerMeta } from '../utils/stage3-logic.js';
import {
  DEFAULT_COUPONS,
  QA_REWARD_POINTS,
  TASK_PRESETS,
  computePartnerWallet,
  getBeijingDateKey,
  pickDailyQuestion
} from '../utils/stage5-m55-logic.js';

function formatMonthDayTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initDailyPlayModule(
  store,
  cloud,
  { requireIdentity = null, onOpenClaimModal = null } = {}
) {
  const root = document.getElementById('dailyPlayContent');
  if (!root) {
    return { render: () => {} };
  }

  let activeShopTab = 'coupons'; // 'coupons' | 'tasks' | 'redemptions'
  let qaEditing = false;
  let qaHistoryOpen = false;
  let qaSubmitting = false;
  let showAddTaskForm = false;
  let showAddCouponForm = false;
  let redeemingCouponId = null;
  let busyKey = '';

  const getMyPartner = () => (cloud?.getIdentity()?.partner === 'lyg' ? 'lyg' : 'beijing');

  const getTodayQa = (state) => {
    const todayKey = getBeijingDateKey();
    const stored = state.dailyQa?.today;
    if (stored && stored.dateKey === todayKey) {
      return stored;
    }
    const q = pickDailyQuestion(todayKey);
    return {
      dateKey: todayKey,
      questionId: q.id,
      questionText: q.text,
      category: q.category,
      beijingAnswered: false,
      lygAnswered: false,
      beijingAnswer: null,
      lygAnswer: null,
      beijingAnsweredAt: null,
      lygAnsweredAt: null,
      unlocked: false,
      unlockedAt: null
    };
  };

  const renderQaCard = (state, myPartner) => {
    const today = getTodayQa(state);
    const history = Array.isArray(state.dailyQa?.history) ? state.dailyQa.history : [];
    const me = getPartnerMeta(myPartner);
    const otherPartner = myPartner === 'beijing' ? 'lyg' : 'beijing';
    const other = getPartnerMeta(otherPartner);

    const myAnswered = myPartner === 'beijing' ? today.beijingAnswered : today.lygAnswered;
    const otherAnswered = otherPartner === 'beijing' ? today.beijingAnswered : today.lygAnswered;
    const myAnswerText = (myPartner === 'beijing' ? today.beijingAnswer : today.lygAnswer) || '';
    const showForm = !myAnswered || qaEditing;

    let bodyHtml = '';
    if (today.unlocked && !qaEditing) {
      bodyHtml = `
        <div class="space-y-3">
          <div class="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 text-[11px] font-mono">
            <span>🔓</span>
            <span>双人默契已揭晓！各得 +${QA_REWARD_POINTS} 积分</span>
          </div>
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-400/25 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-mono text-sky-300">
                <span>🐶 许金阳（小狗）</span>
                <span class="opacity-70">${escapeHtml(formatMonthDayTime(today.beijingAnsweredAt))}</span>
              </div>
              <p class="text-xs sm:text-sm font-serif text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">${escapeHtml(today.beijingAnswer || '')}</p>
            </div>
            <div class="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-400/25 space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-mono text-rose-300">
                <span>🐷 渐姝君（小猪）</span>
                <span class="opacity-70">${escapeHtml(formatMonthDayTime(today.lygAnsweredAt))}</span>
              </div>
              <p class="text-xs sm:text-sm font-serif text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">${escapeHtml(today.lygAnswer || '')}</p>
            </div>
          </div>
          <div class="flex justify-end">
            <button type="button" data-qa-edit="1" class="text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--accent-gold)] transition">
              ✏️ 修改我的回答
            </button>
          </div>
        </div>
      `;
    } else if (!showForm) {
      bodyHtml = `
        <div class="space-y-3">
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-color)] space-y-1.5">
              <div class="flex items-center justify-between text-[11px] font-mono text-[var(--accent-gold)]">
                <span>${me.emoji} 我的回答（已封存）</span>
                <button type="button" data-qa-edit="1" class="text-[10px] text-[var(--text-muted)] hover:text-[var(--accent-gold)]">修改</button>
              </div>
              <p class="text-xs sm:text-sm font-serif text-[var(--text-primary)] leading-relaxed whitespace-pre-wrap">${escapeHtml(myAnswerText)}</p>
            </div>
            <div class="p-3.5 rounded-2xl bg-white/5 border border-dashed border-[var(--border-subtle)] flex flex-col justify-center items-center text-center space-y-1.5 py-5">
              <span class="text-xl">🔒</span>
              <div class="text-xs font-serif text-[var(--text-secondary)]">等待 ${escapeHtml(other.emoji)} ${escapeHtml(other.name)} 回答中…</div>
              <p class="text-[10px] font-mono text-[var(--text-muted)]">TA 提交后双方答案将自动同步揭晓并推 Bark</p>
            </div>
          </div>
        </div>
      `;
    } else {
      const statusPrompt = otherAnswered
        ? `<div class="px-3 py-1.5 rounded-xl bg-amber-500/10 border border-[var(--border-color)] text-[11px] font-mono text-[var(--accent-gold)]">✨ ${escapeHtml(other.emoji)} ${escapeHtml(other.nickname)}已经写好答案啦！提交你的回答立刻同步揭晓 🔓</div>`
        : `<div class="text-[11px] font-mono text-[var(--text-muted)]">🔒 盲答规则：写完前彼此看不到对方答案，双方都答完同步揭晓（每人 +${QA_REWARD_POINTS} 积分）</div>`;

      bodyHtml = `
        <form id="dailyQaForm" class="space-y-2.5">
          ${statusPrompt}
          <textarea
            id="dailyQaInput"
            rows="3"
            maxlength="300"
            placeholder="${me.emoji} 以${escapeHtml(me.nickname)}视角写下你的回答（最多 300 字）..."
            class="app-input w-full rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm font-serif leading-relaxed resize-none"
          >${escapeHtml(myAnswerText)}</textarea>
          <div class="flex items-center justify-end gap-2">
            ${
              qaEditing
                ? '<button type="button" data-qa-cancel-edit="1" class="px-3 py-1.5 rounded-xl text-xs font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] transition">取消</button>'
                : ''
            }
            <button
              type="submit"
              ${qaSubmitting ? 'disabled' : ''}
              class="px-4 py-2 rounded-xl text-xs font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 disabled:opacity-50 transition"
            >${qaSubmitting ? '提交中…' : myAnswered ? '保存修改' : `💌 封存答案 (+${QA_REWARD_POINTS}分)`}</button>
          </div>
        </form>
      `;
    }

    const historyHtml = history.length
      ? `
        <div class="pt-3 border-t border-[var(--border-subtle)] space-y-2.5">
          <button type="button" data-qa-toggle-history="1" class="w-full flex items-center justify-between text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--accent-gold)] transition">
            <span>📜 往期双人默契档案（已揭晓 ${history.length} 期）</span>
            <span>${qaHistoryOpen ? '收起 ▲' : '展开 ▼'}</span>
          </button>
          ${
            qaHistoryOpen
              ? `
            <div class="space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
              ${history
                .map(
                  (h) => `
                <div class="p-3 rounded-2xl bg-white/5 border border-[var(--border-subtle)] space-y-2">
                  <div class="flex items-center gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                    <span class="text-[var(--accent-gold)]">${escapeHtml(h.dateKey)}</span>
                    <span>·</span>
                    <span>${escapeHtml(h.category)}</span>
                  </div>
                  <div class="text-xs font-serif font-bold text-[var(--text-primary)]">${escapeHtml(h.questionText)}</div>
                  <div class="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <div class="p-2 rounded-xl bg-sky-500/10 text-[var(--text-secondary)]"><strong class="text-sky-300 font-mono">🐶 小狗：</strong>${escapeHtml(h.beijingAnswer || '')}</div>
                    <div class="p-2 rounded-xl bg-rose-500/10 text-[var(--text-secondary)]"><strong class="text-rose-300 font-mono">🐷 小猪：</strong>${escapeHtml(h.lygAnswer || '')}</div>
                  </div>
                </div>
              `
                )
                .join('')}
            </div>
          `
              : ''
          }
        </div>
      `
      : '';

    return `
      <div class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2">
            <span class="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)]">💭 每日一问 · 双人盲答</span>
            <span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 border border-[var(--border-color)] text-[var(--accent-gold)]">${escapeHtml(today.category)}</span>
          </div>
          <span class="text-[10px] font-mono text-[var(--text-muted)]">📅 ${escapeHtml(today.dateKey)} · 北京时间每日零点换题</span>
        </div>

        <div class="p-4 rounded-2xl bg-gradient-to-br from-amber-500/10 via-white/5 to-transparent border border-[var(--border-color)]">
          <p class="font-serif text-sm sm:text-base font-bold text-[var(--text-primary)] leading-relaxed">
            “${escapeHtml(today.questionText)}”
          </p>
        </div>

        ${bodyHtml}
        ${historyHtml}
      </div>
    `;
  };

  const renderShopCard = (state, myPartner) => {
    const shop = state.shop || {};
    const wallets = shop.wallets || {
      beijing: { balance: 50, earned: 0, spent: 0 },
      lyg: { balance: 50, earned: 0, spent: 0 }
    };
    const tasks = Array.isArray(shop.tasks) ? shop.tasks : [];
    const coupons = Array.isArray(shop.coupons) && shop.coupons.length ? shop.coupons : DEFAULT_COUPONS;
    const redemptions = Array.isArray(shop.redemptions) ? shop.redemptions : [];

    const myBalance = wallets[myPartner]?.balance ?? 50;
    const pendingRedemptionsCount = redemptions.filter((r) => r.status !== 'used').length;
    const openTasksCount = tasks.filter((t) => t.status === 'open').length;

    let tabContentHtml = '';

    if (activeShopTab === 'coupons') {
      const addCouponHtml = showAddCouponForm
        ? `
          <form id="addShopCouponForm" class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-color)] space-y-2.5">
            <div class="grid grid-cols-[56px_1fr_82px] gap-2">
              <input type="text" id="newCouponIcon" maxlength="6" value="🎁" placeholder="🎟️" class="app-input rounded-xl px-2 py-1.5 text-center text-sm">
              <input type="text" id="newCouponTitle" maxlength="40" placeholder="新兑换券名（如：帮改一版PPT券）" class="app-input rounded-xl px-3 py-1.5 text-xs">
              <input type="number" id="newCouponCost" min="5" max="500" value="30" placeholder="积分" class="app-input rounded-xl px-2.5 py-1.5 text-xs font-mono text-center">
            </div>
            <input type="text" id="newCouponDesc" maxlength="100" placeholder="兑换说明（可选）..." class="app-input w-full rounded-xl px-3 py-1.5 text-xs">
            <div class="flex items-center justify-end gap-2">
              <button type="button" data-toggle-add-coupon="0" class="px-3 py-1 rounded-xl text-[11px] font-mono text-[var(--text-muted)]">取消</button>
              <button type="submit" class="px-3.5 py-1 rounded-xl text-[11px] font-mono bg-[var(--accent-gold)] text-black font-bold">上架兑换券</button>
            </div>
          </form>
        `
        : '';

      tabContentHtml = `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-mono text-[var(--text-muted)]">兑换后自动发 Bark 给对方，见面随时核销~</span>
            <button type="button" data-toggle-add-coupon="${showAddCouponForm ? '0' : '1'}" class="px-2.5 py-1 rounded-full text-[10px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/10 transition shrink-0">
              ${showAddCouponForm ? '收起' : '+ 自定义新券'}
            </button>
          </div>
          ${addCouponHtml}
          <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
            ${coupons
              .map((c) => {
                const canAfford = myBalance >= c.cost;
                const isConfirming = redeemingCouponId === c.id;
                const isCustom = c.createdBy !== 'both';
                return `
                  <div class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-subtle)] hover:border-[var(--border-color)] transition flex flex-col justify-between gap-3">
                    <div class="space-y-1.5">
                      <div class="flex items-start justify-between gap-2">
                        <div class="flex items-center gap-2 min-w-0">
                          <span class="text-lg shrink-0">${escapeHtml(c.icon)}</span>
                          <h4 class="font-serif text-sm font-bold text-[var(--text-primary)] leading-snug">${escapeHtml(c.title)}</h4>
                        </div>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-[var(--accent-gold)] border border-[var(--border-color)] shrink-0">${c.cost} 分</span>
                      </div>
                      ${c.desc ? `<p class="text-[11px] text-[var(--text-secondary)] leading-relaxed">${escapeHtml(c.desc)}</p>` : ''}
                    </div>
                    ${
                      isConfirming
                        ? `
                      <form data-confirm-redeem-form="${escapeHtml(c.id)}" class="space-y-2 pt-2 border-t border-[var(--border-subtle)]">
                        <input type="text" data-redeem-note="1" maxlength="100" placeholder="给对方附一句兑换留言（可选）..." class="app-input w-full rounded-xl px-2.5 py-1.5 text-[11px]">
                        <div class="flex items-center justify-end gap-1.5">
                          <button type="button" data-cancel-redeem="1" class="px-2.5 py-1 rounded-lg text-[10px] font-mono text-[var(--text-muted)]">取消</button>
                          <button type="submit" ${busyKey === `redeem_${c.id}` ? 'disabled' : ''} class="px-3 py-1 rounded-lg text-[10px] font-mono bg-[var(--accent-gold)] text-black font-bold disabled:opacity-50">确认花 ${c.cost} 分兑换</button>
                        </div>
                      </form>
                    `
                        : `
                      <div class="flex items-center justify-between gap-2 pt-2 border-t border-dashed border-[var(--border-subtle)]">
                        ${
                          isCustom
                            ? `<button type="button" data-delete-coupon="${escapeHtml(c.id)}" class="text-[10px] font-mono text-[var(--text-muted)] hover:text-rose-400 transition">下架</button>`
                            : '<span class="text-[10px] font-mono text-[var(--text-muted)]">双城限定券</span>'
                        }
                        <button
                          type="button"
                          data-start-redeem="${escapeHtml(c.id)}"
                          ${canAfford ? '' : 'disabled'}
                          class="px-3 py-1 rounded-xl text-[11px] font-mono transition ${
                            canAfford
                              ? 'bg-[var(--accent-gold)] text-black font-bold hover:opacity-90'
                              : 'bg-white/5 text-[var(--text-muted)] border border-[var(--border-subtle)] cursor-not-allowed'
                          }"
                        >${canAfford ? '🎟️ 立即兑换' : `还差 ${c.cost - myBalance} 分`}</button>
                      </div>
                    `
                    }
                  </div>
                `;
              })
              .join('')}
          </div>
        </div>
      `;
    } else if (activeShopTab === 'tasks') {
      const otherPartner = myPartner === 'beijing' ? 'lyg' : 'beijing';
      const otherMeta = getPartnerMeta(otherPartner);
      const presetsHtml = TASK_PRESETS.map(
        (p, idx) => `
          <button
            type="button"
            data-task-preset="${idx}"
            class="px-2.5 py-1 rounded-full text-[10px] font-mono border border-[var(--border-subtle)] bg-white/5 hover:border-[var(--border-color)] hover:text-[var(--accent-gold)] text-[var(--text-secondary)] transition"
          >+ ${escapeHtml(p.title)} (+${p.points}分)</button>
        `
      ).join('');

      const addTaskHtml = showAddTaskForm
        ? `
          <form id="addShopTaskForm" class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-color)] space-y-2.5">
            <div class="grid grid-cols-1 sm:grid-cols-[1fr_110px_80px] gap-2">
              <input type="text" id="newTaskTitle" maxlength="60" placeholder="任务内容（如：今晚 12 点前乖乖睡觉）" class="app-input rounded-xl px-3 py-1.5 text-xs">
              <select id="newTaskAssignee" class="app-input rounded-xl px-2.5 py-1.5 text-xs font-mono">
                <option value="${otherPartner}" selected>派给 ${escapeHtml(otherMeta.emoji)} ${escapeHtml(otherMeta.nickname)}</option>
                <option value="${myPartner}">给自己打卡</option>
              </select>
              <input type="number" id="newTaskPoints" min="1" max="200" value="15" placeholder="积分" class="app-input rounded-xl px-2 py-1.5 text-xs font-mono text-center">
            </div>
            <input type="text" id="newTaskNote" maxlength="120" placeholder="补充一句小要求或鼓励（可选）..." class="app-input w-full rounded-xl px-3 py-1.5 text-xs">
            <div class="flex flex-wrap gap-1.5 pt-0.5">${presetsHtml}</div>
            <div class="flex items-center justify-end gap-2">
              <button type="button" data-toggle-add-task="0" class="px-3 py-1 rounded-xl text-[11px] font-mono text-[var(--text-muted)]">取消</button>
              <button type="submit" class="px-3.5 py-1 rounded-xl text-[11px] font-mono bg-[var(--accent-gold)] text-black font-bold">发布任务</button>
            </div>
          </form>
        `
        : '';

      const sortedTasks = [...tasks].sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done'));
      const taskListHtml = sortedTasks.length
        ? sortedTasks
            .map((t) => {
              const assignee = getPartnerMeta(t.assignedTo);
              const done = t.status === 'done';
              return `
                <div class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                  <div class="min-w-0 space-y-1">
                    <div class="flex items-center flex-wrap gap-1.5">
                      <span class="px-2 py-0.5 rounded-full text-[10px] font-mono ${
                        t.assignedTo === 'beijing'
                          ? 'bg-sky-500/15 text-sky-300 border border-sky-400/25'
                          : 'bg-rose-500/15 text-rose-300 border border-rose-400/25'
                      }">${assignee.emoji} ${escapeHtml(assignee.nickname)}任务</span>
                      <span class="text-xs sm:text-sm font-sans ${done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)] font-medium'}">${escapeHtml(t.title)}</span>
                      <span class="text-[10px] font-mono text-[var(--accent-gold)]">+${t.points} 分</span>
                    </div>
                    ${t.note ? `<p class="text-[11px] text-[var(--text-muted)]">${escapeHtml(t.note)}</p>` : ''}
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    ${
                      done
                        ? `<span class="px-2.5 py-1 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">✓ 已领分</span>`
                        : `
                          <button type="button" data-complete-task="${escapeHtml(t.id)}" ${busyKey === `task_${t.id}` ? 'disabled' : ''} class="px-3 py-1 rounded-xl text-[11px] font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 disabled:opacity-50 transition">✓ 完成</button>
                          <button type="button" data-delete-task="${escapeHtml(t.id)}" aria-label="删除任务" class="px-1.5 py-1 text-xs font-mono text-[var(--text-muted)] hover:text-rose-400 transition">✕</button>
                        `
                    }
                  </div>
                </div>
              `;
            })
            .join('')
        : `
          <div class="p-6 rounded-2xl bg-white/5 border border-dashed border-[var(--border-subtle)] text-center space-y-2">
            <div class="text-xs font-serif text-[var(--text-secondary)]">还没有进行中的双城任务呢~</div>
            <div class="flex flex-wrap justify-center gap-1.5 pt-1">${presetsHtml}</div>
          </div>
        `;

      tabContentHtml = `
        <div class="space-y-3">
          <div class="flex items-center justify-between gap-2">
            <span class="text-[11px] font-mono text-[var(--text-muted)]">互派小任务赚积分，派发与完成均自动推 Bark</span>
            <button type="button" data-toggle-add-task="${showAddTaskForm ? '0' : '1'}" class="px-2.5 py-1 rounded-full text-[10px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/10 transition shrink-0">
              ${showAddTaskForm ? '收起' : '+ 派发新任务'}
            </button>
          </div>
          ${addTaskHtml}
          <div class="space-y-2">${taskListHtml}</div>
        </div>
      `;
    } else {
      const redListHtml = redemptions.length
        ? redemptions
            .map((r) => {
              const buyer = getPartnerMeta(r.redeemedBy);
              const used = r.status === 'used';
              return `
                <div class="p-3.5 rounded-2xl bg-white/5 border border-[var(--border-subtle)] flex items-center justify-between gap-3">
                  <div class="min-w-0 space-y-1">
                    <div class="flex items-center flex-wrap gap-1.5">
                      <span>${escapeHtml(r.couponIcon)}</span>
                      <span class="font-serif text-xs sm:text-sm font-bold text-[var(--text-primary)]">${escapeHtml(r.couponTitle)}</span>
                      <span class="text-[10px] font-mono text-[var(--text-muted)]">· ${buyer.emoji} ${escapeHtml(buyer.nickname)}兑换 (-${r.cost}分)</span>
                    </div>
                    ${r.note ? `<p class="text-[11px] text-[var(--text-secondary)]">“${escapeHtml(r.note)}”</p>` : ''}
                    <div class="text-[10px] font-mono text-[var(--text-muted)]">
                      ${escapeHtml(formatMonthDayTime(r.createdAt))}${used && r.usedAt ? ` · ✅ 已于 ${escapeHtml(formatMonthDayTime(r.usedAt))} 核销` : ' · 等待见面/远程兑现'}
                    </div>
                  </div>
                  <div class="shrink-0">
                    ${
                      used
                        ? '<span class="px-2.5 py-1 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-400/25">已核销 ✓</span>'
                        : `<button type="button" data-use-redemption="${escapeHtml(r.id)}" ${busyKey === `use_${r.id}` ? 'disabled' : ''} class="px-3 py-1 rounded-xl text-[11px] font-mono border border-[var(--border-color)] bg-amber-500/15 text-[var(--accent-gold)] hover:bg-amber-500/25 disabled:opacity-50 transition">✓ 核销兑现</button>`
                    }
                  </div>
                </div>
              `;
            })
            .join('')
        : `
          <div class="p-6 rounded-2xl bg-white/5 border border-dashed border-[var(--border-subtle)] text-center text-xs text-[var(--text-muted)]">
            还没有兑换过情侣券哦，去「🎟️ 积分小卖部」挑一张心动券试试吧~
          </div>
        `;
      tabContentHtml = `<div class="space-y-2">${redListHtml}</div>`;
    }

    return `
      <div class="glass-card rounded-3xl p-5 sm:p-6 space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 class="font-serif text-base sm:text-lg font-bold text-[var(--text-primary)]">🛍️ 小狗 & 小猪心愿积分券小卖部</h3>
            <p class="text-[10px] font-mono text-[var(--text-muted)] mt-0.5">初始赠 50 分 · 每日一问 +${QA_REWARD_POINTS} 分 · 做任务赚积分换专属见面券</p>
          </div>
        </div>

        <!-- Dual Wallet Strip -->
        <div class="grid grid-cols-2 gap-3">
          <div class="p-3 rounded-2xl border ${myPartner === 'beijing' ? 'border-[var(--border-color)] bg-amber-500/10' : 'border-[var(--border-subtle)] bg-white/5'} flex items-center justify-between gap-2">
            <div>
              <div class="text-[10px] font-mono text-sky-300">🐶 许金阳（小狗）</div>
              <div class="font-mono text-lg sm:text-xl font-bold text-[var(--text-primary)]">${wallets.beijing?.balance ?? 50} <span class="text-[10px] font-normal text-[var(--text-muted)]">分</span></div>
            </div>
            <span class="text-[10px] font-mono text-[var(--text-muted)] text-right">累计 +${wallets.beijing?.earned ?? 0}</span>
          </div>
          <div class="p-3 rounded-2xl border ${myPartner === 'lyg' ? 'border-[var(--border-color)] bg-amber-500/10' : 'border-[var(--border-subtle)] bg-white/5'} flex items-center justify-between gap-2">
            <div>
              <div class="text-[10px] font-mono text-rose-300">🐷 渐姝君（小猪）</div>
              <div class="font-mono text-lg sm:text-xl font-bold text-[var(--text-primary)]">${wallets.lyg?.balance ?? 50} <span class="text-[10px] font-normal text-[var(--text-muted)]">分</span></div>
            </div>
            <span class="text-[10px] font-mono text-[var(--text-muted)] text-right">累计 +${wallets.lyg?.earned ?? 0}</span>
          </div>
        </div>

        <!-- Tabs -->
        <div class="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
          <button type="button" data-shop-tab="coupons" class="signal-filter-chip ${activeShopTab === 'coupons' ? 'active' : ''}">🎟️ 积分小卖部 (${coupons.length})</button>
          <button type="button" data-shop-tab="tasks" class="signal-filter-chip ${activeShopTab === 'tasks' ? 'active' : ''}">🎯 互派轻任务${openTasksCount ? ` (${openTasksCount})` : ''}</button>
          <button type="button" data-shop-tab="redemptions" class="signal-filter-chip ${activeShopTab === 'redemptions' ? 'active' : ''}">🧾 兑换核销单${pendingRedemptionsCount ? ` (${pendingRedemptionsCount}待核)` : ''}</button>
        </div>

        ${tabContentHtml}
      </div>
    `;
  };

  const render = () => {
    const privateUnlocked = !cloud || cloud.isPrivateUnlocked();
    if (!privateUnlocked) {
      root.innerHTML = `
        <div class="glass-card rounded-3xl p-8 text-center space-y-3">
          <div class="text-2xl">🔒</div>
          <p class="font-serif text-sm sm:text-base text-[var(--text-primary)]">双城每日一问 & 积分券小卖部已私密保护</p>
          <p class="text-xs text-[var(--text-muted)]">认领小狗 / 小猪身份后即可一起盲答今日问题、互派任务攒积分兑换见面券</p>
          <button type="button" data-unlock-private="1" class="mt-1 px-5 py-2 rounded-full text-xs font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 transition">
            🔑 输入口令认领身份解锁
          </button>
        </div>
      `;
      return;
    }

    const state = store.getState();
    const myPartner = getMyPartner();
    root.innerHTML = `
      <div class="space-y-6">
        ${renderQaCard(state, myPartner)}
        ${renderShopCard(state, myPartner)}
      </div>
    `;
  };

  const runWithIdentity = (fn) => {
    if (cloud?.isCloudConfigured() && typeof requireIdentity === 'function') {
      requireIdentity((partner) => fn(partner));
    } else {
      fn(getMyPartner());
    }
  };

  const recomputeLocalWallets = (draft) => {
    const tasks = draft.shop?.tasks || [];
    const redemptions = draft.shop?.redemptions || [];
    const qaList = [draft.dailyQa?.today, ...(draft.dailyQa?.history || [])].filter(Boolean);
    const bjQaCount = qaList.filter((q) => q.beijingAnswered).length;
    const lygQaCount = qaList.filter((q) => q.lygAnswered).length;
    draft.shop.wallets = {
      beijing: computePartnerWallet({ partner: 'beijing', tasks, redemptions, qaAnsweredCount: bjQaCount }),
      lyg: computePartnerWallet({ partner: 'lyg', tasks, redemptions, qaAnsweredCount: lygQaCount })
    };
  };

  root.addEventListener('click', async (e) => {
    if (e.target.closest('[data-unlock-private]')) {
      onOpenClaimModal?.();
      return;
    }

    const qaEditBtn = e.target.closest('[data-qa-edit]');
    if (qaEditBtn) {
      qaEditing = true;
      render();
      root.querySelector('#dailyQaInput')?.focus();
      return;
    }

    if (e.target.closest('[data-qa-cancel-edit]')) {
      qaEditing = false;
      render();
      return;
    }

    if (e.target.closest('[data-qa-toggle-history]')) {
      qaHistoryOpen = !qaHistoryOpen;
      render();
      return;
    }

    const tabBtn = e.target.closest('[data-shop-tab]');
    if (tabBtn) {
      activeShopTab = tabBtn.getAttribute('data-shop-tab') || 'coupons';
      redeemingCouponId = null;
      render();
      return;
    }

    const toggleCouponBtn = e.target.closest('[data-toggle-add-coupon]');
    if (toggleCouponBtn) {
      showAddCouponForm = toggleCouponBtn.getAttribute('data-toggle-add-coupon') === '1';
      render();
      return;
    }

    const toggleTaskBtn = e.target.closest('[data-toggle-add-task]');
    if (toggleTaskBtn) {
      showAddTaskForm = toggleTaskBtn.getAttribute('data-toggle-add-task') === '1';
      render();
      return;
    }

    const presetTaskBtn = e.target.closest('[data-task-preset]');
    if (presetTaskBtn) {
      const idx = Number(presetTaskBtn.getAttribute('data-task-preset'));
      const preset = TASK_PRESETS[idx];
      if (!preset) return;
      if (!showAddTaskForm) {
        showAddTaskForm = true;
        render();
      }
      const titleEl = root.querySelector('#newTaskTitle');
      const ptsEl = root.querySelector('#newTaskPoints');
      const noteEl = root.querySelector('#newTaskNote');
      if (titleEl) titleEl.value = preset.title;
      if (ptsEl) ptsEl.value = String(preset.points);
      if (noteEl) noteEl.value = preset.note;
      titleEl?.focus();
      return;
    }

    const startRedeemBtn = e.target.closest('[data-start-redeem]');
    if (startRedeemBtn) {
      redeemingCouponId = startRedeemBtn.getAttribute('data-start-redeem');
      render();
      root.querySelector('[data-redeem-note]')?.focus();
      return;
    }

    if (e.target.closest('[data-cancel-redeem]')) {
      redeemingCouponId = null;
      render();
      return;
    }

    const completeTaskBtn = e.target.closest('[data-complete-task]');
    if (completeTaskBtn) {
      const id = completeTaskBtn.getAttribute('data-complete-task');
      if (!id || busyKey) return;
      runWithIdentity(async () => {
        busyKey = `task_${id}`;
        render();
        try {
          const res = await cloud.completeShopTask(id);
          store.update((draft) => {
            draft.shop.tasks = (draft.shop.tasks || []).map((t) =>
              t.id === id ? { ...t, status: 'done', completedAt: new Date().toISOString() } : t
            );
            if (res?.wallets) draft.shop.wallets = res.wallets;
            else recomputeLocalWallets(draft);
          });
          showToast(
            res?.localOnly ? '任务已完成，积分已入账 🎉' : '任务完成！积分已入账并提醒对方 iPhone 🎉',
            'success'
          );
        } catch (err) {
          showToast(err?.message || '完成任务失败，请重试', 'error');
        } finally {
          busyKey = '';
          render();
        }
      });
      return;
    }

    const deleteTaskBtn = e.target.closest('[data-delete-task]');
    if (deleteTaskBtn) {
      const id = deleteTaskBtn.getAttribute('data-delete-task');
      if (!id) return;
      runWithIdentity(async () => {
        store.update((draft) => {
          draft.shop.tasks = (draft.shop.tasks || []).filter((t) => t.id !== id);
          recomputeLocalWallets(draft);
        });
        try {
          await cloud.deleteShopTask(id);
        } catch {
          // Local already removed
        }
        showToast('已删除该条任务');
      });
      return;
    }

    const deleteCouponBtn = e.target.closest('[data-delete-coupon]');
    if (deleteCouponBtn) {
      const id = deleteCouponBtn.getAttribute('data-delete-coupon');
      if (!id) return;
      runWithIdentity(async () => {
        store.update((draft) => {
          draft.shop.coupons = (draft.shop.coupons || []).filter((c) => c.id !== id);
        });
        try {
          await cloud.deleteShopCoupon(id);
        } catch {
          // Local already removed
        }
        showToast('已下架该自定义兑换券');
      });
      return;
    }

    const useRedBtn = e.target.closest('[data-use-redemption]');
    if (useRedBtn) {
      const id = useRedBtn.getAttribute('data-use-redemption');
      if (!id || busyKey) return;
      runWithIdentity(async () => {
        busyKey = `use_${id}`;
        render();
        try {
          const res = await cloud.useShopRedemption(id);
          store.update((draft) => {
            draft.shop.redemptions = (draft.shop.redemptions || []).map((r) =>
              r.id === id ? { ...r, status: 'used', usedAt: res?.usedAt || new Date().toISOString() } : r
            );
          });
          showToast(
            res?.localOnly ? '已盖章核销兑现 ✅' : '已盖章核销兑现，并通知对方 iPhone ✅',
            'success'
          );
        } catch (err) {
          showToast(err?.message || '核销失败，请重试', 'error');
        } finally {
          busyKey = '';
          render();
        }
      });
    }
  });

  root.addEventListener('submit', async (e) => {
    const qaForm = e.target.closest('#dailyQaForm');
    if (qaForm) {
      e.preventDefault();
      if (qaSubmitting) return;
      const inputEl = qaForm.querySelector('#dailyQaInput');
      const answer = (inputEl?.value || '').trim();
      if (!answer) {
        showToast('先写一句你的回答再提交哦~', 'error');
        return;
      }
      runWithIdentity(async (partner) => {
        qaSubmitting = true;
        render();
        try {
          const res = await cloud.submitDailyQaAnswer(answer);
          const today = getTodayQa(store.getState());
          const nowIso = new Date().toISOString();
          store.update((draft) => {
            if (res?.entry) {
              draft.dailyQa.today = res.entry;
            } else {
              const nextToday = { ...today };
              if (partner === 'beijing') {
                nextToday.beijingAnswered = true;
                nextToday.beijingAnswer = answer;
                nextToday.beijingAnsweredAt = nowIso;
              } else {
                nextToday.lygAnswered = true;
                nextToday.lygAnswer = answer;
                nextToday.lygAnsweredAt = nowIso;
              }
              nextToday.unlocked = Boolean(nextToday.beijingAnswered && nextToday.lygAnswered);
              if (nextToday.unlocked) nextToday.unlockedAt = nowIso;
              draft.dailyQa.today = nextToday;
            }
            if (res?.wallets) draft.shop.wallets = res.wallets;
            else recomputeLocalWallets(draft);
          });
          qaEditing = false;
          if (res?.unlocked) {
            showToast(`🔓 双人答案已同步揭晓！积分 +${QA_REWARD_POINTS} 分`, 'success');
          } else {
            showToast(
              res?.localOnly
                ? `答案已封存 (+${QA_REWARD_POINTS}分)`
                : `答案已封存 (+${QA_REWARD_POINTS}分)，已推送提醒等对方揭晓 💭`,
              'success'
            );
          }
        } catch (err) {
          showToast(err?.message || '提交答案失败，请稍后重试', 'error');
        } finally {
          qaSubmitting = false;
          render();
        }
      });
      return;
    }

    const addTaskForm = e.target.closest('#addShopTaskForm');
    if (addTaskForm) {
      e.preventDefault();
      const title = (addTaskForm.querySelector('#newTaskTitle')?.value || '').trim();
      const assignedTo = addTaskForm.querySelector('#newTaskAssignee')?.value === 'lyg' ? 'lyg' : 'beijing';
      const points = Math.max(1, Math.min(200, Math.floor(Number(addTaskForm.querySelector('#newTaskPoints')?.value) || 10)));
      const note = (addTaskForm.querySelector('#newTaskNote')?.value || '').trim();
      if (!title) {
        showToast('请填写任务内容~', 'error');
        return;
      }
      runWithIdentity(async (partner) => {
        const localTask = {
          id: `tsk_${Date.now()}`,
          title,
          points,
          assignedTo,
          createdBy: partner,
          status: 'open',
          note,
          completedAt: null,
          createdAt: new Date().toISOString()
        };
        try {
          const res = await cloud.createShopTask(localTask);
          store.update((draft) => {
            draft.shop.tasks = [res?.task || localTask, ...(draft.shop.tasks || [])];
          });
          showAddTaskForm = false;
          showToast(
            res?.localOnly ? '新任务已发布 🎯' : '新任务已云端同步并推送到对方 iPhone 🎯',
            'success'
          );
        } catch (err) {
          showToast(err?.message || '发布任务失败，请重试', 'error');
        }
      });
      return;
    }

    const addCouponForm = e.target.closest('#addShopCouponForm');
    if (addCouponForm) {
      e.preventDefault();
      const icon = (addCouponForm.querySelector('#newCouponIcon')?.value || '🎁').trim() || '🎁';
      const title = (addCouponForm.querySelector('#newCouponTitle')?.value || '').trim();
      const cost = Math.max(1, Math.min(500, Math.floor(Number(addCouponForm.querySelector('#newCouponCost')?.value) || 30)));
      const desc = (addCouponForm.querySelector('#newCouponDesc')?.value || '').trim();
      if (!title) {
        showToast('请填写兑换券名称~', 'error');
        return;
      }
      runWithIdentity(async (partner) => {
        const localCoupon = {
          id: `cpn_${Date.now()}`,
          title,
          icon,
          desc,
          cost,
          forPartner: 'both',
          createdBy: partner,
          active: true
        };
        try {
          const res = await cloud.createShopCoupon(localCoupon);
          store.update((draft) => {
            draft.shop.coupons = [...(draft.shop.coupons || []), res?.coupon || localCoupon];
          });
          showAddCouponForm = false;
          showToast(res?.localOnly ? '新兑换券已上架 🛍️' : '新兑换券已双端上架 🛍️', 'success');
        } catch (err) {
          showToast(err?.message || '上架兑换券失败，请重试', 'error');
        }
      });
      return;
    }

    const redeemForm = e.target.closest('[data-confirm-redeem-form]');
    if (redeemForm) {
      e.preventDefault();
      const couponId = redeemForm.getAttribute('data-confirm-redeem-form');
      const note = (redeemForm.querySelector('[data-redeem-note]')?.value || '').trim();
      if (!couponId || busyKey) return;
      runWithIdentity(async (partner) => {
        busyKey = `redeem_${couponId}`;
        render();
        try {
          const res = await cloud.redeemShopCoupon(couponId, note);
          const coupon = (store.getState().shop?.coupons || DEFAULT_COUPONS).find((c) => c.id === couponId);
          const fallbackRed = {
            id: `red_${Date.now()}`,
            couponId,
            couponTitle: coupon?.title || '双城兑换券',
            couponIcon: coupon?.icon || '🎟️',
            cost: coupon?.cost || 30,
            redeemedBy: partner,
            forPartner: partner === 'beijing' ? 'lyg' : 'beijing',
            status: 'pending',
            note,
            createdAt: new Date().toISOString(),
            usedAt: null
          };
          store.update((draft) => {
            draft.shop.redemptions = [res?.redemption || fallbackRed, ...(draft.shop.redemptions || [])];
            if (res?.wallets) draft.shop.wallets = res.wallets;
            else recomputeLocalWallets(draft);
          });
          redeemingCouponId = null;
          activeShopTab = 'redemptions';
          showToast(
            res?.localOnly
              ? `兑换成功！「${fallbackRed.couponTitle}」已放入核销单 🎟️`
              : `兑换成功！已通知对方 iPhone 等 TA 核销兑现 🎟️`,
            'success'
          );
        } catch (err) {
          showToast(err?.message || '兑换失败，请检查积分余额', 'error');
        } finally {
          busyKey = '';
          render();
        }
      });
    }
  });

  render();

  return { render };
}
