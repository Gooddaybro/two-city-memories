import { escapeHtml, showToast } from './ui.js';
import {
  MOOD_PRESETS,
  SIGNAL_PRESETS,
  getPartnerMeta
} from '../utils/stage3-logic.js';
import {
  SIGNAL_NOTE_MAX_LENGTH,
  normalizeSignalNote,
  parseSignalDeepLink,
  mergePaginatedSignals,
  resolveSignalStats
} from '../utils/stage5-signal-logic.js';

const COLLAPSED_LIMIT = 5;

function formatShortTime(iso) {
  if (!iso) return '刚刚';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '刚刚';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const prefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}-` : '';
  return `${prefix}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initSignalsModule(store, cloud) {
  const identityBtn = document.getElementById('identityBadgeBtn');
  const syncModeBadge = document.getElementById('cloudSyncModeBadge');
  const manualSyncBtn = document.getElementById('manualCloudSyncBtn');

  // Claim Modal
  const claimModal = document.getElementById('claimIdentityModal');
  const claimPartnerRadios = Array.from(document.querySelectorAll('input[name="claimPartner"]'));
  const claimPasscodeInput = document.getElementById('claimPasscodeInput');
  const claimErrorEl = document.getElementById('claimErrorText');
  const claimSubmitBtn = document.getElementById('claimSubmitBtn');
  const claimLogoutBtn = document.getElementById('claimLogoutBtn');

  // Mood Modal
  const moodModal = document.getElementById('moodModal');
  const moodPresetsGrid = document.getElementById('moodPresetsGrid');
  const moodCustomNoteInput = document.getElementById('moodCustomNoteInput');
  const saveMoodBtn = document.getElementById('saveMoodBtn');

  // Signal Launcher & Heartbeat Wall
  const signalBaseCard = document.getElementById('signalBaseCard');
  const signalComposeForm = document.getElementById('signalComposeForm');
  const signalPresetBar = document.getElementById('signalPresetBar');
  const signalNoteInput = document.getElementById('signalNoteInput');
  const signalCharCount = document.getElementById('signalCharCount');
  const signalPulseStage = document.getElementById('signalPulseStage');
  const signalWeeklyEl = document.getElementById('signalWeeklyCount');
  const signalTotalEl = document.getElementById('signalTotalCount');
  const signalWallTitleEl = document.getElementById('signalWallTitle');
  const signalFilterBar = document.getElementById('signalFilterBar');
  const signalPartnerFilters = document.getElementById('signalPartnerFilters');
  const signalSearchInput = document.getElementById('signalSearchInput');
  const clearSignalSearchBtn = document.getElementById('clearSignalSearchBtn');
  const signalWallEl = document.getElementById('signalWallList');
  const signalPaginationBar = document.getElementById('signalPaginationBar');
  const toggleWallBtn = document.getElementById('toggleSignalWallBtn');
  const footerAdminControls = document.getElementById('footerAdminControls');

  let pendingAction = null;
  let selectedMoodId = MOOD_PRESETS[0].id;
  let lastLocalPokeAt = 0;
  let wallExpanded = false;

  // Pagination & Filter state
  let filterFrom = 'all';
  let searchQuery = '';
  let filteredSignals = [];
  let filteredHasMore = false;
  let filteredNextCursor = null;
  let filteredTotalMatched = null;
  let isLoadingMore = false;
  let isFilterLoading = false;
  let searchDebounceTimer = null;
  let filterRequestSeq = 0;

  // Deep link state
  let highlightedSid = null;
  let highlightTimer = null;
  let pendingDeepLink = null;

  const isFilterActive = () => filterFrom !== 'all' || searchQuery.length > 0;

  const autoResizeInput = () => {
    if (!signalNoteInput) return;
    signalNoteInput.style.height = 'auto';
    signalNoteInput.style.height = `${Math.min(signalNoteInput.scrollHeight, 120)}px`;

    const len = signalNoteInput.value.length;
    if (signalCharCount) {
      const showCount = len >= 180;
      signalCharCount.classList.toggle('hidden', !showCount);
      signalNoteInput.classList.toggle('pb-5', showCount);
      signalNoteInput.classList.toggle('pb-2.5', !showCount);
      if (showCount) {
        signalCharCount.textContent = `${len}/${SIGNAL_NOTE_MAX_LENGTH}`;
        signalCharCount.classList.toggle('text-amber-400', len >= 270);
        signalCharCount.classList.toggle('text-[var(--text-muted)]', len < 270);
      }
    }
  };

  const syncFilterControls = () => {
    if (signalPartnerFilters) {
      signalPartnerFilters.querySelectorAll('[data-signal-from]').forEach((btn) => {
        const val = btn.getAttribute('data-signal-from');
        btn.classList.toggle('active', val === filterFrom);
      });
    }
    if (clearSignalSearchBtn) {
      clearSignalSearchBtn.classList.toggle('hidden', !searchQuery);
    }
  };

  const resetFilterState = () => {
    filterFrom = 'all';
    searchQuery = '';
    filteredSignals = [];
    filteredHasMore = false;
    filteredNextCursor = null;
    filteredTotalMatched = null;
    isFilterLoading = false;
    if (signalSearchInput) signalSearchInput.value = '';
    syncFilterControls();
  };

  const updateIdentityBadge = () => {
    const id = cloud.getIdentity();
    if (identityBtn) {
      if (id) {
        const meta = getPartnerMeta(id.partner);
        identityBtn.innerHTML = `<span>${meta.emoji}</span><span class="hidden sm:inline">${escapeHtml(meta.name)}</span>`;
        identityBtn.classList.add('border-[var(--border-color)]', 'text-[var(--accent-gold)]');
      } else {
        identityBtn.innerHTML = `<span>🔑</span><span class="hidden sm:inline">认领身份</span>`;
        identityBtn.classList.remove('border-[var(--border-color)]', 'text-[var(--accent-gold)]');
      }
    }

    if (footerAdminControls) {
      footerAdminControls.classList.toggle('hidden', !id);
    }

    if (signalNoteInput) {
      if (id) {
        const meta = getPartnerMeta(id.partner);
        const other = getPartnerMeta(id.partner === 'beijing' ? 'lyg' : 'beijing');
        signalNoteInput.placeholder = `${meta.emoji} 以${meta.nickname}身份给${other.nickname}发一句话（支持多行，最多 300 字）...`;
      } else {
        signalNoteInput.placeholder = '认领小狗/小猪后，直接输入想对 TA 说的话...';
      }
    }

    if (syncModeBadge) {
      if (cloud.isCloudConfigured()) {
        if (!cloud.isPrivateUnlocked()) {
          syncModeBadge.textContent = cloud.authExpired ? '🔒 口令已更新 · 请重新认领' : '🔒 游客预览 · 认领解锁云端';
        } else {
          syncModeBadge.textContent = cloud.online ? '☁️ 云端同步 · Bark 就绪' : '☁️ 云端重连中';
        }
      } else {
        syncModeBadge.textContent = '✨ 本地体验模式';
      }
    }

    if (claimLogoutBtn) {
      claimLogoutBtn.classList.toggle('hidden', !id);
    }
  };

  const openClaimModal = (afterClaim = null) => {
    pendingAction = afterClaim;
    const current = cloud.getIdentity();
    if (current) {
      claimPartnerRadios.forEach((r) => {
        r.checked = r.value === current.partner;
      });
    }
    if (claimPasscodeInput) claimPasscodeInput.value = '';
    claimErrorEl?.classList.add('hidden');
    claimModal?.classList.remove('hidden');
    window.setTimeout(() => claimPasscodeInput?.focus(), 60);
  };

  const closeClaimModal = () => {
    claimModal?.classList.add('hidden');
    pendingAction = null;
  };

  const requireIdentity = (callback) => {
    const id = cloud.getIdentity();
    if (id) {
      callback(id.partner);
      return true;
    }
    showToast('请先输入密码认领「小狗」或「小猪」身份');
    openClaimModal(callback);
    return false;
  };

  const renderMoodPresets = () => {
    if (!moodPresetsGrid) return;
    moodPresetsGrid.innerHTML = MOOD_PRESETS.map((m) => {
      const active = m.id === selectedMoodId;
      return `
        <button type="button" data-mood-preset="${escapeHtml(m.id)}" class="p-3 rounded-2xl border text-left transition flex items-center gap-2.5 ${
          active
            ? 'border-[var(--accent-gold)] bg-amber-500/15 text-[var(--text-primary)]'
            : 'border-[var(--border-subtle)] bg-white/5 text-[var(--text-secondary)] hover:border-[var(--border-color)]'
        }">
          <span class="text-lg">${m.icon}</span>
          <span class="text-xs font-sans font-medium">${escapeHtml(m.label)}</span>
        </button>
      `;
    }).join('');
  };

  const openMoodModal = () => {
    requireIdentity((partner) => {
      const cur = store.getState().moods?.[partner];
      const matched = MOOD_PRESETS.find((m) => m.label === cur?.label);
      selectedMoodId = matched ? matched.id : MOOD_PRESETS[0].id;
      renderMoodPresets();
      if (moodCustomNoteInput) moodCustomNoteInput.value = cur?.note || '';
      moodModal?.classList.remove('hidden');
    });
  };

  const closeMoodModal = () => {
    moodModal?.classList.add('hidden');
  };

  const triggerPulseEffect = (fromPartner, label) => {
    if (!signalPulseStage) return;
    const sender = getPartnerMeta(fromPartner);
    const receiver = getPartnerMeta(fromPartner === 'beijing' ? 'lyg' : 'beijing');
    signalPulseStage.innerHTML = `
      <div class="signal-pulse-banner flex items-center justify-center gap-2 text-xs font-mono text-[var(--accent-gold)] py-1.5">
        <span>${sender.emoji} ${escapeHtml(sender.city)}</span>
        <span class="signal-wave-line">━━ ✦ ${escapeHtml(label)} ✦ ━━▸</span>
        <span>${receiver.emoji} ${escapeHtml(receiver.city)}</span>
      </div>
    `;
    window.setTimeout(() => {
      if (signalPulseStage) signalPulseStage.innerHTML = '';
    }, 2600);
  };

  const loadFilteredSignals = async ({ reset = true } = {}) => {
    if (!isFilterActive()) {
      filteredSignals = [];
      filteredHasMore = false;
      filteredNextCursor = null;
      filteredTotalMatched = null;
      isFilterLoading = false;
      render();
      return;
    }

    const privateUnlocked = cloud.isPrivateUnlocked();
    if (!privateUnlocked) return;

    // Local/offline mode fallback filtering
    if (!cloud.isCloudConfigured()) {
      const all = store.getState().signals || [];
      const qLower = searchQuery.toLowerCase();
      filteredSignals = all.filter((s) => {
        if (filterFrom !== 'all' && s.from !== filterFrom) return false;
        if (!qLower) return true;
        return (
          String(s.note || '').toLowerCase().includes(qLower) ||
          String(s.label || '').toLowerCase().includes(qLower)
        );
      });
      filteredHasMore = false;
      filteredNextCursor = null;
      filteredTotalMatched = filteredSignals.length;
      isFilterLoading = false;
      render();
      return;
    }

    const seq = ++filterRequestSeq;
    if (reset) {
      isFilterLoading = true;
      filteredNextCursor = null;
    } else {
      isLoadingMore = true;
    }
    render();

    try {
      const res = await cloud.fetchSignalsPage({
        before: reset ? '' : filteredNextCursor || '',
        limit: 30,
        from: filterFrom === 'all' ? '' : filterFrom,
        q: searchQuery
      });
      if (seq !== filterRequestSeq) return;
      const incoming = Array.isArray(res?.signals) ? res.signals : [];
      filteredSignals = reset ? incoming : mergePaginatedSignals(filteredSignals, incoming);
      filteredHasMore = Boolean(res?.hasMore);
      filteredNextCursor = res?.nextCursor || (filteredSignals.length ? filteredSignals[filteredSignals.length - 1].createdAt : null);
      if (reset && Number.isFinite(Number(res?.totalMatched))) {
        filteredTotalMatched = Number(res.totalMatched);
      } else if (reset) {
        filteredTotalMatched = filteredSignals.length;
      }
    } catch (err) {
      if (seq === filterRequestSeq) {
        showToast(err?.message || '历史消息检索失败，请稍后重试', 'error');
      }
    } finally {
      if (seq === filterRequestSeq) {
        isFilterLoading = false;
        isLoadingMore = false;
        render();
      }
    }
  };

  const loadMoreUnfilteredSignals = async () => {
    if (isLoadingMore) return;
    const currentList = store.getState().signals || [];
    const oldest = currentList[currentList.length - 1];
    if (!oldest?.createdAt) return;

    isLoadingMore = true;
    render();
    try {
      const res = await cloud.fetchSignalsPage({
        before: oldest.createdAt,
        limit: 30
      });
      if (res?.localOnly) return;
      const incoming = Array.isArray(res?.signals) ? res.signals : [];
      cloud.hasPaginatedHistory = true;
      store.update((draft) => {
        const merged = mergePaginatedSignals(draft.signals, incoming);
        draft.signals = merged;
        const prevTotal = Number(draft.signalStats?.total) || 0;
        const prevWeekly = Number(draft.signalStats?.weekly) || 0;
        const hasMore = Boolean(res?.hasMore) && incoming.length > 0;
        draft.signalStats = {
          total: hasMore ? Math.max(prevTotal, merged.length + 1) : Math.max(prevTotal, merged.length),
          weekly: prevWeekly,
          hasMore
        };
      });
    } catch (err) {
      showToast(err?.message || '加载更早的回忆失败，请稍后重试', 'error');
    } finally {
      isLoadingMore = false;
      render();
    }
  };

  const renderSignalCardHtml = (s, myPartner) => {
    const sender = getPartnerMeta(s.from);
    const canHugBack = !s.huggedBack && (!myPartner || myPartner !== s.from);
    const highlightCls = highlightedSid === s.id ? 'signal-highlight-flash' : '';
    return `
      <div data-signal-card="${escapeHtml(s.id)}" class="p-3 rounded-xl bg-white/5 border border-[var(--border-subtle)] flex items-start justify-between gap-2.5 transition-colors ${highlightCls}">
        <div class="flex items-start gap-2.5 min-w-0">
          <span class="w-7 h-7 rounded-full border border-[var(--border-color)] bg-amber-500/10 flex items-center justify-center text-xs shrink-0">${sender.emoji}</span>
          <div class="min-w-0">
            <div class="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
              <span class="font-bold text-[var(--text-primary)]">${escapeHtml(sender.name)}</span>
              <span class="px-1.5 py-0.5 rounded-full text-[10px] border border-[var(--border-subtle)] text-[var(--accent-gold)]">${s.icon} ${escapeHtml(s.label)}</span>
              <span class="text-[10px] text-[var(--text-muted)]">${formatShortTime(s.createdAt)}</span>
            </div>
            ${s.note ? `<p class="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed break-words whitespace-pre-wrap">${escapeHtml(s.note)}</p>` : ''}
          </div>
        </div>
        <div class="shrink-0">
          ${
            s.huggedBack
              ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25">🫂 已回抱</span>'
              : canHugBack
                ? `<button type="button" data-hug-signal="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-full text-[10px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/15 transition">🫂 回抱</button>`
                : '<span class="text-[10px] font-mono text-[var(--text-muted)]">已送达</span>'
          }
        </div>
      </div>
    `;
  };

  const render = () => {
    updateIdentityBadge();
    syncFilterControls();

    if (signalPresetBar && !signalPresetBar.dataset.rendered) {
      signalPresetBar.dataset.rendered = '1';
      signalPresetBar.innerHTML = SIGNAL_PRESETS.map(
        (p) => `
        <button type="button" data-send-signal="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-[var(--border-subtle)] hover:border-[var(--accent-gold)] bg-white/5 hover:bg-amber-500/10 transition flex items-center justify-center gap-1.5 text-xs font-sans text-[var(--text-primary)] active:scale-95">
          <span class="text-sm">${p.icon}</span>
          <span>${escapeHtml(p.label)}</span>
        </button>
      `
      ).join('');
    }

    const privateUnlocked = cloud.isPrivateUnlocked();
    const state = store.getState();
    const signals = state.signals || [];
    const stats = resolveSignalStats(signals, state.signalStats);

    if (signalWeeklyEl) signalWeeklyEl.textContent = privateUnlocked ? `${stats.weekly} 次` : '-- 次';
    if (signalTotalEl) signalTotalEl.textContent = privateUnlocked ? `${stats.total} 次` : '-- 次';

    const myPartner = cloud.getIdentity()?.partner || null;
    const filtering = wallExpanded && isFilterActive();

    if (toggleWallBtn) {
      const canExpand = privateUnlocked && (stats.total > COLLAPSED_LIMIT || signals.length > COLLAPSED_LIMIT || wallExpanded);
      if (canExpand) {
        toggleWallBtn.classList.remove('hidden');
        toggleWallBtn.textContent = wallExpanded ? '收起 ▴' : `展开全部 (${stats.total}) ▾`;
      } else {
        toggleWallBtn.classList.add('hidden');
      }
    }

    if (signalFilterBar) {
      signalFilterBar.classList.toggle('hidden', !privateUnlocked || !wallExpanded);
    }

    if (signalWallEl) {
      signalWallEl.classList.toggle('max-h-[30rem]', wallExpanded);
      signalWallEl.classList.toggle('max-h-80', !wallExpanded);
    }

    if (signalWallTitleEl) {
      if (!privateUnlocked) {
        signalWallTitleEl.textContent = '双城心跳墙 · 最新互动';
      } else if (filtering) {
        const matchedCount = filteredTotalMatched !== null ? filteredTotalMatched : filteredSignals.length;
        signalWallTitleEl.textContent = isFilterLoading
          ? '双城心跳墙 · 正在翻找回忆...'
          : `筛选结果 · 共 ${matchedCount} 条`;
      } else if (wallExpanded) {
        signalWallTitleEl.textContent = `双城心跳墙 · 已展示 ${signals.length} / 共 ${stats.total} 条`;
      } else {
        signalWallTitleEl.textContent = '双城心跳墙 · 最新互动';
      }
    }

    if (signalWallEl) {
      if (!privateUnlocked) {
        signalWallEl.innerHTML = `
          <div class="p-4 rounded-xl bg-white/5 border border-dashed border-[var(--border-color)] text-center space-y-2.5">
            <p class="text-xs font-serif text-[var(--text-secondary)]">🔒 双城心跳墙与私密悄悄话仅对小狗与小猪可见</p>
            <button type="button" data-unlock-private="1" class="px-4 py-1.5 rounded-full text-[11px] font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 transition">
              🔑 输入口令认领身份解锁
            </button>
          </div>
        `;
        signalPaginationBar?.classList.add('hidden');
        return;
      }

      if (filtering && isFilterLoading) {
        signalWallEl.innerHTML = '<p class="text-xs text-[var(--text-muted)] text-center py-4 font-mono">正在云端翻找你们的历史悄悄话...</p>';
        signalPaginationBar?.classList.add('hidden');
        return;
      }

      const displayList = filtering
        ? filteredSignals
        : wallExpanded
          ? signals
          : signals.slice(0, COLLAPSED_LIMIT);

      if (displayList.length) {
        signalWallEl.innerHTML = displayList.map((s) => renderSignalCardHtml(s, myPartner)).join('');
      } else {
        signalWallEl.innerHTML = filtering
          ? '<p class="text-xs text-[var(--text-muted)] text-center py-4">没有找到匹配的悄悄话，换个关键词试试吧~</p>'
          : '<p class="text-xs text-[var(--text-muted)] text-center py-3">还没有双城纸条，输一句话或点快捷暗号发给对方吧~</p>';
      }
    }

    if (signalPaginationBar) {
      if (!privateUnlocked || !wallExpanded) {
        signalPaginationBar.classList.add('hidden');
        signalPaginationBar.innerHTML = '';
        return;
      }

      const hasMoreToLoad = filtering
        ? filteredHasMore
        : cloud.isCloudConfigured() && (stats.hasMore || signals.length < stats.total);

      if (hasMoreToLoad) {
        signalPaginationBar.classList.remove('hidden');
        const label = isLoadingMore
          ? '⏳ 正在加载更早的回忆...'
          : filtering
            ? `🕰️ 加载更多筛选结果（已显示 ${filteredSignals.length}${filteredTotalMatched ? ` / ${filteredTotalMatched}` : ''} 条）`
            : `🕰️ 加载更早的回忆（已显示 ${signals.length} / 共 ${stats.total} 条）`;
        signalPaginationBar.innerHTML = `
          <button
            type="button"
            id="loadMoreSignalsBtn"
            ${isLoadingMore ? 'disabled' : ''}
            class="px-4 py-1.5 rounded-full text-[11px] font-mono border border-[var(--border-color)] bg-white/5 hover:bg-amber-500/10 text-[var(--accent-gold)] transition disabled:opacity-50"
          >${label}</button>
        `;
      } else if ((filtering ? filteredSignals.length : signals.length) > COLLAPSED_LIMIT) {
        signalPaginationBar.classList.remove('hidden');
        const totalDone = filtering ? filteredSignals.length : signals.length;
        signalPaginationBar.innerHTML = `
          <span class="text-[10px] font-mono text-[var(--text-muted)]">✨ 已经翻到我们的第一条回忆啦（共 ${totalDone} 条）</span>
        `;
      } else {
        signalPaginationBar.classList.add('hidden');
        signalPaginationBar.innerHTML = '';
      }
    }
  };

  const highlightSignalCard = (sid) => {
    if (!sid || !signalWallEl) return;
    highlightedSid = sid;
    render();
    const cards = Array.from(signalWallEl.querySelectorAll('[data-signal-card]'));
    const targetEl = cards.find((el) => el.getAttribute('data-signal-card') === sid);
    if (targetEl) {
      targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    if (highlightTimer) window.clearTimeout(highlightTimer);
    highlightTimer = window.setTimeout(() => {
      highlightedSid = null;
      if (targetEl) targetEl.classList.remove('signal-highlight-flash');
    }, 2600);
  };

  const handleDeepLink = async (hashStr = window.location.hash) => {
    const parsed = parseSignalDeepLink(hashStr);
    if (!parsed.isSignalLink) return;

    cloud.markActive?.();
    signalBaseCard?.scrollIntoView({ behavior: 'smooth', block: 'start' });

    if (!cloud.isPrivateUnlocked()) {
      pendingDeepLink = hashStr;
      showToast('认领身份后即可直接查看这条双城悄悄话 💌');
      return;
    }

    pendingDeepLink = null;
    if (isFilterActive()) {
      resetFilterState();
    }

    const sid = parsed.sid;
    if (sid) {
      let currentSignals = store.getState().signals || [];
      let foundIdx = currentSignals.findIndex((s) => s.id === sid);

      if (foundIdx === -1 && cloud.isCloudConfigured()) {
        await cloud.syncFromCloud();
        currentSignals = store.getState().signals || [];
        foundIdx = currentSignals.findIndex((s) => s.id === sid);

        if (foundIdx === -1) {
          try {
            const res = await cloud.fetchSignalsPage({ sid });
            const matched = Array.isArray(res?.signals) ? res.signals : [];
            if (matched.length > 0) {
              cloud.hasPaginatedHistory = true;
              store.update((draft) => {
                draft.signals = mergePaginatedSignals(draft.signals, matched);
              });
              currentSignals = store.getState().signals || [];
              foundIdx = currentSignals.findIndex((s) => s.id === sid);
            }
          } catch {
            // Non-fatal: still scroll to signal hub & focus compose box
          }
        }
      }

      if (foundIdx >= COLLAPSED_LIMIT) {
        wallExpanded = true;
      }
      if (foundIdx !== -1) {
        highlightSignalCard(sid);
      } else {
        render();
      }
    }

    window.setTimeout(() => {
      signalNoteInput?.focus({ preventScroll: true });
    }, 280);
  };

  // Event bindings
  identityBtn?.addEventListener('click', () => openClaimModal(null));
  document.getElementById('closeClaimModalBtn')?.addEventListener('click', closeClaimModal);
  document.getElementById('cancelClaimModalBtn')?.addEventListener('click', closeClaimModal);
  claimModal?.addEventListener('click', (e) => {
    if (e.target === claimModal) closeClaimModal();
  });

  const submitClaim = async () => {
    const selected = claimPartnerRadios.find((r) => r.checked)?.value || 'beijing';
    const passcode = (claimPasscodeInput?.value || '').trim();
    claimErrorEl?.classList.add('hidden');
    claimSubmitBtn?.setAttribute('disabled', 'true');

    try {
      const res = await cloud.claimIdentity(selected, passcode);
      const meta = getPartnerMeta(res.partner);
      const callback = pendingAction;
      closeClaimModal();
      showToast(`身份已认领：${meta.emoji} ${meta.name}（${meta.nickname}）`, 'success');
      if (typeof callback === 'function') callback(res.partner);
      if (cloud.isCloudConfigured()) {
        await cloud.syncFromCloud();
      }
      if (pendingDeepLink) {
        const linkToHandle = pendingDeepLink;
        pendingDeepLink = null;
        handleDeepLink(linkToHandle);
      }
    } catch (err) {
      if (claimErrorEl) {
        claimErrorEl.textContent = err?.message || '口令验证失败';
        claimErrorEl.classList.remove('hidden');
      }
    } finally {
      claimSubmitBtn?.removeAttribute('disabled');
    }
  };

  claimSubmitBtn?.addEventListener('click', submitClaim);
  claimPasscodeInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitClaim();
  });

  claimLogoutBtn?.addEventListener('click', () => {
    wallExpanded = false;
    pendingDeepLink = null;
    resetFilterState();
    cloud.logout({ clearPrivate: true });
    closeClaimModal();
    showToast('已退出当前身份并清理本机私密缓存');
  });

  manualSyncBtn?.addEventListener('click', async () => {
    if (!cloud.isCloudConfigured()) {
      showToast('当前为本地体验模式，按 docs/stage3-cloud-setup.md 填入云端地址即可开启双端同步');
      return;
    }
    if (!cloud.isPrivateUnlocked()) {
      showToast('请先输入口令认领身份，再拉取云端私密动态');
      openClaimModal(null);
      return;
    }
    cloud.markActive?.();
    const ok = await cloud.syncFromCloud();
    if (ok && wallExpanded && isFilterActive()) {
      loadFilteredSignals({ reset: true });
    }
    showToast(ok ? '已从 Supabase 拉取最新双城动态' : '云端同步失败，请稍后重试', ok ? 'success' : 'error');
  });

  moodPresetsGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-mood-preset]');
    if (!btn) return;
    selectedMoodId = btn.getAttribute('data-mood-preset') || MOOD_PRESETS[0].id;
    renderMoodPresets();
    const preset = MOOD_PRESETS.find((m) => m.id === selectedMoodId);
    if (moodCustomNoteInput && !moodCustomNoteInput.value.trim() && preset) {
      moodCustomNoteInput.placeholder = preset.defaultNote;
    }
  });

  document.getElementById('closeMoodModalBtn')?.addEventListener('click', closeMoodModal);
  document.getElementById('cancelMoodModalBtn')?.addEventListener('click', closeMoodModal);
  moodModal?.addEventListener('click', (e) => {
    if (e.target === moodModal) closeMoodModal();
  });

  saveMoodBtn?.addEventListener('click', async () => {
    const partner = cloud.getIdentity()?.partner;
    if (!partner) return;
    const preset = MOOD_PRESETS.find((m) => m.id === selectedMoodId) || MOOD_PRESETS[0];
    const note = (moodCustomNoteInput?.value || '').trim().slice(0, 32) || preset.defaultNote;
    const moodPayload = {
      icon: preset.icon,
      label: preset.label,
      note,
      updatedAt: new Date().toISOString()
    };

    store.update((draft) => {
      draft.moods[partner] = moodPayload;
    });
    closeMoodModal();

    try {
      const res = await cloud.pushMood(moodPayload);
      showToast(res.localOnly ? '今日心情贴纸已更新（本地模式）' : '今日心情已同步并提醒对方 iPhone', 'success');
    } catch (err) {
      showToast(err?.message || '已保存到本机，云端同步稍后重试', 'error');
    }
  });

  const dispatchSignal = (preset, customNote) => {
    requireIdentity(async (partner) => {
      if (Date.now() - lastLocalPokeAt < 5000) {
        showToast('电波正在飞行中，稍等 5 秒再发~');
        return;
      }
      lastLocalPokeAt = Date.now();

      const rawInput = normalizeSignalNote(customNote || '', SIGNAL_NOTE_MAX_LENGTH);
      const noteText = rawInput || preset.defaultNote;
      const signal = {
        id: `sig_${Date.now()}`,
        from: partner,
        presetId: preset.id,
        icon: preset.icon,
        label: preset.label,
        note: noteText,
        sound: preset.sound || 'bell',
        createdAt: new Date().toISOString(),
        huggedBack: false
      };

      store.update((draft) => {
        draft.signals.unshift(signal);
        if (draft.signalStats) {
          draft.signalStats = {
            ...draft.signalStats,
            total: Math.max(draft.signals.length, (Number(draft.signalStats.total) || 0) + 1),
            weekly: (Number(draft.signalStats.weekly) || 0) + 1
          };
        }
      });

      if (signalNoteInput) {
        signalNoteInput.value = '';
        autoResizeInput();
      }
      triggerPulseEffect(partner, preset.id === 'custom' ? '悄悄话' : preset.label);

      try {
        const res = await cloud.pushSignal(signal);
        if (wallExpanded && isFilterActive()) {
          loadFilteredSignals({ reset: true });
        }
        if (res.localOnly) {
          showToast(`已发送「${preset.label}」（本地模式，重新认领身份即可云端推送）`);
        } else if (res.push?.sent) {
          showToast('已发送给对方，对方 iPhone 锁屏即将响起 Bark 提醒！', 'success');
        } else {
          showToast(`已同步到心跳墙（对方 Bark 未送达：${res.push?.reason || res.push?.status || '未配置'}）`, 'error');
        }
      } catch (err) {
        // Roll back optimistic signal so ghost messages never linger on failure (e.g. 429)
        store.update((draft) => {
          draft.signals = draft.signals.filter((s) => s.id !== signal.id);
          if (draft.signalStats) {
            draft.signalStats = {
              ...draft.signalStats,
              total: Math.max(draft.signals.length, (Number(draft.signalStats.total) || 1) - 1),
              weekly: Math.max(0, (Number(draft.signalStats.weekly) || 1) - 1)
            };
          }
        });
        if (signalNoteInput && rawInput) {
          signalNoteInput.value = rawInput;
          autoResizeInput();
        }
        showToast(err?.message || '云端发送失败，请稍后重试', 'error');
      }
    });
  };

  signalNoteInput?.addEventListener('input', autoResizeInput);
  signalNoteInput?.addEventListener('keydown', (e) => {
    const isCoarsePointer = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)')?.matches;
    if (!isCoarsePointer && e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      signalComposeForm?.requestSubmit();
    }
  });

  signalComposeForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = normalizeSignalNote(signalNoteInput?.value || '', SIGNAL_NOTE_MAX_LENGTH);
    if (!text) {
      showToast('先输入想对 TA 说的话，或者直接点下方快捷暗号~');
      signalNoteInput?.focus();
      return;
    }
    dispatchSignal(
      { id: 'custom', icon: '💬', label: '悄悄话', defaultNote: text, sound: 'bell' },
      text
    );
  });

  toggleWallBtn?.addEventListener('click', () => {
    wallExpanded = !wallExpanded;
    if (!wallExpanded && isFilterActive()) {
      resetFilterState();
    }
    render();
  });

  signalPartnerFilters?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-signal-from]');
    if (!btn) return;
    const nextFrom = btn.getAttribute('data-signal-from') || 'all';
    if (nextFrom === filterFrom) return;
    filterFrom = nextFrom;
    syncFilterControls();
    loadFilteredSignals({ reset: true });
  });

  signalSearchInput?.addEventListener('input', () => {
    const nextQ = (signalSearchInput.value || '').trim().slice(0, 30);
    searchQuery = nextQ;
    syncFilterControls();
    if (searchDebounceTimer) window.clearTimeout(searchDebounceTimer);
    searchDebounceTimer = window.setTimeout(() => {
      loadFilteredSignals({ reset: true });
    }, 350);
  });

  clearSignalSearchBtn?.addEventListener('click', () => {
    searchQuery = '';
    if (signalSearchInput) signalSearchInput.value = '';
    syncFilterControls();
    loadFilteredSignals({ reset: true });
    signalSearchInput?.focus();
  });

  signalPaginationBar?.addEventListener('click', (e) => {
    if (!e.target.closest('#loadMoreSignalsBtn')) return;
    if (isFilterActive()) {
      loadFilteredSignals({ reset: false });
    } else {
      loadMoreUnfilteredSignals();
    }
  });

  signalPresetBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-send-signal]');
    if (!btn) return;
    const presetId = btn.getAttribute('data-send-signal');
    const preset = SIGNAL_PRESETS.find((p) => p.id === presetId) || SIGNAL_PRESETS[0];
    dispatchSignal(preset, signalNoteInput?.value || '');
  });

  signalWallEl?.addEventListener('click', (e) => {
    if (e.target.closest('[data-unlock-private]')) {
      openClaimModal(null);
      return;
    }
    const btn = e.target.closest('[data-hug-signal]');
    if (!btn) return;
    const id = btn.getAttribute('data-hug-signal');
    requireIdentity(async (partner) => {
      const target =
        (store.getState().signals || []).find((s) => s.id === id) ||
        filteredSignals.find((s) => s.id === id);
      if (target && target.from === partner) {
        showToast('不能回抱自己发出的消息哦~');
        return;
      }
      store.update((draft) => {
        draft.signals = draft.signals.map((s) => (s.id === id ? { ...s, huggedBack: true } : s));
      });
      if (filteredSignals.length) {
        filteredSignals = filteredSignals.map((s) => (s.id === id ? { ...s, huggedBack: true } : s));
        render();
      }
      triggerPulseEffect(partner, '双向回抱 🫂');
      try {
        const res = await cloud.pushHugBack(id);
        showToast(res.localOnly ? '已回抱对方 🫂' : '已回抱并推送到对方 iPhone 🫂', 'success');
      } catch (err) {
        store.update((draft) => {
          draft.signals = draft.signals.map((s) => (s.id === id ? { ...s, huggedBack: false } : s));
        });
        if (filteredSignals.length) {
          filteredSignals = filteredSignals.map((s) => (s.id === id ? { ...s, huggedBack: false } : s));
          render();
        }
        showToast(err?.message || '回抱同步失败，请稍后重试', 'error');
      }
    });
  });

  cloud.onStatusChange(updateIdentityBadge);
  autoResizeInput();
  render();

  return {
    render,
    requireIdentity,
    openClaimModal,
    openMoodModal,
    handleDeepLink,
    closeModals: () => {
      closeClaimModal();
      closeMoodModal();
    }
  };
}
