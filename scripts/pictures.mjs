// Copies the name and picture of every card's NFT into web/public/cards, because public IPFS gateways
// are slow and refuse visitors. Skips what is there already. Commit and push the folder afterwards.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { root } from './plan.mjs';

const GATEWAYS = ['https://gateway.pinata.cloud/ipfs/', 'https://ipfs.filebase.io/ipfs/', 'https://4everland.io/ipfs/'];

async function get(uri) {
  if (uri.startsWith('data:')) return fetch(uri);
  if (!/^(ipfs|https):\/\//.test(uri)) throw new Error(`Cannot read ${uri.slice(0, 60)}`);
  const urls = uri.startsWith('ipfs://') ? GATEWAYS.map((g) => g + uri.slice(7).replace(/^ipfs\//, '')) : [uri];
  for (let turn = 0; turn < 3; turn++) {
    // Ask every gateway at once and take the first good answer.
    try {
      return await Promise.any(urls.map(async (u) => {
        const r = await fetch(u, { signal: AbortSignal.timeout(30_000) });
        if (!r.ok) throw new Error(`${r.status}`);
        return new Response(await r.arrayBuffer(), { headers: { 'content-type': r.headers.get('content-type') ?? '' } });
      }));
    } catch { await new Promise((r) => setTimeout(r, 3000)); }
  }
  throw new Error(`No gateway answered for ${uri}`);
}

export async function save(id, uri, dir) {
  const file = path.join(dir, `${id}.json`);
  if (fs.existsSync(file)) return 'there already';
  const meta = await (await get(uri)).json();
  const r = await get(meta.image);
  const image = `${id}.webp`;
  // Originals run to 8 MB. Moving pictures keep moving; pixel art keeps its hard edges.
  const original = Buffer.from(await r.arrayBuffer());
  const { width = 0 } = await sharp(original).metadata();
  const bytes = await sharp(original, { animated: true, limitInputPixels: false }).resize({ width: 480, withoutEnlargement: true, kernel: width <= 480 ? 'nearest' : 'lanczos3' }).webp({ quality: 80 }).toBuffer();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, image), bytes);
  fs.writeFileSync(file, JSON.stringify({ name: String(meta.name), image }));
  return `${meta.name}, ${image}, ${Math.round(bytes.length / 1024)} KB`;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { abiOf, deployment, pub } = await import('./env.mjs');
  const slabs = { address: deployment().slabs, abi: abiOf('InkSlab') };
  const last = Number(await pub.readContract({ ...slabs, functionName: 'nextTokenId' })) - 1;
  for (let id = 1; id <= last; id++) {
    const uri = await pub.readContract({ ...slabs, functionName: 'tokenURI', args: [BigInt(id)] }).catch(() => null);
    if (uri) console.log(`  ${id}  ${await save(id, uri, path.join(root, 'web/public/cards'))}`);
  }
}
