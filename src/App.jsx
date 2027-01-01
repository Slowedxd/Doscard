import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Menu } from 'lucide-react';
import { api, getToken, setToken } from './lib/api.js';
import { connectSocket } from './lib/socket.js';
import { Spinner } from './components/ui.jsx';
import Auth from './components/Auth.jsx';
import Sidebar from './components/Sidebar.jsx';
import Chat from './components/Chat.jsx';
import Members from './components/Members.jsx';
import Friends from './components/Friends.jsx';
import VoicePanel from './components/VoicePanel.jsx';
import {
  ProfileModal,
  CreateServerModal,
  JoinServerModal,
  InviteModal,
  ServerSettingsModal,
  MemberModal,
} from './components/modals.jsx';

const EMPTY_SOCIAL = { friends: [], incoming: [], outgoing: [], blocked: [] };

function normalizeSocial(d) {
  if (!d) return EMPTY_SOCIAL;
  const s = d.social && typeof d.social === 'object' ? d.social : d;
  if (!s || typeof s !== 'object' || Array.isArray(s)) return EMPTY_SOCIAL;
  return {
    friends: Array.isArray(s.friends) ? s.friends : [],
    incoming: Array.isArray(s.incoming) ? s.incoming : [],
    outgoing: Array.isArray(s.outgoing) ? s.outgoing : [],
    blocked: Array.isArray(s.blocked) ? s.blocked : [],
  };
}

function readInviteFromUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const q = params.get('invite') || params.get('code');
    if (q) return q.trim();
    const m = /^\/invite\/([A-Za-z0-9_-]+)/.exec(window.location.pathname || '');
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

