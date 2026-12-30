import { sound } from './sound.js';

const animMemory = {
  wheelSpinKey: null,
  wheelAngle: 0,
  wheelRaf: null,
  horseMountKey: null,
  horseKeyHandler: null,
  slotSpinKey: null,
  slotRaf: null,
  stopwatchKey: null,
  stopwatchRaf: null,
  ladderRoundId: null,
  ladderDrawnIds: new Set()
};

// 伺服器時間與本機時間的差（毫秒），由 app.js 連線後校正
let clockOffsetMs = 0;
export function setClockOffset(ms) {
  clockOffsetMs = ms;
}
export function serverNow() {
  return Date.now() + clockOffsetMs;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function getPlayer(roomState, pid) {
  return (
    roomState.players.find((p) => p.id === pid) || { id: pid, name: '已離開', color: '#94a3b8' }
  );
}

function canControl(roomState, meId, targetPid) {
  if (meId === targetPid) return true;
  if (meId === roomState.hostId) {
    const target = getPlayer(roomState, targetPid);
    if (target.isLocalProxy || !target.connected) return true;
  }
  return false;
}

function countdownHtml(deadlineAt) {
  return deadlineAt
    ? `<span class="count-tag" data-deadline="${deadlineAt}">⏳ ${secondsLeft(deadlineAt)} 秒後由系統代選</span>`
    : '';
}

function secondsLeft(deadlineAt) {
  return Math.max(0, Math.ceil((deadlineAt - serverNow()) / 1000));
}

setInterval(() => {
  document.querySelectorAll('[data-deadline]').forEach((el) => {
    el.textContent = `⏳ ${secondsLeft(Number(el.dataset.deadline))} 秒後由系統代選`;
  });
}, 250);

export function resetAnimations() {
  if (animMemory.wheelRaf) cancelAnimationFrame(animMemory.wheelRaf);
  if (animMemory.slotRaf) cancelAnimationFrame(animMemory.slotRaf);
  if (animMemory.stopwatchRaf) cancelAnimationFrame(animMemory.stopwatchRaf);
  animMemory.wheelRaf = null;
  animMemory.slotRaf = null;
  animMemory.stopwatchRaf = null;
  animMemory.horseMountKey = null;
  animMemory.stopwatchKey = null;
  if (animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
  }
}

export function renderGameStage(container, roomState, meId, sendAction) {
  const gs = roomState.gameState;
  if (!gs) {
    resetAnimations();
    container.innerHTML = `
      <div class="empty-stage">
        <div class="empty-emoji">🎉</div>
        <p>請由房主選好玩法並點擊「開始本局」，全房間將即時同步進入遊戲！</p>
        <p class="muted small">若想先單人試玩，可在下方點「+ 範例朋友」快速開局。</p>
      </div>
    `;
    return;
  }

  if (gs.gameType !== 'horse' && animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
    animMemory.horseMountKey = null;
  }
  if (gs.gameType !== 'stopwatch' && animMemory.stopwatchRaf) {
    cancelAnimationFrame(animMemory.stopwatchRaf);
    animMemory.stopwatchRaf = null;
    animMemory.stopwatchKey = null;
  }
  if (gs.gameType !== 'slot' && animMemory.slotRaf) {
    cancelAnimationFrame(animMemory.slotRaf);
    animMemory.slotRaf = null;
  }

  switch (gs.gameType) {
    case 'ladder':
      renderLadder(container, roomState, gs, meId, sendAction);
      break;
    case 'wheel':
      renderWheel(container, roomState, gs, meId, sendAction);
      break;
    case 'cards':
      renderCards(container, roomState, gs, meId, sendAction);
      break;
    case 'password':
      renderPassword(container, roomState, gs, meId, sendAction);
      break;
    case 'dice':
      renderDice(container, roomState, gs, meId, sendAction);
      break;
    case 'horse':
      renderHorse(container, roomState, gs, meId, sendAction);
      break;
    case 'bomb':
      renderBomb(container, roomState, gs, meId, sendAction);
      break;
    case 'crocodile':
      renderCrocodile(container, roomState, gs, meId, sendAction);
      break;
    case 'scratch':
      renderScratch(container, roomState, gs, meId, sendAction);
      break;
    case 'slot':
      renderSlot(container, roomState, gs, meId, sendAction);
      break;
    case 'roulette':
      renderRoulette(container, roomState, gs, meId, sendAction);
      break;
    case 'balloon':
      renderBalloon(container, roomState, gs, meId, sendAction);
      break;
    case 'stopwatch':
      renderStopwatch(container, roomState, gs, meId, sendAction);
      break;
    case 'pirate':
      renderPirate(container, roomState, gs, meId, sendAction);
      break;
    case 'reflex':
      renderReflex(container, roomState, gs, meId, sendAction);
      break;
    case 'rps':
      renderRps(container, roomState, gs, meId, sendAction);
      break;
    case 'minesweeper':
      renderMinesweeper(container, roomState, gs, meId, sendAction);
      break;
    case 'highcard':
      renderHighcard(container, roomState, gs, meId, sendAction);
      break;
    case 'minority':
      renderMinority(container, roomState, gs, meId, sendAction);
      break;
    case 'potion':
      renderPotion(container, roomState, gs, meId, sendAction);
      break;
    default:
      container.innerHTML = `<p class="muted">未知玩法</p>`;
  }
}

/* ============================================================
 * 1. 爬梯子（Ladder）
 * ============================================================ */
function renderLadder(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 2. 轉盤（Wheel）
 * ============================================================ */
function drawWheelCanvas(canvas, segments, angleDeg) {
  const ctx = canvas.getContext('2d');
  const size = canvas.width;
  const cx = size / 2;
  const cy = size / 2;
  const r = size / 2 - 8;

  ctx.clearRect(0, 0, size, size);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate((angleDeg * Math.PI) / 180);

  const totalW = segments.reduce((s, x) => s + (x.displayWeight || 1), 0);
  let startRad = -Math.PI / 2;
  segments.forEach((seg) => {
    const span = ((seg.displayWeight || 1) / totalW) * Math.PI * 2;
    const endRad = startRad + span;

    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, startRad, endRad);
    ctx.closePath();
    ctx.fillStyle = seg.color;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = '#ffffff';
    ctx.stroke();

    const mid = startRad + span / 2;
    ctx.save();
    ctx.rotate(mid);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 22px "Noto Sans TC", sans-serif';
    ctx.shadowColor = 'rgba(0,0,0,0.45)';
    ctx.shadowBlur = 4;
    ctx.fillText(seg.name.slice(0, 8), r - 18, 8);
    ctx.restore();

    startRad = endRad;
  });

  ctx.beginPath();
  ctx.arc(0, 0, 26, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#d7362a';
  ctx.stroke();

  ctx.restore();
}

function renderWheel(container, roomState, gs, meId, sendAction) {
  const { wheel } = gs;
  const isHost = meId === roomState.hostId;
  const eliminatedHtml = wheel.eliminated.length
    ? `<div class="muted small">🎉 已安全逃脫免單：${wheel.eliminated.map((e) => escapeHtml(e.name)).join('、')}</div>`
    : '';

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎡 ${wheel.mode === 'elimination' ? '淘汰制：轉到的人安全免單，最後留下的中獎！' : '轉到誰，誰中獎（扇形大小依倍率分配）！'}</span>
      ${
        isHost && !wheel.spinning && wheel.eliminated.length === 0 && gs.status !== 'finished'
          ? `<div class="pill-group">
              <button class="pill-btn ${wheel.mode === 'normal' ? 'active' : ''}" data-wmode="normal">轉到誰，誰中獎</button>
              <button class="pill-btn ${wheel.mode === 'elimination' ? 'active' : ''}" data-wmode="elimination">淘汰制</button>
            </div>`
          : ''
      }
    </div>
    <div class="wheel-layout">
      <div class="wheel-canvas-wrap">
        <div class="wheel-pointer"></div>
        <canvas id="wheelCanvas" width="520" height="520"></canvas>
      </div>
      ${eliminatedHtml}
      ${wheel.lastPicked && !wheel.spinning ? `<strong>指針停在：${escapeHtml(wheel.lastPicked.name)}！</strong>` : ''}
      <button id="btnSpinWheel" class="btn btn-primary btn-lg" style="max-width:260px;" ${wheel.spinning || gs.status === 'finished' ? 'disabled' : ''}>
        ${wheel.spinning ? '🌀 旋轉中...' : '🎡 轉！'}
      </button>
    </div>
  `;

  const canvas = container.querySelector('#wheelCanvas');
  const spinKey = `${gs.roundNumber}_${wheel.spinId}`;

  if (wheel.spinning && animMemory.wheelSpinKey !== spinKey) {
    animMemory.wheelSpinKey = spinKey;
    const startAngle = wheel.currentAngle;
    const endAngle = wheel.targetAngle;
    const duration = wheel.durationMs || 4500;
    const t0 = performance.now();
    let lastTickStep = -1;

    if (animMemory.wheelRaf) cancelAnimationFrame(animMemory.wheelRaf);
    const animate = (now) => {
      // 舞台可能在旋轉途中被重繪，每一格都要畫在目前畫面上的那張畫布
      const liveCanvas = container.querySelector('#wheelCanvas');
      if (!liveCanvas) return;
      const elapsed = now - t0;
      const p = Math.min(1, elapsed / duration);
      const eased = 1 - Math.pow(1 - p, 4);
      const cur = startAngle + (endAngle - startAngle) * eased;
      animMemory.wheelAngle = cur;
      drawWheelCanvas(liveCanvas, wheel.remaining, cur);

      const tickStep = Math.floor(cur / 36);
      if (tickStep !== lastTickStep) {
        lastTickStep = tickStep;
        sound.tick();
      }
      if (p < 1) {
        animMemory.wheelRaf = requestAnimationFrame(animate);
      }
    };
    animMemory.wheelRaf = requestAnimationFrame(animate);
  } else {
    const angle = wheel.spinning ? animMemory.wheelAngle : wheel.currentAngle;
    drawWheelCanvas(canvas, wheel.remaining, angle);
  }

  container.querySelectorAll('[data-wmode]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('setMode', { mode: btn.dataset.wmode });
    });
  });

  const btnSpin = container.querySelector('#btnSpinWheel');
  if (btnSpin) {
    btnSpin.addEventListener('click', () => {
      sound.click();
      sendAction('spin', {});
    });
  }
}

/* ============================================================
 * 3. 抽牌（Cards）
 * ============================================================ */
function renderCards(container, roomState, gs, meId, sendAction) {
  const { cards } = gs;
  const currentPid = cards.turnOrder[cards.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const cardsHtml = cards.items
    .map((c) => {
      let cls = 'playing-card';
      let content = `<span>？</span><small style="font-size:0.75rem;opacity:0.85;">第 ${c.index + 1} 張</small>`;
      if (c.flipped) {
        const who = getPlayer(roomState, c.flippedBy);
        cls += c.kind === 'loser' ? ' flipped loser' : ' flipped safe';
        content = `<span>${escapeHtml(c.label)}</span><small style="font-size:0.74rem;opacity:0.8;">${who ? escapeHtml(who.name) : ''}</small>`;
      }
      const disabled = c.flipped || gs.status === 'finished' || !myTurn;
      return `<button class="${cls}" data-cidx="${c.index}" ${disabled ? 'disabled' : ''}>${content}</button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🃏 ${gs.status === 'finished' ? '抽牌結束！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 翻牌${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(cards.lastLog)}</span>
    </div>
    <div class="cards-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.playing-card').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('flipCard', { cardIndex: Number(btn.dataset.cidx) });
    });
  });
}

