// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Optional per-grid hooks for governance (e.g. voting power). Reverts propagate to the caller.
interface IGridGovernanceHooks {
    function onSeatHolderChange(
        uint256 gridId,
        uint256 seatId,
        address oldHolder,
        address newHolder
    ) external;
}
