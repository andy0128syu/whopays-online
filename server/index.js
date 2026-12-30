import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
import { readFileSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import QRCode from 'qrcode';

import {
  createRoom,
  getRoom,
  joinRoom,
  addLocalProxyPlayers,
  removePlayer,
  handleDisconnect,
  updateMultiplier,
  updateMealCost,
  resetAllMealCosts,
  resetAllMultipliers,
  shufflePlayersOrder,
  clearProxyPlayers,
  resetMatchProgress,
  clearHistory,
  serializeRoomForClient,
  assignNewHost,
  transferHost,
  isRoundActive,
  deleteRoom,
  GAME_LIST
} from './roomStore.js';
import { PAY_MODES } from './settlement.js';
import {
  startGameRound,
  handleGameAction,
  sanitizeGameState,
  clearRoomTimers,
  syncChoiceTimer
} from './games.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, '..', 'public');

const PORT = Number(process.env.PORT) || 3000;

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) {
    for (const net of nets[name] || []) {
      if (net.family === 'IPv4' && !net.internal) {
        return net.address;
      }
    }
  }
  return 'localhost';
}

const HOST_GRACE_MS = 30000; // 房主離線多久後自動移交
const EMOTES_PER_SECOND = 2;

/** 依 public 內容計算版本碼，內容一變網址就跟著變，才能放心長期快取 */
function computeAssetVersion() {
  const hash = createHash('sha256');
  const files = readdirSync(PUBLIC_DIR, { recursive: true, withFileTypes: true })
    .filter((f) => f.isFile())
    .map((f) => path.join(f.parentPath ?? f.path, f.name))
    .sort();
  for (const file of files) hash.update(file).update(readFileSync(file));
  return hash.digest('hex').slice(0, 10);
}

