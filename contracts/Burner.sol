// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {Hop, IHookitRouter} from "./interfaces/IHookit.sol";
import {HookitYield} from "./HookitYield.sol";

interface IVaultForBurner {
    function releaseBuyback() external returns (uint256, uint256);
}

/// @title Burner
/// @notice Swaps card money for the coin on Hookit and sends the coin to the dead address, in one
///         transaction that anyone can start. Nothing here can send funds anywhere else.
/// @dev    `minOut` comes from the caller, so on its own it does not stop a caller from pushing the
///         price first. What stops that is size: each burn is capped and burns are spaced out, so the
///         fees on the push (at least 1% each way on Hookit) cost more than it could bring in, as long
///         as the cap is small next to the pool. Pick the caps with that in mind.
contract Burner is Ownable, ReentrancyGuard {
    using SafeERC20 for IERC20;

    address public constant DEAD = 0x000000000000000000000000000000000000dEaD;
    uint256 public constant COOLDOWN = 5 minutes;
    /// @dev HookitRouterV3's id for "wrap or unwrap ETH".
    uint256 private constant WRAP_HOP = type(uint256).max;

    IERC20 public immutable usdc;
    IVaultForBurner public immutable vault;
    IHookitRouter public immutable router;
    HookitYield public immutable coinDesk;
    uint256 public immutable maxUsdcPerBurn;
    uint256 public immutable maxEthPerBurn;

    /// @notice Index of the USDC/WETH pool in Hookit's bridge list.
    uint256 public usdcBridgeId;
    uint256 public lastBurnAt;
    uint256 public totalBurned;

    event Burned(address indexed caller, uint256 usdcIn, uint256 ethIn, uint256 coinBurned);
    event UsdcBridgeUpdated(uint256 id);

    error CoinNotLaunched();
    error CoolingDown();
    error NothingToBurn();
    error WalletsOnly();

    constructor(
        IERC20 usdc_,
        address vault_,
        IHookitRouter router_,
        HookitYield coinDesk_,
        uint256 usdcBridgeId_,
        uint256 maxUsdcPerBurn_,
        uint256 maxEthPerBurn_,
        address owner_
    ) Ownable(owner_) {
        usdc = usdc_;
        vault = IVaultForBurner(vault_);
        router = router_;
        coinDesk = coinDesk_;
        usdcBridgeId = usdcBridgeId_;
        maxUsdcPerBurn = maxUsdcPerBurn_;
        maxEthPerBurn = maxEthPerBurn_;
    }

    receive() external payable {}

    /// @notice Buy the coin with waiting USDC, or with waiting ETH when there is no USDC, and burn it.
    /// @param  minOut The least coin the caller accepts to see burned.
    function buyAndBurn(uint256 minOut) external nonReentrant returns (uint256 burned) {
        // Keeps the price push, the burn and the sale from sharing one flash-loaned transaction.
        if (msg.sender != tx.origin) revert WalletsOnly();
        address coin = coinDesk.coin();
        if (coin == address(0)) revert CoinNotLaunched();
        if (block.timestamp < lastBurnAt + COOLDOWN) revert CoolingDown();
        lastBurnAt = block.timestamp;

        vault.releaseBuyback();

        uint256 usdcIn = _min(usdc.balanceOf(address(this)), maxUsdcPerBurn);
        uint256 ethIn = usdcIn == 0 ? _min(address(this).balance, maxEthPerBurn) : 0;
        if (usdcIn == 0 && ethIn == 0) revert NothingToBurn();

        Hop[] memory hops = new Hop[](usdcIn > 0 ? 3 : 1);
        if (usdcIn > 0) {
            hops[0] = Hop(address(0), usdcBridgeId, 0, 0);
            hops[1] = Hop(address(0), WRAP_HOP, 0, 0);
            usdc.forceApprove(address(router), usdcIn);
        }
        hops[hops.length - 1] = Hop(coinDesk.factory(), coinDesk.launchId(), 0, 0);

        uint256 before = IERC20(coin).balanceOf(DEAD);
        router.swapExactIn{value: ethIn}(
            usdcIn > 0 ? address(usdc) : address(0),
            coin,
            usdcIn > 0 ? usdcIn : ethIn,
            minOut,
            hops,
            DEAD,
            msg.sender,
            block.timestamp
        );
        burned = IERC20(coin).balanceOf(DEAD) - before;
        totalBurned += burned;
        emit Burned(msg.sender, usdcIn, ethIn, burned);
    }

    /// @notice Hookit can reorder or replace its bridge pools; this points the burner at the right one.
    function setUsdcBridge(uint256 id) external onlyOwner {
        usdcBridgeId = id;
        emit UsdcBridgeUpdated(id);
    }

    function _min(uint256 a, uint256 b) private pure returns (uint256) {
        return a < b ? a : b;
    }
}
