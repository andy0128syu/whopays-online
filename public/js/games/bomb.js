import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 炸彈傳遞（Bomb Pass） */
export function renderBomb(container, roomState, gs, meId, sendAction) {
  const { bomb } = gs;
  const holder = getPlayer(roomState, bomb.holderId);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, bomb.holderId);
  const heatTexts = ['🟢 引信冷卻', '🟡 開始發燙', '🟠 冒出黑煙！', '🔴 隨時會爆炸！！'];

  const ringHtml = bomb.order
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const active = pid === bomb.holderId;
      return `<span class="bomb-seat ${active ? 'active' : ''}" style="${active ? `background:${p.color};border-color:${p.color};` : ''}">
        ${active ? '💣 ' : ''}${escapeHtml(p?.name)}
      </span>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>💣 已傳遞 <strong>${bomb.passCount}</strong> 次｜${heatTexts[bomb.heatLevel] || heatTexts[0]}</span>
      <span class="muted small">${escapeHtml(bomb.lastLog)}</span>
    </div>
    <div class="bomb-stage">
      <div class="bomb-orb heat-${bomb.heatLevel}">
        ${bomb.exploded ? '💥' : '💣'}
      </div>
      <div>目前持有：<strong style="color:${holder?.color};font-size:1.25rem;">${escapeHtml(holder?.name)}</strong></div>
      <div class="bomb-ring">${ringHtml}</div>
      ${
        gs.status !== 'finished'
          ? `<button id="btnBombNext" class="btn btn-primary btn-lg" style="max-width:240px;" ${myTurn ? '' : 'disabled'}>👉 傳出去！</button>`
          : ''
      }
    </div>
  `;

  const btnNext = container.querySelector('#btnBombNext');
  if (btnNext) {
    btnNext.addEventListener('click', () => {
      sound.click();
      sendAction('passBomb', {});
    });
  }
}
