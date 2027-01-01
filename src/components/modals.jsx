import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban, Camera, Check, Copy, Crown, Hash, Link2, Plus, RefreshCw, Save, Trash2, UserX, Volume2,
} from 'lucide-react';
import { api, uploadAvatar, uploadServerIcon } from '../lib/api.js';
import { Avatar, Modal } from './ui.jsx';
import { inviteLink, formatDateTime } from '../lib/format.js';
import { STATUSES, P, can, has } from '../lib/perms.js';

const FALLBACK_PERMS = [
  { key: 'MANAGE_CHANNELS', bit: P.MANAGE_CHANNELS, label: 'Kanalları yönet' },
  { key: 'MANAGE_ROLES', bit: P.MANAGE_ROLES, label: 'Rolleri yönet' },
  { key: 'KICK_MEMBERS', bit: P.KICK_MEMBERS, label: 'Üyeleri at' },
  { key: 'BAN_MEMBERS', bit: P.BAN_MEMBERS, label: 'Üyeleri yasakla' },
  { key: 'MUTE_MEMBERS', bit: P.MUTE_MEMBERS, label: 'Üyeleri sustur' },
  { key: 'MANAGE_MESSAGES', bit: P.MANAGE_MESSAGES, label: 'Mesajları yönet' },
  { key: 'MANAGE_SERVER', bit: P.MANAGE_SERVER, label: 'Sunucuyu yönet' },
  { key: 'CREATE_INVITE', bit: P.CREATE_INVITE, label: 'Davet oluştur' },
  { key: 'SEND_MESSAGES', bit: P.SEND_MESSAGES, label: 'Mesaj gönder' },
  { key: 'ATTACH_FILES', bit: P.ATTACH_FILES, label: 'Dosya ekle' },
  { key: 'CONNECT_VOICE', bit: P.CONNECT_VOICE, label: 'Sesli kanala katıl' },
  { key: 'VIDEO', bit: P.VIDEO, label: 'Görüntülü görüşme' },
  { key: 'PIN_MESSAGES', bit: P.PIN_MESSAGES, label: 'Mesajları sabitle' },
];

