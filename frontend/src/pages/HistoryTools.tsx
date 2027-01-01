import { useState } from 'react';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { api } from '../lib/api';

export function useDeskHistory(kind: 'rfqs' | 'trades', source: string) {
  const [term, setTerm] = useState('');
  const client = useQueryClient();
  const queryKey = [kind, 'history', source, term.trim()];
  const query = useInfiniteQuery({
    queryKey,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) => api.historyPage(kind, term.trim(), pageParam, signal),
    getNextPageParam: page => page.next_before,
    // Keep the loaded results stable while reading earlier records.
    refetchInterval: q => (q.state.data?.pages.length ?? 0) > 1 ? false : 4000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  return {
    term, setTerm, kind, query,
    rows: query.data?.pages.flatMap(page => page.items) ?? [],
    paused: (query.data?.pages.length ?? 0) > 1,
    latest: () => client.resetQueries({ queryKey, exact: true })
  };
}

export function HistoryTools({ history }: { history: ReturnType<typeof useDeskHistory> }) {
  const { query, term, setTerm, kind, paused, latest, rows } = history;
  const name = kind === 'rfqs' ? 'RFQs' : 'trades';
  return <div className="history-tools">
    <label className="search-box">
      <Search size={15} aria-hidden />
      <input type="search" aria-label={'Search ' + name} value={term} onChange={e => setTerm(e.target.value)}
        placeholder={kind === 'rfqs' ? 'RFQ, issuer, side or bond' : 'Trade, RFQ, dealer or bond'} />
    </label>
    <span className="mono" role="status">
      {query.isPending ? 'Loading…' : rows.length + ' shown'}{paused && ' · Updates paused'}
    </span>
    {paused && <button className="action" onClick={latest}>Return to latest</button>}
    {query.hasNextPage && <button className="action" disabled={query.isFetching} onClick={() => query.fetchNextPage()}>
      {query.isFetchingNextPage ? 'Loading…' : 'Load older ' + name}
    </button>}
    {query.isError && <div role="alert">History unavailable. <button className="action"
      onClick={() => query.isFetchNextPageError ? query.fetchNextPage() : query.refetch()}>Retry</button></div>}
  </div>;
}