/* ============================================================
 * 4. 終極密碼（Password）
 * ============================================================ */
function renderPassword(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 5. 骰子比大小（Dice）
 * ============================================================ */
function renderDice(container, roomState, gs, meId, sendAction) {
  const { dice } = gs;
  const isHost = meId === roomState.hostId;
  const dieFaces = ['', '⚀', '⚁', '⚂', '⚃', '⚄', '⚅'];

  const cardsHtml = dice.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const r = dice.rolls[pid];
      const canRoll = !r && gs.status !== 'finished' && canControl(roomState, meId, pid);
      return `
        <div class="dice-card" style="border-top: 4px solid ${p?.color};">
          <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
          ${
            r
              ? `<div class="dice-pair">
                  <div class="die-box" title="${r.d1}">${dieFaces[r.d1] || r.d1}</div>
                  <div class="die-box" title="${r.d2}">${dieFaces[r.d2] || r.d2}</div>
                </div>
                <div class="dice-total">總計 ${r.total} 點</div>`
              : `<div class="dice-pair"><div class="die-box">?</div><div class="die-box">?</div></div>
                <button class="btn btn-sm btn-primary btn-roll-one" data-pid="${pid}" ${canRoll ? '' : 'disabled'}>🎲 擲骰子</button>`
          }
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎲 ${escapeHtml(dice.log)}</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnDiceAll" class="btn btn-sm btn-gold">🎲 全部一起擲</button>` : ''}
    </div>
    <div class="dice-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.btn-roll-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('rollOne', { playerId: btn.dataset.pid });
    });
  });

  const btnAll = container.querySelector('#btnDiceAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('rollAll', {});
    });
  }
}

