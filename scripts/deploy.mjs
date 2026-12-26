// Deploys InkGacha to Ink mainnet. Shows the plan first; sends only with --yes. Safe to run again if it stops.
// With --again it replaces the seats, the pot and the coin desk, and keeps the cards, the card machine and the NFT locker.
// A coin can only be launched once per coin desk, so this is what a new coin needs.
import fs from 'node:fs';
import path from 'node:path';
import { getAddress, parseAbi } from 'viem';
import { INK, SETTINGS, buildPlan, deploymentFile, root } from './plan.mjs';
import { DEPLOYMENT, eth, pub, send, wallet, yes } from './env.mjs';

const w = wallet();
const owner = w.account.address;
if ((await pub.getChainId()) !== INK.chainId) throw new Error('This RPC is not Ink mainnet.');
const again = process.argv.includes('--again');
if (fs.existsSync(DEPLOYMENT) && !again) throw new Error(`Already deployed: ${DEPLOYMENT}`);
const old = again ? JSON.parse(fs.readFileSync(DEPLOYMENT, 'utf8')) : {};
const reuse = Object.fromEntries(['gridLibrary', 'slabs', 'odds', 'machine', 'rng'].filter((k) => old[k]).map((k) => [k, old[k]]));
if (again) {
  const usdcOf = (who) => pub.readContract({ address: INK.usdc, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [who] });
  if ((await usdcOf(old.grid)) || (await usdcOf(old.vault))) throw new Error('Someone already holds a seat or paid into the pot. Replacing the seats would leave them behind.');
}

const progressFile = path.join(root, 'deployments', again ? `progress-${owner}-after-${old.grid}.json` : `progress-${owner}.json`);
const nonce = await pub.getTransactionCount({ address: owner });
const progress = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, 'utf8')) : { start: nonce, done: 0 };
const treasury = process.env.TREASURY ? getAddress(process.env.TREASURY) : owner;
const { steps, address } = buildPlan({ owner, nonce: progress.start, treasury, chain: INK, reuse });
if (nonce !== progress.start + progress.done) {
  throw new Error(`The wallet sent other transactions since the last run (nonce ${nonce}, expected ${progress.start + progress.done}). ` +
    `Delete ${progressFile} to start over with new contracts.`);
}

console.log(`Owner and guardian  ${owner}\nTreasury (${Number(SETTINGS.protocolTaxBps) / 100}% of seat tax, ${Number(SETTINGS.protocolSaleBps) / 100}% of seat sales)  ${treasury}`);
console.log(`Balance             ${eth(await pub.getBalance({ address: owner }))}\nTransactions left   ${steps.length - progress.done}`);
for (const [k, v] of Object.entries(address)) console.log(`  ${k.padEnd(12)} ${v}${reuse[k] ? '  (kept)' : ''}`);
if (!yes) {
  console.log(`\nNothing sent. Run again with --yes to deploy:  npm run deploy --${again ? ' --again' : ''} --yes`);
  process.exit(0);
}

for (let i = progress.done; i < steps.length; i++) {
  const s = steps[i];
  const receipt = await send(w, { to: s.to, data: s.data, nonce: progress.start + i }, s.label);
  if (s.creates && getAddress(receipt.contractAddress) !== getAddress(s.creates)) throw new Error(`${s.label}: unexpected address`);
  progress.block ??= Number(receipt.blockNumber);
  progress.done = i + 1;
  fs.writeFileSync(progressFile, JSON.stringify(progress));
}
fs.writeFileSync(DEPLOYMENT, JSON.stringify(deploymentFile(INK.chainId, address, {
  usdc: INK.usdc, hookitRouter: INK.hookitRouter, hookitFactory: INK.hookitFactory, usdcBridgeId: Number(INK.usdcBridgeId), block: progress.block, ...(old.locker && { locker: old.locker }),
}), null, 2));
console.log(`\nDeployed. Addresses are in ${path.relative(root, DEPLOYMENT)}. Next: npm run launch, npm run stock.`);
