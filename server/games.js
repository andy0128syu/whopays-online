import {
  cryptoFloat,
  cryptoInt,
  cryptoShuffle,
  generateRoundId,
  computeEffectiveWeights,
  weightedPickIndex,
  weightedPickPlayers
} from './randomEngine.js';
import { settlePayment } from './settlement.js';
import { GAME_LIST, purgeLeavingPlayers } from './roomStore.js';

// 各種「等人」的上限時間（毫秒），避免離線或發呆的玩家卡住整局
export const GAME_TIMINGS = {
  choiceMs: 20000, // 猜拳／少數決：第一個人選好後，其他人的倒數
  offlineChoiceMs: 5000, // 只剩離線玩家未選時
  autoChoiceMs: 1500, // 場上只剩代打或離線玩家時
  reflexMs: 8000, // 閃電搶答：綠燈後多久視為沒按
  raceMs: 60000, // 賽馬：最長比賽時間
  stopwatchGraceMs: 10000 // 盲測讀秒：超過目標秒數多久後強制結算
};

function getGameMeta(gameType) {
  return GAME_LIST.find((g) => g.id === gameType) || GAME_LIST[0];
}

function getEligiblePlayers(room) {
  const nonBirthday = room.players.filter((p) => p.multiplier > 0);
  return nonBirthday.length > 0 ? nonBirthday : room.players;
}

export function clearRoomTimers(room) {
  if (room && room._roundTimer) {
    clearTimeout(room._roundTimer);
    room._roundTimer = null;
  }
  clearChoiceTimer(room);
  if (room && room._horseBotTimer) {
    clearInterval(room._horseBotTimer);
    room._horseBotTimer = null;
  }
  if (room && room._stopwatchBotTimers) {
    for (const t of room._stopwatchBotTimers) clearTimeout(t);
    room._stopwatchBotTimers = [];
  }
  if (room && room._reflexTimers) {
    for (const t of room._reflexTimers) clearTimeout(t);
    room._reflexTimers = [];
  }
}

function clearChoiceTimer(room) {
  if (!room?._choice) return;
  clearTimeout(room._choice.timer);
  room._choice = null;
}

/** 設定整局的保險計時器：時間到且仍是同一局、尚未結束時才執行 */
function setRoundTimer(room, ms, onTimeout, onAsyncUpdate) {
  const gs = room.gameState;
  clearTimeout(room._roundTimer);
  room._roundTimer = setTimeout(() => {
    room._roundTimer = null;
    if (room.gameState !== gs || gs.status === 'finished') return;
    onTimeout(gs);
    if (onAsyncUpdate) onAsyncUpdate();
  }, ms);
}

/** 取得玩家的網路往返延遲（毫秒），上限 500 避免被刻意拉長來佔便宜 */
function getRtt(room, playerId) {
  const rtt = room.players.find((p) => p.id === playerId)?.rtt;
  return Number.isFinite(rtt) ? Math.min(500, Math.max(0, rtt)) : 0;
}

/**
 * 猜拳／少數決的倒數。每次房間狀態變動時呼叫，可重複呼叫。
 * 有人選好後開始倒數，時間到由系統替未選的人隨機選。
 */
