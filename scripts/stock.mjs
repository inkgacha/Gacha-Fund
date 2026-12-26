// Puts the NFTs listed in cards/cards.json behind cards, loads the cards into the machine and opens it.
// The NFTs must be in the deploying wallet. Every step looks at the chain first, so it is safe to run again.
import fs from 'node:fs';
import path from 'node:path';
import { encodeAbiParameters, formatUnits, getAddress, parseAbi, parseUnits } from 'viem';
import { INK, SETTINGS, root } from './plan.mjs';
import { abiOf, deployment, pub, wallet, yes } from './env.mjs';

const TIERS = ['common', 'uncommon', 'rare', 'mythic', 'legendary'];
const file = path.join(root, 'cards', 'cards.json');
if (!fs.existsSync(file)) throw new Error('Copy cards/cards.example.json to cards/cards.json and list your NFTs.');
const d = deployment();
if (!d.locker) throw new Error('Deploy the locker first: npm run locker');
const w = wallet();
const me = w.account.address;
const slabs = { address: d.slabs, abi: abiOf('InkSlab') };
const machine = { address: d.machine, abi: abiOf('SlabMachine') };
const locker = { address: d.locker, abi: abiOf('NftLocker') };
const nftAbi = parseAbi(['function name() view returns (string)', 'function ownerOf(uint256) view returns (address)', 'function tokenURI(uint256) view returns (string)', 'function safeTransferFrom(address,address,uint256,bytes)']);
const read = (c, functionName, args = []) => pub.readContract({ ...c, functionName, args });
const same = (a, b) => a.toLowerCase() === b.toLowerCase();

const cards = JSON.parse(fs.readFileSync(file, 'utf8')).map((c) => {
  if (!TIERS.includes(c.tier) || !(c.valueUsdc > 0) || !/^\d+$/.test(String(c.tokenId))) throw new Error(`Incomplete card: ${JSON.stringify(c)}`);
  return { ...c, nft: { address: getAddress(c.nft), abi: nftAbi }, id: BigInt(c.tokenId), key: `${c.nft.toLowerCase()}/${c.tokenId}` };
});
if (new Set(cards.map((c) => c.key)).size !== cards.length) throw new Error('The same NFT is listed twice.');

// Cards that already exist, by the NFT they name.
const known = new Map();
const last = Number(await read(slabs, 'nextTokenId')) - 1;
await Promise.all(Array.from({ length: last }, async (_, i) => {
  const e = await read(slabs, 'getExternalNFTInfo', [BigInt(i + 1)]);
  known.set(`${e.externalContract}/${e.externalTokenId}`, BigInt(i + 1));
}));
await Promise.all(cards.map(async (c) => {
  c.slab = known.get(c.key);
  c.name = `${await read(c.nft, 'name')} #${c.id}`;
  c.uri = await read(c.nft, 'tokenURI', [c.id]);
  const owner = await read(c.nft, 'ownerOf', [c.id]);
  c.locked = same(owner, d.locker);
  if (!c.locked && !same(owner, me)) throw new Error(`${c.name} belongs to ${owner}, not to ${me}.`);
  c.mine = !c.slab || same(await read(slabs, 'ownerOf', [c.slab]), me);
}));

const odds = SETTINGS.odds.map((o) => o / 10_000);
const mean = TIERS.map((t) => cards.filter((c) => c.tier === t)).map((l) => (l.length ? l.reduce((s, c) => s + c.valueUsdc, 0) / l.length : 0));
const missing = TIERS.filter((_, i) => mean[i] === 0);
const expected = odds.reduce((s, o, i) => s + o * mean[i], 0);
const highest = parseUnits((Math.max(...cards.map((c) => c.valueUsdc)) * Number(SETTINGS.buybackPercent) / 100).toFixed(6), 6);
const cash = await read({ address: d.usdc, abi: parseAbi(['function balanceOf(address) view returns (uint256)']) }, 'balanceOf', [d.machine]);
const price = (await read(machine, 'machineConfig')).usdcPullPrice;
// A card can be sold back once per pack, so a pack that costs more than any buyback always pays for it.
const covered = cash >= highest || price >= highest;
for (const c of cards) console.log(`  ${c.tier.padEnd(10)} ${String(c.valueUsdc).padStart(8)} USDC  ${c.name}${c.locked ? '  (locked already)' : ''}`);
console.log(`${cards.length} cards. A pack costs ${formatUnits(price, 6)} USDC and holds ${expected.toFixed(2)} USDC of cards on average.`);
if (missing.length) console.log(`No ${missing.join(', ')} cards: a pull that lands there is refunded to the pot.`);
console.log(`Machine cash ${formatUnits(cash, 6)} USDC; the biggest single buyback is ${formatUnits(highest, 6)} USDC.`);
if (!covered) console.log(`Send at least ${formatUnits(highest - cash, 6)} USDC to the machine ${d.machine}. It stays closed until then.`);
if (!yes) {
  console.log('\nNothing sent. Run again with --yes:  npm run stock -- --yes');
  process.exit(0);
}

const write = async (call, label) => {
  const { request, result } = await pub.simulateContract({ ...call, account: w.account });
  const receipt = await pub.waitForTransactionReceipt({ hash: await w.writeContract(request) });
  if (receipt.status !== 'success') throw new Error(`${label} failed`);
  // Some RPC nodes lag behind the receipt; the next step must see this one.
  while ((await pub.getBlockNumber({ cacheTime: 0 })) <= receipt.blockNumber) await new Promise((r) => setTimeout(r, 500));
  console.log(`  ok  ${label}`);
  return result;
};
const fresh = cards.filter((c) => !c.slab);
for (let i = 0; i < fresh.length; i += 20) {
  const part = fresh.slice(i, i + 20);
  const ids = await write({
    ...slabs, functionName: 'safeMintBatch',
    args: [me, part.map((c) => c.uri), part.map((c) => ({ chainId: BigInt(INK.chainId), externalContract: c.nft.address.toLowerCase(), externalTokenId: String(c.id) }))],
  }, `make ${part.length} cards`);
  part.forEach((c, k) => { c.slab = ids[k]; });
}
for (const c of cards.filter((c) => !c.locked)) {
  await write({ ...c.nft, functionName: 'safeTransferFrom', args: [me, d.locker, c.id, encodeAbiParameters([{ type: 'uint256' }], [c.slab])] }, `lock ${c.name}`);
}
const load = [];
for (const c of cards.filter((c) => c.mine)) {
  const [nft, id] = await read(locker, 'lockedFor', [c.slab]);
  if (!same(nft, c.nft.address) || id !== c.id) throw new Error(`${c.name} is not locked behind card ${c.slab}. Stopped before loading.`);
  load.push({ tokenId: c.slab, value: parseUnits(String(c.valueUsdc), 6), rarity: TIERS.indexOf(c.tier) });
}
if (load.length) {
  if (!(await read(slabs, 'isApprovedForAll', [me, d.machine]))) await write({ ...slabs, functionName: 'setApprovalForAll', args: [d.machine, true] }, 'let the machine take cards');
  await write({ ...machine, functionName: 'deposit', args: [load] }, `load ${load.length} cards into the machine`);
}
if (!covered) console.log('The machine stays closed: not enough cash for its biggest buyback.');
else if (await read(machine, 'isClosed')) await write({ ...machine, functionName: 'setClosed', args: [false] }, 'open the machine');
