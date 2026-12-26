import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Abi } from 'viem';
import { burnerAbi, gridAbi, rngAbi, slabsAbi, vaultAbi } from './abi';
import {
  type Call, type Card, type Deployment, type Found, type OwnCard, GRID, ODDS, type Seat, type Session, type State, TIERS, approve, chainOf, clientOf, connect,
  drandSignature, explain, loadDeployment, readState, roundTime, wallets, write,
} from './chain';
import { type Demo, PREVIEW, createDemo } from './demo';
import { coins, ether, short, span, units, usd } from './format';

type Run = (key: string, steps: (say: (s: string) => void) => Promise<void>) => Promise<boolean>;
type Ctx = { d: Deployment; s: State; you: Session | null; busy: string | null; step: string; preview: boolean; run: Run; send: (c: Call) => Promise<unknown>; allow: (to: `0x${string}`, n: bigint) => Promise<void>; ask: () => void };

const HOLDER_COLORS = ['#2f7de0', '#1fae7c', '#ff8a2b', '#8a5bff', '#ff6fa3', '#19b5c9'];
const holderColor = (a: string) => HOLDER_COLORS[Number((BigInt(a) * 2654435761n >> 24n) % BigInt(HOLDER_COLORS.length))];
const same = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

const KEY = 'inkgacha.wallet';
const remembered = () => { try { return localStorage.getItem(KEY); } catch { return null; } };
const remember = (name: string) => { try { if (name) localStorage.setItem(KEY, name); else localStorage.removeItem(KEY); } catch { /* private mode */ } };

