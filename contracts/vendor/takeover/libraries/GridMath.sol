// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/**
 * @title GridMath
 * @notice Pure math helpers for Harberger taxation and anti-snipe waterfall.
 * @dev Helpers stay `internal` so they inline into callers; `public` library
 *      functions increased `UnifiedGridManagerV23` bytecode vs inlining (EIP-170).
 */
library GridMath {
    uint256 internal constant ONE_WEEK = 1 weeks;
    uint256 internal constant BPS = 10_000;

    /// @notice Tax owed for a period: price * taxRateBps * elapsed / (oneWeek * BPS)
    function taxOwed(uint256 price, uint256 taxRateBps, uint256 elapsed) internal pure returns (uint256) {
        return (price * taxRateBps * elapsed) / (ONE_WEEK * BPS);
    }

    /// @notice Tax consumed per second.
    function taxPerSecond(uint256 price, uint256 taxRateBps) internal pure returns (uint256) {
        return (price * taxRateBps) / (ONE_WEEK * BPS);
    }

    /// @notice Inverse of `taxOwed`: given a collected `tax`, returns the
    ///         number of seconds that tax represents at the given price and
    ///         rate. Callers use this to advance `lastTaxTime` by the exact
    ///         consumed duration instead of wall-clock, preserving
    ///         fractional tax accumulation for dust-priced seats (where
    ///         `taxOwed` rounds to zero across short elapsed intervals).
    function secondsConsumed(uint256 tax, uint256 price, uint256 taxRateBps)
        internal
        pure
        returns (uint256)
    {
        if (price == 0 || taxRateBps == 0) return 0;
        return (tax * ONE_WEEK * BPS) / (price * taxRateBps);
    }

    /// @notice Seconds remaining in price-change cooldown.
    function cooldownRemaining(
        uint256 lastChangeTime,
        uint256 cooldownPeriod,
        uint256 currentTime
    ) internal pure returns (uint256) {
        if (lastChangeTime == 0) return 0;
        uint256 end = lastChangeTime + cooldownPeriod;
        if (currentTime >= end) return 0;
        return end - currentTime;
    }

    /// @notice Per-seat yield allowance: totalYield / totalSeats.
    function seatAllowance(uint256 totalYield, uint256 totalSeats) internal pure returns (uint256) {
        if (totalSeats == 0) return 0;
        return totalYield / totalSeats;
    }
}
