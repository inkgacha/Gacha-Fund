// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

/**
 * @title IYieldAdapter
 * @notice Standard interface for yield adapters that bridge external yield sources
 *         into the UnifiedGridManager. Every adapter (Flaunch, LP, future sources)
 *         must implement this so UGM can pull yield atomically before fee reads.
 */
interface IYieldAdapter {
    /// @notice Collect pending yield for the given assets and push it to UGM
    ///         via receiveYieldETH / receiveYieldERC20.
    /// @dev    Called by UGM inside claimFees to restore the pull-before-read
    ///         pattern from TSFM. Must be idempotent (no-op if nothing to collect).
    /// @param  assetHashes The asset identifiers to collect yield for.
    function collectYield(bytes32[] calldata assetHashes) external;

    /// @notice Estimated pending yield for a single asset, denominated in the
    ///         grid's yieldToken. Implementations that cannot convert on-chain
    ///         (e.g. LP with two fee tokens) may return a best-effort estimate
    ///         or the raw value of the primary fee token.
    /// @param  assetHash The asset identifier.
    /// @return yieldAmount Estimated yield in yieldToken units.
    function pendingYield(bytes32 assetHash) external view returns (uint256 yieldAmount);
}
