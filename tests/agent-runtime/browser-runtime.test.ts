import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  browserDiscoveryAllowed,
  discoverBrowsers,
  verifierRuntimeSync,
  workerEnv,
} from '@/lib/server/agent-runtime/browser-runtime';
import { verifyDraft } from '@/lib/server/agent-runtime/work-file-checks';

const dirs: string[] = [];
function tempDir(prefix: string) {
  const dir = mkdtempSync(path.join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  vi.unstubAllEnvs();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe('browser runtime discovery', () => {
  it('only auto-discovers in local or explicitly opted-in environments', () => {
    expect(browserDiscoveryAllowed({ NODE_ENV: 'test' })).toBe(false);
    expect(browserDiscoveryAllowed({ NODE_ENV: 'development' })).toBe(true);
    expect(browserDiscoveryAllowed({ NODE_ENV: 'production', HOSTNAME: '0.0.0.0' })).toBe(false);
    expect(browserDiscoveryAllowed({ NODE_ENV: 'production', OWNER_SINGLE_USER: 'true' })).toBe(true);
    expect(browserDiscoveryAllowed({ NODE_ENV: 'production', HOSTNAME: '127.0.0.1' })).toBe(true);
    expect(browserDiscoveryAllowed({ NODE_ENV: 'production', ZHIXU_LOCAL_BROWSER: '1' })).toBe(true);
  });

  it('orders configured browsers first, drops missing paths and dedupes case-insensitively', () => {
    const dir = tempDir('zhixu-browser-candidates-');
    const chrome = path.join(dir, 'chrome.exe');
    const edge = path.join(dir, 'edge.exe');
    writeFileSync(chrome, '');
    writeFileSync(edge, '');
    const browsers = discoverBrowsers({
      NODE_ENV: 'development',
      BEIKE_BROWSER: edge,
      BEIKE_BROWSER_CANDIDATES: JSON.stringify([chrome, path.join(dir, 'missing.exe'), edge]),
      ProgramFiles: path.join(dir, 'none'),
      'ProgramFiles(x86)': path.join(dir, 'none'),
      LOCALAPPDATA: path.join(dir, 'none'),
    } as NodeJS.ProcessEnv);
    expect(browsers).toEqual([edge, chrome]);
    expect(browsers).not.toContain(path.join(dir, 'missing.exe'));
  });

  it('returns the packaged worker only when both env paths exist, and discovers repo workers in dev', () => {
    expect(verifierRuntimeSync({ NODE_ENV: 'test' })).toBeUndefined();

    const dir = tempDir('zhixu-browser-runtime-');
    const scripts = path.join(dir, 'scripts');
    mkdirSync(scripts);
    for (const file of ['verify.mjs', 'browser-tool.mjs', 'browser-script-runner.cjs']) {
      writeFileSync(path.join(scripts, file), '');
    }
    const browser = path.join(dir, 'chrome.exe');
    writeFileSync(browser, '');
    const dev = verifierRuntimeSync({
      NODE_ENV: 'development',
      BEIKE_BROWSER: browser,
      ZHIXU_WORKER_SCRIPTS: scripts,
    } as NodeJS.ProcessEnv);
    expect(dev).toMatchObject({
      browser,
      worker: path.join(scripts, 'verify.mjs'),
    });
    expect(workerEnv(dev!)).toMatchObject({
      NODE_ENV: 'production',
      BEIKE_BROWSER: browser,
    });
    expect(JSON.parse(workerEnv(dev!).BEIKE_BROWSER_CANDIDATES!)).toContain(browser);
  });
});

const localBrowserAvailable =
  process.platform === 'win32' &&
  discoverBrowsers({
    NODE_ENV: 'development',
    ProgramFiles: process.env.ProgramFiles,
    'ProgramFiles(x86)': process.env['ProgramFiles(x86)'],
    LOCALAPPDATA: process.env.LOCALAPPDATA,
  } as NodeJS.ProcessEnv).length > 0;

describe('local draft verification', () => {
  it.runIf(localBrowserAvailable)(
    'verifies and attaches screenshots through an auto-discovered local browser',
    async () => {
      vi.stubEnv('NODE_ENV', 'development');
      const html = `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>测试草稿</title>
<style>html,body{margin:0;height:100%;overflow:hidden;font-family:sans-serif}canvas{position:fixed;inset:0;width:100vw;height:100vh;display:block}
.bar{position:fixed;left:8px;bottom:8px;display:flex;gap:8px;align-items:center;background:#fff;padding:4px}
button{height:44px;min-width:64px}</style></head>
<body><canvas id="stage" width="1280" height="720"></canvas>
<div class="bar"><button id="go">开始</button><button id="reset">重置</button><p id="out">ready</p></div>
<script>
const canvas=document.getElementById('stage'),ctx=canvas.getContext('2d');
const initial={position:[2,3,10],target:[0,0,0]};
let camera={position:[2,3,10],target:[0,0,0]},drag=null;
function draw(){ctx.fillStyle='#123';ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.fillStyle='#fd6';ctx.beginPath();ctx.arc(640+(camera.position[0]-2)*20,360,camera.position[2]*6,0,Math.PI*2);ctx.fill();}
function changed(){canvas.width=innerWidth;canvas.height=innerHeight;draw();}
let resolveReady;window.__openmaicWaitForStaticRuntime=new Promise(r=>{resolveReady=r;});
requestAnimationFrame(()=>{changed();resolveReady();});
window.__openmaic3d={snapshot:()=>({camera:{position:[...camera.position],target:[...camera.target]}})};
addEventListener('pointerdown',e=>{if(e.target===canvas)drag={x:e.clientX,y:e.clientY};});
addEventListener('pointermove',e=>{if(!drag)return;camera.position=[camera.position[0]+(e.clientX-drag.x)*0.02,camera.position[1],camera.position[2]+(e.clientY-drag.y)*0.02];drag={x:e.clientX,y:e.clientY};changed();});
addEventListener('pointerup',()=>{drag=null;});
addEventListener('wheel',e=>{camera.position[2]+=e.deltaY>0?1:-1;changed();},{passive:true});
document.getElementById('reset').onclick=()=>{camera={position:[...initial.position],target:[...initial.target]};changed();};
document.getElementById('go').onclick=()=>{document.getElementById('out').textContent='done'};
</script></body></html>`;
      const shots: Array<{ label: string; data: string }> = [];
      const report = await verifyDraft(
        {
          filename: 'draft.html',
          content: html,
          modelCheck: 'spatial',
          checks: [
            { action: 'equals', id: 'out', value: 'ready' },
            { action: 'click', id: 'go' },
            { action: 'equals', id: 'out', value: 'done' },
          ],
        },
        AbortSignal.timeout(90_000),
        shots,
      );
      expect(report.status).toBe('passed');
      expect(shots.length).toBeGreaterThan(0);
    },
    120_000,
  );
});
