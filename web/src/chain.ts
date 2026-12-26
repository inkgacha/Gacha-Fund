import { bls12_381 } from '@noble/curves/bls12-381.js';
import {
  type Abi, type Address, BaseError, ContractFunctionRevertedError, type Hex, createPublicClient, createWalletClient, custom, defineChain, fallback, http, parseAbi,
} from 'viem';
import { burnerAbi, deskAbi, erc20Abi, gridAbi, lockerAbi, machineAbi, rngAbi, slabsAbi, vaultAbi } from './abi';

export type Deployment = Record<'grid' | 'slabs' | 'machine' | 'rng' | 'vault' | 'coinDesk' | 'burner' | 'usdc', Address> & {
  chainId: number;
  locker?: Address;
  testAccount?: Address;
};
export const GRID = 0n;
export const SEATS = 256;
export const TAX_BPS = 500n;
export const WEEK = 604_800n;
export const AUCTION = 1800n;
export const TIERS = ['Common', 'Uncommon', 'Rare', 'Mythic', 'Legendary'];
export const ODDS = [80, 13, 5, 1.8, 0.2];

export const ink = defineChain({
  id: 57073, name: 'Ink', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc-gel.inkonchain.com', 'https://rpc-qnd.inkonchain.com'] } },
  blockExplorers: { default: { name: 'Ink Explorer', url: 'https://explorer.inkonchain.com' } },
});
const local = defineChain({
  id: 31337, name: 'Local test chain', nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
  rpcUrls: { default: { http: ['http://127.0.0.1:8545'] } },
});

/** null means the contracts do not exist yet. A failed download throws, so a live site never falls back to the preview. */
export async function loadDeployment(): Promise<Deployment | null> {
  for (const f of [...(import.meta.env.DEV ? ['deployment.local.json'] : []), 'deployment.json']) {
    const r = await fetch(f, { cache: 'no-store' });
    if (r.ok && r.headers.get('content-type')?.includes('json')) return await r.json();
    if (!r.ok && r.status !== 404) throw new Error(`Could not load ${f}`);
  }
  return null;
}
export const chainOf = (d: Deployment) => (d.chainId === 31337 ? local : ink);
export const clientOf = (d: Deployment) => createPublicClient({ chain: chainOf(d), transport: fallback(chainOf(d).rpcUrls.default.http.map((u) => http(u))) });
export type Client = ReturnType<typeof clientOf>;

const MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11' as const;

export type Seat = { id: number; holder: Address | null; price: bigint; ask: bigint; deposit: bigint; tax: bigint; runway: number; state: 'new' | 'held' | 'auction' | 'free'; cooldownEnds: number };
export type Card = { id: bigint; value: bigint; tier: number; offer: bigint; expiry: number; opensAt: number; uri: string; yourPrice: bigint | null; locked: boolean };
export type OwnCard = { id: bigint; uri: string; locked: boolean };
export type State = {
  now: number; seats: Seat[]; pot: bigint; inSeats: bigint; packPrice: bigint; percent: bigint; grace: number; offerLength: number; closed: boolean; stock: number;
  cards: Card[]; pending: { id: bigint; round: bigint } | null;
  toBurn: bigint; burned: bigint; lastBurnAt: number; maxPerBurn: bigint; ethToBurn: bigint; maxEthPerBurn: bigint; coin: Address | null; ethToSeats: bigint;
  you: { usdc: bigint; eth: bigint; yieldEth: bigint; cards: OwnCard[] } | null;
};

const ZERO = '0x0000000000000000000000000000000000000000';

export type RawSeat = { holder: Address; price: bigint; deposit: bigint; lastTaxTime: number; lastPriceChangeTime: number; forfeitedAt: number; seatEverSold: boolean };

/** What a stored seat means right now: its asking price, unpaid fee and how long the deposit lasts. */
export function viewSeat(s: RawSeat, id: number, now: number): Seat {
  const base = { id, price: s.price, deposit: 0n, tax: 0n, runway: 0, cooldownEnds: s.lastPriceChangeTime + 1200 };
  if (!s.seatEverSold) return { ...base, holder: null, ask: s.price, state: 'new' };
  if (s.holder === ZERO) {
    const gone = BigInt(now - s.forfeitedAt);
    const ask = gone >= AUCTION ? 0n : (s.price * (AUCTION - gone)) / AUCTION;
    return { ...base, holder: null, ask, state: ask > 0n ? 'auction' : 'free' };
  }
  const owed = (s.price * TAX_BPS * BigInt(now - s.lastTaxTime)) / (WEEK * 10_000n);
  const tax = owed < s.deposit ? owed : s.deposit;
  const left = s.deposit - tax;
  const weekly = (s.price * TAX_BPS) / 10_000n;
  return { ...base, holder: s.holder, ask: s.price, deposit: left, tax, runway: weekly ? Number((left * WEEK) / weekly) : Infinity, state: 'held' };
}

