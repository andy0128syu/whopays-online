import express from 'express';
import { createServer } from 'node:http';
import { Server } from 'socket.io';
import path from 'node:path';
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
  GAME_LIST
} from './roomStore.js';
import {
  startGameRound,
  handleGameAction,
  sanitizeGameState,
  clearRoomTimers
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

export function createAppServer() {
  const app = express();
  app.set('trust proxy', 1);
  const httpServer = createServer(app);
  const io = new Server(httpServer, {
    cors: { origin: '*' },
    pingInterval: 15000,
    pingTimeout: 25000
  });

  app.use(express.json());
  app.use(express.static(PUBLIC_DIR));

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

  io.on('connection', (socket) => {
    socket.on('room:create', ({ hostName } = {}, ack) => {
      const { room, player } = createRoom({
        hostName,
        socketId: socket.id
      });
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;
      socket.join(room.code);
      broadcastRoom(room);
      if (typeof ack === 'function') {
        ack({
          ok: true,
          roomCode: room.code,
          playerId: player.id,
          token: player.token,
          state: serializeRoomForClient(room, sanitizeGameState)
        });
      }
    });

    socket.on('room:join', ({ code, name, token } = {}, ack) => {
      const res = joinRoom(code, {
        name,
        socketId: socket.id,
        token
      });
      if (res.error) {
        if (typeof ack === 'function') ack({ ok: false, error: res.error });
        return;
      }
      const { room, player, reconnected } = res;
      socket.data.roomCode = room.code;
      socket.data.playerId = player.id;
      socket.join(room.code);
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
          state: serializeRoomForClient(room, sanitizeGameState)
        });
      }
    });

    socket.on('room:addProxies', ({ names } = {}, ack) => {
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

    socket.on('room:removePlayer', ({ playerId } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId && ctx.player.id !== playerId) {
        return ack?.({ ok: false, error: '沒有權限移除其他玩家。' });
      }
      const res = removePlayer(ctx.room, playerId);
      if (res.error) return ack?.({ ok: false, error: res.error });
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:updateMultiplier', ({ playerId, delta, value, isExact } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以調整倍率。' });
      }
      updateMultiplier(ctx.room, playerId, isExact ? value : delta, Boolean(isExact));
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:updateMealCost', ({ playerId, mealCost } = {}, ack) => {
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

    socket.on('room:resetMealCosts', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清空餐費。' });
      }
      resetAllMealCosts(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:resetMultipliers', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以重設倍率。' });
      }
      resetAllMultipliers(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:shufflePlayers', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以打亂順序。' });
      }
      shufflePlayersOrder(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:clearProxies', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清空代打名單。' });
      }
      clearProxyPlayers(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:updateConfig', ({ matchConfig } = {}, ack) => {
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

    socket.on('room:resetMatch', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以重新開戰。' });
      }
      clearRoomTimers(ctx.room);
      resetMatchProgress(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('room:clearHistory', (_payload, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以清除紀錄。' });
      }
      clearHistory(ctx.room);
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('game:start', ({ gameType } = {}, ack) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return ack?.({ ok: false, error: '尚未加入房間。' });
      if (ctx.player.id !== ctx.room.hostId) {
        return ack?.({ ok: false, error: '只有房主可以開局或切換下一局。' });
      }

      const res = startGameRound(ctx.room, gameType || null);
      if (res.error) return ack?.({ ok: false, error: res.error });
      broadcastRoom(ctx.room);
      ack?.({ ok: true });
    });

    socket.on('game:action', ({ action, payload } = {}, ack) => {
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

    socket.on('party:emote', ({ emoji, text } = {}) => {
      const ctx = getSocketContext(socket);
      if (!ctx) return;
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

    socket.on('disconnect', () => {
      const info = handleDisconnect(socket.id);
      if (info && info.room) {
        broadcastRoom(info.room);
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
