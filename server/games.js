import {
  cryptoFloat,
  cryptoInt,
  cryptoShuffle,
  generateRoundId,
  computeEffectiveWeights,
  weightedPickIndex,
  weightedPickPlayers
} from './randomEngine.js';
import { GAME_LIST } from './roomStore.js';

function getGameMeta(gameType) {
  return GAME_LIST.find((g) => g.id === gameType) || GAME_LIST[0];
}

function getEligiblePlayers(room) {
  const nonBirthday = room.players.filter((p) => p.multiplier > 0);
  return nonBirthday.length > 0 ? nonBirthday : room.players;
}

export function clearRoomTimers(room) {
  if (room && room._horseBotTimer) {
    clearInterval(room._horseBotTimer);
    room._horseBotTimer = null;
  }
}

export function pickNextGameType(room, explicitGameType = null) {
  if (explicitGameType && GAME_LIST.some((g) => g.id === explicitGameType)) {
    return explicitGameType;
  }
  const mode = room.matchConfig.gameSwitchMode;
  if (mode === 'random') {
    const others = GAME_LIST.filter((g) => g.id !== room.matchConfig.selectedGame);
    const pool = others.length > 0 ? others : GAME_LIST;
    return pool[cryptoInt(0, pool.length - 1)].id;
  }
  if (mode === 'sequential') {
    const idx = GAME_LIST.findIndex((g) => g.id === room.matchConfig.selectedGame);
    const nextIdx = idx === -1 ? 0 : (idx + 1) % GAME_LIST.length;
    return GAME_LIST[nextIdx].id;
  }
  return room.matchConfig.selectedGame || 'ladder';
}

export function startGameRound(room, explicitGameType = null) {
  const eligible = getEligiblePlayers(room);
  if (eligible.length < 2) {
    return { error: '至少需要 2 位非壽星玩家才能開始遊戲！' };
  }

  clearRoomTimers(room);

  if (room.matchState.finishedMatch || room.matchState.roundNumber === 0) {
    const winMode = room.matchConfig.winMode;
    let targetHits = 1;
    if (winMode === 'first2') targetHits = 2;
    else if (winMode === 'first3') targetHits = 3;

    room.matchState = {
      roundNumber: 0,
      hits: {},
      targetHits,
      finishedMatch: false
    };
  }

  const gameType =
    room.matchState.roundNumber === 0
      ? explicitGameType || room.matchConfig.selectedGame
      : pickNextGameType(room, explicitGameType);

  room.matchConfig.selectedGame = gameType;
  room.matchState.roundNumber += 1;

  const meta = getGameMeta(gameType);
  const weightMap = computeEffectiveWeights(room.players);
  const effectiveWeightsObj = {};
  for (const [k, v] of weightMap.entries()) {
    effectiveWeightsObj[k] = v;
  }

  const baseState = {
    roundId: generateRoundId(`${gameType}:${room.matchState.roundNumber}`),
    gameType,
    gameName: meta.name,
    gameIcon: meta.icon,
    status: 'playing', // 'playing' | 'animating' | 'finished'
    roundNumber: room.matchState.roundNumber,
    effectiveWeights: effectiveWeightsObj,
    eligibleIds: eligible.map((p) => p.id),
    result: null,
    _internal: {}
  };

  let specific = {};
  switch (gameType) {
    case 'ladder':
      specific = initLadder(eligible, weightMap);
      break;
    case 'wheel':
      specific = initWheel(eligible, weightMap, room.matchConfig.wheelMode || 'normal');
      break;
    case 'cards':
      specific = initCards(eligible);
      break;
    case 'password':
      specific = initPassword(eligible, room.matchConfig.passwordMax || 100);
      break;
    case 'dice':
      specific = initDice(eligible, weightMap);
      break;
    case 'horse':
      specific = initHorse(eligible, weightMap);
      break;
    case 'bomb':
      specific = initBomb(eligible, weightMap);
      break;
    case 'crocodile':
      specific = initCrocodile(eligible, weightMap);
      break;
    case 'scratch':
      specific = initScratch(eligible);
      break;
    default:
      specific = initLadder(eligible, weightMap);
      break;
  }

  room.gameState = {
    ...baseState,
    ...specific
  };
  room.updatedAt = Date.now();
  return { gameState: room.gameState };
}

export function finalizeRound(room, loserId, reasonText) {
  const gs = room.gameState;
  if (!gs || gs.status === 'finished') return gs;

  clearRoomTimers(room);

  const loser = room.players.find((p) => p.id === loserId) || room.players[0];
  const target = room.matchState.targetHits || 1;
  const prevHits = room.matchState.hits[loser.id] || 0;
  const nextHits = prevHits + 1;
  room.matchState.hits[loser.id] = nextHits;

  const matchFinished =
    room.matchConfig.winMode === 'single' || nextHits >= target;
  room.matchState.finishedMatch = matchFinished;

  const payer = {
    id: loser.id,
    name: loser.name,
    color: loser.color
  };

  if (matchFinished) {
    room.totalPayCounts[loser.id] = (room.totalPayCounts[loser.id] || 0) + 1;

    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');

    room.history.unshift({
      id: `${Date.now()}_${cryptoInt(100, 999)}`,
      timestamp: `${mm}/${dd} ${hh}:${min}`,
      gameType: gs.gameType,
      gameName: gs.gameName,
      gameIcon: gs.gameIcon,
      payer,
      reason: reasonText
    });
    if (room.history.length > 30) {
      room.history.length = 30;
    }
  }

  gs.status = 'finished';
  gs.result = {
    payer,
    reason: reasonText,
    hits: nextHits,
    targetHits: target,
    matchFinished
  };
  room.updatedAt = Date.now();
  return gs;
}

