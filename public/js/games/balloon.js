import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 充氣爆氣球（Balloon Pump） */
export function renderBalloon(container, roomState, gs, meId, sendAction) {
  const { balloon } = gs;
  const currentPid = balloon.turnOrder[balloon.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const scale = (0.72 + (balloon.pressure / 100) * 0.72).toFixed(2);
  const dangerCls = balloon.popped ? 'popped' : balloon.pressure >= 68 ? 'shake-hard' : balloon.pressure >= 42 ? 'shake-soft' : '';

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🎈 ${gs.status === 'finished' ? '氣球爆掉啦！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 打氣${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">累計打氣 ${balloon.pumps} 下</span>
    </div>
    <div class="balloon-stage">
      <div class="balloon-arena">
        <div class="balloon-orb ${dangerCls}" style="transform: scale(${scale});">
          ${balloon.popped ? '💥' : '🎈'}
        </div>
      </div>
      <div class="pressure-bar-wrap">
        <div class="pressure-bar-fill" style="width:${balloon.pressure}%;"></div>
      </div>
      <p class="muted small" style="margin:0;">${escapeHtml(balloon.lastLog)}</p>
      ${
        gs.status !== 'finished'
          ? `<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              <button class="btn btn-outline btn-pump" data-cnt="1" ${myTurn ? '' : 'disabled'}>💨 打 1 下</button>
              <button class="btn btn-gold btn-pump" data-cnt="2" ${myTurn ? '' : 'disabled'}>💨💨 打 2 下</button>
              <button class="btn btn-primary btn-pump" data-cnt="3" ${myTurn ? '' : 'disabled'}>💨💨💨 打 3 下</button>
            </div>`
          : ''
      }
    </div>
  `;

  container.querySelectorAll('.btn-pump').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('pump', { count: Number(btn.dataset.cnt) });
    });
  });
}
