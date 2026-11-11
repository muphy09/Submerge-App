import { expect, test } from '@playwright/test';
import { getDefaultProposal } from '../../src/utils/proposalDefaults';

const franchiseId = 'preview-franchise';
const masterId = 'preview-master';
const appUrl = process.env.SUBMERGE_PREVIEW_TEST_URL || 'http://127.0.0.1:5173';
const cloud = `${appUrl}/__mock-supabase`;

test('Master previews each role and keeps practice drafts outside live proposal queues', async ({ page }, testInfo) => {
  const previewReads: Array<{ p_franchise_id: string; p_role: string; p_proposal_number: string | null }> = [];
  const proposalWrites: string[] = [];
  const user = { id: masterId, email: 'master@preview.invalid', user_metadata: {} };
  const liveProposal = {
    franchise_id: franchiseId,
    designer_auth_user_id: 'preview-designer',
    designer_name: 'Franchise Designer',
    status: 'submitted',
    proposal_json: {
      ...getDefaultProposal(),
      proposalNumber: 'PROP-PREVIEW-LIVE',
      franchiseId,
      designerAuthUserId: 'preview-designer',
      designerName: 'Franchise Designer',
      customerInfo: { customerName: 'Live preview customer', state: 'NC' },
      status: 'submitted',
      workflow: { status: 'submitted', submittedAt: '2026-10-27T12:00:00Z', submittedVersionId: 'original' },
      createdDate: '2026-10-27T12:00:00Z',
      lastModified: '2026-10-27T12:00:00Z',
      versionId: 'original',
      poolSpecs: { poolType: 'shotcrete' },
    },
  };
  await page.addInitScript(({ user, cloud }) => {
    window.__APP_ENV__ = {
      VITE_SUPABASE_URL: cloud, VITE_SUPABASE_ANON_KEY: 'playwright-public-placeholder', VITE_SUPABASE_ONLY: 'false',
    };
    const now = Math.floor(Date.now() / 1000);
    localStorage.setItem('sb-127-auth-token', JSON.stringify({
      access_token: 'playwright-placeholder', refresh_token: 'playwright-placeholder', expires_at: now + 3600, user,
    }));
    localStorage.setItem('submerge-user-session', JSON.stringify({
      userId: user.id, userEmail: user.email, userName: 'Playwright Master', role: 'master',
    }));
  }, { user, cloud });

  await page.route(`${cloud}/**`, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path.endsWith('/preview_franchise_proposals')) {
      previewReads.push(request.postDataJSON());
      return route.fulfill({ json: [liveProposal] });
    }
    if (path.endsWith('/franchise_proposals') && request.method() !== 'GET') proposalWrites.push(request.method());
    if (path.endsWith('/auth/v1/user')) return route.fulfill({ json: user });
    if (path.endsWith('/auth/v1/health')) return route.fulfill({ json: {} });
    if (path.endsWith('/manage-user-app-session')) {
      return route.fulfill({ json: { status: request.postDataJSON().action === 'claim' ? 'claimed' : 'active' } });
    }
    if (path.endsWith('/franchises')) return route.fulfill({ json: [
      { id: franchiseId, name: 'Preview Franchise Fixture', franchise_code: '5555', is_active: true },
    ] });
    if (path.endsWith('/franchise_users') && url.searchParams.has('auth_user_id')) {
      return route.fulfill({ json: [
        { id: 'master-profile', auth_user_id: masterId, role: 'master', email: user.email, is_active: true },
      ] });
    }
    return route.fulfill({ json: [] });
  });

  await page.goto(`${appUrl}/#/master`);
  await expect(page.getByRole('button', { name: 'Preview Franchise', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Designated Testing Accounts' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview Franchise', exact: true }).click();
  await expect(page.getByText(/Previewing .* as Owner/)).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Practice Proposals' })).toBeVisible();

  await page.getByRole('button', { name: 'Preview role: Owner' }).click();
  const roleMenu = page.getByRole('menu', { name: 'Preview role' });
  await expect(roleMenu.getByRole('menuitemradio', { name: 'Owner' })).toHaveAttribute('aria-checked', 'true');
  await expect(roleMenu.getByRole('menuitemradio')).toHaveText(['Owner', 'Admin', 'Book Keeper', 'Designer']);
  await page.screenshot({ path: testInfo.outputPath('franchise-preview-role-menu.png'), animations: 'disabled' });
  await roleMenu.getByRole('menuitemradio', { name: 'Book Keeper' }).click();
  await expect(page.getByText(/Previewing .* as Book Keeper/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin Panel' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Preview role: Book Keeper' }).click();
  await roleMenu.getByRole('menuitemradio', { name: 'Admin' }).click();
  await expect(page.getByText(/Previewing .* as Admin/)).toBeVisible();

  await page.getByRole('link', { name: 'Admin Panel' }).click();
  await expect(page.getByText('Live preview customer', { exact: true })).toBeVisible();
  expect(previewReads).toContainEqual({ p_franchise_id: franchiseId, p_role: 'admin', p_proposal_number: null });
  await page.getByText('Live preview customer', { exact: true }).click();
  await expect(page).toHaveURL(/proposal\/view\/PROP-PREVIEW-LIVE/);
  await expect.poll(() => previewReads).toContainEqual({
    p_franchise_id: franchiseId, p_role: 'admin', p_proposal_number: 'PROP-PREVIEW-LIVE',
  });
  await expect(page.getByRole('button', { name: 'Open Read-Only Builder' })).toBeVisible();
  await page.goBack();
  await expect(page.getByRole('link', { name: 'Admin Panel' })).toBeVisible();

  await page.getByRole('button', { name: 'Preview role: Admin' }).click();
  await roleMenu.getByRole('menuitemradio', { name: 'Designer' }).click();
  await expect(page.getByText(/Previewing .* as Designer/)).toBeVisible();
  await expect(page.getByRole('link', { name: 'Admin Panel' })).toHaveCount(0);
  await expect(page.getByText('Live preview customer', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Create Practice Proposal' }).click();
  await expect(page.getByRole('heading', { name: 'New Practice Proposal' })).toBeVisible();
  await page.getByPlaceholder('Enter customer name').fill('Local practice customer');
  await page.getByRole('button', { name: 'Proposal Summary' }).click();
  await expect(page).toHaveURL(/proposal\/view\/PRACTICE-/);
  await expect(page.getByRole('button', { name: 'Submit Proposal' })).toHaveCount(0);

  await page.evaluate(() => { location.hash = '#/'; });
  await expect(page.getByRole('heading', { name: 'Practice Proposals' })).toBeVisible();
  await expect(page.getByRole('row', { name: 'Open Local practice customer' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview role: Designer' }).click();
  await roleMenu.getByRole('menuitemradio', { name: 'Admin' }).click();
  await expect(page.getByRole('row', { name: 'Open Local practice customer' })).toHaveCount(0);
  await page.getByRole('link', { name: 'Admin Panel' }).click();
  await expect(page.getByText('Live preview customer', { exact: true })).toBeVisible();
  await expect(page.getByText('Local practice customer', { exact: true })).toHaveCount(0);
  expect(proposalWrites).toEqual([]);

  await page.getByRole('button', { name: 'Exit Preview' }).click();
  await expect(page.getByRole('button', { name: 'Preview Franchise', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Preview Franchise', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Preview role: Owner' })).toBeVisible();
  await page.getByRole('button', { name: 'Preview role: Owner' }).click();
  await roleMenu.getByRole('menuitemradio', { name: 'Designer' }).click();
  await expect(page.getByRole('row', { name: 'Open Local practice customer' })).toBeVisible();
});
