import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 鱷魚拔牙（Crocodile Teeth） */
export function renderCrocodile(container, roomState, gs, meId, sendAction) {
  const { crocodile } = gs;
  const currentPid = crocodile.turnOrder[crocodile.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const teethHtml = crocodile.teeth
    .map((t) => {
      const cls = ['tooth-btn', t.pressed ? 'pressed' : '', t.bit ? 'bit' : ''].join(' ');
      const disabled = t.pressed || gs.status === 'finished' || !myTurn;
      return `<button class="${cls}" data-tidx="${t.index}" ${disabled ? 'disabled' : ''}>
        ${t.bit ? '💥' : t.index + 1}
      </button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🐊 ${gs.status === 'finished' ? '鱷魚咬下去啦！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 按牙齒${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(crocodile.lastLog)}</span>
    </div>
    <div class="croc-stage">
      <div class="croc-mouth-box ${crocodile.bitten ? 'bitten' : ''}">
        <div class="croc-eyes"><span>👁️</span><span style="color:#fff;font-weight:800;font-size:0.85rem;">🐊 共 10 顆牙齒</span><span>👁️</span></div>
        <div class="teeth-grid">${teethHtml}</div>
      </div>
    </div>
  `;

  container.querySelectorAll('.tooth-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('pressTooth', { toothIndex: Number(btn.dataset.tidx) });
    });
  });
}
