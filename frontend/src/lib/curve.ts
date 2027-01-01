export type CurvePoint = { tenor: string; rate: number; curve_date: string; source: string };
export type MarketContext = {
  as_of: string;
  yield_curve: CurvePoint[];
  reference_rates: { rate_type: string; rate_date: string; value: number; source: string; volume: number | null }[];
};

// Source yields are percentages. Only compare tenors from the same observation date.
export function spreadBps(points: CurvePoint[], longer: string, shorter: string) {
  const long = points.find(p => p.tenor === longer);
  const short = points.find(p => p.tenor === shorter);
  if (!long || !short || long.curve_date !== short.curve_date) return null;
  return Math.round((long.rate - short.rate) * 1e6) / 1e4;
}
