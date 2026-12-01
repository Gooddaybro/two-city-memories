import { escapeHtml, showToast } from './ui.js';
import {
  DEFAULT_CUSTOM_PRESETS,
  MAX_CUSTOM_PRESETS,
  normalizeCustomPresets
} from '../utils/stage5-signal-logic.js';

export function initSignalPresetsModal(store, cloud, { requireIdentity = null } = {}) {
  const modal = document.getElementById('signalPresetsModal');
  const listEl = document.getElementById('signalPresetsEditorList');
  const addBtn = document.getElementById('addCustomPresetBtn');
  const resetBtn = document.getElementById('resetCustomPresetsBtn');
  const saveBtn = document.getElementById('saveCustomPresetsBtn');
  const closeBtn = document.getElementById('closePresetsModalBtn');
  const cancelBtn = document.getElementById('cancelPresetsModalBtn');

  if (!modal || !listEl) {
    return { open: () => {}, close: () => {} };
  }

  let draftPresets = [];

  const renderRows = () => {
    listEl.innerHTML = draftPresets
      .map(
        (p, idx) => `
      <div data-preset-row="${idx}" class="p-2.5 rounded-2xl bg-white/5 border border-[var(--border-subtle)] space-y-2">
        <div class="grid grid-cols-[54px_1fr_88px_28px] gap-1.5 items-center">
          <input
            type="text"
            data-field="icon"
            maxlength="8"
            value="${escapeHtml(p.icon)}"
            placeholder="✨"
            class="app-input rounded-xl px-2 py-1.5 text-center text-sm"
          >
          <input
            type="text"
            data-field="label"
            maxlength="12"
            value="${escapeHtml(p.label)}"
            placeholder="短标签（如：实验救命）"
            class="app-input rounded-xl px-2.5 py-1.5 text-xs"
          >
          <select data-field="urgency" class="app-input rounded-xl px-2 py-1.5 text-[11px] font-mono">
            <option value="normal" ${p.urgency === 'normal' ? 'selected' : ''}>💌 普通</option>
            <option value="quiet" ${p.urgency === 'quiet' ? 'selected' : ''}>🌙 轻发</option>
            <option value="urgent" ${p.urgency === 'urgent' ? 'selected' : ''}>🚨 呼叫</option>
          </select>
          <button
            type="button"
            data-remove-preset="${idx}"
            aria-label="删除暗号"
            class="text-xs font-mono text-[var(--text-muted)] hover:text-rose-400 transition text-center"
          >✕</button>
        </div>
        <input
          type="text"
          data-field="defaultNote"
          maxlength="100"
          value="${escapeHtml(p.defaultNote)}"
          placeholder="点击这个暗号时默认发送的一句话..."
          class="app-input w-full rounded-xl px-2.5 py-1.5 text-xs"
        >
      </div>
    `
      )
      .join('');

    if (addBtn) {
      addBtn.disabled = draftPresets.length >= MAX_CUSTOM_PRESETS;
    }
  };

  const syncDraftFromDom = () => {
    const rows = Array.from(listEl.querySelectorAll('[data-preset-row]'));
    draftPresets = rows.map((rowEl, idx) => {
      const prev = draftPresets[idx] || {};
      const icon = rowEl.querySelector('[data-field="icon"]')?.value || '✨';
      const label = rowEl.querySelector('[data-field="label"]')?.value || '';
      const defaultNote = rowEl.querySelector('[data-field="defaultNote"]')?.value || '';
      const urgency = rowEl.querySelector('[data-field="urgency"]')?.value || 'normal';
      return {
        id: prev.id || `custom_${Date.now()}_${idx}`,
        icon,
        label,
        defaultNote,
        urgency,
        sound: urgency === 'quiet' ? 'silence' : urgency === 'urgent' ? 'alarm' : 'bell'
      };
    });
  };

  const close = () => {
    modal.classList.add('hidden');
  };

  const open = () => {
    const doOpen = () => {
      const existing = store.getState().customPresets;
      draftPresets = normalizeCustomPresets(existing || DEFAULT_CUSTOM_PRESETS);
      renderRows();
      modal.classList.remove('hidden');
    };
    if (typeof requireIdentity === 'function') {
      requireIdentity(() => doOpen());
    } else {
      doOpen();
    }
  };

  listEl.addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-remove-preset]');
    if (!delBtn) return;
    syncDraftFromDom();
    if (draftPresets.length <= 1) {
      showToast('至少要保留 1 个快捷暗号哦~');
      return;
    }
    const idx = Number(delBtn.getAttribute('data-remove-preset'));
    draftPresets.splice(idx, 1);
    renderRows();
  });

  addBtn?.addEventListener('click', () => {
    syncDraftFromDom();
    if (draftPresets.length >= MAX_CUSTOM_PRESETS) {
      showToast(`最多可配置 ${MAX_CUSTOM_PRESETS} 个常用暗号`);
      return;
    }
    draftPresets.push({
      id: `custom_${Date.now()}`,
      icon: '✨',
      label: '',
      defaultNote: '',
      urgency: 'normal',
      sound: 'bell'
    });
    renderRows();
    const lastLabel = listEl.querySelector(`[data-preset-row="${draftPresets.length - 1}"] [data-field="label"]`);
    lastLabel?.focus();
  });

  resetBtn?.addEventListener('click', () => {
    draftPresets = DEFAULT_CUSTOM_PRESETS.map((p) => ({ ...p }));
    renderRows();
    showToast('已恢复默认 4 个双城暗号，点保存即可生效');
  });

  saveBtn?.addEventListener('click', async () => {
    syncDraftFromDom();
    const nonEmpty = draftPresets.filter((p) => String(p.label || '').trim().length > 0);
    if (!nonEmpty.length) {
      showToast('请至少填写 1 个暗号名称', 'error');
      return;
    }
    const cleaned = normalizeCustomPresets(nonEmpty);
    saveBtn.setAttribute('disabled', 'true');
    try {
      const res = await cloud.saveSignalPresets(cleaned);
      const saved = Array.isArray(res?.customPresets) && res.customPresets.length ? res.customPresets : cleaned;
      store.update((draft) => {
        draft.customPresets = saved;
      });
      close();
      showToast(
        res?.localOnly ? '快捷暗号已保存到本机 ✨' : '专属快捷暗号已双端云同步 ✨',
        'success'
      );
    } catch (err) {
      showToast(err?.message || '保存暗号失败，请稍后重试', 'error');
    } finally {
      saveBtn.removeAttribute('disabled');
    }
  });

  closeBtn?.addEventListener('click', close);
  cancelBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  return { open, close };
}
