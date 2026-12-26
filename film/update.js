// The first-cards update, 24 s. Same world as the intro (film.js): borrowed scenes run on their own clock,
// and this file adds the real cards, the five tiers and the words. Rendered with --dir update.
import * as THREE from '../web/node_modules/three/build/three.module.js';
import a from './fuwa/2841.webp';
import b from './fuwa/4826.webp';
import c from './fuwa/2702.webp';
import d from './fuwa/1748.webp';

export const FUWA = [[2841, a], [4826, b], [2702, c], [1748, d]];
const TIERS = [['Common', '80%', ['fuwa angels'], '#fbf7ff'], ['Uncommon', '13%', ['Squink', 'Ink Brokers'], '#1fae7c'], ['Rare', '5%', ['Rekt Ink'], '#2f7de0'], ['Mythic', '1.8%', ['Octocore'], '#ff6fa3'], ['Legendary', '0.2%', ['PRTSCN'], '#f4c22b']];
const BURNED = 43.66; // million GACHA at the dead address on 26 December 2026
const IN = [3.5, 4, 4.5, 5], FLIP = [9.5, 10, 10.5, 11, 11.5];

export const clock = (u) => (u < 2.75 ? 17 + u : u < 15 ? 28.9 + (u - 2.75) * 0.25 : u < 19 ? 36 + (u - 15) : 41 + (u - 19));

