import express from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import multer from 'multer';
import { db, uploadsDir } from './db.js';
import { initRealtime } from './realtime.js';
import authRoutes from './routes/auth.js';
import userRoutes from './routes/users.js';
import serverRoutes from './routes/servers.js';
import messageRoutes from './routes/messages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const PORT = Number(process.env.PORT) || 3000;

app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// Basit kimlik doğrulama hız sınırı (IP başına dakikada 80 istek)
const authBuckets = new Map();
function authLimiter(req, res, next) {
  const key = req.ip || 'bilinmeyen';
  const current = Date.now();
  const bucket = authBuckets.get(key);
  if (!bucket || current - bucket.start > 60000) {
    authBuckets.set(key, { start: current, count: 1 });
    if (authBuckets.size > 5000) authBuckets.clear();
    return next();
  }
  bucket.count += 1;
  if (bucket.count > 80) return res.status(429).json({ error: 'Çok fazla deneme yaptınız. Lütfen biraz bekleyin.' });
  next();
}

app.get('/api/health', (req, res) => res.json({ ok: true, name: 'DOSCARD' }));

app.use('/api/auth', authLimiter, authRoutes);
app.use('/api', userRoutes);
app.use('/api', serverRoutes);
app.use('/api', messageRoutes);

app.use('/api', (req, res) => res.status(404).json({ error: 'İstenen işlem bulunamadı.' }));

app.use(
  '/uploads',
  express.static(uploadsDir, {
    index: false,
    fallthrough: false,
    maxAge: '7d',
    setHeaders: (res) => {
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    },
  })
);

const distDir = path.join(__dirname, '..', 'dist');
if (fs.existsSync(distDir)) {
  app.use(express.static(distDir, { index: false, maxAge: '1h' }));
  app.get('/{*splat}', (req, res, next) => {
    if (req.path.startsWith('/api') || req.path.startsWith('/uploads')) return next();
    res.sendFile(path.join(distDir, 'index.html'));
  });
} else {
  app.get('/', (req, res) => {
    res.type('text/plain').send('DOSCARD API çalışıyor. Arayüz için önce "npm run build" çalıştırın.');
  });
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (res.headersSent) return res.end();
  if (err instanceof multer.MulterError) {
    const messages = {
      LIMIT_FILE_SIZE: 'Dosya boyutu en fazla 25 MB olabilir.',
      LIMIT_FILE_COUNT: 'En fazla 5 dosya yükleyebilirsiniz.',
      LIMIT_UNEXPECTED_FILE: 'Beklenmeyen dosya alanı.',
    };
    const isImage = err.field === 'avatar' || err.field === 'icon';
    return res.status(400).json({
      error: isImage ? 'Görsel boyutu en fazla 6 MB olabilir.' : messages[err.code] || 'Dosya yüklenemedi.',
    });
  }
  if (err && err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'İstek gövdesi geçersiz JSON içeriyor.' });
  }
  if (err && err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'İstek gövdesi çok büyük.' });
  }
  if (err && err.code === 'ENOENT') {
    return res.status(404).json({ error: 'Kayıt bulunamadı.' });
  }
  const status = Number(err && (err.status || err.statusCode)) || 500;
  if (status >= 500) console.error('[sunucu hatası]', err);
  res.status(status).json({
    error: status >= 500 ? 'Sunucuda beklenmeyen bir hata oluştu.' : (err && err.message) || 'İstek geçersiz.',
  });
});

const server = http.createServer(app);
initRealtime(server);

server.listen(PORT, '0.0.0.0', () => {
  console.log(`DOSCARD sunucusu ${PORT} portunda hazır.`);
});

function shutdown() {
  server.close(() => {
    try {
      db.close();
    } catch {
      /* ignore */
    }
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
