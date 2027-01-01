import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Hash,
  Volume2,
  Pin,
  Users,
  Menu,
  Smile,
  Film,
  Paperclip,
  Send,
  Reply,
  Pencil,
  Trash2,
  SmilePlus,
  X,
  Download,
  FileText,
  CornerUpRight,
  ChevronUp,
} from 'lucide-react';
import { api, uploadFiles } from '../lib/api.js';
import {
  formatTime,
  formatDay,
  formatBytes,
  sameDay,
  splitMessageContent,
  statusLabel,
} from '../lib/format.js';
import { EMOJIS, QUICK_REACTIONS } from '../lib/emoji.js';
import { Avatar } from './ui.jsx';

const P = { MANAGE_MESSAGES: 1 << 5, SEND_MESSAGES: 1 << 8, ATTACH_FILES: 1 << 9, PIN_MESSAGES: 1 << 12 };

export default function Chat({
  user,
  scope,
  scopeId,
  channel,
  dmUser,
  server,
  socket,
  onToast,
  onMenu,
  onToggleMembers,
  onDmResolved,
}) {
  const [messages, setMessages] = useState([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [text, setText] = useState('');
  const [uploads, setUploads] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [sending, setSending] = useState(false);
  const [replyTo, setReplyTo] = useState(null);
  const [editingId, setEditingId] = useState(null);
  const [editText, setEditText] = useState('');
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [gifOpen, setGifOpen] = useState(false);
  const [gifUrl, setGifUrl] = useState('');
  const [pinsOpen, setPinsOpen] = useState(false);
  const [pins, setPins] = useState([]);
  const [typing, setTyping] = useState({});
  const [dmId, setDmId] = useState(null);
  const [highlightId, setHighlightId] = useState(null);

  const listRef = useRef(null);
  const stickRef = useRef(true);
  const inputRef = useRef(null);
  const fileRef = useRef(null);
  const lastTypingRef = useRef(0);

  const effScopeId = scope === 'dm' ? dmId : scopeId;

  // İzinler
  const perms = server?.permissions || 0;
  const isOwner = server ? server.ownerId === user.id : false;
  const isChannel = scope === 'channel';
  const canSend = !isChannel || isOwner || (perms & P.SEND_MESSAGES) !== 0;
  const canAttach = !isChannel || isOwner || (perms & P.ATTACH_FILES) !== 0;
  const canPin = isChannel && (isOwner || (perms & P.PIN_MESSAGES) !== 0);
  const canManage = isChannel && (isOwner || (perms & P.MANAGE_MESSAGES) !== 0);
  const mutedUntil = useMemo(() => {
    if (!isChannel || !server) return 0;
    const me = server.members?.find((m) => m.userId === user.id);
    return me?.mutedUntil && me.mutedUntil > Date.now() ? me.mutedUntil : 0;
  }, [isChannel, server, user.id]);
  const isMuted = mutedUntil > 0;

  const title = isChannel ? channel?.name || '' : dmUser?.username || '';
  const subtitle = isChannel ? channel?.topic || '' : dmUser ? statusLabel(dmUser.status) : '';

  // Mesajları yükle
  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError('');
    setMessages([]);
    setHasMore(false);
    setPins([]);
    setPinsOpen(false);
    setReplyTo(null);
    setEditingId(null);
    setUploads([]);
    setText('');
    setTyping({});
    setDmId(null);
    stickRef.current = true;

    const path =
      scope === 'channel'
        ? `/channels/${scopeId}/messages?limit=50`
        : `/dms/${dmUser?.id}/messages?limit=50`;

    if (scope === 'dm' && !dmUser?.id) {
      setLoading(false);
      return undefined;
    }

    api(path)
      .then((data) => {
        if (!alive) return;
        if (scope === 'dm') {
          setDmId(data.dmId);
          onDmResolved?.(data.dmId, data.user || dmUser);
        }
        setMessages(data.messages || []);
        setHasMore(!!data.hasMore);
      })
      .catch((err) => {
        if (alive) setError(err?.message || 'Mesajlar yüklenemedi.');
      })
      .finally(() => {
        if (alive) setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, [scope, scopeId, dmUser?.id]);

  // Socket abonelikleri
  useEffect(() => {
    if (!socket || !effScopeId) return undefined;
    const same = (s, id) => s === scope && Number(id) === Number(effScopeId);

    const onNew = (m) => {
      if (!m || !same(m.scope, m.scopeId)) return;
      setMessages((list) => {
        if (list.some((x) => x.id === m.id)) return list.map((x) => (x.id === m.id ? m : x));
        return [...list, m];
      });
    };
    const onUpdate = (m) => {
      if (!m || !same(m.scope, m.scopeId)) return;
      setMessages((list) => list.map((x) => (x.id === m.id ? m : x)));
    };
    const onDelete = (p) => {
      if (!p || !same(p.scope, p.scopeId)) return;
      setMessages((list) => list.filter((x) => x.id !== p.id));
      setPins((list) => list.filter((x) => x.id !== p.id));
    };
    const onReaction = (p) => {
      if (!p) return;
      setMessages((list) => list.map((x) => (x.id === p.messageId ? { ...x, reactions: p.reactions || [] } : x)));
    };
    const onPin = (p) => {
      if (!p) return;
      setMessages((list) => list.map((x) => (x.id === p.id ? { ...x, pinned: !!p.pinned } : x)));
      setPins((list) => {
        if (p.pinned) {
          if (list.some((x) => x.id === p.id)) return list;
          const target = messagesRef.current.find((x) => x.id === p.id);
          return target ? [{ ...target, pinned: true }, ...list] : list;
        }
        return list.filter((x) => x.id !== p.id);
      });
    };
    const onTyping = (p) => {
      if (!p || !same(p.scope, p.scopeId)) return;
      if (p.userId === user.id) return;
      setTyping((t) => ({ ...t, [p.userId]: { username: p.username, at: Date.now() } }));
    };

    socket.on('message:new', onNew);
    socket.on('message:update', onUpdate);
    socket.on('message:delete', onDelete);
    socket.on('reaction:update', onReaction);
    socket.on('message:pin', onPin);
    socket.on('typing', onTyping);
    return () => {
      socket.off('message:new', onNew);
      socket.off('message:update', onUpdate);
      socket.off('message:delete', onDelete);
      socket.off('reaction:update', onReaction);
      socket.off('message:pin', onPin);
      socket.off('typing', onTyping);
    };
  }, [socket, scope, effScopeId, user.id]);

  // Mesaj listesinin güncel kopyası (pin olayları için)
  const messagesRef = useRef(messages);
  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  // Yazıyor göstergelerini temizle
  useEffect(() => {
    const t = setInterval(() => {
      setTyping((cur) => {
        const now = Date.now();
        const next = {};
        let changed = false;
        for (const [k, v] of Object.entries(cur)) {
          if (now - v.at < 3200) next[k] = v;
          else changed = true;
        }
        return changed ? next : cur;
      });
    }, 1000);
    return () => clearInterval(t);
  }, []);

  // Otomatik en alta kaydır
  useEffect(() => {
    if (loading && !messages.length) return;
    const el = listRef.current;
    if (!el) return;
    if (stickRef.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [messages, loading]);

  // İlk yüklemede en alta in
  useEffect(() => {
    stickRef.current = true;
  }, [scope, scopeId, dmUser?.id]);

  const loadOlder = useCallback(async () => {
    if (loadingMore || !hasMore || !messages.length) return;
    setLoadingMore(true);
    const first = messages[0];
    const el = listRef.current;
    const prevHeight = el ? el.scrollHeight : 0;
    try {
      const base =
        scope === 'channel' ? `/channels/${scopeId}/messages` : `/dms/${dmUser.id}/messages`;
      const data = await api(`${base}?before=${first.id}&limit=40`);
      setMessages((list) => {
        const seen = new Set(list.map((m) => m.id));
        const older = (data.messages || []).filter((m) => !seen.has(m.id));
        return [...older, ...list];
      });
      setHasMore(!!data.hasMore);
      requestAnimationFrame(() => {
        const el2 = listRef.current;
        if (el2) el2.scrollTop = el2.scrollHeight - prevHeight;
      });
    } catch (err) {
      onToast?.(err?.message || 'Eski mesajlar yüklenemedi.', 'error');
    } finally {
      setLoadingMore(false);
    }
  }, [loadingMore, hasMore, messages, scope, scopeId, dmUser?.id, onToast]);

  function onScroll() {
    const el = listRef.current;
    if (!el) return;
    stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 90;
    if (el.scrollTop < 60) loadOlder();
  }

  // Pin paneli
  async function togglePins() {
    const next = !pinsOpen;
    setPinsOpen(next);
    if (next && isChannel && channel?.id) {
      try {
        const data = await api(`/channels/${channel.id}/pins`);
        setPins(data.messages || []);
      } catch (err) {
        onToast?.(err?.message || 'Sabitlenen mesajlar yüklenemedi.', 'error');
      }
    }
  }

  function jumpTo(id) {
    const el = listRef.current?.querySelector(`[data-mid="${id}"]`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      setHighlightId(id);
      setTimeout(() => setHighlightId((cur) => (cur === id ? null : cur)), 1600);
    }
  }

  // Gönderim
  async function send(e) {
    e?.preventDefault();
    const content = text.trim();
    const ready = uploads.filter((u) => u.url);
    if (!content && ready.length === 0) return;
    if (sending || !canSend || isMuted) return;
    if (!effScopeId) {
      onToast?.('Sohbet henüz hazır değil, bir saniye sonra tekrar deneyin.', 'error');
      return;
    }
    setSending(true);
    try {
      const data = await api('/messages', {
        method: 'POST',
        body: {
          scope,
          scopeId: effScopeId,
          content,
          replyToId: replyTo ? replyTo.id : undefined,
          attachments: ready.map(({ url, filename, mime, size, kind }) => ({ url, filename, mime, size, kind })),
        },
      });
      setMessages((list) => (list.some((x) => x.id === data.message.id) ? list : [...list, data.message]));
      setText('');
      setUploads([]);
      setReplyTo(null);
      setEmojiOpen(false);
      setGifOpen(false);
      stickRef.current = true;
      if (inputRef.current) {
        inputRef.current.style.height = 'auto';
        inputRef.current.focus();
      }
    } catch (err) {
      onToast?.(err?.message || 'Mesaj gönderilemedi.', 'error');
    } finally {
      setSending(false);
    }
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []).slice(0, 5);
    if (!files.length) return;
    if (!canAttach) {
      onToast?.('Bu kanala dosya ekleme yetkiniz yok.', 'error');
      return;
    }
    setUploading(true);
    try {
      const data = await uploadFiles(files);
      setUploads((u) => [...u, ...(data.files || [])]);
    } catch (err) {
      onToast?.(err?.message || 'Dosya yüklenemedi.', 'error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }

  async function toggleReaction(messageId, emoji) {
    try {
      const data = await api(`/messages/${messageId}/reactions`, { method: 'POST', body: { emoji } });
      if (data?.reactions) {
        setMessages((list) => list.map((x) => (x.id === messageId ? { ...x, reactions: data.reactions } : x)));
      }
    } catch (err) {
      onToast?.(err?.message || 'Tepki eklenemedi.', 'error');
    }
  }

  async function removeMessage(id) {
    try {
      await api(`/messages/${id}`, { method: 'DELETE' });
      setMessages((list) => list.filter((x) => x.id !== id));
    } catch (err) {
      onToast?.(err?.message || 'Mesaj silinemedi.', 'error');
    }
  }

  async function togglePin(id) {
    try {
      await api(`/messages/${id}/pin`, { method: 'POST' });
    } catch (err) {
      onToast?.(err?.message || 'Sabitleme değiştirilemedi.', 'error');
    }
  }

  function startEdit(m) {
    setEditingId(m.id);
    setEditText(m.content || '');
  }

  async function saveEdit(id) {
    const content = editText.trim();
    if (!content) {
      onToast?.('Mesaj boş olamaz.', 'error');
      return;
    }
    try {
      const data = await api(`/messages/${id}`, { method: 'PATCH', body: { content } });
      if (data?.message) {
        setMessages((list) => list.map((x) => (x.id === id ? data.message : x)));
      }
      setEditingId(null);
      setEditText('');
    } catch (err) {
      onToast?.(err?.message || 'Mesaj düzenlenemedi.', 'error');
    }
  }

  function insertEmoji(emoji) {
    const el = inputRef.current;
    if (el && typeof el.selectionStart === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = text.slice(0, start) + emoji + text.slice(end);
      setText(next);
      requestAnimationFrame(() => {
        el.focus();
        el.setSelectionRange(start + emoji.length, start + emoji.length);
        autoGrow();
      });
    } else {
      setText((t) => t + emoji);
    }
  }

  function autoGrow() {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
  }

  function onInputChange(e) {
    setText(e.target.value);
    autoGrow();
    const now = Date.now();
    if (socket && effScopeId && e.target.value.trim() && now - lastTypingRef.current > 2200) {
      lastTypingRef.current = now;
      socket.emit('typing', { scope, scopeId: effScopeId });
    }
  }

  function onKeyDown(e) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
    }
  }

  function addGif() {
    const url = gifUrl.trim();
    if (!url) return;
    if (!/^https?:\/\/\S+$/i.test(url)) {
      onToast?.('Geçerli bir GIF bağlantısı yazın (http(s)://...).', 'error');
      return;
    }
    setText((t) => (t.trim() ? `${t.trim()} ${url}` : url));
    setGifUrl('');
    setGifOpen(false);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      autoGrow();
    });
  }

  const typingList = Object.values(typing).filter((t) => Date.now() - t.at < 3500);
  const typingText =
    typingList.length === 0
      ? ''
      : `${typingList.slice(0, 3).map((t) => t.username).join(', ')}${
          typingList.length > 3 ? ` ve ${typingList.length - 3} kişi` : ''
        } yazıyor…`;

  const pinnedIds = useMemo(() => new Set(pins.map((p) => p.id)), [pins]);

  return (
    <div className="chat">
      <div className="chat-header">
        <button type="button" className="icon-btn menu-btn" onClick={onMenu} aria-label="Kanalları aç">
          <Menu size={20} />
        </button>
        <div className="chat-title">
          {isChannel ? channel?.type === 'voice' ? <Volume2 size={19} /> : <Hash size={19} /> : null}
          {!isChannel && dmUser ? (
            <Avatar user={dmUser} size={28} showStatus status={dmUser.status} />
          ) : null}
          <span>{isChannel ? title : `@${title}`}</span>
        </div>
        {isChannel && subtitle ? <div className="chat-topic">{subtitle}</div> : null}
        {!isChannel && dmUser ? (
          <div className="chat-topic" style={{ borderLeft: 'none', paddingLeft: 4 }}>
            {statusLabel(dmUser.status)}
          </div>
        ) : null}
        <div className="chat-header-actions">
          {canPin ? (
            <button
              type="button"
              className={`icon-btn${pinsOpen ? ' active' : ''}`}
              onClick={togglePins}
              aria-label="Sabitlenen mesajlar"
              title="Sabitlenen mesajlar"
              style={pinsOpen ? { background: 'var(--accent-soft)', color: '#fff' } : undefined}
            >
              <Pin size={18} />
            </button>
          ) : null}
          {isChannel && onToggleMembers ? (
            <button type="button" className="icon-btn" onClick={onToggleMembers} aria-label="Üyeleri göster" title="Üyeler">
              <Users size={19} />
            </button>
          ) : null}
        </div>
      </div>

      {pinsOpen ? (
        <div className="pinned-panel">
          <div className="pinned-panel-head">
            <span>📌 Sabitlenen mesajlar ({pins.length})</span>
            <button type="button" className="icon-btn" onClick={() => setPinsOpen(false)} aria-label="Paneli kapat">
              <X size={15} />
            </button>
          </div>
          {pins.length === 0 ? (
            <div className="hint">Bu kanalda henüz sabitlenen mesaj yok.</div>
          ) : (
            pins.map((p) => (
              <div key={p.id} className="pinned-item" onClick={() => jumpTo(p.id)}>
                <b>{p.author?.username}</b>: {p.content || '📎 Ek dosya'}
              </div>
            ))
          )}
        </div>
      ) : null}

      <div className="chat-body">
        <div className="messages" ref={listRef} onScroll={onScroll}>
          {loading ? (
            <div className="empty-state">
              <span className="spinner" />
              <span>Mesajlar yükleniyor…</span>
            </div>
          ) : error ? (
            <div className="empty-state">
              <strong>Mesajlar açılamadı</strong>
              <span>{error}</span>
            </div>
          ) : messages.length === 0 ? (
            <div className="empty-state" style={{ margin: 'auto' }}>
              <strong>{isChannel ? `#${title} kanalına hoş geldin!` : `${title} ile sohbetin başlangıcı`}</strong>
              <span>İlk mesajı sen yazarak sohbeti başlat.</span>
            </div>
          ) : (
            <>
              {hasMore ? (
                <div style={{ textAlign: 'center', paddingBottom: 8 }}>
                  <button type="button" className="btn ghost small" onClick={loadOlder} disabled={loadingMore}>
                    {loadingMore ? 'Yükleniyor…' : <><ChevronUp size={15} /> Daha eski mesajları yükle</>}
                  </button>
                </div>
              ) : null}
              {messages.map((m, i) => {
                const prev = messages[i - 1];
                const showDay = !prev || !sameDay(prev.createdAt, m.createdAt);
                const grouped =
                  !!prev &&
                  !showDay &&
                  prev.authorId === m.authorId &&
                  m.createdAt - prev.createdAt < 7 * 60 * 1000 &&
                  !m.replyTo &&
                  !prev.replyTo;
                return (
                  <React.Fragment key={m.id}>
                    {showDay ? <div className="day-sep">{formatDay(m.createdAt)}</div> : null}
                    <MessageItem
                      message={m}
                      grouped={grouped}
                      user={user}
                      canManage={canManage}
                      canPin={canPin}
                      isPinnedShown={pinnedIds.has(m.id)}
                      highlight={highlightId === m.id}
                      editing={editingId === m.id}
                      editText={editText}
                      setEditText={setEditText}
                      onStartEdit={() => startEdit(m)}
                      onCancelEdit={() => setEditingId(null)}
                      onSaveEdit={() => saveEdit(m.id)}
                      onReply={() => {
                        setReplyTo(m);
                        inputRef.current?.focus();
                      }}
                      onDelete={() => removeMessage(m.id)}
                      onPin={() => togglePin(m.id)}
                      onReact={(emoji) => toggleReaction(m.id, emoji)}
                      onJumpReply={(id) => jumpTo(id)}
                      onToast={onToast}
                    />
                  </React.Fragment>
                );
              })}
            </>
          )}
          <div className="messages-end" />
        </div>

        <div className={`typing-line${typingText ? ' show' : ''}`} aria-live="polite">
          {typingText ? (
            <>
              <span className="typing-dots">
                <i />
                <i />
                <i />
              </span>
              {typingText}
            </>
          ) : null}
        </div>
      </div>

      <div className="composer">
        {!canSend ? (
          <div className="composer-disabled">Bu kanala mesaj gönderme yetkiniz yok.</div>
        ) : isMuted ? (
          <div className="composer-disabled">
            Bu sunucuda susturulmuşsunuz. {formatTime(mutedUntil)} itibarıyla yeniden yazabilirsiniz.
          </div>
        ) : (
          <form onSubmit={send}>
            {replyTo ? (
              <div className="reply-bar">
                <span className="txt">
                  <b>{replyTo.author?.username}</b> kullanıcısına yanıt veriliyor: {replyTo.content?.slice(0, 80) || '📎 Ek dosya'}
                </span>
                <button type="button" className="icon-btn" onClick={() => setReplyTo(null)} aria-label="Yanıtı iptal et">
                  <X size={15} />
                </button>
              </div>
            ) : null}
            <div className="composer-box">
              <button
                type="button"
                className="icon-btn"
                aria-label="Dosya ekle"
                title={canAttach ? 'Dosya, fotoğraf veya video ekle' : 'Dosya ekleme yetkiniz yok'}
                onClick={() => fileRef.current?.click()}
                disabled={!canAttach || uploading}
              >
                <Paperclip size={19} />
              </button>
              <input
                ref={fileRef}
                type="file"
                multiple
                hidden
                onChange={(e) => handleFiles(e.target.files)}
                accept="image/*,video/*,audio/*,.pdf,.zip,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.gif"
              />
              <textarea
                ref={inputRef}
                className="composer-input"
                rows={1}
                placeholder={isChannel ? `#${title} kanalına mesaj yaz…` : `${title} kullanıcısına mesaj yaz…`}
                value={text}
                onChange={onInputChange}
                onKeyDown={onKeyDown}
                maxLength={4000}
                aria-label="Mesaj yaz"
              />
              <button
                type="button"
                className="icon-btn"
                aria-label="Emoji seç"
                title="Emoji"
                onClick={() => {
                  setEmojiOpen((v) => !v);
                  setGifOpen(false);
                }}
              >
                <Smile size={19} />
              </button>
              <button
                type="button"
                className="icon-btn"
                aria-label="GIF ekle"
                title="GIF"
                onClick={() => {
                  setGifOpen((v) => !v);
                  setEmojiOpen(false);
                }}
              >
                <Film size={19} />
              </button>
              <button type="submit" className="composer-send" disabled={sending || (!text.trim() && uploads.length === 0)} aria-label="Gönder">
                {sending ? <span className="spinner small" /> : <Send size={18} />}
              </button>

              {emojiOpen ? (
                <div className="popover emoji-pop">
                  <div className="emoji-grid">
                    {EMOJIS.map((item) => (
                      <button
                        key={item.e}
                        type="button"
                        className="emoji-btn"
                        title={item.name}
                        onClick={() => insertEmoji(item.e)}
                      >
                        {item.e}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {gifOpen ? (
                <div className="popover gif-pop">
                  <h4>GIF veya animasyonlu görsel ekle</h4>
                  <div className="gif-row">
                    <input
                      className="input"
                      placeholder="https://ornek.com/animasyon.gif"
                      value={gifUrl}
                      onChange={(e) => setGifUrl(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          addGif();
                        }
                      }}
                    />
                    <button type="button" className="btn primary small" onClick={addGif}>
                      Ekle
                    </button>
                  </div>
                  <p className="gif-hint">
                    Bir GIF bağlantısını yapıştırın; mesajda doğrudan oynatılır. Ayrıca <b>📎</b> düğmesiyle kendi
                    <b> .gif</b> dosyanı veya videonu da yükleyebilirsin.
                  </p>
                </div>
              ) : null}
            </div>

            {uploads.length > 0 || uploading ? (
              <div className="upload-list">
                {uploads.map((u, idx) => (
                  <div className="upload-chip" key={`${u.url}-${idx}`}>
                    {u.kind === 'image' ? (
                      <img src={u.url} alt={u.filename} style={{ width: 28, height: 28, borderRadius: 6, objectFit: 'cover' }} />
                    ) : (
                      <FileText size={16} />
                    )}
                    <span title={u.filename}>{u.filename}</span>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ width: 22, height: 22 }}
                      aria-label="Eki kaldır"
                      onClick={() => setUploads((list) => list.filter((_, i) => i !== idx))}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
                {uploading ? (
                  <div className="upload-chip">
                    <span className="spinner small" />
                    <span>Yükleniyor…</span>
                  </div>
                ) : null}
              </div>
            ) : null}
          </form>
        )}
      </div>
    </div>
  );
}

function MessageItem({
  message,
  grouped,
  user,
  canManage,
  canPin,
  editing,
  editText,
  setEditText,
  highlight,
  onStartEdit,
  onCancelEdit,
  onSaveEdit,
  onReply,
  onDelete,
  onPin,
  onReact,
  onJumpReply,
  onToast,
}) {
  const [reactOpen, setReactOpen] = useState(false);
  const own = message.authorId === user.id;
  const isPinned = !!message.pinned;

  return (
    <div
      className={`msg${grouped ? ' grouped' : ''}`}
      data-mid={message.id}
      style={highlight ? { background: 'rgba(124, 92, 255, 0.14)' } : undefined}
    >
      {!grouped ? (
        <div className="msg-avatar-col">
          <Avatar user={message.author} size={40} showStatus={false} />
        </div>
      ) : (
        <div className="msg-avatar-col">
          <span className="msg-time-inline">{formatTime(message.createdAt)}</span>
        </div>
      )}

      <div className="msg-body">
        {message.replyTo ? (
          <div
            className="reply-quote"
            role="button"
            tabIndex={0}
            onClick={() => onJumpReply(message.replyTo.id)}
            onKeyDown={(e) => e.key === 'Enter' && onJumpReply(message.replyTo.id)}
            title="Yanıtlanan mesaja git"
          >
            <CornerUpRight size={13} />
            <b>@{message.replyTo.authorUsername}</b>
            <span>{message.replyTo.snippet || '…'}</span>
          </div>
        ) : null}

        {!grouped ? (
          <div className="msg-head">
            <span className="msg-author" style={{ '--author-color': message.author?.color || '#fff' }}>
              {message.author?.username || 'Bilinmeyen'}
            </span>
            <span className="msg-time">{formatTime(message.createdAt)}</span>
          </div>
        ) : null}

        {editing ? (
          <div className="msg-edit-box">
            <textarea
              value={editText}
              onChange={(e) => setEditText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  onSaveEdit();
                }
                if (e.key === 'Escape') onCancelEdit();
              }}
              autoFocus
            />
            <div className="msg-edit-actions">
              <button type="button" className="btn primary small" onClick={onSaveEdit}>
                Kaydet
              </button>
              <button type="button" className="btn ghost small" onClick={onCancelEdit}>
                İptal
              </button>
              <span className="hint">Enter ile kaydet · Esc ile iptal</span>
            </div>
          </div>
        ) : (
          <>
            {message.content ? (
              <div className="msg-text">
                {splitMessageContent(message.content).map((part, i) => {
                  if (part.type === 'image') {
                    return (
                      <a key={i} href={part.value} target="_blank" rel="noreferrer noopener">
                        <img className="inline-gif" src={part.value} alt="GIF" loading="lazy" />
                      </a>
                    );
                  }
                  if (part.type === 'link') {
                    return (
                      <a key={i} href={part.value} target="_blank" rel="noreferrer noopener">
                        {part.value}
                      </a>
                    );
                  }
                  return <React.Fragment key={i}>{part.value}</React.Fragment>;
                })}
              </div>
            ) : null}
            {message.editedAt ? <span className="msg-edited" title={`Düzenlendi: ${formatTime(message.editedAt)}`}> (düzenlendi)</span> : null}
            {isPinned ? <span className="msg-edited" title="Sabitlenmiş mesaj"> · 📌 sabit</span> : null}
          </>
        )}

        {message.attachments?.length ? (
          <div className="attachments">
            {message.attachments.map((a) => {
              const isImg = a.kind === 'image' || (a.mime || '').startsWith('image/');
              const isVid = a.kind === 'video' || (a.mime || '').startsWith('video/');
              if (isImg) {
                return (
                  <a className="attachment-media" key={a.id} href={a.url} target="_blank" rel="noreferrer noopener" download={a.filename}>
                    <img src={a.url} alt={a.filename} loading="lazy" />
                  </a>
                );
              }
              if (isVid) {
                return (
                  <span className="attachment-media" key={a.id}>
                    <video controls preload="metadata" src={a.url} />
                  </span>
                );
              }
              return (
                <a className="attachment-file" key={a.id} href={a.url} target="_blank" rel="noreferrer noopener" download={a.filename}>
                  <FileText size={22} />
                  <span className="file-meta">
                    <span className="file-name">{a.filename}</span>
                    <span className="file-size">{formatBytes(a.size)}</span>
                  </span>
                  <Download size={16} />
                </a>
              );
            })}
          </div>
        ) : null}

        {message.reactions?.length ? (
          <div className="reactions">
            {message.reactions.map((r) => {
              const mine = r.userIds.includes(user.id);
              const count = r.userIds.length;
              return (
                <button
                  key={r.emoji}
                  type="button"
                  className={`reaction${mine ? ' mine' : ''}`}
                  onClick={() => onReact(r.emoji)}
                  title={`${count} kişi ${r.emoji} tepkisi verdi`}
                >
                  <span>{r.emoji}</span>
                  <span className="count">{count}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </div>

      {!editing ? (
        <div className="msg-toolbar">
          <div style={{ position: 'relative' }}>
            <button
              type="button"
              className="icon-btn"
              aria-label="Tepki ekle"
              title="Tepki ekle"
              onClick={() => setReactOpen((v) => !v)}
            >
              <SmilePlus size={16} />
            </button>
            {reactOpen ? (
              <div className="popover" style={{ bottom: 'calc(100% + 6px)', left: 0, padding: 8 }}>
                <div className="emoji-quick" style={{ paddingBottom: 6, marginBottom: 6 }}>
                  {QUICK_REACTIONS.map((e) => (
                    <button
                      key={e}
                      type="button"
                      className="emoji-btn"
                      onClick={() => {
                        setReactOpen(false);
                        onReact(e);
                      }}
                    >
                      {e}
                    </button>
                  ))}
                </div>
                <div className="emoji-grid" style={{ maxHeight: 150 }}>
                  {EMOJIS.map((item) => (
                    <button
                      key={item.e}
                      type="button"
                      className="emoji-btn"
                      title={item.name}
                      onClick={() => {
                        setReactOpen(false);
                        onReact(item.e);
                      }}
                    >
                      {item.e}
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <button type="button" className="icon-btn" aria-label="Yanıtla" title="Yanıtla" onClick={onReply}>
            <Reply size={16} />
          </button>
          {canPin ? (
            <button
              type="button"
              className="icon-btn"
              aria-label={isPinned ? 'Sabitlemeyi kaldır' : 'Mesajı sabitle'}
              title={isPinned ? 'Sabitlemeyi kaldır' : 'Mesajı sabitle'}
              onClick={onPin}
            >
              <Pin size={16} />
            </button>
          ) : null}
          {own ? (
            <button type="button" className="icon-btn" aria-label="Düzenle" title="Düzenle" onClick={onStartEdit}>
              <Pencil size={16} />
            </button>
          ) : null}
          {own || canManage ? (
            <button
              type="button"
              className="icon-btn danger"
              aria-label="Sil"
              title="Sil"
              onClick={() => {
                onDelete();
              }}
            >
              <Trash2 size={16} />
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