export function App() {
  const [d, setD] = useState<Deployment | null | undefined>();
  const [s, setS] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [you, setYou] = useState<Session | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [step, setStep] = useState('');
  const [note, setNote] = useState<{ bad: boolean; text: string } | null>(null);
  const [page, setPage] = useState(location.hash);
  const [demo, setDemo] = useState<Demo | null>(null);
  const client = useMemo(() => (d ? clientOf(d) : null), [d]);

  const load = useCallback(() => {
    loadDeployment().then((found) => { if (!found) setDemo(createDemo()); setD(found ?? PREVIEW); setFailed(false); }, () => setFailed(true));
  }, []);
  useEffect(load, [load]);
  useEffect(() => {
    const f = () => { setPage(location.hash); if (location.hash === '#/rules' || location.hash === '#/') scrollTo({ top: 0, behavior: 'instant' }); };
    addEventListener('hashchange', f);
    return () => removeEventListener('hashchange', f);
  }, []);
  // Menu links point at sections that may not be on the page yet when the link is clicked.
  const ready = !!s;
  useEffect(() => {
    if (ready && /^#[a-z]+$/.test(page)) document.getElementById(page.slice(1))?.scrollIntoView();
  }, [page, ready]);
  const refresh = useCallback(async () => {
    if (!client || !d) return;
    if (demo) return setS(demo.read(you?.address ?? null));
    try { setS(await readState(client, d, you?.address ?? null)); setFailed(false); } catch (e) { console.error(e); setFailed(true); }
  }, [client, d, you, demo]);
  useEffect(() => {
    refresh();
    const t = setInterval(() => { if (!document.hidden) refresh(); }, 12_000);
    return () => clearInterval(t);
  }, [refresh]);
  useEffect(() => {
    if (!note || note.bad) return;
    const t = setTimeout(() => setNote(null), 7000);
    return () => clearTimeout(t);
  }, [note]);

  const run: Run = async (key, steps) => {
    setBusy(key); setNote(null); setStep('Checking');
    try {
      let last = '';
      await steps((x) => { last = x; setStep(x); });
      setNote({ bad: false, text: last || 'Done.' });
      return true;
    } catch (e) {
      setNote({ bad: true, text: explain(e) });
      return false;
    } finally { setBusy(null); await refresh(); }
  };
  const enter = useCallback(async (w: Found, quiet: boolean) => {
    const session = await connect(d!, w, quiet);
    session.provider?.on?.('accountsChanged', () => { connect(d!, w, true).then(setYou, () => setYou(null)); });
    setYou(session);
    remember(w.name);
  }, [d]);
  const pick = (w: Found) => { setChoosing(false); enter(w, false).catch((e) => setNote({ bad: true, text: explain(e) })); };
  // Come back to the wallet used last time. Wallets announce themselves shortly after the page loads.
  useEffect(() => {
    if (!d || demo) return;
    const t = setTimeout(() => { const w = wallets(d).find((x) => x.provider && x.name === remembered()); if (w) enter(w, true).catch(() => {}); }, 400);
    return () => clearTimeout(t);
  }, [d, demo, enter]);
  const ctx: Ctx | null = d && s && client ? {
    d, s, you, busy, step, run, ask: () => setChoosing(true),
    preview: !!demo,
    send: (c) => (demo ? demo.send(c) : write(client, d, you!, c)), allow: async (to, n) => { if (!demo) await approve(client, d, you!, to, n); },
  } : null;
  const rules = page === '#/rules';

  return (
    <>
      <Sky />
      <a className="skip" href="#main">Skip to content</a>
      {demo && <p className="testbar preview"><b>Preview.</b> InkGacha is not open yet, all of this is pretend. Any GACHA for sale is fake.</p>}
      {!demo && s?.closed && <p className="testbar preview"><b>No cards yet.</b> The machine stays closed until they are loaded. Seats already cost their weekly fee.</p>}
      {d?.chainId === 31337 && <p className="testbar">Local test chain. USDC, coin and cards here are pretend.</p>}
      {s && <Strip s={s} />}
      <header className="top">
        <a className="brand" href="#/"><img src="./icon.svg" alt="" width="40" height="40" />InkGacha</a>
        <nav aria-label="Main">
          <a href="#seats">Seats</a><a href="#cards">Cards</a><a href="#burn">Burn</a><a href="#/rules" aria-current={rules ? 'page' : undefined}>Rules</a>
          <a className="x" href="https://x.com/inkgachafund" target="_blank" rel="noreferrer" aria-label="InkGacha on X"><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path fill="currentColor" d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.65l-5.21-6.82-5.97 6.82H1.68l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z" /></svg></a>
        </nav>
        {you ? <button className="wallet" onClick={() => { setYou(null); remember(''); }} title="Disconnect">{short(you.address)}</button>
          : d && <button className="wallet" onClick={() => setChoosing(true)}>Connect wallet</button>}
      </header>
      <main id="main">
        {rules ? <Rules s={s} d={demo ? null : d ?? null} /> : !ctx ? <Loading failed={failed} retry={d ? refresh : load} /> : <Home {...ctx} failed={failed} />}
      </main>
      <footer>
        <a className="brand" href="#/"><img src="./icon.svg" alt="" width="34" height="34" />InkGacha</a>
        <p>InkGacha runs on Ink. Its contracts have not been audited. A seat can cost you its whole deposit, and a pack is a game of chance.</p>
        <p>News: <a href="https://x.com/inkgachafund" target="_blank" rel="noreferrer">@inkgachafund on X</a></p>
      </footer>
      <div className="notes" role="status" aria-live="polite">
        {note && <p className={note.bad ? 'note bad' : 'note'}>{note.text}<button onClick={() => setNote(null)} aria-label="Close message">Close</button></p>}
      </div>
      {choosing && d && <WalletDialog list={wallets(d)} pick={pick} close={() => setChoosing(false)} />}
    </>
  );
}

function WalletDialog({ list, pick, close }: { list: Found[]; pick: (w: Found) => void; close: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { ref.current?.showModal(); }, []);
  return (
    <dialog ref={ref} onClose={close} aria-labelledby="wd">
      <h2 id="wd">Choose a wallet</h2>
      {list.length ? list.map((w) => <button className="pick" key={w.name} onClick={() => pick(w)}>{w.icon && <img src={w.icon} alt="" width="24" height="24" />}{w.name}</button>)
        : <p>No wallet found in this browser. Install one that supports Ink, such as Kraken Wallet, Rabby or MetaMask, then reload the page.</p>}
      <button className="plain" onClick={() => ref.current?.close()}>Cancel</button>
    </dialog>
  );
}

function Loading({ failed, retry }: { failed: boolean; retry: () => void }) {
  return <section className="message">{failed ? <><h1>Ink is not answering.</h1><p>The site reads everything from the chain and could not reach it.</p><button className="button" onClick={retry}>Try again</button></> : <p>Reading the machine from Ink</p>}</section>;
}

/** A button that asks for a wallet first and shows its own progress. */
function Act({ x, k, onClick, disabled, children, className = 'button' }: { x: Ctx; k: string; onClick: () => void; disabled?: boolean; children: ReactNode; className?: string }) {
  const mine = x.busy === k;
  return <button className={className} disabled={!!x.busy || disabled} aria-busy={mine} onClick={() => (x.you ? onClick() : x.ask())}>{mine ? `${x.step}…` : children}</button>;
}

function Home(x: Ctx & { failed: boolean }) {
  const [picked, setPicked] = useState<number[]>([]);
  const toggle = (id: number) => setPicked((p) => (p.includes(id) ? p.filter((i) => i !== id) : p.length < 40 ? [...p, id] : p));
  return (
    <>
      {x.failed && <p className="stale">Ink stopped answering. These numbers may be old.</p>}
      <section className="hero">
        <div className="lead">
          <h1>256 capsules, one pot. <span>Anyone can turn the crank.</span></h1>
          <p>Every capsule in the window is a seat. Seats pay a small weekly fee into the pot. When the pot covers a pack, any wallet can turn the crank and a card drops out.</p>
          <Seats x={x} picked={picked} setPicked={setPicked} />
        </div>
        <Machine x={x} picked={picked} toggle={toggle} />
      </section>
      <Yours x={x} />
      <Tour />
      <Cards x={x} />
      <YourCards x={x} />
      <Burn x={x} />
    </>
  );
}

// ------------------------------------------------------------------- machine

function Machine({ x, picked, toggle }: { x: Ctx; picked: number[]; toggle: (id: number) => void }) {
  const { s } = x;
  const ready = s.pot >= s.packPrice;
  const out = !s.closed && s.stock === 0; // the contract would only send the money back to the pot
  const pct = Math.min(100, Number((s.pot * 1000n) / s.packPrice) / 10);
  const [clock, setClock] = useState(Date.now());
  useEffect(() => { if (!s.pending) return; const t = setInterval(() => setClock(Date.now()), 1000); return () => clearInterval(t); }, [s.pending]);
  const wait = s.pending ? Math.ceil(roundTime(s.pending.round) + 2 - clock / 1000) : 0;

  const pull = () => x.run('pull', async (say) => {
    say('Turning the crank');
    await x.send({ address: x.d.vault, abi: vaultAbi as Abi, functionName: 'pull' });
    say('The pack is bought. It can be opened in about 30 seconds.');
  });
  const open = () => x.run('open', async (say) => {
    say('Fetching the draw');
    const sig = x.preview ? '0x' : await drandSignature(s.pending!.round);
    if (!sig) throw new Error('The random draw is not published yet. Try again in a few seconds.');
    say('Opening the capsule');
    await x.send({ address: x.d.rng, abi: rngAbi as Abi, functionName: 'fulfill', args: [s.pending!.id, sig] });
    say('Opened. Look in the tray.');
  }).then((ok) => { if (ok) document.getElementById('cards')?.scrollIntoView(); });
  const collect = () => x.run('collect', async (say) => {
    const ids = s.seats.filter((t) => t.state === 'held').sort((a, b) => Number(b.tax - a.tax)).slice(0, 80).map((t) => BigInt(t.id));
    say('Collecting fees');
    await x.send({ address: x.d.grid, abi: gridAbi as Abi, functionName: 'pokeTax', args: [GRID, ids] });
    say('Seat fees are in the pot.');
  });

  return (
    <div className={x.busy === 'pull' || x.busy === 'open' ? 'machine running' : 'machine'} id="seats">
      <p className="sign" aria-hidden="true">InkGacha</p>
      <div className="frame"><Bulbs /><Window x={x} picked={picked} toggle={toggle} /></div>
      <ul className="key">
        <li><i className="cap" style={{ '--c': '#fff' } as never} />never sold</li>
        <li><i className="cap" style={{ '--c': HOLDER_COLORS[0] } as never} />held, coloured by holder</li>
        <li><i className="cap" style={{ '--c': '#f4c22b' } as never} />yours</li>
        <li><i className="cap falling" />price falling</li>
      </ul>
      <div className="panel">
        <div className={x.busy === 'pull' ? 'dial turning' : ready && !s.pending && !s.closed && !out ? 'dial ready' : 'dial'} aria-hidden="true"><i /></div>
        <div className="pot">
          <p className="amount"><b>{usd(s.pot)}</b> {s.pot >= s.packPrice * 2n ? `is enough for ${s.pot / s.packPrice} packs` : `of ${usd(s.packPrice)} for a pack`}</p>
          <div className="gauge" role="meter" aria-label="Pot" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pct)}><i style={{ width: `${pct}%` }} /></div>
          {!s.closed && <p className="small">{out ? 'Every card is out. The pot waits for the next ones.' : `${s.stock} ${s.stock === 1 ? 'card' : 'cards'} in the machine.`}</p>}
          {s.inSeats >= 100_000n && <p className="small">{usd(s.inSeats)} more in fees not collected yet. <Act x={x} k="collect" className="link" onClick={collect}>Collect it</Act></p>}
        </div>
        {s.pending ? <Act x={x} k="open" className="button big" disabled={wait > 0} onClick={open}>{wait > 0 ? `Capsule rolling, ${wait} s` : 'Open the capsule'}</Act>
          : <Act x={x} k="pull" className="button big" disabled={!ready || s.closed || out} onClick={pull}>{s.closed ? 'Machine closed' : out ? 'Out of cards' : ready ? 'Turn the crank' : `${usd(s.packPrice - s.pot)} to go`}</Act>}
      </div>
    </div>
  );
}

