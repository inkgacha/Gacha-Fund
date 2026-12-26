import fs from 'node:fs';
import path from 'node:path';
import { createPublicClient, createWalletClient, defineChain, formatEther, http } from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { INK, artifact, root } from './plan.mjs';

const file = path.join(root, '.env');
if (fs.existsSync(file)) process.loadEnvFile(file);

export const ink = defineChain({
  id: INK.chainId, name: 'Ink', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: [process.env.INK_RPC || INK.rpc] } },
});
export const pub = createPublicClient({ chain: ink, transport: http(), pollingInterval: 500 });

export function wallet() {
  const key = process.env.PRIVATE_KEY;
  if (!/^0x[0-9a-fA-F]{64}$/.test(key ?? '')) throw new Error('Put PRIVATE_KEY=0x... in .env (see .env.example).');
  return createWalletClient({ account: privateKeyToAccount(key), chain: ink, transport: http() });
}

export const DEPLOYMENT = path.join(root, 'web', 'public', 'deployment.json');
export function deployment() {
  if (!fs.existsSync(DEPLOYMENT)) throw new Error('Not deployed yet: npm run deploy');
  return JSON.parse(fs.readFileSync(DEPLOYMENT, 'utf8'));
}
export const abiOf = (name) => artifact(name).abi;
export const yes = process.argv.includes('--yes');

export async function send(w, request, label) {
  const hash = await w.sendTransaction(request);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`${label} failed: ${INK.explorer}/tx/${hash}`);
  console.log(`  ok  ${label}  ${hash}`);
  return receipt;
}
export const eth = (v) => `${formatEther(v)} ETH`;
