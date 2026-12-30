import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 撲克比大小（High Card） */
export function renderHighcard(container, roomState, gs, meId, sendAction) {
  const { highcard } = gs;
  const isHost = meId === roomState.hostId;

  const cardsHtml = highcard.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const card = highcard.draws[pid];
      const canDraw = !card && gs.status !== 'finished' && canControl(roomState, meId, pid);
      return `
        <div class="dice-card" style="border-top:4px solid ${p?.color};">
          <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
          ${
            card
              ? `<div class="poker-face ${card.isRed ? 'red' : ''}">
                  <span>${card.suit}</span><strong>${card.label}</strong>
                </div>`
              : `<div class="poker-back">🃏</div>
                <button class="btn btn-sm btn-primary btn-draw-one" data-pid="${pid}" ${canDraw ? '' : 'disabled'}>♠️ 抽一張牌</button>`
          }
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>♠️ ${escapeHtml(highcard.log)}</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnPokerAll" class="btn btn-sm btn-gold">🃏 全部一起抽</button>` : ''}
    </div>
    <div class="dice-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.btn-draw-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('drawOne', { playerId: btn.dataset.pid });
    });
  });

  const btnAll = container.querySelector('#btnPokerAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('drawAll', {});
    });
  }
}