const seatWords = (t: Seat, mine: boolean) => t.state === 'new' ? `never sold, ${usd(t.ask)}` : t.state === 'held' ? `${mine ? 'yours' : `held by ${short(t.holder!)}`}, ${usd(t.ask)}` : t.state === 'auction' ? `left behind, ${usd(t.ask)} and falling` : 'left behind, free';

/** The 256 seats: real buttons on top, 3D capsules drawn under them. Without WebGL the buttons draw themselves. */
function Window({ x, picked, toggle }: { x: Ctx; picked: number[]; toggle: (id: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [view, setView] = useState<ReturnType<typeof import('./scene').mountSeats> | null>(null);
  const seats = x.s.seats, me = x.you?.address, shaking = x.busy === 'pull';
  useEffect(() => {
    let on = true, made: typeof view = null;
    import('./scene').then((m) => { if (on && canvas.current) setView((made = m.mountSeats(canvas.current))); }).catch(() => {});
    return () => { on = false; made?.stop(); };
  }, []);
  useEffect(() => { view?.show(seats.map((t) => ({ color: colorOf(t, me), on: picked.includes(t.id), falling: t.state === 'auction' || t.state === 'free' }))); }, [view, seats, picked, me]);
  useEffect(() => { view?.shake(shaking); }, [view, shaking]);
  return (
    <div className={view ? 'window live' : 'window'} role="group" aria-label="256 seats. Choose the ones you want." onPointerLeave={() => view?.hover(-1)}>
      <canvas ref={canvas} aria-hidden="true" />
      {seats.map((t) => <Capsule key={t.id} t={t} on={picked.includes(t.id)} me={me} click={() => toggle(t.id)} hover={() => view?.hover(t.id)} />)}
    </div>
  );
}

const colorOf = (t: Seat, me?: string) => same(t.holder, me) ? '#f4c22b' : t.holder ? holderColor(t.holder) : '#ffffff';

function Capsule({ t, on, me, click, hover }: { t: Seat; on: boolean; me?: string; click: () => void; hover: () => void }) {
  const label = `Seat ${t.id + 1}, ${seatWords(t, same(t.holder, me))}`;
  return <button type="button" className={`cap${t.state === 'auction' || t.state === 'free' ? ' falling' : ''}${on ? ' on' : ''}`} style={{ '--c': colorOf(t, me), '--r': `${(t.id * 47) % 90 - 45}deg` } as never} aria-pressed={on} aria-label={label} title={label} onClick={click} onPointerEnter={hover} />;
}

function Bulbs() {
  return <div className="bulbs" aria-hidden="true">{['t', 'r', 'b', 'l'].map((side) => <span key={side} className={side}>{Array.from({ length: 13 }, (_, i) => <i key={i} style={{ animationDelay: `${(i % 4) * -0.25}s` }} />)}</span>)}</div>;
}

/** Capsules drifting behind the whole page. */
function Sky() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let on = true, stop = () => {};
    import('./scene').then((m) => { if (on && ref.current) stop = m.mountSky(ref.current); }).catch(() => {});
    return () => { on = false; stop(); };
  }, []);
  return <canvas className="sky" ref={ref} aria-hidden="true" />;
}

