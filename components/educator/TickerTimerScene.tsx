'use client';

import { useEffect, useRef } from 'react';
import * as THREE from 'three';

export type TickerTimerSettings = {
  acceleration: number;
  frequency: number;
  playing: boolean;
  exploded: boolean;
  resetCount: number;
};

function mat(color: number, metalness = 0, roughness = 0.5) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness });
}

function block(
  parent: THREE.Object3D,
  dimensions: [number, number, number],
  color: number,
  position: [number, number, number],
  metalness = 0,
) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...dimensions), mat(color, metalness));
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function cylinder(
  parent: THREE.Object3D,
  radius: number,
  length: number,
  color: number,
  position: [number, number, number],
  alongX = false,
) {
  const mesh = new THREE.Mesh(
    new THREE.CylinderGeometry(radius, radius, length, 28),
    mat(color, 0.58, 0.31),
  );
  if (alongX) mesh.rotation.z = Math.PI / 2;
  mesh.position.set(...position);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

export function TickerTimerScene({
  settings,
  onElapsed,
  onFinished,
  onUnavailable,
}: {
  settings: TickerTimerSettings;
  onElapsed: (seconds: number) => void;
  onFinished: () => void;
  onUnavailable: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const state = useRef(settings);
  const elapsed = useRef(0);
  const elapsedCallback = useRef(onElapsed);
  const finishCallback = useRef(onFinished);
  const failureCallback = useRef(onUnavailable);
  const model = useRef<{ explode: (value: boolean) => void; clearMarks: () => void } | null>(null);

  useEffect(() => {
    state.current = settings;
  }, [settings]);
  useEffect(() => {
    elapsedCallback.current = onElapsed;
  }, [onElapsed]);
  useEffect(() => {
    finishCallback.current = onFinished;
  }, [onFinished]);
  useEffect(() => {
    failureCallback.current = onUnavailable;
  }, [onUnavailable]);

  useEffect(() => {
    const mount = host.current;
    if (!mount) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#e9f1f2');
    scene.fog = new THREE.Fog('#e9f1f2', 8, 18);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.1, 40);
    let azimuth = 0.68;
    let elevation = 1.08;
    let radius = 6.6;
    const aim = new THREE.Vector3(0, -0.18, 0);
    const aimCamera = () => {
      camera.position.set(
        aim.x + radius * Math.sin(elevation) * Math.sin(azimuth),
        aim.y + radius * Math.cos(elevation),
        aim.z + radius * Math.sin(elevation) * Math.cos(azimuth),
      );
      camera.lookAt(aim.x, aim.y, aim.z);
    };
    aimCamera();

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false });
    } catch {
      failureCallback.current();
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.8));
    renderer.setClearColor(0xe9f1f2, 1);
    mount.appendChild(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xeaf8ff, 0x59625a, 2));
    const key = new THREE.DirectionalLight(0xfff6e8, 3.2);
    key.position.set(-2, 6, 4);
    key.castShadow = true;
    scene.add(key);
    const fill = new THREE.DirectionalLight(0x81c7c2, 1.15);
    fill.position.set(4, 2, -3);
    scene.add(fill);

    const floor = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), mat(0xdbe7e9, 0, 0.92));
    floor.rotation.x = -Math.PI / 2;
    floor.position.y = -1.47;
    floor.receiveShadow = true;
    scene.add(floor);

    const bench = new THREE.Group();
    scene.add(bench);
    block(bench, [4.55, 0.14, 1.72], 0xf2f0e9, [0, -0.91, 0], 0.08);
    for (const x of [-1.92, 1.92])
      for (const z of [-0.62, 0.62])
        block(bench, [0.13, 0.68, 0.13], 0x76898a, [x, -1.31, z], 0.38);

    const caseGroup = new THREE.Group();
    bench.add(caseGroup);
    block(caseGroup, [1.78, 0.25, 1.02], 0x345b64, [-0.7, -0.71, -0.05], 0.42);
    block(caseGroup, [1.57, 0.035, 0.85], 0x477982, [-0.7, -0.565, -0.05], 0.55);
    for (const [x, color] of [
      [-1.28, 0xc5534d],
      [-0.96, 0x273d43],
    ] as const)
      cylinder(caseGroup, 0.07, 0.09, color, [x, -0.49, 0.41]);

    const coilGroup = new THREE.Group();
    bench.add(coilGroup);
    cylinder(coilGroup, 0.115, 0.57, 0x85999a, [-0.32, -0.325, -0.1], true);
    for (let i = 0; i < 7; i++)
      cylinder(
        coilGroup,
        0.18,
        0.036,
        i % 2 ? 0xb66e47 : 0xc07d51,
        [-0.57 + i * 0.075, -0.325, -0.1],
        true,
      );
    block(coilGroup, [0.1, 0.2, 0.32], 0x526d72, [0.08, -0.395, -0.1], 0.7);

    const magnetGroup = new THREE.Group();
    bench.add(magnetGroup);
    block(magnetGroup, [0.1, 0.36, 0.09], 0x647a7c, [-0.2, -0.31, -0.11], 0.73);
    block(magnetGroup, [0.42, 0.08, 0.09], 0x647a7c, [0.02, -0.13, -0.11], 0.73);
    block(magnetGroup, [0.1, 0.18, 0.09], 0x647a7c, [0.24, -0.22, -0.11], 0.73);

    const reedGroup = new THREE.Group();
    bench.add(reedGroup);
    block(reedGroup, [0.86, 0.025, 0.055], 0xaebfbd, [-0.56, -0.155, 0.045], 0.78);
    block(reedGroup, [0.12, 0.08, 0.11], 0x425d63, [-0.98, -0.19, 0.045], 0.45);
    cylinder(reedGroup, 0.018, 0.36, 0xd9e1d9, [-0.17, -0.34, 0.045]);

    const carbonGroup = new THREE.Group();
    bench.add(carbonGroup);
    const carbon = new THREE.Mesh(
      new THREE.CylinderGeometry(0.15, 0.15, 0.026, 40),
      mat(0x303b3d, 0.36, 0.72),
    );
    carbon.position.set(-0.17, -0.535, 0.045);
    carbonGroup.add(carbon);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.038, 0.038, 0.04, 24),
      mat(0xc29459, 0.55, 0.38),
    );
    hub.position.set(-0.17, -0.51, 0.045);
    carbonGroup.add(hub);

    const tapeGroup = new THREE.Group();
    bench.add(tapeGroup);
    const paper = new THREE.Mesh(
      new THREE.PlaneGeometry(3.35, 0.19),
      new THREE.MeshStandardMaterial({ color: 0xf7efd9, roughness: 0.88, side: THREE.DoubleSide }),
    );
    paper.rotation.x = -Math.PI / 2;
    paper.position.set(0, -0.52, 0.045);
    tapeGroup.add(paper);
    for (const z of [-0.053, 0.143]) {
      const edge = new THREE.Mesh(new THREE.BoxGeometry(3.35, 0.006, 0.008), mat(0xe0d0ad));
      edge.position.set(0, -0.51, z);
      tapeGroup.add(edge);
    }
    const markers = new THREE.Group();
    tapeGroup.add(markers);
    const markerGeometry = new THREE.SphereGeometry(0.024, 12, 10);
    const markerMaterial = mat(0x29383a, 0, 0.36);

    const trackGroup = new THREE.Group();
    bench.add(trackGroup);
    block(trackGroup, [2.48, 0.1, 0.68], 0x9b8b70, [1.06, -0.63, 0.045], 0.12);
    for (const x of [0.18, 1.96]) {
      block(trackGroup, [0.14, 0.16, 0.14], 0x77817a, [x, -0.76, 0.045], 0.18);
    }
    for (const z of [-0.165, 0.255]) {
      block(trackGroup, [2.25, 0.045, 0.055], 0x879b99, [1.06, -0.57, z], 0.68);
    }
    for (let x = 0.05; x <= 2.1; x += 0.3) {
      block(trackGroup, [0.055, 0.025, 0.48], 0xb9c5bf, [x, -0.58, 0.045], 0.34);
    }

    const trolleyGroup = new THREE.Group();
    bench.add(trolleyGroup);
    trolleyGroup.position.set(1.52, -0.39, 0.045);
    block(trolleyGroup, [0.48, 0.12, 0.34], 0x2d7e85, [0, 0, 0], 0.42);
    block(trolleyGroup, [0.29, 0.14, 0.31], 0xdce8e4, [0.02, 0.12, 0], 0.12);
    for (const x of [-0.16, 0.17])
      for (const z of [-0.21, 0.21]) {
        const wheel = new THREE.Mesh(
          new THREE.CylinderGeometry(0.083, 0.083, 0.035, 24),
          mat(0x253c43, 0.5),
        );
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(x, -0.08, z);
        trolleyGroup.add(wheel);
      }

    const parts = [
      { group: caseGroup, home: [-0.7, 0, 0] as const, apart: [-0.7, -0.17, -0.08] as const },
      { group: coilGroup, home: [0, 0, 0] as const, apart: [-0.19, 0.05, -0.12] as const },
      { group: magnetGroup, home: [0, 0, 0] as const, apart: [-0.05, 0.18, -0.04] as const },
      { group: reedGroup, home: [0, 0, 0] as const, apart: [0.02, 0.25, 0.15] as const },
      { group: carbonGroup, home: [0, 0, 0] as const, apart: [0.08, 0.21, 0.19] as const },
      { group: tapeGroup, home: [0, 0, 0] as const, apart: [0, 0.13, 0.36] as const },
      {
        group: trolleyGroup,
        home: [1.52, -0.39, 0.045] as const,
        apart: [1.7, -0.39, 0.045] as const,
      },
    ];
    model.current = {
      explode: (value) =>
        parts.forEach((part) => {
          const position = value ? part.apart : part.home;
          part.group.position.set(position[0], position[1], position[2]);
        }),
      clearMarks: () => {
        markers.clear();
        elapsed.current = 0;
      trolleyGroup.position.x = 1.52;
      },
    };

    let dragging = false;
    let previousX = 0;
    let previousY = 0;
    const pointerDown = (event: PointerEvent) => {
      dragging = true;
      previousX = event.clientX;
      previousY = event.clientY;
      renderer.domElement.setPointerCapture(event.pointerId);
    };
    const pointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      azimuth += (event.clientX - previousX) * 0.008;
      elevation = Math.max(0.42, Math.min(2.48, elevation - (event.clientY - previousY) * 0.007));
      previousX = event.clientX;
      previousY = event.clientY;
      aimCamera();
    };
    const pointerUp = () => {
      dragging = false;
    };
    const wheel = (event: WheelEvent) => {
      radius = Math.max(4.3, Math.min(9, radius + event.deltaY * 0.003));
      aimCamera();
    };
    renderer.domElement.addEventListener('pointerdown', pointerDown);
    renderer.domElement.addEventListener('pointermove', pointerMove);
    renderer.domElement.addEventListener('pointerup', pointerUp);
    renderer.domElement.addEventListener('pointercancel', pointerUp);
    renderer.domElement.addEventListener('wheel', wheel, { passive: true });

    const resize = () => {
      const width = mount.clientWidth;
      const height = mount.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(mount);
    resize();

    let frame = 0;
    let lastFrame = performance.now();
    let lastMarker = -1;
    const draw = (now: number) => {
      frame = requestAnimationFrame(draw);
      const dt = Math.min(0.05, (now - lastFrame) / 1000);
      lastFrame = now;
      const current = state.current;
      if (current.playing) {
        elapsed.current += dt;
        const sampleInterval = Math.max(0.04, 5 / current.frequency);
        const index = Math.floor(elapsed.current / sampleInterval);
        if (index !== lastMarker && index <= 12) {
          lastMarker = index;
          const t = index * sampleInterval;
          const displacement = 0.25 * t + 0.5 * current.acceleration * t * t;
          const mark = new THREE.Mesh(markerGeometry, markerMaterial);
          mark.position.set(-0.17 + displacement * 0.72, -0.494, 0.045);
          markers.add(mark);
          trolleyGroup.position.x = 1.52 + displacement * 0.18;
          elapsedCallback.current(t);
        }
        if (elapsed.current >= 1.25) {
          state.current = { ...current, playing: false };
          finishCallback.current();
        }
      }
      renderer.render(scene, camera);
    };
    frame = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      renderer.domElement.removeEventListener('pointerdown', pointerDown);
      renderer.domElement.removeEventListener('pointermove', pointerMove);
      renderer.domElement.removeEventListener('pointerup', pointerUp);
      renderer.domElement.removeEventListener('pointercancel', pointerUp);
      renderer.domElement.removeEventListener('wheel', wheel);
      scene.traverse((object) => {
        if (object instanceof THREE.Mesh) {
          object.geometry.dispose();
          object.material.dispose();
        }
      });
      markerGeometry.dispose();
      markerMaterial.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === mount) mount.removeChild(renderer.domElement);
      model.current = null;
    };
  }, []);

  useEffect(() => {
    model.current?.explode(settings.exploded);
  }, [settings.exploded]);
  useEffect(() => {
    elapsed.current = 0;
    model.current?.clearMarks();
    elapsedCallback.current(0);
  }, [settings.resetCount]);

  return (
    <div
      className="ticker-scene"
      ref={host}
      aria-label="打点计时器与小车牵引纸带的三维实验模型"
      role="img"
    />
  );
}
