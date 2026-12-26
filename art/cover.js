// The X banner (3000x1000) and the link preview (1200x630), over pictures from the film.
//   node render.mjs art/cover.js art/x-banner.png --still 0 --size 3000x1000 --dir film/out
import dela from '../web/node_modules/@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff2';
const wide = innerWidth > 2000, u = innerWidth / 100;
window.seek = () => {};
window.ready = (async () => {
  document.fonts.add(await new FontFace('Dela', `url(${dela})`).load());
  const img = new Image(); img.src = `${window.DIR}/${wide ? 'banner' : 'og'}-bg.png`; await img.decode(); img.style.cssText = 'position:absolute;inset:0;width:100%;height:100%';
  const stage = document.getElementById('stage'); stage.append(img);
  const size = wide ? 5 : 5.7;
  stage.insertAdjacentHTML('beforeend', `<div style="position:absolute;left:${(wide ? 5 : 5) * u}px;top:${(wide ? 4.6 : 9.5) * u}px;font:${size * u}px/1.08 Dela;letter-spacing:-.015em;color:#fff;text-shadow:0 ${u * 0.3}px ${u * 2}px #12083a">256 capsules,<br>one pot.<br><span style="color:#f4c22b">Anyone can<br>turn the crank.</span>${wide ? '' : `<div style="font-size:${2.7 * u}px;margin-top:${2.4 * u}px">inkgacha.fund</div>`}</div>${wide ? `<div style="position:absolute;left:${33.5 * u}px;top:${27.6 * u}px;font:${1.75 * u}px Dela;color:#fff">inkgacha.fund</div>` : ''}`);
})();
