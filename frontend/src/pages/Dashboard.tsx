import { useMemo, useState, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search, Activity, ArrowLeftRight, Radio, Gauge } from 'lucide-react';
import { api, type AnyRecord } from '../lib/api';
import { bps, localTime, money, pct, px } from '../lib/format';
import { Loading, Metric, RequestError, StatusTape } from '../shared';
import { RuneGraphic } from '../RuneGraphic';
import { spreadBps, type CurvePoint } from '../lib/curve';

function YieldCurve({ curve }: { curve: CurvePoint[] }) {
  const [focus, setFocus] = useState<string>();
  const { lower, range, positions } = useMemo(() => {
    const rates = curve.map(point => point.rate);
    const lower = Math.floor(Math.min(...rates) * 10) / 10;
    const range = Math.max(0.1, Math.ceil(Math.max(...rates) * 10) / 10 - lower);
    return { lower, range, positions: Float32Array.from(rates, rate => (rate - lower) / range) };
  }, [curve]);
  if (!curve.length) return <p className="empty">No curve available.</p>;
  function inspect(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const fraction = Math.max(0, Math.min(1, (event.clientX - box.left - 10) / (box.width - 20)));
    setFocus(curve[Math.round(fraction * (curve.length - 1))].tenor);
  }
  const current = curve.find(p => p.tenor === (focus ?? '10Y')) ?? curve[0];
  const index = curve.indexOf(current);
  const destinations: Record<string, number> = {
    ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1,
    ArrowUp: index + 1, Home: 0, End: curve.length - 1,
  };
  return <>
    <div className="curve-readout"><b>{current.tenor}</b><strong>{pct(current.rate, 2)}</strong>
      <time dateTime={current.curve_date} title={current.source}>Observed {current.curve_date}</time>
    </div>
    <div className="yield-plot">
      <div className="scale mono" aria-hidden>{[4,3,2,1,0].map(i => <span key={i}>{(lower + range*i/4).toFixed(2)}</span>)}</div>
      <div className="curve" role="slider" tabIndex={0} aria-label="Treasury tenor"
        aria-valuemin={1} aria-valuemax={curve.length} aria-valuenow={index + 1}
        aria-valuetext={current.tenor + ' at ' + pct(current.rate, 2)}
        onPointerDown={inspect} onPointerMove={event => { if (event.movementX || event.movementY) inspect(event); }}
        onKeyDown={event => {
          const next = destinations[event.key];
          if (next === undefined) return;
          event.preventDefault();
          setFocus(curve[Math.max(0, Math.min(curve.length - 1, next))].tenor);
        }}>
        <RuneGraphic values={positions} focus={index} />
        <div className="tenors mono" aria-hidden>
          {curve.map((p,i) => <span key={p.tenor} className={i === index ? 'selected' : ''}
            style={{left: (curve.length === 1 ? 50 : 100 * i / (curve.length - 1)) + '%'}}>{p.tenor}</span>)}
        </div>
      </div>
    </div>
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
    <div className="panel-header"><h2>Bond universe <span className="count">{bonds.data?.length}</span></h2>
      <div className="search-box"><Search size={15} /><input aria-label="Search bonds" placeholder="Issuer or code" value={term}
        onChange={e => { setTerm(e.target.value); setSector(''); }} /></div>
    </div>
    <div className="segments">{['', ...sectors].map(s => <button key={s} aria-pressed={s === sector}
      onClick={() => { setSector(s); setTerm(''); }}>{s || 'All'}</button>)}</div>
    {bonds.isError && <RequestError error={bonds.error} />}
    <div className="scroll-table"><table className="table">
      <thead><tr><th>Instrument</th><th>Rating</th><th className="right">Mid price</th><th className="right">Yield</th><th /></tr></thead>
      <tbody>{items?.map(b => <tr key={b.id}>
        <td><Link className="security" to={'/rfq/new?bond=' + b.id}>{b.ticker}
          <small className="mono">{b.code}</small></Link></td><td><span className="rating mono">{b.rating ?? 'NR'}</span></td>
        <td className="right mono">{px(b.mid_price)}</td><td className="right mono yield">{pct(b.mid_yield)}</td>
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
    {!stats ? <Loading /> : <section className="metric-grid summary">
      <Metric icon={<Radio size={17} />} label="Open RFQs" value={stats.active_rfqs} color="blue" />
      <Metric icon={<ArrowLeftRight size={17} />} label="Trades today" value={stats.trades_today} />
      <Metric icon={<Activity size={17} />} label="Dealer response rate" value={pct(stats.dealer_hit_rate,1)} color="green" />
      <Metric icon={<Gauge size={17} />} label="Average slippage" value={bps(stats.avg_slippage_bps)} />
    </section>}
    {requests.length > 0 && <section className="open-orders">
      <span className="label">In progress</span>{requests.map(r => <Link key={r.id} to={'/rfq/' + r.id}>
        {r.security} · {r.side} {money(r.quantity, true)} <ArrowUpRight size={14} /></Link>)}
    </section>}
    <div className="desk-columns">
      <Watchlist />
      <section className="panel market-curve">
        <div className="panel-header"><h2>US Treasury curve</h2>
          <div className="curve-controls">
            <label htmlFor="market-as-of">As of</label>
            <input id="market-as-of" type="date" aria-label="Rates as of" title="Rates as of" value={asOf || market.data?.as_of || ''}
              onChange={e => setAsOf(e.target.value)} />
            {asOf && <button type="button" onClick={() => setAsOf('')}>Latest</button>}
          </div>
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
      <div className="scroll-table"><table className="table recent"><thead><tr>
        <th>Local time</th><th>Security</th><th>Side</th><th>Dealer</th><th className="right">Size</th>
        <th className="right">Price</th><th className="right">Slippage</th><th />
      </tr></thead><tbody>{trades.map(t => <tr key={t.id}>
        <td data-label="Time" className="mono">{localTime(t.executed_at)}</td><td>{t.security}</td>
        <td data-label="Side"><span className={'badge ' + (t.side === 'SELL' ? 'red' : '')}>{t.side}</span></td>
        <td data-label="Dealer" className="mono">{t.dealer}</td><td data-label="Size" className="mono right">{money(t.quantity,true)}</td>
        <td data-label="Price" className="mono right">{px(t.execution_price)}</td><td data-label="Slippage" className="mono right">{bps(t.slippage_bps)}</td>
        <td className="right"><Link to={'/trades/' + t.id}>Report ↗</Link></td>
      </tr>)}</tbody></table></div>
      {!trades.length && !desk.isLoading && <p className="empty">Completed trades will appear here.</p>}
    </section>
    <StatusTape left="Market data from local fixtures" />
  </>;
}
