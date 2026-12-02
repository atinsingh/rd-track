import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { SEED, signIn } from '../helpers';
import { sql } from '../quality';
import { cardOf, childId, holdRemoval, holdRequests } from '../requests';

/**
 * Batch 2b gate, code counsel CCc-6 (CC-9; PRD FR-87, FR-36): "Review, then Allow" answers the
 * child's removal request. Maya asks to remove Clearkin from her MacBook; Ana opens Requests and
 * taps Review, which opens Protection with the Allow sheet on that device; Allow answers the
 * request in the same transaction (`request_id`). Marc, who had the request open, then taps
 * Not now: it is refused, and his card says Ana already allowed it. The request reads Allowed
 * for both parents, and the child's request is approved.
 *
 * Desktop only (one run): it writes a request and an approval on Maya's MacBook, under the
 * requests write lock and the removal lock removal-protection.spec holds for that device.
 */
const DEVICE = 'Maya’s MacBook';

async function seriousViolations(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze();
  return violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => ({ id: v.id, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.html.slice(0, 160)) }));
}

test.describe('Review, then Allow (CCc-6)', () => {
  test('Review opens the Allow sheet on the device; Allow answers the request; the co-parent’s Not now is refused', async ({ page, browser }, info) => {
    test.skip(info.project.name !== 'desktop-chromium', 'one run: it writes a shared request and approval');
    const releaseRequests = await holdRequests('write');
    const releaseRemoval = await holdRemoval();
    const maya = await childId('Maya');
    const device = (await sql(`SELECT id FROM devices WHERE name = $1`, [DEVICE])).rows[0] as { id: string };
    await sql(`DELETE FROM device_removal_approvals WHERE device_id = $1`, [device.id]);
    await sql(`UPDATE time_requests SET status = 'expired' WHERE device_id = $1 AND status IN ('open', 'talking')`, [device.id]);
    const { rows } = await sql(
      `INSERT INTO time_requests (organization_id, child_id, kind, device_id, local_date, created_at, expires_at)
       SELECT u.organization_id, u.id, 'removal', $2, current_date, now() - interval '1 minute', now() + interval '23 hours' FROM users u WHERE u.id = $1 RETURNING id`,
      [maya, device.id],
    );
    const id = (rows[0] as { id: string }).id;
    const started = new Date(Date.now() - 60_000).toISOString();
    const marcContext = await browser.newContext();
    try {
      // Marc has the request open.
      const marc = await marcContext.newPage();
      await signIn(marc, SEED.marc, 'en', '/family/requests');
      await expect(cardOf(marc, id).getByRole('button', { name: 'Not now' })).toBeVisible();

      // Ana: Review → Protection, the sheet on Maya's MacBook.
      await signIn(page, SEED.ana, 'en', '/family/requests');
      await cardOf(page, id).getByRole('link', { name: 'Review Maya’s request to remove Clearkin' }).click();
      await expect(page).toHaveURL(new RegExp(`/family/protection\\?device=${device.id}&request=${id}$`));
      const sheet = page.getByRole('dialog', { name: 'Allow removal?' });
      await expect(sheet).toBeVisible();
      await expect(sheet.getByText(DEVICE, { exact: true })).toBeVisible();
      expect(await seriousViolations(page)).toEqual([]);
      await sheet.getByRole('button', { name: 'Allow for 10 minutes', exact: true }).click();
      await expect(sheet.getByRole('status')).toContainText(/Removal allowed until \d{1,2}:\d{2}/);

      // Answered in the same transaction, by Ana.
      const req = (await sql(`SELECT r.status, u.display_name FROM time_requests r JOIN users u ON u.id = r.answered_by WHERE r.id = $1`, [id])).rows[0];
      expect(req).toEqual({ status: 'approved', display_name: expect.stringMatching(/^Ana/) });
      const approval = (await sql(`SELECT request_id FROM device_removal_approvals WHERE device_id = $1 AND via = 'app'`, [device.id])).rows[0];
      expect(approval).toEqual({ request_id: id });

      // Marc's Not now is refused: Ana already allowed it.
      await cardOf(marc, id).getByRole('button', { name: 'Not now' }).click();
      await expect(cardOf(marc, id)).toContainText('Ana already answered: Allowed');
      await expect(cardOf(marc, id).getByRole('button')).toHaveCount(0);
      expect(await seriousViolations(marc)).toEqual([]);
      expect((await sql(`SELECT status FROM time_requests WHERE id = $1`, [id])).rows[0]).toEqual({ status: 'approved' });

      // Both parents read it as allowed.
      for (const p of [page, marc]) {
        await p.goto('/family/requests');
        await expect(cardOf(p, id)).toContainText('Allowed');
        await expect(cardOf(p, id).getByRole('button', { name: 'Not now' })).toHaveCount(0);
      }
    } finally {
      await marcContext.close();
      await sql(`DELETE FROM device_removal_approvals WHERE device_id = $1`, [device.id]);
      await sql(`DELETE FROM family_alerts WHERE kind = 'request_outcome' AND data->>'request_id' = $1`, [id]);
      // The co-parent's "removal allowed" notice this test caused, so another spec's bell count is unchanged.
      await sql(`DELETE FROM notifications WHERE ref_id = $1 OR (ref_type = 'device' AND ref_id = $2 AND created_at >= $3)`, [id, device.id, started]);
      await sql(`DELETE FROM time_requests WHERE id = $1`, [id]);
      await releaseRemoval();
      await releaseRequests();
    }
  });
});
