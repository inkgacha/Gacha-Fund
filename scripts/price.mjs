// Changes what a pack costs. Everything else about the machine stays as it is.
//   npm run price -- 15          shows the change
//   npm run price -- 15 --yes    makes it
import { formatUnits, parseUnits } from 'viem';
import { abiOf, deployment, pub, wallet, yes } from './env.mjs';

const wanted = process.argv.slice(2).find((a) => /^\d+(\.\d+)?$/.test(a));
if (!wanted || Number(wanted) <= 0) throw new Error('Say the new price in USDC, for example: npm run price -- 15');
const w = wallet();
const machine = { address: deployment().machine, abi: abiOf('SlabMachine') };
const config = await pub.readContract({ ...machine, functionName: 'machineConfig' });
const usdcPullPrice = parseUnits(wanted, 6);
console.log(`Pack price ${formatUnits(config.usdcPullPrice, 6)} -> ${wanted} USDC`);
if (config.usdcPullPrice === usdcPullPrice) process.exit(0);
const { request } = await pub.simulateContract({ ...machine, functionName: 'setMachineConfig', args: [{ ...config, usdcPullPrice }], account: w.account });
if (!yes) {
  console.log('Nothing sent. Add --yes to change it.');
  process.exit(0);
}
const receipt = await pub.waitForTransactionReceipt({ hash: await w.writeContract(request) });
if (receipt.status !== 'success') throw new Error('The change failed.');
console.log(`  ok  ${receipt.transactionHash}`);
