import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search, X, type LucideIcon } from 'lucide-react';
import { api } from './lib/api';

export function Jump({ navigation }: {
  navigation: readonly (readonly [string, string, LucideIcon])[];
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const bonds = useQuery({ queryKey: ['bonds'], queryFn: api.bonds, enabled: open });
  const term = query.trim().toLowerCase();
  const choices = [
    ...navigation.map(([url, title, Icon]) => ({ url, title, Icon, meta: 'Page', search: title })),
    ...(bonds.data ?? []).map(bond => ({
      url: '/rfq/new?bond=' + bond.id, title: String(bond.ticker), Icon: ArrowUpRight,
      meta: 'RFQ · ' + bond.code, search: [bond.ticker, bond.code, bond.issuer].join(' ')
    }))
  ].filter(item => item.search.toLowerCase().includes(term));
  const active = Math.min(index, choices.length - 1);
  function show() {
    if (document.querySelector('dialog[open]')) return;
    setQuery('');
    setIndex(0);
    setOpen(true);
    dialog.current?.showModal();
    dialog.current?.querySelector('input')?.focus();
  }
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.repeat) {
        event.preventDefault();
        show();
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  useEffect(() => {
    if (open) dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [open, active, query]);

  return <>
    <button className="jump-toggle" aria-label="Find a bond or page" aria-keyshortcuts="Meta+k Control+k" onClick={show}>
      <Search size={16} /><span>Search</span><kbd>{navigator.platform.includes('Mac') ? '⌘' : 'Ctrl '}K</kbd>
    </button>
    <dialog ref={dialog} className="jump modal" aria-label="Find a bond or page" onClose={() => setOpen(false)}
      onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
      <div className="jump-field">
        <Search size={18} />
        <input aria-label="Find a bond or page" placeholder="Search bonds, issuers or pages" value={query}
          role="combobox" aria-expanded={open} aria-controls="destinations"
          aria-activedescendant={open && active >= 0 ? 'dest-' + active : undefined}
          onChange={e => { setIndex(0); setQuery(e.target.value); }}
          onKeyDown={e => {
            if (!choices.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + choices.length) % choices.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              dialog.current?.querySelector<HTMLAnchorElement>('[aria-selected=true]')?.click();
            }
          }} />
        <button className="icon-action" aria-label="Close search" onClick={() => dialog.current?.close()}><X size={16} /></button>
      </div>
      <div id="destinations" role="listbox" aria-label="Results">
        {open && choices.map(({ url, title, Icon, meta }, i) =>
          <Link key={url} id={'dest-' + i} to={url} role="option" aria-selected={active === i}
            tabIndex={-1} onClick={() => dialog.current?.close()}>
            <Icon size={16} />{title}<small>{meta}</small>
          </Link>)}
        {!choices.length && <p className="empty">{bonds.isPending ? 'Looking up bonds…' : 'No matching bonds or pages.'}</p>}
      </div>
      {bonds.isError && <p className="empty">Bond search unavailable. <button className="action" onClick={() => bonds.refetch()}>Retry</button></p>}
    </dialog>
  </>;
}