export function syncChoiceTimer(room, onAsyncUpdate) {
  const gs = room.gameState;
  const game = gs?.rps || gs?.minority;
  if (!game || gs.status === 'finished') {
    clearChoiceTimer(room);
    return;
  }

  const picks = gs.rps ? game.picks : game.votes;
  const key = `${gs.roundId}:${game.subRound}`;
  if (room._choice && room._choice.key !== key) clearChoiceTimer(room);

  const online = game.activeIds
    .map((id) => room.players.find((p) => p.id === id))
    .filter((p) => p && !p.isLocalProxy && !p.leaving && p.connected);

  let delay = null;
  if (online.length === 0) delay = GAME_TIMINGS.autoChoiceMs;
  else if (Object.keys(picks).length > 0) {
    delay = online.every((p) => picks[p.id])
      ? GAME_TIMINGS.offlineChoiceMs
      : GAME_TIMINGS.choiceMs;
  }

  if (delay === null) {
    clearChoiceTimer(room);
    game.deadlineAt = null;
    return;
  }

  const deadlineAt = Date.now() + delay;
  if (room._choice && room._choice.deadlineAt <= deadlineAt) return;
  clearChoiceTimer(room);
  game.deadlineAt = deadlineAt;
  const timer = setTimeout(() => {
    room._choice = null;
    if (room.gameState !== gs || gs.status === 'finished') return;
    game.deadlineAt = null;
    if (gs.rps) evaluateRpsRound(room, true);
    else evaluateMinorityRound(room, true);
    if (onAsyncUpdate) onAsyncUpdate();
  }, delay);
  room._choice = { key, deadlineAt, timer };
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
  purgeLeavingPlayers(room);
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
    case 'slot':
      specific = initSlot(eligible, weightMap);
      break;
    case 'roulette':
      specific = initRoulette(eligible, weightMap);
      break;
    case 'balloon':
      specific = initBalloon(eligible, weightMap);
      break;
    case 'stopwatch':
      specific = initStopwatch(eligible, weightMap);
      break;
    case 'pirate':
      specific = initPirate(eligible, weightMap);
      break;
    case 'reflex':
      specific = initReflex(eligible);
      break;
    case 'rps':
      specific = initRps(eligible);
      break;
    case 'minesweeper':
      specific = initMinesweeper(eligible, weightMap);
      break;
    case 'highcard':
      specific = initHighcard(eligible, weightMap);
      break;
    case 'minority':
      specific = initMinority(eligible);
      break;
    case 'potion':
      specific = initPotion(eligible, weightMap);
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
  const totalMealCost = room.players.reduce((sum, p) => sum + (p.mealCost || 0), 0);

  let settlement = null;
  if (matchFinished) {
    const usesWeights = getGameMeta(gs.gameType).weighting !== 'none';
    settlement = settlePayment({
      mode: room.matchConfig.payMode,
      loser,
      players: room.players,
      eligibleIds: gs.eligibleIds,
      weights: new Map(
        gs.eligibleIds.map((id) => [id, usesWeights ? (gs.effectiveWeights[id] ?? 1) : 1])
      ),
      totalMealCost
    });
    for (const s of settlement.shares.filter((x) => x.isPayer)) {
      room.totalPayCounts[s.id] = (room.totalPayCounts[s.id] || 0) + 1;
    }

    const now = new Date();
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const hh = String(now.getHours()).padStart(2, '0');
    const min = String(now.getMinutes()).padStart(2, '0');

    room.history.unshift({
      id: `${Date.now()}_${cryptoInt(100, 999)}`,
      timestamp: `${mm}/${dd} ${hh}:${min}`,
      at: now.getTime(),
      totalMealCost,
      settlement,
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
    matchFinished,
    totalMealCost,
    settlement
  };
  purgeLeavingPlayers(room);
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
    case 'slot':
      return actionSlot(room, actorId, action, payload, onAsyncUpdate);
    case 'roulette':
      return actionRoulette(room, actorId, action, payload);
    case 'balloon':
      return actionBalloon(room, actorId, action, payload);
    case 'stopwatch':
      return actionStopwatch(room, actorId, action, payload, onAsyncUpdate);
    case 'pirate':
      return actionPirate(room, actorId, action, payload);
    case 'reflex':
      return actionReflex(room, actorId, action, payload, onAsyncUpdate);
    case 'rps':
      return actionRps(room, actorId, action, payload);
    case 'minesweeper':
      return actionMinesweeper(room, actorId, action, payload);
    case 'highcard':
      return actionHighcard(room, actorId, action, payload);
    case 'minority':
      return actionMinority(room, actorId, action, payload);
    case 'potion':
      return actionPotion(room, actorId, action, payload);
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

    setTimeout(() => {
      if (room.gameState !== gs) return;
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
    finishHorseRace(room, gs);
  }
  return true;
}

/** 未衝線者依目前進度排名，最後一名買單（進度相同時隨機決定先後） */
function finishHorseRace(room, gs) {
  const { horse } = gs;
  const remaining = cryptoShuffle(horse.racers.filter((r) => !horse.rankings.includes(r.id)));
  remaining.sort((a, b) => (horse.positions[b.id] || 0) - (horse.positions[a.id] || 0));
  for (const r of remaining) horse.rankings.push(r.id);

  horse.phase = 'finished';
  const loserId = horse.rankings[horse.rankings.length - 1];
  const loser = room.players.find((p) => p.id === loserId);
  finalizeRound(
    room,
    loserId,
    `比手速賽馬結束！${loser.name}（共按 ${horse.taps[loserId] || 0} 下）最後墊底買單！`
  );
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

    setRoundTimer(room, GAME_TIMINGS.raceMs, () => finishHorseRace(room, gs), onAsyncUpdate);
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
  if (gs.slot) copy.slot = gs.slot;
  if (gs.roulette) copy.roulette = gs.roulette;
  if (gs.balloon) copy.balloon = gs.balloon;
  if (gs.pirate) copy.pirate = gs.pirate;
  if (gs.reflex) copy.reflex = gs.reflex;
  if (gs.minesweeper) copy.minesweeper = gs.minesweeper;
  if (gs.highcard) copy.highcard = gs.highcard;
  if (gs.potion) copy.potion = gs.potion;

  // 猜拳淘汰賽：未開牌前隱藏其他人已出的拳，只透露誰已鎖定
  if (gs.rps) {
    const rps = gs.rps;
    const masked = {};
    for (const pid of Object.keys(rps.picks || {})) {
      masked[pid] = { locked: true };
    }
    copy.rps = {
      ...rps,
      picks: masked
    };
  }

  // 少數決心理戰：未開牌前隱藏其他人選的陣營，只透露誰已投票
  if (gs.minority) {
    const mn = gs.minority;
    const masked = {};
    for (const pid of Object.keys(mn.votes || {})) {
      masked[pid] = { locked: true };
    }
    copy.minority = {
      ...mn,
      votes: masked
    };
  }

  // 盲測讀秒：在尚未全員停錶結算前，隱藏其他人的精準秒數與誤差，只透露誰已鎖定
  if (gs.stopwatch) {
    const sw = gs.stopwatch;
    const isFinished = gs.status === 'finished';
    const maskedRecords = {};
    for (const [pid, rec] of Object.entries(sw.records || {})) {
      maskedRecords[pid] = isFinished
        ? rec
        : { locked: true };
    }
    copy.stopwatch = {
      ...sw,
      records: maskedRecords
    };
  }

  return copy;
}

/* ============================================================
 * 10. 手動急煞拉霸機（Interactive Stop-the-Reels Slot）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initSlot(eligible, weightMap) {
  const loser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const others = eligible.filter((p) => p.id !== loser.id);
  const decoy = others.length > 0 ? others[cryptoInt(0, others.length - 1)] : loser;

  // 決定三軸最終符號：55% 三連線買單、45% 兩連線買單＋一混淆軸（增加前兩軸懸念！）
  let targetReels;
  const loserSym = { id: loser.id, name: loser.name, color: loser.color };
  const decoySym = { id: decoy.id, name: decoy.name, color: decoy.color };
  if (others.length === 0 || cryptoFloat() < 0.55) {
    targetReels = [loserSym, loserSym, loserSym];
  } else {
    targetReels = cryptoShuffle([loserSym, loserSym, decoySym]);
  }

  // 指派 3 位輪流親手按下急煞的玩家（每人負責停 1 軸，人少則循環指派）
  const shuffledOrder = cryptoShuffle(eligible.map((p) => p.id));
  const stoppers = [
    shuffledOrder[0 % shuffledOrder.length],
    shuffledOrder[1 % shuffledOrder.length],
    shuffledOrder[2 % shuffledOrder.length]
  ];

  return {
    slot: {
      phase: 'ready', // 'ready' | 'spinning' | 'finished'
      symbols: eligible.map((p) => ({ id: p.id, name: p.name, color: p.color })),
      stoppers,
      activeReelIndex: 0, // 0, 1, 2
      reels: [null, null, null], // 已急煞鎖定的軸
      lastLog: '拉下拉桿啟動滾輪，接著由 3 位玩家接力親手按下「急煞」停住每一軸！'
    },
    _internal: {
      loserId: loser.id,
      targetReels
    }
  };
}

function actionSlot(room, actorId, action) {
  const gs = room.gameState;
  const { slot, _internal } = gs;

  if (action === 'spin') {
    if (slot.phase !== 'ready') return { error: '拉霸機已經轉動中！' };
    slot.phase = 'spinning';
    slot.activeReelIndex = 0;
    const firstStopper = room.players.find((p) => p.id === slot.stoppers[0]);
    slot.lastLog = `🎰 滾輪全速轉動！請 ${firstStopper?.name || '第一位'} 親手按下「🛑 急煞第 1 軸」！`;
    return { ok: true };
  }

  if (action === 'stopReel') {
    if (slot.phase !== 'spinning') return { error: '請先拉下拉桿開始轉動！' };
    const idx = slot.activeReelIndex;
    if (idx > 2) return { ok: true };

    const stopperId = slot.stoppers[idx];
    if (!canActForPlayer(room, actorId, stopperId) && actorId !== room.hostId) {
      const stopper = room.players.find((p) => p.id === stopperId);
      return { error: `現在輪到 ${stopper?.name || '指定玩家'} 急煞第 ${idx + 1} 軸！` };
    }

    const stopper = room.players.find((p) => p.id === stopperId);
    const landed = _internal.targetReels[idx];
    slot.reels[idx] = landed;
    slot.activeReelIndex = idx + 1;

    if (idx < 2) {
      const nextStopper = room.players.find((p) => p.id === slot.stoppers[idx + 1]);
      const matchHint =
        idx === 1 && slot.reels[0].id === slot.reels[1].id
          ? `🔥 兩軸聽牌【${slot.reels[0].name}】！！`
          : '';
      slot.lastLog = `🛑 ${stopper?.name} 急煞停在【${landed.name}】！${matchHint}換 ${nextStopper?.name} 煞停第 ${idx + 2} 軸！`;
      return { ok: true };
    }

    // 第 3 軸停下，立即結算！
    slot.phase = 'finished';
    const loser = room.players.find((p) => p.id === _internal.loserId) || room.players[0];
    const lineCount = slot.reels.filter((r) => r.id === loser.id).length;
    slot.lastLog = `🎰 三軸全部煞停：【${slot.reels.map((r) => r.name).join('｜')}】！`;
    finalizeRound(
      room,
      loser.id,
      lineCount === 3
        ? `🎰 完美三連線！！拉霸機停在【${loser.name}｜${loser.name}｜${loser.name}】，由你買單！`
        : `🎰 兩連線中獎！！${loser.name} 在拉霸機上出現 ${lineCount} 次（${slot.reels.map((r) => r.name).join('｜')}）！`
    );
    return { ok: true };
  }

  return { error: '無效的拉霸機操作。' };
}

/* ============================================================
 * 11. 俄羅斯輪盤（Russian Roulette）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initRoulette(eligible, weightMap) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const totalChambers = Math.max(6, eligible.length);
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const loserIdx = turnOrder.indexOf(targetLoser.id);

  const candidateSteps = [];
  for (let step = 1; step <= totalChambers; step++) {
    if ((step - 1) % turnOrder.length === loserIdx) {
      candidateSteps.push(step);
    }
  }
  const fatalStep = candidateSteps[cryptoInt(0, candidateSteps.length - 1)] || 1;

  return {
    roulette: {
      turnOrder,
      turnIndex: 0,
      totalChambers,
      chambers: Array.from({ length: totalChambers }, (_, i) => ({
        index: i,
        fired: false,
        hit: false,
        firedBy: null
      })),
      firedCount: 0,
      spinCount: 0,
      exploded: false,
      lastLog: `🔫 ${totalChambers} 發左輪彈巢內藏 1 顆實彈，輪流選擇「直接扣板機」或「重轉彈巢再扣」！`
    },
    _internal: {
      fatalStep
    }
  };
}

function actionRoulette(room, actorId, action) {
  const gs = room.gameState;
  const { roulette, _internal } = gs;
  if (action !== 'pull' && action !== 'spinAndPull') {
    return { error: '無效的俄羅斯輪盤操作。' };
  }

  const currentPid = roulette.turnOrder[roulette.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 扣板機！` };
  }

  const player = room.players.find((p) => p.id === currentPid);
  const didSpin = action === 'spinAndPull';
  if (didSpin) roulette.spinCount += 1;

  const slotIdx = roulette.firedCount;
  roulette.firedCount += 1;
  const chamber = roulette.chambers[slotIdx];
  if (chamber) {
    chamber.fired = true;
    chamber.firedBy = currentPid;
  }

  if (roulette.firedCount >= _internal.fatalStep) {
    if (chamber) chamber.hit = true;
    roulette.exploded = true;
    roulette.lastLog = `💥 碰！！${player.name}${didSpin ? '重轉彈巢後' : ''}扣下第 ${roulette.firedCount} 發，擊中實彈！`;
    finalizeRound(
      room,
      currentPid,
      `${player.name} 在第 ${roulette.firedCount} / ${roulette.totalChambers} 發扣下板機，擊發實彈買單！`
    );
    return { ok: true };
  }

  roulette.lastLog = `😮‍💨 咔嗒！${player.name}${didSpin ? '重轉彈巢後' : ''}擊發空包彈（剩餘 ${roulette.totalChambers - roulette.firedCount} 發）！`;
  roulette.turnIndex = (roulette.turnIndex + 1) % roulette.turnOrder.length;
  return { ok: true };
}

/* ============================================================
 * 12. 充氣爆氣球（Balloon Pump）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initBalloon(eligible, weightMap) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const minSafePumps = cryptoInt(
    Math.max(3, eligible.length),
    Math.max(5, eligible.length * 2)
  );
  const hardCapPumps = minSafePumps + eligible.length * 2;

  return {
    balloon: {
      turnOrder,
      turnIndex: 0,
      pumps: 0,
      pressure: 10, // 視覺壓力百分比 10..100
      popped: false,
      lastLog: '🎈 輪流選擇打氣 1～3 下！敢多打幾下就能逼死下一位，但小心當場撐爆！'
    },
    _internal: {
      targetLoserId: targetLoser.id,
      minSafePumps,
      hardCapPumps
    }
  };
}

function actionBalloon(room, actorId, action, payload) {
  const gs = room.gameState;
  const { balloon, _internal } = gs;
  if (action !== 'pump') return { error: '無效的氣球操作。' };

  const currentPid = balloon.turnOrder[balloon.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 打氣！` };
  }

  const count = Math.max(1, Math.min(3, Math.floor(Number(payload.count) || 1)));
  const player = room.players.find((p) => p.id === currentPid);
  balloon.pumps += count;

  // 若輪到預定目標且已過安全門檻，依本次打氣數（1/2/3下）給予遞增當場引爆率，達上限必爆
  let shouldPop = false;
  if (currentPid === _internal.targetLoserId && balloon.pumps >= _internal.minSafePumps) {
    if (balloon.pumps >= _internal.hardCapPumps) {
      shouldPop = true;
    } else {
      const popChance = count === 3 ? 0.95 : count === 2 ? 0.8 : 0.65;
      if (cryptoFloat() < popChance) {
        shouldPop = true;
      }
    }
  }

  if (shouldPop) {
    balloon.popped = true;
    balloon.pressure = 100;
    balloon.lastLog = `💥 砰！！${player.name} 狠心打氣 ${count} 下，氣球當場爆裂！`;
    finalizeRound(
      room,
      currentPid,
      `累積打氣第 ${balloon.pumps} 下時，氣球在 ${player.name} 手中「砰」一聲撐爆！`
    );
    return { ok: true };
  }

  // 安全膨脹，最高停在 93% 劇烈抖動
  const ratio = balloon.pumps / Math.max(1, _internal.hardCapPumps);
  balloon.pressure = Math.min(93, Math.round(12 + ratio * 81));
  balloon.lastLog = `💨 ${player.name} 打了 ${count} 下氣球還沒爆（累計 ${balloon.pumps} 下）！`;
  balloon.turnIndex = (balloon.turnIndex + 1) % balloon.turnOrder.length;
  return { ok: true };
}

/* ============================================================
 * 13. 盲測讀秒挑戰（Stop the Clock）— 技巧對決＋餐費影響遮蔽秒數
 * ============================================================ */
const STOPWATCH_TARGETS = [5.0, 6.66, 7.77, 8.88, 10.0];

function initStopwatch(eligible, weightMap) {
  const targetSec = STOPWATCH_TARGETS[cryptoInt(0, STOPWATCH_TARGETS.length - 1)];
  const avgW =
    eligible.reduce((s, p) => s + (weightMap.get(p.id) || 1), 0) /
    Math.max(1, eligible.length);

  const hideAtMap = {};
  for (const p of eligible) {
    const w = weightMap.get(p.id) || 1;
    const ratio = avgW > 0 ? w / avgW : 1;
    // 基準在目標秒數 32% 處隱藏；權重越高越早遮蔽（最低 1.0 秒），越低越晚遮蔽（最高目標的 55%）
    const rawHide = (targetSec * 0.34) / Math.pow(ratio, 0.35);
    hideAtMap[p.id] = Number(Math.min(targetSec * 0.55, Math.max(1.0, rawHide)).toFixed(2));
  }

  return {
    stopwatch: {
      phase: 'ready', // 'ready' | 'running' | 'finished'
      targetSec,
      hideAtMap,
      startedAt: null,
      participants: eligible.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isLocalProxy: p.isLocalProxy
      })),
      records: {} // { [pid]: { elapsedSec, diffSec } }
    },
    _internal: {}
  };
}

