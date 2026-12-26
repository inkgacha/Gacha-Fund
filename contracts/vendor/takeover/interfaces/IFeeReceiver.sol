// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/// @notice Minimal callback interface for attributing deposited fees to a specific grid.
interface IFeeReceiver {
    function notifyDeposit(uint256 gridId, uint256 amount) external;
}
