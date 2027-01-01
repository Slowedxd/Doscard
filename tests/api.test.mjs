/**
 * DOSCARD uçtan uca API + Socket.IO testi (gerçek Express sunucusu, geçici SQLite veritabanı).
 * Çalıştırma: npm test
 */
import { spawn } from 'node:child_process';
import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { io } from 'socket.io-client';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'doscard-test-'));
const port = await freePort();
const base = `http://127.0.0.1:${port}`;

const serverProc = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    DATA_DIR: dataDir,
    DB_PATH: path.join(dataDir, 'test.db'),
    UPLOADS_DIR: path.join(dataDir, 'uploads'),
    NODE_ENV: 'test',
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let serverLog = '';
serverProc.stdout.on('data', (d) => {
  serverLog += String(d);
});
serverProc.stderr.on('data', (d) => {
  serverLog += String(d);
});

async function waitForServer() {
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (serverProc.exitCode !== null) throw new Error(`Sunucu kapandı (kod ${serverProc.exitCode}):\n${serverLog}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
    } catch {
      /* henüz hazır değil */
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Sunucu zaman aşımı:\n${serverLog}`);
}

async function api(pathname, { method = 'GET', token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${base}/api${pathname}`, { method, headers, body: payload });
  const text = await res.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  return { status: res.status, data, text };
}

function json(res, status, msg) {
  const ok = Array.isArray(status) ? status.includes(res.status) : res.status === status;
  assert.ok(ok, `${msg || 'beklenmeyen durum kodu'}: ${res.status} → ${String(res.text).slice(0, 300)}`);
  return res.data;
}

function pickServerList(data) {
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.servers)) return data.servers;
  return [];
}

function waitEvent(socket, event, predicate = () => true, timeout = 9000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(event, handler);
      reject(new Error(`Socket olayı gelmedi: ${event}`));
    }, timeout);
    function handler(payload) {
      if (!predicate(payload)) return;
      clearTimeout(timer);
      socket.off(event, handler);
      resolve(payload);
    }
    socket.on(event, handler);
  });
}

async function openSocket(token) {
  const socket = io(base, { auth: { token }, transports: ['websocket'], autoConnect: false, reconnection: false });
  const connected = waitEvent(socket, 'connect');
  const init = waitEvent(socket, 'presence:init');
  socket.connect();
  await connected;
  await init;
  return socket;
}

let stepNo = 0;
function ok(label) {
  stepNo += 1;
  console.log(`ok ${stepNo} - ${label}`);
}

let socketA = null;
let socketB = null;

try {
  await waitForServer();
  ok('sunucu hazır (/api/health)');

  // ---------- 1. Statik arayüz ve sağlık kontrolü ----------
  const indexRes = await fetch(`${base}/`);
  const indexHtml = await indexRes.text();
  assert.equal(indexRes.status, 200);
  assert.match(indexHtml, /DOSCARD/i);
  const health = await api('/health');
  assert.equal(health.status, 200);
  assert.match(health.text.toUpperCase(), /DOSCARD/);
  ok('kök sayfa DOSCARD arayüzünü ve /api/health yanıt veriyor');

  // ---------- 2. Kayıt / giriş ----------
  const regA = json(
    await api('/auth/register', {
      method: 'POST',
      body: { email: 'ayse@example.com', username: 'ayse_kaya', password: 'sifre123' },
    }),
    [200, 201],
    'Ayşe kaydı'
  );
  assert.ok(regA.token, 'kayıt token döndürmedi');
  assert.equal(regA.user.email, 'ayse@example.com');
  const tokenA = regA.token;
  const userA = regA.user;

  const regB = json(
    await api('/auth/register', {
      method: 'POST',
      body: { email: 'mehmet@example.com', username: 'mehmet_kaya', password: 'sifre456' },
    }),
    [200, 201],
    'Mehmet kaydı'
  );
  const tokenB = regB.token;
  const userB = regB.user;

  const dup = await api('/auth/register', {
    method: 'POST',
    body: { email: 'ayse@example.com', username: 'ayse_kaya', password: 'sifre123' },
  });
  assert.ok(dup.status >= 400 && dup.status < 500, 'aynı e-posta ile ikinci kayıt reddedilmeli');
  const badLogin = await api('/auth/login', { method: 'POST', body: { email: 'ayse@example.com', password: 'yanlis' } });
  assert.equal(badLogin.status, 401, 'yanlış şifre 401 dönmeli');
  const login = json(
    await api('/auth/login', { method: 'POST', body: { email: 'ayse@example.com', password: 'sifre123' } }),
    200,
    'giriş'
  );
  assert.ok(login.token);
  const me = json(await api('/me', { token: tokenA }), 200, '/me');
  assert.equal((me.user ?? me).username, 'ayse_kaya');
  ok('kayıt, giriş, /me ve hatalı kimlik doğrulama doğrulandı');

  // ---------- 3. Profil ----------
  const patched = await api('/me', {
    method: 'PATCH',
    token: tokenA,
    body: { username: 'ayse_kaya', bio: 'DOSCARD deneme biyografisi', status: 'idle' },
  });
  json(patched, 200, 'profil güncelleme');
  const meAfter = await api('/me', { token: tokenA });
  const meUser = meAfter.data.user ?? meAfter.data;
  assert.equal(meUser.bio, 'DOSCARD deneme biyografisi');
  assert.equal(meUser.status, 'idle');

  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+Xc9cAAAAAElFTkSuQmCC',
    'base64'
  );
  const avatarForm = new FormData();
  avatarForm.append('avatar', new Blob([png], { type: 'image/png' }), 'profil.png');
  const avatarUp = await api('/me/avatar', { method: 'POST', token: tokenA, form: avatarForm });
  json(avatarUp, [200, 201], 'profil fotoğrafı yükleme');
  assert.match(avatarUp.text, /uploads\//, 'avatar adresi dönmedi');
  const avatarDel = await api('/me/avatar', { method: 'DELETE', token: tokenA });
  json(avatarDel, 200, 'profil fotoğrafı silme');
  ok('profil bilgisi, durum ve profil fotoğrafı yükleme/silme çalışıyor');

  // ---------- 4. Sunucu oluşturma ve davet ----------
  const created = await api('/servers', {
    method: 'POST',
    token: tokenA,
    body: { name: 'DOSCARD Test', description: 'Uçtan uca test sunucusu' },
  });
  json(created, [200, 201], 'sunucu oluşturma');
  const myServers = pickServerList((await api('/servers', { token: tokenA })).data);
  const server = myServers.find((s) => s.name === 'DOSCARD Test');
  assert.ok(server, 'oluşturulan sunucu listede yok');
  const sid = server.id;

  const detailRes = await api(`/servers/${sid}`, { token: tokenA });
  const detail = json(detailRes, 200, 'sunucu detayı');
  const sv = detail.server ?? detail;
  const channels = sv.channels ?? detail.channels ?? [];
  assert.ok(channels.length >= 2, 'varsayılan metin/sesli kanallar yok');
  const textCh = channels.find((c) => c.type === 'text');
  const voiceCh = channels.find((c) => c.type === 'voice');
  assert.ok(textCh && voiceCh, 'varsayılan metin veya sesli kanal eksik');
  const inviteCode = sv.inviteCode ?? sv.invite_code ?? detail.inviteCode ?? detail.invite_code;
  assert.ok(inviteCode, `davet kodu bulunamadı (alanlar: ${Object.keys(sv).join(',')})`);

  const inviteInfo = await api(`/invites/${inviteCode}`, { token: tokenB });
  json(inviteInfo, 200, 'davet bilgisi');
  assert.match(inviteInfo.text, /DOSCARD Test/);
  const joined = await api(`/invites/${inviteCode}/join`, { method: 'POST', token: tokenB });
  json(joined, [200, 201], 'davetle katılma');
  const bServers = pickServerList((await api('/servers', { token: tokenB })).data);
  assert.ok(bServers.some((s) => s.id === sid), 'Mehmet sunucuya katılamadı');
  ok('sunucu oluşturma, davet bağlantısı ve sunucuya katılma çalışıyor');

  // ---------- 5. Yetki kontrolleri ----------
  assert.equal((await api(`/servers/${sid}`, { method: 'PATCH', token: tokenB, body: { name: 'Ele geçirildi' } })).status, 403);
  assert.equal(
    (await api(`/servers/${sid}/channels`, { method: 'POST', token: tokenB, body: { type: 'text', name: 'izinsiz' } })).status,
    403
  );
  assert.equal(
    (await api(`/servers/${sid}/roles`, { method: 'POST', token: tokenB, body: { name: 'Sahte', color: '#ffffff', permissions: 0 } })).status,
    403
  );
  assert.equal((await api(`/servers/${sid}`, { method: 'DELETE', token: tokenB })).status, 403);
  ok('yetkisiz üye sunucu/kanal/rol yönetemiyor (403)');

  // ---------- 6. Kanal oluşturma ----------
  const chRes = await api(`/servers/${sid}/channels`, {
    method: 'POST',
    token: tokenA,
    body: { type: 'text', name: 'duyurular', topic: 'Test duyuru kanalı' },
  });
  json(chRes, [200, 201], 'kanal oluşturma');
  const detail2 = (await api(`/servers/${sid}`, { token: tokenA })).data;
  const ch2 = ((detail2.server ?? detail2).channels ?? []).find((c) => c.name === 'duyurular');
  assert.ok(ch2, 'yeni kanal sunucu detayında yok');
  const chId = ch2.id;
  ok('metin kanalı oluşturma çalışıyor');

  // ---------- 7. Mesajlar: gönder, düzenle, tepki, yanıtla, sabitle, dosya, sil ----------
  const sentRes = await api('/messages', {
    method: 'POST',
    token: tokenB,
    body: { scope: 'channel', scopeId: chId, content: 'Merhaba DOSCARD 👋' },
  });
  const sent = json(sentRes, [200, 201], 'mesaj gönderme');
  const msg = sent.message ?? sent;
  assert.ok(msg.id, 'mesaj kimliği yok');
  assert.equal(msg.content, 'Merhaba DOSCARD 👋');

  const list = await api(`/channels/${chId}/messages`, { token: tokenA });
  json(list, 200, 'mesaj listesi');
  assert.ok((list.data.messages ?? []).some((m) => m.id === msg.id), 'gönderilen mesaj listede yok');

  const edited = await api(`/messages/${msg.id}`, { method: 'PATCH', token: tokenB, body: { content: 'Merhaba DOSCARD (düzenlendi)' } });
  const editedMsg = json(edited, 200, 'mesaj düzenleme');
  assert.equal((editedMsg.message ?? editedMsg).content, 'Merhaba DOSCARD (düzenlendi)');
  assert.equal((await api(`/messages/${msg.id}`, { method: 'PATCH', token: tokenA, body: { content: 'x' } })).status, 403);

  const reacted = await api(`/messages/${msg.id}/reactions`, { method: 'POST', token: tokenA, body: { emoji: '🔥' } });
  json(reacted, [200, 201], 'tepki ekleme');
  assert.match(reacted.text, /🔥/, 'tepki yanıtta yok');
  const listAfterReact = await api(`/channels/${chId}/messages`, { token: tokenA });
  const reactedMsg = (listAfterReact.data.messages ?? []).find((m) => m.id === msg.id);
  assert.ok(reactedMsg, 'tepkili mesaj bulunamadı');
  assert.match(JSON.stringify(reactedMsg.reactions ?? []), /🔥/, 'mesaj tepkileri listesinde emoji yok');

  const replyRes = await api('/messages', {
    method: 'POST',
    token: tokenA,
    body: { scope: 'channel', scopeId: chId, content: 'Yanıt: hoş geldin!', replyToId: msg.id },
  });
  const replySent = json(replyRes, [200, 201], 'yanıt gönderme');
  const replyMsg = replySent.message ?? replySent;
  const listAfterReply = await api(`/channels/${chId}/messages`, { token: tokenA });
  const replyInList = (listAfterReply.data.messages ?? []).find((m) => m.id === replyMsg.id);
  assert.ok(replyInList, 'yanıt mesajı listede yok');
  assert.ok(
    replyInList.replyTo?.id === msg.id || replyInList.replyToId === msg.id || replyInList.reply_to === msg.id,
    'yanıt mesajı orijinal mesaja bağlanmadı'
  );

  const pinned = await api(`/messages/${msg.id}/pin`, { method: 'POST', token: tokenA, body: { pinned: true } });
  json(pinned, 200, 'mesaj sabitleme');
  const pins = await api(`/channels/${chId}/pins`, { token: tokenA });
  json(pins, 200, 'sabitlenen mesajlar');
  const pinList = pins.data.messages ?? pins.data.pins ?? [];
  assert.ok(pinList.some((m) => m.id === msg.id), 'sabitlenen mesaj sabit listesinde yok');

  const fd = new FormData();
  fd.append('files', new Blob(['DOSCARD dosya testi'], { type: 'text/plain' }), 'notlar.txt');
  const up = await api('/upload', { method: 'POST', token: tokenA, form: fd });
  const upData = json(up, [200, 201], 'dosya yükleme');
  const file = (upData.files ?? [])[0];
  assert.ok(file?.url, 'yüklenen dosya adresi yok');
  assert.equal(file.filename, 'notlar.txt');
  const fileFetch = await fetch(`${base}${file.url}`);
  assert.equal(fileFetch.status, 200, `yüklenen dosya erişilebilir olmalı (${file.url})`);
  const attachRes = await api('/messages', {
    method: 'POST',
    token: tokenA,
    body: { scope: 'channel', scopeId: chId, content: '', attachments: [file] },
  });
  const attachSent = json(attachRes, [200, 201], 'ekli mesaj');
  const attachMsg = attachSent.message ?? attachSent;
  assert.equal((attachMsg.attachments ?? []).length, 1, 'mesaj eki kaydedilmedi');

  const toDeleteRes = await api('/messages', {
    method: 'POST',
    token: tokenA,
    body: { scope: 'channel', scopeId: chId, content: 'silinecek mesaj' },
  });
  const toDelete = (json(toDeleteRes, [200, 201], 'silinecek mesaj')?.message) ?? {};
  json(await api(`/messages/${toDelete.id}`, { method: 'DELETE', token: tokenA }), 200, 'mesaj silme');
  const listAfterDelete = await api(`/channels/${chId}/messages`, { token: tokenA });
  const deletedStill = (listAfterDelete.data.messages ?? []).find((m) => m.id === toDelete.id && m.content === 'silinecek mesaj');
  assert.ok(!deletedStill, 'silinen mesaj içeriği hâlâ görünüyor');
  ok('mesaj gönderme, düzenleme, tepki, yanıt, sabitleme, dosya eki ve silme çalışıyor');

  // ---------- 8. Arkadaşlık, engelleme ve özel mesaj ----------
  const req = await api('/social/requests', { method: 'POST', token: tokenA, body: { userId: userB.id } });
  json(req, [200, 201], 'arkadaşlık isteği');
  const socialB = await api('/social', { token: tokenB });
  json(socialB, 200, 'Mehmet sosyal durumu');
  const incoming = socialB.data.incoming ?? [];
  const reqRow = incoming.find((r) => r.requestId ?? r.id);
  assert.ok(reqRow, 'gelen arkadaşlık isteği görünmüyor');
  const reqId = reqRow.requestId ?? reqRow.id;
  const accepted = await api(`/social/requests/${reqId}/accept`, { method: 'POST', token: tokenB });
  json(accepted, 200, 'arkadaşlık isteğini kabul');
  const socialA = await api('/social', { token: tokenA });
  assert.ok((socialA.data.friends ?? []).some((f) => (f.user?.id ?? f.id) === userB.id), 'arkadaş listesinde Mehmet yok');

  json(await api('/social/blocks', { method: 'POST', token: tokenA, body: { userId: userB.id } }), 200, 'engelleme');
  const dmWhileBlocked = await api(`/dms/${userB.id}/messages`, { token: tokenA });
  assert.equal(dmWhileBlocked.status, 403, 'engellenen kullanıcıyla DM 403 olmalı');
  json(await api(`/social/blocks/${userB.id}`, { method: 'DELETE', token: tokenA }), 200, 'engeli kaldırma');
  json(await api('/social/requests', { method: 'POST', token: tokenA, body: { userId: userB.id } }), [200, 201], 'engel sonrası arkadaşlık');

  const dmList = await api(`/dms/${userB.id}/messages`, { token: tokenA });
  const dmData = json(dmList, 200, 'DM listesi');
  assert.ok(dmData.dmId, 'DM kimliği dönmedi');
  const dmSentRes = await api('/messages', {
    method: 'POST',
    token: tokenA,
    body: { scope: 'dm', scopeId: dmData.dmId, content: 'Özel mesaj testi' },
  });
  const dmSent = json(dmSentRes, [200, 201], 'özel mesaj gönderme');
  assert.equal((dmSent.message ?? dmSent).content, 'Özel mesaj testi');
  const dmListB = await api(`/dms/${userA.id}/messages`, { token: tokenB });
  json(dmListB, 200, 'Mehmet DM listesi');
  assert.ok(
    (dmListB.data.messages ?? []).some((m) => m.content === 'Özel mesaj testi'),
    'özel mesaj karşı tarafta görünmedi'
  );
  ok('arkadaşlık isteği/kabul, engelleme ve özel mesajlaşma çalışıyor');

  // ---------- 9. Gerçek zamanlı olaylar ----------
  socketA = await openSocket(tokenA);
  socketB = await openSocket(tokenB);

  const newMsgPromise = waitEvent(socketB, 'message:new', (p) => (p?.message ?? p)?.content === 'Canlı yayın mesajı');
  json(
    await api('/messages', { method: 'POST', token: tokenA, body: { scope: 'channel', scopeId: chId, content: 'Canlı yayın mesajı' } }),
    [200, 201],
    'canlı mesaj gönderme'
  );
  const live = await newMsgPromise;
  assert.ok((live.message ?? live).id, 'message:new yükünde mesaj yok');

  const typingPromise = waitEvent(socketB, 'typing', (p) => p?.userId === userA.id && p?.scopeId === chId);
  socketA.emit('typing', { scope: 'channel', scopeId: chId });
  await typingPromise;

  const voiceInit = waitEvent(socketA, 'voice:state', (p) => p?.serverId === sid && JSON.stringify(p?.channels ?? {}).includes(String(userA.id)));
  socketA.emit('voice:join', { serverId: sid, channelId: voiceCh.id });
  const voiceState = await voiceInit;
  assert.ok(voiceState, 'sesli kanala katılım durumu yayınlanmadı');
  const voiceUpdate = waitEvent(socketB, 'voice:state', (p) => p?.serverId === sid && /"muted":true/.test(JSON.stringify(p?.channels ?? {})));
  socketA.emit('voice:update', { serverId: sid, channelId: voiceCh.id, muted: true });
  await voiceUpdate;
  const voiceLeft = waitEvent(socketB, 'voice:state', (p) => p?.serverId === sid && p?.channels?.[voiceCh.id] === undefined);
  socketA.emit('voice:leave');
  await voiceLeft;

  const rtcPromise = waitEvent(socketB, 'rtc:signal', (p) => p?.from === userA.id);
  socketA.emit('rtc:signal', { to: userB.id, data: { type: 'offer', sdp: 'v=0-test' } });
  const rtc = await rtcPromise;
  assert.deepEqual(rtc.data, { type: 'offer', sdp: 'v=0-test' });
  ok('Socket.IO: message:new, typing, voice:state (katıl/sessize al/ayrıl) ve rtc:signal aktarımı çalışıyor');

  // ---------- 10. Moderasyon ----------
  json(await api(`/servers/${sid}/members/${userB.id}/mute`, { method: 'POST', token: tokenA, body: { minutes: 10 } }), 200, 'susturma');
  const mutedSend = await api('/messages', {
    method: 'POST',
    token: tokenB,
    body: { scope: 'channel', scopeId: chId, content: 'susturulmuş mesaj' },
  });
  assert.equal(mutedSend.status, 403, 'susturulmuş üye mesaj gönderememeli');

  const roleRes = await api(`/servers/${sid}/roles`, {
    method: 'POST',
    token: tokenA,
    body: { name: 'Moderatör', color: '#a855f7', permissions: 36 },
  });
  json(roleRes, [200, 201], 'rol oluşturma');
  const detailRoles = (await api(`/servers/${sid}`, { token: tokenA })).data;
  const roles = (detailRoles.server ?? detailRoles).roles ?? [];
  const role = roles.find((r) => r.name === 'Moderatör');
  assert.ok(role, 'yeni rol sunucu detayında yok');
  json(await api(`/servers/${sid}/members/${userB.id}/roles`, { method: 'PUT', token: tokenA, body: { roleIds: [role.id] } }), 200, 'rol atama');
  const detailMembers = (await api(`/servers/${sid}`, { token: tokenA })).data;
  const members = (detailMembers.server ?? detailMembers).members ?? [];
  const bMember = members.find((m) => m.userId === userB.id || m.user?.id === userB.id || m.id === userB.id);
  assert.ok(bMember, 'üye listesinde Mehmet yok');
  assert.match(JSON.stringify(bMember), /Moderatör|#a855f7/, 'atanan rol üyede görünmedi');

  json(await api(`/servers/${sid}/members/${userB.id}`, { method: 'DELETE', token: tokenA }), 200, 'üyeyi atma');
  const afterKick = await api(`/servers/${sid}`, { token: tokenB });
  assert.ok([403, 404].includes(afterKick.status), 'atılan üye sunucuya erişememeli');

  json(
    await api(`/servers/${sid}/bans`, { method: 'POST', token: tokenA, body: { userId: userB.id, reason: 'Test yasağı' } }),
    200,
    'yasaklama'
  );
  const bans = json(await api(`/servers/${sid}/bans`, { token: tokenA }), 200, 'yasak listesi');
  assert.ok(JSON.stringify(bans).includes('mehmet_kaya'), 'yasak listesinde Mehmet yok');
  const bannedJoin = await api(`/invites/${inviteCode}/join`, { method: 'POST', token: tokenB });
  assert.ok([400, 403].includes(bannedJoin.status), 'yasaklı kullanıcı yeniden katılamamalı');
  json(await api(`/servers/${sid}/bans/${userB.id}`, { method: 'DELETE', token: tokenA }), 200, 'yasağı kaldırma');
  json(await api(`/invites/${inviteCode}/join`, { method: 'POST', token: tokenB }), [200, 201], 'yasak sonrası yeniden katılma');
  ok('susturma, rol oluşturma/atama, atma, yasaklama ve yasak kaldırma çalışıyor');

  // ---------- 11. Güvenlik ayarları ve yavaş mod ----------
  const settingsRes = await api(`/servers/${sid}/settings`, {
    method: 'PATCH',
    token: tokenA,
    body: { joinRequiresInvite: true, membersCanInvite: false, slowmode: 5, maxMembers: 100 },
  });
  const settingsData = json(settingsRes, 200, 'güvenlik ayarları');
  assert.match(JSON.stringify(settingsData), /5/, 'yavaş mod değeri kaydedilmedi');
  const slowFirst = await api('/messages', {
    method: 'POST',
    token: tokenB,
    body: { scope: 'channel', scopeId: chId, content: 'Yavaş mod ilk mesaj' },
  });
  json(slowFirst, [200, 201], 'yavaş mod ilk mesaj');
  const slowSecond = await api('/messages', {
    method: 'POST',
    token: tokenB,
    body: { scope: 'channel', scopeId: chId, content: 'Yavaş mod ikinci mesaj' },
  });
  assert.equal(slowSecond.status, 429, 'yavaş mod ikinci mesajı engellemeli');
  json(
    await api(`/servers/${sid}/settings`, {
      method: 'PATCH',
      token: tokenA,
      body: { joinRequiresInvite: true, membersCanInvite: true, slowmode: 0, maxMembers: 0 },
    }),
    200,
    'ayarları sıfırlama'
  );
  ok('güvenlik ayarları kaydediliyor ve yavaş mod gerçekten uygulanıyor');

  // ---------- 12. Şifre sıfırlama ----------
  const forgot = await api('/auth/forgot', { method: 'POST', body: { email: 'mehmet@example.com' } });
  const forgotData = json(forgot, 200, 'şifre sıfırlama isteği');
  assert.ok(forgotData.token, 'sıfırlama anahtarı dönmedi');
  const reset = json(
    await api('/auth/reset', { method: 'POST', body: { token: forgotData.token, password: 'yenisifre789' } }),
    200,
    'şifre sıfırlama'
  );
  assert.ok(reset.token, 'sıfırlama sonrası oturum anahtarı yok');
  const oldTokenRes = await api('/me', { token: tokenB });
  assert.equal(oldTokenRes.status, 401, 'şifre sıfırlandıktan sonra eski oturum geçersiz olmalı');
  const newLogin = await api('/auth/login', { method: 'POST', body: { email: 'mehmet@example.com', password: 'yenisifre789' } });
  json(newLogin, 200, 'yeni şifreyle giriş');
  ok('şifre sıfırlama ve eski oturumun geçersizleşmesi çalışıyor');

  // ---------- 13. Sunucu silme ----------
  json(await api(`/servers/${sid}`, { method: 'DELETE', token: tokenA }), 200, 'sunucu silme');
  const gone = await api(`/servers/${sid}`, { token: tokenA });
  assert.ok([403, 404].includes(gone.status), 'silinen sunucuya erişilememeli');
  assert.ok(!pickServerList((await api('/servers', { token: tokenA })).data).some((s) => s.id === sid), 'silinen sunucu listede');
  ok('sunucu silme çalışıyor');

  console.log(`\n1..${stepNo} testlerin tümü geçti (${stepNo}/${stepNo}).`);
} catch (err) {
  console.error('\nTEST BAŞARISIZ:', err?.stack || err);
  if (serverLog) console.error('--- Sunucu günlüğü (son 3000 karakter) ---\n' + serverLog.slice(-3000));
  process.exitCode = 1;
} finally {
  try {
    socketA?.disconnect();
    socketB?.disconnect();
  } catch {
    /* yoksay */
  }
  serverProc.kill('SIGTERM');
  await new Promise((r) => setTimeout(r, 400));
  if (serverProc.exitCode === null) serverProc.kill('SIGKILL');
  try {
    fs.rmSync(dataDir, { recursive: true, force: true });
  } catch {
    /* yoksay */
  }
}