function finalizeStopwatchIfComplete(room, force = false) {
  const gs = room.gameState;
  const { stopwatch } = gs;
  if (stopwatch.phase !== 'running') return;

  const allDone = stopwatch.participants.every((p) => Boolean(stopwatch.records[p.id]));
  if (!allDone && !force) return;

  // 若強制收尾，尚未停錶者以當前時間結算
  const nowSec = Number(((Date.now() - stopwatch.startedAt) / 1000).toFixed(2));
  for (const p of stopwatch.participants) {
    if (!stopwatch.records[p.id]) {
      const diff = Number(Math.abs(nowSec - stopwatch.targetSec).toFixed(2));
      stopwatch.records[p.id] = { elapsedSec: nowSec, diffSec: diff };
    }
  }

  // 找出誤差最遠者（若誤差完全相同，依有效權重抽樣決定）
  const entries = stopwatch.participants.map((p) => ({
    id: p.id,
    name: p.name,
    ...stopwatch.records[p.id]
  }));
  const maxDiff = Math.max(...entries.map((e) => e.diffSec));
  const worst = entries.filter((e) => e.diffSec === maxDiff);

  let loserEntry = worst[0];
  if (worst.length > 1) {
    const wMap = new Map(Object.entries(gs.effectiveWeights || {}));
    const picked = weightedPickPlayers(worst, wMap, 1)[0];
    loserEntry = picked || worst[0];
  }

  stopwatch.phase = 'finished';
  finalizeRound(
    room,
    loserEntry.id,
    `目標 ${stopwatch.targetSec.toFixed(2)} 秒！${loserEntry.name} 停在 ${loserEntry.elapsedSec.toFixed(2)} 秒（誤差 ${loserEntry.diffSec.toFixed(2)} 秒，全場最不準）！`
  );
}

