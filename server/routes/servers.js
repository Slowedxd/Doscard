import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, now, uploadsDir, generateInviteCode } from '../db.js';
import { requireAuth } from '../auth.js';
import { P, ALL_PERMS, PERM_LIST, createDefaultRoles, getMembership, getPerms, hasPerm } from '../permissions.js';
import { publicUser, serverDetail, serverSummary, findDmId } from '../shape.js';
import { uploadImage, uploadedFileUrl } from '../uploads.js';
import { clean, fail, isValidColor, parseId, requireText } from '../util.js';
import {
  emitServer,
  emitUser,
  getIO,
  joinServerRoom,
  leaveServerRoom,
  dropVoiceState,
} from '../realtime.js';
import { voiceStates } from '../presence.js';

const router = Router();
router.use(requireAuth);

function serverOr404(rawId) {
  const id = parseId(rawId);
  const server = id ? db.prepare('SELECT * FROM servers WHERE id = ?').get(id) : null;
  if (!server) fail(404, 'Sunucu bulunamadı.');
  return server;
}

function memberOr403(userId, serverId) {
  const member = getMembership(userId, serverId);
  if (!member) fail(403, 'Bu sunucunun üyesi değilsiniz.');
  return member;
}

function permOr403(userId, serverId, bit, message = 'Bu işlem için yetkiniz yok.') {
  if (!hasPerm(userId, serverId, bit)) fail(403, message);
}

function hierarchyOr403(actorId, server, targetId, actionLabel = 'işlem') {
  if (targetId === server.owner_id) fail(403, `Sunucu sahibine ${actionLabel} uygulanamaz.`);
  if (actorId === server.owner_id) return;
  if (getPerms(targetId, server.id) & P.MANAGE_SERVER) {
    fail(403, 'Yönetici yetkisine sahip üyeler üzerinde bu işlem yapılamaz.');
  }
}

function refresh(serverId) {
  emitServer(serverId, 'server:refresh', { serverId });
}

function myServers(userId) {
  return db
    .prepare('SELECT s.* FROM servers s JOIN server_members m ON m.server_id = s.id WHERE m.user_id = ? ORDER BY s.id')
    .all(userId)
    .map(serverSummary);
}

function removeOldIcon(url) {
  if (!url || !/^\/uploads\/[a-f0-9]{24}\.[a-z0-9]{1,6}$/.test(url)) return;
  try {
    fs.unlinkSync(path.join(uploadsDir, path.basename(url)));
  } catch {
    /* ignore */
  }
}

function defaultMemberRoleId(serverId) {
  const row = db.prepare("SELECT id FROM roles WHERE server_id = ? AND is_default = 1 AND name = 'Üye'").get(serverId);
  return row ? row.id : null;
}

function removeMemberFromServer(server, targetId, eventPayload) {
  db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
  db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
  emitUser(targetId, 'server:removed', { serverId: server.id, ...eventPayload });
  leaveServerRoom(targetId, server.id);
  const state = voiceStates.get(targetId);
  if (state && state.serverId === server.id) dropVoiceState(targetId);
}

router.get('/permissions', (req, res) => {
  res.json({ permissions: PERM_LIST });
});

router.get('/servers', (req, res) => {
  res.json({ servers: myServers(req.user.id) });
});

router.post('/servers', (req, res) => {
  const name = requireText(req.body?.name, { min: 2, max: 100, label: 'Sunucu adı' });
  const description = clean(req.body?.description, 300);
  const createdAt = now();

  let serverId = null;
  const tx = db.transaction(() => {
    let code = generateInviteCode();
    while (db.prepare('SELECT 1 FROM servers WHERE invite_code = ?').get(code)) code = generateInviteCode();
    const info = db
      .prepare('INSERT INTO servers (name, description, owner_id, invite_code, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(name, description, req.user.id, code, createdAt);
    serverId = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO server_settings (server_id) VALUES (?)').run(serverId);
    db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)').run(
      serverId,
      req.user.id,
      createdAt
    );
    const roleIds = createDefaultRoles(serverId);
    db.prepare('INSERT INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)').run(
      serverId,
      req.user.id,
      roleIds['Yönetici']
    );
    const chInsert = db.prepare(
      'INSERT INTO channels (server_id, name, type, topic, position, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    );
    chInsert.run(serverId, 'genel', 'text', 'Sunucunun genel sohbet kanalı', 0, createdAt);
    chInsert.run(serverId, 'Genel Sohbet', 'voice', '', 0, createdAt);
  });
  tx();

  joinServerRoom(req.user.id, serverId);
  res.status(201).json({ server: serverDetail(serverId, req.user.id), servers: myServers(req.user.id) });
});

