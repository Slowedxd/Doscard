import multer from 'multer';
import path from 'node:path';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { uploadsDir } from './db.js';
import { safeExtension } from './util.js';

const DANGEROUS_MIME = new Set([
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'application/x-sh',
  'application/x-msdownload',
  'application/x-executable',
  'text/x-shellscript',
]);

const DANGEROUS_EXT = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.js',
  '.mjs',
  '.cjs',
  '.sh',
  '.bat',
  '.cmd',
  '.com',
  '.exe',
  '.msi',
  '.dll',
  '.scr',
  '.ps1',
  '.php',
  '.jsp',
  '.asp',
]);

export const MAX_FILE_SIZE = 25 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, uploadsDir),
  filename: (req, file, cb) => {
    cb(null, crypto.randomBytes(12).toString('hex') + safeExtension(file.originalname));
  },
});

function fileFilter(req, file, cb) {
  const mime = String(file.mimetype || '').toLowerCase();
  const ext = safeExtension(file.originalname);
  if (DANGEROUS_MIME.has(mime) || DANGEROUS_EXT.has(ext)) {
    const err = new Error('Bu dosya türü güvenlik nedeniyle yüklenemiyor.');
    err.status = 400;
    return cb(err);
  }
  cb(null, true);
}

export const uploadAny = multer({
  storage,
  fileFilter,
  limits: { fileSize: MAX_FILE_SIZE, files: 5 },
});

export const uploadImage = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || '').toLowerCase();
    if (!/^image\/(png|jpeg|jpg|webp|gif|avif)$/.test(mime)) {
      const err = new Error('Yalnızca PNG, JPEG, WEBP, GIF veya AVIF görselleri yükleyebilirsiniz.');
      err.status = 400;
      return cb(err);
    }
    cb(null, true);
  },
  limits: { fileSize: 6 * 1024 * 1024, files: 1 },
});

export function normalizeOriginalName(name) {
  const base = path.basename(String(name || 'dosya'));
  return base.replace(/[\u0000-\u001f<>:"|?*]/g, '_').slice(0, 120) || 'dosya';
}

export function uploadedFileUrl(file) {
  return `/uploads/${file.filename}`;
}

export function uploadedFilesExist(urls) {
  for (const url of urls) {
    if (!/^\/uploads\/[a-f0-9]{24}\.[a-z0-9]{1,6}$/.test(url)) return false;
    const filePath = path.join(uploadsDir, path.basename(url));
    if (!fs.existsSync(filePath)) return false;
  }
  return true;
}
