// Keep invalid text visible so a sign or a decimal point cannot silently change the order.
export function parseQuantity(input: string) {
  const text = input.trim();
  if (!/^\$?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(text)) return null;
  const [dollars, fraction = ''] = text.replace(/[$,]/g, '').split('.');
  const cents = Number(dollars + fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;
  const value = cents / 100;
  return value.toFixed(2) === Number(dollars) + '.' + fraction.padEnd(2, '0') ? value : null;
}

export function money(value: unknown, compact = false) {
  if (value == null || value === '' || !Number.isFinite(Number(value))) return '--';
  const n = Number(value);
  if (compact && Math.abs(n) >= 1_000_000 && n % 1000 === 0) return `$${n / 1_000_000}MM`;
  return n.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 });
}

export function px(value: unknown) {
  if (value === null || value === undefined || value === '') return '--';
  return Number(value).toFixed(3);
}

export function bps(value: unknown) {
  if (value === null || value === undefined || value === '') return '--';
  return `${Number(value).toFixed(1)} bps`;
}

export function pct(value: unknown, decimals = 3) {
  if (value === null || value === undefined || value === '') return '--';
  return `${Number(value).toFixed(decimals)}%`;
}

export function ms(value: unknown) {
  if (value === null || value === undefined || value === '') return '--';
  const n = Number(value);
  return n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`;
}

export function utc(value: unknown) {
  if (!value) return '--';
  return new Date(String(value)).toISOString().replace('T', ' ').slice(0, 23);
}

export function localTime(value: unknown) {
  if (!value) return '--';
  return new Date(String(value)).toLocaleTimeString([], { hour12: false });
}