const SWATCHES = ['#6366f1', '#8b5cf6', '#ec4899', '#ef4444', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#14b8a6', '#a855f7', '#f97316', '#64748b'];

const BLOCK = {
  fontWeight: 800,
  fontSize: 12,
  letterSpacing: '0.06em',
  textTransform: 'uppercase',
  color: 'var(--text-muted)',
  margin: '14px 0 8px',
};

function Hint({ children }) {
  return <p style={{ margin: '6px 0 0', fontSize: 12.5, color: 'var(--text-muted)', lineHeight: 1.45 }}>{children}</p>;
}

function Banner({ tone = 'info', children }) {
  return <div className={`banner${tone === 'danger' ? ' danger' : ''}`}>{children}</div>;
}

function PermPicker({ perms, mask, onChange, disabled }) {
  return (
    <div className="perm-grid">
      {perms.map((p) => {
        const on = (Number(mask || 0) & p.bit) === p.bit;
        return (
          <label className="perm-item" key={p.key || p.bit}>
            <input
              type="checkbox"
              checked={on}
              disabled={disabled}
              onChange={(e) => onChange(e.target.checked ? Number(mask || 0) | p.bit : Number(mask || 0) & ~p.bit)}
            />
            <span>{p.label}</span>
          </label>
        );
      })}
    </div>
  );
}

function usePermissions() {
  const [perms, setPerms] = useState(FALLBACK_PERMS);
  useEffect(() => {
    let alive = true;
    api('/permissions')
      .then((d) => {
        const list = d?.permissions || d?.list || (Array.isArray(d) ? d : []);
        if (!alive || !list.length) return;
        setPerms(
          list
            .map((p) => ({
              key: p.key ?? p.id ?? p.name,
              bit: Number(p.bit ?? p.value ?? p.mask ?? 0),
              label: p.label ?? p.name ?? p.key,
            }))
            .filter((p) => p.bit > 0 && p.label)
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);
  return perms;
}

/* ------------------------------------------------------------------ */
/* Profil                                                              */
/* ------------------------------------------------------------------ */

export function ProfileModal({ user, onClose, onUser, onToken, onToast }) {
  const [username, setUsername] = useState(user.username || '');
  const [bio, setBio] = useState(user.bio || '');
  const [status, setStatus] = useState(user.statusPreference || user.status || 'online');
  const [saving, setSaving] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [pw, setPw] = useState({ current: '', next: '', confirm: '' });
  const [pwBusy, setPwBusy] = useState(false);
  const fileRef = useRef(null);

  const saveProfile = async (e) => {
    e.preventDefault();
    const name = username.trim();
    if (name.length < 3) {
      onToast('Kullanıcı adı en az 3 karakter olmalı.', 'error');
      return;
    }
    setSaving(true);
    try {
      const d = await api('/me', { method: 'PATCH', body: { username: name, bio, status } });
      onUser(d.user);
      onToast('Profiliniz güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const pickAvatar = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onToast('Lütfen bir görsel dosyası seçin.', 'error');
      return;
    }
    setAvatarBusy(true);
    try {
      const d = await uploadAvatar(file);
      onUser(d.user);
      onToast('Profil fotoğrafınız güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setAvatarBusy(false);
    }
  };

  const removeAvatar = async () => {
    setAvatarBusy(true);
    try {
      const d = await api('/me/avatar', { method: 'DELETE' });
      onUser(d.user);
      onToast('Profil fotoğrafınız kaldırıldı.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setAvatarBusy(false);
    }
  };

  const changePassword = async (e) => {
    e.preventDefault();
    if (!pw.current || !pw.next) {
      onToast('Mevcut ve yeni şifrenizi girin.', 'error');
      return;
    }
    if (pw.next.length < 6) {
      onToast('Yeni şifre en az 6 karakter olmalı.', 'error');
      return;
    }
    if (pw.next !== pw.confirm) {
      onToast('Yeni şifreler birbiriyle uyuşmuyor.', 'error');
      return;
    }
    setPwBusy(true);
    try {
      const d = await api('/me/password', {
        method: 'PATCH',
        body: { currentPassword: pw.current, newPassword: pw.next },
      });
      if (d?.token) onToken?.(d.token);
      setPw({ current: '', next: '', confirm: '' });
      onToast(d?.message || 'Şifreniz güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setPwBusy(false);
    }
  };

  return (
    <Modal title="Profilim" subtitle="Hesap bilgilerinizi ve görünümünüzü yönetin." onClose={onClose}>
      <form onSubmit={saveProfile} style={{ display: 'contents' }}>
        <div className="modal-body">
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 18 }}>
            <Avatar user={user} size={72} showStatus={false} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn small primary"
                  disabled={avatarBusy}
                  onClick={() => fileRef.current?.click()}
                >
                  <Camera size={15} /> {avatarBusy ? 'Yükleniyor…' : 'Fotoğraf yükle'}
                </button>
                {user.avatar ? (
                  <button type="button" className="btn small danger" disabled={avatarBusy} onClick={removeAvatar}>
                    <Trash2 size={15} /> Kaldır
                  </button>
                ) : null}
              </div>
              <Hint>PNG, JPG, GIF veya WebP • en fazla 8 MB</Hint>
            </div>
            <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickAvatar} />
          </div>

          <div className="form-grid">
            <label className="field">
              <span>Kullanıcı adı</span>
              <input
                type="text"
                value={username}
                maxLength={24}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="kullaniciadi"
                autoComplete="username"
              />
            </label>
            <label className="field">
              <span>Durum</span>
              <select value={status} onChange={(e) => setStatus(e.target.value)}>
                {STATUSES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="field full">
              <span>Hakkımda</span>
              <textarea
                value={bio}
                maxLength={300}
                rows={3}
                onChange={(e) => setBio(e.target.value)}
                placeholder="Kendinizden kısaca bahsedin…"
              />
            </label>
          </div>
          <Hint>{bio.length}/300 karakter • E-posta: {user.email || '—'}</Hint>

          <div style={BLOCK}>Şifre değiştir</div>
          <div className="form-grid">
            <label className="field full">
              <span>Mevcut şifre</span>
              <input
                type="password"
                value={pw.current}
                autoComplete="current-password"
                onChange={(e) => setPw({ ...pw, current: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Yeni şifre</span>
              <input
                type="password"
                value={pw.next}
                autoComplete="new-password"
                onChange={(e) => setPw({ ...pw, next: e.target.value })}
              />
            </label>
            <label className="field">
              <span>Yeni şifre (tekrar)</span>
              <input
                type="password"
                value={pw.confirm}
                autoComplete="new-password"
                onChange={(e) => setPw({ ...pw, confirm: e.target.value })}
              />
            </label>
            <div className="full" style={{ marginTop: 4 }}>
              <button type="button" className="btn small" disabled={pwBusy} onClick={changePassword}>
                {pwBusy ? 'Güncelleniyor…' : 'Şifreyi güncelle'}
              </button>
            </div>
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Vazgeç
          </button>
          <button type="submit" className="btn primary" disabled={saving}>
            <Save size={16} /> {saving ? 'Kaydediliyor…' : 'Kaydet'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Sunucu oluştur / katıl                                              */
/* ------------------------------------------------------------------ */

export function CreateServerModal({ onClose, onCreated, onToast }) {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean.length < 2) {
      onToast('Sunucu adı en az 2 karakter olmalı.', 'error');
      return;
    }
    setBusy(true);
    try {
      const d = await api('/servers', {
        method: 'POST',
        body: { name: clean, description: description.trim() },
      });
      onCreated(d);
      onToast('Sunucu oluşturuldu.', 'ok');
      onClose();
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="Sunucu oluştur" subtitle="Kendi topluluğunuzu kurun — tamamen ücretsiz." onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'contents' }}>
        <div className="modal-body">
          <div className="form-grid">
            <label className="field full">
              <span>Sunucu adı</span>
              <input
                type="text"
                value={name}
                autoFocus
                maxLength={100}
                onChange={(e) => setName(e.target.value)}
                placeholder="Örn. DOSCARD Topluluğu"
              />
            </label>
            <label className="field full">
              <span>Sunucu açıklaması</span>
              <textarea
                value={description}
                rows={3}
                maxLength={500}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Bu sunucu ne hakkında? (isteğe bağlı)"
              />
            </label>
          </div>
          <Hint>Her sunucu için otomatik olarak bir genel metin kanalı ve bir genel sesli kanal açılır.</Hint>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Vazgeç
          </button>
          <button type="submit" className="btn primary" disabled={busy}>
            <Plus size={16} /> {busy ? 'Oluşturuluyor…' : 'Oluştur'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function JoinServerModal({ onClose, onJoined, onToast, initialCode = '' }) {
  const [code, setCode] = useState(initialCode || '');
  const [invite, setInvite] = useState(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const clean = code.trim();

  useEffect(() => {
    if (clean.length < 4) {
      setInvite(null);
      setChecking(false);
      return undefined;
    }
    let alive = true;
    setChecking(true);
    const timer = setTimeout(async () => {
      try {
        const d = await api(`/invites/${encodeURIComponent(clean)}`);
        if (alive) setInvite(d?.invite || null);
      } catch (err) {
        if (alive) setInvite({ error: err.message });
      } finally {
        if (alive) setChecking(false);
      }
    }, 350);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [clean]);

  const submit = async (e) => {
    e.preventDefault();
    if (!clean) {
      onToast('Davet kodunu girin.', 'error');
      return;
    }
    setBusy(true);
    try {
      const d = await api(`/invites/${encodeURIComponent(clean)}/join`, { method: 'POST' });
      onJoined(d);
      onToast('Sunucuya katıldınız.', 'ok');
      onClose();
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const info = invite && !invite.error ? invite : null;
  const error = invite?.error;

  return (
    <Modal title="Davet ile katıl" subtitle="Bir davet kodu veya bağlantısıyla sunucuya katılın." onClose={onClose}>
      <form onSubmit={submit} style={{ display: 'contents' }}>
        <div className="modal-body">
          <label className="field">
            <span>Davet kodu</span>
            <input
              type="text"
              value={code}
              autoFocus
              maxLength={32}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Örn. a1b2c3d4e5f6"
            />
          </label>
          <Hint>Davet bağlantısı da yazabilirsiniz; kod otomatik ayrılır.</Hint>

          <div style={{ marginTop: 14 }}>
            {checking && !info ? <Banner>Davet kontrol ediliyor…</Banner> : null}
            {error ? <Banner tone="danger">{error}</Banner> : null}
            {info ? (
              <div className="role-row" style={{ marginTop: 4 }}>
                <Avatar
                  user={{ username: info.server?.name || 'Sunucu', avatar: info.server?.icon, color: '#6366f1' }}
                  size={44}
                  square
                  showStatus={false}
                />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="role-name">{info.server?.name}</div>
                  <Hint>{info.memberCount || 0} üye{info.server?.description ? ` • ${info.server.description}` : ''}</Hint>
                </div>
                {info.isMember ? <span className="badge">Zaten üyesiniz</span> : null}
                {info.banned ? <span className="badge danger">Yasaklısınız</span> : null}
              </div>
            ) : null}
          </div>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn ghost" onClick={onClose}>
            Vazgeç
          </button>
          <button type="submit" className="btn primary" disabled={busy || (info && info.banned)}>
            <Link2 size={16} /> {busy ? 'Katılınıyor…' : info?.isMember ? 'Sunucuya git' : 'Katıl'}
          </button>
        </div>
      </form>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Davet bağlantısı                                                    */
/* ------------------------------------------------------------------ */

export function InviteModal({ server, user, onClose, onServer, onToast }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const code = server?.inviteCode || '';
  const link = code ? inviteLink(code) : '';
  const canManage = server?.ownerId === user?.id || has(server?.permissions, P.MANAGE_SERVER) || has(server?.permissions, P.CREATE_INVITE);

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      onToast('Davet bağlantısı kopyalandı.', 'ok');
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onToast('Bağlantı kopyalanamadı. Bağlantıyı elle kopyalayın.', 'error');
    }
  };

  const regenerate = async () => {
    setBusy(true);
    try {
      const d = await api(`/servers/${server.id}/invite/regenerate`, { method: 'POST' });
      const nextCode = d?.inviteCode || d?.server?.inviteCode || '';
      if (nextCode) onServer({ server: { ...server, inviteCode: nextCode } });
      onToast('Yeni davet bağlantısı oluşturuldu.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title="Davet bağlantısı"
      subtitle={`${server?.name || 'Sunucu'} için davet bağlantısı paylaşın ve arkadaşlarınızı ekleyin.`}
      onClose={onClose}
    >
      <div className="modal-body">
        {link ? (
          <>
            <div className="invite-box">
              <Link2 size={18} />
              <span>{link}</span>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              <button type="button" className="btn primary" onClick={copy}>
                {copied ? <Check size={16} /> : <Copy size={16} />} {copied ? 'Kopyalandı' : 'Bağlantıyı kopyala'}
              </button>
              {canManage ? (
                <button type="button" className="btn" disabled={busy} onClick={regenerate}>
                  <RefreshCw size={16} /> {busy ? 'Oluşturuluyor…' : 'Bağlantıyı yenile'}
                </button>
              ) : null}
            </div>
            <Hint>
              Bağlantıyı yenilediğinizde eski davet bağlantısı geçersiz olur. Bu sunucuya katılmak için davet kodu gerekir.
            </Hint>
          </>
        ) : (
          <Banner tone="danger">
            Bu sunucuda davet bağlantısı oluşturma yetkiniz yok. Sunucu yöneticisi üyelerin davet oluşturmasını kapattıysa
yalnızca yetkili üyeler davet paylaşabilir.
          </Banner>
        )}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={onClose}>
          Kapat
        </button>
      </div>
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Sunucu ayarları                                                     */
/* ------------------------------------------------------------------ */

function GeneralTab({ server, user, onServer, onClose, onDeleted, onToast }) {
  const [name, setName] = useState(server.name || '');
  const [description, setDescription] = useState(server.description || '');
  const [busy, setBusy] = useState(false);
  const [iconBusy, setIconBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const fileRef = useRef(null);
  const isOwner = server.ownerId === user.id;

  useEffect(() => {
    setName(server.name || '');
    setDescription(server.description || '');
  }, [server.id, server.name, server.description]);

  const save = async (e) => {
    e.preventDefault();
    const clean = name.trim();
    if (clean.length < 2) {
      onToast('Sunucu adı en az 2 karakter olmalı.', 'error');
      return;
    }
    setBusy(true);
    try {
      const d = await api(`/servers/${server.id}`, {
        method: 'PATCH',
        body: { name: clean, description: description.trim() },
      });
      onServer(d);
      onToast('Sunucu bilgileri güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const pickIcon = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      onToast('Lütfen bir görsel dosyası seçin.', 'error');
      return;
    }
    setIconBusy(true);
    try {
      const d = await uploadServerIcon(server.id, file);
      onServer(d);
      onToast('Sunucu simgesi güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setIconBusy(false);
    }
  };

  const removeServer = async () => {
    setDeleting(true);
    try {
      await api(`/servers/${server.id}`, { method: 'DELETE' });
      onToast('Sunucu silindi.', 'ok');
      onDeleted?.();
    } catch (err) {
      onToast(err.message, 'error');
      setDeleting(false);
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <div className="modal-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 18 }}>
          <Avatar
            user={{ username: server.name || 'Sunucu', avatar: server.icon, color: server.color || '#6366f1' }}
            size={72}
            square
            showStatus={false}
          />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <button type="button" className="btn small primary" disabled={iconBusy} onClick={() => fileRef.current?.click()}>
              <Camera size={15} /> {iconBusy ? 'Yükleniyor…' : 'Simgeyi değiştir'}
            </button>
            <Hint>Sunucu simgesi tüm üyelere anında yansır.</Hint>
          </div>
          <input ref={fileRef} type="file" accept="image/*" hidden onChange={pickIcon} />
        </div>

        <div className="form-grid">
          <label className="field full">
            <span>Sunucu adı</span>
            <input type="text" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} />
          </label>
          <label className="field full">
            <span>Sunucu açıklaması</span>
            <textarea value={description} rows={3} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
          </label>
        </div>

        {isOwner ? (
          <>
            <div style={BLOCK}>Tehlikeli bölge</div>
            {!confirmDelete ? (
              <button type="button" className="btn small danger" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={15} /> Sunucuyu sil
              </button>
            ) : (
              <Banner tone="danger">
                <strong>Bu işlem geri alınamaz.</strong> Tüm kanallar, mesajlar, roller ve üyelikler kalıcı olarak silinir.
                <div style={{ display: 'flex', gap: 8, marginTop: 10, flexWrap: 'wrap' }}>
                  <button type="button" className="btn small danger" disabled={deleting} onClick={removeServer}>
                    {deleting ? 'Siliniyor…' : 'Evet, sunucuyu sil'}
                  </button>
                  <button type="button" className="btn small ghost" disabled={deleting} onClick={() => setConfirmDelete(false)}>
                    Vazgeç
                  </button>
                </div>
              </Banner>
            )}
          </>
        ) : (
          <Hint>Sunucu ayarlarını yalnızca sunucu sahibi silebilir; diğer ayarlar yetkinize göre düzenlenebilir.</Hint>
        )}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={onClose}>
          Kapat
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          <Save size={16} /> {busy ? 'Kaydediliyor…' : 'Kaydet'}
        </button>
      </div>
    </form>
  );
}

function ChannelsTab({ server, onServer, onToast }) {
  const channels = server.channels || [];
  const [drafts, setDrafts] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ type: 'text', name: '', topic: '' });

  const draftOf = (ch) => drafts[ch.id] || { name: ch.name, topic: ch.topic || '' };
  const setDraft = (ch, patch) => setDrafts((d) => ({ ...d, [ch.id]: { ...draftOf(ch), ...patch } }));

  const saveChannel = async (ch) => {
    const d = draftOf(ch);
    const name = d.name.trim();
    if (!name) {
      onToast('Kanal adı boş olamaz.', 'error');
      return;
    }
    setBusyId(ch.id);
    try {
      const body = ch.type === 'text' ? { name, topic: d.topic.trim() } : { name };
      const res = await api(`/channels/${ch.id}`, { method: 'PATCH', body });
      onServer(res);
      setDrafts((prev) => {
        const next = { ...prev };
        delete next[ch.id];
        return next;
      });
      onToast('Kanal güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const deleteChannel = async (ch) => {
    if (!window.confirm(`"${ch.name}" kanalını silmek istediğinize emin misiniz? Mesajları da silinir.`)) return;
    setBusyId(ch.id);
    try {
      const res = await api(`/channels/${ch.id}`, { method: 'DELETE' });
      onServer(res);
      onToast('Kanal silindi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusyId(null);
    }
  };

  const createChannel = async (e) => {
    e.preventDefault();
    const name = form.name.trim();
    if (!name) {
      onToast('Kanal adı girin.', 'error');
      return;
    }
    setCreating(true);
    try {
      const body = form.type === 'text' ? { type: 'text', name, topic: form.topic.trim() } : { type: 'voice', name };
      const res = await api(`/servers/${server.id}/channels`, { method: 'POST', body });
      onServer(res);
      setForm({ type: form.type, name: '', topic: '' });
      onToast('Kanal oluşturuldu.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <div className="modal-body">
        <div style={BLOCK}>Kanallar</div>
        {channels.length === 0 ? <Banner>Henüz kanal yok.</Banner> : null}
        {channels.map((ch) => {
          const d = draftOf(ch);
          const busy = busyId === ch.id;
          return (
            <div className="role-row" key={ch.id} style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
              {ch.type === 'voice' ? <Volume2 size={17} /> : <Hash size={17} />}
              <div style={{ flex: 1, minWidth: 160 }}>
                <input
                  className="flat-input"
                  type="text"
                  value={d.name}
                  maxLength={80}
                  onChange={(e) => setDraft(ch, { name: e.target.value })}
                />
                {ch.type === 'text' ? (
                  <input
                    className="flat-input"
                    style={{ marginTop: 6 }}
                    type="text"
                    value={d.topic}
                    maxLength={200}
                    placeholder="Kanal konusu (isteğe bağlı)"
                    onChange={(e) => setDraft(ch, { topic: e.target.value })}
                  />
                ) : null}
              </div>
              <button type="button" className="btn small primary" disabled={busy} onClick={() => saveChannel(ch)}>
                <Save size={14} /> Kaydet
              </button>
              <button type="button" className="btn small danger" disabled={busy} onClick={() => deleteChannel(ch)}>
                <Trash2 size={14} />
              </button>
            </div>
          );
        })}

        <div style={BLOCK}>Yeni kanal</div>
        <div className="role-row" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <select
            className="flat-input"
            style={{ width: 130, flex: 'none' }}
            value={form.type}
            onChange={(e) => setForm({ ...form, type: e.target.value })}
          >
            <option value="text">Metin</option>
            <option value="voice">Sesli</option>
          </select>
          <div style={{ flex: 1, minWidth: 160 }}>
            <input
              className="flat-input"
              type="text"
              value={form.name}
              maxLength={80}
              placeholder={form.type === 'voice' ? 'yeni-sesli-kanal' : 'yeni-kanal'}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
            />
            {form.type === 'text' ? (
              <input
                className="flat-input"
                style={{ marginTop: 6 }}
                type="text"
                value={form.topic}
                maxLength={200}
                placeholder="Kanal konusu (isteğe bağlı)"
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
              />
            ) : null}
          </div>
          <button type="button" className="btn small primary" disabled={creating} onClick={createChannel}>
            <Plus size={14} /> {creating ? 'Ekleniyor…' : 'Kanal ekle'}
          </button>
        </div>
      </div>
      <div className="modal-foot">
        <Hint>Kanal adı ve konusu değişiklikleri kaydettiğinizde tüm üyelere yansır.</Hint>
      </div>
    </>
  );
}

function RoleEditor({ perms, initial, isNew, busy, onSave, onDelete, onCancel }) {
  const [name, setName] = useState(initial.name || '');
  const [color, setColor] = useState(initial.color || '#6366f1');
  const [mask, setMask] = useState(Number(initial.permissions || 0));

  useEffect(() => {
    setName(initial.name || '');
    setColor(initial.color || '#6366f1');
    setMask(Number(initial.permissions || 0));
  }, [initial.id, initial.name, initial.color, initial.permissions]);

  const submit = (e) => {
    e.preventDefault();
    if (!name.trim()) return;
    onSave({ name: name.trim(), color, permissions: mask });
  };

  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <div className="role-row" style={{ flexDirection: 'column', alignItems: 'stretch', gap: 10, padding: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <input
            className="flat-input"
            style={{ flex: 1, minWidth: 140 }}
            type="text"
            value={name}
            maxLength={40}
            placeholder="Rol adı"
            onChange={(e) => setName(e.target.value)}
          />
          <input type="color" value={color} onChange={(e) => setColor(e.target.value)} aria-label="Rol rengi" style={{ width: 42, height: 34, padding: 0, border: 'none', background: 'transparent', cursor: 'pointer' }} />
        </div>
        <div className="swatch-row">
          {SWATCHES.map((c) => (
            <button
              key={c}
              type="button"
              className={`color-swatch${color.toLowerCase() === c ? ' active' : ''}`}
              style={{ background: c }}
              onClick={() => setColor(c)}
              aria-label={`Renk ${c}`}
            />
          ))}
        </div>
        <PermPicker perms={perms} mask={mask} onChange={setMask} />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="submit" className="btn small primary" disabled={busy}>
            <Save size={14} /> {busy ? 'Kaydediliyor…' : isNew ? 'Rol oluştur' : 'Kaydet'}
          </button>
          <button type="button" className="btn small ghost" onClick={onCancel}>
            Vazgeç
          </button>
          {!isNew && onDelete ? (
            <button type="button" className="btn small danger" disabled={busy} onClick={onDelete}>
              <Trash2 size={14} /> Rolü sil
            </button>
          ) : null}
        </div>
      </div>
    </form>
  );
}

function RolesTab({ server, onServer, onToast }) {
  const perms = usePermissions();
  const roles = server.roles || [];
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);

  const saveRole = async (data) => {
    setBusy(true);
    try {
      if (editing === 'new') {
        const res = await api(`/servers/${server.id}/roles`, { method: 'POST', body: data });
        onServer(res);
        onToast('Rol oluşturuldu.', 'ok');
      } else {
        const res = await api(`/roles/${editing}`, { method: 'PATCH', body: data });
        onServer(res);
        onToast('Rol güncellendi.', 'ok');
      }
      setEditing(null);
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const deleteRole = async (role) => {
    if (!window.confirm(`"${role.name}" rolünü silmek istediğinize emin misiniz?`)) return;
    setBusy(true);
    try {
      const res = await api(`/roles/${role.id}`, { method: 'DELETE' });
      onServer(res);
      onToast('Rol silindi.', 'ok');
      setEditing(null);
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const activeRole = editing && editing !== 'new' ? roles.find((r) => r.id === editing) : null;

  return (
    <>
      <div className="modal-body">
        <div style={BLOCK}>Roller</div>
        {roles.map((role) => (
          <React.Fragment key={role.id}>
            <div className="role-row">
              <span className="role-dot" style={{ background: role.color || '#99aab5' }} />
              <span className="role-name">{role.name}</span>
              {role.isDefault ? <span className="badge">Varsayılan</span> : null}
              <button
                type="button"
                className="btn small"
                disabled={busy}
                onClick={() => setEditing(editing === role.id ? null : role.id)}
              >
                {editing === role.id ? 'Kapat' : 'Düzenle'}
              </button>
            </div>
            {editing === role.id && activeRole ? (
              <RoleEditor
                perms={perms}
                initial={activeRole}
                busy={busy}
                onSave={saveRole}
                onDelete={activeRole.isDefault ? null : () => deleteRole(activeRole)}
                onCancel={() => setEditing(null)}
              />
            ) : null}
          </React.Fragment>
        ))}

        {editing === 'new' ? (
          <>
            <div style={BLOCK}>Yeni rol</div>
            <RoleEditor
              perms={perms}
              initial={{ id: 'new', name: '', color: '#6366f1', permissions: 0 }}
              isNew
              busy={busy}
              onSave={saveRole}
              onCancel={() => setEditing(null)}
            />
          </>
        ) : (
          <button type="button" className="btn small primary" style={{ marginTop: 6 }} onClick={() => setEditing('new')}>
            <Plus size={14} /> Yeni rol oluştur
          </button>
        )}
        <Hint>Yönetici rolleri yönetme yetkisine sahip rol verilirse o üye diğer üyeleri yönetemez. Varsayılan rol silinemez.</Hint>
      </div>
      <div className="modal-foot">
        <Hint>Rol değişiklikleri tüm üyelere anında uygulanır.</Hint>
      </div>
    </>
  );
}

function SecurityTab({ server, onServer, onReload, onToast }) {
  const s = server.settings || {};
  const [form, setForm] = useState({
    joinRequiresInvite: s.joinRequiresInvite ?? s.join_requires_invite ?? true,
    membersCanInvite: s.membersCanInvite ?? s.members_can_invite ?? true,
    slowmode: s.slowmode ?? 0,
    maxMembers: s.maxMembers ?? s.max_members ?? 0,
  });
  const [busy, setBusy] = useState(false);
  const [bans, setBans] = useState([]);
  const [loadBans, setLoadBans] = useState(true);

  const fetchBans = useCallback(async () => {
    try {
      const d = await api(`/servers/${server.id}/bans`);
      const list = Array.isArray(d?.bans) ? d.bans : [];
      setBans(
        list.map((b) => {
          if (typeof b === 'number' || typeof b === 'string') {
            return { userId: b, user: { id: b, username: `Kullanıcı #${b}`, avatar: null }, reason: '' };
          }
          const uid = b.userId ?? b.user_id ?? b.user?.id ?? b.id;
          if (b.user && typeof b.user === 'object') return { ...b, userId: uid };
          return {
            ...b,
            userId: uid,
            user: { id: uid, username: b.username || `Kullanıcı #${uid}`, avatar: b.avatar || null },
          };
        })
      );
    } catch {
      setBans([]);
    } finally {
      setLoadBans(false);
    }
  }, [server.id]);

  useEffect(() => {
    fetchBans();
  }, [fetchBans]);

  const save = async (e) => {
    e.preventDefault();
    const slowmode = Number(form.slowmode);
    const maxMembers = Number(form.maxMembers);
    if (!Number.isInteger(slowmode) || slowmode < 0 || slowmode > 300) {
      onToast('Yavaş mod 0 ile 300 saniye arasında olmalı.', 'error');
      return;
    }
    if (!Number.isInteger(maxMembers) || maxMembers < 0 || maxMembers > 100000) {
      onToast('Üye sınırı 0 ile 100000 arasında olmalı.', 'error');
      return;
    }
    setBusy(true);
    try {
      const d = await api(`/servers/${server.id}/settings`, {
        method: 'PATCH',
        body: {
          joinRequiresInvite: !!form.joinRequiresInvite,
          membersCanInvite: !!form.membersCanInvite,
          slowmode,
          maxMembers,
        },
      });
      onServer(d);
      onToast('Güvenlik ayarları kaydedildi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const unban = async (ban) => {
    const userId = ban.user?.id ?? ban.userId;
    if (!userId) return;
    try {
      await api(`/servers/${server.id}/bans/${userId}`, { method: 'DELETE' });
      onToast('Yasak kaldırıldı.', 'ok');
      fetchBans();
    } catch (err) {
      onToast(err.message, 'error');
    }
  };

  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <div className="modal-body">
        <div style={BLOCK}>Güvenlik ayarları</div>

        <div className="switch-row">
          <div>
            Sunucuya katılım için davet zorunlu
            <span className="sub">Kapalıyken bile sunucuya yalnızca davet bağlantısıyla gelinebilir.</span>
          </div>
          <input
            type="checkbox"
            className="switch"
            checked={!!form.joinRequiresInvite}
            onChange={(e) => setForm({ ...form, joinRequiresInvite: e.target.checked })}
          />
        </div>
        <div className="switch-row">
          <div>
            Üyeler davet oluşturabilir
            <span className="sub">Kapalıyken davet bağlantısını yalnızca yetkili üyeler paylaşabilir.</span>
          </div>
          <input
            type="checkbox"
            className="switch"
            checked={!!form.membersCanInvite}
            onChange={(e) => setForm({ ...form, membersCanInvite: e.target.checked })}
          />
        </div>

        <div className="form-grid" style={{ marginTop: 14 }}>
          <label className="field">
            <span>Yavaş mod (saniye)</span>
            <input
              type="number"
              min={0}
              max={300}
              value={form.slowmode}
              onChange={(e) => setForm({ ...form, slowmode: e.target.value === '' ? '' : Number(e.target.value) })}
            />
          </label>
          <label className="field">
            <span>Üye sınırı (0 = sınırsız)</span>
            <input
              type="number"
              min={0}
              max={100000}
              value={form.maxMembers}
              onChange={(e) => setForm({ ...form, maxMembers: e.target.value === '' ? '' : Number(e.target.value) })}
            />
          </label>
        </div>
        <Hint>Yavaş mod, üyelerin iki mesaj arasında beklemesi gereken süredir. 0 = kapalı.</Hint>

        <div style={BLOCK}>Yasaklı üyeler</div>
        {loadBans ? <Banner>Yükleniyor…</Banner> : null}
        {!loadBans && bans.length === 0 ? <Banner>Bu sunucuda yasaklı üye yok.</Banner> : null}
        {bans.map((ban, i) => {
          const u = ban.user || ban;
          return (
            <div className="role-row" key={u.id ?? ban.userId ?? i}>
              <Avatar user={u} size={32} showStatus={false} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="role-name">{u.username || 'Kullanıcı'}</div>
                <Hint>
                  {ban.reason ? `Sebep: ${ban.reason}` : 'Sebep belirtilmedi'}
                  {ban.createdAt ? ` • ${formatDateTime(ban.createdAt)}` : ''}
                </Hint>
              </div>
              <button type="button" className="btn small" onClick={() => unban(ban)}>
                <Ban size={14} /> Yasağı kaldır
              </button>
            </div>
          );
        })}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={() => onReload?.()}>
          Yenile
        </button>
        <button type="submit" className="btn primary" disabled={busy}>
          <Save size={16} /> {busy ? 'Kaydediliyor…' : 'Ayarları kaydet'}
        </button>
      </div>
    </form>
  );
}

export function ServerSettingsModal({
  server, user, initialTab = 'general', onClose, onServer, onReload, onDeleted, onToast,
}) {
  const [tab, setTab] = useState(initialTab || 'general');
  const tabs = useMemo(
    () => [
      { id: 'general', label: 'Genel', visible: true },
      { id: 'channels', label: 'Kanallar', visible: can(server, user, P.MANAGE_CHANNELS) },
      { id: 'roles', label: 'Roller', visible: can(server, user, P.MANAGE_ROLES) },
      { id: 'security', label: 'Güvenlik', visible: can(server, user, P.MANAGE_SERVER) },
    ],
    [server, user]
  );
  const visible = tabs.filter((t) => t.visible);
  const active = visible.some((t) => t.id === tab) ? tab : visible[0]?.id || 'general';

  return (
    <Modal wide title="Sunucu ayarları" subtitle={server.name} onClose={onClose}>
      <div className="settings-nav">
        {visible.map((t) => (
          <button key={t.id} type="button" className={`tab${active === t.id ? ' active' : ''}`} onClick={() => setTab(t.id)}>
            {t.label}
          </button>
        ))}
      </div>
      {active === 'general' ? (
        <GeneralTab server={server} user={user} onServer={onServer} onClose={onClose} onDeleted={onDeleted} onToast={onToast} />
      ) : null}
      {active === 'channels' ? <ChannelsTab server={server} onServer={onServer} onToast={onToast} /> : null}
      {active === 'roles' ? <RolesTab server={server} onServer={onServer} onToast={onToast} /> : null}
      {active === 'security' ? (
        <SecurityTab server={server} onServer={onServer} onReload={onReload} onToast={onToast} />
      ) : null}
    </Modal>
  );
}

/* ------------------------------------------------------------------ */
/* Üye yönetimi                                                        */
/* ------------------------------------------------------------------ */

export function MemberModal({ server, member, user, onClose, onServer, onRefresh, onToast, onOpenDM }) {
  const target = member?.user || member;
  const targetId = target?.id ?? member?.userId;
  const isSelf = targetId === user.id;
  const isOwnerTarget = targetId === server.ownerId;
  const canRoles = can(server, user, P.MANAGE_ROLES) && !isOwnerTarget;
  const canMute = can(server, user, P.MUTE_MEMBERS) && !isSelf && !isOwnerTarget;
  const canKick = can(server, user, P.KICK_MEMBERS) && !isSelf && !isOwnerTarget;
  const canBan = can(server, user, P.BAN_MEMBERS) && !isSelf && !isOwnerTarget;

  const assignable = (server.roles || []).filter((r) => !r.isDefault);
  const currentRoleIds = useMemo(() => {
    const ids = Array.isArray(member?.roleIds)
      ? member.roleIds
      : (member?.roles || []).map((r) => r.id);
    return ids.filter((id) => assignable.some((r) => r.id === id));
  }, [member, assignable]);

  const [roleIds, setRoleIds] = useState(currentRoleIds);
  const [muteMinutes, setMuteMinutes] = useState(10);
  const [banReason, setBanReason] = useState('');
  const [busy, setBusy] = useState(null);

  useEffect(() => {
    setRoleIds(currentRoleIds);
  }, [currentRoleIds]);

  const savedRolesChanged = useMemo(() => {
    if (roleIds.length !== currentRoleIds.length) return true;
    return roleIds.some((id) => !currentRoleIds.includes(id));
  }, [roleIds, currentRoleIds]);

  const saveRoles = async () => {
    setBusy('roles');
    try {
      const d = await api(`/servers/${server.id}/members/${targetId}/roles`, {
        method: 'PUT',
        body: { roleIds },
      });
      onServer(d);
      onToast('Roller güncellendi.', 'ok');
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const mute = async (minutes) => {
    setBusy('mute');
    try {
      const d = await api(`/servers/${server.id}/members/${targetId}/mute`, {
        method: 'POST',
        body: { minutes },
      });
      onToast(d?.message || (minutes > 0 ? 'Üye susturuldu.' : 'Susturma kaldırıldı.'), 'ok');
      onRefresh?.();
    } catch (err) {
      onToast(err.message, 'error');
    } finally {
      setBusy(null);
    }
  };

  const kick = async () => {
    if (!window.confirm(`${target?.username || 'Üye'} sunucudan atılsın mı?`)) return;
    setBusy('kick');
    try {
      await api(`/servers/${server.id}/members/${targetId}`, { method: 'DELETE' });
      onToast('Üye sunucudan atıldı.', 'ok');
      onClose();
      onRefresh?.();
    } catch (err) {
      onToast(err.message, 'error');
      setBusy(null);
    }
  };

  const ban = async () => {
    if (!window.confirm(`${target?.username || 'Üye'} sunucudan yasaklansın mı?`)) return;
    setBusy('ban');
    try {
      await api(`/servers/${server.id}/bans`, {
        method: 'POST',
        body: { userId: targetId, reason: banReason.trim() },
      });
      onToast('Üye sunucudan yasaklandı.', 'ok');
      onClose();
      onRefresh?.();
    } catch (err) {
      onToast(err.message, 'error');
      setBusy(null);
    }
  };

  const mutedUntil = member?.mutedUntil && member.mutedUntil > Date.now() ? member.mutedUntil : null;
  const roleChips = (member?.roles || []).filter((r) => r && r.name);

  return (
    <Modal title={target?.username || 'Üye'} subtitle="Üye bilgileri ve yetkileri" onClose={onClose}>
      <div className="modal-body">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
          <Avatar user={target} size={64} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 800, fontSize: 17 }}>{target?.username}</div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 6 }}>
              {roleChips.length === 0 ? <Hint>Rol yok</Hint> : null}
              {roleChips.map((r) => (
                <span className="role-chip" key={r.id} style={{ borderColor: r.color || undefined }}>
                  <span className="role-dot" style={{ width: 9, height: 9, background: r.color || '#99aab5' }} /> {r.name}
                </span>
              ))}
              {mutedUntil ? <span className="role-chip muted">Susturuldu • {formatDateTime(mutedUntil)}</span> : null}
            </div>
          </div>
        </div>

        {member?.joinedAt ? <Hint>Katılma: {formatDateTime(member.joinedAt)}</Hint> : null}
        {target?.bio ? <Hint>{target.bio}</Hint> : null}

        {!isSelf ? (
          <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn small primary"
              onClick={() => {
                onClose();
                onOpenDM?.(target);
              }}
            >
              Özel mesaj gönder
            </button>
          </div>
        ) : null}

        {canRoles ? (
          <>
            <div style={BLOCK}>Roller</div>
            {assignable.length === 0 ? (
              <Banner>Atanabilir rol yok. Sunucu ayarlarından rol oluşturun.</Banner>
            ) : (
              <div className="perm-grid">
                {assignable.map((r) => {
                  const on = roleIds.includes(r.id);
                  return (
                    <label className="perm-item" key={r.id}>
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={(e) =>
                          setRoleIds((prev) => (e.target.checked ? [...prev, r.id] : prev.filter((id) => id !== r.id)))
                        }
                      />
                      <span className="role-dot" style={{ background: r.color || '#99aab5', width: 10, height: 10 }} />
                      <span>{r.name}</span>
                    </label>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              className="btn small primary"
              style={{ marginTop: 10 }}
              disabled={!savedRolesChanged || busy === 'roles'}
              onClick={saveRoles}
            >
              <Save size={14} /> {busy === 'roles' ? 'Kaydediliyor…' : 'Rolleri kaydet'}
            </button>
          </>
        ) : null}

        {canMute ? (
          <>
            <div style={BLOCK}>Susturma</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label className="field" style={{ maxWidth: 160, margin: 0 }}>
                <span>Süre (dakika)</span>
                <input
                  type="number"
                  min={1}
                  max={43200}
                  value={muteMinutes}
                  onChange={(e) => setMuteMinutes(Math.max(1, Number(e.target.value) || 1))}
                />
              </label>
              <button type="button" className="btn small primary" disabled={busy === 'mute'} onClick={() => mute(Number(muteMinutes) || 10)}>
                Sustur
              </button>
              {mutedUntil ? (
                <button type="button" className="btn small" disabled={busy === 'mute'} onClick={() => mute(0)}>
                  Susturmayı kaldır
                </button>
              ) : null}
            </div>
            <Hint>Susturulan üye bu sunucudaki metin kanallarına mesaj yazamaz.</Hint>
          </>
        ) : null}

        {canKick ? (
          <>
            <div style={BLOCK}>Sunucudan atma</div>
            <button type="button" className="btn small danger" disabled={busy === 'kick'} onClick={kick}>
              <UserX size={14} /> {busy === 'kick' ? 'Atılıyor…' : 'Sunucudan at'}
            </button>
          </>
        ) : null}

        {canBan ? (
          <>
            <div style={BLOCK}>Yasaklama</div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <label className="field" style={{ flex: 1, minWidth: 180, margin: 0 }}>
                <span>Sebep (isteğe bağlı)</span>
                <input type="text" value={banReason} maxLength={200} onChange={(e) => setBanReason(e.target.value)} />
              </label>
              <button type="button" className="btn small danger" disabled={busy === 'ban'} onClick={ban}>
                <Ban size={14} /> {busy === 'ban' ? 'Yasaklanıyor…' : 'Yasakla'}
              </button>
            </div>
            <Hint>Yasaklanan üye sunucuya davet bağlantısıyla tekrar giremez.</Hint>
          </>
        ) : null}

        {isOwnerTarget ? (
          <div style={{ marginTop: 14 }}>
            <Banner>Sunucu sahibine yönetim işlemleri uygulanamaz.</Banner>
          </div>
        ) : null}
      </div>
      <div className="modal-foot">
        <button type="button" className="btn ghost" onClick={onClose}>
          Kapat
        </button>
      </div>
    </Modal>
  );
}