function escapeAttr(value) {
  return String(value).replace(/[&"<>]/g, (c) => `&#${c.charCodeAt(0)};`);
}

export function createAppServer({
  hostGraceMs = HOST_GRACE_MS,
  versionedAssets = process.env.NODE_ENV === 'production'
} = {}) {
  const app = express();
  app.set('trust proxy', 1);
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    pingInterval: 15000,
    pingTimeout: 25000
  });

  app.use(express.json());

  const assetVersion = versionedAssets ? computeAssetVersion() : null;
  const sendIndex = (req, res) => {
    const origin =
      process.env.RENDER_EXTERNAL_URL || `${req.protocol}://${req.headers.host || 'localhost'}`;
    let html = readFileSync(path.join(PUBLIC_DIR, 'index.html'), 'utf8').replaceAll(
      '__ORIGIN__',
      escapeAttr(origin)
    );
    if (assetVersion) {
      html = html
        .replace('href="/styles.css"', `href="/v/${assetVersion}/styles.css"`)
        .replace('src="/js/app.js"', `src="/v/${assetVersion}/js/app.js"`);
    }
    res.set('Cache-Control', 'no-cache').type('html').send(html);
  };
  app.get(['/', '/index.html'], sendIndex);
  if (assetVersion) {
    app.use(
      `/v/${assetVersion}`,
      express.static(PUBLIC_DIR, { index: false, maxAge: '1y', immutable: true })
    );
  }
  app.use(express.static(PUBLIC_DIR, { index: false }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, timestamp: Date.now(), games: GAME_LIST.length });
  });

  app.get('/api/server-info', (req, res) => {
    const lanIp = getLanIp();
    const hostHeader = req.headers.host || `localhost:${PORT}`;
    res.json({
      lanIp,
      port: PORT,
      lanUrl: `http://${lanIp}:${PORT}`,
      requestOrigin: `${req.protocol}://${hostHeader}`
    });
  });

  app.get('/api/qr', async (req, res) => {
    const target = String(req.query.url || '').slice(0, 500);
    if (!target) {
      return res.status(400).json({ error: '缺少 url 參數' });
    }
    try {
      const dataUrl = await QRCode.toDataURL(target, {
        width: 240,
        margin: 2,
        color: { dark: '#1f1a17', light: '#ffffff' }
      });
      res.json({ dataUrl });
    } catch {
      res.status(500).json({ error: 'QR Code 產生失敗' });
    }
  });

  function broadcastRoom(room) {
    syncChoiceTimer(room, () => broadcastRoom(room));
    const payload = serializeRoomForClient(room, sanitizeGameState);
    io.to(room.code).emit('room:state', payload);
  }

  function getSocketContext(socket) {
    const { roomCode, playerId } = socket.data || {};
    if (!roomCode || !playerId) return null;
    const room = getRoom(roomCode);
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;
    return { room, player };
  }

  function toastRoom(room, text) {
    io.to(room.code).emit('party:toast', { text });
  }

  /** 房主離線時開始倒數，逾時仍未回來就移交給在線玩家 */
  function scheduleHostCheck(room) {
    const host = room.players.find((p) => p.id === room.hostId);
    if (host?.connected) {
      clearTimeout(room._hostTimer);
      room._hostTimer = null;
      return;
    }
    if (room._hostTimer) return;
    room._hostTimer = setTimeout(() => {
      room._hostTimer = null;
      if (getRoom(room.code) !== room) return;
      const current = room.players.find((p) => p.id === room.hostId);
      if (current?.connected) return;
      const hasOnline = room.players.some((p) => !p.isLocalProxy && !p.leaving && p.connected);
      if (!hasOnline) return; // 等有人回來時會再次檢查
      assignNewHost(room);
      const next = room.players.find((p) => p.id === room.hostId);
      broadcastRoom(room);
      toastRoom(room, `👑 房主離線太久，已移交給 ${next.name}`);
    }, hostGraceMs);
    room._hostTimer.unref?.();
  }

  /** 玩家主動離開：釋出名額，最後一位真人離開時關閉房間 */
  function leaveRoom(room, player) {
    const wasHost = player.id === room.hostId;
    const isLastRealPlayer = !room.players.some(
      (p) => p.id !== player.id && !p.isLocalProxy && !p.leaving
    );
    if (isLastRealPlayer) {
      clearTimeout(room._hostTimer);
      clearRoomTimers(room);
      deleteRoom(room);
      return;
    }
    removePlayer(room, player.id);
    broadcastRoom(room);
    const next = room.players.find((p) => p.id === room.hostId);
    toastRoom(room, `🚪 ${player.name} 離開了房間${wasHost && next ? `，房主改由 ${next.name} 擔任` : ''}`);
    scheduleHostCheck(room);
  }

  function detachSocket(socket) {
    if (socket.data.roomCode) socket.leave(socket.data.roomCode);
    socket.data.roomCode = null;
    socket.data.playerId = null;
  }

  /** 換房或重新建房前，先退出這條連線原本所在的房間 */
  function leaveCurrentRoom(socket) {
    const ctx = getSocketContext(socket);
    detachSocket(socket);
    if (ctx) leaveRoom(ctx.room, ctx.player);
  }

  /** 量測往返延遲，取最近 5 次的最小值，供比反應的玩法校正 */
  function measureLatency(socket) {
    const startedAt = Date.now();
    socket.timeout(3000).emit('latency:ping', (err) => {
      if (err) return;
      const samples = (socket.data.rttSamples ||= []);
      samples.push(Date.now() - startedAt);
      if (samples.length > 5) samples.shift();
      const ctx = getSocketContext(socket);
      if (ctx) ctx.player.rtt = Math.min(...samples);
    });
  }

  io.on('connection', (socket) => {
    // 統一把關：不合格式的資料一律視為空物件，單一事件出錯也不會讓整個伺服器停擺
    const on = (event, handler) => {
      socket.on(event, (...args) => {
        const last = args[args.length - 1];
        const ack = typeof last === 'function' ? last : undefined;
        const first = args[0];
        const payload = first && typeof first === 'object' ? first : {};
        try {
          handler(payload, ack);
        } catch (err) {
          console.error(`[${event}]`, err);
          ack?.({ ok: false, error: '伺服器處理時發生錯誤，請再試一次。' });
        }
      });
    };

    const latencyTimer = setInterval(() => measureLatency(socket), 10000);

    on('time:sync', (_payload, ack) => ack?.({ now: Date.now() }));

    on('room:leave', (_payload, ack) => {
      leaveCurrentRoom(socket);
      ack?.({ ok: true });
    });

    on('room:transferHost', ({ playerId } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以移交房主身分。' });
      }
      const res = transferHost(ctx.room, playerId);
      if (res.error) return ack?.({ ok: false, error: res.error });
      broadcastRoom(ctx.room);
      toastRoom(ctx.room, `👑 ${res.host.name} 成為新房主`);
      ack?.({ ok: true });
    });

    on('room:create', ({ hostName } = {}, ack) => {
      leaveCurrentRoom(socket);
      const { room, player } = createRoom({
        hostName,
        socketId: socket.id
      });
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;
      socket.join(room.code);
      measureLatency(socket);
      broadcastRoom(room);
      if (typeof ack === 'function') {
        ack({
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          gameList: GAME_LIST,
          state: serializeRoomForClient(room, sanitizeGameState)
        });
      }
    });

    on('room:join', ({ code, name, token } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (ctx && ctx.room !== getRoom(code) && getRoom(code)) leaveCurrentRoom(socket);
      const res = joinRoom(code, {
        name,
        socketId: socket.id,
        token
      });
      if (res.error) {
        ack?.({ ok: false, error: res.error });
        return;
      }
      const { room, player, reconnected } = res;
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;
      socket.join(room.code);
      measureLatency(socket);
      scheduleHostCheck(room);
      broadcastRoom(room);

      if (!reconnected) {
        io.to(room.code).emit('party:toast', {
          text: `🎉 ${player.name} 加入了房間！`
        });
      }

      if (typeof ack === 'function') {
        ack({
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          reconnected,
          gameList: GAME_LIST,
          state: serializeRoomForClient(room, sanitizeGameState)
        });
      }
    });

    on('room:addProxies', ({ names } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以新增代打玩家。' });
      }
      const res = addLocalProxyPlayers(ctx.room, names);
      if (res.error) return ack?.({ ok: false, error: res.error });
      broadcastRoom(ctx.room);
      ack?.({ ok: true, count: res.added.length });
    });

    on('room:removePlayer', ({ playerId } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId && ctx.player.id !== playerId) {
        return ack?.({ ok: false, error: '沒有權限移除其他玩家。' });
      }
      const target = ctx.room.players.find((p) => p.id === playerId);
      const targetSocket = target?.socketId ? io.sockets.sockets.get(target.socketId) : null;
      const res = removePlayer(ctx.room, playerId);
      if (res.error) return ack?.({ ok: false, error: res.error });
      if (targetSocket) {
        detachSocket(targetSocket);
        targetSocket.emit('room:kicked');
      }
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:updateMultiplier', ({ playerId, delta, value, isExact } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以調整倍率。' });
      }
      updateMultiplier(ctx.room, playerId, isExact ? value : delta, Boolean(isExact));
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:updateMealCost', ({ playerId, mealCost } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      const targetId = playerId || ctx.player.id;
      if (ctx.player.id !== ctx.room.hostId && ctx.player.id !== targetId) {
        return ack?.({ ok: false, error: '只能修改自己的餐費（或由房主統一修改）。' });
      }
      updateMealCost(ctx.room, targetId, mealCost);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:resetMealCosts', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清空餐費。' });
      }
      resetAllMealCosts(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:resetMultipliers', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以重設倍率。' });
      }
      resetAllMultipliers(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:shufflePlayers', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以打亂順序。' });
      }
      shufflePlayersOrder(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:clearProxies', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清空代打名單。' });
      }
      clearProxyPlayers(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:updateConfig', ({ matchConfig } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以修改遊戲設定。' });
      }

      const prevWinMode = ctx.room.matchConfig.winMode;
      if (matchConfig && typeof matchConfig === 'object') {
        const allowedWin = ['single', 'first2', 'first3'];
        const allowedSwitch = ['fixed', 'random', 'sequential'];
        if (allowedWin.includes(matchConfig.winMode)) {
          ctx.room.matchConfig.winMode = matchConfig.winMode;
        }
        if (allowedSwitch.includes(matchConfig.gameSwitchMode)) {
          ctx.room.matchConfig.gameSwitchMode = matchConfig.gameSwitchMode;
        }
        if (PAY_MODES.includes(matchConfig.payMode)) {
          ctx.room.matchConfig.payMode = matchConfig.payMode;
        }
        if (GAME_LIST.some((g) => g.id === matchConfig.selectedGame)) {
          ctx.room.matchConfig.selectedGame = matchConfig.selectedGame;
        }
        if (['normal', 'elimination'].includes(matchConfig.wheelMode)) {
          ctx.room.matchConfig.wheelMode = matchConfig.wheelMode;
        }
        if ([30, 50, 100, 200, 500].includes(Number(matchConfig.passwordMax))) {
          ctx.room.matchConfig.passwordMax = Number(matchConfig.passwordMax);
        }
      }

      if (prevWinMode !== ctx.room.matchConfig.winMode) {
        resetMatchProgress(ctx.room);
      }
      ctx.room.updatedAt = Date.now();
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:resetMatch', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以重新開戰。' });
      }
      const voided = isRoundActive(ctx.room);
      clearRoomTimers(ctx.room);
      resetMatchProgress(ctx.room);
      toastRoom(ctx.room, voided ? '🔄 房主重新開戰，進行中的一局作廢' : '🔄 房主重新開戰，累計次數歸零');
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('room:clearHistory', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清除紀錄。' });
      }
      clearHistory(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('game:start', ({ gameType, restart } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以開局或切換下一局。' });
      }

      const voided = isRoundActive(ctx.room) ? ctx.room.gameState : null;
      if (voided && !restart) {
        return ack?.({ ok: false, error: '本局還在進行中，請先確認要重新出題。' });
      }
      const res = startGameRound(ctx.room, gameType || null);
      if (res.error) return ack?.({ ok: false, error: res.error });
      if (voided) {
        toastRoom(ctx.room, `🔄 房主重新出題，第 ${voided.roundNumber} 局 ${voided.gameName} 作廢`);
      }
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('game:action', ({ action, payload } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });

      const res = handleGameAction(
        ctx.room,
        ctx.player.id,
        action,
        payload || {},
        () => broadcastRoom(ctx.room)
      );
      if (res.error) return ack?.({ ok: false, error: res.error });
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    on('party:emote', ({ emoji, text } = {}) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return;
      const now = Date.now();
      const recent = (socket.data.emoteTimes || []).filter((t) => now - t < 1000);
      if (recent.length >= EMOTES_PER_SECOND) return;
      socket.data.emoteTimes = [...recent, now];
      const safeEmoji = String(emoji || '🔥').slice(0, 4);
      const safeText = String(text || '').slice(0, 18);
      io.to(ctx.room.code).emit('party:emote', {
        id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        playerId: ctx.player.id,
        playerName: ctx.player.name,
        playerColor: ctx.player.color,
        emoji: safeEmoji,
        text: safeText
      });
    });

    on('disconnect', () => {
      clearInterval(latencyTimer);
      const info = handleDisconnect(socket.id);
      if (info && info.room) {
        broadcastRoom(info.room);
        scheduleHostCheck(info.room);
      }
    });
  });

  return { app, httpServer, io };
}

const isMain =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const { httpServer } = createAppServer();
  httpServer.listen(PORT, '0.0.0.0', () => {
    const lanIp = getLanIp();
    console.log('');
    console.log('🎉 《今天誰買單｜多人線上同樂版》伺服器已啟動！');
    console.log(`   本機開啟：http://localhost:${PORT}`);
    console.log(`   同 Wi-Fi 手機掃描連線：http://${lanIp}:${PORT}`);
    console.log('');
  });
}
