import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  UserPlus,
  UserCheck,
  UserX,
  MessageSquare,
  Search,
  Check,
  X,
  ShieldOff,
  Ban,
  Inbox,
  Send,
  Users,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { Avatar } from './ui.jsx';
import { statusLabel } from '../lib/format.js';

const TABS = [
  { key: 'friends', label: 'Arkadaşlar', icon: Users },
  { key: 'incoming', label: 'Gelen İstekler', icon: Inbox },
  { key: 'outgoing', label: 'Gönderilen', icon: Send },
  { key: 'blocked', label: 'Engellenen', icon: Ban },
];

function personOf(entry) {
  if (!entry) return null;
  return entry.user || entry;
}

function requestIdOf(entry) {
  return entry?.requestId ?? entry?.request_id ?? entry?.id ?? null;
}

export default function Friends({ user, social, presence, tab, onTab, onRefresh, onOpenDM, onToast }) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [busy, setBusy] = useState(null);
  const timerRef = useRef(null);

  const friends = social?.friends || [];
  const incoming = social?.incoming || [];
  const outgoing = social?.outgoing || [];
  const blocked = social?.blocked || [];

  useEffect(() => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const q = query.trim();
    if (!q) {
      setResults([]);
      setSearching(false);
      return undefined;
    }
    setSearching(true);
    timerRef.current = setTimeout(async () => {
      try {
        const data = await api(`/users?q=${encodeURIComponent(q)}`);
        setResults(data?.users || []);
      } catch (err) {
        onToast(err.message || 'Arama yapılamadı.', 'error');
        setResults([]);
      } finally {
        setSearching(false);
      }
    }, 280);
    return () => clearTimeout(timerRef.current);
  }, [query, onToast]);

  const act = async (key, fn, okMessage) => {
    if (busy) return;
    setBusy(key);
    try {
      await fn();
      if (okMessage) onToast(okMessage, 'ok');
      await onRefresh();
    } catch (err) {
      onToast(err.message || 'İşlem tamamlanamadı.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const sendRequest = (u) =>
    act(`req-${u.id}`, () => api('/social/requests', { method: 'POST', body: { userId: u.id } }), 'Arkadaşlık isteği gönderildi.');
  const accept = (rid) =>
    act(`acc-${rid}`, () => api(`/social/requests/${rid}/accept`, { method: 'POST' }), 'İstek kabul edildi.');
  const reject = (rid) =>
    act(`rej-${rid}`, () => api(`/social/requests/${rid}/reject`, { method: 'POST' }), 'İstek reddedildi.');
  const removeFriend = (uid) =>
    act(`rem-${uid}`, () => api(`/social/friends/${uid}`, { method: 'DELETE' }), 'Arkadaşlık sona erdi.');
  const blockUser = (uid) =>
    act(`blk-${uid}`, () => api('/social/blocks', { method: 'POST', body: { userId: uid } }), 'Kullanıcı engellendi.');
  const unblock = (uid) =>
    act(`unb-${uid}`, () => api(`/social/blocks/${uid}`, { method: 'DELETE' }), 'Engel kaldırıldı.');

  const emptyStates = {
    friends: {
      icon: UserPlus,
      title: 'Henüz arkadaşın yok',
      text: 'Yukarıdaki arama kutusundan kullanıcı adıyla arayıp arkadaş ekleyebilirsin.',
    },
    incoming: { icon: Inbox, title: 'Gelen istek yok', text: 'Biri sana arkadaşlık isteği gönderdiğinde burada görünür.' },
    outgoing: { icon: Send, title: 'Bekleyen istek yok', text: 'Gönderdiğin ve yanıt bekleyen arkadaşlık istekleri burada listelenir.' },
    blocked: { icon: Ban, title: 'Engellenen kullanıcı yok', text: 'İstediğin kullanıcıyı engellediğinde burada görünür.' },
  };

  const renderSearchResults = () => (
    <div className="friend-list">
      <div className="section-title">Arama sonuçları — {results.length}</div>
      {searching && results.length === 0 ? <p className="hint">Aranıyor…</p> : null}
      {!searching && results.length === 0 ? <p className="hint">Bu aramayla eşleşen kullanıcı bulunamadı.</p> : null}
      {results.map((u) => {
        const st = presence?.[u.id]?.status ?? u.status ?? 'offline';
        const rel = u.relationship || 'none';
        return (
          <div className="friend-row" key={u.id}>
            <Avatar user={u} size={40} status={st} online={st !== 'offline'} ring="var(--bg-2)" />
            <div className="friend-meta">
              <div className="friend-name">
                {u.username}
                {rel !== 'none' && rel !== 'self' ? <span className="badge">{relationshipLabel(rel)}</span> : null}
              </div>
              <div className="friend-sub">{statusLabel(st)}</div>
            </div>
            <div className="friend-actions">
              {rel === 'friend' ? (
                <>
                  <button type="button" className="btn small ghost" onClick={() => onOpenDM(u)}>
                    <MessageSquare size={14} /> Mesaj
                  </button>
                  <button type="button" className="icon-btn danger" title="Arkadaşlıktan çıkar" onClick={() => removeFriend(u.id)} disabled={busy === `rem-${u.id}`}>
                    <UserX size={16} />
                  </button>
                </>
              ) : null}
              {rel === 'none' ? (
                <>
                  <button type="button" className="btn small primary" onClick={() => sendRequest(u)} disabled={busy === `req-${u.id}`}>
                    <UserPlus size={14} /> Arkadaş ekle
                  </button>
                  <button type="button" className="icon-btn danger" title="Engelle" onClick={() => blockUser(u.id)} disabled={busy === `blk-${u.id}`}>
                    <ShieldOff size={16} />
                  </button>
                </>
              ) : null}
              {rel === 'pending_out' ? <span className="badge">İstek gönderildi</span> : null}
              {rel === 'pending_in' ? <span className="badge green">Sana istek gönderdi</span> : null}
              {rel === 'blocked_by_me' ? (
                <button type="button" className="btn small ghost" onClick={() => unblock(u.id)} disabled={busy === `unb-${u.id}`}>
                  Engeli kaldır
                </button>
              ) : null}
              {rel === 'blocked_me' ? <span className="badge red">Seni engelledi</span> : null}
            </div>
          </div>
        );
      })}
    </div>
  );

  const renderList = () => {
    if (tab === 'friends') {
      if (friends.length === 0) return <Empty state={emptyStates.friends} />;
      const sorted = [...friends].sort((a, b) => {
        const sa = presence?.[a.id]?.status ?? a.status ?? 'offline';
        const sb = presence?.[b.id]?.status ?? b.status ?? 'offline';
        const oa = sa !== 'offline';
        const ob = sb !== 'offline';
        if (oa !== ob) return oa ? -1 : 1;
        return a.username.localeCompare(b.username, 'tr');
      });
      const online = sorted.filter((f) => (presence?.[f.id]?.status ?? f.status ?? 'offline') !== 'offline');
      const offline = sorted.filter((f) => (presence?.[f.id]?.status ?? f.status ?? 'offline') === 'offline');
      return (
        <>
          {online.length > 0 ? (
            <>
              <div className="section-title">Çevrimiçi — {online.length}</div>
              {online.map(renderFriend)}
            </>
          ) : null}
          {offline.length > 0 ? (
            <>
              <div className="section-title">Çevrimdışı — {offline.length}</div>
              {offline.map(renderFriend)}
            </>
          ) : null}
        </>
      );
    }

    if (tab === 'incoming') {
      if (incoming.length === 0) return <Empty state={emptyStates.incoming} />;
      return (
        <>
          <div className="section-title">Gelen istekler — {incoming.length}</div>
          {incoming.map((entry) => {
            const u = personOf(entry);
            const rid = requestIdOf(entry);
            if (!u) return null;
            return (
              <div className="req-row" key={`in-${rid}`}>
                <Avatar user={u} size={40} status="offline" showStatus={false} />
                <div className="friend-meta">
                  <div className="friend-name">{u.username}</div>
                  <div className="friend-sub">Sana arkadaşlık isteği gönderdi</div>
                </div>
                <div className="friend-actions">
                  <button type="button" className="btn small primary" onClick={() => accept(rid)} disabled={busy === `acc-${rid}`}>
                    <Check size={14} /> Kabul et
                  </button>
                  <button type="button" className="btn small ghost" onClick={() => reject(rid)} disabled={busy === `rej-${rid}`}>
                    <X size={14} /> Reddet
                  </button>
                </div>
              </div>
            );
          })}
        </>
      );
    }

    if (tab === 'outgoing') {
      if (outgoing.length === 0) return <Empty state={emptyStates.outgoing} />;
      return (
        <>
          <div className="section-title">Gönderilen istekler — {outgoing.length}</div>
          {outgoing.map((entry) => {
            const u = personOf(entry);
            const rid = requestIdOf(entry);
            if (!u) return null;
            return (
              <div className="req-row" key={`out-${rid}`}>
                <Avatar user={u} size={40} status="offline" showStatus={false} />
                <div className="friend-meta">
                  <div className="friend-name">{u.username}</div>
                  <div className="friend-sub">Yanıt bekleniyor</div>
                </div>
                <div className="friend-actions">
                  <button type="button" className="btn small ghost" onClick={() => reject(rid)} disabled={busy === `rej-${rid}`}>
                    İsteği iptal et
                  </button>
                </div>
              </div>
            );
          })}
        </>
      );
    }

    if (blocked.length === 0) return <Empty state={emptyStates.blocked} />;
    return (
      <>
        <div className="section-title">Engellenen kullanıcılar — {blocked.length}</div>
        {blocked.map((u) => (
          <div className="req-row" key={`blk-${u.id}`}>
            <Avatar user={u} size={40} status="offline" showStatus={false} />
            <div className="friend-meta">
              <div className="friend-name">{u.username}</div>
              <div className="friend-sub">Bu kullanıcı seninle iletişim kuramaz</div>
            </div>
            <div className="friend-actions">
              <button type="button" className="btn small ghost" onClick={() => unblock(u.id)} disabled={busy === `unb-${u.id}`}>
                Engeli kaldır
              </button>
            </div>
          </div>
        ))}
      </>
    );
  };

  const renderFriend = (f) => {
    const st = presence?.[f.id]?.status ?? f.status ?? 'offline';
    return (
      <div className="friend-row" key={f.id}>
        <Avatar user={f} size={40} status={st} online={st !== 'offline'} ring="var(--bg-2)" />
        <div className="friend-meta">
          <div className="friend-name">{f.username}</div>
          <div className="friend-sub">{f.bio || statusLabel(st)}</div>
        </div>
        <div className="friend-actions">
          <button type="button" className="btn small ghost" onClick={() => onOpenDM(f)}>
            <MessageSquare size={14} /> Mesaj
          </button>
          <button type="button" className="icon-btn" title="Arkadaşlıktan çıkar" onClick={() => removeFriend(f.id)} disabled={busy === `rem-${f.id}`}>
            <UserX size={16} />
          </button>
          <button type="button" className="icon-btn danger" title="Engelle" onClick={() => blockUser(f.id)} disabled={busy === `blk-${f.id}`}>
            <ShieldOff size={16} />
          </button>
        </div>
      </div>
    );
  };

  const counts = useMemo(
    () => ({ friends: friends.length, incoming: incoming.length, outgoing: outgoing.length, blocked: blocked.length }),
    [friends.length, incoming.length, outgoing.length, blocked.length]
  );

  return (
    <section className="friends">
      <div className="friends-tabs">
        {TABS.map((t) => {
          const Icon = t.icon;
          return (
            <button
              type="button"
              key={t.key}
              className={`tab${tab === t.key ? ' active' : ''}`}
              onClick={() => onTab(t.key)}
            >
              <Icon size={15} /> {t.label}
              {counts[t.key] > 0 ? <span className="badge">{counts[t.key]}</span> : null}
            </button>
          );
        })}
      </div>
      <div className="friends-search">
        <Search size={16} />
        <input
          className="input"
          type="search"
          placeholder="Kullanıcı adıyla ara ve arkadaş ekle"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Kullanıcı ara"
        />
        {query ? (
          <button type="button" className="icon-btn" onClick={() => setQuery('')} aria-label="Aramayı temizle">
            <X size={15} />
          </button>
        ) : null}
      </div>
      <div className="friends-body">{query.trim() ? renderSearchResults() : renderList()}</div>
    </section>
  );
}

function Empty({ state }) {
  const Icon = state.icon;
  return (
    <div className="empty-state">
      <Icon size={34} />
      <strong>{state.title}</strong>
      <p>{state.text}</p>
    </div>
  );
}

function relationshipLabel(rel) {
  if (rel === 'friend') return 'Arkadaş';
  if (rel === 'pending_out') return 'İstek gönderildi';
  if (rel === 'pending_in') return 'İstek aldın';
  if (rel === 'blocked_by_me') return 'Engellendi';
  if (rel === 'blocked_me') return 'Erişim engelli';
  return '';
}
