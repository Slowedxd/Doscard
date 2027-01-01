export function formatTime(ts) {
  if (!ts) return '';
  return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
}

export function formatDay(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  const day = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  if (day.getTime() === new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) return 'Bugün';
  if (day.getTime() === yesterday.getTime()) return 'Dün';
  return d.toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' });
}

export function formatDateTime(ts) {
  if (!ts) return '';
  return `${formatDay(ts)} ${formatTime(ts)}`;
}

export function sameDay(a, b) {
  if (!a || !b) return false;
  const d1 = new Date(a);
  const d2 = new Date(b);
  return d1.getFullYear() === d2.getFullYear() && d1.getMonth() === d2.getMonth() && d1.getDate() === d2.getDate();
}

export function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

export function initials(name) {
  const s = String(name || '?').trim();
  if (!s) return '?';
  const parts = s.split(/\s+/).slice(0, 2);
  return parts.map((p) => p[0]).join('').toUpperCase();
}

export function statusLabel(status) {
  switch (status) {
    case 'online':
      return 'Çevrimiçi';
    case 'idle':
      return 'Boşta';
    case 'dnd':
      return 'Rahatsız Etmeyin';
    default:
      return 'Çevrimdışı';
  }
}

export function statusColor(status) {
  switch (status) {
    case 'online':
      return '#22c55e';
    case 'idle':
      return '#f59e0b';
    case 'dnd':
      return '#ef4444';
    default:
      return '#64748b';
  }
}

const IMAGE_RE = /\.(png|jpe?g|gif|webp|avif|bmp|svg)(\?.*)?$/i;
const URL_RE = /^https?:\/\/\S+$/i;

export function urlLooksLikeImage(url) {
  if (!URL_RE.test(url)) return false;
  try {
    const u = new URL(url);
    return IMAGE_RE.test(u.pathname + u.search);
  } catch {
    return false;
  }
}

/** Metin içindeki bağlantıları ve görselleri parçalara ayırır. */
export function splitMessageContent(content) {
  const text = String(content ?? '');
  const parts = [];
  const re = /(https?:\/\/[^\s<>"']+)/g;
  let last = 0;
  let match;
  while ((match = re.exec(text)) !== null) {
    if (match.index > last) parts.push({ type: 'text', value: text.slice(last, match.index) });
    const url = match[0];
    parts.push(urlLooksLikeImage(url) ? { type: 'image', value: url } : { type: 'link', value: url });
    last = match.index + url.length;
  }
  if (last < text.length) parts.push({ type: 'text', value: text.slice(last) });
  return parts;
}

export function inviteLink(code) {
  return `${window.location.origin}/?davet=${encodeURIComponent(code)}`;
}
