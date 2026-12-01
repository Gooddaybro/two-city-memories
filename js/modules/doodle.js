import { showToast } from './ui.js';

const CANVAS_SIZE = 600;
const CANVAS_BG = '#111726';

export function initDoodleModule() {
  const modal = document.getElementById('doodleModal');
  const canvas = document.getElementById('doodleCanvas');
  const colorBar = document.getElementById('doodleColorBar');
  const sizeBar = document.getElementById('doodleSizeBar');
  const undoBtn = document.getElementById('doodleUndoBtn');
  const clearBtn = document.getElementById('doodleClearBtn');
  const closeBtn = document.getElementById('closeDoodleModalBtn');
  const cancelBtn = document.getElementById('cancelDoodleModalBtn');
  const confirmBtn = document.getElementById('confirmDoodleBtn');

  if (!modal || !canvas) {
    return { open: () => {}, close: () => {} };
  }

  const ctx = canvas.getContext('2d');
  let activeColor = '#E5C185';
  let activeWidth = 8;
  let strokes = [];
  let currentStroke = null;
  let onConfirmCallback = null;

  const paintBackground = () => {
    if (!ctx) return;
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
  };

  const redrawAll = () => {
    if (!ctx) return;
    paintBackground();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const stroke of strokes) {
      if (!stroke.points.length) continue;
      ctx.strokeStyle = stroke.color;
      ctx.fillStyle = stroke.color;
      ctx.lineWidth = stroke.width;
      if (stroke.points.length === 1) {
        const pt = stroke.points[0];
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, stroke.width / 2, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(stroke.points[0].x, stroke.points[0].y);
      for (let i = 1; i < stroke.points.length; i++) {
        ctx.lineTo(stroke.points[i].x, stroke.points[i].y);
      }
      ctx.stroke();
    }
    if (undoBtn) {
      undoBtn.disabled = strokes.length === 0;
    }
  };

  const syncPaletteUI = () => {
    colorBar?.querySelectorAll('[data-doodle-color]').forEach((btn) => {
      const match = btn.getAttribute('data-doodle-color') === activeColor;
      btn.classList.toggle('ring-2', match);
      btn.classList.toggle('ring-white', match);
      btn.classList.toggle('scale-110', match);
    });
    sizeBar?.querySelectorAll('[data-doodle-size]').forEach((btn) => {
      const match = Number(btn.getAttribute('data-doodle-size')) === activeWidth;
      btn.classList.toggle('active', match);
    });
  };

  const getCanvasPoint = (e) => {
    const rect = canvas.getBoundingClientRect();
    const scaleX = CANVAS_SIZE / Math.max(1, rect.width);
    const scaleY = CANVAS_SIZE / Math.max(1, rect.height);
    return {
      x: (e.clientX - rect.left) * scaleX,
      y: (e.clientY - rect.top) * scaleY
    };
  };

  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    canvas.setPointerCapture?.(e.pointerId);
    const pt = getCanvasPoint(e);
    currentStroke = { color: activeColor, width: activeWidth, points: [pt] };
    strokes.push(currentStroke);
    redrawAll();
  });

  canvas.addEventListener('pointermove', (e) => {
    if (!currentStroke) return;
    e.preventDefault();
    currentStroke.points.push(getCanvasPoint(e));
    redrawAll();
  });

  const finishStroke = () => {
    currentStroke = null;
  };
  canvas.addEventListener('pointerup', finishStroke);
  canvas.addEventListener('pointercancel', finishStroke);

  colorBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-doodle-color]');
    if (!btn) return;
    activeColor = btn.getAttribute('data-doodle-color') || '#E5C185';
    syncPaletteUI();
  });

  sizeBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-doodle-size]');
    if (!btn) return;
    activeWidth = Number(btn.getAttribute('data-doodle-size')) || 8;
    syncPaletteUI();
  });

  undoBtn?.addEventListener('click', () => {
    if (!strokes.length) return;
    strokes.pop();
    redrawAll();
  });

  clearBtn?.addEventListener('click', () => {
    strokes = [];
    redrawAll();
  });

  const close = () => {
    currentStroke = null;
    modal.classList.add('hidden');
  };

  const open = (onConfirm) => {
    onConfirmCallback = typeof onConfirm === 'function' ? onConfirm : null;
    strokes = [];
    currentStroke = null;
    redrawAll();
    syncPaletteUI();
    modal.classList.remove('hidden');
  };

  closeBtn?.addEventListener('click', close);
  cancelBtn?.addEventListener('click', close);
  modal.addEventListener('click', (e) => {
    if (e.target === modal) close();
  });

  confirmBtn?.addEventListener('click', () => {
    if (!strokes.length) {
      showToast('先在画板上随手画几笔吧~');
      return;
    }
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          showToast('涂鸦导出失败，请重试', 'error');
          return;
        }
        const previewDataUrl = canvas.toDataURL('image/jpeg', 0.88);
        const cb = onConfirmCallback;
        close();
        cb?.({
          blob,
          mimeType: 'image/jpeg',
          compressedSize: blob.size,
          previewDataUrl,
          isDoodle: true
        });
      },
      'image/jpeg',
      0.88
    );
  });

  paintBackground();
  syncPaletteUI();

  return { open, close };
}
