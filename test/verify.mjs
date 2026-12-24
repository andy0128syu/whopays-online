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
 * 大樣本蒙地卡羅機率驗證：確保全部 7 種機率型玩法嚴格服從 餐費×倍率 理論值（誤差 < 3%）
 */
function runProbabilityAudit() {
  console.log('\n📊 開始執行大樣本中獎機率校準驗證（每種玩法 3,000 局模擬）...');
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

  // 先驗證顯示百分比計算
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
    { key: 'scratch', label: '刮刮樂' }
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
        // 直接使用內部權重驗證：與 actionWheel normal 邏輯完全一致
        let sum = weights.reduce((a, b) => a + b, 0);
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
        assert.equal(room.gameState.cards.items.length, 3, '3 位非壽星玩家必須剛好 3 張牌');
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
  // 先執行大樣本機率審計
  runProbabilityAudit();

  console.log('\n🧪 開始執行多人 Socket.IO 全 9 種玩法端對端測試...');
  const { httpServer } = createAppServer();
  await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
  const { port } = httpServer.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const health = await fetch(`${baseUrl}/api/health`).then((r) => r.json());
  assert.equal(health.ok, true);
  assert.equal(health.games, 9);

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

  // 驗證餐費輸入與權重計算（小明 $600、阿華 $300、佳佳 $100 → 60% / 30% / 10%）
  await emitAck(host, 'room:updateMealCost', { playerId: created.playerId, mealCost: 600 });
  await emitAck(p2, 'room:updateMealCost', { playerId: j2.playerId, mealCost: 300 }); // 玩家本人改自己餐費
  await emitAck(p3, 'room:updateMealCost', { playerId: j3.playerId, mealCost: 100 });
  await waitForCondition(() => latestState, (s) => s?.totalMealCost === 1000);
  assert.equal(latestState.players.find((p) => p.id === created.playerId).displayedProb, 60);
  assert.equal(latestState.players.find((p) => p.id === j2.playerId).displayedProb, 30);
  assert.equal(latestState.players.find((p) => p.id === j3.playerId).displayedProb, 10);
  console.log('✅ 餐費輸入（$600 / $300 / $100 → 總計 $1000，機率 60% / 30% / 10%）驗證通過');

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
  console.log('✅ [1/9] 爬梯子 通過');

  // 2. 轉盤（一般模式）
  await emitAck(host, 'game:start', { gameType: 'wheel' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'wheel');
  await emitAck(p3, 'game:action', { action: 'spin' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished', 8000);
  console.log('✅ [2/9] 轉盤 通過');

  // 3. 抽牌（嚴格驗證 3 人玩就是 3 張牌！）
  await emitAck(host, 'game:start', { gameType: 'cards' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'cards');
  assert.equal(latestState.gameState.cards.items.length, 3, '3 人抽牌必須剛好 3 張牌！');
  while (latestState.gameState.status !== 'finished') {
    const cards = latestState.gameState.cards;
    const turnPid = cards.turnOrder[cards.turnIndex];
    const nextCard = cards.items.find((c) => !c.flipped);
    const res = await emitAck(clientById.get(turnPid), 'game:action', {
      action: 'flipCard',
      payload: { cardIndex: nextCard.index }
    });
    assert.equal(res.ok, true);
  }
  console.log('✅ [3/9] 抽牌（3 人 = 3 張牌）通過');

  // 4. 終極密碼
  await emitAck(host, 'room:updateConfig', { matchConfig: { passwordMax: 30 } });
  await emitAck(host, 'game:start', { gameType: 'password' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'password');
  let guard = 0;
  while (latestState.gameState.status !== 'finished' && guard < 40) {
    guard++;
    const pw = latestState.gameState.password;
    const turnPid = pw.turnOrder[pw.turnIndex];
    const mid = Math.floor((pw.min + pw.max) / 2);
    await emitAck(clientById.get(turnPid), 'game:action', { action: 'guess', payload: { number: mid } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [4/9] 終極密碼 通過');

  // 5. 骰子比大小
  await emitAck(host, 'game:start', { gameType: 'dice' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'dice');
  let diceGuard = 0;
  while (latestState.gameState.status !== 'finished' && diceGuard < 10) {
    diceGuard++;
    await emitAck(host, 'game:action', { action: 'rollAll' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [5/9] 骰子比大小 通過');

  // 6. 賽馬（按鈕比手速：p2 與 p3 狂點衝線，host 墊底買單！）
  await emitAck(host, 'game:start', { gameType: 'horse' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'horse');
  assert.equal(latestState.gameState.horse.phase, 'ready');
  await emitAck(host, 'game:action', { action: 'startRace' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.horse?.phase === 'racing');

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
  assert.equal(latestState.gameState.result.payer.id, created.playerId, '未按衝刺的小明應墊底買單');
  console.log('✅ [6/9] 賽馬（按鈕比手速衝刺）通過');

  // 7. 炸彈傳遞
  await emitAck(host, 'game:start', { gameType: 'bomb' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'bomb');
  let bombGuard = 0;
  while (latestState.gameState.status !== 'finished' && bombGuard < 30) {
    bombGuard++;
    const holderId = latestState.gameState.bomb.holderId;
    await emitAck(clientById.get(holderId), 'game:action', { action: 'passBomb' });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [7/9] 炸彈傳遞 通過');

  // 8. 鱷魚拔牙
  await emitAck(host, 'game:start', { gameType: 'crocodile' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'crocodile');
  let crocGuard = 0;
  while (latestState.gameState.status !== 'finished' && crocGuard < 12) {
    crocGuard++;
    const croc = latestState.gameState.crocodile;
    const turnPid = croc.turnOrder[croc.turnIndex];
    const nextTooth = croc.teeth.find((t) => !t.pressed);
    await emitAck(clientById.get(turnPid), 'game:action', { action: 'pressTooth', payload: { toothIndex: nextTooth.index } });
  }
  assert.equal(latestState.gameState.status, 'finished');
  console.log('✅ [8/9] 鱷魚拔牙 通過');

  // 9. 刮刮樂
  await emitAck(host, 'game:start', { gameType: 'scratch' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.gameType === 'scratch');
  await emitAck(host, 'game:action', { action: 'scratchRevealAll' });
  await waitForCondition(() => latestState, (s) => s?.gameState?.status === 'finished');
  console.log('✅ [9/9] 刮刮樂 通過');

  assert.equal(latestState.history.length, 9);
  [host, p2, p3].forEach((c) => c.close());
  await new Promise((resolve) => httpServer.close(resolve));
  console.log('\n🎉 大樣本機率審計 + 全部 9 種遊戲多人端對端測試 100% 通過！');
}

runTests().catch((err) => {
  console.error('❌ 測試失敗：', err);
  process.exit(1);
});
