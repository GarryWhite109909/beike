import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const studio = pathToFileURL(resolve('public/learning-plaza/experiment-studio.html')).href;

async function download(page: Page, button: string) {
  const pending = page.waitForEvent('download');
  await page.locator(button).click();
  return readFile(await (await pending).path(), 'utf8');
}

test.beforeEach(async ({ page }) => {
  await page.goto(studio);
});

test('pendulum period scales with length and gravity and is independent of mass', async ({
  page,
}) => {
  const period = page.locator('#metrics b').first();
  const initial = await page.locator('#tables').innerText();
  await expect(period).toHaveText('1.269 s');
  await page.click('#pin');
  await page.fill('#param0', '1.6');
  await expect(period).toHaveText('2.539 s');
  await expect(page.locator('#baseline')).toContainText('1.269 s');
  await page.fill('#param2', '500');
  await expect(period).toHaveText('2.539 s');
  await page.fill('#param1', '1.6');
  await expect(period).toHaveText('6.283 s');
  await page.click('#clear');
  await page.click('#reset');
  expect(await page.locator('#tables').innerText()).toEqual(initial);
  await page.click('#play');
  await expect(page.locator('#reading')).not.toHaveText('0 s · 8°');
  await page.click('#play');
  await expect(page.locator('#play')).toHaveText('播放');
});

test('paper tape uses five intervals per measurement and converts m to cm', async ({ page }) => {
  await page.click('[data-lab=tape]');
  const rows = page.locator('tbody tr');
  await expect(rows).toHaveCount(5);
  await expect(rows.first().locator('td')).toHaveText(['0.1', '3.1', '0.31']);
  await expect(rows.last().locator('td')).toHaveText(['0.5', '7.9', '0.79']);
  await page.fill('#param0', '0');
  await page.fill('#param1', '60');
  await expect(rows).toHaveCount(6);
  await expect(rows.last().locator('td')).toHaveText(['0.5', '2.083', '0.25']);
  await page.fill('#param1', '30');
  await expect(rows).toHaveCount(3);
  await page.fill('#time', '1000');
  await expect(page.locator('#reading')).toContainText('12.5 cm');
  const csv = await download(page, '#csv');
  expect(csv).toContain('当前,0,30,0.25,0.5,4.167,0.25');
});

test('comparison, constant-function boundary and notes stay scoped to their template', async ({
  page,
}) => {
  await page.click('[data-lab=linear]');
  await page.fill('#predict', '猜想');
  await page.click('#pin');
  await page.fill('#param0', '-3');
  await page.fill('#param1', '4');
  await expect(
    page.locator('#tables table').first().locator('tbody tr').first().locator('td'),
  ).toHaveText(['-4', '12', '16']);
  await page.fill('#param0', '0');
  await expect(page.locator('#metrics')).toContainText('常函数');
  await page.click('[data-lab=pendulum]');
  await expect(page.locator('#predict')).toHaveValue('');
  await expect(page.locator('#tables table')).toHaveCount(1);
  await page.click('[data-lab=linear]');
  await expect(page.locator('#predict')).toHaveValue('猜想');
  await expect(page.locator('#tables table')).toHaveCount(2);
});

test('offline experiment preserves the prediction mode and inputs without copying private notes', async ({
  page,
  context,
}, info) => {
  await page.click('[data-lab=tape]');
  await page.click('#pin');
  await page.fill('#param0', '2.4');
  await page.fill('#predict', '课堂速记 <script>bad()</script>');
  await page.fill('#conclusion', '得出结论');
  const original = await page.locator('#tables').innerText();
  const report = await download(page, '#report');
  expect(report).toContain('课堂速记 &lt;script&gt;bad()&lt;/script&gt;');
  expect(report).not.toContain('<script');
  expect(report).toContain('得出结论');
  await page.click('#predictMode');
  await expect(page.locator('#chart')).toBeHidden();
  await expect(page.locator('#records')).toBeHidden();
  const pending = page.waitForEvent('download');
  await page.click('#saveLab');
  const local = info.outputPath('lesson.html');
  await (await pending).saveAs(local);
  const html = await readFile(local, 'utf8');
  expect(html).not.toContain('课堂速记');
  expect(html).not.toContain('得出结论');
  await context.setOffline(true);
  await page.goto(pathToFileURL(local).href);
  await expect(page.locator('#predictMode')).toHaveText('揭晓结果');
  await page.click('#predictMode');
  await expect(page.locator('#param0')).toHaveValue('2.4');
  expect(await page.locator('#tables').innerText()).toEqual(original);
});

test('mobile layouts fit and parameter edges produce finite plots', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  for (const lab of ['pendulum', 'linear', 'tape']) {
    await page.click('[data-lab=' + lab + ']');
    await page.click('#pin');
    for (const bound of ['min', 'max']) {
      for (const range of await page.locator('#controls input').all())
        await range.fill((await range.getAttribute(bound))!);
      expect(await page.locator('#scene').innerHTML()).not.toMatch(/NaN|Infinity|undefined/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(
        true,
      );
    }
  }
});
