import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { createAppServer } from '../server/index.js';
import { startGameRound, handleGameAction } from '../server/games.js';
import { computeDisplayedProbabilities } from '../server/roomStore.js';

function emitAck(socket, event, payload = {}) {
  return new Promise((resolve) => {
    socket.emit(event, payload, (res) => resolve(res));
  });
}

function waitForCondition(getState, predicate, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const s = getState();
      if (predicate(s)) {
        clearInterval(timer);
        resolve(s);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error('等待狀態條件逾時'));
      }
    }, 50);
  });
}

/**
 * 大樣本蒙地卡羅機率驗證（15 項機率型玩法，每項 3,000 局 = 共 45,000 局模擬）
 */
function runProbabilityAudit() {
  console.log('\n📊 開始執行大樣本中獎機率校準驗證（15 項玩法 × 3,000 局模擬）...');
  const TRIALS = 3000;
  const expected = { pA: 60.0, pB: 30.0, pC: 10.0, pBday: 0.0 };

  const makeMockRoom = (wheelMode = 'normal') => ({
    code: 'TEST',
    hostId: 'pA',
    players: [
      { id: 'pA', name: 'A(600)', color: '#d7362a', multiplier: 1, mealCost: 600, isHost: true, isLocalProxy: false, connected: true },
      { id: 'pB', name: 'B(300)', color: '#e59b12', multiplier: 1, mealCost: 300, isHost: false, isLocalProxy: false, connected: true },
      { id: 'pC', name: 'C(100)', color: '#2563eb', multiplier: 1, mealCost: 100, isHost: false, isLocalProxy: false, connected: true },
      { id: 'pBday', name: '壽星', color: '#7c3aed', multiplier: 0, mealCost: 999, isHost: false, isLocalProxy: false, connected: true }
    ],
    matchConfig: { winMode: 'single', gameSwitchMode: 'fixed', selectedGame: 'ladder', wheelMode, passwordMax: 100 },
    matchState: { roundNumber: 0, hits: {}, targetHits: 1, finishedMatch: false },
    gameState: null,
    totalPayCounts: {},
    history: []
  });

  const probs = computeDisplayedProbabilities(makeMockRoom().players);
  assert.equal(probs.pA, 60);
  assert.equal(probs.pB, 30);
  assert.equal(probs.pC, 10);
  assert.equal(probs.pBday, 0);

  const modes = [
    { key: 'ladder', label: '爬梯子' },
    { key: 'wheel_normal', label: '轉盤（一般）' },
    { key: 'wheel_elim', label: '轉盤（淘汰制）' },
    { key: 'cards', label: '抽牌（3人3張）' },
    { key: 'dice', label: '骰子比大小' },
    { key: 'bomb', label: '炸彈傳遞' },
    { key: 'crocodile', label: '鱷魚拔牙' },
    { key: 'scratch', label: '刮刮樂' },
    { key: 'slot', label: '手動急煞拉霸' },
    { key: 'roulette', label: '俄羅斯輪盤' },
    { key: 'balloon', label: '充氣爆氣球' },
    { key: 'pirate', label: '海盜桶插劍' },
    { key: 'minesweeper', label: '踩地雷棋盤' },
    { key: 'highcard', label: '撲克比大小' },
    { key: 'potion', label: '毒藥試飲' }
  ];

  for (const m of modes) {
    const counts = { pA: 0, pB: 0, pC: 0, pBday: 0 };

    for (let t = 0; t < TRIALS; t++) {
      const room = makeMockRoom(m.key === 'wheel_elim' ? 'elimination' : 'normal');
      const gameType = m.key.startsWith('wheel') ? 'wheel' : m.key;
      startGameRound(room, gameType);

      let loserId = null;
      if (m.key === 'ladder') {
        handleGameAction(room, 'pA', 'revealAll');
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'wheel_normal') {
        const w = room.gameState.wheel;
        const weights = w.remaining.map((s) => room.gameState.effectiveWeights[s.id]);
        const sum = weights.reduce((a, b) => a + b, 0);
        let r = Math.random() * sum;
        let idx = 0;
        for (let i = 0; i < weights.length; i++) {
          r -= weights[i];
          if (r <= 0) { idx = i; break; }
        }
        loserId = w.remaining[idx].id;
      } else if (m.key === 'wheel_elim') {
        loserId = room.gameState._internal.eliminationFinalLoserId;
      } else if (m.key === 'cards') {
        assert.equal(room.gameState.cards.items.length, 3);
        while (room.gameState.status !== 'finished') {
          const c = room.gameState.cards;
          const pid = c.turnOrder[c.turnIndex];
          const card = c.items.find((x) => !x.flipped);
          handleGameAction(room, pid, 'flipCard', { cardIndex: card.index });
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'dice') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 15) {
          guard++;
          handleGameAction(room, 'pA', 'rollAll');
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'bomb') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 30) {
          guard++;
          handleGameAction(room, room.gameState.bomb.holderId, 'passBomb');
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'crocodile') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 12) {
          guard++;
          const croc = room.gameState.crocodile;
          const pid = croc.turnOrder[croc.turnIndex];
          const tooth = croc.teeth.find((x) => !x.pressed);
          handleGameAction(room, pid, 'pressTooth', { toothIndex: tooth.index });
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'scratch') {
        handleGameAction(room, 'pA', 'scratchRevealAll');
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'slot') {
        handleGameAction(room, 'pA', 'spin');
        for (let i = 0; i < 3; i++) {
          const stopper = room.gameState.slot.stoppers[i];
          handleGameAction(room, stopper, 'stopReel');
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'roulette') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 10) {
          guard++;
          const rl = room.gameState.roulette;
          const pid = rl.turnOrder[rl.turnIndex];
          handleGameAction(room, pid, guard % 2 === 0 ? 'spinAndPull' : 'pull');
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'balloon') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 40) {
          guard++;
          const bl = room.gameState.balloon;
          const pid = bl.turnOrder[bl.turnIndex];
          handleGameAction(room, pid, 'pump', { count: (guard % 3) + 1 });
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'pirate') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 14) {
          guard++;
          const pr = room.gameState.pirate;
          const pid = pr.turnOrder[pr.turnIndex];
          const slot = pr.slots.find((x) => !x.stabbed);
          handleGameAction(room, pid, 'stab', { slotIndex: slot.index });
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'minesweeper') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 18) {
          guard++;
          const ms = room.gameState.minesweeper;
          const pid = ms.turnOrder[ms.turnIndex];
          const cell = ms.cells.find((x) => !x.opened);
          handleGameAction(room, pid, 'openCell', { cellIndex: cell.index });
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'highcard') {
        let guard = 0;
        while (room.gameState.status !== 'finished' && guard < 15) {
          guard++;
          handleGameAction(room, 'pA', 'drawAll');
        }
        loserId = room.gameState.result.payer.id;
      } else if (m.key === 'potion') {
        assert.equal(room.gameState.potion.bottles.length, 3);
        while (room.gameState.status !== 'finished') {
          const pt = room.gameState.potion;
          const pid = pt.turnOrder[pt.turnIndex];
          const bottle = pt.bottles.find((x) => !x.drunk);
          handleGameAction(room, pid, 'drink', { bottleIndex: bottle.index });
        }
        loserId = room.gameState.result.payer.id;
      }

      counts[loserId] = (counts[loserId] || 0) + 1;
    }

    const pA = Number(((counts.pA / TRIALS) * 100).toFixed(1));
    const pB = Number(((counts.pB / TRIALS) * 100).toFixed(1));
    const pC = Number(((counts.pC / TRIALS) * 100).toFixed(1));
    const pBday = Number(((counts.pBday / TRIALS) * 100).toFixed(1));

    assert.equal(counts.pBday, 0, `${m.label}：壽星絕不可中獎`);
    assert.ok(Math.abs(pA - expected.pA) < 3.0, `${m.label} A 機率偏差過大: ${pA}% vs 60%`);
    assert.ok(Math.abs(pB - expected.pB) < 3.0, `${m.label} B 機率偏差過大: ${pB}% vs 30%`);
    assert.ok(Math.abs(pC - expected.pC) < 3.0, `${m.label} C 機率偏差過大: ${pC}% vs 10%`);

    console.log(
      `   ✅ ${m.label.padEnd(10, '　')}｜實測：A=${pA}% (理60%)、B=${pB}% (理30%)、C=${pC}% (理10%)、壽星=${pBday}%`
    );
  }
}

