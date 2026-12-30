import { sound } from '../sound.js';
import { animMemory, escapeHtml, getPlayer, canControl } from './shared.js';

/* 爬梯子（Ladder） */
export function renderLadder(container, roomState, gs, meId, sendAction) {
  const { ladder } = gs;
  const isHost = meId === roomState.hostId;
  const cols = ladder.cols;
  const rows = ladder.rows;

  const topBtnsHtml = ladder.playerOrder
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const revealed = ladder.revealedIds.includes(pid);
      const style = revealed ? `background:${p.color};border-color:${p.color};` : `border-color:${p.color};`;
      const disabled = revealed || gs.status === 'finished' || (!canControl(roomState, meId, pid) && !isHost);
      return `<button class="ladder-player-btn ${revealed ? 'revealed' : ''}" data-pid="${pid}" style="${style}" ${disabled ? 'disabled' : ''}>
        ${escapeHtml(p?.name || '?')}
      </button>`;
    })
    .join('');

  const W = 600;
  const H = 260;
  const padX = W / (cols * 2);
  const colX = (c) => padX + (c * (W - padX * 2)) / Math.max(1, cols - 1);
  const rowY = (r) => 12 + (r * (H - 24)) / rows;

  let svgLines = '';
  for (let c = 0; c < cols; c++) {
    const x = colX(c);
    svgLines += `<line x1="${x}" y1="${rowY(0)}" x2="${x}" y2="${rowY(rows)}" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />`;
  }
  for (const r of ladder.rungs) {
    const y = rowY(r.row);
    svgLines += `<line x1="${colX(r.col)}" y1="${y}" x2="${colX(r.col + 1)}" y2="${y}" stroke="#cbd5e1" stroke-width="5" stroke-linecap="round" />`;
  }
  if (animMemory.ladderRoundId !== gs.roundId) {
    animMemory.ladderRoundId = gs.roundId;
    animMemory.ladderDrawnIds = new Set();
  }
  for (const pid of ladder.revealedIds) {
    const isNew = !animMemory.ladderDrawnIds.has(pid);
    animMemory.ladderDrawnIds.add(pid);
    const p = getPlayer(roomState, pid);
    const pts = ladder.revealedPaths[pid] || [];
    if (pts.length > 1) {
      const d = pts.map((pt, idx) => `${idx === 0 ? 'M' : 'L'} ${colX(pt.col)} ${rowY(pt.row)}`).join(' ');
      svgLines += `<path class="${isNew ? 'ladder-path-draw' : ''}" pathLength="1" d="${d}" fill="none" stroke="${p?.color || '#d7362a'}" stroke-width="6" stroke-linejoin="round" stroke-linecap="round" opacity="0.92" />`;
    }
  }

  const bottomSlotsHtml = Array.from({ length: cols }, (_, c) => {
    const info = ladder.revealedExits[c];
    if (!info) return `<div class="ladder-exit">？</div>`;
    const p = getPlayer(roomState, info.playerId);
    if (info.isLoser) {
      return `<div class="ladder-exit loser">💸 ${escapeHtml(p?.name)} 買單</div>`;
    }
    return `<div class="ladder-exit safe">✓ ${escapeHtml(p?.name)} 免單</div>`;
  }).join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>🪜 點擊上方名字沿梯子往下走，走到「買單」出口的人中獎！</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnLadderRevealAll" class="btn btn-sm btn-gold">✨ 全部揭曉</button>` : ''}
    </div>
    <div class="ladder-wrap">
      <div class="ladder-top-btns" style="grid-template-columns: repeat(${cols}, 1fr);">${topBtnsHtml}</div>
      <svg class="ladder-svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none">${svgLines}</svg>
      <div class="ladder-bottom-slots" style="grid-template-columns: repeat(${cols}, 1fr);">${bottomSlotsHtml}</div>
    </div>
  `;

  container.querySelectorAll('.ladder-player-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('revealOne', { playerId: btn.dataset.pid });
    });
  });

  const btnAll = container.querySelector('#btnLadderRevealAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('revealAll', {});
    });
  }
}
