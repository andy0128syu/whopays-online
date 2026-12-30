import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 抽牌（Cards） */
export function renderCards(container, roomState, gs, meId, sendAction) {
  const { cards } = gs;
  const currentPid = cards.turnOrder[cards.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const cardsHtml = cards.items
    .map((c) => {
      let cls = 'playing-card';
      let content = `<span>？</span><small style="font-size:0.75rem;opacity:0.85;">第 ${c.index + 1} 張</small>`;
      if (c.flipped) {
        const who = getPlayer(roomState, c.flippedBy);
        cls += c.kind === 'loser' ? ' flipped loser' : ' flipped safe';
        content = `<span>${escapeHtml(c.label)}</span><small style="font-size:0.74rem;opacity:0.8;">${who ? escapeHtml(who.name) : ''}</small>`;
      }
      const disabled = c.flipped || gs.status === 'finished' || !myTurn;
      return `<button class="${cls}" data-cidx="${c.index}" ${disabled ? 'disabled' : ''}>${content}</button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🃏 ${gs.status === 'finished' ? '抽牌結束！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 翻牌${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(cards.lastLog)}</span>
    </div>
    <div class="cards-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.playing-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('flipCard', { cardIndex: Number(btn.dataset.cidx) });
    });
  });
}
