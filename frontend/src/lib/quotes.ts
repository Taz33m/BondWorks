import type { AnyRecord } from './api';

// Use elapsed time since the server sample. The workstation clock can be minutes off.
export function boardTime(snapshot: AnyRecord | undefined, monotonicNow: number) {
  const asOf = Date.parse(snapshot?.as_of ?? '');
  if (!Number.isFinite(asOf) || !Number.isFinite(snapshot?.sampledAt)) return Date.now();
  return asOf + Math.max(0, monotonicNow - snapshot!.sampledAt);
}

export function countdown(expiresAt: string | undefined, now: number) {
  const end = Date.parse(expiresAt ?? '');
  if (!Number.isFinite(end)) return '--';
  const seconds = Math.max(0, Math.ceil((end - now) / 1000));
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':');
}

// The API sends quotes in receipt order, then dealer code. Stable sorting
// preserves that priority on equal prices on both sides of the market.
export function quoteBoard(rfq: AnyRecord | undefined, quotes: AnyRecord[], now: number) {
  const open = Boolean(rfq && ['OPEN', 'QUOTING'].includes(rfq.status) && Date.parse(rfq.expires_at) > now);
  const all = quotes.map(q => {
    if (q.status !== 'ACTIVE') return q;
    if (Date.parse(q.expires_at) <= now) return { ...q, status: 'EXPIRED' };
    return open ? q : { ...q, status: 'INACTIVE' };
  });
  const active = all.filter(q => q.status === 'ACTIVE');
  active.sort((a, b) => rfq?.side === 'SELL' ? b.price - a.price : a.price - b.price);
  const best = active[0];
  const rows: AnyRecord[] = (rfq?.dealers ?? []).map((dealer: AnyRecord) => {
    const quote = all.find(q => q.dealer_id === dealer.id);
    if (!quote) return { dealer: dealer.code, status: open ? 'WAITING' : 'NO RESPONSE' };
    return { ...quote, best: quote.id === best?.id };
  });
  return { open, active, best, rows };
}