router.get('/servers/:id', (req, res) => {
  const server = serverOr404(req.params.id);
  memberOr403(req.user.id, server.id);
  res.json({ server: serverDetail(server.id, req.user.id) });
});

router.patch('/servers/:id', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_SERVER, 'Sunucuyu düzenlemek için yetkiniz yok.');
  const sets = [];
  const params = [];
  if (req.body?.name !== undefined) {
    const name = requireText(req.body.name, { min: 2, max: 100, label: 'Sunucu adı' });
    sets.push('name = ?');
    params.push(name);
  }
  if (req.body?.description !== undefined) {
    sets.push('description = ?');
    params.push(clean(req.body.description, 300));
  }
  if (!sets.length) fail(400, 'Güncellenecek alan belirtilmedi.');
  params.push(server.id);
  db.prepare(`UPDATE servers SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  refresh(server.id);
  res.json({ server: serverDetail(server.id, req.user.id), servers: myServers(req.user.id) });
});

router.post('/servers/:id/icon', uploadImage.single('icon'), (req, res) => {
  const server = serverOr404(req.params.id);
  memberOr403(req.user.id, server.id);
  permOr403(req.user.id, server.id, P.MANAGE_SERVER, 'Sunucu simgesini değiştirmek için yetkiniz yok.');
  if (!req.file) fail(400, 'Bir görsel seçin.');
  const url = uploadedFileUrl(req.file);
  db.prepare('UPDATE servers SET icon = ? WHERE id = ?').run(url, server.id);
  removeOldIcon(server.icon);
  refresh(server.id);
  res.json({ server: serverDetail(server.id, req.user.id), servers: myServers(req.user.id) });
});

router.delete('/servers/:id', (req, res) => {
  const server = serverOr404(req.params.id);
  if (server.owner_id !== req.user.id) fail(403, 'Yalnızca sunucu sahibi sunucuyu silebilir.');
  const memberIds = db
    .prepare('SELECT user_id FROM server_members WHERE server_id = ?')
    .all(server.id)
    .map((r) => r.user_id);
  const channelIds = db
    .prepare('SELECT id FROM channels WHERE server_id = ?')
    .all(server.id)
    .map((r) => r.id);

  for (const uid of memberIds) {
    const state = voiceStates.get(uid);
    if (state && state.serverId === server.id) voiceStates.delete(uid);
  }
  const io = getIO();
  if (io) io.to(`server:${server.id}`).emit('server:deleted', { serverId: server.id });
  for (const uid of memberIds) leaveServerRoom(uid, server.id);

  const delMsgs = db.prepare("DELETE FROM messages WHERE scope = 'channel' AND scope_id = ?");
  const tx = db.transaction(() => {
    for (const chId of channelIds) delMsgs.run(chId);
    db.prepare('DELETE FROM servers WHERE id = ?').run(server.id);
  });
  tx();
  removeOldIcon(server.icon);
  res.json({ ok: true, servers: myServers(req.user.id) });
});

router.post('/servers/:id/leave', (req, res) => {
  const server = serverOr404(req.params.id);
  memberOr403(req.user.id, server.id);
  if (server.owner_id === req.user.id) {
    fail(400, 'Sunucu sahibi sunucudan ayrılamaz. Sunucuyu silebilir veya sahipliği devredebilirsiniz.');
  }
  db.prepare('DELETE FROM server_members WHERE server_id = ? AND user_id = ?').run(server.id, req.user.id);
  db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?').run(server.id, req.user.id);
  leaveServerRoom(req.user.id, server.id);
  const state = voiceStates.get(req.user.id);
  if (state && state.serverId === server.id) dropVoiceState(req.user.id);
  refresh(server.id);
  res.json({ ok: true, servers: myServers(req.user.id) });
});

router.post('/servers/:id/invite/regenerate', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_SERVER, 'Davet bağlantısını yenilemek için yetkiniz yok.');
  let code = generateInviteCode();
  while (db.prepare('SELECT 1 FROM servers WHERE invite_code = ?').get(code)) code = generateInviteCode();
  db.prepare('UPDATE servers SET invite_code = ? WHERE id = ?').run(code, server.id);
  refresh(server.id);
  res.json({ inviteCode: code });
});

router.get('/invites/:code', (req, res) => {
  const code = clean(req.params.code, 32);
  const server = db.prepare('SELECT * FROM servers WHERE invite_code = ?').get(code);
  if (!server) fail(404, 'Davet bağlantısı geçersiz veya kullanımdan kaldırılmış.');
  const count = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(server.id).c;
  const banned = db.prepare('SELECT 1 FROM bans WHERE server_id = ? AND user_id = ?').get(server.id, req.user.id);
  const isMember = !!getMembership(req.user.id, server.id);
  res.json({
    invite: {
      code,
      server: { id: server.id, name: server.name, icon: server.icon || null, description: server.description },
      memberCount: count,
      isMember,
      banned: !!banned,
    },
  });
});

router.post('/invites/:code/join', (req, res) => {
  const code = clean(req.params.code, 32);
  const server = db.prepare('SELECT * FROM servers WHERE invite_code = ?').get(code);
  if (!server) fail(404, 'Davet bağlantısı geçersiz veya kullanımdan kaldırılmış.');
  if (getMembership(req.user.id, server.id)) {
    return res.json({ server: serverDetail(server.id, req.user.id), servers: myServers(req.user.id) });
  }
  if (db.prepare('SELECT 1 FROM bans WHERE server_id = ? AND user_id = ?').get(server.id, req.user.id)) {
    fail(403, 'Bu sunucudan yasaklandınız.');
  }
  const settings = db.prepare('SELECT * FROM server_settings WHERE server_id = ?').get(server.id);
  const count = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(server.id).c;
  if (settings && settings.max_members > 0 && count >= settings.max_members) {
    fail(403, 'Sunucu üye sınırı doldu.');
  }

  const joinedAt = now();
  const tx = db.transaction(() => {
    db.prepare('INSERT INTO server_members (server_id, user_id, joined_at) VALUES (?, ?, ?)').run(
      server.id,
      req.user.id,
      joinedAt
    );
    const roleId = defaultMemberRoleId(server.id);
    if (roleId) {
      db.prepare('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)').run(
        server.id,
        req.user.id,
        roleId
      );
    }
  });
  tx();

  joinServerRoom(req.user.id, server.id);
  emitServer(server.id, 'server:refresh', { serverId: server.id });
  const detail = serverDetail(server.id, req.user.id);
  emitServer(server.id, 'member:joined', {
    serverId: server.id,
    member: detail.members.find((m) => m.userId === req.user.id),
  });
  res.json({ server: detail, servers: myServers(req.user.id) });
});

// ---------- Güvenlik / yasaklar ----------

router.patch('/servers/:id/settings', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_SERVER, 'Güvenlik ayarlarını değiştirmek için yetkiniz yok.');
  const body = req.body || {};
  const current = db.prepare('SELECT * FROM server_settings WHERE server_id = ?').get(server.id) || {
    join_requires_invite: 1,
    members_can_invite: 1,
    slowmode: 0,
    max_members: 0,
  };
  const joinRequiresInvite = body.joinRequiresInvite !== undefined ? (body.joinRequiresInvite ? 1 : 0) : current.join_requires_invite;
  const membersCanInvite = body.membersCanInvite !== undefined ? (body.membersCanInvite ? 1 : 0) : current.members_can_invite;
  const slowmodeRaw = body.slowmode !== undefined ? Number(body.slowmode) : current.slowmode;
  const maxMembersRaw = body.maxMembers !== undefined ? Number(body.maxMembers) : current.max_members;
  if (!Number.isInteger(slowmodeRaw) || slowmodeRaw < 0 || slowmodeRaw > 300) {
    fail(400, 'Yavaş mod 0 ile 300 saniye arasında olmalı.');
  }
  if (!Number.isInteger(maxMembersRaw) || maxMembersRaw < 0 || maxMembersRaw > 100000) {
    fail(400, 'Üye sınırı 0 ile 100000 arasında olmalı.');
  }
  db.prepare(
    `INSERT INTO server_settings (server_id, join_requires_invite, members_can_invite, slowmode, max_members)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(server_id) DO UPDATE SET join_requires_invite = excluded.join_requires_invite,
       members_can_invite = excluded.members_can_invite, slowmode = excluded.slowmode, max_members = excluded.max_members`
  ).run(server.id, joinRequiresInvite, membersCanInvite, slowmodeRaw, maxMembersRaw);
  refresh(server.id);
  res.json({ server: serverDetail(server.id, req.user.id) });
});

router.get('/servers/:id/bans', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.BAN_MEMBERS, 'Yasak listesini görmek için yetkiniz yok.');
  const rows = db
    .prepare('SELECT b.user_id, b.reason, b.created_at, u.* FROM bans b JOIN users u ON u.id = b.user_id WHERE b.server_id = ? ORDER BY b.created_at DESC')
    .all(server.id);
  res.json({
    bans: rows.map((r) => ({ user: publicUser(r), reason: r.reason || '', createdAt: r.created_at })),
  });
});

router.post('/servers/:id/bans', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.BAN_MEMBERS, 'Üyeleri yasaklamak için yetkiniz yok.');
  const targetId = parseId(req.body?.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  if (targetId === req.user.id) fail(400, 'Kendinizi yasaklayamazsınız.');
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) fail(404, 'Kullanıcı bulunamadı.');
  const reason = clean(req.body?.reason, 200);
  hierarchyOr403(req.user.id, server, targetId, 'yasak');
  if (targetId === server.owner_id) fail(403, 'Sunucu sahibini yasaklayamazsınız.');

  db.prepare(
    'INSERT INTO bans (server_id, user_id, reason, created_at) VALUES (?, ?, ?, ?) ON CONFLICT(server_id, user_id) DO UPDATE SET reason = excluded.reason'
  ).run(server.id, targetId, reason, now());
  removeMemberFromServer(server, targetId, { reason: reason || "Sunucudan yasaklandınız." });
  res.json({ bans: db.prepare('SELECT user_id FROM bans WHERE server_id = ?').all(server.id).map((b) => b.user_id) });
});

router.delete('/servers/:id/bans/:userId', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.BAN_MEMBERS, 'Yasağı kaldırmak için yetkiniz yok.');
  const targetId = parseId(req.params.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  db.prepare('DELETE FROM bans WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
  res.json({ ok: true });
});

// ---------- Üyeler ----------

router.delete('/servers/:id/members/:userId', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.KICK_MEMBERS, 'Üyeleri sunucudan atma yetkiniz yok.');
  const targetId = parseId(req.params.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  if (targetId === req.user.id) fail(400, 'Kendinizi sunucudan atamazsınız.');
  if (!getMembership(targetId, server.id)) fail(404, 'Kullanıcı bu sunucunun üyesi değil.');
  hierarchyOr403(req.user.id, server, targetId, 'atma işlemi');
  removeMemberFromServer(server, targetId, { reason: 'Sunucudan atıldınız.' });
  refresh(server.id);
  res.json({ ok: true });
});

router.post('/servers/:id/members/:userId/mute', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MUTE_MEMBERS, 'Üyeleri susturmak için yetkiniz yok.');
  const targetId = parseId(req.params.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  const member = getMembership(targetId, server.id);
  if (!member) fail(404, 'Kullanıcı bu sunucunun üyesi değil.');
  if (targetId === req.user.id) fail(400, 'Kendinizi susturamazsınız.');
  hierarchyOr403(req.user.id, server, targetId, 'susturma');
  const minutes = Number(req.body?.minutes ?? 0);
  if (!Number.isFinite(minutes) || minutes < 0 || minutes > 43200) {
    fail(400, 'Süre 0 ile 43200 dakika arasında olmalı.');
  }
  const mutedUntil = minutes > 0 ? now() + Math.round(minutes) * 60000 : null;
  db.prepare('UPDATE server_members SET muted_until = ? WHERE server_id = ? AND user_id = ?').run(
    mutedUntil,
    server.id,
    targetId
  );
  refresh(server.id);
  res.json({ mutedUntil, message: mutedUntil ? 'Üye susturuldu.' : 'Susturma kaldırıldı.' });
});

router.put('/servers/:id/members/:userId/roles', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_ROLES, 'Rolleri yönetmek için yetkiniz yok.');
  const targetId = parseId(req.params.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  if (!getMembership(targetId, server.id)) fail(404, 'Kullanıcı bu sunucunun üyesi değil.');
  if (targetId === server.owner_id) fail(400, 'Sunucu sahibinin rolleri değiştirilemez.');
  if (!Array.isArray(req.body?.roleIds)) fail(400, 'Rol listesi geçersiz.');
  const validIds = new Set(db.prepare('SELECT id FROM roles WHERE server_id = ?').all(server.id).map((r) => r.id));
  const roleIds = [...new Set(req.body.roleIds.map((v) => Number(v)).filter((v) => validIds.has(v)))];

  const tx = db.transaction(() => {
    db.prepare('DELETE FROM member_roles WHERE server_id = ? AND user_id = ?').run(server.id, targetId);
    const ins = db.prepare('INSERT OR IGNORE INTO member_roles (server_id, user_id, role_id) VALUES (?, ?, ?)');
    for (const roleId of roleIds) ins.run(server.id, targetId, roleId);
  });
  tx();
  refresh(server.id);
  res.json({ server: serverDetail(server.id, req.user.id) });
});

// ---------- Kanallar ----------

router.post('/servers/:id/channels', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_CHANNELS, 'Kanal oluşturmak için yetkiniz yok.');
  const type = req.body?.type === 'voice' ? 'voice' : 'text';
  const rawName = requireText(req.body?.name, { min: 1, max: 40, label: 'Kanal adı' });
  let name;
  if (type === 'text') {
    name = rawName
      .toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\p{L}\p{N}_-]/gu, '');
    if (!name) fail(400, 'Kanal adı en az bir harf veya rakam içermeli.');
  } else {
    name = rawName;
  }
  const topic = type === 'text' ? clean(req.body?.topic, 300) : '';
  const position = (db.prepare('SELECT MAX(position) AS p FROM channels WHERE server_id = ? AND type = ?').get(server.id, type).p || 0) + 1;
  const info = db
    .prepare('INSERT INTO channels (server_id, name, type, topic, position, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(server.id, name, type, topic, position, now());
  refresh(server.id);
  res.status(201).json({ channelId: Number(info.lastInsertRowid), server: serverDetail(server.id, req.user.id) });
});

router.patch('/channels/:id', (req, res) => {
  const channelId = parseId(req.params.id);
  const channel = channelId ? db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId) : null;
  if (!channel) fail(404, 'Kanal bulunamadı.');
  permOr403(req.user.id, channel.server_id, P.MANAGE_CHANNELS, 'Kanalı düzenlemek için yetkiniz yok.');
  const sets = [];
  const params = [];
  if (req.body?.name !== undefined) {
    const rawName = requireText(req.body.name, { min: 1, max: 40, label: 'Kanal adı' });
    const name =
      channel.type === 'text'
        ? rawName
            .toLowerCase()
            .replace(/\s+/g, '-')
            .replace(/[^\p{L}\p{N}_-]/gu, '')
        : rawName;
    if (!name) fail(400, 'Kanal adı en az bir harf veya rakam içermeli.');
    sets.push('name = ?');
    params.push(name);
  }
  if (req.body?.topic !== undefined && channel.type === 'text') {
    sets.push('topic = ?');
    params.push(clean(req.body.topic, 300));
  }
  if (!sets.length) fail(400, 'Güncellenecek alan belirtilmedi.');
  params.push(channel.id);
  db.prepare(`UPDATE channels SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  refresh(channel.server_id);
  res.json({ channel: db.prepare('SELECT * FROM channels WHERE id = ?').get(channel.id), server: serverDetail(channel.server_id, req.user.id) });
});