async function runTests() {
  runProbabilityAudit();

  console.log('\n🧪 開始執行多人 Socket.IO 全 20 種玩法端對端測試...');
  const { httpServer } = createAppServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.games, 20);

  const host = createClient(baseUrl, { transports: ['websocket'] });
  const p2 = createClient(baseUrl, { transports: ['websocket'] });
  const p3 = createClient(baseUrl, { transports: ['websocket'] });

  let latestState = null;
  host.on('room:state', (s) => {
    latestState = s;
  });

  await Promise.all(
    [host, p2, p3].map((c) => new Promise((resolve) => c.once('connect', resolve)))
  );

  const created = await emitAck(host, 'room:create', { hostName: '小明' });
  const code = created.roomCode;
  const j2 = await emitAck(p2, 'room:join', { code, name: '阿華' });
  const j3 = await emitAck(p3, 'room:join', { code, name: '佳佳' });

  await emitAck(host, 'room:updateMealCost', { playerId: created.playerId, mealCost: 600 });
  await emitAck(p2, 'room:updateMealCost', { playerId: j2.playerId, mealCost: 300 });
  await emitAck(p3, 'room:updateMealCost', { playerId: j3.playerId, mealCost: 100 });
  await waitForCondition(() => latestState, (s) => s?.totalMealCost === 1000);

  const clientById = new Map([
    [created.playerId, host],
    [j2.playerId, p2],
    [j3.playerId, p3]
  ]);

  // 1. 爬梯子
  await emitAck(host, 'game:start', { gameType: 'ladder' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'ladder');
  await emitAck(host, 'game:action', { action: 'revealAll' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [1/20] 爬梯子 通過');

  // 2. 轉盤
  await emitAck(host, 'game:start', { gameType: 'wheel' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'wheel');
  await emitAck(p3, 'game:action', { action: 'spin' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished', 8000);
  console.log('✅ [2/20] 轉盤 通過');

  // 3. 抽牌
  await emitAck(host, 'game:start', { gameType: 'cards' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'cards');
  assert.equal(latestState.gameState.cards.items.length, 3);
  while (latestState.gameState.status !== 'finished') {
    const c = latestState.gameState.cards;
    const nextCard = c.items.find((x) => !x.flipped);
    await emitAck(clientById.get(c.turnOrder[c.turnIndex]), 'game:action', { action: 'flipCard', payload: { cardIndex: nextCard.index } });
  }
  console.log('✅ [3/20] 抽牌 通過');

  // 4. 終極密碼
  await emitAck(host, 'room:updateConfig', { matchConfig: { passwordMax: 30 } });
  await emitAck(host, 'game:start', { gameType: 'password' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'password');
  let guard = 0;
  while (latestState.gameState.status !== 'finished' && guard < 40) {
    guard++;
    const pw = latestState.gameState.password;
    const mid = Math.floor((pw.min + pw.max) / 2);
    await emitAck(clientById.get(pw.turnOrder[pw.turnIndex]), 'game:action', { action: 'guess', payload: { number: mid } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [4/20] 終極密碼 通過');

  // 5. 骰子比大小
  await emitAck(host, 'game:start', { gameType: 'dice' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'dice');
  let diceGuard = 0;
  while (latestState.gameState.status !== 'finished' && diceGuard < 10) {
    diceGuard++;
    await emitAck(host, 'game:action', { action: 'rollAll' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [5/20] 骰子比大小 通過');

  // 6. 賽馬（按鈕比手速）
  await emitAck(host, 'game:start', { gameType: 'horse' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'horse');
  await emitAck(host, 'game:action', { action: 'startRace' });
  let tapRound = 0;
  while (latestState.gameState.status !== 'finished' && tapRound < 55) {
    tapRound++;
    await Promise.all([
      emitAck(p2, 'game:action', { action: 'tap', payload: { playerId: j2.playerId } }),
      emitAck(p3, 'game:action', { action: 'tap', payload: { playerId: j3.playerId } })
    ]);
    await new Promise((r) => setTimeout(r, 55));
  }
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [6/20] 賽馬 通過');

  // 7. 炸彈傳遞
  await emitAck(host, 'game:start', { gameType: 'bomb' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'bomb');
  let bombGuard = 0;
  while (latestState.gameState.status !== 'finished' && bombGuard < 30) {
    bombGuard++;
    await emitAck(clientById.get(latestState.gameState.bomb.holderId), 'game:action', { action: 'passBomb' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [7/20] 炸彈傳遞 通過');

  // 8. 鱷魚拔牙
  await emitAck(host, 'game:start', { gameType: 'crocodile' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'crocodile');
  let crocGuard = 0;
  while (latestState.gameState.status !== 'finished' && crocGuard < 12) {
    crocGuard++;
    const croc = latestState.gameState.crocodile;
    const nextTooth = croc.teeth.find((t) => !t.pressed);
    await emitAck(clientById.get(croc.turnOrder[croc.turnIndex]), 'game:action', { action: 'pressTooth', payload: { toothIndex: nextTooth.index } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [8/20] 鱷魚拔牙 通過');

  // 9. 刮刮樂
  await emitAck(host, 'game:start', { gameType: 'scratch' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'scratch');
  await emitAck(host, 'game:action', { action: 'scratchRevealAll' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [9/20] 刮刮樂 通過');

  // 10. 手動急煞拉霸機（3 人接力急煞）
  await emitAck(host, 'game:start', { gameType: 'slot' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'slot');
  await emitAck(p2, 'game:action', { action: 'spin' });
  for (let i = 0; i < 3; i++) {
    const stopperId = latestState.gameState.slot.stoppers[i];
    const res = await emitAck(clientById.get(stopperId), 'game:action', { action: 'stopReel' });
    assert.equal(res.ok, true);
  }
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [10/20] 手動急煞拉霸（3人接力急煞）通過');

  // 11. 俄羅斯輪盤
  await emitAck(host, 'game:start', { gameType: 'roulette' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'roulette');
  let rlGuard = 0;
  while (latestState.gameState.status !== 'finished' && rlGuard < 10) {
    rlGuard++;
    const rl = latestState.gameState.roulette;
    await emitAck(clientById.get(rl.turnOrder[rl.turnIndex]), 'game:action', { action: rlGuard % 2 === 0 ? 'spinAndPull' : 'pull' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [11/20] 俄羅斯輪盤 通過');

  // 12. 充氣爆氣球
  await emitAck(host, 'game:start', { gameType: 'balloon' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'balloon');
  let blGuard = 0;
  while (latestState.gameState.status !== 'finished' && blGuard < 30) {
    blGuard++;
    const bl = latestState.gameState.balloon;
    await emitAck(clientById.get(bl.turnOrder[bl.turnIndex]), 'game:action', { action: 'pump', payload: { count: (blGuard % 3) + 1 } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [12/20] 充氣爆氣球 通過');

  // 13. 盲測讀秒
  await emitAck(host, 'game:start', { gameType: 'stopwatch' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'stopwatch');
  await emitAck(host, 'game:action', { action: 'setTarget', payload: { targetSec: 5.0 } });
  await emitAck(host, 'game:action', { action: 'startClock' });
  await new Promise((r) => setTimeout(r, 100));
  await emitAck(host, 'game:action', { action: 'stop', payload: { playerId: created.playerId } });
  await new Promise((r) => setTimeout(r, 250));
  await emitAck(p2, 'game:action', { action: 'stop', payload: { playerId: j2.playerId } });
  await emitAck(p3, 'game:action', { action: 'stop', payload: { playerId: j3.playerId } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [13/20] 盲測讀秒 通過');

  // 14. 海盜桶插劍
  await emitAck(host, 'game:start', { gameType: 'pirate' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'pirate');
  let prGuard = 0;
  while (latestState.gameState.status !== 'finished' && prGuard < 14) {
    prGuard++;
    const pr = latestState.gameState.pirate;
    const slot = pr.slots.find((x) => !x.stabbed);
    await emitAck(clientById.get(pr.turnOrder[pr.turnIndex]), 'game:action', { action: 'stab', payload: { slotIndex: slot.index } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [14/20] 海盜桶插劍 通過');

  // 15. 閃電搶答（綠燈反應對決）
  await emitAck(host, 'game:start', { gameType: 'reflex' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'reflex');
  await emitAck(host, 'game:action', { action: 'start', payload: { fastTest: true } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.reflex?.phase === 'green');
  await emitAck(p2, 'game:action', { action: 'press', payload: { playerId: j2.playerId } });
  await emitAck(p3, 'game:action', { action: 'press', payload: { playerId: j3.playerId } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  assert.equal(latestState.gameState.result.payer.id, created.playerId);
  console.log('✅ [15/20] 閃電搶答 通過');

  // 16. 猜拳淘汰賽（驗證秘密出拳不外洩 + 分出唯一輸家）
  await emitAck(host, 'game:start', { gameType: 'rps' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'rps');
  await emitAck(host, 'game:action', { action: 'pick', payload: { playerId: created.playerId, choice: 'rock' } });
  await waitForCondition(() => latestState, (s) => Boolean(latestState.gameState.rps.picks[created.playerId]));
  assert.equal(latestState.gameState.rps.picks[created.playerId].locked, true, '秘密出拳未開牌前應隱藏');
  await emitAck(p2, 'game:action', { action: 'pick', payload: { playerId: j2.playerId, choice: 'rock' } });
  await emitAck(p3, 'game:action', { action: 'pick', payload: { playerId: j3.playerId, choice: 'scissors' } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  assert.equal(latestState.gameState.result.payer.id, j3.playerId, '剪刀輸給兩顆石頭應買單');
  console.log('✅ [16/20] 猜拳淘汰賽 通過');

  // 17. 踩地雷棋盤
  await emitAck(host, 'game:start', { gameType: 'minesweeper' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'minesweeper');
  let msGuard = 0;
  while (latestState.gameState.status !== 'finished' && msGuard < 18) {
    msGuard++;
    const ms = latestState.gameState.minesweeper;
    const cell = ms.cells.find((x) => !x.opened);
    await emitAck(clientById.get(ms.turnOrder[ms.turnIndex]), 'game:action', { action: 'openCell', payload: { cellIndex: cell.index } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [17/20] 踩地雷棋盤 通過');

  // 18. 撲克比大小
  await emitAck(host, 'game:start', { gameType: 'highcard' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'highcard');
  let hcGuard = 0;
  while (latestState.gameState.status !== 'finished' && hcGuard < 10) {
    hcGuard++;
    await emitAck(host, 'game:action', { action: 'drawAll' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [18/20] 撲克比大小 通過');

  // 19. 少數決心理戰（3 人：1 選 A 逃脫，剩 2 人選不同邊分勝負）
  await emitAck(host, 'game:start', { gameType: 'minority' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'minority');
  await emitAck(host, 'game:action', { action: 'vote', payload: { playerId: created.playerId, side: 'A' } });
  await emitAck(p2, 'game:action', { action: 'vote', payload: { playerId: j2.playerId, side: 'B' } });
  await emitAck(p3, 'game:action', { action: 'vote', payload: { playerId: j3.playerId, side: 'B' } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.minority?.activeIds?.length === 2);
  await emitAck(p2, 'game:action', { action: 'vote', payload: { playerId: j2.playerId, side: 'A' } });
  await emitAck(p3, 'game:action', { action: 'vote', payload: { playerId: j3.playerId, side: 'B' } });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [19/20] 少數決心理戰 通過');

  // 20. 毒藥試飲
  await emitAck(host, 'game:start', { gameType: 'potion' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'potion');
  assert.equal(latestState.gameState.potion.bottles.length, 3);
  while (latestState.gameState.status !== 'finished') {
    const pt = latestState.gameState.potion;
    const bottle = pt.bottles.find((x) => !x.drunk);
    await emitAck(clientById.get(pt.turnOrder[pt.turnIndex]), 'game:action', { action: 'drink', payload: { bottleIndex: bottle.index } });
  }
  console.log('✅ [20/20] 毒藥試飲 通過');

  assert.equal(latestState.history.length, 20);
  [host, p2, p3].forEach((c) => c.close());
  await new Promise((resolve) => httpServer.close(resolve));
  console.log('\n🎉 15 項大樣本機率審計 + 全部 20 種遊戲多人端對端測試 100% 通過！');
}

runTests().catch((err) => {
  console.error('❌ 測試失敗：', err);
  process.exit(1);
});
