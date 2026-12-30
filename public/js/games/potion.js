import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 毒藥試飲挑戰（Poison Potion） */
export function renderPotion(container, roomState, gs, meId, sendAction) {
  const { potion } = gs;
  const currentPid = potion.turnOrder[potion.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const bottlesHtml = potion.bottles
    .map((b) => {
      const who = b.drunkBy ? getPlayer(roomState, b.drunkBy) : null;
      const cls = ['potion-card', b.drunk ? 'drunk' : '', b.isPoison ? 'poison' : ''].join(' ');
      const disabled = b.drunk || gs.status === 'finished' || !myTurn;
      return `
        <button class="${cls}" data-bidx="${b.index}" ${disabled ? 'disabled' : ''}>
          <div class="potion-icon" style="color:${b.color};">${b.isPoison ? '☠️' : b.drunk ? '🫙' : '🧪'}</div>
          <strong>${escapeHtml(b.drunk ? b.flavor : b.name)}</strong>
          <small class="muted">${who ? `${escapeHtml(who.name)} 已飲` : '點擊一口乾'}</small>
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🧪 ${gs.status === 'finished' ? '毒藥已被喝下！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 選一瓶藥水試飲${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(potion.lastLog)}</span>
    </div>
    <div class="potion-grid">${bottlesHtml}</div>
  `;

  container.querySelectorAll('.potion-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('drink', { bottleIndex: Number(btn.dataset.bidx) });
    });
  });
}
