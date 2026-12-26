// Clicks through every feature of the site in a real Chrome, against the local test chain.
// Start `npm run local` and `npm run web` first. The wallet is a stand-in that starts on the wrong network.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import { createPublicClient, createTestClient, createWalletClient, http, parseAbi } from 'viem';

const d = JSON.parse(fs.readFileSync('web/public/deployment.local.json'));
const transport = http('http://127.0.0.1:8545');
const pub = createPublicClient({ transport }), test = createTestClient({ mode: 'anvil', transport });
const read = (address, sig, args = []) => pub.readContract({ address, abi: parseAbi([`function ${sig}`]), functionName: sig.split('(')[0], args });
if (Number((await pub.getBlock()).timestamp) > Date.now() / 1000 + 30) { console.log('This chain was already moved into the future by an earlier run. Restart `npm run local`, then try again.'); process.exit(1); }
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.addInitScript((you) => {
  let chain = sessionStorage.getItem('chain') ?? '0x1';
  const provider = { on() {}, async request({ method, params = [] }) {
    if (method === 'eth_requestAccounts') { sessionStorage.setItem('ok', '1'); return [you]; }
    if (method === 'eth_accounts') return sessionStorage.getItem('ok') ? [you] : [];
    if (method === 'eth_chainId') return chain;
    if (method === 'wallet_switchEthereumChain') { chain = params[0].chainId; sessionStorage.setItem('chain', chain); return null; }
    if (method === 'eth_sendTransaction' && window.refuse) throw Object.assign(new Error('User rejected the request.'), { code: 4001 });
    const r = await (await fetch('http://127.0.0.1:8545', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) })).json();
    if (r.error) throw Object.assign(new Error(r.error.message), r.error);
    return r.result;
  } };
  const say = () => dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { info: { uuid: 'x', name: 'Stand-in wallet', icon: '' }, provider } }));
  addEventListener('eip6963:requestProvider', say); say();
}, d.testAccount);

let failed = 0;
const ok = (name, good, more = '') => { console.log(`${good ? 'pass' : 'FAIL'}  ${name}${more ? `  (${more})` : ''}`); if (!good) failed++; };
const button = (name) => page.getByRole('button', { name }).first();
/** Click, wait for the message at the bottom, compare. */
const act = async (name, target, want) => {
  const close = page.getByRole('button', { name: 'Close message' }); if (await close.count()) await close.click();
  await target.click();
  const note = page.locator('.note'); await note.waitFor({ timeout: 40_000 }); await page.waitForFunction(() => !document.querySelector('[aria-busy=true]'));
  const text = (await note.innerText()).replace(/\s*Close$/, ''); ok(name, want.test(text), text);
};
const later = async (s) => { await test.increaseTime({ seconds: s }); await test.mine({ blocks: 1 }); await page.reload(); await page.locator('.line').first().waitFor(); };
const mine = async () => Number((await page.locator('.yield').innerText()).match(/hold (\d+)/)[1]);

