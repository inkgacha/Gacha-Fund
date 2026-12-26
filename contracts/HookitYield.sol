// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";

import {IHookitEscrow, IHookitFactory} from "./interfaces/IHookit.sol";

interface IGridForYield {
    function registerAsset(uint256 gridId, bytes32 assetHash) external;
    function receiveYieldETH(bytes32 assetHash, uint256 amount) external payable;
}

/// @title HookitYield
/// @notice Launches the coin on Hookit and is therefore its creator for good. Hookit pays creator fees
///         to the launching address only, so every ETH of them ends up here, and from here it can only
///         go to the seats on the grid.
contract HookitYield is Ownable {
    using SafeERC20 for IERC20;

    IGridForYield public immutable grid;
    uint256 public immutable gridId;
    address public immutable factory;
    IHookitEscrow public immutable escrow;

    address public coin;
    uint256 public launchId;
    bytes32 public assetHash;
    bool private _launching;

    event CoinLaunched(address indexed coin, uint256 launchId);
    event YieldForwarded(uint256 amount);

    error AlreadyLaunched();
    error LaunchFailed(bytes reason);
    error RefundFailed();

    constructor(IGridForYield grid_, uint256 gridId_, address factory_, IHookitEscrow escrow_, address owner_)
        Ownable(owner_)
    {
        grid = grid_;
        gridId = gridId_;
        factory = factory_;
        escrow = escrow_;
    }

    receive() external payable {}

    /// @notice Launch the coin, once. `data` is the calldata Hookit prepares for its factory. The coin
    ///         must be paired with ETH, because seats are paid in ETH.
    function launch(bytes calldata data) external payable onlyOwner returns (address coin_) {
        if (coin != address(0) || _launching) revert AlreadyLaunched();
        _launching = true;
        uint256 before = address(this).balance - msg.value;

        (bool ok, bytes memory out) = factory.call{value: msg.value}(data);
        if (!ok) revert LaunchFailed(out);
        (, coin_,) = abi.decode(out, (uint256, address, bytes32));
        launchId = IHookitFactory(factory).tokenLaunchId(coin_);
        if (launchId == 0) revert LaunchFailed(out);
        coin = coin_;
        assetHash = keccak256(abi.encode(coin_));
        grid.registerAsset(gridId, assetHash);

        // A launch-time buy and any change belong to whoever paid for the launch.
        uint256 bought = IERC20(coin_).balanceOf(address(this));
        if (bought > 0) IERC20(coin_).safeTransfer(msg.sender, bought);
        uint256 change = address(this).balance - before;
        if (change > 0) {
            (ok,) = msg.sender.call{value: change}("");
            if (!ok) revert RefundFailed();
        }
        emit CoinLaunched(coin_, launchId);
    }

    /// @notice Claim swap fees from Hookit and credit them to the seats. Anyone can call this; the grid
    ///         also calls it by itself before every seat purchase and fee claim.
    function collectYield(bytes32[] calldata) external {
        _collect();
    }

    function collect() external {
        _collect();
    }

    function pendingYield(bytes32) external view returns (uint256) {
        return escrow.balanceOf(address(this), address(0)) + address(this).balance;
    }

    function _collect() private {
        if (coin == address(0)) return;
        if (escrow.balanceOf(address(this), address(0)) > 0) {
            address[] memory currencies = new address[](1);
            escrow.claimAll(currencies); // currencies[0] is the zero address: ETH
        }
        uint256 amount = address(this).balance;
        if (amount == 0) return;
        grid.receiveYieldETH{value: amount}(assetHash, amount);
        emit YieldForwarded(amount);
    }
}
