import { test, expect } from '@playwright/test';

test.use({ locale: 'zh-CN', viewport: { width: 1280, height: 860 } });
test('launch tasks show concrete examples and send only the chosen skill', async ({
  page,
  context,
  baseURL,
}) => {
  test.skip(process.env.MOBILE_WORKSPACE_E2E !== 'true', 'Requires workspace and agent runtime');
  const url = baseURL!;
  await context.addCookies([{ url, name: 'locale', value: 'zh-CN' }]);
  await context.addInitScript(() =>
    localStorage.setItem('openmaic:workspace:onboarding', '{"home":1}'),
  );

  const payloads: { prompt: string; skill?: string; launchOptions?: string[] }[] = [];
  await page.route('**/api/agent/sessions', (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    payloads.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { error: 'Local test submission' } });
  });
  await page.goto(url + '/workspace', { waitUntil: 'domcontentloaded' });
  page.setDefaultTimeout(10000);
  const panel = page.getByTestId('pro-launch-panel');
  const click = (name: string) => panel.getByRole('button', { name, exact: true }).click();
  const prompt = page.getByTestId('pro-launch-prompt');
  const text = '帮我做一个打点计时器';
  const send = async (skill?: string) => {
    const n = payloads.length;
    await expect(prompt).toHaveText(text);
    await page.getByTestId('pro-launch-start').click();
    await expect.poll(() => payloads.length).toBe(n + 1);
    expect(payloads[n].prompt).toEqual(text);
    expect(payloads[n].skill).toEqual(skill);
    expect(payloads[n].launchOptions).toBeUndefined();
  };
  await panel.getByRole('button', { name: '备课', exact: true }).waitFor();
  await prompt.fill(text);

  // Selecting a task with existing works shows real sample cards that open a browsable page.
  await click('互动教具');
  const examples = page.getByTestId('pro-launch-examples');
  await expect(examples).toBeVisible();
  await expect(examples).toContainText('打点计时器 3D 模型');
  await examples.getByTestId('pro-launch-sample-ticker-timer-3d').click();
  await page.waitForURL('**/showcase/ticker-timer-3d');
  await expect(page.getByRole('heading', { name: '打点计时器 3D 模型' })).toBeVisible();
  await expect(page.locator('iframe')).toHaveAttribute(
    'src',
    '/learning-plaza/ticker-timer-3d.html',
  );
  await page.getByRole('link', { name: '用这个做一个' }).click();
  await page.waitForURL('**/workspace');
  await expect(prompt).toContainText('打点计时器3D模型');
  await prompt.fill(text);
  await send('interactive-lab');
  await click('取消互动教具');

  // No second-level questionnaire appears under any task.
  await click('备课');
  await expect(panel.getByRole('button', { name: '教学设计', exact: true })).toHaveCount(0);
  await send('lesson-coach');
  await click('取消备课');

  await click('做PPT');
  await expect(panel.getByRole('button', { name: '课堂讲解', exact: true })).toHaveCount(0);
  await send('ppt-workflow');
  await click('取消做PPT');

  await click('出题练习');
  await send('exam-authoring');
  await click('取消出题练习');

  await click('批改讲评');
  await send('homework-grading');
  await click('取消批改讲评');

  await click('写材料');
  await send('office-writing');
  await click('取消写材料');

  await send();

  // Less common scenarios live in one structured "more" panel.
  await page.setViewportSize({ width: 390, height: 844 });
  await click('更多');
  await expect(page.getByTestId('pro-launch-more')).toBeVisible();
  await panel.getByRole('button', { name: /处理表格数据/ }).click();
  await expect(page.getByTestId('pro-launch-examples')).toContainText('成绩表');
  await send('data-analysis');
  await click('取消处理表格数据');
  await send();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
