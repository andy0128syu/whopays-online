import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 踩地雷棋盤（Minesweeper 4×4） */
export function renderMinesweeper(container, roomState, gs, meId, sendAction) {
  const { minesweeper } = gs;
  const currentPid = minesweeper.turnOrder[minesweeper.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const cellsHtml = minesweeper.cells
    .map((c) => {
      const cls = ['mine-cell', c.opened ? 'opened' : '', c.isMine ? 'mine' : ''].join(' ');
      const label = !c.opened ? '❓' : c.isMine ? '💥' : `${c.hintNum}`;
      const disabled = c.opened || gs.status === 'finished' || !myTurn;
      return `<button class="${cls}" data-midx="${c.index}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🚩 ${gs.status === 'finished' ? '地雷引爆！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 點選一格掃雷${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(minesweeper.lastLog)}</span>
    </div>
    <div class="mine-grid">${cellsHtml}</div>
  `;

  container.querySelectorAll('.mine-cell').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('openCell', { cellIndex: Number(btn.dataset.midx) });
    });
  });
}