/* ============================================================
 * 6. 賽馬（Horse Race）— 多人即時按鈕比手速（原地更新 DOM 避免狂點漏按）
 * ============================================================ */
function renderHorse(container, roomState, gs, meId, sendAction) {
  const { horse } = gs;
  const mountKey = `${gs.roundId}_${horse.phase}`;
  const isHost = meId === roomState.hostId;
  const myRacer = horse.racers.find((r) => r.id === meId);
  const myFinishedRank = myRacer ? horse.rankings.indexOf(myRacer.id) + 1 : 0;
  const hasProxyBots = horse.racers.some((r) => r.isLocalProxy);

  // 若同一局同一 phase 已掛載，原地更新進度與名次，不重繪按鈕避免狂按卡頓！
  if (animMemory.horseMountKey === mountKey && container.querySelector('#horseTrackRoot')) {
    for (const r of horse.racers) {
      const el = container.querySelector(`#horse_${r.id}`);
      const pct = horse.positions[r.id] ?? 0;
      const rank = horse.rankings.indexOf(r.id) + 1;
      const tapCount = horse.taps[r.id] ?? 0;
      if (el) {
        el.style.left = `calc(${(pct * 0.82).toFixed(1)}% + 6px)`;
        el.textContent = `🏇 ${r.name}${rank ? ` #${rank}` : ''} (${tapCount})`;
      }
    }
    const myBtn = container.querySelector('#btnHorseSprint');
    const myInfo = container.querySelector('#horseMyTapInfo');
    if (myBtn && myRacer) {
      if (myFinishedRank > 0 || gs.status === 'finished') {
        myBtn.disabled = true;
        myBtn.textContent = myFinishedRank > 0 ? `🎉 第 ${myFinishedRank} 名衝線安全！` : '🏁 比賽結束';
      }
    }
    if (myInfo && myRacer) {
      myInfo.textContent = `你的進度：${Math.round(horse.positions[myRacer.id] || 0)}%｜已點擊 ${horse.taps[myRacer.id] || 0} 下（每按 +${myRacer.stepSize}%）`;
    }
    return;
  }

  // 清除舊鍵盤事件
  if (animMemory.horseKeyHandler) {
    window.removeEventListener('keydown', animMemory.horseKeyHandler);
    animMemory.horseKeyHandler = null;
  }
  animMemory.horseMountKey = mountKey;

  const lanesHtml = horse.racers
    .map((r) => {
      const pct = horse.positions[r.id] ?? 0;
      const rank = horse.rankings.indexOf(r.id) + 1;
      const tapCount = horse.taps[r.id] ?? 0;
      return `
        <div class="horse-lane">
          <div class="finish-line"></div>
          <div class="horse-runner" id="horse_${r.id}" style="background:${r.color};left:calc(${(pct * 0.82).toFixed(1)}% + 6px);">
            🏇 ${escapeHtml(r.name)}${rank ? ` #${rank}` : ''} (${tapCount})
          </div>
        </div>
      `;
    })
    .join('');

  let actionPanelHtml = '';
  if (horse.phase === 'ready') {
    actionPanelHtml = `
      <div class="horse-tap-panel">
        <button id="btnHorseStart" class="btn btn-primary btn-lg" style="max-width:280px;" ${isHost ? '' : 'disabled'}>
          ${isHost ? '🏁 開始比賽（比手速！）' : '⏳ 等待房主點擊開跑…'}
        </button>
        <div class="horse-tap-count">開跑後請瘋狂點擊衝刺按鈕（桌機也可連按空白鍵 Space），最後一名買單！</div>
      </div>
    `;
  } else if (horse.phase === 'racing') {
    if (myRacer) {
      const done = myFinishedRank > 0;
      actionPanelHtml = `
        <div class="horse-tap-panel">
          <button id="btnHorseSprint" class="btn-horse-sprint" ${done ? 'disabled' : ''}>
            ${done ? `🎉 第 ${myFinishedRank} 名衝線安全！` : '🏇 狂按衝刺！！'}
          </button>
          <div id="horseMyTapInfo" class="horse-tap-count">
            你的進度：${Math.round(horse.positions[myRacer.id] || 0)}%｜已點擊 ${horse.taps[myRacer.id] || 0} 下（每按 +${myRacer.stepSize}%）
          </div>
          ${hasProxyBots ? '<div class="muted tiny">🤖 同機代打馬匹正自動中速陪跑中</div>' : ''}
        </div>
      `;
    } else {
      actionPanelHtml = `<div class="horse-tap-panel"><div class="horse-tap-count">🎂 你是壽星觀戰中！幫朋友加油吧！</div></div>`;
    }
  } else {
    actionPanelHtml = `<div class="horse-tap-panel"><div class="horse-tap-count">🏁 比賽結束！</div></div>`;
  }

  container.innerHTML = `
    <div class="turn-banner">
      <span>🏇 按鈕比手速對決！最後一個衝過終點線的人買單（餐費／倍率越高負重略增）。</span>
    </div>
    <div id="horseTrackRoot" class="horse-track">${lanesHtml}</div>
    ${actionPanelHtml}
  `;

  const btnStart = container.querySelector('#btnHorseStart');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      sound.click();
      sendAction('startRace', {});
    });
  }

  const btnSprint = container.querySelector('#btnHorseSprint');
  if (btnSprint && myRacer && horse.phase === 'racing') {
    const triggerTap = () => {
      if (btnSprint.disabled) return;
      sound.tick();
      sendAction('tap', { playerId: myRacer.id });
    };
    btnSprint.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      triggerTap();
    });
    animMemory.horseKeyHandler = (e) => {
      if (e.code === 'Space' && !e.repeat && document.activeElement?.tagName !== 'INPUT') {
        e.preventDefault();
        triggerTap();
      }
    };
    window.addEventListener('keydown', animMemory.horseKeyHandler);
  }
}

/* ============================================================
 * 7. 炸彈傳遞（Bomb Pass）
 * ============================================================ */
function renderBomb(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 8. 鱷魚拔牙（Crocodile Teeth）
 * ============================================================ */
function renderCrocodile(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 9. 刮刮樂（Scratch Card）
 * ============================================================ */
function renderScratch(container, roomState, gs, meId, sendAction) {
  const { scratch } = gs;
  const isHost = meId === roomState.hostId;

  const cardViews = scratch.cards.map((c) => {
      const canScratch = !c.scratched && gs.status !== 'finished' && (canControl(roomState, meId, c.playerId) || isHost);
      const underText = !c.scratched
        ? '？？？'
        : c.outcome === 'loser'
          ? '💸 買單！'
          : '🎉 免單';
      const underCls = !c.scratched ? '' : c.outcome === 'loser' ? 'loser' : 'safe';

      const sig = `${c.scratched ? c.outcome : 'hidden'}_${canScratch ? 1 : 0}`;
      const html = `
        <div class="scratch-card" data-card="${c.playerId}" data-sig="${sig}" style="border-top: 4px solid ${c.playerColor};">
          <strong style="color:${c.playerColor};">${escapeHtml(c.playerName)}</strong>
          <div class="scratch-box">
            <div class="scratch-under ${underCls}">${underText}</div>
            ${!c.scratched ? `<canvas class="scratch-canvas" data-pid="${c.playerId}" data-can="${canScratch ? '1' : '0'}" width="240" height="120"></canvas>` : ''}
          </div>
          ${
            !c.scratched && canScratch
              ? `<button class="btn btn-xs btn-outline btn-quick-scratch" data-pid="${c.playerId}">✨ 直接刮開</button>`
              : `<span class="muted tiny">${c.scratched ? '已揭曉' : '等待本人刮開'}</span>`
          }
        </div>
      `;
      return { pid: c.playerId, sig, html };
    });

  // 同一局只替換有變動的卡片，別人刮開時不會蓋回你刮到一半的銀漆
  const root = container.querySelector('#scratchRoot');
  if (root && root.dataset.round === gs.roundId && gs.status !== 'finished') {
    for (const view of cardViews) {
      const el = root.querySelector(`[data-card="${view.pid}"]`);
      if (!el || el.dataset.sig === view.sig) continue;
      el.insertAdjacentHTML('afterend', view.html);
      const fresh = el.nextElementSibling;
      el.remove();
      bindScratchCard(fresh, sendAction);
    }
    return;
  }

  container.innerHTML = `
    <div class="turn-banner">
      <span>🎫 每人一張刮刮卡，滑動刮開銀漆出現「買單」者中獎！</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnScratchAll" class="btn btn-sm btn-gold">✨ 全部刮開</button>` : ''}
    </div>
    <div id="scratchRoot" class="scratch-grid" data-round="${gs.roundId}">${cardViews.map((v) => v.html).join('')}</div>
  `;

  const btnAll = container.querySelector('#btnScratchAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('scratchRevealAll', {});
    });
  }

  container.querySelectorAll('.scratch-card').forEach((el) => bindScratchCard(el, sendAction));
}

function bindScratchCard(cardEl, sendAction) {
  cardEl.querySelectorAll('.btn-quick-scratch').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('scratchReveal', { playerId: btn.dataset.pid });
    });
  });

  cardEl.querySelectorAll('.scratch-canvas').forEach((canvas) => {
    const ctx = canvas.getContext('2d');
    const canScratch = canvas.dataset.can === '1';
    const pid = canvas.dataset.pid;

    const grad = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
    grad.addColorStop(0, '#cbd5e1');
    grad.addColorStop(0.5, '#94a3b8');
    grad.addColorStop(1, '#cbd5e1');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#334155';
    ctx.font = 'bold 18px "Noto Sans TC", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(canScratch ? '👆 滑動刮開銀漆' : '🔒 等待本人刮開', canvas.width / 2, canvas.height / 2 + 6);

    if (!canScratch) return;

    let drawing = false;
    let strokes = 0;
    let triggered = false;

    const scratchAt = (e) => {
      if (!drawing || triggered) return;
      const rect = canvas.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const x = ((clientX - rect.left) / rect.width) * canvas.width;
      const y = ((clientY - rect.top) / rect.height) * canvas.height;

      ctx.globalCompositeOperation = 'destination-out';
      ctx.beginPath();
      ctx.arc(x, y, 22, 0, Math.PI * 2);
      ctx.fill();

      strokes++;
      if (strokes >= 14) {
        triggered = true;
        sound.click();
        sendAction('scratchReveal', { playerId: pid });
      }
    };

    canvas.addEventListener('pointerdown', (e) => {
      drawing = true;
      canvas.setPointerCapture(e.pointerId);
      scratchAt(e);
    });
    canvas.addEventListener('pointermove', scratchAt);
    canvas.addEventListener('pointerup', () => { drawing = false; });
    canvas.addEventListener('pointercancel', () => { drawing = false; });
  });
}

/* ============================================================
 * 10. 手動急煞拉霸機（Stop-the-Reels Interactive Slot）
 * ============================================================ */
function renderSlot(container, roomState, gs, meId, sendAction) {
  const { slot } = gs;
  const isHost = meId === roomState.hostId;
  const activeIdx = slot.activeReelIndex;
  const currentStopperId = slot.stoppers[activeIdx];
  const currentStopper = getPlayer(roomState, currentStopperId);
  const myTurnToStop =
    slot.phase === 'spinning' &&
    activeIdx <= 2 &&
    (canControl(roomState, meId, currentStopperId) || isHost);

  const renderReelContent = (sym) => {
    if (!sym) return `<div class="slot-reel-card empty">❓</div>`;
    return `<div class="slot-reel-card" style="background:${sym.color};">${escapeHtml(sym.name)}</div>`;
  };

  const stopperLabels = slot.stoppers
    .map((pid, idx) => {
      const p = getPlayer(roomState, pid);
      const done = Boolean(slot.reels[idx]);
      const active = slot.phase === 'spinning' && idx === activeIdx;
      return `<span class="mini-badge" style="${active ? 'background:#f2b51d;color:#2b1d00;border-color:#b45309;' : ''}">
        第${idx + 1}軸：${escapeHtml(p?.name || '?')} ${done ? '✅' : active ? '👈' : ''}
      </span>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurnToStop ? 'my-turn' : ''}">
      <span>🎰 ${escapeHtml(slot.lastLog)}</span>
    </div>
    <div class="slot-machine">
      <div class="slot-top-marquee">★ 手動急煞拉霸機 ★</div>
      <div class="slot-window">
        <div class="slot-reel ${slot.reels[0] ? 'locked' : ''}" id="slotReel0">${renderReelContent(slot.reels[0])}</div>
        <div class="slot-reel ${slot.reels[1] ? 'locked' : ''}" id="slotReel1">${renderReelContent(slot.reels[1])}</div>
        <div class="slot-reel ${slot.reels[2] ? 'locked' : ''}" id="slotReel2">${renderReelContent(slot.reels[2])}</div>
      </div>
      <div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center;">${stopperLabels}</div>
      ${
        slot.phase === 'ready'
          ? `<button id="btnSlotPull" class="btn btn-gold btn-lg" style="max-width:260px;">🕹️ 拉下拉桿啟動滾輪！</button>`
          : slot.phase === 'spinning'
            ? `<button id="btnSlotStop" class="btn-horse-sprint" style="max-width:280px;" ${myTurnToStop ? '' : 'disabled'}>
                ${myTurnToStop ? `🛑 急煞第 ${activeIdx + 1} 軸！！` : `⏳ 等待 ${escapeHtml(currentStopper?.name)} 急煞第 ${activeIdx + 1} 軸…`}
              </button>`
            : `<strong style="color:#fef08a;">🎉 三軸已全數急煞完成！</strong>`
      }
    </div>
  `;

  const btnPull = container.querySelector('#btnSlotPull');
  if (btnPull) {
    btnPull.addEventListener('click', () => {
      sound.click();
      sendAction('spin', {});
    });
  }

  const btnStop = container.querySelector('#btnSlotStop');
  if (btnStop) {
    btnStop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btnStop.disabled) return;
      sound.safe();
      sendAction('stopReel', {});
    });
  }

  // 所有尚未煞停的滾輪維持高速滾動視覺
  if (animMemory.slotRaf) {
    cancelAnimationFrame(animMemory.slotRaf);
    animMemory.slotRaf = null;
  }

  if (slot.phase === 'spinning') {
    const symbols = slot.symbols || [];
    let lastTick = 0;
    const spinLoop = (now) => {
      if (now - lastTick >= 70 && symbols.length > 0) {
        lastTick = now;
        for (let i = 0; i < 3; i++) {
          if (slot.reels[i]) continue;
          const el = container.querySelector(`#slotReel${i}`);
          if (!el) return;
          const sym = symbols[Math.floor(Math.random() * symbols.length)];
          el.innerHTML = renderReelContent(sym);
        }
      }
      animMemory.slotRaf = requestAnimationFrame(spinLoop);
    };
    animMemory.slotRaf = requestAnimationFrame(spinLoop);
  }
}

