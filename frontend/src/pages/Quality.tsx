import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { api, AnyRecord } from '../lib/api';
import { bps, localTime, money, ms, pct, px } from '../lib/format';
import { Loading, Metric, RequestError, StatusTape, shortId } from '../shared';

export function DealerPerformance() {
  const perf = useQuery({ queryKey: ['dealer-performance'], queryFn: api.dealerPerformance, refetchInterval: 5000 });
  const rows: AnyRecord[] = perf.data?.dealers ?? [];
  const responding = rows.filter(row => row.quotes > 0);
  const maxFills = Math.max(0, ...rows.map(row => row.wins));
  const leaders = rows.filter(row => maxFills > 0 && row.wins === maxFills).map(row => row.dealer).sort();
  const slow = responding.filter(row => row.avg_latency_ms > 1000);
  const summary = perf.data?.summary ?? {};
  if (perf.isLoading) return <Loading />;
  if (perf.isError) return <RequestError error={perf.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="Dealer invitations" value={summary.total_rfqs_sent} color="blue" />
        <Metric label="Quote win rate" value={pct(summary.aggregate_win_rate, 1)} color="blue" />
        <Metric label="Avg model delay" value={ms(summary.avg_execution_latency_ms)} color="orange" />
        <Metric label="Most fills" value={leaders.join(' · ') || '--'} color="blue" />
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <table className="table">
          <thead><tr><th>#</th><th>Dealer</th><th className="right">Invited</th>
            <th className="right">Response</th><th className="right">Quotes</th><th className="right">Wins</th>
            <th className="right">Win rate</th><th className="right">Avg spread</th><th className="right">Model delay</th>
            <th className="right">Avg observed</th><th className="right">P95 observed</th>
          </tr></thead>
          <tbody>
            {rows.map((d: AnyRecord, i: number) => (
              <tr key={d.dealer}>
                <td className="mono">{String(i + 1).padStart(2, '0')}</td>
                <td className="mono" style={{ fontWeight: 800 }}>{d.dealer} {d.win_rate === rows[0].win_rate && d.wins > 0 ? <span className="badge">TOP RATE</span> : null}</td>
                <td className="right mono">{d.rfqs}</td>
                <td className="right mono">{pct(d.response_rate, 1)}</td>
                <td className="right mono">{d.quotes}</td>
                <td className="right mono">{d.wins}</td>
                <td className="right mono">{d.quotes ? pct(d.win_rate, 1) : '--'}</td>
                <td className="right mono">{d.quotes ? bps(d.avg_spread_bps) : '--'}</td>
                <td className="right mono" style={{ color: Number(d.avg_latency_ms) > 1000 ? 'var(--red)' : 'var(--green)' }}>{d.quotes ? ms(d.avg_latency_ms) : '--'}</td>
                <td className="right mono">{ms(d.avg_observed_latency_ms)}</td>
                <td className="right mono">{ms(d.p95_observed_latency_ms)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="grid-12" style={{ minHeight: 220 }}>
        <section className="panel" style={{ gridColumn: 'span 8', padding: 18 }}>
          <div className="label">Win rate (%) and model delay (ms)</div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={responding}>
              <XAxis dataKey="dealer" stroke="#9aa9bc" />
              <YAxis yAxisId="rate" unit="%" domain={[0, 100]} stroke="#7eb5fb" />
              <YAxis yAxisId="latency" orientation="right" width={84} unit="ms" stroke="#eeb672" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar isAnimationActive={false} yAxisId="rate" dataKey="win_rate" name="Win rate" unit="%" fill="#7eb5fb" />
              <Bar isAnimationActive={false} yAxisId="latency" dataKey="avg_latency_ms" name="Model delay" unit="ms" fill="#eeb672" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Dealer responses</div>
          <p className="mono">{summary.total_responses} of {summary.total_rfqs_sent} invitations answered · {pct(summary.response_rate, 1)}</p>
          <p className="mono">{summary.total_wins} wins from {summary.total_quotes} quotes</p>
          <p>Observed times run from RFQ creation to quote receipt. P95 covers 95% of responses.</p>
          {slow.length > 0 && <span className="badge orange">Over 1s avg · {slow.map(row => row.dealer).join(' / ')}</span>}
        </section>
      </div>
    </>
  );
}
export function ExecutionQualityDashboard() {
  const quality = useQuery({ queryKey: ['execution-quality'], queryFn: api.executionQuality, refetchInterval: 5000 });
  const summary = quality.data?.summary ?? {};
  const slippageSeries = (quality.data?.slippage_over_time ?? []).map((row: AnyRecord) => ({
    ...row,
    time: localTime(row.bucket),
    slippage: Number(row.slippage_bps ?? 0)
  }));
  const dealerWins = (quality.data?.dealer_win_rate ?? []).map((row: AnyRecord) => ({
    ...row,
    win_rate: Number(row.win_rate ?? 0)
  }));
  const dispersion = (quality.data?.quote_dispersion_by_instrument_type ?? []).map((row: AnyRecord) => ({
    ...row,
    dispersion: Number(row.avg_quote_dispersion_bps ?? 0)
  }));
  const latency = (quality.data?.dealer_latency_distribution ?? []).filter((row: AnyRecord) => row.quotes > 0).map((row: AnyRecord) => ({
    ...row,
    avg_latency_ms: Number(row.avg_latency_ms ?? 0)
  }));
  const missedSavings = quality.data?.missed_savings_leaderboard ?? [];
  const bestVsExecuted = quality.data?.best_vs_executed_quote_history ?? [];

  if (quality.isLoading) return <Loading />;
  if (quality.isError) return <RequestError error={quality.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="Historical Trades" value={summary.total_trades ?? 0} color="blue" />
        <Metric label="Avg Slippage" value={bps(summary.avg_slippage_bps)} />
        <Metric label="Avg Cover Distance" value={bps(summary.avg_cover_distance_bps)} color="green" />
        <Metric label="Missed Savings" value={money(summary.total_missed_savings_usd)} color="orange" />
      </section>
      <div className="grid-12" style={{ flex: 1, minHeight: 900 }}>
        <section className="panel" style={{ gridColumn: 'span 7', padding: 18 }}>
          <div className="panel-header" style={{ padding: 0, border: 0, marginBottom: 10 }}>
            <span className="label">Slippage Over Time</span>
            <span className="mono">{slippageSeries.length} TRADES</span>
          </div>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={slippageSeries}>
              <CartesianGrid stroke="#2a323c" />
              <XAxis dataKey="time" stroke="#9aa9bc" />
              <YAxis stroke="#9aa9bc" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Line isAnimationActive={false} type="monotone" dataKey="slippage" stroke="#7eb5fb" strokeWidth={2} dot />
            </LineChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 5', padding: 18 }}>
          <div className="label">Dealer Win Rate</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={dealerWins}>
              <CartesianGrid stroke="#2a323c" />
              <XAxis dataKey="dealer" stroke="#9aa9bc" />
              <YAxis stroke="#9aa9bc" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar isAnimationActive={false} dataKey="win_rate" fill="#55d5af" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Quote Dispersion By Instrument Type</div>
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={dispersion}>
              <XAxis dataKey="instrument_type" stroke="#9aa9bc" />
              <YAxis stroke="#9aa9bc" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar isAnimationActive={false} dataKey="dispersion" fill="#7eb5fb" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Model and observed delays (ms)</div>
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={latency}>
              <XAxis dataKey="dealer" stroke="#9aa9bc" />
              <YAxis stroke="#9aa9bc" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar isAnimationActive={false} dataKey="avg_latency_ms" name="Model" unit="ms" fill="#eeb672" />
              <Bar isAnimationActive={false} dataKey="avg_observed_latency_ms" name="Observed" unit="ms" fill="#7eb5fb" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel-low" style={{ gridColumn: 'span 4', overflow: 'auto' }}>
          <div className="panel-header"><span className="label">Missed Savings Leaderboard</span></div>
          <table className="table">
            <thead><tr><th>Dealer</th><th className="right">Trades</th><th className="right">Missed</th><th className="right">Avg Slip</th></tr></thead>
            <tbody>{missedSavings.map((row: AnyRecord) => (
              <tr key={row.dealer}>
                <td className="mono">{row.dealer}</td>
                <td className="right mono">{row.trades}</td>
                <td className="right mono">{money(row.missed_savings_usd)}</td>
                <td className="right mono">{bps(row.avg_slippage_bps)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <section className="panel-low" style={{ gridColumn: 'span 12', overflow: 'auto' }}>
          <div className="panel-header">
            <span className="label">Best Vs Executed Quote History</span>
            <span className="mono">Latest 50</span>
          </div>
          <table className="table">
            <thead>
              <tr>
                <th>Trade</th>
                <th>Time</th>
                <th>Security</th>
                <th>Side</th>
                <th>Executed</th>
                <th>Best</th>
                <th>Cover</th>
                <th className="right">Rank</th>
              </tr>
            </thead>
            <tbody>{bestVsExecuted.map((row: AnyRecord) => (
              <tr key={row.trade_id}>
                <td><Link className="mono" style={{ color: 'var(--blue-soft)' }} to={`/trades/${row.trade_id}`}>{shortId(row.trade_id)}</Link></td>
                <td className="mono">{localTime(row.executed_at)}</td>
                <td className="mono">{row.bond_code}</td>
                <td><span className="badge">{row.side}</span></td>
                <td className="mono">{row.executed_dealer} @ {px(row.execution_price)}</td>
                <td className="mono">{row.best_dealer ?? '--'} @ {px(row.best_price)}</td>
                <td className="mono">{row.cover_dealer ?? '--'} @ {px(row.cover_price)}</td>
                <td className="right mono">#{row.selected_quote_rank ?? '--'}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      </div>
      <StatusTape left={`Showing ${bestVsExecuted.length} trades`} />
    </>
  );
}
