export const socketsByUser = new Map(); // userId -> Set<socketId>
export const voiceStates = new Map(); // userId -> { serverId, channelId, muted, deafened, video, screen }

export function isOnline(userId) {
  return socketsByUser.has(userId);
}

export function effectiveStatus(userRow) {
  if (!userRow) return 'offline';
  if (!isOnline(userRow.id)) return 'offline';
  return userRow.status === 'invisible' ? 'offline' : userRow.status;
}

export function addSocket(userId, socketId) {
  let set = socketsByUser.get(userId);
  if (!set) {
    set = new Set();
    socketsByUser.set(userId, set);
  }
  set.add(socketId);
  return set.size === 1;
}

export function removeSocket(userId, socketId) {
  const set = socketsByUser.get(userId);
  if (!set) return false;
  set.delete(socketId);
  if (set.size === 0) {
    socketsByUser.delete(userId);
    return true;
  }
  return false;
}
