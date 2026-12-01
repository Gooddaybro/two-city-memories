import { escapeHtml, showToast } from './ui.js';
import { MOOD_PRESETS, getPartnerMeta } from '../utils/stage3-logic.js';
import {
  DEFAULT_CUSTOM_PRESETS,
  SIGNAL_NOTE_MAX_LENGTH,
  SIGNAL_REACTION_EMOJIS,
  computeSchedulePresetTime,
  mergePaginatedSignals,
  normalizeCustomPresets,
  normalizeReactions,
  normalizeSignalNote,
  normalizeUrgency,
  isBeijingQuietHours,
  parseSignalDeepLink,
  resolveDefaultUrgency,
  resolveSignalStats,
  toggleReactionList,
  validateDeliverAt
} from '../utils/stage5-signal-logic.js';
import { isoToDateTimeLocal, dateTimeLocalToIso } from '../utils/stage4-agent-logic.js';
import { compressImageFile, formatFileSize } from '../utils/image-compressor.js';

const COLLAPSED_LIMIT = 5;
const REVEALED_SPOILERS_KEY = 'two_city_revealed_spoilers_v1';
const VIEW_MODE_KEY = 'two_city_signal_view_v1';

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

function loadViewMode() {
  try {
    return window.localStorage.getItem(VIEW_MODE_KEY) === 'bubbles' ? 'bubbles' : 'cards';
  } catch {
    return 'cards';
  }
}

