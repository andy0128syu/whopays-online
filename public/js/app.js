import { sound } from './sound.js';
import { renderGameStage, resetAnimations } from './games-ui.js';

const socket = io();

const STORAGE_KEY = 'whopays_online_session_v1';

let myPlayerId = null;
let myToken = null;
let roomState = null;
let lastShownModalKey = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function showToast(text, isError = false) {
  const wrap = document.getElementById('toastContainer');
  const el = document.createElement('div');
  el.className = `toast ${isError ? 'error' : ''}`;
  el.textContent = text;
  wrap.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function spawnEmoteBubble({ playerName, playerColor, emoji, text }) {
  const layer = document.getElementById('emoteLayer');
  const el = document.createElement('div');
  el.className = 'emote-bubble';
  el.style.left = `${10 + Math.random() * 68}%`;
  el.style.borderColor = playerColor || '#f2b51d';
  el.innerHTML = `${escapeHtml(emoji)} <span style="color:${escapeHtml(playerColor)}">${escapeHtml(playerName)}</span>：${escapeHtml(text)}`;
  layer.appendChild(el);
  setTimeout(() => el.remove(), 3300);
}

function saveSession(code, playerId, token, name) {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ code, playerId, token, name, savedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

function sendGameAction(action, payload = {}) {
  socket.emit('game:action', { action, payload }, (res) => {
    if (res && !res.ok && res.error) {
      showToast(res.error, true);
    }
  });
}

function formatMultiplier(m) {
  if (m === 0) return '🎂 壽星';
  return `${m}×`;
}

/* ==================== 畫面渲染 ==================== */
function renderAll() {
  const lobbyView = document.getElementById('lobbyView');
  const roomView = document.getElementById('roomView');
  const btnQrModal = document.getElementById('btnQrModal');
  const btnLeaveRoom = document.getElementById('btnLeaveRoom');

  if (!roomState) {
    lobbyView.classList.remove('hidden');
    roomView.classList.add('hidden');
    btnQrModal.classList.add('hidden');
    btnLeaveRoom.classList.add('hidden');
    return;
  }

  lobbyView.classList.add('hidden');
  roomView.classList.remove('hidden');
  btnQrModal.classList.remove('hidden');
  btnLeaveRoom.classList.remove('hidden');

  const isHost = myPlayerId === roomState.hostId;
  const me = roomState.players.find((p) => p.id === myPlayerId);

  document.querySelectorAll('.host-only').forEach((el) => {
    el.classList.toggle('hidden', !isHost);
  });

  document.getElementById('roomCodeDisplay').textContent = roomState.code;
  document.getElementById('meBadge').innerHTML = me
    ? `<span class="color-dot" style="background:${me.color}"></span> ${escapeHtml(me.name)} ${isHost ? '👑 房主' : '🎮 玩家'}`
    : '';

  // 舞台頂部標題與按鈕
  const gs = roomState.gameState;
  const stageTitle = document.getElementById('stageTitle');
  const stageBadges = document.getElementById('stageBadges');
  const btnStartRound = document.getElementById('btnStartRound');
  const btnResetMatch = document.getElementById('btnResetMatch');

  if (gs) {
    stageTitle.textContent = `第 ${gs.roundNumber} 局｜${gs.gameIcon} ${gs.gameName}`;
    stageBadges.innerHTML = `<span class="mini-badge">👥 線上同步進行中</span>`;
    btnStartRound.textContent =
      gs.status === 'finished'
        ? gs.result?.matchFinished
          ? '🚀 再來一場'
          : '➡️ 進入下一局'
        : '🔄 重新出題';
    btnStartRound.classList.toggle('hidden', !isHost);
    btnResetMatch.classList.toggle(
      'hidden',
      !isHost || roomState.matchConfig.winMode === 'single'
    );
  } else {
    const selectedMeta = roomState.gameList.find(
      (g) => g.id === roomState.matchConfig.selectedGame
    );
    stageTitle.textContent = selectedMeta
      ? `準備開始：${selectedMeta.icon} ${selectedMeta.name}`
      : '選擇一種玩法開戰！';
    stageBadges.innerHTML = `<span class="mini-badge">⏳ 等待房主開始本局</span>`;
    btnStartRound.textContent = '🚀 開始本局';
    btnStartRound.classList.toggle('hidden', !isHost);
    btnResetMatch.classList.add('hidden');
  }

  // 多局進度條
  const progressEl = document.getElementById('matchProgressBar');
  if (roomState.matchConfig.winMode !== 'single' && roomState.matchState.roundNumber > 0) {
    const target = roomState.matchState.targetHits;
    const chips = roomState.players
      .filter((p) => p.multiplier > 0)
      .map((p) => {
        const hits = roomState.matchState.hits[p.id] || 0;
        const dots = '●'.repeat(Math.min(hits, target)) + '○'.repeat(Math.max(0, target - hits));
        return `<span class="progress-chip"><span class="color-dot" style="background:${p.color}"></span>${escapeHtml(p.name)} <strong>${dots}</strong></span>`;
      })
      .join('');
    progressEl.innerHTML = `<span class="mini-badge">先中 ${target} 次買單</span> ${chips}`;
    progressEl.classList.remove('hidden');
  } else {
    progressEl.classList.add('hidden');
  }

  // 渲染 9 種遊戲舞台
  renderGameStage(document.getElementById('gameStage'), roomState, myPlayerId, sendGameAction);

  // 渲染玩法分頁
  const tabsEl = document.getElementById('gameTabs');
  tabsEl.innerHTML = roomState.gameList
    .map(
      (g) => `
      <button class="game-tab-btn ${roomState.matchConfig.selectedGame === g.id ? 'active' : ''}" data-game="${g.id}" ${isHost ? '' : 'disabled'}>
        <span class="tab-icon">${g.icon}</span>
        <span>${escapeHtml(g.name)}</span>
      </button>`
    )
    .join('');

  tabsEl.querySelectorAll('.game-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!isHost) return;
      sound.click();
      socket.emit('room:updateConfig', {
        matchConfig: { selectedGame: btn.dataset.game }
      });
    });
  });

  // 勝負條件 / 切換模式按鈕狀態
  document.querySelectorAll('#winModeGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.win === roomState.matchConfig.winMode);
    btn.disabled = !isHost;
  });
  document.querySelectorAll('#switchModeGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.switch === roomState.matchConfig.gameSwitchMode);
    btn.disabled = !isHost;
  });

  // 玩家、餐費與倍率列表（直接顯示真實餐費、倍率與單局中獎百分比）
  document.getElementById('playerCountTag').textContent = `${roomState.players.length} / 10 人`;
  const totalMealTag = document.getElementById('totalMealTag');
  if (totalMealTag) {
    if (roomState.totalMealCost > 0) {
      totalMealTag.textContent = `總餐費 $${roomState.totalMealCost.toLocaleString()}`;
      totalMealTag.classList.remove('hidden');
    } else {
      totalMealTag.classList.add('hidden');
    }
  }

  // 若使用者正在輸入餐費，避免重繪整個列表打斷輸入游標
  const isEditingMeal =
    document.activeElement &&
    document.activeElement.classList &&
    document.activeElement.classList.contains('meal-cost-input');

  const playerListEl = document.getElementById('playerList');
  if (!isEditingMeal) {
    playerListEl.innerHTML = roomState.players
      .map((p) => {
        const probText = `${p.displayedProb}%`;
        const canEditMeal = isHost || p.id === myPlayerId;
        const mealPlaceholder =
          roomState.hasAnyMealCost && p.multiplier > 0 && !p.mealCost ? '均價' : '餐費';
        const statusHtml = p.isLocalProxy
          ? '<span class="status-tag">代打</span>'
          : p.connected
            ? '<span class="status-tag online">● 在線</span>'
            : '<span class="status-tag">離線</span>';
        return `
          <div class="player-row">
            <div class="player-info">
              <span class="color-dot" style="background:${p.color}"></span>
              <span class="player-name">${escapeHtml(p.name)}</span>
              ${p.isHost ? '<span class="status-tag host">👑 房主</span>' : ''}
              ${p.id === myPlayerId ? '<span class="status-tag">我</span>' : ''}
              ${statusHtml}
            </div>
            <div class="player-controls">
              <div class="meal-input-wrap" title="輸入個人餐費，影響中獎機率">
                <span>$</span>
                <input
                  type="number"
                  class="meal-cost-input"
                  data-cpid="${p.id}"
                  min="0"
                  max="999999"
                  step="10"
                  placeholder="${mealPlaceholder}"
                  value="${p.mealCost > 0 ? p.mealCost : ''}"
                  ${canEditMeal ? '' : 'disabled'}
                />
              </div>
              ${
                isHost
                  ? `<button class="mult-btn" data-mpid="${p.id}" data-delta="-1" ${p.multiplier === 0 ? 'disabled' : ''}>−</button>`
                  : ''
              }
              <span class="mult-label">${formatMultiplier(p.multiplier)}</span>
              ${
                isHost
                  ? `<button class="mult-btn" data-mpid="${p.id}" data-delta="1" ${p.multiplier === 5 ? 'disabled' : ''}>+</button>`
                  : ''
              }
              <span class="prob-label" title="單局中獎機率">${probText}</span>
              ${
                isHost && roomState.players.length > 1 && p.id !== myPlayerId
                  ? `<button class="remove-btn" data-rpid="${p.id}" title="移除玩家">×</button>`
                  : ''
              }
            </div>
          </div>
        `;
      })
      .join('');

    playerListEl.querySelectorAll('.meal-cost-input').forEach((input) => {
      const commitMeal = () => {
        const val = input.value === '' ? 0 : Math.max(0, Math.floor(Number(input.value) || 0));
        socket.emit('room:updateMealCost', { playerId: input.dataset.cpid, mealCost: val });
      };
      input.addEventListener('change', commitMeal);
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          input.blur();
        }
      });
    });

    playerListEl.querySelectorAll('.mult-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        sound.click();
        socket.emit('room:updateMultiplier', {
          playerId: btn.dataset.mpid,
          delta: Number(btn.dataset.delta)
        });
      });
    });

    playerListEl.querySelectorAll('.remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        socket.emit('room:removePlayer', { playerId: btn.dataset.rpid });
      });
    });
  }

  // 統計長條圖
  const statsEl = document.getElementById('statsChart');
  const counts = Object.entries(roomState.totalPayCounts || {})
    .map(([pid, count]) => ({
      player: roomState.players.find((p) => p.id === pid),
      pid,
      count
    }))
    .filter((x) => x.count > 0)
    .sort((a, b) => b.count - a.count);

  if (counts.length === 0) {
    statsEl.innerHTML = `<p class="muted small">尚無買單紀錄，快開始第一局吧！</p>`;
  } else {
    const maxCount = Math.max(...counts.map((c) => c.count), 1);
    statsEl.innerHTML = counts
      .map(
        (c) => `
        <div class="stat-row">
          <span>${escapeHtml(c.player?.name || '已離開')}</span>
          <div class="stat-bar-bg">
            <div class="stat-bar-fill" style="width:${Math.round((c.count / maxCount) * 100)}%;background:${c.player?.color || '#d7362a'}"></div>
          </div>
          <span>${c.count}</span>
        </div>`
      )
      .join('');
  }

  // 最近紀錄
  const historyEl = document.getElementById('historyList');
  if (!roomState.history || roomState.history.length === 0) {
    historyEl.innerHTML = `<p class="muted small">尚無對戰紀錄。</p>`;
  } else {
    historyEl.innerHTML = roomState.history
      .map(
        (h) => `
          <div class="history-item">
            <div><strong>${escapeHtml(h.payer?.name || '')} 買單</strong></div>
            <div class="history-meta">${escapeHtml(h.gameName)}｜${escapeHtml(h.timestamp)}</div>
          </div>`
      )
      .join('');
  }

  // 結算自動彈窗
  if (gs && gs.status === 'finished' && gs.result) {
    const modalKey = `${roomState.code}_${gs.roundNumber}_${gs.roundId}`;
    if (lastShownModalKey !== modalKey) {
      lastShownModalKey = modalKey;
      sound.revealLoser();
      openResultModal(gs);
    }
  }
}