/** The numbers of this moment, read from the chain. */
function Strip({ s }: { s: State }) {
  const taken = s.seats.filter((t) => t.holder).length;
  return (
    <dl className="strip">
      <div><dt>Pot</dt><dd>{usd(s.pot)}</dd></div><div><dt>Seats taken</dt><dd>{taken} of 256</dd></div>
      <div><dt>Cheapest seat</dt><dd>{usd(s.seats.reduce((a, t) => (t.ask < a ? t.ask : a), s.seats[0].ask))}</dd></div><div><dt>Waiting to burn</dt><dd>{s.toBurn || s.ethToBurn < DUST ? usd(s.toBurn) : ether(s.ethToBurn)}</dd></div>
    </dl>
  );
}

const STEPS = [
  ['seat', 'Take a seat', 'You name its price. Anyone who pays that price can take it from you.'],
  ['pot', 'Fill the pot', 'Each seat pays 5% of its price a week. Most of it lands in the pot.'],
  ['crank', 'Turn the crank', 'Once the pot covers a pack, any wallet can buy one with it.'],
  ['card', 'Get the card', 'A public random draw picks it. Seat holders buy it first, up to 15% off.'],
  ['burn', 'Burn the coin', 'Card money buys GACHA and sends it where nobody can use it.'],
];

function Tour() {
  return (
    <section className="tour" id="tour">
      <div className="head"><h2>See one full turn. <span>It takes 46 seconds.</span></h2><p>Seat, pot, crank, card, burn. The prices in the film are examples.</p></div>
      <video controls preload="none" playsInline poster="./film/poster.webp" width="1280" height="720" aria-label="Intro film: how a turn of the machine works. Music and on-screen text, no speech."><source src="./film/intro.mp4" type="video/mp4" /></video>
      <ol className="steps">{STEPS.map(([k, title, text]) => <li key={k}><img src={`./film/${k}.webp`} alt="" width="480" height="480" loading="lazy" /><h3>{title}</h3><p>{text}</p></li>)}</ol>
      <a className="button" href="#/rules">Read the full rules</a>
    </section>
  );
}

// --------------------------------------------------------------------- seats