/** The cards a wallet holds, and whether an NFT waits in the locker for each. */
async function cardsOf(c: Client, d: Deployment, who: Address): Promise<OwnCard[]> {
  const n = await c.readContract({ address: d.slabs, abi: slabsAbi, functionName: 'balanceOf', args: [who] });
  // The project's own wallet can hold many; the newest 60 are plenty here.
  const from = n > 60n ? n - 60n : 0n;
  const ids = await c.multicall({
    multicallAddress: MULTICALL, allowFailure: false,
    contracts: Array.from({ length: Number(n - from) }, (_, i) => ({ address: d.slabs, abi: slabsAbi, functionName: 'tokenOfOwnerByIndex', args: [who, from + BigInt(i)] }) as const),
  });
  return Promise.all(ids.map(async (id) => ({
    id, uri: await c.readContract({ address: d.slabs, abi: slabsAbi, functionName: 'tokenURI', args: [id] }), locked: await isLocked(c, d, id),
  })));
}
async function isLocked(c: Client, d: Deployment, id: bigint) {
  return !!d.locker && (await c.readContract({ address: d.locker, abi: lockerAbi, functionName: 'lockedFor', args: [id] }))[0] !== ZERO;
}

const balanceAbi = parseAbi(['function getEthBalance(address) view returns (uint256)']);

