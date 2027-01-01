import { useEffect, useState } from 'react';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Search } from 'lucide-react';
import { api, AnyRecord } from '../lib/api';
import { bps, localTime, money, px, utc } from '../lib/format';
import { HistoryTools, useDeskHistory } from './HistoryTools';
import { exportAudit } from '../lib/audit';
import { Metric, RequestError, StatusTape, statusTone, phaseTone, shortId } from '../shared';

export function RfqBlotter() {
  const rfqs = useDeskHistory('rfqs', 'blotter');
  const rows = rfqs.rows;
  const activeCount = rows.filter(r => ['OPEN', 'QUOTING'].includes(String(r.status))).length;

  return (
    <>
      <section className="metric-grid">
        <Metric label="RFQs shown" value={rows.length} color="blue" />
        <Metric label="Active RFQs" value={activeCount} color={activeCount ? 'green' : undefined} />
        <Metric label="Executed" value={rows.filter(r => r.status === 'EXECUTED').length} />
        <Metric label="Expired / Cancelled" value={rows.filter(r => ['EXPIRED', 'CANCELLED'].includes(String(r.status))).length} color="orange" />
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <HistoryTools history={rfqs} />
        <table className="table">
          <thead>
            <tr>
              <th>RFQ ID</th>
              <th>Security</th>
              <th>Side</th>
              <th className="right">Size</th>
              <th>Status</th>
              <th className="right">Best Px</th>
              <th>Created (UTC)</th>
              <th>Expires (UTC)</th>
              <th className="right">Action</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <tr key={r.id}>
                <td><Link className="mono" style={{ color: 'var(--blue-soft)' }} to={`/rfq/${r.id}`}>{shortId(r.id)}</Link></td>
                <td className="mono">{r.ticker ?? r.bond_code}</td>
                <td><span className={`badge ${r.side === 'SELL' ? 'red' : ''}`}>{r.side}</span></td>
                <td className="right mono">{money(r.quantity, true)}</td>
                <td><span className={`badge ${statusTone(r.status)}`}>{r.status}</span></td>
                <td className="right mono">{px(r.best_price)}</td>
                <td className="mono">{utc(r.created_at).slice(0, 19)}</td>
                <td className="mono">{utc(r.expires_at).slice(0, 19)}</td>
                <td className="right"><Link className="action" to={`/rfq/${r.id}`}>Open</Link></td>
              </tr>
            ))}
            {rfqs.query.isSuccess && rows.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ height: 140, textAlign: 'center', color: 'var(--muted)' }}>
                  {rfqs.term ? 'No matching RFQs.' : 'No RFQs on the blotter. Create a request to start quote competition.'}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      <StatusTape left={rfqs.paused ? 'Showing earlier requests · Open a request for its current status' : 'Blotter refreshes every 4 seconds'} />
    </>
  );
}
export function Trades() {
  const trades = useDeskHistory('trades', 'ledger');
  return (
    <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
      <HistoryTools history={trades} />
      <table className="table">
        <thead><tr><th>Executed (UTC)</th><th>Trade</th><th>RFQ</th><th>Security</th><th>Dealer</th><th>Side</th><th className="right">Size</th><th className="right">Price</th><th className="right">Slippage</th></tr></thead>
        <tbody>{trades.query.isSuccess && !trades.rows.length &&
          <tr><td colSpan={9} className="empty">No matching trades.</td></tr>}
          {trades.rows.map(t => (
          <tr key={t.id}>
            <td className="mono">{utc(t.executed_at).slice(0, 19)}</td>
            <td><Link to={`/trades/${t.id}`} className="mono" style={{ color: 'var(--blue-soft)' }}>{shortId(t.id)}</Link></td>
            <td className="mono"><Link to={`/replay/${t.rfq_id}`} title="Replay this RFQ">{shortId(t.rfq_id)}</Link></td>
            <td className="mono">{t.ticker}</td>
            <td className="mono">{t.dealer}</td>
            <td><span className="badge">{t.side}</span></td>
            <td className="right mono">{money(t.quantity, true)}</td>
            <td className="right mono">{px(t.execution_price)}</td>
            <td className="right mono">{bps(t.slippage_bps)}</td>
          </tr>
        ))}</tbody>
      </table>
    </section>
  );
}
export function AuditLog() {
  const [search, setSearch] = useState('');
  const [eventType, setEventType] = useState('ALL_EVENTS');
  const client = useQueryClient();
  const queryKey = ['audit', search, eventType];
  const audit = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api.auditPage(search, eventType, pageParam, signal),
    getNextPageParam: page => page.next_before,
    refetchInterval: query => (query.state.data?.pages.length ?? 0) > 1 ? false : 2500,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false
  });
  const events = audit.data?.pages.flatMap(page => page.events) ?? [];
  const history = (audit.data?.pages.length ?? 0) > 1;
  return (
    <>
      <section className="panel" style={{ padding: 12, display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
        <div style={{ position: 'relative', width: 320 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 11, color: 'var(--muted-2)' }} />
          <input className="input" style={{ height: 38, paddingLeft: 38 }} aria-label="Search audit log" placeholder="Search RFQ ID, trader, or event..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="select" style={{ width: 220, height: 38 }} aria-label="Event type" value={eventType} onChange={e => setEventType(e.target.value)}>
          {['ALL_EVENTS', 'RFQ_CREATED', 'RFQ_SENT_TO_DEALERS', 'RFQ_CANCELLED', 'RFQ_EXPIRED', 'QUOTE_RECEIVED', 'QUOTE_EXPIRED', 'QUOTE_EXECUTED', 'TRADE_CREATED', 'ANALYTICS_GENERATED', 'BEST_EXECUTION_RATIONALE_SUBMITTED', 'EXECUTION_FAILED'].map(x => <option key={x}>{x}</option>)}
        </select>
        {history
          ? <button className="action" style={{ marginLeft: 'auto' }}
              onClick={() => client.resetQueries({ queryKey, exact: true })}>Return to live feed</button>
          : <span className="badge green" style={{ marginLeft: 'auto' }}>Live feed</span>}
        <button className="action" disabled={!events.length || audit.isFetchingNextPage}
          onClick={() => exportAudit(events)}>CSV Export ({events.length})</button>
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <table className="table">
          <thead><tr><th>Timestamp (UTC)</th><th>Event Type</th><th>Entity ID</th><th>Actor</th><th>Details</th></tr></thead>
          <tbody>
            {events.length === 0 && !audit.isError && <tr><td colSpan={5}>
              {audit.isPending ? 'Loading events…' : 'No events match these filters.'}
            </td></tr>}
            {events.map(event => (
              <tr key={event.id}>
                <td className="mono">{utc(event.created_at)}</td>
                <td><span className={`badge ${event.event_type.includes('FAILED') ? 'red' : event.event_type.includes('EXECUT') ? 'green' : ''}`}>{event.event_type}</span></td>
                <td className="mono">{event.rfq_id
                  ? <Link to={'/replay/' + event.rfq_id} title="Replay this RFQ">{shortId(event.entity_id)}</Link>
                  : shortId(event.entity_id)}</td>
                <td className="mono">{event.actor}</td>
                <td className="mono" style={{ overflowWrap: 'anywhere', maxWidth: 520 }}>{JSON.stringify(event.payload)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      {audit.isError && <RequestError error={audit.error} />}
      {audit.hasNextPage && <button className="action" disabled={audit.isFetching}
        onClick={() => audit.fetchNextPage()}>{audit.isFetchingNextPage ? 'Loading…' : 'Load older events'}</button>}
      <StatusTape left={`Showing ${events.length} events${history ? ' · Live updates paused' : ''}`} />
    </>
  );
}
export function EventReplay() {
  const { rfqId } = useParams();
  const navigate = useNavigate();
  const rfqs = useDeskHistory('rfqs', 'replay');
  const replay = useQuery({
    queryKey: ['event-replay', rfqId],
    queryFn: () => api.eventReplay(rfqId!),
    enabled: Boolean(rfqId),
    refetchInterval: query => {
      const current = query.state.data?.rfq;
      return current?.expiry_pending || ['OPEN', 'QUOTING'].includes(current?.status) ? 2000 : false;
    }
  });

  useEffect(() => {
    if (rfqId || !rfqs.rows.length) return;
    const preferred = rfqs.rows.find(r => r.status === 'EXECUTED') ?? rfqs.rows[0];
    navigate(`/replay/${preferred.id}`, { replace: true });
  }, [navigate, rfqId, rfqs.rows]);

  if (replay.isError) return <RequestError error={replay.error} />;
  const rfq = replay.data?.rfq ?? {};
  const events = replay.data?.events ?? [];
  const phaseOrder = replay.data?.phase_order ?? ['RFQ', 'QUOTES_RECEIVED', 'EXECUTION', 'ANALYTICS', 'AUDIT'];
  const phaseCounts = Object.fromEntries(phaseOrder.map((phase: string) => [phase, events.filter((event: AnyRecord) => event.phase === phase).length]));

  return (
    <>
      <section className="metric-grid">
        <Metric label="Replay RFQ" value={shortId(rfq.id ?? rfqId)} color="blue" />
        <Metric label="Status" value={rfq.status ?? '--'} color={rfq.status === 'EXECUTED' ? 'green' : undefined} />
        <Metric label="Security" value={rfq.ticker ?? '--'} />
        <Metric label="Events" value={events.length} color="orange" />
      </section>
      <div className="grid-12 replay" style={{ flex: 1, minHeight: 590 }}>
        <section className="panel-low" style={{ gridColumn: 'span 3', overflow: 'auto' }}>
          <div className="panel-header"><span className="label">Replay Source</span></div>
          <HistoryTools history={rfqs} />
          {rfqs.query.isSuccess && !rfqs.rows.length && <div className="empty">No matching RFQs.</div>}
          <table className="table">
            <thead><tr><th>RFQ</th><th>Status</th><th>Bond</th></tr></thead>
            <tbody>{rfqs.rows.map(row => (
              <tr key={row.id} onClick={() => navigate(`/replay/${row.id}`)} style={{ cursor: 'pointer', background: row.id === rfqId ? 'var(--surface)' : undefined }}>
                <td><Link to={`/replay/${row.id}`} className="mono" onClick={event => event.stopPropagation()} style={{ color: 'var(--blue-soft)' }}>{shortId(row.id)}</Link></td>
                <td><span className={`badge ${statusTone(row.status)}`}>{row.status}</span></td>
                <td className="mono">{row.bond_code ?? row.ticker}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <section className="panel" style={{ gridColumn: 'span 3', padding: 18 }}>
          <div className="label">Lifecycle Coverage</div>
          <div style={{ display: 'grid', gap: 12, marginTop: 18 }}>
            {phaseOrder.map((phase: string, index: number) => (
              <div key={phase} className="panel-low" style={{ padding: 12, borderColor: phaseCounts[phase] ? 'var(--border)' : '#5b3d29' }}>
                <div className="mono" style={{ color: phaseCounts[phase] ? 'var(--blue-soft)' : 'var(--orange)', fontSize: 18 }}>{String(index + 1).padStart(2, '0')}</div>
                <div className={`badge ${phaseTone(phase)}`}>{phase}</div>
                <div className="mono" style={{ color: 'var(--muted)', marginTop: 8 }}>{phaseCounts[phase] ?? 0} EVENTS</div>
              </div>
            ))}
          </div>
        </section>
        <section className="panel-low" style={{ gridColumn: 'span 6', overflow: 'auto' }}>
          <div className="panel-header">
            <span className="label">Replay Timeline</span>
            <span className="mono">{rfq.bond_code ?? '--'} // {money(rfq.quantity, true)} // {rfq.side ?? '--'}</span>
          </div>
          <div style={{ padding: 18, display: 'grid', gap: 12 }}>
            {events.map((event: AnyRecord) => (
              <div key={`${event.sequence}-${event.entity_id}`} className="panel-low" style={{ padding: 14 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ color: 'var(--muted-2)' }}>#{String(event.sequence).padStart(2, '0')}</span>
                    <span className={`badge ${phaseTone(event.phase)}`}>{event.phase}</span>
                    <span className="badge">{event.event_type}</span>
                  </div>
                  <span className="mono" style={{ color: 'var(--muted)' }}>{localTime(event.occurred_at)}</span>
                </div>
                <div className="mono" style={{ color: 'var(--text)', fontSize: 14 }}>{event.summary}</div>
                <div className="mono" style={{ color: 'var(--muted)', marginTop: 6 }}>
                  {event.entity_type} {shortId(event.entity_id)} // {event.actor}
                </div>
                <details><summary>Event data</summary><pre className="mono" style={{ whiteSpace: 'pre-wrap', color: 'var(--muted)', fontSize: 11, margin: '10px 0 0' }}>{JSON.stringify(event.payload, null, 2)}</pre></details>
              </div>
            ))}
            {!replay.isLoading && rfqId && events.length === 0 ? (
              <div className="panel-low" style={{ padding: 20, color: 'var(--muted)' }}>
                No audit-backed replay events found for this RFQ yet.
              </div>
            ) : null}
          </div>
        </section>
      </div>
      <StatusTape left={`Replay loaded ${events.length} lifecycle events`} />
    </>
  );
}
export function Docs() {
  return (
    <section className="panel" style={{ padding: 28, flex: 1 }}>
      <h1 className="mono">Desk guide</h1>
      <p>Start with a <Link to="/rfq/new">new RFQ</Link>. The UST-10Y-2036 demo uses fixed dealer spreads and delays.</p>
      <p>Choose another bond to see how inventory and trade direction affect pricing. Select a quote to execute it, then open the audit timeline to replay the trade.</p>
      <p><Link to="/replay">Event replay</Link> · <Link to="/quality">Execution quality</Link> · <a href="https://github.com/Taz33m/BondWorks/tree/main/docs">Repository documentation</a></p>
      <h2>Read the execution report</h2>
      <p>The board ranks lower offers first for buys and higher bids first for sells. An earlier response wins a price tie. For a different choice, record your rationale before execution.</p>
      <p>On the report, compare the trade against every eligible price. A quote received after the decision or expired before it cannot affect the result. Download the original numbers as JSON.</p>
      <p>For example, on a $5 million buy, paying 101.203878 instead of 101.182641 costs $1,061.85 more. Prices are per $100 face value.</p>
    </section>
  );
}
