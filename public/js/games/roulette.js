import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 俄羅斯輪盤（Russian Roulette） */
export function renderRoulette(container, roomState, gs, meId, sendAction) {
  const { roulette } = gs;
  const currentPid = roulette.turnOrder[roulette.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const N = roulette.totalChambers;
  const cx = 110;
  const cy = 110;
  const ringR = 62;
  const holeR = N > 6 ? 16 : 20;

  let holesSvg = '';
  for (let i = 0; i < N; i++) {
    const ch = roulette.chambers[i];
    const angle = (i / N) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(angle) * ringR;
    const y = cy + Math.sin(angle) * ringR;
    let fill = '#334155';
    let stroke = '#94a3b8';
    let text = `${i + 1}`;
    if (ch.hit) {
      fill = '#dc2626';
      stroke = '#fef08a';
      text = '💥';
    } else if (ch.fired) {
      fill = '#0f172a';
      stroke = '#475569';
      text = '×';
    }
    holesSvg += `
      <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${holeR}" fill="${fill}" stroke="${stroke}" stroke-width="3" />
      <text x="${x.toFixed(1)}" y="${(y + 5).toFixed(1)}" text-anchor="middle" fill="#fff" font-size="${ch.hit ? 16 : 13}" font-weight="900">${text}</text>
    `;
  }

  const remainingShots = roulette.totalChambers - roulette.firedCount;

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🔫 ${gs.status === 'finished' ? '實彈擊發！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 扣板機${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">剩餘 ${remainingShots} / ${roulette.totalChambers} 發</span>
    </div>
    <div class="roulette-stage">
      <svg class="cylinder-svg ${roulette.exploded ? 'boom' : ''}" viewBox="0 0 220 220">
        <circle cx="110" cy="110" r="98" fill="#1e293b" stroke="#64748b" stroke-width="6" />
        <circle cx="110" cy="110" r="18" fill="#94a3b8" stroke="#e2e8f0" stroke-width="3" />
        ${holesSvg}
      </svg>
      <p class="muted small" style="margin:0;">${escapeHtml(roulette.lastLog)}</p>
      ${
        gs.status !== 'finished'
          ? `<div style="display:flex;gap:10px;flex-wrap:wrap;justify-content:center;">
              <button id="btnRoulettePull" class="btn btn-primary btn-lg" style="width:auto;" ${myTurn ? '' : 'disabled'}>🔫 直接扣板機</button>
              <button id="btnRouletteSpinPull" class="btn btn-gold btn-lg" style="width:auto;" ${myTurn ? '' : 'disabled'}>🌀 重轉彈巢再扣</button>
            </div>`
          : ''
      }
    </div>
  `;

  const btnPull = container.querySelector('#btnRoulettePull');
  const btnSpinPull = container.querySelector('#btnRouletteSpinPull');
  if (btnPull) {
    btnPull.addEventListener('click', () => {
      sound.click();
      sendAction('pull', {});
    });
  }
  if (btnSpinPull) {
    btnSpinPull.addEventListener('click', () => {
      sound.tick();
      sendAction('spinAndPull', {});
    });
  }
}