function Seats({ x, picked, setPicked }: { x: Ctx; picked: number[]; setPicked: (p: number[]) => void }) {
  const { s, you } = x;
  const [price, setPrice] = useState('20');
  const [weeks, setWeeks] = useState(4);
  const chosen = picked.map((i) => s.seats[i]).filter((t) => !same(t.holder, you?.address));
  const ask = units(price);
  const weekly = (ask * 5n) / 100n;
  const cost = chosen.reduce((a, t) => a + t.ask, 0n);
  const deposit = weekly * BigInt(weeks);
  const total = cost + deposit * BigInt(chosen.length);
  const cheapest = (n: number) => setPicked(s.seats.filter((t) => !same(t.holder, you?.address)).sort((a, b) => (a.ask < b.ask ? -1 : a.ask > b.ask ? 1 : +(a.state === 'held') - +(b.state === 'held') || a.id - b.id)).slice(0, n).map((t) => t.id));
  const buy = () => x.run('buy', async (say) => {
    say('Allowing USDC');
    await x.allow(x.d.grid, total);
    say('Taking your seats');
    await x.send({
      address: x.d.grid, abi: gridAbi as Abi, functionName: 'addBatch',
      args: [GRID, chosen.map((t) => ({ seatId: BigInt(t.id), price: ask, maxPrice: t.ask, amount: t.ask + deposit }))],
    });
    say(chosen.length === 1 ? 'The seat is yours.' : `${chosen.length} seats are yours.`);
  }).then((ok) => { if (ok) setPicked([]); });
  const short_ = you && s.you && s.you.usdc < total;

  return (
    <form className="ticket" onSubmit={(e) => { e.preventDefault(); if (you) buy(); else x.ask(); }}>
      <div className="row"><span>Take the cheapest</span>{[1, 5, 10, 25].map((n) => <button type="button" className="chip" key={n} onClick={() => cheapest(n)}>{n}</button>)}{picked.length > 0 && <button type="button" className="link" onClick={() => setPicked([])}>Clear</button>}</div>
      <p className="chosen">{chosen.length === 0 ? 'Or tap capsules in the window.' : chosen.length === 1 ? `Seat ${chosen[0].id + 1}: ${seatWords(chosen[0], false)}` : `${chosen.length} seats, ${usd(cost)} together`}</p>
      <div className="fields">
        <label>Your price per seat<span className="money"><input inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} aria-describedby="ph" />USDC</span></label>
        <label>Pay the fee ahead<select value={weeks} onChange={(e) => setWeeks(+e.target.value)}>{[1, 2, 4, 8, 12, 26].map((w) => <option key={w} value={w}>{w === 1 ? '1 week' : `${w} weeks`}</option>)}</select></label>
      </div>
      <p className="small" id="ph">Anyone can take the seat from you at this price. The fee is 5% of it a week: {usd(weekly)} per seat.</p>
      {you && s.you && <p className="small">You have {usd(s.you.usdc)} USDC{s.you.eth === 0n ? ' and no ETH. Every step needs a little ETH on Ink for gas.' : ' on Ink.'}</p>}
      <button className="button big" disabled={!!x.busy || !chosen.length || ask === 0n || deposit === 0n || !!short_} aria-busy={x.busy === 'buy'}>
        {x.busy === 'buy' ? `${x.step}…` : !chosen.length ? 'Pick a seat' : !you ? `Connect to pay ${usd(total)}` : short_ ? `You need ${usd(total)}, you have ${usd(s.you!.usdc)}` : `Pay ${usd(total)}`}
      </button>
    </form>
  );
}