export default function App() {
  const inviteFromUrl = useRef(readInviteFromUrl());

  const [booting, setBooting] = useState(true);
  const [user, setUser] = useState(null);
  const [servers, setServers] = useState([]);
  const [social, setSocial] = useState(EMPTY_SOCIAL);
  const [presence, setPresence] = useState({});
  const [voiceByServer, setVoiceByServer] = useState({});

  const [view, setView] = useState('home'); // 'home' | 'server' | 'dm'
  const [server, setServer] = useState(null);
  const [channelId, setChannelId] = useState(null);
  const [dmUser, setDmUser] = useState(null);
  const [friendsTab, setFriendsTab] = useState('online');

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [membersOpen, setMembersOpen] = useState(false);
  const [voice, setVoice] = useState(null);
  const [modal, setModal] = useState(null);
  const [pendingInvite, setPendingInvite] = useState(inviteFromUrl.current || '');
  const [toasts, setToasts] = useState([]);

  const sockRef = useRef(null);
  const userRef = useRef(null);
  const serverRef = useRef(null);
  const voiceRef = useRef(null);
  const serversRef = useRef([]);
  userRef.current = user;
  serverRef.current = server;
  voiceRef.current = voice;
  serversRef.current = servers;

  /* ----------------------------- bildirimler ----------------------------- */

  const toast = useCallback((message, kind = 'info') => {
    const text = message ? String(message) : '';
    if (!text) return;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev.slice(-3), { id, message: text, kind }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  /* ------------------------------ veri yükleme --------------------------- */

  const refreshMe = useCallback(async () => {
    try {
      const d = await api('/me');
      if (d?.user) setUser(d.user);
      if (Array.isArray(d?.servers)) setServers(d.servers);
      if (d?.social || Array.isArray(d?.friends)) setSocial(normalizeSocial(d));
    } catch {
      /* oturum sonlanmış olabilir; kullanıcı çıkış yapabilir */
    }
  }, []);

  const refreshSocial = useCallback(async () => {
    try {
      const d = await api('/social');
      setSocial(normalizeSocial(d));
    } catch {
      /* yoksay */
    }
  }, []);

  const refreshServers = useCallback(async () => {
    try {
      const d = await api('/servers');
      if (Array.isArray(d?.servers)) setServers(d.servers);
    } catch {
      /* yoksay */
    }
  }, []);

  const applyServerDetail = useCallback((srv, { keepChannel = false } = {}) => {
    if (!srv || srv.id === undefined) return;
    setServer(srv);
    const summary = {
      id: srv.id,
      name: srv.name,
      icon: srv.icon || null,
      color: srv.color,
      description: srv.description || '',
      ownerId: srv.ownerId,
      memberCount: Array.isArray(srv.members) ? srv.members.length : undefined,
    };
    setServers((prev) => {
      const exists = prev.some((s) => s.id === srv.id);
      if (!exists) {
        return [...prev, { ...summary, memberCount: summary.memberCount ?? 1 }];
      }
      return prev.map((s) => (s.id === srv.id ? { ...s, ...summary, memberCount: summary.memberCount ?? s.memberCount } : s));
    });
    const chans = Array.isArray(srv.channels) ? srv.channels : [];
    const firstChannel = chans.find((c) => c.type === 'text') || chans[0] || null;
    if (!keepChannel) {
      setChannelId(firstChannel ? firstChannel.id : null);
    } else {
      setChannelId((prev) => {
        if (prev && chans.some((c) => c.id === prev)) return prev;
        return firstChannel ? firstChannel.id : null;
      });
    }
  }, []);

  const reloadServer = useCallback(
    async (id, opts = {}) => {
      if (!id) return;
      try {
        const d = await api(`/servers/${id}`);
        if (d?.server) applyServerDetail(d.server, opts);
      } catch (err) {
        if (serverRef.current && serverRef.current.id === id) {
          toast(err.message || 'Sunucu yüklenemedi.', 'error');
        }
      }
    },
    [applyServerDetail, toast]
  );

  const applyServerResponse = useCallback(
    (res) => {
      if (!res) return;
      if (Array.isArray(res.servers)) setServers(res.servers);
      if (res.server) applyServerDetail(res.server, { keepChannel: true });
      if (!res.server && res.inviteCode && serverRef.current) {
        setServer((prev) => (prev ? { ...prev, inviteCode: res.inviteCode } : prev));
      }
    },
    [applyServerDetail]
  );

  /* ------------------------------- oturum -------------------------------- */

  const handleAuthed = useCallback(
    async (maybeUser) => {
      try {
        const d = await api('/me');
        setUser(d?.user || maybeUser);
        setServers(Array.isArray(d?.servers) ? d.servers : []);
        setSocial(normalizeSocial(d));
      } catch (err) {
        toast(err?.message || 'Hesap bilgileri yüklenemedi.', 'error');
        if (maybeUser) setUser(maybeUser);
      }
    },
    [toast]
  );

  const logout = useCallback(() => {
    try {
      sockRef.current?.emit('voice:leave');
      sockRef.current?.disconnect();
    } catch {
      /* yoksay */
    }
    sockRef.current = null;
    try {
      setToken('');
    } catch {
      /* yoksay */
    }
    setUser(null);
    setServers([]);
    setSocial(EMPTY_SOCIAL);
    setPresence({});
    setVoiceByServer({});
    setVoice(null);
    setServer(null);
    setChannelId(null);
    setDmUser(null);
    setView('home');
    setModal(null);
    setToasts([]);
  }, []);

  useEffect(() => {
    let alive = true;
    const token = (() => {
      try {
        return getToken();
      } catch {
        return null;
      }
    })();
    if (!token) {
      setBooting(false);
      return undefined;
    }
    api('/me')
      .then((d) => {
        if (!alive) return;
        if (d?.user) setUser(d.user);
        if (Array.isArray(d?.servers)) setServers(d.servers);
        setSocial(normalizeSocial(d));
      })
      .catch(() => {
        try {
          setToken('');
        } catch {
          /* yoksay */
        }
      })
      .finally(() => {
        if (alive) setBooting(false);
      });
    return () => {
      alive = false;
    };
  }, []);

  /* --------------------------- gerçek zamanlı ---------------------------- */

  const applyPresence = useCallback((payload) => {
    if (!payload || typeof payload !== 'object') return;
    if (Array.isArray(payload.users)) {
      setPresence((prev) => {
        const next = { ...prev };
        payload.users.forEach((u) => {
          const uid = u?.userId ?? u?.id;
          if (uid === undefined) return;
          next[uid] = {
            online: u.online !== undefined ? !!u.online : true,
            status: u.status || 'online',
          };
        });
        return next;
      });
      return;
    }
    const singleId = payload.userId ?? payload.id;
    if (singleId !== undefined && (payload.online !== undefined || payload.status !== undefined)) {
      setPresence((prev) => ({
        ...prev,
        [singleId]: {
          online: payload.online !== undefined ? !!payload.online : payload.status !== 'offline',
          status: payload.status || (payload.online ? 'online' : 'offline'),
        },
      }));
      return;
    }
    setPresence((prev) => {
      const next = { ...prev };
      Object.entries(payload).forEach(([k, v]) => {
        if (typeof v === 'string') {
          next[k] = { online: v !== 'offline', status: v };
        } else if (v && typeof v === 'object') {
          next[k] = {
            online: v.online !== undefined ? !!v.online : v.status !== 'offline',
            status: v.status || (v.online ? 'online' : 'offline'),
          };
        }
      });
      return next;
    });
  }, []);

  useEffect(() => {
    if (!user || !getToken()) return undefined;
    let token = null;
    try {
      token = getToken();
    } catch {
      return undefined;
    }
    if (!token) return undefined;
    const s = connectSocket(token);
    sockRef.current = s;

    const onPresenceInit = (p) => applyPresence(p || {});
    const onPresence = (p) => applyPresence(p);
    const onSocial = () => {
      refreshSocial();
    };
    const onServerRefresh = (payload) => {
      const id = typeof payload === 'number' || typeof payload === 'string' ? Number(payload) : payload?.serverId;
      refreshServers();
      if (id && serverRef.current && serverRef.current.id === id) {
        reloadServer(id, { keepChannel: true });
      }
    };
    const onServerRemoved = (payload) => {
      const id =
        typeof payload === 'number' || typeof payload === 'string'
          ? Number(payload)
          : payload?.serverId ?? payload?.id;
      if (!id) return;
      setServers((prev) => prev.filter((x) => x.id !== id));
      if (serverRef.current && serverRef.current.id === id) {
        if (voiceRef.current && voiceRef.current.serverId === id) {
          sockRef.current?.emit('voice:leave');
          setVoice(null);
        }
        setServer(null);
        setChannelId(null);
        setView('home');
        setModal(null);
      }
      const reason = payload && typeof payload === 'object' ? payload.reason || payload.message : '';
      if (reason) toast(reason, 'error');
    };
    const onVoiceState = (payload) => {
      if (!payload || typeof payload !== 'object') return;
      if (payload.serverId !== undefined && payload.channels && typeof payload.channels === 'object') {
        const map = {};
        if (Array.isArray(payload.channels)) {
          payload.channels.forEach((entry) => {
            const cid = entry?.channelId ?? entry?.id;
            if (cid === undefined) return;
            map[cid] = Array.isArray(entry.participants)
              ? entry.participants
              : Array.isArray(entry.users)
                ? entry.users
                : [];
          });
        } else {
          Object.entries(payload.channels).forEach(([cid, list]) => {
            if (Array.isArray(list)) map[cid] = list;
          });
        }
        setVoiceByServer((prev) => ({ ...prev, [payload.serverId]: map }));
        return;
      }
      setVoiceByServer(payload);
    };
    const onVoiceError = (p) => {
      const msg = typeof p === 'string' ? p : p?.message || p?.error || 'Sesli kanala katılınamadı.';
      toast(msg, 'error');
      setVoice(null);
    };

    s.on('presence:init', onPresenceInit);
    s.on('presence', onPresence);
    s.on('social:refresh', onSocial);
    s.on('server:refresh', onServerRefresh);
    s.on('server:removed', onServerRemoved);
    s.on('voice:state', onVoiceState);
    s.on('voice:error', onVoiceError);

    return () => {
      s.off('presence:init', onPresenceInit);
      s.off('presence', onPresence);
      s.off('social:refresh', onSocial);
      s.off('server:refresh', onServerRefresh);
      s.off('server:removed', onServerRemoved);
      s.off('voice:state', onVoiceState);
      s.off('voice:error', onVoiceError);
    };
  }, [user?.id, applyPresence, refreshSocial, refreshServers, reloadServer, toast]);

  /* ---------------------------- davet bağlantısı ------------------------- */

  useEffect(() => {
    if (!user || !pendingInvite || view !== 'home') return undefined;
    let alive = true;
    const code = pendingInvite;
    (async () => {
      try {
        const d = await api(`/invites/${encodeURIComponent(code)}`);
        const info = d?.invite || d || {};
        if (alive && !info.isMember && !info.banned) setModal({ type: 'join' });
      } catch {
        /* geçersiz davet: sessizce yoksay */
      } finally {
        if (alive) setPendingInvite('');
      }
    })();
    return () => {
      alive = false;
    };
  }, [user?.id, pendingInvite, view]);

  /* ------------------------------- eylemler ------------------------------ */

  const leaveVoice = useCallback(() => {
    sockRef.current?.emit('voice:leave');
    setVoice(null);
  }, []);

  const goHome = useCallback(() => {
    if (voiceRef.current) {
      sockRef.current?.emit('voice:leave');
      setVoice(null);
    }
    setView('home');
    setServer(null);
    setChannelId(null);
    setDmUser(null);
    setModal(null);
    setDrawerOpen(false);
    setMembersOpen(false);
  }, []);

  const openServer = useCallback(
    (srv) => {
      if (!srv) return;
      applyServerDetail(srv);
      setView('server');
      setDmUser(null);
      setModal(null);
      setDrawerOpen(false);
      setMembersOpen(false);
    },
    [applyServerDetail]
  );

  const selectServer = useCallback(
    async (arg) => {
      const id = typeof arg === 'object' && arg ? arg.id : arg;
      if (!id) return;
      const summary = serversRef.current.find((s) => s.id === id) || (typeof arg === 'object' ? arg : null);
      if (summary && summary.channels) {
        openServer(summary);
      }
      try {
        const d = await api(`/servers/${id}`);
        if (d?.server) openServer(d.server);
      } catch (err) {
        toast(err?.message || 'Sunucu yüklenemedi.', 'error');
      }
    },
    [openServer, toast]
  );

  const joinVoice = useCallback((ch, srv) => {
    const target = srv || serverRef.current;
    if (!ch || !target || ch.id === undefined) return;
    if (!sockRef.current) {
      toast('Bağlantı hazır değil, lütfen tekrar deneyin.', 'error');
      return;
    }
    if (voiceRef.current && (voiceRef.current.channelId !== ch.id || voiceRef.current.serverId !== target.id)) {
      sockRef.current.emit('voice:leave');
    }
    sockRef.current.emit('voice:join', { serverId: target.id, channelId: ch.id });
    setVoice({
      serverId: target.id,
      channelId: ch.id,
      channelName: ch.name,
      serverName: target.name || '',
    });
    setDrawerOpen(false);
  }, [toast]);

  const selectChannel = useCallback(
    (arg) => {
      const id = typeof arg === 'object' && arg ? arg.id : arg;
      const srv = serverRef.current;
      if (!srv || id === undefined || id === null) return;
      const ch = (srv.channels || []).find((c) => c.id === id) || (typeof arg === 'object' ? arg : null);
      if (!ch) return;
      if (ch.type === 'voice') {
        joinVoice(ch, srv);
        return;
      }
      setChannelId(ch.id);
      setView('server');
      setDrawerOpen(false);
    },
    [joinVoice]
  );

  const openDM = useCallback((target) => {
    const uid = typeof target === 'number' || typeof target === 'string' ? Number(target) : target?.id ?? target?.userId;
    if (!uid || uid === userRef.current?.id) return;
    const base = typeof target === 'object' && target ? { ...target } : { username: 'Kullanıcı', avatar: null };
    delete base.userId;
    base.id = uid;
    setDmUser(base);
    setView('dm');
    setServer(null);
    setChannelId(null);
    setModal(null);
    setDrawerOpen(false);
    setMembersOpen(false);
  }, []);

  const changeStatus = useCallback(
    async (status) => {
      const current = userRef.current;
      if (!current) return;
      setUser((u) => (u ? { ...u, status } : u));
      try {
        const d = await api('/me', {
          method: 'PATCH',
          body: { username: current.username, bio: current.bio || '', status },
        });
        if (d?.user) setUser(d.user);
      } catch (err) {
        toast(err?.message || 'Durum güncellenemedi.', 'error');
        refreshMe();
      }
    },
    [toast, refreshMe]
  );

  const leaveServer = useCallback(async () => {
    const srv = serverRef.current;
    if (!srv) return;
    if (!window.confirm(`"${srv.name}" sunucusundan ayrılmak istediğinize emin misiniz?`)) return;
    try {
      const d = await api(`/servers/${srv.id}/leave`, { method: 'POST' });
      if (Array.isArray(d?.servers)) setServers(d.servers);
      goHome();
      toast('Sunucudan ayrıldınız.', 'ok');
    } catch (err) {
      toast(err?.message || 'Sunucudan ayrılınamadı.', 'error');
    }
  }, [goHome, toast]);

  const deleteServer = useCallback(async () => {
    const srv = serverRef.current;
    if (!srv) return;
    if (srv.ownerId !== userRef.current?.id) {
      toast('Sunucuyu yalnızca sahibi silebilir.', 'error');
      return;
    }
    if (!window.confirm(`"${srv.name}" sunucusu kalıcı olarak silinsin mi? Bu işlem geri alınamaz.`)) return;
    try {
      const d = await api(`/servers/${srv.id}`, { method: 'DELETE' });
      if (Array.isArray(d?.servers)) setServers(d.servers);
      goHome();
      toast('Sunucu silindi.', 'ok');
    } catch (err) {
      toast(err?.message || 'Sunucu silinemedi.', 'error');
    }
  }, [goHome, toast]);

  /* ------------------------------ türetilmiş ----------------------------- */

  const channels = useMemo(() => (server?.channels ? server.channels : []), [server]);
  const activeChannel = useMemo(
    () => channels.find((c) => c.id === channelId) || null,
    [channels, channelId]
  );

  const memberPresence = useMemo(() => {
    const out = { ...presence };
    (server?.members || []).forEach((m) => {
      const key = m.userId;
      const live = out[key];
      out[key] = {
        online: live?.online !== undefined ? live.online : m.online,
        status: live?.status || m.status,
      };
    });
    if (user?.id && out[user.id] === undefined) {
      out[user.id] = { online: user.status !== 'offline', status: user.status || 'online' };
    }
    return out;
  }, [presence, server, user]);

  const voiceParticipants = useMemo(() => {
    if (!voice) return [];
    const st = voiceByServer || {};
    const forServer = st[voice.serverId] || st[String(voice.serverId)] || {};
    const list = forServer[voice.channelId] || forServer[String(voice.channelId)];
    return Array.isArray(list) ? list : [];
  }, [voice, voiceByServer]);

  const modalServer = server;
  const liveMember =
    modal?.type === 'member' && modalServer
      ? (modalServer.members || []).find((m) => m.userId === modal.userId || m.id === modal.userId)
      : null;

  /* -------------------------------- render ------------------------------- */

  if (booting) {
    return (
      <div className="app-loading">
        <Spinner />
        <span>DOSCARD yükleniyor…</span>
      </div>
    );
  }

  if (!user) {
    return <Auth onAuthed={handleAuthed} inviteCode={inviteFromUrl.current || ''} />;
  }

  const renderModal = () => {
    if (!modal) return null;
    if (modal.type === 'profile') {
      return (
        <ProfileModal
          user={user}
          onClose={() => setModal(null)}
          onUser={(u) => u && setUser(u)}
          onToken={(t) => {
            if (!t) return;
            try {
              setToken(t);
            } catch {
              /* yoksay */
            }
            if (sockRef.current) sockRef.current.auth = { token: t };
          }}
          onToast={toast}
        />
      );
    }
    if (modal.type === 'create') {
      return (
        <CreateServerModal
          onClose={() => setModal(null)}
          onToast={toast}
          onCreated={(d) => {
            if (Array.isArray(d?.servers)) setServers(d.servers);
            if (d?.server) openServer(d.server);
            else refreshServers();
          }}
        />
      );
    }
    if (modal.type === 'join') {
      return (
        <JoinServerModal
          initialCode={pendingInvite || inviteFromUrl.current || ''}
          onClose={() => setModal(null)}
          onToast={toast}
          onJoined={(d) => {
            if (Array.isArray(d?.servers)) setServers(d.servers);
            if (d?.server) openServer(d.server);
            else refreshServers();
          }}
        />
      );
    }
    if (modal.type === 'invite' && modalServer) {
      return (
        <InviteModal
          server={modalServer}
          onClose={() => setModal(null)}
          onServer={(res) => {
            if (res?.inviteCode) {
              setServer((prev) => (prev ? { ...prev, inviteCode: res.inviteCode } : prev));
            }
            if (res?.server) applyServerResponse(res);
          }}
          onToast={toast}
        />
      );
    }
    if (modal.type === 'settings' && modalServer) {
      return (
        <ServerSettingsModal
          server={modalServer}
          user={user}
          initialTab={modal.tab || 'general'}
          onClose={() => setModal(null)}
          onServer={applyServerResponse}
          onReload={() => reloadServer(modalServer.id, { keepChannel: true })}
          onDeleted={goHome}
          onToast={toast}
        />
      );
    }
    if (modal.type === 'member' && modalServer && liveMember) {
      return (
        <MemberModal
          server={modalServer}
          member={liveMember}
          user={user}
          onClose={() => setModal(null)}
          onServer={applyServerResponse}
          onRefresh={() => reloadServer(modalServer.id, { keepChannel: true })}
          onOpenDM={openDM}
          onToast={toast}
        />
      );
    }
    return null;
  };

  return (
    <div
      className={`app${drawerOpen ? ' drawer-open' : ''}${membersOpen ? ' members-open' : ''}`}
    >
      <Sidebar
        user={user}
        servers={servers}
        view={view}
        server={server}
        channelId={channelId}
        social={social}
        friendsTab={friendsTab}
        dmUser={dmUser}
        voice={voice}
        voiceByServer={voiceByServer || {}}
        onHome={goHome}
        onSelectServer={selectServer}
        onOpenCreate={() => setModal({ type: 'create' })}
        onOpenJoin={() => setModal({ type: 'join' })}
        onSelectChannel={selectChannel}
        onJoinVoice={joinVoice}
        onOpenInvite={() => setModal({ type: 'invite' })}
        onOpenServerSettings={(tab) => setModal({ type: 'settings', tab: tab || 'general' })}
        onLeaveServer={leaveServer}
        onDeleteServer={deleteServer}
        onOpenProfile={() => setModal({ type: 'profile' })}
        onLogout={logout}
        onSetStatus={changeStatus}
        onOpenDM={openDM}
        onSetFriendsTab={(t) => {
          if (t) setFriendsTab(t);
          if (view !== 'home') goHome();
        }}
      />

      <div
        className="drawer-backdrop"
        onClick={() => {
          setDrawerOpen(false);
          setMembersOpen(false);
        }}
      />

      <div className="main">
        {view === 'home' ? (
          <>
            <div className="friends-mobile-bar">
              <button type="button" className="btn small ghost" onClick={() => setDrawerOpen(true)} aria-label="Menüyü aç">
                <Menu size={18} />
              </button>
              <strong>DOSCARD</strong>
            </div>
            <Friends
              user={user}
              social={social}
              presence={presence}
              tab={friendsTab}
              onTab={(t) => t && setFriendsTab(t)}
              onRefresh={refreshSocial}
              onOpenDM={openDM}
              onToast={toast}
            />
          </>
        ) : null}

        {view === 'dm' && dmUser ? (
          <Chat
            user={user}
            scope="dm"
            scopeId={dmUser.id}
            channel={null}
            dmUser={dmUser}
            server={null}
            socket={sockRef.current}
            onToast={toast}
            onMenu={() => setDrawerOpen(true)}
            onToggleMembers={() => {}}
            onDmResolved={(u) => {
              if (u) setDmUser((prev) => ({ ...(prev || {}), ...u, id: u.id ?? prev?.id }));
            }}
          />
        ) : null}

        {view === 'server' && server ? (
          activeChannel && activeChannel.type === 'text' ? (
            <Chat
              user={user}
              scope="channel"
              scopeId={activeChannel.id}
              channel={activeChannel}
              dmUser={null}
              server={server}
              socket={sockRef.current}
              onToast={toast}
              onMenu={() => setDrawerOpen(true)}
              onToggleMembers={() => setMembersOpen((v) => !v)}
              onDmResolved={() => {}}
            />
          ) : (
            <div className="empty-state">
              <strong>{server.name}</strong>
              <p>Bu sunucuda görüntülenecek bir metin kanalı yok. Bir kanal seçin veya yöneticiden kanal oluşturmasını isteyin.</p>
            </div>
          )
        ) : null}

        {voice ? (
          <VoicePanel
            socket={sockRef.current}
            user={user}
            voice={voice}
            participants={voiceParticipants}
            onLeave={leaveVoice}
            onToast={toast}
          />
        ) : null}
      </div>

      {view === 'server' && server ? (
        <Members
          server={server}
          presence={memberPresence}
          onMemberClick={(m) => {
            const id = typeof m === 'object' && m ? m.userId ?? m.id : m;
            if (id) setModal({ type: 'member', userId: id });
          }}
          onClose={() => setMembersOpen(false)}
        />
      ) : null}

      {renderModal()}

      <div className="toasts" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={`toast ${t.kind}`}>
            {t.message}
          </div>
        ))}
      </div>
    </div>
  );
}