function canActForPlayer(room, actorId, targetPlayerId) {
  if (actorId === targetPlayerId) return true;
  if (actorId === room.hostId) {
    const target = room.players.find((p) => p.id === targetPlayerId);
    if (!target || target.isLocalProxy || !target.connected) return true;
  }
  return false;
}

export function handleGameAction(room, actorId, action, payload = {}, onAsyncUpdate) {
  const gs = room.gameState;
  if (!gs) return { error: '尚未開始遊戲。' };
  if (gs.status === 'finished') return { error: '本局已經結束囉！' };

  switch (gs.gameType) {
    case 'ladder':
      return actionLadder(room, actorId, action, payload);
    case 'wheel':
      return actionWheel(room, actorId, action, payload, onAsyncUpdate);
    case 'cards':
      return actionCards(room, actorId, action, payload);
    case 'password':
      return actionPassword(room, actorId, action, payload);
    case 'dice':
      return actionDice(room, actorId, action, payload);
    case 'horse':
      return actionHorse(room, actorId, action, payload, onAsyncUpdate);
    case 'bomb':
      return actionBomb(room, actorId, action, payload);
    case 'crocodile':
      return actionCrocodile(room, actorId, action, payload);
    case 'scratch':
      return actionScratch(room, actorId, action, payload);
    default:
      return { error: '未知的遊戲類型。' };
  }
}

