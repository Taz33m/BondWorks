import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

async function capture(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'captures/' + name + '.png', animations: 'disabled' });
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Continue as Trader' }).click();
  await expect(page.getByRole('heading', { name: 'Desk overview' })).toBeVisible();
});

test('compare live quotes, explain a non-best fill, export evidence and trace it', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', err => errors.push(err.message));
  await expect(page.getByText('US Treasury curve')).toBeVisible();
  await expect(page.getByText('SOFR', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request UST-10Y-2036' })).toBeVisible();
  await expect(page.locator('canvas.plot-ink')).toHaveAttribute('data-rune', 'ready');
  await capture(page, '00-overview');
  await page.getByRole('link', { name: 'Request UST-10Y-2036' }).click();
  await expect(page.getByRole('checkbox', { name: /^Include/ })).toHaveCount(7);
  await page.getByLabel('Time in force').selectOption('60');
  const preview = page.getByRole('region', { name: 'Simulated market tape' });
  await expect(preview).toContainText('VWAP');
  await expect(preview.getByRole('table')).toContainText('101.176000');
  await expect(page.getByRole('row').filter({ hasText: 'BARC' })).toContainText('4800 ms · 12.0 bps offer · 3s lifetime');
  await expect(page.getByRole('row').filter({ hasText: 'DB' })).toContainText('No response');
  await capture(page, '01-new-rfq-ticket');
  await page.getByRole('button', { name: 'Submit RFQ' }).click();
  await expect(page.getByRole('button', { name: 'Execute CITI' })).toBeVisible();
  await page.reload();
  await expect(page.getByText(/Live updates/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Execute BOFA' })).toBeVisible();
  const rfq = page.url().split('/').pop()!;
  await expect(page.getByRole('row').filter({ hasText: 'CITI' })).toContainText('101.182641');
  await expect(page.getByRole('row').filter({ hasText: 'JPM' })).toContainText('$1,061.85');
  await capture(page, '02-live-rfq-blotter');
  await page.getByRole('button', { name: 'Execute JPM' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('$1,061.85');
  await expect(dialog.getByRole('button', { name: 'Submit and execute' })).toBeDisabled();
  await dialog.getByLabel('Other', { exact: true }).check();
  await dialog.getByLabel('Additional details').fill('   ');
  await expect(dialog.getByRole('button', { name: 'Submit and execute' })).toBeDisabled();
  await dialog.getByLabel('Additional details').fill('Custom justification');
  await expect(dialog.getByRole('button', { name: 'Submit and execute' })).toBeEnabled();
  await dialog.getByLabel('Faster response').check();
  await dialog.getByLabel('Additional details').fill('JPM returned the first firm offer in this simulation.');
  await dialog.getByRole('button', { name: 'Submit and execute' }).click();
  await expect(page.getByText(/#3 of [56]/)).toBeVisible();
  await expect(page.locator('.calculation')).toContainText('$1,061.85');
  await capture(page, '03-trade-analytics');

  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download evidence' }).click();
  const record = JSON.parse(await readFile(await (await download).path(), 'utf8'));
  expect(record).toMatchObject({ simulated: true, rfq_id: rfq, dealer: 'JPM', reason_code: 'FASTER_RESPONSE',
    analytics: { selected_quote_rank: 3, missed_savings_usd: 1061.85 } });
  expect(record.schema_version).toBe(2);
  expect(record.analytics.tape_print_count).toBeGreaterThan(0);
  expect(record.tape_prints).toHaveLength(record.analytics.tape_print_count);
  await page.getByText('Inspect the tape benchmark', { exact: false }).click();
  const tape = page.getByRole('table', { name: 'Prints at execution' });
  await expect(tape.locator('tbody tr')).toHaveCount(record.analytics.tape_print_count);
  for (const [index, print] of record.tape_prints.entries()) {
    const row = tape.locator('tbody tr').nth(index);
    await expect(row).toContainText(print.price.toFixed(6));
    await expect(row).toContainText((100 * print.quantity / record.analytics.tape_quantity).toFixed(2) + '%');
  }
  await page.locator('.tape-evidence summary').click();
  await expect(tape).toBeHidden();
  expect(Date.parse(record.analytics.last_print_at)).toBeLessThanOrEqual(Date.parse(record.executed_at));
  await expect(page.getByText(/Latest print at/)).toContainText(record.analytics.tape_print_count + ' print');
  expect(record.quotes[2].quote_id).toBe(record.selected_quote_id);
  expect(record.quotes[0].dealer).toBe('CITI');
  await expect(page.getByRole('columnheader', { name: 'Response', exact: true })).toBeVisible();
  for (const quote of record.quotes) {
    const elapsed = Date.parse(quote.received_at) - Date.parse(record.requested_at);
    expect(Math.abs(quote.observed_latency_ms - elapsed)).toBeLessThanOrEqual(1);
  }

  await page.getByRole('link', { name: 'Event replay' }).click();
  await expect(page.getByText('Transaction-cost analytics generated')).toBeVisible();
  await page.getByRole('link', { name: 'Audit', exact: true }).click();
  await page.getByLabel('Search audit log').fill(rfq);
  await expect(page.locator('tbody tr').filter({ hasText: 'TRADE_CREATED' })).toHaveCount(1);
  await expect(page.locator('tbody')).toContainText('FASTER_RESPONSE');
  await capture(page, '04-audit-log');
  const csv = page.waitForEvent('download');
  await page.getByRole('button', { name: 'CSV Export' }).click();
  const exported = await readFile(await (await csv).path(), 'utf8');
  expect(exported).toContain(record.trade_id);
  expect(exported).toContain('ANALYTICS_GENERATED');

  await page.getByRole('link', { name: 'Dealers', exact: true }).click();
  await expect(page.getByRole('table').locator('tbody tr')).toHaveCount(7);
  await expect(page.locator('.recharts-bar-rectangle').first()).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'P95 observed' })).toBeVisible();
  await expect(page.getByRole('row').filter({ hasText: 'DB' })).toContainText('0.0%');
  await expect(page.getByText(/invitations answered/)).toBeVisible();
  await capture(page, '05-dealer-performance');
  expect(errors).toEqual([]);
});

test('validate a small-screen order, preserve cents and cancel the sell RFQ', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.locator('canvas.plot-ink')).toHaveAttribute('data-rune', 'ready');
  await expect(page.getByRole('button', { name: 'Treasury', exact: true })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole('link', { name: 'Guide' })).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.recent tbody tr').first()).toBeVisible();
  expect(await page.locator('.recent').evaluate(table => table.scrollWidth <= table.clientWidth)).toBeTruthy();
  await page.screenshot({ path: 'captures/mobile-overview.png', animations: 'disabled', fullPage: true });
  await page.getByLabel('Search bonds').fill('TX-2033');
  await page.getByRole('link', { name: 'Request TX-2033' }).click();
  await page.getByRole('button', { name: 'SELL', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Simulated market tape' })).toContainText('VWAP');
  const quantity = page.getByLabel('Quantity (USD)');
  await quantity.fill('-100');
  const submit = page.getByRole('button', { name: 'Submit RFQ' });
  await expect(submit).toBeDisabled();
  await quantity.fill('$1,250,000.75');
  await expect(submit).toBeEnabled();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  await submit.click();
  await expect(page.getByRole('heading', { name: /TX-2033.*SELL.*1,250,000.75/ })).toBeVisible();
  await expect(page.locator('.board')).toBeVisible();
  expect(await page.locator('.board').evaluate(board => board.getBoundingClientRect().right <= innerWidth)).toBeTruthy();
  await page.getByRole('button', { name: 'Cancel RFQ' }).click();
  await expect(page.locator('.instrument')).toContainText('CANCELLED');
  await expect(page.getByRole('button', { name: /^Execute/ })).toHaveCount(0);
});

test('browse older audit records without duplicating the live feed', async ({ page }) => {
  // Exercise real cursor requests even on a freshly seeded stack.
  await page.route('**/api/audit-events/page?*', route => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', '2');
    return route.continue({ url: url.href });
  });
  await page.getByRole('link', { name: 'Audit', exact: true }).click();
  await expect(page.getByRole('button', { name: 'CSV Export (2)' })).toBeEnabled();
  await page.getByRole('button', { name: 'Load older events' }).click();
  await expect(page.getByRole('button', { name: 'CSV Export (4)' })).toBeEnabled();
  await expect(page.getByText(/Live updates paused/)).toBeVisible();
  await page.getByRole('button', { name: 'Return to live feed' }).click();
  await expect(page.locator('tbody tr')).toHaveCount(2);
  await page.getByLabel('Search audit log').fill('absent-audit-fixture');
  await expect(page.getByText('No events match these filters.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'CSV Export (0)' })).toBeDisabled();
});

test('navigate dated rates with the keyboard and recover from an empty snapshot', async ({ page }) => {
  const curve = page.getByRole('slider', { name: 'Treasury tenor' });
  await expect(curve).toHaveAttribute('aria-valuetext', /^10Y at /);
  await curve.press('Home');
  await expect(curve).toHaveAttribute('aria-valuenow', '1');
  await curve.press('ArrowRight');
  await expect(curve).toHaveAttribute('aria-valuenow', '2');
  await curve.press('End');
  await expect(curve).toHaveAttribute('aria-valuetext', /^30Y at /);
  await page.getByLabel('Rates as of').fill('2000-01-01');
  await expect(page.getByText('No curve available.')).toBeVisible();
  await expect(page.getByText('No reference rates available.')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Request UST-10Y-2036' })).toBeVisible();
  await page.getByRole('button', { name: 'Latest' }).click();
  await expect(curve).toHaveAttribute('aria-valuetext', /^10Y at /);
  await expect(page.getByText('SOFR', { exact: true })).toBeVisible();
});

test('search and page through trades, requests and replay sources', async ({ page }) => {
  await page.route(/\/api\/(trades|rfqs)\/page\?/, route => {
    const url = new URL(route.request().url());
    url.searchParams.set('limit', '1');
    return route.continue({ url: url.href });
  });
  for (const screen of ['Trades', 'RFQs', 'Replay']) {
    const name = screen === 'Trades' ? 'trades' : 'RFQs';
    await page.getByRole('link', { name: screen, exact: true }).click();
    await page.getByRole('button', { name: 'Load older ' + name }).click();
    await expect(page.getByText('2 shown · Updates paused')).toBeVisible();
    await page.getByRole('button', { name: 'Return to latest' }).click();
    await expect(page.getByText('1 shown', { exact: true })).toBeVisible();
    const search = page.getByLabel('Search ' + name);
    await search.fill('absent-instrument');
    await expect(page.getByText('No matching ' + name + '.')).toBeVisible();
    await search.fill('MSFT');
    await expect(page.getByText('1 shown', { exact: true })).toBeVisible();
  }
});

test('use desk search with a keyboard and switch instruments from an open ticket', async ({ page }) => {
  await page.keyboard.press('Control+k');
  const search = page.getByRole('combobox', { name: 'Find a bond or page' });
  await expect(search).toBeFocused();
  await search.fill('no-such-security');
  await expect(page.getByText('No matching bonds or pages.')).toBeVisible();
  await search.fill('TX-2033');
  await search.press('Enter');
  await expect(page.getByLabel('Instrument').locator('option:checked')).toContainText('TX-2033');
  await page.getByRole('button', { name: 'Find a bond or page' }).click();
  await search.fill('AAPL-2032');
  await search.press('Enter');
  await expect(page.getByLabel('Instrument').locator('option:checked')).toContainText('AAPL-2032');
  await page.keyboard.press('Control+k');
  await search.press('Escape');
  await expect(search).toBeHidden();
  await page.getByRole('button', { name: 'Log out' }).click();
  await expect(page.locator('canvas.mesh')).toHaveAttribute('data-rune', 'ready');
  await capture(page, 'session');
});

test('keyboard access and plotted values survive a blocked Rune module', async ({ page }) => {
  await page.route('**/*.wasm', route => route.abort());
  await Promise.all([page.waitForEvent('requestfailed', request => request.url().endsWith('.wasm')), page.reload()]);
  const curve = page.getByRole('slider', { name: 'Treasury tenor' });
  await expect(curve.locator('.plot-backup')).toBeVisible();
  await curve.press('End');
  await expect(curve).toHaveAttribute('aria-valuetext', /^30Y at /);
  await expect(page.getByRole('link', { name: 'Request UST-10Y-2036' })).toBeVisible();
});
