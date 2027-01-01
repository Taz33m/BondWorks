import type { MarketContext } from './curve';
import type { TapePreview } from './tape';

const proxy = import.meta.env.VITE_SAME_ORIGIN === 'true';
const API_BASE = proxy ? '' : import.meta.env.VITE_API_BASE_URL ?? 'http://localhost:8080';

export type AnyRecord = Record<string, any>;

export function token() {
  return localStorage.getItem('bondworks_token');
}

export function setToken(next: string) {
  localStorage.setItem('bondworks_token', next);
}

export function clearToken() {
  localStorage.removeItem('bondworks_token');
}

async function response(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Content-Type', 'application/json');
  const current = token();
  if (current) headers.set('Authorization', `Bearer ${current}`);
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!res.ok) {
    if (res.status === 401 && current && token() === current && path !== '/api/auth/demo-login') {
      clearToken();
      window.dispatchEvent(new Event('bondworks:logout'));
    }
    let body: AnyRecord = {};
    try {
      body = await res.json();
    } catch {
      body = { message: res.statusText };
    }
    const err = new Error(body.message ?? 'Request failed') as Error & { status?: number; code?: string };
    err.status = res.status;
    err.code = body.code;
    throw err;
  }
  return res;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  return (await response(path, init)).json();
}

export const api = {
  demoLogin(email = 'trader@demo.com') {
    return request<AnyRecord>('/api/auth/demo-login', { method: 'POST', body: JSON.stringify({ email }) });
  },
  currentUser() {
    return request<AnyRecord>('/api/auth/me');
  },
  bonds() {
    return request<AnyRecord[]>('/api/bonds');
  },
  dealers() {
    return request<AnyRecord[]>('/api/dealers');
  },
  recommendations(bondId: string, side: string, quantity: number) {
    return request<AnyRecord[]>(`/api/rfqs/recommendations?bond_id=${bondId}&side=${side}&quantity=${quantity}`);
  },
  createRfq(body: AnyRecord) {
    return request<AnyRecord>('/api/rfqs', { method: 'POST', body: JSON.stringify(body) });
  },
  historyPage(kind: 'rfqs' | 'trades', search: string, before: string | null, signal: AbortSignal) {
    const query = new URLSearchParams({ search, limit: kind === 'rfqs' ? '20' : '50' });
    if (before) query.set('before', before);
    return request<{ items: AnyRecord[]; next_before: string | null }>('/api/' + kind + '/page?' + query, { signal });
  },
  async board(id: string, signal?: AbortSignal) {
    const start = performance.now();
    const snapshot = await request<AnyRecord>(`/api/rfqs/${id}/board`, { signal });
    // Estimate the time of the server sample at the midpoint of the round trip.
    return { ...snapshot, sampledAt: (start + performance.now()) / 2 } as AnyRecord;
  },
  execute(rfqId: string, body: AnyRecord, key: string) {
    return request<AnyRecord>(`/api/rfqs/${rfqId}/execute`, {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(body)
    });
  },
  cancel(id: string) {
    return request<AnyRecord>(`/api/rfqs/${id}/cancel`, { method: 'POST', body: '{}' });
  },
  trade(id: string) {
    return request<AnyRecord>(`/api/trades/${id}`);
  },
  async downloadEvidence(id: string) {
    const data = await (await response(`/api/trades/${id}/evidence`)).blob();
    const url = URL.createObjectURL(data);
    const link = document.createElement('a');
    link.href = url;
    link.download = `bondworks-${id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
  analytics(id: string) {
    return request<AnyRecord>(`/api/trades/${id}/analytics`);
  },
  auditPage(search: string, eventType: string, before: string | null, signal: AbortSignal) {
    const params = new URLSearchParams({ search, event_type: eventType });
    if (before) params.set('before', before);
    return request<{ events: AnyRecord[]; next_before: string | null }>(`/api/audit-events/page?${params}`, { signal });
  },
  eventReplay(rfqId: string) {
    return request<AnyRecord>(`/api/event-replay/rfqs/${rfqId}`);
  },
  dealerPerformance() {
    return request<AnyRecord>('/api/dealers/performance');
  },
  tape(bondId: string, signal: AbortSignal) {
    return request<TapePreview>(`/api/bonds/${bondId}/tape`, { signal });
  },
  dashboard() {
    return request<AnyRecord>('/api/dashboard');
  },
  executionQuality() {
    return request<AnyRecord>('/api/execution-quality');
  },
  marketContext(asOf = '') {
    const query = asOf ? '?' + new URLSearchParams({ as_of: asOf }) : '';
    return request<MarketContext>('/api/market/context' + query);
  }
};

export const WS_URL = proxy
  ? (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws'
  : import.meta.env.VITE_WS_URL ?? 'ws://localhost:8080/ws';