export async function readState(c: Client, d: Deployment, you: Address | null): Promise<State> {
  const block = await c.getBlock();
  const now = Number(block.timestamp);
  const multicallAddress = MULTICALL;
  const [seatRows, main, extra] = await Promise.all([
    c.multicall({
      multicallAddress, allowFailure: false,
      contracts: Array.from({ length: SEATS }, (_, i) => ({ address: d.grid, abi: gridAbi, functionName: 'seats', args: [GRID, BigInt(i)] }) as const),
    }),
    c.multicall({
      multicallAddress, allowFailure: false,
      contracts: [
        { address: d.vault, abi: vaultAbi, functionName: 'availableUsdc' },
        { address: d.grid, abi: gridAbi, functionName: 'taxRevenue', args: [GRID] },
        { address: d.machine, abi: machineAbi, functionName: 'machineConfig' },
        { address: d.machine, abi: machineAbi, functionName: 'isClosed' },
        { address: d.vault, abi: vaultAbi, functionName: 'sellbackGracePeriod' },
        { address: d.vault, abi: vaultAbi, functionName: 'totalBuybackAmount' },
        { address: d.rng, abi: rngAbi, functionName: 'lastRequestId' },
        { address: d.burner, abi: burnerAbi, functionName: 'totalBurned' },
        { address: d.burner, abi: burnerAbi, functionName: 'lastBurnAt' },
        { address: d.burner, abi: burnerAbi, functionName: 'maxUsdcPerBurn' },
        { address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [d.burner] },
        { address: d.coinDesk, abi: deskAbi, functionName: 'coin' },
        { address: d.coinDesk, abi: deskAbi, functionName: 'pendingYield', args: [`0x${'0'.repeat(64)}`] },
        { address: d.grid, abi: gridAbi, functionName: 'totalYield', args: [GRID] },
        { address: d.slabs, abi: slabsAbi, functionName: 'balanceOf', args: [d.vault] },
        { address: d.burner, abi: burnerAbi, functionName: 'maxEthPerBurn' },
        { address: d.slabs, abi: slabsAbi, functionName: 'balanceOf', args: [d.machine] },
        { address: d.grid, abi: gridAbi, functionName: 'pendingFees', args: [GRID, d.vault] },
        { address: MULTICALL, abi: balanceAbi, functionName: 'getEthBalance', args: [d.vault] },
        { address: MULTICALL, abi: balanceAbi, functionName: 'getEthBalance', args: [d.burner] },
      ],
    }),
    you ? Promise.all([
      c.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'balanceOf', args: [you] }),
      c.getBalance({ address: you }),
      c.readContract({ address: d.grid, abi: gridAbi, functionName: 'pendingFees', args: [GRID, you] }),
      cardsOf(c, d, you),
    ]) : null,
  ]);
  const [pot, taxRevenue, config, closed, grace, toBurn, lastRequest, burned, lastBurnAt, maxPerBurn, atBurner, coin, waiting, totalYield, held, maxEthPerBurn, stock, vaultFees, vaultEth, burnerEth] = main;

  const seats = seatRows.map((row, id) => viewSeat(row, id, now));
  const inSeats = seats.reduce((sum, seat) => sum + (seat.tax * 8n) / 10n, 0n);

  const ids = held ? await c.multicall({
    multicallAddress, allowFailure: false,
    contracts: Array.from({ length: Number(held) }, (_, i) => ({ address: d.slabs, abi: slabsAbi, functionName: 'tokenOfOwnerByIndex', args: [d.vault, BigInt(i)] }) as const),
  }) : [];
  const cards = await Promise.all(ids.map(async (id): Promise<Card> => {
    const [slab, offer, uri, price] = await c.multicall({
      multicallAddress,
      contracts: [
        { address: d.machine, abi: machineAbi, functionName: 'slab', args: [id] },
        { address: d.machine, abi: machineAbi, functionName: 'buybackOffers', args: [id] },
        { address: d.slabs, abi: slabsAbi, functionName: 'tokenURI', args: [id] },
        { address: d.vault, abi: vaultAbi, functionName: 'quote', args: [id, you ?? ZERO] },
      ],
    });
    const expiry = Number(offer.result?.[0] ?? 0n);
    return {
      id, value: slab.result?.[1] ?? 0n, tier: slab.result?.[2] ?? 0, offer: offer.result?.[1] ?? 0n, expiry,
      opensAt: expiry - Number(config.buybackExpiry) + Number(grace), uri: uri.result ?? '', yourPrice: you && price.status === 'success' ? price.result : null,
      locked: await isLocked(c, d, id),
    };
  }));
  let pending: State['pending'] = null;
  if (lastRequest) {
    // Several people can turn the crank before the first capsule is opened: show the oldest one.
    const n = lastRequest < 60n ? Number(lastRequest) : 60;
    const requests = await c.multicall({
      multicallAddress, allowFailure: false,
      contracts: Array.from({ length: n }, (_, i) => ({ address: d.rng, abi: rngAbi, functionName: 'requests', args: [lastRequest - BigInt(n - 1 - i)] }) as const),
    });
    const i = requests.findIndex(([, , done]) => !done);
    if (i >= 0) pending = { id: lastRequest - BigInt(n - 1 - i), round: requests[i][0] };
  }
  // Swap fees of seats nobody has bought go to the pot's contract, which can only hand them to the burner.
  const unsold = BigInt(seats.filter((t) => t.state === 'new').length);
  const ethToBurn = vaultFees + vaultEth + burnerEth + (waiting * unsold) / BigInt(SEATS);
  // Everything at the dead address, so it also counts coins that people burned themselves.
  const dead = coin === ZERO ? 0n : await c.readContract({ address: coin, abi: erc20Abi, functionName: 'balanceOf', args: ['0x000000000000000000000000000000000000dEaD'] });
  // Fees still sitting at Hookit are collected by the claim itself, so they count as yours already.
  const mine = BigInt(seats.filter((t) => you && t.holder?.toLowerCase() === you.toLowerCase()).length);
  return {
    now, seats, pot: pot + taxRevenue, inSeats, packPrice: config.usdcPullPrice, percent: config.buybackPercentage, grace: Number(grace), offerLength: Number(config.buybackExpiry), closed, stock: Number(stock),
    cards: cards.sort((x, y) => y.expiry - x.expiry), pending, toBurn: toBurn + atBurner, ethToBurn, maxEthPerBurn, burned: dead > burned ? dead : burned, lastBurnAt: Number(lastBurnAt), maxPerBurn,
    coin: coin === ZERO ? null : coin, ethToSeats: totalYield + waiting, you: extra && { usdc: extra[0], eth: extra[1], yieldEth: extra[2] + (waiting * mine) / BigInt(SEATS), cards: extra[3] },
  };
}

// ---------------------------------------------------------------- randomness

const DRAND = '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971';
export const roundTime = (round: bigint) => 1692803367 + (Number(round) - 1) * 3;

export async function drandSignature(round: bigint): Promise<Hex | null> {
  for (const host of ['https://api.drand.sh', 'https://api2.drand.sh', 'https://drand.cloudflare.com']) {
    try {
      const r = await fetch(`${host}/${DRAND}/public/${round}`);
      if (!r.ok) continue;
      const { signature } = await r.json();
      const { x, y } = bls12_381.G1.Point.fromHex(signature).toAffine();
      const pad = (v: bigint) => v.toString(16).padStart(128, '0');
      return `0x${pad(x)}${pad(y)}`;
    } catch { /* next host */ }
  }
  return null;
}

// -------------------------------------------------------------------- wallet

type Provider = { request(a: { method: string; params?: unknown }): Promise<unknown>; on?(e: string, f: (x: never) => void): void };
export type Found = { name: string; icon: string; provider: Provider | null };

const found = new Map<string, Found>();
window.addEventListener('eip6963:announceProvider', (e) => {
  const { info, provider } = (e as CustomEvent).detail;
  found.set(info.uuid, { name: info.name, icon: info.icon, provider });
});
window.dispatchEvent(new Event('eip6963:requestProvider'));

