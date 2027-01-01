import React, { useEffect } from 'react';
import { X } from 'lucide-react';
import { initials, statusColor } from '../lib/format.js';

function shade(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return '#4f7cff';
  const num = parseInt(m[1], 16);
  const r = Math.max(0, (num >> 16) - 40);
  const g = Math.max(0, ((num >> 8) & 255) - 30);
  const b = Math.min(255, (num & 255) + 45);
  return `rgb(${r}, ${g}, ${b})`;
}

export function Avatar({ user, size = 38, square = false, showStatus = true, online, status, ring }) {
  const color = user?.color || '#6366f1';
  const st = status ?? user?.status ?? 'offline';
  const isOn = online ?? st !== 'offline';
  return (
    <span
      className={`avatar${square ? ' square' : ''}`}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(10, Math.round(size * 0.4)),
        background: `linear-gradient(140deg, ${color}, ${shade(color)})`,
      }}
    >
      {user?.avatar ? <img src={user.avatar} alt={user.username || 'Kullanıcı'} /> : initials(user?.username)}
      {showStatus && (
        <span
          className="status-dot"
          style={{ background: statusColor(isOn ? st : st), '--dot-ring': ring || 'var(--bg-2)' }}
        />
      )}
    </span>
  );
}

export function Modal({ title, subtitle, onClose, children, footer, wide, className = '', label }) {
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape') onClose?.();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
    >
      <div
        className={`modal${wide ? ' wide' : ''}${className ? ` ${className}` : ''}`}
        role="dialog"
        aria-modal="true"
        aria-label={label || title}
      >
        <div className="modal-head">
          <div>
            <h3>{title}</h3>
            {subtitle ? <p>{subtitle}</p> : null}
          </div>
          {onClose ? (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Kapat">
              <X size={18} />
            </button>
          ) : null}
        </div>
        {children}
      </div>
    </div>
  );
}

export function Spinner({ small }) {
  return <span className={`spinner${small ? ' small' : ''}`} role="status" aria-label="Yükleniyor" />;
}
