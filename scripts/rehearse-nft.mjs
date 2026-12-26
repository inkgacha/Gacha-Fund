// Plays the NFT part on the real Ink state with eth_simulateV1, using real NFTs and their real owners:
// lock, load, open, take out, claim, wrap again. Needs no key, sends nothing.
import fs from 'node:fs';
import { createPublicClient, decodeErrorResult, encodeAbiParameters, encodeDeployData, encodeFunctionData, getContractAddress, http, parseAbi, parseUnits } from 'viem';
import { INK, artifact } from './plan.mjs';
import { DEPLOYMENT } from './env.mjs';

const d = JSON.parse(fs.readFileSync(DEPLOYMENT, 'utf8'));
const c = createPublicClient({ transport: http(INK.rpc, { timeout: 50_000 }) });
const NFT = parseAbi(['function name() view returns (string)', 'function ownerOf(uint256) view returns (address)', 'function tokenURI(uint256) view returns (string)', 'function transferFrom(address,address,uint256)', 'function safeTransferFrom(address,address,uint256,bytes)', 'function safeTransferFrom(address,address,uint256)']);
const collections = ['0xe4e5d5170ba5cae36d1876893d4b218e8ed19c91', '0x25aa78ab6785a4b0aeff5c170998992fd958d43d', '0x3ea71c6abde8a1b3cf6e5683761a7378b4e9e448', '0xf0eb4d1ee2278b0874fb68af83e6443c04af7300'];
const slabsAbi = artifact('InkSlab').abi;
const machineAbi = artifact('SlabMachine').abi;
const owner = await c.readContract({ address: d.slabs, abi: slabsAbi, functionName: 'owner' });
const player = '0x2222222222222222222222222222222222222222';
const L = artifact('NftLocker');
const locker = getContractAddress({ from: owner, nonce: BigInt(await c.getTransactionCount({ address: owner })) });
const first = await c.readContract({ address: d.slabs, abi: slabsAbi, functionName: 'nextTokenId' });
const enc = (abi, functionName, args) => encodeFunctionData({ abi, functionName, args });
const calls = [];
const add = (label, from, to, input, expect) => calls.push({ label, from, to, input, expect });

add('create locker', owner, undefined, encodeDeployData({ abi: L.abi, bytecode: L.bytecode, args: [d.slabs] }));
const list = [];
for (const [i, nft] of collections.entries()) {
  const id = 77n;
  const [name, holder, uri] = await Promise.all([c.readContract({ address: nft, abi: NFT, functionName: 'name' }), c.readContract({ address: nft, abi: NFT, functionName: 'ownerOf', args: [id] }), c.readContract({ address: nft, abi: NFT, functionName: 'tokenURI', args: [id] })]);
  const slab = first + BigInt(i);
  list.push({ nft, id, name, slab });
  add(`${name}: you get it`, holder, nft, enc(NFT, 'transferFrom', [holder, owner, id]));
  add(`${name}: make the card`, owner, d.slabs, enc(slabsAbi, 'safeMint', [owner, uri, { chainId: BigInt(INK.chainId), externalContract: nft, externalTokenId: String(id) }]));
  add(`${name}: lock it`, owner, nft, enc(NFT, 'safeTransferFrom', [owner, locker, id, encodeAbiParameters([{ type: 'uint256' }], [slab])]));
}
add('approve cards', owner, d.slabs, enc(slabsAbi, 'setApprovalForAll', [d.machine, true]));
add('load the machine', owner, d.machine, enc(machineAbi, 'deposit', [list.map((l, i) => ({ tokenId: l.slab, value: parseUnits('60', 6), rarity: i }))]));
add('open the machine', owner, d.machine, enc(machineAbi, 'setClosed', [false]));
add('take cards out', owner, d.machine, enc(machineAbi, 'withdrawCards', [list.map((l) => l.slab)]));
for (const l of list) {
  add(`${l.name}: card to a player`, owner, d.slabs, enc(slabsAbi, 'transferFrom', [owner, player, l.slab]));
  add(`${l.name}: you cannot claim it now`, owner, d.slabs, enc(slabsAbi, 'safeTransferFrom', [player, locker, l.slab]), 'revert');
  add(`${l.name}: player claims`, player, d.slabs, enc(NFT, 'safeTransferFrom', [player, locker, l.slab]));
  add(`${l.name}: now owned by`, player, l.nft, enc(NFT, 'ownerOf', [l.id]), player);
  add(`${l.name}: player wraps it again`, player, l.nft, enc(NFT, 'safeTransferFrom', [player, locker, l.id, encodeAbiParameters([{ type: 'uint256' }], [l.slab])]));
  add(`${l.name}: card back with`, player, d.slabs, enc(NFT, 'ownerOf', [l.slab]), player);
}
const blockStateCalls = [];
for (let i = 0; i < calls.length; i += 8) blockStateCalls.push({ calls: calls.slice(i, i + 8).map(({ from, to, input }) => ({ from, ...(to && { to }), input })) });
const out = (await c.request({ method: 'eth_simulateV1', params: [{ blockStateCalls }, 'latest'] })).flatMap((b) => b.calls);
let bad = 0;
out.forEach((r, i) => {
  const { label, expect } = calls[i];
  const ok = expect === 'revert' ? r.status === '0x0' : r.status === '0x1' && (!expect || r.returnData.slice(-40) === expect.slice(2));
  let why = '';
  if (!ok) { bad++; try { why = decodeErrorResult({ abi: [...L.abi, ...slabsAbi], data: r.error?.data ?? r.returnData }).errorName; } catch { why = `${r.error?.message ?? ''} ${r.error?.data ?? r.returnData}`.slice(0, 200); } }
  console.log(ok ? 'ok  ' : 'FAIL', label, Number(r.gasUsed), why);
});
console.log(bad ? `${bad} failed` : 'Everything passed on real Ink state. Nothing was sent.');
process.exit(bad ? 1 : 0);
