import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, now, uploadsDir } from '../db.js';
import { requireAuth, hashPassword, verifyPassword, signToken } from '../auth.js';
import { selfUser, publicUser, socialState, relationship, serverSummary, areFriends } from '../shape.js';
import { uploadImage, uploadedFileUrl } from '../uploads.js';
import { clean, fail, parseId, requireText } from '../util.js';
import { emitUser, broadcastPresence } from '../realtime.js';

const router = Router();
router.use(requireAuth);

const USERNAME_RE = /^[\p{L}\p{N}_.-]+$/u;
const STATUSES = new Set(['online', 'idle', 'dnd', 'invisible']);

function removeOldAvatar(url) {
  if (!url || !/^\/uploads\/[a-f0-9]{24}\.[a-z0-9]{1,6}$/.test(url)) return;
  try {
    fs.unlinkSync(path.join(uploadsDir, path.basename(url)));
  } catch {
    /* ignore */
  }
}

function myServers(userId) {
  return db
    .prepare('SELECT s.* FROM servers s JOIN server_members m ON m.server_id = s.id WHERE m.user_id = ? ORDER BY s.id')
    .all(userId)
    .map(serverSummary);
}

router.get('/me', (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: selfUser(row), servers: myServers(req.user.id), social: socialState(req.user.id) });
});

router.patch('/me', (req, res) => {
  const sets = [];
  const params = [];
  const body = req.body || {};

  if (body.username !== undefined) {
    const username = requireText(body.username, { min: 3, max: 24, label: 'Kullanıcı adı' });
    if (!USERNAME_RE.test(username)) {
      fail(400, 'Kullanıcı adı yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.');
    }
    const taken = db.prepare('SELECT id FROM users WHERE username_lower = ?').get(username.toLowerCase());
    if (taken && taken.id !== req.user.id) fail(409, 'Bu kullanıcı adı alınmış.');
    sets.push('username = ?', 'username_lower = ?');
    params.push(username, username.toLowerCase());
  }
  if (body.bio !== undefined) {
    sets.push('bio = ?');
    params.push(clean(body.bio, 300));
  }
  if (body.status !== undefined) {
    if (!STATUSES.has(body.status)) fail(400, 'Geçersiz durum seçimi.');
    sets.push('status = ?');
    params.push(body.status);
  }
  if (sets.length === 0) fail(400, 'Güncellenecek alan belirtilmedi.');

  params.push(req.user.id);
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...params);
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  broadcastPresence(req.user.id);
  res.json({ user: selfUser(row) });
});

router.post('/me/avatar', uploadImage.single('avatar'), (req, res) => {
  if (!req.file) fail(400, 'Bir görsel seçin.');
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  const url = uploadedFileUrl(req.file);
  db.prepare('UPDATE users SET avatar = ? WHERE id = ?').run(url, req.user.id);
  removeOldAvatar(row.avatar);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: selfUser(updated) });
});

router.delete('/me/avatar', (req, res) => {
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  db.prepare('UPDATE users SET avatar = NULL WHERE id = ?').run(req.user.id);
  removeOldAvatar(row.avatar);
  const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ user: selfUser(updated) });
});

router.patch('/me/password', (req, res) => {
  const current = String(req.body?.currentPassword ?? '');
  const next = String(req.body?.newPassword ?? '');
  const row = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  if (!verifyPassword(current, row.password_hash)) fail(400, 'Mevcut şifreniz hatalı.');
  if (next.length < 6) fail(400, 'Yeni şifre en az 6 karakter olmalı.');
  if (next.length > 200) fail(400, 'Yeni şifre çok uzun.');
  db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(
    hashPassword(next),
    req.user.id
  );
  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(req.user.id);
  res.json({ token: signToken(fresh), message: 'Şifreniz güncellendi.' });
});

router.get('/users', (req, res) => {
  const q = clean(req.query.q, 40).toLowerCase();
  const rows = q
    ? db
        .prepare(
          `SELECT * FROM users WHERE username_lower LIKE ? AND id != ?
           AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
           ORDER BY username_lower LIMIT 20`
        )
        .all(`%${q}%`, req.user.id, req.user.id)
    : db
        .prepare(
          `SELECT * FROM users WHERE id != ?
           AND id NOT IN (SELECT blocker_id FROM blocks WHERE blocked_id = ?)
           ORDER BY username_lower LIMIT 20`
        )
        .all(req.user.id, req.user.id);
  res.json({
    users: rows.map((u) => ({ ...publicUser(u), relationship: relationship(req.user.id, u.id) })),
  });
});

router.get('/social', (req, res) => {
  res.json({ social: socialState(req.user.id) });
});

function refreshBoth(a, b) {
  emitUser(a, 'social:refresh', {});
  if (b && b !== a) emitUser(b, 'social:refresh', {});
}

