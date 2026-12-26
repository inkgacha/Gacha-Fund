// SPDX-License-Identifier: MIT
//
// ██████████████████████████████████████████████████████████████████████████████
// █                                                                            █
// █  ████████╗ █████╗ ██╗  ██╗███████╗ ██████╗ ██╗   ██╗███████╗██████╗        █
// █  ╚══██╔══╝██╔══██╗██║ ██╔╝██╔════╝██╔═══██╗██║   ██║██╔════╝██╔══██╗       █
// █     ██║   ███████║█████╔╝ █████╗  ██║   ██║██║   ██║█████╗  ██████╔╝       █
// █     ██║   ██╔══██║██╔═██╗ ██╔══╝  ██║   ██║╚██╗ ██╔╝██╔══╝  ██╔══██╗       █
// █     ██║   ██║  ██║██║  ██╗███████╗╚██████╔╝ ╚████╔╝ ███████╗██║  ██║       █
// █     ╚═╝   ╚═╝  ╚═╝╚═╝  ╚═╝╚══════╝ ╚═════╝   ╚═══╝  ╚══════╝╚═╝  ╚═╝       █
// █                                                                            █
// █                             >> takeover.fun <<                             █
// █                                                                            █
// ██████████████████████████████████████████████████████████████████████████████
//
pragma solidity ^0.8.26;

import {IFLETH} from "@flaunch-interfaces/IFLETH.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {ReentrancyGuard} from "@solady/utils/ReentrancyGuard.sol";
import {SafeTransferLib} from "@solady/utils/SafeTransferLib.sol";

import {IFeeReceiver} from "src/interfaces/IFeeReceiver.sol";
import {IGrid} from "src/interfaces/IGrid.sol";
import {IGridGovernanceHooks} from "src/interfaces/IGridGovernanceHooks.sol";
import {IWETH} from "src/interfaces/IWETH.sol";
import {IYieldAdapter} from "src/interfaces/IYieldAdapter.sol";
import {GridMath} from "src/libraries/GridMath.sol";
import {UGMV22Linked} from "src/libraries/UGMV22Linked.sol";
import {GridConfig, CreateGridParams} from "src/libraries/UGMV22Types.sol";

/**
 * @title UnifiedGridManagerV22
 * @author takeover.fun
 * @notice Harberger-tax grid manager.
 *
 *         Each grid is a fixed-size set of seats configured per-grid with
 *         a tax token, yield token, tax rate, and forfeiture window.
 *         Holders self-assess seat prices and pay continuous tax on
 *         their stated price. Anyone may buy any seat at the holder's
 *         stated price (Harberger buyout). When a holder's deposit
 *         is exhausted by accrued tax, the seat forfeits into a linear
 *         Dutch auction whose clearing price decays from the holder's
 *         self-assessed price to zero over `forfeitureDuration`. Voluntary
 *         abandonment enters the same Dutch state.
 *
 *         Sale flows split the clearing price between protocol, creator,
 *         and seller via two BPS knobs (`protocolSeatSaleBps` and
 *         `creatorSeatSaleBps`). When the seller is the creator (initial
 *         sale, unmaterialized-seat abandon), the creator cut is folded
 *         into the seller payout.
 *
 *         Yield is registered per-grid by guardian-approved adapters and
 *         distributed pro-rata to seat holders. Each grid carries one
 *         yield token (address(0) for native ETH, or any ERC20).
 *
 *         Storage uses lazy seat materialization: `createGrid` only packs
 *         the initial creator-set price vector (two prices per slot);
 *         per-seat storage is written on first acquire or abandon.
 *
 *         Authority surface:
 *           - Guardian: pauses/deprecates grids, manages tax-token /
 *             adapter / zap / governance-module allowlists, tunes
 *             protocol BPS within hard caps, sets the protocol fee
 *             receiver, transfers guardianship.
 *           - Grid creator: picks tax token (from allowlist), tax rate
 *             (1%-10% or 0 to inherit the global rate), forfeiture
 *             window, initial seat prices, and an optional per-grid
 *             governance module. Receives `creatorSeatSaleBps` of every
 *             sale and the per-grid `taxRevenue` bucket. May close a
 *             fully-creator-owned grid that holds no registered assets.
 *           - Approved zap: atomically transfers seats between addresses
 *             after running the seat-buy flow.
 *           - Approved governance module: optional per-grid hook that
 *             receives every seat-holder change.
 *
 *         `addDeposit` is permissionless (anyone may top up a held seat,
 *         the "rescue a friend" pattern). `withdrawDeposit` is strictly
 *         holder-only.
 */
