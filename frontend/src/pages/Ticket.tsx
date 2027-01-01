import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Send } from 'lucide-react';
import { api } from '../lib/api';
import { money, parseQuantity, pct, px } from '../lib/format';
import { PreTradeTape } from './Tape';
import { Metric, RequestError } from '../shared';

const demoBondCode = 'UST-10Y-2036';

type Schedule = { responds: false } | { responds: true; delay_ms: number; spread_bps: number; ttl_seconds: number | null };

function PlannedQuote({ script, side }: { script: Schedule; side: string }) {
  if (!script.responds) return <span className="mono">No response</span>;
  const lifetime = script.ttl_seconds ? script.ttl_seconds + 's lifetime' : 'until RFQ expiry';
  return <span className="mono">{script.delay_ms} ms · {script.spread_bps.toFixed(1)} bps {side === 'BUY' ? 'offer' : 'bid'} · {lifetime}</span>;
}

export function NewRfq() {
  const navigate = useNavigate();
  const [side, setSide] = useState('BUY');
  const [quantityText, setQuantityText] = useState('5000000');
  const quantity = parseQuantity(quantityText);
  const [tif, setTif] = useState(30);
  const [settlement, setSettlement] = useState(() => {
    const date = new Date();
    date.setDate(date.getDate() + 1);
    return [date.getFullYear(), date.getMonth() + 1, date.getDate()].map(n => String(n).padStart(2, '0')).join('-');
  });
  const bonds = useQuery({ queryKey: ['bonds'], queryFn: api.bonds });
  const defaultBond = bonds.data?.find(b => b.code === demoBondCode) ?? bonds.data?.[0];
  const [params] = useSearchParams();
  const [bondId, setBondId] = useState(params.get('bond') ?? '');
  const selectedBond = bonds.data?.find(b => b.id === bondId) ?? defaultBond;
  const [selectedDealers, setSelectedDealers] = useState<string[] | null>(null);
  const validSize = quantity !== null;
  const recs = useQuery({
    queryKey: ['recommendations', selectedBond?.id, side, quantity],
    queryFn: () => api.recommendations(selectedBond!.id, side, quantity!),
    enabled: Boolean(selectedBond?.id) && validSize
  });
  const hasScript = recs.data?.some(rec => rec.scripted);
  const effectiveDealers = (recs.data ?? [])
    .map(dealer => dealer.id as string)
    .filter(id => selectedDealers === null || selectedDealers.includes(id));
  const tape = useQuery({
    queryKey: ['tape', selectedBond?.id],
    queryFn: ({ signal }) => api.tape(selectedBond!.id, signal),
    refetchInterval: 15000,
    enabled: Boolean(selectedBond?.id)
  });
  const create = useMutation({
    mutationFn: () => api.createRfq({
      bond_id: selectedBond?.id,
      side,
      quantity,
      dealer_ids: effectiveDealers,
      time_in_force_seconds: tif,
      settlement_date: settlement
    }),
    onSuccess: rfq => navigate(`/rfq/${rfq.id}`)
  });

  if (bonds.isError) return <RequestError error={bonds.error} />;
  return (
    <>
      <div className="grid-12 ticket">
        <section className="panel" style={{ gridColumn: 'span 8', display: 'flex', flexDirection: 'column' }}>
          <div className="panel-header">
            <span className="label">Order details</span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--muted-2)' }}>{selectedBond?.code ?? '--'}</span>
          </div>
          <div style={{ padding: 18, display: 'grid', gap: 15, minWidth: 0 }}>
            <div className="field">
              <label className="label" htmlFor="bond">Instrument</label>
              <select className="select" id="bond" value={selectedBond?.id ?? ''} onChange={e => setBondId(e.target.value)}>
                {bonds.data?.map(b => <option key={b.id} value={b.id}>{b.ticker} · {b.code}{b.code === demoBondCode ? ' · Scripted demo' : ''}</option>)}
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              <div className="field">
                <label className="label">Side</label>
                <div className="side-toggle">
                  <button aria-pressed={side === 'BUY'} className={side === 'BUY' ? 'active buy' : ''} onClick={() => setSide('BUY')}>BUY</button>
                  <button aria-pressed={side === 'SELL'} className={side === 'SELL' ? 'active sell' : ''} onClick={() => setSide('SELL')}>SELL</button>
                </div>
              </div>
              <div className="field">
                <label className="label">Quantity (USD)</label>
                <input className="input mono" aria-label="Quantity (USD)" inputMode="decimal" value={quantityText} aria-invalid={!validSize} onChange={e => setQuantityText(e.target.value)} />
              </div>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              <div className="field">
                <label className="label">Time In Force</label>
                <select aria-label="Time in force" className="select" value={tif} onChange={e => setTif(Number(e.target.value))}>
                  <option value={30}>30s</option>
                  <option value={60}>60s</option>
                  <option value={90}>90s</option>
                </select>
              </div>
              <div className="field">
                <label className="label">Settlement</label>
                <input className="input mono" type="date" aria-label="Settlement" value={settlement} onChange={e => setSettlement(e.target.value)} />
              </div>
            </div>
            <section className="panel-low" style={{ overflowX: 'auto' }}>
              <div className="panel-header">
                <span className="label">Dealer invitations</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--blue-soft)' }}>{effectiveDealers.length} SELECTED · TIF {tif}s</span>
              </div>
              <table className="table">
                <thead><tr><th>Dealer</th><th>{hasScript ? 'History' : 'Score'}</th><th>{hasScript ? 'Scripted responses' : 'Inventory and history'}</th><th>Invite</th></tr></thead>
                <tbody>
                  {!validSize && <tr><td colSpan={4}>Enter a positive dollar amount with up to two decimal places.</td></tr>}
                  {validSize && recs.isPending && <tr><td colSpan={4}>Loading dealers…</td></tr>}
                  {recs.isError && <tr><td colSpan={4}>Could not load dealers. <button onClick={() => recs.refetch()}>Retry</button></td></tr>}
                  {recs.data?.length === 0 && <tr><td colSpan={4}>No dealers available for this bond.</td></tr>}
                  {recs.data?.map(rec => (
                    <tr key={rec.id}>
                      <td className="mono" style={{ width: 70, color: 'var(--text)' }}>{rec.code}</td>
                      <td className="mono" title="Dealer score out of 100" style={{ width: 70, color: Number(rec.score) >= 85 ? 'var(--green)' : 'var(--blue-soft)' }}>{rec.score}</td>
                      <td>{rec.script ? <PlannedQuote script={rec.script} side={side} /> : rec.rationale}
                        {rec.size_premium_bps > 0 && <div className="mono">+{Number(rec.size_premium_bps).toFixed(2)} bps for size</div>}
                      </td>
                      <td className="right">
                        <input
                          type="checkbox"
                          aria-label={`Include ${rec.code}`}
                          checked={effectiveDealers.includes(rec.id)}
                          onChange={e => {
                            const current = new Set(effectiveDealers);
                            e.target.checked ? current.add(rec.id) : current.delete(rec.id);
                            setSelectedDealers([...current]);
                          }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
            <button className="action primary" style={{ height: 42, fontSize: 13, letterSpacing: '0.08em' }} disabled={!selectedBond || !validSize || !settlement || !effectiveDealers.length || create.isPending} onClick={() => create.mutate()}>
              Submit RFQ <Send size={18} style={{ verticalAlign: 'middle', marginLeft: 10 }} />
            </button>
            {create.error ? <div className="badge red">{create.error.message}</div> : null}
          </div>
        </section>
        <aside className="panel-low" style={{ gridColumn: 'span 4', display: 'flex', flexDirection: 'column' }}>
          <div className="panel-header"><span className="label">Instrument details</span></div>
          <div style={{ padding: 18 }}>
            <h2 className="mono" style={{ margin: 0, fontSize: 24 }}>{selectedBond?.ticker ?? '--'}</h2>
            <p className="mono" style={{ color: 'var(--muted-2)', fontSize: 12 }}>{selectedBond?.issuer} · {selectedBond?.cusip_like_id}</p>
            <div className="metric-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 20 }}>
              <Metric label="Mid Price" value={px(selectedBond?.mid_price)} />
              <Metric label="Mid Yield" value={pct(selectedBond?.mid_yield, 2)} color="blue" />
              <Metric label="Rating" value={selectedBond?.rating ?? '--'} color="green" />
              <Metric label="Est. Notional" value={money(validSize && selectedBond ? (Number(selectedBond.mid_price) / 100) * quantity : null)} />
            </div>
          </div>
          {tape.isError ? <div className="explain" role="alert">Market tape unavailable.{' '}
            <button className="action" onClick={() => tape.refetch()}>Retry</button></div>
            : tape.data ? <PreTradeTape tape={tape.data} /> : <p className="explain">Loading market tape…</p>}
        </aside>
      </div>

    </>
  );
}
