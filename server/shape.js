import { db } from './db.js';
import { effectiveStatus, isOnline } from './presence.js';
import { P, getPerms, getMemberRoleIds } from './permissions.js';

export const PALETTE = [
  '#8b5cf6',
  '#6366f1',
  '#3b82f6',
  '#0ea5e9',
  '#06b6d4',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#ec4899',
  '#a855f7',
];

export function colorFor(id, seed = '') {
  if (id) return PALETTE[Number(id) % PALETTE.length];
  let h = 0;
  for (const ch of String(seed)) h = (h * 31 + ch.charCodeAt(0)) % 9973;
  return PALETTE[h % PALETTE.length];
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    avatar: row.avatar || null,
    bio: row.bio || '',
    color: colorFor(row.id),
    status: effectiveStatus(row),
    statusPreference: row.status,
    createdAt: row.created_at,
  };
}

export function selfUser(row) {
  return { ...publicUser(row), email: row.email };
}

function placeholders(count) {
  return new Array(count).fill('?').join(',');
}

export function shapeMessages(rows) {
  if (!rows || rows.length === 0) return [];
  const ids = rows.map((r) => r.id);
  const ph = placeholders(ids.length);

  const authorIds = [...new Set(rows.map((r) => r.author_id))];
  const authors = new Map(
    db
      .prepare(`SELECT id, username, avatar FROM users WHERE id IN (${placeholders(authorIds.length)})`)
      .all(...authorIds)
      .map((u) => [u.id, u])
  );

  const attByMsg = new Map();
  for (const a of db.prepare(`SELECT * FROM attachments WHERE message_id IN (${ph}) ORDER BY id`).all(...ids)) {
    if (!attByMsg.has(a.message_id)) attByMsg.set(a.message_id, []);
    attByMsg.get(a.message_id).push({
      id: a.id,
      url: a.url,
      filename: a.filename,
      mime: a.mime,
      size: a.size,
      kind: a.kind,
    });
  }

  const reactByMsg = new Map();
  for (const r of db
    .prepare(`SELECT message_id, user_id, emoji FROM reactions WHERE message_id IN (${ph}) ORDER BY created_at`)
    .all(...ids)) {
    if (!reactByMsg.has(r.message_id)) reactByMsg.set(r.message_id, new Map());
    const byEmoji = reactByMsg.get(r.message_id);
    if (!byEmoji.has(r.emoji)) byEmoji.set(r.emoji, []);
    byEmoji.get(r.emoji).push(r.user_id);
  }

  const replyIds = [...new Set(rows.map((r) => r.reply_to_id).filter(Boolean))];
  const replyMap = new Map();
  if (replyIds.length) {
    const rph = placeholders(replyIds.length);
    const replyRows = db
      .prepare(
        `SELECT m.id, m.content, m.author_id, u.username FROM messages m JOIN users u ON u.id = m.author_id WHERE m.id IN (${rph})`
      )
      .all(...replyIds);
    const withAtt = new Set(
      db
        .prepare(`SELECT DISTINCT message_id FROM attachments WHERE message_id IN (${rph})`)
        .all(...replyIds)
        .map((r) => r.message_id)
    );
    for (const r of replyRows) {
      replyMap.set(r.id, {
        id: r.id,
        authorId: r.author_id,
        authorUsername: r.username,
        snippet: String(r.content || '').slice(0, 140) || (withAtt.has(r.id) ? '📎 Ek dosya' : ''),
      });
    }
  }

  return rows.map((row) => {
    const author = authors.get(row.author_id) || { id: row.author_id, username: 'Bilinmeyen', avatar: null };
    const byEmoji = reactByMsg.get(row.id);
    return {
      id: row.id,
      scope: row.scope,
      scopeId: row.scope_id,
      authorId: row.author_id,
      author: {
        id: author.id,
        username: author.username,
        avatar: author.avatar || null,
        color: colorFor(author.id),
      },
      content: row.content,
      replyTo: row.reply_to_id ? replyMap.get(row.reply_to_id) || null : null,
      pinned: !!row.pinned,
      editedAt: row.edited_at || null,
      createdAt: row.created_at,
      attachments: attByMsg.get(row.id) || [],
      reactions: byEmoji
        ? [...byEmoji.entries()].map(([emoji, userIds]) => ({ emoji, userIds }))
        : [],
    };
  });
}

