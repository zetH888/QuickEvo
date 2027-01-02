import { test, expect } from '../fixtures/channel.mjs';
import { modal, openDrive, save } from '../fixtures/drive.mjs';

// Two tabs compare with Drive before either saves, then both approve the same changes. Made-up data.
test('storage: a change already saved by another tab is not reported as a failure', async ({ page, baseURL, site }) => {
    const drive = await openDrive(page, { baseURL, site });
    await save(page);
    const other = await page.context().newPage();
    await drive.open(other);
    drive.files.route = drive.route('18:15', '09:00');
    const approve = tab => modal(tab).getByRole('button', { name: 'Zapisz zmiany' });
    for (const tab of [page, other]) {
        await tab.locator('#import-google-drive-button').click();
        await expect(approve(tab)).toBeVisible();
    }
    await approve(other).click();
    await expect(modal(other)).toBeHidden();
    await approve(page).click();
    await expect(modal(page)).toBeHidden();
    await page.locator('#search-input').fill('Próbna 7');
    await expect(page.locator('.trip-card').first()).toContainText('18:15');
});
