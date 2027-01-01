import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search } from 'lucide-react';
import { api, type AnyRecord } from '../lib/api';
import { bps, localTime, money, pct, px } from '../lib/format';
import { Loading, Metric, RequestError, StatusTape } from '../shared';

import { spreadBps, type CurvePoint } from '../lib/curve';

function YieldCurve({ curve }: { curve: CurvePoint[] }) {
  const [focus, setFocus] = useState<string>();
  if (!curve.length) return <p className="empty">No curve available.</p>;
  const rates = curve.map(p => p.rate);
  const lower = Math.floor(Math.min(...rates) * 10) / 10;
  const range = Math.max(0.1, Math.ceil(Math.max(...rates) * 10) / 10 - lower);
  const x = (index: number) => 46 + index * 390 / Math.max(1, rates.length - 1);
  const y = (rate: number) => 180 - ((rate - lower) / range) * 154;
  const coords = rates.map((r, i) => x(i) + ',' + y(r)).join(' ');
  const current = curve.find(p => p.tenor === (focus ?? '10Y')) ?? curve[0];
  const index = curve.indexOf(current);
  const destinations: Record<string, number> = {
    ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
    ArrowUp: index + 1, Home: 0, End: curve.length - 1,
  };
  return <>
    <div className="curve-readout mono"><b>{current.tenor}</b> {pct(current.rate, 2)} <small>{curve[0].curve_date}</small></div>
    <svg viewBox="0 0 460 212" className="curve" role="slider" tabIndex={0}
      aria-label="Treasury tenor" aria-valuemin={1} aria-valuemax={curve.length} aria-valuenow={index + 1}
      aria-valuetext={current.tenor + ' at ' + pct(current.rate, 2)}
      onKeyDown={event => {
        const next = destinations[event.key];
        if (next === undefined) return;
        event.preventDefault();
        setFocus(curve[Math.max(0, Math.min(curve.length - 1, next))].tenor);
      }}>
      <defs><linearGradient id="curveFill" x2="0" y2="1"><stop stopColor="#6bafff" stopOpacity=".25" /><stop offset="100%" stopColor="#6bafff" stopOpacity=".01" /></linearGradient></defs>
      {[0,1,2,3,4].map(i => <g key={i}>
        <line x1="44" x2="448" y1={180-i*38.5} y2={180-i*38.5} stroke="var(--border)" strokeDasharray="3 4" />
        <text x="1" y={184-i*38.5}>{(lower+range*i/4).toFixed(2)}</text>
      </g>)}
      <polygon points={`46,180 ${coords} ${x(rates.length-1)},180`} fill="url(#curveFill)" />
      <polyline points={coords} stroke="var(--blue)" strokeWidth="2.5" strokeLinejoin="round" fill="none" />
      {curve.map((p,i) => <g key={p.tenor} onMouseMove={() => setFocus(p.tenor)} onClick={() => setFocus(p.tenor)}>
        <rect x={x(i)-15} y="5" width="30" height="200" fill="transparent" />
        {current === p && <line x1={x(i)} x2={x(i)} y1={y(p.rate)} y2={180} stroke="var(--green)" strokeDasharray="3 4"/>}
        <circle cx={x(i)} cy={y(p.rate)} r={current === p ? 5 : 3} fill={current === p ? 'var(--green)' : 'var(--blue)'} />
        <text x={x(i)} y="203" textAnchor="middle">{p.tenor}</text>
        <title>{p.tenor} · {pct(p.rate, 2)}</title>
      </g>)}
    </svg>
    <div className="curve-spreads">
      {['2Y', '3M'].map(short => <span key={short}>10Y − {short} <b className="mono">{bps(spreadBps(curve, '10Y', short))}</b></span>)}
    </div>
  </>;
}

