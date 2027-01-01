import { lazy, Suspense, useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { Activity, ArrowRight, Landmark, ShieldCheck, UserRound, BriefcaseBusiness, FileText, History, LayoutGrid, ListTree, LogOut, Plus, Shuffle, TimerReset } from 'lucide-react';
import { api, clearToken, setToken, token } from './lib/api';
import { Jump } from './Jump';
import { RuneGraphic } from './RuneGraphic';
import { Dashboard } from './pages/Dashboard';
import { AuditLog, Docs, EventReplay, RfqBlotter, Trades } from './pages/History';
import { NewRfq } from './pages/Ticket';
import { LiveRfq } from './pages/Live';
import { TradeAnalytics } from './pages/Report';
import { Loading } from './shared';

const Quality = lazy(() => import('./pages/Quality').then(m => ({ default: m.ExecutionQualityDashboard })));
const Dealers = lazy(() => import('./pages/Quality').then(m => ({ default: m.DealerPerformance })));
const navigation = [
  ['/dashboard', 'Overview', LayoutGrid], ['/rfqs', 'RFQs', ListTree],
  ['/trades', 'Trades', Shuffle], ['/quality', 'Quality', Activity],
  ['/dealers', 'Dealers', BriefcaseBusiness], ['/audit', 'Audit', History],
  ['/replay', 'Replay', TimerReset], ['/docs', 'Guide', FileText]
] as const;

export default function App() {
  const [authToken, setAuthToken] = useState(token);
  const cache = useQueryClient();
  useEffect(() => {
    const sync = () => {
      if (token() !== authToken) {
        cache.clear();
        setAuthToken(token());
      }
    };
    window.addEventListener('bondworks:logout', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('bondworks:logout', sync);
      window.removeEventListener('storage', sync);
    };
  }, [authToken, cache]);
  return <Routes>
    <Route path="/login" element={authToken ? <Navigate to="/dashboard" replace /> : <Login onLogin={setAuthToken} />} />
    <Route path="/*" element={authToken ? <Shell onLogout={() => { clearToken(); cache.clear(); setAuthToken(null); }} /> : <Navigate to="/login" replace />} />
  </Routes>;
}

function Brand() {
  return <span className="wordmark"><img src="/mark.svg" width="29" height="29" alt="" />BondWorks</span>;
}

function Shell({ onLogout }: { onLogout: () => void }) {
  const { pathname, search } = useLocation();
  const user = useQuery({ queryKey: ['current-user'], queryFn: api.currentUser });
  const active = navigation.find(([path]) => pathname.startsWith(path))?.[0] ?? '/rfqs';
  const title = pathname === '/rfq/new' ? 'New RFQ' : pathname.startsWith('/rfq/') ? 'Quote board'
    : pathname.startsWith('/trades/') ? 'Execution report' : ({
      '/dashboard': 'Desk overview', '/rfqs': 'RFQ blotter', '/quality': 'Execution quality',
      '/dealers': 'Dealer performance', '/trades': 'Trade history', '/audit': 'Audit log',
      '/replay': 'Event replay', '/docs': 'Workstation guide'
    }[active]);
  useEffect(() => { document.title = title + ' · BondWorks'; }, [title]);
  return <div className="desk">
    <aside className="mast">
      <Link to="/dashboard"><Brand /></Link>
      <Jump navigation={navigation} />
      <nav aria-label="Workstation">{navigation.map(([path, label, Icon]) =>
        <Link key={path} to={path} title={label} aria-label={label} aria-current={path === active ? 'page' : undefined}>
          <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
        </Link>)}</nav>
      <div className="account"><i aria-hidden="true"><UserRound size={16} /></i>
        <span>{user.data?.name ?? 'Demo session'}</span>
        <button className="icon-action" aria-label="Log out" title="Log out" onClick={onLogout}><LogOut size={16} /></button>
      </div>
    </aside>
    <main className="page" key={pathname + search}>
      <div className="page-title">
        <h1>{title}</h1><span className="environment"><i /> Simulator</span>
        {pathname !== '/rfq/new' && <Link className="action primary" to="/rfq/new"><Plus size={16} />New RFQ</Link>}
      </div>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/rfqs" element={<RfqBlotter />} />
          <Route path="/rfq/new" element={<NewRfq />} />
          <Route path="/rfq/demo" element={<Navigate to="/rfqs" replace />} />
          <Route path="/rfq/:id" element={<LiveRfq />} />
          <Route path="/quality" element={<Quality />} />
          <Route path="/trades" element={<Trades />} />
          <Route path="/trades/:id" element={<TradeAnalytics />} />
          <Route path="/dealers" element={<Dealers />} />
          <Route path="/audit" element={<AuditLog />} />
          <Route path="/replay" element={<EventReplay />} />
          <Route path="/replay/:rfqId" element={<EventReplay />} />
          <Route path="/docs" element={<Docs />} />
          <Route path="*" element={<Navigate to="/dashboard" replace />} />
        </Routes>
      </Suspense>
    </main>
  </div>;
}

function Login({ onLogin }: { onLogin: (next: string) => void }) {
  const navigate = useNavigate();
  const login = useMutation({
    mutationFn: (email: string) => api.demoLogin(email),
    onSuccess: data => { setToken(data.token); onLogin(data.token); navigate('/dashboard', { replace: true }); }
  });
  const roles = [
    { label: 'Trader', Icon: UserRound }, { label: 'Dealer', Icon: Landmark }, { label: 'Admin', Icon: ShieldCheck }
  ];
  return <main className="entry">
    <div className="entry-card">
      <div className="entry-intro"><Brand />
        <div className="intro-copy">
          <h1>Fixed income<br />trading desk<span>.</span></h1>
          <p>Compare dealer quotes, execute a simulated trade and trace the cost of your decision.</p>
        </div>
        <RuneGraphic />
      </div>
      <section>
        <span className="environment"><i /> Local simulator</span>
        <h2>Choose a session</h2>
        {roles.map(({ label, Icon }, i) => (
          <button key={label} className={'action ' + (i === 0 ? 'primary' : '')}
            disabled={login.isPending} onClick={() => login.mutate(label.toLowerCase() + '@demo.com')}>
            <Icon size={17} />Continue as {label}<ArrowRight size={17} />
          </button>))}
        <p>All sessions share the same desk history. No live orders are sent.</p>
        {login.error && <div className="login-error" role="alert">{login.error.message}</div>}
      </section>
    </div>
  </main>;
}