/* ============================================================
 * 11. 俄羅斯輪盤（Russian Roulette）
 * ============================================================ */
function renderRoulette(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 12. 充氣爆氣球（Balloon Pump）
 * ============================================================ */
function renderBalloon(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 13. 盲測讀秒挑戰（Stop the Clock）
 * ============================================================ */
function renderStopwatch(container, roomState, gs, meId, sendAction) {
  const { stopwatch } = gs;
  const isHost = meId === roomState.hostId;
  const myPart = stopwatch.participants.find((p) => p.id === meId);
  const myRec = myPart ? stopwatch.records[meId] : null;
  const myHideAt = stopwatch.hideAtMap[meId] ?? 2.5;

  const targetBtns =
    isHost && stopwatch.phase === 'ready'
      ? `<div class="pill-group" style="justify-content:center;margin-top:8px;">
          ${[5.0, 6.66, 7.77, 8.88, 10.0]
            .map(
              (v) =>
                `<button class="pill-btn ${stopwatch.targetSec === v ? 'active' : ''}" data-swtarget="${v}">${v.toFixed(2)} 秒</button>`
            )
            .join('')}
        </div>`
      : '';

  const boardHtml = stopwatch.participants
    .map((p) => {
      const rec = stopwatch.records[p.id];
      let statusHtml = '<span class="muted">計時中…</span>';
      if (stopwatch.phase === 'ready') {
        statusHtml = `<span class="muted tiny">將於 ${(stopwatch.hideAtMap[p.id] ?? 2.5).toFixed(1)}s 遮蔽</span>`;
      } else if (rec && gs.status !== 'finished') {
        statusHtml = '<span style="color:#059669;font-weight:800;">✅ 已鎖定停錶</span>';
      } else if (rec && gs.status === 'finished') {
        statusHtml = `<strong>${rec.elapsedSec.toFixed(2)}s</strong> <small class="muted">(誤差 ${rec.diffSec.toFixed(2)}s)</small>`;
      }
      return `
        <div class="sw-player-chip" style="border-left:4px solid ${p.color};">
          <strong style="color:${p.color};">${escapeHtml(p.name)}</strong>
          <span>${statusHtml}</span>
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>⏱️ 目標 <strong>${stopwatch.targetSec.toFixed(2)} 秒</strong>！數字遮蔽後靠默數停錶，誤差最遠者買單！</span>
      ${isHost && stopwatch.phase === 'running' ? `<button id="btnSwForce" class="btn btn-xs btn-outline">強制揭曉</button>` : ''}
    </div>
    <div class="sw-hero">
      <div class="muted small">目標秒數：${stopwatch.targetSec.toFixed(2)} 秒${myPart ? `（你的數字將在 ${myHideAt.toFixed(2)} 秒時隱藏）` : ''}</div>
      <div id="swDisplay" class="sw-clock">${stopwatch.phase === 'ready' ? '0.00' : stopwatch.phase === 'finished' ? '已揭曉' : '0.00'}</div>
      ${targetBtns}
      <div style="margin-top:14px;">
        ${
          stopwatch.phase === 'ready'
            ? `<button id="btnSwStart" class="btn btn-primary btn-lg" style="max-width:260px;" ${isHost ? '' : 'disabled'}>
                ${isHost ? '▶️ 開始計時！' : '⏳ 等待房主開始計時…'}
              </button>`
            : stopwatch.phase === 'running' && myPart
              ? `<button id="btnSwStop" class="btn-horse-sprint" style="max-width:280px;" ${myRec ? 'disabled' : ''}>
                  ${myRec ? '✅ 已鎖定！等待其他人…' : '⏹️ 按這裡停錶！'}
                </button>`
              : ''
        }
      </div>
    </div>
    <div class="sw-board">${boardHtml}</div>
  `;

  container.querySelectorAll('[data-swtarget]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('setTarget', { targetSec: Number(btn.dataset.swtarget) });
    });
  });

  const btnStart = container.querySelector('#btnSwStart');
  if (btnStart) {
    btnStart.addEventListener('click', () => {
      sound.click();
      sendAction('startClock', {});
    });
  }

  const btnStop = container.querySelector('#btnSwStop');
  if (btnStop && myPart) {
    btnStop.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      if (btnStop.disabled) return;
      sound.safe();
      sendAction('stop', { playerId: myPart.id });
    });
  }

  const btnForce = container.querySelector('#btnSwForce');
  if (btnForce) {
    btnForce.addEventListener('click', () => {
      sound.click();
      sendAction('forceReveal', {});
    });
  }

  // 啟動本機 60fps 跑錶顯示（超過個人 hideAtSec 立刻遮蔽為 ??.??）
  if (stopwatch.phase === 'running' && stopwatch.startedAt) {
    if (animMemory.stopwatchRaf) cancelAnimationFrame(animMemory.stopwatchRaf);
    const displayEl = container.querySelector('#swDisplay');
    const tickClock = () => {
      if (!displayEl || !document.body.contains(displayEl)) return;
      const elapsed = Math.max(0, (serverNow() - stopwatch.startedAt) / 1000);
      if (myRec) {
        displayEl.textContent = '🔒 已停錶';
        return;
      }
      if (elapsed >= myHideAt) {
        displayEl.textContent = '??.?? 🙈';
      } else {
        displayEl.textContent = `${elapsed.toFixed(2)} s`;
      }
      animMemory.stopwatchRaf = requestAnimationFrame(tickClock);
    };
    animMemory.stopwatchRaf = requestAnimationFrame(tickClock);
  }
}

