import { sound } from '../sound.js';
import { escapeHtml, getPlayer, countdownHtml } from './shared.js';

/* 少數決心理戰（Minority Game） */
export function renderMinority(container, roomState, gs, meId, sendAction) {
  const { minority } = gs;
  const inActive = minority.activeIds.includes(meId);
  const myLocked = Boolean(minority.votes[meId]);
  const theme = minority.theme;

  const lastRevealHtml = minority.lastReveal
    ? `<div class="reveal-banner"><strong>${escapeHtml(minority.lastReveal.summary)}</strong></div>`
    : '';

  const chips = minority.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      return `<div class="sw-player-chip" style="border-left:4px solid ${p?.color};">
        <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
        <span>${minority.votes[pid] ? '✅ 已秘密選邊' : '🤔 猶豫中…'}</span>
      </div>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${inActive && !myLocked && gs.status !== 'finished' ? 'my-turn' : ''}">
      <span>🎯 第 ${minority.subRound} 輪｜${escapeHtml(minority.lastLog)}</span>
      ${countdownHtml(minority.deadlineAt)}
    </div>
    ${lastRevealHtml}
    ${
      gs.status !== 'finished' && inActive
        ? `<div class="minority-btn-row">
            <button class="minority-btn side-a" data-side="A" ${myLocked ? 'disabled' : ''}>${escapeHtml(theme.a)}</button>
            <button class="minority-btn side-b" data-side="B" ${myLocked ? 'disabled' : ''}>${escapeHtml(theme.b)}</button>
          </div>`
        : gs.status !== 'finished'
          ? `<p class="muted" style="text-align:center;font-weight:800;">${gs.eligibleIds.includes(meId) ? '🎉 你已作為少數派安全逃脫，安心吃瓜！' : '👀 你沒有參加這一局，先觀戰，下一局再一起玩！'}</p>`
          : ''
    }
    <div class="sw-board" style="margin-top:12px;">${chips}</div>
  `;

  container.querySelectorAll('.minority-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('vote', { playerId: meId, side: btn.dataset.side });
    });
  });
}
