import { expect, it } from 'vitest';
import { desktopVerifierAvailable } from '@/lib/server/agent-runtime/desktop-verify';
import { prepareHtml, verifyHtml } from '@/lib/server/agent-runtime/work-file-checks';
import { runtimeCapabilitiesFor } from '@/lib/server/agent-runtime/runtime-capabilities';

it('embeds the advertised ECharts entry and checks a sample-size lesson offline', async () => {
  const snapshot = runtimeCapabilitiesFor(process.cwd());
  const chart = snapshot.browser.find((lib) => lib.package === 'echarts');
  expect(chart?.entry).toContain('/vendor/interactive/echarts@');
  const file = {
    filename: 'sample.html',
    content: `<!doctype html><html lang="zh"><head><meta charset="utf-8">
      <script src="${chart!.entry}"></script></head>
      <body><h1>样本比例</h1>
      <button id="change">增加 5 个未通过的样本</button>
      <p id="ratio"></p><div id="chart" style="width:100%;height:240px"></div>
      <script>
        const plot = echarts.init(document.getElementById('chart'));
        function update(n) {
          plot.setOption({animation:false,xAxis:{type:'category',data:['通过率']},yAxis:{max:100},series:[{type:'bar',data:[100 * 3 / n]}]});
          document.getElementById('ratio').textContent=plot.getOption().series[0].data[0]+'%';
        }
        update(5);
        document.getElementById('change').onclick=()=>update(10);
      </script></body></html>`,
    checks: [
      { action: 'equals' as const, id: 'ratio', value: '60%' },
      { action: 'click' as const, id: 'change' },
      { action: 'equals' as const, id: 'ratio', value: '30%' },
    ],
  };
  const html = await prepareHtml(file);
  expect(html.length).toBeGreaterThan(500_000);
  expect(html.includes(chart!.entry)).toBe(false);
  if (desktopVerifierAvailable()) {
    const report = await verifyHtml(file, html);
    expect(report).toMatchObject({ status: 'passed', checkedSteps: 6 });
  }
}, 65000);
