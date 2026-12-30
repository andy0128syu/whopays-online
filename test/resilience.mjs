import assert from 'node:assert/strict';
import { io as createClient } from 'socket.io-client';
import { createAppServer } from '../server/index.js';
import { GAME_TIMINGS } from '../server/games.js';
import { GAME_LIST } from '../server/roomStore.js';

/* 斷線、離開與異常輸入情境：把等待時間縮短後逐項驗證 */
Object.assign(GAME_TIMINGS, {
  choiceMs: 400,
  offlineChoiceMs: 200,
  autoChoiceMs: 30,
  reflexMs: 400,
  raceMs: 400,
  stopwatchGraceMs: -4600
});

const { httpServer, io } = createAppServer({ hostGraceMs: 300, versionedAssets: true });
await new Promise((resolve) => httpServer.listen(0, '127.0.0.1', resolve));
const baseUrl = `http://127.0.0.1:${httpServer.address().port}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function connect() {
  const socket = createClient(baseUrl, { transports: ['websocket'], reconnection: false });
  socket.pingDelay = 0;
  socket.on('latency:ping', (ack) => setTimeout(ack, socket.pingDelay));
  socket.on('room:state', (s) => (socket.state = s));
  await new Promise((r) => socket.once('connect', r));
  return socket;
}

async function send(socket, event, payload = {}) {
  const res = await socket.timeout(3000).emitWithAck(event, payload);
  await sleep(15);
  return res;
}

const act = (socket, action, payload = {}) => send(socket, 'game:action', { action, payload });

async function until(check, label, ms = 5000) {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error(`逾時：${label}`);
    await sleep(20);
  }
}

/** 建房並讓指定人數加入，第一位是房主 */
async function makeRoom(guests = 1) {
  const host = await connect();
  const created = await send(host, 'room:create', { hostName: '房主' });
  const people = [{ socket: host, id: created.playerId, token: created.token }];
  for (let i = 0; i < guests; i++) {
    const socket = await connect();
    const res = await send(socket, 'room:join', { code: created.roomCode, name: `客${i + 1}` });
    people.push({ socket, id: res.playerId, token: res.token });
  }
  return { code: created.roomCode, people, created };
}

const finished = (socket) => () => socket.state.gameState?.status === 'finished';

const tests = {
  '異常輸入不會讓伺服器停擺': async () => {
    const s = await connect();
    const events = ['room:create', 'room:join', 'game:start', 'game:action', 'room:updateConfig', 'party:emote'];
    for (const e of events) for (const bad of [null, 5, 'x', [], undefined]) s.emit(e, bad, 'not-a-function');
    await sleep(100);
    assert.equal((await fetch(`${baseUrl}/api/health`).then((r) => r.json())).ok, true);
    s.close();
  },

  '房主離線後自動移交，回來後仍在房內': async () => {
    const { code, people: [host, guest] } = await makeRoom();
    host.socket.close();
    await sleep(100);
    assert.equal(guest.socket.state.hostId, host.id, '寬限期內不移交');
    await until(() => guest.socket.state.hostId === guest.id, '移交房主');
    assert.equal((await send(guest.socket, 'game:start')).ok, true);
    const back = await connect();
    const res = await send(back, 'room:join', { code, name: '房主', token: host.token });
    assert.equal(res.reconnected, true);
    assert.equal(back.state.hostId, guest.id);
  },

  '房主在寬限期內重連則不移交': async () => {
    const { code, people: [host, guest] } = await makeRoom();
    host.socket.close();
    await sleep(60);
    await send(await connect(), 'room:join', { code, name: '房主', token: host.token });
    await sleep(400);
    assert.equal(guest.socket.state.hostId, host.id);
  },

  '全員離線後，先回來的人會接任房主': async () => {
    const { code, people: [host, guest] } = await makeRoom();
    host.socket.close();
    guest.socket.close();
    await sleep(400);
    const back = await connect();
    await send(back, 'room:join', { code, name: '客1', token: guest.token });
    await until(() => back.state.hostId === guest.id, '接任房主');
  },

  '手動移交房主的權限': async () => {
    const { people: [host, guest] } = await makeRoom();
    assert.equal((await send(guest.socket, 'room:transferHost', { playerId: guest.id })).ok, false);
    assert.equal((await send(host.socket, 'room:transferHost', { playerId: 'nobody' })).ok, false);
    assert.equal((await send(host.socket, 'room:transferHost', { playerId: guest.id })).ok, true);
    assert.equal(guest.socket.state.hostId, guest.id);
  },

  '主動離開會釋出名額並移交房主': async () => {
    const { people: [host, guest] } = await makeRoom();
    await send(host.socket, 'room:leave');
    assert.deepEqual(guest.socket.state.players.map((p) => p.id), [guest.id]);
    assert.equal(guest.socket.state.hostId, guest.id);
  },

  '最後一位真人離開後房間關閉': async () => {
    const { code, people: [host] } = await makeRoom(0);
    await send(host.socket, 'room:addProxies', { names: 'A,B' });
    await send(host.socket, 'room:leave');
    assert.equal((await send(await connect(), 'room:join', { code, name: 'X' })).ok, false);
  },

  '被移出的玩家收到通知且無法用舊憑證回來': async () => {
    const { code, people: [host, guest] } = await makeRoom();
    let kicked = false;
    guest.socket.on('room:kicked', () => (kicked = true));
    await send(host.socket, 'room:removePlayer', { playerId: guest.id });
    assert.equal(kicked, true);
    const res = await send(await connect(), 'room:join', { code, name: '客1', token: guest.token });
    assert.equal(res.reconnected, false);
  },

  '20 種玩法進行中有人離開都能玩完': async () => {
    for (const { id } of GAME_LIST) {
      const { people: [host, a, b] } = await makeRoom(2);
      const h = host.socket;
      assert.equal((await send(h, 'game:start', { gameType: id })).ok, true);
      if (id === 'horse') await act(h, 'startRace');
      if (id === 'stopwatch') await act(h, 'startClock');
      if (id === 'reflex') await act(h, 'start', { fastTest: true });
      await send(a.socket, 'room:leave');
      assert.equal(h.state.players.length, 3, `${id}：本局結束前保留資料`);
      b.socket.close();
      await sleep(30);
      const open = (list, key) => list.find((x) => !x[key]).index;
      const steps = {
        ladder: () => act(h, 'revealAll'),
        wheel: () => act(h, 'spin'),
        cards: (g) => act(h, 'flipCard', { cardIndex: open(g.items, 'flipped') }),
        password: (g) => act(h, 'guess', { number: g.min }),
        dice: () => act(h, 'rollAll'),
        horse: () => act(h, 'tap', { playerId: host.id }),
        bomb: () => act(h, 'passBomb'),
        crocodile: (g) => act(h, 'pressTooth', { toothIndex: open(g.teeth, 'pressed') }),
        scratch: () => act(h, 'scratchRevealAll'),
        slot: (g) => act(h, g.phase === 'ready' ? 'spin' : 'stopReel'),
        roulette: () => act(h, 'pull'),
        balloon: () => act(h, 'pump', { count: 1 }),
        stopwatch: () => sleep(50),
        pirate: (g) => act(h, 'stab', { slotIndex: open(g.slots, 'stabbed') }),
        reflex: () => sleep(50),
        rps: () => act(h, 'pick', { choice: 'rock' }),
        minesweeper: (g) => act(h, 'openCell', { cellIndex: open(g.cells, 'opened') }),
        highcard: () => act(h, 'drawAll'),
        minority: () => act(h, 'vote', { side: 'A' }),
        potion: (g) => act(h, 'drink', { bottleIndex: open(g.bottles, 'drunk') })
      };
      const start = Date.now();
      while (!finished(h)()) {
        if (Date.now() - start > 9000) throw new Error(`${id} 卡住了`);
        await steps[id](h.state.gameState[id]);
      }
      await sleep(20);
      assert.equal(h.state.players.length, 2, `${id}：結算後移除已離開者`);
      assert.equal(h.state.players.some((p) => p.id === a.id), false);
      h.close();
    }
  },

  '猜拳倒數結束由系統代選，剩代打也會自動完成': async () => {
    for (const [gameType, action, payload] of [
      ['rps', 'pick', { choice: 'rock' }],
      ['minority', 'vote', { side: 'A' }]
    ]) {
      const { people: [host, guest] } = await makeRoom();
      await send(host.socket, 'room:addProxies', { names: 'A,B,C' });
      await send(host.socket, 'game:start', { gameType });
      await sleep(500);
      assert.equal(host.socket.state.gameState[gameType].subRound, 1, '還沒人選時不倒數');
      while (!finished(host.socket)()) {
        const g = host.socket.state.gameState[gameType];
        const actor = [host, guest].find((p) => g.activeIds.includes(p.id));
        if (actor) await act(actor.socket, action, { playerId: actor.id, ...payload });
        const round = g.subRound;
        await until(
          () => finished(host.socket)() || host.socket.state.gameState[gameType].subRound !== round,
          `${gameType} 下一輪`
        );
      }
    }
  },

  '閃電搶答會扣除網路延遲': async () => {
    const room = await makeRoom(0);
    const h = room.people[0];
    const laggy = await connect();
    laggy.pingDelay = 200;
    const joined = await send(laggy, 'room:join', { code: room.code, name: '慢網路' });
    await sleep(300);
    await send(h.socket, 'game:start', { gameType: 'reflex' });
    await act(h.socket, 'start', { fastTest: true });
    await until(() => h.socket.state.gameState.reflex.phase === 'green', '綠燈');
    await sleep(120);
    await act(h.socket, 'press');
    await sleep(90);
    await act(laggy, 'press');
    await until(finished(h.socket), '搶答結算');
    assert.equal(h.socket.state.gameState.result.payer.id, h.id, '實際反應較慢的是房主');
    assert.ok(h.socket.state.gameState.reflex.reactions[joined.playerId] < 100);
  },

  '進行中重新出題需要確認並通知全房間': async () => {
    const { people: [host, guest] } = await makeRoom();
    const toasts = [];
    guest.socket.on('party:toast', (t) => toasts.push(t.text));
    await send(host.socket, 'game:start', { gameType: 'cards' });
    assert.equal((await send(host.socket, 'game:start')).ok, false);
    assert.equal((await send(host.socket, 'game:start', { restart: true })).ok, true);
    assert.ok(toasts.some((t) => t.includes('重新出題')));
  },

  '彈幕限制每秒 2 則': async () => {
    const { people: [host, guest] } = await makeRoom();
    let count = 0;
    guest.socket.on('party:emote', () => count++);
    for (let i = 0; i < 30; i++) host.socket.emit('party:emote', { emoji: '🔥' });
    await sleep(200);
    assert.equal(count, 2);
  },

  '結算帶總餐費，玩法清單只在加入時傳送': async () => {
    const { created, people: [host, guest] } = await makeRoom();
    assert.equal(created.gameList.length, 20);
    assert.equal('gameList' in host.socket.state, false);
    await send(host.socket, 'room:updateMealCost', { mealCost: 300 });
    await send(guest.socket, 'room:updateMealCost', { mealCost: 200 });
    await send(host.socket, 'game:start', { gameType: 'ladder' });
    await act(host.socket, 'revealAll');
    assert.equal(host.socket.state.gameState.result.totalMealCost, 500);
    assert.equal(host.socket.state.history[0].totalMealCost, 500);
  },

  '付款方式的金額加總等於總餐費，壽星免付': async () => {
    const { people: [host, a, b, bday] } = await makeRoom(3);
    const h = host.socket;
    await send(h, 'room:updateMealCost', { mealCost: 1001 });
    await send(h, 'room:updateMultiplier', { playerId: bday.id, value: 0, isExact: true });
    assert.equal((await send(a.socket, 'room:updateConfig', { matchConfig: { payMode: 'half' } })).ok, false);
    for (const [payMode, size, payerCount] of [['all', 1, 1], ['half', 3, 1], ['two', 2, 2], ['bogus', 2, 2]]) {
      await send(h, 'room:updateConfig', { matchConfig: { payMode } });
      await send(h, 'game:start', { gameType: 'ladder' });
      await act(h, 'revealAll');
      const { shares } = h.state.gameState.result.settlement;
      assert.equal(shares.length, size, payMode);
      assert.equal(new Set(shares.map((s) => s.id)).size, size);
      assert.equal(shares.filter((s) => s.isPayer).length, payerCount);
      assert.equal(shares.reduce((sum, s) => sum + s.amount, 0), 1001);
      assert.equal(shares.some((s) => s.id === bday.id), false);
    }
    const total = Object.values(h.state.totalPayCounts).reduce((x, y) => x + y, 0);
    assert.equal(total, 6, '兩人平分時兩位都累計');
  },

  '本人用同名加入時接手代打座位': async () => {
    const { code, people: [host] } = await makeRoom(0);
    await send(host.socket, 'room:addProxies', { names: '阿華,佳佳' });
    const seat = host.socket.state.players.find((p) => p.name === '阿華');
    await send(host.socket, 'room:updateMealCost', { playerId: seat.id, mealCost: 250 });
    const res = await send(await connect(), 'room:join', { code, name: '阿華' });
    assert.equal(res.playerId, seat.id);
    const now = host.socket.state.players;
    assert.equal(now.length, 3);
    assert.deepEqual(now.filter((p) => p.name === '阿華').map((p) => [p.isLocalProxy, p.mealCost]), [[false, 250]]);
    await send(host.socket, 'game:start', { gameType: 'cards' });
    const mid = await send(await connect(), 'room:join', { code, name: '佳佳' });
    assert.notEqual(mid.playerId, now.find((p) => p.name === '佳佳').id, '進行中不接手');
  },

  '靜態檔版本網址可長期快取': async () => {
    const res = await fetch(`${baseUrl}/?room=ABCD`);
    const html = await res.text();
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assert.ok(html.includes(`content="${baseUrl}/icons/og.png"`));
    const js = html.match(/src="(\/v\/\w+\/js\/app\.js)"/)[1];
    for (const url of [js, js.replace('app.js', 'games/wheel.js')]) {
      const asset = await fetch(baseUrl + url);
      assert.equal(asset.status, 200);
      assert.match(asset.headers.get('cache-control'), /immutable/);
    }
    for (const icon of ['icon.svg', 'icon-180.png', 'og.png']) {
      assert.equal((await fetch(`${baseUrl}/icons/${icon}`)).status, 200);
    }
  }
};

console.log('\n🔌 開始執行斷線與異常情境測試...');
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  try {
    await run();
    console.log(`✅ ${name}`);
  } catch (err) {
    failed++;
    console.error(`❌ ${name}\n`, err);
  }
}
io.close();
console.log(failed ? `\n${failed} 項失敗` : '\n🎉 斷線與異常情境測試全部通過！');
process.exit(failed ? 1 : 0);
