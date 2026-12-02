import { escapeHtml, showToast } from './ui.js';
import { triggerWishConfetti } from './effects.js';
import { compressImageFile, formatFileSize } from '../utils/image-compressor.js';
import { resolveWishPhotoPreview } from '../utils/stage5-m55-logic.js';

function authorBadge(author) {
  if (author === 'beijing') {
    return '<span class="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-sky-500/10 text-sky-300 border border-sky-400/20">🐶 小狗</span>';
  }
  if (author === 'lyg') {
    return '<span class="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-rose-500/10 text-rose-300 border border-rose-400/20">🐷 小猪</span>';
  }
  return '';
}

export function initWishlistModule(
  store,
  cloud,
  { requireIdentity, onOpenClaimModal, onOpenPhoto = null } = {}
) {
  const container = document.getElementById('wishlistContainer');
  const progressText = document.getElementById('wishProgressText');
  const progressBar = document.getElementById('wishProgressBar');
  const form = document.getElementById('addWishForm');
  const input = document.getElementById('newWishInput');

  // M5.5 Check-In Celebration Modal
  const checkinModal = document.getElementById('wishCheckinModal');
  const checkinTitleEl = document.getElementById('wishCheckinTitle');
  const checkinNoteInput = document.getElementById('wishMemoryNoteInput');
  const checkinPickerGrid = document.getElementById('wishPhotoPickerGrid');
  const checkinUploadInput = document.getElementById('wishUploadPhotoInput');
  const checkinUploadBtn = document.getElementById('wishUploadPhotoBtn');
  const checkinPreviewWrap = document.getElementById('wishCheckinPreviewWrap');
  const checkinPreviewImg = document.getElementById('wishCheckinPreviewImg');
  const checkinPreviewLabel = document.getElementById('wishCheckinPreviewLabel');
  const checkinClearPhotoBtn = document.getElementById('wishClearPhotoBtn');
  const checkinConfirmBtn = document.getElementById('confirmWishCheckinBtn');
  const checkinCloseBtn = document.getElementById('closeWishCheckinBtn');
  const checkinCancelBtn = document.getElementById('cancelWishCheckinBtn');

  let activeCheckinWish = null;
  let activeTriggerEl = null;
  let selectedPhotoId = '';
  let selectedPhotoPath = '';
  let selectedPhotoPreview = '';
  let pendingUploadBlob = null;
  let pendingUploadMime = 'image/jpeg';
  let isSavingCheckin = false;

  const getAllSelectablePhotos = () => {
    const state = store.getState();
    const merged = [...(state.cloudPhotos || []), ...(state.photos || [])];
    const seen = new Set();
    return merged.filter((p) => {
      if (!p?.path || seen.has(p.id)) return false;
      seen.add(p.id);
      return true;
    });
  };

  const syncCheckinPreview = () => {
    if (!checkinPreviewWrap || !checkinPreviewImg) return;
    if (selectedPhotoPreview) {
      checkinPreviewWrap.classList.remove('hidden');
      checkinPreviewImg.src = selectedPhotoPreview;
      if (checkinPreviewLabel) {
        checkinPreviewLabel.textContent = pendingUploadBlob
          ? `📷 新拍摄打卡照 · ${formatFileSize(pendingUploadBlob.size)}`
          : '🎞 已关联影集照片（完成打卡后呈拍立得卡片展示）';
      }
    } else {
      checkinPreviewWrap.classList.add('hidden');
      checkinPreviewImg.src = '';
    }

    if (checkinPickerGrid) {
      checkinPickerGrid.querySelectorAll('[data-pick-wish-photo]').forEach((btn) => {
        const pid = btn.getAttribute('data-pick-wish-photo');
        const active = !pendingUploadBlob && pid === selectedPhotoId && Boolean(selectedPhotoId);
        btn.classList.toggle('ring-2', active);
        btn.classList.toggle('ring-[var(--accent-gold)]', active);
        btn.classList.toggle('border-[var(--accent-gold)]', active);
      });
    }
  };

  const closeCheckinModal = () => {
    activeCheckinWish = null;
    activeTriggerEl = null;
    pendingUploadBlob = null;
    if (checkinUploadInput) checkinUploadInput.value = '';
    checkinModal?.classList.add('hidden');
  };

  const openCheckinModal = (wish, triggerEl = null) => {
    if (!checkinModal || !wish) return;
    const state = store.getState();
    activeCheckinWish = wish;
    activeTriggerEl = triggerEl;
    selectedPhotoId = wish.photoId || '';
    selectedPhotoPath = wish.photoPath || '';
    selectedPhotoPreview = resolveWishPhotoPreview(wish, state.photos, state.cloudPhotos);
    pendingUploadBlob = null;
    if (checkinUploadInput) checkinUploadInput.value = '';

    if (checkinTitleEl) {
      checkinTitleEl.textContent = wish.text;
    }
    if (checkinNoteInput) {
      checkinNoteInput.value = wish.memoryNote || '';
    }

    if (checkinPickerGrid) {
      const photos = getAllSelectablePhotos().slice(0, 12);
      checkinPickerGrid.innerHTML = photos
        .map(
          (p) => `
          <button
            type="button"
            data-pick-wish-photo="${escapeHtml(p.id)}"
            data-pick-wish-path="${escapeHtml(p.storagePath || p.path)}"
            data-pick-wish-url="${escapeHtml(p.path)}"
            title="${escapeHtml(p.title || p.city)}"
            class="relative aspect-square rounded-xl overflow-hidden border border-[var(--border-subtle)] bg-white/5 hover:border-[var(--border-color)] transition shrink-0"
          >
            <img src="${escapeHtml(p.path)}" alt="${escapeHtml(p.title || '')}" class="w-full h-full object-cover" loading="lazy">
            <span class="absolute bottom-0 inset-x-0 px-1 py-0.5 text-[9px] font-mono text-white bg-black/60 truncate">${escapeHtml(p.city || p.title || '')}</span>
          </button>
        `
        )
        .join('');
    }

    syncCheckinPreview();
    checkinModal.classList.remove('hidden');
    window.setTimeout(() => checkinNoteInput?.focus(), 60);
  };

  const render = () => {
    const privateUnlocked = !cloud || cloud.isPrivateUnlocked();
    if (!privateUnlocked) {
      if (progressText) progressText.textContent = '🔒 认领身份后同步查看';
      if (progressBar) progressBar.style.width = '0%';
      if (container) {
        container.innerHTML = `
          <div class="p-8 text-center space-y-3">
            <div class="text-2xl">🔒</div>
            <p class="font-serif text-sm text-[var(--text-primary)]">双城研途心愿清单已私密保护</p>
            <p class="text-xs text-[var(--text-muted)]">仅许金阳（小狗）与渐姝君（小猪）认领身份后可同步查看与勾选</p>
            <button type="button" data-unlock-private="1" class="mt-1 px-5 py-2 rounded-full text-xs font-mono bg-[var(--accent-gold)] text-black font-bold hover:opacity-90 transition">
              🔑 输入口令认领身份解锁
            </button>
          </div>
        `;
      }
      return;
    }

    const state = store.getState();
    const wishes = [...(state.wishes || [])].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    );

    if (container) {
      container.innerHTML = wishes
        .map((w, idx) => {
          const pinnedBadge = w.pinned
            ? '<span class="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-mono bg-amber-500/15 text-[var(--accent-gold)] border border-[var(--border-color)]">★ 核心心愿</span>'
            : '';

          const photoPreview = w.done
            ? resolveWishPhotoPreview(w, state.photos, state.cloudPhotos)
            : '';
          const hasCheckinCard = w.done && (Boolean(photoPreview) || Boolean(w.memoryNote));

          const checkinBodyHtml = hasCheckinCard
            ? `
              <div class="mt-2.5 ml-10 p-2.5 rounded-2xl bg-white/5 border border-[var(--border-subtle)] flex items-center gap-3">
                ${
                  photoPreview
                    ? `
                  <button
                    type="button"
                    data-preview-wish-photo="${escapeHtml(w.id)}"
                    class="w-16 h-16 sm:w-20 sm:h-20 rounded-xl overflow-hidden border border-[var(--border-color)] bg-black/30 shrink-0 group/pic relative"
                    title="点击查看大图"
                  >
                    <img src="${escapeHtml(photoPreview)}" alt="${escapeHtml(w.text)}" class="w-full h-full object-cover group-hover/pic:scale-105 transition duration-300" loading="lazy">
                  </button>
                `
                    : ''
                }
                <div class="min-w-0 flex-1 space-y-1">
                  <div class="flex items-center flex-wrap gap-2 text-[10px] font-mono text-[var(--accent-gold)]">
                    <span>✓ 已达成打卡${w.doneAt ? ` · ${escapeHtml(w.doneAt)}` : ''}</span>
                    <button type="button" data-edit-wish-checkin="${escapeHtml(w.id)}" class="text-[var(--text-muted)] hover:text-[var(--accent-gold)] underline-offset-2 hover:underline transition">
                      📸 编辑打卡
                    </button>
                  </div>
                  ${
                    w.memoryNote
                      ? `<p class="text-xs font-serif text-[var(--text-secondary)] leading-relaxed">“${escapeHtml(w.memoryNote)}”</p>`
                      : '<p class="text-[11px] text-[var(--text-muted)]">已定格这段心愿瞬间 ✨</p>'
                  }
                </div>
              </div>
            `
            : w.done
              ? `
                <div class="mt-1.5 ml-10 flex items-center gap-2 text-[10px] font-mono text-[var(--text-muted)]">
                  <span>✓ 完成于 ${escapeHtml(w.doneAt || '美好的一天')}</span>
                  <button type="button" data-edit-wish-checkin="${escapeHtml(w.id)}" class="px-2 py-0.5 rounded-full border border-[var(--border-subtle)] hover:border-[var(--border-color)] text-[var(--accent-gold)] transition">
                    📸 贴合影/写感想
                  </button>
                </div>
              `
              : '';

          return `
            <div class="p-4 sm:p-5 group hover:bg-white/5 transition ${w.pinned ? 'wish-pinned' : ''}">
              <div class="flex items-center justify-between gap-3">
                <div class="flex items-center gap-3.5 min-w-0">
                  <button data-toggle-wish="${escapeHtml(w.id)}" aria-label="切换完成状态" class="w-7 h-7 rounded-full border flex items-center justify-center shrink-0 transition ${
                    w.done
                      ? 'bg-[var(--accent-gold)] border-[var(--accent-gold)] text-black font-bold'
                      : 'border-[var(--border-color)] text-transparent hover:bg-white/5'
                  }">
                    ✓
                  </button>
                  <div class="text-xs sm:text-sm font-sans leading-relaxed ${
                    w.done ? 'line-through text-[var(--text-muted)]' : 'text-[var(--text-primary)]'
                  }">
                    <span>${idx + 1}. ${escapeHtml(w.text)}</span>
                    ${pinnedBadge}
                    ${authorBadge(w.author)}
                  </div>
                </div>
                <button data-delete-wish="${escapeHtml(w.id)}" class="text-xs font-mono text-[var(--text-muted)] sm:opacity-0 sm:group-hover:opacity-100 hover:text-rose-400 transition px-2 py-1 shrink-0">
                  删除
                </button>
              </div>
              ${checkinBodyHtml}
            </div>
          `;
        })
        .join('');
    }

    const doneCount = wishes.filter((w) => w.done).length;
    const total = wishes.length;
    const pct = total > 0 ? Math.round((doneCount / total) * 100) : 0;

    if (progressText) progressText.textContent = `${doneCount} / ${total} (${pct}%)`;
    if (progressBar) progressBar.style.width = `${pct}%`;
  };

  checkinPickerGrid?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-pick-wish-photo]');
    if (!btn) return;
    const pid = btn.getAttribute('data-pick-wish-photo') || '';
    const ppath = btn.getAttribute('data-pick-wish-path') || '';
    const purl = btn.getAttribute('data-pick-wish-url') || '';
    if (selectedPhotoId === pid && !pendingUploadBlob) {
      selectedPhotoId = '';
      selectedPhotoPath = '';
      selectedPhotoPreview = '';
    } else {
      pendingUploadBlob = null;
      selectedPhotoId = pid;
      selectedPhotoPath = ppath;
      selectedPhotoPreview = purl;
    }
    syncCheckinPreview();
  });

  checkinUploadBtn?.addEventListener('click', () => {
    checkinUploadInput?.click();
  });

  checkinUploadInput?.addEventListener('change', async () => {
    const file = checkinUploadInput.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, {
        maxDimension: 1280,
        quality: 0.82,
        preferredMimeType: 'image/jpeg'
      });
      pendingUploadBlob = compressed.blob;
      pendingUploadMime = compressed.mimeType || 'image/jpeg';
      selectedPhotoId = '';
      selectedPhotoPath = '';
      selectedPhotoPreview = compressed.previewDataUrl;
      syncCheckinPreview();
    } catch (err) {
      showToast(err?.message || '读取图片失败，请换一张试试', 'error');
    }
  });

  checkinClearPhotoBtn?.addEventListener('click', () => {
    pendingUploadBlob = null;
    selectedPhotoId = '';
    selectedPhotoPath = '';
    selectedPhotoPreview = '';
    if (checkinUploadInput) checkinUploadInput.value = '';
    syncCheckinPreview();
  });

  checkinConfirmBtn?.addEventListener('click', async () => {
    if (!activeCheckinWish || isSavingCheckin) return;
    const wish = activeCheckinWish;
    const wasAlreadyDone = Boolean(wish.done);
    const triggerEl = activeTriggerEl;
    const memoryNote = (checkinNoteInput?.value || '').trim().slice(0, 140);

    isSavingCheckin = true;
    checkinConfirmBtn.setAttribute('disabled', 'true');
    checkinConfirmBtn.textContent = pendingUploadBlob ? '上传打卡照…' : '保存中…';

    try {
      let finalPhotoId = selectedPhotoId;
      let finalPhotoPath = selectedPhotoPath;
      let finalPhotoUrl = selectedPhotoPreview;

      if (pendingUploadBlob) {
        if (cloud?.isCloudConfigured() && cloud.isPrivateUnlocked()) {
          const uploaded = await cloud.uploadWishPhoto({
            blob: pendingUploadBlob,
            mimeType: pendingUploadMime
          });
          if (uploaded?.storagePath) {
            finalPhotoId = uploaded.id || '';
            finalPhotoPath = uploaded.storagePath;
          }
        } else {
          // Local experience mode: embed compact preview dataUrl
          finalPhotoPath = selectedPhotoPreview;
        }
      }

      const doneAt = wish.doneAt || new Date().toISOString().slice(0, 10);
      const updatedWish = {
        ...wish,
        done: true,
        doneAt,
        photoId: finalPhotoId,
        photoPath: finalPhotoPath,
        photoUrl: finalPhotoUrl,
        memoryNote
      };

      store.update((draft) => {
        draft.wishes = draft.wishes.map((w) => (w.id === wish.id ? updatedWish : w));
      });

      if (!wasAlreadyDone && triggerEl) {
        triggerWishConfetti(triggerEl);
      }

      if (cloud) {
        try {
          const res = await cloud.pushWishToggle({
            ...updatedWish,
            silent: wasAlreadyDone
          });
          if (res?.photoUrl) {
            store.update((draft) => {
              draft.wishes = draft.wishes.map((w) =>
                w.id === wish.id ? { ...w, photoUrl: res.photoUrl } : w
              );
            });
          }
        } catch {
          // Keep optimistic local update
        }
      }

      closeCheckinModal();
      showToast(
        wasAlreadyDone
          ? '心愿打卡回忆已更新同步 📸'
          : finalPhotoPath
            ? '心愿点亮并贴上打卡照，已提醒对方 iPhone ✨'
            : '又一起完成了一个双城心愿 ✨',
        'success'
      );
    } catch (err) {
      showToast(err?.message || '心愿打卡保存失败，请重试', 'error');
    } finally {
      isSavingCheckin = false;
      checkinConfirmBtn.removeAttribute('disabled');
      checkinConfirmBtn.textContent = '✨ 确认点亮打卡';
    }
  });

  checkinCloseBtn?.addEventListener('click', closeCheckinModal);
  checkinCancelBtn?.addEventListener('click', closeCheckinModal);
  checkinModal?.addEventListener('click', (e) => {
    if (e.target === checkinModal) closeCheckinModal();
  });

  container?.addEventListener('click', (e) => {
    if (e.target.closest('[data-unlock-private]')) {
      onOpenClaimModal?.();
      return;
    }

    const previewBtn = e.target.closest('[data-preview-wish-photo]');
    if (previewBtn && typeof onOpenPhoto === 'function') {
      const id = previewBtn.getAttribute('data-preview-wish-photo');
      const state = store.getState();
      const wish = (state.wishes || []).find((w) => w.id === id);
      if (wish) {
        const url = resolveWishPhotoPreview(wish, state.photos, state.cloudPhotos);
        if (url) {
          onOpenPhoto({
            id: wish.photoId || wish.id,
            title: wish.text,
            caption: wish.memoryNote || `双城心愿打卡 · ${wish.doneAt || ''}`,
            path: url,
            city: '心愿打卡',
            date: wish.doneAt || ''
          });
        }
      }
      return;
    }

    const editCheckinBtn = e.target.closest('[data-edit-wish-checkin]');
    if (editCheckinBtn) {
      const id = editCheckinBtn.getAttribute('data-edit-wish-checkin');
      const wish = (store.getState().wishes || []).find((w) => w.id === id);
      if (!wish) return;
      if (cloud?.isCloudConfigured() && requireIdentity) {
        requireIdentity(() => openCheckinModal(wish, editCheckinBtn));
      } else {
        openCheckinModal(wish, editCheckinBtn);
      }
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-wish]');
    if (toggleBtn) {
      const id = toggleBtn.getAttribute('data-toggle-wish');
      const targetWish = (store.getState().wishes || []).find((w) => w.id === id);
      if (!targetWish) return;

      const handleToggle = async () => {
        if (!targetWish.done && checkinModal) {
          openCheckinModal(targetWish, toggleBtn);
          return;
        }
        let updatedWish = null;
        store.update((draft) => {
          draft.wishes = draft.wishes.map((w) => {
            if (w.id !== id) return w;
            updatedWish = { ...w, done: !w.done, doneAt: !w.done ? new Date().toISOString().slice(0, 10) : null };
            return updatedWish;
          });
        });
        if (updatedWish && cloud) {
          try {
            await cloud.pushWishToggle(updatedWish);
          } catch {
            // Keep optimistic update
          }
        }
        showToast(updatedWish?.done ? '又一起完成了一个双城心愿 ✨' : '已恢复为待完成心愿');
      };

      if (cloud?.isCloudConfigured() && requireIdentity) {
        requireIdentity(() => handleToggle());
      } else {
        handleToggle();
      }
      return;
    }

    const deleteBtn = e.target.closest('[data-delete-wish]');
    if (deleteBtn) {
      const id = deleteBtn.getAttribute('data-delete-wish');
      const runDelete = async () => {
        store.update((draft) => {
          draft.wishes = draft.wishes.filter((w) => w.id !== id);
        });
        showToast('已移除该条心愿');
        try {
          await cloud?.pushWishDelete(id);
        } catch {
          // Local already updated
        }
      };

      if (cloud?.isCloudConfigured() && requireIdentity) {
        requireIdentity(() => runDelete());
      } else {
        runDelete();
      }
    }
  });

  form?.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = (input?.value || '').trim();
    if (!text) return;

    const runAdd = async (partnerId) => {
      const wish = {
        id: `w${Date.now()}`,
        text,
        done: false,
        pinned: false,
        author: partnerId || cloud?.getIdentity()?.partner || 'both',
        createdAt: new Date().toISOString().slice(0, 10),
        doneAt: null,
        tags: ['心愿'],
        photoId: '',
        photoPath: '',
        photoUrl: '',
        memoryNote: ''
      };

      store.update((draft) => {
        draft.wishes.push(wish);
      });
      if (input) input.value = '';

      try {
        const res = await cloud?.pushWishAdd(wish);
        showToast(
          res && !res.localOnly ? '新心愿已云端同步并提醒对方 iPhone ✨' : '新心愿已写入清单',
          'success'
        );
      } catch {
        showToast('新心愿已写入本机清单', 'success');
      }
    };

    if (cloud?.isCloudConfigured() && requireIdentity) {
      requireIdentity((partner) => runAdd(partner));
    } else {
      runAdd(cloud?.getIdentity()?.partner || 'both');
    }
  });

  render();

  return { render, closeModals: closeCheckinModal };
}
