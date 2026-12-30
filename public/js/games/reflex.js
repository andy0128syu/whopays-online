import { sound } from '../sound.js';
import { escapeHtml } from './shared.js';

/* 閃電搶答（Reflex Test） */
export function renderReflex(container, roomState, gs, meId, sendAction) {
  const { reflex } = gs;
  const isHost = meId === roomState.hostId;
  const myPart = reflex.participants.find((p) => p.id === meId);
  const myDone = myPart && reflex.order.includes(meId);

  const padCls =
    reflex.phase === 'waiting'
      ? 'reflex-pad red'
      : reflex.phase === 'green'
        ? 'reflex-pad green'
        : 'reflex-pad idle';

  const padLabel =
    reflex.phase === 'ready'
      ? '⏳ 等待房主開始'
      : reflex.phase === 'waiting'
        ? '🔴 紅燈！千萬別按！'
        : reflex.phase === 'green'
          ? myDone
            ? `✅ 你已逃脫（${reflex.reactions[meId]}ms）！`
            : '🟢 綠燈！！快按逃脫！！'
          : '🏁 本局結束';

  const boardHtml = reflex.participants
    .map((p) => {
      const ms = reflex.reactions[p.id];
      const rank = reflex.order.indexOf(p.id) + 1;
      let status = '<span class="muted">等待中</span>';
      if (reflex.falseStartBy === p.id) status = '<strong style="color:#dc2626;">🚨 偷跑犯規！</strong>';
      else if (ms !== undefined) status = `<strong style="color:#059669;">#${rank}｜${ms}ms</strong>`;
      else if (reflex.phase === 'finished') status = '<strong style="color:#dc2626;">🐢 墊底未按</strong>';
      return `<div class="sw-player-chip" style="border-left:4px solid ${p.color};">
        <strong style="color:${p.color};">${escapeHtml(p.name)}</strong><span>${status}</span>
      </div>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>⚡ ${escapeHtml(reflex.lastLog)}</span>
      ${isHost && reflex.phase === 'ready' ? `<button id="btnReflexStart" class="btn btn-primary btn-sm">🚦 開始紅綠燈！</button>` : ''}
    </div>
    <div style="text-align:center;margin-bottom:14px;">
      <button id="btnReflexPad" class="${padCls}" ${!myPart || reflex.phase === 'ready' || reflex.phase === 'finished' || myDone ? 'disabled' : ''}>
        ${padLabel}
      </button>
    </div>
    <div class="sw-board">${boardHtml}</div>
  `;

  const btnStart = container.querySelector('#btnReflexStart');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      sound.click();
      sendAction('start', {});
    });
  }

  const btnPad = container.querySelector('#btnReflexPad');
  if (btnPad && myPart) {
    btnPad.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btnPad.disabled) return;
      if (reflex.phase === 'waiting') sound.boom();
      else sound.safe();
      sendAction('press', { playerId: myPart.id });
    });
  }
}
