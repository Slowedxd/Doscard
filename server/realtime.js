import { Server } from 'socket.io';
import { db } from './db.js';
import { userFromToken } from './auth.js';
import { socketsByUser, addSocket, removeSocket, voiceStates, isOnline, effectiveStatus } from './presence.js';
import { dmParticipantIds, colorFor } from './shape.js';
import { getMembership, hasPerm, P } from './permissions.js';

let io = null;

export function getIO() {
  return io;
}

export function emitServer(serverId, event, payload) {
  if (io) io.to(`server:${serverId}`).emit(event, payload);
}

export function emitUser(userId, event, payload) {
  if (io) io.to(`user:${userId}`).emit(event, payload);
}

export function joinServerRoom(userId, serverId) {
  if (!io) return;
  io.in(`user:${userId}`).socketsJoin(`server:${serverId}`);
  io.to(`user:${userId}`).emit('voice:state', { serverId, channels: voiceParticipants(serverId) });
}

export function leaveServerRoom(userId, serverId) {
  if (!io) return;
  io.in(`user:${userId}`).socketsLeave(`server:${serverId}`);
}

export function emitScope(scope, scopeId, event, payload) {
  if (scope === 'channel') {
    const channel = db.prepare('SELECT server_id FROM channels WHERE id = ?').get(scopeId);
    if (channel) emitServer(channel.server_id, event, payload);
  } else {
    for (const uid of dmParticipantIds(scopeId)) emitUser(uid, event, payload);
  }
}

export function broadcastPresence(userId) {
  if (!io) return;
  const row = db.prepare('SELECT id, status FROM users WHERE id = ?').get(userId);
  if (!row) return;
  io.emit('presence', { userId, online: isOnline(userId), status: effectiveStatus(row) });
}

export function voiceParticipants(serverId) {
  const result = {};
  for (const [userId, state] of voiceStates.entries()) {
    if (state.serverId !== serverId) continue;
    const user = db.prepare('SELECT id, username, avatar FROM users WHERE id = ?').get(userId);
    if (!user) continue;
    if (!result[state.channelId]) result[state.channelId] = [];
    result[state.channelId].push({
      userId,
      username: user.username,
      avatar: user.avatar || null,
      color: colorFor(user.id),
      muted: !!state.muted,
      deafened: !!state.deafened,
      video: !!state.video,
      screen: !!state.screen,
    });
  }
  return result;
}

export function broadcastVoice(serverId) {
  emitServer(serverId, 'voice:state', { serverId, channels: voiceParticipants(serverId) });
}

export function dropVoiceState(userId) {
  const state = voiceStates.get(userId);
  if (!state) return;
  voiceStates.delete(userId);
  broadcastVoice(state.serverId);
}

function onlineList() {
  const list = [];
  for (const uid of socketsByUser.keys()) {
    const row = db.prepare('SELECT id, status FROM users WHERE id = ?').get(uid);
    if (row) list.push({ userId: uid, status: effectiveStatus(row) });
  }
  return list;
}

export function initRealtime(httpServer) {
  io = new Server(httpServer, {
    cors: { origin: true, credentials: true },
    maxHttpBufferSize: 1e6,
    pingTimeout: 30000,
  });

  io.use((socket, next) => {
    const token = socket.handshake.auth && socket.handshake.auth.token;
    const user = userFromToken(token);
    if (!user) return next(new Error('Oturum doğrulanamadı.'));
    socket.data.userId = user.id;
    socket.data.username = user.username;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.data.userId;
    const username = socket.data.username;
    socket.join(`user:${userId}`);

    const serverRows = db.prepare('SELECT server_id FROM server_members WHERE user_id = ?').all(userId);
    for (const row of serverRows) socket.join(`server:${row.server_id}`);

    const firstSocket = addSocket(userId, socket.id);
    socket.emit('presence:init', { users: onlineList() });
    if (firstSocket) {
      const row = db.prepare('SELECT id, status FROM users WHERE id = ?').get(userId);
      io.emit('presence', { userId, online: true, status: effectiveStatus(row) });
    }
    for (const row of serverRows) {
      socket.emit('voice:state', { serverId: row.server_id, channels: voiceParticipants(row.server_id) });
    }

    socket.on('typing', (payload = {}) => {
      const scope = payload.scope;
      const scopeId = Number(payload.scopeId);
      if (!scopeId) return;
      if (scope === 'channel') {
        const channel = db.prepare('SELECT id, server_id FROM channels WHERE id = ?').get(scopeId);
        if (!channel || !getMembership(userId, channel.server_id)) return;
        socket.to(`server:${channel.server_id}`).emit('typing', {
          scope,
          scopeId,
          serverId: channel.server_id,
          userId,
          username,
        });
      } else if (scope === 'dm') {
        const ids = dmParticipantIds(scopeId);
        if (!ids.includes(userId)) return;
        for (const uid of ids) {
          if (uid !== userId) emitUser(uid, 'typing', { scope, scopeId, userId, username });
        }
      }
    });

    socket.on('voice:join', (payload = {}) => {
      const serverId = Number(payload.serverId);
      const channelId = Number(payload.channelId);
      const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId);
      if (!channel || channel.server_id !== serverId || channel.type !== 'voice') {
        return socket.emit('voice:error', { message: 'Sesli kanal bulunamadı.' });
      }
      if (!getMembership(userId, serverId)) {
        return socket.emit('voice:error', { message: 'Bu sunucuya üye değilsiniz.' });
      }
      if (!hasPerm(userId, serverId, P.CONNECT_VOICE)) {
        return socket.emit('voice:error', { message: 'Sesli kanallara katılma yetkiniz yok.' });
      }
      const state = {
        serverId,
        channelId,
        muted: !!payload.muted,
        deafened: !!payload.deafened,
        video: !!payload.video,
        screen: !!payload.screen,
      };
      const prev = voiceStates.get(userId);
      if (prev && prev.serverId !== serverId) broadcastVoice(prev.serverId);
      voiceStates.set(userId, state);
      broadcastVoice(serverId);
    });

    socket.on('voice:leave', () => dropVoiceState(userId));

    socket.on('voice:update', (payload = {}) => {
      const state = voiceStates.get(userId);
      if (!state) return;
      for (const key of ['muted', 'deafened', 'video', 'screen']) {
        if (key in payload) state[key] = !!payload[key];
      }
      broadcastVoice(state.serverId);
    });

    socket.on('rtc:signal', (payload = {}) => {
      const to = Number(payload.to);
      if (!to || !payload.data) return;
      const mine = voiceStates.get(userId);
      const theirs = voiceStates.get(to);
      if (!mine || !theirs || mine.channelId !== theirs.channelId) return;
      emitUser(to, 'rtc:signal', { from: userId, data: payload.data });
    });

    socket.on('disconnect', () => {
      const wentOffline = removeSocket(userId, socket.id);
      if (!wentOffline) return;
      const prev = voiceStates.get(userId);
      if (prev) {
        voiceStates.delete(userId);
        broadcastVoice(prev.serverId);
      }
      io.emit('presence', { userId, online: false, status: 'offline' });
    });
  });

  return io;
}