/* ============================================================
 * 14. 海盜桶插劍（Pop-Up Pirate）
 * ============================================================ */
function renderPirate(container, roomState, gs, meId, sendAction) {
  const { pirate } = gs;
  const currentPid = pirate.turnOrder[pirate.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const slotsHtml = pirate.slots
    .map((s) => {
      const style = s.stabbed ? `background:${s.color};border-color:#fff;color:#fff;` : '';
      const disabled = s.stabbed || gs.status === 'finished' || !myTurn;
      return `
        <button class="pirate-slot ${s.stabbed ? 'stabbed' : ''} ${s.triggered ? 'triggered' : ''}" data-sidx="${s.index}" style="${style}" ${disabled ? 'disabled' : ''}>
          ${s.triggered ? '💥' : s.stabbed ? '🗡️' : s.index + 1}
        </button>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🏴‍☠️ ${gs.status === 'finished' ? '海盜一飛沖天啦！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 選洞插劍${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(pirate.lastLog)}</span>
    </div>
    <div class="pirate-stage">
      <div class="pirate-head ${pirate.popped ? 'popped' : ''}">
        ${pirate.popped ? '🚀🏴‍☠️' : '🏴‍☠️'}
      </div>
      <div class="pirate-barrel">
        <div class="pirate-hoop"></div>
        <div class="pirate-slots-grid">${slotsHtml}</div>
        <div class="pirate-hoop"></div>
      </div>
    </div>
  `;

  container.querySelectorAll('.pirate-slot').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('stab', { slotIndex: Number(btn.dataset.sidx) });
    });
  });
}

