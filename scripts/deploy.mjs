// Deploys InkGacha to Ink mainnet. Shows the plan first; sends only with --yes. Safe to run again if it stops.
import fs from 'node:fs';
import path from 'node:path';
import { getAddress } from 'viem';
import { INK, SETTINGS, buildPlan, deploymentFile, root } from './plan.mjs';
import { DEPLOYMENT, eth, pub, send, wallet, yes } from './env.mjs';

const w = wallet();
const owner = w.account.address;
if ((await pub.getChainId()) !== INK.chainId) throw new Error('This RPC is not Ink mainnet.');
if (fs.existsSync(DEPLOYMENT)) throw new Error(`Already deployed: ${DEPLOYMENT}`);

const progressFile = path.join(root, 'deployments', `progress-${owner}.json`);
const nonce = await pub.getTransactionCount({ address: owner });
const progress = fs.existsSync(progressFile) ? JSON.parse(fs.readFileSync(progressFile, 'utf8')) : { start: nonce, done: 0 };
const treasury = process.env.TREASURY ? getAddress(process.env.TREASURY) : owner;
const { steps, address } = buildPlan({ owner, nonce: progress.start, treasury, chain: INK });
if (nonce !== progress.start + progress.done) {
  throw new Error(`The wallet sent other transactions since the last run (nonce ${nonce}, expected ${progress.start + progress.done}). ` +
    `Delete ${progressFile} to start over with new contracts.`);
}

console.log(`Owner and guardian  ${owner}\nTreasury (${Number(SETTINGS.protocolTaxBps) / 100}% of seat tax, ${Number(SETTINGS.protocolSaleBps) / 100}% of seat sales)  ${treasury}`);
console.log(`Balance             ${eth(await pub.getBalance({ address: owner }))}\nTransactions left   ${steps.length - progress.done}`);
for (const [k, v] of Object.entries(address)) console.log(`  ${k.padEnd(12)} ${v}`);
if (!yes) {
  console.log('\nNothing sent. Run again with --yes to deploy:  npm run deploy -- --yes');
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
  usdc: INK.usdc, hookitRouter: INK.hookitRouter, hookitFactory: INK.hookitFactory, usdcBridgeId: Number(INK.usdcBridgeId), block: progress.block,
}), null, 2));
console.log(`\nDeployed. Addresses are in ${path.relative(root, DEPLOYMENT)}. Next: npm run launch, npm run stock.`);