function saveViewMode(mode) {
  try {
    window.localStorage.setItem(VIEW_MODE_KEY, mode === 'bubbles' ? 'bubbles' : 'cards');
  } catch {
    // Ignore storage error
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

function formatHourMinute(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function initSignalsModule(
  store,
  cloud,
  { doodle = null, onOpenPhoto = null, onOpenPresetsModal = null, onOpenShortcutModal = null } = {}
) {
  const identityBtn = document.getElementById('identityBadgeBtn');
  const syncModeBadge = document.getElementById('cloudSyncModeBadge');
  const openShortcutModalBtn = document.getElementById('openShortcutModalBtn');
  const manualSyncBtn = document.getElementById('manualCloudSyncBtn');

  // Claim Modal
  const claimModal = document.getElementById('claimIdentityModal');
  const claimPartnerRadios = Array.from(document.querySelectorAll('input[name="claimPartner"]'));
  const claimPasscodeInput = document.getElementById('claimPasscodeInput');
  const claimErrorEl = document.getElementById('claimErrorText');
  const claimSubmitBtn = document.getElementById('claimSubmitBtn');
  const claimLogoutBtn = document.getElementById('claimLogoutBtn');
  const claimOpenShortcutBtn = document.getElementById('claimOpenShortcutBtn');

  // Mood Modal
  const moodModal = document.getElementById('moodModal');
  const moodPresetsGrid = document.getElementById('moodPresetsGrid');
  const moodCustomNoteInput = document.getElementById('moodCustomNoteInput');
  const saveMoodBtn = document.getElementById('saveMoodBtn');

  // Signal Launcher & M5.2/M5.3 Composer Controls
  const signalBaseCard = document.getElementById('signalBaseCard');
  const signalComposeForm = document.getElementById('signalComposeForm');
  const signalReplyBar = document.getElementById('signalReplyBar');
  const signalReplyBarText = document.getElementById('signalReplyBarText');
  const cancelSignalReplyBtn = document.getElementById('cancelSignalReplyBtn');
  const signalPresetBar = document.getElementById('signalPresetBar');
  const openSignalPresetsBtn = document.getElementById('openSignalPresetsBtn');
  const signalNoteInput = document.getElementById('signalNoteInput');
  const sendCustomSignalBtn = document.getElementById('sendCustomSignalBtn');
  const signalCharCount = document.getElementById('signalCharCount');
  const signalImageInput = document.getElementById('signalImageInput');
  const signalPickImageBtn = document.getElementById('signalPickImageBtn');
  const signalDoodleBtn = document.getElementById('signalDoodleBtn');
  const signalSpoilerToggle = document.getElementById('signalSpoilerToggle');
  const signalScheduleToggle = document.getElementById('signalScheduleToggle');
  const signalScheduleBar = document.getElementById('signalScheduleBar');
  const signalDeliverAtInput = document.getElementById('signalDeliverAtInput');
  const closeScheduleBarBtn = document.getElementById('closeScheduleBarBtn');
  const signalUrgencyBar = document.getElementById('signalUrgencyBar');
  const signalModeHint = document.getElementById('signalModeHint');
  const signalAttachmentPreview = document.getElementById('signalAttachmentPreview');
  const signalAttachmentThumb = document.getElementById('signalAttachmentThumb');
  const signalAttachmentLabel = document.getElementById('signalAttachmentLabel');
  const signalAttachmentMeta = document.getElementById('signalAttachmentMeta');
  const removeSignalAttachmentBtn = document.getElementById('removeSignalAttachmentBtn');

  // Pending Scheduled Signals Tray
  const signalScheduledBox = document.getElementById('signalScheduledBox');
  const signalScheduledTitle = document.getElementById('signalScheduledTitle');
  const signalScheduledList = document.getElementById('signalScheduledList');

  // Heartbeat Wall & View/Pagination Controls
  const signalPulseStage = document.getElementById('signalPulseStage');
  const signalWeeklyEl = document.getElementById('signalWeeklyCount');
  const signalTotalEl = document.getElementById('signalTotalCount');
  const signalWallTitleEl = document.getElementById('signalWallTitle');
  const signalViewModeBar = document.getElementById('signalViewModeBar');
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

  // M5.2 & M5.3 Composer state
  let selectedUrgency = resolveDefaultUrgency();
  let spoilerMode = false;
  let scheduleMode = false;
  let pendingAttachment = null;
  let replyTarget = null; // { id, from, label, note }
  let viewMode = loadViewMode();
  let openReactPickerId = null;
  const revealedSpoilers = loadRevealedSpoilers();
  let confirmingRecallId = null;
  let confirmRecallTimer = null;
  let lastMarkedReadUpTo = '';
  let markReadInFlight = false;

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

  const getActivePresets = () => {
    const custom = store.getState().customPresets;
    return normalizeCustomPresets(custom || DEFAULT_CUSTOM_PRESETS);
  };

  const syncComposerControls = () => {
    signalUrgencyBar?.querySelectorAll('[data-urgency]').forEach((btn) => {
      const val = btn.getAttribute('data-urgency');
      btn.classList.toggle('active', val === selectedUrgency);
    });

    if (signalSpoilerToggle) {
      signalSpoilerToggle.classList.toggle('active', spoilerMode);
      signalSpoilerToggle.setAttribute('aria-pressed', spoilerMode ? 'true' : 'false');
    }

    if (signalScheduleToggle) {
      signalScheduleToggle.classList.toggle('active', scheduleMode);
      signalScheduleToggle.setAttribute('aria-pressed', scheduleMode ? 'true' : 'false');
    }

    if (signalScheduleBar) {
      signalScheduleBar.classList.toggle('hidden', !scheduleMode);
    }

    if (signalReplyBar) {
      if (replyTarget && !scheduleMode) {
        signalReplyBar.classList.remove('hidden');
        const meta = getPartnerMeta(replyTarget.from);
        if (signalReplyBarText) {
          signalReplyBarText.textContent = `${meta.emoji} ${meta.name}：${replyTarget.note || replyTarget.label}`;
        }
      } else {
        signalReplyBar.classList.add('hidden');
      }
    }

    if (sendCustomSignalBtn) {
      if (isSendingSignal) {
        sendCustomSignalBtn.setAttribute('disabled', 'true');
        sendCustomSignalBtn.textContent = pendingAttachment ? '上传中…' : '发送中…';
      } else {
        sendCustomSignalBtn.removeAttribute('disabled');
        if (scheduleMode) {
          sendCustomSignalBtn.textContent = '⏰ 定时投递';
          sendCustomSignalBtn.classList.add('bg-[var(--accent-gold)]', 'text-black');
          sendCustomSignalBtn.classList.remove('bg-rose-500', 'text-white');
        } else if (selectedUrgency === 'urgent') {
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
        signalModeHint.classList.remove(
          'hidden',
          'border-indigo-400/30',
          'bg-indigo-500/10',
          'text-indigo-200',
          'border-amber-400/30',
          'bg-amber-500/10',
          'text-amber-200'
        );
        signalModeHint.classList.add('border-rose-400/35', 'bg-rose-500/10', 'text-rose-300');
        signalModeHint.textContent = '🚨 紧急呼叫：对方手机将持续响铃 30 秒（5 分钟冷却，发送后自动切回默认模式）';
      } else if (spoilerMode) {
        signalModeHint.classList.remove(
          'hidden',
          'border-indigo-400/30',
          'bg-indigo-500/10',
          'text-indigo-200',
          'border-rose-400/35',
          'bg-rose-500/10',
          'text-rose-300'
        );
        signalModeHint.classList.add('border-amber-400/30', 'bg-amber-500/10', 'text-amber-200');
        signalModeHint.textContent = '🙈 隐私盲盒已开启：对方锁屏不显示正文和图片，点进网页手动刮开才可见';
      } else if (selectedUrgency === 'quiet') {
        signalModeHint.classList.remove(
          'hidden',
          'border-rose-400/35',
          'bg-rose-500/10',
          'text-rose-300',
          'border-amber-400/30',
          'bg-amber-500/10',
          'text-amber-200'
        );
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

  const clearReplyTarget = () => {
    replyTarget = null;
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
    if (signalViewModeBar) {
      signalViewModeBar.querySelectorAll('[data-signal-view]').forEach((btn) => {
        const val = btn.getAttribute('data-signal-view');
        btn.classList.toggle('active', val === viewMode);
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

  const maybeMarkSignalsRead = async () => {
    if (markReadInFlight) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (!cloud.isCloudConfigured() || !cloud.isPrivateUnlocked()) return;
    const myPartner = cloud.getIdentity()?.partner;
    if (!myPartner) return;

    const signals = store.getState().signals || [];
    const unreadPartnerSignals = signals.filter((s) => s.from !== myPartner && !s.readAt);
    if (!unreadPartnerSignals.length) return;

    const newestUnreadAt = unreadPartnerSignals[0].createdAt || '';
    if (!newestUnreadAt || newestUnreadAt === lastMarkedReadUpTo) return;

    markReadInFlight = true;
    lastMarkedReadUpTo = newestUnreadAt;
    try {
      const res = await cloud.markSignalsRead(newestUnreadAt);
      if (res?.ok && res.readAt) {
        store.update((draft) => {
          draft.signals = draft.signals.map((s) =>
            s.from !== myPartner && !s.readAt ? { ...s, readAt: res.readAt } : s
          );
        });
      }
    } catch {
      lastMarkedReadUpTo = '';
    } finally {
      markReadInFlight = false;
    }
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
        signalNoteInput.placeholder = `${meta.emoji} 以${meta.nickname}身份给${other.nickname}发一句话（支持多行/附图/定时）...`;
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
    if (claimOpenShortcutBtn) {
      claimOpenShortcutBtn.classList.toggle('hidden', !id);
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

  const renderReactionsStripHtml = (s, myPartner) => {
    const list = normalizeReactions(s.reactions);
    const grouped = new Map();
    for (const item of list) {
      const entry = grouped.get(item.emoji) || { emoji: item.emoji, count: 0, mine: false };
      entry.count += 1;
      if (myPartner && item.by === myPartner) entry.mine = true;
      grouped.set(item.emoji, entry);
    }

    const pillsHtml = Array.from(grouped.values())
      .map(
        (g) => `
        <button type="button" data-react-signal="${escapeHtml(s.id)}" data-react-emoji="${escapeHtml(g.emoji)}" class="signal-reaction-pill ${g.mine ? 'reacted' : ''}">
          <span>${g.emoji}</span>${g.count > 1 ? `<span class="text-[10px] font-mono">${g.count}</span>` : ''}
        </button>
      `
      )
      .join('');

    const pickerOpen = openReactPickerId === s.id;
    const pickerHtml = pickerOpen
      ? `
      <div class="mt-1.5 inline-flex items-center gap-1 px-2 py-1 rounded-full bg-black/40 border border-[var(--border-color)]">
        ${SIGNAL_REACTION_EMOJIS.map(
          (emo) => `
          <button type="button" data-react-signal="${escapeHtml(s.id)}" data-react-emoji="${emo}" class="px-1 text-sm hover:scale-125 transition">${emo}</button>
        `
        ).join('')}
      </div>
    `
      : '';

    return { pillsHtml, pickerHtml };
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

    const replyQuoteHtml = s.replyPreview
      ? `
        <button type="button" data-jump-signal="${escapeHtml(s.replyPreview.id)}" class="signal-reply-quote truncate">
          <span class="text-[var(--accent-gold)] font-mono">↩ ${escapeHtml(getPartnerMeta(s.replyPreview.from).name)}：</span>
          <span>${escapeHtml(s.replyPreview.note || s.replyPreview.label)}</span>
        </button>
      `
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

    const { pillsHtml, pickerHtml } = renderReactionsStripHtml(s, myPartner);

    const statusBadgeHtml = s.huggedBack
      ? `<span class="px-2 py-0.5 rounded-full text-[10px] font-mono text-rose-300 bg-rose-500/10 border border-rose-500/25">🫂 已回抱</span>`
      : canHugBack
        ? `<button type="button" data-hug-signal="${escapeHtml(s.id)}" class="px-2.5 py-0.5 rounded-full text-[10px] font-mono border border-[var(--border-color)] text-[var(--accent-gold)] hover:bg-amber-500/15 transition">🫂 回抱</button>`
        : s.readAt
          ? `<span class="text-[10px] font-mono text-emerald-300/85">👀 已读 ${formatHourMinute(s.readAt)}</span>`
          : '<span class="text-[10px] font-mono text-[var(--text-muted)]">已送达</span>';

    const ownReadExtra =
      isOwn && s.huggedBack && s.readAt
        ? `<span class="text-[9px] font-mono text-emerald-300/75">👀 ${formatHourMinute(s.readAt)}</span>`
        : '';

    const recallBtnHtml = isOwn
      ? confirmingRecallId === s.id
        ? `<button type="button" data-recall-signal="${escapeHtml(s.id)}" class="px-2 py-0.5 rounded-full text-[10px] font-mono border border-rose-400/50 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25 transition">确认撤回?</button>`
        : `<button type="button" data-recall-signal="${escapeHtml(s.id)}" title="撤回并清除对方手机通知栏推送" class="text-[10px] font-mono text-[var(--text-muted)] hover:text-rose-300 transition">撤回</button>`
      : '';

    const actionBarHtml = `
      <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
        <div class="flex flex-wrap items-center gap-1.5">
          ${pillsHtml}
          <button type="button" data-toggle-react-picker="${escapeHtml(s.id)}" title="贴一个轻回应表情" class="signal-reaction-pill text-[10px]">😊+</button>
          <button type="button" data-reply-signal="${escapeHtml(s.id)}" title="引用回复这条消息" class="text-[10px] font-mono text-[var(--text-muted)] hover:text-[var(--accent-gold)] px-1 transition">↩ 回复</button>
          ${recallBtnHtml}
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${ownReadExtra}
          ${statusBadgeHtml}
        </div>
      </div>
      ${pickerHtml}
    `;

    if (viewMode === 'bubbles') {
      const rowAlign = isOwn ? 'justify-end' : 'justify-start';
      const bubbleCls = isOwn ? 'signal-bubble-mine' : 'signal-bubble-partner';
      return `
        <div class="flex ${rowAlign}">
          <div data-signal-card="${escapeHtml(s.id)}" class="${bubbleCls} p-3 max-w-[90%] sm:max-w-[82%] transition-colors ${highlightCls}">
            <div class="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
              <span>${sender.emoji}</span>
              <span class="font-bold text-[var(--text-primary)]">${escapeHtml(sender.name)}</span>
              <span class="px-1.5 py-0.5 rounded-full text-[10px] border border-[var(--border-subtle)] text-[var(--accent-gold)]">${s.icon} ${escapeHtml(s.label)}</span>
              ${urgencyBadge}
              ${spoilerSenderBadge}
              <span class="text-[10px] text-[var(--text-muted)]">${formatShortTime(s.createdAt)}</span>
            </div>
            ${replyQuoteHtml}
            ${contentHtml}
            ${actionBarHtml}
          </div>
        </div>
      `;
    }

    return `
      <div data-signal-card="${escapeHtml(s.id)}" class="p-3 rounded-xl bg-white/5 border border-[var(--border-subtle)] transition-colors ${highlightCls}">
        <div class="flex items-start gap-2.5 min-w-0">
          <span class="w-7 h-7 rounded-full border border-[var(--border-color)] bg-amber-500/10 flex items-center justify-center text-xs shrink-0">${sender.emoji}</span>
          <div class="min-w-0 flex-1">
            <div class="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
              <span class="font-bold text-[var(--text-primary)]">${escapeHtml(sender.name)}</span>
              <span class="px-1.5 py-0.5 rounded-full text-[10px] border border-[var(--border-subtle)] text-[var(--accent-gold)]">${s.icon} ${escapeHtml(s.label)}</span>
              ${urgencyBadge}
              ${spoilerSenderBadge}
              <span class="text-[10px] text-[var(--text-muted)]">${formatShortTime(s.createdAt)}</span>
            </div>
            ${replyQuoteHtml}
            ${contentHtml}
            ${actionBarHtml}
          </div>
        </div>
      </div>
    `;
  };

  const renderScheduledTray = (privateUnlocked, myPartner) => {
    if (!signalScheduledBox || !signalScheduledList) return;
    const list = privateUnlocked
      ? (store.getState().scheduledSignals || []).filter(
          (item) => item.status === 'pending' && (!myPartner || item.from === myPartner)
        )
      : [];
    if (!list.length) {
      signalScheduledBox.classList.add('hidden');
      signalScheduledList.innerHTML = '';
      return;
    }
    signalScheduledBox.classList.remove('hidden');
    if (signalScheduledTitle) {
      signalScheduledTitle.textContent = `⏳ 我的待投递定时纸条 (${list.length})`;
    }
    signalScheduledList.innerHTML = list
      .map(
        (item) => `
        <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white/5 border border-[var(--border-subtle)] text-[11px]">
          <div class="min-w-0 flex-1">
            <div class="font-mono text-[10px] text-[var(--accent-gold)]">
              ⏰ ${formatShortTime(item.deliverAt)} 送达${item.isSpoiler ? ' · 🙈 盲盒' : ''}${item.imagePath ? ' · 📷 附图' : ''}
            </div>
            <p class="text-[var(--text-secondary)] truncate mt-0.5">${escapeHtml(item.note || '附图定时纸条')}</p>
          </div>
          <button type="button" data-cancel-scheduled="${escapeHtml(item.id)}" class="px-2 py-0.5 rounded-full text-[10px] font-mono border border-[var(--border-subtle)] text-[var(--text-muted)] hover:text-rose-300 hover:border-rose-400/40 shrink-0 transition">取消</button>
        </div>
      `
      )
      .join('');
  };

  const render = () => {
    updateIdentityBadge();
    syncComposerControls();
    syncFilterControls();

    const activePresets = getActivePresets();
    if (signalPresetBar) {
      signalPresetBar.innerHTML = activePresets
        .map(
          (p) => `
        <button type="button" data-send-signal="${escapeHtml(p.id)}" class="px-3 py-2 rounded-xl border border-[var(--border-subtle)] hover:border-[var(--accent-gold)] bg-white/5 hover:bg-amber-500/10 transition flex items-center justify-center gap-1.5 text-xs font-sans text-[var(--text-primary)] active:scale-95">
          <span class="text-sm">${escapeHtml(p.icon)}</span>
          <span class="truncate">${escapeHtml(p.label)}</span>
        </button>
      `
        )
        .join('');
    }

    const privateUnlocked = cloud.isPrivateUnlocked();
    const state = store.getState();
    const signals = state.signals || [];
    const stats = resolveSignalStats(signals, state.signalStats);

    if (signalWeeklyEl) signalWeeklyEl.textContent = privateUnlocked ? `${stats.weekly} 次` : '-- 次';
    if (signalTotalEl) signalTotalEl.textContent = privateUnlocked ? `${stats.total} 次` : '-- 次';

    const myPartner = cloud.getIdentity()?.partner || null;
    renderScheduledTray(privateUnlocked, myPartner);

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

    if (signalViewModeBar) {
      signalViewModeBar.classList.toggle('hidden', !privateUnlocked);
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

    if (privateUnlocked) {
      maybeMarkSignalsRead();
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

  const jumpToSignalById = async (sid) => {
    if (!sid) return;
    if (isFilterActive()) resetFilterState();
    let currentSignals = store.getState().signals || [];
    let foundIdx = currentSignals.findIndex((s) => s.id === sid);
    if (foundIdx === -1 && cloud.isCloudConfigured()) {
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
        // Ignore lookup error
      }
    }
    if (foundIdx === -1) {
      showToast('原消息可能已被撤回或找不到啦~');
      return;
    }
    if (foundIdx >= COLLAPSED_LIMIT) {
      wallExpanded = true;
    }
    highlightSignalCard(sid);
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
      }

      if (foundIdx === -1) {
        await jumpToSignalById(sid);
      } else {
        if (foundIdx >= COLLAPSED_LIMIT) wallExpanded = true;
        highlightSignalCard(sid);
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
    lastMarkedReadUpTo = '';
    scheduleMode = false;
    clearPendingAttachment();
    clearReplyTarget();
    resetFilterState();
    cloud.logout({ clearPrivate: true });
    closeClaimModal();
    showToast('已退出当前身份并清理本机私密缓存');
  });

  openShortcutModalBtn?.addEventListener('click', () => {
    onOpenShortcutModal?.();
  });

  claimOpenShortcutBtn?.addEventListener('click', () => {
    closeClaimModal();
    onOpenShortcutModal?.();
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

  // M5.2 & M5.3 Composer Controls bindings
  cancelSignalReplyBtn?.addEventListener('click', clearReplyTarget);
  openSignalPresetsBtn?.addEventListener('click', () => onOpenPresetsModal?.());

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

  signalScheduleToggle?.addEventListener('click', () => {
    scheduleMode = !scheduleMode;
    if (scheduleMode && signalDeliverAtInput && !signalDeliverAtInput.value) {
      signalDeliverAtInput.value = isoToDateTimeLocal(computeSchedulePresetTime('30m'));
    }
    syncComposerControls();
  });

  closeScheduleBarBtn?.addEventListener('click', () => {
    scheduleMode = false;
    syncComposerControls();
  });

  signalScheduleBar?.addEventListener('click', (e) => {
    const presetBtn = e.target.closest('[data-schedule-preset]');
    if (!presetBtn) return;
    const key = presetBtn.getAttribute('data-schedule-preset');
    const targetIso = computeSchedulePresetTime(key);
    if (signalDeliverAtInput) {
      signalDeliverAtInput.value = isoToDateTimeLocal(targetIso);
    }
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

  // Dispatch signal or scheduled note
  const dispatchSignal = (preset, customNote, { overrideUrgency = null } = {}) => {
    requireIdentity(async (partner) => {
      if (isSendingSignal) return;

      const attachmentSnapshot = pendingAttachment;
      const urgencyToSend = overrideUrgency || selectedUrgency;
      const spoilerToSend = spoilerMode;
      const rawInput = normalizeSignalNote(customNote || '', SIGNAL_NOTE_MAX_LENGTH);
      const fallbackImageNote = attachmentSnapshot
        ? attachmentSnapshot.isDoodle
          ? '画了一张小涂鸦送给你 🎨'
          : '分享了一张随手拍 📷'
        : preset.defaultNote;
      const noteText = rawInput || fallbackImageNote;

      // Branch A: Schedule for later delivery
      if (scheduleMode) {
        const localVal = signalDeliverAtInput?.value || '';
        const deliverIso = dateTimeLocalToIso(localVal);
        const check = validateDeliverAt(deliverIso);
        if (!check.ok) {
          showToast(check.error, 'error');
          return;
        }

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

          const scheduledPayload = {
            id: `sch_${Date.now()}`,
            presetId: preset.id,
            icon: '⏰',
            label: preset.id === 'custom' ? '定时纸条' : preset.label,
            note: noteText,
            urgency: urgencyToSend,
            imagePath: uploadedImagePath,
            isSpoiler: spoilerToSend,
            deliverAt: check.iso
          };

          const res = await cloud.scheduleSignal(scheduledPayload);
          const itemToStore = res?.scheduled || {
            ...scheduledPayload,
            from: partner,
            imageUrl: attachmentSnapshot?.previewDataUrl || '',
            status: 'pending',
            createdAt: new Date().toISOString()
          };
          store.update((draft) => {
            draft.scheduledSignals = [...(draft.scheduledSignals || []), itemToStore].sort(
              (a, b) => Date.parse(a.deliverAt) - Date.parse(b.deliverAt)
            );
          });

          if (signalNoteInput) {
            signalNoteInput.value = '';
            autoResizeInput();
          }
          pendingAttachment = null;
          if (signalImageInput) signalImageInput.value = '';
          scheduleMode = false;
          spoilerMode = false;
          if (urgencyToSend === 'urgent') selectedUrgency = resolveDefaultUrgency();

          showToast(
            res?.localOnly
              ? `已安排定时纸条（本地预览，${formatShortTime(check.iso)}）`
              : `⏰ 定时纸条已排期：将在 ${formatShortTime(check.iso)} 准时推达对方 iPhone！`,
            'success'
          );
        } catch (err) {
          showToast(err?.message || '定时纸条设定失败，请稍后重试', 'error');
        } finally {
          isSendingSignal = false;
          syncComposerControls();
        }
        return;
      }

      // Branch B: Immediate delivery
      if (Date.now() - lastLocalPokeAt < 5000) {
        showToast('电波正在飞行中，稍等 5 秒再发~');
        return;
      }

      const replySnapshot = replyTarget ? { ...replyTarget } : null;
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
        replyToId: replySnapshot?.id || null,
        replyPreview: replySnapshot,
        reactions: [],
        readAt: null,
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
      replyTarget = null;
      if (signalImageInput) signalImageInput.value = '';
      if (urgencyToSend === 'urgent') {
        selectedUrgency = resolveDefaultUrgency();
      }
      if (spoilerToSend) {
        spoilerMode = false;
      }
      triggerPulseEffect(partner, replySnapshot ? '回复悄悄话' : preset.id === 'custom' ? '悄悄话' : preset.label);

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
          isSpoiler: signal.isSpoiler,
          replyToId: signal.replyToId || undefined
        });

        if (res?.signal) {
          store.update((draft) => {
            draft.signals = draft.signals.map((s) =>
              s.id === signal.id
                ? {
                    ...s,
                    imageUrl: res.signal.imageUrl || s.imageUrl,
                    replyPreview: res.signal.replyPreview || s.replyPreview
                  }
                : s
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
                    : replySnapshot
                      ? '↩ 回复已送达对方 iPhone 锁屏！'
                      : '已发送给对方，对方 iPhone 锁屏即将响起 Bark 提醒！';
          showToast(tip, 'success');
        } else {
          showToast(`已同步到心跳墙（对方 Bark 未送达：${res.push?.reason || res.push?.status || '未配置'}）`, 'error');
        }
      } catch (err) {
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
        if (attachmentSnapshot) pendingAttachment = attachmentSnapshot;
        if (replySnapshot) replyTarget = replySnapshot;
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

  signalViewModeBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-signal-view]');
    if (!btn) return;
    const nextView = btn.getAttribute('data-signal-view') === 'bubbles' ? 'bubbles' : 'cards';
    if (nextView === viewMode) return;
    viewMode = nextView;
    saveViewMode(viewMode);
    render();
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
    const activePresets = getActivePresets();
    const preset = activePresets.find((p) => p.id === presetId) || activePresets[0];
    const presetUrgency = preset.urgency && preset.urgency !== 'normal' ? preset.urgency : null;
    dispatchSignal(preset, signalNoteInput?.value || '', { overrideUrgency: presetUrgency });
  });

  signalScheduledList?.addEventListener('click', (e) => {
    const cancelBtn = e.target.closest('[data-cancel-scheduled]');
    if (!cancelBtn) return;
    const schId = cancelBtn.getAttribute('data-cancel-scheduled');
    if (!schId) return;
    requireIdentity(async () => {
      const prev = [...(store.getState().scheduledSignals || [])];
      store.update((draft) => {
        draft.scheduledSignals = (draft.scheduledSignals || []).filter((item) => item.id !== schId);
      });
      try {
        await cloud.cancelScheduledSignal(schId);
        showToast('已取消该条定时纸条投递');
      } catch (err) {
        store.update((draft) => {
          draft.scheduledSignals = prev;
        });
        showToast(err?.message || '取消失败，请稍后重试', 'error');
      }
    });
  });

  signalWallEl?.addEventListener('click', (e) => {
    if (e.target.closest('[data-unlock-private]')) {
      openClaimModal(null);
      return;
    }

    // Jump to quoted original signal
    const jumpBtn = e.target.closest('[data-jump-signal]');
    if (jumpBtn) {
      const targetSid = jumpBtn.getAttribute('data-jump-signal');
      if (targetSid) jumpToSignalById(targetSid);
      return;
    }

    // Start replying to a signal
    const replyBtn = e.target.closest('[data-reply-signal]');
    if (replyBtn) {
      const sid = replyBtn.getAttribute('data-reply-signal');
      const target =
        (store.getState().signals || []).find((s) => s.id === sid) ||
        filteredSignals.find((s) => s.id === sid);
      if (target) {
        scheduleMode = false;
        replyTarget = {
          id: target.id,
          from: target.from,
          label: target.label,
          note: target.isSpoiler ? '🔒 隐私盲盒纸条' : String(target.note || '').slice(0, 60)
        };
        syncComposerControls();
        signalNoteInput?.focus();
      }
      return;
    }

    // Toggle inline 6-emoji reaction picker
    const pickerToggle = e.target.closest('[data-toggle-react-picker]');
    if (pickerToggle) {
      const sid = pickerToggle.getAttribute('data-toggle-react-picker');
      openReactPickerId = openReactPickerId === sid ? null : sid;
      render();
      return;
    }

    // Tap a reaction emoji (toggle on/off)
    const reactBtn = e.target.closest('[data-react-signal]');
    if (reactBtn) {
      const sid = reactBtn.getAttribute('data-react-signal');
      const emoji = reactBtn.getAttribute('data-react-emoji');
      if (!sid || !emoji) return;
      openReactPickerId = null;

      requireIdentity(async (partner) => {
        const target =
          (store.getState().signals || []).find((s) => s.id === sid) ||
          filteredSignals.find((s) => s.id === sid);
        if (!target) return;

        const prevReactions = normalizeReactions(target.reactions);
        const prevHugged = Boolean(target.huggedBack);
        const optimistic = toggleReactionList(prevReactions, emoji, partner);
        const nextHugged =
          prevHugged || optimistic.reactions.some((r) => r.emoji === '🫂' && r.by !== target.from);

        const applyUpdate = (reactions, huggedBack) => {
          store.update((draft) => {
            draft.signals = draft.signals.map((s) =>
              s.id === sid ? { ...s, reactions, huggedBack } : s
            );
          });
          if (filteredSignals.length) {
            filteredSignals = filteredSignals.map((s) =>
              s.id === sid ? { ...s, reactions, huggedBack } : s
            );
            render();
          }
        };

        applyUpdate(optimistic.reactions, nextHugged);
        try {
          const res = await cloud.reactToSignal(sid, emoji);
          if (res?.reactions) {
            applyUpdate(res.reactions, Boolean(res.huggedBack));
          }
          if (optimistic.added) {
            showToast(res?.localOnly ? `已贴上 ${emoji}` : `已回应 ${emoji} 并轻提示对方`);
          }
        } catch (err) {
          applyUpdate(prevReactions, prevHugged);
          showToast(err?.message || '表情回应同步失败，请稍后重试', 'error');
        }
      });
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
        const target =
          snapshotSignals.find((s) => s.id === sid) || filteredSignals.find((s) => s.id === sid);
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

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        maybeMarkSignalsRead();
      }
    });
  }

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
