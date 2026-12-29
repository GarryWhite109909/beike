// Run against an isolated installed desktop profile after "desktop.cjs check".
import { chromium, expect } from '@playwright/test';

const origin = process.argv[2];
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw Error('Expected local desktop origin');
const browser = await chromium.launch({
  channel: 'msedge',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1220, height: 720 } });
  const settings = await (await page.request.get(origin + '/api/model-config')).json();
  expect(settings.allowUserKeys).toBe(true);
  for (const id of ['deepseek', 'deepseek-token-plan']) {
    const preset = settings.presets.find((item) => item.id === id);
    expect(preset.capabilities.chat.models.map((model) => model.id)).toEqual([
      'deepseek-flash',
      'deepseek-v4-pro',
    ]);
  }
  console.log('DeepSeek Flash first for API and plan OK');
  page.setDefaultTimeout(15000);
  await page.addInitScript(() => {
    if (window === window.top)
      localStorage.setItem('openmaic:workspace:onboarding', JSON.stringify({ home: Date.now() }));
  });
  page.on('pageerror', (error) => console.error(error.message));
  const plaza = page.getByTestId('learning-plaza');
  const list = page.getByTestId('plaza-list');
  const leave = plaza.getByRole('button', { name: '返回工作台' });
  const back = plaza.getByRole('button', { name: '返回广场' });
  const nav = page.getByTestId('pro-nav-host-plaza');
  const lab = plaza.frameLocator('iframe');
  const search = plaza.getByLabel('搜索广场');
  async function returnHome() {
    await expect(leave).toBeInViewport();
    await leave.click();
    await expect(plaza).toHaveCount(0);
    await expect(page).not.toHaveURL(/view=plaza/);
    await expect(page.getByRole('textbox').first()).toBeVisible();
  }
  // The desktop opens at home. Wait for React to mount the workspace before
  // clicking its server-rendered navigation.
  const ready = page.waitForResponse((response) =>
    response.url().startsWith(origin + '/api/stages'),
  );
  await page.goto(origin + '/', { waitUntil: 'domcontentloaded' });
  await ready;
  await nav.click();
  await returnHome();
  console.log('Plaza -> workspace OK');
  await nav.click();
  await search.fill('打点计时器');
  const physics = plaza.getByRole('button', { name: '物理', exact: true });
  await physics.click();
  const open = plaza.locator('article').filter({ hasText: '交互实验工厂' }).getByText('进入实验');
  await open.scrollIntoViewIfNeeded();
  const position = () => list.evaluate((element) => element.scrollTop);
  const before = await position();
  await open.click();
  await expect(lab.locator('#metrics b').first()).toHaveText('1.269 s');
  await lab.locator('#param0').fill('1.6');
  await expect(lab.locator('#metrics b').first()).toHaveText('2.539 s');
  await back.click();
  await expect(search).toHaveValue('打点计时器');
  await expect(physics).toHaveAttribute('aria-pressed', 'true');
  await expect(open).toBeFocused();
  expect(await position()).toBe(before);
  console.log('Lab -> plaza, search, filter, focus and scroll OK', before);
  await plaza.getByRole('button', { name: /打开 .*三维课堂/ }).click();
  await expect(lab.locator('canvas#gl')).toBeVisible();
  await lab.locator('#btnExplode').click();
  await expect(lab.locator('#btnExplode')).toHaveText('复原');
  await page.setViewportSize({ width: 640, height: 460 });
  await expect(back).toBeInViewport();
  await returnHome();
  console.log('3D model, explode, narrow window -> workspace OK');
} finally {
  await browser.close();
}
