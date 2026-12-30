import { sound } from '../sound.js';
import { escapeHtml, canControl } from './shared.js';

/* 刮刮樂（Scratch Card） */
export function renderScratch(container, roomState, gs, meId, sendAction) {
  const { scratch } = gs;
  const isHost = meId === roomState.hostId;

  const cardViews = scratch.cards.map((c) => {
      const canScratch = !c.scratched && gs.status !== 'finished' && (canControl(roomState, meId, c.playerId) || isHost);
      const underText = !c.scratched
        ? '？？？'
        : c.outcome === 'loser'
          ? '💸 買單！'
          : '🎉 免單';
      const underCls = !c.scratched ? '' : c.outcome === 'loser' ? 'loser' : 'safe';

      const sig = `${c.scratched ? c.outcome : 'hidden'}_${canScratch ? 1 : 0}`;
      const html = `
        <div class="scratch-card" data-card="${c.playerId}" data-sig="${sig}" style="border-top: 4px solid ${c.playerColor};">
          <strong style="color:${c.playerColor};">${escapeHtml(c.playerName)}</strong>
          <div class="scratch-box">
            <div class="scratch-under ${underCls}">${underText}</div>
            ${!c.scratched ? `<canvas class="scratch-canvas" data-pid="${c.playerId}" data-can="${canScratch ? '1' : '0'}" width="240" height="120"></canvas>` : ''}
          </div>
          ${
            !c.scratched && canScratch
              ? `<button class="btn btn-xs btn-outline btn-quick-scratch" data-pid="${c.playerId}">✨ 直接刮開</button>`
              : `<span class="muted tiny">${c.scratched ? '已揭曉' : '等待本人刮開'}</span>`
          }
        </div>
      `;
      return { pid: c.playerId, sig, html };
    });

  // 同一局只替換有變動的卡片，別人刮開時不會蓋回你刮到一半的銀漆
  const root = container.querySelector('#scratchRoot');
  if (root && root.dataset.round === gs.roundId && gs.status !== 'finished') {
    for (const view of cardViews) {
      const el = root.querySelector(`[data-card="${view.pid}"]`);
      if (!el || el.dataset.sig === view.sig) continue;
      el.insertAdjacentHTML('afterend', view.html);
      const fresh = el.nextElementSibling;
      el.remove();
      bindScratchCard(fresh, sendAction);
    }
    return;
  }

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎫 每人一張刮刮卡，滑動刮開銀漆出現「買單」者中獎！</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnScratchAll" class="btn btn-sm btn-gold">✨ 全部刮開</button>` : ''}
    </div>
    <div id="scratchRoot" class="scratch-grid" data-round="${gs.roundId}">${cardViews.map((v) => v.html).join('')}</div>
  `;

  const btnAll = container.querySelector('#btnScratchAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('scratchRevealAll', {});
    });
  }

  container.querySelectorAll('.scratch-card').forEach((el) => bindScratchCard(el, sendAction));
}

function bindScratchCard(cardEl, sendAction) {
  cardEl.querySelectorAll('.btn-quick-scratch').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('scratchReveal', { playerId: btn.dataset.pid });
    });
  });

  cardEl.querySelectorAll('.scratch-canvas').forEach((canvas) => {
    const ctx = canvas.getContext('2d');
    const canScratch = canvas.dataset.can === '1';
    const pid = canvas.dataset.pid;

    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, '#cbd5e1');
    grad.addColorStop(0.5, '#94a3b8');
    grad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(canScratch ? '👆 滑動刮開銀漆' : '🔒 等待本人刮開', canvas.width / 2, canvas.height / 2 + 6);

    if (!canScratch) return;

    let drawing = false;
    let strokes = 0;
    let triggered = false;

    const scratchAt = (e) => {
      if (!drawing || triggered) return;
      const rect = canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const x = ((clientX - rect.left) / rect.width) * canvas.width;
      const y = ((clientY - rect.top) / rect.height) * canvas.height;

      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, Math.PI * 2);
      ctx.fill();

      strokes++;
      if (strokes >= 14) {
        triggered = true;
        sound.click();
        sendAction('scratchReveal', { playerId: pid });
      }
    };

    canvas.addEventListener('pointerdown', (e) => {
      drawing = true;
      canvas.setPointerCapture(e.pointerId);
      scratchAt(e);
    });
    canvas.addEventListener('pointermove', scratchAt);
    canvas.addEventListener('pointerup', () => { drawing = false; });
    canvas.addEventListener('pointercancel', () => { drawing = false; });
  });
}
