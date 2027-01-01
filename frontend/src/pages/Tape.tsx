import { money, pct, utc } from '../lib/format';
import { printAge, type MarketPrint, type TapePreview } from '../lib/tape';

export function PreTradeTape({ tape }: { tape: TapePreview }) {
  const fallback = tape.tape_window === 'LAST_10_PRINTS';
  return <section aria-label="Simulated market tape" className="ticket-tape">
    <div className="panel-header">
      <span className="label">Simulated market tape</span>
      <span className={fallback ? 'badge orange' : 'badge'}>{printAge(tape.last_print_at, tape.as_of)}</span>
    </div>
    {tape.tape_vwap == null ? <p className="explain">No eligible prints for this bond.</p> : <>
      <div className="tape-preview">
        <span className="mono">{tape.tape_vwap.toFixed(6)} VWAP</span>
        <span>{tape.tape_print_count} {tape.tape_print_count === 1 ? 'print' : 'prints'} · {money(tape.tape_quantity, true)}</span>
      </div>
      <p className="explain">{fallback ? 'No prints in 30 minutes. Using up to 10 older prints.' : 'Last 30 minutes.'}
        {' '}As of {utc(tape.as_of).slice(11, 19)} UTC. Recalculated at execution.</p>
      <div className="scroll-table" tabIndex={0} role="region" aria-label="Pre-trade prints">
        <table className="table" aria-label="Current benchmark sample">
          <thead><tr><th>UTC</th><th>Side</th><th className="right">Size</th><th className="right">Price</th></tr></thead>
          <tbody>{tape.tape_prints.map(row => <tr key={row.id} title={row.source + ' · ' + row.printed_at}>
            <td className="mono">{utc(row.printed_at).slice(fallback ? 5 : 11, 16)}</td>
            <td>{row.side}</td><td className="right mono">{money(row.quantity, true)}</td>
            <td className="right mono">{row.price.toFixed(6)}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </>}
  </section>;
}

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
