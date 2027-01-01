const TOKEN_KEY = 'doscard_token';

export function getToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function setToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch {
    /* depolama kapalı olabilir */
  }
}

export class ApiError extends Error {
  constructor(message, status, data) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

export async function api(path, options = {}) {
  const { method = 'GET', body, form, signal } = options;
  const headers = {};
  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  let payload;
  if (form) {
    payload = form;
  } else if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }

  let res;
  try {
    res = await fetch(`/api${path}`, { method, headers, body: payload, signal });
  } catch (err) {
    if (err?.name === 'AbortError') throw err;
    throw new ApiError('Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edin.', 0, null);
  }

  const ct = res.headers.get('content-type') || '';
  let data = null;
  if (ct.includes('application/json')) {
    data = await res.json().catch(() => null);
  } else {
    const text = await res.text().catch(() => '');
    data = text ? { message: text } : null;
  }

  if (!res.ok) {
    const message = data?.error || data?.message || `İstek başarısız oldu (${res.status})`;
    throw new ApiError(message, res.status, data);
  }
  return data;
}

export function uploadFiles(files) {
  const form = new FormData();
  for (const file of files) form.append('files', file);
  return api('/upload', { method: 'POST', form });
}

export function uploadAvatar(file) {
  const form = new FormData();
  form.append('avatar', file);
  return api('/me/avatar', { method: 'POST', form });
}

export function uploadServerIcon(serverId, file) {
  const form = new FormData();
  form.append('icon', file);
  return api(`/servers/${serverId}/icon`, { method: 'POST', form });
}
