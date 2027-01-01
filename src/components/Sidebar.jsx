import React, { useEffect, useRef, useState } from 'react';
import {
  Plus,
  Compass,
  Users,
  ChevronDown,
  Hash,
  Volume2,
  Settings,
  LogOut,
  User as UserIcon,
  Link2,
  Trash2,
  LogIn,
  MessageSquare,
  UserMinus,
  Check,
} from 'lucide-react';
import { Avatar } from './ui.jsx';
import { initials, statusLabel } from '../lib/format.js';
import { STATUSES, can, P, isOwnerOf } from '../lib/perms.js';

export default function Sidebar({
  user,
  servers,
  view,
  server,
  channelId,
  social,
  friendsTab,
  dmUser,
  voice,
  voiceByServer,
  onHome,
  onSelectServer,
  onOpenCreate,
  onOpenJoin,
  onSelectChannel,
  onJoinVoice,
  onOpenInvite,
  onOpenServerSettings,
  onLeaveServer,
  onDeleteServer,
  onOpenProfile,
  onLogout,
  onSetStatus,
  onOpenDM,
  onSetFriendsTab,
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const menuRef = useRef(null);
  const statusRef = useRef(null);

  useEffect(() => {
    if (!menuOpen && !statusOpen) return undefined;
    const handler = (e) => {
      if (menuOpen && menuRef.current && !menuRef.current.contains(e.target)) setMenuOpen(false);
      if (statusOpen && statusRef.current && !statusRef.current.contains(e.target)) setStatusOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen, statusOpen]);

  useEffect(() => {
    setMenuOpen(false);
    setStatusOpen(false);
  }, [view, server?.id]);

  const friends = social?.friends || [];
  const incomingCount = (social?.incoming || []).length;
  const isServerView = view === 'server' && server;
  const serverVoice = voiceByServer?.[server?.id] || {};
  const channels = server?.channels || [];
  const textChannels = channels.filter((c) => c.type === 'text');
  const voiceChannels = channels.filter((c) => c.type === 'voice');

  const canManageChannels = can(server, user, P.MANAGE_CHANNELS);
  const canManageServer = can(server, user, P.MANAGE_SERVER);
  const canInvite = can(server, user, P.CREATE_INVITE);
  const owner = isOwnerOf(server, user);

  const headerTitle = isServerView ? server.name : view === 'dm' ? dmUser?.username || 'Özel Mesaj' : 'DOSCARD';
  const headerSub = isServerView
    ? server.description || `${(server.members || []).length} üye`
    : view === 'dm'
      ? 'Özel mesaj'
      : 'Arkadaşlar ve mesajlar';

  return (
    <>
      <aside className="rail" aria-label="Sunucu listesi">
        <button type="button" className="rail-logo" onClick={onHome} title="DOSCARD ana sayfa" aria-label="DOSCARD ana sayfa">
          D
        </button>
        <div className="rail-sep" />
        <button
          type="button"
          className={`rail-btn${view === 'friends' ? ' active' : ''}`}
          onClick={onHome}
          title="Arkadaşlar"
          aria-label="Arkadaşlar"
        >
          <Users size={20} />
          {incomingCount > 0 && <span className="rail-ping" aria-hidden="true" />}
          <span className="rail-tip">Arkadaşlar{incomingCount > 0 ? ` (${incomingCount})` : ''}</span>
        </button>
        <div className="rail-sep" />
        {servers.map((s) => (
          <button
            type="button"
            key={s.id}
            className={`rail-btn${view === 'server' && server?.id === s.id ? ' active' : ''}`}
            onClick={() => onSelectServer(s.id)}
            title={s.name}
            aria-label={s.name}
          >
            {s.icon ? <img src={s.icon} alt="" /> : <span>{initials(s.name)}</span>}
            <span className="rail-tip">{s.name}</span>
          </button>
        ))}
        <button type="button" className="rail-btn add" onClick={onOpenCreate} title="Sunucu oluştur" aria-label="Sunucu oluştur">
          <Plus size={20} />
          <span className="rail-tip">Sunucu oluştur</span>
        </button>
        <button type="button" className="rail-btn add" onClick={onOpenJoin} title="Sunucuya katıl" aria-label="Sunucuya katıl">
          <Compass size={20} />
          <span className="rail-tip">Davet ile katıl</span>
        </button>
      </aside>

      <aside className="sidebar" aria-label="Kanal menüsü">
        <div className="sidebar-header" ref={menuRef}>
          <div className="sidebar-title">
            {isServerView ? server.icon ? <img className="server-mini" src={server.icon} alt="" /> : null : null}
            <span>{headerTitle}</span>
            <small>{headerSub}</small>
          </div>
          {isServerView ? (
            <button
              type="button"
              className="icon-btn"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Sunucu menüsü"
              aria-expanded={menuOpen}
            >
              <ChevronDown size={18} />
            </button>
          ) : null}
          {menuOpen && isServerView ? (
            <div className="menu-pop" role="menu">
              {canInvite ? (
                <button type="button" className="menu-item" onClick={() => { setMenuOpen(false); onOpenInvite(); }}>
                  <Link2 size={15} /> Davet bağlantısı oluştur
                </button>
              ) : null}
              {canManageChannels ? (
                <button type="button" className="menu-item" onClick={() => { setMenuOpen(false); onOpenServerSettings('channels'); }}>
                  <Hash size={15} /> Kanalları yönet
                </button>
              ) : null}
              {canManageServer ? (
                <button type="button" className="menu-item" onClick={() => { setMenuOpen(false); onOpenServerSettings('general'); }}>
                  <Settings size={15} /> Sunucu ayarları
                </button>
              ) : null}
              {!owner ? (
                <button type="button" className="menu-item" onClick={() => { setMenuOpen(false); onLeaveServer(); }}>
                  <LogIn size={15} /> Sunucudan ayrıl
                </button>
              ) : null}
              {owner ? (
                <button type="button" className="menu-item danger" onClick={() => { setMenuOpen(false); onDeleteServer(); }}>
                  <Trash2 size={15} /> Sunucuyu sil
                </button>
              ) : null}
            </div>
          ) : null}
        </div>

        <div className="sidebar-scroll">
          {isServerView ? (
            <>
              {textChannels.length > 0 ? (
                <div className="channel-group">
                  <div className="channel-group-title">Metin Kanalları</div>
                  {textChannels.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      className={`ch-row${channelId === c.id ? ' active' : ''}`}
                      onClick={() => onSelectChannel(c.id)}
                    >
                      <Hash size={16} />
                      <span>{c.name}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              {voiceChannels.length > 0 ? (
                <div className="channel-group">
                  <div className="channel-group-title">Sesli Kanallar</div>
                  {voiceChannels.map((c) => {
                    const joined = (serverVoice[c.id] || []).length;
                    return (
                      <button
                        type="button"
                        key={c.id}
                        className={`ch-row${voice?.serverId === server.id && voice?.channelId === c.id ? ' active' : ''}`}
                        onClick={() => onJoinVoice(c)}
                      >
                        <Volume2 size={16} />
                        <span>{c.name}</span>
                        {joined > 0 ? <span className="badge green">{joined}</span> : null}
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {textChannels.length === 0 && voiceChannels.length === 0 ? (
                <div className="sidebar-empty">
                  <p>Bu sunucuda henüz kanal yok.</p>
                  {canManageChannels ? (
                    <button type="button" className="btn small primary" onClick={() => onOpenServerSettings('channels')}>
                      Kanal oluştur
                    </button>
                  ) : null}
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="channel-group">
                <div className="channel-group-title">Ana Sayfa</div>
                <button
                  type="button"
                  className={`ch-row${view === 'friends' && friendsTab === 'friends' ? ' active' : ''}`}
                  onClick={() => { onSetFriendsTab('friends'); onHome(); }}
                >
                  <Users size={16} />
                  <span>Arkadaşlar</span>
                  <span className="badge">{friends.length}</span>
                </button>
                <button
                  type="button"
                  className={`ch-row${view === 'friends' && friendsTab === 'incoming' ? ' active' : ''}`}
                  onClick={() => { onSetFriendsTab('incoming'); onHome(); }}
                >
                  <UserMinus size={16} />
                  <span>Gelen istekler</span>
                  {incomingCount > 0 ? <span className="badge red">{incomingCount}</span> : null}
                </button>
              </div>
              <div className="channel-group">
                <div className="channel-group-title">Özel Mesajlar</div>
                {friends.length === 0 ? (
                  <p className="sidebar-hint">Arkadaş eklediğinde burada görünür.</p>
                ) : (
                  friends.map((f) => (
                    <button
                      type="button"
                      key={f.id}
                      className={`ch-row dm-row${view === 'dm' && dmUser?.id === f.id ? ' active' : ''}`}
                      onClick={() => onOpenDM(f)}
                    >
                      <Avatar user={f} size={24} showStatus={false} />
                      <span>{f.username}</span>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        <div className="sidebar-footer">
          {statusOpen ? (
            <div className="status-pick" ref={statusRef} role="menu">
              {STATUSES.map((s) => (
                <button
                  type="button"
                  key={s.value}
                  onClick={() => { setStatusOpen(false); onSetStatus(s.value); }}
                >
                  <span className={`pick-dot ${s.value}`} />
                  <span>
                    {s.label}
                    <small>{s.hint}</small>
                  </span>
                  {user.statusPreference === s.value ? <Check size={14} /> : null}
                </button>
              ))}
            </div>
          ) : null}
          <div className="me-panel" onClick={() => setStatusOpen((v) => !v)} role="button" tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') setStatusOpen((v) => !v); }}>
            <Avatar user={user} size={36} ring="var(--bg-1)" />
            <div className="me-info">
              <div className="me-name">{user.username}</div>
              <div className="me-status">{statusLabel(user.status)}</div>
            </div>
          </div>
          <div className="me-actions">
            <button type="button" className="icon-btn" onClick={onOpenProfile} title="Profilim" aria-label="Profilim">
              <UserIcon size={17} />
            </button>
            {isServerView && canManageServer ? (
              <button type="button" className="icon-btn" onClick={() => onOpenServerSettings('general')} title="Sunucu ayarları" aria-label="Sunucu ayarları">
                <Settings size={17} />
              </button>
            ) : null}
            <button type="button" className="icon-btn danger" onClick={onLogout} title="Çıkış yap" aria-label="Çıkış yap">
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
    </>
  );
}
