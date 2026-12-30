import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 海盜桶插劍（Pop-Up Pirate） */
export function renderPirate(container, roomState, gs, meId, sendAction) {
  const { pirate } = gs;
  const currentPid = pirate.turnOrder[pirate.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const slotsHtml = pirate.slots
    .map((s) => {
      const style = s.stabbed ? `background:${s.color};border-color:#fff;color:#fff;` : '';
      const disabled = s.stabbed || gs.status === 'finished' || !myTurn;
      return `
        <button class="pirate-slot ${s.stabbed ? 'stabbed' : ''} ${s.triggered ? 'triggered' : ''}" data-sidx="${s.index}" style="${style}" ${disabled ? 'disabled' : ''}>
          ${s.triggered ? '💥' : s.stabbed ? '🗡️' : s.index + 1}
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🏴‍☠️ ${gs.status === 'finished' ? '海盜一飛沖天啦！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 選洞插劍${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(pirate.lastLog)}</span>
    </div>
    <div class="pirate-stage">
      <div class="pirate-head ${pirate.popped ? 'popped' : ''}">
        ${pirate.popped ? '🚀🏴‍☠️' : '🏴‍☠️'}
      </div>
      <div class="pirate-barrel">
        <div class="pirate-hoop"></div>
        <div class="pirate-slots-grid">${slotsHtml}</div>
        <div class="pirate-hoop"></div>
      </div>
    </div>
  `;

  container.querySelectorAll('.pirate-slot').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('stab', { slotIndex: Number(btn.dataset.sidx) });
    });
  });
}