function openResultModal(gs) {
  const modal = document.getElementById('resultModal');
  const headerTag = document.getElementById('modalHeaderTag');
  const body = document.getElementById('modalBody');
  const btnNext = document.getElementById('btnModalNext');

  const r = gs.result;
  headerTag.textContent = `第 ${gs.roundNumber} 局｜${gs.gameIcon} ${gs.gameName}`;

  const remaining = Math.max(0, r.targetHits - r.hits);
  const subStatus = r.matchFinished
    ? '💸 買單！'
    : `🎯 中獎 ${r.hits} 次，再 ${remaining} 次就買單！`;

  body.innerHTML = `
    <div class="modal-loser-name">${escapeHtml(r.payer.name)}</div>
    <div style="font-weight:800;font-size:1.08rem;margin-bottom:8px;">${subStatus}</div>
    <p class="muted small" style="margin:6px 0;">${escapeHtml(r.reason)}</p>
  `;

  btnNext.textContent = r.matchFinished ? '🚀 再來一場' : '➡️ 進入下一局';
  modal.classList.remove('hidden');
}

/* ==================== 事件綁定 ==================== */
document.getElementById('createRoomForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const hostName = document.getElementById('hostNameInput').value.trim();
  if (!hostName) return;
  sound.click();
  socket.emit('room:create', { hostName }, (res) => {
    if (!res?.ok) return showToast(res?.error || '建房失敗', true);
    myPlayerId = res.playerId;
    myToken = res.token;
    roomState = res.state;
    saveSession(res.roomCode, myPlayerId, myToken, hostName);
    window.history.replaceState({}, '', `?room=${res.roomCode}`);
    renderAll();
    showToast(`🎉 房間 ${res.roomCode} 建立成功！快點右上角邀請朋友吧！`);
  });
});