/* ============================================================
 * 1. 爬梯子（Ladder）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initLadder(eligible, weightMap) {
  const cols = eligible.length;
  const rows = 12;
  const rungs = [];

  for (let r = 1; r < rows - 1; r++) {
    let c = 0;
    while (c < cols - 1) {
      if (cryptoFloat() < 0.44) {
        rungs.push({ row: r, col: c });
        c += 2;
      } else {
        c += 1;
      }
    }
  }
  if (rungs.length < Math.max(cols, 4)) {
    for (let i = 0; i < cols - 1; i++) {
      const r = cryptoInt(2, rows - 3);
      if (!rungs.some((x) => x.row === r && Math.abs(x.col - i) <= 1)) {
        rungs.push({ row: r, col: i });
      }
    }
  }

  const paths = {};
  const endCols = {};
  for (let startCol = 0; startCol < cols; startCol++) {
    let curCol = startCol;
    const pts = [{ col: curCol, row: 0 }];
    for (let r = 1; r < rows; r++) {
      const rightRung = rungs.find((x) => x.row === r && x.col === curCol);
      const leftRung = rungs.find((x) => x.row === r && x.col === curCol - 1);
      if (rightRung) {
        pts.push({ col: curCol, row: r });
        curCol += 1;
        pts.push({ col: curCol, row: r });
      } else if (leftRung) {
        pts.push({ col: curCol, row: r });
        curCol -= 1;
        pts.push({ col: curCol, row: r });
      }
    }
    pts.push({ col: curCol, row: rows });
    paths[eligible[startCol].id] = pts;
    endCols[eligible[startCol].id] = curCol;
  }

  const picked = weightedPickPlayers(eligible, weightMap, 1)[0];
  const loserExitCol = endCols[picked.id];

  return {
    ladder: {
      cols,
      rows,
      playerOrder: eligible.map((p) => p.id),
      rungs,
      revealedIds: [],
      revealedPaths: {},
      revealedExits: {}
    },
    _internal: {
      paths,
      endCols,
      loserId: picked.id,
      loserExitCol
    }
  };
}

function actionLadder(room, actorId, action, payload) {
  const gs = room.gameState;
  const { ladder, _internal } = gs;

  if (action === 'revealOne') {
    const targetId = payload.playerId;
    if (!ladder.playerOrder.includes(targetId)) {
      return { error: '該玩家不在本局梯子名單中。' };
    }
    if (!canActForPlayer(room, actorId, targetId) && actorId !== room.hostId) {
      return { error: '只能點擊自己的名字（或由房主協助揭曉）！' };
    }
    if (ladder.revealedIds.includes(targetId)) return { ok: true };

    ladder.revealedIds.push(targetId);
    ladder.revealedPaths[targetId] = _internal.paths[targetId];
    const exitCol = _internal.endCols[targetId];
    ladder.revealedExits[exitCol] = {
      playerId: targetId,
      isLoser: targetId === _internal.loserId
    };

    if (ladder.revealedIds.length >= ladder.playerOrder.length) {
      const loser = room.players.find((p) => p.id === _internal.loserId);
      finalizeRound(room, _internal.loserId, `${loser.name} 沿梯子走到「買單」出口！`);
    }
    return { ok: true };
  }

  if (action === 'revealAll') {
    if (actorId !== room.hostId) {
      return { error: '只有房主可以點擊「全部揭曉」。' };
    }
    for (const pid of ladder.playerOrder) {
      if (!ladder.revealedIds.includes(pid)) {
        ladder.revealedIds.push(pid);
        ladder.revealedPaths[pid] = _internal.paths[pid];
        const exitCol = _internal.endCols[pid];
        ladder.revealedExits[exitCol] = {
          playerId: pid,
          isLoser: pid === _internal.loserId
        };
      }
    }
    const loser = room.players.find((p) => p.id === _internal.loserId);
    finalizeRound(room, _internal.loserId, `全部路徑揭曉，${loser.name} 命中「買單」出口！`);
    return { ok: true };
  }

  return { error: '無效的爬梯子操作。' };
}

/* ============================================================
 * 2. 轉盤（Wheel）— 一般＆淘汰制皆嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initWheel(eligible, weightMap, wheelMode) {
  const remaining = eligible.map((p) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    displayWeight: weightMap.get(p.id) || 1
  }));

  // 淘汰制先以嚴格精準權重決定最終買單者，其餘人真隨機洗牌作為安全淘汰順序
  const finalLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const escapeQueue = cryptoShuffle(
    eligible.filter((p) => p.id !== finalLoser.id).map((p) => p.id)
  );

  return {
    wheel: {
      mode: wheelMode === 'elimination' ? 'elimination' : 'normal',
      remaining,
      eliminated: [],
      spinning: false,
      spinId: 0,
      currentAngle: 0,
      targetAngle: 0,
      durationMs: 4500,
      lastPicked: null
    },
    _internal: {
      eliminationEscapeQueue: escapeQueue,
      eliminationFinalLoserId: finalLoser.id
    }
  };
}

function actionWheel(room, actorId, action, payload, onAsyncUpdate) {
  const gs = room.gameState;
  const { wheel, _internal } = gs;

  if (action === 'setMode') {
    if (actorId !== room.hostId) return { error: '只有房主可切換轉盤模式。' };
    if (wheel.spinning || wheel.eliminated.length > 0) {
      return { error: '轉盤進行中無法切換模式。' };
    }
    const nextMode = payload.mode === 'elimination' ? 'elimination' : 'normal';
    wheel.mode = nextMode;
    room.matchConfig.wheelMode = nextMode;
    return { ok: true };
  }

  if (action === 'spin') {
    if (wheel.spinning) return { error: '轉盤正在旋轉中！' };
    if (wheel.remaining.length < 2) return { error: '剩餘人數不足。' };

    let pickedIdx;
    if (wheel.mode === 'elimination') {
      const nextEscapeId = _internal.eliminationEscapeQueue.shift();
      pickedIdx = wheel.remaining.findIndex((seg) => seg.id === nextEscapeId);
      if (pickedIdx === -1) {
        pickedIdx = wheel.remaining.findIndex(
          (seg) => seg.id !== _internal.eliminationFinalLoserId
        );
        if (pickedIdx === -1) pickedIdx = 0;
      }
    } else {
      const weights = wheel.remaining.map((seg) => gs.effectiveWeights[seg.id] ?? 1);
      pickedIdx = weightedPickIndex(weights);
    }

    const pickedSeg = wheel.remaining[pickedIdx];

    const totalDisplay = wheel.remaining.reduce((s, x) => s + x.displayWeight, 0);
    let accDeg = 0;
    for (let i = 0; i < pickedIdx; i++) {
      accDeg += (wheel.remaining[i].displayWeight / totalDisplay) * 360;
    }
    const segSpan = (pickedSeg.displayWeight / totalDisplay) * 360;
    const innerOffset = segSpan * (0.18 + cryptoFloat() * 0.64);
    const stopAngleOnWheel = accDeg + innerOffset;

    const desiredMod = (360 - (stopAngleOnWheel % 360)) % 360;
    const baseMod = ((wheel.currentAngle % 360) + 360) % 360;
    let delta = desiredMod - baseMod;
    if (delta <= 0) delta += 360;
    const extraTurns = cryptoInt(5, 8) * 360;
    const targetAngle = wheel.currentAngle + extraTurns + delta;

    wheel.spinning = true;
    wheel.spinId += 1;
    wheel.targetAngle = Number(targetAngle.toFixed(2));
    wheel.durationMs = cryptoInt(4200, 4800);
    wheel.lastPicked = null;
    gs.status = 'animating';

    const capturedSpinId = wheel.spinId;
    const capturedRound = gs.roundNumber;

    setTimeout(() => {
      if (!room.gameState || room.gameState.roundNumber !== capturedRound) return;
      if (room.gameState.gameType !== 'wheel') return;
      if (room.gameState.wheel.spinId !== capturedSpinId) return;

      const w = room.gameState.wheel;
      w.spinning = false;
      w.currentAngle = w.targetAngle;
      w.lastPicked = pickedSeg;

      if (w.mode === 'normal') {
        finalizeRound(room, pickedSeg.id, `指針停在 ${pickedSeg.name}！`);
      } else {
        w.eliminated.push(pickedSeg);
        w.remaining = w.remaining.filter((x) => x.id !== pickedSeg.id);
        if (w.remaining.length === 1) {
          const survivor = w.remaining[0];
          finalizeRound(
            room,
            survivor.id,
            `淘汰制決戰！最後留下的 ${survivor.name} 買單！`
          );
        } else {
          room.gameState.status = 'playing';
        }
      }
      if (onAsyncUpdate) onAsyncUpdate();
    }, wheel.durationMs + 250);

    return { ok: true };
  }

  return { error: '無效的轉盤操作。' };
}

/* ============================================================
 * 3. 抽牌（Cards）— 牌數嚴格等於參與人數，條件機率嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initCards(eligible) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  // 嚴格對應參與人數：3 人玩就是 3 張牌
  const cardCount = eligible.length;
  const cards = Array.from({ length: cardCount }, (_, idx) => ({
    index: idx,
    flipped: false,
    flippedBy: null,
    kind: null, // 'safe' | 'loser'
    label: null
  }));

  return {
    cards: {
      turnOrder,
      turnIndex: 0,
      items: cards,
      lastLog: `共 ${cardCount} 張牌對應 ${cardCount} 位玩家，內藏 1 張「買單」牌，輪流翻開！`
    },
    _internal: {}
  };
}

function actionCards(room, actorId, action, payload) {
  const gs = room.gameState;
  const { cards } = gs;

  if (action !== 'flipCard') return { error: '無效的抽牌操作。' };
  const idx = Number(payload.cardIndex);
  const card = cards.items[idx];
  if (!card || card.flipped) return { error: '這張牌已經翻開或無效。' };

  const currentPid = cards.turnOrder[cards.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const curPlayer = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${curPlayer?.name || '下一位'} 翻牌！` };
  }

  const actorPlayer = room.players.find((p) => p.id === currentPid);

  // 嚴格無偏條件機率：P(當前玩家翻中買單 | 前面皆免單) = w_i / Σ(尚未翻牌玩家權重)
  const remainingPids = cards.turnOrder.slice(cards.turnIndex);
  const remainingTotalWeight = remainingPids.reduce(
    (sum, pid) => sum + (gs.effectiveWeights[pid] ?? 1),
    0
  );
  const myWeight = gs.effectiveWeights[currentPid] ?? 1;
  const isLast = remainingPids.length === 1;
  const hitProb = isLast
    ? 1
    : remainingTotalWeight > 0
      ? myWeight / remainingTotalWeight
      : 1 / remainingPids.length;

  card.flipped = true;
  card.flippedBy = currentPid;

  if (isLast || cryptoFloat() < hitProb) {
    card.kind = 'loser';
    card.label = '💸 買單！';
    cards.lastLog = `💥 ${actorPlayer.name} 翻到了「買單」牌！`;
    for (const c of cards.items) {
      if (!c.flipped) {
        c.kind = 'safe';
        c.label = '免單';
      }
    }
    finalizeRound(
      room,
      currentPid,
      `${actorPlayer.name} 翻到了牌堆中唯一一張「買單」牌！`
    );
    return { ok: true };
  }

  card.kind = 'safe';
  card.label = '免單';
  cards.lastLog = `😮‍💨 ${actorPlayer.name} 翻出「免單」，安全過關！`;
  cards.turnIndex += 1;
  return { ok: true };
}

/* ============================================================
 * 4. 終極密碼（Password）— 純猜數字，不套用倍率／餐費
 * ============================================================ */
