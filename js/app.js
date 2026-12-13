import { createBrowserStore } from './store.js';
import { CloudBridge } from './cloud.js';
import {
  initTheme,
  initLockScreen,
  initBackupControls,
  initStarfieldCanvas,
  initMobileBottomNav,
  showToast
} from './modules/ui.js';
import { initCountersModule } from './modules/counters.js';
import { initWeatherModule } from './modules/weather.js';
import { initMapModule } from './modules/map.js';
import { initCoupleModule } from './modules/couple.js';
import { initTicketsModule } from './modules/tickets.js';
import { initGalleryModule } from './modules/gallery.js';
import { initWishlistModule } from './modules/wishlist.js';
import { initLettersModule } from './modules/letters.js';
import { initSignalsModule } from './modules/signals.js';
import { initDoodleModule } from './modules/doodle.js';
import { initSignalPresetsModal } from './modules/signal-presets-modal.js';
import { initShortcutModal } from './modules/shortcut-modal.js';
import { initDailyPlayModule } from './modules/daily-play.js';
import { initDailyModule } from './modules/daily.js';
import { initCapsulesModule } from './modules/capsules.js';
import { initAssistantModule } from './modules/assistant.js';
import { initScrollReveal } from './modules/effects.js';

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const isSupportedOrigin =
    window.location.protocol === 'https:' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1';

  if (!isSupportedOrigin) return;

  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {
      // Non-fatal: app works identically without SW cache
    });
  });
}

function syncHeaderAndFooter(state) {
  const bj = state.couple.partners.beijing;
  const lyg = state.couple.partners.lyg;

  const navTitle = document.getElementById('navCoupleTitle');
  const navSub = document.getElementById('navCoupleSub');
  const footerSummary = document.getElementById('footerSummary');

  if (navTitle) navTitle.textContent = `${bj.name} ⇄ ${lyg.name}`;
  if (navSub) navSub.textContent = `${bj.nickname} & ${lyg.nickname}`;
  if (footerSummary) {
    const since = state.couple.startDate.slice(0, 10).replace(/-/g, '.');
    footerSummary.textContent = `${bj.nickname}与${lyg.nickname} · SINCE ${since} · 双城约会纪念册`;
  }
}

function bootstrap() {
  const store = createBrowserStore();
  const cloud = new CloudBridge(store);

  initTheme(store);
  const lockCtrl = initLockScreen(store, cloud);
  initBackupControls(store);
  initStarfieldCanvas();
  initMobileBottomNav();
  initScrollReveal();

  const doodle = initDoodleModule();
  let gallery = null;
  let presetsModal = null;
  let shortcutModal = null;
  const signals = initSignalsModule(store, cloud, {
    doodle,
    onOpenPresetsModal: () => presetsModal?.open(),
    onOpenShortcutModal: () => shortcutModal?.open(),
    onOpenPhoto: (photo) => gallery?.openLightbox(photo, [photo])
  });
  presetsModal = initSignalPresetsModal(store, cloud, {
    requireIdentity: signals.requireIdentity
  });
  shortcutModal = initShortcutModal(cloud, {
    requireIdentity: signals.requireIdentity
  });
  const counters = initCountersModule(store, cloud, {
    requireIdentity: signals.requireIdentity
  });
  initWeatherModule(store);
  const openClaim = () => signals.openClaimModal(null);
  const couple = initCoupleModule(store, {
    cloud,
    requireIdentity: signals.requireIdentity,
    onOpenMoodModal: () => signals.openMoodModal(),
    onOpenClaimModal: openClaim
  });
  const tickets = initTicketsModule(store, {
    cloud,
    requireIdentity: signals.requireIdentity
  });
  gallery = initGalleryModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenClaimModal: openClaim
  });
  const mapCtrl = initMapModule(store, {
    cloud,
    requireIdentity: signals.requireIdentity,
    onOpenPhoto: (photo) => gallery.openLightbox(photo)
  });
  const wishlist = initWishlistModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenClaimModal: openClaim,
    onOpenPhoto: (photo) => gallery.openLightbox(photo, [photo])
  });
  const dailyPlay = initDailyPlayModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenClaimModal: openClaim
  });
  const capsules = initCapsulesModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenClaimModal: openClaim
  });
  const letters = initLettersModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenReceipt: (target) => capsules.openReceiptModal(target),
    onOpenClaimModal: openClaim
  });
  const daily = initDailyModule(store, cloud, {
    requireIdentity: signals.requireIdentity,
    onOpenClaimModal: openClaim
  });
  const assistant = initAssistantModule(store, cloud, {
    requireIdentity: signals.requireIdentity
  });

  syncHeaderAndFooter(store.getState());

  let lastPrivateUnlocked = cloud.isPrivateUnlocked();
  let lastAuthExpired = false;
  cloud.onStatusChange((status) => {
    const unlockedChanged = status.privateUnlocked !== lastPrivateUnlocked;
    lastPrivateUnlocked = status.privateUnlocked;
    if (unlockedChanged) {
      couple.render();
      signals.render();
      wishlist.render();
      dailyPlay.render();
      letters.render();
      capsules.render();
      gallery.render();
      mapCtrl.render();
      daily.render();
    }
    if (status.authExpired && !lastAuthExpired) {
      showToast('身份凭证已过期或口令已更新，请重新认领身份', 'error');
    }
    lastAuthExpired = Boolean(status.authExpired);
  });

  store.subscribe((nextState) => {
    syncHeaderAndFooter(nextState);
    lockCtrl.syncLockPrefs(nextState);
    counters.render();
    couple.render();
    signals.render();
    mapCtrl.render();
    tickets.render();
    gallery.render();
    wishlist.render();
    dailyPlay.render();
    letters.render();
    capsules.render();
    daily.render();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    counters.closeModal();
    couple.closeModals();
    signals.closeModals();
    doodle.close();
    presetsModal?.close();
    shortcutModal?.close();
    wishlist.closeModals?.();
    capsules.closeModals();
    tickets.closeModal();
    gallery.closeLightbox();
    gallery.closeUploadModal();
    letters.closeDrawer();
    assistant.closeDrawer();
    daily.closeModals();
  });

  // Auto-sync from Supabase cloud on load, on tab return, and adaptively while visible
  if (cloud.isCloudConfigured()) {
    cloud.startAutoSync(45_000);
  }

  // Deep-link handling (e.g. Bark notification tapping #signal?sid=...)
  if (window.location.hash) {
    signals.handleDeepLink(window.location.hash);
  }
  window.addEventListener('hashchange', () => {
    signals.handleDeepLink(window.location.hash);
  });

  registerServiceWorker();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bootstrap);
} else {
  bootstrap();
}
