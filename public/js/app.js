import { sound } from './sound.js';
import { renderGameStage, resetAnimations, setClockOffset } from './games-ui.js';
import { shareResult, PAY_MODE_LABELS } from './share.js';
import * as groups from './groups.js';
import { recordPlay, getTopGames } from './usage.js';

const socket = io();

const STORAGE_KEY = 'whopays_online_session_v1';

let myPlayerId = null;
let myToken = null;
let roomState = null;
let lastShownModalKey = null;
let modalTimer = null;
let gameList = [];
let gameCategory = null; // null 時跟著目前選的玩法
let lastStageKey = null;
let lastTabsKey = null;
let showFullLobby = false;

const GAME_CATEGORIES = [
  { id: 'top', label: '⭐ 常玩' },
  { id: 'luck', label: '🍀 拼運氣' },
  { id: 'turn', label: '😱 輪流挑戰' },
  { id: 'skill', label: '⚡ 比反應心機' }
];

const PAY_MODE_HINTS = {
  all: '輸家付整桌的錢。',
  half: '輸家付一半，其他人均分另一半，壽星免付。',
  two: '遊戲輸家之外，系統再加抽一位，兩人平分。'
};

// 結果視窗延後多久彈出，讓大家先看完開獎畫面
const RESULT_DELAY_MS = { ladder: 1900, wheel: 700 };
const DEFAULT_RESULT_DELAY_MS = 900;

function formatMoney(amount) {
  return `$${Number(amount || 0).toLocaleString()}`;
}

function getUrlRoom() {
  return (new URLSearchParams(window.location.search).get('room') || '')
    .trim()
    .toUpperCase()
    .slice(0, 6);
}

/** 進房成功後的共同處理 */
function enterRoom(res) {
  myPlayerId = res.playerId;
  myToken = res.token;
  gameList = res.gameList || gameList;
  gameCategory = null;
  lastStageKey = null;
  lastTabsKey = null;
  roomState = res.state;
}

/** 離開、被移出或房間消失時，回到大廳 */
function exitRoom() {
  clearSession();
  resetAnimations();
  clearTimeout(modalTimer);
  document.getElementById('resultModal').classList.add('hidden');
  document.getElementById('qrModal').classList.add('hidden');
  roomState = null;
  myPlayerId = null;
  myToken = null;
  lastStageKey = null;
  window.history.replaceState({}, '', '/');
  document.getElementById('joinCodeInput').value = '';
  renderAll();
}

/** 用邀請連結開啟時，只顯示加入這個房間需要的欄位 */
function renderLobbyMode() {
  const urlRoom = getUrlRoom();
  const inviteMode = Boolean(urlRoom) && !showFullLobby;
  document.getElementById('lobbyView').classList.toggle('invite-mode', inviteMode);
  document.getElementById('joinTitle').textContent = inviteMode
    ? `加入房間 ${urlRoom}`
    : '加入朋友的房間';
  document.getElementById('joinDesc').textContent = inviteMode
    ? '朋友邀請你一起玩，輸入暱稱就能入座。'
    : '輸入房主提供的 4 碼房號，或直接透過分享連結一鍵入座。';
}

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

