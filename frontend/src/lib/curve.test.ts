import { expect, it } from 'vitest';
import { spreadBps } from './curve';

const points = [
  { tenor: '10Y', rate: 4.15, curve_date: '2026-03-01', source: 'test' },
  { tenor: '2Y', rate: 4.41, curve_date: '2026-03-01', source: 'test' },
  { tenor: '3M', rate: 0, curve_date: '2026-03-01', source: 'test' },
  { tenor: '1Y', rate: 1, curve_date: '2026-02-28', source: 'test' },
];

it('measures inverted and positive slopes in basis points and treats zero as data', () => {
  expect(spreadBps(points, '10Y', '2Y')).toBe(-26);
  expect(spreadBps(points, '10Y', '3M')).toBe(415);
});

it('leaves spreads unavailable for missing or stale tenors', () => {
  expect(spreadBps(points, '10Y', '1Y')).toBeNull();
  expect(spreadBps(points, '30Y', '2Y')).toBeNull();
});
