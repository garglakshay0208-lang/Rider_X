import axios, { AxiosRequestConfig } from 'axios';

const API_BASE = import.meta.env.VITE_API_URL || '/api';

export const api = axios.create({
  baseURL: API_BASE,
  timeout: 12000,
});

api.interceptors.request.use((config) => {
  const token = localStorage.getItem('riderx_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

let refreshPromise: Promise<string | null> | null = null;

api.interceptors.response.use(
  (res) => res,
  async (err) => {
    const original = err?.config as (AxiosRequestConfig & { _retry?: boolean }) | undefined;
    const status = err?.response?.status;
    const url = original?.url || '';
    const isAuthEndpoint =
      url.includes('/auth/login') ||
      url.includes('/auth/register') ||
      url.includes('/auth/refresh') ||
      url.includes('/auth/reset-password') ||
      url.includes('/auth/2fa/verify') ||
      url.includes('/auth/2fa/enable') ||
      url.includes('/auth/2fa/disable') ||
      url.includes('/auth/2fa/recovery');

    if (status === 401 && original && !original._retry && !isAuthEndpoint) {
      const rtok = localStorage.getItem('riderx_refresh_token');
      if (rtok) {
        original._retry = true;
        if (!refreshPromise) {
          refreshPromise = axios
            .post(`${API_BASE}/auth/refresh`, { refresh_token: rtok }, { timeout: 8000 })
            .then((r) => {
              const newTok = r.data?.token as string | undefined;
              const newRefresh = r.data?.refresh_token as string | undefined;
              if (newTok) {
                localStorage.setItem('riderx_token', newTok);
                if (newRefresh) localStorage.setItem('riderx_refresh_token', newRefresh);
                return newTok;
              }
              return null;
            })
            .catch(() => null)
            .finally(() => {
              refreshPromise = null;
            });
        }
        const refreshed = await refreshPromise;
        if (refreshed) {
          original.headers = { ...(original.headers || {}), Authorization: `Bearer ${refreshed}` };
          return api(original);
        }
      }
    }
    return Promise.reject(err);
  }
);

export function getTrackingWsUrl(): string | null {
  const explicitWs = import.meta.env.VITE_WS_URL as string | undefined;
  if (explicitWs) return explicitWs;
  if (API_BASE.startsWith('http://') || API_BASE.startsWith('https://')) {
    const u = new URL(API_BASE);
    const proto = u.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${u.host}/ws/tracking`;
  }
  if (typeof window !== 'undefined' && (window.location.hostname === '127.0.0.1' || window.location.hostname === 'localhost')) {
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    return `${proto}//${window.location.host}/ws/tracking`;
  }
  return null;
}

export function formatINR(val: number | undefined | null): string {
  const n = Number(val ?? 0);
  return `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}
