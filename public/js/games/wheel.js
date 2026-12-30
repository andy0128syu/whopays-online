import { sound } from '../sound.js';
import { animMemory, escapeHtml } from './shared.js';

/* 轉盤（Wheel） */
function drawWheelCanvas(canvas, segments, angleDeg) {
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 8;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((angleDeg * Math.PI) / 180);

  const totalW = segments.reduce((s, x) => s + (x.displayWeight || 1), 0);
  let startRad = -Math.PI / 2;
  segments.forEach((seg) => {
    const span = ((seg.displayWeight || 1) / totalW) * Math.PI * 2;
    const endRad = startRad + span;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, startRad, endRad);
    ctx.closePath();
    ctx.fillStyle = seg.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    const mid = startRad + span / 2;
    ctx.save();
    ctx.rotate(mid);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px "Noto Sans TC", sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 4;
    ctx.fillText(seg.name.slice(0, 8), r - 18, 8);
    ctx.restore();

    startRad = endRad;
  });

  ctx.beginPath();
  ctx.arc(0, 0, 26, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#d7362a';
  ctx.stroke();

  ctx.restore();
}

export function renderWheel(container, roomState, gs, meId, sendAction) {
  const { wheel } = gs;
  const isHost = meId === roomState.hostId;
  const eliminatedHtml = wheel.eliminated.length
    ? `<div class="muted small">🎉 已安全逃脫免單：${wheel.eliminated.map((e) => escapeHtml(e.name)).join('、')}</div>`
    : '';

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎡 ${wheel.mode === 'elimination' ? '淘汰制：轉到的人安全免單，最後留下的中獎！' : '轉到誰，誰中獎（扇形大小依倍率分配）！'}</span>
      ${
        isHost && !wheel.spinning && wheel.eliminated.length === 0 && gs.status !== 'finished'
          ? `<div class="pill-group">
              <button class="pill-btn ${wheel.mode === 'normal' ? 'active' : ''}" data-wmode="normal">轉到誰，誰中獎</button>
              <button class="pill-btn ${wheel.mode === 'elimination' ? 'active' : ''}" data-wmode="elimination">淘汰制</button>
            </div>`
          : ''
      }
    </div>
    <div class="wheel-layout">
      <div class="wheel-canvas-wrap">
        <div class="wheel-pointer"></div>
        <canvas id="wheelCanvas" width="520" height="520"></canvas>
      </div>
      ${eliminatedHtml}
      ${wheel.lastPicked && !wheel.spinning ? `<strong>指針停在：${escapeHtml(wheel.lastPicked.name)}！</strong>` : ''}
      <button id="btnSpinWheel" class="btn btn-primary btn-lg" style="max-width:260px;" ${wheel.spinning || gs.status === 'finished' ? 'disabled' : ''}>
        ${wheel.spinning ? '🌀 旋轉中...' : '🎡 轉！'}
      </button>
    </div>
  `;

  const canvas = container.querySelector('#wheelCanvas');
  const spinKey = `${gs.roundNumber}_${wheel.spinId}`;

  if (wheel.spinning && animMemory.wheelSpinKey !== spinKey) {
    animMemory.wheelSpinKey = spinKey;
    const startAngle = wheel.currentAngle;
    const endAngle = wheel.targetAngle;
    const duration = wheel.durationMs || 4500;
    const t0 = performance.now();
    let lastTickStep = -1;

    if (animMemory.wheelRaf) cancelAnimationFrame(animMemory.wheelRaf);
    const animate = (now) => {
      // 舞台可能在旋轉途中被重繪，每一格都要畫在目前畫面上的那張畫布
      const liveCanvas = container.querySelector('#wheelCanvas');
      if (!liveCanvas) return;
      const elapsed = now - t0;
      const p = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      const cur = startAngle + (endAngle - startAngle) * eased;
      animMemory.wheelAngle = cur;
      drawWheelCanvas(liveCanvas, wheel.remaining, cur);

      const tickStep = Math.floor(cur / 36);
      if (tickStep !== lastTickStep) {
        lastTickStep = tickStep;
        sound.tick();
      }
      if (p < 1) {
        animMemory.wheelRaf = requestAnimationFrame(animate);
      }
    };
    animMemory.wheelRaf = requestAnimationFrame(animate);
  } else {
    const angle = wheel.spinning ? animMemory.wheelAngle : wheel.currentAngle;
    drawWheelCanvas(canvas, wheel.remaining, angle);
  }

  container.querySelectorAll('[data-wmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('setMode', { mode: btn.dataset.wmode });
    });
  });

  const btnSpin = container.querySelector('#btnSpinWheel');
  if (btnSpin) {
    btnSpin.addEventListener('click', () => {
      sound.click();
      sendAction('spin', {});
    });
  }
}
