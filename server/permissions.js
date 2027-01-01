import { db } from './db.js';

export const P = {
  MANAGE_CHANNELS: 1 << 0,
  MANAGE_ROLES: 1 << 1,
  KICK_MEMBERS: 1 << 2,
  BAN_MEMBERS: 1 << 3,
  MUTE_MEMBERS: 1 << 4,
  MANAGE_MESSAGES: 1 << 5,
  MANAGE_SERVER: 1 << 6,
  CREATE_INVITE: 1 << 7,
  SEND_MESSAGES: 1 << 8,
  ATTACH_FILES: 1 << 9,
  CONNECT_VOICE: 1 << 10,
  VIDEO: 1 << 11,
  PIN_MESSAGES: 1 << 12,
};

export const PERM_LIST = [
  { key: 'MANAGE_CHANNELS', bit: P.MANAGE_CHANNELS, label: 'Kanalları oluştur ve yönet' },
  { key: 'MANAGE_ROLES', bit: P.MANAGE_ROLES, label: 'Rolleri ve izinleri yönet' },
  { key: 'KICK_MEMBERS', bit: P.KICK_MEMBERS, label: 'Üyeleri sunucudan at' },
  { key: 'BAN_MEMBERS', bit: P.BAN_MEMBERS, label: 'Üyeleri yasakla' },
  { key: 'MUTE_MEMBERS', bit: P.MUTE_MEMBERS, label: 'Üyeleri sustur' },
  { key: 'MANAGE_MESSAGES', bit: P.MANAGE_MESSAGES, label: 'Diğerlerinin mesajlarını sil' },
  { key: 'MANAGE_SERVER', bit: P.MANAGE_SERVER, label: 'Sunucuyu düzenle ve davetleri yönet' },
  { key: 'CREATE_INVITE', bit: P.CREATE_INVITE, label: 'Davet bağlantısı oluştur' },
  { key: 'SEND_MESSAGES', bit: P.SEND_MESSAGES, label: 'Mesaj gönder' },
  { key: 'ATTACH_FILES', bit: P.ATTACH_FILES, label: 'Dosya ve medya gönder' },
  { key: 'CONNECT_VOICE', bit: P.CONNECT_VOICE, label: 'Sesli kanallara katıl' },
  { key: 'VIDEO', bit: P.VIDEO, label: 'Kamera ve ekran paylaşımı kullan' },
  { key: 'PIN_MESSAGES', bit: P.PIN_MESSAGES, label: 'Mesajları sabitle' },
];

export const ALL_PERMS = PERM_LIST.reduce((acc, p) => acc | p.bit, 0);
export const BASE_PERMS = P.SEND_MESSAGES | P.ATTACH_FILES | P.CONNECT_VOICE | P.VIDEO | P.PIN_MESSAGES | P.CREATE_INVITE;

export const DEFAULT_ROLES = [
  {
    name: 'Yönetici',
    color: '#8b5cf6',
    permissions: ALL_PERMS,
    position: 30,
  },
  {
    name: 'Moderatör',
    color: '#3b82f6',
    permissions:
      P.MANAGE_CHANNELS | P.KICK_MEMBERS | P.MUTE_MEMBERS | P.MANAGE_MESSAGES | P.MANAGE_SERVER | P.PIN_MESSAGES | P.CREATE_INVITE | P.MANAGE_ROLES,
    position: 20,
  },
  {
    name: 'Üye',
    color: '#22d3ee',
    permissions: BASE_PERMS,
    position: 10,
  },
];

export function getServer(serverId) {
  return db.prepare('SELECT * FROM servers WHERE id = ?').get(serverId);
}

export function getMembership(userId, serverId) {
  return db.prepare('SELECT * FROM server_members WHERE server_id = ? AND user_id = ?').get(serverId, userId);
}

export function getMemberRoleIds(userId, serverId) {
  return db
    .prepare('SELECT role_id FROM member_roles WHERE server_id = ? AND user_id = ?')
    .all(serverId, userId)
    .map((r) => r.role_id);
}

export function getPerms(userId, serverId) {
  const server = getServer(serverId);
  if (!server) return 0;
  if (server.owner_id === userId) return ALL_PERMS;
  const member = getMembership(userId, serverId);
  if (!member) return 0;
  const rows = db
    .prepare(
      'SELECT r.permissions AS permissions FROM roles r JOIN member_roles mr ON mr.role_id = r.id WHERE mr.server_id = ? AND mr.user_id = ?'
    )
    .all(serverId, userId);
  let perms = BASE_PERMS;
  for (const row of rows) perms |= row.permissions;
  return perms;
}

export function hasPerm(userId, serverId, bit) {
  return (getPerms(userId, serverId) & bit) === bit;
}

export function createDefaultRoles(serverId) {
  const insert = db.prepare(
    'INSERT INTO roles (server_id, name, color, permissions, is_default, position) VALUES (?, ?, ?, ?, 1, ?)'
  );
  const ids = {};
  const run = db.transaction(() => {
    for (const role of DEFAULT_ROLES) {
      const info = insert.run(serverId, role.name, role.color, role.permissions, role.position);
      ids[role.name] = Number(info.lastInsertRowid);
    }
  });
  run();
  return ids;
}
