// Deploys NftLocker, which holds the NFTs behind the cards, and adds it to web/public/deployment.json.
import fs from 'node:fs';
import { encodeDeployData } from 'viem';
import { artifact } from './plan.mjs';
import { DEPLOYMENT, deployment, eth, pub, send, wallet, yes } from './env.mjs';

const d = deployment();
if (d.locker) throw new Error(`Already deployed: ${d.locker}`);
const w = wallet();
const a = artifact('NftLocker');
const data = encodeDeployData({ abi: a.abi, bytecode: a.bytecode, args: [d.slabs] });
const [gas, price] = await Promise.all([pub.estimateGas({ account: w.account.address, data }), pub.getGasPrice()]);
console.log(`NftLocker for cards ${d.slabs}, from ${w.account.address}: ${gas} gas, about ${eth(gas * price)}`);
if (!yes) {
  console.log('\nNothing sent. Run again with --yes:  npm run locker -- --yes');
  process.exit(0);
}
const { contractAddress } = await send(w, { data }, 'create locker');
fs.writeFileSync(DEPLOYMENT, JSON.stringify({ ...d, locker: contractAddress }, null, 2));
console.log(`Locker ${contractAddress}`);