/** 用使用者手機的時區顯示時間（雲端伺服器通常是 UTC） */
function formatTime(item) {
  if (!item.at) return item.timestamp;
  const d = new Date(item.at);
  const two = (n) => String(n).padStart(2, '0');
  return `${two(d.getMonth() + 1)}/${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}`;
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
    renderLobbyMode();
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
    const selectedMeta = gameList.find(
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

  // 只有遊戲內容或玩家身分改變時才重繪舞台；別人改餐費不該打斷動畫或輸入
  const stageKey = JSON.stringify([
    gs,
    roomState.hostId,
    roomState.players.map((p) => [p.id, p.name, p.color, p.connected, p.isLocalProxy])
  ]);
  if (stageKey !== lastStageKey) {
    lastStageKey = stageKey;
    renderGameStage(document.getElementById('gameStage'), roomState, myPlayerId, sendGameAction);
  }

  renderGameTabs(isHost);

  // 勝負條件 / 切換模式按鈕狀態
  document.querySelectorAll('#winModeGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.win === roomState.matchConfig.winMode);
    btn.disabled = !isHost;
  });
  document.querySelectorAll('#payModeGroup .pill-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.pay === roomState.matchConfig.payMode);
    btn.disabled = !isHost;
  });
  document.getElementById('payModeHint').textContent =
    PAY_MODE_HINTS[roomState.matchConfig.payMode] || '';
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

  // 不是每種玩法都照餐費加權，機率欄要跟著目前的玩法說明
  const activeGameId =
    gs && gs.status !== 'finished' ? gs.gameType : roomState.matchConfig.selectedGame;
  const weighting = gameList.find((g) => g.id === activeGameId)?.weighting || 'full';
  const weightingNote = document.getElementById('weightingNote');
  weightingNote.classList.toggle('hidden', weighting === 'full');
  weightingNote.textContent =
    weighting === 'none'
      ? '⚖️ 本玩法不依餐費與倍率加權，每個人條件相同。'
      : '⚖️ 本玩法主要靠實力，餐費與倍率只影響難度或最後決勝，因此不顯示機率。';

  const playerListEl = document.getElementById('playerList');
  if (!isEditingMeal) {
    playerListEl.innerHTML = roomState.players
      .map((p) => {
        const probText = weighting === 'full' || p.multiplier === 0 ? `${p.displayedProb}%` : '—';
        const canEditMeal = isHost || p.id === myPlayerId;
        const mealPlaceholder =
          roomState.hasAnyMealCost && p.multiplier > 0 && !p.mealCost ? '均價' : '餐費';
        const statusHtml = p.leaving
          ? '<span class="status-tag">本局後離開</span>'
          : p.isLocalProxy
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
                isHost && p.id !== myPlayerId && !p.isLocalProxy && p.connected && !p.leaving
                  ? `<button class="host-btn" data-hpid="${p.id}" title="移交房主給 ${escapeHtml(p.name)}" aria-label="移交房主給 ${escapeHtml(p.name)}">👑</button>`
                  : ''
              }
              ${
                isHost && roomState.players.length > 1 && p.id !== myPlayerId && !p.leaving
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

    playerListEl.querySelectorAll('.host-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const target = roomState?.players.find((p) => p.id === btn.dataset.hpid);
        if (!target || !window.confirm(`確定要把房主移交給 ${target.name} 嗎？`)) return;
        socket.emit('room:transferHost', { playerId: target.id }, (res) => {
          if (res && !res.ok) showToast(res.error, true);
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
            <div><strong>${escapeHtml(payerNames(h))} 買單</strong></div>
            <div class="history-meta">${escapeHtml(h.gameName)}｜${escapeHtml(formatTime(h))}${h.totalMealCost > 0 ? `｜${formatMoney(h.totalMealCost)}` : ''}</div>
          </div>`
      )
      .join('');
  }

  if (isHost) groups.recordHistory(roomState);
  renderGroups(isHost);
  if (gs) recordPlay(gs);

  // 結算自動彈窗
  if (gs && gs.status === 'finished' && gs.result) {
    const modalKey = `${roomState.code}_${gs.roundNumber}_${gs.roundId}`;
    if (lastShownModalKey !== modalKey) {
      lastShownModalKey = modalKey;
      clearTimeout(modalTimer);
      modalTimer = setTimeout(() => {
        if (roomState?.gameState?.roundId !== gs.roundId) return;
        sound.revealLoser();
        openResultModal(gs);
      }, RESULT_DELAY_MS[gs.gameType] ?? DEFAULT_RESULT_DELAY_MS);
    }
  } else {
    // 房主已開新局，舊的結果視窗不要擋住畫面
    clearTimeout(modalTimer);
    document.getElementById('resultModal').classList.add('hidden');
  }
}

/** 紀錄或結果中要付主要款項的人（抽兩人平分時有兩位） */
function payerNames(item) {
  const payers = item.settlement?.shares.filter((x) => x.isPayer) || [item.payer];
  return payers.map((p) => p?.name || '').join('、');
}

function settlementHtml(r) {
  const s = r.settlement;
  if (!s) return '';
  if (s.payMode === 'all') {
    return r.totalMealCost > 0
      ? `<div class="modal-amount">本桌共 ${formatMoney(r.totalMealCost)}</div>`
      : '';
  }
  const rows = s.shares
    .map(
      (x) => `<div class="share-row ${x.isPayer ? 'payer' : ''}">
        <span><span class="color-dot" style="background:${x.color}"></span> ${escapeHtml(x.name)}</span>
        <strong>${r.totalMealCost > 0 ? formatMoney(x.amount) : x.isPayer ? '一半' : '均分另一半'}</strong>
      </div>`
    )
    .join('');
  const total = r.totalMealCost > 0 ? `，本桌共 ${formatMoney(r.totalMealCost)}` : '';
  return `<p class="small share-title">${PAY_MODE_LABELS[s.payMode]}${total}</p><div class="share-list">${rows}</div>`;
}

/** 常用群組只存在這台裝置，由房主載入名單並累計買單次數 */
function renderGroups(isHost) {
  const active = groups.getActiveGroup(roomState.code);
  if (isHost) {
    const chipsEl = document.getElementById('groupChips');
    chipsEl.innerHTML = groups
      .listGroups()
      .map(
        (g) => `<span class="group-chip ${active?.id === g.id ? 'active' : ''}">
          <button data-load="${g.id}" title="載入這組名單">${escapeHtml(g.name)}（${g.members.length} 人）</button>
          <button data-del="${g.id}" aria-label="刪除群組 ${escapeHtml(g.name)}">×</button>
        </span>`
      )
      .join('');
    chipsEl.querySelectorAll('[data-load]').forEach((btn) => {
      btn.addEventListener('click', () => loadGroup(btn.dataset.load));
    });
    chipsEl.querySelectorAll('[data-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const g = groups.listGroups().find((x) => x.id === btn.dataset.del);
        if (!g || !window.confirm(`確定要刪除「${g.name}」和它的累計次數嗎？`)) return;
        groups.deleteGroup(g.id);
        renderGroups(true);
      });
    });
  }

  const statsEl = document.getElementById('groupStats');
  const counts = Object.entries(active?.counts || {}).sort((a, b) => b[1] - a[1]);
  statsEl.classList.toggle('hidden', !isHost || !active);
  statsEl.innerHTML = active
    ? `<strong class="small">「${escapeHtml(active.name)}」歷次累計</strong>
       <p class="muted small">${counts.length ? counts.map(([n, c]) => `${escapeHtml(n)} ${c} 次`).join('、') : '還沒有買單紀錄。'}</p>`
    : '';
}

function loadGroup(id) {
  const group = groups.listGroups().find((g) => g.id === id);
  if (!group) return;
  sound.click();
  groups.activateGroup(roomState, id);
  const present = new Set(roomState.players.map((p) => p.name));
  const missing = group.members.filter((n) => !present.has(n));
  const finish = () => {
    renderGroups(true);
    showToast(`已載入「${group.name}」，本人用同名加入時會自動接手座位`);
  };
  if (missing.length === 0) return finish();
  socket.emit('room:addProxies', { names: missing.join(',') }, (res) => {
    if (res && !res.ok) return showToast(res.error, true);
    if (res?.count < missing.length) showToast('房間人數已滿，部分成員沒有加入', true);
    finish();
  });
}

/** 房主可分類挑選玩法；其他人只看目前選定的玩法 */
function renderGameTabs(isHost) {
  const selectedId = roomState.matchConfig.selectedGame;
  const selected = gameList.find((g) => g.id === selectedId);
  const topIds = getTopGames(gameList);
  const category =
    gameCategory || (topIds.includes(selectedId) ? 'top' : selected?.category) || 'top';
  const key = [isHost, selectedId, category, category === 'top' ? topIds : ''].join('|');
  if (key === lastTabsKey) return;
  lastTabsKey = key;

  const tabsEl = document.getElementById('gameTabs');
  const catsEl = document.getElementById('gameCategories');
  catsEl.classList.toggle('hidden', !isHost);
  document.getElementById('gameDesc').textContent = selected
    ? `${selected.icon} ${selected.name}：${selected.desc}`
    : '';

  if (!isHost) {
    tabsEl.innerHTML = '';
    return;
  }

  catsEl.innerHTML = GAME_CATEGORIES.map(
    (c) =>
      `<button class="pill-btn ${c.id === category ? 'active' : ''}" data-category="${c.id}">${c.label}</button>`
  ).join('');
  catsEl.querySelectorAll('[data-category]').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      gameCategory = btn.dataset.category;
      renderGameTabs(true);
    });
  });

  const shown =
    category === 'top'
      ? topIds.map((id) => gameList.find((g) => g.id === id))
      : gameList.filter((g) => g.category === category);
  tabsEl.innerHTML = shown
    .map(
      (g) => `
      <button class="game-tab-btn ${g.id === selectedId ? 'active' : ''}" data-game="${g.id}">
        <span class="tab-icon">${g.icon}</span>
        <span>${escapeHtml(g.name)}</span>
      </button>`
    )
    .join('');
  tabsEl.querySelectorAll('.game-tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      sound.click();
      socket.emit('room:updateConfig', { matchConfig: { selectedGame: btn.dataset.game } });
    });
  });
}

function openResultModal(gs) {
  const modal = document.getElementById('resultModal');
  const headerTag = document.getElementById('modalHeaderTag');
  const body = document.getElementById('modalBody');
  const btnNext = document.getElementById('btnModalNext');
  document.getElementById('btnShareResult').classList.toggle('hidden', !gs.result.matchFinished);

  const r = gs.result;
  headerTag.textContent = `第 ${gs.roundNumber} 局｜${gs.gameIcon} ${gs.gameName}`;

  const remaining = Math.max(0, r.targetHits - r.hits);
  const subStatus = r.matchFinished
    ? '💸 買單！'
    : `🎯 中獎 ${r.hits} 次，再 ${remaining} 次就買單！`;

  body.innerHTML = `
    <div class="modal-loser-name">${escapeHtml(payerNames(r))}</div>
    <div style="font-weight:800;font-size:1.08rem;margin-bottom:8px;">${subStatus}</div>
    ${settlementHtml(r)}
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
    enterRoom(res);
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
    enterRoom(res);
    saveSession(res.roomCode, myPlayerId, myToken, name);
    window.history.replaceState({}, '', `?room=${res.roomCode}`);
    renderAll();
  });
});

document.getElementById('btnFullLobby').addEventListener('click', () => {
  showFullLobby = true;
  renderLobbyMode();
});

document.getElementById('btnSoundToggle').addEventListener('click', (e) => {
  sound.enabled = !sound.enabled;
  e.target.textContent = sound.enabled ? '🔊 音效開' : '🔇 靜音';
  if (sound.enabled) sound.click();
});

document.getElementById('btnLeaveRoom').addEventListener('click', () => {
  if (socket.connected) socket.emit('room:leave', {});
  exitRoom();
});

/** 進行中的一局要先確認才會作廢 */
function startRound() {
  const gs = roomState?.gameState;
  const active = Boolean(gs) && gs.status !== 'finished';
  if (active && !window.confirm('本局還沒結束，確定要作廢並重新出題嗎？全房間都會收到通知。')) return;
  sound.click();
  socket.emit('game:start', { restart: active }, (res) => {
    if (res && !res.ok) showToast(res.error, true);
  });
}

document.getElementById('btnStartRound').addEventListener('click', startRound);

document.getElementById('btnResetMatch').addEventListener('click', () => {
  if (!window.confirm('確定要重新開戰嗎？目前累計的中獎次數會歸零。')) return;
  sound.click();
  socket.emit('room:resetMatch', {});
});

document.getElementById('btnRandomGame').addEventListener('click', () => {
  if (!roomState) return;
  sound.click();
  const list = gameList;
  const pick = list[Math.floor(Math.random() * list.length)];
  gameCategory = null;
  socket.emit('room:updateConfig', { matchConfig: { selectedGame: pick.id } });
  showToast(`🎲 隨機選中：${pick.icon} ${pick.name}`);
});

document.querySelectorAll('#winModeGroup .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.click();
    socket.emit('room:updateConfig', { matchConfig: { winMode: btn.dataset.win } });
  });
});

