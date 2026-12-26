import { parseAbi } from 'viem';

export const gridAbi = parseAbi([
  'struct Seat { address holder; uint96 price; uint96 deposit; uint32 lastTaxTime; uint32 lastPriceChangeTime; uint32 holderSince; uint32 forfeitedAt; bool seatEverSold; }',
  'struct Acquire { uint256 seatId; uint256 price; uint256 maxPrice; uint256 amount; }',
  'function seats(uint256 gridId, uint256 seatId) view returns (Seat)',
  'function taxRevenue(uint256) view returns (uint256)',
  'function totalYield(uint256) view returns (uint256)',
  'function pendingFees(uint256 gridId, address holder) view returns (uint256)',
  'function addBatch(uint256 gridId, Acquire[] params)',
  'function setPrice(uint256 gridId, uint256 seatId, uint256 newPrice)',
  'function addDeposit(uint256 gridId, uint256 seatId, uint256 amount)',
  'function withdrawDeposit(uint256 gridId, uint256 seatId, uint256 amount)',
  'function abandonSeat(uint256 gridId, uint256 seatId)',
  'function claimFees(uint256[] gridIds) returns (uint256)',
  'function pokeTax(uint256 gridId, uint256[] seatIds)',
  'error InsufficientPayment()', 'error InsufficientDeposit()', 'error PriceExceedsMax()', 'error CannotBuyOwnSeat()',
  'error CooldownActive()', 'error NotSeatHolder()', 'error SeatNotClaimed()', 'error InsufficientBalance()', 'error GridPaused()',
]);
export const vaultAbi = parseAbi([
  'function availableUsdc() view returns (uint256)',
  'function totalBuybackAmount() view returns (uint256)',
  'function sellbackGracePeriod() view returns (uint256)',
  'function quote(uint256 tokenId, address seatHolder) view returns (uint256)',
  'function pull() returns (uint256)',
  'function buy(uint256 tokenId)',
  'function sellback(uint256[] tokenIds) returns (uint256)',
  'error NotSeatHolder()', 'error InsufficientBalance()', 'error SlabInvalid(uint256 tokenId)', 'error SlabMachineUnavailable()',
]);
export const machineAbi = parseAbi([
  'struct Config { uint256 usdcPullPrice; uint256 minBuybackValue; uint256 buybackPercentage; uint256 buybackExpiry; uint256 maxPulls; }',
  'function machineConfig() view returns (Config)',
  'function isClosed() view returns (bool)',
  'function isShutdown() view returns (bool)',
  'function slab(uint256) view returns (uint256 tokenId, uint256 value, uint8 rarity)',
  'function buybackOffers(uint256) view returns (uint256 expiry, uint256 value)',
]);
export const slabsAbi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function tokenOfOwnerByIndex(address, uint256) view returns (uint256)',
  'function tokenURI(uint256) view returns (string)',
  'function safeTransferFrom(address from, address to, uint256 tokenId)',
]);
export const lockerAbi = parseAbi([
  'function lockedFor(uint256) view returns (address nft, uint256 id)',
  'error NothingLocked()',
]);
export const rngAbi = parseAbi([
  'function lastRequestId() view returns (uint256)',
  'function requests(uint256) view returns (uint64 round, uint32 amount, bool done)',
  'function fulfill(uint256 requestId, bytes signature)',
  'error BadSignature()', 'error InvalidRequest(uint256 requestId)',
]);
export const burnerAbi = parseAbi([
  'function totalBurned() view returns (uint256)',
  'function lastBurnAt() view returns (uint256)',
  'function maxUsdcPerBurn() view returns (uint256)',
  'function maxEthPerBurn() view returns (uint256)',
  'function buyAndBurn(uint256 minOut) returns (uint256)',
  'error CoinNotLaunched()', 'error CoolingDown()', 'error NothingToBurn()', 'error WalletsOnly()',
]);
export const deskAbi = parseAbi(['function coin() view returns (address)', 'function pendingYield(bytes32) view returns (uint256)']);
export const erc20Abi = parseAbi([
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address, address) view returns (uint256)',
  'function approve(address, uint256) returns (bool)',
]);
