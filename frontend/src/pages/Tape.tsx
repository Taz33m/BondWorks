import { money, pct, utc } from '../lib/format';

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

export function TapeEvidence({ prints, vwap, quantity }: {
  prints?: MarketPrint[];
  vwap: number | null;
  quantity: number;
}) {
  // Older snapshots contain only aggregate prices. Never substitute a current tape.
  if (!prints?.length || vwap == null || quantity <= 0) return null;
  return <details className="panel tape-evidence">
    <summary>Inspect the tape benchmark
      <span className="mono">{vwap.toFixed(6)} VWAP · {money(quantity, true)} face value</span>
    </summary>
    <p className="explain">These simulated prints were available at execution. Each price is weighted by
      its share of the total face value. A positive execution cost means the buyer paid more or the seller
      received less than the tape average.</p>
    <div className="scroll-table" tabIndex={0} role="region" aria-label="Tape benchmark inputs">
      <table className="table" aria-label="Prints at execution">
        <thead><tr>
          <th>Printed (UTC)</th><th>Recorded (UTC)</th><th>Source</th><th>Side</th>
          <th className="right">Price</th><th className="right">Face value</th><th className="right">Weight</th>
        </tr></thead>
        <tbody>{prints.map(row => {
          const weight = 100 * row.quantity / quantity;
          return <tr key={row.id}>
            <td className="mono" title={row.printed_at}>{utc(row.printed_at)}</td>
            <td className="mono" title={row.created_at}>{utc(row.created_at)}</td>
            <td>{row.source}</td><td>{row.side}</td>
            <td className="right mono">{row.price.toFixed(6)}</td>
            <td className="right mono">{money(row.quantity)}</td>
            <td className="right mono"><span className="weight">
              <progress max="100" value={weight} aria-hidden="true" />{pct(weight, 2)}
            </span></td>
          </tr>;
        })}</tbody>
      </table>
    </div>
  </details>;
}
