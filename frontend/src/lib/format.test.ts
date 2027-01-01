import { describe, expect, it } from 'vitest';
import { bps, money, ms, parseQuantity, px } from './format';

describe('format helpers', () => {
  it('formats financial workstation values', () => {
    expect(px(101.1832)).toBe('101.183');
    expect(bps(5.734)).toBe('5.7 bps');
    expect(ms(1200)).toBe('1.2s');
    expect(money(5_000_000, true)).toBe('$5MM');
  });
});

it('keeps fractional million sizes, cents and absent data distinct', () => {
  expect(money(1_250_000, true)).toBe('$1.25MM');
  expect(money(1061.85)).toBe('$1,061.85');
  expect(money(404.5)).toBe('$404.50');
  expect(money(null)).toBe('--');
});

it('keeps the intended quantity and rejects malformed or imprecise amounts', () => {
  expect(parseQuantity('$1,250,000.75')).toBe(1250000.75);
  expect(parseQuantity('0.01')).toBe(0.01);
  expect(parseQuantity('5000000')).toBe(5000000);
  for (const text of ['-100', '1e4', '12,34', '1.234', '5MM', '', '0', '900719925474099.99']) {
    expect(parseQuantity(text)).toBeNull();
  }
});
