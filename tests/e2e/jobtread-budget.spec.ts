import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import * as XLSX from 'xlsx';

test('reviews the selected approved revision and downloads a reconciled JobTread budget', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    window.__APP_ENV__ = { VITE_SUPABASE_URL: 'https://submerge-playwright.invalid',
      VITE_SUPABASE_ANON_KEY: 'playwright-public-placeholder', VITE_SUPABASE_ONLY: 'false' };
    localStorage.setItem('submerge-user-session', JSON.stringify({ userId: 'owner', userName: 'Owner',
      role: 'designer', franchiseId: 'shared-fixture', franchiseCode: '5555' }));
  });
  await page.route('https://submerge-playwright.invalid/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const single = route.request().headers().accept?.includes('object');
    const reply = (rows: unknown[]) => route.fulfill({ json: single ? rows[0] || null : rows });
    if (path === '/auth/v1/health') return route.fulfill({ json: {} });
    if (path.endsWith('/franchise_proposals')) {
      const proposal = await page.evaluate(() => (window as any).sharedEditorFixture.proposal);
      return reply([{ proposal_number: proposal.proposalNumber, proposal_json: proposal,
        franchise_id: 'shared-fixture', owner_auth_user_id: 'owner', designer_auth_user_id: 'owner',
        content_revision: 3, status: 'approved', collaboration_enabled: true }]);
    }
    if (path.endsWith('/franchise_pricing_models')) return reply([{ id: 'model-a', franchise_id: 'shared-fixture',
      name: 'Fixture pricing', is_default: true, version: 'v1', pricing_json: {}, current_revision_id: 'r1' }]);
    if (path.endsWith('/franchise_pricing_model_revisions')) return reply([{ id: 'r1', pricing_model_id: 'model-a',
      franchise_id: 'shared-fixture', revision_number: 1, pricing_json: {} }]);
    return reply([]);
  });
  await page.setViewportSize({ width: 1400, height: 900 });
  await page.goto('http://127.0.0.1:5173/tests/fixtures/shared-proposal-editor.html?summary&jobtread');
  await expect(page.getByRole('switch')).toBeVisible();
  await page.getByRole('switch').click();

  const cogs = page.locator('.cogs-breakdown-modal');
  const openReview = async () => {
    await cogs.getByRole('button', { name: 'Export', exact: true }).click();
    await cogs.getByRole('option', { name: 'JobTread CSV' }).click();
  };
  const openExport = async () => {
    await page.locator('.summary-tile.cogs-tile').click();
    await openReview();
  };

  await page.getByRole('button', { name: /Owner city\) Original/ }).click();
  await openExport();
  await expect(page.getByText('Select an approved, signed, or completed revision', { exact: false })).toBeVisible();
  await cogs.getByRole('button', { name: 'Close COGS breakdown' }).click();
  await page.getByRole('button', { name: /Approved budget/ }).click();
  await openExport();
  const review = page.getByRole('dialog', { name: 'Review JobTread budget' });
  const downloadButton = review.getByRole('button', { name: 'Download JobTread CSV' });
  await expect(review).toContainText('Approved budget · 13 cost items');
  await expect(review).toContainText('$736.00');
  await expect(downloadButton).toBeDisabled();

  const code = (name: string) => review.getByLabel(`Cost code for ${name}`, { exact: true });
  const type = (name: string) => review.getByLabel(`Cost type for ${name}`, { exact: true });
  const unit = (name: string) => review.getByLabel(`Unit for ${name}`, { exact: true });
  await expect(code('Shell labor, "standard"')).toHaveValue('1300');
  await expect(code('COGS Overhead')).toHaveValue('2300');
  await expect(code('Decking labor')).toHaveValue('1700');
  await expect(code('Finish')).toHaveValue('2100');
  await expect(code('Start-Up & 30 Days')).toHaveValue('2200');
  await expect(code('Deck Drain - Overage')).toHaveValue('1700');
  await expect(code('French Drain - Overage')).toHaveValue('1200');
  await expect(code('Box Drain')).toHaveValue('');
  await expect(review.getByRole('row').filter({ hasText: 'Box Drain' })).toContainText('Mapping needs review');
  await expect(unit('Shell labor, "standard"')).toHaveValue('CY');
  await expect(unit('Decking labor')).toHaveValue('SF');
  await expect(unit('Concrete Steps')).toHaveValue('LF');
  await expect(unit('Concrete Pump')).toHaveValue('');
  await expect(unit('Deck Drain - Base')).toHaveValue('');
  await expect(unit('Deck Drain - Overage')).toHaveValue('LF');
  await expect(unit('French Drain - Overage')).toHaveValue('');
  await expect(unit('Finish')).toHaveValue('');
  await expect(unit('COGS Overhead')).toHaveValue('');

  await type('Deck Drain - Base').selectOption('Labor');
  await code('Deck Drain - Base').fill('1200');
  await expect(type('Deck Drain - Overage')).toHaveValue('Labor');
  await expect(code('Deck Drain - Overage')).toHaveValue('1200');
  await review.getByRole('button', { name: 'Save default for Deck Drain - Base' }).click();
  await expect(review.getByRole('status')).toContainText('Default saved on this device');
  await review.getByRole('button', { name: 'Close', exact: true }).click();
  await openReview();
  await expect(code('Deck Drain - Base')).toHaveValue('1200');
  await expect(code('Deck Drain - Overage')).toHaveValue('1200');
  await expect(type('Deck Drain - Overage')).toHaveValue('Labor');

  await type('Finish').selectOption('Subcontractor');
  await type('French Drain - Overage').selectOption('Subcontractor');
  await expect(type('French Drain - Base')).toHaveValue('Subcontractor');
  await type('Box Drain').selectOption('Other');
  await code('Box Drain').fill('0000');
  await expect(downloadButton).toBeDisabled();
  await code('Box Drain').fill('1700');
  await unit('Shell labor, "standard"').fill('CU YD');
  await review.getByLabel('Description for Shell labor, "standard"', { exact: true }).fill('Place shell, including "standard" finish.');
  await expect(downloadButton).toBeEnabled();
  await review.screenshot({ path: testInfo.outputPath('jobtread-budget-review.png') });

  const downloadPromise = page.waitForEvent('download');
  await downloadButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe('PROP-SHARED-EDITOR-approved-budget-jobtread-budget.csv');
  const csv = readFileSync((await download.path())!, 'utf8');
  const workbook = XLSX.read(csv, { type: 'string', raw: true });
  const rows = XLSX.utils.sheet_to_json<string[]>(workbook.Sheets[workbook.SheetNames[0]], { header: 1, defval: '' });
  expect(rows).toEqual([
    ['Cost Group', 'Cost Item Name', 'Description', 'Quantity', 'Unit', 'Unit Cost', 'Unit Price', 'Taxable', 'Cost Code Number', 'Cost Type'],
    ['Shotcrete', 'Shell labor, "standard"', 'Place shell, including "standard" finish.', '2.5', 'CU YD', '40', '', '', '1300', 'Labor'],
    ['Shotcrete', 'PAP Discount', '', '1', '', '-15', '', '', '1300', 'Other'],
    ['Coping/Decking', 'Decking labor', '', '1', 'SF', '10', '20', '', '1700', 'Labor'],
    ['Coping/Decking', 'Concrete Steps', '', '4', 'LF', '5', '', '', '1700', 'Labor'],
    ['Coping/Decking', 'Concrete Pump', '', '1', '', '30', '', '', '1700', 'Labor'],
    ['Drainage', 'Deck Drain - Base', '', '1', '', '300', '', '', '1200', 'Labor'],
    ['Drainage', 'Deck Drain - Overage', '', '15', 'LF', '5', '', '', '1200', 'Labor'],
    ['Drainage', 'French Drain - Base', '', '1', '', '80', '', '', '1200', 'Subcontractor'],
    ['Drainage', 'French Drain - Overage', '', '1', '', '30', '', '', '1200', 'Subcontractor'],
    ['Drainage', 'Box Drain', '', '1', '', '75', '', '', '1700', 'Other'],
    ['Interior Finish', 'Finish', '', '1', '', '20', '', '', '2100', 'Subcontractor'],
    ['Startup/Orientation', 'Start-Up & 30 Days', '', '1', '', '5', '', '', '2200', 'Labor'],
    ['COGS Overhead', 'COGS Overhead', '', '1', '', '6', '', '', '2300', 'Other'],
  ]);
  expect(rows.slice(1).reduce((sum, row) => sum + Math.round(Number(row[3]) * Number(row[5]) * 100), 0)).toBe(73600);
});
