import { expect, it } from 'vitest';
import { printAge } from './tape';

it('measures tape age relative to the server and distinguishes absent and invalid data', () => {
  const now = '2027-01-01T12:00:00Z';
  expect(printAge(null, now)).toBe('No prints');
  expect(printAge('2027-01-01T12:01:00Z', now)).toBe('Age unavailable');
  expect(printAge('2027-01-01T11:59:01Z', now)).toBe('Under 1m old');
  expect(printAge('2027-01-01T06:30:00-05:00', now)).toBe('30m old');
  expect(printAge('2027-01-01T10:00:00Z', now)).toBe('2h old');
  expect(printAge('2026-12-22T12:00:00Z', now)).toBe('10d old');
});
