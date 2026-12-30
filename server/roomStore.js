import { randomBytes } from 'node:crypto';
import { cryptoInt, cryptoShuffle, computeEffectiveWeights } from './randomEngine.js';

// category：luck 拼運氣｜turn 輪流挑戰｜skill 比反應心機
// weighting：full 機率＝餐費 × 倍率｜partial 只影響難度或決勝｜none 完全不加權
export const GAME_LIST = [
  { id: 'ladder', category: 'luck', weighting: 'full', name: '爬梯子', icon: '🪜', desc: '點擊上方名字沿梯子往下走，走到「買單」出口者中獎。' },
  { id: 'wheel', category: 'luck', weighting: 'full', name: '轉盤', icon: '🎡', desc: '扇形大小依餐費與倍率分配，支援一般決勝與淘汰制！' },
  { id: 'cards', category: 'luck', weighting: 'full', name: '抽牌', icon: '🃏', desc: '牌數對應參與人數，內藏 1 張「買單」牌，輪流翻開！' },
  { id: 'password', category: 'turn', weighting: 'none', name: '終極密碼', icon: '🔢', desc: '依序猜測縮小範圍，猜中隱藏數字者中獎（不套用倍率）。' },
  { id: 'dice', category: 'luck', weighting: 'full', name: '骰子比大小', icon: '🎲', desc: '每人擲兩顆骰子，總和最小者中獎（依餐費與倍率加權，平手延長賽）！' },
  { id: 'horse', category: 'skill', weighting: 'partial', name: '賽馬', icon: '🏇', desc: '按鈕比手速狂點衝刺！最後一個衝過終點線的人買單！' },
  { id: 'bomb', category: 'turn', weighting: 'full', name: '炸彈傳遞', icon: '💣', desc: '引信長度未知，依序傳遞，在手中引爆者中獎！' },
  { id: 'crocodile', category: 'turn', weighting: 'full', name: '鱷魚拔牙', icon: '🐊', desc: '共 10 顆牙齒，輪流按壓，觸發鱷魚咬下者買單！' },
  { id: 'scratch', category: 'luck', weighting: 'full', name: '刮刮樂', icon: '🎫', desc: '每人一張刮刮卡，刮開銀漆出現「買單」者中獎！' },
  { id: 'slot', category: 'luck', weighting: 'full', name: '手動急煞拉霸', icon: '🎰', desc: '全場輪流親手急煞第 1、2、3 軸！連線出現最多者買單！' },
  { id: 'roulette', category: 'turn', weighting: 'full', name: '俄羅斯輪盤', icon: '🔫', desc: '左輪彈巢輪流扣板機或重轉彈巢，擊發實彈者買單！' },
  { id: 'balloon', category: 'turn', weighting: 'full', name: '充氣爆氣球', icon: '🎈', desc: '每回合自選打氣 1～3 下逼近極限，在手中撐爆者買單！' },
  { id: 'stopwatch', category: 'skill', weighting: 'partial', name: '盲測讀秒', icon: '⏱️', desc: '計時隱藏後心算停錶，離目標秒數誤差最遠者買單！' },
  { id: 'pirate', category: 'turn', weighting: 'full', name: '海盜桶插劍', icon: '🏴‍☠️', desc: '12 洞海盜木桶輪流插劍，戳中機關彈飛海盜者買單！' },
  { id: 'reflex', category: 'skill', weighting: 'none', name: '閃電搶答', icon: '⚡', desc: '紅燈千萬別按！變綠燈瞬間比誰反應最快，最慢或偷跑者買單！' },
  { id: 'rps', category: 'skill', weighting: 'none', name: '猜拳淘汰賽', icon: '✂️', desc: '全員秘密出剪刀石頭布，贏的先逃脫，最後留下的輸家買單！' },
  { id: 'minesweeper', category: 'turn', weighting: 'full', name: '踩地雷棋盤', icon: '🚩', desc: '16 格暗雷棋盤輪流點開探索，踩到隱藏地雷引爆者買單！' },
  { id: 'highcard', category: 'luck', weighting: 'full', name: '撲克比大小', icon: '♠️', desc: '每人親手抽一張撲克牌（A最小～K最大），點數最小者買單！' },
  { id: 'minority', category: 'skill', weighting: 'partial', name: '少數決心理戰', icon: '🎯', desc: '全員秘密紅藍二選一！少數派先逃脫，剩下最後一人買單！' },
  { id: 'potion', category: 'turn', weighting: 'full', name: '毒藥試飲', icon: '🧪', desc: '挑一瓶神秘藥水一口乾掉，喝到隱藏買單毒藥者中獎！' }
];

