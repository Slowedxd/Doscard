import { Router } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { db, now, uploadsDir } from '../db.js';
import { requireAuth } from '../auth.js';
import { P, getMembership, hasPerm } from '../permissions.js';
import {
  areFriends,
  dmParticipantIds,
  findDmId,
  getOrCreateDm,
  isBlockedBetween,
  publicUser,
  shapeMessageById,
  shapeMessages,
  shapeReactions,
  shareServer,
} from '../shape.js';
import { uploadAny, uploadedFileUrl, normalizeOriginalName, uploadedFilesExist } from '../uploads.js';
import { clean, fail, fileKind, parseId } from '../util.js';
import { emitScope } from '../realtime.js';

const router = Router();
router.use(requireAuth);

const UPLOAD_URL_RE = /^\/uploads\/[a-f0-9]{24}\.[a-z0-9]{1,6}$/;

function clampInt(value, min, max, fallback) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, Math.trunc(n)));
}

function channelOr404(rawId) {
  const id = parseId(rawId);
  const channel = id ? db.prepare('SELECT * FROM channels WHERE id = ?').get(id) : null;
  if (!channel) fail(404, 'Kanal bulunamadı.');
  return channel;
}

function startScope(scope, scopeId, userId) {
  if (scope === 'channel') {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(scopeId);
    if (!channel) fail(404, 'Kanal bulunamadı.');
    if (!getMembership(userId, channel.server_id)) fail(403, 'Bu kanala erişiminiz yok.');
    return { channel };
  }
  if (scope === 'dm') {
    const ids = dmParticipantIds(scopeId);
    if (!ids.includes(userId)) fail(403, 'Bu sohbete erişiminiz yok.');
    const otherId = ids.find((id) => id !== userId);
    if (otherId && isBlockedBetween(userId, otherId)) fail(403, 'Bu kullanıcıyla mesajlaşamazsınız.');
    return { dmId: scopeId, otherId };
  }
  fail(400, 'Geçersiz mesaj hedefi.');
}

