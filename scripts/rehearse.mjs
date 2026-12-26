// Runs the whole life of InkGacha on top of the real Ink state with eth_simulateV1: deploy, launch on
// the real Hookit, sell seats, pull, real drand signature, card sale, burn. Needs no key, sends nothing.
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, decodeEventLog, decodeFunctionResult, encodeAbiParameters, encodeFunctionData, formatEther, formatUnits, http, keccak256, numberToHex, parseAbi, parseEther, parseUnits } from 'viem';
import { SETTINGS, INK, artifact, buildPlan, root } from './plan.mjs';
import { drandSignature } from './drand.mjs';

const client = createPublicClient({ transport: http(INK.rpc, { timeout: 60_000 }) });
const owner = '0x1111111111111111111111111111111111111111';
const alice = '0x2222222222222222222222222222222222222222';
const erc20 = parseAbi(['function balanceOf(address) view returns (uint256)', 'function approve(address,uint256) returns (bool)', 'function transfer(address,uint256) returns (bool)']);
const router = parseAbi(['struct Hop { address factory; uint256 id; uint8 market; uint160 sqrtPriceLimitX96; }', 'function swapExactIn(address,address,uint256,uint256,Hop[],address,address,uint256) payable returns (uint256)']);
const abi = Object.fromEntries(['UnifiedGridManagerV22', 'SlabMachine', 'GachaVault', 'HookitYield', 'Burner', 'InkSlab', 'DrandRNG'].map((n) => [n, artifact(n).abi]));

// Start 100 seconds back, so the drand round that decides the pull is already public.
const head = await client.getBlock();
const from = await client.getBlock({ blockNumber: head.number - 100n });
const { steps, address: a } = buildPlan({ owner, nonce: 0, chain: INK });
const at = (s) => Number(from.timestamp) + s;
const enc = (name, functionName, args = []) => encodeFunctionData({ abi: abi[name], functionName, args });
const usdcSlot = (who) => keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [who, 9n]));
const usdc = (n) => parseUnits(String(n), 6);
const launch = JSON.parse(fs.readFileSync(path.join(root, 'test', 'hookit-launch.json'), 'utf8')).tx;

const blocks = [];
const block = (time, calls) => blocks.push({ time, calls });
const c = (label, sender, to, data, value, read) => ({ label, from: sender, to, data, value, read });

for (let i = 0; i < steps.length; i += 6) {
  block(at(1 + i / 6), steps.slice(i, i + 6).map((s) => c(s.label, owner, s.to, s.data)));
}
block(at(6), [
  c('launch on Hookit', owner, a.coinDesk, enc('HookitYield', 'launch', [launch.data]), BigInt(launch.value)),
  ...[0, 1, 2, 3, 4].flatMap((i) => [
    c(`mint card ${i + 1}`, owner, a.slabs, enc('InkSlab', 'safeMint', [owner, '', { chainId: 0n, externalContract: 'rehearsal', externalTokenId: String(i) }])),
  ]),
  c('approve cards', owner, a.slabs, enc('InkSlab', 'setApprovalForAll', [a.machine, true])),
  c('stock machine', owner, a.machine, enc('SlabMachine', 'deposit', [[0, 1, 2, 3, 4].map((r) => ({ tokenId: BigInt(r + 1), value: usdc(100), rarity: r }))])),
  c('machine cash', owner, INK.usdc, encodeFunctionData({ abi: erc20, functionName: 'transfer', args: [a.machine, usdc(500)] })),
  c('open machine', owner, a.machine, enc('SlabMachine', 'setClosed', [false])),
]);
block(at(7), [
  c('approve grid', alice, INK.usdc, encodeFunctionData({ abi: erc20, functionName: 'approve', args: [a.grid, usdc(10000)] })),
  c('buy 80 seats', alice, a.grid, enc('UnifiedGridManagerV22', 'addBatch', [0n, Array.from({ length: 80 }, (_, i) => ({ seatId: BigInt(i), price: usdc(25), maxPrice: usdc(SETTINGS.seatStartPrice), amount: usdc(Number(SETTINGS.seatStartPrice) + 2) }))])),
  c('pull', alice, a.vault, enc('GachaVault', 'pull')),
]);
const round = BigInt(Math.floor((at(7) - 1692803367) / 3) + 1 + 11);
const signature = await drandSignature(round);
if (!signature) throw new Error(`drand round ${round} not available`);
block(at(50), [c('drand delivers', alice, a.rng, enc('DrandRNG', 'fulfill', [1n, signature]))]);

const deadline = BigInt(at(100000));
const slabsHeld = (label) => c(label, alice, a.slabs, enc('InkSlab', 'balanceOf', [a.vault]), 0n, ['InkSlab', 'balanceOf']);
block(at(51), [slabsHeld('cards in vault'), c('coin', alice, a.coinDesk, enc('HookitYield', 'coin'), 0n, ['HookitYield', 'coin']), c('launch id', alice, a.coinDesk, enc('HookitYield', 'launchId'), 0n, ['HookitYield', 'launchId']), c('card id', alice, a.slabs, enc('InkSlab', 'tokenOfOwnerByIndex', [a.vault, 0n]), 0n, ['InkSlab', 'tokenOfOwnerByIndex'])]);

