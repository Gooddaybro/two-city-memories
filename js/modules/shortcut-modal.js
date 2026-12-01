import { escapeHtml, showToast } from './ui.js';
import { getPartnerMeta } from '../utils/stage3-logic.js';
import {
  buildShortcutQuickEndpoint,
  buildShortcutTemplates
} from '../utils/stage5-signal-logic.js';

function formatShortDateTime(iso) {
  if (!iso) return '尚未使用';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '尚未使用';
  const pad = (n) => String(n).padStart(2, '0');
  const now = new Date();
  const prefix = d.getFullYear() !== now.getFullYear() ? `${d.getFullYear()}-` : '';
  return `${prefix}${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function copyTextToClipboard(text, label = '内容') {
  const value = String(text || '');
  if (!value) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(value);
      showToast(`已复制${label} 📋`, 'success');
      return true;
    }
  } catch {
    // Fall back to execCommand below
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = value;
    ta.setAttribute('readonly', 'true');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    if (ok) {
      showToast(`已复制${label} 📋`, 'success');
      return true;
    }
  } catch {
    // Ignore copy fallback failure
  }

  showToast(`复制失败，请手动长按复制${label}`, 'error');
  return false;
}

export function initShortcutModal(cloud, { requireIdentity = null } = {}) {
  const modal = document.getElementById('shortcutSetupModal');
  const closeBtn = document.getElementById('closeShortcutModalBtn');
  const doneBtn = document.getElementById('doneShortcutModalBtn');
  const identitySubtitle = document.getElementById('shortcutModalIdentity');
  const statusBox = document.getElementById('shortcutTokenStatusBox');
  const revealedBox = document.getElementById('shortcutRevealedBox');
  const revealedTokenCode = document.getElementById('shortcutRevealedToken');
  const copyRevealedBtn = document.getElementById('copyShortcutTokenBtn');
  const generateBtn = document.getElementById('generateShortcutTokenBtn');
  const revokeBtn = document.getElementById('revokeShortcutTokenBtn');
  const endpointText = document.getElementById('shortcutEndpointText');
  const copyEndpointBtn = document.getElementById('copyShortcutEndpointBtn');
  const templateTabs = document.getElementById('shortcutTemplateTabs');
  const templateDesc = document.getElementById('shortcutTemplateDesc');
  const templateJsonEl = document.getElementById('shortcutTemplateJson');
  const copyJsonBtn = document.getElementById('copyShortcutJsonBtn');

  if (!modal) {
    return { open: () => {}, close: () => {} };
  }

  let activeTemplateId = 'prompt_note';
  let revealedToken = '';
  let isBusy = false;
  let confirmingRevoke = false;
  let confirmRevokeTimer = null;
  let tokenState = {
    loading: false,
    localOnly: false,
    schemaMigrated: true,
    configured: false,
    prefix: '',
    createdAt: null,
    lastUsedAt: null,
    error: ''
  };

  const resetRevokeConfirm = () => {
    confirmingRevoke = false;
    if (confirmRevokeTimer) {
      window.clearTimeout(confirmRevokeTimer);
      confirmRevokeTimer = null;
    }
  };

  const getIdentityContext = () => {
    const partner = cloud.getIdentity()?.partner === 'lyg' ? 'lyg' : 'beijing';
    const me = getPartnerMeta(partner);
    const other = getPartnerMeta(partner === 'beijing' ? 'lyg' : 'beijing');
    return { partner, me, other };
  };

  const getCurrentEndpoint = () => {
    return (
      buildShortcutQuickEndpoint(cloud.getApiBaseUrl()) ||
      'https://<你的Supabase项目>.supabase.co/functions/v1/two-city-api/signals/quick'
    );
  };

  const getCurrentTemplates = () => {
    const { other } = getIdentityContext();
    const tokenPlaceholder = revealedToken
      ? revealedToken
      : tokenState.configured
        ? '<粘贴你保存的 tcsk_ 专属密钥>'
        : '<先点击上方生成专属密钥>';
    return buildShortcutTemplates({
      token: tokenPlaceholder,
      partnerNick: other.nickname
    });
  };

  const renderStatus = () => {
    const { me, other } = getIdentityContext();
    if (identitySubtitle) {
      identitySubtitle.textContent = `当前身份：${me.emoji} ${me.name}（直达${other.nickname}手机 · 仅限发信号，不可读其他隐私）`;
    }

    if (endpointText) {
      endpointText.textContent = getCurrentEndpoint();
    }

    if (statusBox) {
      if (tokenState.loading) {
        statusBox.innerHTML = `
          <div class="flex items-center gap-2 text-xs font-mono text-[var(--text-muted)]">
            <span class="inline-block w-2 h-2 rounded-full bg-[var(--accent-gold)] animate-pulse"></span>
            <span>正在查询云端专属密钥状态…</span>
          </div>
        `;
      } else if (tokenState.localOnly) {
        statusBox.innerHTML = `
          <div class="space-y-1 text-xs">
            <div class="font-mono text-[var(--accent-gold)]">✨ 本地体验模式</div>
            <p class="text-[11px] text-[var(--text-muted)] leading-relaxed">
              当前未配置云端 API 或未云端认领身份，配置后即可生成可吊销的 iPhone 快捷指令专属密钥。
            </p>
          </div>
        `;
      } else if (tokenState.schemaMigrated === false) {
        statusBox.innerHTML = `
          <div class="space-y-1 text-xs">
            <div class="font-mono text-amber-300">⚠️ 云端数据库待执行 M5.4 建表 SQL</div>
            <p class="text-[11px] text-[var(--text-muted)] leading-relaxed">
              请先在 Supabase SQL Editor 运行 <code class="text-[var(--text-secondary)]">shortcut_tokens</code> 建表脚本，再回来点击生成专属密钥。
            </p>
          </div>
        `;
      } else if (tokenState.error) {
        statusBox.innerHTML = `
          <div class="space-y-1 text-xs">
            <div class="font-mono text-amber-300">⚠️ 暂未连上云端密钥服务</div>
            <p class="text-[11px] text-[var(--text-muted)] leading-relaxed">
              ${escapeHtml(tokenState.error)}（下方接口地址与 JSON 模板仍可提前预览复制）
            </p>
          </div>
        `;
      } else if (tokenState.configured) {
        statusBox.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div class="flex items-center gap-2 min-w-0">
              <span class="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-400/30 text-emerald-300 font-mono text-[10px]">● 已启用</span>
              <code class="font-mono text-xs text-[var(--text-primary)] truncate">${escapeHtml(tokenState.prefix || 'tcsk_••••')}</code>
            </div>
            <span class="text-[10px] font-mono text-[var(--text-muted)]">最近使用：${escapeHtml(formatShortDateTime(tokenState.lastUsedAt))}</span>
          </div>
          <div class="text-[10px] font-mono text-[var(--text-muted)] mt-1.5">
            生成时间：${escapeHtml(formatShortDateTime(tokenState.createdAt))} · 云端仅存 SHA-256 哈希，丢失可随时重置
          </div>
        `;
      } else {
        statusBox.innerHTML = `
          <div class="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span class="px-2 py-0.5 rounded-full bg-white/5 border border-[var(--border-subtle)] text-[var(--text-muted)] font-mono text-[10px]">○ 尚未生成</span>
            <span class="text-[10px] font-mono text-[var(--text-muted)]">每个身份各自独立管理</span>
          </div>
          <p class="text-[11px] text-[var(--text-muted)] mt-1.5 leading-relaxed">
            点击下方「生成专属密钥」，把 <code class="text-[var(--text-secondary)]">tcsk_</code> 密钥填进 iPhone 快捷指令，锁屏点一下就能给${escapeHtml(other.nickname)}发纸条。
          </p>
        `;
      }
    }

    if (revealedBox && revealedTokenCode) {
      if (revealedToken) {
        revealedBox.classList.remove('hidden');
        revealedTokenCode.textContent = revealedToken;
      } else {
        revealedBox.classList.add('hidden');
        revealedTokenCode.textContent = '';
      }
    }

    if (generateBtn) {
      const canOperate = !isBusy && !tokenState.loading && !tokenState.localOnly && tokenState.schemaMigrated !== false;
      generateBtn.disabled = !canOperate;
      generateBtn.textContent = isBusy
        ? '⏳ 处理中…'
        : tokenState.configured
          ? '🔄 重置新密钥'
          : '✨ 生成专属密钥';
    }

    if (revokeBtn) {
      const showRevoke = !tokenState.loading && !tokenState.localOnly && tokenState.configured;
      revokeBtn.classList.toggle('hidden', !showRevoke);
      revokeBtn.disabled = isBusy;
      if (confirmingRevoke) {
        revokeBtn.textContent = '确认吊销？';
        revokeBtn.classList.add('bg-rose-500/20', 'border-rose-400/50', 'text-rose-200');
        revokeBtn.classList.remove('text-rose-400');
      } else {
        revokeBtn.textContent = '停用吊销';
        revokeBtn.classList.remove('bg-rose-500/20', 'border-rose-400/50', 'text-rose-200');
        revokeBtn.classList.add('text-rose-400');
      }
    }
  };

  const renderTemplates = () => {
    const templates = getCurrentTemplates();
    const active = templates.find((t) => t.id === activeTemplateId) || templates[0];
    activeTemplateId = active.id;

    if (templateTabs) {
      templateTabs.innerHTML = templates
        .map((tpl) => {
          const shortLabel =
            tpl.id === 'prompt_note'
              ? '💬 弹窗输字'
              : tpl.id === 'one_tap_miss'
                ? '🐾 一键想你'
                : '🚨 紧急呼叫';
          return `
            <button
              type="button"
              data-shortcut-tpl="${escapeHtml(tpl.id)}"
              class="signal-filter-chip ${tpl.id === active.id ? 'active' : ''}"
            >${shortLabel}</button>
          `;
        })
        .join('');
    }

    if (templateDesc) {
      templateDesc.textContent = `${active.title} — ${active.desc}`;
    }

    if (templateJsonEl) {
      templateJsonEl.textContent = active.json;
    }
  };

  const renderAll = () => {
    renderStatus();
    renderTemplates();
  };

  const loadTokenStatus = async () => {
    tokenState = { ...tokenState, loading: true, error: '' };
    renderAll();

    try {
      const res = await cloud.fetchShortcutTokenStatus();
      tokenState = {
        loading: false,
        localOnly: Boolean(res?.localOnly),
        schemaMigrated: res?.schemaMigrated !== false,
        configured: Boolean(res?.configured),
        prefix: String(res?.prefix || ''),
        createdAt: res?.createdAt || null,
        lastUsedAt: res?.lastUsedAt || null,
        error: ''
      };
    } catch (err) {
      tokenState = {
        ...tokenState,
        loading: false,
        localOnly: false,
        error: err?.message || '云端查询失败'
      };
    }
    renderAll();
  };

  const close = () => {
    revealedToken = '';
    resetRevokeConfirm();
    modal.classList.add('hidden');
  };

  const open = () => {
    const doOpen = () => {
      revealedToken = '';
      resetRevokeConfirm();
      modal.classList.remove('hidden');
      loadTokenStatus();
    };
    if (typeof requireIdentity === 'function') {
      requireIdentity(() => doOpen());
    } else {
      doOpen();
    }
  };

  generateBtn?.addEventListener('click', async () => {
    if (isBusy) return;
    isBusy = true;
    resetRevokeConfirm();
    renderStatus();
    try {
      const res = await cloud.rotateShortcutToken();
      if (res?.localOnly) {
        showToast('请先配置云端同步并认领身份后再生成密钥');
      } else if (res?.token) {
        revealedToken = String(res.token);
        tokenState = {
          loading: false,
          localOnly: false,
          schemaMigrated: true,
          configured: true,
          prefix: String(res.prefix || ''),
          createdAt: res.createdAt || new Date().toISOString(),
          lastUsedAt: null,
          error: ''
        };
        showToast('专属快捷指令密钥已生成！下方模板已自动填入，请及时复制 ✨', 'success');
      }
    } catch (err) {
      showToast(err?.message || '生成专属密钥失败，请稍后重试', 'error');
    } finally {
      isBusy = false;
      renderAll();
    }
  });

  revokeBtn?.addEventListener('click', async () => {
    if (isBusy) return;
    if (!confirmingRevoke) {
      confirmingRevoke = true;
      renderStatus();
      confirmRevokeTimer = window.setTimeout(() => {
        confirmingRevoke = false;
        confirmRevokeTimer = null;
        renderStatus();
      }, 4000);
      return;
    }

    resetRevokeConfirm();
    isBusy = true;
    renderStatus();
    try {
      const res = await cloud.revokeShortcutToken();
      if (!res?.localOnly) {
        revealedToken = '';
        tokenState = {
          loading: false,
          localOnly: false,
          schemaMigrated: true,
          configured: false,
          prefix: '',
          createdAt: null,
          lastUsedAt: null,
          error: ''
        };
        showToast('已吊销快捷指令密钥，旧密钥立即失效', 'success');
      }
    } catch (err) {
      showToast(err?.message || '吊销密钥失败，请稍后重试', 'error');
    } finally {
      isBusy = false;
      renderAll();
    }
  });

  copyRevealedBtn?.addEventListener('click', () => {
    if (revealedToken) {
      copyTextToClipboard(revealedToken, '专属密钥');
    }
  });

  copyEndpointBtn?.addEventListener('click', () => {
    copyTextToClipboard(getCurrentEndpoint(), '接口地址');
  });

  templateTabs?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-shortcut-tpl]');
    if (!btn) return;
    const tplId = btn.getAttribute('data-shortcut-tpl');
    if (!tplId || tplId === activeTemplateId) return;
    activeTemplateId = tplId;
    renderTemplates();
  });

  copyJsonBtn?.addEventListener('click', () => {
    const templates = getCurrentTemplates();
    const active = templates.find((t) => t.id === activeTemplateId) || templates[0];
    copyTextToClipboard(active.json, 'JSON 模板');
  });

  closeBtn?.addEventListener('click', close);
  doneBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  return { open, close };
}
