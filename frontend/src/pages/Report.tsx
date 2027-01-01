import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import { Download, ArrowUpRight, CheckCircle2 } from 'lucide-react';
import { TapeEvidence } from './Tape';
import { api, type AnyRecord } from '../lib/api';
import { bps, money, ms, px, utc } from '../lib/format';
import { Loading, Metric, RequestError, shortId } from '../shared';

type Offer = {
  rank: number;
  dealer: string;
  quote_id: string;
  price: number;
  spread_bps: number;
  cost_vs_best_usd: number;
  latency_ms: number;
  observed_latency_ms?: number;
};

function Competition({ quotes, selected }: { quotes: Offer[]; selected: string }) {
  const timed = quotes.every(q => q.observed_latency_ms != null);
  const maximum = Math.max(1, ...quotes.map(q => q.cost_vs_best_usd));
  return <div className="scroll-table"><table className="table competition">
    <thead><tr><th>Rank</th><th>Dealer</th><th className="right">Price</th><th className="right">Spread</th>
      <th className="right">Model delay</th>{timed && <th className="right">Response</th>}<th className="right">Cost vs best</th></tr></thead>
    <tbody>{quotes.map(q => <tr key={q.quote_id} className={q.quote_id === selected ? 'best' : ''}>
      <td className="mono">#{q.rank}</td>
      <td><b>{q.dealer}</b> {q.quote_id === selected && <span className="badge green">Filled</span>}</td>
      <td className="right mono">{q.price.toFixed(6)}</td>
      <td className="right mono">{bps(q.spread_bps)}</td>
      <td className="right mono">{ms(q.latency_ms)}</td>
      {timed && <td className="right mono">{ms(q.observed_latency_ms)}</td>}
      <td className="right mono"><div className="cost"><i style={{ width: (100 * q.cost_vs_best_usd / maximum) + '%' }} />{money(q.cost_vs_best_usd)}</div></td>
    </tr>)}</tbody>
  </table></div>;
}

function Benchmarks({ data }: { data: AnyRecord }) {
  const rows = [
    ['Cover dealer', data.cover_quote_dealer ?? '—'], ['Cover price', px(data.cover_price)],
    ['Distance to cover', bps(data.cover_distance_bps)], ['Improvement vs cover', money(data.price_improvement_vs_cover_usd)],
    ['Spread paid', bps(data.spread_paid_bps)], ['Last print', px(data.recent_print_price)],
    ['Tape VWAP', px(data.tape_vwap)], ['Execution vs tape', bps(data.execution_vs_tape_bps)]
  ];
  return <section className="panel">
    <div className="panel-header"><h2>Benchmarks</h2></div>
    <dl className="benchmarks">{rows.map(([name,value]) => <div key={name}><dt>{name}</dt><dd className="mono">{value}</dd></div>)}</dl>
    <p className="explain">Cover is the best alternative to the selected quote. Tape prices are simulated.</p>
    {data.tape_window === 'NO_PRINTS' && <p className="explain">No eligible prints at execution.</p>}
    {data.tape_print_count > 0 && <p className="explain">
      {data.tape_window === 'LAST_30_MINUTES' ? 'Last 30 minutes' : 'No prints in 30 minutes. Using up to 10 earlier prints'}
      {' · '}{data.tape_print_count} {data.tape_print_count === 1 ? 'print' : 'prints'} · {money(data.tape_quantity, true)} face value
      <br />Latest print at {utc(data.last_print_at)} UTC
    </p>}
  </section>;
}

export function TradeAnalytics() {
  const { id = '' } = useParams();
  const query = useQuery({ queryKey: ['trade', id], queryFn: () => api.trade(id) });
  const download = useMutation({ mutationFn: () => api.downloadEvidence(id) });
  if (query.isError) return <RequestError error={query.error} />;
  const trade = query.data;
  if (!trade) return <Loading />;
  const snapshot = trade.evidence;
  const stats = snapshot?.analytics ?? trade.analytics;
  const quotes: Offer[] = snapshot?.quotes ?? [];
  return <>
    <section className="panel instrument">
      <div><div className="label"><CheckCircle2 size={14} /> Executed · {shortId(trade.id)}</div>
        <h2>{trade.bond_code} <span className="badge">{trade.side}</span> {money(trade.quantity, true)}</h2>
        <span className="mono">{trade.dealer} @ {Number(trade.execution_price).toFixed(6)} · {utc(trade.executed_at)} UTC</span>
      </div>
      <div className="report-controls">
        <Link className="action" to={'/replay/' + trade.rfq_id}>Event replay <ArrowUpRight size={16} /></Link>
        {snapshot && <button className="action primary" disabled={download.isPending} onClick={() => download.mutate()}>
          <Download size={16} />Download evidence</button>}
      </div>
    </section>
    {download.error && <RequestError error={download.error} />}
    <section className="metric-grid">
      <Metric label="Selected rank" value={'#' + stats.selected_quote_rank + (snapshot ? ' of ' + quotes.length : '')} color={stats.selected_quote_rank === 1 ? 'green' : 'orange'} />
      <Metric label="Slippage vs mid" value={bps(stats.slippage_bps)} />
      <Metric label="Missed savings" value={money(stats.missed_savings_usd)} color={stats.missed_savings_usd > 0 ? 'orange' : 'green'} />
      <Metric label="Time to execution" value={ms(stats.time_to_execute_ms)} />
    </section>
    <div className="desk-columns report">
      <section className="panel">
        <div className="panel-header"><h2>Prices at execution</h2>
          {snapshot && <span className="badge">{quotes.length} eligible · {snapshot.invited} invited</span>}
        </div>
        {snapshot ? <>
          <Competition quotes={quotes} selected={trade.quote_id} />
          <div className="decision">
            <h3>{snapshot.reason_code ? 'Execution rationale' : quotes.length === 1 ? 'Single eligible quote' : 'Best available price'}</h3>
            {snapshot.reason_code && <p className="reason">{snapshot.reason_code.replace(/_/g,' ').toLowerCase()} {snapshot.reason_text && ' · ' + snapshot.reason_text}</p>}
            <p className="mono calculation">|{Number(trade.execution_price).toFixed(6)} − {quotes[0].price.toFixed(6)}| × {money(trade.quantity)} / 100 = <strong>{money(stats.missed_savings_usd)}</strong></p>
            <p>Prices are per $100 of face value. Only quotes available at the decision time count toward the ranking.</p>
          </div>
        </> : <div className="decision">
          <h3>Historical trade</h3><p>This trade predates quote snapshots. Its stored analytics are shown. The original set of executable quotes is unavailable.</p>
          <Link to="/rfq/new">Create an RFQ to see a complete report ↗</Link></div>}
      </section>
      <Benchmarks data={stats} />
    </div>
    <TapeEvidence prints={snapshot?.tape_prints} vwap={stats.tape_vwap} quantity={stats.tape_quantity} />
    <div className="footer-tape"><Link to={'/rfq/' + trade.rfq_id}>RFQ {shortId(trade.rfq_id)} ↗</Link><span>Settlement · {trade.settlement_date}</span></div>
  </>;
}
