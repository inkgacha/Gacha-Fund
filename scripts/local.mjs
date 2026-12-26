// A private chain on this computer with InkGacha on it, for trying the site. Real grid, vault, card
// machine and drand; stand-ins for USDC and Hookit. Accounts are anvil's public test accounts.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createTestClient, createWalletClient, encodeAbiParameters, encodeDeployData, encodeFunctionData, http, parseEther, parseUnits } from 'viem';
import { foundry } from 'viem/chains';
import { SETTINGS, INK, artifact, buildPlan, deploymentFile, root } from './plan.mjs';

const exe = process.platform === 'win32' ? path.join(root, 'node_modules/@foundry-rs/anvil-win32-amd64/bin/anvil.exe') : 'anvil';
const anvil = spawn(exe, ['--port', '8545', '--hardfork', 'prague', '--silent', '--gas-limit', '200000000', '--block-time', '2'], { stdio: 'inherit' });
const stop = () => { anvil.kill(); process.exit(); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('exit', () => anvil.kill());
anvil.on('exit', (code) => process.exit(code ?? 1));

const transport = http('http://127.0.0.1:8545');
const pub = createPublicClient({ chain: foundry, transport, pollingInterval: 100 });
const test = createTestClient({ chain: foundry, transport, mode: 'anvil' });
for (let i = 0; ; i++) {
  try { await pub.getChainId(); break; } catch { if (i > 50) throw new Error('anvil did not start'); await new Promise((r) => setTimeout(r, 200)); }
}
await test.setAutomine(true);
const accounts = await createWalletClient({ chain: foundry, transport }).getAddresses();
const [owner, you, ...others] = accounts;
const w = (account) => createWalletClient({ account, chain: foundry, transport });
const tx = async (from, t) => {
  const r = await pub.waitForTransactionReceipt({ hash: await w(from).sendTransaction(t) });
  if (r.status !== 'success') throw new Error('local transaction failed');
  return r;
};
const create = async (contract, args = []) => {
  const a = artifact({ source: 'Mocks', contract });
  return (await tx(owner, { data: encodeDeployData({ abi: a.abi, bytecode: a.bytecode, args }) })).contractAddress;
};
const abi = (n) => (n.startsWith('Mock') ? artifact({ source: 'Mocks', contract: n }) : artifact(n)).abi;
const call = (from, to, name, functionName, args = [], value = 0n) => tx(from, { to, value, data: encodeFunctionData({ abi: abi(name), functionName, args }) });

const multicall = '0xcA11bde05977b3631167028862bE2a173976CA11';
await test.setCode({ address: multicall, bytecode: await createPublicClient({ transport: http(INK.rpc) }).getCode({ address: multicall }) });

const usdc = await create('MockUSDC');
const weth = await create('MockUSDC');
const hookit = await create('MockHookit', [usdc]);
const { steps, address: a } = buildPlan({
  owner, nonce: await pub.getTransactionCount({ address: owner }),
  chain: { usdc, weth, hookitFactory: hookit, hookitEscrow: hookit, hookitRouter: hookit, usdcBridgeId: 3n },
});
for (const s of steps) await tx(owner, { to: s.to, data: s.data });

const u = (n) => parseUnits(String(n), 6);
await call(owner, a.coinDesk, 'HookitYield', 'launch', [encodeFunctionData({ abi: abi('MockHookit'), functionName: 'launch', args: ['InkGacha', 'INKGACHA'] })], parseEther('0.001'));
const values = [40, 45, 52, 58, 61, 66, 70, 74, 90, 105, 120, 180, 240, 700, 2500];
const tiers = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 2, 2, 3, 4];
const nft = await create('MockNFT');
const lock = artifact('NftLocker');
const locker = (await tx(owner, { data: encodeDeployData({ abi: lock.abi, bytecode: lock.bytecode, args: [a.slabs] }) })).contractAddress;
await call(owner, a.slabs, 'InkSlab', 'safeMintBatch', [owner, values.map(() => ''), values.map((_, i) => ({ chainId: 31337n, externalContract: nft.toLowerCase(), externalTokenId: String(i + 1) }))]);
for (let i = 1n; i <= values.length; i++) {
  await call(owner, nft, 'MockNFT', 'mint', [owner, i]);
  await call(owner, nft, 'MockNFT', 'safeTransferFrom', [owner, locker, i, encodeAbiParameters([{ type: 'uint256' }], [i])]);
}
await call(owner, a.slabs, 'InkSlab', 'setApprovalForAll', [a.machine, true]);
await call(owner, a.machine, 'SlabMachine', 'deposit', [values.map((v, i) => ({ tokenId: BigInt(i + 1), value: u(v), rarity: tiers[i] }))]);
await call(owner, usdc, 'MockUSDC', 'mint', [a.machine, u(5000)]);
await call(owner, a.machine, 'SlabMachine', 'setClosed', [false]);
await call(owner, usdc, 'MockUSDC', 'mint', [you, u(5000)]);

let seat = 0;
for (const [i, n] of [38, 22, 9, 5, 2].entries()) {
  const who = others[i];
  await call(owner, usdc, 'MockUSDC', 'mint', [who, u(5000)]);
  await call(who, usdc, 'MockUSDC', 'approve', [a.grid, u(5000)]);
  const price = [20, 25, 30, 50, 100][i];
  await call(who, a.grid, 'UnifiedGridManagerV22', 'addBatch', [0n, Array.from({ length: n }, () => ({ seatId: BigInt((seat++ * 37) % 256), price: u(price), maxPrice: 0n, amount: u(Number(SETTINGS.seatStartPrice) + price * 0.2) }))]);
}
await call(owner, hookit, 'MockHookit', 'earn', [], parseEther('0.64'));
await test.setIntervalMining({ interval: 2 });

fs.writeFileSync(path.join(root, 'web/public/deployment.local.json'), JSON.stringify(deploymentFile(foundry.id, a, {
  usdc, hookitRouter: hookit, hookitFactory: hookit, usdcBridgeId: 3, block: 0, locker, testAccount: you,
}), null, 2));
console.log(`Local InkGacha is up on http://127.0.0.1:8545. Test wallet ${you}. Start the site with: npm run web`);
