import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import {
  Activity,
  BriefcaseBusiness,
  FileText,
  History,
  LayoutGrid,
  ListTree,
  LogIn,
  LogOut,
  PlusSquare,
  Search,
  Send,
  ShieldCheck,
  Shuffle,
  TimerReset
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from 'recharts';
import { api, AnyRecord, clearToken, setToken, token } from './lib/api';
import { bps, localTime, money, ms, parseQuantity, pct, px, utc } from './lib/format';
import { countdown, quoteBoard } from './lib/quotes';
import { exportAudit } from './lib/audit';
import { useLiveRfq } from './lib/useLiveRfq';

const demoBondCode = 'UST-10Y-2036';
const rationaleReasons = [
  ['FASTER_RESPONSE', 'Faster response'],
  ['RELATIONSHIP_COVERAGE', 'Relationship / coverage'],
  ['SETTLEMENT_RELIABILITY', 'Settlement reliability'],
  ['SIZE_CAPACITY', 'Larger size capacity'],
  ['NEGOTIATED_IMPROVEMENT', 'Price improvement negotiated'],
  ['OTHER', 'Other']
];

function App() {
  const [authToken, setAuthToken] = useState(() => token());
  const queryClient = useQueryClient();
  useEffect(() => {
    const sync = () => {
      if (token() !== authToken) {
        queryClient.clear();
        setAuthToken(token());
      }
    };
    window.addEventListener('bondworks:logout', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('bondworks:logout', sync);
      window.removeEventListener('storage', sync);
    };
  }, [authToken, queryClient]);

  return (
    <Routes>
      <Route path="/login" element={authToken ? <Navigate to="/dashboard" replace /> : <Login onLogin={setAuthToken} />} />
      <Route path="/*" element={authToken ? <Shell onLogout={() => { queryClient.clear(); setAuthToken(null); }} /> : <Navigate to="/login" replace />} />
    </Routes>
  );
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const location = useLocation();
  const user = useQuery({ queryKey: ['current-user'], queryFn: api.currentUser });
  const navigate = useNavigate();
  const active = location.pathname.startsWith('/rfq/new') ? 'new'
    : location.pathname.startsWith('/rfqs') ? 'rfqs'
    : location.pathname.startsWith('/rfq/') ? 'rfqs'
    : location.pathname.startsWith('/quality') ? 'quality'
    : location.pathname.startsWith('/trades') ? 'trades'
    : location.pathname.startsWith('/dealers') ? 'dealers'
    : location.pathname.startsWith('/audit') ? 'audit'
    : location.pathname.startsWith('/replay') ? 'replay'
    : location.pathname.startsWith('/docs') ? 'docs'
    : 'dashboard';

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">BW</div>
        <NavIcon to="/dashboard" id="dashboard" active={active} icon={<LayoutGrid size={20} />} label="Dash" />
        <NavIcon to="/rfq/new" id="new" active={active} icon={<PlusSquare size={20} />} label="New" />
        <NavIcon to="/rfqs" id="rfqs" active={active} icon={<ListTree size={20} />} label="RFQs" />
        <NavIcon to="/quality" id="quality" active={active} icon={<Activity size={20} />} label="Quality" />
        <NavIcon to="/trades" id="trades" active={active} icon={<Shuffle size={20} />} label="Trades" />
        <NavIcon to="/dealers" id="dealers" active={active} icon={<BriefcaseBusiness size={20} />} label="Dealers" />
        <NavIcon to="/audit" id="audit" active={active} icon={<History size={20} />} label="Audit" />
        <NavIcon to="/replay" id="replay" active={active} icon={<TimerReset size={20} />} label="Replay" />
        <div style={{ marginTop: 'auto' }} />
        <NavIcon to="/docs" id="docs" active={active} icon={<FileText size={20} />} label="Docs" />
      </aside>
      <header className="topbar">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <div className="topbar-title">BondWorks Lite // {topbarLabel(active)}</div>
          <div style={{ width: 1, height: 18, background: 'var(--border)' }} />
          <div className="terminal-tabs">
            <span className="active">SESSION_ACTIVE</span>
            <span>SIMULATED MARKET</span>
            <span>SIM_TRACE</span>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <div style={{ width: 1, height: 24, background: 'var(--border)' }} />
          <span className="mono" style={{ fontSize: 11, color: 'var(--text)' }}>{user.data?.name ?? 'Demo session'}</span>
          <div style={{ width: 26, height: 26, background: 'var(--surface-high)', color: 'var(--blue-soft)', display: 'grid', placeItems: 'center', fontWeight: 900 }}>{user.data?.name?.split(' ').map((word: string) => word[0]).join('')}</div>
          <button
            className="icon-action"
            title="Log out"
            onClick={() => {
              clearToken();
              onLogout();
              navigate('/login', { replace: true });
            }}
          >
            <LogOut size={16} />
          </button>
        </div>
      </header>
      <main className="page">
        <Routes>
          <Route path="/" element={<Navigate to="/dashboard" replace />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/rfqs" element={<RfqBlotter />} />
          <Route path="/rfq/new" element={<NewRfq />} />
          <Route path="/rfq/demo" element={<Navigate to="/rfqs" replace />} />
          <Route path="/rfq/:id" element={<LiveRfq />} />
          <Route path="/quality" element={<ExecutionQualityDashboard />} />
          <Route path="/trades" element={<Trades />} />
          <Route path="/trades/:id" element={<TradeAnalytics />} />
          <Route path="/dealers" element={<DealerPerformance />} />
          <Route path="/audit" element={<AuditLog />} />
          <Route path="/replay" element={<EventReplay />} />
          <Route path="/replay/:rfqId" element={<EventReplay />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </main>
    </div>
  );
}

function NavIcon({ to, id, active, icon, label }: { to: string; id: string; active: string; icon: JSX.Element; label: string }) {
  return (
    <Link className={`nav-item ${active === id ? 'active' : ''}`} to={to} title={label}>
      {icon}
    </Link>
  );
}

function topbarLabel(active: string) {
  return {
    dashboard: 'Institutional Terminal',
    new: 'New RFQ Ticket',
    rfqs: 'RFQ Blotter',
    quality: 'Execution Quality',
    trades: 'Analytics',
    dealers: 'Dealer Analytics',
    audit: 'Audit Log',
    replay: 'Event Replay',
    docs: 'Docs'
  }[active] ?? 'Terminal';
}

function Login({ onLogin }: { onLogin: (next: string) => void }) {
  const navigate = useNavigate();
  const login = useMutation({
    mutationFn: (email: string) => api.demoLogin(email),
    onSuccess: data => {
      setToken(data.token);
      onLogin(data.token);
      navigate('/dashboard', { replace: true });
    }
  });
  return (
    <div className="login-shell">
      <section className="modal login-panel">
        <div className="topbar-title" style={{ marginBottom: 12 }}>BondWorks Lite // Demo Login</div>
        <h1 style={{ margin: '0 0 8px', fontSize: 30, lineHeight: 1.15, fontWeight: 700 }}>Fixed-Income RFQ Workstation</h1>
        <p style={{ color: 'var(--muted)', marginBottom: 22 }}>Simulated dealer liquidity, execution analytics, and audit-ready trade lifecycle.</p>
        <div style={{ display: 'grid', gap: 10 }}>
          {[
            ['trader@demo.com', 'CONTINUE AS TRADER'],
            ['dealer@demo.com', 'CONTINUE AS DEALER'],
            ['admin@demo.com', 'CONTINUE AS ADMIN']
          ].map(([email, label]) => (
            <button className="action primary" style={{ height: 44 }} key={email} disabled={login.isPending} onClick={() => login.mutate(email)}>
              <LogIn size={16} style={{ verticalAlign: 'middle', marginRight: 8 }} />
              {login.isPending ? 'AUTHENTICATING...' : label}
            </button>
          ))}
        </div>
        {login.error ? <div className="login-error">{login.error.message}</div> : null}
      </section>
    </div>
  );
}

function RfqBlotter() {
  const rfqs = useQuery({ queryKey: ['rfqs'], queryFn: api.rfqs, refetchInterval: 3500 });
  const rows = rfqs.data ?? [];
  const activeCount = rows.filter(r => ['OPEN', 'QUOTING'].includes(String(r.status))).length;

  if (rfqs.isError) return <RequestError error={rfqs.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="RFQs On Blotter" value={rows.length} color="blue" />
        <Metric label="Active RFQs" value={activeCount} color={activeCount ? 'green' : undefined} />
        <Metric label="Executed" value={rows.filter(r => r.status === 'EXECUTED').length} />
        <Metric label="Expired / Cancelled" value={rows.filter(r => ['EXPIRED', 'CANCELLED'].includes(String(r.status))).length} color="orange" />
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <div className="panel-header">
          <span className="label">RFQ Blotter</span>
          <Link className="action primary" to="/rfq/new" style={{ display: 'inline-flex', alignItems: 'center', height: 28 }}>New RFQ</Link>
        </div>
        <table className="table">
          <thead>
            <tr>
              <th>RFQ ID</th>
              <th>Security</th>
              <th>Side</th>
              <th className="right">Size</th>
              <th>Status</th>
              <th className="right">Best Px</th>
              <th>Created</th>
              <th>Expires</th>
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
                <td className="mono">{localTime(r.created_at)}</td>
                <td className="mono">{localTime(r.expires_at)}</td>
                <td className="right"><Link className="action" to={`/rfq/${r.id}`}>Open</Link></td>
              </tr>
            ))}
            {!rfqs.isLoading && rows.length === 0 ? (
              <tr>
                <td colSpan={9} style={{ height: 140, textAlign: 'center', color: 'var(--muted)' }}>
                  No RFQs on the blotter. Create a new request to start quote competition.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </section>
      <StatusTape left={`RFQ blotter refreshed ${rows.length} records`} />
    </>
  );
}

function NewRfq() {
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
  const [bondId, setBondId] = useState<string>('');
  const selectedBond = bonds.data?.find(b => b.id === (bondId || defaultBond?.id));
  const [selectedDealers, setSelectedDealers] = useState<string[] | null>(null);
  const validSize = quantity !== null;
  const recs = useQuery({
    queryKey: ['recommendations', selectedBond?.id, side, quantity],
    queryFn: () => api.recommendations(selectedBond!.id, side, quantity!),
    enabled: Boolean(selectedBond?.id) && validSize
  });
  const effectiveDealers = (recs.data ?? [])
    .map(dealer => dealer.id as string)
    .filter(id => selectedDealers === null || selectedDealers.includes(id));
  const prints = useQuery({
    queryKey: ['market-prints', selectedBond?.id],
    queryFn: () => api.marketPrints(selectedBond!.id),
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
      <div className="grid-12" style={{ flex: 1, minHeight: 800 }}>
        <section className="panel" style={{ gridColumn: 'span 8', display: 'flex', flexDirection: 'column' }}>
          <div className="panel-header">
            <span className="label">Request For Quote Entry</span>
            <span className="mono" style={{ fontSize: 10, color: 'var(--muted-2)' }}>DEMO · {selectedBond?.code ?? '--'}</span>
          </div>
          <div style={{ padding: 30, display: 'grid', gap: 26, overflow: 'auto' }}>
            <div className="field">
              <label className="label">Instrument</label>
              <select className="select" value={selectedBond?.id ?? ''} onChange={e => setBondId(e.target.value)}>
                {bonds.data?.map(b => <option key={b.id} value={b.id}>{b.ticker} // {b.code}{b.code === demoBondCode ? ' · Scripted demo' : ''}</option>)}
              </select>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 20 }}>
              <div className="field">
                <label className="label">Side</label>
                <div className="side-toggle">
                  <button className={side === 'BUY' ? 'active buy' : ''} onClick={() => setSide('BUY')}>BUY</button>
                  <button className={side === 'SELL' ? 'active sell' : ''} onClick={() => setSide('SELL')}>SELL</button>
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
                <select className="select" value={tif} onChange={e => setTif(Number(e.target.value))}>
                  <option value={30}>30s</option>
                  <option value={60}>60s</option>
                  <option value={90}>90s</option>
                </select>
              </div>
              <div className="field">
                <label className="label">Settlement</label>
                <input className="input mono" type="date" value={settlement} onChange={e => setSettlement(e.target.value)} />
              </div>
            </div>
            <section className="panel-low">
              <div className="panel-header">
                <span className="label">Recommended Dealers</span>
                <span className="mono" style={{ fontSize: 11, color: 'var(--blue-soft)' }}>{effectiveDealers.length} SELECTED // TIF {tif}s</span>
              </div>
              <table className="table">
                <tbody>
                  {!validSize && <tr><td colSpan={4}>Enter a positive dollar amount with up to two decimal places.</td></tr>}
                  {validSize && recs.isPending && <tr><td colSpan={4}>Loading dealers…</td></tr>}
                  {recs.isError && <tr><td colSpan={4}>Could not load dealers. <button onClick={() => recs.refetch()}>Retry</button></td></tr>}
                  {recs.data?.length === 0 && <tr><td colSpan={4}>No dealers available for this bond.</td></tr>}
                  {recs.data?.map(rec => (
                    <tr key={rec.id}>
                      <td className="mono" style={{ width: 70, color: 'var(--text)' }}>{rec.code}</td>
                      <td className="mono" style={{ width: 70, color: Number(rec.score) >= 85 ? 'var(--green)' : 'var(--blue-soft)' }}>{rec.score}</td>
                      <td>{rec.rationale}</td>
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
            <button className="action primary" style={{ height: 56, fontSize: 15, letterSpacing: '0.08em' }} disabled={!selectedBond || !validSize || !settlement || !effectiveDealers.length || create.isPending} onClick={() => create.mutate()}>
              SUBMIT RFQ <Send size={18} style={{ verticalAlign: 'middle', marginLeft: 10 }} />
            </button>
            {create.error ? <div className="badge red">{create.error.message}</div> : null}
          </div>
        </section>
        <aside className="panel-low" style={{ gridColumn: 'span 4', display: 'flex', flexDirection: 'column' }}>
          <div className="panel-header"><span className="label">Instrument Intelligence</span></div>
          <div style={{ padding: 22 }}>
            <h2 className="mono" style={{ margin: 0, fontSize: 24 }}>{selectedBond?.ticker ?? '--'}</h2>
            <p className="mono" style={{ color: 'var(--muted-2)', fontSize: 12 }}>{selectedBond?.issuer} // Demo ID {selectedBond?.cusip_like_id}</p>
            <div className="metric-grid" style={{ gridTemplateColumns: '1fr 1fr', marginTop: 20 }}>
              <Metric label="Mid Price" value={px(selectedBond?.mid_price)} />
              <Metric label="Mid Yield" value={pct(selectedBond?.mid_yield, 2)} color="blue" />
              <Metric label="Rating" value={selectedBond?.rating ?? '--'} color="green" />
              <Metric label="Est. Notional" value={money(validSize && selectedBond ? (Number(selectedBond.mid_price) / 100) * quantity : null)} />
            </div>
          </div>
          <div className="panel-header"><span className="label">Simulated Market Tape</span><span className="badge">Seeded</span></div>
          <div style={{ overflow: 'auto' }}>
            <table className="table">
              <tbody>
                {prints.data?.slice(0, 8).map(p => (
                  <tr key={p.id}>
                    <td className="mono">{localTime(p.printed_at)}</td>
                    <td className="right mono">{money(p.quantity, true)}</td>
                    <td className="right mono">{px(p.price)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </aside>
      </div>
      <StatusTape />
    </>
  );
}

function LiveRfq() {
  const { id } = useParams();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const rfq = useQuery({ queryKey: ['rfq', id], queryFn: () => api.rfq(id!), enabled: Boolean(id), refetchInterval: 3000 });
  const quotes = useQuery({ queryKey: ['quotes', id], queryFn: () => api.quotes(id!), enabled: Boolean(id), refetchInterval: 2500 });
  const [targetId, setTargetId] = useState<string | null>(null);
  const now = useClock();
  const { open, rows, best, active } = quoteBoard(rfq.data, quotes.data ?? [], now);
  const connected = useLiveRfq(open ? id : undefined);
  const rationaleTarget = active.find(q => q.id === targetId);
  const responseRate = `${new Set(quotes.data?.map(q => q.dealer)).size} / ${rows.length} DEALERS`;
  const dispersion = quoteDispersion(active, rfq.data?.mid_price);
  const refresh = () => {
    for (const key of ['rfq', 'quotes', 'event-replay']) {
      void queryClient.invalidateQueries({ queryKey: [key, id] });
    }
    void queryClient.invalidateQueries({ queryKey: ['rfqs'] });
  };
  const cancel = useMutation({
    mutationFn: () => api.cancel(id!),
    onSuccess: data => queryClient.setQueryData(['rfq', id], data),
    onSettled: refresh
  });
  const execute = useMutation({
    mutationFn: ({ quote, rationale, key }: { quote: AnyRecord; rationale?: AnyRecord; key: string }) =>
      api.execute(id!, { quote_id: quote.id, ...rationale }, key),
    // Reuse the same idempotency key if the response was lost.
    retry: (count, error) => count === 0 && error instanceof TypeError,
    onSuccess: trade => navigate(`/trades/${trade.trade_id}`),
    onError: (error: Error & { code?: string }, { quote }) => {
      setTargetId(error.code === 'BEST_EXECUTION_RATIONALE_REQUIRED' ? quote.id : null);
    },
    onSettled: refresh
  });
  const busy = execute.isPending || cancel.isPending;
  function executeQuote(quote: AnyRecord, rationale?: AnyRecord) {
    if (!busy && open) execute.mutate({ quote, rationale, key: crypto.randomUUID() });
  }

  if (rfq.isLoading) return <Loading />;
  if (rfq.isError && !rfq.data) return <RequestError error={rfq.error} />;
  const displayStatus = !open && ['OPEN', 'QUOTING'].includes(rfq.data?.status) ? 'EXPIRED' : rfq.data?.status;

  return (
    <>
      <section className="panel" style={{ minHeight: 104, display: 'grid', gridTemplateColumns: '2fr 3fr 3fr 2fr', alignItems: 'center' }}>
        <div style={{ padding: '0 22px', borderRight: '1px solid var(--border)' }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <span className="label">RFQ ID</span><span className="mono" style={{ color: 'var(--blue-soft)' }}>{shortId(rfq.data?.id)}</span>
            <span className={`badge ${statusTone(displayStatus)}`}>{displayStatus}</span>
          </div>
          <div className="mono" style={{ color: 'var(--red)', fontSize: 24, marginTop: 12 }}><TimerReset size={20} /> {open ? countdown(rfq.data?.expires_at, now) : '00:00'}</div>
        </div>
        <div style={{ padding: '0 22px', borderRight: '1px solid var(--border)', display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 18 }}>
          <Field label={rfq.data?.bond_code === demoBondCode ? 'Security · Scripted demo' : 'Security'} value={rfq.data?.ticker} />
          <Field label="Side / Size" value={`${rfq.data?.side} ${money(rfq.data?.quantity)}`} accent={rfq.data?.side === 'BUY' ? 'var(--blue-soft)' : 'var(--red)'} />
          <Field label="Settlement" value={String(rfq.data?.settlement_date ?? '--')} />
        </div>
        <div style={{ padding: '0 22px', borderRight: '1px solid var(--border)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 18 }}>
          <Field label="Mid Price" value={px(rfq.data?.mid_price)} large />
          <Field label="Benchmark Yield" value={pct(rfq.data?.mid_yield, 2)} large />
        </div>
        <div style={{ padding: '0 22px', display: 'flex', justifyContent: 'flex-end' }}>
          <button
            className="action"
            disabled={!open || busy}
            onClick={() => cancel.mutate()}
          >
            CANCEL RFQ
          </button>
        </div>
      </section>

      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <table className="table">
          <thead>
            <tr>
              {['Dealer', 'Status', 'Price', 'Yield', 'Spread', 'Size', 'Latency', 'Action'].map(h => <th key={h} className={['Price', 'Yield', 'Spread', 'Size', 'Latency'].includes(h) ? 'right' : ''}>{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.dealer} className={`${row.best ? 'best' : ''} ${['WAITING', 'NO RESPONSE', 'EXPIRED'].includes(row.status) ? 'faded' : ''}`}>
                <td className="mono" style={{ fontWeight: 800 }}>{row.dealer}</td>
                <td title={row.quote_reason ?? ''}><span className={`badge ${row.best ? 'green' : row.status === 'ACTIVE' ? '' : row.status === 'EXPIRED' ? 'red' : 'muted'}`}>{row.best ? 'BEST' : row.status}</span></td>
                <td className="right mono" style={{ color: row.best ? 'var(--green)' : undefined }}>{row.price ? px(row.price) : '--'}</td>
                <td className="right mono">{row.yield_value ? pct(row.yield_value, 3) : '--'}</td>
                <td className="right mono">{row.spread_bps ? bps(row.spread_bps) : '--'}</td>
                <td className="right mono">{row.quantity ? money(row.quantity, true) : '--'}</td>
                <td className="right mono">{row.latency_ms ? ms(row.latency_ms) : '--'}</td>
                <td className="right">
                  {row.status === 'ACTIVE'
                    ? <button className={`action ${row.best ? 'green' : ''}`} disabled={busy || quotes.isError || rfq.isError} onClick={() => row.best ? executeQuote(row) : setTargetId(row.id)}>EXECUTE</button>
                    : <span className="mono" style={{ color: 'var(--muted-2)', fontSize: 11 }}>{row.status}</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {(execute.error || cancel.error || quotes.error || rfq.error) && !rationaleTarget &&
        <RequestError error={(execute.error ?? cancel.error ?? quotes.error ?? rfq.error)!} />}
      <footer className="footer-tape">
        <span>QUOTE DISPERSION <strong style={{ color: 'var(--blue-soft)' }}>{bps(dispersion)}</strong></span>
        <span>BEST DEALER <strong style={{ color: 'var(--green)' }}>{best?.dealer ?? '--'}</strong></span>
        <span>AVG LATENCY <strong>{ms(avg(active.map(q => Number(q.latency_ms))))}</strong></span>
        <span>RESPONSE RATE <strong>{responseRate}</strong></span>
        <span>{!open ? displayStatus : connected ? 'LIVE UPDATES' : 'POLLING'}</span>
      </footer>

      <div className="metric-grid">
        <Metric label="Active Quotes" value={active.length} />
        <Metric label="Best Price" value={px(best?.price)} />
        <Metric label="Best Spread" value={bps(best?.spread_bps)} />
        <Metric label="Time in Force" value={`${rfq.data?.time_in_force_seconds ?? '--'}s`} color="blue" />
      </div>
      {rationaleTarget && <RationaleModal quote={rationaleTarget} best={best} busy={busy}
        onClose={() => { setTargetId(null); execute.reset(); }}
        onSubmit={r => executeQuote(rationaleTarget, r)} />}
    </>
  );
}

function TradeAnalytics() {
  const { id } = useParams();
  const trade = useQuery({ queryKey: ['trade', id], queryFn: () => api.trade(id!), enabled: Boolean(id) });
  const quotes = useQuery({ queryKey: ['quotes', trade.data?.rfq_id], queryFn: () => api.quotes(trade.data!.rfq_id), enabled: Boolean(trade.data?.rfq_id) });
  const replay = useQuery({ queryKey: ['event-replay', trade.data?.rfq_id], queryFn: () => api.eventReplay(trade.data!.rfq_id), enabled: Boolean(trade.data?.rfq_id) });
  const timeline: AnyRecord[] = replay.data?.events ?? [];
  const analytics = trade.data?.analytics ?? {};
  const quoteChart = quotes.data?.map(q => ({ dealer: q.dealer, price: Number(q.price), latency: Number(q.latency_ms), status: q.status })) ?? [];

  if (trade.isLoading) return <Loading />;
  if (trade.isError) return <RequestError error={trade.error} />;
  return (
    <>
      <section className="metric-grid" style={{ gridTemplateColumns: 'repeat(8, 1fr)' }}>
        <Metric label="Trade ID" value={shortId(trade.data?.id)} />
        <Metric label="RFQ" value={shortId(trade.data?.rfq_id)} />
        <Metric label="Status" value="EXECUTED" color="green" />
        <Metric label="Instrument" value={trade.data?.ticker} />
        <Metric label="Size" value={money(trade.data?.quantity, true)} />
        <Metric label="Dealer" value={trade.data?.dealer} color="blue" />
        <Metric label="Price" value={px(trade.data?.execution_price)} />
        <Metric label="Time" value={localTime(trade.data?.executed_at)} />
      </section>
      <div className="grid-12" style={{ flex: 1, minHeight: 660 }}>
        <section className="panel" style={{ gridColumn: 'span 3', padding: 20 }}>
          <h2 className="label"><ShieldCheck size={14} /> Execution Quality</h2>
          <Quality label="Selected Quote Rank" value={`#${analytics.selected_quote_rank ?? '--'}`} green />
          <Quality label="Cover Price" value={px(analytics.cover_price)} />
          <Quality label="Cover Distance" value={bps(analytics.cover_distance_bps)} />
          <Quality label="Slippage" value={bps(analytics.slippage_bps)} />
          <Quality label="Spread Paid" value={bps(analytics.spread_paid_bps)} />
          <Quality label="Missed Savings" value={money(analytics.missed_savings_usd)} />
          <Quality label="Tape VWAP" value={px(analytics.tape_vwap)} />
          <Quality label="Exec vs Tape" value={bps(analytics.execution_vs_tape_bps)} />
        </section>
        <section className="panel" style={{ gridColumn: 'span 6', display: 'grid', gridTemplateRows: '1fr 1fr' }}>
          <div style={{ padding: 20 }}>
            <h2 className="label">Quote Comparison (Price)</h2>
            <ResponsiveContainer width="100%" height={220}>
              <BarChart data={quoteChart}>
                <CartesianGrid stroke="#2a323c" />
                <XAxis dataKey="dealer" stroke="#667280" />
                <YAxis stroke="#667280" domain={['dataMin - 0.01', 'dataMax + 0.01']} />
                <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
                <Bar dataKey="price">
                  {quoteChart.map(row => <Cell key={row.dealer} fill={row.status === 'EXECUTED' ? '#6fa782' : '#7895b2'} />)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div style={{ padding: 20, borderTop: '1px solid var(--border)' }}>
            <h2 className="label">Dealer Latency (MS)</h2>
            <ResponsiveContainer width="100%" height={210}>
              <BarChart data={quoteChart}>
                <CartesianGrid stroke="#2a323c" />
                <XAxis dataKey="dealer" stroke="#667280" />
                <YAxis stroke="#667280" />
                <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
                <Bar dataKey="latency" fill="#a6b8c9" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </section>
        <section className="panel" style={{ gridColumn: 'span 3', overflow: 'auto' }}>
          <div className="panel-header"><Link className="label" to={`/replay/${trade.data?.rfq_id}`}>Audit Timeline ↗</Link><span className="mono">{timeline.length} EVENTS</span></div>
          <div style={{ padding: 18, display: 'grid', gap: 16 }}>
            {timeline.map(event => (
              <div key={event.sequence} className="panel-low" style={{ padding: 12, borderColor: event.event_type.includes('EXECUTED') ? '#3e674c' : undefined }}>
                <div className="mono" style={{ color: 'var(--muted-2)', marginBottom: 8 }}>{localTime(event.occurred_at)}</div>
                <div className={`badge ${event.event_type.includes('EXECUTED') || event.event_type.includes('GENERATED') ? 'green' : ''}`}>{event.event_type}</div>
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', color: 'var(--muted)', fontSize: 11 }}>{JSON.stringify(event.payload, null, 2)}</pre>
              </div>
            ))}
          </div>
        </section>
      </div>
      <StatusTape />
    </>
  );
}

function AuditLog() {
  const [search, setSearch] = useState('');
  const [eventType, setEventType] = useState('ALL_EVENTS');
  const audit = useQuery({ queryKey: ['audit', search, eventType], queryFn: () => api.audit(search, eventType), refetchInterval: 2500 });
  if (audit.isError) return <RequestError error={audit.error} />;
  return (
    <>
      <section className="panel" style={{ padding: 12, display: 'flex', gap: 12, alignItems: 'center' }}>
        <div style={{ position: 'relative', width: 320 }}>
          <Search size={16} style={{ position: 'absolute', left: 12, top: 11, color: 'var(--muted-2)' }} />
          <input className="input" style={{ height: 38, paddingLeft: 38 }} placeholder="Search RFQ ID, trader, or event..." value={search} onChange={e => setSearch(e.target.value)} />
        </div>
        <select className="select" style={{ width: 220, height: 38 }} value={eventType} onChange={e => setEventType(e.target.value)}>
          {['ALL_EVENTS', 'RFQ_CREATED', 'RFQ_SENT_TO_DEALERS', 'RFQ_CANCELLED', 'RFQ_EXPIRED', 'QUOTE_RECEIVED', 'QUOTE_EXPIRED', 'QUOTE_EXECUTED', 'TRADE_CREATED', 'ANALYTICS_GENERATED', 'BEST_EXECUTION_RATIONALE_SUBMITTED', 'EXECUTION_FAILED'].map(x => <option key={x}>{x}</option>)}
        </select>
        <span className="badge green" style={{ marginLeft: 'auto' }}>Live Feed</span>
        <button className="action" disabled={!audit.data?.length} onClick={() => exportAudit(audit.data ?? [])}>CSV Export</button>
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <table className="table">
          <thead><tr><th>Timestamp (UTC)</th><th>Event Type</th><th>Entity ID</th><th>Actor</th><th>Details</th></tr></thead>
          <tbody>
            {audit.data?.map(event => (
              <tr key={event.id}>
                <td className="mono">{utc(event.created_at)}</td>
                <td><span className={`badge ${event.event_type.includes('FAILED') ? 'red' : event.event_type.includes('EXECUT') ? 'green' : ''}`}>{event.event_type}</span></td>
                <td className="mono" style={{ color: 'var(--blue-soft)' }}>{shortId(event.entity_id)}</td>
                <td className="mono">{event.actor}</td>
                <td className="mono" style={{ overflowWrap: 'anywhere', maxWidth: 520 }}>{JSON.stringify(event.payload)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <StatusTape left={`Showing ${audit.data?.length ?? 0} events`} />
    </>
  );
}

function EventReplay() {
  const { rfqId } = useParams();
  const navigate = useNavigate();
  const rfqs = useQuery({ queryKey: ['rfqs'], queryFn: api.rfqs, refetchInterval: 3500 });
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
    if (rfqId || !rfqs.data?.length) return;
    const preferred = rfqs.data.find(r => r.status === 'EXECUTED') ?? rfqs.data[0];
    navigate(`/replay/${preferred.id}`, { replace: true });
  }, [navigate, rfqId, rfqs.data]);

  if (replay.isError) return <RequestError error={replay.error} />;
  const rfq = replay.data?.rfq ?? {};
  const events = replay.data?.events ?? [];
  const phaseOrder = replay.data?.phase_order ?? ['RFQ', 'QUOTES_RECEIVED', 'EXECUTION', 'ANALYTICS', 'AUDIT'];
  const phaseCounts = Object.fromEntries(phaseOrder.map((phase: string) => [phase, events.filter((event: AnyRecord) => event.phase === phase).length]));

  if (rfqs.isError) return <RequestError error={rfqs.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="Replay RFQ" value={shortId(rfq.id ?? rfqId)} color="blue" />
        <Metric label="Status" value={rfq.status ?? '--'} color={rfq.status === 'EXECUTED' ? 'green' : undefined} />
        <Metric label="Security" value={rfq.ticker ?? '--'} />
        <Metric label="Events" value={events.length} color="orange" />
      </section>
      <div className="grid-12" style={{ flex: 1, minHeight: 590 }}>
        <section className="panel-low" style={{ gridColumn: 'span 3', overflow: 'auto' }}>
          <div className="panel-header"><span className="label">Replay Source</span><span className="mono">{rfqs.data?.length ?? 0} RFQS</span></div>
          <table className="table">
            <thead><tr><th>RFQ</th><th>Status</th><th>Bond</th></tr></thead>
            <tbody>{rfqs.data?.map(row => (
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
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
                <pre className="mono" style={{ whiteSpace: 'pre-wrap', color: 'var(--muted)', fontSize: 11, margin: '10px 0 0' }}>{JSON.stringify(event.payload, null, 2)}</pre>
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

function DealerPerformance() {
  const perf = useQuery({ queryKey: ['dealer-performance'], queryFn: api.dealerPerformance, refetchInterval: 5000 });
  const rows: AnyRecord[] = perf.data?.dealers ?? [];
  const responding = rows.filter(row => row.quotes > 0);
  const slow = responding.filter(row => row.avg_latency_ms > 1000);
  const quoteCount = rows.reduce((sum, row) => sum + row.quotes, 0);
  const invitations = perf.data?.summary?.total_rfqs_sent ?? 0;
  if (perf.isError) return <RequestError error={perf.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="Total RFQs Sent" value={perf.data?.summary?.total_rfqs_sent ?? 0} color="blue" />
        <Metric label="Aggregate Win Rate" value={`${perf.data?.summary?.aggregate_win_rate ?? 0}%`} color="blue" />
        <Metric label="Avg Quote Latency" value={ms(perf.data?.summary?.avg_execution_latency_ms)} color="orange" />
        <Metric label="Primary Counterparty" value={perf.data?.summary?.primary_counterparty ?? '--'} color="blue" />
      </section>
      <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
        <table className="table">
          <thead><tr><th>#</th><th>Dealer</th><th className="right">RFQs</th><th className="right">Quotes</th><th className="right">Win Rate</th><th className="right">Avg Spread</th><th className="right">Latency</th></tr></thead>
          <tbody>
            {rows.map((d: AnyRecord, i: number) => (
              <tr key={d.dealer}>
                <td className="mono">{String(i + 1).padStart(2, '0')}</td>
                <td className="mono" style={{ fontWeight: 800 }}>{d.dealer} {i === 0 ? <span className="badge">TOP RANK</span> : null}</td>
                <td className="right mono">{d.rfqs}</td>
                <td className="right mono">{d.quotes}</td>
                <td className="right mono">{d.win_rate}%</td>
                <td className="right mono">{d.quotes ? bps(d.avg_spread_bps) : '--'}</td>
                <td className="right mono" style={{ color: Number(d.avg_latency_ms) > 1000 ? 'var(--red)' : 'var(--green)' }}>{d.quotes ? ms(d.avg_latency_ms) : '--'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="grid-12" style={{ height: 220 }}>
        <section className="panel" style={{ gridColumn: 'span 8', padding: 18 }}>
          <div className="label">Win rate (%) and quote latency (ms)</div>
          <ResponsiveContainer width="100%" height={160}>
            <BarChart data={responding}>
              <XAxis dataKey="dealer" stroke="#667280" />
              <YAxis yAxisId="rate" unit="%" domain={[0, 100]} stroke="#7895b2" />
              <YAxis yAxisId="latency" orientation="right" width={84} unit="ms" stroke="#c49a61" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar yAxisId="rate" dataKey="win_rate" name="Win rate" unit="%" fill="#7895b2" />
              <Bar yAxisId="latency" dataKey="avg_latency_ms" name="Quote latency" unit="ms" fill="#c49a61" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Dealer responses</div>
          <p className="mono">{quoteCount} quotes from {invitations} invitations</p>
          <p className="mono">{responding.length} of {rows.length} dealers quoted</p>
          {slow.length > 0 && <span className="badge orange">Over 1s avg · {slow.map(row => row.dealer).join(' / ')}</span>}
        </section>
      </div>
    </>
  );
}

function ExecutionQualityDashboard() {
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
  const latency = (quality.data?.dealer_latency_distribution ?? []).map((row: AnyRecord) => ({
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
      <div className="grid-12" style={{ flex: 1, minHeight: 845 }}>
        <section className="panel" style={{ gridColumn: 'span 7', padding: 18 }}>
          <div className="panel-header" style={{ padding: 0, border: 0, marginBottom: 10 }}>
            <span className="label">Slippage Over Time</span>
            <span className="mono">{slippageSeries.length} TRADES</span>
          </div>
          <ResponsiveContainer width="100%" height={230}>
            <LineChart data={slippageSeries}>
              <CartesianGrid stroke="#2a323c" />
              <XAxis dataKey="time" stroke="#667280" />
              <YAxis stroke="#667280" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Line type="monotone" dataKey="slippage" stroke="#7895b2" strokeWidth={2} dot />
            </LineChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 5', padding: 18 }}>
          <div className="label">Dealer Win Rate</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={dealerWins}>
              <CartesianGrid stroke="#2a323c" />
              <XAxis dataKey="dealer" stroke="#667280" />
              <YAxis stroke="#667280" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar dataKey="win_rate" fill="#6fa782" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Quote Dispersion By Instrument Type</div>
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={dispersion}>
              <XAxis dataKey="instrument_type" stroke="#667280" />
              <YAxis stroke="#667280" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar dataKey="dispersion" fill="#7895b2" />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Dealer Latency Distribution</div>
          <ResponsiveContainer width="100%" height={210}>
            <BarChart data={latency}>
              <XAxis dataKey="dealer" stroke="#667280" />
              <YAxis stroke="#667280" />
              <Tooltip contentStyle={{ background: '#11161d', border: '1px solid #2a323c' }} />
              <Bar dataKey="avg_latency_ms" fill="#c49a61" />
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
            <span className="mono">RANK / COVER / EXECUTION PROOF</span>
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
      <StatusTape left={`Execution quality refreshed ${bestVsExecuted.length} trades`} />
    </>
  );
}

function Dashboard() {
  const dash = useQuery({ queryKey: ['dashboard'], queryFn: api.dashboard, refetchInterval: 4000 });
  const market = useQuery({ queryKey: ['market-context'], queryFn: api.marketContext });
  const metrics = dash.data?.metrics ?? {};
  const curve = market.data?.yield_curve?.map((p: AnyRecord) => ({ tenor: p.tenor, y: Number(p.rate) })) ?? [];
  const rates = Object.fromEntries((market.data?.reference_rates ?? []).map((r: AnyRecord) => [r.rate_type, r.value]));
  if (dash.isError) return <RequestError error={dash.error} />;
  return (
    <>
      <section className="metric-grid">
        <Metric label="Active RFQs" value={metrics.active_rfqs ?? 0} color="blue" />
        <Metric label="Avg Slippage" value={bps(metrics.avg_slippage_bps ?? 0)} />
        <Metric label="Dealer Hit Rate" value={`${metrics.dealer_hit_rate ?? 0}%`} color="orange" />
        <Metric label="Trades Today" value={metrics.trades_today ?? 0} />
      </section>
      <div className="grid-12" style={{ flex: 1, minHeight: 610 }}>
        <section className="panel-low" style={{ gridColumn: 'span 8', overflow: 'auto' }}>
          <div className="panel-header"><span className="label"><Activity size={14} /> Active RFQs</span><span className="mono" style={{ color: 'var(--blue-soft)' }}>Streaming {dash.data?.active_rfqs?.length ?? 0} Objects</span></div>
          <table className="table">
            <thead><tr><th>RFQ ID</th><th>Security</th><th>Side</th><th className="right">Size</th><th>Status</th><th className="right">Best Px</th></tr></thead>
            <tbody>{dash.data?.active_rfqs?.map((r: AnyRecord) => (
              <tr key={r.id}>
                <td><Link className="mono" style={{ color: 'var(--blue-soft)' }} to={`/rfq/${r.id}`}>{shortId(r.id)}</Link></td>
                <td className="mono">{r.security}</td>
                <td><span className={`badge ${r.side === 'BUY' ? '' : 'red'}`}>{r.side}</span></td>
                <td className="right mono">{money(r.quantity, true)}</td>
                <td><span className="badge orange">{r.status}</span></td>
                <td className="right mono">{px(r.best_price)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
        <section className="panel" style={{ gridColumn: 'span 4', padding: 18 }}>
          <div className="label">Yield Curve (UST)</div>
          <ResponsiveContainer width="100%" height={260}>
            <LineChart data={curve}>
              <CartesianGrid stroke="#2a323c" />
              <XAxis dataKey="tenor" stroke="#667280" />
              <YAxis stroke="#667280" domain={[3.8, 4.7]} />
              <Line type="monotone" dataKey="y" stroke="#7895b2" strokeWidth={2} dot />
            </LineChart>
          </ResponsiveContainer>
          <div className="footer-tape" style={{ marginTop: 10 }}>
            <span>SOFR {pct(rates.SOFR, 2)}</span>
            <span>EFFR {pct(rates.EFFR, 2)}</span>
            <span>REGIME {market.data?.rates_regime ?? 'Stable'}</span>
          </div>
        </section>
        <section className="panel-low" style={{ gridColumn: 'span 12', overflow: 'auto' }}>
          <div className="panel-header"><span className="label">Recent Trades</span></div>
          <table className="table">
            <tbody>{dash.data?.recent_trades?.map((t: AnyRecord) => (
              <tr key={t.id}>
                <td className="mono">{localTime(t.executed_at)}</td>
                <td className="mono">{t.security}</td>
                <td className="mono">{t.dealer}</td>
                <td><span className="badge">{t.side}</span></td>
                <td className="right mono">{money(t.quantity, true)}</td>
                <td className="right mono">{px(t.execution_price)}</td>
                <td className="right mono">{bps(t.slippage_bps)}</td>
              </tr>
            ))}</tbody>
          </table>
        </section>
      </div>
      <StatusTape />
    </>
  );
}

function Trades() {
  const trades = useQuery({ queryKey: ['trades'], queryFn: api.trades });
  if (trades.isError) return <RequestError error={trades.error} />;
  return (
    <section className="panel-low" style={{ flex: 1, overflow: 'auto' }}>
      <table className="table">
        <thead><tr><th>Trade</th><th>RFQ</th><th>Security</th><th>Dealer</th><th>Side</th><th className="right">Size</th><th className="right">Price</th><th className="right">Slippage</th></tr></thead>
        <tbody>{trades.data?.map(t => (
          <tr key={t.id}>
            <td><Link to={`/trades/${t.id}`} className="mono" style={{ color: 'var(--blue-soft)' }}>{shortId(t.id)}</Link></td>
            <td className="mono">{shortId(t.rfq_id)}</td>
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

function Docs() {
  return (
    <section className="panel" style={{ padding: 28, flex: 1 }}>
      <h1 className="mono">BondWorks Lite Docs</h1>
      <p>Start with a <Link to="/rfq/new">new RFQ</Link>. The UST-10Y-2036 demo uses fixed dealer spreads and delays.</p>
      <p>Choose another bond to see how inventory and trade direction affect pricing. Select a quote to execute it, then open the audit timeline to replay the trade.</p>
      <p><Link to="/replay">Event replay</Link> · <Link to="/quality">Execution quality</Link> · <a href="https://github.com/Taz33m/BondWorks/tree/main/docs">Repository documentation</a></p>
      <p className="badge green">Spring Boot // Postgres // Redis // Redpanda // WebSocket // React // Python SDK</p>
    </section>
  );
}

function Metric({ label, value, color }: { label: string; value: any; color?: 'blue' | 'green' | 'orange' }) {
  return (
    <div className="metric">
      <span className="label">{label}</span>
      <span className={`metric-value ${color ?? ''}`}>{value}</span>
    </div>
  );
}

function Field({ label, value, large, accent }: { label: string; value: any; large?: boolean; accent?: string }) {
  return (
    <div>
      <span className="label">{label}</span>
      <div className="mono" style={{ fontSize: large ? 24 : 15, color: accent ?? 'var(--text)', marginTop: 8 }}>{value ?? '--'}</div>
    </div>
  );
}

function Quality({ label, value, green }: { label: string; value: any; green?: boolean }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid var(--border)', padding: '14px 0' }}>
      <span style={{ color: 'var(--muted)' }}>{label}</span>
      <span className="mono" style={{ color: green ? 'var(--green)' : 'var(--text)', fontSize: 16 }}>{value}</span>
    </div>
  );
}

function RationaleModal({ quote, best, busy, onClose, onSubmit }: { busy: boolean; quote: AnyRecord; best?: AnyRecord; onClose: () => void; onSubmit: (body: AnyRecord) => void }) {
  const [reason, setReason] = useState('FASTER_RESPONSE');
  const [text, setText] = useState('');
  return (
    <div className="modal-backdrop">
      <section className="modal">
        <div className="panel-header"><span className="label">Best-Execution Rationale Required</span></div>
        <div style={{ padding: 22 }}>
          <p>You selected <strong>{quote.dealer}</strong>, but <strong>{best?.dealer}</strong> has the best price.</p>
          <div style={{ display: 'grid', gap: 8, margin: '18px 0' }}>
            {rationaleReasons.map(([code, label]) => (
              <label key={code} style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input type="radio" checked={reason === code} onChange={() => setReason(code)} /> {label}
              </label>
            ))}
          </div>
          <textarea className="input" style={{ height: 90, paddingTop: 12 }} placeholder="Optional details..." value={text} onChange={e => setText(e.target.value)} />
          <div style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 18 }}>
            <button className="action" disabled={busy} onClick={onClose}>CANCEL</button>
            <button className="action primary" disabled={busy} onClick={() => onSubmit({ reason_code: reason, reason_text: text })}>SUBMIT + EXECUTE</button>
          </div>
        </div>
      </section>
    </div>
  );
}

function StatusTape({ left = 'BONDWORKS LITE' }: { left?: string }) {
  return (
    <div className="footer-tape">
      <span><span style={{ color: 'var(--green)' }}>●</span> {left}</span>
      <span>DEMO ENVIRONMENT · SIMULATED QUOTES AND TRADE DATA</span>
    </div>
  );
}

function Loading() {
  return <section className="panel" style={{ padding: 30 }}><span className="badge">Loading...</span></section>;
}

function RequestError({ error }: { error: Error }) {
  return <div className="login-error" role="alert">{error.message}</div>;
}

function useClock() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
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

function statusTone(status: unknown) {
  const value = String(status);
  if (['OPEN', 'QUOTING', 'EXECUTED', 'ACTIVE'].includes(value)) return 'green';
  if (['EXPIRED', 'CANCELLED', 'FAILED', 'INACTIVE'].includes(value)) return 'red';
  if (['DRAFT', 'WAITING'].includes(value)) return 'orange';
  return '';
}

function phaseTone(phase: unknown) {
  const value = String(phase);
  if (['RFQ', 'ANALYTICS'].includes(value)) return 'blue';
  if (['EXECUTION', 'AUDIT'].includes(value)) return 'green';
  if (['QUOTES_RECEIVED'].includes(value)) return 'orange';
  return '';
}

function shortId(id: unknown) {
  const text = String(id ?? '--');
  return text === '--' ? text : text.slice(0, 8).toUpperCase();
}

export default App;
