import { sound } from '../sound.js';
import { escapeHtml, getPlayer, countdownHtml } from './shared.js';

/* 猜拳淘汰賽（Rock-Paper-Scissors） */
export function renderRps(container, roomState, gs, meId, sendAction) {
  const { rps } = gs;
  const inActive = rps.activeIds.includes(meId);
  const myLocked = Boolean(rps.picks[meId]);
  const iconMap = { rock: '✊ 石頭', paper: '🖐️ 布', scissors: '✌️ 剪刀' };

  const statusChips = rps.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const locked = Boolean(rps.picks[pid]);
      return `<div class="sw-player-chip" style="border-left:4px solid ${p?.color};">
        <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
        <span>${locked ? '✅ 已秘密出拳' : '🤔 思考中…'}</span>
      </div>`;
    })
    .join('');

  const lastRevealHtml = rps.lastReveal
    ? `<div class="reveal-banner">
        <strong>上輪結果：${escapeHtml(rps.lastReveal.summary)}</strong>
        <div class="muted tiny">${Object.entries(rps.lastReveal.picks)
          .map(([pid, c]) => `${escapeHtml(getPlayer(roomState, pid)?.name || '?')}:${iconMap[c]}`)
          .join(' ｜ ')}</div>
      </div>`
    : '';

  container.innerHTML = `
    <div class="turn-banner ${inActive && !myLocked && gs.status !== 'finished' ? 'my-turn' : ''}">
      <span>✂️ 第 ${rps.subRound} 輪｜${escapeHtml(rps.lastLog)}</span>
      ${countdownHtml(rps.deadlineAt)}
    </div>
    ${lastRevealHtml}
    ${
      gs.status !== 'finished' && inActive
        ? `<div class="rps-choice-row">
            <button class="rps-btn" data-choice="scissors" ${myLocked ? 'disabled' : ''}>✌️<span>剪刀</span></button>
            <button class="rps-btn" data-choice="rock" ${myLocked ? 'disabled' : ''}>✊<span>石頭</span></button>
            <button class="rps-btn" data-choice="paper" ${myLocked ? 'disabled' : ''}>🖐️<span>布</span></button>
          </div>`
        : gs.status !== 'finished'
          ? `<p class="muted" style="text-align:center;font-weight:800;">${gs.eligibleIds.includes(meId) ? '🎉 你已經安全逃脫免單，安心觀戰中！' : '👀 你沒有參加這一局，先觀戰，下一局再一起玩！'}</p>`
          : ''
    }
    <div class="sw-board" style="margin-top:12px;">${statusChips}</div>
  `;

  container.querySelectorAll('.rps-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('pick', { playerId: meId, choice: btn.dataset.choice });
    });
  });
}
