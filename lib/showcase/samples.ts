/**
 * Browsable sample works.
 *
 * One source of truth for the home launch cards, the full-page showcase route
 * and the "用这个做一个" hand-off back to the workspace. A sample is a real
 * page under /public/learning-plaza, so the same URL works in the in-app
 * browser, in a new tab, and inside the showcase page's frame.
 */
export interface ShowcaseSample {
  readonly id: string;
  readonly title: string;
  readonly tag: string;
  readonly note: string;
  /** Public HTML page, browsable on its own. */
  readonly src: string;
  /** Cover thumbnail under /public. */
  readonly cover: string;
  /** Prompt used when the teacher asks for their own version. */
  readonly prompt: string;
}

export const SHOWCASE_SAMPLES: readonly ShowcaseSample[] = [
  {
    id: 'ticker-timer-3d',
    title: '打点计时器 3D 模型',
    tag: '物理 · 3D 模型',
    note: '通电打点 · 可拆解 · 拖动纸带看点距变化',
    src: '/learning-plaza/ticker-timer-3d.html',
    cover: '/learning-plaza/samples/ticker-timer-3d.png',
    prompt: '做一个打点计时器3D模型：通电后打点，能拆开看内部结构，拖动纸带观察点距变化。',
  },
  {
    id: 'experiment-studio',
    title: '课堂对照实验工厂',
    tag: '物理 / 数学 · 互动实验',
    note: '单摆 · 打点计时器 · 一次函数，固定对照、只改一个变量',
    src: '/learning-plaza/experiment-studio.html',
    cover: '/learning-plaza/samples/experiment-studio.png',
    prompt: '做一个课堂对照实验页：可以固定一组条件，只改变一个变量，比较结果并导出实验记录。',
  },
];

export function getShowcaseSample(id: string | null | undefined): ShowcaseSample | undefined {
  return id ? SHOWCASE_SAMPLES.find((sample) => sample.id === id) : undefined;
}