document.getElementById('joinRoomForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const code = document.getElementById('joinCodeInput').value.trim().toUpperCase();
  const name = document.getElementById('joinNameInput').value.trim();
  if (!code || !name) return;
  sound.click();
  socket.emit('room:join', { code, name }, (res) => {
    if (!res?.ok) return showToast(res?.error || '加入失敗', true);
    myPlayerId = res.playerId;
    myToken = res.token;
    roomState = res.state;
    saveSession(res.roomCode, myPlayerId, myToken, name);
    window.history.replaceState({}, '', `?room=${res.roomCode}`);
    renderAll();
  });
});

document.getElementById('btnSoundToggle').addEventListener('click', (e) => {
  sound.enabled = !sound.enabled;
  e.target.textContent = sound.enabled ? '🔊 音效開' : '🔇 靜音';
  if (sound.enabled) sound.click();
});

document.getElementById('btnLeaveRoom').addEventListener('click', () => {
  clearSession();
  resetAnimations();
  roomState = null;
  myPlayerId = null;
  myToken = null;
  window.history.replaceState({}, '', '/');
  socket.disconnect();
  socket.connect();
  renderAll();
});

document.getElementById('btnStartRound').addEventListener('click', () => {
  sound.click();
  socket.emit('game:start', {}, (res) => {
    if (res && !res.ok) showToast(res.error, true);
  });
});

