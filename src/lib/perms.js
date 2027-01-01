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

export function has(mask, bit) {
  return (Number(mask || 0) & bit) === bit;
}

export function isOwnerOf(server, user) {
  return !!server && !!user && server.ownerId === user.id;
}

export function can(server, user, bit) {
  if (!server || !user) return false;
  return isOwnerOf(server, user) || has(server.permissions, bit);
}

export const STATUSES = [
  { value: 'online', label: 'Çevrimiçi', hint: 'Herkes seni çevrimiçi görür.' },
  { value: 'idle', label: 'Boşta', hint: 'Uzakta görünürsün.' },
  { value: 'dnd', label: 'Rahatsız Etmeyin', hint: 'Bildirim gönderilmez.' },
  { value: 'invisible', label: 'Görünmez', hint: 'Çevrimdışı görünürsün.' },
];