function initPassword(eligible, passwordMax) {
  const max = [30, 50, 100, 200, 500].includes(Number(passwordMax))
    ? Number(passwordMax)
    : 100;
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const secret = cryptoInt(1, max);

  return {
    password: {
      min: 1,
      max,
      initialMax: max,
      turnOrder,
      turnIndex: 0,
      logs: [],
      hint: '依序猜測縮小區間，猜中隱藏密碼的人買單（此玩法不套用倍率與餐費）。'
    },
    _internal: {
      secret
    }
  };
}

function actionPassword(room, actorId, action, payload) {
  const gs = room.gameState;
  const { password, _internal } = gs;

  if (action === 'setRange') {
    if (actorId !== room.hostId) return { error: '只有房主可以變更密碼範圍。' };
    if (password.logs.length > 0) return { error: '已經開始猜測，請重新出題後變更。' };
    const nextMax = Number(payload.max);
    if (![30, 50, 100, 200, 500].includes(nextMax)) return { error: '無效的範圍。' };
    room.matchConfig.passwordMax = nextMax;
    password.min = 1;
    password.max = nextMax;
    password.initialMax = nextMax;
    _internal.secret = cryptoInt(1, nextMax);
    return { ok: true };
  }

  if (action !== 'guess') return { error: '無效的終極密碼操作。' };
  const currentPid = password.turnOrder[password.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 猜數字！` };
  }

  const guess = Math.floor(Number(payload.number));
  if (!Number.isFinite(guess) || guess < password.min || guess > password.max) {
    return { error: `請輸入 ${password.min} 到 ${password.max} 之間的整數！` };
  }

  const player = room.players.find((p) => p.id === currentPid);

  if (guess === _internal.secret) {
    password.logs.unshift({
      playerId: currentPid,
      playerName: player.name,
      playerColor: player.color,
      guess,
      hit: true,
      note: '💥 命中終極密碼！'
    });
    password.revealedSecret = _internal.secret;
    finalizeRound(room, currentPid, `${player.name} 猜中了終極密碼「${guess}」！`);
    return { ok: true };
  }

  if (guess < _internal.secret) {
    password.min = Math.max(password.min, guess + 1);
  } else {
    password.max = Math.min(password.max, guess - 1);
  }

  password.logs.unshift({
    playerId: currentPid,
    playerName: player.name,
    playerColor: player.color,
    guess,
    hit: false,
    note: `範圍縮小為 ${password.min} ～ ${password.max}`
  });

  password.turnIndex = (password.turnIndex + 1) % password.turnOrder.length;
  password.hint = `目前安全區間：${password.min} 到 ${password.max}`;
  return { ok: true };
}

/* ============================================================
 * 5. 骰子比大小（Dice）— 真實骰點分佈 + 嚴格無偏權重 P(i) = w_i / Σw
 * ============================================================ */
function generateWeightedDiceBatch(activePlayers, weightMap) {
  // 產生 N 組真實 2 顆 6 面骰點數，確保點數分佈完全自然（2~12 點、7 點最常見）
  const rawRolls = activePlayers.map(() => {
    const d1 = cryptoInt(1, 6);
    const d2 = cryptoInt(1, 6);
    return { d1, d2, total: d1 + d2 };
  });

  const minTotal = Math.min(...rawRolls.map((r) => r.total));
  const minRolls = rawRolls.filter((r) => r.total === minTotal);
  const otherRolls = cryptoShuffle(rawRolls.filter((r) => r.total > minTotal));

  // 依嚴格權重無放回抽出獲得最小點數組的玩家（若平手則抽出對應人數進延長賽）
  const minWinners = weightedPickPlayers(activePlayers, weightMap, minRolls.length);
  const minWinnerIds = new Set(minWinners.map((p) => p.id));
  const otherPlayers = cryptoShuffle(activePlayers.filter((p) => !minWinnerIds.has(p.id)));

  const assigned = {};
  minWinners.forEach((p, idx) => {
    assigned[p.id] = minRolls[idx];
  });
  otherPlayers.forEach((p, idx) => {
    assigned[p.id] = otherRolls[idx];
  });
  return assigned;
}

function initDice(eligible, weightMap) {
  const preRolled = generateWeightedDiceBatch(eligible, weightMap);
  return {
    dice: {
      tieBreakerRound: 0,
      activeIds: eligible.map((p) => p.id),
      rolls: {},
      log: '每人擲兩顆骰子，總和最小者中獎（已依餐費與倍率加權，平手進延長賽）！'
    },
    _internal: {
      preRolled
    }
  };
}

function evaluateDiceIfComplete(room) {
  const gs = room.gameState;
  const { dice, _internal } = gs;
  const allRolled = dice.activeIds.every((id) => Boolean(dice.rolls[id]));
  if (!allRolled) return;

  const entries = dice.activeIds.map((id) => ({ id, total: dice.rolls[id].total }));
  const minScore = Math.min(...entries.map((e) => e.total));
  const tied = entries.filter((e) => e.total === minScore);

  if (tied.length === 1) {
    const loser = room.players.find((p) => p.id === tied[0].id);
    finalizeRound(room, loser.id, `${loser.name} 只擲出 ${minScore} 點，全場最小！`);
  } else {
    dice.tieBreakerRound += 1;
    dice.activeIds = tied.map((t) => t.id);
    dice.rolls = {};
    const tiedPlayers = dice.activeIds
      .map((id) => room.players.find((p) => p.id === id))
      .filter(Boolean);
    const weightMap = new Map(Object.entries(gs.effectiveWeights));
    _internal.preRolled = generateWeightedDiceBatch(tiedPlayers, weightMap);

    const names = tiedPlayers.map((p) => p.name).join('、');
    dice.log = `🔥 ${names} 同為 ${minScore} 點平手！進入第 ${dice.tieBreakerRound} 輪延長賽！`;
  }
}

function actionDice(room, actorId, action, payload) {
  const gs = room.gameState;
  const { dice, _internal } = gs;

  if (action === 'rollOne') {
    const targetId = payload.playerId || actorId;
    if (!dice.activeIds.includes(targetId)) {
      return { error: '該玩家不在本輪擲骰名單內。' };
    }
    if (!canActForPlayer(room, actorId, targetId)) {
      return { error: '請由該玩家本人在自己裝置擲骰（或房主代打）！' };
    }
    if (dice.rolls[targetId]) return { ok: true };

    dice.rolls[targetId] = _internal.preRolled[targetId] || {
      d1: cryptoInt(1, 6),
      d2: cryptoInt(1, 6),
      total: 0
    };
    dice.rolls[targetId].total = dice.rolls[targetId].d1 + dice.rolls[targetId].d2;
    evaluateDiceIfComplete(room);
    return { ok: true };
  }

  if (action === 'rollAll') {
    if (actorId !== room.hostId) {
      return { error: '只有房主可以點擊「全部一起擲」。' };
    }
    for (const pid of dice.activeIds) {
      if (!dice.rolls[pid]) {
        const roll = _internal.preRolled[pid] || {
          d1: cryptoInt(1, 6),
          d2: cryptoInt(1, 6)
        };
        dice.rolls[pid] = { d1: roll.d1, d2: roll.d2, total: roll.d1 + roll.d2 };
      }
    }
    evaluateDiceIfComplete(room);
    return { ok: true };
  }

  return { error: '無效的骰子操作。' };
}

/* ============================================================
 * 6. 賽馬（Horse Race）— 多人即時按鈕比手速衝刺！
 * ============================================================ */
function initHorse(eligible, weightMap) {
  const avgW =
    eligible.reduce((s, p) => s + (weightMap.get(p.id) || 1), 0) /
    Math.max(1, eligible.length);

  const positions = {};
  const taps = {};
  const stepSizes = {};

  for (const p of eligible) {
    positions[p.id] = 0;
    taps[p.id] = 0;
    const w = weightMap.get(p.id) || 1;
    const ratio = avgW > 0 ? w / avgW : 1;
    // 基礎每點一下前進 3.2%；餐費／倍率越高負重微增（範圍鎖定 2.3% ~ 4.3% 保持手速逆轉樂趣）
    const step = Math.min(4.3, Math.max(2.3, 3.2 / Math.pow(ratio, 0.25)));
    stepSizes[p.id] = Number(step.toFixed(2));
  }

  return {
    horse: {
      phase: 'ready', // 'ready' | 'racing' | 'finished'
      racers: eligible.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isLocalProxy: p.isLocalProxy,
        stepSize: stepSizes[p.id]
      })),
      positions,
      taps,
      rankings: [],
      startedAt: null
    },
    _internal: {
      lastTapAt: {},
      stepSizes
    }
  };
}

function advanceHorseRacer(room, gs, targetId, ignoreThrottle = false) {
  const { horse, _internal } = gs;
  if (horse.phase !== 'racing') return false;
  if (horse.rankings.includes(targetId)) return false;

  const now = Date.now();
  if (!ignoreThrottle) {
    const last = _internal.lastTapAt[targetId] || 0;
    // 50ms 節流（最高每秒 20 下，完全容納人類極限手速，防止腳本外掛）
    if (now - last < 50) return false;
    _internal.lastTapAt[targetId] = now;
  }

  const step = _internal.stepSizes[targetId] || 3.2;
  const nextPos = Math.min(100, Number(((horse.positions[targetId] || 0) + step).toFixed(2)));
  horse.positions[targetId] = nextPos;
  horse.taps[targetId] = (horse.taps[targetId] || 0) + 1;

  if (nextPos >= 100 && !horse.rankings.includes(targetId)) {
    horse.rankings.push(targetId);
  }

  // 當倒數第 2 匹馬也衝線，只剩最後 1 匹未過線時，立刻判定最後一名買單！
  if (horse.rankings.length >= horse.racers.length - 1) {
    const remaining = horse.racers.filter((r) => !horse.rankings.includes(r.id));
    if (remaining.length > 0) {
      remaining.sort((a, b) => (horse.positions[b.id] || 0) - (horse.positions[a.id] || 0));
      for (const r of remaining) {
        horse.rankings.push(r.id);
      }
    }
    horse.phase = 'finished';
    const loserId = horse.rankings[horse.rankings.length - 1];
    const loser = room.players.find((p) => p.id === loserId);
    finalizeRound(
      room,
      loserId,
      `比手速賽馬結束！${loser.name}（共按 ${horse.taps[loserId] || 0} 下）最後墊底買單！`
    );
  }
  return true;
}

function actionHorse(room, actorId, action, payload, onAsyncUpdate) {
  const gs = room.gameState;
  const { horse } = gs;

  if (action === 'startRace') {
    if (horse.phase !== 'ready') return { error: '比賽已經開始了！' };
    horse.phase = 'racing';
    horse.startedAt = Date.now();

    // 若場上有同機代打玩家，自動以中等隨機手速推進（讓單人試玩或代打也能順暢競賽）
    const proxyRacers = horse.racers.filter((r) => r.isLocalProxy);
    if (proxyRacers.length > 0) {
      clearRoomTimers(room);
      const capturedRound = gs.roundNumber;
      room._horseBotTimer = setInterval(() => {
        if (
          !room.gameState ||
          room.gameState.roundNumber !== capturedRound ||
          room.gameState.gameType !== 'horse' ||
          room.gameState.horse.phase !== 'racing'
        ) {
          clearRoomTimers(room);
          return;
        }
        let moved = false;
        for (const r of proxyRacers) {
          if (room.gameState.horse.phase !== 'racing') break;
          if (!room.gameState.horse.rankings.includes(r.id) && cryptoFloat() < 0.72) {
            if (advanceHorseRacer(room, room.gameState, r.id, true)) {
              moved = true;
            }
          }
        }
        if (moved && onAsyncUpdate) {
          onAsyncUpdate();
        }
      }, 240);
    }

    return { ok: true };
  }

  if (action === 'tap') {
    if (horse.phase !== 'racing') return { error: '請先等比賽開跑再狂按！' };
    const targetId = payload.playerId || actorId;
    if (!horse.racers.some((r) => r.id === targetId)) {
      return { error: '您不在本局賽馬名單內。' };
    }
    if (!canActForPlayer(room, actorId, targetId)) {
      return { error: '只能幫自己的馬按衝刺喔！' };
    }
    advanceHorseRacer(room, gs, targetId, false);
    return { ok: true };
  }

  return { error: '無效的賽馬操作。' };
}

/* ============================================================
 * 7. 炸彈傳遞（Bomb Pass）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initBomb(eligible, weightMap) {
  const order = cryptoShuffle(eligible.map((p) => p.id));
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const targetIndex = order.indexOf(targetLoser.id);

  // 計算從起點 0 傳到 targetIndex 的步數，再加上 1～2 圈（確保至少傳遞 2 次以上）
  const extraLaps = cryptoInt(1, 2);
  let explodeAtPass = extraLaps * order.length + targetIndex + 1;
  if (explodeAtPass < 3) {
    explodeAtPass += order.length;
  }

  return {
    bomb: {
      order,
      holderIndex: 0,
      holderId: order[0],
      passCount: 0,
      heatLevel: 0,
      exploded: false,
      lastLog: '炸彈引信已點燃，快點擊「傳出去」！'
    },
    _internal: {
      explodeAtPass,
      targetLoserId: targetLoser.id
    }
  };
}

function actionBomb(room, actorId, action) {
  const gs = room.gameState;
  const { bomb, _internal } = gs;
  if (action !== 'passBomb') return { error: '無效的炸彈操作。' };

  const holderId = bomb.holderId;
  if (!canActForPlayer(room, actorId, holderId)) {
    const holder = room.players.find((p) => p.id === holderId);
    return { error: `炸彈現在在 ${holder?.name || '別人'} 手上！` };
  }

  const holder = room.players.find((p) => p.id === holderId);
  bomb.passCount += 1;

  if (bomb.passCount >= _internal.explodeAtPass) {
    bomb.exploded = true;
    bomb.heatLevel = 3;
    bomb.lastLog = `💥 轟隆！！炸彈在 ${holder.name} 手中爆炸了！`;
    finalizeRound(room, holderId, `第 ${bomb.passCount} 次傳遞時，炸彈在 ${holder.name} 手中引爆！`);
    return { ok: true };
  }

  const nextIdx = (bomb.holderIndex + 1) % bomb.order.length;
  bomb.holderIndex = nextIdx;
  bomb.holderId = bomb.order[nextIdx];
  const nextHolder = room.players.find((p) => p.id === bomb.holderId);

  const heatRatio = bomb.passCount / Math.max(1, _internal.explodeAtPass);
  bomb.heatLevel = heatRatio > 0.72 ? 3 : heatRatio > 0.45 ? 2 : heatRatio > 0.22 ? 1 : 0;
  bomb.lastLog = `💨 ${holder.name} 成功把炸彈傳給了 ${nextHolder.name}！`;
  return { ok: true };
}

/* ============================================================
 * 8. 鱷魚拔牙（Crocodile Teeth）— 10 顆牙、嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initCrocodile(eligible, weightMap) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const toothCount = 10;
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const loserTurnIdx = turnOrder.indexOf(targetLoser.id);

  // 列出 10 顆牙內所有輪到 targetLoser 按壓的步數（1-based），真隨機挑 1 步作為咬合點
  const candidateSteps = [];
  for (let step = 1; step <= toothCount; step++) {
    if ((step - 1) % turnOrder.length === loserTurnIdx) {
      candidateSteps.push(step);
    }
  }
  const biteStep = candidateSteps[cryptoInt(0, candidateSteps.length - 1)] || 1;

  return {
    crocodile: {
      turnOrder,
      turnIndex: 0,
      toothCount,
      teeth: Array.from({ length: toothCount }, (_, i) => ({
        index: i,
        pressed: false,
        pressedBy: null,
        bit: false
      })),
      bitten: false,
      lastLog: '🐊 輪流按壓鱷魚的 10 顆牙齒，觸發咬下的人買單！'
    },
    _internal: {
      biteStep,
      pressedCount: 0
    }
  };
}

function actionCrocodile(room, actorId, action, payload) {
  const gs = room.gameState;
  const { crocodile, _internal } = gs;
  if (action !== 'pressTooth') return { error: '無效的鱷魚拔牙操作。' };

  const currentPid = crocodile.turnOrder[crocodile.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 按牙齒！` };
  }

  const idx = Number(payload.toothIndex);
  const tooth = crocodile.teeth[idx];
  if (!tooth || tooth.pressed) return { error: '這顆牙齒已經被按過了！' };

  const player = room.players.find((p) => p.id === currentPid);
  tooth.pressed = true;
  tooth.pressedBy = currentPid;
  _internal.pressedCount += 1;

  if (_internal.pressedCount >= _internal.biteStep) {
    tooth.bit = true;
    crocodile.bitten = true;
    crocodile.lastLog = `🐊 喀嚓！！${player.name} 按到第 ${idx + 1} 顆牙，被鱷魚咬住！`;
    finalizeRound(room, currentPid, `${player.name} 按下第 ${idx + 1} 顆牙齒，觸發鱷魚咬合！`);
    return { ok: true };
  }

  crocodile.lastLog = `😮‍💨 ${player.name} 按下第 ${idx + 1} 顆牙，安全沒事！`;
  crocodile.turnIndex = (crocodile.turnIndex + 1) % crocodile.turnOrder.length;
  return { ok: true };
}

