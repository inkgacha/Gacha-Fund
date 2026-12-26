// Optional helper: opens pulled packs, collects seat tax and burns, so nobody has to click.
// Every one of these actions is open to anyone, so InkGacha keeps working without it.
import { artifact } from './plan.mjs';
import { deployment, pub, wallet } from './env.mjs';
import { drandSignature } from './drand.mjs';

const d = deployment();
const w = wallet();
const rng = { address: d.rng, abi: artifact('DrandRNG').abi };
const burner = { address: d.burner, abi: artifact('Burner').abi };
const grid = { address: d.grid, abi: artifact('UnifiedGridManagerV22').abi };
const vault = { address: d.vault, abi: artifact('GachaVault').abi };
const send = async (call, label) => {
  const { request } = await pub.simulateContract({ ...call, account: w.account });
  const hash = await w.writeContract(request);
  const r = await pub.waitForTransactionReceipt({ hash });
  console.log(new Date().toISOString(), label, r.status, hash);
};

let nextTax = 0;
async function tick() {
  const last = await pub.readContract({ ...rng, functionName: 'lastRequestId' });
  for (let id = last; id > 0n && id > last - 60n; id--) {
    const [round, , done] = await pub.readContract({ ...rng, functionName: 'requests', args: [id] });
    if (done) continue;
    const signature = await drandSignature(round);
    if (signature) await send({ ...rng, functionName: 'fulfill', args: [id, signature] }, `open pack ${id}`).catch((e) => console.log(e.shortMessage));
  }
  if (Date.now() > nextTax) {
    nextTax = Date.now() + 6 * 3600_000;
    for (let i = 0; i < 256; i += 64) {
      await send({ ...grid, functionName: 'pokeTax', args: [0n, Array.from({ length: 64 }, (_, k) => BigInt(i + k))] }, 'collect tax').catch((e) => console.log(e.shortMessage));
    }
  }
  if ((await pub.readContract({ ...vault, functionName: 'totalBuybackAmount' })) > 0n) {
    // Dry-run first to learn the expected output, then accept at most 3% less.
    const { result } = await pub.simulateContract({ ...burner, functionName: 'buyAndBurn', args: [0n], account: w.account }).catch(() => ({}));
    if (result) await send({ ...burner, functionName: 'buyAndBurn', args: [result * 97n / 100n] }, 'buy and burn').catch((e) => console.log(e.shortMessage));
  }
}
console.log(`Keeper running as ${w.account.address}`);
for (;;) {
  await tick().catch((e) => console.error(e.shortMessage ?? e.message));
  await new Promise((r) => setTimeout(r, 15_000));
}
