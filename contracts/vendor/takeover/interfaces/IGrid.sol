// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/**
 * @title IGrid — Harberger Yield Grid Interface
 * @notice Minimal interface for Harberger-taxed fractional yield vaults.
 *         A grid partitions yield from one or more assets into N independently
 *         owned, continuously contestable seats. Seat holders self-assess a price
 *         and pay a periodic tax; anyone can buy out a seat at the posted price.
 *
 *         Implementations may add protocol-specific logic (access control,
 *         governance, migration) on top.
 */
interface IGrid {
    // ═══════════════════════════════════════════════════════════════════════════
    // Structs
    // ═══════════════════════════════════════════════════════════════════════════

    struct SeatInfo {
        address holder; // 20 bytes ─┐
        uint96 price; // 12 bytes   ┘ slot 1 (32)
        uint96 deposit; // 12 bytes ─┐
        uint32 lastTaxTime; //  4 bytes  │
        uint32 lastPriceChangeTime; //  4 bytes  │
        uint32 holderSince; //  4 bytes  │
        uint32 forfeitedAt; //  4 bytes  │
        bool seatEverSold; //  1 byte   ┘ slot 2 (29)
    }

    struct SeatAcquireParams {
        uint seatId;
        uint price;
        uint maxPrice;
        uint amount;
    }

    /// @notice Kind of seat update in a batch (deposit / price).
    enum SeatManageKind {
        AddDeposit,
        WithdrawDeposit,
        SetPrice
    }

    /// @notice One operation in `batchManageSeats` for a single seat.
    /// @dev For `AddDeposit` / `WithdrawDeposit`, `amount` is used; for `SetPrice`, `newPrice` is used.
    struct SeatManageOp {
        uint seatId;
        SeatManageKind kind;
        uint amount;
        uint newPrice;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // Grid Lifecycle
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Returns the configuration for a grid.
    function gridConfig(
        uint gridId
    )
        external
        view
        returns (
            address creator,
            uint64 createdAt,
            uint16 totalSeats,
            uint16 taxRateBps,
            address taxToken,
            address yieldToken
        );

    /// @notice Returns the state of a specific seat.
    function seats(
        uint gridId,
        uint seatId
    ) external view returns (SeatInfo memory);

    // ═══════════════════════════════════════════════════════════════════════════
    // Seat Operations
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Acquire or buy out one or more seats on a grid.
    function addBatch(
        uint gridId,
        SeatAcquireParams[] calldata params
    ) external;

    /// @notice Update the self-assessed price of a seat. Subject to cooldown.
    function setPrice(
        uint gridId,
        uint seatId,
        uint newPrice
    ) external;

    /// @notice Add to the tax deposit for a seat.
    function addDeposit(
        uint gridId,
        uint seatId,
        uint amount
    ) external;

    /// @notice Withdraw from the tax deposit for a seat.
    function withdrawDeposit(
        uint gridId,
        uint seatId,
        uint amount
    ) external;

    /// @notice Apply many add-deposit, withdraw-deposit, or set-price updates on one grid in one tx.
    ///         Operations run in array order; semantics match calling the single-seat functions
    ///         sequentially (same tax application, hooks, cooldown, and pause rules).
    function batchManageSeats(
        uint gridId,
        SeatManageOp[] calldata ops
    ) external;

    /// @notice Voluntarily abandon a seat. Returns remaining deposit to holder.
    function abandonSeat(
        uint gridId,
        uint seatId
    ) external;

    // ═══════════════════════════════════════════════════════════════════════════
    // Yield and Tax
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Claim accumulated yield across one or more grids.
    function claimFees(
        uint[] calldata gridIds
    ) external returns (uint total);

    /// @notice Apply pending tax to specified seats. Permissionless.
    function pokeTax(
        uint gridId,
        uint[] calldata seatIds
    ) external;

    /// @notice Transfer accumulated tax revenue to the grid's configured receiver.
    function withdrawTaxRevenue(uint gridId) external;

    // ═══════════════════════════════════════════════════════════════════════════
    // View Functions
    // ═══════════════════════════════════════════════════════════════════════════

    /// @notice Returns the seat IDs held by a specific address on a grid.
    function holderSeats(
        uint gridId,
        address holder
    ) external view returns (uint[] memory);

    /// @notice Returns the number of seats held by a specific address on a grid.
    function holderSeatCount(
        uint gridId,
        address holder
    ) external view returns (uint);

    // ═══════════════════════════════════════════════════════════════════════════
    // Events — Canonical Indexer Schema
    // ═══════════════════════════════════════════════════════════════════════════

    event GridCreated(uint indexed gridId, address indexed creator);

    event SeatBought(
        uint indexed gridId, uint indexed seatId, address oldHolder, address indexed newHolder, uint price
    );

    event PriceUpdated(uint indexed gridId, uint indexed seatId, uint oldPrice, uint newPrice);

    event GridPricesInitialized(uint indexed gridId, uint128[] prices);

    event DepositAdded(uint indexed gridId, uint indexed seatId, uint amount);

    event DepositWithdrawn(uint indexed gridId, uint indexed seatId, uint amount);

    event SeatAbandoned(uint indexed gridId, uint indexed seatId, address indexed holder, uint refund);

    event SeatForfeited(uint indexed gridId, uint indexed seatId, address indexed holder);

    event FeesClaimed(uint indexed gridId, address indexed holder, uint amount);

    event TaxCollected(uint indexed gridId, uint indexed seatId, uint amount);

    event TaxRevenueWithdrawn(uint indexed gridId, address indexed receiver, uint amount);

    event SeatTransferred(uint indexed gridId, uint indexed seatId, address indexed from, address to, uint newPrice);

    // ═══════════════════════════════════════════════════════════════════════════
    // Errors
    // ═══════════════════════════════════════════════════════════════════════════

    error GridDoesNotExist();
    error SeatDoesNotExist();
    error SeatAlreadyClaimed();
    error SeatNotClaimed();
    error NotSeatHolder();
    error CannotBuyOwnSeat();
    error PriceMustBePositive();
    error PriceExceedsMax();
    error InsufficientPayment();
    error InsufficientDeposit();
    error InsufficientBalance();
    error CooldownActive();
    error GridPaused();
    error GridIsDeprecated();

    /// @dev Legacy UGM implementations that do not support batched seat ops.
    error BatchManageSeatsUnsupported();
}