/* ============================================================
 * 15. 閃電搶答（Reflex Test）
 * ============================================================ */
function renderReflex(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 16. 猜拳淘汰賽（Rock-Paper-Scissors）
 * ============================================================ */
function renderRps(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 17. 踩地雷棋盤（Minesweeper 4×4）
 * ============================================================ */
function renderMinesweeper(container, roomState, gs, meId, sendAction) {
  const { minesweeper } = gs;
  const currentPid = minesweeper.turnOrder[minesweeper.turnIndex];
  const currentPlayer = getPlayer(roomState, currentPid);
  const myTurn = gs.status !== 'finished' && canControl(roomState, meId, currentPid);

  const cellsHtml = minesweeper.cells
    .map((c) => {
      const cls = ['mine-cell', c.opened ? 'opened' : '', c.isMine ? 'mine' : ''].join(' ');
      const label = !c.opened ? '❓' : c.isMine ? '💥' : `${c.hintNum}`;
      const disabled = c.opened || gs.status === 'finished' || !myTurn;
      return `<button class="${cls}" data-midx="${c.index}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner ${myTurn ? 'my-turn' : ''}">
      <span>🚩 ${gs.status === 'finished' ? '地雷引爆！' : `輪到 <strong style="color:${currentPlayer?.color}">${escapeHtml(currentPlayer?.name)}</strong> 點選一格掃雷${myTurn ? '（輪到你啦！）' : ''}`}</span>
      <span class="muted small">${escapeHtml(minesweeper.lastLog)}</span>
    </div>
    <div class="mine-grid">${cellsHtml}</div>
  `;

  container.querySelectorAll('.mine-cell').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('openCell', { cellIndex: Number(btn.dataset.midx) });
    });
  });
}

