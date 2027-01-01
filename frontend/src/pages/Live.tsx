import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { TimerReset } from 'lucide-react';
import { api, type AnyRecord } from '../lib/api';
import { boardTime, countdown, quoteBoard } from '../lib/quotes';
import { bps, money, ms, pct, px } from '../lib/format';
import { useLiveRfq } from '../lib/useLiveRfq';
import { Loading, Metric, RequestError, statusTone, shortId } from '../shared';

// The same indicative comparison is shown on the board and again before confirmation.
function costAboveBest(quote: AnyRecord, best: AnyRecord) {
  return Math.abs(quote.price - best.price) * quote.quantity / 100;
}

const rationaleReasons = [
  ['FASTER_RESPONSE', 'Faster response'],
  ['RELATIONSHIP_COVERAGE', 'Relationship / coverage'],
  ['SETTLEMENT_RELIABILITY', 'Settlement reliability'],
  ['SIZE_CAPACITY', 'Larger size capacity'],
  ['NEGOTIATED_IMPROVEMENT', 'Price improvement negotiated'],
  ['OTHER', 'Other']
];

export function LiveRfq() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rfq = useQuery({
    queryKey: ['rfq', id],
    queryFn: ({ signal }) => api.board(id!, signal),
    enabled: Boolean(id),
    refetchInterval: query => ['EXECUTED', 'EXPIRED', 'CANCELLED'].includes(query.state.data?.status) ? false : 2500
  });
  const quotes: AnyRecord[] = rfq.data?.quotes ?? [];
  const [targetId, setTargetId] = useState<string | null>(null);
  const now = boardTime(rfq.data, useClock());
  const { open, rows, best, active } = quoteBoard(rfq.data, quotes, now);
  const connected = useLiveRfq(open ? id : undefined);
  const rationaleTarget = active.find(q => q.id === targetId);
  const responseRate = `${new Set(quotes.map(q => q.dealer)).size} / ${rows.length} DEALERS`;
  const dispersion = quoteDispersion(active, rfq.data?.mid_price);
  const refresh = () => {
    for (const key of ['rfq', 'event-replay']) {
      void queryClient.invalidateQueries({ queryKey: [key, id] });
    }
    void queryClient.invalidateQueries({ queryKey: ['rfqs'] });
  };
  const cancel = useMutation({
    mutationFn: () => api.cancel(id!),
    onSuccess: data => queryClient.setQueryData(['rfq', id], (previous: AnyRecord | undefined) => ({
      ...previous, ...data, sampledAt: performance.now()
    })),
    onSettled: refresh
  });
  const execute = useMutation({
    mutationFn: ({ quote, rationale, key }: { quote: AnyRecord; rationale?: AnyRecord; key: string }) =>
      api.execute(id!, { quote_id: quote.id, ...rationale }, key),
    // Reuse the same idempotency key if the response was lost.
    retry: (count, error) => count === 0 && error instanceof TypeError,
    onSuccess: trade => {
      for (const name of ['trades', 'dashboard', 'execution-quality', 'dealer-performance']) {
        void queryClient.invalidateQueries({ queryKey: [name] });
      }
      navigate(`/trades/${trade.trade_id}`);
    },
    onError: (error: Error & { code?: string }, { quote }) => {
      setTargetId(error.code === 'BEST_EXECUTION_RATIONALE_REQUIRED' ? quote.id : null);
    },
    onSettled: refresh
  });
  const busy = execute.isPending || cancel.isPending;
  function executeQuote(quote: AnyRecord, rationale?: AnyRecord) {
    if (!busy && open && !rfq.isError) {
      execute.mutate({ quote, rationale: { ...rationale, expected_best_quote_id: best?.id }, key: crypto.randomUUID() });
    }
  }

  if (rfq.isLoading) return <Loading />;
  if (rfq.isError && !rfq.data) return <RequestError error={rfq.error} />;
  const displayStatus = !open && ['OPEN', 'QUOTING'].includes(rfq.data?.status) ? 'EXPIRED' : rfq.data?.status;

  const ticket = rfq.data!;
  const disabled = busy || rfq.isError;
  const remaining = Math.max(0, Date.parse(ticket.expires_at) - now);
  const worstCost = best ? costAboveBest(active[active.length - 1], best) : 0;
  const sorted = [...active, ...rows.filter(row => row.status !== 'ACTIVE')];
  return <>
    <section className="panel instrument">
      <div><div className="label">RFQ {shortId(ticket.id)} · {ticket.bond_code === 'UST-10Y-2036' ? 'Scripted demo' : 'Inventory model'}</div>
        <h2>{ticket.bond_code} <span className={'badge ' + (ticket.side === 'SELL' ? 'red' : '')}>{ticket.side}</span> {money(ticket.quantity, true)}</h2>
        <span className="mono">Mid {px(ticket.mid_price)} · Yield {pct(ticket.mid_yield,2)} · Settle {ticket.settlement_date}</span>
      </div>
      {open ? <div className="report-controls">
        <div className={'timer mono' + (remaining < 10000 ? ' urgent' : '')}>
          <TimerReset size={17} /> {countdown(ticket.expires_at, now)}
          <progress aria-label="Seconds remaining" value={remaining / 1000} max={ticket.time_in_force_seconds} />
        </div>
        <button className="action" disabled={busy} onClick={() => cancel.mutate()}>Cancel RFQ</button>
      </div> : <div className="report-controls">
        <span className={'badge ' + statusTone(displayStatus)}>{displayStatus}</span>
        <Link className="action" to={'/replay/' + id}>Replay ↗</Link>
        {ticket.trade_id && <Link className="action primary" to={'/trades/' + ticket.trade_id}>Execution report ↗</Link>}
      </div>}
    </section>
    <div className="metric-grid">
      <Metric label={ticket.side === 'BUY' ? 'Best offer' : 'Best bid'} value={best ? Number(best.price).toFixed(6) : '—'} color="green" />
      <Metric label="Leading dealer" value={best?.dealer ?? '—'} color="blue" />
      <Metric label="Quote dispersion" value={bps(dispersion)} />
      <Metric label="Active prices" value={active.length} />
    </div>
    <section className="panel">
      <div className="panel-header"><h2>Dealer quotes</h2><span className="label">{responseRate}</span></div>
      <div className="scroll-table"><table className="table board">
        <thead><tr><th>Dealer</th><th>Status</th>
          {['Price','Yield','Spread','Response','Expires','Est. cost vs best','Action'].map(h => <th key={h} className="right">{h}</th>)}
        </tr></thead>
        <tbody>{sorted.map(row => {
          const leading = row.id != null && row.id === best?.id;
          const canTrade = row.status === 'ACTIVE';
          const cost = canTrade && best ? costAboveBest(row, best) : null;
          return <tr key={row.dealer} className={leading ? 'best' : canTrade || row.status === 'EXECUTED' ? '' : 'faded'}>
            <td><b>{row.dealer}</b></td>
            <td title={row.quote_reason}><span className={'badge ' + (leading || row.status === 'EXECUTED' ? 'green' : canTrade ? '' : 'muted')}>{leading ? 'BEST' : row.status}</span></td>
            <td data-label="Price" className="right mono">{row.price != null ? Number(row.price).toFixed(6) : '—'}</td>
            <td data-label="Yield" className="right mono">{pct(row.yield_value)}</td>
            <td data-label="Spread" className="right mono">{bps(row.spread_bps)}</td>
            <td data-label="Response" className="right mono" title={row.id ? 'Model delay ' + ms(row.latency_ms) : undefined}>
              {ms(row.observed_latency_ms)}
            </td>
            <td data-label="Expires" className="right mono">{canTrade ? countdown(row.expires_at, now) : '—'}</td>
            <td data-label="Cost vs best" className="right mono">
              {cost == null ? '—' : <div className="cost">
                <i style={{ width: (worstCost ? 100 * cost / worstCost : 0) + '%' }} />{money(cost)}
              </div>}
            </td>
            <td className="right">{canTrade ? <button className={'action ' + (leading ? 'green' : '')}
              disabled={disabled} aria-label={'Execute ' + row.dealer}
              onClick={() => leading ? executeQuote(row) : setTargetId(row.id)}>Execute</button> : '—'}</td>
          </tr>;
        })}</tbody>
      </table></div>
      <footer className="footer-tape">
        <span>{ticket.side === 'SELL' ? 'Higher bids first' : 'Lower offers first'} · First response breaks ties</span>
        <span>Avg. response {ms(avg(active.map(q => Number(q.observed_latency_ms))))}</span>
        <span>{!open ? displayStatus : connected ? '● Live updates' : 'Polling'}</span>
      </footer>
    </section>
    {(execute.error || cancel.error || rfq.error) && !rationaleTarget &&
      <RequestError error={(execute.error ?? cancel.error ?? rfq.error)!} />}
    {rationaleTarget && <RationaleModal quote={rationaleTarget} best={best} busy={disabled}
      onClose={() => { setTargetId(null); execute.reset(); }}
      onSubmit={r => executeQuote(rationaleTarget, r)} />}
  </>;
}

