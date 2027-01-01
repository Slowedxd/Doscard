import React, { useMemo, useState } from 'react';
import { X, Crown, Shield } from 'lucide-react';
import { Avatar } from './ui.jsx';

function topRole(member) {
  const roles = Array.isArray(member.roles) ? [...member.roles] : [];
  roles.sort((a, b) => (b.position || 0) - (a.position || 0));
  return roles[0] || null;
}

export default function Members({ server, presence, onMemberClick, onClose }) {
  const [query, setQuery] = useState('');
  const members = server?.members || [];

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = q ? members.filter((m) => m.username.toLowerCase().includes(q)) : members;
    const statusOf = (m) => presence?.[m.userId]?.status ?? m.status ?? 'offline';
    const online = list.filter((m) => statusOf(m) !== 'offline');
    const offline = list.filter((m) => statusOf(m) === 'offline');
    const sort = (arr) =>
      arr.sort((a, b) => {
        if (a.isOwner !== b.isOwner) return a.isOwner ? -1 : 1;
        const ra = topRole(a);
        const rb = topRole(b);
        const diff = (rb?.position || 0) - (ra?.position || 0);
        if (diff !== 0) return diff;
        return a.username.localeCompare(b.username, 'tr');
      });
    return { online: sort(online), offline: sort(offline), statusOf };
  }, [members, presence, query]);

  const row = (m) => {
    const st = groups.statusOf(m);
    const role = topRole(m);
    return (
      <button type="button" className={`member-row${st === 'offline' ? ' offline' : ''}`} key={m.userId} onClick={() => onMemberClick?.(m)}>
        <Avatar user={{ username: m.username, avatar: m.avatar, color: m.color }} size={34} status={st} online={st !== 'offline'} ring="var(--bg-1)" />
        <div className="member-info">
          <div className="member-name" style={role?.color ? { color: role.color } : undefined}>
            <span>{m.username}</span>
            {m.isOwner ? <Crown size={12} aria-label="Sunucu sahibi" /> : null}
          </div>
          <div className="member-sub">
            {(m.roles || []).slice(0, 2).map((r) => (
              <span className="role-chip" key={r.id} style={{ borderColor: `${r.color}55`, color: r.color }}>
                <span className="role-dot" style={{ background: r.color }} />
                {r.name}
              </span>
            ))}
            {m.mutedUntil && m.mutedUntil > Date.now() ? <span className="role-chip muted">Susturuldu</span> : null}
          </div>
        </div>
      </button>
    );
  };

  return (
    <aside className="members" aria-label="Sunucu üyeleri">
      <div className="members-head">
        <strong>Üyeler</strong>
        <span className="badge">{members.length}</span>
        <button type="button" className="icon-btn members-close" onClick={onClose} aria-label="Üye listesini kapat">
          <X size={16} />
        </button>
      </div>
      <div className="members-search">
        <input
          type="search"
          className="input"
          placeholder="Üye ara"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          aria-label="Üye ara"
        />
      </div>
      <div className="members-scroll">
        {groups.online.length > 0 ? (
          <>
            <div className="member-group-title">Çevrimiçi — {groups.online.length}</div>
            {groups.online.map(row)}
          </>
        ) : null}
        {groups.offline.length > 0 ? (
          <>
            <div className="member-group-title">Çevrimdışı — {groups.offline.length}</div>
            {groups.offline.map(row)}
          </>
        ) : null}
        {members.length === 0 ? <p className="sidebar-hint">Bu sunucuda üye bulunamadı.</p> : null}
        {members.length > 0 && groups.online.length + groups.offline.length === 0 ? (
          <p className="sidebar-hint"><Shield size={14} /> Aramanızla eşleşen üye yok.</p>
        ) : null}
      </div>
    </aside>
  );
}
