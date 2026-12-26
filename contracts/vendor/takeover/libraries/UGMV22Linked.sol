// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {EnumerableSet} from "@openzeppelin/contracts/utils/structs/EnumerableSet.sol";
import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";

import {GridConfig, CreateGridParams} from "src/libraries/UGMV22Types.sol";

/// @title UGMV22Linked
/// @author takeover.fun
/// @notice External library housing single-call-site code paths for
///         `UnifiedGridManagerV22` so the main contract fits under
///         EIP-170. Functions are declared `public` so the library is
///         deployed separately and called via `DELEGATECALL`; storage
///         references are passed explicitly so the library executes
///         against the calling contract's slots and emits logs as the
///         caller.
library UGMV22Linked {
    using EnumerableSet for EnumerableSet.AddressSet;
    using EnumerableSet for EnumerableSet.UintSet;

    // Validation bounds for `createGrid`. Kept in lockstep with the
    // matching constants in `UnifiedGridManagerV22`.
    uint16 internal constant MIN_TOTAL_SEATS = 4;
    uint16 internal constant MAX_TOTAL_SEATS = 1024;
    uint16 internal constant MIN_TAX_RATE = 100;
    uint16 internal constant MAX_TAX_RATE = 1_000;
    uint32 internal constant DEFAULT_FORFEITURE_DURATION = 10 minutes;
    uint32 internal constant MAX_FORFEITURE_DURATION = 30 days;

    // Events emitted from this library run under DELEGATECALL so the log
    // emitter is the calling contract; the topic hashes are identical.
    event GridCreated(uint indexed gridId, address indexed creator);
    event GridPricesInitialized(uint indexed gridId, uint128[] prices);

    // Errors mirrored from the main contract so library reverts surface
    // the same selectors callers already handle.
    error TaxTokenNotAllowed();
    error YieldTokenNotAllowed();
    error InvalidTotalSeats();
    error InvalidSeatPricesLength();
    error TaxRateOutOfBounds();
    error ForfeitureDurationOutOfBounds();

    // ─── createGrid ────────────────────────────────────────────────────────

    /// @notice Validate `params`, allocate `gridId = nextGridIdSnapshot`,
    ///         write the `GridConfig` slot, pack initial prices
    ///         two-per-slot, register the creator in the holder/grid
    ///         bookkeeping, and emit `GridCreated` + `GridPricesInitialized`.
    /// @dev    The caller is responsible for incrementing its own
    ///         `nextGridId` counter after this returns.
    function createGrid(
        mapping(uint => GridConfig) storage grids,
        mapping(uint => mapping(uint => uint)) storage packedInitialPrices,
        mapping(address => EnumerableSet.UintSet) storage holderGrids,
        mapping(uint => EnumerableSet.AddressSet) storage gridHolders,
        mapping(address => bool) storage allowedTaxTokens,
        address flETHAddr,
        address wethAddr,
        uint16 globalTaxRateBps,
        uint nextGridIdSnapshot,
        address creator,
        CreateGridParams calldata params
    ) public returns (uint gridId) {
        if (!allowedTaxTokens[params.taxToken]) {
            revert TaxTokenNotAllowed();
        }
        if (params.yieldToken == flETHAddr || params.yieldToken == wethAddr) {
            revert YieldTokenNotAllowed();
        }

        uint16 seatCount = params.totalSeats;
        if (seatCount < MIN_TOTAL_SEATS || seatCount > MAX_TOTAL_SEATS) {
            revert InvalidTotalSeats();
        }
        if (params.initialPrices.length != seatCount) {
            revert InvalidSeatPricesLength();
        }

        uint16 taxRate = params.taxRateBps;
        if (taxRate == 0) {
            taxRate = globalTaxRateBps;
        }
        if (taxRate < MIN_TAX_RATE || taxRate > MAX_TAX_RATE) {
            revert TaxRateOutOfBounds();
        }

        uint32 forfeitDur = params.forfeitureDuration;
        if (forfeitDur == 0) {
            forfeitDur = DEFAULT_FORFEITURE_DURATION;
        }
        if (forfeitDur > MAX_FORFEITURE_DURATION) {
            revert ForfeitureDurationOutOfBounds();
        }

        gridId = nextGridIdSnapshot;

        grids[gridId] = GridConfig({
            creator: creator,
            createdAt: uint64(block.timestamp),
            totalSeats: seatCount,
            taxRateBps: taxRate,
            taxToken: params.taxToken,
            yieldToken: params.yieldToken,
            graduated: false,
            forfeitureDuration: forfeitDur,
            seatsMaterialized: 0,
            seatsSold: 0
        });

        // Pack initial prices two-per-slot. No per-seat SSTORE — seats are
        // materialized lazily on first acquire/abandon.
        uint128[] calldata prices = params.initialPrices;
        uint len = prices.length;
        for (uint i; i < len; i += 2) {
            uint128 lo = prices[i];
            uint128 hi = i + 1 < len ? prices[i + 1] : 0;
            // Each price must fit in `uint96` because `SeatInfo.price` is
            // `uint96`. Without this guard a price > `uint96.max` would
            // silently pack and revert SafeCast on the first read.
            SafeCast.toUint96(uint(lo));
            SafeCast.toUint96(uint(hi));
            packedInitialPrices[gridId][i >> 1] = (uint(hi) << 128) | uint(lo);
        }

        holderGrids[creator].add(gridId);
        gridHolders[gridId].add(creator);

        emit GridCreated(gridId, creator);
        emit GridPricesInitialized(gridId, prices);
    }
}
