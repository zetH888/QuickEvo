import { test, expect } from '../fixtures/channel.mjs';
import { openResults } from '../fixtures/results-list.mjs';

// A larger font must not cut the filters of the schedule, and the names say what they do. Synthetic data only.
for (const size of [100, 130]) {
    test(`phone labels: at 360 px and ${size}% the filters of the schedule are whole`, async ({ page, baseURL, site }) => {
        await page.setViewportSize({ width: 360, height: 740 });
        await openResults(page, { baseURL, site });
        // The font in CI is wider than in other places; the spacing stands for that.
        await page.addStyleTag({ content: `html { font-size: ${size}% } #schedule-view { letter-spacing: .6px } #schedule-view .schedule-filter-input { letter-spacing: .6px !important }` });
        await page.locator('#nav-schedule-button').click();
        const month = page.locator('#schedule-month-trigger-label');
        await expect(month).toHaveText('GRUDZIEŃ 2026');
        const cut = () => page.evaluate(() => {
            const measure = document.createElement('canvas').getContext('2d');
            return [...document.querySelectorAll('#schedule-month-trigger-label, #schedule-filters .schedule-filter-input')].flatMap(el => {
                const style = getComputedStyle(el);
                measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
                measure.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
                // The month is an ordinary element with an ellipsis; only a placeholder has to be measured.
                if (el.placeholder === undefined) return el.scrollWidth > el.clientWidth ? [el.textContent] : [];
                const text = el.placeholder, room = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
                return measure.measureText(text).width > room + 1 ? [text] : [];
            });
        });
        await expect.poll(cut).toEqual([]);
        // The longest month name too.
        await month.evaluate(el => { el.textContent = 'PAŹDZIERNIK 2026'; });
        await expect.poll(cut).toEqual([]);
        for (const control of await page.locator('#schedule-filters :is(button, input):visible').all()) {
            const { x, width, height } = await control.boundingBox();
            expect(x).toBeGreaterThanOrEqual(0);
            expect(x + width).toBeLessThanOrEqual(360);
            expect(height).toBeGreaterThanOrEqual(43.5);
        }
        // The table keeps room for rows.
        expect((await page.locator('#schedule-table-container').boundingBox()).height).toBeGreaterThanOrEqual(250);
    });
}

test('phone labels: the settings speak plainly', async ({ page, baseURL, site }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await openResults(page, { baseURL, site });
    await page.locator('#settings-open').click();
    const settings = page.locator('#settings');
    await expect(settings.getByRole('switch', { name: 'Kropka braków przy trasach' })).toHaveAccessibleDescription(/brakuje w arkuszu trasy/);
    await expect(settings.locator('summary', { hasText: 'Pomoc techniczna' })).toBeVisible();
    await expect(settings).not.toContainText('Debugger');
});
