import { sound } from '../sound.js';
import { animMemory, escapeHtml, serverNow } from './shared.js';

/* 盲測讀秒挑戰（Stop the Clock） */
export function renderStopwatch(container, roomState, gs, meId, sendAction) {
  const { stopwatch } = gs;
  const isHost = meId === roomState.hostId;
  const myPart = stopwatch.participants.find((p) => p.id === meId);
  const myRec = myPart ? stopwatch.records[meId] : null;
  const myHideAt = stopwatch.hideAtMap[meId] ?? 2.5;

  const targetBtns =
    isHost && stopwatch.phase === 'ready'
      ? `<div class="pill-group" style="justify-content:center;margin-top:8px;">
          ${[5.0, 6.66, 7.77, 8.88, 10.0]
            .map(
              (v) =>
                `<button class="pill-btn ${stopwatch.targetSec === v ? 'active' : ''}" data-swtarget="${v}">${v.toFixed(2)} 秒</button>`
            )
            .join('')}
        </div>`
      : '';

  const boardHtml = stopwatch.participants
    .map((p) => {
      const rec = stopwatch.records[p.id];
      let statusHtml = '<span class="muted">計時中…</span>';
      if (stopwatch.phase === 'ready') {
        statusHtml = `<span class="muted tiny">將於 ${(stopwatch.hideAtMap[p.id] ?? 2.5).toFixed(1)}s 遮蔽</span>`;
      } else if (rec && gs.status !== 'finished') {
        statusHtml = '<span style="color:#059669;font-weight:800;">✅ 已鎖定停錶</span>';
      } else if (rec && gs.status === 'finished') {
        statusHtml = `<strong>${rec.elapsedSec.toFixed(2)}s</strong> <small class="muted">(誤差 ${rec.diffSec.toFixed(2)}s)</small>`;
      }
      return `
        <div class="sw-player-chip" style="border-left:4px solid ${p.color};">
          <strong style="color:${p.color};">${escapeHtml(p.name)}</strong>
          <span>${statusHtml}</span>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>⏱️ 目標 <strong>${stopwatch.targetSec.toFixed(2)} 秒</strong>！數字遮蔽後靠默數停錶，誤差最遠者買單！</span>
      ${isHost && stopwatch.phase === 'running' ? `<button id="btnSwForce" class="btn btn-xs btn-outline">強制揭曉</button>` : ''}
    </div>
    <div class="sw-hero">
      <div class="muted small">目標秒數：${stopwatch.targetSec.toFixed(2)} 秒${myPart ? `（你的數字將在 ${myHideAt.toFixed(2)} 秒時隱藏）` : ''}</div>
      <div id="swDisplay" class="sw-clock">${stopwatch.phase === 'ready' ? '0.00' : stopwatch.phase === 'finished' ? '已揭曉' : '0.00'}</div>
      ${targetBtns}
      <div style="margin-top:14px;">
        ${
          stopwatch.phase === 'ready'
            ? `<button id="btnSwStart" class="btn btn-primary btn-lg" style="max-width:260px;" ${isHost ? '' : 'disabled'}>
                ${isHost ? '▶️ 開始計時！' : '⏳ 等待房主開始計時…'}
              </button>`
            : stopwatch.phase === 'running' && myPart
              ? `<button id="btnSwStop" class="btn-horse-sprint" style="max-width:280px;" ${myRec ? 'disabled' : ''}>
                  ${myRec ? '✅ 已鎖定！等待其他人…' : '⏹️ 按這裡停錶！'}
                </button>`
              : ''
        }
      </div>
    </div>
    <div class="sw-board">${boardHtml}</div>
  `;

  container.querySelectorAll('[data-swtarget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('setTarget', { targetSec: Number(btn.dataset.swtarget) });
    });
  });

  const btnStart = container.querySelector('#btnSwStart');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      sound.click();
      sendAction('startClock', {});
    });
  }

  const btnStop = container.querySelector('#btnSwStop');
  if (btnStop && myPart) {
    btnStop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btnStop.disabled) return;
      sound.safe();
      sendAction('stop', { playerId: myPart.id });
    });
  }

  const btnForce = container.querySelector('#btnSwForce');
  if (btnForce) {
    btnForce.addEventListener('click', () => {
      sound.click();
      sendAction('forceReveal', {});
    });
  }

  // 啟動本機 60fps 跑錶顯示（超過個人 hideAtSec 立刻遮蔽為 ??.??）
  if (stopwatch.phase === 'running' && stopwatch.startedAt) {
    if (animMemory.stopwatchRaf) cancelAnimationFrame(animMemory.stopwatchRaf);
    const displayEl = container.querySelector('#swDisplay');
    const tickClock = () => {
      if (!displayEl || !document.body.contains(displayEl)) return;
      const elapsed = Math.max(0, (serverNow() - stopwatch.startedAt) / 1000);
      if (myRec) {
        displayEl.textContent = '🔒 已停錶';
        return;
      }
      if (elapsed >= myHideAt) {
        displayEl.textContent = '??.?? 🙈';
      } else {
        displayEl.textContent = `${elapsed.toFixed(2)} s`;
      }
      animMemory.stopwatchRaf = requestAnimationFrame(tickClock);
    };
    animMemory.stopwatchRaf = requestAnimationFrame(tickClock);
  }
}
