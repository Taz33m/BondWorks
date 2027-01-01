import type { ReactNode } from 'react';

export function Metric({ label, value, color, icon }: { icon?: ReactNode; label: string; value: ReactNode; color?: 'blue' | 'green' | 'orange' }) {
  return (
    <div className="metric">
      <span className="label">{icon}{label}</span>
      <span className={`metric-value ${color ?? ''}`}>{value}</span>
    </div>
  );
}
export function StatusTape({ left = 'BondWorks' }: { left?: string }) {
  return (
    <div className="footer-tape">
      <span><span style={{ color: 'var(--green)' }}>●</span> {left}</span>
      <span>Local simulator · No live orders</span>
    </div>
  );
}
export function Loading() {
  return <section className="panel" style={{ padding: 30 }}><span className="badge">Loading...</span></section>;
}
export function RequestError({ error }: { error: Error }) {
  return <div className="login-error" role="alert">{error.message}</div>;
}
export function statusTone(status: unknown) {
  const value = String(status);
  if (['OPEN', 'QUOTING', 'EXECUTED', 'ACTIVE'].includes(value)) return 'green';
  if (['EXPIRED', 'CANCELLED', 'FAILED', 'INACTIVE'].includes(value)) return 'red';
  if (['DRAFT', 'WAITING'].includes(value)) return 'orange';
  return '';
}
export function phaseTone(phase: unknown) {
  const value = String(phase);
  if (['RFQ', 'ANALYTICS'].includes(value)) return 'blue';
  if (['EXECUTION', 'AUDIT'].includes(value)) return 'green';
  if (['QUOTES_RECEIVED'].includes(value)) return 'orange';
  return '';
}
export function shortId(id: unknown) {
  const text = String(id ?? '--');
  return text === '--' ? text : text.slice(0, 8).toUpperCase();
}