/* ============================================================
 * 18. 撲克比大小（High Card）
 * ============================================================ */
function renderHighcard(container, roomState, gs, meId, sendAction) {
  const { highcard } = gs;
  const isHost = meId === roomState.hostId;

  const cardsHtml = highcard.activeIds
    .map((pid) => {
      const p = getPlayer(roomState, pid);
      const card = highcard.draws[pid];
      const canDraw = !card && gs.status !== 'finished' && canControl(roomState, meId, pid);
      return `
        <div class="dice-card" style="border-top:4px solid ${p?.color};">
          <strong style="color:${p?.color};">${escapeHtml(p?.name)}</strong>
          ${
            card
              ? `<div class="poker-face ${card.isRed ? 'red' : ''}">
                  <span>${card.suit}</span><strong>${card.label}</strong>
                </div>`
              : `<div class="poker-back">🃏</div>
                <button class="btn btn-sm btn-primary btn-draw-one" data-pid="${pid}" ${canDraw ? '' : 'disabled'}>♠️ 抽一張牌</button>`
          }
        </div>
      `;
    })
    .join('');

  container.innerHTML = `
    <div class="turn-banner">
      <span>♠️ ${escapeHtml(highcard.log)}</span>
      ${isHost && gs.status !== 'finished' ? `<button id="btnPokerAll" class="btn btn-sm btn-gold">🃏 全部一起抽</button>` : ''}
    </div>
    <div class="dice-grid">${cardsHtml}</div>
  `;

  container.querySelectorAll('.btn-draw-one').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      sendAction('drawOne', { playerId: btn.dataset.pid });
    });
  });

  const btnAll = container.querySelector('#btnPokerAll');
  if (btnAll) {
    btnAll.addEventListener('click', () => {
      sound.click();
      sendAction('drawAll', {});
    });
  }
}

/* ============================================================
 * 19. 少數決心理戰（Minority Game）
 * ============================================================ */
function renderMinority(container, roomState, gs, meId, sendAction) {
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

/* ============================================================
 * 20. 毒藥試飲挑戰（Poison Potion）
 * ============================================================ */
function renderPotion(container, roomState, gs, meId, sendAction) {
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