router.delete('/channels/:id', (req, res) => {
  const channelId = parseId(req.params.id);
  const channel = channelId ? db.prepare('SELECT * FROM channels WHERE id = ?').get(channelId) : null;
  if (!channel) fail(404, 'Kanal bulunamadı.');
  const serverId = channel.server_id;
  permOr403(req.user.id, serverId, P.MANAGE_CHANNELS, 'Kanalı silmek için yetkiniz yok.');
  for (const [uid, state] of voiceStates.entries()) {
    if (state.channelId === channel.id) {
      voiceStates.delete(uid);
    }
  }
  const tx = db.transaction(() => {
    db.prepare("DELETE FROM messages WHERE scope = 'channel' AND scope_id = ?").run(channel.id);
    db.prepare('DELETE FROM channels WHERE id = ?').run(channel.id);
  });
  tx();
  refresh(serverId);
  res.json({ ok: true, server: serverDetail(serverId, req.user.id) });
});

// ---------- Roller ----------

router.post('/servers/:id/roles', (req, res) => {
  const server = serverOr404(req.params.id);
  permOr403(req.user.id, server.id, P.MANAGE_ROLES, 'Rol oluşturmak için yetkiniz yok.');
  const name = requireText(req.body?.name, { min: 1, max: 40, label: 'Rol adı' });
  const color = isValidColor(req.body?.color) ? String(req.body.color).toLowerCase() : '#99aab5';
  const permissions = Number(req.body?.permissions ?? 0);
  if (!Number.isInteger(permissions) || permissions < 0 || permissions > ALL_PERMS) {
    fail(400, 'İzin değeri geçersiz.');
  }
  const position = (db.prepare('SELECT MAX(position) AS p FROM roles WHERE server_id = ?').get(server.id).p || 0) + 10;
  const info = db
    .prepare('INSERT INTO roles (server_id, name, color, permissions, is_default, position) VALUES (?, ?, ?, ?, 0, ?)')
    .run(server.id, name, color, permissions, position);
  refresh(server.id);
  res.status(201).json({ roleId: Number(info.lastInsertRowid), server: serverDetail(server.id, req.user.id) });
});

