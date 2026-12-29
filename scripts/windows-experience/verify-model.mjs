import { setTimeout as wait } from 'node:timers/promises';
import { comparePng } from '../../render-service/src/interactive-verify-plan.ts';

// The packaged iframe fills the viewport. Read state but drive the public UI
// using actual pointer input. Do not send classroom events to standalone files.
export async function verifyModel(page, frame, kind, actions, capture) {
  const requireEffect = (ok, detail) => {
    if (!ok) throw Error(detail);
  };
  const canvas = await frame.$('canvas#stage');
  const box = await canvas?.boundingBox();
  requireEffect(
    box && box.width > 120 && box.height > 120 && box.y >= 0 && box.y + box.height <= 722,
    'Show canvas#stage within the desktop viewport',
  );
  const shot = () => page.screenshot({ clip: box, type: 'png', optimizeForSpeed: true });
  const changed = async (before, action) => {
    const delta = comparePng(before, await shot());
    requireEffect(delta.changed && delta.ratio > 0.00001, action + ': no visible effect on stage');
    actions.push(action);
  };
  const vector = (a) => Array.isArray(a) && a.length === 3 && a.every(Number.isFinite);
  const diff = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  const read = async () => {
    const s = await frame.evaluate(() => window.__openmaic3d?.snapshot?.());
    requireEffect(
      vector(s?.camera?.position) && vector(s?.camera?.target),
      'Expose __openmaic3d.snapshot().camera with position and target arrays',
    );
    return s;
  };
  const click = async (id) => {
    await frame.click('#' + id);
    await wait(400);
    return read();
  };
  const drag = async (x, y, dx, dy) => {
    await page.mouse.move(x, y);
    await page.mouse.down();
    try {
      await page.mouse.move(x + dx, y + dy, { steps: 8 });
    } finally {
      await page.mouse.up();
    }
    await wait(400);
    return read();
  };
  const initial = await read();
  if (kind === 'simulation' || (kind === 'assembly' && typeof initial.playing === 'boolean')) {
    if (!initial.playing) await click('play');
    const live = await read();
    const before = await shot();
    await wait(500);
    const next = await read();
    requireEffect(
      live.playing && Number.isFinite(live.time) && next.time > live.time,
      'Play must advance simulated time',
    );
    await changed(before, 'play');
    const paused = await click('play');
    await wait(350);
    const held = await read();
    requireEffect(
      held.playing === false && Number.isFinite(held.time) && held.time === paused.time,
      'Pause must stop simulated time',
    );
    actions.push('pause');
  }
  const x = box.x + box.width * 0.15,
    y = box.y + box.height * 0.22;
  const distance = (s) => diff(s.camera.position, s.camera.target);
  const beforeOrbit = await shot();
  const turned = await drag(x, y, 64, 28);
  requireEffect(
    diff(initial.camera.position, turned.camera.position) > 1e-5,
    'Drag empty space to orbit, leave upper-left clear',
  );
  await changed(beforeOrbit, 'orbit');
  const beforeZoom = await shot();
  await page.mouse.wheel({ deltaY: -180 });
  await wait(550);
  const zoomed = await read();
  requireEffect(
    Math.abs(distance(turned) - distance(zoomed)) > 1e-5,
    'Wheel must change camera distance',
  );
  await changed(beforeZoom, 'zoom');
  if (kind === 'assembly') {
    requireEffect(
      initial.exploded === 0 && initial.parts?.length >= 2,
      'Start assembled with at least two parts',
    );
    const before = await shot();
    const exploded = await click('explode');
    requireEffect(exploded.exploded > 0, 'Explode must separate parts');
    await changed(before, 'explode');
    await capture?.('1280 exploded');
    const p = exploded.parts?.find(
      (p) =>
        p.draggable &&
        p.visible &&
        vector(p.position) &&
        Number.isFinite(p.x) &&
        Number.isFinite(p.y) &&
        p.name &&
        p.id,
    );
    requireEffect(p, 'Expose a visible draggable part with viewport x,y and position');
    const beforeDrag = await shot();
    const moved = await drag(p.x, p.y, p.x > box.x + box.width / 2 ? -50 : 50, 20);
    const part = moved.parts?.find((q) => q.id === p.id);
    requireEffect(
      moved.selected === p.id && vector(part?.position) && diff(p.position, part.position) > 1e-5,
      'Part drag must select and move the part',
    );
    requireEffect(
      diff(exploded.camera.position, moved.camera.position) < 0.001 &&
        diff(exploded.camera.target, moved.camera.target) < 0.001,
      'Camera moved during part drag',
    );
    await changed(beforeDrag, 'select+drag');
    const beforeAssembly = await shot();
    const assembled = await click('explode');
    requireEffect(
      assembled.exploded === 0 && restored(initial, assembled),
      'Reassemble all moved parts',
    );
    await changed(beforeAssembly, 'reassemble');
  }
  const reset = await click('reset');
  requireEffect(
    diff(initial.camera.position, reset.camera.position) < 0.001 &&
      diff(initial.camera.target, reset.camera.target) < 0.001 &&
      initial.playing === reset.playing &&
      (kind !== 'assembly' ||
        (reset.exploded === 0 && !reset.selected && restored(initial, reset))),
    'Reset camera, playback and assembly state',
  );
  actions.push('reset');
  function restored(start, end) {
    return start.parts.every((p) => {
      const q = end.parts?.find((a) => a.id === p.id);
      return vector(p.position) && vector(q?.position) && diff(p.position, q.position) < 0.001;
    });
  }
}
