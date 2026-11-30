const SEEN_KEY = 'two-city:cover-seen';

export function initAlbumCover(player) {
  const cover = document.getElementById('albumCover');
  if (!cover || typeof cover.showModal !== 'function' || location.hash) return;
  try {
    if (sessionStorage.getItem(SEEN_KEY)) return;
  } catch { /* The cover also works with storage disabled. */ }

  cover.showModal();
  let leaving = false;
  const enter = (withMusic) => {
    if (leaving) return;
    leaving = true;
    if (withMusic) player?.startPlayback();
    try { sessionStorage.setItem(SEEN_KEY, '1'); } catch { /* Optional preference. */ }

    const finish = () => {
      cover.close();
      const lock = document.getElementById('lockScreen');
      const target = lock && !lock.classList.contains('hidden')
        ? document.getElementById('passcodeInput')
        : document.querySelector('header a[href="#hero"]');
      target?.focus({ preventScroll: true });
    };
    cover.classList.add('is-leaving');
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) finish();
    else window.setTimeout(finish, 420);
  };
  document.getElementById('enterWithMusic').addEventListener('click', () => enter(true));
  document.getElementById('enterSilently').addEventListener('click', () => enter(false));
  cover.addEventListener('cancel', (event) => {
    event.preventDefault();
    enter(false);
  });
}
