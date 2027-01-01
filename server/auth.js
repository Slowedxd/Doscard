import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import { db, getMeta, setMeta } from './db.js';

let secret = process.env.JWT_SECRET || getMeta('jwt_secret');
if (!secret) {
  secret = crypto.randomBytes(48).toString('hex');
  setMeta('jwt_secret', secret);
}

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

export function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const calc = crypto.scryptSync(password, parts[1], 64);
  const expected = Buffer.from(parts[2], 'hex');
  return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
}

export function signToken(user) {
  return jwt.sign({ uid: user.id, tv: user.token_version }, secret, { expiresIn: '30d' });
}

export function userFromToken(token) {
  if (!token) return null;
  try {
    const payload = jwt.verify(token, secret);
    const user = db.prepare('SELECT * FROM users WHERE id = ?').get(payload.uid);
    if (!user || user.token_version !== payload.tv) return null;
    return user;
  } catch {
    return null;
  }
}

export function tokenFromRequest(req) {
  const header = req.headers.authorization || '';
  if (header.startsWith('Bearer ')) return header.slice(7).trim();
  return null;
}

export function requireAuth(req, res, next) {
  const token = tokenFromRequest(req);
  if (!token) {
    return res.status(401).json({ error: 'Bu işlem için oturum açmanız gerekiyor.' });
  }
  const user = userFromToken(token);
  if (!user) {
    return res.status(401).json({ error: 'Oturumunuz geçersiz veya süresi dolmuş. Lütfen tekrar giriş yapın.' });
  }
  req.user = user;
  next();
}

export function createResetToken(userId) {
  const token = crypto.randomBytes(24).toString('hex');
  db.prepare('INSERT INTO password_resets (token, user_id, expires_at, used) VALUES (?, ?, ?, 0)').run(
    token,
    userId,
    Date.now() + 30 * 60 * 1000
  );
  return token;
}
