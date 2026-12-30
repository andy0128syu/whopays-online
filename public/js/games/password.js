import { sound } from '../sound.js';
import { escapeHtml, getPlayer, canControl } from './shared.js';

/* 終極密碼（Password） */
export function renderPassword(container, roomState, gs, meId, sendAction) {
  const { password } = gs;
  const isHost = meId === roomState.hostId;
  const currentPid = password.turnOrder[password.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const rangeBtns =
    isHost && password.logs.length === 0 && gs.status !== 'finished'
      ? `<div class="pill-group" style="justify-content:center;margin-top:8px;">
          ${[30, 50, 100, 200, 500]
            .map(
              (v) =>
                `<button class="pill-btn ${password.initialMax === v ? 'active' : ''}" data-pwmax="${v}">1~${v}</button>`
            )
            .join('')}
        </div>`
      : '';

  const logsHtml = password.logs
    .map(
      (l) => `
      <div class="pw-log-item">
        <span><strong style="color:${l.playerColor}">${escapeHtml(l.playerName)}</strong> 猜了 <strong>${l.guess}</strong></span>
        <span class="muted">${escapeHtml(l.note)}</span>
      </div>`
    )
    .join('');

  // 重繪前先記住輸入到一半的數字
  const prevInput = container.querySelector('#pwGuessInput');
  const draft =
    prevInput && prevInput.dataset.round === gs.roundId
      ? { value: prevInput.value, focused: document.activeElement === prevInput }
      : null;

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🔢 ${gs.status === 'finished' ? '密碼已猜中！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 猜數字${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(password.hint)}</span>
    </div>

    <div class="password-range-hero">
      <div class="muted small">目前安全區間</div>
      <div class="range-numbers">${password.min} ～ ${password.max}</div>
      ${rangeBtns}
    </div>

    ${
      gs.status !== 'finished'
        ? `<form id="pwGuessForm" class="password-input-row">
            <input id="pwGuessInput" data-round="${gs.roundId}" type="number" inputmode="numeric" min="${password.min}" max="${password.max}" placeholder="輸入 ${password.min} ~ ${password.max}" ${myTurn ? '' : 'disabled'} required />
            <button type="submit" class="btn btn-primary" ${myTurn ? '' : 'disabled'}>猜！</button>
          </form>`
        : ''
    }

    <div class="password-logs">${logsHtml || '<p class="muted small" style="text-align:center;">尚無人猜測</p>'}</div>
  `;

  container.querySelectorAll('[data-pwmax]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('setRange', { max: Number(btn.dataset.pwmax) });
    });
  });

  const form = container.querySelector('#pwGuessForm');
  if (form) {
    const input = container.querySelector('#pwGuessInput');
    if (draft && myTurn) {
      input.value = draft.value;
      if (draft.focused) input.focus();
    }
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = Number(container.querySelector('#pwGuessInput').value);
      sound.click();
      sendAction('guess', { number: val });
    });
  }
}