router.post('/social/requests', (req, res) => {
  const targetId = parseId(req.body?.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  if (targetId === req.user.id) fail(400, 'Kendinize arkadaşlık isteği gönderemezsiniz.');
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) fail(404, 'Kullanıcı bulunamadı.');

  const rel = relationship(req.user.id, targetId);
  if (rel === 'blocked_by_me' || rel === 'blocked_me') fail(403, 'Bu kullanıcıyla işlem yapılamıyor. Engeli kaldırın.');
  if (rel === 'friend') fail(409, 'Bu kullanıcıyla zaten arkadaşsınız.');
  if (rel === 'pending_out') fail(409, 'Bu kullanıcıya zaten arkadaşlık isteği gönderdiniz.');

  const t = now();
  if (rel === 'pending_in') {
    db.prepare(
      "UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE from_id = ? AND to_id = ? AND status = 'pending'"
    ).run(t, targetId, req.user.id);
    refreshBoth(req.user.id, targetId);
    return res.json({ accepted: true, message: 'Arkadaşlık isteği kabul edildi.', social: socialState(req.user.id) });
  }

  db.prepare("INSERT INTO friend_requests (from_id, to_id, status, created_at, updated_at) VALUES (?, ?, 'pending', ?, ?)").run(
    req.user.id,
    targetId,
    t,
    t
  );
  refreshBoth(req.user.id, targetId);
  res.status(201).json({ accepted: false, message: 'Arkadaşlık isteği gönderildi.', social: socialState(req.user.id) });
});

router.post('/social/requests/:id/accept', (req, res) => {
  const id = parseId(req.params.id);
  const row = id
    ? db.prepare("SELECT * FROM friend_requests WHERE id = ? AND to_id = ? AND status = 'pending'").get(id, req.user.id)
    : null;
  if (!row) fail(404, 'Arkadaşlık isteği bulunamadı.');
  db.prepare("UPDATE friend_requests SET status = 'accepted', updated_at = ? WHERE id = ?").run(now(), row.id);
  refreshBoth(req.user.id, row.from_id);
  res.json({ social: socialState(req.user.id), message: 'Arkadaşlık isteği kabul edildi.' });
});

router.post('/social/requests/:id/reject', (req, res) => {
  const id = parseId(req.params.id);
  const row = id
    ? db
        .prepare("SELECT * FROM friend_requests WHERE id = ? AND (to_id = ? OR from_id = ?) AND status = 'pending'")
        .get(id, req.user.id, req.user.id)
    : null;
  if (!row) fail(404, 'Arkadaşlık isteği bulunamadı.');
  db.prepare('DELETE FROM friend_requests WHERE id = ?').run(row.id);
  refreshBoth(req.user.id, row.from_id === req.user.id ? row.to_id : row.from_id);
  res.json({ social: socialState(req.user.id), message: 'İstek kaldırıldı.' });
});

router.delete('/social/friends/:userId', (req, res) => {
  const otherId = parseId(req.params.userId);
  if (!otherId) fail(400, 'Geçersiz kullanıcı.');
  if (!areFriends(req.user.id, otherId)) fail(404, 'Bu kullanıcı arkadaş listenizde değil.');
  db.prepare(
    "DELETE FROM friend_requests WHERE status = 'accepted' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))"
  ).run(req.user.id, otherId, otherId, req.user.id);
  refreshBoth(req.user.id, otherId);
  res.json({ social: socialState(req.user.id), message: 'Arkadaşlıktan çıkarıldı.' });
});

router.post('/social/blocks', (req, res) => {
  const targetId = parseId(req.body?.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  if (targetId === req.user.id) fail(400, 'Kendinizi engelleyemezsiniz.');
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(targetId);
  if (!target) fail(404, 'Kullanıcı bulunamadı.');
  db.prepare('INSERT OR IGNORE INTO blocks (blocker_id, blocked_id, created_at) VALUES (?, ?, ?)').run(
    req.user.id,
    targetId,
    now()
  );
  db.prepare(
    "DELETE FROM friend_requests WHERE status = 'accepted' AND ((from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?))"
  ).run(req.user.id, targetId, targetId, req.user.id);
  refreshBoth(req.user.id, targetId);
  res.json({ social: socialState(req.user.id), message: 'Kullanıcı engellendi.' });
});

router.delete('/social/blocks/:userId', (req, res) => {
  const targetId = parseId(req.params.userId);
  if (!targetId) fail(400, 'Geçersiz kullanıcı.');
  db.prepare('DELETE FROM blocks WHERE blocker_id = ? AND blocked_id = ?').run(req.user.id, targetId);
  refreshBoth(req.user.id, targetId);
  res.json({ social: socialState(req.user.id), message: 'Engel kaldırıldı.' });
});

export default router;
