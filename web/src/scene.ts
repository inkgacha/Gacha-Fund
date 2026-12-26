// The moving 3D parts of the page: capsules drifting behind it, and the 256 seats in the window.
import * as THREE from 'three';
import { Capsules, studio } from './capsules';

const rnd = (i: number, k = 0) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
const calm = matchMedia('(prefers-reduced-motion: reduce)');

function start(canvas: HTMLCanvasElement, maxRatio: number) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' });
  r.toneMapping = THREE.NeutralToneMapping;
  r.setPixelRatio(Math.min(devicePixelRatio, maxRatio));
  const scene = new THREE.Scene();
  scene.environment = studio(r); scene.environmentIntensity = 0.8;
  const sun = new THREE.DirectionalLight('#fff0dd', 2.4); sun.position.set(-4, 8, 7); scene.add(sun);
  return { r, scene };
}

/** Calls draw(seconds, step) while the canvas is on screen. With reduced motion it draws only when asked. */
function loop(canvas: HTMLCanvasElement, draw: (t: number, dt: number) => void) {
  let id = 0, last = 0, t = 0, seen = false;
  const frame = (now: number) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt; draw(t, dt); id = requestAnimationFrame(frame); };
  const check = () => { cancelAnimationFrame(id); if (!seen || document.hidden) return; if (calm.matches) return draw(t, 1); last = performance.now(); id = requestAnimationFrame(frame); };
  const eye = new IntersectionObserver(([e]) => { seen = e.isIntersecting; check(); }); eye.observe(canvas);
  document.addEventListener('visibilitychange', check); calm.addEventListener('change', check);
  return { once: () => { if (calm.matches) draw(t, 1); }, stop: () => { cancelAnimationFrame(id); eye.disconnect(); document.removeEventListener('visibilitychange', check); calm.removeEventListener('change', check); } };
}

export const TINTS = ['#2f7de0', '#1fae7c', '#ff8a2b', '#8a5bff', '#ff6fa3', '#19b5c9', '#f4c22b', '#e2341f'];

export function mountSky(canvas: HTMLCanvasElement) {
  const { r, scene } = start(canvas, 1.5);
  scene.fog = new THREE.Fog('#5a28cf', 9, 30);
  const cam = new THREE.PerspectiveCamera(42, 1, 0.1, 60);
  const n = innerWidth < 700 ? 30 : 64, caps = new Capsules(n); scene.add(caps.group);
  for (let i = 0; i < n; i++) caps.color(i, TINTS[i % TINTS.length]);
  let w = 1, h = 1, mx = 0, my = 0, px = 0, py = 0, sy = scrollY;
  const size = () => { w = innerWidth; h = innerHeight; r.setSize(w, h, false); cam.aspect = w / h; cam.updateProjectionMatrix(); run.once(); };
  const move = (e: PointerEvent) => { mx = e.clientX / w - 0.5; my = e.clientY / h - 0.5; };
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const run = loop(canvas, (t, dt) => {
    const k = 1 - Math.exp(-dt * 4); px += (mx - px) * k; py += (my - py) * k; sy += (scrollY - sy) * (1 - Math.exp(-dt * 9));
    cam.position.set(px * 1.6, -py * 1.1, 12); cam.lookAt(px * 0.4, 0, -6);
    for (let i = 0; i < n; i++) {
      // Big ones keep to the edges and the rest stay far off in the haze, so none of them fights with the words.
      const near = cam.aspect > 1.1 && i % 4 === 0, z = near ? 2 - rnd(i, 1) * 9 : -11 - rnd(i, 1) * 12, tall = (12 - z) * 0.95 + 3, wide = tall * Math.max(0.5, cam.aspect);
      const side = near ? Math.sign(rnd(i, 4) - 0.5) * (0.37 + rnd(i, 11) * 0.12) : rnd(i, 4) - 0.5;
      const y = rnd(i, 2) * tall + t * (0.12 + rnd(i, 3) * 0.2) + sy * 0.006;
      p.set(side * wide, (((y % tall) + tall) % tall) - tall / 2, z);
      q.setFromEuler(e.set(rnd(i, 5) * 6 + t * (rnd(i, 6) - 0.5) * 0.9, rnd(i, 7) * 6 + t * 0.25, rnd(i, 8) * 6 + sy * 0.0015 * (rnd(i, 9) - 0.5) * 6));
      caps.place(i, p, q, near ? 0.3 + rnd(i, 10) ** 2 * 0.8 : 0.3 + rnd(i, 10) * 0.45);
    }
    caps.commit(); r.render(scene, cam);
  });
  addEventListener('resize', size); addEventListener('pointermove', move, { passive: true }); size();
  return () => { run.stop(); removeEventListener('resize', size); removeEventListener('pointermove', move); caps.dispose(); r.dispose(); };
}

export type Look = { color: string; on: boolean; falling: boolean };

export function mountSeats(canvas: HTMLCanvasElement) {
  const { r, scene } = start(canvas, 2);
  const cam = new THREE.OrthographicCamera(-8, 8, 8, -8, 0.1, 40); cam.position.z = 20;
  const caps = new Capsules(256); scene.add(caps.group);
  const lift = new Float32Array(256), spin = new Float32Array(256), wob = new Float32Array(256);
  let looks: Look[] = [], hover = -1, shaking = false, next = 1;
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler();
  const run = loop(canvas, (t, dt) => {
    if (t > next) { next = t + 0.35; wob[Math.floor(Math.random() * 256)] = 1; }
    for (let i = 0; i < 256; i++) {
      const l = looks[i], up = l?.on ? 1 : i === hover ? 0.7 : 0;
      lift[i] += (up - lift[i]) * (1 - Math.exp(-dt * 14)); wob[i] *= Math.exp(-dt * 2.2);
      spin[i] += ((l?.on ? Math.PI * 2 : 0) - spin[i]) * (1 - Math.exp(-dt * 7));
      const j = shaking ? 0.09 : 0;
      p.set((i % 16) - 7.5 + Math.sin(t * 47 + i * 2.1) * j, 7.5 - Math.floor(i / 16) + Math.cos(t * 53 + i * 1.3) * j - (l?.falling ? 0.08 + Math.sin(t * 2.4 + i) * 0.05 : 0), lift[i] * 3);
      e.set(-0.42 + spin[i], shaking ? Math.sin(t * 20 + i) * 0.4 : 0, (rnd(i, 3) - 0.5) * 1.5 + Math.sin(t * 13) * wob[i] * 0.5 + (l?.falling ? Math.sin(t * 2.4 + i) * 0.25 : 0));
      caps.place(i, p, q.setFromEuler(e), (l?.falling ? 0.37 : 0.445) * (1 + lift[i] * 0.3));
    }
    caps.commit(); r.render(scene, cam);
  });
  const size = new ResizeObserver(() => { r.setSize(canvas.clientWidth, canvas.clientHeight, false); run.once(); }); size.observe(canvas);
  return {
    show(next_: Look[]) { looks = next_; next_.forEach((l, i) => caps.color(i, l.falling ? '#4a3a78' : l.color)); run.once(); },
    hover(i: number) { hover = i; run.once(); },
    shake(on: boolean) { shaking = on; },
    stop() { run.stop(); size.disconnect(); caps.dispose(); r.dispose(); },
  };
}
