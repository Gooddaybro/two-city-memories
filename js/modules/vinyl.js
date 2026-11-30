import { showToast } from './ui.js';

const TRACKS = [
  {
    id: 'track1',
    title: '我爱你 · 暖夜八音盒',
    artist: '10.05 彩蛋旋律 · 小狗 & 小猪',
    audioSrc: './assets/audio/our-song.mp3',
    // Warm Cmaj7 -> Am7 -> Fmaj7 -> G6 arpeggio frequencies (Hz)
    notes: [261.63, 329.63, 392.0, 493.88, 220.0, 261.63, 329.63, 392.0, 174.61, 220.0, 261.63, 329.63, 196.0, 246.94, 293.66, 392.0]
  },
  {
    id: 'track2',
    title: '山海星轨 · 海风钢琴',
    artist: 'BJ ⇄ LYG 午夜电台',
    audioSrc: './assets/audio/sea-breeze.mp3',
    notes: [293.66, 369.99, 440.0, 554.37, 246.94, 293.66, 369.99, 440.0, 196.0, 246.94, 293.66, 369.99, 220.0, 277.18, 329.63, 440.0]
  }
];

function createSynthEngine() {
  let ctx = null;
  let timer = null;
  let step = 0;

  const playNote = (freq) => {
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const overtone = ctx.createOscillator();
    const gain = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);

    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);

    const overGain = ctx.createGain();
    overGain.gain.setValueAtTime(0.06, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);

    osc.connect(gain);
    overtone.connect(overGain);
    overGain.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    overtone.start(now);
    osc.stop(now + 1.6);
    overtone.stop(now + 1.6);
  };

  return {
    async prepare() {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return false;
      if (!ctx) ctx = new AudioCtx();
      if (ctx.state !== 'running') await ctx.resume();
      return ctx.state === 'running';
    },
    start(notes) {
      if (ctx?.state !== 'running') return false;
      this.stop();
      step = 0;
      playNote(notes[0]);
      step = 1;
      timer = window.setInterval(() => {
        playNote(notes[step % notes.length]);
        step += 1;
      }, 680);
      return true;
    },
    stop() {
      if (timer) {
        window.clearInterval(timer);
        timer = null;
      }
    }
  };
}

export function initVinylModule() {
  const widget = document.getElementById('vinylWidget');
  const toggleBtn = document.getElementById('vinylToggleBtn');
  const discEl = document.getElementById('vinylDisc');
  const panelEl = document.getElementById('vinylPanel');
  const playBtn = document.getElementById('vinylPlayBtn');
  const nextBtn = document.getElementById('vinylNextBtn');
  const titleEl = document.getElementById('vinylTrackTitle');
  const artistEl = document.getElementById('vinylTrackArtist');
  const closePanelBtn = document.getElementById('vinylClosePanelBtn');

  if (!widget) return;

  const synth = createSynthEngine();
  const audioEl = new Audio();
  audioEl.loop = true;
  audioEl.volume = 0.55;

  let trackIndex = 0;
  let isPlaying = false;
  let panelOpen = false;
  let pending = false;
  let requestId = 0;
  let usingSynth = false;

  const updateUI = () => {
    const track = TRACKS[trackIndex];
    if (titleEl) titleEl.textContent = track.title;
    if (artistEl) artistEl.textContent = track.artist;
    if (playBtn) playBtn.textContent = isPlaying ? '⏸ 暂停' : pending ? '取消加载' : '▶ 播放';
    toggleBtn?.setAttribute('aria-label', isPlaying ? '暂停音乐' : pending ? '取消加载音乐' : '播放音乐');
    toggleBtn?.setAttribute('aria-expanded', String(panelOpen));
    discEl?.classList.toggle('vinyl-spinning', isPlaying);
    panelEl?.classList.toggle('hidden', !panelOpen);
  };

  const stopPlayback = () => {
    requestId++;
    pending = false;
    isPlaying = false;
    synth.stop();
    audioEl.pause();
    usingSynth = false;
    updateUI();
  };

  const startPlayback = async () => {
    if (isPlaying || pending) return;
    const id = ++requestId;
    const track = TRACKS[trackIndex];
    pending = true;
    updateUI();

    // Start both unlock requests during the tap. Only the selected source produces sound.
    const synthReady = synth.prepare().catch(() => false);
    try {
      if (audioEl.getAttribute('src') !== track.audioSrc) audioEl.src = track.audioSrc;
      await audioEl.play();
    } catch {
      if (id !== requestId) return;
      const ready = await synthReady;
      if (id !== requestId) return;
      usingSynth = ready && synth.start(track.notes);
      if (!usingSynth) {
        stopPlayback();
        showToast('音乐暂未开始，可以再点一下右下角的唱片', 'error');
        return;
      }
    }
    if (id !== requestId) return;
    pending = false;
    isPlaying = usingSynth || !audioEl.paused;
    updateUI();
  };

  audioEl.addEventListener('pause', () => {
    if (!pending && !usingSynth && audioEl.paused) {
      isPlaying = false;
      updateUI();
    }
  });

  toggleBtn?.addEventListener('click', () => {
    panelOpen = true;
    if (isPlaying || pending) stopPlayback();
    else startPlayback();
  });

  closePanelBtn?.addEventListener('click', () => {
    panelOpen = false;
    updateUI();
  });

  playBtn?.addEventListener('click', () => {
    if (isPlaying || pending) {
      stopPlayback();
    } else {
      startPlayback();
    }
  });

  nextBtn?.addEventListener('click', () => {
    trackIndex = (trackIndex + 1) % TRACKS.length;
    if (isPlaying || pending) {
      stopPlayback();
      startPlayback();
    } else {
      updateUI();
    }
  });

  updateUI();

  return { startPlayback, stopPlayback };
}