async function run() {
  const body = blocks.map((b, i) => ({
    blockOverrides: { time: numberToHex(b.time) },
    ...(i === 0 && {
      stateOverrides: {
        [owner]: { balance: numberToHex(parseEther('10')) },
        [alice]: { balance: numberToHex(parseEther('10')) },
        [INK.usdc]: { stateDiff: { [usdcSlot(owner)]: numberToHex(usdc(100000), { size: 32 }), [usdcSlot(alice)]: numberToHex(usdc(100000), { size: 32 }) } },
      },
    }),
    calls: b.calls.map((x) => ({ from: x.from, ...(x.to && { to: x.to }), input: x.data, value: numberToHex(x.value ?? 0n) })),
  }));
  const out = await client.request({ method: 'eth_simulateV1', params: [{ blockStateCalls: body, validation: false }, numberToHex(from.number)] });
  // The node fills gaps between block numbers and times; keep the blocks that carry our calls.
  const real = out.filter((b) => b.calls.length);
  const results = {};
  let gas = 0n;
  blocks.forEach((b, i) => b.calls.forEach((x, j) => {
    const r = real[i].calls[j];
    if (r.status !== '0x1') throw new Error(`${x.label} failed: ${r.error?.message ?? ''} ${r.error?.data ?? r.returnData}`);
    if (i < Math.ceil(steps.length / 6)) gas += BigInt(r.gasUsed);
    results[x.label] = { gas: Number(r.gasUsed), data: r.returnData, logs: r.logs, value: x.read && decodeFunctionResult({ abi: abi[x.read[0]], functionName: x.read[1], data: r.returnData }) };
  }));
  return { results, gas };
}

let { results: r } = await run();
const coin = r.coin.value;
const card = r['card id'].value;
if (r['cards in vault'].value !== 1n) throw new Error('no card in the vault');
console.log(`launched on Hookit   coin ${coin}, launch ${r['launch id'].value}`);
console.log(`pull and drand       card #${card}, round ${round}, checking the signature cost ${r['drand delivers'].gas} gas`);

const hop = { factory: INK.hookitFactory, id: r['launch id'].value, market: 0, sqrtPriceLimitX96: 0n };
const read = (label, name, key, fn, args) => c(label, alice, a[key], enc(name, fn, args), 0n, [name, fn]);
block(at(60), [c('swap 1 ETH', owner, INK.hookitRouter, encodeFunctionData({ abi: router, functionName: 'swapExactIn', args: ['0x0000000000000000000000000000000000000000', coin, parseEther('1'), 0n, [hop], owner, owner, deadline] }), parseEther('1'))]);
block(at(61), [
  read('yield waiting', 'HookitYield', 'coinDesk', 'pendingYield', [`0x${'0'.repeat(64)}`]),
  c('claim seat yield', alice, a.grid, enc('UnifiedGridManagerV22', 'claimFees', [[0n]])),
  read('total yield', 'UnifiedGridManagerV22', 'grid', 'totalYield', [0n]),
]);
block(at(62), [
  read('card price', 'GachaVault', 'vault', 'quote', [card, alice]),
  c('approve vault', alice, INK.usdc, encodeFunctionData({ abi: erc20, functionName: 'approve', args: [a.vault, usdc(1000)] })),
  c('buy card', alice, a.vault, enc('GachaVault', 'buy', [card])),
]);
block(at(63), [c('buy and burn (USDC)', alice, a.burner, enc('Burner', 'buyAndBurn', [1n]))]);
block(at(400), [c('buy and burn (ETH)', alice, a.burner, enc('Burner', 'buyAndBurn', [1n]))]);
const final = await run();
r = final.results;
const burned = (l) => {
  for (const log of r[l].logs) {
    if (log.address.toLowerCase() !== a.burner.toLowerCase()) continue;
    const e = decodeEventLog({ abi: abi.Burner, ...log });
    if (e.eventName === 'Burned') return `${formatUnits(e.args.usdcIn, 6)} USDC + ${formatEther(e.args.ethIn)} ETH -> ${Math.round(Number(formatEther(e.args.coinBurned))).toLocaleString('en')} coins to 0x…dEaD`;
  }
  throw new Error(`${l}: no Burned event`);
};
console.log(`swap fees to seats   1 ETH of buying earned ${formatEther(r['yield waiting'].value)} ETH; the grid booked ${formatEther(r['total yield'].value)} ETH`);
console.log(`card sold            ${formatUnits(r['card price'].value, 6)} USDC with 80 seats`);
console.log(`burn                 ${burned('buy and burn (USDC)')}`);
console.log(`burn, unsold seats   ${burned('buy and burn (ETH)')}`);
const price = await client.getGasPrice();
console.log(`deployment           ${steps.length} transactions, ${final.gas.toLocaleString('en')} gas, about ${formatEther(final.gas * price)} ETH before L1 data fees`);
console.log('Everything passed on real Ink state. Nothing was sent.');