function actionStopwatch(room, actorId, action, payload, onAsyncUpdate) {
  const gs = room.gameState;
  const { stopwatch } = gs;

  if (action === 'setTarget') {
    if (actorId !== room.hostId) return { error: '只有房主可以變更目標秒數。' };
    if (stopwatch.phase !== 'ready') return { error: '計時已經開始，無法變更目標秒數。' };
    const nextSec = Number(payload.targetSec);
    if (!STOPWATCH_TARGETS.includes(nextSec)) return { error: '無效的目標秒數。' };
    stopwatch.targetSec = nextSec;
    // 依新目標重算遮蔽時間
    const eligible = room.players.filter((p) => gs.eligibleIds.includes(p.id));
    const avgW =
      eligible.reduce((s, p) => s + (gs.effectiveWeights[p.id] || 1), 0) /
      Math.max(1, eligible.length);
    for (const p of eligible) {
      const w = gs.effectiveWeights[p.id] || 1;
      const ratio = avgW > 0 ? w / avgW : 1;
      const rawHide = (nextSec * 0.34) / Math.pow(ratio, 0.35);
      stopwatch.hideAtMap[p.id] = Number(Math.min(nextSec * 0.55, Math.max(1.0, rawHide)).toFixed(2));
    }
    return { ok: true };
  }

  if (action === 'startClock') {
    if (actorId !== room.hostId) return { error: '只有房主可以按下開始計時。' };
    if (stopwatch.phase !== 'ready') return { error: '計時已經進行中！' };
    stopwatch.phase = 'running';
    stopwatch.startedAt = Date.now();

    // 若有同機代打玩家，自動安排帶自然人類誤差的模擬停錶
    const proxies = stopwatch.participants.filter((p) => p.isLocalProxy);
    if (proxies.length > 0) {
      clearRoomTimers(room);
      room._stopwatchBotTimers = [];
      const capturedRound = gs.roundNumber;
      for (const p of proxies) {
        const offset = (cryptoFloat() - 0.5) * 2.2; // -1.1s ~ +1.1s
        const botSec = Math.max(1.5, stopwatch.targetSec + offset);
        const timer = setTimeout(() => {
          if (
            !room.gameState ||
            room.gameState.roundNumber !== capturedRound ||
            room.gameState.gameType !== 'stopwatch' ||
            room.gameState.stopwatch.phase !== 'running'
          ) {
            return;
          }
          if (!room.gameState.stopwatch.records[p.id]) {
            const elapsed = Number(((Date.now() - room.gameState.stopwatch.startedAt) / 1000).toFixed(2));
            const diff = Number(Math.abs(elapsed - room.gameState.stopwatch.targetSec).toFixed(2));
            room.gameState.stopwatch.records[p.id] = { elapsedSec: elapsed, diffSec: diff };
            finalizeStopwatchIfComplete(room, false);
            if (onAsyncUpdate) onAsyncUpdate();
          }
        }, Math.round(botSec * 1000));
        room._stopwatchBotTimers.push(timer);
      }
    }
    setRoundTimer(
      room,
      stopwatch.targetSec * 1000 + GAME_TIMINGS.stopwatchGraceMs,
      () => finalizeStopwatchIfComplete(room, true),
      onAsyncUpdate
    );
    return { ok: true };
  }

  if (action === 'stop') {
    if (stopwatch.phase !== 'running') return { error: '請等房主按下開始計時！' };
    const targetId = payload.playerId || actorId;
    if (!stopwatch.participants.some((p) => p.id === targetId)) {
      return { error: '您不在本局挑戰名單內。' };
    }
    if (!canActForPlayer(room, actorId, targetId)) {
      return { error: '請由本人按下自己的停錶！' };
    }
    if (stopwatch.records[targetId]) return { ok: true };

    // 扣除按下按鈕到伺服器收到的單程網路延遲
    const pressedAt = Date.now() - getRtt(room, targetId) / 2;
    const elapsedSec = Number((Math.max(0, pressedAt - stopwatch.startedAt) / 1000).toFixed(2));
    const diffSec = Number(Math.abs(elapsedSec - stopwatch.targetSec).toFixed(2));
    stopwatch.records[targetId] = { elapsedSec, diffSec };
    finalizeStopwatchIfComplete(room, false);
    return { ok: true };
  }

  if (action === 'forceReveal') {
    if (actorId !== room.hostId) return { error: '只有房主可以強制結算。' };
    finalizeStopwatchIfComplete(room, true);
    return { ok: true };
  }

  return { error: '無效的盲測讀秒操作。' };
}