export function shapeMessageById(id) {
  const row = db.prepare('SELECT * FROM messages WHERE id = ?').get(id);
  return row ? shapeMessages([row])[0] : null;
}

export function shapeReactions(messageId) {
  const map = new Map();
  for (const r of db
    .prepare('SELECT user_id, emoji FROM reactions WHERE message_id = ? ORDER BY created_at')
    .all(messageId)) {
    if (!map.has(r.emoji)) map.set(r.emoji, []);
    map.get(r.emoji).push(r.user_id);
  }
  return [...map.entries()].map(([emoji, userIds]) => ({ emoji, userIds }));
}

export function serverSummary(row) {
  const count = db.prepare('SELECT COUNT(*) AS c FROM server_members WHERE server_id = ?').get(row.id).c;
  return {
    id: row.id,
    name: row.name,
    icon: row.icon || null,
    ownerId: row.owner_id,
    description: row.description || '',
    memberCount: count,
    createdAt: row.created_at,
    color: colorFor(null, row.name),
  };
}

export function serverDetail(serverId, viewerId) {
  const server = db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
  if (!server) return null;
  const settings = db.prepare('SELECT * FROM server_settings WHERE server_id = ?').get(serverId) || {
    join_requires_invite: 1,
    members_can_invite: 1,
    slowmode: 0,
    max_members: 0,
  };
  const channels = db
    .prepare('SELECT * FROM channels WHERE server_id = ? ORDER BY type = \'voice\', position, id')
    .all(serverId)
    .map((c) => ({
      id: c.id,
      serverId: c.server_id,
      name: c.name,
      type: c.type,
      topic: c.topic,
      position: c.position,
    }));

  const roles = db
    .prepare('SELECT * FROM roles WHERE server_id = ? ORDER BY position DESC, id')
    .all(serverId)
    .map((r) => ({
      id: r.id,
      serverId: r.server_id,
      name: r.name,
      color: r.color,
      permissions: r.permissions,
      isDefault: !!r.is_default,
      position: r.position,
    }));

  const roleRows = db.prepare('SELECT user_id, role_id FROM member_roles WHERE server_id = ?').all(serverId);
  const rolesByUser = new Map();
  for (const r of roleRows) {
    if (!rolesByUser.has(r.user_id)) rolesByUser.set(r.user_id, []);
    rolesByUser.get(r.user_id).push(r.role_id);
  }

  const memberRows = db
    .prepare(
      `SELECT m.user_id, m.muted_until, m.joined_at, u.username, u.avatar, u.status, u.bio, u.id
       FROM server_members m JOIN users u ON u.id = m.user_id
       WHERE m.server_id = ? ORDER BY u.username_lower`
    )
    .all(serverId);

  const members = memberRows.map((m) => ({
    userId: m.user_id,
    username: m.username,
    avatar: m.avatar || null,
    bio: m.bio || '',
    color: colorFor(m.user_id),
    status: effectiveStatus(m),
    online: isOnline(m.user_id),
    roles: rolesByUser.get(m.user_id) || [],
    mutedUntil: m.muted_until || null,
    joinedAt: m.joined_at,
    isOwner: m.user_id === server.owner_id,
  }));

  const permissions = getPerms(viewerId, serverId);
  const canInvite =
    (permissions & P.CREATE_INVITE) === P.CREATE_INVITE &&
    (viewerId === server.owner_id ||
      !!settings.members_can_invite ||
      (permissions & P.MANAGE_SERVER) === P.MANAGE_SERVER);

  return {
    id: server.id,
    name: server.name,
    icon: server.icon || null,
    description: server.description || '',
    ownerId: server.owner_id,
    inviteCode: canInvite ? server.invite_code : null,
    createdAt: server.created_at,
    color: colorFor(null, server.name),
    channels,
    roles,
    members,
    permissions,
    settings: {
      joinRequiresInvite: !!settings.join_requires_invite,
      membersCanInvite: !!settings.members_can_invite,
      slowmode: settings.slowmode || 0,
      maxMembers: settings.max_members || 0,
    },
  };
}

