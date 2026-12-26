// Post picture (1600x900) made from the live site, so the coloured capsules are the seats really held.
//   node art/seats-post.mjs art/x-seats.png
import { chromium } from 'playwright-core';
const b = await chromium.launch({ channel: 'chrome' });
const p = await b.newPage({ viewport: { width: 1600, height: 900 }, deviceScaleFactor: 2, reducedMotion: 'reduce' });
await p.goto('https://inkgacha.fund/');
await p.locator('.window.live').waitFor({ timeout: 30000 });
const n = Number((await p.locator('.strip').innerText()).match(/(\d+) of 256/)[1]);
await p.evaluate((n) => {
  const h1 = document.querySelector('h1'), win = document.querySelector('.window');
  let hero = h1; while (!hero.contains(win)) hero = hero.parentElement;
  let mach = win; while (mach.parentElement !== hero) mach = mach.parentElement;
  for (let e = hero; e !== document.body; e = e.parentElement) for (const s of e.parentElement.children) if (s !== e && !s.querySelector('canvas') && s.tagName !== 'CANVAS' && !/^(SCRIPT|STYLE)$/.test(s.tagName) && !/sky/.test(s.className)) s.style.display = 'none';
  for (const c of hero.children) if (c !== mach) c.style.visibility = 'hidden';
  Object.assign(mach.style, { position: 'fixed', right: '90px', top: '64px', width: '640px', margin: 0, left: 'auto' });
  const t = document.createElement('div');
  t.innerHTML = `<div style="font-size:250px;line-height:.86;color:#f4c22b;letter-spacing:-.03em">${n}</div><div style="font-size:80px;line-height:1.04;letter-spacing:-.015em;margin-top:26px">seats sold.<br>${256 - n} to go.</div><div style="font-size:32px;margin-top:64px">inkgacha.fund</div>`;
  t.style.cssText = `position:fixed;left:90px;top:190px;color:#fff;z-index:9;font-family:${getComputedStyle(h1).fontFamily}`;
  document.body.append(t); document.documentElement.style.overflow = 'hidden';
}, n);
await p.waitForTimeout(2500);
await p.screenshot({ path: process.argv[2] });
console.log(n, 'seats');
await b.close();
