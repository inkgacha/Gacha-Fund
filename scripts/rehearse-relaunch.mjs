// Replaces the seats and launches the coin with its first buy, for real, on a private copy of Ink with a throwaway key.
// The real key and the real chain are not touched; deployment.json is put back at the end.
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, formatEther, formatUnits, http, keccak256, numberToHex, parseAbi, parseEther } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { INK, artifact, root } from './plan.mjs';

const url = 'http://127.0.0.1:8546';
const D = path.join(root, 'web/public/deployment.json');
const keep = fs.readFileSync(D);
const exe = process.platform === 'win32' ? path.join(root, 'node_modules/@foundry-rs/anvil-win32-amd64/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', '8546', '--fork-url', INK.rpc, '--silent', '--block-time', '1'], { stdio: 'inherit' });
let code = 1, me;
try {
  const pub = createPublicClient({ transport: http(url), pollingInterval: 200 });
  const test = createTestClient({ mode: 'anvil', transport: http(url) });
  for (let i = 0; i < 40; i++) { try { await pub.getChainId(); break; } catch { await new Promise((r) => setTimeout(r, 500)); } }
  const key = generatePrivateKey();
  const account = privateKeyToAccount(key);
  me = account.address;
  await test.setBalance({ address: me, value: parseEther('1') });
  const run = (script, ...args) => {
    const r = spawnSync('node', [`scripts/${script}.mjs`, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env, PRIVATE_KEY: key, INK_RPC: url }, timeout: 200_000 });
    console.log(`\n${script} ${args.join(' ')}: exit ${r.status}\n${r.stdout}${r.stderr.split('\n').filter((l) => /Error/.test(l)).join('\n')}`);
    if (r.status !== 0) throw new Error(`${script} failed`);
  };
  const start = await pub.getBlockNumber();
  const before = JSON.parse(keep);
  run('deploy', '--again', '--yes');
  const d = JSON.parse(fs.readFileSync(D));
  for (const k of ['slabs', 'machine', 'rng', 'odds', 'locker']) if (d[k] !== before[k]) throw new Error(`${k} changed`);
  for (const k of ['grid', 'vault', 'coinDesk', 'burner']) if (d[k] === before[k]) throw new Error(`${k} did not change`);
  run('launch', '--yes');
  // The copy charges a made-up gas price, so count the gas and use the real price of Ink.
  let gas = 0n;
  for (let b = start + 1n, end = await pub.getBlockNumber(); b <= end; b++) for (const hash of (await pub.getBlock({ blockNumber: b })).transactions) gas += (await pub.getTransactionReceipt({ hash })).gasUsed;
  const price = await createPublicClient({ transport: http(INK.rpc) }).getGasPrice();
  console.log(`All of it takes ${gas.toLocaleString('en')} gas, about ${formatEther(gas * price)} ETH on Ink now, before the small L1 data fee`);

  // Does the new coin feed the new seats, and does card money burn the new coin?
  const w = createWalletClient({ account, transport: http(url) });
  const erc = parseAbi(['function balanceOf(address) view returns (uint256)', 'function symbol() view returns (string)', 'function approve(address,uint256) returns (bool)']);
  const router = parseAbi(['struct Hop { address factory; uint256 id; uint8 market; uint160 sqrtPriceLimitX96; }', 'function swapExactIn(address,address,uint256,uint256,Hop[],address,address,uint256) payable returns (uint256)']);
  const read = (address, abi, functionName, args = []) => pub.readContract({ address, abi, functionName, args });
  const send = async (address, abi, functionName, args, value) => {
    const { request } = await pub.simulateContract({ account, address, abi, functionName, args, value });
    const gas = await pub.estimateContractGas({ account, address, abi, functionName, args, value });
    const r = await pub.waitForTransactionReceipt({ hash: await w.writeContract({ ...request, gas: (gas * 14n) / 10n, chain: null }) });
    if (r.status !== 'success') throw new Error(`${functionName} failed`);
  };
  const usdc = async (who, n) => test.setStorageAt({ address: d.usdc, index: keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, 9n])), value: numberToHex(n, { size: 32 }) });
  await test.setBalance({ address: me, value: parseEther('2') });
  const desk = artifact('HookitYield').abi, grid = artifact('UnifiedGridManagerV22').abi, burner = artifact('Burner').abi;
  const coin = await read(d.coinDesk, desk, 'coin');
  await usdc(me, 1_000_000_000n);
  await send(d.usdc, erc, 'approve', [d.grid, 1_000_000_000n]);
  await send(d.grid, grid, 'addBatch', [0n, [0n, 1n].map((seatId) => ({ seatId, price: 25_000_000n, maxPrice: 20_000_000n, amount: 24_000_000n }))]);
  await send(INK.hookitRouter, router, 'swapExactIn', ['0x0000000000000000000000000000000000000000', coin, parseEther('0.5'), 0n, [{ factory: INK.hookitFactory, id: await read(d.coinDesk, desk, 'launchId'), market: 0, sqrtPriceLimitX96: 0n }], me, me, 9999999999n], parseEther('0.5'));
  console.log(`${await read(coin, erc, 'symbol')}: 0.5 ETH of buying earned the seats ${formatEther(await read(d.coinDesk, desk, 'pendingYield', [`0x${'0'.repeat(64)}`]))} ETH`);
  await send(d.grid, grid, 'claimFees', [[0n]]);
  if (!(await read(d.grid, grid, 'totalYield', [0n]))) throw new Error('No swap fees reached the seats');
  await usdc(d.burner, 50_000_000n);
  await send(d.burner, burner, 'buyAndBurn', [1n]);
  const dead = await read(coin, erc, 'balanceOf', ['0x000000000000000000000000000000000000dEaD']);
  if (!dead) throw new Error('Nothing burned');
  console.log(`50 USDC of card money burned ${Number(formatUnits(dead, 18)).toLocaleString('en')} coins\nEverything passed on a copy of Ink.`);
  code = 0;
} catch (e) {
  console.error(e.message);
} finally {
  fs.writeFileSync(D, keep);
  for (const f of fs.existsSync(path.join(root, 'deployments')) && me ? fs.readdirSync(path.join(root, 'deployments')) : []) if (f.includes(me)) fs.rmSync(path.join(root, 'deployments', f));
  anvil.kill();
}
process.exit(code);