type RationaleProps = { quote: AnyRecord; best: AnyRecord; busy: boolean; onClose: () => void; onSubmit: (body: AnyRecord) => void };

function RationaleModal({ quote, best, busy, onClose, onSubmit }: RationaleProps) {
  const [reason, setReason] = useState('');
  const [text, setText] = useState('');
  const [confirmedBest] = useState(best.id);
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const modal = ref.current!;
    modal.showModal();
    return () => modal.close();
  }, []);
  const changed = best.id !== confirmedBest;
  const needsDetail = reason === 'OTHER';
  const cost = costAboveBest(quote, best);
  return <dialog className="modal" ref={ref} onCancel={onClose} aria-labelledby="reason-title">
    <div className="panel-header"><h2 id="reason-title">Execution rationale</h2></div>
    <div className="decision">
      {changed ? <p role="alert">The leading quote changed. Close this window and review the new prices.</p> : <>
        <p>Choosing <b>{quote.dealer}</b> over <b>{best.dealer}</b> costs approximately <b>{money(cost)}</b> more.</p>
        <fieldset><legend className="label">Reason for this choice</legend>
          {rationaleReasons.map(([code,label]) => <label key={code}>
            <input name="reason" type="radio" checked={reason === code} onChange={() => setReason(code)} />{label}
          </label>)}
        </fieldset>
        <label className="label" htmlFor="reason-details">
          Additional details {needsDetail ? '(required)' : '(optional)'} · {text.length}/1000
        </label>
        <textarea id="reason-details" className="input" required={needsDetail} maxLength={1000}
          placeholder={needsDetail ? 'Explain why you chose this quote' : 'Add context to the execution record'}
          value={text} onChange={e => setText(e.target.value)} />
      </>}
      <div className="report-controls">
        <button className="action" onClick={onClose}>Cancel</button>
        {!changed && <button className="action primary" disabled={busy || !reason || (needsDetail && !text.trim())}
          onClick={() => onSubmit({ reason_code: reason, reason_text: text.trim() })}>Submit and execute</button>}
      </div>
    </div>
  </dialog>;
}

function useClock() {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  return now;
}

function quoteDispersion(quotes: AnyRecord[], mid: unknown) {
  if (quotes.length < 2 || !mid) return null;
  const prices = quotes.map(q => Number(q.price));
  return Math.abs(Math.max(...prices) - Math.min(...prices)) / Number(mid) * 10000;
}

function avg(values: number[]) {
  const valid = values.filter(Number.isFinite);
  return valid.length ? valid.reduce((a, b) => a + b, 0) / valid.length : null;
}