document.getElementById('btnResetMatch').addEventListener('click', () => {
  sound.click();
  socket.emit('room:resetMatch', {});
});

document.getElementById('btnRandomGame').addEventListener('click', () => {
  if (!roomState) return;
  sound.click();
  const list = roomState.gameList;
  const pick = list[Math.floor(Math.random() * list.length)];
  socket.emit('room:updateConfig', { matchConfig: { selectedGame: pick.id } });
  showToast(`🎲 隨機選中：${pick.icon} ${pick.name}`);
});

document.querySelectorAll('#winModeGroup .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.click();
    socket.emit('room:updateConfig', { matchConfig: { winMode: btn.dataset.win } });
  });
});

document.querySelectorAll('#switchModeGroup .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.click();
    socket.emit('room:updateConfig', { matchConfig: { gameSwitchMode: btn.dataset.switch } });
  });
});

document.getElementById('addProxyForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const input = document.getElementById('proxyNameInput');
  const names = input.value.trim();
  if (!names) return;
  socket.emit('room:addProxies', { names }, (res) => {
    if (res && !res.ok) return showToast(res.error, true);
    input.value = '';
    sound.click();
  });
});

document.getElementById('btnSampleFriends').addEventListener('click', () => {
  sound.click();
  socket.emit('room:addProxies', { names: '阿華,佳佳,志豪,雅婷' }, (res) => {
    if (res && !res.ok) showToast(res.error, true);
  });
});

document.getElementById('btnResetMealCosts').addEventListener('click', () => {
  sound.click();
  socket.emit('room:resetMealCosts', {});
});

document.getElementById('btnResetMultipliers').addEventListener('click', () => {
  sound.click();
  socket.emit('room:resetMultipliers', {});
});

document.getElementById('btnShufflePlayers').addEventListener('click', () => {
  sound.click();
  socket.emit('room:shufflePlayers', {});
});

