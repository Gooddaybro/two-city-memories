import { escapeHtml, showToast } from './ui.js';
import { triggerWishConfetti } from './effects.js';
import { getPartnerMeta } from '../utils/stage3-logic.js';
import {
  QUICK_PROMPTS,
  buildClientContext,
  normalizeActionCard,
  validateEditableActionPayload,
  isoToDateTimeLocal,
  formatQuotaBadge,
  getAssistantGreeting
} from '../utils/stage4-agent-logic.js';

const WEATHER_CACHE_KEY = 'two_city_weather_cache_v1';

function readCachedWeather() {
  try {
    const raw = window.sessionStorage.getItem(WEATHER_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.data || null;
  } catch {
    return null;
  }
}

function formatMessageHtml(text) {
  const escaped = escapeHtml(String(text || ''));
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, '<strong class="font-bold text-[var(--text-primary)]">$1</strong>')
    .replace(/`([^`]+)`/g, '<code class="px-1 py-0.5 rounded bg-white/10 font-mono text-[11px]">$1</code>')
    .replace(/\n/g, '<br>');
}

function renderActionCardHtml(msgId, rawCard, isStreamingMsg) {
  const card = normalizeActionCard(rawCard);
  if (!card) return '';
  const locked = card.status !== 'pending';
  const disabledAttr = locked || isStreamingMsg ? 'disabled' : '';
  const p = card.payload;

  const statusTag =
    card.status === 'confirmed'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-400/30">✓ 已执行</span>'
      : card.status === 'dismissed'
      ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-white/5 text-[var(--text-muted)] border border-[var(--border-subtle)]">已忽略</span>'
      : '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-[var(--accent-gold)] border border-[var(--border-color)]">可编辑确认</span>';

  let fieldsHtml = '';
  let confirmBtnLabel = '确认执行';

  if (card.type === 'add_wish') {
    confirmBtnLabel = '⭐ 确认加入心愿单';
    fieldsHtml = `
      <div class="space-y-2 text-xs">
        <div>
          <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">心愿内容（可直接修改）</label>
          <input type="text" name="text" maxlength="120" value="${escapeHtml(p.text)}" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
        </div>
        <div class="flex items-center gap-2">
          <input type="text" name="tagsText" value="${escapeHtml((p.tags || []).join('，'))}" placeholder="标签，逗号分隔" ${disabledAttr} class="app-input flex-1 rounded-xl px-2.5 py-1.5 text-xs">
          <label class="inline-flex items-center gap-1.5 text-[11px] font-mono text-[var(--text-secondary)] shrink-0 cursor-pointer">
            <input type="checkbox" name="pinned" ${p.pinned ? 'checked' : ''} ${disabledAttr} class="accent-amber-400">
            <span>置顶</span>
          </label>
        </div>
      </div>
    `;
  } else if (card.type === 'update_mood') {
    confirmBtnLabel = '✨ 确认更新心情';
    fieldsHtml = `
      <div class="space-y-2 text-xs">
        <div class="grid grid-cols-[64px_1fr] gap-2">
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">表情</label>
            <input type="text" name="icon" maxlength="8" value="${escapeHtml(p.icon)}" ${disabledAttr} class="app-input w-full rounded-xl px-2 py-1.5 text-center text-sm">
          </div>
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">心情标签</label>
            <input type="text" name="label" maxlength="20" value="${escapeHtml(p.label)}" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
          </div>
        </div>
        <div>
          <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">补充一句短状态</label>
          <input type="text" name="note" maxlength="40" value="${escapeHtml(p.note)}" placeholder="写一句给对方看的小状态..." ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
        </div>
      </div>
    `;
  } else if (card.type === 'send_signal') {
    confirmBtnLabel = '💬 确认发给 TA（含推送）';
    fieldsHtml = `
      <div class="space-y-2 text-xs">
        <div class="grid grid-cols-[64px_1fr] gap-2">
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">图标</label>
            <input type="text" name="icon" maxlength="8" value="${escapeHtml(p.icon)}" ${disabledAttr} class="app-input w-full rounded-xl px-2 py-1.5 text-center text-sm">
          </div>
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">消息标题</label>
            <input type="text" name="label" maxlength="20" value="${escapeHtml(p.label)}" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
          </div>
        </div>
        <div>
          <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">悄悄话正文（≤ 300 字）</label>
          <textarea name="note" rows="3" maxlength="300" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs resize-none">${escapeHtml(p.note)}</textarea>
        </div>
      </div>
    `;
  } else if (card.type === 'create_capsule') {
    confirmBtnLabel = '🔥 确认火漆封存';
    const localDt = isoToDateTimeLocal(p.unlockAt);
    fieldsHtml = `
      <div class="space-y-2 text-xs">
        <div class="grid grid-cols-[1fr_92px] gap-2">
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">信封标题</label>
            <input type="text" name="title" maxlength="60" value="${escapeHtml(p.title)}" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
          </div>
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">火漆印章</label>
            <select name="sealStyle" ${disabledAttr} class="app-input w-full rounded-xl px-2 py-1.5 text-xs">
              <option value="08·08" ${p.sealStyle === '08·08' ? 'selected' : ''}>08·08</option>
              <option value="🐶×🐷" ${p.sealStyle === '🐶×🐷' ? 'selected' : ''}>🐶×🐷</option>
              <option value="🚄" ${p.sealStyle === '🚄' ? 'selected' : ''}>🚄</option>
            </select>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">拆封前暗号提示</label>
            <input type="text" name="teaserHint" maxlength="80" value="${escapeHtml(p.teaserHint)}" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs">
          </div>
          <div>
            <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">解锁时间</label>
            <input type="datetime-local" name="unlockAtLocal" value="${escapeHtml(localDt)}" ${disabledAttr} class="app-input w-full rounded-xl px-2 py-1.5 text-xs">
          </div>
        </div>
        <div>
          <label class="block text-[10px] font-mono text-[var(--text-muted)] mb-1">胶囊正文（未到期前服务端严格加密屏蔽）</label>
          <textarea name="body" rows="4" maxlength="4000" ${disabledAttr} class="app-input w-full rounded-xl px-2.5 py-2 text-xs font-serif leading-relaxed">${escapeHtml(p.body)}</textarea>
        </div>
      </div>
    `;
  }

  const footerHtml = locked
    ? ''
    : `
      <div class="flex items-center justify-end gap-2 pt-2.5">
        <button type="button" data-action-dismiss class="px-3 py-1.5 rounded-xl text-[11px] font-mono text-[var(--text-muted)] hover:text-[var(--text-primary)] transition" ${disabledAttr}>
          忽略
        </button>
        <button type="button" data-action-confirm class="px-3.5 py-1.5 rounded-xl text-[11px] font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 transition disabled:opacity-50" ${disabledAttr}>
          ${confirmBtnLabel}
        </button>
      </div>
    `;

  return `
    <div
      class="assistant-action-card space-y-2.5 mt-2"
      data-action-card
      data-msg-id="${escapeHtml(msgId)}"
      data-action-id="${escapeHtml(card.id)}"
      data-action-type="${escapeHtml(card.type)}"
      data-status="${escapeHtml(card.status)}"
    >
      <div class="flex items-center justify-between gap-2">
        <span class="font-serif text-xs font-bold text-[var(--text-primary)]">${escapeHtml(card.title)}</span>
        ${statusTag}
      </div>
      ${fieldsHtml}
      ${footerHtml}
    </div>
  `;
}

export function initAssistantModule(store, cloud, { requireIdentity } = {}) {
  const toggleBtn = document.getElementById('assistantToggleBtn');
  const drawer = document.getElementById('assistantDrawer');
  const backdrop = document.getElementById('assistantBackdrop');
  const closeBtn = document.getElementById('assistantCloseBtn');
  const clearBtn = document.getElementById('assistantClearBtn');

  const identityPill = document.getElementById('assistantIdentityPill');
  const modelBadge = document.getElementById('assistantModelBadge');
  const quotaBadge = document.getElementById('assistantQuotaBadge');

  const authGate = document.getElementById('assistantAuthGate');
  const claimBtn = document.getElementById('assistantClaimBtn');
  const chatBody = document.getElementById('assistantChatBody');
  const messagesEl = document.getElementById('assistantMessages');
  const statusStrip = document.getElementById('assistantStatusStrip');
  const statusText = document.getElementById('assistantStatusText');
  const quickPromptsEl = document.getElementById('assistantQuickPrompts');

  const form = document.getElementById('assistantForm');
  const input = document.getElementById('assistantInput');
  const sendBtn = document.getElementById('assistantSendBtn');
  const stopBtn = document.getElementById('assistantStopBtn');

  let isOpen = false;
  let loadedPartner = null;
  let historyLoading = false;
  let isStreaming = false;
  let abortCtrl = null;
  let quotaState = null;
  let messages = []; // { id, role, content, actions, streaming?, error?, retryPrompt? }

  const scrollToBottom = () => {
    if (!messagesEl) return;
    window.requestAnimationFrame(() => {
      messagesEl.scrollTop = messagesEl.scrollHeight;
    });
  };

  const setStatus = (text = '') => {
    if (!statusStrip || !statusText) return;
    if (text) {
      statusText.textContent = text;
      statusStrip.classList.remove('hidden');
    } else {
      statusStrip.classList.add('hidden');
    }
  };

  const updateComposerBusy = (busy) => {
    isStreaming = busy;
    sendBtn?.classList.toggle('hidden', busy);
    stopBtn?.classList.toggle('hidden', !busy);
    if (input) input.disabled = busy;
  };

  const renderHeaderAndGate = () => {
    const id = cloud.getIdentity();
    const hasCloudToken = Boolean(id?.token);

    if (identityPill) {
      if (id) {
        const meta = getPartnerMeta(id.partner);
        identityPill.textContent = `${meta.emoji} ${meta.nickname}私密会话`;
      } else {
        identityPill.textContent = '未认领身份';
      }
    }

    if (clearBtn) {
      clearBtn.classList.toggle('hidden', !hasCloudToken);
    }

    authGate?.classList.toggle('hidden', hasCloudToken);
    chatBody?.classList.toggle('hidden', !hasCloudToken);

    if (!hasCloudToken) {
      if (quotaBadge) {
        quotaBadge.textContent = '认领后查看今日额度';
        quotaBadge.dataset.level = 'normal';
      }
      return;
    }

    const formatted = formatQuotaBadge(quotaState);
    if (modelBadge) modelBadge.textContent = formatted.modelLabel;
    if (quotaBadge) {
      quotaBadge.textContent = formatted.text;
      quotaBadge.dataset.level = formatted.level;
    }
  };

  const renderQuickPrompts = () => {
    if (!quickPromptsEl) return;
    quickPromptsEl.innerHTML = QUICK_PROMPTS.map(
      (item) => `
        <button
          type="button"
          data-quick-prompt="${escapeHtml(item.id)}"
          class="assistant-chip font-sans"
        >
          ${escapeHtml(item.label)}
        </button>
      `
    ).join('');
  };

  const renderMessages = () => {
    if (!messagesEl) return;
    const id = cloud.getIdentity();

    if (historyLoading) {
      messagesEl.innerHTML = `
        <div class="py-12 text-center text-xs font-mono text-[var(--text-muted)]">
          正在为你打开私密信箱…
        </div>
      `;
      return;
    }

    if (!messages.length) {
      const greeting = getAssistantGreeting(id?.partner);
      messagesEl.innerHTML = `
        <div class="assistant-msg-ai rounded-2xl p-4 space-y-2.5 text-xs sm:text-sm leading-relaxed">
          <div class="flex items-center gap-1.5 text-[11px] font-mono text-[var(--accent-gold)]">
            <span>✉️</span>
            <span>双城小邮差</span>
          </div>
          <p class="font-serif text-[var(--text-primary)] leading-relaxed">${escapeHtml(greeting)}</p>
          <p class="text-[11px] text-[var(--text-muted)]">
            你可以直接发消息，或点下方快捷指令试试——写心愿、换心情、发悄悄话、封存时光胶囊都会先出可编辑卡片，由你确认后再执行。
          </p>
        </div>
      `;
      return;
    }

    messagesEl.innerHTML = messages
      .map((msg) => {
        if (msg.role === 'user') {
          return `
            <div class="flex justify-end">
              <div class="assistant-msg-user max-w-[85%] rounded-2xl rounded-tr-md px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed break-words">
                ${formatMessageHtml(msg.content)}
              </div>
            </div>
          `;
        }

        const cursorHtml = msg.streaming ? '<span class="assistant-cursor"></span>' : '';
        const bodyHtml = msg.content
          ? formatMessageHtml(msg.content) + cursorHtml
          : msg.streaming
          ? '<span class="text-[var(--text-muted)] text-xs">小邮差正在落笔…</span><span class="assistant-cursor"></span>'
          : '';

        const actionsHtml = Array.isArray(msg.actions) && msg.actions.length
          ? msg.actions.map((act) => renderActionCardHtml(msg.id, act, Boolean(msg.streaming))).join('')
          : '';

        const retryHtml = msg.error && msg.retryPrompt
          ? `
            <div class="mt-2 pt-2 border-t border-rose-400/20 flex items-center justify-between gap-2">
              <span class="text-[11px] text-rose-300">${escapeHtml(msg.error)}</span>
              <button type="button" data-retry-prompt="${escapeHtml(msg.retryPrompt)}" class="px-2.5 py-1 rounded-lg text-[11px] font-mono bg-rose-500/20 text-rose-200 hover:bg-rose-500/30 transition shrink-0">
                重试
              </button>
            </div>
          `
          : '';

        return `
          <div class="flex justify-start">
            <div class="assistant-msg-ai max-w-[92%] w-full rounded-2xl rounded-tl-md px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed break-words">
              <div class="text-[10px] font-mono text-[var(--accent-gold)] mb-1 flex items-center justify-between">
                <span>✉️ 双城小邮差</span>
                ${msg.model ? `<span class="text-[var(--text-muted)]">${escapeHtml(msg.model)}</span>` : ''}
              </div>
              <div class="text-[var(--text-secondary)] leading-relaxed">${bodyHtml}</div>
              ${actionsHtml}
              ${retryHtml}
            </div>
          </div>
        `;
      })
      .join('');

    scrollToBottom();
  };

  const loadHistory = async (force = false) => {
    const id = cloud.getIdentity();
    if (!id?.token) {
      loadedPartner = null;
      messages = [];
      quotaState = null;
      renderHeaderAndGate();
      return;
    }
    if (!force && loadedPartner === id.partner && messages.length) {
      renderHeaderAndGate();
      return;
    }

    historyLoading = true;
    renderHeaderAndGate();
    renderMessages();

    try {
      const res = await cloud.fetchAgentHistory();
      loadedPartner = id.partner;
      messages = Array.isArray(res.messages) ? res.messages : [];
      quotaState = res.quota || quotaState;
    } catch (err) {
      showToast(err?.message || '拉取小邮差记录失败', 'error');
    } finally {
      historyLoading = false;
      renderHeaderAndGate();
      renderMessages();
    }
  };

  const sendMessage = async (rawText) => {
    const text = String(rawText || '').trim();
    if (!text || isStreaming) return;

    const id = cloud.getIdentity();
    if (!id?.token) {
      requireIdentity?.(() => loadHistory(true));
      return;
    }

    if (quotaState && Number(quotaState.remainingToday) <= 0) {
      showToast(`今天已聊满 ${quotaState.dailyLimit} 次啦，明天零点自动恢复~`, 'error');
      return;
    }

    const tempUserMsg = {
      id: `local_u_${Date.now()}`,
      role: 'user',
      content: text,
      actions: []
    };
    const aiMsg = {
      id: `local_a_${Date.now()}`,
      role: 'assistant',
      content: '',
      actions: [],
      streaming: true,
      model: quotaState?.model || ''
    };

    messages.push(tempUserMsg, aiMsg);
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }
    updateComposerBusy(true);
    setStatus('小邮差正在阅读你的来信…');
    renderMessages();

    abortCtrl = new AbortController();
    const clientContext = buildClientContext(store.getState(), readCachedWeather());

    try {
      await cloud.streamAgentChat({
        message: text,
        clientContext,
        signal: abortCtrl.signal,
        onEvent: ({ event, data }) => {
          if (event === 'status') {
            setStatus(data?.text || '正在整理双城记忆…');
          } else if (event === 'delta') {
            setStatus('');
            aiMsg.content += String(data?.content || '');
            renderMessages();
          } else if (event === 'action') {
            const card = normalizeActionCard(data);
            if (card) {
              aiMsg.actions.push(card);
              renderMessages();
            }
          } else if (event === 'done') {
            if (data?.messageId) aiMsg.id = data.messageId;
            if (data?.model) aiMsg.model = data.model;
            if (data?.quota) quotaState = data.quota;
            aiMsg.streaming = false;
            setStatus('');
            renderHeaderAndGate();
            renderMessages();
          } else if (event === 'error') {
            aiMsg.streaming = false;
            aiMsg.error = data?.message || '小邮差暂时开小差了';
            aiMsg.retryPrompt = text;
            if (data?.quota) quotaState = data.quota;
            setStatus('');
            renderHeaderAndGate();
            renderMessages();
          }
        }
      });
    } catch (err) {
      aiMsg.streaming = false;
      if (err?.name === 'AbortError') {
        if (!aiMsg.content) aiMsg.content = '（已停止本次生成）';
      } else {
        if (err?.quota) quotaState = err.quota;
        aiMsg.error = err?.message || '网络波动，暂时连不上双城小邮差';
        aiMsg.retryPrompt = text;
        showToast(aiMsg.error, 'error');
      }
      renderHeaderAndGate();
      renderMessages();
    } finally {
      aiMsg.streaming = false;
      abortCtrl = null;
      setStatus('');
      updateComposerBusy(false);
      renderMessages();
    }
  };

  const readCardFormValues = (cardEl) => {
    const getVal = (name) => cardEl.querySelector(`[name="${name}"]`)?.value ?? '';
    const getChecked = (name) => Boolean(cardEl.querySelector(`[name="${name}"]`)?.checked);
    const type = cardEl.dataset.actionType;

    if (type === 'add_wish') {
      return {
        text: getVal('text'),
        tagsText: getVal('tagsText'),
        pinned: getChecked('pinned')
      };
    }
    if (type === 'update_mood') {
      return { icon: getVal('icon'), label: getVal('label'), note: getVal('note') };
    }
    if (type === 'send_signal') {
      return { icon: getVal('icon'), label: getVal('label'), note: getVal('note') };
    }
    if (type === 'create_capsule') {
      return {
        title: getVal('title'),
        sealStyle: getVal('sealStyle'),
        teaserHint: getVal('teaserHint'),
        unlockAtLocal: getVal('unlockAtLocal'),
        body: getVal('body')
      };
    }
    return {};
  };

  const markCardStatusInState = (msgId, actionId, status, finalPayload) => {
    const targetMsg = messages.find((m) => m.id === msgId);
    if (!targetMsg || !Array.isArray(targetMsg.actions)) return;
    targetMsg.actions = targetMsg.actions.map((act) =>
      act.id === actionId
        ? { ...act, status, ...(finalPayload ? { payload: finalPayload } : {}) }
        : act
    );
    renderMessages();
  };

  const executeActionCard = async (cardEl, triggerBtn) => {
    const msgId = cardEl.dataset.msgId;
    const actionId = cardEl.dataset.actionId;
    const type = cardEl.dataset.actionType;
    const id = cloud.getIdentity();
    if (!id?.token) {
      requireIdentity?.();
      return;
    }

    const rawValues = readCardFormValues(cardEl);
    const check = validateEditableActionPayload(type, rawValues);
    if (!check.ok) {
      showToast(check.error, 'error');
      return;
    }

    const payload = check.payload;
    if (triggerBtn) triggerBtn.disabled = true;

    try {
      if (type === 'add_wish') {
        const newWish = {
          id: `w_${Date.now()}`,
          text: payload.text,
          done: false,
          pinned: payload.pinned,
          author: id.partner,
          createdAt: new Date().toISOString().slice(0, 10),
          doneAt: null,
          tags: payload.tags
        };
        store.update((draft) => {
          draft.wishes.push(newWish);
        });
        await cloud.pushWishAdd(newWish);
        triggerWishConfetti(triggerBtn);
        showToast('已加入双城心愿单并通知 TA ⭐', 'success');
      } else if (type === 'update_mood') {
        const nextMood = {
          icon: payload.icon,
          label: payload.label,
          note: payload.note,
          updatedAt: new Date().toISOString()
        };
        store.update((draft) => {
          draft.moods[id.partner] = nextMood;
        });
        await cloud.pushMood(nextMood);
        showToast('今日心情已更新并同步给 TA ✨', 'success');
      } else if (type === 'send_signal') {
        const sigRow = {
          id: `sig_${Date.now()}`,
          from: id.partner,
          presetId: 'custom',
          icon: payload.icon,
          label: payload.label,
          note: payload.note,
          huggedBack: false,
          createdAt: new Date().toISOString()
        };
        const res = await cloud.pushSignal({ ...sigRow, sound: 'bell' });
        store.update((draft) => {
          draft.signals.unshift(sigRow);
          if (draft.signalStats) {
            draft.signalStats = {
              ...draft.signalStats,
              total: Math.max(draft.signals.length, (Number(draft.signalStats.total) || 0) + 1),
              weekly: (Number(draft.signalStats.weekly) || 0) + 1
            };
          }
        });
        const barkTip = res?.push?.sent ? '（已秒推到对方 iPhone）' : '';
        showToast(`悄悄话已飞向对方${barkTip} 💌`, 'success');
      } else if (type === 'create_capsule') {
        const targetPartner = id.partner === 'beijing' ? 'lyg' : 'beijing';
        const cap = {
          id: `cap_${Date.now()}`,
          from: id.partner,
          to: targetPartner,
          title: payload.title,
          sealStyle: payload.sealStyle,
          teaserHint: payload.teaserHint,
          unlockAt: payload.unlockAt,
          body: payload.body,
          isLocked: Date.now() < Date.parse(payload.unlockAt),
          createdAt: new Date().toISOString(),
          openedAt: null,
          receipt: null
        };
        await cloud.pushCapsuleCreate(cap);
        store.update((draft) => {
          draft.capsules.unshift(cap);
        });
        showToast('火漆时光胶囊已封存寄出 🔥', 'success');
      }

      markCardStatusInState(msgId, actionId, 'confirmed', payload);
      await cloud
        .updateAgentActionStatus({
          messageId: msgId,
          actionId,
          status: 'confirmed',
          finalPayload: payload
        })
        .catch(() => {
          // Non-fatal: write already succeeded in primary tables
        });
    } catch (err) {
      if (triggerBtn) triggerBtn.disabled = false;
      showToast(err?.message || '执行失败，请稍后重试', 'error');
    }
  };

  const openDrawer = () => {
    isOpen = true;
    drawer?.classList.remove('hidden');
    renderHeaderAndGate();
    renderMessages();
    if (cloud.getIdentity()?.token) {
      loadHistory(false);
      window.setTimeout(() => input?.focus(), 80);
    }
  };

  const closeDrawer = () => {
    isOpen = false;
    drawer?.classList.add('hidden');
  };

  // Wire UI Events
  toggleBtn?.addEventListener('click', () => {
    if (isOpen) closeDrawer();
    else openDrawer();
  });
  closeBtn?.addEventListener('click', closeDrawer);
  backdrop?.addEventListener('click', closeDrawer);

  claimBtn?.addEventListener('click', () => {
    requireIdentity?.(() => loadHistory(true));
  });

  clearBtn?.addEventListener('click', async () => {
    if (isStreaming) return;
    if (messages.length && !window.confirm('要开启一段全新的私密对话吗？（今日已用额度不会重置）')) {
      return;
    }
    try {
      const res = await cloud.clearAgentHistory();
      messages = [];
      if (res?.quota) quotaState = res.quota;
      renderHeaderAndGate();
      renderMessages();
      showToast('已为你开启全新对话 ✉️', 'success');
    } catch (err) {
      showToast(err?.message || '清空对话失败', 'error');
    }
  });

  quickPromptsEl?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-quick-prompt]');
    if (!btn || isStreaming) return;
    const item = QUICK_PROMPTS.find((p) => p.id === btn.dataset.quickPrompt);
    if (!item) return;
    if (item.mode === 'send') {
      sendMessage(item.prompt);
    } else if (input) {
      input.value = item.prompt;
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
      input.style.height = 'auto';
      input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
    }
  });

  messagesEl?.addEventListener('click', async (e) => {
    const retryBtn = e.target.closest('[data-retry-prompt]');
    if (retryBtn && !isStreaming) {
      const retryPrompt = retryBtn.getAttribute('data-retry-prompt');
      if (retryPrompt) {
        // Remove the failed assistant placeholder + preceding user message before retrying
        if (messages.length >= 2 && messages[messages.length - 1].error) {
          messages.splice(messages.length - 2, 2);
        }
        sendMessage(retryPrompt);
      }
      return;
    }

    const confirmBtn = e.target.closest('[data-action-confirm]');
    if (confirmBtn) {
      const cardEl = confirmBtn.closest('[data-action-card]');
      if (cardEl) await executeActionCard(cardEl, confirmBtn);
      return;
    }

    const dismissBtn = e.target.closest('[data-action-dismiss]');
    if (dismissBtn) {
      const cardEl = dismissBtn.closest('[data-action-card]');
      if (!cardEl) return;
      const msgId = cardEl.dataset.msgId;
      const actionId = cardEl.dataset.actionId;
      markCardStatusInState(msgId, actionId, 'dismissed');
      cloud
        .updateAgentActionStatus({ messageId: msgId, actionId, status: 'dismissed' })
        .catch(() => {});
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    sendMessage(input?.value || '');
  });

  input?.addEventListener('input', () => {
    input.style.height = 'auto';
    input.style.height = `${Math.min(input.scrollHeight, 112)}px`;
  });

  input?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      sendMessage(input.value);
    }
  });

  stopBtn?.addEventListener('click', () => {
    abortCtrl?.abort();
  });

  cloud.onStatusChange(() => {
    const id = cloud.getIdentity();
    if (!id?.token) {
      loadedPartner = null;
      messages = [];
      quotaState = null;
      renderHeaderAndGate();
      renderMessages();
    } else if (isOpen && loadedPartner !== id.partner) {
      loadHistory(true);
    } else {
      renderHeaderAndGate();
    }
  });

  renderQuickPrompts();
  renderHeaderAndGate();

  return {
    openDrawer,
    closeDrawer
  };
}