function Yours({ x }: { x: Ctx }) {
  const { s, you } = x;
  const mine = s.seats.filter((t) => same(t.holder, you?.address));
  const [open, setOpen] = useState<number | null>(null);
  if (!you || (!mine.length && !s.you?.yieldEth)) return null;
  const claim = () => x.run('claim', async (say) => {
    say('Claiming');
    await x.send({ address: x.d.grid, abi: gridAbi as Abi, functionName: 'claimFees', args: [[GRID]] });
    say('The ETH is in your wallet.');
  });
  return (
    <section className="yours">
      <h2>Your seats</h2>
      <div className="yield"><p>You hold {mine.length} of 256. Swap fees waiting for you: <b>{ether(s.you?.yieldEth ?? 0n)}</b></p><Act x={x} k="claim" disabled={!s.you?.yieldEth} onClick={claim}>Claim ETH</Act></div>
      <ul className="list">
        {mine.map((t) => (
          <li key={t.id}>
            <button className="line" aria-expanded={open === t.id} onClick={() => setOpen(open === t.id ? null : t.id)}>
              <b>Seat {t.id + 1}</b><span>priced {usd(t.price)}</span><span className={t.runway < 2 * 86400 ? 'low' : ''}>paid for {span(t.runway)}</span><span className="more">{open === t.id ? 'Close' : 'Change'}</span>
            </button>
            {open === t.id && <Manage x={x} t={t} />}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Manage({ x, t }: { x: Ctx; t: Seat }) {
  const [price, setPrice] = useState('');
  const [add, setAdd] = useState('');
  const [out, setOut] = useState('');
  const cool = t.cooldownEnds - x.s.now;
  const go = (k: string, functionName: string, args: unknown[], doing: string, done: string, pay = 0n) => x.run(k, async (say) => {
    if (pay) { say('Allowing USDC'); await x.allow(x.d.grid, pay); }
    say(doing);
    await x.send({ address: x.d.grid, abi: gridAbi as Abi, functionName, args: [GRID, BigInt(t.id), ...args] });
    say(done);
  });
  const field = (label: string, v: string, set: (s: string) => void, k: string, verb: string, f: () => void, off = false) => (
    <label>{label}<span className="money"><input inputMode="decimal" value={v} onChange={(e) => set(e.target.value)} />USDC</span><Act x={x} k={k} className="chip" disabled={units(v) === 0n || off} onClick={f}>{verb}</Act></label>
  );
  return (
    <div className="manage">
      {field('New price', price, setPrice, 'price', 'Set price', () => go('price', 'setPrice', [units(price)], 'Setting the price', 'Price changed.'), cool > 0)}
      {field('Add to the deposit', add, setAdd, 'add', 'Add', () => go('add', 'addDeposit', [units(add)], 'Adding', 'Deposit added.', units(add)))}
      {field(`Take out (${usd(t.deposit)} in it)`, out, setOut, 'out', 'Take out', () => go('out', 'withdrawDeposit', [units(out)], 'Taking out', 'Back in your wallet.'), units(out) > t.deposit)}
      <p className="small">{cool > 0 ? `You can change the price or leave in ${span(cool)}. ` : ''}If you leave, you get the deposit back now, and the seat price falls to zero over 30 minutes. Whoever takes it pays you 90% of the price at that moment.</p>
      <Act x={x} k="leave" className="chip" disabled={cool > 0} onClick={() => go('leave', 'abandonSeat', [], 'Leaving', 'You left the seat. The deposit is back in your wallet.')}>Leave this seat</Act>
    </div>
  );
}

// --------------------------------------------------------------------- cards

function Cards({ x }: { x: Ctx }) {
  const { s } = x;
  return (
    <section className="cards" id="cards">
      <div className="head"><h2>In the tray</h2><p>Only seat holders can buy these. The price starts near full value and drops for {span(s.grace)}; more seats start you lower. After that, anyone can sell the card back to the machine.</p></div>
      {s.cards.length ? <div className="tray">{s.cards.map((c) => <CardView key={String(c.id)} x={x} c={c} />)}</div>
        : <p className="empty"><i aria-hidden="true" />{s.closed ? 'No cards are loaded yet, so the crank does not turn. Seat money waits in the pot.' : 'The tray is empty. The next card lands here when someone turns the crank.'}</p>}
    </section>
  );
}

/** Name and picture of the NFT behind a card: our own copy (npm run pictures), else its metadata. */
function useMeta(id: bigint, uri: string) {
  const [meta, setMeta] = useState<{ name?: string; image?: string }>({});
  useEffect(() => {
    let on = true;
    const web = (u: string) => u.replace(/^ipfs:\/\//, 'https://gateway.pinata.cloud/ipfs/');
    const json = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(u); return r.json(); };
    (async () => {
      try {
        const m = await json(`cards/${id}.json`);
        return { name: String(m.name), image: `cards/${m.image}` };
      } catch {
        if (!uri) return {};
        const m = await json(web(uri));
        return { name: typeof m.name === 'string' ? m.name : undefined, image: typeof m.image === 'string' && /^(https:|ipfs:|data:image\/)/.test(m.image) ? web(m.image) : undefined };
      }
    })().then((m) => { if (on) setMeta(m); }, () => {});
    return () => { on = false; };
  }, [id, uri]);
  return meta;
}

/** Cards in the visitor's wallet. Sending one to the locker returns the NFT behind it. */
function YourCards({ x }: { x: Ctx }) {
  const cards = x.s.you?.cards ?? [];
  if (!x.you || !cards.length) return null;
  return (
    <section className="cards mine" id="mine">
      <div className="head"><h2>Your cards</h2><p>Claiming takes the NFT out of the locker and puts it in your wallet. The card stays behind in its place.</p></div>
      <div className="tray">{cards.map((c) => <OwnCardView key={String(c.id)} x={x} c={c} />)}</div>
    </section>
  );
}

function OwnCardView({ x, c }: { x: Ctx; c: OwnCard }) {
  const meta = useMeta(c.id, c.uri);
  const name = meta.name ?? `Card ${c.id}`;
  const claim = () => x.run(`claim${c.id}`, async (say) => {
    say('Claiming the NFT');
    await x.send({ address: x.d.slabs, abi: slabsAbi as Abi, functionName: 'safeTransferFrom', args: [x.you!.address, x.d.locker, c.id] });
    say(`${name} is in your wallet.`);
  });
  return (
    <article className="card">
      {meta.image ? <img className="art" src={meta.image} alt={name} loading="lazy" /> : <Blot id={c.id} tier={0} />}
      <h3>{name}</h3>
      {c.locked ? <Act x={x} k={`claim${c.id}`} onClick={claim}>Claim the NFT</Act> : <p className="gate">No NFT is locked behind this card</p>}
    </article>
  );
}

function CardView({ x, c }: { x: Ctx; c: Card }) {
  const { s } = x;
  const meta = useMeta(c.id, c.uri);
  const left = c.opensAt - s.now;
  const sellable = left <= 0 && s.now < c.expiry;
  const key = `card${c.id}`;
  const buy = () => x.run(key, async (say) => {
    say('Allowing USDC');
    await x.allow(x.d.vault, c.yourPrice!);
    say('Buying the card');
    await x.send({ address: x.d.vault, abi: vaultAbi as Abi, functionName: 'buy', args: [c.id] });
    say(c.locked ? 'The card is yours. Claim its NFT under Your cards.' : 'The card is yours. The money will buy the coin and burn it.');
  });
  const back = () => x.run(`back${c.id}`, async (say) => {
    say('Selling back');
    await x.send({ address: x.d.vault, abi: vaultAbi as Abi, functionName: 'sellback', args: [[c.id]] });
    say('Sold back to the machine. The money will buy the coin and burn it.');
  });
  const done = Math.min(100, Math.max(0, 100 - (left / s.grace) * 100));
  return (
    <article className={`card t${c.tier}`}>
      {meta.image ? <img className="art" src={meta.image} alt={meta.name ?? `Card ${c.id}`} loading="lazy" /> : <Blot id={c.id} tier={c.tier} />}
      <h3>{meta.name ?? `Card ${c.id}`}</h3>
      <p className="small">{TIERS[c.tier]}, listed at {usd(c.value)}{c.locked && '. NFT locked'}</p>
      <div className="gauge" aria-hidden="true"><i style={{ width: `${done}%` }} /></div>
      <p className="small">{left > 0 ? `Lowest price ${usd(c.offer)} in ${span(left)}` : sellable ? `At its lowest price. The machine's offer ends in ${span(c.expiry - s.now)}` : `At its lowest price, ${usd(c.offer)}`}</p>
      {c.yourPrice !== null ? <Act x={x} k={key} disabled={(s.you?.usdc ?? 0n) < c.yourPrice} onClick={buy}>Buy for {usd(c.yourPrice)}</Act> : <p className="gate">{x.you ? 'Take a seat to buy it' : 'Connect to see your price'}</p>}
      {sellable && <Act x={x} k={`back${c.id}`} className="link" onClick={back}>Sell back for {usd(c.offer)}</Act>}
    </article>
  );
}

/** Stand-in picture for cards without one: a mirrored ink blot, always the same for the same card. */
function Blot({ id, tier }: { id: bigint; tier: number }) {
  const dots = useMemo(() => {
    let h = Number((id * 2654435761n) % 4294967291n) || 1;
    const r = () => { h ^= h << 13; h ^= h >>> 17; h ^= h << 5; return (h >>> 0) / 4294967296; };
    return Array.from({ length: 17 }, (_, i) => ({ x: r() * (i < 4 ? 14 : 38), y: 28 + r() * 84, s: i < 4 ? 9 + r() * 10 : 1.5 + r() * 7 }));
  }, [id]);
  return (
    <svg className="art" viewBox="0 0 100 140" role="img" aria-label="Ink blot, no picture yet">
      <defs><filter id={`g${id}`} x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="3.2" /><feColorMatrix values="1 0 0 0 0 0 1 0 0 0 0 0 1 0 0 0 0 0 24 -10" /></filter></defs>
      <rect width="100" height="140" className={`paper p${tier}`} />
      <g filter={`url(#g${id})`} fill="#17171c">{dots.flatMap((p, i) => [<circle key={i} cx={50 - p.x} cy={p.y} r={p.s} />, <circle key={`m${i}`} cx={50 + p.x} cy={p.y} r={p.s} />])}</g>
    </svg>
  );
}

// ---------------------------------------------------------------------- burn

/** Coins sinking into ink. Plays only on screen, and never with reduced motion. */
function InkPool() {
  const ref = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const v = ref.current!;
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const eye = new IntersectionObserver(([e]) => { if (e.isIntersecting) v.play().catch(() => {}); else v.pause(); });
    eye.observe(v);
    return () => eye.disconnect();
  }, []);
  return <video ref={ref} className="pool" src="./film/ink.mp4" poster="./film/ink.webp" muted loop playsInline preload="none" aria-hidden="true" tabIndex={-1} />;
}

/** Less than this is not worth anyone's gas. */
const DUST = 100_000_000_000_000n;

function Burn({ x }: { x: Ctx }) {
  const { s } = x;
  const cool = s.lastBurnAt + 300 - s.now;
  // The contract spends card money first, and swap fees only when there is no card money.
  const min = (a: bigint, b: bigint) => (a < b ? a : b);
  const next = s.toBurn ? usd(min(s.toBurn, s.maxPerBurn)) : ether(min(s.ethToBurn, s.maxEthPerBurn));
  const empty = s.toBurn === 0n && s.ethToBurn < DUST;
  const burn = () => x.run('burn', async (say) => {
    say('Checking the price');
    const call = (min: bigint) => ({ address: x.d.burner, abi: burnerAbi as Abi, functionName: 'buyAndBurn', args: [min] });
    const { result } = x.preview ? { result: 0n } : await clientOf(x.d).simulateContract({ ...call(0n), account: x.you!.address } as never);
    say('Buying and burning');
    const got = (await x.send(call(((result as unknown as bigint) * 97n) / 100n))) as bigint;
    say(`Burned about ${coins(got)} GACHA.`);
  });
  return (
    <section className="burn" id="burn">
      <InkPool />
      <div>
        <h2>Card money buys the coin. <span>Then the coin is gone.</span></h2>
        <p>Every USDC from a sold card can do only one thing: buy GACHA on Hookit and send it to an address nobody can use. The swap fees of unsold seats do the same. Anyone can set it off every five minutes, up to {usd(s.maxPerBurn)} or {ether(s.maxEthPerBurn)} at a time.</p>
        <Act x={x} k="burn" disabled={!s.coin || empty || cool > 0} onClick={burn}>{!s.coin ? 'The coin has not launched yet' : empty ? 'Nothing to burn yet' : cool > 0 ? `Next burn in ${span(cool)}` : `Burn ${next} worth`}</Act>
      </div>
      <dl>
        <div><dt>GACHA burned so far</dt><dd>{coins(s.burned)}</dd></div>
        <div><dt>Card money waiting</dt><dd>{usd(s.toBurn)}</dd></div>
        <div><dt>Swap fees waiting to burn</dt><dd>{ether(s.ethToBurn)}</dd></div>
        <div><dt>Swap fees earned by all seats</dt><dd>{ether(s.ethToSeats)}</dd></div>
      </dl>
      {s.coin && x.d.chainId === 57073 && <p className="small coin">Coin address {s.coin}. <a href={`https://www.hookit.fun/token/${s.coin}`} rel="noreferrer">Open it on Hookit</a></p>}
    </section>
  );
}

// --------------------------------------------------------------------- rules

function Rules({ s, d }: { s: State | null; d: Deployment | null }) {
  const pack = s ? usd(s.packPrice) : '$15.00';
  return (
    <article className="rules">
      <h1>The rules, <span>as the contracts enforce them.</span></h1>
      <h2>Seats</h2>
      <p>There are 256 seats. Whoever holds one names its price, and has to sell it to anyone who pays that price. Holding it costs 5% of the price per week, taken from a deposit you pay in advance. A high price protects the seat and costs more; a low price is cheap and easy to take.</p>
      <p>When a seat is taken from you, you get 90% of the price plus the rest of your deposit. The pot gets 8% and the treasury 2%. The first sale of a seat sends 98% to the pot.</p>
      <p>If the deposit runs out, the seat is lost. Its price then falls to zero over 30 minutes, and whoever takes it pays you 85% of the price at that moment. Leaving on purpose pays 90%. You can change a price or leave 20 minutes after the last change.</p>
      <h2>The pot</h2>
      <p>Of the weekly seat fee, 80% goes to the pot and 20% to the treasury. When the pot holds {pack}, any wallet can turn the crank and buy one pack with it. You pay only gas and get no claim on the card.</p>
      <h2>The draw</h2>
      <p>Which card comes out depends on a random number that drand, a public randomness network, publishes about 30 seconds after the crank turns. The contract checks drand's signature itself, so nobody who opens the capsule can change the outcome. If a tier is empty, the pack price goes back to the pot. The first cards, loaded on 26 December 2026, were all Common.</p>
      <table><caption>Pack odds</caption><thead><tr><th>Tier</th><th>Chance</th></tr></thead><tbody>{TIERS.map((t, i) => <tr key={t}><td>{t}</td><td>{ODDS[i]}%</td></tr>)}</tbody></table>
      <h2>Cards</h2>
      {d && !d.locker && <p><b>Not live yet:</b> the NFT locker described here is built and tested, but it is not on Ink yet, and no cards are loaded.</p>}
      <p>Each card stands for one NFT on Ink, from a collection InkGacha neither made nor speaks for. The NFT is locked in a contract that gives it only to whoever hands in the card. Claim it here with one transaction. NFT prices move, and the listed value is set by InkGacha, so compare it with the market before you buy.</p>
      <p>Only seat holders can buy a card, and its price falls for 12 hours. The discount has two parts, added together and capped at 15%:</p>
      <ul><li>time: 0% when the card lands, 15% after 12 hours</li><li>seats: 15% times your share of the 256 seats, right away</li></ul>
      <table><caption>Price of a $100 card</caption><thead><tr><th>Seats held</th><th>On arrival</th><th>After 3 h</th><th>After 6 h</th><th>After 12 h</th></tr></thead>
        <tbody>{[1, 32, 128, 256].map((n) => <tr key={n}><td>{n}</td>{[0, 3, 6, 12].map((h) => <td key={h}>${(100 - Math.min(1500, Math.floor(1500 * h / 12) + Math.floor(1500 * n / 256)) / 100).toFixed(2)}</td>)}</tr>)}</tbody></table>
      <p>From 12 to 24 hours, anyone can also sell an unsold card back to the machine for 85% of its listed value. After that the machine's offer is over, and seat holders can still buy the card at that lowest price.</p>
      <h2>Where the money goes</h2>
      <table><thead><tr><th>Money</th><th>Goes to</th></tr></thead><tbody>
        <tr><td>Weekly seat fees</td><td>80% pot, 20% treasury</td></tr>
        <tr><td>Card sales and sell-backs</td><td>100% buys GACHA and burns it</td></tr>
        <tr><td>Creator fees from GACHA swaps</td><td>100% to seats in ETH, split evenly by 256</td></tr>
        <tr><td>Swap fees of never-sold seats</td><td>Buys GACHA and burns it</td></tr>
      </tbody></table>
      <h2>What you have to trust</h2>
      <ul>
        <li>The owner decides which cards go in and what value they are listed at. The machine itself does not check that an NFT is locked behind a card. This site shows "NFT locked" only when the locker contract confirms it.</li>
        <li>The owner can close the card machine, change pack prices and take unsold cards and cash out of it. If its cash runs out, cards cannot be sold back.</li>
        <li>The owner can pause seat sales and change the split of fees and sales, within limits in the grid contract.</li>
        <li>The owner can replace the card machine, with two days' notice onchain.</li>
        <li>The contracts give the owner no way to withdraw the pot, card money, seat deposits or seats' ETH. But the pot buys whatever packs the owner's machine sells, so bad packs would waste it.</li>
        <li>Nobody has audited the contracts.</li>
      </ul>
      {d && <><h2>Contracts</h2><dl className="addr">{(['grid', 'vault', 'machine', 'slabs', 'rng', 'burner', 'coinDesk', 'locker'] as const).filter((k) => d[k]).map((k) => <div key={k}><dt>{{ grid: 'Seats', vault: 'Vault', machine: 'Card machine', slabs: 'Cards', rng: 'Draw', burner: 'Burner', coinDesk: 'Swap fees', locker: 'NFT locker' }[k]}</dt><dd>{d.chainId === 57073 ? <a href={`https://explorer.inkonchain.com/address/${d[k]}`} rel="noreferrer">{d[k]}</a> : d[k]}</dd></div>)}</dl><p className="small">On {chainOf(d).name}.</p></>}
    </article>
  );
}
