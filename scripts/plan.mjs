// The deployment as an ordered list of transactions. `deploy`, `local` and `rehearse` all run this
// same list, so what was rehearsed is what gets deployed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodeDeployData, encodeFunctionData, getContractAddress, parseUnits } from 'viem';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const INK = {
  chainId: 57073,
  rpc: 'https://rpc-gel.inkonchain.com',
  explorer: 'https://explorer.inkonchain.com',
  usdc: '0x2D270e6886d130D724215A266106e6832161EAEd',
  weth: '0x4200000000000000000000000000000000000006',
  hookitFactory: '0x8098eD381d8145682618Eb2de779dB0d06d4050a',
  hookitEscrow: '0xC099bD7D9Cb55A41A04bfD232394895694318fc0',
  hookitRouter: '0x163e77A0Ac77dC88c918527038feac6E8AEB80E8',
  usdcBridgeId: 3n, // USDC/WETH in Hookit's RouteConfigV3; `rehearse` proves it still is
};

/** The settings gacha.fund runs with, read from Base on 2026-12-26. Change them here before deploying. */
export const SETTINGS = {
  seats: 256,
  seatStartPrice: '20', // USDC, first sale of every seat (chosen by the owner; not copied)
  taxBpsPerWeek: 500,
  auctionSeconds: 1800,
  protocolSaleBps: 200n,
  creatorSaleBps: 800n,
  protocolTaxBps: 2000n,
  forfeitPenaltyBps: 500n,
  packPrice: '75',
  buybackPercent: 85n,
  offerSeconds: 86400n,
  maxPulls: 10n,
  odds: [8000, 1300, 500, 180, 20],
  maxUsdcPerBurn: '100', // our own limit, see contracts/Burner.sol
  maxEthPerBurn: '0.03',
};

export function artifact(name) {
  const source = name.source ?? name;
  const file = path.join(root, "out", `${source}.sol`, `${name.contract ?? name}.json`);
  if (!fs.existsSync(file)) throw new Error('Compile first: npm run build');
  const a = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { abi: a.abi, bytecode: a.bytecode.object };
}

export function buildPlan({ owner, nonce, treasury = owner, chain, rngArtifact = 'DrandRNG', settings = SETTINGS, reuse = {} }) {
  const steps = [];
  const address = {};
  let n = BigInt(nonce);
  const create = (key, name, args = [], libs = {}) => {
    if (reuse[key]) return void (address[key] = reuse[key]);
    const a = artifact(name);
    let bytecode = a.bytecode;
    for (const lib of Object.values(libs)) bytecode = bytecode.replace(/__\$[0-9a-f]{34}\$__/g, lib.slice(2).toLowerCase());
    address[key] = getContractAddress({ from: owner, nonce: n++ });
    steps.push({ label: `create ${key}`, data: encodeDeployData({ abi: a.abi, bytecode, args }), creates: address[key] });
  };
  const call = (key, name, functionName, args) => {
    if (reuse[key]) return;
    n++;
    steps.push({
      label: `${key}.${functionName}`,
      to: address[key],
      data: encodeFunctionData({ abi: artifact(name).abi, functionName, args }),
    });
  };
  const s = settings;
  const GRID = 'UnifiedGridManagerV22';
  const gridId = 0n;

  create('gridLibrary', 'UGMV22Linked');
  create('grid', GRID,
    [owner, chain.weth, chain.weth, s.protocolSaleBps, s.creatorSaleBps, s.protocolTaxBps, BigInt(s.taxBpsPerWeek), s.forfeitPenaltyBps],
    { UGMV22Linked: address.gridLibrary });
  call('grid', GRID, 'setAllowedTaxToken', [chain.usdc, true]);
  call('grid', GRID, 'setProtocolFeeReceiver', [treasury]);
  call('grid', GRID, 'createGrid', [{
    taxRateBps: s.taxBpsPerWeek, totalSeats: s.seats, forfeitureDuration: s.auctionSeconds,
    taxToken: chain.usdc, yieldToken: '0x0000000000000000000000000000000000000000',
    initialPrices: Array(s.seats).fill(parseUnits(s.seatStartPrice, 6)),
  }]);
  call('grid', GRID, 'pauseGridCreation', []);
  create('slabs', 'InkSlab', [owner]);
  create('odds', 'RarityOdds', [s.odds]);
  create('machine', 'SlabMachine', [address.slabs, chain.usdc, address.odds, {
    usdcPullPrice: parseUnits(s.packPrice, 6), minBuybackValue: 0n, buybackPercentage: s.buybackPercent,
    buybackExpiry: s.offerSeconds, maxPulls: s.maxPulls,
  }]);
  create('rng', rngArtifact, [address.machine]);
  call('machine', 'SlabMachine', 'setRandomNumberGenerator', [address.rng]);
  create('vault', 'GachaVault', [chain.usdc, address.grid, gridId, address.machine, owner]);
  create('coinDesk', 'HookitYield', [address.grid, gridId, chain.hookitFactory, chain.hookitEscrow, owner]);
  create('burner', 'Burner', [chain.usdc, address.vault, chain.hookitRouter, address.coinDesk, chain.usdcBridgeId,
    parseUnits(s.maxUsdcPerBurn, 6), parseUnits(s.maxEthPerBurn, 18), owner]);
  call('vault', 'GachaVault', 'setBurner', [address.burner]);
  call('grid', GRID, 'setApprovedAdapter', [address.coinDesk, true]);
  call('grid', GRID, 'transferGridCreator', [gridId, address.vault]);
  return { steps, address, gridId };
}

export function deploymentFile(chainId, address, extra) {
  return { chainId, gridId: 0, ...address, ...extra };
}