export async function make({ scene, cam, W, H, C, V, canvas, image, phys, add, rbox, backTex, seg, ease, out, back, mix, say, project, txt }) {
  const pics = await Promise.all(FUWA.map(([, u]) => image(u)));
  const cardOf = (map, edge = '#fff') => {
    const g = new THREE.Group(); scene.add(g); add(rbox(2.06, 2.86, 0.07, 0.03), phys(edge), 0, 0, 0, g);
    const front = add(new THREE.PlaneGeometry(2, 2.8), phys('#fff', { map, roughness: 0.4, clearcoat: 0.6 }), 0, 0, 0.0365, g), rear = add(new THREE.PlaneGeometry(2, 2.8), phys('#fff', { map: backTex }), 0, 0, -0.0365, g);
    rear.rotation.y = Math.PI; front.castShadow = rear.castShadow = false; return g;
  };
  const four = FUWA.map(([id], i) => cardOf(canvas(1000, 1400, (g, w) => {
    g.fillStyle = '#efe7ff'; g.fillRect(0, 0, w, 1400); g.drawImage(pics[i], 50, 50, 900, 900); g.fillStyle = C.ink; g.font = '104px Dela'; g.fillText('fuwa', 56, 1110); g.fillText(`#${id}`, 56, 1230); g.font = '58px Zen'; g.fillText('Common', 60, 1325);
  })));
  const five = TIERS.map(([name, odds, who, col], i) => cardOf(canvas(1000, 1400, (g, w) => {
    g.fillStyle = col; g.fillRect(0, 0, w, 1400); g.fillStyle = C.ink; g.textAlign = 'center';
    if (i === 0) g.drawImage(pics[1], 50, 50, 900, 780);
    else { g.globalAlpha = 0.16; g.beginPath(); g.arc(500, 440, 350, 0, 7); g.fill(); g.globalAlpha = 1; g.font = '460px Dela'; g.fillText('?', 500, 610); }
    g.font = `${name.length > 8 ? 142 : 152}px Dela`; g.fillText(name, 500, 1000, 900); g.font = '92px Zen'; who.forEach((n, k) => g.fillText(n, 500, 1125 + k * 105)); if (who.length === 1) { g.font = '78px Zen'; } g.fillText(`${odds} of pulls`, 500, 1335);
  }), col));

  return (u) => {
    const cards = u >= 2.75 && u < 15;
    const leave = ease(seg(u, 8.7, 9.4)), gone = ease(seg(u, 14.55, 15));
    four.forEach((g, i) => {
      const p = out(seg(u, IN[i] - 0.45, IN[i] + 0.35)); g.visible = cards && p > 0 && leave < 1;
      const x = [2.35, 4.95][i % 2], y = [2.3, -0.9][i >> 1];
      g.position.set(mix(13, x, p) + leave * 14, mix(-4, y, p) + Math.sin(u * 1.5 + i) * 0.05, 1 + (1 - p) * 4); g.rotation.set(-0.04, mix(-7, -0.12, p) + Math.sin(u * 0.9 + i * 1.7) * 0.09, (i % 2 ? -0.045 : 0.045) + (1 - p) * 0.8); g.scale.setScalar(1.04);
    });
    five.forEach((g, i) => {
      const rise = out(seg(u, 8.95 + i * 0.07, 9.7 + i * 0.07)), f = back(seg(u, FLIP[i], FLIP[i] + 0.55)); g.visible = cards && rise > 0 && gone < 1;
      g.position.set((i - 2) * 2.6, mix(-9, 0.25, rise) + Math.sin(u * 1.4 + i) * 0.05 - gone * 9, 1 + Math.sin(seg(u, FLIP[i], FLIP[i] + 0.55) * Math.PI) * 1.3); g.rotation.set(-0.03, Math.PI * (1 - f) + Math.sin(u * 0.8 + i) * 0.05, 0); g.scale.setScalar(1.08);
    });
    if (cards) { const p = seg(u, 2.75, 15); cam.position.set(mix(-0.3, 0.3, ease(p)), 0.75, mix(13.6, 12.9, p)); cam.lookAt(0, 0.55, 0); cam.fov = 36; cam.clearViewOffset(); cam.updateProjectionMatrix(); cam.updateMatrixWorld(); }

    const L = 'left:120px;', mid = 'left:0;right:0;text-align:center;';
    const pill = (i) => { const s = back(seg(u, FLIP[i] + 0.45, FLIP[i] + 0.85)) * (1 - ease(seg(u, 14.4, 14.7))); if (s <= 0) return ''; const [x, y] = project(V((i - 2) * 2.6, -1.62, 1.1)); return `<div class="tag" style="left:${x}px;top:${y + 22}px;font-size:36px;padding:10px 24px 14px;transform:translate(-50%,0) scale(${s});${i ? 'background:#120b22;color:#fff' : ''}">${i ? 'Coming next' : '4 bought'}</div>`; };
    const count = (BURNED * ease(seg(u, 16.1, 17.4))).toFixed(2);
    txt.innerHTML = say(u, 0.12, 2.75, 'The first <br> <b>cards</b> <br> are here.', `${L}top:300px;font-size:136px;`)
      + say(u, 3.2, 8.8, 'Four <b>fuwa</b> <br> <b>angels,</b> <br> bought <br> onchain.', `${L}top:270px;font-size:120px;`)
      + say(u, 9.1, 14.8, 'Then <b>every</b> <b>tier.</b>', `${mid}top:64px;font-size:124px;`)
      + TIERS.map((_, i) => (u > FLIP[i] && u < 15 ? pill(i) : '')).join('')
      + (u > 11.9 && u < 14.9 ? `<div class="fine" style="font-size:29px;bottom:36px;opacity:${seg(u, 11.9, 12.4) * (1 - seg(u, 14.5, 14.8))}">Planned collections. Not bought yet, and not partners of InkGacha.</div>` : '')
      + (u > 15.9 && u < 19 ? `<div class="say" style="${mid}top:84px;font-size:172px;opacity:${seg(u, 15.95, 16.15)}"><b>${count}M</b> GACHA</div>` : '')
      + say(u, 17, 19, 'already burned.', `${mid}top:280px;font-size:104px;`)
      + say(u, 19.7, 25, 'The machine is <b>open.</b>', `${mid}top:566px;font-size:132px;`)
      + say(u, 20.4, 25, 'Turn the crank at <b>inkgacha.fund</b>', `${mid}top:780px;font-size:62px;`)
      + (u > 20.6 ? `<div class="fine" style="opacity:${seg(u, 20.8, 21.4)}">Contracts are not audited. A seat can cost its whole deposit, and a pack is a game of chance.</div>` : '');
    const flash = Math.max(...[2.75, 15, 19].map((x) => (u >= x ? Math.exp(-(u - x) * 9) * 0.5 : 0)));
    if (flash > 0.01) txt.insertAdjacentHTML('beforeend', `<div style="position:absolute;inset:0;background:#fff;opacity:${flash}"></div>`);
  };
}