/* ============================================================
 * 14. 海盜桶插劍（Pop-Up Pirate）— 12 洞、嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initPirate(eligible, weightMap) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const slotCount = 12;
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const loserIdx = turnOrder.indexOf(targetLoser.id);

  const candidateSteps = [];
  for (let step = 1; step <= slotCount; step++) {
    if ((step - 1) % turnOrder.length === loserIdx) {
      candidateSteps.push(step);
    }
  }
  const popStep = candidateSteps[cryptoInt(0, candidateSteps.length - 1)] || 1;

  return {
    pirate: {
      turnOrder,
      turnIndex: 0,
      slotCount,
      slots: Array.from({ length: slotCount }, (_, i) => ({
        index: i,
        stabbed: false,
        stabbedBy: null,
        color: null,
        triggered: false
      })),
      popped: false,
      lastLog: '🏴‍☠️ 12 洞海盜木桶！輪流挑一個洞插入你的彩色短劍，彈飛海盜者買單！'
    },
    _internal: {
      popStep,
      stabCount: 0
    }
  };
}

function actionPirate(room, actorId, action, payload) {
  const gs = room.gameState;
  const { pirate, _internal } = gs;
  if (action !== 'stab') return { error: '無效的海盜桶操作。' };

  const currentPid = pirate.turnOrder[pirate.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 插劍！` };
  }

  const idx = Number(payload.slotIndex);
  const slot = pirate.slots[idx];
  if (!slot || slot.stabbed) return { error: '這個洞已經插過劍囉！' };

  const player = room.players.find((p) => p.id === currentPid);
  slot.stabbed = true;
  slot.stabbedBy = currentPid;
  slot.color = player.color;
  _internal.stabCount += 1;

  if (_internal.stabCount >= _internal.popStep) {
    slot.triggered = true;
    pirate.popped = true;
    pirate.lastLog = `🚀 咻！！${player.name} 插進第 ${idx + 1} 號洞，買單海盜瞬間一飛沖天！`;
    finalizeRound(
      room,
      currentPid,
      `${player.name} 把短劍插進第 ${idx + 1} 號機關洞，買單海盜直接彈出！`
    );
    return { ok: true };
  }

  pirate.lastLog = `😮‍💨 ${player.name} 插進第 ${idx + 1} 號洞，安全過關！`;
  pirate.turnIndex = (pirate.turnIndex + 1) % pirate.turnOrder.length;
  return { ok: true };
}

/* ============================================================
 * 15. 閃電搶答（Reflex Test）— 紅燈禁按，綠燈比誰反應最快！
 * ============================================================ */
function initReflex(eligible) {
  return {
    reflex: {
      phase: 'ready', // 'ready' | 'waiting' | 'green' | 'finished'
      participants: eligible.map((p) => ({
        id: p.id,
        name: p.name,
        color: p.color,
        isLocalProxy: p.isLocalProxy
      })),
      greenAt: null,
      reactions: {}, // { [pid]: reactionMs }
      order: [], // 按快到慢順序
      falseStartBy: null,
      lastLog: '⚡ 房主按下開始後進入紅燈待機，變綠燈瞬間立刻狂按！偷跑或最慢者買單！'
    },
    _internal: {}
  };
}

/** 記錄扣除網路延遲後的反應時間，並依快慢重新排名 */
function recordReflexPress(room, reflex, playerId) {
  const raw = Date.now() - reflex.greenAt;
  reflex.reactions[playerId] = Math.max(1, Math.round(raw - getRtt(room, playerId)));
  reflex.order.push(playerId);
  reflex.order.sort((a, b) => reflex.reactions[a] - reflex.reactions[b]);
}

/**
 * 全員按下，或最後一人已不可能追上目前最慢者時結算。
 * 最後一人的按鍵可能還在路上，因此會依其延遲多等一下。
 */
function checkReflexFinish(room, onAsyncUpdate, timedOut = false) {
  const gs = room.gameState;
  const { reflex } = gs;
  if (reflex.phase !== 'green') return;

  const missing = reflex.participants.filter((p) => !reflex.order.includes(p.id));
  if (missing.length > 1 && !timedOut) return;

  if (missing.length === 1 && !timedOut) {
    const slowest = reflex.reactions[reflex.order[reflex.order.length - 1]] || 0;
    const waitMs = reflex.greenAt + slowest + getRtt(room, missing[0].id) - Date.now();
    if (waitMs > 0) {
      const timer = setTimeout(() => {
        if (room.gameState !== gs || gs.status === 'finished') return;
        checkReflexFinish(room, onAsyncUpdate);
        if (onAsyncUpdate) onAsyncUpdate();
      }, waitMs + 1);
      room._reflexTimers.push(timer);
      return;
    }
  }

  for (const r of cryptoShuffle(missing)) reflex.order.push(r.id);
  reflex.phase = 'finished';
  const loserId = reflex.order[reflex.order.length - 1];
  const loser = room.players.find((p) => p.id === loserId);
  const ms = reflex.reactions[loserId];
  finalizeRound(
    room,
    loserId,
    ms !== undefined
      ? `⚡ 反應最慢！${loser.name} 花了 ${ms}ms 才按下（全場最後）！`
      : `⚡ 其他人全部閃電逃脫，還沒按到的 ${loser.name} 墊底買單！`
  );
}

function actionReflex(room, actorId, action, payload, onAsyncUpdate) {
  const gs = room.gameState;
  const { reflex } = gs;

  if (action === 'start') {
    if (actorId !== room.hostId) return { error: '只有房主可以按下開始。' };
    if (reflex.phase !== 'ready') return { error: '已經開始囉！' };

    clearRoomTimers(room);
    room._reflexTimers = [];
    reflex.phase = 'waiting';
    reflex.lastLog = '🔴 紅燈待機中！千萬別手滑偷跑，準備看綠燈…';

    const waitMs = payload.fastTest ? 180 : cryptoInt(2000, 4800);
    const capturedRound = gs.roundNumber;

    const greenTimer = setTimeout(() => {
      if (
        !room.gameState ||
        room.gameState.roundNumber !== capturedRound ||
        room.gameState.gameType !== 'reflex' ||
        room.gameState.reflex.phase !== 'waiting'
      ) {
        return;
      }
      const rf = room.gameState.reflex;
      rf.phase = 'green';
      rf.greenAt = Date.now();
      rf.lastLog = '🟢 綠燈！！快按逃脫！！';
      if (onAsyncUpdate) onAsyncUpdate();
      setRoundTimer(
        room,
        GAME_TIMINGS.reflexMs,
        () => checkReflexFinish(room, onAsyncUpdate, true),
        onAsyncUpdate
      );

      // 代打玩家模擬人類反應時間（380ms ~ 950ms）
      const proxies = rf.participants.filter((p) => p.isLocalProxy);
      for (const p of proxies) {
        const delay = cryptoInt(380, 950);
        const bt = setTimeout(() => {
          if (
            !room.gameState ||
            room.gameState.roundNumber !== capturedRound ||
            room.gameState.gameType !== 'reflex' ||
            room.gameState.reflex.phase !== 'green'
          ) {
            return;
          }
          if (!room.gameState.reflex.order.includes(p.id)) {
            recordReflexPress(room, room.gameState.reflex, p.id);
            checkReflexFinish(room, onAsyncUpdate);
            if (onAsyncUpdate) onAsyncUpdate();
          }
        }, delay);
        room._reflexTimers.push(bt);
      }
    }, waitMs);

    room._reflexTimers.push(greenTimer);
    return { ok: true };
  }

  if (action === 'press') {
    const targetId = payload.playerId || actorId;
    if (!reflex.participants.some((p) => p.id === targetId)) {
      return { error: '您不在本局名單內。' };
    }
    if (!canActForPlayer(room, actorId, targetId)) {
      return { error: '請由本人點擊！' };
    }

    if (reflex.phase === 'waiting') {
      // 紅燈偷跑犯規，直接買單！
      clearRoomTimers(room);
      const player = room.players.find((p) => p.id === targetId);
      reflex.phase = 'finished';
      reflex.falseStartBy = targetId;
      reflex.lastLog = `🚨 嗶嗶！${player.name} 紅燈搶跑犯規，直接買單！`;
      finalizeRound(room, targetId, `🚨 紅燈偷跑犯規！${player.name} 太緊張提早按下，直接買單！`);
      return { ok: true };
    }

    if (reflex.phase === 'green') {
      if (reflex.order.includes(targetId)) return { ok: true };
      recordReflexPress(room, reflex, targetId);
      checkReflexFinish(room, onAsyncUpdate);
      return { ok: true };
    }

    return { error: '請等房主按下開始！' };
  }

  return { error: '無效的閃電搶答操作。' };
}