function Watchlist() {
  const bonds = useQuery({ queryKey: ['bonds'], queryFn: api.bonds });
  const [term, setTerm] = useState('');
  const [sector, setSector] = useState('Treasury');
  const sectors = [...new Set(bonds.data?.map(b => String(b.sector)))];
  const items = bonds.data?.filter(b => (!sector || sector === b.sector) &&
    [b.ticker, b.issuer, b.code].join(' ').toLowerCase().includes(term.trim().toLowerCase()));
  return <section className="panel market-list">
    <div className="panel-header"><h2>Bond universe</h2>
      <div className="search-box"><Search size={15} /><input aria-label="Search bonds" placeholder="Issuer or code" value={term}
        onChange={e => { setTerm(e.target.value); setSector(''); }} /></div>
    </div>
    <div className="segments">{['', ...sectors].map(s => <button key={s} aria-pressed={s === sector}
      onClick={() => { setSector(s); setTerm(''); }}>{s || 'All'}</button>)}</div>
    {bonds.isError && <RequestError error={bonds.error} />}
    <div className="scroll-table"><table className="table">
      <thead><tr><th>Instrument</th><th>Rating</th><th className="right">Mid price</th><th className="right">Yield</th><th /></tr></thead>
      <tbody>{items?.map(b => <tr key={b.id}>
        <td><Link to={'/rfq/new?bond=' + b.id}>{b.ticker}</Link></td><td className="mono">{b.rating}</td>
        <td className="right mono">{px(b.mid_price)}</td><td className="right mono">{pct(b.mid_yield)}</td>
        <td className="right"><Link to={'/rfq/new?bond=' + b.id} aria-label={'Request ' + b.code}>RFQ <ArrowUpRight size={13} /></Link></td>
      </tr>)}</tbody></table>
      {items?.length === 0 && <p className="empty">No instruments match this search.</p>}
    </div>
  </section>;
}

export function Dashboard() {
  const desk = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard, refetchInterval: 4000 });
  const [asOf, setAsOf] = useState('');
  const market = useQuery({ queryKey: ['market-context', asOf], queryFn: () => api.marketContext(asOf) });
  if (desk.isError) return <RequestError error={desk.error} />;
  const stats = desk.data?.metrics;
  const requests: AnyRecord[] = desk.data?.active_rfqs ?? [];
  const trades: AnyRecord[] = desk.data?.recent_trades ?? [];
  return <>
    {!stats ? <Loading /> : <section className="metric-grid">
      <Metric label="Open RFQs" value={stats.active_rfqs} color="blue" />
      <Metric label="Trades today" value={stats.trades_today} />
      <Metric label="Dealer response rate" value={pct(stats.dealer_hit_rate,1)} color="green" />
      <Metric label="Average slippage" value={bps(stats.avg_slippage_bps)} />
    </section>}
    {requests.length > 0 && <section className="open-orders">
      <span className="label">In progress</span>{requests.map(r => <Link key={r.id} to={'/rfq/' + r.id}>
        {r.security} · {r.side} {money(r.quantity, true)} <ArrowUpRight size={14} /></Link>)}
    </section>}
    <div className="desk-columns">
      <Watchlist />
      <section className="panel market-curve">
        <div className="panel-header"><h2>US Treasury curve</h2><span className="badge">Seeded</span></div>
        <div className="curve-controls">
          <label>Rates as of <input type="date" value={asOf} onChange={e => setAsOf(e.target.value)} /></label>
          <button type="button" disabled={!asOf} onClick={() => setAsOf('')}>Latest</button>
        </div>
        {market.isError ? <RequestError error={market.error} /> : market.isLoading ? <Loading /> :
          <YieldCurve key={asOf} curve={market.data?.yield_curve ?? []} />}
        {market.data && (market.data.reference_rates.length ? <div className="rate-strip">
          {market.data.reference_rates.map(r =>
            <div key={r.rate_type} title={r.source}>
              <span className="label">{r.rate_type}</span><b className="mono">{pct(r.value, 2)}</b>
              <time className="mono" dateTime={r.rate_date}>{r.rate_date}</time>
            </div>)}
        </div> : <p className="empty">No reference rates available.</p>)}
      </section>
    </div>
    <section className="panel">
      <div className="panel-header"><h2>Recent executions</h2><Link to="/trades">All trades ↗</Link></div>
      <div className="scroll-table"><table className="table"><thead><tr>
        <th>Local time</th><th>Security</th><th>Side</th><th>Dealer</th><th className="right">Size</th>
        <th className="right">Price</th><th className="right">Slippage</th><th />
      </tr></thead><tbody>{trades.map(t => <tr key={t.id}>
        <td className="mono">{localTime(t.executed_at)}</td><td>{t.security}</td>
        <td><span className={'badge ' + (t.side === 'SELL' ? 'red' : '')}>{t.side}</span></td>
        <td className="mono">{t.dealer}</td><td className="mono right">{money(t.quantity,true)}</td>
        <td className="mono right">{px(t.execution_price)}</td><td className="mono right">{bps(t.slippage_bps)}</td>
        <td className="right"><Link to={'/trades/' + t.id}>Report ↗</Link></td>
      </tr>)}</tbody></table></div>
      {!trades.length && !desk.isLoading && <p className="empty">Completed trades will appear here.</p>}
    </section>
    <StatusTape left="Market data from local fixtures" />
  </>;
}
