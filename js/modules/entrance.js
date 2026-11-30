import { initVinylModule } from './vinyl.js';

export function initAlbumCover(player) {
  const cover = document.getElementById('albumCover');
  if (!cover) return;

  const musicButton = document.getElementById('enterWithMusic');
  const silentButton = document.getElementById('enterSilently');
  const replayButton = document.getElementById('reopenAlbumCover');
  const page = document.documentElement;
  let nativeModal = false;
  let opener = null;
  let leaving = false;

  const openCover = (button = null) => {
    if (cover.hasAttribute('open')) return;
    opener = button;
    cover.scrollTop = 0;
    page.classList.add('album-cover-open');
    try {
      cover.showModal();
      nativeModal = true;
    } catch {
      cover.setAttribute('role', 'dialog');
      cover.setAttribute('aria-modal', 'true');
      cover.setAttribute('open', '');
    }
    musicButton.focus({ preventScroll: true });
  };

  const enter = (withMusic) => {
    if (leaving || !cover.hasAttribute('open')) return;
    leaving = true;
    if (withMusic) player?.startPlayback();
    else player?.stopPlayback();

    const finish = () => {
      if (nativeModal) cover.close();
      else cover.removeAttribute('open');
      cover.classList.remove('is-leaving');
      page.classList.remove('album-cover-open');
      leaving = false;

      const lock = document.getElementById('lockScreen');
      const target = lock && !lock.classList.contains('hidden')
        ? document.getElementById('passcodeInput')
        : opener || document.querySelector('header a[href="#hero"]');
      target?.focus({ preventScroll: true });
    };
    cover.classList.add('is-leaving');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
    else window.setTimeout(finish, 420);
  };
  musicButton.addEventListener('click', () => enter(true));
  silentButton.addEventListener('click', () => enter(false));
  replayButton.addEventListener('click', () => openCover(replayButton));
  replayButton.hidden = false;
  cover.addEventListener('cancel', (event) => {
    event.preventDefault();
    enter(false);
  });
  document.addEventListener('focusin', (event) => {
    if (!nativeModal && cover.hasAttribute('open') && !cover.contains(event.target)) {
      musicButton.focus({ preventScroll: true });
    }
  });
  document.addEventListener('keydown', (event) => {
    if (nativeModal || !cover.hasAttribute('open')) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      enter(false);
    }
    if (event.key === 'Tab') {
      event.preventDefault();
      const target = document.activeElement === musicButton ? silentButton : musicButton;
      target.focus();
    }
  });

  if (!location.hash || location.hash === '#hero') openCover();
}

initAlbumCover(initVinylModule());