try {
  await page.goto('http://localhost:5173/'); await page.getByText('Take the cheapest').waitFor();
  ok('3D seats are drawn', await page.locator('.window.live canvas').waitFor().then(() => true));
  await button('Connect wallet').click(); await button('Stand-in wallet').click(); await page.locator('.wallet', { hasText: '0x' }).waitFor();
  ok('wallet on the wrong network is switched', (await page.evaluate(() => sessionStorage.getItem('chain'))) === '0x7a69');
  await button(/^1$/).click(); await page.evaluate(() => { window.refuse = true; });
  await act('refusing in the wallet is explained', page.locator('.ticket .big'), /declined/); await page.evaluate(() => { window.refuse = false; });
  await act('buy one seat', page.locator('.ticket .big'), /^The seat is yours/);
  await page.locator('.cap').nth(200).click(); await page.locator('.cap').nth(201).click(); await page.locator('.cap').nth(202).click();
  await act('buy seats by tapping capsules', page.locator('.ticket .big'), /seats? (are|is) yours/);
  const had = await mine();
  // Pretend swap volume on the coin, so the seats have fees to claim.
  await test.impersonateAccount({ address: d.testAccount });
  await createWalletClient({ account: d.testAccount, transport }).writeContract({ address: await read(d.coinDesk, 'escrow() view returns (address)'), abi: parseAbi(['function earn() payable']), functionName: 'earn', value: 5n * 10n ** 17n, chain: null });
  await page.reload(); await page.locator('.wallet', { hasText: '0x' }).waitFor({ timeout: 8000 }); ok('wallet is still connected after a reload', true);
  for (const n of [1, 2]) {
    await act(`turn the crank, ${n}`, button('Turn the crank'), /pack is bought/);
    await page.waitForFunction(() => [...document.querySelectorAll('.panel .big')].some((b) => /Open the capsule/.test(b.textContent) && !b.disabled), null, { timeout: 60_000 });
    await act(`open the capsule with a real drand draw, ${n}`, button('Open the capsule'), /Opened/);
  }
  const cards = await page.locator('#cards .card').count(); ok('cards are in the tray', cards >= 1, `${cards}`);
  await act('seat holder buys a card', button(/^Buy for/), /The card is yours/);
  const nftBefore = await page.locator('#mine .card').count();
  await act('claim the NFT behind it', button('Claim the NFT'), /is in your wallet/);
  ok('the claimed card left the wallet', (await page.locator('#mine .card').count()) === nftBefore - 1);
  await page.locator('.line').first().click();
  const add = page.locator('.manage label').nth(1), out = page.locator('.manage label').nth(2);
  await add.locator('input').fill('2'); await act('add to a deposit', add.locator('button'), /Deposit added/);
  await out.locator('input').fill('1'); await act('take from a deposit', out.locator('button'), /Back in your wallet/);
  ok('repricing waits for the cooldown', await button('Leave this seat').isDisabled());
  await later(1300); await page.locator('.line').first().click();
  const price = page.locator('.manage label').nth(0); await price.locator('input').fill('33'); await act('change the price', price.locator('button'), /Price changed/);
  await page.locator('.line').first().click(); await page.locator('.line').nth(1).click(); await act('leave a seat', button('Leave this seat'), /You left the seat/);
  ok('it is no longer yours and its price is falling', (await mine()) === had - 1 && (await page.locator('.window .cap.falling').count()) >= 1);
  if (await button('Collect it').count()) await act('collect seat fees', button('Collect it'), /in the pot/); else ok('collect seat fees', false, 'nothing to collect');
  const eth = page.getByRole('button', { name: 'Claim ETH' }); if (await eth.isEnabled()) await act('claim swap fees', eth, /ETH is in your wallet/); else ok('claim swap fees', false, 'nothing to claim');
  await later(12 * 3600);
  await act('sell an old card back', button(/^Sell back for/), /Sold back/);
  const before = await read(d.burner, 'totalBurned() view returns (uint256)');
  await act('buy and burn the coin', page.locator('.burn .button'), /Burned about/);
  ok('the burned total went up onchain', (await read(d.burner, 'totalBurned() view returns (uint256)')) > before);
  // With no card money left, the swap fees of unsold seats are next, five minutes later.
  const once = await read(d.burner, 'totalBurned() view returns (uint256)');
  await test.increaseTime({ seconds: 301 }); await test.mine({ blocks: 1 });
  // One burn takes at most 100 USDC, so dear cards need a second one first.
  const card = page.locator('.burn .button', { hasText: /\$[\d.,]+ worth/ });
  await page.waitForTimeout(8000);
  for (let i = 0; i < 5 && await card.count(); i++) {
    await act('burn the rest of the card money', card, /Burned about/);
    await test.increaseTime({ seconds: 301 }); await test.mine({ blocks: 1 }); await page.waitForTimeout(8000);
  }
  await page.locator('.burn .button', { hasText: /ETH worth/ }).waitFor({ timeout: 30000 });
  await act('burn the swap fees of unsold seats', page.locator('.burn .button'), /Burned about/);
  ok('and that burned more', (await read(d.burner, 'totalBurned() view returns (uint256)')) > once);
  ok('the machine says how many cards it has', await page.getByText(/^\d+ cards? in the machine\.$/).isVisible());
  await page.getByRole('link', { name: 'Rules', exact: true }).click(); ok('rules open', await page.getByRole('heading', { name: 'What you have to trust' }).waitFor().then(() => true));
  await page.getByRole('link', { name: 'Burn', exact: true }).click(); await page.waitForTimeout(1500); ok('menu goes from rules to a section', await page.evaluate(() => Math.abs(document.getElementById('burn').getBoundingClientRect().top) < 250));
  for (const width of [375, 768, 1024, 1920]) { await page.setViewportSize({ width, height: 850 }); await page.waitForTimeout(300); ok(`no sideways scrolling at ${width} px`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); }
  const real = errors.filter((e) => !/404/.test(e)); ok('no errors in the console', !real.length, real[0]);
} catch (e) { ok('the run finished', false, e.message.split('\n').slice(0, 4).join(' ')); await page.screenshot({ path: 'e2e-failed.png' }); }
await browser.close();
console.log(failed ? `${failed} failed` : 'Everything passed.'); process.exit(failed ? 1 : 0);