/* ============================================================
 * 16. 猜拳淘汰賽（Rock-Paper-Scissors Elimination）
 * ============================================================ */
const RPS_CHOICES = ['rock', 'paper', 'scissors'];

function initRps(eligible) {
  return {
    rps: {
      subRound: 1,
      activeIds: eligible.map((p) => p.id),
      safeIds: [],
      picks: {}, // { [pid]: 'rock' | 'paper' | 'scissors' }
      lastReveal: null, // { picks, summary }
      lastLog: '✂️ 全員秘密出拳！贏的人先安全逃脫，最後留下的輸家買單！'
    },
    _internal: {}
  };
}

function evaluateRpsRound(room, fillMissing = false) {
  const gs = room.gameState;
  const { rps } = gs;

  // 代打或已離開的玩家自動出拳；倒數結束時所有未出拳者都由系統代選
  for (const pid of rps.activeIds) {
    if (!rps.picks[pid]) {
      const p = room.players.find((x) => x.id === pid);
      if (fillMissing || !p || p.isLocalProxy || p.leaving) {
        rps.picks[pid] = RPS_CHOICES[cryptoInt(0, 2)];
      }
    }
  }

  if (!rps.activeIds.every((pid) => Boolean(rps.picks[pid]))) {
    return;
  }

  const picksSnapshot = { ...rps.picks };
  const unique = [...new Set(rps.activeIds.map((pid) => picksSnapshot[pid]))];

  if (unique.length !== 2) {
    // 全部同拳或三拳齊出 → 平手重猜
    rps.lastReveal = {
      picks: picksSnapshot,
      summary: '🤝 平手！大家再猜一次！'
    };
    rps.picks = {};
    rps.subRound += 1;
    rps.lastLog = '🤝 本輪平手，請所有在場玩家重新出拳！';
    return;
  }

  // 剛好出現 2 種拳：判定哪種拳贏
  const has = (c) => unique.includes(c);
  let winningChoice;
  if (has('rock') && has('scissors')) winningChoice = 'rock';
  else if (has('scissors') && has('paper')) winningChoice = 'scissors';
  else winningChoice = 'paper';

  const winners = rps.activeIds.filter((pid) => picksSnapshot[pid] === winningChoice);
  const losers = rps.activeIds.filter((pid) => picksSnapshot[pid] !== winningChoice);

  const labelMap = { rock: '✊ 石頭', paper: '🖐️ 布', scissors: '✌️ 剪刀' };
  const winNames = winners.map((id) => room.players.find((p) => p.id === id)?.name).join('、');

  rps.safeIds.push(...winners);
  rps.activeIds = losers;
  rps.lastReveal = {
    picks: picksSnapshot,
    summary: `${labelMap[winningChoice]} 勝出！${winNames} 安全逃脫免單！`
  };
  rps.picks = {};

  if (losers.length === 1) {
    const finalLoser = room.players.find((p) => p.id === losers[0]);
    rps.lastLog = `💥 ${finalLoser.name} 猜拳一路輸到最後，確定買單！`;
    finalizeRound(
      room,
      finalLoser.id,
      `✂️ 猜拳淘汰賽結束！${finalLoser.name} 成為最後唯一的輸家！`
    );
  } else {
    rps.subRound += 1;
    rps.lastLog = `🎉 ${winNames} 逃脫成功！剩下 ${losers.length} 人進入第 ${rps.subRound} 輪猜拳！`;
  }
}

function actionRps(room, actorId, action, payload) {
  const gs = room.gameState;
  const { rps } = gs;
  if (action !== 'pick') return { error: '無效的猜拳操作。' };

  const targetId = payload.playerId || actorId;
  if (!rps.activeIds.includes(targetId)) {
    return { error: '您已安全逃脫或不在本輪名單內！' };
  }
  if (!canActForPlayer(room, actorId, targetId)) {
    return { error: '請由本人秘密出拳！' };
  }
  if (!RPS_CHOICES.includes(payload.choice)) {
    return { error: '無效的出拳選項。' };
  }

  rps.picks[targetId] = payload.choice;
  evaluateRpsRound(room);
  return { ok: true };
}

/* ============================================================
 * 17. 踩地雷棋盤（Minesweeper 4×4）— 嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
function initMinesweeper(eligible, weightMap) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const cellCount = 16;
  const targetLoser = weightedPickPlayers(eligible, weightMap, 1)[0];
  const loserIdx = turnOrder.indexOf(targetLoser.id);

  const candidateSteps = [];
  for (let step = 1; step <= cellCount; step++) {
    if ((step - 1) % turnOrder.length === loserIdx) {
      candidateSteps.push(step);
    }
  }
  const mineStep = candidateSteps[cryptoInt(0, candidateSteps.length - 1)] || 1;

  return {
    minesweeper: {
      turnOrder,
      turnIndex: 0,
      cells: Array.from({ length: cellCount }, (_, i) => ({
        index: i,
        opened: false,
        openedBy: null,
        isMine: false,
        hintNum: 0
      })),
      exploded: false,
      lastLog: '🚩 4×4 共 16 格暗雷棋盤，輪流點一格掃雷，踩中隱藏地雷者買單！'
    },
    _internal: {
      mineStep,
      openedCount: 0
    }
  };
}

function actionMinesweeper(room, actorId, action, payload) {
  const gs = room.gameState;
  const { minesweeper, _internal } = gs;
  if (action !== 'openCell') return { error: '無效的踩地雷操作。' };

  const currentPid = minesweeper.turnOrder[minesweeper.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 掃雷！` };
  }

  const idx = Number(payload.cellIndex);
  const cell = minesweeper.cells[idx];
  if (!cell || cell.opened) return { error: '這格已經點開囉！' };

  const player = room.players.find((p) => p.id === currentPid);
  cell.opened = true;
  cell.openedBy = currentPid;
  _internal.openedCount += 1;

  if (_internal.openedCount >= _internal.mineStep) {
    cell.isMine = true;
    minesweeper.exploded = true;
    minesweeper.lastLog = `💥 轟隆！！${player.name} 點到第 ${idx + 1} 格直接踩爆地雷！`;
    finalizeRound(room, currentPid, `🚩 ${player.name} 在第 ${_internal.openedCount} 步點中隱藏地雷引爆買單！`);
    return { ok: true };
  }

  // 安全格顯示隨機周圍警示數（1 或 2，越接近地雷越緊張）
  cell.hintNum = _internal.mineStep - _internal.openedCount <= 3 ? 2 : 1;
  minesweeper.lastLog = `😮‍💨 ${player.name} 安全掃過第 ${idx + 1} 格（已開 ${_internal.openedCount} / 16 格）！`;
  minesweeper.turnIndex = (minesweeper.turnIndex + 1) % minesweeper.turnOrder.length;
  return { ok: true };
}

/* ============================================================
 * 18. 撲克比大小（High Card）— 嚴格無偏 P(i) = w_i / Σw + 平手延長賽
 * ============================================================ */
