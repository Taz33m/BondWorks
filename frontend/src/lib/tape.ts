export type MarketPrint = {
  id: string;
  bond_id: string;
  printed_at: string;
  created_at: string;
  side: string;
  source: string;
  price: number;
  quantity: number;
};

export type TapePreview = {
  bond_id: string;
  as_of: string;
  tape_window: 'LAST_30_MINUTES' | 'LAST_10_PRINTS' | 'NO_PRINTS';
  tape_print_count: number;
  tape_quantity: number;
  tape_vwap: number | null;
  recent_print_price: number | null;
  last_print_at: string | null;
  tape_prints: MarketPrint[];
};

export function printAge(latest: string | null, asOf: string) {
  if (!latest) return 'No prints';
  const seconds = (Date.parse(asOf) - Date.parse(latest)) / 1000;
  if (!Number.isFinite(seconds) || seconds < 0) return 'Age unavailable';
  if (seconds < 60) return 'Under 1m old';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm old';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h old';
  return Math.floor(seconds / 86400) + 'd old';
}
