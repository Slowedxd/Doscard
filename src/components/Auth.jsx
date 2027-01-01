import React, { useState } from 'react';
import { MessageSquare, ShieldCheck, Mic, MonitorSmartphone, Sparkles, Users } from 'lucide-react';
import { api, setToken } from '../lib/api.js';
import { Spinner } from './ui.jsx';

export default function Auth({ onAuthed, inviteCode }) {
  const [mode, setMode] = useState('login');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState('');
  const [resetToken, setResetToken] = useState('');

  const [form, setForm] = useState({
    email: '',
    username: '',
    password: '',
    confirm: '',
    bio: '',
    token: '',
  });

  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));

  function switchMode(next) {
    setMode(next);
    setError('');
    setInfo('');
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    setInfo('');
    setBusy(true);
    try {
      if (mode === 'login') {
        const data = await api('/auth/login', { method: 'POST', body: { email: form.email, password: form.password } });
        setToken(data.token);
        onAuthed(data.user);
      } else if (mode === 'register') {
        if (form.password.length < 6) throw new Error('Şifre en az 6 karakter olmalı.');
        if (form.password !== form.confirm) throw new Error('Şifreler birbiriyle uyuşmuyor.');
        const data = await api('/auth/register', {
          method: 'POST',
          body: {
            email: form.email,
            username: form.username,
            password: form.password,
            bio: form.bio,
          },
        });
        setToken(data.token);
        onAuthed(data.user);
      } else if (mode === 'forgot') {
        const data = await api('/auth/forgot', { method: 'POST', body: { email: form.email } });
        setResetToken(data.token || '');
        setForm((f) => ({ ...f, token: data.token || '' }));
        setInfo(
          `${data.message || 'Sıfırlama anahtarı oluşturuldu.'} Anahtar ${data.expiresInMinutes || 30} dakika geçerlidir.`
        );
        setMode('reset');
      } else if (mode === 'reset') {
        if (form.password.length < 6) throw new Error('Şifre en az 6 karakter olmalı.');
        if (form.password !== form.confirm) throw new Error('Şifreler birbiriyle uyuşmuyor.');
        const data = await api('/auth/reset', {
          method: 'POST',
          body: { token: form.token || resetToken, password: form.password },
        });
        setToken(data.token);
        onAuthed(data.user);
      }
    } catch (err) {
      setError(err?.message || 'Bir hata oluştu.');
    } finally {
      setBusy(false);
    }
  }

  const titles = {
    login: { h: 'Tekrar hoş geldin!', p: 'Hesabına giriş yap ve sohbete devam et.' },
    register: { h: 'Hesap oluştur', p: 'Tamamen ücretsiz. Kredi kartı yok, premium yok.' },
    forgot: { h: 'Şifremi unuttum', p: 'E-posta adresini yaz, sıfırlama anahtarını oluşturalım.' },
    reset: { h: 'Yeni şifre belirle', p: 'Sıfırlama anahtarını ve yeni şifreni gir.' },
  };

  return (
    <div className="auth">
      <div className="auth-hero">
        <div className="auth-logo">
          <div className="auth-mark" aria-hidden="true">
            D
          </div>
          <div>
            <h1 className="auth-title">DOSCARD</h1>
            <div className="auth-tagline" style={{ fontSize: 14, marginTop: 4 }}>
              Profesyonel, tamamen ücretsiz iletişim platformu
            </div>
          </div>
        </div>
        <p className="auth-tagline">
          Sunucular oluştur, arkadaşlarınla gerçek zamanlı mesajlaş, sesli ve görüntülü görüş, ekran paylaş. Hepsi
          ücretsiz; Nitro, premium ya da abonelik yok.
        </p>
        <div className="auth-features">
          <div className="auth-feature">
            <MessageSquare size={18} />
            <div>
              <b>Gerçek zamanlı sohbet</b>
              Metin kanalları, özel mesajlar, dosya ve medya paylaşımı.
            </div>
          </div>
          <div className="auth-feature">
            <Mic size={18} />
            <div>
              <b>Sesli & görüntülü</b>
              WebRTC ile sesli kanallar, kamera ve ekran paylaşımı.
            </div>
          </div>
          <div className="auth-feature">
            <Users size={18} />
            <div>
              <b>Sunucular & roller</b>
              Davet bağlantıları, roller, izinler, moderasyon araçları.
            </div>
          </div>
          <div className="auth-feature">
            <ShieldCheck size={18} />
            <div>
              <b>Güvenli hesaplar</b>
              Şifreli saklama, oturum doğrulama, şifre sıfırlama.
            </div>
          </div>
        </div>
        <div className="auth-note">
          <Sparkles size={13} style={{ verticalAlign: '-2px', marginRight: 6 }} />
          Açık kaynak teknolojilerle geliştirildi: React, Node.js, Socket.IO, WebRTC ve SQLite.
        </div>
        {inviteCode ? (
          <div className="info-box" style={{ maxWidth: 520 }}>
            <b>Davetin var!</b> Giriş yaptıktan sonra <b>{inviteCode}</b> kodlu sunucuya katılmayı onaylayabilirsin.
          </div>
        ) : null}
      </div>

      <div className="auth-panel">
        <div className="auth-card">
          {mode === 'login' || mode === 'register' ? (
            <div className="auth-tabs" role="tablist">
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'login'}
                className={`auth-tab${mode === 'login' ? ' active' : ''}`}
                onClick={() => switchMode('login')}
              >
                Giriş Yap
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'register'}
                className={`auth-tab${mode === 'register' ? ' active' : ''}`}
                onClick={() => switchMode('register')}
              >
                Kayıt Ol
              </button>
            </div>
          ) : null}

          <h2>{titles[mode].h}</h2>
          <p>{titles[mode].p}</p>

          {error ? <div className="error-box">{error}</div> : null}
          {info ? <div className="info-box">{info}</div> : null}

          <form onSubmit={submit} noValidate={false}>
            {mode === 'register' ? (
              <>
                <div className="field">
                  <label htmlFor="username">Kullanıcı adı</label>
                  <input
                    id="username"
                    value={form.username}
                    onChange={set('username')}
                    minLength={3}
                    maxLength={24}
                    placeholder="ör. ahmet_yilmaz"
                    autoComplete="username"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="email">E-posta</label>
                  <input
                    id="email"
                    type="email"
                    value={form.email}
                    onChange={set('email')}
                    placeholder="ornek@eposta.com"
                    autoComplete="email"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="password">Şifre</label>
                  <input
                    id="password"
                    type="password"
                    value={form.password}
                    onChange={set('password')}
                    minLength={6}
                    placeholder="En az 6 karakter"
                    autoComplete="new-password"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="confirm">Şifre (tekrar)</label>
                  <input
                    id="confirm"
                    type="password"
                    value={form.confirm}
                    onChange={set('confirm')}
                    minLength={6}
                    placeholder="Şifreni tekrar yaz"
                    autoComplete="new-password"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="bio">Biyografi (isteğe bağlı)</label>
                  <input id="bio" value={form.bio} onChange={set('bio')} maxLength={300} placeholder="Kendinden kısaca bahset" />
                </div>
              </>
            ) : null}

            {mode === 'login' ? (
              <>
                <div className="field">
                  <label htmlFor="login-email">E-posta</label>
                  <input
                    id="login-email"
                    type="email"
                    value={form.email}
                    onChange={set('email')}
                    placeholder="ornek@eposta.com"
                    autoComplete="email"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="login-password">Şifre</label>
                  <input
                    id="login-password"
                    type="password"
                    value={form.password}
                    onChange={set('password')}
                    placeholder="Şifren"
                    autoComplete="current-password"
                    required
                  />
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 14 }}>
                  <button type="button" className="link-btn" onClick={() => switchMode('forgot')}>
                    Şifremi unuttum
                  </button>
                </div>
              </>
            ) : null}

            {mode === 'forgot' ? (
              <div className="field">
                <label htmlFor="forgot-email">E-posta</label>
                <input
                  id="forgot-email"
                  type="email"
                  value={form.email}
                  onChange={set('email')}
                  placeholder="Kayıtlı e-posta adresin"
                  autoComplete="email"
                  required
                />
              </div>
            ) : null}

            {mode === 'reset' ? (
              <>
                <div className="field">
                  <label htmlFor="reset-token">Sıfırlama anahtarı</label>
                  <input
                    id="reset-token"
                    value={form.token}
                    onChange={set('token')}
                    placeholder="Ekranda gösterilen anahtar"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-pass">Yeni şifre</label>
                  <input
                    id="reset-pass"
                    type="password"
                    value={form.password}
                    onChange={set('password')}
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="En az 6 karakter"
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="reset-confirm">Yeni şifre (tekrar)</label>
                  <input
                    id="reset-confirm"
                    type="password"
                    value={form.confirm}
                    onChange={set('confirm')}
                    minLength={6}
                    autoComplete="new-password"
                    placeholder="Yeni şifreni tekrar yaz"
                    required
                  />
                </div>
              </>
            ) : null}

            <button type="submit" className="btn primary block" disabled={busy}>
              {busy ? <Spinner small /> : null}
              {mode === 'login' && 'Giriş Yap'}
              {mode === 'register' && 'Hesap Oluştur'}
              {mode === 'forgot' && 'Sıfırlama Anahtarı Oluştur'}
              {mode === 'reset' && 'Şifreyi Sıfırla'}
            </button>
          </form>

          {mode === 'forgot' || mode === 'reset' ? (
            <div style={{ textAlign: 'center', marginTop: 14 }}>
              <button type="button" className="link-btn" onClick={() => switchMode('login')}>
                Giriş ekranına dön
              </button>
            </div>
          ) : null}

          <p className="hint" style={{ marginTop: 16, marginBottom: 0, textAlign: 'center' }}>
            <MonitorSmartphone size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} />
            Bilgisayar ve telefon ekranlarında çalışır.
          </p>
        </div>
      </div>
    </div>
  );
}
