import type { Address } from 'viem';
import {
  type Call, type Deployment, ODDS, type RawSeat, SEATS, type State, TAX_BPS, WEEK, roundTime, viewSeat,
} from './chain';

// The preview shown until the contracts are on Ink: the same rules, played in this browser tab with pretend money.
// Nothing here talks to a chain, and a reload starts over.

const NOBODY = '0x0000000000000000000000000000000000000000' as Address;
const ME = '0x00000000000000000000000000000000000000aa' as Address;
const OTHERS = [0x1111n, 0x2222n, 0x3333n, 0x4444n].map((n) => `0x${(n * 0x1000100010001000100010001000100010001n).toString(16).padStart(40, '0').slice(-40)}` as Address);
const at = `0x${'0'.repeat(39)}1` as Address;
export const PREVIEW: Deployment = { chainId: 0, grid: at, slabs: at, machine: at, rng: at, vault: at, coinDesk: at, burner: at, locker: at, usdc: at, testAccount: '0x9e1Ff00000000000000000000000000000000001' };

const usdc = (n: number) => BigInt(Math.round(n * 1e6));
const clock = () => Math.floor(Date.now() / 1000);
const HOUR = 3600;
const PACK = usdc(75);
const fail = (text: string): never => { throw new Error(text); };

export function createDemo() {
  const start = clock();
  const seats: RawSeat[] = Array.from({ length: SEATS }, (_, i) => {
    const k = (i * 37) % 256;
    const seat = (holder: Address, price: number, weeks: number): RawSeat => ({
      holder, price: usdc(price), deposit: usdc(price * 0.05 * weeks), lastTaxTime: start - 5 * HOUR, lastPriceChangeTime: start - 5 * HOUR, forfeitedAt: 0, seatEverSold: true,
    });
    if (k < 3) return seat(ME, 25, 4);
    if (k < 70) return seat(OTHERS[k % 4], [20, 25, 30, 60][k % 4], 3);
    if (k < 73) return { ...seat(NOBODY, 40, 0), forfeitedAt: start - k * 5 };
    return { holder: NOBODY, price: usdc(20), deposit: 0n, lastTaxTime: 0, lastPriceChangeTime: 0, forfeitedAt: 0, seatEverSold: false };
  });
  let pot = usdc(168.4), wallet = usdc(1000), yieldMine = 2_400_000_000_000_000n, toBurn = usdc(51.85), burned = 0n, lastBurnAt = 0;
  let nextCard = 4n, request = 0n;
  let pending: State['pending'] = null;
  let bought: bigint[] = [];
  let cards = [[1n, 48, 0, 14], [2n, 110, 1, 7], [3n, 52, 0, 1]].map(([id, value, tier, age]) => ({ id: id as bigint, value: usdc(value as number), tier: tier as number, landed: start - (age as number) * HOUR }));

  const mine = () => BigInt(seats.filter((s) => s.holder === ME).length);
  const offer = (value: bigint) => (value * 85n) / 100n;
  const price = (c: (typeof cards)[number]) => {
    const held = BigInt(Math.min(clock() - c.landed, 12 * HOUR));
    const cut = (1500n * held) / BigInt(12 * HOUR) + (1500n * mine()) / 256n;
    return (c.value * (10_000n - (cut < 1500n ? cut : 1500n))) / 10_000n;
  };
  const pay = (n: bigint) => { if (n > wallet) fail('Your wallet does not hold enough USDC.'); wallet -= n; };
  const settle = (s: RawSeat) => {
    if (s.holder === NOBODY) return;
    const now = clock();
    const owed = (s.price * TAX_BPS * BigInt(now - s.lastTaxTime)) / (WEEK * 10_000n);
    const tax = owed < s.deposit ? owed : s.deposit;
    s.deposit -= tax; s.lastTaxTime = now; pot += (tax * 8n) / 10n;
    if (s.deposit === 0n) { s.holder = NOBODY; s.forfeitedAt = now; }
  };
  const own = (id: bigint) => { const s = seats[Number(id)]; settle(s); if (s.holder !== ME) fail('You no longer hold this seat.'); return s; };
  const cooled = (s: RawSeat) => { if (clock() < s.lastPriceChangeTime + 1200) fail('A seat can be repriced or left 20 minutes after its last price change.'); };

  const actions: Record<string, (...a: never[]) => unknown> = {
    addBatch: (_: bigint, list: { seatId: bigint; price: bigint; amount: bigint }[]) => {
      const total = list.reduce((sum, p) => sum + seat(p.seatId).ask + (p.amount - seat(p.seatId).ask), 0n);
      pay(total);
      for (const p of list) {
        const s = seats[Number(p.seatId)], { ask, state } = seat(p.seatId), now = clock();
        pot += (ask * (state === 'new' ? 98n : 8n)) / 100n;
        Object.assign(s, { holder: ME, price: p.price, deposit: p.amount - ask, lastTaxTime: now, lastPriceChangeTime: now, forfeitedAt: 0, seatEverSold: true });
      }
    },
    setPrice: (_: bigint, id: bigint, v: bigint) => { const s = own(id); cooled(s); s.price = v; s.lastPriceChangeTime = clock(); },
    addDeposit: (_: bigint, id: bigint, v: bigint) => { const s = own(id); pay(v); s.deposit += v; },
    withdrawDeposit: (_: bigint, id: bigint, v: bigint) => { const s = own(id); if (v > s.deposit) fail('The deposit is smaller than that.'); s.deposit -= v; wallet += v; settle(s); },
    abandonSeat: (_: bigint, id: bigint) => { const s = own(id); cooled(s); wallet += s.deposit; Object.assign(s, { holder: NOBODY, deposit: 0n, forfeitedAt: clock() }); },
    claimFees: () => { yieldMine = 0n; },
    pokeTax: (_: bigint, ids: bigint[]) => ids.forEach((id) => settle(seats[Number(id)])),
    pull: () => {
      if (pot < PACK) fail('There is not enough USDC for this yet.');
      pot -= PACK; pending = { id: ++request, round: BigInt(Math.floor((clock() - roundTime(1n)) / 3) + 11) };
    },
    fulfill: () => {
      let roll = Math.random() * 100, tier = 0;
      while (tier < 4 && (roll -= ODDS[tier]) >= 0) tier++;
      cards = [...cards, { id: nextCard++, value: usdc([50, 90, 150, 400, 1500][tier]), tier, landed: clock() }];
      pending = null;
    },
    buy: (id: bigint) => {
      const c = cards.find((k) => k.id === id) ?? fail('This card is gone.');
      if (!mine()) fail('Only seat holders can do this.');
      const p = price(c); pay(p); toBurn += p; cards = cards.filter((k) => k !== c); bought = [...bought, id];
    },
    safeTransferFrom: (_from: string, _to: string, id: bigint) => { bought = bought.filter((k) => k !== id); },
    sellback: ([id]: bigint[]) => { const c = cards.find((k) => k.id === id) ?? fail('This card is gone.'); toBurn += offer(c.value); cards = cards.filter((k) => k !== c); },
    buyAndBurn: () => {
      const spend = toBurn < usdc(100) ? toBurn : usdc(100), got = spend * 112_000n * 10n ** 12n;
      toBurn -= spend; burned += got; lastBurnAt = clock();
      return got;
    },
  };
  const seat = (id: bigint) => viewSeat(seats[Number(id)], Number(id), clock());

  return {
    async send(call: Call): Promise<unknown> {
      await new Promise((r) => setTimeout(r, 700));
      return (actions[call.functionName] as (...a: unknown[]) => unknown)(...(call.args ?? []));
    },
    read(you: Address | null): State {
      const now = clock();
      const view = seats.map((s, id) => viewSeat({ ...s, holder: s.holder === ME ? you ?? PREVIEW.testAccount! : s.holder }, id, now));
      return {
        now, seats: view, pot, inSeats: view.reduce((n, s) => n + (s.tax * 8n) / 10n, 0n), packPrice: PACK, percent: 85n, grace: 12 * HOUR, offerLength: 24 * HOUR, closed: false, stock: 24,
        cards: cards.map((c) => ({
          id: c.id, value: c.value, tier: c.tier, offer: offer(c.value), expiry: c.landed + 24 * HOUR, opensAt: c.landed + 12 * HOUR, uri: '', yourPrice: you && mine() ? price(c) : null, locked: true,
        })).sort((x, y) => y.expiry - x.expiry),
        pending, toBurn, burned, lastBurnAt, maxPerBurn: usdc(100), ethToBurn: 0n, maxEthPerBurn: 30_000_000_000_000_000n, coin: at, ethToSeats: 205_000_000_000_000_000n,
        you: you && { usdc: wallet, eth: 10n ** 17n, yieldEth: yieldMine, cards: bought.map((id) => ({ id, uri: '', locked: true })) },
      };
    },
  };
}
export type Demo = ReturnType<typeof createDemo>;
