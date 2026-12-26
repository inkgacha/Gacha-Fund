// Launches the coin on Hookit through the HookitYield contract, so that swap fees go to the seats.
import { INK } from './plan.mjs';
import { abiOf, deployment, eth, pub, wallet, yes } from './env.mjs';

const d = deployment();
const w = wallet();
const image = process.env.COIN_IMAGE;
if (!image) throw new Error('Put COIN_IMAGE=https://... (a public picture) in .env.');
const hookTaxPct = Number(process.env.COIN_HOOK_TAX ?? 2);

const res = await fetch('https://www.hookit.fun/api/agents/prepare-launch', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    name: process.env.COIN_NAME || 'InkGacha', symbol: process.env.COIN_SYMBOL || 'INKGACHA', image, pair: 'eth',
    ...(hookTaxPct > 0 && { hookTaxPct }),
    modules: { antiMev: true, ...(hookTaxPct > 0 && { hookToCreator: true }) },
  }),
});
const plan = await res.json();
if (!plan.tx) throw new Error(`Hookit said: ${plan.error ?? res.status}`);
if (plan.tx.to.toLowerCase() !== INK.hookitFactory.toLowerCase()) throw new Error(`Hookit moved to another factory (${plan.tx.to}). Stop and check.`);
console.log(plan.plan);
console.log(`Launch fee ${eth(BigInt(plan.tx.value))}`);

const call = { address: d.coinDesk, abi: abiOf('HookitYield'), functionName: 'launch', args: [plan.tx.data], value: BigInt(plan.tx.value), account: w.account };
const { result, request } = await pub.simulateContract(call);
console.log(`The coin will be ${result} (the address can still change).`);
if (!yes) {
  console.log('\nNothing sent. Run again with --yes to launch:  npm run launch -- --yes');
  process.exit(0);
}
const hash = await w.writeContract(request);
const receipt = await pub.waitForTransactionReceipt({ hash });
if (receipt.status !== 'success') throw new Error(`Launch failed: ${hash}`);
// Some RPC nodes lag behind the receipt, so ask until the coin shows up.
let coin;
for (let i = 0; i < 20 && !(coin > 0n); i++) {
  if (i) await new Promise((r) => setTimeout(r, 1000));
  coin = BigInt(await pub.readContract({ address: d.coinDesk, abi: abiOf('HookitYield'), functionName: 'coin' }));
}
console.log(`Launched: 0x${coin.toString(16).padStart(40, '0')}  ${hash}`);
