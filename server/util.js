export function fail(status, message) {
  const err = new Error(message);
  err.status = status;
  throw err;
}

export function clean(value, max = 200) {
  return String(value ?? '').trim().slice(0, max);
}

export function requireText(value, { min = 1, max = 100, label = 'Alan' } = {}) {
  const text = String(value ?? '').trim();
  if (text.length < min) fail(400, `${label} en az ${min} karakter olmalı.`);
  if (text.length > max) fail(400, `${label} en fazla ${max} karakter olabilir.`);
  return text;
}

export function isValidEmail(email) {
  return typeof email === 'string' && email.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

export function parseId(value) {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
}

export function fileKind(mime) {
  const m = String(mime || '');
  if (m.startsWith('image/')) return 'image';
  if (m.startsWith('video/')) return 'video';
  if (m.startsWith('audio/')) return 'audio';
  return 'file';
}

export function safeExtension(filename) {
  const match = /\.([a-z0-9]{1,6})$/i.exec(String(filename || ''));
  return match ? '.' + match[1].toLowerCase() : '.bin';
}

export function isValidColor(color) {
  return typeof color === 'string' && /^#[0-9a-fA-F]{6}$/.test(color);
}