const CARD_SUITS = ['♠', '♥', '♦', '♣'];
const CARD_RANKS = [
  { rank: 1, label: 'A' },
  { rank: 2, label: '2' },
  { rank: 3, label: '3' },
  { rank: 4, label: '4' },
  { rank: 5, label: '5' },
  { rank: 6, label: '6' },
  { rank: 7, label: '7' },
  { rank: 8, label: '8' },
  { rank: 9, label: '9' },
  { rank: 10, label: '10' },
  { rank: 11, label: 'J' },
  { rank: 12, label: 'Q' },
  { rank: 13, label: 'K' }
];

function generateWeightedPokerBatch(activePlayers, weightMap) {
  const deck = [];
  for (const suit of CARD_SUITS) {
    for (const r of CARD_RANKS) {
      deck.push({
        suit,
        rank: r.rank,
        label: r.label,
        isRed: suit === '♥' || suit === '♦'
      });
    }
  }
  const drawn = cryptoShuffle(deck).slice(0, activePlayers.length);
  const minRank = Math.min(...drawn.map((c) => c.rank));
  const minCards = drawn.filter((c) => c.rank === minRank);
  const otherCards = cryptoShuffle(drawn.filter((c) => c.rank > minRank));

  const minWinners = weightedPickPlayers(activePlayers, weightMap, minCards.length);
  const minWinnerIds = new Set(minWinners.map((p) => p.id));
  const otherPlayers = cryptoShuffle(activePlayers.filter((p) => !minWinnerIds.has(p.id)));

  const assigned = {};
  minWinners.forEach((p, i) => { assigned[p.id] = minCards[i]; });
  otherPlayers.forEach((p, i) => { assigned[p.id] = otherCards[i]; });
  return assigned;
}

function initHighcard(eligible, weightMap) {
  return {
    highcard: {
      tieBreakerRound: 0,
      activeIds: eligible.map((p) => p.id),
      draws: {}, // { [pid]: { suit, rank, label, isRed } }
      log: '♠️ 每人抽一張撲克牌（A 最小、K 最大），點數最小者買單（平手進入延長賽）！'
    },
    _internal: {
      preDrawn: generateWeightedPokerBatch(eligible, weightMap)
    }
  };
}

function evaluateHighcardIfComplete(room) {
  const gs = room.gameState;
  const { highcard, _internal } = gs;
  if (!highcard.activeIds.every((id) => Boolean(highcard.draws[id]))) return;

  const entries = highcard.activeIds.map((id) => ({ id, card: highcard.draws[id] }));
  const minRank = Math.min(...entries.map((e) => e.card.rank));
  const tied = entries.filter((e) => e.card.rank === minRank);

  if (tied.length === 1) {
    const loser = room.players.find((p) => p.id === tied[0].id);
    const c = tied[0].card;
    finalizeRound(room, loser.id, `♠️ ${loser.name} 抽到全場最小的 ${c.suit}${c.label}，由你買單！`);
  } else {
    highcard.tieBreakerRound += 1;
    highcard.activeIds = tied.map((t) => t.id);
    highcard.draws = {};
    const tiedPlayers = highcard.activeIds
      .map((id) => room.players.find((p) => p.id === id))
      .filter(Boolean);
    const wMap = new Map(Object.entries(gs.effectiveWeights));
    _internal.preDrawn = generateWeightedPokerBatch(tiedPlayers, wMap);
    const names = tiedPlayers.map((p) => p.name).join('、');
    highcard.log = `🔥 ${names} 同為最小點數 ${tied[0].card.label} 平手！進入第 ${highcard.tieBreakerRound} 輪延長賽！`;
  }
}

function actionHighcard(room, actorId, action, payload) {
  const gs = room.gameState;
  const { highcard, _internal } = gs;

  if (action === 'drawOne') {
    const targetId = payload.playerId || actorId;
    if (!highcard.activeIds.includes(targetId)) return { error: '不在本輪抽牌名單內。' };
    if (!canActForPlayer(room, actorId, targetId)) return { error: '請由本人抽牌（或房主代打）！' };
    if (highcard.draws[targetId]) return { ok: true };
    highcard.draws[targetId] = _internal.preDrawn[targetId];
    evaluateHighcardIfComplete(room);
    return { ok: true };
  }

  if (action === 'drawAll') {
    if (actorId !== room.hostId) return { error: '只有房主可以點擊「全部一起抽」。' };
    for (const pid of highcard.activeIds) {
      if (!highcard.draws[pid]) {
        highcard.draws[pid] = _internal.preDrawn[pid];
      }
    }
    evaluateHighcardIfComplete(room);
    return { ok: true };
  }

  return { error: '無效的撲克比大小操作。' };
}

/* ============================================================
 * 19. 少數決心理戰（Minority Game）— 紅藍秘密二選一，少數派逃脫！
 * ============================================================ */
const MINORITY_THEMES = [
  { a: '🍎 紅隊', b: '🫐 藍隊' },
  { a: '🐱 貓派', b: '🐶 狗派' },
  { a: '🍜 拉麵', b: '🍣 壽司' },
  { a: '☀️ 早起派', b: '🌙 夜貓派' },
  { a: '🌶️ 吃辣派', b: '🍯 不辣派' },
  { a: '🏔️ 山派', b: '🌊 海派' }
];

function initMinority(eligible) {
  const theme = MINORITY_THEMES[cryptoInt(0, MINORITY_THEMES.length - 1)];
  return {
    minority: {
      subRound: 1,
      theme,
      activeIds: eligible.map((p) => p.id),
      safeIds: [],
      votes: {}, // { [pid]: 'A' | 'B' }
      lastReveal: null,
      lastLog:
        eligible.length === 2
          ? '🎯 兩人最終對決！秘密二選一，系統開出幸運陣營，沒猜中者買單！'
          : '🎯 秘密選邊站！人數較少的「少數派」安全逃脫，多數派留下繼續對決！'
    },
    _internal: {}
  };
}