/* ============================================================
 * 9. 刮刮樂（Scratch Card）— 嚴格無偏條件機率即時抽獎 P(i) = w_i / Σw
 * ============================================================ */
function initScratch(eligible) {
  return {
    scratch: {
      cards: eligible.map((p) => ({
        playerId: p.id,
        playerName: p.name,
        playerColor: p.color,
        scratched: false,
        outcome: null
      })),
      loserFound: false
    },
    _internal: {}
  };
}

function revealSingleScratchCard(room, gs, targetId) {
  const { scratch } = gs;
  const card = scratch.cards.find((c) => c.playerId === targetId);
  if (!card || card.scratched) return false;

  const unscratched = scratch.cards.filter((c) => !c.scratched);
  card.scratched = true;

  if (scratch.loserFound) {
    card.outcome = 'safe';
    return true;
  }

  if (unscratched.length === 1) {
    card.outcome = 'loser';
    scratch.loserFound = true;
  } else {
    const myWeight = gs.effectiveWeights[targetId] ?? 1;
    const totalRemainingWeight = unscratched.reduce(
      (sum, c) => sum + (gs.effectiveWeights[c.playerId] ?? 1),
      0
    );
    const prob = totalRemainingWeight > 0 ? myWeight / totalRemainingWeight : 1 / unscratched.length;
    if (cryptoFloat() < prob) {
      card.outcome = 'loser';
      scratch.loserFound = true;
    } else {
      card.outcome = 'safe';
    }
  }

  if (card.outcome === 'loser') {
    for (const c of scratch.cards) {
      if (!c.scratched) {
        c.scratched = true;
        c.outcome = 'safe';
      }
    }
    finalizeRound(room, targetId, `${card.playerName} 刮開銀漆，出現「💸 買單」！`);
  }
  return true;
}

