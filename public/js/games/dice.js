import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 骰子比大小（Dice） */
export function renderDice(container, roomState, gs, meId, sendAction) {
  const { dice } = gs;
  const isHost = meId === roomState.hostId;
  const dieFaces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  const cardsHtml = dice.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const r = dice.rolls[pid];
      const canRoll = !r && gs.status !== 'finished' && canControl(roomState, meId, pid);
      return `
        <div class="dice-card" style="border-top: 4px solid ${p?.color};">
          <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
          ${
            r
              ? `<div class="dice-pair">
                  <div class="die-box" title="${r.d1}">${dieFaces[r.d1] || r.d1}</div>
                  <div class="die-box" title="${r.d2}">${dieFaces[r.d2] || r.d2}</div>
                </div>
                <div class="dice-total">總計 ${r.total} 點</div>`
              : `<div class="dice-pair"><div class="die-box">?</div><div class="die-box">?</div></div>
                <button class="btn btn-sm btn-primary btn-roll-one" data-pid="${pid}" ${canRoll ? '' : 'disabled'}>🎲 擲骰子</button>`
          }
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎲 ${escapeHtml(dice.log)}</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnDiceAll" class="btn btn-sm btn-gold">🎲 全部一起擲</button>` : ''}
    </div>
    <div class="dice-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.btn-roll-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('rollOne', { playerId: btn.dataset.pid });
    });
  });

  const btnAll = container.querySelector('#btnDiceAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('rollAll', {});
    });
  }
}