document.querySelectorAll('#payModeGroup .pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    sound.click();
    socket.emit('room:updateConfig', { matchConfig: { payMode: btn.dataset.pay } });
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

document.getElementById('btnShareResult').addEventListener('click', async () => {
  const gs = roomState?.gameState;
  if (!gs?.result) return;
  try {
    const how = await shareResult(gs);
    if (how === 'downloaded') showToast('📥 結果圖已下載');
  } catch {
    showToast('無法產生結果圖，請改用手機截圖', true);
  }
});

document.getElementById('btnSaveGroup').addEventListener('click', () => {
  if (!roomState) return;
  const active = groups.getActiveGroup(roomState.code);
  const name = window.prompt('群組名稱（同名會更新名單，累計次數會保留）', active?.name || '固定飯友');
  if (!name?.trim()) return;
  const error = groups.saveGroup(roomState, name);
  if (error) return showToast(error, true);
  renderGroups(true);
  showToast(`💾 已儲存「${name.trim().slice(0, 12)}」，只存在這台裝置`);
});

document.getElementById('btnModalClose').addEventListener('click', () => {
  document.getElementById('resultModal').classList.add('hidden');
});

document.getElementById('btnModalNext').addEventListener('click', () => {
  document.getElementById('resultModal').classList.add('hidden');
  startRound();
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
const lobbyButtons = document.querySelectorAll('#createRoomForm button, #joinRoomForm button');
let waitingSince = Date.now();
let connTimer = null;

/** 等待連線時顯示已等秒數，並停用按鈕避免重複送出 */
function showConnecting() {
  waitingSince = Date.now();
  lobbyButtons.forEach((b) => (b.disabled = true));
  clearInterval(connTimer);
  connTimer = setInterval(() => {
    const sec = Math.floor((Date.now() - waitingSince) / 1000);
    if (sec < 1) return;
    connBanner.textContent =
      sec < 6
        ? '🔄 正在連線至遊戲伺服器…'
        : `⏳ 伺服器可能正在喚醒，通常約需一分鐘，已等待 ${sec} 秒…`;
    connBanner.classList.remove('hidden');
  }, 500);
}

function hideConnecting() {
  clearInterval(connTimer);
  connBanner.classList.add('hidden');
  lobbyButtons.forEach((b) => (b.disabled = false));
}

/** 取往返最短的一次估算與伺服器的時差 */
function syncClock() {
  let bestRtt = Infinity;
  const sample = (left) => {
    const t0 = Date.now();
    socket.emit('time:sync', {}, (res) => {
      const rtt = Date.now() - t0;
      if (res?.now && rtt < bestRtt) {
        bestRtt = rtt;
        setClockOffset(res.now + rtt / 2 - Date.now());
      }
      if (left > 1) sample(left - 1);
    });
  };
  sample(3);
}

showConnecting();
socket.on('disconnect', showConnecting);
socket.on('latency:ping', (ack) => ack?.());

socket.on('room:state', (state) => {
  if (!myPlayerId) return; // 尚未完成加入，或已離開房間
  roomState = state;
  renderAll();
});

socket.on('room:kicked', () => {
  exitRoom();
  showToast('你已被房主移出房間。', true);
});

socket.on('party:toast', ({ text }) => {
  if (text) showToast(text);
});

socket.on('party:emote', (payload) => {
  spawnEmoteBubble(payload);
});

socket.on('connect', () => {
  hideConnecting();
  syncClock();
  const urlRoom = getUrlRoom();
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
          enterRoom(res);
          renderAll();
        } else if (roomState) {
          exitRoom();
          showToast('這個房間已經不存在，可能是伺服器重新啟動了，請重新開房。', true);
        } else {
          clearSession();
        }
      }
    );
  }
});

renderAll();
if (getUrlRoom() && !loadSession()) document.getElementById('joinNameInput').focus();
