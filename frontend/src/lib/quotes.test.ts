import { describe, expect, it } from 'vitest';
import { boardTime, countdown, quoteBoard } from './quotes';

const now = Date.parse('2027-01-01T12:00:00Z');
const expires_at = new Date(now + 90_000).toISOString();
const rfq = { side: 'BUY', status: 'QUOTING', expires_at,
  dealers: [{ id: '1', code: 'A' }, { id: '2', code: 'B' }, { id: '3', code: 'C' }] };
const quote = { id: 'a', dealer_id: '1', status: 'ACTIVE', price: 100, expires_at };
const later = { ...quote, id: 'b', dealer_id: '2', price: 101 };

describe('live RFQ', () => {
  it('preserves receipt order on price ties for either side', () => {
    for (const side of ['BUY', 'SELL']) {
      const board = quoteBoard({ ...rfq, side }, [quote, { ...later, price: 100 }], now);
      expect(board.best.id).toBe('a');
    }
    expect(quoteBoard({ ...rfq, side: 'SELL' }, [quote, later], now).best.id).toBe('b');
  });
  it('ignores an expired best quote even before a status change arrives', () => {
    const board = quoteBoard(rfq, [{ ...quote, expires_at: new Date(now).toISOString() }, later], now);
    expect(board.best.id).toBe('b');
    expect(board.rows.map(row => row.status)).toEqual(['EXPIRED', 'ACTIVE', 'WAITING']);
  });
  it('removes executable actions on close even with stale quote data', () => {
    for (const status of ['EXECUTED', 'CANCELLED', 'EXPIRED']) {
      const board = quoteBoard({ ...rfq, status }, [quote, later], now);
      expect(board.best).toBeUndefined();
      expect(board.rows.map(row => row.status)).toEqual(['INACTIVE', 'INACTIVE', 'NO RESPONSE']);
    }
    expect(quoteBoard(rfq, [quote], now + 90_000).open).toBe(false);
  });
  it('measures expiry against the server sample despite clock skew or an old render tick', () => {
    const snapshot = { as_of: new Date(now).toISOString(), sampledAt: 500 };
    expect(boardTime(snapshot, 250)).toBe(now);
    expect(boardTime(snapshot, 1500)).toBe(now + 1000);
    expect(quoteBoard(rfq, [quote], boardTime(snapshot, 90_500)).open).toBe(false);
  });
  it('uses minutes and does not show zero while a partial second remains', () => {
    expect(countdown(expires_at, now)).toBe('01:30');
    expect(countdown(expires_at, now + 89_950)).toBe('00:01');
    expect(countdown(expires_at, now + 92_000)).toBe('00:00');
  });
});