function evaluateMinorityRound(room, fillMissing = false) {
  const gs = room.gameState;
  const { minority } = gs;

  for (const pid of minority.activeIds) {
    if (!minority.votes[pid]) {
      const p = room.players.find((x) => x.id === pid);
      if (fillMissing || !p || p.isLocalProxy || p.leaving) {
        minority.votes[pid] = cryptoFloat() < 0.5 ? 'A' : 'B';
      }
    }
  }

  if (!minority.activeIds.every((pid) => Boolean(minority.votes[pid]))) return;

  const snap = { ...minority.votes };
  const teamA = minority.activeIds.filter((pid) => snap[pid] === 'A');
  const teamB = minority.activeIds.filter((pid) => snap[pid] === 'B');
  const theme = minority.theme;

  // 若只剩 2 人對決：選同邊就重選；選不同邊時由系統開出幸運陣營，猜中逃脫、沒中買單！
  if (minority.activeIds.length === 2) {
    if (teamA.length === 2 || teamB.length === 2) {
      minority.lastReveal = { votes: snap, theme, summary: '🤝 兩人竟然選了同一邊！默契太好重選一次！' };
      minority.votes = {};
      minority.subRound += 1;
      minority.theme = MINORITY_THEMES[cryptoInt(0, MINORITY_THEMES.length - 1)];
      minority.lastLog = '🤝 兩人選在同一邊，請換題再選一次！';
      return;
    }
    // 依兩人權重決定誰是買單者（權重低者較容易選中幸運陣營）
    const activePlayers = minority.activeIds.map((id) => room.players.find((p) => p.id === id));
    const wMap = new Map(Object.entries(gs.effectiveWeights));
    const loser = weightedPickPlayers(activePlayers, wMap, 1)[0];
    const safeSide = snap[loser.id] === 'A' ? theme.b : theme.a;
    minority.lastReveal = { votes: snap, theme, summary: `✨ 幸運陣營是【${safeSide}】！` };
    minority.votes = {};
    finalizeRound(room, loser.id, `🎯 兩人最終心理戰！幸運陣營開出【${safeSide}】，${loser.name} 買單！`);
    return;
  }

  // 3 人以上標準少數決
  if (teamA.length === 0 || teamB.length === 0 || teamA.length === teamB.length) {
    minority.lastReveal = {
      votes: snap,
      theme,
      summary: `🤝 ${theme.a}(${teamA.length}人) vs ${theme.b}(${teamB.length}人) 無法分出少數派，重選！`
    };
    minority.votes = {};
    minority.subRound += 1;
    minority.theme = MINORITY_THEMES[cryptoInt(0, MINORITY_THEMES.length - 1)];
    minority.lastLog = '🤝 人數打平或全員同邊！換個題目再選一次！';
    return;
  }

  const safeTeam = teamA.length < teamB.length ? teamA : teamB;
  const remainTeam = teamA.length < teamB.length ? teamB : teamA;
  const safeLabel = teamA.length < teamB.length ? theme.a : theme.b;
  const safeNames = safeTeam.map((id) => room.players.find((p) => p.id === id)?.name).join('、');

  minority.safeIds.push(...safeTeam);
  minority.activeIds = remainTeam;
  minority.lastReveal = {
    votes: snap,
    theme,
    summary: `🎉 少數派【${safeLabel}】獲勝！${safeNames} 安全逃脫！`
  };
  minority.votes = {};

  if (remainTeam.length === 1) {
    const loser = room.players.find((p) => p.id === remainTeam[0]);
    finalizeRound(room, loser.id, `🎯 少數決心理戰結束！${loser.name} 成為最後落單買單者！`);
  } else {
    minority.subRound += 1;
    minority.theme = MINORITY_THEMES[cryptoInt(0, MINORITY_THEMES.length - 1)];
    minority.lastLog =
      remainTeam.length === 2
        ? `🎉 ${safeNames} 逃脫！剩下最後 2 人進入最終二選一對決！`
        : `🎉 ${safeNames} 逃脫！剩下 ${remainTeam.length} 人進入第 ${minority.subRound} 輪！`;
  }
}

function actionMinority(room, actorId, action, payload) {
  const gs = room.gameState;
  const { minority } = gs;
  if (action !== 'vote') return { error: '無效的少數決操作。' };

  const targetId = payload.playerId || actorId;
  if (!minority.activeIds.includes(targetId)) {
    return { error: '您已安全逃脫或不在本輪名單內！' };
  }
  if (!canActForPlayer(room, actorId, targetId)) {
    return { error: '請由本人秘密選邊！' };
  }
  if (payload.side !== 'A' && payload.side !== 'B') {
    return { error: '無效的陣營選項。' };
  }

  minority.votes[targetId] = payload.side;
  evaluateMinorityRound(room);
  return { ok: true };
}

/* ============================================================
 * 20. 毒藥試飲挑戰（Poison Potion）— 瓶數對應人數，嚴格無偏 P(i) = w_i / Σw
 * ============================================================ */
const POTION_COLORS = [
  { name: '紅寶石藥水', hex: '#ef4444' },
  { name: '海洋藍藥水', hex: '#3b82f6' },
  { name: '翡翠綠藥水', hex: '#10b981' },
  { name: '紫水晶藥水', hex: '#8b5cf6' },
  { name: '黃金蜜藥水', hex: '#f59e0b' },
  { name: '粉櫻花藥水', hex: '#ec4899' },
  { name: '冰青色藥水', hex: '#06b6d4' },
  { name: '烈焰橘藥水', hex: '#f97316' },
  { name: '青檸汁藥水', hex: '#84cc16' },
  { name: '星夜靛藥水', hex: '#6366f1' }
];
const SAFE_FLAVORS = ['🍓 草莓汽水', '🍑 水蜜桃汁', '🍵 冰涼綠茶', '🍋 蜂蜜檸檬', '🥭 芒果冰沙', '🍇 葡萄多多'];

function initPotion(eligible) {
  const turnOrder = cryptoShuffle(eligible.map((p) => p.id));
  const count = eligible.length;
  const palette = cryptoShuffle(POTION_COLORS).slice(0, count);

  return {
    potion: {
      turnOrder,
      turnIndex: 0,
      bottles: palette.map((c, idx) => ({
        index: idx,
        name: c.name,
        color: c.hex,
        drunk: false,
        drunkBy: null,
        isPoison: false,
        flavor: null
      })),
      lastLog: `🧪 桌上擺著 ${count} 瓶神秘藥水，其中 1 瓶是「☠️ 買單毒藥」，輪流挑一瓶喝下去！`
    },
    _internal: {}
  };
}

function actionPotion(room, actorId, action, payload) {
  const gs = room.gameState;
  const { potion } = gs;
  if (action !== 'drink') return { error: '無效的試飲操作。' };

  const currentPid = potion.turnOrder[potion.turnIndex];
  if (!canActForPlayer(room, actorId, currentPid)) {
    const cur = room.players.find((p) => p.id === currentPid);
    return { error: `現在輪到 ${cur?.name || '下一位'} 試飲！` };
  }

  const idx = Number(payload.bottleIndex);
  const bottle = potion.bottles[idx];
  if (!bottle || bottle.drunk) return { error: '這瓶已經被喝光囉！' };

  const player = room.players.find((p) => p.id === currentPid);
  const remainingPids = potion.turnOrder.slice(potion.turnIndex);
  const remainingTotalW = remainingPids.reduce(
    (sum, pid) => sum + (gs.effectiveWeights[pid] ?? 1),
    0
  );
  const myW = gs.effectiveWeights[currentPid] ?? 1;
  const isLast = remainingPids.length === 1;
  const poisonProb = isLast
    ? 1
    : remainingTotalW > 0
      ? myW / remainingTotalW
      : 1 / remainingPids.length;

  bottle.drunk = true;
  bottle.drunkBy = currentPid;

  if (isLast || cryptoFloat() < poisonProb) {
    bottle.isPoison = true;
    bottle.flavor = '☠️ 買單毒藥！';
    potion.lastLog = `🤢 噗！！${player.name} 喝下了「${bottle.name}」，竟然是買單特調毒藥！`;
    finalizeRound(room, currentPid, `🧪 ${player.name} 一口乾掉「${bottle.name}」，喝中隱藏的買單毒藥！`);
    return { ok: true };
  }

  bottle.flavor = SAFE_FLAVORS[cryptoInt(0, SAFE_FLAVORS.length - 1)];
  potion.lastLog = `😋 ${player.name} 喝下「${bottle.name}」，原來是 ${bottle.flavor}，安全免單！`;
  potion.turnIndex += 1;
  return { ok: true };
}
