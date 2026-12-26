// InkGacha intro, 46 s. Everything is a function of the time, so any frame can be drawn on its own.
import * as THREE from '../web/node_modules/three/build/three.module.js';
import { RoundedBoxGeometry } from '../web/node_modules/three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from '../web/node_modules/three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from '../web/node_modules/three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../web/node_modules/three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from '../web/node_modules/three/examples/jsm/postprocessing/OutputPass.js';
import { Capsules, studio } from '../web/src/capsules.ts';
import coinUrl from '../art/coin.svg';
import iconUrl from '../web/public/icon.svg';
import dela from '../web/node_modules/@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2';
import * as update from './update.js';
import zen from '../web/node_modules/@fontsource/zen-kaku-gothic-new/files/zen-kaku-gothic-new-latin-700-normal.woff2';

const CLEAN = /clean(-?[\d.]+)?$/.exec(window.DIR || ''); // --dir clean draws the pictures without words, clean0.25 also moves them sideways
const UPDATE = /update$/.test(window.DIR || ''); // --dir update draws the first-cards update instead
const W = innerWidth, H = innerHeight;
const C = { violet: '#6b35e0', night: '#1a0a45', red: '#e2341f', deep: '#a51f12', yolk: '#f4c22b', paper: '#fbf7ff', ink: '#120b22' };
const HOLD = ['#2f7de0', '#1fae7c', '#ff8a2b', '#8a5bff', '#ff6fa3', '#19b5c9'];
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const seg = (t, a, b) => clamp((t - a) / (b - a));
const ease = (p) => p * p * p * (p * (p * 6 - 15) + 10);
const out = (p) => 1 - (1 - p) ** 4;
const back = (p) => 1 + 2.7 * (p - 1) ** 3 + 1.7 * (p - 1) ** 2;
const mix = (a, b, p) => a + (b - a) * p;
const rnd = (i, k = 0) => { const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return s - Math.floor(s); };
const V = (x, y, z) => new THREE.Vector3(x, y, z);

const stage = document.getElementById('stage');
stage.innerHTML = `<style>
#stage{background:${C.night};font-family:Zen;color:#fff;overflow:hidden}
#stage canvas{position:absolute;inset:0}
.w{display:inline-block;overflow:hidden;vertical-align:top;padding:.06em .04em .14em;margin:-.06em -.04em -.14em}
.w i{display:inline-block;font-style:normal;will-change:transform}
.say{position:absolute;font-family:Dela;line-height:1.08;letter-spacing:-.015em;text-shadow:0 6px 40px #12083aaa}
.say b{font-weight:400;color:${C.yolk}}
.tag{position:absolute;white-space:nowrap;font-family:Dela;background:${C.yolk};color:${C.ink};border-radius:14px;padding:14px 28px 18px;transform-origin:50% 120%}
.vig{position:absolute;inset:0;background:radial-gradient(ellipse at 50% 45%,#0000 52%,#0a0322b0 118%);pointer-events:none}
.fine{position:absolute;left:0;right:0;bottom:44px;text-align:center;font-size:25px;color:#d9ccff}
</style><div id="txt"></div>`;
const vig = Object.assign(document.createElement('div'), { className: 'vig' });
const txt = stage.querySelector('#txt'); txt.style.cssText = 'position:absolute;inset:0;z-index:3';

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(1); renderer.setSize(W, H); renderer.toneMapping = THREE.NeutralToneMapping; renderer.toneMappingExposure = 0.92;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
stage.prepend(renderer.domElement); renderer.domElement.after(vig);
const scene = new THREE.Scene(); scene.environment = studio(renderer); scene.environmentIntensity = 0.75;
scene.background = new THREE.Color('#5a28cf'); scene.fog = new THREE.Fog('#5a28cf', 16, 46);
const cam = new THREE.PerspectiveCamera(35, W / H, 0.1, 120);
const sun = new THREE.DirectionalLight('#fff0dd', 2.6); sun.position.set(-7, 13, 12); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.radius = 5; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
Object.assign(sun.shadow.camera, { left: -11, right: 11, top: 11, bottom: -11, near: 1, far: 45 }); scene.add(sun);
const rim = new THREE.PointLight('#b58bff', 160, 40); rim.position.set(9, 6, -5); scene.add(rim);
const glow = new THREE.PointLight('#ffd76a', 0, 14, 1.6); scene.add(glow);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, cam)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), 0.28, 0.6, 0.92)); composer.addPass(new OutputPass());

const phys = (color, o = {}) => new THREE.MeshPhysicalMaterial({ color, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.15, ...o });
const add = (geo, mat, x = 0, y = 0, z = 0, parent = scene) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = m.receiveShadow = true; parent.add(m); return m; };
const rbox = (w, h, d, r = 0.15) => new RoundedBoxGeometry(w, h, d, 6, r);
const canvas = (w, h, f) => { const c = Object.assign(document.createElement('canvas'), { width: w, height: h }); f(c.getContext('2d'), w, h); const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t; };
const image = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });

let tick = () => {};
window.seek = (t) => tick(t);
window.ready = (async () => {
  for (const [n, u] of [['Dela', dela], ['Zen', zen]]) document.fonts.add(await new FontFace(n, `url(${u})`).load());
  const [coinImg, iconImg] = await Promise.all([image(coinUrl), image(iconUrl)]);

  // ------------------------------------------------------------- the machine
  const machine = new THREE.Group(); scene.add(machine);
  const red = phys(C.red), white = phys('#fbf7ff', { roughness: 0.4 }), dark = phys('#1a1030', { roughness: 0.5 }), yolk = phys(C.yolk), steel = phys('#cfc8dd', { metalness: 0.85, roughness: 0.25 });
  add(rbox(6.3, 9.8, 2.4, 0.5), red, 0, 0.55, 0, machine);
  add(rbox(6.7, 0.7, 2.9, 0.25), phys(C.deep), 0, -4.1, 0, machine);
  add(rbox(5.4, 5.4, 0.2, 0.2), dark, 0, 2.35, 1.16, machine);
  for (const [w, h, x, y] of [[5.9, 0.36, 0, 5.12], [5.9, 0.36, 0, -0.42], [0.36, 5.9, 2.77, 2.35], [0.36, 5.9, -2.77, 2.35]]) add(rbox(w, h, 0.62, 0.16), white, x, y, 1.4, machine);
  add(rbox(5.4, 2.7, 0.3, 0.22), white, 0, -2.2, 1.2, machine);
  add(rbox(5.2, 1.25, 1.5, 0.35), yolk, 0, 6.05, 0.2, machine);
  const sign = add(new THREE.PlaneGeometry(4.6, 0.95), new THREE.MeshBasicMaterial({ transparent: true, map: canvas(1380, 285, (g, w, h) => { g.fillStyle = C.ink; g.font = '188px Dela'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('InkGacha', w / 2, h / 2 + 6); }) }), 0, 6.05, 0.965, machine); sign.castShadow = false;
  // chasing bulbs around the window
  const N = 44, bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.085, 14, 10), new THREE.MeshBasicMaterial({ color: '#fff' }), N); machine.add(bulbs);
  { const m = new THREE.Matrix4(); for (let i = 0; i < N; i++) { const s = Math.floor(i / 11), k = (i % 11) / 11 * 5.54 - 2.77; const p = [[k, 5.12], [2.77, 5.12 - (k + 2.77)], [-k, -0.42], [-2.77, -0.42 + (k + 2.77)]][s]; bulbs.setMatrixAt(i, m.makeTranslation(p[0], p[1], 1.74)); bulbs.setColorAt(i, new THREE.Color('#fff')); } }
  // crank
  const crank = new THREE.Group(); crank.position.set(-1.45, -2.15, 1.36); machine.add(crank);
  add(new THREE.CylinderGeometry(1.02, 1.08, 0.2, 64).rotateX(Math.PI / 2), steel, 0, 0, 0, crank);
  const knob = new THREE.Group(); crank.add(knob);
  add(new THREE.CylinderGeometry(0.82, 0.86, 0.22, 64).rotateX(Math.PI / 2), white, 0, 0, 0.16, knob);
  add(rbox(1.5, 0.42, 0.5, 0.2), red, 0, 0, 0.45, knob);
  // pot gauge
  add(rbox(2.5, 0.42, 0.16, 0.2), dark, 1.15, -1.42, 1.36, machine);
  const fill = add(rbox(2.34, 0.28, 0.16, 0.13), new THREE.MeshPhysicalMaterial({ color: C.yolk, emissive: C.yolk, emissiveIntensity: 0.35, roughness: 0.3, clearcoat: 1 }), 1.15, -1.42, 1.42, machine);
  // chute
  add(rbox(1.9, 1.3, 0.14, 0.3), steel, 1.15, -2.65, 1.37, machine);
  add(rbox(1.6, 1.05, 0.14, 0.26), new THREE.MeshBasicMaterial({ color: '#0c0618' }), 1.15, -2.65, 1.4, machine);

  const floor = add(new THREE.CircleGeometry(60, 64).rotateX(-Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#5a28cf', roughness: 0.38, clearcoat: 0.6, clearcoatRoughness: 0.3 }), 0, -4.46, 0);

  // ------------------------------------------------------------- 256 seats
  const seats = new Capsules(256); scene.add(seats.group);
  const YOU = 16 * 6 + 9;
  const home = (i) => V(-2.4 + (i % 16) * 0.32, 4.75 - Math.floor(i / 16) * 0.32, 1.42);
  const tilt = (i) => new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.42, 0, (rnd(i, 3) - 0.5) * 1.5));
  const float = (i, t) => { const a = rnd(i, 1) * 6.28, r = 1.7 + rnd(i, 2) * 8.5, z = ((rnd(i, 4) * 44 + t * 4.6) % 44) - 26; return V(Math.cos(a + t * 0.05) * r * 1.35, 1.2 + Math.sin(a + t * 0.05) * r, z); };
  const spin = (i, t) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(i, 5) * 6 + t * (rnd(i, 6) - 0.5) * 2.4, rnd(i, 7) * 6 + t * 0.7, rnd(i, 8) * 6 + t * (rnd(i, 9) - 0.5) * 2));
  // loose capsules that stay in the air behind the machine
  const extra = new Capsules(46); scene.add(extra.group);
  for (let i = 0; i < 46; i++) extra.color(i, [...HOLD, C.yolk, C.red][i % 8]);

  // ------------------------------------------------------------- the prize
  const big = { cup: null, lid: null };
  const hero = new THREE.Group(); scene.add(hero);
  const half = (a, b, m) => new THREE.Mesh(new THREE.SphereGeometry(0.5, 64, 32, 0, 6.2832, a, b), m);
  big.cup = half(Math.PI / 2, Math.PI / 2, phys(C.yolk, { side: THREE.DoubleSide })); big.lid = half(0, Math.PI / 2, phys('#efe6ff', { side: THREE.DoubleSide, roughness: 0.15 }));
  const ringGeo = new THREE.TorusGeometry(0.495, 0.03, 12, 80).rotateX(Math.PI / 2); big.cup.add(new THREE.Mesh(ringGeo, dark)); for (const m of [big.cup, big.lid]) { m.castShadow = true; hero.add(m); }
  const blot = canvas(1000, 1400, (g, w, h) => {
    g.fillStyle = '#efe7ff'; g.fillRect(0, 0, w, h); g.fillStyle = C.violet; g.fillRect(50, 50, w - 100, 1010);
    const c = document.createElement('canvas'); c.width = w; c.height = h; const b = c.getContext('2d'); b.filter = 'blur(26px)'; b.fillStyle = C.ink;
    for (let i = 0; i < 20; i++) { const x = rnd(i, 21) * (i < 6 ? 110 : 330), y = 240 + rnd(i, 22) * 640, r = i < 6 ? 95 + rnd(i, 23) * 80 : 22 + rnd(i, 23) * 62; for (const s of [-1, 1]) { b.beginPath(); b.arc(w / 2 + s * x, y, r, 0, 7); b.fill(); } }
    const d = b.getImageData(0, 0, w, h); for (let i = 3; i < d.data.length; i += 4) d.data[i] = clamp((d.data[i] - 105) * 9, 0, 255); b.putImageData(d, 0, 0); g.drawImage(c, 0, 0);
    g.fillStyle = '#fff'; for (const s of [-1, 1]) { g.beginPath(); g.ellipse(w / 2 + s * 92, 500, 44, 58, s * 0.25, 0, 7); g.fill(); } g.fillStyle = C.yolk; for (const s of [-1, 1]) { g.beginPath(); g.arc(w / 2 + s * 86, 510, 22, 0, 7); g.fill(); }
    g.fillStyle = C.ink; g.font = '92px Dela'; g.fillText('Ink NFT', 56, 1200); g.font = '50px Zen'; g.fillText('locked behind this card', 60, 1290);
  });
  const backTex = canvas(500, 700, (g, w, h) => { g.fillStyle = C.red; g.fillRect(0, 0, w, h); g.drawImage(iconImg, 110, 210, 280, 280); });
  const card = new THREE.Group(); scene.add(card);
  add(rbox(2.06, 2.86, 0.07, 0.03), phys('#fff'), 0, 0, 0, card);
  const face = add(new THREE.PlaneGeometry(2, 2.8), phys('#fff', { map: blot, roughness: 0.35 }), 0, 0, 0.0365, card); const rear = add(new THREE.PlaneGeometry(2, 2.8), phys('#fff', { map: backTex }), 0, 0, -0.0365, card); rear.rotation.y = Math.PI; face.castShadow = rear.castShadow = false;

  // ------------------------------------------------------------- money and ink
  const M = 90, money = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.085, 0.085, 0.03, 24).rotateX(Math.PI / 2), new THREE.MeshPhysicalMaterial({ color: '#ffc928', metalness: 0.55, roughness: 0.25, emissive: '#b97800', emissiveIntensity: 0.35 }), M); money.frustumCulled = false; scene.add(money);
  const pool = new THREE.Group(); pool.position.set(80, 0, 0); scene.add(pool);
  // the ink mirrors its own sky: dark overhead, violet and pink towards the horizon, two long lamps
  const sky = new THREE.Scene(); sky.add(new THREE.Mesh(new THREE.SphereGeometry(30, 48, 32), new THREE.MeshBasicMaterial({ side: THREE.BackSide, map: canvas(1024, 512, (g, w, h) => { const l = g.createLinearGradient(0, 0, 0, h); [[0, '#0b0420'], [0.2, '#1b0a52'], [0.36, '#5a25d8'], [0.45, '#b06bff'], [0.5, '#ff9fd0'], [0.52, '#6b35e0'], [1, '#140738']].forEach(([a, c]) => l.addColorStop(a, c)); g.fillStyle = l; g.fillRect(0, 0, w, h); }) })));
  for (const [x, y, z, w, col] of [[-9, 9, -12, 9, '#fff2d8'], [10, 12, -9, 5, '#ffd257'], [0, 16, 2, 6, '#ffffff']]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, 1.6), new THREE.MeshBasicMaterial({ color: new THREE.Color(col).multiplyScalar(4), side: THREE.DoubleSide })); m.position.set(x, y, z); m.lookAt(0, 0, 0); sky.add(m); }
  const pm = new THREE.PMREMGenerator(renderer), skyMap = pm.fromScene(sky, 0.01).texture;
  const inkGeo = new THREE.PlaneGeometry(64, 64, 260, 260).rotateX(-Math.PI / 2);
  const inkMesh = new THREE.Mesh(inkGeo, new THREE.MeshPhysicalMaterial({ color: '#7a52e8', metalness: 1, roughness: 0.09, envMap: skyMap, clearcoat: 1, clearcoatRoughness: 0.05, envMapIntensity: 1 })); inkMesh.receiveShadow = true; pool.add(inkMesh);
  const coinTex = canvas(1024, 1024, (g) => { g.drawImage(coinImg, 0, 0, 1024, 1024); });
  const coinFace = () => phys('#e9e9e9', { map: coinTex, roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.4 }); const coinMat = [phys(C.yolk, { metalness: 0.4 }), coinFace(), coinFace()];
  const SP = 130, drops = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 16, 12), phys('#3a1f92', { metalness: 0.8, roughness: 0.12 }), SP); drops.frustumCulled = false; pool.add(drops);
  const coins = Array.from({ length: 9 }, () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.16, 96), coinMat); m.castShadow = true; pool.add(m); return m; });
  const HIT = coins.map((_, i) => 37.1 + (i ? 0.9 + i * 0.26 : 0));
  const spot = coins.map((_, i) => (i ? [(rnd(i, 31) - 0.5) * 8.5, -4.5 + rnd(i, 32) * 6] : [0, 0]));
  const backFace = coinTex.clone(); backFace.center.set(0.5, 0.5); backFace.rotation = Math.PI;
  const logo = new THREE.Mesh(new THREE.CylinderGeometry(1.25, 1.25, 0.22, 128).rotateX(Math.PI / 2).rotateZ(Math.PI / 2), [coinMat[0], coinMat[1], phys('#e9e9e9', { map: backFace, roughness: 0.55, clearcoat: 0.25 })]); scene.add(logo);

  // ------------------------------------------------------------- camera: [time, position, target, lens]
  const keys = [
    [0, [0, 1.2, 15], [0, 1.2, 0], 48, 0], [4, [0, 1.2, 12.5], [0, 1.2, 0], 44, 0], [6.1, [-3.2, 0.6, 21], [0, 1.1, 0], 36, 0], [8, [3.4, 1.6, 19.6], [0, 1.1, 0], 36, 0],
    [9.4, [2.8, 3.2, 11.4], [0.2, 2.4, 1.4], 36, 0.24], [11.2, [-0.6, 3.1, 8.4], [0.7, 2.6, 1.4], 36, 0.32], [13.6, [0.6, 3.2, 8], [0.8, 2.6, 1.4], 36, 0.32],
    [15.4, [-2.8, 0.6, 16], [0, 0.9, 1.2], 36, 0.22], [19.4, [-1, -0.4, 13.2], [0.2, 0.3, 1.2], 36, 0.24],
    [20.8, [-3, -1.2, 9.4], [-0.5, -2, 1.4], 38, -0.21], [23.6, [-1.6, -1.5, 8.8], [-0.4, -2.05, 1.4], 38, -0.21],
    [25.4, [1.4, -2.2, 11.2], [0.7, -2.8, 3.4], 36, 0.26], [27, [0.8, -1.8, 11.4], [1.3, -2.2, 4.4], 36, 0.27], [31, [0.4, -1.5, 11.4], [1.35, -2.02, 4.4], 36, 0.25], [35.9, [2, -1.4, 10.9], [1.35, -2.02, 4.4], 36, 0.25],
  ];
  const at = (t) => {
    if (t >= 36 && t < 41) { const p = seg(t, 36, 41); return { p: V(80 + mix(-1.6, 1.6, ease(p)), mix(2.6, 4.2, p), mix(8.6, 9.6, p)), q: V(80, 0.55, 0), f: 40 }; }
    if (t >= 41) { const p = out(seg(t, 41, 46)); return { p: V(0, 1.2, mix(9, 12.6, p)), q: V(0, 1.2, 0), f: 42 }; }
    let i = 0; while (i < keys.length - 2 && keys[i + 1][0] <= t) i++;
    const a = keys[i], b = keys[i + 1], e = ease(seg(t, a[0], b[0]));
    return { p: V(...a[1]).lerp(V(...b[1]), e), q: V(...a[2]).lerp(V(...b[2]), e), f: mix(a[3], b[3], e), s: mix(a[4], b[4], e) };
  };

  // ------------------------------------------------------------- words
  // Each word rises out of its own line; the whole line drops away at the end.
  const say = (t, a, b, html, css, step = 0.085) => {
    if (t < a || t > b) return '';
    let n = 0; const leave = ease(seg(t, b - 0.32, b));
    const body = html.replace(/(<br>)|(<b>)|(<\/b>)|([^<\s]+)/g, (m, br, o, c, w) => { if (!w) return m; const p = out(seg(t, a + n * step, a + n * step + 0.5)); n++; return `<span class="w"><i style="transform:translateY(${(1 - p) * 115 - leave * 118}%) rotate(${(1 - p) * 7}deg)">${w}</i></span>`; });
    return `<div class="say" style="${css}">${body}</div>`;
  };
  const project = (v) => { const p = v.clone().project(cam); return [(p.x + 1) / 2 * W, (1 - p.y) / 2 * H]; };
  const tag = (t, a, b, v, label, dx = 0, dy = 0, size = 46) => { if (t < a || t > b) return ''; const [x, y] = project(v), s = back(seg(t, a, a + 0.45)) * (1 - ease(seg(t, b - 0.2, b))); return `<div class="tag" style="left:${x + dx}px;top:${y + dy}px;font-size:${size}px;transform:translate(-50%,-100%) scale(${Math.max(0, s)}) rotate(-3deg)">${label}</div>`; };

  const q0 = new THREE.Quaternion(), tmp = new THREE.Color(), dot = new THREE.Matrix4(), tint = new THREE.Color();
  const extraScene = UPDATE && await update.make({ scene, cam, W, H, C, V, canvas, image, phys, add, rbox, backTex, seg, ease, out, back, mix, say, project, txt });
  tick = (u) => {
    const t = UPDATE ? update.clock(u) : u;
    const k = at(t); const shake = 0.05 * Math.exp(-Math.max(0, t - 6) * 5) * (t > 6 ? 1 : 0) + 0.03 * Math.exp(-Math.max(0, t - 25) * 6) * (t > 25 ? 1 : 0);
    cam.position.copy(k.p).add(V(Math.sin(t * 0.9) * 0.05 + Math.sin(t * 71) * shake, Math.cos(t * 0.7) * 0.04 + Math.cos(t * 83) * shake, 0)); cam.lookAt(k.q); cam.fov = k.f; cam.setViewOffset(W, H, -(k.s ?? 0) * W - (Number(CLEAN?.[1]) || 0) * W, 0, W, H); cam.updateProjectionMatrix(); cam.updateMatrixWorld();
    const last = t >= 41, inPool = t >= 36 && !last;
    sun.position.set((inPool ? 80 : 0) - 7, 13, 12); sun.target.position.set(inPool ? 80 : 0, 0, 0); sun.target.updateMatrixWorld();
    scene.background.set(inPool ? '#6231dc' : last ? '#6231dc' : '#5a28cf'); scene.fog.color.copy(scene.background); scene.fog.near = inPool ? 12 : 16;

    // machine: drops in on the beat at 4 s with a squash
    const drop = seg(t, 4, 4.9), land = t > 4.9 ? Math.exp(-(t - 4.9) * 7) * Math.cos((t - 4.9) * 24) : 0;
    machine.visible = t >= 4 && !last && !inPool; floor.visible = t >= 3.6 && !last && !inPool;
    machine.position.y = (1 - drop * drop) * 20; machine.scale.set(1 + land * 0.05, 1 - land * 0.06, 1 + land * 0.05);
    const turning = t > 21.6 && t < 23.9;
    const away = ease(seg(t, 26.9, 28.3)); machine.position.x = away * 5.5; machine.position.z = -away * 12; seats.group.position.set(machine.position.x, 0, last ? 0 : machine.position.z);
    if (last) seats.group.position.x = 0;
    machine.rotation.z = turning ? Math.sin(t * 60) * 0.0025 : 0;
    for (let i = 0; i < N; i++) { const on = ((i - Math.floor(t * (turning ? 22 : 9))) % 4 + 4) % 4 === 0 || (t > 19.2 && t < 21.4 && Math.floor(t * 8) % 2 === 0); bulbs.setColorAt(i, tint.set('#ffd257').multiplyScalar(on ? 2.4 : 0.42)); } bulbs.instanceColor.needsUpdate = true;
    // three clunks of the crank
    const clunk = [21.6, 22.4, 23.2].reduce((s, a) => s + back(seg(t, a, a + 0.5)), 0); knob.rotation.z = -clunk * Math.PI * 2 / 3;
    const pot = t < 20.9 ? ease(seg(t, 15.2, 19.2)) : 1 - ease(seg(t, 23.2, 23.9)); fill.scale.x = Math.max(0.03, pot); fill.position.x = 1.15 - 1.17 * (1 - fill.scale.x);

    // seats fly in, then sit in the window
    seats.group.visible = !inPool;
    for (let i = 0; i < 256; i++) {
      const go = 4.7 + rnd(i, 10) * 0.9, p = last ? 0 : ease(seg(t, go, go + 0.75));
      const a = float(i, last ? t * 0.5 : Math.min(t, go)), h = home(i); const pos = a.lerp(h, p); pos.z += Math.sin(p * Math.PI) * 3;
      const rot = spin(i, t).slerp(tilt(i), p); let size = mix(0.42, 0.146, p);
      if (last) { const r = Math.hypot(pos.x, pos.y - 1.2); const need = 5.2 + 2.6 * Math.abs(pos.x) / Math.max(r, 0.1) + Math.max(0, -pos.z) * 0.42; if (r < need) { pos.x *= need / Math.max(r, 0.1); pos.y = 1.2 + (pos.y - 1.2) * need / Math.max(r, 0.1); } if (pos.z > 5) size = 0; }
      if (!last && t < 4 && pos.z > 5 && Math.hypot(pos.x, pos.y - 1.2) < 3) size *= 1 - seg(pos.z, 5, 8);
      const c = HOLD[Math.floor(rnd(i, 12) * 6)]; let hue = t < 4.7 || last ? [...HOLD, C.yolk, C.red][i % 8] : '#ffffff';
      if (!last && t >= 4.7) { const taken = 9 + rnd(i, 13) * 6; const s = seg(t, taken, taken + 0.3); tmp.set([...HOLD, C.yolk, C.red][i % 8]).lerp(tint.set('#ffffff'), seg(t, 5.6, 6.4)); if (rnd(i, 14) < 0.62) tmp.lerp(tint.set(c), s); if (s > 0 && s < 1 && rnd(i, 14) < 0.62) size *= 1 + Math.sin(s * Math.PI) * 0.3; hue = tmp; }
      if (i === YOU && !last) { const u = back(seg(t, 10.6, 11.2)) * (1 - ease(seg(t, 13.6, 14.2))); pos.z += u * 1.2; pos.x += u * 0.35; size *= 1 + u * 1.5; if (t > 10.6) hue = tmp.set(C.yolk); rot.multiply(q0.setFromEuler(new THREE.Euler(0, u * 3, u * 0.5))); }
      seats.place(i, pos, rot, size); seats.color(i, hue);
    } seats.commit();
    extra.group.visible = !inPool && !last && t > 4; for (let i = 0; i < 46; i++) extra.place(i, V((rnd(i, 41) - 0.5) * 34, -1.5 + rnd(i, 42) * 13 + Math.sin(t * 0.6 + i) * 0.35, -5 - rnd(i, 43) * 15), spin(i + 300, t * 0.5), (0.35 + rnd(i, 44) * 0.75) * out(seg(t, 5, 6))); extra.commit();

    // coins stream from the seats into the gauge
    for (let i = 0; i < M; i++) { const a = 14.9 + (i / M) * 3.8, p = seg(t, a, a + 0.9); const f = home((i * 37) % 256), g = V(1.15 + (rnd(i, 51) - 0.5) * 1.8, -1.42, 1.5), e = ease(p); const pos = f.lerp(g, e); pos.z += Math.sin(p * Math.PI) * (1 + rnd(i, 52)); pos.x += Math.sin(p * Math.PI) * (rnd(i, 53) - 0.5) * 1.6; dot.compose(pos, q0.setFromEuler(new THREE.Euler(t * 5 + i, t * 7 + i, 0)), V(1, 1, 1).multiplyScalar(p > 0 && p < 1 ? 1 : 0)); money.setMatrixAt(i, dot); } money.instanceMatrix.needsUpdate = true; money.visible = t > 14.8 && t < 20;

    // capsule: out of the chute, bounces, opens at 27
    hero.visible = t >= 24.1 && !inPool && !last; const f1 = seg(t, 24.2, 24.95), r1 = seg(t, 24.95, 26.1), open = seg(t, 27, 27.7);
    const hop = Math.abs(Math.sin(r1 * Math.PI * 2)) * (1 - r1) * 0.55;
    const end = V(1.35, -3.5, 4.6); hero.position.set(1.15, mix(-2.65, -3.62, f1 * f1), mix(1.2, 2.6, f1)).lerp(end, ease(r1)); hero.position.y += hop; hero.scale.setScalar(mix(0.8, 1.55, ease(r1))); hero.position.y = Math.max(hero.position.y, -4.42 + 0.5 * hero.scale.x);
    const shiver = t > 26.2 && t < 27 ? Math.sin(t * 55) * 0.07 * seg(t, 26.2, 27) : 0; hero.rotation.set((1 - ease(r1)) * 5 + 0.12, 0, shiver + (1 - ease(r1)) * 2);
    const op = out(open); big.lid.position.set(-0.75 * op, 0.95 * op, -0.75 * op); big.lid.rotation.set(-1.5 * op, 0, 1.4 * op);
    if (open > 0) { const sink = ease(seg(t, 28, 28.8)); big.lid.position.y -= sink * 0.93; }
    glow.position.set(1.35, -2.8, 4.9); glow.intensity = t > 26.6 && t < 36 ? 60 * Math.exp(-Math.max(0, t - 27.05) * 1.4) * seg(t, 26.6, 27.05) + 4 * seg(t, 27, 28) : 0;
    const up = out(seg(t, 27.05, 28.4)); card.visible = open > 0 && !inPool && !last; card.position.set(1.35, mix(-3.4, -1.55, up) + Math.sin(t * 1.6) * 0.05, 4.6 + up * 0.2); card.scale.setScalar(mix(0.15, 0.86, up)); card.rotation.set(-0.06, mix(-9.42, -0.26, up) + Math.sin(t * 0.9) * 0.1 + Math.PI * 2 * back(seg(t, 33, 33.8)), 0.04);

    // burn
    pool.visible = inPool;
    if (inPool) {
      const pos = inkGeo.attributes.position; for (let i = 0; i < pos.count; i++) { const x = pos.getX(i), z = pos.getZ(i); let y = Math.sin(x * 0.9 + t * 1.2) * 0.018 + Math.sin(z * 1.3 - t) * 0.015; for (let j = 0; j < 9; j++) { const a = t - HIT[j]; if (a <= 0) continue; const d = Math.hypot(x - spot[j][0], z - spot[j][1]), w = d - a * 3; y += Math.sin(w * 4.4) * Math.exp(-w * w * 0.7) * 0.42 * Math.exp(-a * 0.9) * (j ? 0.45 : 1) + (j ? 0.5 : 1) * Math.exp(-d * d * 1.6) * Math.sin(a * 7) * Math.exp(-a * 2.6) * 0.7; } pos.setY(i, y); } pos.needsUpdate = true; inkGeo.computeVertexNormals();
      coins.forEach((m, i) => { const a = t - HIT[i], fall = a < 0; m.visible = a > -1.5 && a < 1.6; const s = i ? 0.42 + rnd(i, 33) * 0.25 : 1.25; m.scale.setScalar(s); m.position.set(spot[i][0], fall ? -a * 1.2 + a * a * 4.4 + s * 0.6 : s * 0.6 - out(clamp(a / 1.5)) * s * 2.2, spot[i][1]); m.rotation.set(Math.PI / 2 - 0.25 + (fall ? a * 1.3 : a * 0.35), a * 0.5, 0.2); m.rotation.order = 'YXZ'; });
    }
    if (inPool) { for (let i = 0; i < SP; i++) { const j = i < 58 ? 0 : 1 + (i % 8), a = t - HIT[j] - 0.03, ang = rnd(i, 61) * 6.283, sp = (0.7 + rnd(i, 62) * 2) * (j ? 0.6 : 1), up = (3 + rnd(i, 63) * 4.6) * (j ? 0.65 : 1), y = up * a - 6.2 * a * a; const z = a > 0 && y > -0.1 ? (0.035 + rnd(i, 64) ** 3 * 0.17) * (j ? 0.7 : 1) : 0; dot.compose(V(spot[j][0] + Math.cos(ang) * (0.7 * (j ? 0.4 : 1) + sp * a), y, spot[j][1] + Math.sin(ang) * (0.7 * (j ? 0.4 : 1) + sp * a)), q0.identity(), V(z, z * (1 + Math.abs(up - 12 * a) * 0.05), z)); drops.setMatrixAt(i, dot); } drops.instanceMatrix.needsUpdate = true; }
    // logo
    logo.visible = last; if (last) { const p = back(seg(t, 41, 41.7)); logo.position.set(0, 2.55, 0); logo.scale.setScalar(Math.max(0.001, p)); logo.rotation.set(0.06 * Math.sin(t), (1 - out(seg(t, 41, 42.4))) * -9 + Math.sin(t * 0.8) * 0.25, 0); }

    const L = 'left:120px;', big1 = 'font-size:128px;', mid = 'font-size:104px;';
    const amount = (75 * (t < 20.9 ? ease(seg(t, 15.2, 19.2)) : 1)).toFixed(2), pct = Math.round(100 - 15 * ease(seg(t, 32.2, 34.4)));
    txt.innerHTML =
      say(t, 0.25, 2.1, 'Somewhere on Ink,', `left:0;right:0;text-align:center;top:466px;${big1}`)
      + say(t, 2.1, 4.05, 'a <b>capsule</b> <b>machine</b> <br> is waiting.', `left:0;right:0;text-align:center;top:400px;${big1}`)
      + say(t, 8.4, 10.6, '<b>256</b> <br> seats.', `${L}top:350px;font-size:190px;`)
      + say(t, 10.8, 14.1, 'Take one. <br> <b>Name</b> <b>your</b> <br> <b>price.</b>', `${L}top:350px;font-size:106px;`)
      + tag(t, 11.3, 13.7, home(YOU).add(V(0.35, 0.5, 1.2)), 'Yours: $20')
      + say(t, 14.6, 17.3, 'Every seat pays <br> <b>5%</b> <b>a</b> <b>week.</b>', `${L}top:360px;${mid}`)
      + say(t, 17.3, 20.4, 'It all lands <br> in <b>one</b> <b>pot.</b>', `${L}top:360px;${mid}`)
      + tag(t, 15.3, 20.6, V(1.15, -1.9, 1.5), `$${amount}`, 0, 100, 50)
      + say(t, 20.8, 24.6, '<b>Anyone</b> <br> can turn <br> the crank.', `left:1130px;top:330px;${big1}`)
      + say(t, 25.2, 27.1, 'A public <br> draw picks <br> the card.', `${L}top:360px;${mid}`)
      + say(t, 27.6, 31.4, 'Every card has <br> <b>an</b> <b>Ink</b> <b>NFT</b> <br> locked behind it.', `${L}top:330px;${mid}`)
      + say(t, 31.6, 35.9, 'Seat holders <br> buy it first, <br> <b>up</b> <b>to</b> <b>15%</b> <b>off.</b>', `${L}top:330px;${mid}`)
      + tag(t, 32, 35.8, V(2.25, -2.75, 4.8), `${pct}% of value`, 0, 0, 48)
      + say(t, 36.3, 38.4, 'Card money buys the coin.', `left:0;right:0;text-align:center;top:110px;${mid}`)
      + say(t, 38.4, 41, '<b>And</b> <b>burns</b> <b>it.</b>', `left:0;right:0;text-align:center;top:110px;font-size:150px;`)
      + say(t, 41.7, 47, 'InkGacha', `left:0;right:0;text-align:center;top:566px;font-size:178px;`)
      + say(t, 42.5, 47, 'Take a seat at <b>inkgacha.fund</b>', `left:0;right:0;text-align:center;top:800px;font-size:58px;`)
      + (t > 42.6 ? `<div class="fine" style="opacity:${seg(t, 42.8, 43.4)}">Contracts are not audited. A seat can cost its whole deposit, and a pack is a game of chance.</div>` : '');
    const flash = Math.max(...[4.9, 27.05, 36, 41].map((a) => (t >= a ? Math.exp(-(t - a) * 9) * 0.55 : 0)));
    txt.insertAdjacentHTML('beforeend', flash > 0.01 ? `<div style="position:absolute;inset:0;background:#fff;opacity:${flash}"></div>` : '');
    txt.style.opacity = 1; renderer.domElement.style.filter = t > 45.4 ? `brightness(${1 - seg(t, 45.4, 46)})` : ''; if (t > 45.4) txt.style.opacity = 1 - seg(t, 45.4, 46);
    if (CLEAN) { txt.innerHTML = ''; vig.style.display = 'none'; }
    if (UPDATE) { hero.visible = card.visible = false; if (u >= 2.75 && u < 15) { glow.intensity = 0; machine.visible = seats.group.visible = false; } extra.group.position.set(0, 2, u < 15 ? -14 : 0); extraScene(u); }
    composer.render();
  };
})();
