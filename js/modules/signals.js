import { escapeHtml, showToast } from './ui.js';
import {
  MOOD_PRESETS,
  SIGNAL_PRESETS,
  getPartnerMeta
} from '../utils/stage3-logic.js';
import {
  SIGNAL_NOTE_MAX_LENGTH,
  normalizeSignalNote,
  normalizeUrgency,
  isBeijingQuietHours,
  resolveDefaultUrgency,
  parseSignalDeepLink,
  mergePaginatedSignals,
  resolveSignalStats
} from '../utils/stage5-signal-logic.js';
import { compressImageFile, formatFileSize } from '../utils/image-compressor.js';

const COLLAPSED_LIMIT = 5;
const REVEALED_SPOILERS_KEY = 'two_city_revealed_spoilers_v1';

function loadRevealedSpoilers() {
  try {
    const raw = window.localStorage.getItem(REVEALED_SPOILERS_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveRevealedSpoilers(set) {
  try {
    const arr = Array.from(set).slice(-200);
    window.localStorage.setItem(REVEALED_SPOILERS_KEY, JSON.stringify(arr));
  } catch {
    // Ignore storage error in private mode
  }
}

function formatShortTime(iso) {
  if (!iso) return '刚刚';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '刚刚';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const prefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}-` : '';
  return `${prefix}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initSignalsModule(store, cloud, { doodle = null, onOpenPhoto = null } = {}) {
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

  // Signal Launcher & M5.2 Bark Controls
  const signalBaseCard = document.getElementById('signalBaseCard');
  const signalComposeForm = document.getElementById('signalComposeForm');
  const signalPresetBar = document.getElementById('signalPresetBar');
  const signalNoteInput = document.getElementById('signalNoteInput');
  const sendCustomSignalBtn = document.getElementById('sendCustomSignalBtn');
  const signalCharCount = document.getElementById('signalCharCount');
  const signalImageInput = document.getElementById('signalImageInput');
  const signalPickImageBtn = document.getElementById('signalPickImageBtn');
  const signalDoodleBtn = document.getElementById('signalDoodleBtn');
  const signalSpoilerToggle = document.getElementById('signalSpoilerToggle');
  const signalUrgencyBar = document.getElementById('signalUrgencyBar');
  const signalModeHint = document.getElementById('signalModeHint');
  const signalAttachmentPreview = document.getElementById('signalAttachmentPreview');
  const signalAttachmentThumb = document.getElementById('signalAttachmentThumb');
  const signalAttachmentLabel = document.getElementById('signalAttachmentLabel');
  const signalAttachmentMeta = document.getElementById('signalAttachmentMeta');
  const removeSignalAttachmentBtn = document.getElementById('removeSignalAttachmentBtn');

  // Heartbeat Wall & Pagination Controls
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
  let isSendingSignal = false;

  // M5.2 Composer state
  let selectedUrgency = resolveDefaultUrgency();
  let spoilerMode = false;
  let pendingAttachment = null; // { blob, mimeType, compressedSize, previewDataUrl, isDoodle }
  const revealedSpoilers = loadRevealedSpoilers();
  let confirmingRecallId = null;
  let confirmRecallTimer = null;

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

  const syncComposerControls = () => {
    signalUrgencyBar?.querySelectorAll('[data-urgency]').forEach((btn) => {
      const val = btn.getAttribute('data-urgency');
      btn.classList.toggle('active', val === selectedUrgency);
    });

    if (signalSpoilerToggle) {
      signalSpoilerToggle.classList.toggle('active', spoilerMode);
      signalSpoilerToggle.setAttribute('aria-pressed', spoilerMode ? 'true' : 'false');
    }

    if (sendCustomSignalBtn) {
      if (isSendingSignal) {
        sendCustomSignalBtn.setAttribute('disabled', 'true');
        sendCustomSignalBtn.textContent = pendingAttachment ? '上传中…' : '发送中…';
      } else {
        sendCustomSignalBtn.removeAttribute('disabled');
        if (selectedUrgency === 'urgent') {
          sendCustomSignalBtn.textContent = '🚨 呼叫TA';
          sendCustomSignalBtn.classList.remove('bg-[var(--accent-gold)]', 'text-black');
          sendCustomSignalBtn.classList.add('bg-rose-500', 'text-white');
        } else {
          sendCustomSignalBtn.textContent = selectedUrgency === 'quiet' ? '轻发 🌙' : '发送 ✈';
          sendCustomSignalBtn.classList.add('bg-[var(--accent-gold)]', 'text-black');
          sendCustomSignalBtn.classList.remove('bg-rose-500', 'text-white');
        }
      }
    }

    if (signalModeHint) {
      const quietHours = isBeijingQuietHours();
      if (selectedUrgency === 'urgent') {
        signalModeHint.classList.remove('hidden', 'border-indigo-400/30', 'bg-indigo-500/10', 'text-indigo-200', 'border-amber-400/30', 'bg-amber-500/10', 'text-amber-200');
        signalModeHint.classList.add('border-rose-400/35', 'bg-rose-500/10', 'text-rose-300');
        signalModeHint.textContent = '🚨 紧急呼叫：对方手机将持续响铃 30 秒（5 分钟冷却，发送后自动切回默认模式）';
      } else if (spoilerMode) {
        signalModeHint.classList.remove('hidden', 'border-indigo-400/30', 'bg-indigo-500/10', 'text-indigo-200', 'border-rose-400/35', 'bg-rose-500/10', 'text-rose-300');
        signalModeHint.classList.add('border-amber-400/30', 'bg-amber-500/10', 'text-amber-200');
        signalModeHint.textContent = '🙈 隐私盲盒已开启：对方锁屏不显示正文和图片，点进网页手动刮开才可见';
      } else if (selectedUrgency === 'quiet') {
        signalModeHint.classList.remove('hidden', 'border-rose-400/35', 'bg-rose-500/10', 'text-rose-300', 'border-amber-400/30', 'bg-amber-500/10', 'text-amber-200');
        signalModeHint.classList.add('border-indigo-400/30', 'bg-indigo-500/10', 'text-indigo-200');
        signalModeHint.textContent = quietHours
          ? '🌙 深夜护睡时段（23:30–07:30），已默认切为「轻悄悄」静默送达不吵醒 TA'
          : '🌙 轻悄悄模式：静默送达对方通知中心，不亮屏不响铃';
      } else {
        signalModeHint.classList.add('hidden');
        signalModeHint.textContent = '';
      }
    }

    if (signalAttachmentPreview) {
      if (pendingAttachment) {
        signalAttachmentPreview.classList.remove('hidden');
        if (signalAttachmentThumb) signalAttachmentThumb.src = pendingAttachment.previewDataUrl;
        if (signalAttachmentLabel) {
          signalAttachmentLabel.textContent = pendingAttachment.isDoodle
            ? `🎨 手绘涂鸦已就绪 · ${formatFileSize(pendingAttachment.compressedSize)}`
            : `📷 随手拍已就绪 · ${formatFileSize(pendingAttachment.compressedSize)}`;
        }
        if (signalAttachmentMeta) {
          signalAttachmentMeta.textContent = spoilerMode
            ? '🙈 已开启隐私盲盒，图片将隐藏至点开刮开后显示'
            : '对方 iPhone 锁屏下拉通知可直接看大图';
        }
      } else {
        signalAttachmentPreview.classList.add('hidden');
        if (signalAttachmentThumb) signalAttachmentThumb.src = '';
      }
    }
  };

  const clearPendingAttachment = () => {
    pendingAttachment = null;
    if (signalImageInput) signalImageInput.value = '';
    syncComposerControls();
  };

  const autoResizeInput = () => {
    if (!signalNoteInput) return;
    signalNoteInput.style.height = 'auto';
    const nextHeight = Math.min(signalNoteInput.scrollHeight, 120);
    signalNoteInput.style.height = `${nextHeight}px`;
    signalNoteInput.style.overflowY = signalNoteInput.scrollHeight > 120 ? 'auto' : 'hidden';

    const len = signalNoteInput.value.length;
    if (signalCharCount) {
      const showCount = len >= 180;
      signalCharCount.classList.toggle('hidden', !showCount);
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
        signalNoteInput.placeholder = `${meta.emoji} 以${meta.nickname}身份给${other.nickname}发一句话（支持多行/附图，最多 300 字）...`;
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
      filteredNextCursor =
        res?.nextCursor ||
        (filteredSignals.length ? filteredSignals[filteredSignals.length - 1].createdAt : null);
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
    const isOwn = Boolean(myPartner && myPartner === s.from);
    const canHugBack = !s.huggedBack && (!myPartner || myPartner !== s.from);
    const highlightCls = highlightedSid === s.id ? 'signal-highlight-flash' : '';
    const isHiddenSpoiler = Boolean(s.isSpoiler && !isOwn && !revealedSpoilers.has(s.id));

    const urgencyBadge =
      s.urgency === 'quiet'
        ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] border border-indigo-400/30 bg-indigo-500/10 text-indigo-300">🌙 轻悄悄</span>'
        : s.urgency === 'urgent'
          ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] border border-rose-400/35 bg-rose-500/10 text-rose-300">🚨 呼叫</span>'
          : '';

    const spoilerSenderBadge =
      s.isSpoiler && isOwn
        ? '<span class="px-1.5 py-0.5 rounded-full text-[9px] border border-amber-400/30 bg-amber-500/10 text-amber-200">🙈 盲盒</span>'
        : '';

    const contentHtml = isHiddenSpoiler
      ? `
        <div class="mt-1.5">
          <button type="button" data-reveal-spoiler="${escapeHtml(s.id)}" class="signal-spoiler-veil">
            <span>🙈</span>
            <span>隐私盲盒纸条 · 轻点刮开查看</span>
          </button>
        </div>
      `
      : `
        ${s.note ? `<p class="text-xs text-[var(--text-secondary)] mt-1 leading-relaxed break-words whitespace-pre-wrap">${escapeHtml(s.note)}</p>` : ''}
        ${
          s.imageUrl
            ? `
          <div class="mt-2">
            <button type="button" data-zoom-signal-image="${escapeHtml(s.id)}" class="block group focus:outline-none">
              <img
                src="${escapeHtml(s.imageUrl)}"
                loading="lazy"
                alt="双城随手拍附图"
                class="max-h-48 max-w-full rounded-xl border border-[var(--border-subtle)] group-hover:border-[var(--accent-gold)] object-cover transition"
              />
            </button>
          </div>
        `
            : ''
        }
      `;

    const recallBtnHtml = isOwn
      ? confirmingRecallId === s.id
        ? `<button type="button" data-recall-signal="${escapeHtml(s.id)}" class="px-2 py-0.5 rounded-full text-[10px] font-mono border border-rose-400/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition">确认撤回?</button>`
        : `<button type="button" data-recall-signal="${escapeHtml(s.id)}" title="撤回并清除对方手机通知栏推送" class="px-1.5 py-0.5 rounded-full text-[10px] font-mono text-[var(--text-muted)] hover:text-rose-300 transition">撤回</button>`
      : '';

    return `
      <div data-signal-card="${escapeHtml(s.id)}" class="p-3 rounded-xl bg-white/5 border border-[var(--border-subtle)] flex items-start justify-between gap-2.5 transition-colors ${highlightCls}">
        <div class="flex items-start gap-2.5 min-w-0 flex-1">
          <span class="w-7 h-7 rounded-full border border-[var(--border-color)] bg-amber-500/10 flex items-center justify-center text-xs shrink-0">${sender.emoji}</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
              <span class="font-bold text-[var(--text-primary)]">${escapeHtml(sender.name)}</span>
              <span class="px-1.5 py-0.5 rounded-full text-[10px] border border-[var(--border-subtle)] text-[var(--accent-gold)]">${s.icon} ${escapeHtml(s.label)}</span>
              ${urgencyBadge}
              ${spoilerSenderBadge}
              <span class="text-[10px] text-[var(--text-muted)]">${formatShortTime(s.createdAt)}</span>
            </div>
            ${contentHtml}
          </div>
        </div>
        <div class="shrink-0 flex flex-col items-end gap-1">
          ${
            s.huggedBack
              ? '<span class="px-2 py-0.5 rounded-full text-[10px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25">🫂 已回抱</span>'
              : canHugBack
                ? `<button type="button" data-hug-signal="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-full text-[10px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/15 transition">🫂 回抱</button>`
                : '<span class="text-[10px] font-mono text-[var(--text-muted)]">已送达</span>'
          }
          ${recallBtnHtml}
        </div>
      </div>
    `;
  };

  const render = () => {
    updateIdentityBadge();
    syncComposerControls();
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
      const canExpand =
        privateUnlocked && (stats.total > COLLAPSED_LIMIT || signals.length > COLLAPSED_LIMIT || wallExpanded);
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
        signalWallEl.innerHTML =
          '<p class="text-xs text-[var(--text-muted)] text-center py-4 font-mono">正在云端翻找你们的历史悄悄话...</p>';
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
          : '<p class="text-xs text-[var(--text-muted)] text-center py-3">还没有双城纸条，输一句话、附一张随手拍或点快捷暗号发给对方吧~</p>';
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

  // Event bindings: Claim & Mood modals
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
    clearPendingAttachment();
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

  // M5.2 Composer Controls bindings
  signalUrgencyBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-urgency]');
    if (!btn) return;
    selectedUrgency = normalizeUrgency(btn.getAttribute('data-urgency'));
    syncComposerControls();
  });

  signalSpoilerToggle?.addEventListener('click', () => {
    spoilerMode = !spoilerMode;
    syncComposerControls();
  });

  signalPickImageBtn?.addEventListener('click', () => {
    signalImageInput?.click();
  });

  signalImageInput?.addEventListener('change', async () => {
    const file = signalImageInput.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1200,
        quality: 0.82,
        preferMimeType: 'image/jpeg'
      });
      pendingAttachment = { ...compressed, isDoodle: false };
      syncComposerControls();
      showToast(`已压缩随手拍 (${formatFileSize(compressed.compressedSize)})，点发送即可直达对方锁屏 📷`);
    } catch (err) {
      showToast(err?.message || '图片处理失败，请换一张图片试试', 'error');
      signalImageInput.value = '';
    }
  });

  signalDoodleBtn?.addEventListener('click', () => {
    doodle?.open((result) => {
      pendingAttachment = result;
      syncComposerControls();
      showToast('涂鸦已就绪，点发送就能推到对方锁屏 🎨');
    });
  });

  removeSignalAttachmentBtn?.addEventListener('click', clearPendingAttachment);

  // Dispatch signal (text + optional image/doodle + urgency + spoiler)
  const dispatchSignal = (preset, customNote) => {
    requireIdentity(async (partner) => {
      if (isSendingSignal) return;
      if (Date.now() - lastLocalPokeAt < 5000) {
        showToast('电波正在飞行中，稍等 5 秒再发~');
        return;
      }

      const attachmentSnapshot = pendingAttachment;
      const urgencyToSend = selectedUrgency;
      const spoilerToSend = spoilerMode;
      const rawInput = normalizeSignalNote(customNote || '', SIGNAL_NOTE_MAX_LENGTH);
      const fallbackImageNote = attachmentSnapshot
        ? attachmentSnapshot.isDoodle
          ? '画了一张小涂鸦送给你 🎨'
          : '分享了一张随手拍 📷'
        : preset.defaultNote;
      const noteText = rawInput || fallbackImageNote;

      isSendingSignal = true;
      syncComposerControls();

      let uploadedImagePath = '';
      try {
        if (attachmentSnapshot && cloud.isCloudConfigured()) {
          const uploadRes = await cloud.uploadSignalImage({
            blob: attachmentSnapshot.blob,
            mimeType: attachmentSnapshot.mimeType
          });
          uploadedImagePath = uploadRes?.storagePath || '';
        }
      } catch (err) {
        isSendingSignal = false;
        syncComposerControls();
        showToast(err?.message || '附图上传失败，请重试', 'error');
        return;
      }

      lastLocalPokeAt = Date.now();

      const signal = {
        id: `sig_${Date.now()}`,
        from: partner,
        presetId: preset.id,
        icon: preset.icon,
        label: preset.label,
        note: noteText,
        sound: preset.sound || 'bell',
        urgency: urgencyToSend,
        imagePath: uploadedImagePath,
        imageUrl: attachmentSnapshot?.previewDataUrl || '',
        isSpoiler: spoilerToSend,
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
      pendingAttachment = null;
      if (signalImageInput) signalImageInput.value = '';
      if (urgencyToSend === 'urgent') {
        selectedUrgency = resolveDefaultUrgency();
      }
      if (spoilerToSend) {
        spoilerMode = false;
      }
      triggerPulseEffect(partner, preset.id === 'custom' ? '悄悄话' : preset.label);

      try {
        const res = await cloud.pushSignal({
          id: signal.id,
          presetId: signal.presetId,
          icon: signal.icon,
          label: signal.label,
          note: signal.note,
          sound: signal.sound,
          urgency: signal.urgency,
          imagePath: signal.imagePath,
          isSpoiler: signal.isSpoiler
        });

        // Replace local DataURL preview with signed URL if server returned one
        if (res?.signal?.imageUrl) {
          store.update((draft) => {
            draft.signals = draft.signals.map((s) =>
              s.id === signal.id ? { ...s, imageUrl: res.signal.imageUrl } : s
            );
          });
        }

        if (wallExpanded && isFilterActive()) {
          loadFilteredSignals({ reset: true });
        }

        if (res.localOnly) {
          showToast(`已发送「${preset.label}」（本地模式，重新认领身份即可云端推送）`);
        } else if (res.push?.sent) {
          const tip =
            urgencyToSend === 'quiet'
              ? '已静默送达对方通知中心 🌙'
              : urgencyToSend === 'urgent'
                ? '🚨 紧急呼叫已发出，对方手机即将持续响铃！'
                : spoilerToSend
                  ? '🙈 隐私盲盒已推送，对方锁屏隐藏正文需进站刮开！'
                  : uploadedImagePath
                    ? '📷 附图消息已送达，对方锁屏下拉可直接看大图！'
                    : '已发送给对方，对方 iPhone 锁屏即将响起 Bark 提醒！';
          showToast(tip, 'success');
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
        if (attachmentSnapshot) {
          pendingAttachment = attachmentSnapshot;
        }
        selectedUrgency = urgencyToSend;
        spoilerMode = spoilerToSend;
        showToast(err?.message || '云端发送失败，请稍后重试', 'error');
      } finally {
        isSendingSignal = false;
        syncComposerControls();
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
    if (!text && !pendingAttachment) {
      showToast('先输入想对 TA 说的话，附一张随手拍/涂鸦，或点下方快捷暗号~');
      signalNoteInput?.focus();
      return;
    }
    const label = pendingAttachment
      ? pendingAttachment.isDoodle
        ? '小涂鸦'
        : '随手拍'
      : '悄悄话';
    const icon = pendingAttachment ? (pendingAttachment.isDoodle ? '🎨' : '📷') : '💬';
    dispatchSignal({ id: 'custom', icon, label, defaultNote: text, sound: 'bell' }, text);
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

    // Reveal spoiler card
    const spoilerBtn = e.target.closest('[data-reveal-spoiler]');
    if (spoilerBtn) {
      const sid = spoilerBtn.getAttribute('data-reveal-spoiler');
      if (sid) {
        revealedSpoilers.add(sid);
        saveRevealedSpoilers(revealedSpoilers);
        render();
      }
      return;
    }

    // Zoom signal attachment photo into Lightbox
    const zoomBtn = e.target.closest('[data-zoom-signal-image]');
    if (zoomBtn) {
      const sid = zoomBtn.getAttribute('data-zoom-signal-image');
      const target =
        (store.getState().signals || []).find((s) => s.id === sid) ||
        filteredSignals.find((s) => s.id === sid);
      if (target?.imageUrl && typeof onOpenPhoto === 'function') {
        const meta = getPartnerMeta(target.from);
        onOpenPhoto({
          id: target.id,
          path: target.imageUrl,
          title: `${meta.emoji} ${meta.name} · ${target.label}`,
          caption: target.note || '双城信号台随手拍',
          city: meta.city,
          date: formatShortTime(target.createdAt),
          uploadedBy: target.from
        });
      }
      return;
    }

    // Two-step inline recall own signal + clear partner Bark push
    const recallBtn = e.target.closest('[data-recall-signal]');
    if (recallBtn) {
      const sid = recallBtn.getAttribute('data-recall-signal');
      if (!sid) return;
      if (confirmingRecallId !== sid) {
        confirmingRecallId = sid;
        if (confirmRecallTimer) window.clearTimeout(confirmRecallTimer);
        confirmRecallTimer = window.setTimeout(() => {
          confirmingRecallId = null;
          render();
        }, 4000);
        render();
        return;
      }

      confirmingRecallId = null;
      if (confirmRecallTimer) window.clearTimeout(confirmRecallTimer);

      requireIdentity(async (partner) => {
        const snapshotSignals = store.getState().signals || [];
        const target = snapshotSignals.find((s) => s.id === sid) || filteredSignals.find((s) => s.id === sid);
        if (target && target.from !== partner) {
          showToast('只能撤回自己发出的消息哦~');
          return;
        }
        const prevFiltered = [...filteredSignals];
        const prevStats = store.getState().signalStats ? { ...store.getState().signalStats } : null;
        const wasWithinWeek = target?.createdAt
          ? Date.now() - Date.parse(target.createdAt) <= 7 * 24 * 60 * 60 * 1000
          : false;

        store.update((draft) => {
          draft.signals = draft.signals.filter((s) => s.id !== sid);
          if (draft.signalStats) {
            draft.signalStats = {
              ...draft.signalStats,
              total: Math.max(draft.signals.length, (Number(draft.signalStats.total) || 1) - 1),
              weekly: wasWithinWeek
                ? Math.max(0, (Number(draft.signalStats.weekly) || 1) - 1)
                : Number(draft.signalStats.weekly) || 0
            };
          }
        });
        if (filteredSignals.length) {
          filteredSignals = filteredSignals.filter((s) => s.id !== sid);
          if (filteredTotalMatched !== null) {
            filteredTotalMatched = Math.max(0, filteredTotalMatched - 1);
          }
          render();
        }

        try {
          const res = await cloud.recallSignal(sid);
          if (res?.localOnly) {
            showToast('已撤回该条消息（本地模式）');
          } else if (res?.recallPush?.sent) {
            showToast('已撤回消息，并同步清除对方通知栏推送 ✨', 'success');
          } else {
            showToast('已从双城心跳墙撤回该条消息 ✨', 'success');
          }
        } catch (err) {
          // Restore on failure
          if (target) {
            store.update((draft) => {
              draft.signals = mergePaginatedSignals(draft.signals, [target]);
              if (prevStats) draft.signalStats = prevStats;
            });
          }
          if (prevFiltered.length) {
            filteredSignals = prevFiltered;
            render();
          }
          showToast(err?.message || '撤回失败，请稍后重试', 'error');
        }
      });
      return;
    }

    // Hug back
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
  syncComposerControls();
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
