// Runs `locker` and `stock` for real on a private copy of Ink, with real NFTs and a throwaway key.
// The real key and the real chain are not touched; deployment.json is put back at the end.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, http, keccak256, numberToHex, parseAbi, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { INK, artifact, root } from './plan.mjs';

const url = 'http://127.0.0.1:8546';
const D = path.join(root, 'web/public/deployment.json');
const C = path.join(root, 'cards/cards.json');
const real = fs.existsSync(C) ? fs.readFileSync(C) : null; // rehearse the real list when there is one
const keep = fs.readFileSync(D);
const { locker, ...d } = JSON.parse(keep);
const exe = process.platform === 'win32' ? path.join(root, 'node_modules/@foundry-rs/anvil-win32-amd64/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', '8546', '--fork-url', INK.rpc, '--silent', '--block-time', '1'], { stdio: 'inherit' });
let code = 1;
try {
  const pub = createPublicClient({ transport: http(url), pollingInterval: 200 });
  const test = createTestClient({ mode: 'anvil', transport: http(url) });
  for (let i = 0; i < 40; i++) { try { await pub.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const key = generatePrivateKey();
  const me = privateKeyToAccount(key).address;
  await test.setBalance({ address: me, value: parseEther('1') });
  const as = async (from, address, abi, functionName, args) => {
    await test.impersonateAccount({ address: from });
    await test.setBalance({ address: from, value: parseEther('1') });
    return createWalletClient({ account: from, transport: http(url) }).writeContract({ address, abi, functionName, args, chain: null });
  };
  const slabs = { address: d.slabs, abi: artifact('InkSlab').abi };
  const machine = { address: d.machine, abi: artifact('SlabMachine').abi };
  const owner = await pub.readContract({ ...slabs, functionName: 'owner' });
  await as(owner, d.slabs, slabs.abi, 'setValidCaller', [me, true]);
  await as(owner, d.machine, machine.abi, 'transferOwnership', [me]);
  const nftAbi = parseAbi(['function ownerOf(uint256) view returns (address)', 'function transferFrom(address,address,uint256)']);
  const set = [['0xe4e5d5170ba5cae36d1876893d4b218e8ed19c91', 5, 40.89, 'common'], ['0x25aa78ab6785a4b0aeff5c170998992fd958d43d', 5, 61.56, 'common'], ['0x3ea71c6abde8a1b3cf6e5683761a7378b4e9e448', 2, 107.93, 'uncommon'], ['0xf0eb4d1ee2278b0874fb68af83e6443c04af7300', 1, 360.3, 'rare']];
  const cards = real ? JSON.parse(real) : set.flatMap(([nft, n, valueUsdc, tier]) => Array.from({ length: n }, (_, i) => ({ nft, tokenId: String(80 + i), valueUsdc, tier })));
  for (const c of cards) { // one by one: two of them can share a holder
    const holder = await pub.readContract({ address: c.nft, abi: nftAbi, functionName: 'ownerOf', args: [BigInt(c.tokenId)] });
    await pub.waitForTransactionReceipt({ hash: await as(holder, c.nft, nftAbi, 'transferFrom', [holder, me, BigInt(c.tokenId)]) });
  }
  fs.writeFileSync(C, JSON.stringify(cards));
  const run = (script, ...more) => {
    const r = spawnSync('node', [`scripts/${script}.mjs`, ...more, '--yes'], { cwd: root, encoding: 'utf8', env: { ...process.env, PRIVATE_KEY: key, INK_RPC: url }, timeout: 400_000 });
    console.log(`\n${script}: exit ${r.status}\n${r.stdout.split('\n').filter((l) => /ok|cash|closed|Locker|price|costs/.test(l)).join('\n')}\n${r.stderr.split('\n').filter((l) => /Error/.test(l)).join('\n')}`);
    if (r.status !== 0) throw new Error(`${script} failed`);
  };
  const state = async () => [await pub.readContract({ ...machine, functionName: 'isClosed' }), await pub.readContract({ ...slabs, functionName: 'balanceOf', args: [d.machine] })];
  fs.writeFileSync(D, JSON.stringify(d));
  run('locker');
  run('price', '1'); // cheaper than a buyback, so the machine needs cash of its own
  run('stock');
  const [closed, loaded] = await state();
  if (!closed || loaded !== BigInt(cards.length)) throw new Error('Expected all cards in a closed machine without cash');
  const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [d.machine, 9n]));
  const dear = Math.max(...cards.map((c) => c.valueUsdc)) * 0.85 > 15;
  if (dear) await test.setStorageAt({ address: d.usdc, index: slot, value: numberToHex(310_000_000n, { size: 32 }) });
  run('price', '15');
  run('stock');
  if ((await state())[0]) throw new Error('Expected an open machine');
  const crank = await pub.waitForTransactionReceipt({ hash: await as('0x4444444444444444444444444444444444444444', d.vault, artifact('GachaVault').abi, 'pull', []) });
  if (crank.status !== 'success') throw new Error('The crank does not turn');
  console.log(`Everything passed on a copy of Ink: ${cards.length} NFTs locked, cards loaded, machine open, crank turned.`);
  code = 0;
} catch (e) {
  console.error(e.message);
} finally {
  fs.writeFileSync(D, keep);
  if (real) fs.writeFileSync(C, real); else fs.rmSync(C, { force: true });
  anvil.kill();
}
process.exit(code);
