// Mints the cards listed in cards/cards.json, puts them in the machine and opens it.
import fs from 'node:fs';
import path from 'node:path';
import { formatUnits, parseAbi, parseUnits } from 'viem';
import { SETTINGS, root } from './plan.mjs';
import { abiOf, deployment, pub, wallet, yes } from './env.mjs';

const TIERS = ['common', 'uncommon', 'rare', 'mythic', 'legendary'];
const file = path.join(root, 'cards', 'cards.json');
if (!fs.existsSync(file)) throw new Error('Copy cards/cards.example.json to cards/cards.json and fill in your real cards.');
const cards = JSON.parse(fs.readFileSync(file, 'utf8'));
const d = deployment();
const w = wallet();
const slabs = { address: d.slabs, abi: abiOf('InkSlab') };
const machine = { address: d.machine, abi: abiOf('SlabMachine') };
const usdc = { address: d.usdc, abi: parseAbi(['function balanceOf(address) view returns (uint256)']) };

for (const c of cards) {
  if (!TIERS.includes(c.tier) || !(c.valueUsdc > 0) || !c.uri || !c.issuer || !c.certificate) throw new Error(`Incomplete card: ${JSON.stringify(c)}`);
}
const odds = SETTINGS.odds.map((o) => o / 10_000);
const mean = TIERS.map((t) => cards.filter((c) => c.tier === t)).map((l) => (l.length ? l.reduce((s, c) => s + c.valueUsdc, 0) / l.length : 0));
const missing = TIERS.filter((_, i) => mean[i] === 0);
const expected = odds.reduce((s, o, i) => s + o * mean[i], 0);
const highest = Math.max(...cards.map((c) => c.valueUsdc)) * Number(SETTINGS.buybackPercent) / 100;
const cash = await pub.readContract({ ...usdc, functionName: 'balanceOf', args: [d.machine] });
console.log(`${cards.length} cards. A pack costs ${SETTINGS.packPrice} USDC and holds ${expected.toFixed(2)} USDC of cards on average.`);
if (missing.length) console.log(`No ${missing.join(', ')} cards: a pull that lands there is refunded to the pot.`);
console.log(`Machine cash ${formatUnits(cash, 6)} USDC. The biggest single buyback is ${highest.toFixed(2)} USDC; keep at least that much in it.`);
if (!yes) {
  console.log('\nNothing sent. Run again with --yes:  npm run stock -- --yes');
  process.exit(0);
}

const write = async (call, label) => {
  const { request, result } = await pub.simulateContract({ ...call, account: w.account });
  const receipt = await pub.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  if (receipt.status !== 'success') throw new Error(`${label} failed`);
  console.log(`  ok  ${label}`);
  return result;
};
if (!(await pub.readContract({ ...slabs, functionName: 'isApprovedForAll', args: [w.account.address, d.machine] }))) {
  await write({ ...slabs, functionName: 'setApprovalForAll', args: [d.machine, true] }, 'let the machine take cards');
}
for (let i = 0; i < cards.length; i += 20) {
  const fresh = [];
  for (const c of cards.slice(i, i + 20)) {
    if (!(await pub.readContract({ ...slabs, functionName: 'isMinted', args: [c.issuer, c.certificate] }))) fresh.push(c);
  }
  if (!fresh.length) continue;
  const ids = await write({
    ...slabs, functionName: 'safeMintBatch',
    args: [w.account.address, fresh.map((c) => c.uri), fresh.map((c) => ({ chainId: 0n, externalContract: c.issuer, externalTokenId: c.certificate }))],
  }, `mint ${fresh.length} cards`);
  await write({
    ...machine, functionName: 'deposit',
    args: [ids.map((tokenId, k) => ({ tokenId, value: parseUnits(String(fresh[k].valueUsdc), 6), rarity: TIERS.indexOf(fresh[k].tier) }))],
  }, 'load them into the machine');
}
if (await pub.readContract({ ...machine, functionName: 'isClosed' })) await write({ ...machine, functionName: 'setClosed', args: [false] }, 'open the machine');