export function areFriends(a, b) {
  return !!db
    .prepare(
      "SELECT 1 FROM friend_requests WHERE status = 'accepted' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))"
    )
    .get(a, b, b, a);
}

export function isBlockedBetween(a, b) {
  return !!db
    .prepare('SELECT 1 FROM blocks WHERE (blocker_id = ? AND blocked_id = ?) OR (blocker_id = ? AND blocked_id = ?)')
    .get(a, b, b, a);
}

export function shareServer(a, b) {
  return !!db
    .prepare(
      'SELECT 1 FROM server_members m1 JOIN server_members m2 ON m2.server_id = m1.server_id WHERE m1.user_id = ? AND m2.user_id = ? LIMIT 1'
    )
    .get(a, b);
}

export function findDmId(a, b) {
  const row = db
    .prepare(
      `SELECT m1.dm_id AS dm_id FROM dm_members m1
       JOIN dm_members m2 ON m2.dm_id = m1.dm_id AND m2.user_id = ?
       WHERE m1.user_id = ? AND (SELECT COUNT(*) FROM dm_members m3 WHERE m3.dm_id = m1.dm_id) = 2
       LIMIT 1`
    )
    .get(b, a);
  return row ? row.dm_id : null;
}

export function getOrCreateDm(a, b) {
  const existing = findDmId(a, b);
  if (existing) return existing;
  let dmId = null;
  const tx = db.transaction(() => {
    const info = db.prepare('INSERT INTO dms (created_at) VALUES (?)').run(Date.now());
    dmId = Number(info.lastInsertRowid);
    db.prepare('INSERT INTO dm_members (dm_id, user_id) VALUES (?, ?)').run(dmId, a);
    db.prepare('INSERT INTO dm_members (dm_id, user_id) VALUES (?, ?)').run(dmId, b);
  });
  tx();
  return dmId;
}

export function dmParticipantIds(dmId) {
  return db.prepare('SELECT user_id FROM dm_members WHERE dm_id = ?').all(dmId).map((r) => r.user_id);
}

export function relationship(userId, otherId) {
  if (userId === otherId) return 'self';
  if (db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(userId, otherId)) {
    return 'blocked_by_me';
  }
  if (db.prepare('SELECT 1 FROM blocks WHERE blocker_id = ? AND blocked_id = ?').get(otherId, userId)) {
    return 'blocked_me';
  }
  if (areFriends(userId, otherId)) return 'friend';
  if (
    db
      .prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'")
      .get(userId, otherId)
  ) {
    return 'pending_out';
  }
  if (
    db
      .prepare("SELECT 1 FROM friend_requests WHERE from_id = ? AND to_id = ? AND status = 'pending'")
      .get(otherId, userId)
  ) {
    return 'pending_in';
  }
  return 'none';
}

export function socialState(userId) {
  const friendRows = db
    .prepare(
      `SELECT u.*, f.updated_at AS since FROM friend_requests f
       JOIN users u ON u.id = CASE WHEN f.from_id = ? THEN f.to_id ELSE f.from_id END
       WHERE (f.from_id = ? OR f.to_id = ?) AND f.status = 'accepted'
       ORDER BY u.username_lower`
    )
    .all(userId, userId, userId);

  const incoming = db
    .prepare(
      `SELECT f.id AS request_id, u.* FROM friend_requests f JOIN users u ON u.id = f.from_id
       WHERE f.to_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC`
    )
    .all(userId);

  const outgoing = db
    .prepare(
      `SELECT f.id AS request_id, u.* FROM friend_requests f JOIN users u ON u.id = f.to_id
       WHERE f.from_id = ? AND f.status = 'pending' ORDER BY f.created_at DESC`
    )
    .all(userId);

  const blocked = db
    .prepare(
      `SELECT u.* FROM blocks b JOIN users u ON u.id = b.blocked_id
       WHERE b.blocker_id = ? ORDER BY u.username_lower`
    )
    .all(userId);

  return {
    friends: friendRows.map((u) => ({ ...publicUser(u), since: u.since })),
    incoming: incoming.map((u) => ({ requestId: u.request_id, user: publicUser(u) })),
    outgoing: outgoing.map((u) => ({ requestId: u.request_id, user: publicUser(u) })),
    blocked: blocked.map((u) => publicUser(u)),
  };
}
