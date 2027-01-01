import { Router } from 'express';
import { db, now } from '../db.js';
import { hashPassword, verifyPassword, signToken, createResetToken } from '../auth.js';
import { selfUser } from '../shape.js';
import { clean, fail, isValidEmail, requireText } from '../util.js';

const router = Router();

const USERNAME_RE = /^[\p{L}\p{N}_.-]+$/u;

router.post('/register', (req, res) => {
  const email = clean(req.body?.email, 254).toLowerCase();
  const username = requireText(req.body?.username, { min: 3, max: 24, label: 'Kullanıcı adı' });
  const password = String(req.body?.password ?? '');

  if (!isValidEmail(email)) fail(400, 'Geçerli bir e-posta adresi girin.');
  if (!USERNAME_RE.test(username)) {
    fail(400, 'Kullanıcı adı yalnızca harf, rakam, nokta, tire ve alt çizgi içerebilir.');
  }
  if (password.length < 6) fail(400, 'Şifre en az 6 karakter olmalı.');
  if (password.length > 200) fail(400, 'Şifre çok uzun.');

  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) {
    fail(409, 'Bu e-posta adresiyle kayıtlı bir hesap zaten var.');
  }
  if (db.prepare('SELECT 1 FROM users WHERE username_lower = ?').get(username.toLowerCase())) {
    fail(409, 'Bu kullanıcı adı alınmış. Başka bir tane deneyin.');
  }

  const info = db
    .prepare(
      'INSERT INTO users (username, username_lower, email, password_hash, created_at) VALUES (?, ?, ?, ?, ?)'
    )
    .run(username, username.toLowerCase(), email, hashPassword(password), now());
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);

  res.status(201).json({ token: signToken(user), user: selfUser(user) });
});

router.post('/login', (req, res) => {
  const identifier = clean(req.body?.identifier ?? req.body?.email, 254).toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!identifier || !password) fail(400, 'E-posta ve şifre gereklidir.');

  const user = db
    .prepare('SELECT * FROM users WHERE email = ? OR username_lower = ? LIMIT 1')
    .get(identifier, identifier);
  if (!user || !verifyPassword(password, user.password_hash)) {
    fail(401, 'E-posta veya şifre hatalı.');
  }

  res.json({ token: signToken(user), user: selfUser(user) });
});

router.post('/forgot', (req, res) => {
  const email = clean(req.body?.email, 254).toLowerCase();
  if (!isValidEmail(email)) fail(400, 'Geçerli bir e-posta adresi girin.');
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user) fail(404, 'Bu e-posta adresiyle kayıtlı bir hesap bulunamadı.');

  const token = createResetToken(user.id);
  res.json({
    token,
    expiresInMinutes: 30,
    mailSent: false,
    message: 'E-posta servisi bağlı olmadığı için sıfırlama bağlantısı doğrudan ekranda gösteriliyor.',
  });
});

router.post('/reset', (req, res) => {
  const token = clean(req.body?.token, 128);
  const password = String(req.body?.password ?? '');
  if (!token) fail(400, 'Sıfırlama anahtarı eksik.');
  if (password.length < 6) fail(400, 'Şifre en az 6 karakter olmalı.');
  if (password.length > 200) fail(400, 'Şifre çok uzun.');

  const row = db.prepare('SELECT * FROM password_resets WHERE token = ?').get(token);
  if (!row || row.used || row.expires_at < now()) {
    fail(400, 'Sıfırlama bağlantısı geçersiz veya süresi dolmuş. Yeni bir bağlantı isteyin.');
  }

  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(row.user_id);
  if (!user) fail(404, 'Kullanıcı bulunamadı.');

  db.prepare('UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE id = ?').run(
    hashPassword(password),
    user.id
  );
  db.prepare('UPDATE password_resets SET used = 1 WHERE token = ?').run(token);

  const fresh = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
  res.json({ token: signToken(fresh), user: selfUser(fresh), message: 'Şifreniz yenilendi.' });
});

export default router;
