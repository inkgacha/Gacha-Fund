// Launches the coin on Hookit through the HookitYield contract, so that swap fees go to the seats.
import { formatUnits, parseAbi, parseEther } from 'viem';
import { INK } from './plan.mjs';
import { abiOf, deployment, eth, pub, wallet, yes } from './env.mjs';

const d = deployment();
const w = wallet();
const image = process.env.COIN_IMAGE;
if (!image) throw new Error('Put COIN_IMAGE=https://... (a public picture) in .env.');
const hookTaxPct = Number(process.env.COIN_HOOK_TAX ?? 2);

const prepare = async (devBuyPct) => {
 const res = await fetch('https://www.hookit.fun/api/agents/prepare-launch', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({
    name: process.env.COIN_NAME || 'InkGacha', symbol: process.env.COIN_SYMBOL || 'GACHA', image, pair: 'eth',
    ...(hookTaxPct > 0 && { hookTaxPct }),
    ...(devBuyPct > 0 && { devBuyPct }),
    modules: { antiMev: true, ...(hookTaxPct > 0 && { hookToCreator: true }) },
  }),
});
const plan = await res.json();
if (!plan.tx) throw new Error(`Hookit said: ${plan.error ?? res.status}`);
return plan;
};
// Hookit sizes the first buy as a share of the supply in steps of 0.01%, but the launch itself carries the ETH amount.
// So ask for a 1% buy, find that amount in the call, and put the exact ETH we want to spend there.
const buy = parseEther(process.env.COIN_DEV_BUY_ETH || '0');
const plan = await prepare(buy ? 1 : 0);
const fee = BigInt(plan.launchFeeWei);
const word = (v) => v.toString(16).padStart(64, '0');
if (buy) {
  const quoted = BigInt(plan.devBuyQuote);
  if (buy > (quoted * 24n) / 10n) throw new Error(`Hookit allows a first buy of at most 2.5% of the supply, about ${eth((quoted * 5n) / 2n)}.`);
  const parts = plan.tx.data.split(word(quoted));
  if (parts.length !== 2 || BigInt(plan.tx.value) !== quoted + fee) throw new Error('Hookit changed how it sends the first buy. Stop and check.');
  plan.tx.data = parts.join(word(buy));
  plan.tx.value = String(buy + fee);
}
if (BigInt(plan.tx.value) !== buy + fee) throw new Error('Hookit asks for more than the first buy and the launch fee. Stop and check.');
if (plan.tx.to.toLowerCase() !== INK.hookitFactory.toLowerCase()) throw new Error(`Hookit moved to another factory (${plan.tx.to}). Stop and check.`);
console.log(plan.plan.name, plan.plan.symbol, plan.plan.settings.filter((x) => !x.startsWith('Dev buy')));
console.log(`Launch fee ${eth(BigInt(plan.launchFeeWei))}, first buy ${eth(buy)}, coins go to ${w.account.address}`);
console.log(`Wallet     ${eth(await pub.getBalance({ address: w.account.address }))}`);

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
const token = `0x${coin.toString(16).padStart(40, '0')}`;
console.log(`Launched: ${token}  ${hash}`);
const held = await pub.readContract({ address: token, abi: parseAbi(['function balanceOf(address) view returns (uint256)']), functionName: 'balanceOf', args: [w.account.address] });
console.log(`First buy: ${Number(formatUnits(held, 18)).toLocaleString('en')} coins in ${w.account.address}`);