function actionScratch(room, actorId, action, payload) {
  const gs = room.gameState;
  const { scratch } = gs;

  if (action === 'scratchReveal') {
    const targetId = payload.playerId || actorId;
    if (!canActForPlayer(room, actorId, targetId) && actorId !== room.hostId) {
      return { error: '請刮開您自己的刮刮卡！' };
    }
    revealSingleScratchCard(room, gs, targetId);
    return { ok: true };
  }

  if (action === 'scratchRevealAll') {
    if (actorId !== room.hostId) {
      return { error: '只有房主可以點擊「全部刮開」。' };
    }
    const order = cryptoShuffle(
      scratch.cards.filter((c) => !c.scratched).map((c) => c.playerId)
    );
    for (const pid of order) {
      if (gs.status === 'finished') break;
      revealSingleScratchCard(room, gs, pid);
    }
    return { ok: true };
  }

  return { error: '無效的刮刮樂操作。' };
}

export function sanitizeGameState(gs) {
  if (!gs) return null;
  const copy = {
    roundId: gs.roundId,
    gameType: gs.gameType,
    gameName: gs.gameName,
    gameIcon: gs.gameIcon,
    status: gs.status,
    roundNumber: gs.roundNumber,
    eligibleIds: gs.eligibleIds,
    result: gs.result
  };

  if (gs.ladder) copy.ladder = gs.ladder;
  if (gs.wheel) copy.wheel = gs.wheel;
  if (gs.cards) copy.cards = gs.cards;
  if (gs.password) copy.password = gs.password;
  if (gs.dice) copy.dice = gs.dice;
  if (gs.horse) copy.horse = gs.horse;
  if (gs.bomb) copy.bomb = gs.bomb;
  if (gs.crocodile) copy.crocodile = gs.crocodile;
  if (gs.scratch) copy.scratch = gs.scratch;

  return copy;
}