contract UnifiedGridManagerV22 is IGrid, ReentrancyGuard {
    using EnumerableSet for EnumerableSet.AddressSet;
    using EnumerableSet for EnumerableSet.Bytes32Set;
    using EnumerableSet for EnumerableSet.UintSet;

    // ═══════════════════════════════════════════════════════════════════════════
    // Constants
    // ═══════════════════════════════════════════════════════════════════════════

    uint internal constant MIN_TOTAL_SEATS = 4;
    /// @dev `totalSeats` may be **any** integer in `[MIN, MAX]`. Lazy seat
    ///      materialization means `createGrid` only writes
    ///      ⌈totalSeats/2⌉ packed-price slots, so the gas ceiling scales
    ///      with seat count rather than blowing up. The 1024 cap admits
    ///      square (32×32), rectangular (8×128, 16×64), and arbitrary
    ///      integer layouts while keeping worst-case `createGrid` gas
    ///      (~11.3M with every initial price nonzero) safely under Base's
    ///      block gas limit.
    uint internal constant MAX_TOTAL_SEATS = 1024;
    uint internal constant PRICE_COOLDOWN = 20 minutes;
    uint internal constant MIN_TAX_RATE = 100; // 1%
    uint internal constant MAX_TAX_RATE = 1000; // 10%
    uint internal constant DEFAULT_TAX_RATE_BPS = 500;
    uint internal constant MAX_PROTOCOL_BPS = 5000;
    uint internal constant BPS = 10_000;

    /// @dev Gas budget forwarded to `IYieldAdapter.collectYield` calls.
    uint internal constant ADAPTER_COLLECT_GAS_CAP = 600_000;
    /// @dev Gas budget forwarded to `IGridGovernanceHooks.onSeatHolderChange`.
    uint internal constant GOVERNANCE_HOOK_GAS_CAP = 150_000;

    /// @dev Default Dutch decay window for forfeited seats — 10 minutes.
    ///      Used when a grid is created with `forfeitureDuration = 0`.
    ///      Tuned short so forfeited seats churn back to active holders
    ///      quickly (~600s of decay) rather than sitting Dutch-priced
    ///      for hours. Creators may override per grid up to
    ///      `MAX_FORFEITURE_DURATION`.
    uint32 internal constant DEFAULT_FORFEITURE_DURATION = 10 minutes;
    /// @dev Hard cap on per-grid Dutch decay window — 30 days. Prevents
    ///      pathological grids that effectively disable forfeit recovery.
    uint32 internal constant MAX_FORFEITURE_DURATION = 30 days;

    // ═══════════════════════════════════════════════════════════════════════════
    // Structs — `GridConfig` and `CreateGridParams` are defined in
    //          `src/libraries/UGMV22Types.sol` so `UGMV22Linked` can
    //          reference them on delegated paths.
    // ═══════════════════════════════════════════════════════════════════════════

    // ═══════════════════════════════════════════════════════════════════════════
    // Immutables
    // ═══════════════════════════════════════════════════════════════════════════

    IFLETH public immutable flETH;
    IWETH public immutable weth;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Grid Registry
    // ═══════════════════════════════════════════════════════════════════════════

    uint public nextGridId;
    mapping(uint => GridConfig) internal _grids;
    mapping(uint => EnumerableSet.Bytes32Set) internal _gridAssets;
    mapping(bytes32 => uint) public assetToGrid;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Seat Management
    // ═══════════════════════════════════════════════════════════════════════════

    /// @dev A seat is considered "materialized" iff
    ///      `_seats[gridId][seatId].holder != address(0) || seatEverSold == true`.
    ///      Unmaterialized seats are creator-held at the packed initial price
    ///      stored in `_packedInitialPrices`; they are tax-exempt and never
    ///      consume an `_holderSeats` slot until first acquisition / abandon.
    mapping(uint => mapping(uint => SeatInfo)) internal _seats;

    /// @dev Initial creator-listing prices packed two-per-slot
    ///      (`uint128` each), keyed by `(gridId, seatId >> 1)`. Written
    ///      once at `createGrid` (no per-seat SSTORE at create).
    mapping(uint => mapping(uint => uint)) internal _packedInitialPrices;

    /// @dev Snapshotted prior holder of a forfeited seat. Set on every
    ///      forfeit entry point:
    ///        - tax-underwater forfeit in `_applyTax` → prior holder
    ///        - creator unmaterialized `abandonSeat`/`abandonBatch`
    ///          → grid creator
    ///        - voluntary materialized `abandonSeat`/`abandonBatch`
    ///          → the abandoning holder
    ///      Read by `_claimVacantSeat` to route the Dutch clearing
    ///      price back to the seller as a buyout-equivalent payout
    ///      (the same fee semantics as `_buyout`: protocol + creator +
    ///      seller). Cleared on reassignment.
    ///
    ///      After `forfeitureDuration` elapses the clearing price is
    ///      0 and the seat is reclaimable for free.
    mapping(uint => mapping(uint => address)) public forfeitedFrom;

    /// @dev Marks seats whose Dutch auction was triggered by
    ///      tax-underwater forfeit (set in `_applyTax` only).
    ///      Voluntary `abandonSeat`/`abandonBatch` and creator
    ///      unmaterialized abandons leave this `false`.
    ///
    ///      `_claimVacantSeat` reads this flag to decide whether to
    ///      apply the extra `forfeiturePenaltyBps` cut on top of the
    ///      standard 10% buyout split — economically rewarding
    ///      holders for cleanly exiting via abandon instead of
    ///      letting the deposit run dry.
    ///
    ///      Cleared on the same sites as `forfeitedFrom`
    ///      (`_claimVacantSeat`, `_reassignSeat`).
    ///
    ///      Internal — observable externally via the `penaltyFee`
    ///      component of `SeatReclaimedDutch` (>0 iff this flag was
    ///      set when the seat was reclaimed).
    mapping(uint => mapping(uint => bool)) internal forfeitedByTax;

    mapping(address => mapping(uint => EnumerableSet.UintSet)) internal _holderSeats;
    mapping(address => EnumerableSet.UintSet) internal _holderGrids;
    mapping(uint => EnumerableSet.AddressSet) internal _gridHolders;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Yield Accounting
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(uint => uint) public totalYield;
    mapping(uint => mapping(uint => uint)) public amountClaimed;

    /// @dev Per-grid `seatAllowance` level at which the creator last
    ///      flushed yield on still-unmaterialized inventory. Every
    ///      unmaterialized seat carries an implicit
    ///      `amountClaimed[gridId][seatId] == _creatorBaseline[gridId]`;
    ///      when the seat exits unmaterialized state (first acquire via
    ///      `_materializeSeat` or the unmaterialized branch of
    ///      `abandonSeat` / `abandonBatch`) that value is written into
    ///      the seat's row so subsequent per-seat accounting
    ///      (`_claimForSeat`, `_captureStrandedFeesAndSetBaseline`)
    ///      does not double-pay. Advanced by the creator yield leg in
    ///      `claimFees`, flushed by `transferGridCreator` and
    ///      `creatorCloseGrid`. Manual getter below keeps the mapping
    ///      `internal` to avoid the auto-generated public getter.
    mapping(uint => uint) internal _creatorBaseline;

    function creatorBaseline(uint gridId) external view returns (uint) {
        return _creatorBaseline[gridId];
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Tax Accounting
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(uint => uint) public taxRevenue;
    mapping(uint => uint) public protocolTaxFees;
    mapping(uint => uint) public protocolSeatSaleFees;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Guardian
    // ═══════════════════════════════════════════════════════════════════════════

    address public guardian;
    mapping(uint => bool) public gridPaused;
    mapping(uint => bool) public gridDeprecated;
    mapping(address => bool) public allowedTaxTokens;
    bool public gridCreationPaused;
    uint public protocolSeatSaleBps;
    uint public creatorSeatSaleBps;
    uint public protocolTaxBps;
    uint public globalTaxRateBps;

    /// @dev Extra penalty (in BPS of clearingPrice) charged on top of
    ///      the standard 10% buyout split when a seat went into Dutch
    ///      auction via **tax-underwater forfeit** (i.e. the holder
    ///      let their deposit run out instead of voluntarily exiting
    ///      via `abandonSeat`/`abandonBatch`). The penalty is routed
    ///      to `protocolSeatSaleFees[gridId]` alongside the regular
    ///      protocol cut, so the seller's payout drops from
    ///      `clearingPrice * (BPS - protocolSeatSaleBps - creatorSeatSaleBps) / BPS`
    ///      to
    ///      `clearingPrice * (BPS - protocolSeatSaleBps - creatorSeatSaleBps - forfeiturePenaltyBps) / BPS`.
    ///
    ///      Voluntary abandon (the holder choosing to exit) does NOT
    ///      trigger this penalty — it economically rewards exiting
    ///      cleanly instead of being forcibly cleared.
    ///
    ///      Constructor-only (no runtime setter is exposed; adjusting
    ///      the penalty requires a contract redeploy). Cap:
    ///      `MAX_PROTOCOL_BPS`. Combined with the seat-sale and creator
    ///      BPS the total must stay strictly below `BPS` so the seller
    ///      is never zeroed.
    uint public forfeiturePenaltyBps;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Protocol Fee Receiver (buyback contract, guardian-set)
    // ═══════════════════════════════════════════════════════════════════════════

    address public protocolFeeReceiver;

    /// @dev ERC20 payouts that failed at send time (blacklist / pause / etc.).
    ///      `token == address(0)` buckets native ETH for the same pattern on yield claims.
    mapping(address => mapping(address => uint)) public pendingPayout;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Approved Zaps (atomic operations by approved contracts)
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(address => bool) public approvedZaps;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Per-grid creator fee receivers (optional, defaults to grid.creator)
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(uint => address) public gridCreatorTaxReceiver;
    mapping(uint => address) public gridCreatorSaleReceiver;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Approved Adapters (yield adapters that can registerAsset)
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(address => bool) public approvedAdapters;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Per-grid governance module (optional)
    // ═══════════════════════════════════════════════════════════════════════════

    /// @dev Per-grid optional `IGridGovernanceHooks` implementation. The
    ///      grid creator picks a module, the guardian gates which
    ///      addresses are approved. Module reverts propagate to the
    ///      caller (intentional — this is how `WhitelistGovernanceModule`
    ///      blocks non-whitelisted buyers). A revoked approval silently
    ///      disables further callbacks at runtime without clearing the
    ///      mapping (no on-chain bricking of grids if a module is later
    ///      deemed unsafe).
    mapping(uint => address) public gridGovernanceModule;
    mapping(address => bool) internal approvedGovernanceModules;

    // ═══════════════════════════════════════════════════════════════════════════
    // State — Per-Grid Adapter Registry (for pull-before-read yield collection)
    // ═══════════════════════════════════════════════════════════════════════════

    mapping(uint => EnumerableSet.AddressSet) internal _gridAdapters;
    mapping(bytes32 => address) public assetAdapter;

    // ═══════════════════════════════════════════════════════════════════════════
    // Events — Takeover-Specific (beyond IGrid + ITakeoverMigrateable)
    // ═══════════════════════════════════════════════════════════════════════════

    event GuardianUpdated(address indexed oldGuardian, address indexed newGuardian);
    event GridPausedEvent(uint indexed gridId, bool paused);
    event AllowedTaxTokenUpdated(address indexed token, bool allowed);
    event ProtocolSeatSaleBpsUpdated(uint oldBps, uint newBps);
    event CreatorSeatSaleBpsUpdated(uint oldBps, uint newBps);
    event ProtocolTaxBpsUpdated(uint oldBps, uint newBps);
    event ApprovedAdapterUpdated(address indexed adapter, bool approved);
    event AssetRegistered(uint indexed gridId, bytes32 indexed assetHash);
    event AssetWithdrawn(uint indexed gridId, bytes32 indexed assetHash);
    event YieldReceived(uint indexed gridId, bytes32 indexed assetHash, uint amount);
    event ProtocolTaxFeesWithdrawn(address indexed receiver, uint indexed gridId, uint amount);
    event ProtocolSeatSaleFeesWithdrawn(address indexed receiver, uint indexed gridId, uint amount);
    event ProtocolFeeReceiverUpdated(address indexed oldReceiver, address indexed newReceiver);
    event GridDeprecated(uint indexed gridId);
    event GridCreationPausedEvent(bool paused);
    event GlobalTaxRateBpsUpdated(uint oldBps, uint newBps);
    event GridCreatorTransferred(uint indexed gridId, address indexed from, address indexed to);
    event Graduated(uint indexed gridId);
    event YieldBalanceCapped(uint indexed gridId, address indexed holder, uint owed, uint paid);
    event NotifyDepositFailed(address indexed receiver, uint indexed gridId, uint amount);
    /// @dev `gridId == type(uint).max` when not tied to a specific grid (e.g. protocol fees).
    event PayoutEscrowed(address indexed token, address indexed user, uint indexed gridId, uint amount);
    event PayoutClaimed(address indexed token, address indexed user, address indexed to, uint amount);
    /// @dev Emitted when a `claimFees` / `creatorCloseGrid` /
    ///      `transferGridCreator` call flushes the creator's yield leg
    ///      on still-unmaterialized inventory.
    event CreatorInventoryYieldClaimed(uint indexed gridId, address indexed creator, uint amount);
    event ApprovedZapUpdated(address indexed zap, bool approved);
    event GridFeeReceiversUpdated(uint indexed gridId, address taxReceiver, address saleReceiver);
    /// @dev Emitted when a forfeited seat is reclaimed via Dutch auction.
    ///      `clearingPrice` decays linearly from the forfeited holder's
    ///      last self-set price to 0 over `forfeitureDuration` and is
    ///      split buyout-style:
    ///        - `protocolFee`     → `protocolSeatSaleFees[gridId]`
        ///        - `creatorFee`      → `_payoutOrEscrow(creatorSaleReceiver)`
    ///                              (folded into `sellerReceives` when the
    ///                               seller IS the creator)
    ///        - `penaltyFee`      → `protocolSeatSaleFees[gridId]`
    ///                              (extra `forfeiturePenaltyBps` charged
    ///                               only when the seat went into Dutch
    ///                               via tax-underwater forfeit; 0 for
    ///                               voluntary abandons)
        ///        - `sellerReceives`  → `_payoutOrEscrow(forfeitedFrom)`
    ///      `forfeitedFrom` is the holder snapshotted at forfeit time.
    event SeatReclaimedDutch(
        uint indexed gridId,
        uint indexed seatId,
        address indexed buyer,
        address forfeitedFrom,
        uint clearingPrice,
        uint protocolFee,
        uint creatorFee,
        uint penaltyFee,
        uint sellerReceives
    );
    /// @dev Emitted on every assignment of a per-grid governance module.
    event GridGovernanceModuleSet(uint indexed gridId, address indexed module);

    // ═══════════════════════════════════════════════════════════════════════════
    // Errors — Takeover-Specific
    // ═══════════════════════════════════════════════════════════════════════════

    error NotGuardian();
    error NotGridCreator();
    error NotAllSeatsHeld();
    error TaxTokenNotAllowed();
    error TaxRateOutOfBounds();
    error ProtocolBpsOutOfBounds();
    error InvalidSeatPricesLength();
    error AssetAlreadyRegistered();
    error AssetNotInGrid();
    error ZeroAddress();
    error InvalidInput();
    error NothingToWithdraw();
    error NotApprovedAdapter();
    error AssetsStillRegistered();
    error GridCreationIsPaused();
    error InvalidTotalSeats();
    error WrongYieldToken();
    error YieldTokenNotAllowed();
    error InvalidETHAmount();
    error CombinedSeatSaleBpsTooHigh();
    error NotApprovedZap();
    error ForfeitureDurationOutOfBounds();
    error NotApprovedGovernanceModule();
    /// @dev Tax-token ingress received less than requested (fee-on-transfer / rebasing).
    error TaxTokenShortfall();
    /// @dev Governance hook consumed capped gas and returned no revert data.
    error GovernanceCallFailed();

    // ═══════════════════════════════════════════════════════════════════════════
    // Modifiers
    // ═══════════════════════════════════════════════════════════════════════════

    modifier onlyGuardian() {
        if (msg.sender != guardian) {
            revert NotGuardian();
        }
        _;
    }

    modifier onlyApprovedZap() {
        if (!approvedZaps[msg.sender]) {
            revert NotApprovedZap();
        }
        _;
    }

    modifier whenNotPaused(
        uint gridId
    ) {
        if (gridPaused[gridId]) {
            revert GridPaused();
        }
        _;
    }

    modifier whenNotDeprecated(
        uint gridId
    ) {
        if (gridDeprecated[gridId]) {
            revert GridIsDeprecated();
        }
        _;
    }

    modifier gridExists(
        uint gridId
    ) {
        if (gridId >= nextGridId) {
            revert GridDoesNotExist();
        }
        _;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Constructor
    // ═══════════════════════════════════════════════════════════════════════════

    constructor(
        address _guardian,
        address _flETH,
        address _weth,
        uint _protocolSeatSaleBps,
        uint _creatorSeatSaleBps,
        uint _protocolTaxBps,
        uint _globalTaxRateBps,
        uint _forfeiturePenaltyBps
    ) {
        if (_guardian == address(0)) {
            revert ZeroAddress();
        }
        if (_flETH == address(0)) {
            revert ZeroAddress();
        }
        if (_weth == address(0)) {
            revert ZeroAddress();
        }
        if (
            _protocolSeatSaleBps > MAX_PROTOCOL_BPS
            || _creatorSeatSaleBps > MAX_PROTOCOL_BPS
            || _forfeiturePenaltyBps > MAX_PROTOCOL_BPS
            || _protocolTaxBps > MAX_PROTOCOL_BPS
        ) {
            revert ProtocolBpsOutOfBounds();
        }
        if (_protocolSeatSaleBps + _creatorSeatSaleBps + _forfeiturePenaltyBps >= BPS) {
            revert CombinedSeatSaleBpsTooHigh();
        }
        if (_globalTaxRateBps < MIN_TAX_RATE || _globalTaxRateBps > MAX_TAX_RATE) {
            revert TaxRateOutOfBounds();
        }

        guardian = _guardian;
        flETH = IFLETH(_flETH);
        weth = IWETH(_weth);
        protocolSeatSaleBps = _protocolSeatSaleBps;
        creatorSeatSaleBps = _creatorSeatSaleBps;
        protocolTaxBps = _protocolTaxBps;
        globalTaxRateBps = _globalTaxRateBps;
        forfeiturePenaltyBps = _forfeiturePenaltyBps;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Grid Creation
    // ═══════════════════════════════════════════════════════════════════════════

    function createGrid(
        CreateGridParams calldata params
    ) external nonReentrant returns (uint gridId) {
        if (gridCreationPaused) {
            revert GridCreationIsPaused();
        }
        return _createGrid(msg.sender, params);
    }

    /// @dev Validates params, allocates the next `gridId`, writes the
    ///      `GridConfig` slot, packs initial prices two-per-slot, and
    ///      emits `GridCreated` / `GridPricesInitialized`. Logic lives
    ///      in `UGMV22Linked` and runs under DELEGATECALL so log emitter
    ///      and storage context remain this contract.
    function _createGrid(
        address creator,
        CreateGridParams calldata params
    ) internal returns (uint gridId) {
        gridId = UGMV22Linked.createGrid(
            _grids,
            _packedInitialPrices,
            _holderGrids,
            _gridHolders,
            allowedTaxTokens,
            address(flETH),
            address(weth),
            uint16(globalTaxRateBps),
            nextGridId,
            creator,
            params
        );
        unchecked {
            ++nextGridId;
        }
    }

    /// @dev Pack `prices` into `_packedInitialPrices[gridId]` two
    ///      `uint128`s per slot. Even seatIds occupy the low 128 bits;
    ///      odd seatIds the high 128 bits. When seatCount is odd the
    ///      trailing slot's upper half is left at zero — that half is
    ///      never read because `_unpackInitialPrice(seatId)` only takes
    ///      `seatId` values in `[0, totalSeats)` from the per-grid lookup
    ///      paths (`seats()`, `_materializeSeat`, unmaterialized abandon).
    ///
    ///      Each price is upfront-validated to fit in `uint96` because
    ///      `SeatInfo.price` is uint96. Without this guard a price >
    ///      `uint96.max` would silently pack and revert SafeCast on the
    ///      first read (`seats()` synthesis, `_materializeSeat`, or the
    ///      unmaterialized-abandon branch).
    function _packInitialPrices(
        uint gridId,
        uint128[] calldata prices
    ) internal {
        uint len = prices.length;
        for (uint i; i < len; i += 2) {
            uint128 lo = prices[i];
            uint128 hi = i + 1 < len ? prices[i + 1] : 0;
            SafeCast.toUint96(uint(lo));
            SafeCast.toUint96(uint(hi));
            _packedInitialPrices[gridId][i >> 1] = (uint(hi) << 128) | uint(lo);
        }
    }

    /// @dev Read the packed initial price for a seatId. Cheap — one
    ///      SLOAD plus a shift/mask.
    function _unpackInitialPrice(
        uint gridId,
        uint seatId
    ) internal view returns (uint128) {
        uint word = _packedInitialPrices[gridId][seatId >> 1];
        return uint128(seatId & 1 == 0 ? word : (word >> 128));
    }

    /// @notice Transfer grid creator role to a new address.
    /// The new creator receives future tax revenue and seat sale fees.
    /// All seats currently held by the old creator are transferred to the new creator.
    /// Pending (unclaimed) tax revenue stays in the grid — the new creator can withdraw it.
    function transferGridCreator(
        uint gridId,
        address newCreator
    ) external nonReentrant gridExists(gridId) {
        GridConfig storage grid = _grids[gridId];
        if (msg.sender != grid.creator) {
            revert NotGridCreator();
        }
        if (newCreator == address(0)) {
            revert ZeroAddress();
        }

        address oldCreator = grid.creator;

        // Pay the outgoing creator their pending yield on
        // unmaterialized inventory before the role change. Adapter yield
        // is pulled first so the flush sees the current allowance; the
        // baseline advances such that the new creator only earns yield
        // from this point forward.
        _collectAdapterYield(gridId);
        uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
        _claimCreatorInventoryLeg(gridId, oldCreator, grid, seatAllow);

        grid.creator = newCreator;

        // Materialized creator-held seats: walk and reassign.
        // Unmaterialized seats follow `grid.creator` lazily — no work needed.
        uint[] memory creatorSeats = _holderSeats[oldCreator][gridId].values();
        for (uint i; i < creatorSeats.length; ++i) {
            uint seatId = creatorSeats[i];
            SeatInfo storage seat = _seats[gridId][seatId];
            if (seat.holder == oldCreator) {
                seat.holder = newCreator;
                _holderSeats[oldCreator][gridId].remove(seatId);
                _holderSeats[newCreator][gridId].add(seatId);
                _notifyGovernanceSeatChange(gridId, seatId, oldCreator, newCreator);
            }
        }

        _cleanupHolderGrid(oldCreator, gridId);
        _holderGrids[newCreator].add(gridId);
        _gridHolders[gridId].add(newCreator);

        emit GridCreatorTransferred(gridId, oldCreator, newCreator);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Asset Management (creator or approved adapter)
    // ═══════════════════════════════════════════════════════════════════════════

    function registerAsset(
        uint gridId,
        bytes32 assetHash
    ) external gridExists(gridId) {
        if (!approvedAdapters[msg.sender]) {
            revert NotApprovedAdapter();
        }
        if (_gridAssets[assetToGrid[assetHash]].contains(assetHash)) {
            revert AssetAlreadyRegistered();
        }
        _gridAssets[gridId].add(assetHash);
        assetToGrid[assetHash] = gridId;
        _gridAdapters[gridId].add(msg.sender);
        assetAdapter[assetHash] = msg.sender;

        emit AssetRegistered(gridId, assetHash);
    }

    function withdrawAsset(
        uint gridId,
        bytes32 assetHash
    ) external gridExists(gridId) {
        if (msg.sender != assetAdapter[assetHash]) {
            revert NotApprovedAdapter();
        }
        if (!_gridAssets[gridId].contains(assetHash)) {
            revert AssetNotInGrid();
        }

        _gridAssets[gridId].remove(assetHash);
        delete assetToGrid[assetHash];
        delete assetAdapter[assetHash];
        emit AssetWithdrawn(gridId, assetHash);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // IGrid — Seat Operations
    // ═══════════════════════════════════════════════════════════════════════════

    function addBatch(
        uint gridId,
        SeatAcquireParams[] calldata params
    ) external override nonReentrant gridExists(gridId) whenNotPaused(gridId) whenNotDeprecated(gridId) {
        _addBatchInternal(gridId, params);
    }

    function _acquireSeat(
        uint gridId,
        SeatAcquireParams calldata params,
        address buyer,
        GridConfig storage grid
    ) internal {
        SeatInfo storage seat = _seats[gridId][params.seatId];
        bool materialized = seat.holder != address(0) || seat.seatEverSold;

        // Lazy seat: never SSTORE'd. Materialize as creator-held at the
        // packed initial price, then route through the standard
        // creator-sale path.
        if (!materialized) {
            _materializeSeat(gridId, params.seatId, grid);
            _buyFromCreator(gridId, params, buyer, grid);
            return;
        }

        address currentHolder = seat.holder;

        if (currentHolder != address(0) && currentHolder != grid.creator) {
            _applyTax(gridId, params.seatId, grid);
            currentHolder = seat.holder;
        }

        if (currentHolder == address(0)) {
            _claimVacantSeat(gridId, params, buyer, grid);
        } else if (currentHolder == grid.creator && !seat.seatEverSold) {
            _buyFromCreator(gridId, params, buyer, grid);
        } else {
            _buyout(gridId, params, buyer, grid);
        }
    }

    /// @dev Promote an unmaterialized seat into `_seats` as creator-held
    ///      at the packed initial price. Called the first time a seat is
    ///      touched (acquire / abandon). Idempotent at the call site:
    ///      callers gate on `holder == 0 && !seatEverSold`.
    function _materializeSeat(
        uint gridId,
        uint seatId,
        GridConfig storage grid
    ) internal {
        SeatInfo storage seat = _seats[gridId][seatId];
        seat.holder = grid.creator;
        seat.price = SafeCast.toUint96(_unpackInitialPrice(gridId, seatId));
        // lastTaxTime / lastPriceChangeTime intentionally left at 0 — creator
        // is tax-exempt while !seatEverSold and the seat has no price-change
        // cooldown active until first holder takes over.
        // Seed the seat's claim ledger to the creator's running
        // baseline so the subsequent `_claimForSeat(creator)` (in
        // `_buyFromCreator`) — or any future
        // `_captureStrandedFeesAndSetBaseline` — pays only the delta
        // accrued since the last creator-leg flush, never the slice
        // already covered by the creator inventory leg.
        amountClaimed[gridId][seatId] = _creatorBaseline[gridId];
        _holderSeats[grid.creator][gridId].add(seatId);
        unchecked {
            ++grid.seatsMaterialized;
        }
    }

    function _claimVacantSeat(
        uint gridId,
        SeatAcquireParams calldata params,
        address buyer,
        GridConfig storage grid
    ) internal virtual {
        if (params.amount == 0) {
            revert InsufficientDeposit();
        }

        // Dutch auction reclaim: clearingPrice decays linearly from the
        // forfeited holder's last self-set price down to 0 over the grid's
        // `forfeitureDuration`. After expiry, anyone can reclaim for free.
        uint clearingPrice = _dutchPrice(gridId, params.seatId, grid);
        if (params.amount < clearingPrice) {
            revert InsufficientPayment();
        }

        uint newDeposit = params.amount - clearingPrice;
        // Same guard as `_buyout`: refuse a claim that leaves the new
        // holder with zero deposit — they would be tax-underwater on
        // block n+1 and forfeit immediately, churning state and emitting
        // useless events.
        if (newDeposit == 0) {
            revert InsufficientDeposit();
        }

        // Dutch reclaim is, semantically, a buyout against a forfeited
        // holder. Route the clearing price the same way `_buyout` does:
        //   - protocolSeatSaleBps    → protocolSeatSaleFees (protocol)
        //   - creatorSeatSaleBps     → safeTransfer(creatorSaleReceiver)
        //                              (folded into `sellerReceives` when
        //                               the seller IS the creator)
        //   - forfeiturePenaltyBps   → protocolSeatSaleFees (protocol),
        //                              charged only when the seat went
        //                              into Dutch via tax-underwater
        //                              forfeit (`forfeitedByTax`); 0 for
        //                              voluntary abandons.
        //   - remainder              → safeTransfer(forfeitedFrom)
        //
        // `forfeitedFrom` is set at every forfeit entry point:
        //   - `_applyTax` tax-underwater forfeit → prior holder (with
        //     `forfeitedByTax = true` so the penalty applies)
        //   - creator unmaterialized abandon (`abandonSeat` /
        //     `abandonBatch`) → grid creator (no penalty)
        //   - voluntary abandon (`abandonSeat` / `abandonBatch`
        //     materialized branch) → the abandoning holder
        //     (no penalty — incentivises clean exits).
        // After `forfeitureDuration` elapses, `clearingPrice` decays to
        // 0 and ALL fee components collapse to 0 — abandoned seats
        // become free to reclaim once the window has passed.
        address seller = forfeitedFrom[gridId][params.seatId];
        bool wasTaxForfeit = forfeitedByTax[gridId][params.seatId];
        uint protocolFee;
        uint creatorFee;
        uint penaltyFee;
        uint sellerReceives;
        if (clearingPrice > 0) {
            protocolFee = (clearingPrice * protocolSeatSaleBps) / BPS;
            // When the seller IS the creator, skip the creator-cut
            // (creator already gets the residual via `sellerReceives`).
            // Treat unset `seller` as "creator" so a Dutch window
            // inherited from a pre-upgrade state can still route
            // safely to the creator without burning tokens.
            bool sellerIsCreator = seller == address(0)
                || seller == grid.creator;
            creatorFee = sellerIsCreator
                ? 0
                : (clearingPrice * creatorSeatSaleBps) / BPS;
            // Tax-underwater penalty — only applied when the seat
            // entered Dutch via `_applyTax` forfeit, not via a
            // voluntary or creator-unmaterialized abandon.
            penaltyFee = wasTaxForfeit
                ? (clearingPrice * forfeiturePenaltyBps) / BPS
                : 0;
            sellerReceives = clearingPrice - protocolFee - creatorFee - penaltyFee;

            // Both protocol cuts (standard + penalty) accrue to the
            // same withdrawable bucket so the existing fee-receiver
            // wiring needs no changes.
            protocolSeatSaleFees[gridId] += protocolFee + penaltyFee;

            if (creatorFee > 0) {
                address creatorRecv = _creatorSaleReceiver(gridId);
                _payoutOrEscrow(grid.taxToken, creatorRecv, gridId, creatorFee);
                _notifyFeeReceiver(creatorRecv, gridId, creatorFee);
            }
            if (sellerReceives > 0) {
                address sellerRecv = seller == address(0)
                    ? _creatorSaleReceiver(gridId)
                    : seller;
                _payoutOrEscrow(grid.taxToken, sellerRecv, gridId, sellerReceives);
                if (seller == address(0)) {
                    // Routed to creatorSaleReceiver as the fallback —
                    // mirror `_buyFromCreator`'s notify hook.
                    _notifyFeeReceiver(sellerRecv, gridId, sellerReceives);
                }
            }
        }
        delete forfeitedFrom[gridId][params.seatId];
        delete forfeitedByTax[gridId][params.seatId];

        _captureStrandedFeesAndSetBaseline(gridId, params.seatId, grid);

        SeatInfo storage seat = _seats[gridId][params.seatId];
        seat.holder = buyer;
        seat.price = SafeCast.toUint96(params.price);
        seat.deposit = SafeCast.toUint96(newDeposit);
        seat.lastTaxTime = uint32(block.timestamp);
        seat.lastPriceChangeTime = uint32(block.timestamp);
        seat.holderSince = uint32(block.timestamp);
        seat.forfeitedAt = 0;

        _holderSeats[buyer][gridId].add(params.seatId);
        _gridHolders[gridId].add(buyer);

        _notifyGovernanceSeatChange(gridId, params.seatId, address(0), buyer);

        emit SeatReclaimedDutch(
            gridId,
            params.seatId,
            buyer,
            seller,
            clearingPrice,
            protocolFee,
            creatorFee,
            penaltyFee,
            sellerReceives
        );
        emit SeatBought(gridId, params.seatId, address(0), buyer, clearingPrice);
        emit PriceUpdated(gridId, params.seatId, 0, params.price);
        emit DepositAdded(gridId, params.seatId, newDeposit);
    }

    function _buyFromCreator(
        uint gridId,
        SeatAcquireParams calldata params,
        address buyer,
        GridConfig storage grid
    ) internal {
        if (params.amount == 0) {
            revert InsufficientDeposit();
        }
        if (buyer == grid.creator) {
            revert CannotBuyOwnSeat();
        }

        _claimForSeat(gridId, params.seatId, grid.creator, grid);

        SeatInfo storage seat = _seats[gridId][params.seatId];
        uint creatorPrice = seat.price;
        if (creatorPrice > params.maxPrice && params.maxPrice != 0) {
            revert PriceExceedsMax();
        }
        if (params.amount < creatorPrice) {
            revert InsufficientPayment();
        }

        uint newDeposit = params.amount - creatorPrice;

        // Protocol seat sale fee on creator sales
        uint protocolFee = (creatorPrice * protocolSeatSaleBps) / BPS;
        uint creatorReceives = creatorPrice - protocolFee;
        protocolSeatSaleFees[gridId] += protocolFee;

        if (creatorReceives > 0) {
            address receiver = _creatorSaleReceiver(gridId);
            _payoutOrEscrow(grid.taxToken, receiver, gridId, creatorReceives);
            _notifyFeeReceiver(receiver, gridId, creatorReceives);
        }

        _reassignSeat(gridId, params.seatId, grid.creator, buyer, params.price, newDeposit, grid);
        seat.seatEverSold = true;

        _markSeatSold(gridId, grid);

        emit SeatBought(gridId, params.seatId, grid.creator, buyer, creatorPrice);
        emit PriceUpdated(gridId, params.seatId, creatorPrice, params.price);
        emit DepositAdded(gridId, params.seatId, newDeposit);
    }

    function _buyout(
        uint gridId,
        SeatAcquireParams calldata params,
        address buyer,
        GridConfig storage grid
    ) internal {
        SeatInfo storage seat = _seats[gridId][params.seatId];
        address oldHolder = seat.holder;
        if (oldHolder == buyer) {
            revert CannotBuyOwnSeat();
        }

        uint currentPrice = seat.price;
        if (currentPrice > params.maxPrice && params.maxPrice != 0) {
            revert PriceExceedsMax();
        }

        _applyTax(gridId, params.seatId, grid);
        if (seat.holder == address(0)) {
            _claimVacantSeat(gridId, params, buyer, grid);
            return;
        }

        if (params.amount < currentPrice) {
            revert InsufficientPayment();
        }
        uint newDeposit = params.amount - currentPrice;
        if (newDeposit == 0) {
            revert InsufficientDeposit();
        }

        // Claim pending yield for old holder
        _claimForSeat(gridId, params.seatId, oldHolder, grid);

        // Seat sale fees: protocol + creator
        uint protocolFee = (currentPrice * protocolSeatSaleBps) / BPS;
        uint creatorFee = (currentPrice * creatorSeatSaleBps) / BPS;
        uint sellerReceives = currentPrice - protocolFee - creatorFee + seat.deposit;
        protocolSeatSaleFees[gridId] += protocolFee;

        _payoutOrEscrow(grid.taxToken, oldHolder, gridId, sellerReceives);
        if (creatorFee > 0) {
            address receiver = _creatorSaleReceiver(gridId);
            _payoutOrEscrow(grid.taxToken, receiver, gridId, creatorFee);
            _notifyFeeReceiver(receiver, gridId, creatorFee);
        }

        _reassignSeat(gridId, params.seatId, oldHolder, buyer, params.price, newDeposit, grid);

        emit SeatBought(gridId, params.seatId, oldHolder, buyer, currentPrice);
        emit PriceUpdated(gridId, params.seatId, currentPrice, params.price);
        emit DepositAdded(gridId, params.seatId, newDeposit);
    }

    function setPrice(
        uint gridId,
        uint seatId,
        uint newPrice
    ) external override nonReentrant gridExists(gridId) whenNotPaused(gridId) {
        if (newPrice == 0) {
            revert PriceMustBePositive();
        }
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder != msg.sender) {
            revert NotSeatHolder();
        }
        if (seat.lastPriceChangeTime > 0 && block.timestamp < seat.lastPriceChangeTime + PRICE_COOLDOWN) {
            revert CooldownActive();
        }

        GridConfig storage grid = _grids[gridId];
        // Creator cannot set price on unsold (initial listing) seats
        if (msg.sender == grid.creator && !seat.seatEverSold) {
            revert NotSeatHolder();
        }
        _applyTax(gridId, seatId, grid);
        if (seat.holder == address(0)) {
            revert SeatNotClaimed();
        }

        uint oldPrice = seat.price;
        seat.price = SafeCast.toUint96(newPrice);
        seat.lastPriceChangeTime = uint32(block.timestamp);
        emit PriceUpdated(gridId, seatId, oldPrice, newPrice);
    }

    /// @notice Top up a seat's tax deposit. PERMISSIONLESS — anyone may
    ///         pay the tax token and credit the seat's holder (canonical
    ///         Harberger "rescue a friend from forfeit" path).
    /// @dev    Tax token is pulled from `msg.sender`; the deposit credit
    ///         lands on the seat (i.e., on the current holder's tax
    ///         buffer). The depositor has no claim on the funds —
    ///         `withdrawDeposit` remains strictly holder-only.
    ///
    ///         Guards:
    ///           - Seat must be claimed (`holder != 0`) both before AND
    ///             after `_applyTax` (forfeit during the call short-
    ///             circuits cleanly).
    ///           - Creator-held unsold seats are tax-exempt; depositing
    ///             on them is rejected because the deposit would just
    ///             sit unused until ownership flipped.
    function addDeposit(
        uint gridId,
        uint seatId,
        uint amount
    ) public virtual override nonReentrant gridExists(gridId) {
        SeatInfo storage seat = _seats[gridId][seatId];
        address holder = seat.holder;
        if (holder == address(0)) {
            revert SeatNotClaimed();
        }

        GridConfig storage grid = _grids[gridId];
        if (holder == grid.creator && !seat.seatEverSold) {
            revert NotSeatHolder();
        }
        _applyTax(gridId, seatId, grid);
        // Re-check: `_applyTax` may have just cleared `holder` via forfeit.
        // Reverting refunds the depositor's gas; their tax token was not
        // yet pulled so no on-chain refund is needed.
        if (seat.holder == address(0)) {
            revert SeatNotClaimed();
        }

        _pullTaxToken(grid.taxToken, msg.sender, amount);
        seat.deposit = SafeCast.toUint96(uint(seat.deposit) + amount);
        emit DepositAdded(gridId, seatId, amount);
    }

    /// @notice Withdraw a balance previously credited to `pendingPayout[token][msg.sender]`.
    function claimPendingPayout(
        address token,
        address to
    ) external nonReentrant returns (uint amount) {
        if (to == address(0)) {
            revert ZeroAddress();
        }
        amount = pendingPayout[token][msg.sender];
        if (amount == 0) {
            revert NothingToWithdraw();
        }
        pendingPayout[token][msg.sender] = 0;
        if (token == address(0)) {
            _sendETH(to, amount);
        } else {
            SafeTransferLib.safeTransfer(token, to, amount);
        }
        emit PayoutClaimed(token, msg.sender, to, amount);
    }

    function withdrawDeposit(
        uint gridId,
        uint seatId,
        uint amount
    ) external override nonReentrant gridExists(gridId) {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder != msg.sender) {
            revert NotSeatHolder();
        }

        GridConfig storage grid = _grids[gridId];
        if (msg.sender == grid.creator && !seat.seatEverSold) {
            revert NotSeatHolder();
        }
        _applyTax(gridId, seatId, grid);
        if (seat.holder == address(0)) {
            revert SeatNotClaimed();
        }
        if (seat.deposit < amount) {
            revert InsufficientBalance();
        }

        seat.deposit = SafeCast.toUint96(uint(seat.deposit) - amount);
        _payoutOrEscrow(grid.taxToken, msg.sender, gridId, amount);
        emit DepositWithdrawn(gridId, seatId, amount);
    }

    function batchManageSeats(
        uint,
        SeatManageOp[] calldata
    ) external pure override {
        revert BatchManageSeatsUnsupported();
    }

    function abandonSeat(
        uint gridId,
        uint seatId
    ) external override nonReentrant gridExists(gridId) {
        SeatInfo storage seat = _seats[gridId][seatId];
        GridConfig storage grid = _grids[gridId];
        bool materialized = seat.holder != address(0) || seat.seatEverSold;

        // Creator abandoning an unmaterialized initial listing: promote
        // directly into Dutch auction state. Skips the intermediate
        // "creator-held materialized" step that lazy seats never enter
        // through normal acquisition (`_acquireSeat` materializes only as
        // a stepping stone to immediate buyer assignment).
        if (!materialized) {
            if (seatId >= grid.totalSeats) {
                revert SeatDoesNotExist();
            }
            if (msg.sender != grid.creator) {
                revert NotSeatHolder();
            }
            seat.price = SafeCast.toUint96(_unpackInitialPrice(gridId, seatId));
            seat.seatEverSold = true;
            seat.forfeitedAt = uint32(block.timestamp);
            // Creator IS the seller for the upcoming Dutch reclaim;
            // record so `_claimVacantSeat` can pay them out (and skip
            // the creator-fee carve-out, mirroring `_buyFromCreator`).
            forfeitedFrom[gridId][seatId] = msg.sender;
            // Seed the seat's claim ledger to the creator baseline so the
            // eventual Dutch reclaim's `_captureStrandedFeesAndSetBaseline`
            // pays only the delta since the last creator-leg flush.
            amountClaimed[gridId][seatId] = _creatorBaseline[gridId];
            unchecked {
                ++grid.seatsMaterialized;
            }
            _markSeatSold(gridId, grid);
            // An unmaterialized seat is conceptually creator-held; the
            // governance hook sees the observable holder transition from
            // `creator` to `0`.
            _notifyGovernanceSeatChange(gridId, seatId, msg.sender, address(0));
            emit SeatAbandoned(gridId, seatId, msg.sender, 0);
            return;
        }

        if (seat.holder != msg.sender) {
            revert NotSeatHolder();
        }

        _collectAdapterYield(gridId);

        if (msg.sender == grid.creator && !seat.seatEverSold) {
            seat.seatEverSold = true;
            _markSeatSold(gridId, grid);
        } else {
            if (seat.lastPriceChangeTime > 0 && block.timestamp < seat.lastPriceChangeTime + PRICE_COOLDOWN) {
                revert CooldownActive();
            }
        }

        _applyTax(gridId, seatId, grid);
        if (seat.holder == address(0)) {
            return;
        }

        _claimForSeat(gridId, seatId, msg.sender, grid);

        uint refund = seat.deposit;

        // Voluntary abandon enters Dutch auction state, the same as a
        // tax-underwater forfeit. Without this, abandoning would hand
        // the seat to the next buyer for free, with the abandoner
        // forfeiting all of `seat.price`'s market value (a footgun,
        // especially as the alternative is to just stop paying tax and
        // wait to be forfeited into a Dutch).
        //
        // `seat.price` is preserved by `_clearSeat` to anchor the decay;
        // we set `forfeitedAt` and snapshot the seller into
        // `forfeitedFrom` so `_claimVacantSeat` routes the clearing
        // price the same way `_buyout` does (protocol + creator +
        // seller). After `forfeitureDuration` the clearing price is 0,
        // so anyone can pick the seat up for free — abandoned seats
        // become free to reclaim once the window has passed.
        seat.forfeitedAt = uint32(block.timestamp);
        forfeitedFrom[gridId][seatId] = msg.sender;

        _clearSeat(gridId, seatId, seat, msg.sender);

        if (refund > 0) {
            _payoutOrEscrow(grid.taxToken, msg.sender, gridId, refund);
        }
        // Emit `SeatForfeited` first so any downstream state machine
        // observes the seat in forfeit state before the abandon
        // metadata event lands. `SeatAbandoned` retained for
        // backward compat (carries the `refund` amount).
        emit SeatForfeited(gridId, seatId, msg.sender);
        emit SeatAbandoned(gridId, seatId, msg.sender, refund);
    }

    function abandonBatch(
        uint gridId,
        uint[] calldata seatIds
    ) external nonReentrant gridExists(gridId) {
        _collectAdapterYield(gridId);

        GridConfig storage grid = _grids[gridId];
        IERC20 taxToken = IERC20(grid.taxToken);

        uint totalRefund;

        for (uint i; i < seatIds.length; ++i) {
            uint seatId = seatIds[i];
            SeatInfo storage seat = _seats[gridId][seatId];
            bool materialized = seat.holder != address(0) || seat.seatEverSold;

            // Creator abandoning an unmaterialized seat: direct-to-Dutch.
            // Same logic as `abandonSeat`'s unmaterialized branch.
            if (!materialized) {
                if (seatId >= grid.totalSeats) {
                    revert SeatDoesNotExist();
                }
                if (msg.sender != grid.creator) {
                    revert NotSeatHolder();
                }
                seat.price = SafeCast.toUint96(_unpackInitialPrice(gridId, seatId));
                seat.seatEverSold = true;
                seat.forfeitedAt = uint32(block.timestamp);
                // Creator IS the seller — see `abandonSeat` for the
                // matching snapshot site.
                forfeitedFrom[gridId][seatId] = msg.sender;
                // Baseline seed — see `abandonSeat` for the rationale.
                amountClaimed[gridId][seatId] = _creatorBaseline[gridId];
                unchecked {
                    ++grid.seatsMaterialized;
                }
                _markSeatSold(gridId, grid);
                _notifyGovernanceSeatChange(gridId, seatId, msg.sender, address(0));
                emit SeatAbandoned(gridId, seatId, msg.sender, 0);
                continue;
            }

            if (seat.holder != msg.sender) {
                revert NotSeatHolder();
            }

            if (msg.sender == grid.creator && !seat.seatEverSold) {
                seat.seatEverSold = true;
                _markSeatSold(gridId, grid);
            } else {
                if (seat.lastPriceChangeTime > 0 && block.timestamp < seat.lastPriceChangeTime + PRICE_COOLDOWN) {
                    revert CooldownActive();
                }
            }

            _applyTax(gridId, seatId, grid);
            if (seat.holder == address(0)) {
                continue;
            }

            // Transfer-first inside `_accumulateFees`: the per-seat yield is
            // sent immediately so `amountClaimed` can be credited only by what
            // actually moved. The previous trailing `_sendYieldCapped`
            // aggregate is intentionally removed — it would double-pay.
            _accumulateFees(
                gridId,
                seatId,
                GridMath.seatAllowance(totalYield[gridId], grid.totalSeats),
                grid.yieldToken,
                msg.sender
            );
            uint seatRefund = seat.deposit;
            totalRefund += seatRefund;

            // Voluntary batch abandon enters Dutch auction state —
            // see `abandonSeat` materialized branch for the full
            // rationale. Mirrors the per-seat function so neither
            // entry point is a footgun.
            seat.forfeitedAt = uint32(block.timestamp);
            forfeitedFrom[gridId][seatId] = msg.sender;

            _clearSeat(gridId, seatId, seat, msg.sender);
            emit SeatForfeited(gridId, seatId, msg.sender);
            emit SeatAbandoned(gridId, seatId, msg.sender, seatRefund);
        }

        if (totalRefund > 0) {
            _payoutOrEscrow(address(taxToken), msg.sender, gridId, totalRefund);
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Zap — Atomic Seat Transfer
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Atomically transfer a seat from one address to another. Only callable by approved zaps.
    ///         Applies pending tax, claims yield for the old holder, returns the old deposit to msg.sender,
    ///         and assigns the seat to the new holder with a new price and deposit (pulled from msg.sender).
    /// @return depositRefund Amount of old holder's deposit returned to the calling zap.
    function transferSeatViaZap(
        uint gridId,
        uint seatId,
        address from,
        address to,
        uint newPrice,
        uint newDeposit
    )
        external
        nonReentrant
        onlyApprovedZap
        gridExists(gridId)
        whenNotPaused(gridId)
        whenNotDeprecated(gridId)
        returns (uint depositRefund)
    {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder != from) {
            revert NotSeatHolder();
        }
        if (to == address(0)) {
            revert ZeroAddress();
        }
        if (to == from) {
            revert CannotBuyOwnSeat();
        }
        if (newPrice == 0) {
            revert PriceMustBePositive();
        }

        _collectAdapterYield(gridId);

        GridConfig storage grid = _grids[gridId];
        _applyTax(gridId, seatId, grid);
        if (seat.holder == address(0)) {
            revert SeatNotClaimed();
        }

        _claimForSeat(gridId, seatId, from, grid);

        depositRefund = seat.deposit;

        _reassignSeat(gridId, seatId, from, to, newPrice, newDeposit, grid);

        address taxToken = grid.taxToken;

        if (newDeposit > 0) {
            _pullTaxToken(taxToken, msg.sender, newDeposit);
        }
        if (depositRefund > 0) {
            _payoutOrEscrow(taxToken, msg.sender, gridId, depositRefund);
        }

        emit SeatTransferred(gridId, seatId, from, to, newPrice);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // IGrid — Yield Claims
    // ═══════════════════════════════════════════════════════════════════════════

    function claimFees(
        uint[] calldata gridIds
    ) external override nonReentrant returns (uint total) {
        // Pull-before-read: collect yield from all adapters first.
        for (uint g; g < gridIds.length; ++g) {
            uint gridId = gridIds[g];
            if (gridId >= nextGridId) {
                continue;
            }
            _collectAdapterYield(gridId);
        }

        // Per-seat transfer-first claim. Each seat is sent its share
        // individually so `amountClaimed` is credited by the exact
        // amount actually transferred — preserving the invariant
        // `Σ amountClaimed[*] ≤ total ETH paid out to seat holders`
        // even when a tail-end balance cap truncates the final transfer.
        for (uint g; g < gridIds.length; ++g) {
            uint gridId = gridIds[g];
            if (gridId >= nextGridId) {
                continue;
            }

            GridConfig storage grid = _grids[gridId];
            uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
            uint[] memory seatIds_ = _holderSeats[msg.sender][gridId].values();

            uint gridTotal;
            for (uint s; s < seatIds_.length; ++s) {
                uint seatId = seatIds_[s];
                gridTotal += _accumulateFees(gridId, seatId, seatAllow, grid.yieldToken, msg.sender);
                _applyTax(gridId, seatId, grid);
            }

            // Creator yield leg — pays the share on still-
            // unmaterialized inventory. Skipped when the caller isn't
            // the creator or nothing unmaterialized remains.
            if (msg.sender == grid.creator) {
                gridTotal += _claimCreatorInventoryLeg(gridId, msg.sender, grid, seatAllow);
            }

            if (gridTotal > 0) {
                emit FeesClaimed(gridId, msg.sender, gridTotal);
                total += gridTotal;
            }
        }
    }

    /// @dev Pay the creator their yield share on still-unmaterialized
    ///      seats and advance `_creatorBaseline[gridId]` by the per-seat
    ///      amount actually sent (floor-divided). Truncation discipline
    ///      matches `_accumulateFees`: any sub-`unmat` dust stays in
    ///      `totalYield` and is reachable on the next call once
    ///      liquidity returns.
    function _claimCreatorInventoryLeg(
        uint gridId,
        address creator,
        GridConfig storage grid,
        uint seatAllow
    ) internal returns (uint sent) {
        uint unmat = uint(grid.totalSeats) - uint(grid.seatsMaterialized);
        if (unmat == 0) {
            return 0;
        }
        uint baseline = _creatorBaseline[gridId];
        if (seatAllow <= baseline) {
            return 0;
        }
        uint perSeat = seatAllow - baseline;
        uint requested = unmat * perSeat;
        sent = _sendYieldCapped(gridId, creator, grid.yieldToken, requested);
        if (sent > 0) {
            // Floor-divide so the contract is never out-of-pocket: any
            // truncated remainder stays in `totalYield` and is recoverable
            // when liquidity is restored (next claim).
            _creatorBaseline[gridId] = baseline + (sent / unmat);
            emit CreatorInventoryYieldClaimed(gridId, creator, sent);
        }
    }

    /// @dev Pull yield from all adapters registered to a grid.
    function _collectAdapterYield(
        uint gridId
    ) internal {
        uint adapterCount = _gridAdapters[gridId].length();
        if (adapterCount == 0) {
            return;
        }

        bytes32[] memory gridAssetHashes = _gridAssets[gridId].values();

        for (uint a; a < adapterCount; ++a) {
            address adapter = _gridAdapters[gridId].at(a);

            // Filter assetHashes belonging to this adapter
            uint count;
            for (uint i; i < gridAssetHashes.length; ++i) {
                if (assetAdapter[gridAssetHashes[i]] == adapter) {
                    count++;
                }
            }
            if (count == 0) {
                continue;
            }

            bytes32[] memory adapterAssets = new bytes32[](count);
            uint idx;
            for (uint i; i < gridAssetHashes.length; ++i) {
                if (assetAdapter[gridAssetHashes[i]] == adapter) {
                    adapterAssets[idx++] = gridAssetHashes[i];
                }
            }

            if (!approvedAdapters[adapter]) {
                continue;
            }

            adapter.call{gas: ADAPTER_COLLECT_GAS_CAP}(
                abi.encodeCall(IYieldAdapter.collectYield, (adapterAssets))
            );
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // IGrid — Tax Operations
    // ═══════════════════════════════════════════════════════════════════════════

    /// @dev Batch `_applyTax` for `pokeTax`. Order is caller-controlled — duplicates waste gas but are safe.
    function _applyTaxBatch(
        uint gridId,
        GridConfig storage grid,
        uint[] calldata seatIds
    ) internal {
        uint len = seatIds.length;
        for (uint i; i < len; ++i) {
            uint seatId = seatIds[i];
            if (seatId >= grid.totalSeats) {
                revert SeatDoesNotExist();
            }

            SeatInfo storage seat = _seats[gridId][seatId];
            if (seat.holder == address(0)) {
                continue;
            }

            uint taxCollected = _applyTax(gridId, seatId, grid);
            if (taxCollected > 0) {
                emit TaxCollected(gridId, seatId, taxCollected);
            }
        }
    }

    function pokeTax(
        uint gridId,
        uint[] calldata seatIds
    ) external override nonReentrant gridExists(gridId) {
        _collectAdapterYield(gridId);

        GridConfig storage grid = _grids[gridId];

        _applyTaxBatch(gridId, grid, seatIds);
    }

    /// @notice Pays the creator-share bucket (`taxRevenue`) to the configured receiver.
    /// @dev Accrued seat tax must be flushed into `taxRevenue` via `pokeTax` or other flows first.
    function withdrawTaxRevenue(
        uint gridId
    ) external override nonReentrant gridExists(gridId) {
        uint amount = taxRevenue[gridId];
        if (amount == 0) {
            revert NothingToWithdraw();
        }

        taxRevenue[gridId] = 0;

        address receiver = _creatorTaxReceiver(gridId);
        _payoutOrEscrow(_grids[gridId].taxToken, receiver, gridId, amount);
        _notifyFeeReceiver(receiver, gridId, amount);
        emit TaxRevenueWithdrawn(gridId, receiver, amount);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Yield Receive
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Receive raw ETH yield attributed to a registered asset.
    ///         Only callable by the adapter that registered the asset.
    /// @dev Not `nonReentrant`: adapters may call this while UGM holds the reentrancy lock
    ///      (e.g. `_collectAdapterYield` during seat flows).
    function receiveYieldETH(
        bytes32 assetHash,
        uint amount
    ) external payable {
        if (msg.sender != assetAdapter[assetHash]) {
            revert NotApprovedAdapter();
        }
        if (msg.value != amount) {
            revert InvalidETHAmount();
        }
        uint gridId = assetToGrid[assetHash];
        if (gridId == 0 && !_gridAssets[0].contains(assetHash)) {
            revert AssetNotInGrid();
        }
        if (_grids[gridId].yieldToken != address(0)) {
            revert WrongYieldToken();
        }
        totalYield[gridId] += amount;
        emit YieldReceived(gridId, assetHash, amount);
    }

    /// @notice Receive ERC20 yield (including flETH/WETH) from adapters.
    ///         Only callable by the adapter that registered the asset.
    /// @dev Not `nonReentrant` for the same reason as `receiveYieldETH`.
    function receiveYieldERC20(
        bytes32 assetHash,
        address token,
        uint amount
    ) external {
        if (msg.sender != assetAdapter[assetHash]) {
            revert NotApprovedAdapter();
        }
        uint gridId = assetToGrid[assetHash];
        if (gridId == 0 && !_gridAssets[0].contains(assetHash)) {
            revert AssetNotInGrid();
        }
        address yt = _grids[gridId].yieldToken;
        if (yt == address(0)) {
            if (token != address(flETH) && token != address(weth)) {
                revert WrongYieldToken();
            }
        } else {
            if (token != yt) {
                revert WrongYieldToken();
            }
        }
        uint balBefore = SafeTransferLib.balanceOf(token, address(this));
        SafeTransferLib.safeTransferFrom(token, msg.sender, address(this), amount);
        uint received = SafeTransferLib.balanceOf(token, address(this)) - balBefore;
        totalYield[gridId] += received;
        emit YieldReceived(gridId, assetHash, received);
    }

    receive() external payable {}

    // ═══════════════════════════════════════════════════════════════════════════
    // IGrid — View Functions
    // ═══════════════════════════════════════════════════════════════════════════

    function gridConfig(
        uint gridId
    )
        external
        view
        override
        returns (
            address creator,
            uint64 createdAt,
            uint16 totalSeats,
            uint16 taxRateBps,
            address taxToken,
            address yieldToken
        )
    {
        GridConfig storage g = _grids[gridId];
        return (g.creator, g.createdAt, g.totalSeats, g.taxRateBps, g.taxToken, g.yieldToken);
    }

    /// @notice Returns whether all seats on a grid have been sold at least once.
    function isGraduated(
        uint gridId
    ) external view returns (bool) {
        return _grids[gridId].graduated;
    }

    /// @notice Auxiliary grid fields not present in `IGrid.gridConfig`.
    /// @dev    Exposes the Dutch auction window, lazy-seat counters and
    ///         graduation flag for indexers and off-chain tooling.
    function gridConfigV22(
        uint gridId
    )
        external
        view
        returns (uint32 forfeitureDuration, uint16 seatsMaterialized, uint16 seatsSold, bool graduated)
    {
        GridConfig storage g = _grids[gridId];
        return (g.forfeitureDuration, g.seatsMaterialized, g.seatsSold, g.graduated);
    }

    function seats(
        uint gridId,
        uint seatId
    ) external view override returns (SeatInfo memory info) {
        if (gridId >= nextGridId) {
            return info;
        }
        SeatInfo storage s = _seats[gridId][seatId];
        bool materialized = s.holder != address(0) || s.seatEverSold;
        if (materialized) {
            return s;
        }
        GridConfig storage grid = _grids[gridId];
        if (seatId >= grid.totalSeats) {
            return info;
        }
        // Synthesize a creator-held SeatInfo at the packed initial price.
        info.holder = grid.creator;
        info.price = SafeCast.toUint96(_unpackInitialPrice(gridId, seatId));
        info.lastTaxTime = uint32(grid.createdAt);
        info.lastPriceChangeTime = uint32(grid.createdAt);
    }

    function holderSeats(
        uint gridId,
        address holder
    ) external view override returns (uint[] memory) {
        return _holderSeats[holder][gridId].values();
    }

    function holderSeatCount(
        uint gridId,
        address holder
    ) external view override returns (uint) {
        return _holderSeats[holder][gridId].length();
    }

    function currentBalance(
        uint gridId,
        uint seatId
    ) external view returns (int) {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder == address(0)) {
            return 0;
        }
        GridConfig storage grid = _grids[gridId];
        // Unsold creator seats are tax-exempt
        if (seat.holder == grid.creator && !seat.seatEverSold) {
            return int(uint(seat.deposit));
        }
        uint elapsed = block.timestamp - seat.lastTaxTime;
        uint tax = GridMath.taxOwed(uint(seat.price), grid.taxRateBps, elapsed);
        return int(uint(seat.deposit)) - int(tax);
    }

    function timeUntilForfeiture(
        uint gridId,
        uint seatId
    ) external view returns (uint) {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder == address(0)) {
            return 0;
        }
        GridConfig storage grid = _grids[gridId];
        if (seat.holder == grid.creator && !seat.seatEverSold) {
            return type(uint).max;
        }
        if (seat.price == 0) {
            return type(uint).max;
        }
        uint tps = GridMath.taxPerSecond(uint(seat.price), grid.taxRateBps);
        if (tps == 0) {
            return type(uint).max;
        }
        int bal = this.currentBalance(gridId, seatId);
        if (bal <= 0) {
            return 0;
        }
        return uint(bal) / tps;
    }

    function cooldownRemaining(
        uint gridId,
        uint seatId
    ) external view returns (uint) {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder == address(0)) {
            return 0;
        }
        return GridMath.cooldownRemaining(seat.lastPriceChangeTime, PRICE_COOLDOWN, block.timestamp);
    }

    function pendingFees(
        uint gridId,
        uint seatId
    ) external view returns (uint) {
        SeatInfo storage seat = _seats[gridId][seatId];
        if (seat.holder == address(0)) {
            return 0;
        }
        GridConfig storage grid = _grids[gridId];
        uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
        uint claimed = amountClaimed[gridId][seatId];
        return seatAllow > claimed ? seatAllow - claimed : 0;
    }

    function pendingFees(
        uint gridId,
        address holder
    ) external view returns (uint total) {
        GridConfig storage grid = _grids[gridId];
        uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
        uint len = _holderSeats[holder][gridId].length();
        for (uint i; i < len; ++i) {
            uint seatId = _holderSeats[holder][gridId].at(i);
            uint claimed = amountClaimed[gridId][seatId];
            if (seatAllow > claimed) {
                total += seatAllow - claimed;
            }
        }
        // Creator's yield share on still-unmaterialized inventory.
        // Lazy materialization leaves those seats out of
        // `_holderSeats[creator]`, so the per-seat loop above misses
        // them — this branch reconstructs the missing slice from
        // `_creatorBaseline`.
        if (holder == grid.creator) {
            uint unmat = uint(grid.totalSeats) - uint(grid.seatsMaterialized);
            if (unmat != 0) {
                uint baseline = _creatorBaseline[gridId];
                if (seatAllow > baseline) {
                    total += unmat * (seatAllow - baseline);
                }
            }
        }
    }

    function gridAdapters(
        uint gridId
    ) external view returns (address[] memory) {
        return _gridAdapters[gridId].values();
    }

    function gridAssets(
        uint gridId
    ) external view returns (bytes32[] memory) {
        return _gridAssets[gridId].values();
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // ITakeoverMigrateable — Migration Interface
    // ═══════════════════════════════════════════════════════════════════════════

    function depositToken(
        uint gridId
    ) external view returns (address) {
        return _grids[gridId].taxToken;
    }

    function deprecateGrid(
        uint gridId
    ) external onlyGuardian gridExists(gridId) {
        gridDeprecated[gridId] = true;
        emit GridDeprecated(gridId);
    }

    function _addBatchInternal(
        uint gridId,
        SeatAcquireParams[] calldata params
    ) internal {
        uint len = params.length;
        if (len == 0) {
            return;
        }

        _collectAdapterYield(gridId);

        GridConfig storage grid = _grids[gridId];

        uint totalAmount;
        for (uint i; i < len; ++i) {
            if (params[i].seatId >= grid.totalSeats) {
                revert SeatDoesNotExist();
            }
            if (params[i].price == 0) {
                revert PriceMustBePositive();
            }
            totalAmount += params[i].amount;
        }

        _pullTaxToken(grid.taxToken, msg.sender, totalAmount);

        for (uint i; i < len; ++i) {
            _acquireSeat(gridId, params[i], msg.sender, grid);
        }
        _holderGrids[msg.sender].add(gridId);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Creator — Withdraw Assets
    // ═══════════════════════════════════════════════════════════════════════════

    function creatorCloseGrid(
        uint gridId
    ) external nonReentrant gridExists(gridId) returns (uint totalDeposit, uint totalFees) {
        GridConfig storage grid = _grids[gridId];
        if (msg.sender != grid.creator) {
            revert NotGridCreator();
        }
        if (_gridAssets[gridId].length() > 0) {
            revert AssetsStillRegistered();
        }
        // Caller must own every seat. Materialised holdings live in
        // `_holderSeats`; unmaterialised seats are still implicitly
        // creator-owned because lazy materialisation never transfers
        // ownership while the seat is unsold.
        uint unmat = uint(grid.totalSeats) - uint(grid.seatsMaterialized);
        if (_holderSeats[msg.sender][gridId].length() + unmat != uint(grid.totalSeats)) {
            revert NotAllSeatsHeld();
        }

        // Pull fresh adapter yield once before settlement so the
        // creator-inventory leg sees the final allowance level.
        _collectAdapterYield(gridId);

        uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);

        // Walk the creator's materialised holdings only — unmaterialised
        // seats are handled by the inventory leg below and have no
        // deposit or per-seat yield ledger to clear.
        uint[] memory matSeats = _holderSeats[msg.sender][gridId].values();
        for (uint i; i < matSeats.length; ++i) {
            uint seatId = matSeats[i];
            SeatInfo storage seat = _seats[gridId][seatId];
            // `_holderSeats` membership implies ownership; a mismatch
            // indicates a bookkeeping bug, fail-fast.
            if (seat.holder != msg.sender) {
                revert NotAllSeatsHeld();
            }
            _applyTax(gridId, seatId, grid);
            if (seat.holder == address(0)) {
                revert NotAllSeatsHeld();
            }
            totalDeposit += seat.deposit;
            // `_accumulateFees` is transfer-first; no trailing aggregate
            // transfer of `totalFees` to avoid double-paying.
            totalFees += _accumulateFees(gridId, seatId, seatAllow, grid.yieldToken, msg.sender);
            _clearSeat(gridId, seatId, seat, msg.sender);
        }

        // Bulk-pay the creator their yield share on the unmaterialised
        // seats and advance `_creatorBaseline[gridId]` proportionally
        // to the amount actually transferred.
        totalFees += _claimCreatorInventoryLeg(gridId, msg.sender, grid, seatAllow);

        gridDeprecated[gridId] = true;

        if (totalDeposit > 0) {
            _payoutOrEscrow(grid.taxToken, msg.sender, gridId, totalDeposit);
        }

        emit GridDeprecated(gridId);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Guardian Functions
    // ═══════════════════════════════════════════════════════════════════════════

    function setGuardian(
        address _new
    ) external onlyGuardian {
        if (_new == address(0)) {
            revert ZeroAddress();
        }
        address old = guardian;
        guardian = _new;
        emit GuardianUpdated(old, _new);
    }

    function pauseGrid(
        uint gridId
    ) external onlyGuardian gridExists(gridId) {
        gridPaused[gridId] = true;
        emit GridPausedEvent(gridId, true);
    }

    function unpauseGrid(
        uint gridId
    ) external onlyGuardian gridExists(gridId) {
        gridPaused[gridId] = false;
        emit GridPausedEvent(gridId, false);
    }

    function pauseGridCreation() external onlyGuardian {
        gridCreationPaused = true;
        emit GridCreationPausedEvent(true);
    }

    function unpauseGridCreation() external onlyGuardian {
        gridCreationPaused = false;
        emit GridCreationPausedEvent(false);
    }

    function setAllowedTaxToken(
        address token,
        bool allowed
    ) external onlyGuardian {
        allowedTaxTokens[token] = allowed;
        emit AllowedTaxTokenUpdated(token, allowed);
    }

    function setProtocolSeatSaleBps(
        uint newBps
    ) external onlyGuardian {
        if (newBps > MAX_PROTOCOL_BPS) {
            revert ProtocolBpsOutOfBounds();
        }
        if (newBps + creatorSeatSaleBps + forfeiturePenaltyBps >= BPS) {
            revert CombinedSeatSaleBpsTooHigh();
        }
        uint old = protocolSeatSaleBps;
        protocolSeatSaleBps = newBps;
        emit ProtocolSeatSaleBpsUpdated(old, newBps);
    }

    function setCreatorSeatSaleBps(
        uint newBps
    ) external onlyGuardian {
        if (newBps > MAX_PROTOCOL_BPS) {
            revert ProtocolBpsOutOfBounds();
        }
        if (protocolSeatSaleBps + newBps + forfeiturePenaltyBps >= BPS) {
            revert CombinedSeatSaleBpsTooHigh();
        }
        uint old = creatorSeatSaleBps;
        creatorSeatSaleBps = newBps;
        emit CreatorSeatSaleBpsUpdated(old, newBps);
    }

    function setProtocolTaxBps(
        uint newBps
    ) external onlyGuardian {
        if (newBps > MAX_PROTOCOL_BPS) {
            revert ProtocolBpsOutOfBounds();
        }
        uint old = protocolTaxBps;
        protocolTaxBps = newBps;
        emit ProtocolTaxBpsUpdated(old, newBps);
    }

    function setGlobalTaxRateBps(
        uint newBps
    ) external onlyGuardian {
        if (newBps < MIN_TAX_RATE || newBps > MAX_TAX_RATE) {
            revert TaxRateOutOfBounds();
        }
        uint old = globalTaxRateBps;
        globalTaxRateBps = newBps;
        emit GlobalTaxRateBpsUpdated(old, newBps);
    }

    function setProtocolFeeReceiver(
        address _receiver
    ) external onlyGuardian {
        if (_receiver == address(0)) {
            revert ZeroAddress();
        }
        address old = protocolFeeReceiver;
        protocolFeeReceiver = _receiver;
        emit ProtocolFeeReceiverUpdated(old, _receiver);
    }

    function setApprovedAdapter(
        address adapter,
        bool approved
    ) external onlyGuardian {
        approvedAdapters[adapter] = approved;
        emit ApprovedAdapterUpdated(adapter, approved);
    }

    function setApprovedZap(
        address zap,
        bool approved
    ) external onlyGuardian {
        approvedZaps[zap] = approved;
        emit ApprovedZapUpdated(zap, approved);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Governance Modules
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Guardian-controlled allowlist of `IGridGovernanceHooks`
    ///         implementations that grid creators may attach. Removing
    ///         a module from the allowlist does NOT clear it from any
    ///         grids — it just silently disables the runtime callback,
    ///         giving guardians a kill-switch without bricking grids.
    function setApprovedGovernanceModule(
        address module,
        bool approved
    ) external onlyGuardian {
        approvedGovernanceModules[module] = approved;
    }

    /// @notice Grid creator attaches (or detaches with address(0)) a
    ///         governance module. The module must be on the guardian's
    ///         allowlist at attach-time; later revocations are handled
    ///         silently by `_notifyGovernanceSeatChange`.
    function setGridGovernanceModule(
        uint gridId,
        address module
    ) external gridExists(gridId) {
        if (msg.sender != _grids[gridId].creator) {
            revert NotGridCreator();
        }
        if (module != address(0) && !approvedGovernanceModules[module]) {
            revert NotApprovedGovernanceModule();
        }
        gridGovernanceModule[gridId] = module;
        emit GridGovernanceModuleSet(gridId, module);
    }

    /// @notice Set custom fee receivers for a grid. Pass address(0) to reset to grid.creator.
    function setGridFeeReceivers(
        uint gridId,
        address taxReceiver,
        address saleReceiver
    ) external gridExists(gridId) {
        if (msg.sender != _grids[gridId].creator) {
            revert NotGridCreator();
        }
        gridCreatorTaxReceiver[gridId] = taxReceiver;
        gridCreatorSaleReceiver[gridId] = saleReceiver;
        emit GridFeeReceiversUpdated(gridId, taxReceiver, saleReceiver);
    }

    function withdrawProtocolTaxFees(
        uint gridId
    ) external nonReentrant gridExists(gridId) {
        uint amount = _withdrawProtocolFees(protocolTaxFees, gridId);
        emit ProtocolTaxFeesWithdrawn(protocolFeeReceiver, gridId, amount);
    }

    function withdrawProtocolSeatSaleFees(
        uint gridId
    ) external nonReentrant gridExists(gridId) {
        uint amount = _withdrawProtocolFees(protocolSeatSaleFees, gridId);
        emit ProtocolSeatSaleFeesWithdrawn(protocolFeeReceiver, gridId, amount);
    }

    function _withdrawProtocolFees(
        mapping(uint => uint) storage feeMap,
        uint gridId
    ) internal returns (uint amount) {
        if (protocolFeeReceiver == address(0)) {
            revert ZeroAddress();
        }
        amount = feeMap[gridId];
        if (amount == 0) {
            revert NothingToWithdraw();
        }
        feeMap[gridId] = 0;
        address token = _grids[gridId].taxToken;
        _payoutOrEscrow(token, protocolFeeReceiver, gridId, amount);
        _notifyFeeReceiver(protocolFeeReceiver, gridId, amount);
    }

    function _notifyFeeReceiver(
        address receiver,
        uint gridId,
        uint amount
    ) internal {
        if (receiver.code.length > 0) {
            try IFeeReceiver(receiver).notifyDeposit(gridId, amount) {}
            catch {
                emit NotifyDepositFailed(receiver, gridId, amount);
            }
        }
    }

    function _creatorTaxReceiver(
        uint gridId
    ) internal view returns (address) {
        address r = gridCreatorTaxReceiver[gridId];
        return r != address(0) ? r : _grids[gridId].creator;
    }

    function _creatorSaleReceiver(
        uint gridId
    ) internal view returns (address) {
        address r = gridCreatorSaleReceiver[gridId];
        return r != address(0) ? r : _grids[gridId].creator;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Internal — Taxation
    // ═══════════════════════════════════════════════════════════════════════════

    function _applyTax(
        uint gridId,
        uint seatId,
        GridConfig storage grid
    ) internal returns (uint taxCollected) {
        SeatInfo storage seat = _seats[gridId][seatId];
        address holder = seat.holder;
        if (holder == address(0)) {
            return 0;
        }
        // Creator is only tax-exempt on unsold seats (initial listing phase)
        if (holder == grid.creator && !seat.seatEverSold) {
            return 0;
        }

        uint elapsed = block.timestamp - seat.lastTaxTime;
        if (elapsed == 0) {
            return 0;
        }

        uint tax = GridMath.taxOwed(uint(seat.price), grid.taxRateBps, elapsed);

        if (seat.deposit >= tax) {
            taxCollected = tax;
            seat.deposit -= uint96(tax);
            // Advance `lastTaxTime` by the EXACT seconds the integer-rounded
            // `tax` represents, not by wall-clock. Wall-clock advancement
            // discards the fractional residue when `taxOwed` rounds down,
            // which lets dust-priced seats (where `taxPerSecond` rounds to
            // zero) sit tax-immune indefinitely under frequent pokes.
            // `secondsConsumed <= elapsed` by construction (double floor-div
            // of `taxOwed`'s formula), so `lastTaxTime` never advances past
            // `block.timestamp`.
            uint consumed = GridMath.secondsConsumed(tax, uint(seat.price), grid.taxRateBps);
            seat.lastTaxTime = uint32(uint(seat.lastTaxTime) + consumed);
        } else {
            taxCollected = seat.deposit;

            // Forfeiture: claim yield for holder, then clear seat.
            // Snapshot the holder so the next Dutch reclaim can route
            // the clearing price back to them, buyout-style.
            //
            // Mark `forfeitedByTax = true` so `_claimVacantSeat`
            // applies the extra `forfeiturePenaltyBps` cut. Voluntary
            // abandons skip this write and so pay only the standard
            // 10% buyout split — incentivising holders to exit
            // cleanly instead of being forcibly cleared.
            _claimForSeat(gridId, seatId, holder, grid);
            seat.forfeitedAt = uint32(block.timestamp);
            forfeitedFrom[gridId][seatId] = holder;
            forfeitedByTax[gridId][seatId] = true;
            _clearSeat(gridId, seatId, seat, holder);
            emit SeatForfeited(gridId, seatId, holder);
        }

        if (taxCollected > 0) {
            // Split: creator share (80% default) + protocol share (20% default)
            uint protocolShare = (taxCollected * protocolTaxBps) / BPS;
            uint creatorShare = taxCollected - protocolShare;
            taxRevenue[gridId] += creatorShare;
            protocolTaxFees[gridId] += protocolShare;
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Internal — Fee Accounting
    // ═══════════════════════════════════════════════════════════════════════════

    /// @dev Transfer-first: `amountClaimed` is incremented by what was actually
    ///      sent, not by the requested `pending`. If `_sendYieldCapped`
    ///      truncates because the contract is short on yield-token liquidity,
    ///      the unsent portion stays claimable on the next call rather than
    ///      being permanently lost.
    function _accumulateFees(
        uint gridId,
        uint seatId,
        uint seatAllow,
        address yieldToken,
        address recipient
    ) internal returns (uint sent) {
        uint claimed = amountClaimed[gridId][seatId];
        if (seatAllow <= claimed) {
            return 0;
        }
        uint pending = seatAllow - claimed;
        sent = _sendYieldCapped(gridId, recipient, yieldToken, pending);
        if (sent > 0) {
            amountClaimed[gridId][seatId] = claimed + sent;
        }
    }

    function _claimForSeat(
        uint gridId,
        uint seatId,
        address holder,
        GridConfig storage grid
    ) internal {
        uint seatAllow = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
        uint claimed = amountClaimed[gridId][seatId];
        if (seatAllow <= claimed) {
            return;
        }
        uint pending = seatAllow - claimed;
        uint sent = _sendYieldCapped(gridId, holder, grid.yieldToken, pending);
        if (sent > 0) {
            amountClaimed[gridId][seatId] = claimed + sent;
        }
    }

    function _captureStrandedFeesAndSetBaseline(
        uint gridId,
        uint seatId,
        GridConfig storage grid
    ) internal {
        uint currentAllowance = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);
        uint previousClaimed = amountClaimed[gridId][seatId];
        // Default: when there is nothing to send (no creator) we still rebase the
        // seat to the current allowance so the new holder doesn't inherit the
        // prior holder's pending.
        uint newClaimed = currentAllowance;
        if (currentAllowance > previousClaimed && grid.creator != address(0)) {
            uint stranded = currentAllowance - previousClaimed;
            uint sent = _sendYieldCapped(gridId, grid.creator, grid.yieldToken, stranded);
            // Only credit the portion that actually moved out. Anything we
            // failed to send remains pending and can be swept later when the
            // contract is solvent again.
            newClaimed = previousClaimed + sent;
        }
        amountClaimed[gridId][seatId] = newClaimed;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Internal — Seat Lifecycle
    // ═══════════════════════════════════════════════════════════════════════════

    /// @dev Notify the per-grid governance module of a seat-holder change.
    ///      Silently no-ops if no module is set, the grid is paused, the
    ///      module's approval has been revoked since attach, or the module
    ///      has no code. Uses `GOVERNANCE_HOOK_GAS_CAP` with revert-data
    ///      bubbling so policy modules can still block buyers while limiting
    ///      grief gas. On hard failure with empty return data, reverts with
    ///      `GovernanceCallFailed`.
    function _notifyGovernanceSeatChange(
        uint gridId,
        uint seatId,
        address oldHolder,
        address newHolder
    ) internal {
        if (oldHolder == newHolder) {
            return;
        }
        if (gridPaused[gridId]) {
            return;
        }
        address module = gridGovernanceModule[gridId];
        if (module == address(0)) {
            return;
        }
        if (!approvedGovernanceModules[module]) {
            return;
        }
        (bool ok, bytes memory ret) = module.call{gas: GOVERNANCE_HOOK_GAS_CAP}(
            abi.encodeCall(IGridGovernanceHooks.onSeatHolderChange, (gridId, seatId, oldHolder, newHolder))
        );
        if (!ok) {
            if (ret.length > 0) {
                assembly ("memory-safe") {
                    revert(add(ret, 0x20), mload(ret))
                }
            }
            revert GovernanceCallFailed();
        }
    }

    function _clearSeat(
        uint gridId,
        uint seatId,
        SeatInfo storage seat,
        address holder
    ) internal virtual {
        _holderSeats[holder][gridId].remove(seatId);
        _cleanupHolderGrid(holder, gridId);
        seat.holder = address(0);
        // seat.price intentionally PRESERVED across clears so the Dutch
        // auction can decay from the holder's last self-assessed price.
        // Both forfeit entry points (`_applyTax` tax-underwater forfeit
        // and the materialized branch of `abandonSeat`/`abandonBatch`)
        // write `forfeitedAt` immediately before calling here, anchoring
        // the decay window. The next assignment (`_claimVacantSeat` /
        // `_reassignSeat`) overwrites both `price` and `forfeitedAt`.
        seat.deposit = 0;
        seat.lastTaxTime = 0;
        seat.lastPriceChangeTime = 0;
        seat.holderSince = 0;

        _notifyGovernanceSeatChange(gridId, seatId, holder, address(0));
    }

    function _reassignSeat(
        uint gridId,
        uint seatId,
        address oldHolder,
        address newHolder,
        uint newPrice,
        uint newDeposit,
        GridConfig storage grid
    ) internal {
        _holderSeats[oldHolder][gridId].remove(seatId);
        _cleanupHolderGrid(oldHolder, gridId);

        SeatInfo storage seat = _seats[gridId][seatId];
        seat.holder = newHolder;
        seat.price = SafeCast.toUint96(newPrice);
        seat.deposit = SafeCast.toUint96(newDeposit);
        seat.lastTaxTime = uint32(block.timestamp);
        seat.lastPriceChangeTime = uint32(block.timestamp);
        seat.holderSince = uint32(block.timestamp);
        seat.forfeitedAt = 0;
        // Defensive: any reassignment path (buyout, buyFromCreator,
        // zap) implicitly resolves an outstanding Dutch window.
        // Unconditional `delete` — SSTORE of 0 to an already-0 slot
        // is a no-op (gas refund, no extra cost) and saves a SLOAD
        // + branch in bytecode.
        delete forfeitedFrom[gridId][seatId];
        delete forfeitedByTax[gridId][seatId];

        amountClaimed[gridId][seatId] = GridMath.seatAllowance(totalYield[gridId], grid.totalSeats);

        _holderSeats[newHolder][gridId].add(seatId);
        _gridHolders[gridId].add(newHolder);
        _holderGrids[newHolder].add(gridId);

        _notifyGovernanceSeatChange(gridId, seatId, oldHolder, newHolder);
    }

    function _cleanupHolderGrid(
        address holder,
        uint gridId
    ) internal {
        if (_holderSeats[holder][gridId].length() == 0) {
            _holderGrids[holder].remove(gridId);
            _gridHolders[gridId].remove(holder);
        }
    }

    function _markSeatSold(
        uint gridId,
        GridConfig storage grid
    ) internal {
        unchecked {
            ++grid.seatsSold;
        }
        if (grid.seatsSold == grid.totalSeats && !grid.graduated) {
            grid.graduated = true;
            emit Graduated(gridId);
        }
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Internal — Dutch Auction Pricing
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Current Dutch-auction clearing price for a forfeited seat.
    ///         Returns 0 for live seats and for seats whose decay window
    ///         has elapsed.
    /// @dev    Linear decay from `seat.price` (the forfeited holder's
    ///         last self-assessed price) down to 0 over
    ///         `grid.forfeitureDuration`. Indexers should treat the
    ///         emitted `SeatBought.price` on a vacant claim as the
    ///         clearing price actually paid.
    function dutchAuctionPrice(
        uint gridId,
        uint seatId
    ) external view gridExists(gridId) returns (uint) {
        return _dutchPrice(gridId, seatId, _grids[gridId]);
    }

    /// @notice The seller for the next Dutch reclaim of `seatId`.
    /// @dev    Set on every forfeit entry point; cleared on the next
    ///         seat assignment. `address(0)` indicates either no
    ///         active Dutch window, or a voluntarily abandoned seat
    ///         whose reclaim is free.
    function _dutchPrice(
        uint gridId,
        uint seatId,
        GridConfig storage grid
    ) internal view returns (uint) {
        SeatInfo storage seat = _seats[gridId][seatId];
        uint forfeitedAt = uint(seat.forfeitedAt);
        if (forfeitedAt == 0) {
            return 0;
        }
        uint duration = uint(grid.forfeitureDuration);
        uint elapsed = block.timestamp - forfeitedAt;
        if (duration == 0 || elapsed >= duration) {
            return 0;
        }
        return (uint(seat.price) * (duration - elapsed)) / duration;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Internal — ETH Transfers
    // ═══════════════════════════════════════════════════════════════════════════

    function _ethBalance() internal returns (uint) {
        return address(this).balance + flETH.balanceOf(address(this)) + weth.balanceOf(address(this));
    }

    function _sendYieldCapped(
        uint gridId,
        address to,
        address yieldToken,
        uint amount
    ) internal returns (uint) {
        if (amount == 0) {
            return 0;
        }
        if (yieldToken == address(0)) {
            uint bal = _ethBalance();
            if (amount > bal) {
                emit YieldBalanceCapped(gridId, to, amount, bal);
                amount = bal;
            }
            if (amount > 0) {
                _sendETH(to, amount);
            }
        } else {
            uint bal = IERC20(yieldToken).balanceOf(address(this));
            if (amount > bal) {
                emit YieldBalanceCapped(gridId, to, amount, bal);
                amount = bal;
            }
            if (amount > 0) {
                _payoutOrEscrow(yieldToken, to, gridId, amount);
            }
        }
        return amount;
    }

    /// @dev Sends ETH to recipient. Unwraps flETH then WETH if raw ETH is insufficient.
    function _sendETH(
        address to,
        uint amount
    ) internal {
        if (amount == 0) {
            return;
        }
        uint ethBal = address(this).balance;
        if (ethBal < amount) {
            uint deficit = amount - ethBal;
            uint flBal = flETH.balanceOf(address(this));
            if (flBal > 0) {
                uint unwrapFl = deficit > flBal ? flBal : deficit;
                flETH.withdraw(unwrapFl);
                deficit = amount - address(this).balance;
            }
            if (deficit > 0) {
                uint wBal = weth.balanceOf(address(this));
                if (wBal > 0) {
                    uint unwrapW = deficit > wBal ? wBal : deficit;
                    weth.withdraw(unwrapW);
                }
            }
        }
        uint sendable = address(this).balance;
        if (amount > sendable) {
            amount = sendable;
        }
        if (amount > 0) {
            SafeTransferLib.forceSafeTransferETH(to, amount);
        }
    }

    /// @dev Attempt ERC20 transfer; on failure credit `pendingPayout` (H-01).
    ///      Callers always pass a non-zero ERC20 `token` and non-zero `user`;
    ///      the only ETH payout path (`_yieldClaim`) calls `_sendETH` directly.
    function _payoutOrEscrow(address token, address user, uint gridId, uint amount) internal {
        if (amount == 0) {
            return;
        }
        if (_trySafeTransfer(token, user, amount)) {
            return;
        }
        pendingPayout[token][user] += amount;
        emit PayoutEscrowed(token, user, gridId, amount);
    }

    /// @dev Pulls `amount` of ERC20 `token` from `from` into this contract,
    ///      reverting on fee-on-transfer / rebasing tokens (M-01).
    function _pullTaxToken(address token, address from, uint amount) internal {
        uint balBefore = SafeTransferLib.balanceOf(token, address(this));
        SafeTransferLib.safeTransferFrom(token, from, address(this), amount);
        if (SafeTransferLib.balanceOf(token, address(this)) - balBefore != amount) {
            revert TaxTokenShortfall();
        }
    }

    /// @dev Solady-style inline-asm `transfer(address,uint256)` returning a bool.
    ///      Returns false on revert, missing/short return data, or `false` return;
    ///      tolerates USDT-style empty returns when `call` succeeded. Never reverts.
    function _trySafeTransfer(address token, address to, uint amount) internal returns (bool ok) {
        assembly ("memory-safe") {
            mstore(0x14, to)
            mstore(0x34, amount)
            mstore(0x00, 0xa9059cbb000000000000000000000000) // transfer(address,uint256)
            let success := call(gas(), token, 0, 0x10, 0x44, 0x00, 0x20)
            ok := and(eq(mload(0x00), 1), success)
            if iszero(ok) {
                ok := lt(or(iszero(extcodesize(token)), returndatasize()), success)
            }
            mstore(0x34, 0)
        }
    }

}