export const MULTIPLIER_STEPS = [0, 0.5, 1, 1.5, 2, 3, 5];

export const PLAYER_COLORS = [
  '#d7362a',
  '#e59b12',
  '#2563eb',
  '#ea580c',
  '#7c3aed',
  '#059669',
  '#db2777',
  '#0891b2',
  '#4f46e5',
  '#65a30d'
];

const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

const rooms = new Map();

function generateRoomCode() {
  for (let i = 0; i < 100; i++) {
    let code = '';
    for (let j = 0; j < 4; j++) {
      code += ROOM_CODE_CHARS[cryptoInt(0, ROOM_CODE_CHARS.length - 1)];
    }
    if (!rooms.has(code)) return code;
  }
  return randomBytes(3).toString('hex').toUpperCase();
}

function generateId(prefix = 'p') {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

function pickUnusedColor(players) {
  const used = new Set(players.map((p) => p.color));
  for (const c of PLAYER_COLORS) {
    if (!used.has(c)) return c;
  }
  return PLAYER_COLORS[players.length % PLAYER_COLORS.length];
}

export function sanitizeMealCost(raw) {
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(999999, n);
}

export function createRoom({ hostName, socketId }) {
  const code = generateRoomCode();
  const hostPlayer = {
    id: generateId('p'),
    token: randomBytes(12).toString('hex'),
    name: sanitizeName(hostName) || '房主',
    color: PLAYER_COLORS[0],
    multiplier: 1,
    mealCost: 0,
    isHost: true,
    isLocalProxy: false,
    connected: true,
    socketId
  };

  const room = {
    code,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    hostId: hostPlayer.id,
    players: [hostPlayer],
    matchConfig: {
      winMode: 'single',
      payMode: 'all',
      gameSwitchMode: 'fixed',
      selectedGame: 'ladder',
      wheelMode: 'normal',
      passwordMax: 100
    },
    matchState: {
      roundNumber: 0,
      hits: {},
      targetHits: 1,
      finishedMatch: false
    },
    gameState: null,
    totalPayCounts: {},
    history: []
  };

  rooms.set(code, room);
  return { room, player: hostPlayer };
}

export function getRoom(code) {
  if (!code) return null;
  return rooms.get(String(code).trim().toUpperCase()) || null;
}

export function sanitizeName(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .slice(0, 14);
}

export function joinRoom(code, { name, socketId, token }) {
  const room = getRoom(code);
  if (!room) return { error: '找不到這個房間，請確認房號是否正確。' };

  if (token) {
    const existing = room.players.find((p) => p.token === token);
    if (existing && !existing.leaving) {
      existing.connected = true;
      existing.socketId = socketId;
      room.updatedAt = Date.now();
      return { room, player: existing, reconnected: true };
    }
  }

  if (!isRoundActive(room)) purgeLeavingPlayers(room);

  // 代打名單上的本人用自己的手機加入時，直接接手原本的座位、餐費與倍率
  const joinName = sanitizeName(name);
  const proxySeat = room.players.find((p) => p.isLocalProxy && p.name === joinName);
  if (proxySeat && !isRoundActive(room)) {
    proxySeat.isLocalProxy = false;
    proxySeat.connected = true;
    proxySeat.socketId = socketId;
    room.updatedAt = Date.now();
    return { room, player: proxySeat, reconnected: false };
  }

  if (room.players.length >= 10) {
    return { error: '房間已滿（上限 10 人）。' };
  }

  const cleanName = sanitizeName(name);
  if (!cleanName) {
    return { error: '請輸入暱稱再加入房間。' };
  }

  let finalName = cleanName;
  let suffix = 2;
  while (room.players.some((p) => p.name === finalName)) {
    finalName = `${cleanName.slice(0, 11)}${suffix}`;
    suffix++;
  }

  const player = {
    id: generateId('p'),
    token: randomBytes(12).toString('hex'),
    name: finalName,
    color: pickUnusedColor(room.players),
    multiplier: 1,
    mealCost: 0,
    isHost: false,
    isLocalProxy: false,
    connected: true,
    socketId
  };

  room.players.push(player);
  room.updatedAt = Date.now();
  return { room, player, reconnected: false };
}

export function addLocalProxyPlayers(room, rawNames) {
  const names = String(rawNames || '')
    .split(/[,，、\n]+/)
    .map((s) => sanitizeName(s))
    .filter(Boolean);

  if (names.length === 0) {
    return { error: '請輸入至少一位玩家名稱。' };
  }

  const added = [];
  for (const raw of names) {
    if (room.players.length >= 10) break;
    let finalName = raw;
    let suffix = 2;
    while (room.players.some((p) => p.name === finalName)) {
      finalName = `${raw.slice(0, 11)}${suffix}`;
      suffix++;
    }
    const p = {
      id: generateId('p'),
      token: randomBytes(8).toString('hex'),
      name: finalName,
      color: pickUnusedColor(room.players),
      multiplier: 1,
      mealCost: 0,
      isHost: false,
      isLocalProxy: true,
      connected: true,
      socketId: null
    };
    room.players.push(p);
    added.push(p);
  }
  room.updatedAt = Date.now();
  return { added };
}

export function removePlayer(room, targetPlayerId) {
  const idx = room.players.findIndex((p) => p.id === targetPlayerId);
  if (idx === -1) return { error: '找不到該玩家。' };
  if (room.players.length <= 1) {
    return { error: '房間內至少需要保留 1 位玩家。' };
  }
  const removed = room.players[idx];
  if (isRoundActive(room) && room.gameState.eligibleIds.includes(removed.id)) {
    // 本局仍需要這位玩家的資料：先標記離開，由房主或系統代打，結算後才真正移除
    removed.leaving = true;
    removed.connected = false;
    removed.socketId = null;
    removed.token = randomBytes(12).toString('hex');
  } else {
    room.players.splice(idx, 1);
  }
  if (removed.id === room.hostId) {
    assignNewHost(room);
  }
  room.updatedAt = Date.now();
  return { removed, deferred: Boolean(removed.leaving) };
}

export function isRoundActive(room) {
  return Boolean(room.gameState && room.gameState.status !== 'finished');
}

export function purgeLeavingPlayers(room) {
  room.players = room.players.filter((p) => !p.leaving);
}

export function deleteRoom(room) {
  rooms.delete(room.code);
}

export function transferHost(room, targetPlayerId) {
  const target = room.players.find((p) => p.id === targetPlayerId);
  if (!target || target.isLocalProxy || target.leaving || !target.connected) {
    return { error: '只能移交給目前在線的玩家。' };
  }
  setHost(room, target);
  room.updatedAt = Date.now();
  return { host: target };
}

function setHost(room, player) {
  for (const p of room.players) p.isHost = p.id === player?.id;
  room.hostId = player ? player.id : null;
}

export function handleDisconnect(socketId) {
  for (const room of rooms.values()) {
    const player = room.players.find((p) => p.socketId === socketId);
    if (!player) continue;
    player.connected = false;
    player.socketId = null;
    room.updatedAt = Date.now();
    return { room, player };
  }
  return null;
}

export function assignNewHost(room) {
  const candidates = room.players.filter((p) => !p.leaving);
  const nextOnline = candidates.find((p) => !p.isLocalProxy && p.connected);
  setHost(room, nextOnline || candidates.find((p) => !p.isLocalProxy) || candidates[0]);
}

export function updateMultiplier(room, playerId, deltaOrValue, isExact = false) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return;
  if (isExact) {
    if (MULTIPLIER_STEPS.includes(deltaOrValue)) {
      player.multiplier = deltaOrValue;
    }
  } else {
    const curIdx = MULTIPLIER_STEPS.indexOf(player.multiplier);
    const idx = curIdx === -1 ? 2 : curIdx;
    const nextIdx = Math.max(0, Math.min(MULTIPLIER_STEPS.length - 1, idx + deltaOrValue));
    player.multiplier = MULTIPLIER_STEPS[nextIdx];
  }
  room.updatedAt = Date.now();
}

