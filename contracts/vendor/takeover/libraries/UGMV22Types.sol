// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Shared struct definitions used by `UnifiedGridManagerV22` and
///         `UGMV22Linked`. Storage layout below is observable to
///         off-chain indexers — change with care.

/// @dev Per-grid configuration. Storage layout (3 slots):
///        slot 0: creator(20) + createdAt(8) + totalSeats(2) + taxRateBps(2)        — 32/32
///        slot 1: taxToken(20)                                                       — 20/32
///        slot 2: yieldToken(20) + graduated(1) + forfeitureDuration(4)
///                + seatsMaterialized(2) + seatsSold(2)                              — 29/32
struct GridConfig {
    address creator;
    uint64 createdAt;
    uint16 totalSeats;
    uint16 taxRateBps;
    address taxToken;
    address yieldToken;
    bool graduated;
    /// @dev Linear Dutch decay window (seconds) for tax-underwater
    ///      forfeitures. Set per-grid at `createGrid`; 0 falls back to
    ///      `DEFAULT_FORFEITURE_DURATION`. Capped at `MAX_FORFEITURE_DURATION`.
    uint32 forfeitureDuration;
    /// @dev Count of seats lazily materialized into `_seats` so far.
    ///      Goes up on first acquisition / abandon / explicit
    ///      materialization; never decreases.
    uint16 seatsMaterialized;
    /// @dev Count of seats sold out of creator hands at least once
    ///      (i.e. `seatEverSold` flipped to true).
    uint16 seatsSold;
}

struct CreateGridParams {
    uint16 taxRateBps;
    uint16 totalSeats;
    /// @dev Per-grid Dutch decay window. 0 -> `DEFAULT_FORFEITURE_DURATION`.
    ///      Capped at `MAX_FORFEITURE_DURATION`.
    uint32 forfeitureDuration;
    address taxToken;
    address yieldToken;
    /// @dev Initial creator-set listing prices, one per seat. Length
    ///      MUST equal `totalSeats`. Stored packed two-per-slot in
    ///      `_packedInitialPrices` (no per-seat SSTORE).
    uint128[] initialPrices;
}
