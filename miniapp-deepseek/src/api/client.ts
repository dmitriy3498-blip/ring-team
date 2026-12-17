const BASE = '/api/miniapp';

function getInitData(): string {
  if (typeof window !== 'undefined' && window.Telegram?.WebApp?.initData) {
    return window.Telegram.WebApp.initData;
  }
  return '';
}

const APP_TOKEN_KEY = 'ring_app_token';

/**
 * Токен привязанного приложения (APK/EXE). Приходит один раз в ссылке
 * `?token=...` при первом открытии и дальше живёт в localStorage.
 */
export function getAppToken(): string {
  if (typeof window === 'undefined') return '';
  try {
    const url = new URL(window.location.href);
    const fromQuery = (url.searchParams.get('token') || '').trim();
    if (fromQuery) {
      localStorage.setItem(APP_TOKEN_KEY, fromQuery);
      url.searchParams.delete('token');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      return fromQuery;
    }
    return (localStorage.getItem(APP_TOKEN_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function clearAppToken(): void {
  try {
    localStorage.removeItem(APP_TOKEN_KEY);
  } catch {}
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const initData = getInitData();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(options.headers as Record<string, string> || {}),
  };
  if (initData) {
    headers['X-Telegram-Init-Data'] = initData;
  }
  const appToken = getAppToken();
  if (appToken) {
    headers['X-App-Token'] = appToken;
  }
  const res = await fetch(`${BASE}${path}`, {
    ...options,
    headers,
  });
  try {
    window.dispatchEvent(new Event('ring-online'));
  } catch {}
  const text = await res.text();
  if (!res.ok) {
    let msg = text;
    try { msg = JSON.parse(text).error || text; } catch {}
    throw new Error(msg || `HTTP ${res.status}`);
  }
  try { return JSON.parse(text); } catch { return text as unknown as T; }
}

export function getTgUser(): { userId: number; username: string; firstName: string } | null {
  try {
    const unsafe = window.Telegram?.WebApp?.initDataUnsafe;
    if (unsafe?.user && unsafe.user.id > 0) {
      return {
        userId: unsafe.user.id,
        username: unsafe.user.username || '',
        firstName: unsafe.user.first_name || '',
      };
    }
  } catch {}
  return null;
}

export interface AppDevice {
  id: string;
  name: string;
  platform: string;
  created: number;
  seen: number;
}

export interface SubUser {
  shortUuid: string;
  username: string;
  daysLeft: number | null;
  userStatus: 'ACTIVE' | 'INACTIVE';
  expiresAt: number | null;
  trafficUsed: number;
  trafficLimit: number;
}

export interface LinkRow {
  code: string;
  title: string;
  kind: 'static' | 'proxy' | 'status';
  pinned: boolean | number;
  url?: string;
  user?: SubUser;
  sources?: string[];
  device_limit: number;
  devices_count: number;
  created_at?: number;
  expires_at?: number | null;
}

export interface LinkDetail extends LinkRow {
  keys: string[];
  key_items?: Array<{ value: string; enabled: boolean; name?: string }>;
  blocked_hwids: string[];
  devices: Record<string, { name?: string; model?: string }>;
  faq?: { on: boolean; items: Array<{ q: string; a: string; on: boolean }> };
  announce?: string | null;
  announce_url?: string | null;
  support_url?: string | null;
  profile_web_page_url?: string | null;
  update_interval?: number | null;
  hwid?: string | null;
  client?: string | null;
  follow_source?: number;
  fallback?: Record<string, any>;
  traffic_override?: { used?: number; total?: number } | null;
}

export interface LinksResponse {
  total: number;
  items: LinkRow[];
}

export interface Stats {
  links_count: number;
  active_subscriptions: number;
  total_traffic_used: number;
  total_traffic_limit: number;
  total_devices: number;
}

export interface MiniAppProxy {
  mode: 'none' | 'shared' | 'custom';
  label: string;
  type: string | null;
  host: string | null;
  port: number | null;
  username: string | null;
  name: string | null;
  has_password: boolean;
}

export interface DeviceSearchResult {
  brand: string;
  marketing: string;
  device: string;
  model: string;
}

export interface ProxyPingResult {
  ok: boolean;
  latency_ms?: number | null;
  status?: number;
  error?: string;
}

export interface SharedProxy {
  id: number;
  name: string;
  type: string;
}

export interface DevicePreset {
  id: string;
  label: string;
  manufacturer: string;
  model: string;
  os: string;
  os_version: string;
}

export interface MiniAppDevice {
  configured: boolean;
  label: string;
  manufacturer: string | null;
  brand: string | null;
  model: string | null;
  product: string | null;
  os: string | null;
  os_version: string | null;
  sdk: string | null;
  presets: DevicePreset[];
}

export interface MiniAppSettings {
  api_key: string;
  sort: 'new' | 'old' | 'exp' | 'traffic' | 'name' | string;
  newsnotify: boolean;
  devnotify: boolean;
  notifications: { news: boolean; devices: boolean };
  captcha_passed: boolean;
  hwid: string | null;
  json_mode: 'auto' | 'raw' | 'off' | string;
  emulation_mode: string;
  emulation_modes: Array<{ id: string; label: string }>;
  crypt5_server: string;
  crypt5_servers: Array<{ id: string; label: string }>;
  proxy_mode: 'none' | 'shared' | 'custom' | string;
  proxy: MiniAppProxy;
  shared_proxies: SharedProxy[];
  device: MiniAppDevice;
}

export interface ParserSource {
  id: string;
  url: string;
}

export interface ParserSubscription {
  code: string | null;
  url: string | null;
  exists: boolean;
}

export interface ParserStatus {
  code: string;
  url: string;
  title: string;
  exists: boolean;
  keys_count: number;
  working_count: number;
  last_check: number | null;
}

export interface ParserState {
  enabled: boolean;
  interval_h: number;
  check_type: string;
  prefix: string;
  status_on: boolean;
  status_name: string;
  gh_url: string;
  gh_token_set: boolean;
  last_run: number | null;
  last_report: string;
  next_run: number | null;
  sources: ParserSource[];
  source_limit: number;
  privileged: boolean;
  max_keys: number;
  intervals: number[];
  check_types: string[];
  subscription: ParserSubscription | null;
  status: ParserStatus | null;
}

export interface ModemState {
  enabled: boolean;
  checks_done: number;
  checks_ok: number;
  last_seen: number | null;
  devices_online: number;
  available: boolean;
  blocked?: boolean;
}

export const api = {
  modem: () => request<ModemState>('/modem'),

  modemToggle: (enabled: boolean) =>
    request<ModemState>('/modem/toggle', { method: 'POST', body: JSON.stringify({ enabled }) }),

  appDevices: () => request<{ apps: AppDevice[] }>('/apps'),

  appCode: () =>
    request<{ code: string; expires_in: number }>('/apps/code', { method: 'POST' }),

  appRevoke: (id: string) =>
    request<{ ok: boolean; apps: AppDevice[] }>('/apps/revoke', {
      method: 'POST',
      body: JSON.stringify({ id }),
    }),

  links: (q?: string) => request<LinksResponse>(`/links${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  
  createLink: (data: { kind: 'static' | 'proxy'; title: string; code?: string; keys?: string[]; sources?: string[] }) =>
    request<LinkDetail>('/links', { method: 'POST', body: JSON.stringify(data) }),
  
  linkDetail: (code: string) => request<LinkDetail>(`/links/${code}`),
  
  updateLink: (code: string, fields: Record<string, unknown>) =>
    request<LinkDetail>(`/links/${code}`, { method: 'POST', body: JSON.stringify(fields) }),
  
  deleteLink: (code: string) =>
    request<{ ok: boolean }>(`/links/${code}/delete`, { method: 'POST' }),
  
  batchDelete: (codes: string[]) =>
    request<{ deleted: string[]; failed: string[] }>('/batch/delete', { method: 'POST', body: JSON.stringify({ codes }) }),
  
  copyLink: (code: string) =>
    request<{ new_code: string; url: string }>(`/links/${code}/copy`, { method: 'POST' }),
  
  regenerateCode: (code: string) =>
    request<{ new_code: string }>(`/links/${code}/regen`, { method: 'POST' }),
  
  togglePin: (code: string) =>
    request<{ pinned: number }>(`/links/${code}/pin`, { method: 'POST' }),
  
  transferLink: (code: string, recipient: number) =>
    request<{ ok: boolean }>(`/links/${code}/transfer`, { method: 'POST', body: JSON.stringify({ recipient }) }),
  
  refreshLink: (code: string) =>
    request<LinkDetail>(`/links/${code}/refresh`, { method: 'POST' }),
  
  settings: () =>
    request<MiniAppSettings>('/settings'),

  updateSettings: (fields: Record<string, unknown>) =>
    request<MiniAppSettings>('/settings', { method: 'POST', body: JSON.stringify(fields) }),
  pingProxy: (proxy: Record<string, unknown>) =>
    request<ProxyPingResult>('/proxy/ping', { method: 'POST', body: JSON.stringify({ proxy }) }),

  encrypt: (payload: { text: string; cmd?: string; name?: string }) =>
    request<{ ok: boolean; version: string; link: string }>(
      '/encrypt',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  decrypt: (payload: { url: string; hwid?: string; client?: string }) =>
    request<
      | { ok: boolean; version: string; result: string; name?: string }
      | { ok: boolean; count: number; keys: string[]; base64: string }
    >(
      '/decrypt',
      { method: 'POST', body: JSON.stringify(payload) },
    ),

  searchDevices: (query: string) =>
    request<{ devices: DeviceSearchResult[] }>(
      `/devices/search?q=${encodeURIComponent(query)}`,
    ),
  
  me: () =>
    request<{ user_id: number; username: string }>('/me'),
  
  stats: () =>
    request<Stats>('/stats'),
  
  export: () =>
    request<{ links: any[]; exported_at: number }>('/export'),
  
  adminStats: () =>
    request<{ total_users: number; total_links: number; admin_ids: number[] }>('/admin/stats'),
  
  adminUsers: (q?: string) =>
    request<{ users: any[] }>(`/admin/users${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  
  adminBan: (userId: number, action: 'ban' | 'unban', reason?: string) =>
    request<{ ok: boolean }>('/admin/ban', { method: 'POST', body: JSON.stringify({ user_id: userId, action, reason }) }),
  
  checkAccess: () =>
    request<{ has_access: boolean; channels?: any[] }>('/check-access'),

  parser: () =>
    request<ParserState>('/parser'),

  parserSettings: (fields: Partial<{
    enabled: boolean;
    interval_h: number;
    check_type: string;
    prefix: string;
    status_on: boolean;
    status_name: string;
    gh_url: string;
    gh_token: string;
  }>) =>
    request<ParserState>('/parser/settings', { method: 'POST', body: JSON.stringify(fields) }),

  parserSources: (data: { action: 'add' | 'remove' | 'clear'; urls?: string[]; id?: string }) =>
    request<{ ok: boolean; added?: number; state: ParserState }>('/parser/sources', {
      method: 'POST',
      body: JSON.stringify(data),
    }),

  parserRun: (statusOnly = false) =>
    request<{ ok: boolean; started: boolean; status_only?: boolean }>('/parser/run', {
      method: 'POST',
      body: JSON.stringify({ status_only: statusOnly }),
    }),

  parserSubscription: (action: 'create' | 'recreate') =>
    request<{ ok: boolean; code: string; url: string; state: ParserState }>('/parser/subscription', {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  parserStatus: (data: { action: 'create' | 'recreate' | 'toggle' | 'delete' | 'check'; enabled?: boolean }) =>
    request<{ ok: boolean; code?: string; url?: string; started?: boolean; state?: ParserState }>('/parser/status', {
      method: 'POST',
      body: JSON.stringify(data),
    }),
};