export function updateMealCost(room, playerId, rawCost) {
  const player = room.players.find((p) => p.id === playerId);
  if (!player) return;
  player.mealCost = sanitizeMealCost(rawCost);
  room.updatedAt = Date.now();
}

export function resetAllMealCosts(room) {
  for (const p of room.players) {
    p.mealCost = 0;
  }
  room.updatedAt = Date.now();
}

export function resetAllMultipliers(room) {
  for (const p of room.players) {
    p.multiplier = 1;
  }
  room.updatedAt = Date.now();
}

export function shufflePlayersOrder(room) {
  room.players = cryptoShuffle(room.players);
  room.updatedAt = Date.now();
}

export function clearProxyPlayers(room) {
  const proxies = room.players.filter((p) => p.isLocalProxy && p.id !== room.hostId);
  for (const p of proxies) removePlayer(room, p.id);
  room.updatedAt = Date.now();
}

export function resetMatchProgress(room) {
  const mode = room.matchConfig.winMode;
  let targetHits = 1;
  if (mode === 'first2') targetHits = 2;
  else if (mode === 'first3') targetHits = 3;

  room.matchState = {
    roundNumber: 0,
    hits: {},
    targetHits,
    finishedMatch: false
  };
  room.gameState = null;
  purgeLeavingPlayers(room);
  room.updatedAt = Date.now();
}