document.getElementById('btnClearHistory').addEventListener('click', () => {
  sound.click();
  socket.emit('room:clearHistory', {});
});

document.querySelectorAll('.emote-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.click();
    socket.emit('party:emote', { emoji: btn.dataset.emoji, text: btn.dataset.text });
  });
});

document.getElementById('btnModalClose').addEventListener('click', () => {
  document.getElementById('resultModal').classList.add('hidden');
});

document.getElementById('btnModalNext').addEventListener('click', () => {
  document.getElementById('resultModal').classList.add('hidden');
  sound.click();
  socket.emit('game:start', {}, (res) => {
    if (res && !res.ok) showToast(res.error, true);
  });
});

async function getShareUrl() {
  if (!roomState) return window.location.href;
  const origin = window.location.origin;
  if (origin.includes('localhost') || origin.includes('127.0.0.1')) {
    try {
      const info = await fetch('/api/server-info').then((r) => r.json());
      if (info.lanUrl && !info.lanUrl.includes('localhost')) {
        return { url: `${info.lanUrl}/?room=${roomState.code}`, isLan: true };
      }
    } catch {
      // fallback
    }
  }
  return { url: `${origin}/?room=${roomState.code}`, isLan: false };
}

document.getElementById('btnCopyInvite').addEventListener('click', async () => {
  const { url } = await getShareUrl();
  try {
    await navigator.clipboard.writeText(url);
    showToast(`📋 已複製邀請連結！(${roomState.code})`);
  } catch {
    showToast(`請手動複製房號：${roomState.code}`);
  }
});

document.getElementById('btnQrModal').addEventListener('click', async () => {
  if (!roomState) return;
  const { url, isLan } = await getShareUrl();
  document.getElementById('qrRoomCode').textContent = roomState.code;
  document.getElementById('qrUrlInput').value = url;
  document.getElementById('qrLanTip').textContent = isLan
    ? '💡 已自動切換為同 Wi-Fi 區網網址，聚餐現場手機連同一個 Wi-Fi 即可直接掃描加入！'
    : '💡 分享此連結或 QR Code，任何地點的朋友皆可連線同樂！';
  try {
    const data = await fetch(`/api/qr?url=${encodeURIComponent(url)}`).then((r) => r.json());
    document.getElementById('qrImage').src = data.dataUrl;
  } catch {
    showToast('無法產生 QR Code', true);
  }
  document.getElementById('qrModal').classList.remove('hidden');
});

document.getElementById('btnQrCopy').addEventListener('click', async () => {
  const val = document.getElementById('qrUrlInput').value;
  try {
    await navigator.clipboard.writeText(val);
    showToast('📋 已複製邀請網址！');
  } catch {
    showToast('請手動複製網址');
  }
});

document.getElementById('btnQrClose').addEventListener('click', () => {
  document.getElementById('qrModal').classList.add('hidden');
});

/* ==================== Socket.IO 監聽 ==================== */
const connBanner = document.getElementById('connBanner');
let connDelayTimer = setTimeout(() => {
  if (!socket.connected && connBanner) {
    connBanner.classList.remove('hidden');
  }
}, 1400);

socket.on('disconnect', () => {
  if (connBanner) {
    connBanner.textContent = '🔄 與伺服器連線中斷，正在自動重新連線…';
    connBanner.classList.remove('hidden');
  }
});

socket.on('room:state', (state) => {
  roomState = state;
  renderAll();
});

socket.on('party:toast', ({ text }) => {
  if (text) showToast(text);
});

socket.on('party:emote', (payload) => {
  spawnEmoteBubble(payload);
});

socket.on('connect', () => {
  clearTimeout(connDelayTimer);
  if (connBanner) connBanner.classList.add('hidden');
  const params = new URLSearchParams(window.location.search);
  const urlRoom = (params.get('room') || '').trim().toUpperCase();
  const saved = loadSession();

  if (urlRoom) {
    document.getElementById('joinCodeInput').value = urlRoom;
  }

  if (saved && saved.code && saved.token && (!urlRoom || urlRoom === saved.code)) {
    socket.emit(
      'room:join',
      { code: saved.code, name: saved.name, token: saved.token },
      (res) => {
        if (res?.ok) {
          myPlayerId = res.playerId;
          myToken = res.token;
          roomState = res.state;
          renderAll();
        } else {
          clearSession();
        }
      }
    );
  }
});

renderAll();
