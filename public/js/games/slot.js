import { sound } from '../sound.js';
import { animMemory, escapeHtml, getPlayer, canControl } from './shared.js';

/* 手動急煞拉霸機（Stop-the-Reels Interactive Slot） */
export function renderSlot(container, roomState, gs, meId, sendAction) {
  const { slot } = gs;
  const isHost = meId === roomState.hostId;
  const activeIdx = slot.activeReelIndex;
  const currentStopperId = slot.stoppers[activeIdx];
  const currentStopper = getPlayer(roomState, currentStopperId);
  const myTurnToStop =
    slot.phase === 'spinning' &&
    activeIdx <= 2 &&
    (canControl(roomState, meId, currentStopperId) || isHost);

  const renderReelContent = (sym) => {
    if (!sym) return `<div class="slot-reel-card empty">❓</div>`;
    return `<div class="slot-reel-card" style="background:${sym.color};">${escapeHtml(sym.name)}</div>`;
  };

  const stopperLabels = slot.stoppers
    .map((pid, idx) => {
      const p = getPlayer(roomState, pid);
      const done = Boolean(slot.reels[idx]);
      const active = slot.phase === 'spinning' && idx === activeIdx;
      return `<span class="mini-badge" style="${active ? 'background:#f2b51d;color:#2b1d00;border-color:#b45309;' : ''}">
        第${idx + 1}軸：${escapeHtml(p?.name || '?')} ${done ? '✅' : active ? '👈' : ''}
      </span>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurnToStop ? 'my-turn' : ''}">
      <span>🎰 ${escapeHtml(slot.lastLog)}</span>
    </div>
    <div class="slot-machine">
      <div class="slot-top-marquee">★ 手動急煞拉霸機 ★</div>
      <div class="slot-window">
        <div class="slot-reel ${slot.reels[0] ? 'locked' : ''}" id="slotReel0">${renderReelContent(slot.reels[0])}</div>
        <div class="slot-reel ${slot.reels[1] ? 'locked' : ''}" id="slotReel1">${renderReelContent(slot.reels[1])}</div>
        <div class="slot-reel ${slot.reels[2] ? 'locked' : ''}" id="slotReel2">${renderReelContent(slot.reels[2])}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;">${stopperLabels}</div>
      ${
        slot.phase === 'ready'
          ? `<button id="btnSlotPull" class="btn btn-gold btn-lg" style="max-width:260px;">🕹️ 拉下拉桿啟動滾輪！</button>`
          : slot.phase === 'spinning'
            ? `<button id="btnSlotStop" class="btn-horse-sprint" style="max-width:280px;" ${myTurnToStop ? '' : 'disabled'}>
                ${myTurnToStop ? `🛑 急煞第 ${activeIdx + 1} 軸！！` : `⏳ 等待 ${escapeHtml(currentStopper?.name)} 急煞第 ${activeIdx + 1} 軸…`}
              </button>`
            : `<strong style="color:#fef08a;">🎉 三軸已全數急煞完成！</strong>`
      }
    </div>
  `;

  const btnPull = container.querySelector('#btnSlotPull');
  if (btnPull) {
    btnPull.addEventListener('click', () => {
      sound.click();
      sendAction('spin', {});
    });
  }

  const btnStop = container.querySelector('#btnSlotStop');
  if (btnStop) {
    btnStop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btnStop.disabled) return;
      sound.safe();
      sendAction('stopReel', {});
    });
  }

  // 所有尚未煞停的滾輪維持高速滾動視覺
  if (animMemory.slotRaf) {
    cancelAnimationFrame(animMemory.slotRaf);
    animMemory.slotRaf = null;
  }

  if (slot.phase === 'spinning') {
    const symbols = slot.symbols || [];
    let lastTick = 0;
    const spinLoop = (now) => {
      if (now - lastTick >= 70 && symbols.length > 0) {
        lastTick = now;
        for (let i = 0; i < 3; i++) {
          if (slot.reels[i]) continue;
          const el = container.querySelector(`#slotReel${i}`);
          if (!el) return;
          const sym = symbols[Math.floor(Math.random() * symbols.length)];
          el.innerHTML = renderReelContent(sym);
        }
      }
      animMemory.slotRaf = requestAnimationFrame(spinLoop);
    };
    animMemory.slotRaf = requestAnimationFrame(spinLoop);
  }
}
