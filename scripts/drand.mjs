import { bls12_381 } from '@noble/curves/bls12-381.js';

const CHAIN = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
const HOSTS = ['https://api.drand.sh', 'https://api2.drand.sh', 'https://api3.drand.sh', 'https://drand.cloudflare.com'];

/** The signature of a quicknet round, uncompressed the way the contract wants it. Null when not out yet. */
export async function drandSignature(round) {
  for (const host of HOSTS) {
    try {
      const r = await fetch(`${host}/${CHAIN}/public/${round}`, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) continue;
      const { signature } = await r.json();
      const { x, y } = bls12_381.G1.Point.fromHex(signature).toAffine();
      const pad = (v) => v.toString(16).padStart(128, '0');
      return `0x${pad(x)}${pad(y)}`;
    } catch { /* next host */ }
  }
  return null;
}
