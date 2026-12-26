# InkGacha

A Harberger-tax capsule machine on Ink (chain 57073), with the same mechanism as gacha.fund on Base. Site: https://inkgacha.fund

InkGacha is a separate project. It is not run by or connected to gacha.fund.

**Status: live on Ink. Seats and the coin are open; the card machine is closed because no cards are loaded. The contracts are tested but not audited.**

## How it works

1. There are 256 seats. A holder names a price, must sell to anyone who pays it, and pays 5% of it per week from a deposit.
2. 80% of that fee and 8% of seat resales (98% of first sales) fill the pot.
3. When the pot holds 75 USDC, anyone can call `pull()` and the pot buys one pack.
4. Seat holders can buy the card. The price drops up to 15%, by time (12 hours) and by seats held.
5. After 12 hours, and until 24 hours, anyone can sell the card back to the machine for 85%.
6. Card money buys the coin and burns it. The coin's creator fees go to seats in ETH.

A seat whose deposit runs out goes to a 30-minute falling-price auction.

## What is different from the original

| | gacha.fund | InkGacha |
|---|---|---|
| Buy and burn | owner only; the USDC goes to the owner's wallet | anyone; swap and burn in one transaction, 100 USDC and 5 minutes apart at most |
| Rescue functions | the owner has them | none |
| Randomness | Chainlink VRF | drand, signature checked onchain, ready about 30 s after a pull |
| Coin | Flaunch | Hookit |
| Card machine swap | owner | owner, after a 2-day delay |
| ETH of never-sold seats | goes to the vault | buys the coin and burns it |
| Cards | tokenized graded cards | `InkSlab` NFTs that you mint for cards you hold |

Pricing, purchases and sell-backs were compared with the original vault's bytecode over 1,000 random runs and matched. Not compared: the exact second an offer expires.
The seat contract is Takeover's `UnifiedGridManagerV22`, unchanged. The 20 USDC starting seat price is our choice. If all 256 seats sell at it, the pot gets about 5,018 USDC, enough for 66 packs, so stock enough cards.

## What the owner can do

- Pick the cards, their listed values and tiers. Nothing onchain proves the real cards exist.
- Withdraw cash and unsold cards from the machine, change pack settings, close it, or replace the randomness source.
- Pause seat sales and change fee splits, within the grid's limits.
- Replace the card machine after two days' notice.

Use a multisig for the owner before real money is involved. Paid random packs can count as gambling; check the rules where you operate.

## Try it locally

```
npm install --ignore-scripts
npm --prefix web install
npm run build
npm run local     # terminal 1: test chain with pretend USDC, coin and cards
npm run web       # terminal 2: http://localhost:5173, choose "Local test wallet"
npm test          # contract tests
npm run rehearse  # full run against live Ink state; sends nothing
```

The bundled Foundry is for Windows. Elsewhere, install Foundry and have `forge` on PATH.

Until `web/public/deployment.json` exists, the published site is a preview: `web/src/demo.ts` plays the same rules in the browser with pretend money and sends nothing.

## Go live

1. Copy `.env.example` to `.env`; add a key with a little ETH on Ink. Never commit `.env`.
2. `npm run deploy` shows the plan. `npm run deploy -- --yes` sends 17 transactions.
3. `npm run launch -- --yes` launches the coin on Hookit (0.0005 ETH plus gas).
4. Copy `cards/cards.example.json` to `cards/cards.json`, list real cards, then `npm run stock -- --yes`.
5. Send USDC to the machine address so it can pay sell-backs.
6. Commit `web/public/deployment.json` and push. GitHub Actions publishes the site to inkgacha.fund.
7. Optional: `npm run keeper` opens packs, collects fees and burns. Anyone can also do these from the site.

Each of the three scripts only shows its plan unless you add `--yes`.

## Sources

MIT-licensed code in `contracts/vendor`: Takeover grid and Slab Cash machine, with their libraries (OpenZeppelin and Solady, also MIT). Each file keeps its own licence line. Everything else is MIT, see `LICENSE`.