router.patch('/roles/:id', (req, res) => {
  const roleId = parseId(req.params.id);
  const role = roleId ? db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) : null;
  if (!role) fail(404, 'Rol bulunamadı.');
  permOr403(req.user.id, role.server_id, P.MANAGE_ROLES, 'Rolleri düzenlemek için yetkiniz yok.');
  const sets = [];
  const params = [];
  if (req.body?.name !== undefined) {
    sets.push('name = ?');
    params.push(requireText(req.body.name, { min: 1, max: 40, label: 'Rol adı' }));
  }
  if (req.body?.color !== undefined) {
    if (!isValidColor(req.body.color)) fail(400, 'Renk #rrggbb biçiminde olmalı.');
    sets.push('color = ?');
    params.push(String(req.body.color).toLowerCase());
  }
  if (req.body?.permissions !== undefined) {
    const permissions = Number(req.body.permissions);
    if (!Number.isInteger(permissions) || permissions < 0 || permissions > ALL_PERMS) {
      fail(400, 'İzin değeri geçersiz.');
    }
    sets.push('permissions = ?');
    params.push(permissions);
  }
  if (!sets.length) fail(400, 'Güncellenecek alan belirtilmedi.');
  params.push(role.id);
  db.prepare(`UPDATE roles SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  refresh(role.server_id);
  res.json({ server: serverDetail(role.server_id, req.user.id) });
});

router.delete('/roles/:id', (req, res) => {
  const roleId = parseId(req.params.id);
  const role = roleId ? db.prepare('SELECT * FROM roles WHERE id = ?').get(roleId) : null;
  if (!role) fail(404, 'Rol bulunamadı.');
  permOr403(req.user.id, role.server_id, P.MANAGE_ROLES, 'Rolleri silmek için yetkiniz yok.');
  if (role.is_default) fail(400, 'Varsayılan roller silinemez.');
  db.prepare('DELETE FROM roles WHERE id = ?').run(role.id);
  refresh(role.server_id);
  res.json({ server: serverDetail(role.server_id, req.user.id) });
});

export default router;