function loadChannelMessages(channelId, before, limit) {
  const rows = before
    ? db
        .prepare("SELECT * FROM messages WHERE scope = 'channel' AND scope_id = ? AND id < ? ORDER BY id DESC LIMIT ?")
        .all(channelId, before, limit + 1)
    : db
        .prepare("SELECT * FROM messages WHERE scope = 'channel' AND scope_id = ? ORDER BY id DESC LIMIT ?")
        .all(channelId, limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  return { messages: shapeMessages(page), hasMore };
}

router.get('/channels/:id/messages', (req, res) => {
  const channel = channelOr404(req.params.id);
  if (!getMembership(req.user.id, channel.server_id)) fail(403, 'Bu kanala erişiminiz yok.');
  const before = parseId(req.query.before);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  res.json(loadChannelMessages(channel.id, before, limit));
});

router.get('/channels/:id/pins', (req, res) => {
  const channel = channelOr404(req.params.id);
  if (!getMembership(req.user.id, channel.server_id)) fail(403, 'Bu kanala erişiminiz yok.');
  const rows = db
    .prepare("SELECT * FROM messages WHERE scope = 'channel' AND scope_id = ? AND pinned = 1 ORDER BY id DESC LIMIT 50")
    .all(channel.id);
  res.json({ messages: shapeMessages(rows) });
});

router.get('/dms/:userId/messages', (req, res) => {
  const otherId = parseId(req.params.userId);
  if (!otherId) fail(400, 'Geçersiz kullanıcı.');
  if (otherId === req.user.id) fail(400, 'Kendinize özel mesaj gönderemezsiniz.');
  const other = db.prepare('SELECT * FROM users WHERE id = ?').get(otherId);
  if (!other) fail(404, 'Kullanıcı bulunamadı.');
  if (isBlockedBetween(req.user.id, otherId)) fail(403, 'Bu kullanıcıyla mesajlaşamazsınız.');

  const existing = findDmId(req.user.id, otherId);
  if (!existing && !areFriends(req.user.id, otherId) && !shareServer(req.user.id, otherId)) {
    fail(403, 'Bu kullanıcıyla mesajlaşmak için arkadaş olmanız veya ortak bir sunucuda bulunmanız gerekir.');
  }
  const dmId = existing || getOrCreateDm(req.user.id, otherId);
  const before = parseId(req.query.before);
  const limit = clampInt(req.query.limit, 1, 100, 50);
  const rows = before
    ? db.prepare("SELECT * FROM messages WHERE scope = 'dm' AND scope_id = ? AND id < ? ORDER BY id DESC LIMIT ?").all(dmId, before, limit + 1)
    : db.prepare("SELECT * FROM messages WHERE scope = 'dm' AND scope_id = ? ORDER BY id DESC LIMIT ?").all(dmId, limit + 1);
  const hasMore = rows.length > limit;
  const page = rows.slice(0, limit).reverse();
  res.json({ dmId, user: publicUser(other), messages: shapeMessages(page), hasMore });
});

router.post('/messages', (req, res) => {
  const scope = req.body?.scope;
  const scopeId = parseId(req.body?.scopeId);
  if (!['channel', 'dm'].includes(scope)) fail(400, 'Geçersiz mesaj hedefi.');
  if (!scopeId) fail(400, 'Geçersiz hedef.');

  const content = String(req.body?.content ?? '').trim();
  if (content.length > 4000) fail(400, 'Mesaj en fazla 4000 karakter olabilir.');

  const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments.slice(0, 5) : [];
  const attachments = rawAttachments.map((a) => {
    const url = clean(a?.url, 200);
    if (!UPLOAD_URL_RE.test(url)) fail(400, 'Geçersiz ek dosya adresi.');
    const mime = clean(a?.mime, 120) || 'application/octet-stream';
    return {
      url,
      filename: normalizeOriginalName(a?.filename),
      mime,
      size: Math.max(0, Math.trunc(Number(a?.size) || 0)),
      kind: fileKind(mime),
    };
  });
  if (attachments.length && !uploadedFilesExist(attachments.map((a) => a.url))) {
    fail(400, 'Ek dosya bulunamadı veya kaldırılmış.');
  }
  if (!content && attachments.length === 0) fail(400, 'Boş mesaj gönderilemez.');

  if (scope === 'channel') {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(scopeId);
    if (!channel) fail(404, 'Kanal bulunamadı.');
    const member = getMembership(req.user.id, channel.server_id);
    if (!member) fail(403, 'Bu kanala erişiminiz yok.');
    if (!hasPerm(req.user.id, channel.server_id, P.SEND_MESSAGES)) fail(403, 'Bu kanala mesaj gönderme yetkiniz yok.');
    if (attachments.length && !hasPerm(req.user.id, channel.server_id, P.ATTACH_FILES)) {
      fail(403, 'Bu kanala dosya ekleme yetkiniz yok.');
    }
    if (member.muted_until && member.muted_until > now()) {
      const left = Math.ceil((member.muted_until - now()) / 60000);
      fail(403, `Bu sunucuda susturulmuşsunuz. Kalan süre: ${left} dakika.`);
    }
    const settings = db.prepare('SELECT slowmode FROM server_settings WHERE server_id = ?').get(channel.server_id);
    if (settings && settings.slowmode > 0) {
      const last = db
        .prepare("SELECT created_at FROM messages WHERE scope = 'channel' AND scope_id = ? AND author_id = ? ORDER BY id DESC LIMIT 1")
        .get(channel.id, req.user.id);
      if (last && now() - last.created_at < settings.slowmode * 1000) {
        const wait = Math.ceil((settings.slowmode * 1000 - (now() - last.created_at)) / 1000);
        fail(429, `Yavaş mod açık. ${wait} saniye bekleyin.`);
      }
    }
  } else {
    const ids = dmParticipantIds(scopeId);
    if (!ids.includes(req.user.id)) fail(403, 'Bu sohbete erişiminiz yok.');
    const otherId = ids.find((id) => id !== req.user.id);
    if (otherId && isBlockedBetween(req.user.id, otherId)) fail(403, 'Bu kullanıcıyla mesajlaşamazsınız.');
    if (otherId && !areFriends(req.user.id, otherId) && !shareServer(req.user.id, otherId)) {
      fail(403, 'Bu kullanıcıya mesaj göndermek için arkadaş olmanız veya ortak bir sunucuda bulunmanız gerekir.');
    }
  }

  let replyToId = null;
  if (req.body?.replyToId !== undefined && req.body?.replyToId !== null) {
    const parsedReply = parseId(req.body.replyToId);
    const target = parsedReply ? db.prepare('SELECT id, scope, scope_id FROM messages WHERE id = ?').get(parsedReply) : null;
    if (!target || target.scope !== scope || target.scope_id !== scopeId) fail(400, 'Yanıtlanan mesaj bulunamadı.');
    replyToId = target.id;
  }

  let messageId = null;
  const tx = db.transaction(() => {
    const info = db
      .prepare('INSERT INTO messages (scope, scope_id, author_id, content, reply_to_id, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(scope, scopeId, req.user.id, content, replyToId, now());
    messageId = Number(info.lastInsertRowid);
    const insAtt = db.prepare('INSERT INTO attachments (message_id, url, filename, mime, size, kind) VALUES (?, ?, ?, ?, ?, ?)');
    for (const a of attachments) insAtt.run(messageId, a.url, a.filename, a.mime, a.size, a.kind);
  });
  tx();

  const message = shapeMessageById(messageId);
  emitScope(scope, scopeId, 'message:new', message);
  res.status(201).json({ message });
});

router.patch('/messages/:id', (req, res) => {
  const id = parseId(req.params.id);
  const row = id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(id) : null;
  if (!row) fail(404, 'Mesaj bulunamadı.');
  if (row.author_id !== req.user.id) fail(403, 'Yalnızca kendi mesajlarınızı düzenleyebilirsiniz.');
  startScope(row.scope, row.scope_id, req.user.id);
  const content = String(req.body?.content ?? '').trim();
  const attCount = db.prepare('SELECT COUNT(*) AS c FROM attachments WHERE message_id = ?').get(row.id).c;
  if (content.length > 4000) fail(400, 'Mesaj en fazla 4000 karakter olabilir.');
  if (!content && attCount === 0) fail(400, 'Mesaj içeriği boş olamaz.');
  db.prepare('UPDATE messages SET content = ?, edited_at = ? WHERE id = ?').run(content, now(), row.id);
  const message = shapeMessageById(row.id);
  emitScope(row.scope, row.scope_id, 'message:update', message);
  res.json({ message });
});

function removeUploadFiles(urls) {
  for (const url of urls) {
    if (!UPLOAD_URL_RE.test(url)) continue;
    try {
      fs.unlinkSync(path.join(uploadsDir, path.basename(url)));
    } catch {
      /* ignore */
    }
  }
}

router.delete('/messages/:id', (req, res) => {
  const id = parseId(req.params.id);
  const row = id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(id) : null;
  if (!row) fail(404, 'Mesaj bulunamadı.');

  if (row.scope === 'channel') {
    const channel = db.prepare('SELECT * FROM channels WHERE id = ?').get(row.scope_id);
    if (!channel) fail(404, 'Kanal bulunamadı.');
    if (!getMembership(req.user.id, channel.server_id)) fail(403, 'Bu kanala erişiminiz yok.');
    const canManage = hasPerm(req.user.id, channel.server_id, P.MANAGE_MESSAGES);
    if (row.author_id !== req.user.id && !canManage) fail(403, 'Bu mesajı silme yetkiniz yok.');
  } else {
    if (!dmParticipantIds(row.scope_id).includes(req.user.id)) fail(403, 'Bu sohbete erişiminiz yok.');
    if (row.author_id !== req.user.id) fail(403, 'Yalnızca kendi mesajlarınızı silebilirsiniz.');
  }

  const urls = db.prepare('SELECT url FROM attachments WHERE message_id = ?').all(row.id).map((a) => a.url);
  db.prepare('DELETE FROM messages WHERE id = ?').run(row.id);
  removeUploadFiles(urls);
  emitScope(row.scope, row.scope_id, 'message:delete', { id: row.id, scope: row.scope, scopeId: row.scope_id });
  res.json({ ok: true });
});

router.post('/messages/:id/reactions', (req, res) => {
  const id = parseId(req.params.id);
  const row = id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(id) : null;
  if (!row) fail(404, 'Mesaj bulunamadı.');
  startScope(row.scope, row.scope_id, req.user.id);
  const emoji = clean(req.body?.emoji, 32);
  if (!emoji || emoji.length > 32) fail(400, 'Geçersiz emoji.');
  if (!/[\p{Extended_Pictographic}\p{Emoji_Component}]/u.test(emoji)) fail(400, 'Geçersiz emoji.');

  const existing = db
    .prepare('SELECT 1 FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?')
    .get(row.id, req.user.id, emoji);
  if (existing) {
    db.prepare('DELETE FROM reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(row.id, req.user.id, emoji);
  } else {
    db.prepare('INSERT INTO reactions (message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?)').run(
      row.id,
      req.user.id,
      emoji,
      now()
    );
  }
  const reactions = shapeReactions(row.id);
  emitScope(row.scope, row.scope_id, 'reaction:update', {
    messageId: row.id,
    scope: row.scope,
    scopeId: row.scope_id,
    reactions,
  });
  res.json({ reactions });
});

router.post('/messages/:id/pin', (req, res) => {
  const id = parseId(req.params.id);
  const row = id ? db.prepare('SELECT * FROM messages WHERE id = ?').get(id) : null;
  if (!row) fail(404, 'Mesaj bulunamadı.');
  const context = startScope(row.scope, row.scope_id, req.user.id);
  const pinned = req.body?.pinned === undefined ? !row.pinned : !!req.body.pinned;

  if (row.scope === 'channel') {
    if (!hasPerm(req.user.id, context.channel.server_id, P.MANAGE_MESSAGES) && !hasPerm(req.user.id, context.channel.server_id, P.PIN_MESSAGES)) {
      fail(403, 'Mesajları sabitleme yetkiniz yok.');
    }
  } else if (row.author_id !== req.user.id) {
    fail(403, 'Bu mesajı sabitleme yetkiniz yok.');
  }

  db.prepare('UPDATE messages SET pinned = ? WHERE id = ?').run(pinned ? 1 : 0, row.id);
  emitScope(row.scope, row.scope_id, 'message:pin', {
    id: row.id,
    scope: row.scope,
    scopeId: row.scope_id,
    pinned,
  });
  res.json({ pinned, message: shapeMessageById(row.id) });
});

router.post('/upload', uploadAny.array('files', 5), (req, res) => {
  const files = Array.isArray(req.files) ? req.files : [];
  if (!files.length) fail(400, 'Yüklenecek dosya seçilmedi.');
  const items = files.map((file) => ({
    url: uploadedFileUrl(file),
    filename: normalizeOriginalName(file.originalname),
    mime: file.mimetype || 'application/octet-stream',
    size: file.size,
    kind: fileKind(file.mimetype),
  }));
  emitScope; // keep import used
  res.status(201).json({ files: items });
});

export default router;