export function clearHistory(room) {
  room.totalPayCounts = {};
  room.history = [];
  room.updatedAt = Date.now();
}

/**
 * 計算介面顯示用的單局中獎百分比（嚴格與伺服器有效權重完全一致，含餐費與倍率）
 */
export function computeDisplayedProbabilities(players) {
  const weightMap = computeEffectiveWeights(players);
  const total = [...weightMap.values()].reduce((s, w) => s + w, 0);
  const probs = {};
  for (const p of players) {
    const w = weightMap.get(p.id) || 0;
    if (w <= 0 || total <= 0) probs[p.id] = 0;
    else probs[p.id] = Number(((w / total) * 100).toFixed(1));
  }
  return probs;
}

export function serializeRoomForClient(room, sanitizeGameFn) {
  const displayedProbs = computeDisplayedProbabilities(room.players);
  const totalMealCost = room.players.reduce((s, p) => s + (p.mealCost || 0), 0);
  const hasAnyMealCost = room.players.some((p) => p.multiplier > 0 && (p.mealCost || 0) > 0);

  return {
    code: room.code,
    hostId: room.hostId,
    totalMealCost,
    hasAnyMealCost,
    players: room.players.map((p) => ({
      id: p.id,
      name: p.name,
      color: p.color,
      multiplier: p.multiplier,
      mealCost: p.mealCost || 0,
      displayedProb: displayedProbs[p.id] ?? 0,
      isHost: p.isHost,
      isLocalProxy: p.isLocalProxy,
      connected: p.connected,
      leaving: Boolean(p.leaving)
    })),
    matchConfig: { ...room.matchConfig },
    matchState: {
      roundNumber: room.matchState.roundNumber,
      hits: { ...room.matchState.hits },
      targetHits: room.matchState.targetHits,
      finishedMatch: room.matchState.finishedMatch
    },
    gameState: room.gameState ? sanitizeGameFn(room.gameState) : null,
    totalPayCounts: { ...room.totalPayCounts },
    history: room.history.slice(0, 30)
  };
}

setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (now - room.updatedAt > 6 * 60 * 60 * 1000) {
      rooms.delete(code);
    }
  }
}, 30 * 60 * 1000).unref();