export function wallets(d: Deployment): Found[] {
  const list = [...found.values()];
  const legacy = (window as { ethereum?: Provider }).ethereum;
  if (!list.length && legacy) list.push({ name: 'Browser wallet', icon: '', provider: legacy });
  if (d.testAccount) list.unshift({ name: d.chainId ? 'Local test wallet' : 'Preview wallet, 1,000 pretend USDC', icon: '', provider: null });
  return list;
}

export type Session = { address: Address; client: ReturnType<typeof createWalletClient>; provider: Provider | null };

/** quiet: come back after a reload without opening the wallet. Fails if the wallet no longer allows this site. */
export async function connect(d: Deployment, w: Found, quiet = false): Promise<Session> {
  const chain = chainOf(d);
  if (!w.provider) return { address: d.testAccount!, client: createWalletClient({ account: d.testAccount!, chain, transport: http() }), provider: null };
  const [address] = (await w.provider.request({ method: quiet ? 'eth_accounts' : 'eth_requestAccounts' })) as Address[];
  if (!address) throw new Error('The wallet shared no account.');
  if (!quiet) await ensureChain(d, w.provider);
  return { address, client: createWalletClient({ account: address, chain, transport: custom(w.provider) }), provider: w.provider };
}

async function ensureChain(d: Deployment, p: Provider) {
  const chain = chainOf(d);
  const id = `0x${chain.id.toString(16)}`;
  if (((await p.request({ method: 'eth_chainId' })) as string).toLowerCase() === id) return;
  try {
    await p.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: id }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await p.request({
      method: 'wallet_addEthereumChain',
      params: [{ chainId: id, chainName: chain.name, nativeCurrency: chain.nativeCurrency, rpcUrls: chain.rpcUrls.default.http, blockExplorerUrls: [ink.blockExplorers.default.url] }],
    });
  }
}

export type Call = { address: Address; abi: Abi; functionName: string; args?: unknown[] };

/** Simulate first (so a failing call never reaches the wallet), then send and wait. */
export async function write(c: Client, d: Deployment, s: Session, call: Call): Promise<unknown> {
  if (s.provider) await ensureChain(d, s.provider);
  const { request, result } = await c.simulateContract({ ...call, account: s.address } as never);
  // A seat touched a second ago owes no fee yet, so the estimate misses the work of the next second. Leave room; unused gas is not charged.
  const gas = await c.estimateContractGas({ ...call, account: s.address } as never);
  const hash = await s.client.writeContract({ ...(request as object), gas: (gas * 135n) / 100n } as never);
  const r = await c.waitForTransactionReceipt({ hash });
  if (r.status !== 'success') throw new Error('The transaction failed onchain. Nothing changed except the gas you paid.');
  return result;
}

export async function approve(c: Client, d: Deployment, s: Session, spender: Address, amount: bigint) {
  const allowed = await c.readContract({ address: d.usdc, abi: erc20Abi, functionName: 'allowance', args: [s.address, spender] });
  if (allowed < amount) await write(c, d, s, { address: d.usdc, abi: erc20Abi as Abi, functionName: 'approve', args: [spender, amount] });
}

const PLAIN: Record<string, string> = {
  InsufficientPayment: 'The price went up before your transaction. Refresh and try again.',
  PriceExceedsMax: 'Someone raised the price of a seat you picked. Refresh and try again.',
  InsufficientDeposit: 'A seat needs a deposit to pay its weekly fee from.',
  CannotBuyOwnSeat: 'You already hold one of these seats.',
  CooldownActive: 'A seat can be repriced or left 20 minutes after its last price change.',
  NotSeatHolder: 'Only seat holders can do this.',
  InsufficientBalance: 'There is not enough USDC for this yet.',
  SlabInvalid: 'This card is no longer available for that.',
  SlabMachineUnavailable: 'The card machine is closed right now.',
  CoolingDown: 'Burns are five minutes apart. Try again shortly.',
  NothingToBurn: 'Nothing is waiting to be burned.',
  CoinNotLaunched: 'The coin has not launched yet.',
  NothingLocked: 'No NFT is locked behind this card.',
  InvalidRequest: 'Someone else already opened this capsule.',
};
export function explain(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError && revert.data?.errorName && PLAIN[revert.data.errorName]) return PLAIN[revert.data.errorName];
    if (/rejected|denied/i.test(e.message)) return 'You declined it in your wallet.';
    if (/exceeds balance|transfer amount|TransferFromFailed/i.test(e.message)) return 'Your wallet does not hold enough USDC.';
    return e.shortMessage;
  }
  if ((e as { code?: number })?.code === 4001) return 'You declined it in your wallet.';
  return e instanceof Error ? e.message : 'Something went wrong.';
}
