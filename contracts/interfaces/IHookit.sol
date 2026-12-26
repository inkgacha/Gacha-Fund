// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @dev The parts of Hookit (hookit.fun, Ink) that InkGacha uses.
interface IHookitFactory {
    function tokenLaunchId(address token) external view returns (uint256);
}

interface IHookitEscrow {
    function balanceOf(address account, address currency) external view returns (uint256);
    function claimAll(address[] calldata currencies) external;
}

struct Hop {
    address factory;
    uint256 id;
    uint8 market;
    uint160 sqrtPriceLimitX96;
}

interface IHookitRouter {
    function swapExactIn(
        address currencyIn,
        address currencyOut,
        uint256 amountIn,
        uint256 minOut,
        Hop[] calldata hops,
        address recipient,
        address hint,
        uint256 deadline
    ) external payable returns (uint256 amountOut);
}
